// Versions of a house without a folder (#896): a single file, or the draft in Home Assistant. They are kept in this
// browser's storage, as drafts are, in a database of their own. The texts are stored once each. A file is known again by
// its handle, never by its name alone: many houses are called house.yaml. Pictures and models are not kept here.
import { newEntry, newestFirst, pruneSelect, type SnapshotEntry, type SnapshotIndex } from '../core/snapshots.ts';
import type { Source } from './files.ts';
import { t } from './i18n.ts';
import { needless, revisionOf, sha256, type VersionStore } from './versions-store.ts';

/** Of one file: how many versions without a name, of a person's own and of the others; and how many characters of text.
 *  The browser's storage is small and shared with the drafts. A version with a name, and the newest one, always stay. */
export const KEEP_HERE = 40, MAX_CHARS = 20_000_000;

export interface HereFile { id: string; name: string; handle?: FileSystemFileHandle; index: SnapshotIndex; sizes: Record<string, number> }
export interface HereDb {
  files(): Promise<HereFile[]>;
  text(id: string, revision: string): Promise<string | undefined>;
  /** Reads the file's record and writes what `fn` makes of it in one step; null: nothing is written. */
  change(id: string, fn: (old: HereFile | undefined) => { file: HereFile; put?: { revision: string; text: string }; drop: string[] } | null): Promise<void>;
}

const IN_HA = 'home-assistant';
const inHa = (source: Source) => source.label === 'Home Assistant';
/** This house has a file that is known again, and no folder. */
export const keepableHere = (source: Source): boolean => {
  const F = (globalThis as any).FileSystemHandle;
  return !!source.handle && (inHa(source) || (typeof F === 'function' && source.handle instanceof F));
};

const ids = new WeakMap<object, string>();
async function idOf(source: Source, db: HereDb): Promise<string | undefined> {
  if (inHa(source)) return IN_HA;
  const handle = source.handle!, known = ids.get(handle);
  if (known) return known;
  for (const f of await db.files()) if (f.name === handle.name && f.handle && await handle.isSameEntry(f.handle)) { ids.set(handle, f.id); return f.id; }
  return undefined;
}

/** What goes when there is too much: the oldest first, by the same rule as `snapshot prune`. */
function thin(index: SnapshotIndex, sizes: Record<string, number>): SnapshotIndex {
  const gone = new Set(pruneSelect(index, KEEP_HERE).map((s) => s.id));
  let left = index.snapshots.filter((s) => !gone.has(s.id));
  const chars = () => [...new Set(left.map((s) => s.revision))].reduce((n, r) => n + (sizes[r] ?? 0), 0);
  const own = (s: SnapshotEntry) => s.reason === 'saved' || s.reason === 'before-outside';
  const spare = () => { const old = newestFirst({ ...index, snapshots: left }).slice(1).reverse().filter((s) => !s.named); return old.find((s) => !own(s)) ?? old[0]; };
  for (let s = spare(); s && chars() > MAX_CHARS; s = spare()) left = left.filter((x) => x !== s);
  return { ...index, snapshots: left };
}

export function hereStore(source: Source, db: HereDb): VersionStore {
  const record = async () => { const id = await idOf(source, db); return id ? (await db.files()).find((f) => f.id === id) : undefined; };
  return {
    list: async () => { const f = await record(); return f ? newestFirst(f.index) : []; },
    async load(id) {
      const f = await record(), entry = f?.index.snapshots.find((s) => s.id === id);
      const text = entry && await db.text(f!.id, entry.revision);
      if (text === undefined) throw new Error(t('That version is no longer there.'));
      return { entry: entry!, text, manifest: { house: await sha256(new TextEncoder().encode(text)), alts: {}, assets: {} }, now: { alts: {}, assets: {} } };
    },
    object: async () => { throw new Error(t('A file in this version is missing.')); },
    create: (text, o) => turn(async () => {
      const now = new Date(), old = await record(), index: SnapshotIndex = old?.index ?? { format: 'home-studio-snapshots', version: 1, snapshots: [] };
      if (await needless(index, text, o, now)) return null;
      const id = old?.id ?? (inHa(source) ? IN_HA : [...crypto.getRandomValues(new Uint32Array(4))].join('-'));
      const revision = await revisionOf(text);
      let made: SnapshotEntry | null = null;
      await db.change(id, (was) => {               // another tab may have kept one meanwhile
        const i = was?.index ?? index;
        made = newEntry(i, { name: o.name, reason: o.reason, now, revision, manifest: { house: '', alts: {}, assets: {} } });
        const sizes = { ...was?.sizes, [revision]: text.length }, next = thin({ ...i, snapshots: [...i.snapshots, made] }, sizes);
        const live = new Set(next.snapshots.map((s) => s.revision)), drop = Object.keys(sizes).filter((r) => !live.has(r));
        for (const r of drop) delete sizes[r];
        return { file: { id, name: source.handle!.name, ...(inHa(source) ? {} : { handle: source.handle! }), index: next, sizes }, put: { revision, text }, drop };
      });
      ids.set(source.handle!, id);
      return made;
    }),
  };
}

// one at a time, so that a new file gets one record
let queue: Promise<unknown> = Promise.resolve();
const turn = <T>(f: () => Promise<T>): Promise<T> => { const run = queue.then(f); queue = run.catch(() => {}); return run; };

const FILES = 'files', TEXTS = 'texts';
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('home-studio-versions', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(FILES); r.result.createObjectStore(TEXTS); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = () => reject(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, fn: (tr: IDBTransaction, done: (v: T) => void) => void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tr = db.transaction([FILES, TEXTS], mode);
      let value: T;
      tr.oncomplete = () => resolve(value);
      tr.onabort = () => reject(tr.error ?? new Error('Browser storage transaction aborted'));
      fn(tr, (v) => { value = v; });
    });
  } finally { db.close(); }
}
const key = (id: string, revision: string) => `${id}/${revision}`;
export const browserHere: HereDb = {
  files: () => run('readonly', (tr, done) => { const r = tr.objectStore(FILES).getAll(); r.onsuccess = () => done(r.result); }),
  text: (id, revision) => run('readonly', (tr, done) => { const r = tr.objectStore(TEXTS).get(key(id, revision)); r.onsuccess = () => done(r.result); }),
  change: (id, fn) => run<void>('readwrite', (tr) => {
    const files = tr.objectStore(FILES), texts = tr.objectStore(TEXTS), r = files.get(id);
    r.onsuccess = () => {
      const next = fn(r.result);
      if (!next) return;
      files.put(next.file, id);
      if (next.put) texts.put(next.put.text, key(id, next.put.revision));
      for (const revision of next.drop) texts.delete(key(id, revision));
    };
  }),
};
