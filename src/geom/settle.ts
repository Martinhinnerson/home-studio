// Buildings and the ground (#158, docs/terrain-plan.md): where a building's base floor stands against sloped ground.
// Read-only over the solved terrain (src/geom/terrain.ts). Heights are absolute (world z), like floor.z.
import type { Floor, House, Rect, Side } from '../core/spec.ts';
import { outerSide } from './outer-side.ts';
import { toSite, type SiteFrame } from '../core/frame.ts';
import { groundAt, solveTerrain } from './terrain.ts';

type SiteLike = Parameters<typeof solveTerrain>[0];

/** The floors of the house (building null) or of one detached building, lowest first. */
export function stackFloors(floors: Floor[], building: string | null): Floor[] {
  return floors.filter((f) => (building ? f.building === building : !f.building)).sort((a, b) => a.z - b.z);
}

/** The floor whose footprint sits on the ground: the lowest at or above z = 0 (the lowest of all if none). The
 *  same rule as the house's footprint in normalize. */
export function baseFloorOf(stack: Floor[], building: string | null): Floor {
  if (building) return stack[0];
  const above = stack.filter((f) => f.z >= -1e-6);
  return (above.length ? above : stack)[0];
}

/** A basement where it stands: the ground round it (the average under its outline) is above the middle of its height.
 *  Levels are the site's, so a level of 0 says nothing on its own: a ground floor on low ground lies far below it. */
export function isBasement(f: Floor, site: SiteLike): boolean {
  const box = floorBox(f);
  if (!box) return false;
  const grid = solveTerrain(site);
  let level = site.grade;
  if (grid) {
    const [x0, y0, x1, y1] = box, at = [0, 0.25, 0.5, 0.75, 1];
    level = at.reduce((s, u) => s + at.reduce((a, v) => a + groundAt(grid, ...toSite(f.frame, [x0 + (x1 - x0) * u, y0 + (y1 - y0) * v])), 0), 0) / (at.length * at.length);
  }
  return level > f.z + f.height / 2 - 0.05;
}

/** The ground floor of the house (building null) or of a detached building: its lowest floor with walls that is not
 *  a basement where it stands (the lowest of all if every one is). What sizes, footprints and "Go inside" go by. */
export function groundFloorOf(floors: Floor[], building: string | null, site: SiteLike): Floor | undefined {
  const stack = stackFloors(floors, building), walled = stack.filter((f) => f.walls.length), pool = walled.length ? walled : stack;
  return pool.find((f) => !isBasement(f, site)) ?? pool[0];
}

/** The outer walls' bounding box of a floor (all its walls when none is outer), or null with no walls. */
export function floorBox(f: Floor): Rect | null {
  let rects = f.walls.filter((w) => w.outer).map((w) => w.rect);
  if (!rects.length) rects = f.walls.map((w) => w.rect);
  if (!rects.length) return null;
  return [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
}

/** The highest ground under a rectangle (of a building with `frame`: in its own coordinates): flat sites give site.grade. */
export function highestGround(site: SiteLike, rect: Rect, frame?: SiteFrame): number {
  const grid = solveTerrain(site);
  if (!grid) return site.grade;
  const [x0, y0, x1, y1] = rect;
  const nx = Math.min(80, Math.max(2, Math.ceil((x1 - x0) / 0.25) + 1)), ny = Math.min(80, Math.max(2, Math.ceil((y1 - y0) / 0.25) + 1));
  let best = -Infinity;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    best = Math.max(best, groundAt(grid, ...toSite(frame, [x0 + ((x1 - x0) * i) / (nx - 1), y0 + ((y1 - y0) * j) / (ny - 1)])));
  }
  return best;
}

export interface SoilCover { floor: string; wall: string; side: Side; kind: 'door' | 'window'; at: number; over: number }

/** Warnings for openings the soil covers: the ground just outside an outer wall, at the middle of a door or
 *  window, is higher than its threshold or sill. Only sites with terrain (flat ground is the author's choice). */
export function soilCovers(house: House): SoilCover[] {
  const grid = solveTerrain(house.site);
  if (!grid) return [];
  const out: SoilCover[] = [];
  for (const f of house.floors) {
    const box = floorBox(f);
    if (!box) continue;
    for (const w of f.walls) {
      if (!w.outer || w.origin || w.angle || !w.ops.length) continue;
      const [x0, y0, x1, y1] = w.rect;
      const side: Side = outerSide(f, w);
      for (const o of w.ops) {
        if (o.kind === 'open') continue;
        const m = (o.a + o.b) / 2, d = 0.15;
        const [x, y] = w.horiz ? [m, side === 'n' ? y1 + d : y0 - d] : [side === 'e' ? x1 + d : x0 - d, m];
        const bottom = f.z + (o.sill ?? (o.kind === 'door' ? 0 : f.sill));
        const soil = groundAt(grid, ...toSite(f.frame, [x, y]));
        if (soil > bottom + 0.02) {
          out.push({ floor: f.id, wall: w.src, side, kind: o.kind === 'door' ? 'door' : 'window', at: m, over: soil - bottom });
        }
      }
    }
  }
  return out;
}

/** The same as lines for the command line and the checks; the editor words its own (app/soil-words.ts). */
export function soilWarnings(house: House): string[] {
  const cm = (v: number) => Math.round(v * 100) / 100;
  return soilCovers(house).map((c) => `soil covers the ${c.kind} on ${c.wall} at ${cm(c.at)} m: the ground outside is ${cm(c.over)} m above its ${c.kind === 'door' ? 'threshold' : 'sill'}`);
}
