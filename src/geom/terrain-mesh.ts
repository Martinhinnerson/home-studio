// The sloped ground (#152, docs/terrain-plan.md section 3, "Building the mesh"): with site.terrain the
// ground plate is a grid mesh over the plot from the solved terrain (src/geom/terrain.ts), one vertex per
// grid node and two triangles per cell, smooth normals from the grid's central differences. Cells that
// touch a hole (a building's lowest floor, a pond, a ramp) are clipped round it with areaMinus. The plot's
// edge gets a skirt down to a flat bottom below the lowest ground. Without terrain none of this runs:
// site.ts keeps its flat plate.

import type { Material } from './materials.ts';
import { Mesh, type V3 } from './mesh.ts';
import type { House, Rect, Site } from '../core/spec.ts';
import { areaMinus, boundsOf, ccw, inside, type P } from './site-shape.ts';
import { breaksIn, groundAt, heightSeen, solveTerrain, splitAlong, type TerrainGrid } from './terrain.ts';
import { footprint, groundCuts, houseHoles, levels, shapeOf } from './site-features.ts';
import { rampCuts } from './outbuild.ts';
import { rectRing, ringToSite, toSite, type SiteFrame } from '../core/frame.ts';
import { highestUnder } from './terrain-drape.ts';
import { baseSlabRects } from './base-slab.ts';
import { buildings, mainFloors } from '../core/outbuild.ts';
import { wellCuts } from './window-wells.ts';
import { copyOf, holdMesh, same, type BuildKeep } from './keep.ts';

export type { TerrainGrid };

/** The solved terrain of a site, or null when it is flat (solveTerrain caches its grids: never write to h). */
export function terrainOf(site: Site): TerrainGrid | null {
  return site.terrain ? solveTerrain(site) : null;
}

/** The ground's height at (x, y) on the grid: bilinear in its cell, clamped at the grid's edge. The mesh
 *  is lifted with this, so clipped cells meet their neighbours without cracks. */
export function gridAt(g: TerrainGrid, x: number, y: number): number {
  if (g.breaks) return groundAt(g, x, y);   // steps at a retaining wall (#160)
  const fx = Math.min(Math.max((x - g.x0) / g.step, 0), g.nx - 1);
  const fy = Math.min(Math.max((y - g.y0) / g.step, 0), g.ny - 1);
  const i = Math.min(Math.floor(fx), g.nx - 2), j = Math.min(Math.floor(fy), g.ny - 2);
  const u = fx - i, v = fy - j, h = g.h, n = g.nx;
  return (h[j * n + i] * (1 - u) + h[j * n + i + 1] * u) * (1 - v) + (h[(j + 1) * n + i] * (1 - u) + h[(j + 1) * n + i + 1] * u) * v;
}

/** The lowest ground along the segment a-b (absolute): the exact minimum of the bilinear surface. The segment
 *  is split where it crosses the grid's lines; in each cell the ground along it is a quadratic in t, so its ends
 *  and the parabola's vertex (when inside) are all that need checking. */
export function lowestAlong(g: TerrainGrid, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const ts = [0, 1];
  const cross = (p0: number, d: number, o: number) => {        // t where the segment crosses grid lines o + k*step
    if (Math.abs(d) < 1e-12) return;
    const [u0, u1] = [(p0 - o) / g.step, (p0 + d - o) / g.step].sort((p, q) => p - q);
    for (let k = Math.ceil(u0); k <= Math.floor(u1); k++) { const t = (o + k * g.step - p0) / d; if (t > 0 && t < 1) ts.push(t); }
  };
  cross(a[0], dx, g.x0); cross(a[1], dy, g.y0);
  ts.sort((p, q) => p - q);
  const f = (t: number) => gridAt(g, a[0] + dx * t, a[1] + dy * t);
  let lo = Infinity;
  for (let k = 0; k < ts.length; k++) {
    lo = Math.min(lo, f(ts[k]));
    if (k + 1 >= ts.length || ts[k + 1] - ts[k] < 1e-12) continue;
    const [t0, t1] = [ts[k], ts[k + 1]], tm = (t0 + t1) / 2;   // the quadratic through its ends and middle
    const [f0, f1, fm] = [f(t0), f(t1), f(tm)];
    const c2 = 2 * (f0 + f1 - 2 * fm);                     // f = f0 + c1*s + c2*s^2, s = (t - t0)/(t1 - t0)
    if (c2 > 1e-15) {
      const c1 = 4 * fm - 3 * f0 - f1, s = -c1 / (2 * c2);
      if (s > 0 && s < 1) lo = Math.min(lo, f(t0 + s * (t1 - t0)));
    }
  }
  return lo;
}

