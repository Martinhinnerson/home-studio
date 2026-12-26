// How a floor's straight walls lie against the walls of another floor of the same building (#774), and by how much
// to move one so that they line up. Outer walls are compared by their outer faces (floors often have walls of
// different thickness, flush outside with centre lines apart), inner walls by their centre lines. Floors of one
// building share their coordinates. Pure. Tested in test/floor-align.test.ts.
import type { Floor, House } from './spec.ts';
import { facesOut, outsideOf, type Outside, type PlanWall } from './outer-walls.ts';
import { referenceFloor, type OverlayWhich } from './overlay.ts';
import { wallLinesFromWalls, type P, type WallLine } from '../app/snap.ts';

/** Nearer than this is in line. */
export const IN_LINE = 0.005;
/** How far off a wall of the other floor may be to be compared at all. */
export const NEAR = 1;
/** A whole floor lists walls off by less than this; further out is meant. */
export const FLOOR_MAX = 0.5;
/** ... and ticks (moves, unless told otherwise) those off by no more than this. */
export const FLOOR_TICK = 0.2;
/** Parallel within half a degree. */
const PARALLEL = Math.sin(0.5 * Math.PI / 180);

export interface WallMatch {
  /** the other floor's wall ("main.walls[2]") */ ref: string;
  /** what was compared */ how: 'face' | 'centre';
  /** metres apart; for 'face' positive: this wall's outer face stands outside the other's */ off: number;
  /** the move that lines it up */ by: P;
}

interface Side extends WallLine { /** which side of from→to is outside: 1 left, -1 right; 0: an inner wall */ out: 1 | -1 | 0 }

const R6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
const cache = new WeakMap<Floor, Side[]>();

/** The floor's straight walls, each inner or outer, and which side of an outer one is outside. */
function sides(floor: Floor): Side[] {
  const hit = cache.get(floor);
  if (hit) return hit;
  const lines = wallLinesFromWalls(floor.walls);
  const plan = (w: WallLine): PlanWall => ({ a: w.from, b: w.to, t: w.thickness });
  const out: Outside | null = lines.length ? outsideOf(lines.map(plan)) : null;
  const mid: P = [0, 0];
  for (const w of lines) { mid[0] += (w.from[0] + w.to[0]) / 2 / lines.length; mid[1] += (w.from[1] + w.to[1]) / 2 / lines.length; }
  const list = lines.filter((w) => !w.arc).map((w): Side => {
    if (!w.outer && !facesOut(out!, plan(w))) return { ...w, out: 0 };
    const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), u: P = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L], d = w.thickness / 2 + out!.cell * 2.5;
    let vote = 0;
    for (const k of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const x = w.from[0] + u[0] * L * k, y = w.from[1] + u[1] * L * k;
      vote += Number(out!.at([x - u[1] * d, y + u[0] * d])) - Number(out!.at([x + u[1] * d, y - u[0] * d]));
    }
    // walls that close nothing in: the outside is away from the middle of the floor's walls
    if (!vote) vote = (w.from[0] - mid[0]) * -u[1] + (w.from[1] - mid[1]) * u[0];
    return { ...w, out: vote >= 0 ? 1 : -1 };
  });
  cache.set(floor, list);
  return list;
}

/** `own` against the nearest parallel wall of `others` that runs along it; null when none is within NEAR. */
function nearest(own: Side, others: Side[]): WallMatch | null {
  const L = Math.hypot(own.to[0] - own.from[0], own.to[1] - own.from[1]), u: P = [(own.to[0] - own.from[0]) / L, (own.to[1] - own.from[1]) / L];
  // the normal: outwards for an outer wall, left of from→to for an inner one
  const s = own.out || 1, n: P = [-u[1] * s, u[0] * s];
  let best: (WallMatch & { overlap: number }) | null = null;
  for (const r of others) {
    const M = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]), v: P = [(r.to[0] - r.from[0]) / M, (r.to[1] - r.from[1]) / M];
    if (Math.abs(u[0] * v[1] - u[1] * v[0]) > PARALLEL) continue;
    // an outer wall goes with an outer wall that faces the same way
    if (own.out && (!r.out || (-v[1] * r.out) * n[0] + (v[0] * r.out) * n[1] <= 0)) continue;
    const at = (p: P) => (p[0] - own.from[0]) * u[0] + (p[1] - own.from[1]) * u[1];
    const a = at(r.from), b = at(r.to), lo = Math.max(0, Math.min(a, b)), hi = Math.min(L, Math.max(a, b)), overlap = hi - lo;
    if (overlap < Math.min(0.3, L / 2, M / 2)) continue;
    const k = ((lo + hi) / 2 - a) / (b - a), q: P = [r.from[0] + (r.to[0] - r.from[0]) * k, r.from[1] + (r.to[1] - r.from[1]) * k];
    const across = (q[0] - own.from[0]) * n[0] + (q[1] - own.from[1]) * n[1];
    const move = own.out ? across + r.thickness / 2 - own.thickness / 2 : across;
    const off = own.out ? -move : Math.abs(move);
    if (Math.abs(move) > NEAR) continue;
    const gain = best ? Math.abs(best.off) - Math.abs(off) : 1;
    if (gain > 1e-4 || (gain > -1e-4 && overlap > best!.overlap)) best = { ref: r.src, how: own.out ? 'face' : 'centre', off: R6(off), by: [R6(n[0] * move), R6(n[1] * move)], overlap };
  }
  if (!best) return null;
  const { overlap: _, ...match } = best;
  return match;
}

const floorOf = (house: House, id: string) => house.floors.find((f) => f.id === id);

/** Wall `index` of floor `floor` against floor `other` (an id, or above/below); null: curved, or nothing near. */
export function wallAgainst(house: House, floor: string, index: number, other: OverlayWhich): WallMatch | null {
  const here = floorOf(house, floor), ref = referenceFloor(house, floor, other);
  if (!here || !ref || (here.building ?? null) !== (ref.building ?? null)) return null;
  const own = sides(here).find((w) => w.index === index);
  return own ? nearest(own, sides(ref)) : null;
}

export interface OffWall { wall: string; index: number; from: P; to: P; length: number; match: WallMatch }

/** The floor's outer walls that are off the other floor's by more than IN_LINE and less than FLOOR_MAX. */
export function outerWallsOff(house: House, floor: string, other: OverlayWhich): OffWall[] {
  const here = floorOf(house, floor), ref = referenceFloor(house, floor, other);
  if (!here || !ref || (here.building ?? null) !== (ref.building ?? null)) return [];
  const others = sides(ref);
  return sides(here).flatMap((w) => {
    const match = w.out ? nearest(w, others) : null;
    if (!match || Math.abs(match.off) <= IN_LINE || Math.abs(match.off) >= FLOOR_MAX) return [];
    return [{ wall: w.src, index: w.index, from: w.from, to: w.to, length: Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), match }];
  });
}

/** How many of the floor's outer walls have an outer wall of the other floor to be compared with. */
export function outerWallsCompared(house: House, floor: string, other: OverlayWhich): number {
  const here = floorOf(house, floor), ref = referenceFloor(house, floor, other);
  if (!here || !ref || (here.building ?? null) !== (ref.building ?? null)) return 0;
  const others = sides(ref);
  return sides(here).filter((w) => w.out && nearest(w, others)).length;
}
