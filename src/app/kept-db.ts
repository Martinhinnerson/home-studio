// Houses kept in the browser (#714), for browsers that cannot write files: named records with their pictures and
// models. A database of its own, so the drafts' database keeps its version and nothing in it is touched. The rules
// (never a second house for the same one, never over a newer save) are here; the storage itself is replaceable.
import { baseHash } from './draft-match.ts';
import type { HeldFiles } from './house-files.ts';

export interface KeptHouse {
  id: string;
  name: string;            // the house's own name
  file: string;            // the house file's name ("house.yaml")
  text: string;
  saved: number;
  picture?: string;        // a small plan (SVG)
  files?: HeldFiles;       // every picture and model the house has, by path
  project?: { id: string; name: string; house: string; text?: string };
  downloaded?: number;     // when a copy of this very save was last downloaded
}

/** Another tab saved the house since this one opened or saved it. */
export class KeptConflict extends Error {
  constructor(readonly other: KeptHouse) { super('saved in another tab'); this.name = 'KeptConflict'; }
}

export interface KeptBackend {
  all(): Promise<KeptHouse[]>;
  get(id: string): Promise<KeptHouse | undefined>;
  /** Read and write in one step: `fn` gets what is there and answers what shall be (null: nothing). If it throws,
   *  nothing changes. */
  change(id: string, fn: (old: KeptHouse | undefined) => KeptHouse | null): Promise<void>;
}

export function keptStore(db: KeptBackend) {
  return {
    /** Newest first. */
    list: async () => (await db.all()).sort((a, b) => b.saved - a.saved),
    get: (id: string) => db.get(id),
    /** `seen`: baseHash of the text this tab last read or wrote; a different text there is never written over. */
    write: (house: KeptHouse, seen?: string) => db.change(house.id, (old) => {
      if (old && old.text !== house.text && baseHash(old.text) !== seen) throw new KeptConflict(old);
      return old && old.text === house.text && old.downloaded ? { ...house, downloaded: old.downloaded } : house;
    }),
    remove: (id: string) => db.change(id, () => null),
    /** A copy of `text` was downloaded; counts only where that is what is kept. */
    copied: (id: string, text: string, now = Date.now()) => db.get(id).then((h) => (h ? db.change(id, (old) => (old && old.text === text ? { ...old, downloaded: now } : old ?? null)) : undefined)),
  };
}

const NAME = 'home-studio-kept', STORE = 'houses';
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore, done: (v: T) => void, stop: (e: unknown) => void) => void): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      let value: T, failed: unknown;
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(failed ?? transaction.error ?? new Error('Browser storage transaction aborted'));
      fn(transaction.objectStore(STORE), (v) => { value = v; }, (e) => { failed = e; transaction.abort(); });
    });
  } finally { db.close(); }
}

const browserBackend: KeptBackend = {
  all: () => run<KeptHouse[]>('readonly', (s, done) => { const r = s.getAll(); r.onsuccess = () => done(r.result); }),
  get: (id) => run<KeptHouse | undefined>('readonly', (s, done) => { const r = s.get(id); r.onsuccess = () => done(r.result); }),
  change: (id, fn) => run<void>('readwrite', (s, _done, stop) => {
    const r = s.get(id);
    r.onsuccess = () => {
      try {
        const next = fn(r.result);
        if (next) s.put(next, id); else s.delete(id);
      } catch (e) { stop(e); }
    };
  }),
};

export const kept = keptStore(browserBackend);