/** The lowest ground round a rectangle's edge (absolute). */
export function lowestRound(g: TerrainGrid, q: Rect): number {
  const [x0, y0, x1, y1] = q;
  return Math.min(lowestAlong(g, [x0, y0], [x1, y0]), lowestAlong(g, [x1, y0], [x1, y1]),
    lowestAlong(g, [x1, y1], [x0, y1]), lowestAlong(g, [x0, y1], [x0, y0]));
}

/** Where a base floor's plinth ends, relative to the floor (`Z` its level): the lowest ground along the
 *  wall's outer face [a, b], or round `box` for a wall that does not know where it is (an angled wall's
 *  local copy). null without terrain (flat at grade). `frame`: where the floor's building stands, when `face` and `box` are its own. */
export function plinthGround(house: House, Z: number, face: [P, P] | null, box: Rect | undefined, frame?: SiteFrame): number | null {
  const g = terrainOf(house.site);
  if (!g) return null;
  if (face) return lowestAlong(g, toSite(frame, face[0]), toSite(frame, face[1])) - Z;
  if (box && frame) return Math.min(...ringToSite(frame, rectRing(box)).map((p, i, q) => lowestAlong(g, p, q[(i + 1) % 4]!))) - Z;
  return (box ? lowestRound(g, box) : Math.min(...g.h)) - Z;
}

/** What every building cuts out of the sloped ground: its lowest floor's footprint (the house's floors up to its
 *  base floor, a detached building's lowest floor): outer walls, rooms, and the walled space no room covers. */
export function buildingHoles(house: House, open?: ReadonlySet<string>): P[][] {
  const zs = mainFloors(house.floors).map((f) => f.z);
  const above = zs.filter((z) => z >= -1e-6);
  const baseZ = Math.min(...(above.length ? above : zs));
  // `open`: buildings ('' the house) that stand on piers, whose ground runs on under them (#639)
  const kept = open?.size ? { ...house, floors: house.floors.filter((f) => !open.has(f.building ?? '')) } : house;
  const out = kept.floors.length ? houseHoles(kept) : [];
  for (const f of kept.floors) {
    if (f.building ? f !== buildings(house.floors).get(f.building)![0] : f.z > baseZ + 1e-6) continue;
    for (const q of baseSlabRects({ walls: f.walls, rooms: f.rooms, wells: [] }, true)) out.push(ringToSite(f.frame, rectRing(q)));
  }
  return out;
}

/** The floor-level decks and terraces whose top lies below the ground round them (a walk-out terrace dug into
 *  a slope, #179): their outlines (counter-clockwise) and tops (absolute). The ground is cut away over them. */
export function sunkTerraces(house: House): { outline: P[]; top: number }[] {
  const g = terrainOf(house.site);
  if (!g) return [];
  const out: { outline: P[]; top: number }[] = [];
  for (const f of house.site.features ?? []) {
    if ((f.type !== 'deck' && f.type !== 'terrace') || !f.level) continue;
    const outline = ccw(shapeOf(f)), { top } = levels(f, house);
    if (top < highestUnder(g, outline) - 0.02) out.push({ outline, top });
  }
  return out;
}

/** Everything cut out of the sloped ground: the one list to extend (a new kind of hole is one more line). Buildings'
 *  lowest floors, ponds, ramps, sunk terraces, window wells. */
export function terrainHoles(house: House, open?: ReadonlySet<string>): P[][] {
  return [
    ...buildingHoles(house, open),
    ...groundCuts(house),
    ...rampCuts(house),
    ...sunkTerraces(house).map((t) => t.outline),
    ...wellCuts(house),
  ];
}

