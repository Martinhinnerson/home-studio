// The terrain's surface (#151, docs/terrain-plan.md section 3): the ground's height over the plot, solved on a
// regular grid from site.terrain's controls (plot corners, spot heights, contour lines, flat pads).
//
// The surface is a continuous-curvature spline in tension (Smith & Wessel 1990, GMT `surface`). It minimises
//   (1 - t) * sum(h_xx^2 + 2 h_xy^2 + h_yy^2) + t * sum(h_x^2 + h_y^2) + W * sum((surface at a control - its h)^2)
// over the grid (finite differences in grid units, free edges): t = 0 is a thin plate (smoothest, may overshoot),
// t = 1 a membrane (Laplace: no overshoot, creases at the controls).
//
// Controls:
// - A spot height, a plot corner and every sample of a contour line (one per half step along it) is a stiff
//   spring (weight W) between the bilinear surface at that spot and its height, so the surface meets the control
//   itself, not only its nearest node, and a line between nodes still holds.
// - A graded path or driveway (pathSprings) holds the ground along it, level across it. Contour samples and spot
//   heights on it, or within two steps of its edge, are dropped (#517): two springs at different heights in one cell
//   pull its nodes far past both, whatever the tension.
// - A flat pad (a closed line with `flat`) fixes every node inside it and every node of a cell its outline
//   crosses, at exactly its height: the pad stays flat up to and on its outline. Its reach is its bank (#730):
//   the surface is solved first without the pads and retaining walls, then with them, every node farther than a
//   bank (5 x the pad's or wall's rise over the first surface, at least 2 m) from all of them held at the first
//   surface. A pad shapes only the ground near it, not the whole plot. 1:5 on average keeps the bank's steepest
//   part (about 1:3.3) well under suggest-walls' 1:2, so a pad's own bank never calls for a retaining wall.
// - A retaining wall (a garden wall with `retain`, #160) is a breakline: every node of a cell its centre line
//   crosses is fixed at its side's height (upper on the left, lower on the right, looking along it), and the
//   stencil's links that cross it are cut, so each side is a sheet of its own and the ground steps at the wall.
//   groundAt reads a node across the line as the query's side's height, so the step is sharp, not a cell wide.
//
// Solving: the energy is a sum of squares, so its normal equations are symmetric positive (semi)definite.
// Conjugate gradients, preconditioned by one multigrid V-cycle (Gauss-Seidel smoothing, bilinear transfer,
// Galerkin coarse levels, an exact solve on the coarsest), converge in a few tens of steps. Deterministic: no
// randomness, a fixed order everywhere.
import type { P2, Site, Terrain, TerrainSculpt } from '../core/spec.ts';
import { fillet } from './site-shape.ts';
import { retainAt } from '../core/site-features.ts';
import { onGradedPath, pathSprings } from './path-profile.ts';
import { sculptedHeights } from './terrain-sculpt.ts';

/** The solved ground: absolute heights (site.grade + terrain), row-major, h[j*nx+i] at (x0+i*step, y0+j*step).
 *  It covers site.plot (its last row and column may lie up to a step past the plot's north and east edges).
 *  solveTerrain caches its result: treat `h` as read-only. */
export interface TerrainGrid { x0: number; y0: number; step: number; nx: number; ny: number; h: Float32Array; breaks?: Breakline[] }

/** One segment of a retaining wall's centre line (#160): the ground on its left (looking from a to b) is at
 *  `left`, on its right at `right` (absolute heights). */
export interface Breakline { a: P2; b: P2; left: number; right: number; left2?: number; right2?: number }
/** A breakline's heights at the fraction u of its way from a to b: constant, or (a taper, #181) easing to left2/right2. */
const sideAt = (s: Breakline, u: number, left: boolean) => {
  const a = left ? s.left : s.right, b = (left ? s.left2 : s.right2) ?? a;
  return a + (b - a) * u;
};
const TAPER = 1, TAPER_PIECES = 4;

