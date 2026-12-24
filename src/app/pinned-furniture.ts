// "Pinned" on the Furniture tab (#342): the types, models and own pieces the person starred, in the order they were
// pinned. Kept in the browser like "Recently placed" (recent-furniture.ts), whose entries these are. An entry whose
// model is gone (but one house's own, left out while another is open) is never dropped: it is shown as missing until the person removes it (a server may bring it back).
import { HOUSE_MODEL } from '../core/model-spec.ts';
import { entry, locate, recentKey, type Placeable, type Recent, type RecentSources } from './recent-furniture.ts';

/** `name`: what it was called when pinned, only to show an entry that is missing. */
export interface Pin extends Recent { name?: string }

/** The stored text as a list; anything broken is left out. No cap: nothing pinned falls off. */
export function parsePinned(text: string | null): Pin[] {
  let v: unknown;
  try { v = JSON.parse(text ?? '[]'); } catch { return []; }
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.flatMap((x) => {
    const r = entry(x);
    if (!r || seen.has(recentKey(r))) return [];
    seen.add(recentKey(r));
    const name = (x as { name?: unknown } | null)?.name;
    return [typeof name === 'string' && name ? { ...r, name } : r];
  });
}

/** What a card places, as one pin however the card came by it: a Library model at its own size says no size. */
export function pinOf(r: Recent, library: readonly { model: string; size: readonly number[] }[]): Recent {
  const own = r.size && library.find((x) => x.model === r.model)?.size.join('x') === r.size.join('x');
  return own ? { type: r.type, model: r.model } : r;
}

export const isPinned = (list: readonly Pin[], r: Recent): boolean => list.some((x) => recentKey(x) === recentKey(r));

/** Pin it (last), or unpin it when it is pinned. */
export function togglePin(list: readonly Pin[], r: Recent, name: string): Pin[] {
  return isPinned(list, r) ? list.filter((x) => recentKey(x) !== recentKey(r)) : [...list, { ...r, name }];
}

export type Pinned<L, H, M> = Placeable<L, H, M> | { entry: Pin; kind: 'missing' };

export function pinnedRows<L extends { model: string }, H extends { model: string }, M extends { id: string }>(
  list: readonly Pin[], have: RecentSources<L, H, M>): Pinned<L, H, M>[] {
  return list.flatMap((r): Pinned<L, H, M>[] => { const found = locate(r, have); return found ? [found] : r.model?.startsWith(HOUSE_MODEL) ? [] : [{ entry: r, kind: 'missing' }]; });      // another house's own model: not missing, elsewhere
}
