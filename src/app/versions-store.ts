// Earlier versions of the house (#424, on N3 #306): the same history/ layout the CLI writes (src/io/snapshots.ts),
// read and written through the browser's folder handles, or through the dev server for an example house
// (versions-api.ts). index.json, one <id>.json manifest per version, objects/<sha256> for every file.

import { fetchFeatures } from './hosted.ts';
import { parse } from 'yaml';
import { emptyIndex, holdsText, indexText, manifestJson, newEntry, newestFirst, newestHolds, parseIndex, throttled, type SnapshotEntry, type SnapshotIndex, type SnapshotManifest, type SnapshotReason } from '../core/snapshots.ts';
import { dependencyPaths, safeRelativePath } from '../io/project-deps.ts';
import { lastText, outsideText, type Source } from './files.ts';
import { t } from './i18n.ts';
import { servedName, serverHandle } from './server-house.ts';
import { browserHere, hereStore, keepableHere, type HereDb } from './versions-here.ts';

/** How often a save keeps a version, as the CLI's automatic ones (autoSnapshot). */
export const AUTO_MINUTES = 10;

/** A version with what it holds, and the alternatives and files as they are now (for diffSnapshots). */
export interface Version { entry: SnapshotEntry; manifest: SnapshotManifest; text: string; now: Pick<SnapshotManifest, 'alts' | 'assets'> }

/** `once`: not when a version holds this text; `anew`: only not when the newest one does (a save by hand, #896). */
export interface NewVersion { name?: string; reason: SnapshotReason; minutes?: number; once?: boolean; anew?: boolean }

export interface VersionStore {
  list(): Promise<SnapshotEntry[]>;                       // newest first
  load(id: string, current: string): Promise<Version>;    // current: the open house's text
  object(id: string, hash: string): Promise<Uint8Array>;  // one file a version holds, checked against its hash
  create(text: string, o: NewVersion): Promise<SnapshotEntry | null>;   // null: one was kept recently, or one holds this text
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const digest = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource));
export const sha256 = async (b: Uint8Array) => hex(await digest(b));
const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const HASH = /^[0-9a-f]{64}$/, ID = /^[\w-]+$/;
const enc = new TextEncoder(), dec = new TextDecoder();
export const revisionOf = async (text: string) => base64url(await digest(enc.encode(text)));

async function checked(bytes: Uint8Array, hash: string): Promise<Uint8Array> {
  if (await sha256(bytes) !== hash) throw new Error(t('A file in this version is damaged.'));
  return bytes;
}

const missing = (e: unknown) => ['NotFoundError', 'TypeMismatchError'].includes((e as Error).name);
async function child(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle | null> {
  try { return await dir.getDirectoryHandle(name); } catch (e) { if (missing(e)) return null; throw e; }
}
async function readIn(dir: FileSystemDirectoryHandle, name: string): Promise<Uint8Array | null> {
  try { return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer()); } catch (e) { if (missing(e)) return null; throw e; }
}
/** Only a completed close counts: the browser swaps the finished file in. */
async function writeIn(dir: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) {
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await out.write(bytes as BufferSource);
  await out.close();
}

// One write at a time: two would each rewrite index.json from what they read.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(f: () => Promise<T>): Promise<T> => {
  const run = queue.then(f);
  queue = run.catch(() => {});
  return run;
};

/** Nothing new to keep: one of the kind was made recently, or the text is held already. */
export async function needless(i: SnapshotIndex, text: string, o: NewVersion, now: Date): Promise<boolean> {
  if (throttled(i, o.reason, now, o.minutes ?? 0)) return true;
  return !!(o.once || o.anew) && (o.anew ? newestHolds : holdsText)(i, await revisionOf(text));
}