/** The retaining edge round each sunk terrace: a vertical face from its top up to the ground along the cut's
 *  boundary (facing the terrace). Heights relative to `dz` (added to
 *  the absolute levels). Null when nothing is sunk or the ground nowhere stands above a terrace's top. */
export function retainingFaces(house: House, dz: number, m: Material): Mesh | null {
  const g = terrainOf(house.site), mesh = new Mesh();
  if (!g) return null;
  for (const { outline, top } of sunkTerraces(house)) {
    for (let k = 0; k < outline.length; k++) {
      const a = outline[k], b = outline[(k + 1) % outline.length];
      const ts = [0, 1];
      const cross = (p0: number, d: number, o: number) => {
        if (Math.abs(d) < 1e-12) return;
        const [u0, u1] = [(p0 - o) / g.step, (p0 + d - o) / g.step].sort((p, q) => p - q);
        for (let i = Math.ceil(u0); i <= Math.floor(u1); i++) { const t = (o + i * g.step - p0) / d; if (t > 1e-9 && t < 1 - 1e-9) ts.push(t); }
      };
      cross(a[0], b[0] - a[0], g.x0); cross(a[1], b[1] - a[1], g.y0);
      ts.sort((p, q) => p - q);
      const at = (t: number): [number, number, number] => {
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        return [x, y, Math.max(gridAt(g, x, y), top)];
      };
      for (let i = 0; i + 1 < ts.length; i++) {
        const [p, q] = [at(ts[i]), at(ts[i + 1])];
        if (p[2] - top < 1e-6 && q[2] - top < 1e-6) continue;
        const quad: V3[] = [[q[0], q[1], top + dz], [p[0], p[1], top + dz], [p[0], p[1], p[2] + dz], [q[0], q[1], q[2] + dz]];
        mesh.face(quad, m);                              // faces the terrace (the outline runs counter-clockwise)
      }
    }
  }
  return mesh.bounds() ? mesh : null;
}

/** The node normals: from the grid's central differences (one-sided at its edge). */
function normals(g: TerrainGrid): Float32Array {
  const { nx, ny, step, h } = g, out = new Float32Array(nx * ny * 3);
  // a neighbour across a retaining wall (#160) reads as this side's height
  const at = (a: number, b: number, i: number, j: number) => (g.breaks ? heightSeen(g, a, b, g.x0 + i * step, g.y0 + j * step) : h[b * nx + a]);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const il = Math.max(0, i - 1), ir = Math.min(nx - 1, i + 1), jd = Math.max(0, j - 1), ju = Math.min(ny - 1, j + 1);
    const dx = (at(ir, j, i, j) - at(il, j, i, j)) / ((ir - il) * step);
    const dy = (at(i, ju, i, j) - at(i, jd, i, j)) / ((ju - jd) * step);
    const l = Math.hypot(dx, dy, 1), k = (j * nx + i) * 3;
    out[k] = -dx / l; out[k + 1] = -dy / l; out[k + 2] = 1 / l;
  }
  return out;
}

// The ground of the last builds, by the solved grid it lies on and everything else it is made from. Most edits leave
// all of that alone (a wall inside the house, furniture, a deck), and the ground is most of a large plot's build.
const kept = new WeakMap<TerrainGrid, Map<string, { pos: number[]; nrm: number[] }>>();
/** How often the ground was made and how often the last build's was taken (the work guard, test/perf-work.test.ts). */
export const groundWork = { made: 0, kept: 0, off: false,      // off: nothing is taken from an earlier build (tests)
  /** the cells cut and lifted, and the cells taken from the ground made before (#824) */
  cells: 0, cellsKept: 0 };

/** terrainGround into an empty `mesh`, from the last build's when nothing it is made from changed. */
export function terrainGroundKept(mesh: Mesh, g: TerrainGrid, plot: Rect, holes: P[][], dz: number, m: Material): void {
  if (groundWork.off) { terrainGround(mesh, g, plot, holes, dz, m); return; }
  let by = kept.get(g);
  if (!by) kept.set(g, (by = new Map()));
  const key = JSON.stringify([plot, holes, dz, m]);
  let hit = by.get(key);
  if (hit) groundWork.kept++;
  else {
    groundWork.made++;
    const made = new Mesh();
    terrainGround(made, g, plot, holes, dz, m);
    const group = [...made.groups.values()];
    if (group.length !== 1 || group[0].material !== m) { mesh.add(made); return; }     // not as expected: no shortcut
    by.set(key, (hit = { pos: group[0].pos, nrm: group[0].nrm }));
    if (by.size > 3) by.delete(by.keys().next().value!);
  }
  // copies: whatever is added to the ground's mesh later never reaches the kept one
  mesh.groups.set(m, { material: m, pos: hit.pos.slice(), nrm: hit.nrm.slice() });
}