/** The retaining walls' centre lines as breaklines (heights above grade), in file order. */
export function walls(site: Site): Breakline[][] {
  const out: Breakline[][] = [];
  for (const f of site.features ?? []) {
    const r = f.type === 'wall' ? f.retain : null;
    if (!r) continue;
    const pts = fillet(f.points, f.radius, f.closed);
    const ring = f.closed ? [...pts, pts[0]] : pts;
    const segs: Breakline[] = [];
    let s0 = 0;
    for (let k = 1; k < ring.length; k++) {
      const a = ring[k - 1], b = ring[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // heights that vary along the wall (#383): the segment is cut at each station, each piece easing from one end's heights to the other's
      const cuts = [0, ...(r.stations ?? []).map((t) => (t.at - s0) / (L || 1)).filter((u) => u > 1e-6 && u < 1 - 1e-6).sort((x, y) => x - y), 1];
      for (let c = 1; c < cuts.length; c++) {
        const u0 = cuts[c - 1], u1 = cuts[c], h0 = retainAt(r, s0 + L * u0), h1 = retainAt(r, s0 + L * u1);
        const at = (u: number): P2 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
        const vary = Math.abs(h0.upper - h1.upper) > 1e-9 || Math.abs(h0.lower - h1.lower) > 1e-9;
        segs.push({ a: at(u0), b: at(u1), left: h0.upper, right: h0.lower, ...(vary ? { left2: h1.upper, right2: h1.lower } : {}) });
      }
      s0 += L;
    }
    // an open end: the step eases to zero over TAPER metres past it, so the ground rejoins the slope smoothly (#181)
    if (!f.closed && segs.length && segs.some((q) => q.left !== q.right || (q.left2 ?? q.left) !== (q.right2 ?? q.right))) {
      const first = segs[0], last = segs[segs.length - 1];
      const tail = (from: P2, to: P2, out: boolean) => {
        const r = out ? { upper: last.left2 ?? last.left, lower: last.right2 ?? last.right } : { upper: first.left, lower: first.right };
        const mid = (r.upper + r.lower) / 2;
        const l = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (l < 1e-9) return [];
        const dx = (to[0] - from[0]) / l, dy = (to[1] - from[1]) / l, e = out ? to : from, sg = out ? 1 : -1;
        const w = (k: number) => { const t = k / TAPER_PIECES, f = t * t * (3 - 2 * t); return 1 - f; };   // 1 at the wall's end, 0 at the tail's
        const res: Breakline[] = [];
        for (let k = 0; k < TAPER_PIECES; k++) {
          const p0: P2 = [e[0] + sg * dx * TAPER * k / TAPER_PIECES, e[1] + sg * dy * TAPER * k / TAPER_PIECES];
          const p1: P2 = [e[0] + sg * dx * TAPER * (k + 1) / TAPER_PIECES, e[1] + sg * dy * TAPER * (k + 1) / TAPER_PIECES];
          const h = (v: number, k2: number) => mid + (v - mid) * w(k2);
          const [nl, nr, fl, fr] = [h(r.upper, k), h(r.lower, k), h(r.upper, k + 1), h(r.lower, k + 1)];   // near and far from the wall's end
          // keep the wall's direction (a to b): a tail past the start runs towards the wall, so its heights run the other way
          res.push(out ? { a: p0, b: p1, left: nl, right: nr, left2: fl, right2: fr } : { a: p1, b: p0, left: fl, right: fr, left2: nl, right2: nr });
        }
        return res;
      };
      const head = tail(first.a, first.b, false), end = tail(last.a, last.b, true);
      segs.unshift(...head.reverse()); segs.push(...end);
    }
    if (segs.length) out.push(segs);
  }
  return out;
}

/** The ground over site.plot, or null when there is no terrain (or it has no controls): flat at site.grade.
 *  The brushes' offsets (#246) are added to the surface the controls make, which is solved (and cached) apart,
 *  so a stroke shows without solving again. */
export function solveTerrain(site: Site): TerrainGrid | null {
  const p = pinned.get(site);
  if (!p) return terrainNow(site);
  if (p.terrain === undefined) p.terrain = terrainNow(site);
  return p.terrain;
}

// One build asks for the ground some hundred times (every façade's plinth, every tree's foot), and each time the
// controls were written out to look the solved grid up. While a site is pinned it is read once.
const pinned = new Map<Site, { n: number; terrain?: TerrainGrid | null; controls?: TerrainGrid | null }>();

/** For as long as nothing changes `site` (a build): its ground is looked up once. Call what is returned when done. */
export function pinTerrain(site: Site): () => void {
  const p = pinned.get(site) ?? { n: 0 };
  p.n++;
  pinned.set(site, p);
  return () => { if (--p.n <= 0) pinned.delete(site); };
}

/** `view` holds a part of the pinned `site` for a builder that may read only that part (src/geom/keep.ts): its ground
 *  is the site's own, not one solved from the part. Call what is returned when done. */
export function pinView(site: Site, view: Site): () => void {
  pinned.set(view, { n: 1, terrain: solveTerrain(site), controls: solveControls(site) });
  return () => { pinned.delete(view); };
}

function terrainNow(site: Site): TerrainGrid | null {
  const sculpt = site.terrain?.sculpt;
  if (!sculpt) return solveControls(site);
  const base = solveControls(site) ?? flatGrid(site);
  let by = sculpted.get(base);
  if (!by) sculpted.set(base, (by = new Map()));
  let said = saidSculpt.get(sculpt);                  // read once per house: the build asks for the ground many times
  if (said === undefined) saidSculpt.set(sculpt, (said = JSON.stringify(sculpt)));
  const key = said + JSON.stringify(site.features?.filter((f) => f.type === 'wall' || f.profile) ?? []);
  let out = by.get(key);
  if (!out) {
    by.set(key, (out = { ...base, h: sculptedHeights(site, base, walls(site).flat()) }));
    if (by.size > 4) by.delete(by.keys().next().value!);
  }
  return out;
}
const sculpted = new WeakMap<TerrainGrid, Map<string, TerrainGrid>>();
const saidSculpt = new WeakMap<TerrainSculpt, string>();

/** A level grid at site.grade over the plot, for a terrain that is only sculpted. */
function flatGrid(site: Site): TerrainGrid {
  const [x0, y0, x1, y1] = site.plot, step = site.terrain!.step;
  const nx = Math.max(3, Math.ceil((x1 - x0) / step - 1e-9) + 1), ny = Math.max(3, Math.ceil((y1 - y0) / step - 1e-9) + 1);
  const key = JSON.stringify([site.plot, site.grade, step]);
  let g = cache.get(key);
  if (!g) {
    cache.set(key, (g = { x0, y0, step, nx, ny, h: new Float32Array(nx * ny).fill(site.grade) }));
    if (cache.size > 8) cache.delete(cache.keys().next().value!);
  }
  return g;
}

/** The surface the controls make (corners, spot heights, lines, pads, walls, graded paths), without sculpting. */
export function solveControls(site: Site): TerrainGrid | null {
  const p = pinned.get(site);
  if (!p) return controlsNow(site);
  if (p.controls === undefined) p.controls = controlsNow(site);
  return p.controls;
}

function controlsNow(site: Site): TerrainGrid | null {
  const t = site.terrain;
  const ws = t ? walls(site) : [];
  let ps = t ? pathSprings(site.features, t.step / 2) : [];   // graded paths and driveways (#249)
  if (!t || (!t.corners && !t.points.length && !t.lines.length && !ws.length && !ps.length)) return null;
  const key = JSON.stringify([site.plot, site.grade, t.corners, t.points.map((p) => [p.at, p.h]), t.lines.map((l) => [l.points, l.h, l.closed, l.flat]), t.step, t.tension,
    ...(ws.length ? [ws] : []), ...(ps.length ? [ps, site.features!.map((f) => f.profile?.runout ?? null)] : [])]);
  const hit = cache.get(key);
  if (hit) return hit;
  // on a graded path its own springs hold the ground: contour samples and spot heights there would fight them (#517)
  const skip = ps.length ? onGradedPath(site.features, 2 * t.step) : undefined;
  if (ps.length && site.features!.some((f) => (f.profile?.runout ?? 0) > 0)) {
    const g0 = solve(site.plot, t, ws, []), grid0 = { x0: g0.x0, y0: g0.y0, step: g0.step, nx: g0.nx, ny: g0.ny, h: g0.h as unknown as Float32Array };
    ps = pathSprings(site.features, t.step / 2, (x, y) => groundAt(grid0, x, y));   // the run-out eases to the ground without the paths (#380)
  }
  const g = solve(site.plot, t, ws, ps, skip);
  const h = new Float32Array(g.h.length);
  for (let k = 0; k < h.length; k++) h[k] = site.grade + g.h[k];
  const out: TerrainGrid = { x0: g.x0, y0: g.y0, step: g.step, nx: g.nx, ny: g.ny, h };
  if (ws.length) out.breaks = ws.flat().map((s) => ({ a: s.a, b: s.b, left: site.grade + s.left, right: site.grade + s.right,
    ...(s.left2 !== undefined ? { left2: site.grade + s.left2, right2: site.grade + s.right2! } : {}) }));
  cache.set(key, out);
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
  return out;
}
const cache = new Map<string, TerrainGrid>();
/** Forgets the solved grids (tests). */
export function clearTerrainCache(): void { cache.clear(); }

/** The ground's height at (x, y): bilinear inside the grid, clamped at its edge. In a cell a retaining wall
 *  crosses, a corner across the wall reads as the height of (x, y)'s side, so the ground steps at the wall. */
export function groundAt(grid: TerrainGrid, x: number, y: number): number {
  const { x0, y0, step, nx, ny, h } = grid;
  const fx = Math.min(Math.max((x - x0) / step, 0), nx - 1);
  const fy = Math.min(Math.max((y - y0) / step, 0), ny - 1);
  const i = Math.min(Math.floor(fx), nx - 2), j = Math.min(Math.floor(fy), ny - 2);
  const u = fx - i, v = fy - j;
  let a = h[j * nx + i], b = h[j * nx + i + 1], c = h[(j + 1) * nx + i], d = h[(j + 1) * nx + i + 1];
  if (grid.breaks) {
    const br = breaksIn(grid, i, j);
    if (br.length) {
      const px = x0 + fx * step, py = y0 + fy * step;
      a = seen(grid, br, i, j, px, py); b = seen(grid, br, i + 1, j, px, py);
      c = seen(grid, br, i, j + 1, px, py); d = seen(grid, br, i + 1, j + 1, px, py);
    }
  }
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

// ---- breaklines (retaining walls, #160) -------------------------------------------------------------------

const orient = (a: P2, b: P2, x: number, y: number) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);

/** Whether the way from p to q crosses the breakline: p lies off its line and q on the other side or on it. */
function crosses(s: Breakline, px: number, py: number, qx: number, qy: number): boolean {
  const e = 1e-9 * Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  const o1 = orient(s.a, s.b, px, py), o2 = orient(s.a, s.b, qx, qy);
  if (!((o1 > e && o2 < e) || (o1 < -e && o2 > -e))) return false;
  const pa = (qx - px) * (s.a[1] - py) - (qy - py) * (s.a[0] - px), pb = (qx - px) * (s.b[1] - py) - (qy - py) * (s.b[0] - px);
  return (pa >= 0 && pb <= 0) || (pa <= 0 && pb >= 0);
}

/** The fraction along the breakline at which the way p to q meets its line (after `crosses`). */
function crossU(s: Breakline, px: number, py: number, qx: number, qy: number): number {
  const o1 = orient(s.a, s.b, px, py), o2 = orient(s.a, s.b, qx, qy), t = o1 / (o1 - o2);
  const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1];
  return Math.min(1, Math.max(0, ((px + (qx - px) * t - s.a[0]) * dx + (py + (qy - py) * t - s.a[1]) * dy) / (dx * dx + dy * dy)));
}

