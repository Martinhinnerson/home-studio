// Garden features on the sloped ground (#155, docs/terrain-plan.md "How things sit on or cut into the terrain").
// A feature is built flat at grade, as without terrain, then draped: every triangle is cut along the grid's
// lines and the diagonals the ground mesh splits its cells by (terrain-mesh.ts), so each piece lies inside one
// of the ground's triangles, and each vertex is lifted by the bilinear ground there (the lift the ground mesh
// uses). Faces that look up can take the ground's smooth normals. Only used with a terrain: flat houses never
// come here.

import { Mesh, faceNormal, type V3 } from './mesh.ts';
import { breaksIn, groundAt, heightSeen, solveTerrain, type TerrainGrid } from './terrain.ts';
import type { Site } from '../core/spec.ts';
import { inside, type P } from './site-shape.ts';

const NORMALS = new WeakMap<TerrainGrid, Float32Array>();

/** The node normals, from the grid's central differences (as the ground mesh's). */
function nodeNormals(g: TerrainGrid): Float32Array {
  let out = NORMALS.get(g);
  if (out) return out;
  const { nx, ny, step, h } = g;
  out = new Float32Array(nx * ny * 3);
  const at = (a: number, b: number, i: number, j: number) => (g.breaks ? heightSeen(g, a, b, g.x0 + i * step, g.y0 + j * step) : h[b * nx + a]);   // across a retaining wall: this side's height
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const il = Math.max(0, i - 1), ir = Math.min(nx - 1, i + 1), jd = Math.max(0, j - 1), ju = Math.min(ny - 1, j + 1);
    const dx = (at(ir, j, i, j) - at(il, j, i, j)) / ((ir - il) * step);
    const dy = (at(i, ju, i, j) - at(i, jd, i, j)) / ((ju - jd) * step);
    const l = Math.hypot(dx, dy, 1), k = (j * nx + i) * 3;
    out[k] = -dx / l; out[k + 1] = -dy / l; out[k + 2] = 1 / l;
  }
  NORMALS.set(g, out);
  return out;
}

/** The ground's smooth normal at (x, y): the node normals blended bilinearly, as in the ground's clipped cells. */
export function groundNormal(g: TerrainGrid, x: number, y: number): V3 {
  const N = nodeNormals(g), { nx, ny } = g;
  const fx = Math.min(Math.max((x - g.x0) / g.step, 0), nx - 1), fy = Math.min(Math.max((y - g.y0) / g.step, 0), ny - 1);
  const i = Math.min(Math.floor(fx), nx - 2), j = Math.min(Math.floor(fy), ny - 2), u = fx - i, v = fy - j;
  const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
  const ks = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i];
  const n: V3 = [0, 0, 0];
  ks.forEach((k, q) => { n[0] += w[q] * N[k * 3]; n[1] += w[q] * N[k * 3 + 1]; n[2] += w[q] * N[k * 3 + 2]; });
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/** The ground mesh's own height at (x, y): planar on the cell's triangle (the mesh splits a whole cell from its south-west
 *  to its north-east corner, terrain-mesh.ts), the bilinear ground in a cell a retaining wall crosses. Draped features lift
 *  their vertices by this (#520): the bilinear height off the cells' lines lies up to a few centimetres off the mesh's
 *  triangles, so two draped layers with different vertices (a driveway's mouth over a road) crossed where only millimetres
 *  should part them. On this they are each exactly their offset above the ground. */
export function meshAt(g: TerrainGrid, x: number, y: number): number {
  const { x0, y0, step, nx, ny, h } = g;
  const fx = Math.min(Math.max((x - x0) / step, 0), nx - 1), fy = Math.min(Math.max((y - y0) / step, 0), ny - 1);
  const i = Math.min(Math.floor(fx), nx - 2), j = Math.min(Math.floor(fy), ny - 2);
  if (g.breaks && breaksIn(g, i, j).length) return groundAt(g, x, y);
  const u = fx - i, v = fy - j;
  const a = h[j * nx + i], b = h[j * nx + i + 1], c = h[(j + 1) * nx + i + 1], d = h[(j + 1) * nx + i];
  return u >= v ? a + (b - a) * u + (c - b) * v : a + (c - d) * u + (d - a) * v;
}

/** The lowest (sign 1) or highest (sign -1) ground along the segment a-b: exact on the bilinear surface (the
 *  segment is split where it crosses the grid's lines; in each cell the ground along it is a quadratic). */
