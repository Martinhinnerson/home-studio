// Where a home can stand wholly inside its building (#917): against the outer walls, not a centimetre through them, and
// where most of its windows look out. Pure. Only for a home in a building: placing a house on the map (map-fit.ts) goes by
// the outlines' likeness instead, and lets a map's wall be half a metre off.
import type { P2 } from './spec.ts';
import { cleanRing, inOutline, mainDirection } from './map-fit.ts';

/** A window of the home: a point on the outside of its wall and the way out, in the home's own metres. */
export interface Look { at: P2; n: P2 }
/** The least there must be of the building before a window for it to look into the building instead of out, metres. */
export const LOOK_IN = 1;
const RAD = Math.PI / 180, SAME = 0.01, QUARTER = Math.PI / 2;

const turn = (p: P2, a: number): P2 => { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };
/** Whether a point is within `by` of a ring's line: most walls are passed over by their box alone. */
function on(p: P2, ring: readonly P2[], by: number): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[i + 1 < ring.length ? i + 1 : 0]!;
    if ((p[0] < a[0] - by && p[0] < b[0] - by) || (p[0] > a[0] + by && p[0] > b[0] + by) || (p[1] < a[1] - by && p[1] < b[1] - by) || (p[1] > a[1] + by && p[1] > b[1] + by)) continue;
    const dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy) <= by) return true;
  }
  return false;
}
/** Whether a window looks into the building: there is a metre or more of it before the outline is reached. */
export function looksIn(w: Look, ring: readonly P2[]): boolean {
  const p: P2 = [w.at[0] + w.n[0] * 0.01, w.at[1] + w.n[1] * 0.01];
  if (!inOutline(p, ring)) return false;
  let best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, ex = b[0] - a[0], ey = b[1] - a[1], den = w.n[0] * ey - w.n[1] * ex;
    if (Math.abs(den) < 1e-9) return;
    const qx = a[0] - p[0], qy = a[1] - p[1], far = (qx * ey - qy * ex) / den, s = (qx * w.n[1] - qy * w.n[0]) / den;
    if (far > -1e-6 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.min(best, Math.max(0, far));
  });
  return best !== Infinity && best >= LOOK_IN;
}

/** The home turned `theta` about `from`, which comes to stand at `at`: the windows that look in, and the share of its
 *  outer walls that stands on the building's. */
export interface Spot { theta: number; at: P2; inward: number; flush: number }
export interface SpotOptions {
  windows?: readonly Look[];
  /** the nearest place to this point, within `reach` metres, instead of the best one */
  near?: { at: P2; reach: number };
}
/** A window that looks in counts as this many metres further off, when the nearest place is looked for. */
const LOOK_COST = 2;

