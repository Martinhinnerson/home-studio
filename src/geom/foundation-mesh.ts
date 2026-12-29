// The foundation in 3D (#379, #639): what geom/foundation.ts counts, drawn. The slab at each level, the riser between two
// steps, the perimeter wall between the level and the ground, a walk-out's retaining wall up to the ground, and the pier
// posts. In the base floor's own frame (z 0 = its floor); the floors themselves are never moved, so a level of its own
// shows as it is. Every piece is a closed box or slab.
import type { House, P2 } from '../core/spec.ts';
import { siteSurface, type Surface } from './cut-fill.ts';
import { analyseFoundation, baseFootprint, buildingAlone, CRAWL_DEFAULT, foundationLevels, pierGrid, risers, SLAB_DEFAULT, spansAt, WALL_DEFAULT } from './foundation.ts';
import { Mesh } from './mesh.ts';
import type { Material } from './materials.ts';
import { baseSlabRects } from './base-slab.ts';
import { inRing } from './setbacks.ts';
import { wellSpaces } from './window-wells.ts';
import { inside } from './site-shape.ts';

export const PIER_SIZE = 0.25;       // m, a pier's square section (the analysis counts piers, it gives them no section)
const UNDER = 0.04;                  // m, the floor's finish: what a room floor and the base slab take under their floor level
const CLEAR = 0.002;                 // m, past a face it would otherwise share with the house's walls

/** null without a `foundation:` block or outer walls. */
export function foundationMesh(house: House, m: Material, ground: Surface = siteSurface(house.site)): Mesh | null {
  const base = baseFootprint(house);
  if (!house.foundation || !base) return null;
  const f = house.foundation, mesh = new Mesh(), poly = base.poly, z = base.floor.z;
  const { levelAt, axis } = foundationLevels(f, base, ground);
  const piered = f.type === 'piers' || f.type === 'raised';
  if (!piered) slabs(mesh, m, house, levelAt);
  if (f.type !== 'piers') walls(mesh, m, house, ground, levelAt);
  if (piered) posts(mesh, m, house, ground, levelAt);
  const t = f.wall ?? WALL_DEFAULT, thick = f.slab ?? SLAB_DEFAULT;
  for (const r of risers(f, poly, levelAt)) {
    const [a, b] = [r.at, r.at + r.side * t].sort((p, q) => p - q);
    for (const [c, d] of r.spans) {
      const z0 = r.low - z - UNDER - thick, z1 = r.high - z - UNDER - thick;
      if (axis === 'x') mesh.box(a, c, b, d, z0, z1, m); else mesh.box(c, a, d, b, z0, z1, m);
    }
  }
  return mesh.triangles() ? mesh : null;
}

/** The slab under the real outline, each step's part at its own level. */
function slabs(mesh: Mesh, m: Material, house: House, levelAt: (x: number, y: number) => number): void {
  const base = baseFootprint(house)!, f = house.foundation!, poly = base.poly, z = base.floor.z, thick = f.slab ?? SLAB_DEFAULT;
  const axis = f.axis ?? 'x', i = axis === 'x' ? 0 : 1;
  const top = (x: number, y: number) => levelAt(x, y) - z - UNDER;
  const ats = f.type === 'stepped' ? (f.steps ?? []).map((s) => s.at) : [];
  // a plain slab at the floor's own height: one piece, as it has always been drawn
  const mid = poly[0];
  if (!ats.length && Math.abs(top(mid[0], mid[1]) + UNDER) < 1e-6) { mesh.slab(poly, -UNDER - thick, -UNDER, m); return; }
  const cuts = [...new Set([...poly.map((p) => p[i]), ...ats])].sort((a, b) => a - b);
  const min = Math.min(...poly.map((p) => p[i])), max = Math.max(...poly.map((p) => p[i]));
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k], b = cuts[k + 1], c = (a + b) / 2;
    if (a < min - 1e-9 || b > max + 1e-9 || b - a < 1e-6) continue;
    for (const [p, q] of spansAt(poly, axis, c)) {
      const t = axis === 'x' ? top(c, (p + q) / 2) : top((p + q) / 2, c);
      // a slab raised into the walls' height stands a hair past their outer faces
      const out = (u: number, v: number) => (t > -UNDER + 1e-6 && !inRing(axis === 'x' ? [u, v] : [v, u], poly) ? CLEAR : 0);
      const lo = out(a - 0.001, (p + q) / 2), hi = out(b + 0.001, (p + q) / 2), l = out(c, p - 0.001), r = out(c, q + 0.001);
      if (axis === 'x') mesh.box(a - lo, p - l, b + hi, q + r, t - thick, t, m);
      else mesh.box(p - l, a - lo, q + r, b + hi, t - thick, t, m);
    }
  }
}

/** The perimeter wall, `wall` thick inwards from the outline: from the ground up to the level where the ground is lower,
 *  and a walk-out's retaining wall from the level up to the ground where it is higher. */