/** Whether the segment a-b touches the axis-aligned box (Liang-Barsky). */
export function segInBox(a: P2, b: P2, bx0: number, by0: number, bx1: number, by1: number): boolean {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - bx0], [dx, bx1 - a[0]], [-dy, a[1] - by0], [dy, by1 - a[1]]]) {
    if (Math.abs(p) < 1e-15) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

/** The cells (index j*nx+i, i < nx-1, j < ny-1) a segment passes through or touches. */
function cellsOf(g: { x0: number; y0: number; step: number; nx: number; ny: number }, a: P2, b: P2): number[] {
  const out: number[] = [];
  const ci = (x: number) => Math.floor((x - g.x0) / g.step), cj = (y: number) => Math.floor((y - g.y0) / g.step);
  const i0 = Math.max(0, ci(Math.min(a[0], b[0])) - 1), i1 = Math.min(g.nx - 2, ci(Math.max(a[0], b[0])) + 1);
  const j0 = Math.max(0, cj(Math.min(a[1], b[1])) - 1), j1 = Math.min(g.ny - 2, cj(Math.max(a[1], b[1])) + 1);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = g.x0 + i * g.step, y = g.y0 + j * g.step;
    if (segInBox(a, b, x, y, x + g.step, y + g.step)) out.push(j * g.nx + i);
  }
  return out;
}

const CELLS = new WeakMap<TerrainGrid, Map<number, Breakline[]>>();

