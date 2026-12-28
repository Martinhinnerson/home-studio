// Where the open house's design alternatives are kept (#388): the files `home-studio alt` keeps, in `<house>.alts/`
// (alts/ in a project folder), read and written through the browser's folder handles, or through the dev server for an
// example house (alternatives-api.ts). Never in the house file. What may be taken is decided by core/adopt.ts either way.
import { assertAdoptable, copyAlt, freeName, keptAlt, planAdoption } from '../core/adopt.ts';
import { parseAlt, stringifyAlt, type Alternative } from '../core/alternatives.ts';
import { revisionOf } from '../core/sha256.ts';
import type { Source } from './files.ts';
import { fetchFeatures } from './hosted.ts';
import { t } from './i18n.ts';
import { refuseShownText } from './shown-mark.ts';
import { altHouseText } from './renovation-logic.ts';
import { alternativeFiles, alternativesFolder } from './renovation-source.ts';
import { inFolder } from './versions-store.ts';
import { servedName } from './server-house.ts';

/** One alternative and its file: `file` its name without the folder and .yaml, `raw` what the file held when read. */
export interface AltEntry { file: string; raw: string; alt: Alternative }
export interface AltWriter {
  /** A whole copy of `house` under the person's name for it. */
  create(title: string, house: string): Promise<void>;
  /** A design of a building (#688), under a free name like `a.name`. */
  add(a: Alternative): Promise<AltEntry>;
  /** The design as it is now, over its file; refused when something else changed the file since it was read. */
  put(e: AltEntry, a: Alternative): Promise<AltEntry>;
  /** The house with it taken in; the house as it was is kept as an alternative first. Writes no house file. */
  adopt(e: AltEntry, house: string, unlock: string[]): Promise<{ text: string; original: string }>;
  remove(e: AltEntry): Promise<void>;
  /** The house that holds it was saved. */
  adopted(e: AltEntry, revision: string): Promise<void>;
}
/** `write` null: they can only be looked at, and `why` says why. */
export interface Alternatives { entries: AltEntry[]; broken: string[]; write: AltWriter | null; why: string }

const changed = () => new Error(t('This alternative was changed by something else. Look at it again.'));

function folderWriter(source: Source): AltWriter {
  const { root, name } = alternativesFolder(source)!;
  const dir = () => root.getDirectoryHandle(name, { create: true });
  const text = async (d: FileSystemDirectoryHandle, file: string): Promise<string | null> => {
    try { return await (await (await d.getFileHandle(`${file}.yaml`)).getFile()).text(); } catch (e) { if ((e as Error).name === 'NotFoundError') return null; throw e; }
  };
  const put = async (d: FileSystemDirectoryHandle, a: Alternative, file = a.name) => {
    const out = await (await d.getFileHandle(`${file}.yaml`, { create: true })).createWritable();
    await out.write(stringifyAlt(a));
    await out.close();
  };
  /** The names in the folder now, whatever kind of thing has them. */
  const names = async (d: FileSystemDirectoryHandle) => {
    const out = new Set<string>();
    for await (const [n] of (d as any).entries() as AsyncIterable<[string, unknown]>) out.add(n.replace(/\.ya?ml$/i, '').toLowerCase());
    return (n: string) => out.has(n.toLowerCase());
  };
  const same = async (e: AltEntry) => { const d = await dir(); if (await text(d, e.file) !== e.raw) throw changed(); return d; };
  return {
    async create(title, house) { refuseShownText(house); const d = await dir(); await put(d, copyAlt(title, house, await names(d))); },
    async add(a) {
      const d = await dir(), alt = { ...a, name: freeName(a.name, await names(d)) };
      await put(d, alt);
      return { file: alt.name, raw: stringifyAlt(alt), alt };
    },
    async put(e, alt) { const d = await same(e); await put(d, alt, e.file); return { file: e.file, raw: stringifyAlt(alt), alt }; },
    async adopt(e, house, unlock) {
      const d = await same(e);
      assertAdoptable(e.alt, revisionOf(house));
      const plan = planAdoption(e.alt, altHouseText(e.alt), house, { unlock });
      if (plan.outcome !== 'ready') throw changed();
      const original = keptAlt(e.alt, house, plan.text!, await names(d));
      await put(d, original);
      return { text: plan.text!, original: original.name };
    },
    async remove(e) { await (await same(e)).removeEntry(`${e.file}.yaml`); },
    async adopted(e, revision) { const d = await same(e); await put(d, { ...e.alt, adopted: { at: new Date().toISOString(), revision } }, e.file); },
  };
}

function serverWriter(house: string): AltWriter {
  const call = async (method: string, path: string, body: object) => {
    const r = await fetch(`api/alternatives${path}?house=${encodeURIComponent(house)}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const v = await r.json().catch(() => null);
    if (!r.ok) throw v?.code === 'changed' ? changed() : new Error(v?.error ?? `${r.status}`);
    return v;
  };
  const at = (e: AltEntry) => `/${encodeURIComponent(e.file)}`;
  return {
    create: async (title, text) => { refuseShownText(text); await call('POST', '', { title, text }); },
    add: async (a) => {
      const { name } = await call('POST', '', { yaml: stringifyAlt(a) });
      const alt = { ...a, name };
      return { file: name, raw: stringifyAlt(alt), alt };
    },
    put: async (e, alt) => {
      await call('PUT', at(e), { seen: revisionOf(e.raw), yaml: stringifyAlt(alt) });
      return { file: e.file, raw: stringifyAlt(alt), alt };
    },
    adopt: async (e, text, unlock) => call('POST', `${at(e)}/adopt`, { seen: revisionOf(e.raw), text, unlock }),
    remove: async (e) => { await call('DELETE', at(e), { seen: revisionOf(e.raw) }); },
    adopted: async () => { /* the server has no route to mark one, and an example is never saved over */ },
  };
}

async function writerFor(source: Source): Promise<{ write: AltWriter | null; why: string }> {
  if (await inFolder(source)) return { write: folderWriter(source), why: '' };
  if (servedName(source)) {
    const features = await fetchFeatures().then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return features?.alternatives ? { write: serverWriter(servedName(source)), why: '' }
      : { write: null, why: t('The examples here cannot keep alternatives. Open a house folder of your own, or use the editor on your own computer.') };
  }
  if (source.label === 'Home Assistant') return { write: null, why: t('A house kept in Home Assistant has no alternatives. Open the house’s folder in the editor on your own computer to use them.') };
  if (!(globalThis as any).showDirectoryPicker) return { write: null, why: t('This browser cannot write into folders, so it cannot keep alternatives. Use Chrome or Edge and open the house folder.') };
  return { write: null, why: t('Alternatives are kept in the house’s folder, and only a file is open here. Save the house in a folder, then use Open house folder….') };
}

/** Everything that can be read now; a file that cannot is named, the rest still come. Newest first. */
export async function alternativesOf(source: Source): Promise<Alternatives> {
  const entries: AltEntry[] = [], broken: string[] = [], writer = await writerFor(source);
  for (const f of await alternativeFiles(source)) {
    try { const raw = await f.read(); entries.push({ file: f.path.split('/').pop()!.replace(/\.ya?ml$/i, ''), raw, alt: parseAlt(raw) }); } catch { broken.push(f.path); }
  }
  entries.sort((a, b) => (String(a.alt.created) < String(b.alt.created) ? 1 : -1));
  return { entries, broken, ...writer };
}
