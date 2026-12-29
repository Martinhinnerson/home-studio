// How far round the house the neighbours, the land, open water and the map are drawn (#894). Pure: no three.js, no
// DOM. Without a chosen distance everything keeps its own usual reach; with one they all end there together, metres
// from the plot's edge, whole up to WHOLE of it and then fading out.
import { ringDistance, type P2 } from './neighbours.ts';

/** The distances a person can choose (m); any other from 20 to 1000 works too. */
export const AROUND_STEPS = [50, 100, 150, 200, 300, 400, 500] as const;
/** The share of a chosen distance that is whole, before the fade. */
export const WHOLE = 0.65;
/** At most this many neighbouring buildings are drawn: the nearest. */
export const MOST_NEIGHBOURS = 1500;
/** How far from site.geo's point the build keeps neighbours when nobody asks for more (m). */
export const CONTEXT_RADIUS = 300;

/** A chosen distance in metres (20 to 1000), or null: each its usual one. */
export function aroundDistance(v: unknown): number | null {
  const n = typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(1000, Math.max(20, n)) : null;
}

/** 1 up to WHOLE of `R`, easing to 0 at `R`: how much is seen `d` metres from the plot's edge. */
export function aroundAlpha(d: number, R: number): number {
  const k = Math.min(1, Math.max(0, (R - d) / (R * (1 - WHOLE))));
  return k * k * (3 - 2 * k);
}

/** How far from the anchor neighbours must be read for a chosen distance from the plot's edge. */
export function contextReach(distance: number | null, anchor: P2, plot: readonly number[]): number {
  if (distance === null) return CONTEXT_RADIUS;
  const far = Math.max(...[plot[0], plot[2]].flatMap((x) => [plot[1], plot[3]].map((y) => Math.hypot(x - anchor[0], y - anchor[1]))));
  return Math.max(CONTEXT_RADIUS, distance + far);
}

/** The buildings within `R` metres of the plot's outline with their distance, the nearest MOST_NEIGHBOURS of them in
 *  the order they came, and how many there were. */
export function neighboursWithin<B extends { p: readonly P2[] }>(list: readonly B[], ring: readonly P2[] | null, R: number, most = MOST_NEIGHBOURS): { shown: { b: B; d: number }[]; total: number } {
  const all = list.map((b) => ({ b, d: ring ? ringDistance(b.p, ring) : 0 })).filter((x) => x.d < R);
  if (all.length <= most) return { shown: all, total: all.length };
  const near = new Set([...all].sort((a, b) => a.d - b.d).slice(0, most));
  return { shown: all.filter((x) => near.has(x)), total: all.length };
}