const uniq = (v: number[]) => [...v].sort((a, b) => a - b).filter((x, i, l) => !i || x - l[i - 1]! > 0.002);
/** The points every half metre along a ring, its corners among them. */
const along = (ring: readonly P2[]): P2[] => ring.flatMap((a, i) => {
  const b = ring[(i + 1) % ring.length]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
  return Array.from({ length: n }, (_, k): P2 => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
});

/** The best place wholly inside, the home turned `theta` and moved along the direction `base` (radians); null when it
 *  has none. */
export function spotInside(home: readonly P2[], building: readonly P2[], from: P2, theta: number, base: number, o: SpotOptions = {}): Spot | null {
  const own = cleanRing(building).map((p) => turn(p, -base));                      // the building square to the axes
  const put = (p: P2): P2 => turn([p[0] - from[0], p[1] - from[1]], theta - base);
  const h = cleanRing(home).map(put), pts = along(h);
  const looks = (o.windows ?? []).map((w): Look => ({ at: put(w.at), n: turn(w.n, theta - base) }));
  if (h.length < 3 || own.length < 3) return null;
  const goal = o.near && turn(o.near.at, -base);
  let best: (Spot & { score: number }) | null = null;
  const look = (x: number, y: number): void => {
    const far = goal ? Math.hypot(x - goal[0], y - goal[1]) : 0;
    if (goal && (far > o.near!.reach || (best && far >= best.score))) return;
    const ok = (p: P2) => { const q: P2 = [p[0] + x, p[1] + y]; return inOutline(q, own) || on(q, own, SAME); };
    if (!h.every(ok)) return;
    if (own.some((p) => { const q: P2 = [p[0] - x, p[1] - y]; return inOutline(q, h) && !on(q, h, SAME); })) return;
    if (!pts.every(ok)) return;
    const inward = looks.filter((w) => looksIn({ at: [w.at[0] + x, w.at[1] + y], n: w.n }, own)).length;
    if (best && !goal && inward - 1 > best.score) return;
    const flush = pts.filter((p) => on([p[0] + x, p[1] + y], own, 0.03)).length / pts.length;
    if (goal && flush < 0.1) return;
    const score = goal ? far + LOOK_COST * inward : inward - flush;
    if (!best || score < best.score - 1e-6) best = { theta, at: turn([x, y], base), inward, flush, score };
  };
  // each wall of the home to each corner of the building, along both ways; a few places between, for a slanting wall
  const tries = (i: 0 | 1): { walls: number[]; between: number[] } => {
    const b = uniq(own.map((p) => p[i])), all = uniq(h.map((p) => p[i])), v = all.length * b.length > 60 ? [all[0]!, all.at(-1)!] : all;
    const lo = b[0]! - all[0]!, hi = b.at(-1)! - all.at(-1)!;
    return { walls: uniq(b.flatMap((p) => v.map((q) => p - q))).filter((d) => d >= lo - SAME && d <= hi + SAME), between: hi > lo ? Array.from({ length: 13 }, (_, k) => lo + (hi - lo) * k / 12) : [] };
  };
  const xs = tries(0), ys = tries(1);
  for (const x of xs.walls) for (const y of ys.walls) look(x, y);
  if (!best) {
    for (const x of xs.walls) for (const y of [...ys.between, ...(goal ? [goal[1]] : [])]) look(x, y);
    for (const y of ys.walls) for (const x of [...xs.between, ...(goal ? [goal[0]] : [])]) look(x, y);
  }
  if (!best && !goal) for (const x of xs.between) for (const y of ys.between) look(x, y);
  if (!best) return null;
  const { score: _, ...spot } = best as Spot & { score: number };
  return spot;
}

/** The directions the building's walls run in, radians, each once: the main one, then those of its longest walls. */
export function wallDirections(building: readonly P2[], most = 4): number[] {
  const b = cleanRing(building), out = [mainDirection(b)];
  const walls = b.map((p, i) => { const q = b[(i + 1) % b.length]!; return { long: Math.hypot(q[0] - p[0], q[1] - p[1]), a: Math.atan2(q[1] - p[1], q[0] - p[0]) }; });
  for (const w of walls.filter((x) => x.long >= 2).sort((x, y) => y.long - x.long)) {
    if (out.length >= most) break;
    // the same line a quarter round is the same direction; the one nearest the main direction, so four turns stay four
    const a = w.a - Math.round((w.a - out[0]!) / QUARTER) * QUARTER;
    if (out.every((d) => Math.abs(d - a) > 0.1 * RAD)) out.push(a);
  }
  return out;
}

/** The home in each of its four turns, or null for a turn in which it fits nowhere. */
export function spotsInside(home: readonly P2[], building: readonly P2[], from: P2, windows: readonly Look[] = []): (Spot | null)[] {
  const own = mainDirection(cleanRing(home)), bases = wallDirections(building);
  return [0, 1, 2, 3].map((k) => {
    let best: Spot | null = null;
    for (const base of bases) {
      const s = spotInside(home, building, from, base - own + k * QUARTER, base, { windows });
      if (s && (!best || s.inward < best.inward || (s.inward === best.inward && s.flush > best.flush + 0.01))) best = s;
    }
    return best;
  });
}
