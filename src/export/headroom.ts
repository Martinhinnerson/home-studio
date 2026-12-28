// Usable headroom under a sloping ceiling, for the drawings: the line where the ceiling is 1.9 m above the
// floor, and each room's floor area with at least that. The areas are the build's `area_190` (the same 5 cm
// sampling as geom/floor.ts headroom()). Ported from ha-home-studio's drawings/plans.py. Metres, plan coordinates.

import type { Floor, House } from '../core/spec.ts';
import { ceilingOf } from '../geom/site.ts';
import { onRoomFloor } from '../geom/stairwell.ts';
import { pyRound } from './elements.ts';

export const HEADROOM = 1.9;
const STEP = 0.05;
type P = [number, number];

export interface Headroom {
  lines: P[][];                    // polylines where the ceiling is HEADROOM high
  areas: Map<string, number>;      // room key -> m² with at least HEADROOM
}

/** null for a flat ceiling. */
export function headroomOf(floor: Floor, house: House): Headroom | null {
  const ceil = ceilingOf(floor, house)?.ceil;
  if (!ceil || !floor.walls.length) return null;
  const areas = new Map<string, number>();
  for (const room of floor.rooms) {
    let n = 0;
    const on = onRoomFloor(floor, room);
    for (const [x0, y0, x1, y1] of room.rects) {
      const nx = pyRound((x1 - x0) / STEP), ny = pyRound((y1 - y0) / STEP);
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const x = x0 + (i + .5) * STEP, y = y0 + (j + .5) * STEP;
        if (on(x, y) && ceil(x, y) >= HEADROOM) n++;
      }
    }
    areas.set(room.key, n * STEP * STEP);
  }
  const xs = floor.walls.flatMap((w) => [w.rect[0], w.rect[2]]), ys = floor.walls.flatMap((w) => [w.rect[1], w.rect[3]]);
  const gx = Math.min(...xs), gy = Math.min(...ys);
  const nx = Math.ceil((Math.max(...xs) - gx) / STEP), ny = Math.ceil((Math.max(...ys) - gy) / STEP);
  const v: number[][] = [];
  for (let j = 0; j <= ny; j++) v.push(Array.from({ length: nx + 1 }, (_, i) => ceil(gx + i * STEP, gy + j * STEP) - HEADROOM));

  // marching squares: each cell's crossings, in pairs
  const segs: [P, P][] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c: P[] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], pts: P[] = [];
    for (let k = 0; k < 4; k++) {
      const [ai, aj] = c[k], [bi, bj] = c[(k + 1) % 4], a = v[aj][ai], b = v[bj][bi];
      if ((a >= 0) === (b >= 0)) continue;
      const t = a / (a - b);
      pts.push([gx + (ai + t * (bi - ai)) * STEP, gy + (aj + t * (bj - aj)) * STEP]);
    }
    for (let k = 0; k + 1 < pts.length; k += 2) segs.push([pts[k], pts[k + 1]]);
  }
  return { lines: chain(segs), areas };
}

/** Joins the pieces end to end, so that a dashed stroke runs on. */
function chain(segs: [P, P][]): P[][] {
  const key = (p: P) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  const ends = new Map<string, number[]>();
  segs.forEach((s, k) => { for (const p of s) ends.set(key(p), [...ends.get(key(p)) ?? [], k]); });
  const used = new Set<number>(), out: P[][] = [];
  segs.forEach((s, k) => {
    if (used.has(k)) return;
    used.add(k);
    const line: P[] = [...s];
    for (const forward of [true, false]) {
      for (;;) {
        const tip = forward ? line[line.length - 1] : line[0];
        const m = ends.get(key(tip))?.find((x) => !used.has(x));
        if (m === undefined) break;
        used.add(m);
        const [p, q] = segs[m], next = key(p) === key(tip) ? q : p;
        if (forward) line.push(next); else line.unshift(next);
      }
    }
    out.push(line);
  });
  return out;
}