/** The breaklines that pass through cell (i, j) of the grid: none without retaining walls. */
export function breaksIn(g: TerrainGrid, i: number, j: number): Breakline[] {
  if (!g.breaks) return NONE;
  let m = CELLS.get(g);
  if (!m) {
    m = new Map();
    for (const s of g.breaks) for (const k of cellsOf(g, s.a, s.b)) { const l = m.get(k); if (l) l.push(s); else m.set(k, [s]); }
    CELLS.set(g, m);
  }
  return m.get(j * g.nx + i) ?? NONE;
}
const NONE: Breakline[] = [];

/** Node (i, j)'s height seen from (x, y) with the breaklines `br`: across one of them it is (x, y)'s side's height. */
function seen(g: TerrainGrid, br: Breakline[], i: number, j: number, x: number, y: number): number {
  const nx0 = g.x0 + i * g.step, ny0 = g.y0 + j * g.step;
  for (const s of br) if (crosses(s, x, y, nx0, ny0)) return sideAt(s, crossU(s, x, y, nx0, ny0), orient(s.a, s.b, x, y) > 0);
  return g.h[j * g.nx + i];
}

/** Node (i, j)'s height as seen from (x, y): its own, or, when a retaining wall lies between them, the height of
 *  (x, y)'s side of the wall. For the ground mesh's lift and normals; groundAt uses the same rule. */
export function heightSeen(g: TerrainGrid, i: number, j: number, x: number, y: number): number {
  return g.breaks ? seen(g, g.breaks, i, j, x, y) : g.h[j * g.nx + i];
}

/** A convex polygon cut along the lines of the breaklines (each piece then lies on one side of each). */
export function splitAlong(poly: P2[], br: Breakline[]): P2[][] {
  let pieces = [poly];
  for (const s of br) {
    const next: P2[][] = [];
    for (const p of pieces) {
      const lo: P2[] = [], hi: P2[] = [];
      for (let k = 0; k < p.length; k++) {
        const a = p[k], b = p[(k + 1) % p.length];
        const fa = orient(s.a, s.b, a[0], a[1]), fb = orient(s.a, s.b, b[0], b[1]);
        if (fa <= 0) lo.push(a);
        if (fa >= 0) hi.push(a);
        if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
          const t = fa / (fa - fb), q: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          lo.push(q); hi.push(q);
        }
      }
      if (lo.length >= 3 && hi.length >= 3) next.push(lo, hi); else next.push(p);
    }
    pieces = next;
  }
  return pieces;
}

/** Statistics of the last solve, for tests: the grid's levels and nodes, and the conjugate-gradient steps. */
export const terrainStats = { levels: 0, steps: 0, nodes: 0 };

// ---- the controls on the grid ---------------------------------------------------------------------------

interface Grid { x0: number; y0: number; step: number; nx: number; ny: number; h: Float64Array }
/** The pads' fixed nodes (`fixed`, at `val`) and the springs: x, y, h and weight per spring, flat. */
interface Controls { fixed: Uint8Array; val: Float64Array; springs: number[] }

function inPoly(x: number, y: number, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Samples along a polyline, at most `d` apart, its ends included. */
function samples(pts: P2[], closed: boolean, d: number): P2[] {
  const out: P2[] = [];
  const ring = closed ? [...pts, pts[0]] : pts;
  for (let k = 1; k < ring.length; k++) {
    const [ax, ay] = ring[k - 1], [bx, by] = ring[k];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / d));
    for (let s = 0; s < n; s++) out.push([ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n]);
  }
  if (!closed) out.push(ring[ring.length - 1]);
  return out;
}

function controls(g: Omit<Grid, 'h'>, plot: Site['plot'], t: Terrain, ws: Breakline[][], ps: number[] = [], skip?: (x: number, y: number) => boolean): Controls {
  const N = g.nx * g.ny;
  const sum = new Float64Array(N), cnt = new Float64Array(N);
  const springs: number[] = [];
  const pin = (i: number, j: number, h: number) => {
    if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return;
    sum[j * g.nx + i] += h; cnt[j * g.nx + i] += 1;
  };
  if (t.corners) {
    const [x0, y0, x1, y1] = plot;
    ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).forEach(([x, y], k) => springs.push(x, y, t.corners![k], SPOT));
  }
  for (const p of t.points) if (!skip?.(p.at[0], p.at[1])) springs.push(p.at[0], p.at[1], p.h, SPOT);
  for (let k = 0; k < ps.length; k += 3) springs.push(ps[k], ps[k + 1], ps[k + 2], 1);
  for (const l of t.lines) {
    if (!(l.flat && l.closed)) { for (const [x, y] of samples(l.points, l.closed, g.step / 2)) if (!skip?.(x, y)) springs.push(x, y, l.h, 1); continue; }
    // a pad: every node inside, and every node of a cell its outline crosses
    for (const k of padNodes(g, l.points)) pin(k % g.nx, Math.floor(k / g.nx), l.h);
  }
  // a retaining wall: every node of a cell its line crosses, at its side's height (the nearest segment's side)
  for (const segs of ws) {
    const mine = new Set<number>();
    for (const s of segs) for (const c of cellsOf(g, s.a, s.b)) for (const d of [0, 1, g.nx, g.nx + 1]) mine.add(c + d);
    for (const k of [...mine].sort((a, b) => a - b)) {
      const x = g.x0 + (k % g.nx) * g.step, y = g.y0 + Math.floor(k / g.nx) * g.step;
      let best = Infinity, side = 0, near = segs[0], nu = 0;
      for (const s of segs) {
        const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy || 1;
        const u = Math.min(1, Math.max(0, ((x - s.a[0]) * dx + (y - s.a[1]) * dy) / l2));
        const d = Math.hypot(x - s.a[0] - u * dx, y - s.a[1] - u * dy);
        if (d < best - 1e-9) { best = d; side = orient(s.a, s.b, x, y); near = s; nu = u; }
      }
      // a node on the line itself is read as either side's height (groundAt): it holds their mean
      const e = 1e-9 * g.step;
      pin(k % g.nx, Math.floor(k / g.nx), side > e ? sideAt(near, nu, true) : side < -e ? sideAt(near, nu, false) : (sideAt(near, nu, true) + sideAt(near, nu, false)) / 2);
    }
  }
  const fixed = new Uint8Array(N), val = new Float64Array(N);
  for (let k = 0; k < N; k++) if (cnt[k]) { fixed[k] = 1; val[k] = sum[k] / cnt[k]; }
  return { fixed, val, springs };
}

