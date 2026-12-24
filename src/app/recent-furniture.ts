// "Recently placed" on the Furniture tab (#341): what was really placed (a type, a model at its size, or one of the
// person's own pieces), newest first. Only ids and sizes are stored, never names: those are looked up (and
// translated) when the row is shown, and an entry whose model or piece is gone is left out. Kept in the browser.
import { HOUSE_MODEL } from '../core/model-spec.ts';

export interface Recent { type: string; model?: string; size?: number[]; piece?: string }
/** Stored; more than are shown, so entries only another house has do not push this one's out. */
export const RECENT_STORED = 12;
export const RECENT_SHOWN = 6;

const sizeOf = (v: unknown): number[] | undefined =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0) ? [...v] : undefined;

/** One entry as stored; a plain string is the old form (a type). */
export function entry(v: unknown): Recent | null {
  if (typeof v === 'string') return v ? { type: v } : null;
  if (!v || typeof v !== 'object') return null;
  const { type, model, size, piece } = v as Record<string, unknown>;
  if (typeof type !== 'string' || !type) return null;
  if (typeof piece === 'string' && piece) return { type, piece };
  const s = sizeOf(size);
  return { type, ...(typeof model === 'string' && model ? { model } : {}), ...(s ? { size: s } : {}) };
}

export const recentKey = (r: Recent): string => r.piece ? `mine:${r.piece}` : [r.type, r.model ?? '', r.size?.join('x') ?? ''].join('|');

/** The stored text as a list; anything broken is left out. */
export function parseRecent(text: string | null): Recent[] {
  let v: unknown;
  try { v = JSON.parse(text ?? '[]'); } catch { return []; }
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.flatMap((x) => {
    const r = entry(x);
    if (!r || seen.has(recentKey(r))) return [];
    seen.add(recentKey(r));
    return [r];
  }).slice(0, RECENT_STORED);
}

/** The list with this one first. `extra` and `piece` are what the placement tool was given. */
export function addRecent(list: Recent[], type: string, extra?: Record<string, unknown>, piece?: string): Recent[] {
  const r = entry({ type, model: extra?.model, size: extra?.size, piece });
  return r ? [r, ...list.filter((x) => recentKey(x) !== recentKey(r))].slice(0, RECENT_STORED) : list;
}

export interface RecentSources<L, H, M> {
  /** The catalogue's types; anything else cannot be placed. */
  types: ReadonlySet<string>;
  library: readonly L[];
  /** The open house's `models:`. */
  models: Record<string, unknown>;
  /** The models the open house's furniture uses. */
  used: readonly H[];
  mine: readonly M[];
  /** A kit model the program ships. */
  kit: (model: string) => boolean;
}

export type Placeable<L, H, M> = { entry: Recent } & (
  | { kind: 'type' } | { kind: 'library'; model: L } | { kind: 'house'; used?: H } | { kind: 'kit' } | { kind: 'mine'; piece: M });

/** Where an entry comes from now, or null when its model, piece or type is gone. */
export function locate<L extends { model: string }, H extends { model: string }, M extends { id: string }>(
  r: Recent, have: RecentSources<L, H, M>): Placeable<L, H, M> | null {
  if (r.piece) { const piece = have.mine.find((e) => e.id === r.piece); return piece ? { entry: r, kind: 'mine', piece } : null; }
  if (!have.types.has(r.type)) return null;
  const m = r.model;
  if (!m) return { entry: r, kind: 'type' };
  if (m.startsWith('lib:')) { const model = have.library.find((x) => x.model === m); return model ? { entry: r, kind: 'library', model } : null; }
  const used = have.used.find((x) => x.model === m);
  if (m.startsWith(HOUSE_MODEL)) return Object.hasOwn(have.models, m.slice(HOUSE_MODEL.length)) ? { entry: r, kind: 'house', used } : null;
  if (used) return { entry: r, kind: 'house', used };
  return have.kit(m) ? { entry: r, kind: 'kit' } : null;
}

/** The entries that can be placed now, at most `max`, each with where it comes from. */
export function availableRecent<L extends { model: string }, H extends { model: string }, M extends { id: string }>(
  list: Recent[], have: RecentSources<L, H, M>, max = RECENT_SHOWN): Placeable<L, H, M>[] {
  return list.flatMap((r) => locate(r, have) ?? []).slice(0, max);
}
