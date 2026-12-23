// The last camera of each house, kept in this browser (#387). Never written to the house file. Anything stored
// that no longer reads as a view is ignored.
import type { SavedView } from '../viewer/contract.ts';
import type { StorageLike } from '../viewer/view-store.ts';
import { viewOf } from '../core/views.ts';

/** One key per house: the project's id (#398), else the example's name, else the file's and the house's names. */
export function cameraKey(source: { example?: string; name?: string; project?: { id: string } } | null | undefined, house: unknown): string {
  if (source?.project) return `home-studio:camera:project:${source.project.id}`;
  return 'home-studio:camera:' + (source?.example ? `example:${source.example}` : `${source?.name ?? 'house.yaml'}:${String(house ?? '')}`);
}

export function readLast(store: StorageLike | null | undefined, key: string): SavedView | null {
  try { const text = store?.getItem(key); return text ? viewOf(JSON.parse(text), 'last') : null; } catch { return null; }
}

export function writeLast(store: StorageLike | null | undefined, key: string, view: SavedView): void {
  try { store?.setItem(key, JSON.stringify(view)); } catch { /* private mode, full */ }
}