/** Where an opened folder keeps them: a project's history/ and alts/, a loose house's `<name>.history/` and `.alts/`. */
function folderStore(source: Source): VersionStore {
  const stem = source.handle!.name.replace(/\.(ya?ml)$/i, '');
  const root = source.project?.root ?? source.dir!;
  const names = source.project?.root ? { history: 'history', alts: 'alts' } : { history: `${stem}.history`, alts: `${stem}.alts` };

  async function index(): Promise<SnapshotIndex> {
    const dir = await child(root, names.history), bytes = dir && await readIn(dir, 'index.json');
    return bytes ? parseIndex(dec.decode(bytes)) : emptyIndex();
  }
  async function alternatives(): Promise<[string, Uint8Array][]> {
    const dir = await child(root, names.alts), out: [string, Uint8Array][] = [];
    if (!dir) return out;
    for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, any]>) {
      if (h.kind === 'file' && /\.ya?ml$/i.test(name)) out.push([name, (await readIn(dir, name))!]);
    }
    return out.sort(([a], [b]) => (a < b ? -1 : 1));
  }
  /** The files the house text names that are there to read. */
  async function files(paths: string[]): Promise<[string, Uint8Array][]> {
    const out: [string, Uint8Array][] = [];
    for (const p of paths) { try { out.push([p, await source.readFile(p)]); } catch { /* not there: not kept */ } }
    return out;
  }
  // the list compares every version with the same files: each is read and hashed once while the dialog is open
  const seen = new Map<string, string | null>();
  async function current(paths: string[]): Promise<Record<string, string>> {
    for (const p of paths) if (!seen.has(p)) { const [f] = await files([p]); seen.set(p, f ? await sha256(f[1]) : null); }
    return Object.fromEntries(paths.flatMap((p) => (seen.get(p) ? [[p, seen.get(p)!]] : [])));
  }
  const named = (text: string): string[] => { try { return dependencyPaths(parse(text)); } catch { return []; } };
  const hashes = async (list: [string, Uint8Array][]) => Object.fromEntries(await Promise.all(list.map(async ([n, b]) => [n, await sha256(b)] as const)));
  async function manifest(id: string): Promise<{ entry: SnapshotEntry; manifest: SnapshotManifest }> {
    const entry = (await index()).snapshots.find((s) => s.id === id);
    const dir = entry && ID.test(id) ? await child(root, names.history) : null, bytes = dir && await readIn(dir, `${id}.json`);
    if (!entry || !bytes) throw new Error(t('That version is no longer there.'));
    return { entry, manifest: JSON.parse(dec.decode(bytes)) as SnapshotManifest };
  }
  async function object(_id: string, hash: string): Promise<Uint8Array> {
    const dir = await child(root, names.history), objects = dir && await child(dir, 'objects');
    const bytes = objects && HASH.test(hash) ? await readIn(objects, hash) : null;
    if (!bytes) throw new Error(t('A file in this version is missing.'));
    return checked(bytes, hash);
  }

  return {
    list: async () => newestFirst(await index()),
    object,
    async load(id, open) {
      const v = await manifest(id);
      const paths = [...new Set([...Object.keys(v.manifest.assets), ...named(open)])].filter(safeRelativePath);
      return { ...v, text: dec.decode(await object(id, v.manifest.house)), now: { alts: await hashes(await alternatives()), assets: await current(paths) } };
    },
    create: (text, o) => serial(async () => {
      const i = await index(), now = new Date();
      if (await needless(i, text, o, now)) return null;
      const dir = await root.getDirectoryHandle(names.history, { create: true });
      const objects = await dir.getDirectoryHandle('objects', { create: true });
      const keep = async (bytes: Uint8Array) => {
        const h = await sha256(bytes);
        // already there with those contents: not written again (a half-written one is)
        const there = await readIn(objects, h);
        if (!there || await sha256(there) !== h) await writeIn(objects, h, bytes);
        return h;
      };
      const bytes = enc.encode(text);
      const m: SnapshotManifest = { house: await keep(bytes), alts: {}, assets: {} };
      for (const [n, b] of await alternatives()) m.alts[n] = await keep(b);
      for (const [p, b] of await files(named(text))) m.assets[p] = await keep(b);
      const entry = newEntry(i, { name: o.name, reason: o.reason, now, revision: await revisionOf(text), manifest: m });
      await writeIn(dir, `${entry.id}.json`, enc.encode(manifestJson(m)));   // manifest first: an index entry always has one
      i.snapshots.push(entry);
      await writeIn(dir, 'index.json', enc.encode(indexText(i)));
      return entry;
    }),
  };
}

/** An example house: the dev server keeps them beside it. */
function serverStore(house: string): VersionStore {
  const query = `?house=${encodeURIComponent(house)}`;
  const get = async (path: string, init?: RequestInit) => {
    const r = await fetch(`api/versions${path}${query}`, init);
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `${r.status}`);
    return r;
  };
  return {
    list: async () => (await (await get('')).json()).versions,
    load: async (id) => (await get(`/${encodeURIComponent(id)}`)).json(),
    object: async (id, hash) => checked(new Uint8Array(await (await get(`/${encodeURIComponent(id)}/objects/${hash}`)).arrayBuffer()), hash),
    create: async (text, o) => (await (await get('', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, name: o.name, ...(o.reason === 'manual' ? {} : { reason: o.reason }) }) })).json()).entry,
  };
}

/** A house opened as a folder that can be written, with its file in it. */
export async function inFolder(source: Source): Promise<boolean> {
  return !!source.dir && !!source.handle && !!source.writeFile && (await source.dir.resolve(source.handle))?.length === 1;
}

let here: HereDb | null = null;
/** For a test: where the versions of single files go instead of the browser's storage. */
export function keepHereIn(db: HereDb): void { here = db; }

/** Where the versions of a house with a file are kept, without asking the server; null: nowhere, or the server does. */
async function ownStore(source: Source): Promise<VersionStore | null> {
  if (await inFolder(source)) return folderStore(source);
  return !serverHandle(source) && keepableHere(source) ? hereStore(source, here ?? browserHere) : null;
}
/** A save of this house has a History to keep things in. */
export const hasHistory = async (source: Source): Promise<boolean> => !!serverHandle(source) || !!await ownStore(source);