function walls(mesh: Mesh, m: Material, house: House, ground: Surface, levelAt: (x: number, y: number) => number): void {
  const base = baseFootprint(house)!, f = house.foundation!, poly = base.poly, z = base.floor.z, t = f.wall ?? WALL_DEFAULT;
  const axis = f.axis ?? 'x', k0 = axis === 'x' ? 0 : 1;
  const ats = f.type === 'stepped' ? (f.steps ?? []).map((s) => s.at) : [];
  // the plain slab's wall is sampled every half metre, as before; the others every quarter metre, as the figures are
  const step = (f.type === 'slab' && (f.level ?? z) === z) ? 0.5 : 0.25;
  // where the house's walls are thinner than the foundation's, the part beside them grows outwards, not into the rooms
  const outer = base.floor.walls.filter((w) => w.outer && !w.angle).map((w) => Math.min(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]));
  const past = Math.max(0, t - Math.min(t, ...outer)) + CLEAR;
  const ccw = poly.reduce((a, q, i) => { const n = poly[(i + 1) % poly.length]; return a + q[0] * n[1] - n[0] * q[1]; }, 0) > 0;
  const wells = wellSpaces(house, ground);                           // the wall is open where a window well is dug out (#890)
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const n = Math.max(1, Math.ceil(len / step)), dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
    const nx = ccw ? -dy : dy, ny = ccw ? dx : -dx;                  // inwards
    const stops = new Set<number>(Array.from({ length: n + 1 }, (_, k) => k / n));
    if (Math.abs(b[k0] - a[k0]) > 1e-9) for (const at of ats) { const u = (at - a[k0]) / (b[k0] - a[k0]); if (u > 0 && u < 1) stops.add(u); }
    for (const w of wells) for (const [x, y] of w.ring) {
      const u = ((x - a[0]) * dx + (y - a[1]) * dy) / len;
      if (u > 0 && u < 1 && Math.abs((x - a[0]) * dy - (y - a[1]) * dx) < 0.05) stops.add(u);
    }
    const us = [...stops].sort((p, q) => p - q);
    for (let k = 0; k + 1 < us.length; k++) {
      const p0: P2 = [a[0] + dx * len * us[k], a[1] + dy * len * us[k]], p1: P2 = [a[0] + dx * len * us[k + 1], a[1] + dy * len * us[k + 1]];
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      const top = levelAt(mx, my) - z - UNDER, well = wells.find((w) => inside([mx - nx * 0.06, my - ny * 0.06], w.ring)), g = (well ? Math.min(well.z, ground(mx, my)) : ground(mx, my)) - z, e = top + UNDER - g;
      let z0 = g, z1 = top;
      if (e < 0 && f.type === 'walkout') { z0 = top; z1 = g - UNDER; }      // as tall as the ground is over the level
      else if (g > top - 0.01) continue;                                    // nothing stands free here
      if (z1 - z0 < 0.001) continue;
      const out = z1 > -UNDER + 1e-6 ? past : 0;
      const xs = [p0[0], p1[0], p0[0] + nx * t, p1[0] + nx * t].map((v) => v - nx * out), ys = [p0[1], p1[1], p0[1] + ny * t, p1[1] + ny * t].map((v) => v - ny * out);
      mesh.box(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), z0, z1, m);
    }
  }
}

/** A square post for each pier the figures count, from the ground to the floor's underside, moved in from the outline
 *  so it stands under the house. A pier whose level is at or under the ground has no post. */
function posts(mesh: Mesh, m: Material, house: House, ground: Surface, levelAt: (x: number, y: number) => number): void {
  const base = baseFootprint(house)!, poly = base.poly, z = base.floor.z, h = PIER_SIZE / 2;
  const floored = [...base.floor.rooms.flatMap((r) => (r.points?.length ? [r.points as P2[]] : r.rects.map(ring))), ...baseSlabRects(base.floor, true).map(ring)];
  const within = (x: number, y: number) => [[-h, -h], [h, -h], [h, h], [-h, h]].every(([u, v]) => inRing([x + u * 0.99, y + v * 0.99], poly));
  for (const [px, py] of pierGrid(house.foundation!, base).at) {
    const [x, y] = [[0, 0], [h, 0], [-h, 0], [0, h], [0, -h], [h, h], [-h, h], [h, -h], [-h, -h]].map(([u, v]): P2 => [px + u, py + v]).find((p) => within(p[0], p[1])) ?? [px, py];
    const g = Math.min(...[[-h, -h], [h, -h], [h, h], [-h, h]].map(([u, v]) => ground(x + u, y + v)));
    // under a room's floor it stops at the floor's underside; under a wall it reaches the wall's foot
    const top = levelAt(px, py) - z - (floored.some((r) => inRing([x, y], r)) ? UNDER : 0);
    if (levelAt(px, py) - ground(px, py) > UNDER && top - (g - z) > 0.01) mesh.box(x - h, y - h, x + h, y + h, g - z, top, m);
  }
}

const ring = (q: number[]): P2[] => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]];

/** The buildings ('' the house) on piers with the ground wholly under their floor: it runs on under them. */
export function openCrawls(house: House): Set<string> {
  const out = new Set<string>();
  const look = (name: string, h: House, ground?: Surface) => {
    if (h.foundation?.type !== 'piers') return;
    const r = analyseFoundation(h, undefined, ground);
    if (r && r.ground.max < r.floor.min - Math.min(UNDER, h.foundation.crawl ?? CRAWL_DEFAULT) - 0.005) out.add(name);
  };
  look('', house);
  if (house.site.within && house.site.within.on_floor > 0) out.add('');   // up in an apartment house (#917): the ground runs on under it
  for (const name of Object.keys(house.buildingFoundations ?? {})) { const a = buildingAlone(house, name); look(name, a.house, a.ground); }
  return out;
}