// ---- the linear system and its multigrid ---------------------------------------------------------------

/** A level's matrix: per node a 5 x 5 neighbourhood of coefficients, slot (di+2)*5 + (dj+2). */
type Slots = Float64Array;
const SLOT = (di: number, dj: number) => (di + 2) * 5 + (dj + 2);

/** The springs' weight against the curvature and slope terms (grid units): stiff enough to hold a control to
 *  about a millimetre, soft enough to keep the system well conditioned. A lone spot (a point, a plot corner) has
 *  no neighbouring samples to share the load, so it is SPOT times stiffer than a line's sample. */
const SPRING = 200, SPOT = 100;

/** The normal equations of the energy on the finest grid, in grid units: the matrix and its right side. */
function energy(g: Omit<Grid, 'h'>, t: number, springs: number[], ws: Breakline[][]): { A: Slots; b: Float64Array } {
  const { nx, ny } = g;
  // the links a retaining wall crosses (x: node k to k+1, y: node k to k+nx) are cut
  const cutX = new Uint8Array(nx * ny), cutY = new Uint8Array(nx * ny);
  for (const segs of ws) for (const s of segs) for (const c of cellsOf(g, s.a, s.b)) {
    for (const [k, di, dj] of [[c, 1, 0], [c + nx, 1, 0], [c, 0, 1], [c + 1, 0, 1]]) {
      const x = g.x0 + (k % nx) * g.step, y = g.y0 + Math.floor(k / nx) * g.step, x2 = x + di * g.step, y2 = y + dj * g.step;
      if (crosses(s, x, y, x2, y2) || crosses(s, x2, y2, x, y)) (di ? cutX : cutY)[k] = 1;
    }
  }
  const cx = (i: number, j: number) => cutX[j * nx + i] === 1, cy = (i: number, j: number) => cutY[j * nx + i] === 1;
  const A = new Float64Array(nx * ny * 25), b = new Float64Array(nx * ny);
  const add = (ii: number[], jj: number[], coef: number[], w: number) => {
    for (let p = 0; p < coef.length; p++) for (let q = 0; q < coef.length; q++) {
      A[(jj[p] * nx + ii[p]) * 25 + SLOT(ii[q] - ii[p], jj[q] - jj[p])] += w * coef[p] * coef[q];
    }
  };
  const c = 1 - t;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (c > 0) {
      if (i > 0 && i < nx - 1 && !cx(i - 1, j) && !cx(i, j)) add([i - 1, i, i + 1], [j, j, j], [1, -2, 1], c);
      if (j > 0 && j < ny - 1 && !cy(i, j - 1) && !cy(i, j)) add([i, i, i], [j - 1, j, j + 1], [1, -2, 1], c);
      if (i < nx - 1 && j < ny - 1 && !cx(i, j) && !cx(i, j + 1) && !cy(i, j) && !cy(i + 1, j)) add([i, i + 1, i, i + 1], [j, j, j + 1, j + 1], [1, -1, -1, 1], 2 * c);
    }
    if (t > 0) {
      if (i < nx - 1 && !cx(i, j)) add([i, i + 1], [j, j], [1, -1], t);
      if (j < ny - 1 && !cy(i, j)) add([i, i], [j, j + 1], [1, -1], t);
    }
  }
  for (let n = 0; n < springs.length; n += 4) {
    const fx = Math.min(Math.max((springs[n] - g.x0) / g.step, 0), nx - 1);
    const fy = Math.min(Math.max((springs[n + 1] - g.y0) / g.step, 0), ny - 1);
    const i = Math.min(Math.floor(fx), nx - 2), j = Math.min(Math.floor(fy), ny - 2);
    const u = fx - i, v = fy - j;
    const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    const k = SPRING * springs[n + 3], h = springs[n + 2];
    add([i, i + 1, i, i + 1], [j, j, j + 1, j + 1], w, k);
    b[j * nx + i] += k * w[0] * h; b[j * nx + i + 1] += k * w[1] * h;
    b[(j + 1) * nx + i] += k * w[2] * h; b[(j + 1) * nx + i + 1] += k * w[3] * h;
  }
  return { A, b };
}

interface Sys { start: Int32Array; cols: Int32Array; vals: Float64Array; diag: Float64Array }
/** One level of the multigrid: its matrix, which nodes change (`active`), the unknown and the right side. */
interface Level { nx: number; ny: number; A: Slots; sys: Sys; active: Uint8Array; free: Int32Array; h: Float64Array; b: Float64Array }

/** Compressed sparse rows (the diagonal apart) of a level's matrix. */
function csr(A: Slots, nx: number, ny: number): Sys {
  const N = nx * ny;
  const start = new Int32Array(N + 1), diag = new Float64Array(N);
  const cols: number[] = [], vals: number[] = [];
  for (let k = 0; k < N; k++) {
    start[k] = cols.length;
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const v = A[k * 25 + SLOT(di, dj)];
      if (!v) continue;
      if (!di && !dj) diag[k] = v; else { cols.push((j + dj) * nx + i + di); vals.push(v); }
    }
  }
  start[N] = cols.length;
  return { start, cols: Int32Array.from(cols), vals: Float64Array.from(vals), diag };
}

