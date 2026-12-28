// Reads and writes what the person noted about their things (#461): through the folder the house was opened from, or
// through the dev server for a house it serves (records-api.ts). The same file the CLI uses, never the house file.
import { fetchFeatures } from './hosted.ts';
import { parseRecords, putRecord, RecordsConflict, type ObjectRecord, type Records } from '../core/records.ts';
import type { Source } from './files.ts';
import { inFolder } from './versions-store.ts';
import { t } from './i18n.ts';
import { servedName } from './server-house.ts';

export interface RecordStore {
  /** Where they are kept, relative to the house's folder. */
  where: string;
  load(): Promise<Records>;
  /** Writes one record (null: removes it) and gives all of them back; Changed when `base` is not what the file holds. */
  put(id: string, record: ObjectRecord | null, base: ObjectRecord | null): Promise<Records>;
}
export class Changed extends Error {}
const changed = () => new Changed(t('This was changed somewhere else. The latest is shown now; make your change again.'));

const missing = (e: unknown) => (e as Error).name === 'NotFoundError';
let queue: Promise<unknown> = Promise.resolve();      // one write at a time

function folderStore(source: Source): RecordStore {
  const project = source.project?.root, name = project ? 'records.yaml' : `${source.handle!.name.replace(/\.ya?ml$/i, '')}.records.yaml`;
  const dir = async (create: boolean) => (project ? project.getDirectoryHandle('private', { create }) : source.dir!);
  const read = async (): Promise<string> => {
    try { return await (await (await (await dir(false)).getFileHandle(name)).getFile()).text(); } catch (e) { if (missing(e)) return ''; throw e; }
  };
  return {
    where: project ? `private/${name}` : name,
    load: async () => parseRecords(await read()).records,
    put: (id, record, base) => {
      const run = queue.then(async () => {
        let text: string;
        try { text = putRecord(await read(), id, record, base); } catch (e) { throw e instanceof RecordsConflict ? changed() : e; }
        const out = await (await (await dir(true)).getFileHandle(name, { create: true })).createWritable();
        await out.write(text);
        await out.close();
        return parseRecords(text).records;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

function serverStore(house: string): RecordStore {
  const call = async (init?: RequestInit): Promise<Records> => {
    const r = await fetch(`api/records?house=${encodeURIComponent(house)}`, { cache: 'no-store', ...init });
    if (r.status === 409) throw changed();
    if (!r.ok) throw new Error(t('The private file could not be read or written.'));
    return (await r.json()).records;
  };
  return {
    where: t('the private file beside the house'),
    load: () => call(),
    put: (id, record, base) => call({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, record, base }) }),
  };
}

/** Where this house's records are; `why` it has none, in words; null where there is nothing to say (the online demo). */
export async function recordsFor(source: Source): Promise<{ store: RecordStore } | { why: string } | null> {
  if (await inFolder(source)) return { store: folderStore(source) };
  if (servedName(source)) {
    const features = await fetchFeatures().then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return features?.records ? { store: serverStore(servedName(source)) } : null;
  }
  return { why: t('Notes about your things are kept in a private file in the house’s folder. Use Open house folder… to keep them.') };
}
