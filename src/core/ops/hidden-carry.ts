// Wires and pipes drawn on the plan (hidden runs with a `path`, #654) under the two edits that move walls in place without
// moving a whole floor: group.move and structure.mirror. A run goes along when every point of its path is in what moves,
// and stays (reported) when only part of it is. building.move and .turn need none of this (src/core/building-shift.ts),
// and a run in a wall is measured along its wall, so it follows by itself; a mirror only swaps its `side`.
import type { HouseDocument } from '../document.ts';
import { DEFAULTS } from '../normalize.ts';
import { parseRun } from '../hidden.ts';
import type { P2 } from '../spec.ts';

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

export interface Seg { a: P2; b: P2; u: P2; length: number; t: number }
export function segment(raw: any, floor: any, w: any): Seg {
  const [a, b]: P2[] = Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
  const key = !Array.isArray(w) && w.outer ? 'outer_wall' : 'wall';
  const t = Number((!Array.isArray(w) && w.thickness) || floor[key] || raw.defaults?.[key] || DEFAULTS[key]);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  return { a, b, u: [(b[0] - a[0]) / length, (b[1] - a[1]) / length], length, t };
}
export const rect = (r: number[]): P2[] => [[r[0]!, r[1]!], [r[2]!, r[1]!], [r[2]!, r[3]!], [r[0]!, r[3]!]];
export const rings = (r: any): P2[][] => (Array.isArray(r?.points) ? [r.points.map((p: any) => [+p[0], +p[1]] as P2)] : (r?.rects ?? []).map((x: any) => rect(x.map(Number))));
function inRing(p: P2, ring: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const inside = (p: P2, room: any) => rings(room).some((ring) => inRing(p, ring));
/** Distance from `p` to the wall's centre line, no further than its ends. */
export function from(s: Seg, p: P2): number {
  const v: P2 = [p[0] - s.a[0], p[1] - s.a[1]], at = Math.max(0, Math.min(s.length, v[0] * s.u[0] + v[1] * s.u[1]));
  return Math.hypot(v[0] - s.u[0] * at, v[1] - s.u[1] * at);
}

/** The floor's path runs, split by `covered`: all of the path (looked at every 5 cm), or only part of it. */
export function pathRuns(floor: any, covered: (p: P2) => boolean): { whole: number[]; partly: string[] } {
  const whole: number[] = [], partly: string[] = [];
  list(floor?.hidden).forEach((run, i) => {
    const path: P2[] = list(run?.path);
    if (!path.length) return;
    let some = false, every = true;
    path.forEach((p, k) => {
      const q = path[k + 1] ?? p, n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.05));
      for (let j = 0; j <= n; j++) { if (covered([p[0] + ((q[0] - p[0]) * j) / n, p[1] + ((q[1] - p[1]) * j) / n])) some = true; else every = false; }
    });
    if (every) whole.push(i); else if (some) partly.push(String(run.id));
  });
  return { whole, partly };
}

/** Writes new places for those runs' paths. A confirmed position needs its unlock: the certainty guard sees to it. */
export function movePaths(doc: HouseDocument, fi: number, which: number[], to: (p: P2) => P2): string[] {
  return which.map((i) => {
    const entry = doc.raw().floors[fi].hidden[i];
    const before = parseRun(entry, `hidden run ${entry.id}`);
    const path = before.path!.map((p) => to(p).map(r3) as P2);
    const at = ['floors', fi, 'hidden', i];
    path.forEach((p, k) => { if (String(p) !== String(before.path![k])) doc.set([...at, 'path', k], p); });
    return before.id;
  });
}

/** After a group.move by `by`: the path runs that stand wholly in the walls and rooms that moved as they were (a stretched
 *  one did not). When every wall of the floor did, the whole floor's drawing moved and so do all its runs. */
export function followMovedWalls(doc: HouseDocument, was: any, by: P2): { runs?: string[]; runs_left?: string[] } {
  const runs: string[] = [], left: string[] = [];
  const shifted = (a: P2[], b: P2[]) => a.length === b.length && a.every((p, i) => Math.abs(b[i]![0] - p[0] - by[0]) < 0.002 && Math.abs(b[i]![1] - p[1] - by[1]) < 0.002);
  if (Math.hypot(by[0], by[1]) < 5e-4) return {};
  list(was.floors).forEach((floor, fi) => {
    if (!list(floor?.hidden).some((r) => r?.path)) return;
    const now = doc.raw(), after = now.floors[fi];
    const segs = list(floor.walls).map((w) => segment(was, floor, w));
    const moved = segs.map((s, w) => { const n = segment(now, after, after.walls[w]); return shifted([s.a, s.b], [n.a, n.b]); });
    if (!moved.some(Boolean)) return;
    const walls = segs.filter((_, w) => moved[w]);
    const rooms = list(floor.rooms).map((r, i) => ({ r, moved: shifted(rings(r).flat(), rings(after.rooms[i]).flat()) }));
    const found = pathRuns(floor, (p) => walls.length === segs.length || rooms.some((x) => x.moved && inside(p, x.r))
      || (walls.some((s) => from(s, p) <= s.t / 2 + 0.05) && !rooms.some((x) => !x.moved && inside(p, x.r))));
    runs.push(...movePaths(doc, fi, found.whole, (p) => [p[0] + by[0], p[1] + by[1]]));
    left.push(...found.partly);
  });
  return { ...(runs.length ? { runs } : {}), ...(left.length ? { runs_left: left } : {}) };
}