/** The terrain's ground as a mesh of its own, the very same one as in an earlier build of this house when the solved
 *  grid and everything else it is made from are the same (the editor, #784). It is in every such build's model:
 *  nothing may add to it. */
export function terrainGroundHeld(keep: BuildKeep, g: TerrainGrid, plot: Rect, holes: P[][], dz: number, m: Material): Mesh {
  const grounds = keep.kind<Mesh>('ground', 3);
  const inputs = { grid: keep.idOf(g), plot, holes, dz, m };
  let hit = grounds.get('', inputs);
  if (hit) groundWork.kept++;
  else {
    groundWork.made++;
    hit = new Mesh();
    // only the holes are other than in the ground made last (a sunk terrace moved, a pond drawn): its cells away
    // from what changed are taken as they are (#824)
    const last = keep.off || groundWork.off ? undefined : lastGround.get(keep);
    const from = last && last.grid === g && last.broken === keep.broken && same(last.rest, { plot, dz, m }) ? last.parts : undefined;
    const parts = terrainGround(hit, g, plot, holes, dz, m, 0.2, from);
    lastGround.set(keep, { grid: g, broken: keep.broken, rest: copyOf({ plot, dz, m }), parts });
    grounds.put('', inputs, hit, hit.triangles());
    holdMesh(hit);
  }
  return hit;
}

/** A ground cell by cell: where each cell's triangles begin in the mesh's numbers (the grid's cells row by row, one
 *  more at the end), and the holes it was cut round. Never changed once made. */
export interface GroundParts { holes: P[][]; starts: Int32Array; pos: number[]; nrm: number[] }
/** The ground made last for each keep; not taken from once something kept was found changed (`broken`). */
const lastGround = new WeakMap<BuildKeep, { grid: TerrainGrid; broken: number; rest: unknown; parts: GroundParts }>();

/** Where the holes differ between two grounds: the boxes of the holes that are in one list and not in the other.
 *  Null when the holes they share do not come in the same order (a cell is cut round its holes in their order). */
function holesChanged(was: P[][], now: P[][]): Rect[] | null {
  const count = new Map<string, number>(), keys = (l: P[][]) => l.map((q) => JSON.stringify(q));
  const a = keys(was), b = keys(now);
  for (const k of a) count.set(k, (count.get(k) ?? 0) + 1);
  for (const k of b) count.set(k, (count.get(k) ?? 0) - 1);
  const stays = (k: string) => count.get(k) === 0;
  const sa = was.filter((_, i) => stays(a[i]!)), sb = now.filter((_, i) => stays(b[i]!));
  if (!same(sa, sb)) return null;
  const out: Rect[] = [];
  for (const q of [...was.filter((_, i) => !stays(a[i]!)), ...now.filter((_, i) => !stays(b[i]!))]) { const box = boundsOf([q]); if (box) out.push(box); }
  return out;
}

/** Does an edge of `q` come within a hair of the box? (By the edges' own boxes: yes too often, never no wrongly.) */
function edgeNear(q: P[], x0: number, y0: number, x1: number, y1: number): boolean {
  const m = 1e-6;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length];
    if (Math.max(a[0], b[0]) < x0 - m || Math.min(a[0], b[0]) > x1 + m || Math.max(a[1], b[1]) < y0 - m || Math.min(a[1], b[1]) > y1 + m) continue;
    return true;
  }
  return false;
}

/** The terrain's ground into `mesh`: the plot's cells minus the holes, lifted onto the grid (`dz` added to
 *  every height: the node's level below the ground's own), its edge skirted down to a flat bottom `depth`
 *  below the lowest ground, the bottom with the same holes. */