/** The bilinear prolongation's weights from a fine node (i, j) to the coarse nodes round it. */
function parents(i: number, j: number, cnx: number, out: number[]): number {
  const ci = i >> 1, cj = j >> 1, oi = i & 1, oj = j & 1;
  let n = 0;
  const put = (a: number, b: number, w: number) => { out[n++] = b * cnx + a; out[n++] = w; };
  if (oi && oj) { put(ci, cj, 0.25); put(ci + 1, cj, 0.25); put(ci, cj + 1, 0.25); put(ci + 1, cj + 1, 0.25); }
  else if (oi) { put(ci, cj, 0.5); put(ci + 1, cj, 0.5); }
  else if (oj) { put(ci, cj, 0.5); put(ci, cj + 1, 0.5); }
  else put(ci, cj, 1);
  return n;
}

/** The Galerkin coarse matrix P^T A P over the fine level's active nodes (so the V-cycle always converges). */
function galerkin(F: Level, cnx: number, cny: number): Slots {
  const C = new Float64Array(cnx * cny * 25);
  const pp: number[] = new Array(8), pq: number[] = new Array(8);
  for (let k = 0; k < F.nx * F.ny; k++) {
    if (!F.active[k]) continue;
    const i = k % F.nx, j = (k - i) / F.nx;
    const np = parents(i, j, cnx, pp);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const a = F.A[k * 25 + SLOT(di, dj)];
      if (!a) continue;
      const q = k + dj * F.nx + di;
      if (!F.active[q]) continue;
      const nq = parents(i + di, j + dj, cnx, pq);
      for (let x = 0; x < np; x += 2) for (let y = 0; y < nq; y += 2) {
        const c = pp[x], d = pq[y];
        const ci = c % cnx, cj = (c - ci) / cnx, di2 = (d % cnx) - ci, dj2 = (d - (d % cnx)) / cnx - cj;
        C[c * 25 + SLOT(di2, dj2)] += pp[x + 1] * a * pq[y + 1];
      }
    }
  }
  return C;
}

function level(nx: number, ny: number, A: Slots, fixed: Uint8Array | null): Level {
  const sys = csr(A, nx, ny);
  const active = new Uint8Array(nx * ny), free: number[] = [];
  for (let k = 0; k < nx * ny; k++) if (sys.diag[k] > 1e-12 && !(fixed && fixed[k])) { active[k] = 1; free.push(k); }
  return { nx, ny, A, sys, active, free: Int32Array.from(free), h: new Float64Array(nx * ny), b: new Float64Array(nx * ny) };
}

/** The grid levels: the finest (its controls fixed), then each coarser one with every other node (Galerkin), down
 *  to about six nodes along the shorter side. */
function hierarchy(nx: number, ny: number, A: Slots, fixed: Uint8Array): Level[] {
  const levels = [level(nx, ny, A, fixed)];
  for (;;) {
    const F = levels[levels.length - 1];
    const cnx = Math.ceil((F.nx - 1) / 2) + 1, cny = Math.ceil((F.ny - 1) / 2) + 1;
    if (F.nx * F.ny <= 300 || Math.min(cnx, cny) < 4 || levels.length >= 9) return levels;
    levels.push(level(cnx, cny, galerkin(F, cnx, cny), null));
  }
}

/** Gauss-Seidel sweeps over the active nodes, forward (or backward); returns the largest change. */
function smooth(L: Level, sweeps: number, backward: boolean, omega = 1): number {
  const { start, cols, vals, diag } = L.sys, h = L.h, b = L.b, free = L.free;
  let worst = 0;
  for (let n = 0; n < sweeps; n++) {
    worst = 0;
    for (let m0 = 0; m0 < free.length; m0++) {
      const k = free[backward ? free.length - 1 - m0 : m0];
      let s = b[k];
      for (let e = start[k]; e < start[k + 1]; e++) s -= vals[e] * h[cols[e]];
      const d = omega * (s / diag[k] - h[k]);
      h[k] += d;
      if (d > worst) worst = d; else if (-d > worst) worst = -d;
    }
  }
  return worst;
}

/** The fine level's residual, restricted (P^T) to the coarse level's right side; the coarse unknown starts at 0. */
function restrict(F: Level, C: Level) {
  const { start, cols, vals, diag } = F.sys, h = F.h;
  const pp: number[] = new Array(8);
  C.b.fill(0);
  C.h.fill(0);
  for (let k = 0; k < F.nx * F.ny; k++) {
    if (!F.active[k]) continue;
    let r = F.b[k] - diag[k] * h[k];
    for (let e = start[k]; e < start[k + 1]; e++) r -= vals[e] * h[cols[e]];
    const i = k % F.nx, j = (k - i) / F.nx;
    const n = parents(i, j, C.nx, pp);
    for (let x = 0; x < n; x += 2) C.b[pp[x]] += pp[x + 1] * r;
  }
}

/** Adds the coarse level's correction (P e) to the fine level's active nodes. */
function prolongAdd(C: Level, F: Level) {
  const pp: number[] = new Array(8);
  for (let k = 0; k < F.nx * F.ny; k++) {
    if (!F.active[k]) continue;
    const i = k % F.nx, j = (k - i) / F.nx;
    const n = parents(i, j, C.nx, pp);
    let v = 0;
    for (let x = 0; x < n; x += 2) v += pp[x + 1] * C.h[pp[x]];
    F.h[k] += v;
  }
}

const PRE = 2, POST = 2;
/** Solves the coarsest level exactly (dense elimination over its active nodes; a vanishing pivot, a direction
 *  nothing holds, keeps its start). */