export function extremeAlong(g: TerrainGrid, a: P, b: P, sign: 1 | -1): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], ts = [0, 1];
  const cross = (p0: number, d: number, o: number) => {
    if (Math.abs(d) < 1e-12) return;
    const [u0, u1] = [(p0 - o) / g.step, (p0 + d - o) / g.step].sort((p, q) => p - q);
    for (let k = Math.ceil(u0); k <= Math.floor(u1); k++) { const t = (o + k * g.step - p0) / d; if (t > 0 && t < 1) ts.push(t); }
  };
  cross(a[0], dx, g.x0); cross(a[1], dy, g.y0);
  ts.sort((p, q) => p - q);
  const f = (t: number) => sign * groundAt(g, a[0] + dx * t, a[1] + dy * t);
  let lo = Infinity;
  for (let k = 0; k < ts.length; k++) {
    lo = Math.min(lo, f(ts[k]));
    if (k + 1 >= ts.length || ts[k + 1] - ts[k] < 1e-12) continue;
    const [t0, t1] = [ts[k], ts[k + 1]], [f0, f1, fm] = [f(t0), f(t1), f((t0 + t1) / 2)];
    const c2 = 2 * (f0 + f1 - 2 * fm);
    if (c2 > 1e-15) { const s = -(4 * fm - 3 * f0 - f1) / (2 * c2); if (s > 0 && s < 1) lo = Math.min(lo, f(t0 + s * (t1 - t0))); }
  }
  return sign * lo;
}

/** The lowest ground on a closed outline. */
export function lowestOnOutline(g: TerrainGrid, o: P[]): number {
  let lo = Infinity;
  for (let i = 0; i < o.length; i++) lo = Math.min(lo, extremeAlong(g, o[i], o[(i + 1) % o.length], 1));
  return lo;
}

/** The highest ground under a closed outline: on its edges or at a grid node inside it. */
export function highestUnder(g: TerrainGrid, o: P[]): number {
  let hi = -Infinity;
  for (let i = 0; i < o.length; i++) hi = Math.max(hi, extremeAlong(g, o[i], o[(i + 1) % o.length], -1));
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const p: P = [g.x0 + i * g.step, g.y0 + j * g.step];
    if (g.h[j * g.nx + i] > hi && inside(p, o)) hi = g.h[j * g.nx + i];
  }
  return hi;
}

/** A convex polygon cut by the line f(v) = k: the parts below and above it. */
function cut(poly: V3[], f: (v: V3) => number, k: number): [V3[], V3[]] {
  const lo: V3[] = [], hi: V3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a) - k, fb = f(b) - k;
    if (fa <= 0) lo.push(a);
    if (fa >= 0) hi.push(a);
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
      const t = fa / (fa - fb);
      const p: V3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      lo.push(p); hi.push(p);
    }
  }
  return [lo, hi];
}

/** A triangle cut into the pieces that each lie in one of the ground mesh's triangles: along the grid's lines
 *  (x and y) and its cells' diagonals (from the cell's south-west corner to its north-east one). */
export function cellPieces(g: TerrainGrid, t: V3[]): V3[][] {
  const fams = [(v: V3) => (v[0] - g.x0) / g.step, (v: V3) => (v[1] - g.y0) / g.step, (v: V3) => (v[0] - g.x0 - v[1] + g.y0) / g.step];
  let pieces = [t];
  const e = 1e-7;
  for (const f of fams) {
    const next: V3[][] = [];
    for (const p of pieces) {
      const vs = p.map(f);
      let lo = Infinity, hi = -Infinity;
      for (const v of vs) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      let rest = p;
      for (let k = Math.ceil(lo + e); k < hi - e; k++) {
        const [a, b] = cut(rest, f, k);
        if (a.length >= 3) next.push(a);
        rest = b;
      }
      if (rest.length >= 3) next.push(rest);
    }
    pieces = next;
  }
  return pieces;
}

/** The pieces of a ground triangle's piece cut along the retaining walls (breaklines) in its cell (#181), so each
 *  lies on one side of the step like the ground mesh's own pieces. Returns the piece alone without breaklines. */
function splitAtBreaks(g: TerrainGrid, piece: V3[]): V3[][] {
  if (!g.breaks) return [piece];
  let cx = 0, cy = 0;
  for (const v of piece) { cx += v[0] / piece.length; cy += v[1] / piece.length; }
  const i = Math.min(Math.max(Math.floor((cx - g.x0) / g.step), 0), g.nx - 2), j = Math.min(Math.max(Math.floor((cy - g.y0) / g.step), 0), g.ny - 2);
  let out = [piece];
  for (const s of breaksIn(g, i, j)) {
    const f = (v: V3) => (s.b[0] - s.a[0]) * (v[1] - s.a[1]) - (s.b[1] - s.a[1]) * (v[0] - s.a[0]);
    const next: V3[][] = [];
    for (const p of out) {
      const [lo, hi] = cut(p, f, 0);
      if (lo.length >= 3 && hi.length >= 3) next.push(lo, hi); else next.push(p);
    }
    out = next;
  }
  return out;
}

/** `src` draped onto the ground into `dst`: each vertex moved up by lift(x, y, z) (the ground there less the
 *  level it was built at, or 0 for a part that keeps its height). smooth: faces that look up take the ground's
 *  normals; the rest are flat. */
