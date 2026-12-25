// A floor's base slab (#144): a walled space no room covers (a shaft in the basement) still gets a
// floor. The grid the walls and rooms make is flood-filled from outside the outer walls; the cells
// that stay enclosed, are under no wall, no room and no stairwell opening are the slab's rects.
// Rooms keep painting their own floor, so a house whose rooms cover everything gets no slab.
import type { Floor } from '../core/spec.ts';
import { merge } from './stairwell.ts';
import { flatWalls } from './arc.ts';

type R = [number, number, number, number];
type V2 = [number, number];
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

function inPoly(p: V2, poly: V2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** The rects of enclosed floor no room, wall or stairwell opening covers; [] when there is no outer wall.
 *  `anyWalls`: walls not marked outer enclose too (the ground over a lower floor's space is cut away, #555). */
export function baseSlabRects(f: Pick<Floor, 'walls' | 'rooms' | 'wells'>, anyWalls = false): R[] {
  if (!f.walls.some((w) => w.outer || anyWalls)) return [];
  const walls = flatWalls(f.walls).map((w) => w.rect as R);   // a curved wall by its chord pieces (#476), not its box
  const wells = (f.wells ?? []).flatMap((w) => w.rects as R[]);
  const xs = [...new Set(walls.flatMap((r) => [r4(r[0]), r4(r[2])]))].sort((a, b) => a - b);
  const ys = [...new Set(walls.flatMap((r) => [r4(r[1]), r4(r[3])]))].sort((a, b) => a - b);
  for (const rm of f.rooms) for (const r of rm.rects) { xs.push(r4(r[0]), r4(r[2])); ys.push(r4(r[1]), r4(r[3])); }
  for (const r of wells) { xs.push(r4(r[0]), r4(r[2])); ys.push(r4(r[1]), r4(r[3])); }
  const ux = [...new Set(xs)].sort((a, b) => a - b), uy = [...new Set(ys)].sort((a, b) => a - b);
  const nx = ux.length - 1, ny = uy.length - 1;
  if (nx < 1 || ny < 1) return [];
  const mid = (i: number, j: number): V2 => [(ux[i] + ux[i + 1]) / 2, (uy[j] + uy[j + 1]) / 2];
  const hit = (p: V2, r: R) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3];
  const wall = (i: number, j: number) => walls.some((r) => hit(mid(i, j), r));
  // flood from the cells on the grid's border through cells that are not wall: the outside
  const out = new Set<number>(), key = (i: number, j: number) => j * nx + i;
  const stack: [number, number][] = [];
  for (let i = 0; i < nx; i++) stack.push([i, 0], [i, ny - 1]);
  for (let j = 0; j < ny; j++) stack.push([0, j], [nx - 1, j]);
  while (stack.length) {
    const [i, j] = stack.pop()!;
    if (i < 0 || j < 0 || i >= nx || j >= ny || out.has(key(i, j)) || wall(i, j)) continue;
    out.add(key(i, j));
    stack.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  const rects: R[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (out.has(key(i, j)) || wall(i, j)) continue;
    const c = mid(i, j);
    if (f.rooms.some((rm) => (rm.points?.length ? inPoly(c, rm.points as V2[]) : rm.rects.some((r) => hit(c, r as R))))) continue;
    if (wells.some((r) => hit(c, r))) continue;
    rects.push([ux[i], uy[j], ux[i + 1], uy[j + 1]]);
  }
  return rects.length ? merge(rects) : [];
}