/** Where this house's versions are, or why it has none, in words for the person. `here`: only in this browser. */
export async function versionsFor(source: Source): Promise<{ store: VersionStore; here?: boolean } | { why: string }> {
  if (await inFolder(source)) return { store: folderStore(source) };
  if (servedName(source)) {
    const features = await fetchFeatures().then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return features?.versions ? { store: serverStore(servedName(source)) } : { why: t('Examples in this online demo cannot keep versions. Open a house folder of your own to use them.') };
  }
  if (keepableHere(source)) return { store: hereStore(source, here ?? browserHere), here: true };
  if (!(globalThis as any).showDirectoryPicker) return { why: t('This browser cannot write into folders, so it cannot keep versions. Use Chrome or Edge and open the house folder.') };
  return { why: t('Versions are kept in the house’s folder, and this house is not in one yet. Save it in a folder, then use Open house folder….') };
}

let lastProblem = '';
/** Why the last automatic version could not be kept, '' when it was. */
export const versionProblem = (): string => lastProblem;
const problem = (e: unknown) => { lastProblem = (e as Error).message; console.warn('No version was kept:', e); };

// What this page saved to each file last, and when: "Your version from 21:40" (#896).
const savedHere = new WeakMap<object, { text: string; at: number }>();
export const lastSavedHere = (source: Source): { text: string; at: number } | undefined => (source.handle ? savedHere.get(source.handle) : undefined);

/** `hand`: the person saved, not the editor by itself. `kept`: what was replaced is a version already. `to`: the house
 *  after Save as. */
export interface Saved { hand?: boolean; kept?: boolean; to?: Source | null }
/**
 * Call before a save; call what it returns after the file was written. Keeps the text the save replaced, and for a save
 * by hand also the text it wrote (#896): another program may write the file next, and then that text would be nowhere.
 * Saves by themselves keep one version per AUTO_MINUTES. Nothing is read or written until then, and it never fails or
 * delays the save: false when a version could not be kept.
 */
export function beforeSave(source: Source | null, overwritten?: string): (o?: Saved) => Promise<boolean> {
  const before = overwritten ?? (source?.handle ? lastText(source.handle) : undefined);
  return async ({ hand = false, kept = false, to = source } = {}) => {
    const written = to?.handle ? lastText(to.handle) : undefined;
    if (!to?.handle || written === undefined) return true;
    savedHere.set(to.handle, { text: written, at: Date.now() });
    const server = serverHandle(to);
    if (server) return !server.unkept;               // it keeps them itself (house-save-api.ts)
    try {
      const store = await ownStore(to);
      if (!store) return true;
      if (to === source && !kept && before !== undefined && before !== written) await store.create(before, { reason: 'before-save', once: true, minutes: hand ? 0 : AUTO_MINUTES });
      if (hand) await store.create(written, { reason: 'saved', anew: true });
      lastProblem = '';
      return true;
    } catch (e) { problem(e); return false; }
  };
}

/** What is open here, or was saved here, before the file's text takes its place (#896): kept once. False: it has no
 *  History, or could not be kept. */
export async function keepMine(source: Source, text: string): Promise<boolean> {
  try {
    const store = serverHandle(source) ? serverStore(servedName(source)) : await ownStore(source);
    if (!store) return false;
    await store.create(text, { reason: 'before-outside', once: true });
    return true;
  } catch (e) { problem(e); return false; }
}

/** When a person saved this text here, also before the page was loaded again; undefined when it is not theirs. */
export async function savedWhen(source: Source, text: string): Promise<number | undefined> {
  const last = lastSavedHere(source);
  if (last?.text === text) return last.at;
  if (!source.handle) return undefined;
  try {
    const found = await versionsFor(source), revision = await revisionOf(text);
    const entry = 'store' in found ? (await found.store.list()).find((e) => e.revision === revision && e.reason === 'saved') : undefined;
    return entry && Date.parse(entry.at);
  } catch { return undefined; }
}

/**
 * For a save that replaces what something else wrote (Overwrite, or a change taken in here): that text is kept before
 * the file is written, however new the last version is, and once. `replacing` goes to files.save. The local server does
 * this itself; a home without History keeps none. When it cannot be kept, a save by itself (`auto`) goes no further.
 */
export function keepFirst(source: Source | null, o: { always: boolean; auto: boolean }) {
  const first = {
    kept: false, lost: false,
    replacing: async (old: string): Promise<boolean> => {
      if (!source?.handle || serverHandle(source) || !(o.always || outsideText(source) !== undefined)) return false;
      const store = await ownStore(source);
      if (!store) return false;
      try {
        await store.create(old, { reason: 'before-save', once: true });
        first.kept = true;
        lastProblem = '';
      } catch (e) {
        problem(e);
        if (o.auto) throw new Error(t('What something else wrote in the file could not be kept in History first, so it was not replaced.'));
        first.lost = true;
      }
      return true;
    },
  };
  return first;
}