export function drape(dst: Mesh, src: Mesh, g: TerrainGrid, lift: (x: number, y: number, z: number) => number, smooth = false): void {
  for (const grp of src.groups.values()) {
    const { pos, nrm, material } = grp;
    for (let i = 0; i < pos.length; i += 9) {
      const tri: V3[] = [0, 1, 2].map((k) => [pos[i + 3 * k], pos[i + 3 * k + 1], pos[i + 3 * k + 2]] as V3);
      const up = smooth && nrm[i + 2] + nrm[i + 5] + nrm[i + 8] > 2.7;
      for (const piece0 of cellPieces(g, tri)) for (const piece of splitAtBreaks(g, piece0)) {
        // across a retaining wall each piece reads the ground from just inside its own side
        let mx = 0, my = 0;
        if (g.breaks) for (const v of piece) { mx += v[0] / piece.length; my += v[1] / piece.length; }
        const vs = piece.map(([x, y, z]) => [x, y, z + (g.breaks ? lift(x + (mx - x) * 1e-3, y + (my - y) * 1e-3, z) : lift(x, y, z))] as V3);
        for (let k = 1; k + 1 < vs.length; k++) {
          const [a, b, c] = [vs[0], vs[k], vs[k + 1]];
          const fn = faceNormal([a, b, c]);
          if (fn[0] === 0 && fn[1] === 0 && fn[2] === 0) continue;
          dst.tri(a, b, c, material, up ? [groundNormal(g, a[0], a[1]), groundNormal(g, b[0], b[1]), groundNormal(g, c[0], c[1])] : [fn, fn, fn]);
        }
      }
    }
  }
}

/** How far the ground at (x, y) lies above grade (a garden thing's or a canopy post's foot, #155): null when
 *  the ground is flat, so flat houses build exactly as before. */
export function riseAt(site: Site, x: number, y: number): number | null {
  const g = site.terrain ? solveTerrain(site) : null;
  return g ? groundAt(g, x, y) - site.grade : null;
}

// What was draped in the last builds, by the ground it lies on (#777). A lawn or a path is built flat and then cut
// along every cell of the ground it crosses; an edit elsewhere builds the very same flat mesh again. Taken from here
// only when the flat mesh is the same number for number, with the same way of lifting it.
interface Draped { how: string; src: { material: string; pos: number[]; nrm: number[] }[]; out: { pos: number[]; nrm: number[] }[] }
const drapedOn = new WeakMap<TerrainGrid, Map<string, Draped[]>>();
/** How often a mesh was draped and how often the last build's was taken (test/perf-work.test.ts). */
export const drapeWork = { made: 0, kept: 0, off: false };       // off: nothing is taken from an earlier build (tests)
const sameNumbers = (a: number[], b: number[]) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

/** drape(), from the last build's when `src` and the ground are the same. `how` names what `lift` does with
 *  everything it depends on besides the ground (the same name, the same lift). */
export function drapeKept(dst: Mesh, src: Mesh, g: TerrainGrid, how: string, lift: (x: number, y: number, z: number) => number, smooth = false): void {
  if (drapeWork.off) return drape(dst, src, g, lift, smooth);
  const groups = [...src.groups.values()];
  const said = groups.map((grp) => JSON.stringify(grp.material));
  let sum = 0;
  for (const grp of groups) for (let i = 0; i < grp.pos.length; i += 7) sum = (sum * 31 + grp.pos[i] * 1000) % 2147483647;
  const key = `${how}|${smooth}|${groups.map((grp, i) => `${said[i]}:${grp.pos.length}`).join()}|${sum}`;
  let by = drapedOn.get(g);
  if (!by) drapedOn.set(g, (by = new Map()));
  let list = by.get(key);
  let hit = list?.find((d) => d.src.length === groups.length && d.src.every((x, i) => x.material === said[i] && sameNumbers(x.pos, groups[i].pos) && sameNumbers(x.nrm, groups[i].nrm)));
  if (hit) drapeWork.kept++;
  else {
    drapeWork.made++;
    const out: Draped['out'] = [];
    for (const grp of groups) {
      const one = new Mesh(), part = new Mesh();
      one.groups.set(grp.material, grp);
      drape(part, one, g, lift, smooth);
      const made = part.groups.get(grp.material);
      out.push({ pos: made?.pos ?? [], nrm: made?.nrm ?? [] });
    }
    hit = { how, src: groups.map((grp, i) => ({ material: said[i], pos: grp.pos.slice(), nrm: grp.nrm.slice() })), out };
    if (!list) by.set(key, (list = []));
    list.push(hit);
    if (by.size > 200) by.delete(by.keys().next().value!);
  }
  groups.forEach((grp, i) => {
    const o = hit!.out[i];
    if (!o.pos.length) return;
    let to = dst.groups.get(grp.material);
    if (!to) dst.groups.set(grp.material, (to = { material: grp.material, pos: [], nrm: [] }));
    for (let k = 0; k < o.pos.length; k++) { to.pos.push(o.pos[k]); to.nrm.push(o.nrm[k]); }
  });
}