function direct(L: Level) {
  const idx = L.free, n = idx.length;
  if (!n) return;
  const pos = new Map<number, number>();
  idx.forEach((k, m) => pos.set(k, m));
  const M = new Float64Array(n * n), r = new Float64Array(n);
  for (let m = 0; m < n; m++) {
    const k = idx[m];
    M[m * n + m] = L.sys.diag[k];
    let s = L.b[k];
    for (let e = L.sys.start[k]; e < L.sys.start[k + 1]; e++) {
      const q = pos.get(L.sys.cols[e]);
      if (q !== undefined) M[m * n + q] = L.sys.vals[e]; else s -= L.sys.vals[e] * L.h[L.sys.cols[e]];
    }
    r[m] = s;
  }
  // symmetric positive (semi)definite: elimination without pivoting
  const scale = Math.max(...Array.from(L.sys.diag));
  const skip = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const d = M[p * n + p];
    if (!(d > 1e-10 * scale)) { skip[p] = 1; continue; }
    for (let q = p + 1; q < n; q++) {
      const f = M[q * n + p] / d;
      if (!f) continue;
      for (let c = p; c < n; c++) M[q * n + c] -= f * M[p * n + c];
      r[q] -= f * r[p];
    }
  }
  const x = new Float64Array(n);
  for (let p = n - 1; p >= 0; p--) {
    if (skip[p]) { x[p] = 0; continue; }
    let s = r[p];
    for (let c = p + 1; c < n; c++) s -= M[p * n + c] * x[c];
    x[p] = s / M[p * n + p];
  }
  for (let m = 0; m < n; m++) L.h[idx[m]] = x[m];
}

/** One V-cycle (symmetric: forward sweeps down, backward sweeps up). */
function vcycle(levels: Level[], l: number) {
  const L = levels[l];
  if (l === levels.length - 1) { direct(L); return; }
  smooth(L, PRE, false);
  restrict(L, levels[l + 1]);
  vcycle(levels, l + 1);
  prolongAdd(levels[l + 1], L);
  smooth(L, POST, true);
}

/** Conjugate gradients until the largest change in a step is under TOL metres (at most MAX_STEPS steps). */
const TOL = 1e-5, MAX_STEPS = 300;

/** Conjugate gradients for A x = rhs on the finest level's active nodes (x starts as F.h, whose fixed nodes hold
 *  their heights), preconditioned by one V-cycle; returns the steps. */
function pcg(levels: Level[], rhs: Float64Array): number {
  const F = levels[0], N = F.h.length, { start, cols, vals, diag } = F.sys, act = F.free;
  const x = Float64Array.from(F.h);
  const mul = (v: Float64Array, out: Float64Array) => {   // out = A v over the active rows
    for (let m = 0; m < act.length; m++) {
      const k = act[m];
      let s = diag[k] * v[k];
      for (let e = start[k]; e < start[k + 1]; e++) s += vals[e] * v[cols[e]];
      out[k] = s;
    }
  };
  const r = new Float64Array(N), z = new Float64Array(N), p = new Float64Array(N), q = new Float64Array(N);
  mul(x, r);
  for (let m = 0; m < act.length; m++) r[act[m]] = rhs[act[m]] - r[act[m]];
  const precond = () => {
    F.b.set(r); F.h.fill(0);
    vcycle(levels, 0);
    for (let m = 0; m < act.length; m++) z[act[m]] = F.h[act[m]];
  };
  const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let m = 0; m < act.length; m++) s += a[act[m]] * b[act[m]]; return s; };
  precond();
  p.set(z);
  let rz = dot(r, z), steps = 0;
  while (steps < MAX_STEPS && rz > 0) {
    mul(p, q);   // p is 0 on the fixed nodes
    const pq = dot(p, q);
    if (!(pq > 0)) break;
    const alpha = rz / pq;
    let worst = 0;
    for (let m = 0; m < act.length; m++) {
      const k = act[m], d = alpha * p[k];
      x[k] += d; r[k] -= alpha * q[k];
      if (Math.abs(d) > worst) worst = Math.abs(d);
    }
    steps++;
    if (worst < TOL) break;
    precond();
    const rz2 = dot(r, z);
    const beta = rz2 / rz;
    rz = rz2;
    for (let m = 0; m < act.length; m++) { const k = act[m]; p[k] = z[k] + beta * p[k]; }
  }
  F.h.set(x);
  return steps;
}

/** A pad's bank (#730): the pad shapes the ground only this many metres out from its outline, BANK times its rise
 *  over the ground without it (an average slope of 1:BANK, steepest about 1.5 times that), at least BANK_MIN. The same for a retaining wall on a
 *  plot with pads, out from its line, by its larger side's step. */
const BANK = 5, BANK_MIN = 2;

/** The surface, with the pads' reach kept to their banks (#730). The spline alone carries a pad's height over the
 *  whole plot (on a plot with no other heights, everywhere), so the ground is solved first without the pads and the
 *  retaining walls (which hold up a pad's edge: alone they would carry its height over the plot the same way); then
 *  again with them, every node farther than a bank from all pads and walls held at that first surface. The spline
 *  shapes the pad, its bank and the controls in it; the rest stays where the other controls put it. */
