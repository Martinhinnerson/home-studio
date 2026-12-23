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
  handle: FileSystemFileHandle | FileSystemDirectoryHandle;
}

export const RECENT_MAX = 10;
const w = globalThis as any;
export const canRecent = typeof w.showOpenFilePicker === 'function' || typeof w.showDirectoryPicker === 'function';

/** The list with `entry` added: newest first, at most RECENT_MAX. `same` are the ids that point where it does.
 *  `drop` are the ids to delete. */
export function recentAfter<T extends { id: string; opened: number }>(list: readonly T[], entry: T, same: ReadonlySet<string>): { keep: T[]; drop: string[] } {
  const all = [entry, ...list.filter((e) => !same.has(e.id) && e.id !== entry.id)].sort((a, b) => b.opened - a.opened);
  const keep = all.slice(0, RECENT_MAX);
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

/** Put a source at the top of the list. Does nothing for one without a handle. */
export async function rememberRecent(source: Source, now = Date.now()): Promise<void> {
  if (!canRecent) return;
  const at = await place(source);
  if (!at) return;
  const list = await listRecent();
  const same = new Set<string>();
  for (const e of list) if (e.kind === at.kind && await e.handle.isSameEntry(at.handle).catch(() => false)) same.add(e.id);
  const entry: RecentEntry = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), opened: now, ...at };
  const { drop } = recentAfter(list, entry, same);
  for (const id of drop) await removeRecent(id);
  await tx<void>('recent', 'readwrite', (s) => s.put(entry, entry.id));
}
