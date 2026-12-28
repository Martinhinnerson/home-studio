// Reads and writes the kept automation drafts (#286): through the folder the house was opened from, or through the dev
// server for a house it serves (automations-api.ts). The same private files the CLI uses, never the house file.
import { draftYaml, NAME_RE, readDraft, type Draft } from '../core/automation-draft.ts';
import { fetchFeatures } from './hosted.ts';
import type { Source } from './files.ts';
import { inFolder } from './versions-store.ts';
import { t } from './i18n.ts';
import { servedName } from './server-house.ts';

export interface Kept { name: string; text: string }
export interface DraftStore {
  load(): Promise<Kept[]>;
  /** `base`: the text it replaces (null: a new one). Every call gives all drafts back, or throws words for the person. */
  save(draft: Draft, base: string | null): Promise<Kept[]>;
  remove(kept: Kept): Promise<Kept[]>;
}
const changed = () => new Error(t('This draft was changed somewhere else. The list shows the latest; open it again.'));
const missing = (e: unknown) => (e as Error).name === 'NotFoundError';
let queue: Promise<unknown> = Promise.resolve();      // one write at a time

function folderStore(source: Source): DraftStore {
  const project = source.project?.root;
  const dir = async (create: boolean) => (project
    ? (await project.getDirectoryHandle('private', { create })).getDirectoryHandle('automations', { create })
    : source.dir!.getDirectoryHandle(`${source.handle!.name.replace(/\.ya?ml$/i, '')}.automations`, { create }));
  const read = async (name: string): Promise<string | null> => {
    try { return await (await (await (await dir(false)).getFileHandle(`${name}.yaml`)).getFile()).text(); } catch (e) { if (missing(e)) return null; throw e; }
  };
  const load = async (): Promise<Kept[]> => {
    const out: Kept[] = [];
    try {
      for await (const [file, handle] of (await dir(false) as any).entries()) {
        const name = String(file).replace(/\.yaml$/, '');
        if (handle.kind === 'file' && file !== name && NAME_RE.test(name)) out.push({ name, text: await (await handle.getFile()).text() });
      }
    } catch (e) { if (!missing(e)) throw e; }
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  };
  const write = (name: string, base: string | null, run: () => Promise<void>) => {
    const done = queue.then(async () => {
      if (await read(name) !== base) throw changed();
      await run();
      return load();
    });
    queue = done.catch(() => {});
    return done;
  };
  return {
    load,
    save: (draft, base) => write(draft.name, base, async () => {
      if (readDraft(draft).problems.length) throw new Error(t('The draft is not finished, so it cannot be saved yet.'));
      const out = await (await (await dir(true)).getFileHandle(`${draft.name}.yaml`, { create: true })).createWritable();
      await out.write(draftYaml(draft));
      await out.close();
    }),
    remove: (kept) => write(kept.name, kept.text, async () => (await dir(false)).removeEntry(`${kept.name}.yaml`)),
  };
}

function serverStore(house: string): DraftStore {
  const call = async (method: string, body?: unknown): Promise<Kept[]> => {
    const r = await fetch(`api/automations?house=${encodeURIComponent(house)}`, { cache: 'no-store', method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    if (r.status === 409) throw changed();
    if (r.status === 422) throw new Error(t('The draft is not finished, so it cannot be saved yet.'));
    if (!r.ok) throw new Error(t('The saved drafts could not be read or written.'));
    return (await r.json()).drafts;
  };
  return { load: () => call('GET'), save: (draft, base) => call('PUT', { draft, base }), remove: (kept) => call('DELETE', { name: kept.name, base: kept.text }) };
}

/** Where this house's drafts are kept, or why it has nowhere, in words. */
export async function draftsFor(source: Source): Promise<{ store: DraftStore } | { why: string }> {
  if (await inFolder(source)) return { store: folderStore(source) };
  if (servedName(source)) {
    const features = await fetchFeatures().then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (features?.automations) return { store: serverStore(servedName(source)) };
  }
  if (source.example || source.label === 'Home Assistant') return { why: t('Saving drafts needs Home Studio on your own computer. Here you can still make one, try it and download it.') };
  return { why: t('Drafts are saved in the house’s folder. Use Open house folder… to save them. You can still make one, try it and download it.') };
}