function solve(plot: Site['plot'], t: Terrain, ws: Breakline[][], ps: number[] = [], skip?: (x: number, y: number) => boolean): Grid {
  const pads = t.lines.filter((l) => l.flat && l.closed && l.points.length >= 3);
  if (!pads.length) return solveRaw(plot, t, ws, ps, skip);
  const g0 = solveRaw(plot, { ...t, lines: t.lines.filter((l) => !pads.includes(l)) }, [], ps, skip);
  const { nx, ny, step, x0, y0 } = g0;
  const near = new Uint8Array(nx * ny);
  const at = (x: number, y: number) => {
    const i = Math.min(Math.max(Math.round((x - x0) / step), 0), nx - 1), j = Math.min(Math.max(Math.round((y - y0) / step), 0), ny - 1);
    return g0.h[j * nx + i];
  };
  /** Marks every node within `bank` of the polyline (and, closed, inside it). */
  const mark = (pts: P2[], closed: boolean, bank: number) => {
    const ring = closed ? [...pts, pts[0]] : pts;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const [x, y] of pts) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    const i0 = Math.max(0, Math.floor((bx0 - bank - x0) / step)), i1 = Math.min(nx - 1, Math.ceil((bx1 + bank - x0) / step));
    const j0 = Math.max(0, Math.floor((by0 - bank - y0) / step)), j1 = Math.min(ny - 1, Math.ceil((by1 + bank - y0) / step));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * nx + i;
      if (near[k]) continue;
      const x = x0 + i * step, y = y0 + j * step;
      let d = closed && inPoly(x, y, pts) ? 0 : Infinity;
      for (let s = 1; s < ring.length && d >= bank; s++) {
        const [ax, ay] = ring[s - 1], [bx, by] = ring[s], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const u = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
        d = Math.min(d, Math.hypot(x - ax - u * dx, y - ay - u * dy));
      }
      if (d < bank) near[k] = 1;
    }
  };
  for (const l of pads) {
    let rise = 0;
    for (const k of padNodes(g0, l.points)) { near[k] = 1; rise = Math.max(rise, Math.abs(l.h - g0.h[k])); }
    mark(l.points, true, Math.max(BANK_MIN, BANK * rise));
  }
  for (const segs of ws) {
    let rise = 0;
    for (const sg of segs) for (const [p, u] of [[sg.a, 0], [sg.b, 1]] as [P2, number][]) {
      const g = at(p[0], p[1]);
      rise = Math.max(rise, Math.abs(sideAt(sg, u, true) - g), Math.abs(sideAt(sg, u, false) - g));
    }
    mark([segs[0].a, ...segs.map((sg) => sg.b)], false, Math.max(BANK_MIN, BANK * rise));
  }
  const hold = new Float64Array(nx * ny);
  for (let k = 0; k < hold.length; k++) hold[k] = near[k] ? NaN : g0.h[k];
  return solveRaw(plot, t, ws, ps, skip, hold);
}

/** The grid nodes a pad holds: every node inside its outline, and every node of a cell the outline crosses. */
function padNodes(g: Omit<Grid, 'h'>, pts: P2[]): number[] {
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [x, y] of pts) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
  const i0 = Math.max(0, Math.floor((bx0 - g.x0) / g.step)), i1 = Math.min(g.nx - 1, Math.ceil((bx1 - g.x0) / g.step));
  const j0 = Math.max(0, Math.floor((by0 - g.y0) / g.step)), j1 = Math.min(g.ny - 1, Math.ceil((by1 - g.y0) / g.step));
  const mine = new Set<number>();
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (inPoly(g.x0 + i * g.step, g.y0 + j * g.step, pts)) mine.add(j * g.nx + i);
  for (const [x, y] of samples(pts, true, g.step / 4)) {
    const ci = Math.min(Math.max(Math.floor((x - g.x0) / g.step), 0), g.nx - 2);
    const cj = Math.min(Math.max(Math.floor((y - g.y0) / g.step), 0), g.ny - 2);
    for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) mine.add((cj + dj) * g.nx + ci + di);
  }
  return [...mine].sort((a, b) => a - b);
}

/** The spline through the controls; `hold` (absolute heights, NaN where free) fixes more nodes (a pad's bank, #730). */
function solveRaw(plot: Site['plot'], t: Terrain, ws: Breakline[][], ps: number[] = [], skip?: (x: number, y: number) => boolean, hold?: Float64Array): Grid {
  const [x0, y0, x1, y1] = plot;
  const step = t.step;
  const nx = Math.max(3, Math.ceil((x1 - x0) / step - 1e-9) + 1);
  const ny = Math.max(3, Math.ceil((y1 - y0) / step - 1e-9) + 1);
  const g: Grid = { x0, y0, step, nx, ny, h: new Float64Array(nx * ny) };
  const c = controls(g, plot, t, ws, ps, skip);
  if (hold) for (let k = 0; k < hold.length; k++) if (!c.fixed[k] && !Number.isNaN(hold[k])) { c.fixed[k] = 1; c.val[k] = hold[k]; }
  // the plot's corners give a base (bilinear between them: a plane for a plain slope); the spline carries the
  // rest, the controls' heights over that base, and is 0 at the corners
  const [cx0, cy0, cx1, cy1] = plot;
  const base = (x: number, y: number) => {
    if (!t.corners) return 0;
    const u = Math.min(Math.max((x - cx0) / (cx1 - cx0), 0), 1), v = Math.min(Math.max((y - cy0) / (cy1 - cy0), 0), 1);
    const [sw, se, ne, nw] = t.corners;
    return (sw * (1 - u) + se * u) * (1 - v) + (nw * (1 - u) + ne * u) * v;
  };
  for (let n = 0; n < c.springs.length; n += 4) c.springs[n + 2] -= base(c.springs[n], c.springs[n + 1]);
  for (let k = 0; k < c.val.length; k++) if (c.fixed[k]) c.val[k] -= base(x0 + (k % nx) * step, y0 + Math.floor(k / nx) * step);
  const { A, b } = energy(g, t.tension, c.springs, ws);
  const levels = hierarchy(nx, ny, A, c.fixed);
  const F = levels[0];
  // start: every free node at the springs' mean height, the pads' nodes at theirs
  let mean = 0;
  for (let n = 2; n < c.springs.length; n += 4) mean += c.springs[n] / (c.springs.length / 4);
  F.h.fill(mean);
  for (let k = 0; k < F.h.length; k++) if (c.fixed[k]) F.h[k] = c.val[k];
  terrainStats.steps = pcg(levels, b);
  for (let k = 0; k < F.h.length; k++) F.h[k] += base(x0 + (k % nx) * step, y0 + Math.floor(k / nx) * step);
  terrainStats.levels = levels.length;
  terrainStats.nodes = nx * ny;
  g.h = F.h;
  return g;
}
