// Where the editor's Wishes list reads and writes (#396): through the dev server for a house it serves (wishes-api.ts),
// or in the folder the house was opened from, in the register `home-studio notes` uses there. A single file and the
// online demo have nowhere to keep them.
import { listedWishes, NotesError, swapWish, wishChange, type ListedWish, type WishSwap } from '../core/notes.ts';
import type { Source } from './files.ts';

export interface WishState { wishes: ListedWish[]; file: string; exists: boolean }
export interface WishStore {
  load(): Promise<WishState>;
  /** Makes one change (core/notes.ts wishChange) and gives the list as it then is, with what undoes it. */
  change(body: Record<string, unknown>): Promise<WishState & { undo: WishSwap }>;
}
/** What went wrong, in the shape the server answers with. */
export class WishFailure extends Error {
  constructor(readonly status: number, readonly data: Partial<WishState> & { unreadable?: boolean }) { super(); }
}

export function serverWishes(house: string): WishStore {
  const call = async (body?: unknown): Promise<any> => {
    const r = await fetch(`api/wishes?house=${encodeURIComponent(house)}`, body === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new WishFailure(r.status, data);
    return data;
  };
  return { load: () => call(), change: (body) => call(body) };
}

interface Place { root: FileSystemDirectoryHandle; path: string[] }
const missing = (e: unknown) => ['NotFoundError', 'TypeMismatchError'].includes((e as Error).name);

async function folderOf({ root, path }: Place, create: boolean): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const p of path.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create });
  return dir;
}
/** The file's text, or null when there is none. */
async function textAt(place: Place): Promise<string | null> {
  try { return await (await (await (await folderOf(place, false)).getFileHandle(place.path.at(-1)!)).getFile()).text(); }
  catch (e) { if (missing(e)) return null; throw e; }
}

/** `source` must be a house opened in a folder that can be written (versions-store.ts inFolder). The places are those
 *  of io/register-file.ts registerOf: the first that exists, else the first. The browser cannot set a file's mode. */
export function folderWishes(source: Source): WishStore {
  const dir = source.dir!, root = source.project?.root;
  const places: Place[] = [...(root ? [{ root, path: ['private', 'register.json'] }] : []), { root: dir, path: ['register.json'] },
    { root: root ?? dir, path: ['out', 'register.json'] }];
  /** The path as the person knows it, from the folder they opened. */
  const nameOf = async (p: Place) => {
    const down = root && p.root === dir ? await root.resolve(dir) : null;
    return [...(down ?? []), ...p.path].join('/');
  };
  const find = async (): Promise<{ place: Place; text: string | null }> => {
    for (const place of places) { const text = await textAt(place); if (text !== null) return { place, text }; }
    return { place: places[0]!, text: null };
  };
  const parse = (text: string | null, file: string): unknown => {
    if (text === null) return null;
    try { return JSON.parse(text); } catch { throw new WishFailure(422, { unreadable: true, file }); }
  };
  const load = async (): Promise<WishState> => {
    const { place, text } = await find(), file = await nameOf(place);
    return { wishes: listedWishes(parse(text, file)), file, exists: text !== null };
  };

  async function apply(swap: WishSwap): Promise<void> {
    for (let tries = 0; tries < 5; tries++) {
      const { place, text } = await find();
      let next: unknown;
      try { next = swapWish(parse(text, await nameOf(place)), swap.el, swap.before, swap.after); } catch (e) {
        if (e instanceof NotesError) throw new WishFailure(e.code === 'changed' ? 409 : 422, e.code === 'changed' ? await load() : {});
        throw e;
      }
      const folder = await folderOf(place, true), name = place.path.at(-1)!;
      const file = await folder.getFileHandle(name, { create: true });
      let written = false;
      try {
        const out = await file.createWritable();       // into a copy beside it, moved into place by close()
        try {
          await out.write(JSON.stringify(next, null, 1) + '\n');
          // changed by another program since it was read: read it again and make the one change there
          if (await (await file.getFile()).text() !== (text ?? '')) { await out.abort(); continue; }
          await out.close();
          written = true;
          return;
        } catch (e) { await out.abort().catch(() => {}); throw e; }
      } finally {
        // a file made only to be written is not left behind empty
        if (!written && text === null && !(await file.getFile()).size) await folder.removeEntry(name).catch(() => {});
      }
    }
    throw new WishFailure(500, {});
  }

  return {
    load,
    change: async (body) => {
      const swap = wishChange(body);
      // one write at a time, also with the same house in two tabs
      await navigator.locks.request('home-studio:wishes', () => apply(swap));
      return { ...await load(), undo: swap };
    },
  };
}