export function terrainGround(mesh: Mesh, g: TerrainGrid, plot: Rect, holes: P[][], dz: number, m: Material, depth = 0.2, from?: GroundParts): GroundParts {
  const { nx, ny, step, x0: gx, y0: gy, h } = g;
  const N = normals(g);
  const [px0, py0, px1, py1] = plot;
  const cuts = holes.filter((q) => q.length >= 3).map((q) => ({ q, b: boundsOf([q])! }));
  const node = (i: number, j: number): V3 => [gx + i * step, gy + j * step, h[j * nx + i] + dz];
  const nrm = (i: number, j: number): V3 => { const k = (j * nx + i) * 3; return [N[k], N[k + 1], N[k + 2]]; };
  const e = 1e-9;
  // `from`: a ground of this very grid, plot, level and material, cut round other holes. A cell is made from the
  // holes whose boxes reach it, in their order: where none of the holes that differ comes near, its triangles are
  // the same numbers, and they are copied
  if (!mesh.empty || mesh.groups.size) from = undefined;
  const starts = new Int32Array((nx - 1) * (ny - 1) + 1);
  const moved = from && from.starts.length === starts.length ? holesChanged(from.holes, holes) : null;
  let out = mesh.groups.get(m);
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    const ci = j * (nx - 1) + i;
    starts[ci] = (out ??= mesh.groups.get(m))?.pos.length ?? 0;
    const cx0 = Math.max(gx + i * step, px0), cx1 = Math.min(gx + (i + 1) * step, px1);
    const cy0 = Math.max(gy + j * step, py0), cy1 = Math.min(gy + (j + 1) * step, py1);
    if (cx1 - cx0 < 1e-6 || cy1 - cy0 < 1e-6) continue;
    if (moved && from) {
      const r = 1e-6;
      let touched = false;
      for (const b of moved) if (b[0] <= cx1 + r && b[2] >= cx0 - r && b[1] <= cy1 + r && b[3] >= cy0 - r) { touched = true; break; }
      if (!touched) {
        const a = from.starts[ci]!, z = from.starts[ci + 1]!;
        if (z > a) {
          if (!out) mesh.groups.set(m, (out = { material: m, pos: [], nrm: [] }));
          for (let k = a; k < z; k++) { out.pos.push(from.pos[k]!); out.nrm.push(from.nrm[k]!); }
        }
        groundWork.cellsKept++;
        continue;
      }
    }
    groundWork.cells++;
    const near: P[][] = [];
    let gone = false;
    for (const c of cuts) {
      const b = c.b;
      if (!(b[0] < cx1 - e && b[2] > cx0 + e && b[1] < cy1 - e && b[3] > cy0 + e)) continue;
      // none of the hole's edges comes near the cell, and the cell's middle is in it: the whole cell is, nothing is left of it
      if (!gone && !edgeNear(c.q, cx0, cy0, cx1, cy1) && inside([(cx0 + cx1) / 2, (cy0 + cy1) / 2], c.q)) gone = true;
      near.push(c.q);
    }
    if (gone) continue;
    const whole = cx0 === gx + i * step && cx1 === gx + (i + 1) * step && cy0 === gy + j * step && cy1 === gy + (j + 1) * step;
    const brk = breaksIn(g, i, j);
    if (!near.length && whole && !brk.length) {
      const [a, b, c, d] = [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)];
      const [na, nb, nc, nd] = [nrm(i, j), nrm(i + 1, j), nrm(i + 1, j + 1), nrm(i, j + 1)];
      mesh.tri(a, b, c, m, [na, nb, nc]);
      mesh.tri(a, c, d, m, [na, nc, nd]);
      continue;
    }
    // a clipped cell: its pieces (convex, counter-clockwise), each vertex lifted bilinearly in the cell
    const lift = (p: P, from?: P): [V3, V3] => {
      const u = Math.min(1, Math.max(0, (p[0] - gx) / step - i)), v = Math.min(1, Math.max(0, (p[1] - gy) / step - j));
      const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
      const ks = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      if (from) {
        // a cell a retaining wall crosses (#160): the corners as seen from this piece's side; the normal from them
        const [a, b, c, d] = ks.map(([a, b]) => heightSeen(g, a, b, from[0], from[1]));
        const z = w[0] * a + w[1] * b + w[2] * c + w[3] * d;
        const sx = ((b - a) * (1 - v) + (c - d) * v) / step, sy = ((d - a) * (1 - u) + (c - b) * u) / step, l = Math.hypot(sx, sy, 1);
        return [[p[0], p[1], z + dz], [-sx / l, -sy / l, 1 / l]];
      }
      let z = 0; const n: V3 = [0, 0, 0];
      ks.forEach(([a, b], k) => { z += w[k] * h[b * nx + a]; const q = nrm(a, b); n[0] += w[k] * q[0]; n[1] += w[k] * q[1]; n[2] += w[k] * q[2]; });
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      return [[p[0], p[1], z + dz], [n[0] / l, n[1] / l, n[2] / l]];
    };
    const cell: P[] = [[cx0, cy0], [cx1, cy0], [cx1, cy1], [cx0, cy1]];
    for (const piece0 of near.length ? areaMinus([cell], near) : [cell]) for (const piece of brk.length ? splitAlong(piece0, brk) : [piece0]) {
      // across a wall each piece lies on one side: its vertices are read from just inside it (towards its middle)
      let mx = 0, my = 0;
      for (const q of piece) { mx += q[0] / piece.length; my += q[1] / piece.length; }
      const vs = brk.length ? piece.map((q) => lift(q, [q[0] + (mx - q[0]) * 1e-3, q[1] + (my - q[1]) * 1e-3])) : piece.map((q) => lift(q));
      for (let k = 1; k + 1 < vs.length; k++) mesh.tri(vs[0][0], vs[k][0], vs[k + 1][0], m, [vs[0][1], vs[k][1], vs[k + 1][1]]);
    }
  }
  starts[starts.length - 1] = (out ??= mesh.groups.get(m))?.pos.length ?? 0;
  // the skirt round the plot, down to the bottom
  let lo = Infinity;
  for (let k = 0; k < h.length; k++) lo = Math.min(lo, h[k]);
  const zb = lo + dz - depth;
  const cutsX = (a: number, b: number, o: number) => {         // the grid lines between a and b, from origin o
    const out = [a];
    for (let k = Math.ceil((a - o) / step + 1e-9); o + k * step < b - 1e-9; k++) out.push(o + k * step);
    out.push(b);
    return out;
  };
  const xs = cutsX(px0, px1, gx), ys = cutsX(py0, py1, gy);
  const top = (x: number, y: number) => gridAt(g, x, y) + dz;
  // none where a hole reaches the edge (a lake running on past the plot, #745): its strip of ground stood up out of the water
  const open = (x: number, y: number) => cuts.some(({ q, b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inside([x, y], q));
  for (let k = 0; k + 1 < xs.length; k++) {
    const [a, b] = [xs[k], xs[k + 1]], c = (a + b) / 2, e = Math.min(0.3, (py1 - py0) / 4);
    if (!open(c, py0 + e)) mesh.face([[a, py0, zb], [b, py0, zb], [b, py0, top(b, py0)], [a, py0, top(a, py0)]], m);   // south
    if (!open(c, py1 - e)) mesh.face([[b, py1, zb], [a, py1, zb], [a, py1, top(a, py1)], [b, py1, top(b, py1)]], m);   // north
  }
  for (let k = 0; k + 1 < ys.length; k++) {
    const [a, b] = [ys[k], ys[k + 1]], c = (a + b) / 2, e = Math.min(0.3, (px1 - px0) / 4);
    if (!open(px1 - e, c)) mesh.face([[px1, a, zb], [px1, b, zb], [px1, b, top(px1, b)], [px1, a, top(px1, a)]], m);   // east
    if (!open(px0 + e, c)) mesh.face([[px0, b, zb], [px0, a, zb], [px0, a, top(px0, a)], [px0, b, top(px0, b)]], m);   // west
  }
  const rect: P[] = [[px0, py0], [px1, py0], [px1, py1], [px0, py1]];
  for (const q of areaMinus([rect], holes)) mesh.face(q.map(([x, y]) => [x, y, zb] as V3).reverse(), m);
  const made = mesh.groups.get(m);
  return { holes: copyOf(holes), starts, pos: made?.pos ?? [], nrm: made?.nrm ?? [] };
}
