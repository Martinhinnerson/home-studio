// "Open recent" (#398): the files and folders opened last, kept as file handles in this browser. Only where the
// browser has handles (Chrome, Edge). Examples, archives and the practice house have no handle and are never listed.

import type { Source } from './files.ts';
import { tx } from './idb.ts';

export interface RecentEntry {
  id: string;
  kind: 'file' | 'folder';
  name: string;                 // the project's name, else the house file's
  folder: string;               // the folder's name; '' for a single file
  file: string;                 // the house file's name
  opened: number;
  pinned?: boolean;
  picture?: string;             // a small plan (SVG), made here when it was opened or saved (#305)
  projectId?: string;
  text?: string;                // the house as it was last read or saved here, for a tab that may not read it now (#821)
  handle: FileSystemFileHandle | FileSystemDirectoryHandle;
}

export const RECENT_MAX = 10;
export const PIN_MAX = 10;
const w = globalThis as any;
export const canRecent = typeof w.showOpenFilePicker === 'function' || typeof w.showDirectoryPicker === 'function';

/** The list with `entry` added: newest first, the pinned ones and at most RECENT_MAX others. `same` are the ids that
 *  point where it does. `drop` are the ids to delete. */
export function recentAfter<T extends { id: string; opened: number; pinned?: boolean }>(list: readonly T[], entry: T, same: ReadonlySet<string>): { keep: T[]; drop: string[] } {
  const all = [entry, ...list.filter((e) => !same.has(e.id) && e.id !== entry.id)].sort((a, b) => b.opened - a.opened);
  let others = 0;
  const keep = all.filter((e) => e.pinned || others++ < RECENT_MAX);
  return { keep, drop: list.filter((e) => !keep.some((k) => k.id === e.id)).map((e) => e.id) };
}

export async function listRecent(): Promise<RecentEntry[]> {
  if (!canRecent) return [];
  const all = await tx<RecentEntry[]>('recent', 'readonly', (s) => s.getAll());
  return all.sort((a, b) => b.opened - a.opened);
}
export const removeRecent = (id: string) => tx<void>('recent', 'readwrite', (s) => s.delete(id));
export const clearRecent = () => tx<void>('recent', 'readwrite', (s) => s.clear());

/** Where a source can be opened again from, or null when it has no real handle. */
async function place(source: Source): Promise<Pick<RecentEntry, 'kind' | 'handle' | 'name' | 'folder' | 'file'> | null> {
  const file = source.handle;
  if (typeof w.FileSystemFileHandle !== 'function' || !(file instanceof w.FileSystemFileHandle)) return null;
  const dir = source.project?.root ?? source.dir;
  // after Save As the house may have left the folder it was opened from
  if (dir && (source.project || (await dir.resolve(file!))?.length === 1)) {
    return { kind: 'folder', handle: dir, name: source.project?.name ?? file!.name, folder: dir.name, file: file!.name };
  }
  return { kind: 'file', handle: file!, name: file!.name, folder: '', file: file!.name };
}

/** A full or blocked browser keeps the entry without its picture rather than not at all. */
async function put(entry: RecentEntry): Promise<void> {
  try { await tx<void>('recent', 'readwrite', (s) => s.put(entry, entry.id)); } catch (error) {
    if (!entry.picture && !entry.text) throw error;
    const { picture: _, text: __, ...rest } = entry;
    await tx<void>('recent', 'readwrite', (s) => s.put(rest, rest.id));
  }
}
export const putBack = async (entries: readonly RecentEntry[]): Promise<void> => { for (const e of entries) await put(e); };
export const setPinned = (entry: RecentEntry, pinned: boolean) => put({ ...entry, pinned });

/** The entries that point where `at` does. */
async function sameAs(list: readonly RecentEntry[], at: Pick<RecentEntry, 'kind' | 'handle'>): Promise<RecentEntry[]> {
  const same: RecentEntry[] = [];
  for (const e of list) if (e.kind === at.kind && await e.handle.isSameEntry(at.handle).catch(() => false)) same.push(e);
  return same;
}

/** Put a source at the top of the list. Does nothing for one without a handle. `replaces` is the entry whose folder
 *  or file was chosen again: its pin and picture go on. The same place keeps its id (tabs know it by that, #821); null
 *  when it is not in the list. */
export async function rememberRecent(source: Source, o: { picture?: string; replaces?: string; text?: string } = {}, now = Date.now()): Promise<string | null> {
  if (!canRecent) return null;
  const at = await place(source);
  if (!at) return null;
  const list = await listRecent();
  const same = await sameAs(list, at), old = [...same, ...list.filter((e) => e.id === o.replaces)];
  const picture = o.picture || old.find((e) => e.picture)?.picture;
  const entry: RecentEntry = { id: same[0]?.id ?? o.replaces ?? crypto.getRandomValues(new Uint32Array(4)).join('-'), opened: now, ...at, ...(o.text !== undefined ? { text: o.text } : {}),
    ...(picture ? { picture } : {}), ...(old.some((e) => e.pinned) ? { pinned: true } : {}), ...(source.project ? { projectId: source.project.id } : {}) };
  const { drop } = recentAfter(list, entry, new Set(old.map((e) => e.id)));
  for (const id of drop) await removeRecent(id);
  await put(entry);
  return entry.id;
}

/** The house was saved: its card gets the new plan, and stays where it is in the list. */
export async function repicture(source: Source, picture: string, text: string): Promise<void> {
  if (!canRecent) return;
  const at = await place(source);
  if (at) for (const e of await sameAs(await listRecent(), at)) await put({ ...e, text, ...(picture ? { picture } : {}) });
}
