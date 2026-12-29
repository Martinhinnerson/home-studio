// The outline of a thing seen straight on (#907): what stands outside is drawn on a facade as its silhouette, not with
// every edge of its model. The triangles are laid in a fine grid over the picture (its edges at the thing's own, so its
// width and height are exact), the grid's outline is traced and straightened, with a limit on its points whatever the
// model holds. It comes back as flat cards at the depth of what is seen, so that hidden-lines.ts hides what is behind
// the thing and the thing behind what is in front; one that reaches far into the picture is several, each at its own depth. Pure.

import type { SeenTriangle } from './hidden-lines.ts';

type P3 = [number, number, number];
type P = [number, number];

const CELLS = 24_000, FINE = 0.003;       // the grid: this many cells at most, none finer than this (metres)
const SLICE = 0.6, SLICES = 12;           // a card stands for this much depth
const POINTS = 60, SQUARE = 160;          // corners of one closed line (the outside, each hole) at most; more for one of level and plumb sides (a comb of rafters), whose corners are all its own

/** A thing's cards. `tris`: its triangles as seen, x to the right, z up, d away. */
export function silhouette(tris: readonly (readonly P3[])[]): SeenTriangle['p'][] {
  const lo: P3 = [Infinity, Infinity, Infinity], hi: P3 = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (const p of t) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[k]!); hi[k] = Math.max(hi[k]!, p[k]!); }
  const w = hi[0] - lo[0], h = hi[1] - lo[1], deep = hi[2] - lo[2];
  if (!(w > 0.002 && h > 0.002)) return [];
  const cell = Math.max(FINE, Math.sqrt(w * h / CELLS), Math.max(w, h) / 4000), nx = Math.max(1, Math.round(w / cell)), nz = Math.max(1, Math.round(h / cell));
  const n = Math.min(SLICES, Math.max(1, Math.ceil(deep / SLICE - 1e-6))), covered = new Uint8Array(nx * nz), out: SeenTriangle['p'][] = [];
  for (let s = 0; s < n; s++) {
    const d0 = lo[2] + deep * s / n, d1 = lo[2] + deep * (s + 1) / n, grid = new Uint8Array(nx * nz);
    let depth = Infinity;
    for (const t of tris) {
      const piece = n === 1 ? t : between(t, d0, d1);
      if (piece.length < 3) continue;
      for (const p of piece) depth = Math.min(depth, p[2]!);
      fill(grid, nx, nz, piece.map((p) => [(p[0]! - lo[0]) / w * nx, (p[1]! - lo[1]) / h * nz]));
    }
    let more = false;
    grid.forEach((v, i) => { if (v && !covered[i]) { covered[i] = 1; more = true; } });
    if (!more) continue;                  // all of it is behind what is nearer
    // with what is nearer in it, so that no slit is left between the two
    for (const t of areas(outlines(covered, nx, nz))) out.push(t.map(([x, z]) => [lo[0] + x / nx * w, lo[1] + z / nz * h, depth]) as SeenTriangle['p']);
  }
  return out;
}

/** The part of a triangle between two depths, or (k 1) two heights. */
export function between(t: readonly P3[], d0: number, d1: number, k: 1 | 2 = 2): readonly P3[] {
  if (t.every((p) => p[k] >= d0 && p[k] <= d1)) return t;
  let poly: P3[] = [...t];
  for (const [d, way] of [[d0, 1], [d1, -1]] as const) {
    const next: P3[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!, a = (p[k] - d) * way, b = (q[k] - d) * way;
      if (a >= 0) next.push(p);
      if (a * b < 0) { const f = a / (a - b); const v = p.map((c, i) => c + (q[i]! - c) * f) as P3; v[k] = d; next.push(v); }
    });
    poly = next;
  }
  return poly;
}

/** Marks the cells whose middle a convex shape covers, and those a part thinner than a cell runs through. */
function fill(grid: Uint8Array, nx: number, nz: number, poly: readonly P[]): void {
  let z0 = Infinity, z1 = -Infinity;
  for (const p of poly) { z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  const thin = z1 - z0 < 1;
  for (let r = Math.max(0, Math.floor(z0)); r <= Math.min(nz - 1, Math.floor(z1)); r++) {
    const z = thin ? Math.min(Math.max(r + 0.5, z0), z1) : r + 0.5;
    if (z < z0 || z > z1) continue;
    let a = Infinity, b = -Infinity;
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      if ((p[1] - z) * (q[1] - z) > 0) return;
      if (p[1] === q[1]) { a = Math.min(a, p[0], q[0]); b = Math.max(b, p[0], q[0]); return; }
      const x = p[0] + (q[0] - p[0]) * (z - p[1]) / (q[1] - p[1]);
      a = Math.min(a, x); b = Math.max(b, x);
    });
    if (a > b) continue;
    let i0 = Math.ceil(a - 0.5 - 1e-6), i1 = Math.floor(b - 0.5 + 1e-6);
    if (i0 > i1) i0 = i1 = Math.floor((a + b) / 2);
    for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) grid[r * nx + i] = 1;
  }
}

/** The closed lines round the marked cells, straightened. */
function outlines(grid: Uint8Array, nx: number, nz: number): P[][] {
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < nz && grid[j * nx + i] === 1, key = (x: number, z: number) => z * (nx + 1) + x;
  const from = new Map<number, [number, number][]>();                       // each cell's outer sides, the cell on the left
  const add = (x: number, z: number, u: number, v: number) => { const k = key(x, z), l = from.get(k); if (l) l.push([u, v]); else from.set(k, [[u, v]]); };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (!at(i, j)) continue;
    if (!at(i, j - 1)) add(i, j, i + 1, j);
    if (!at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
    if (!at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
    if (!at(i - 1, j)) add(i, j + 1, i, j);
  }
  const loops: P[][] = [];
  for (const [k, sides] of from) while (sides.length) {
    const start: P = [k % (nx + 1), Math.floor(k / (nx + 1))], loop: P[] = [start];
    let p = start, dir: P = [0, 0];
    for (;;) {
      const l = from.get(key(p[0], p[1]))!;
      // where two cells meet at a corner only, the line turns left: it stays with its own cell
      let c = 0;
      if (l.length > 1) l.forEach((q, i) => { if (dir[0] * (q[1] - p[1]) - dir[1] * (q[0] - p[0]) > 0) c = i; });
      const q = l.splice(c, 1)[0]! as P, turn: P = [q[0] - p[0], q[1] - p[1]];
      if (turn[0] === dir[0] && turn[1] === dir[1]) loop[loop.length - 1] = q; else loop.push(q);
      p = q; dir = turn;
      if (p[0] === start[0] && p[1] === start[1]) break;
    }
    loop.pop();
    loops.push(loop);
  }
  const size = (l: P[]) => Math.abs(l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const kept = loops.length > 1 ? loops.filter((l) => size(l) >= 4) : loops, use = kept.length ? kept : loops;
  // each line by itself: many holes (a trellis) make neither the outside coarser nor each other vanish
  const done = use.map((l) => {
    for (let e = 0.8; ; e *= 1.6) { const p = straightened(l, e); if (p.length <= (square(p) ? SQUARE : POINTS) || e > Math.max(nx, nz) / 8) return upright(p, [nx, nz]); }
  }).filter((l) => l.length > 2);
  return done.length ? done : [[[0, 0], [nx, 0], [nx, nz], [0, nz]]];
}

/** Whether most sides are level or plumb. */
const square = (l: P[]) => l.filter((p, i) => { const q = l[(i + 1) % l.length]!; return p[0] === q[0] || p[1] === q[1]; }).length > l.length * 0.75;

/** A closed line less the points within `e` of the straight line between those kept. */
function straightened(loop: P[], e: number): P[] {
  if (loop.length <= 4) return loop;
  const far = (a: P) => loop.reduce((m, p, i) => (Math.hypot(p[0] - a[0], p[1] - a[1]) > Math.hypot(loop[m]![0] - a[0], loop[m]![1] - a[1]) ? i : m), 0);
  const i = far(loop[0]!), turned = [...loop.slice(i), ...loop.slice(0, i)], j = turned.indexOf(loop[far(turned[0]!)]!);
  const part = (p: P[]): P[] => {
    const a = p[0]!, b = p[p.length - 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let most = 0, k = 0;
    p.forEach((q, n) => { const d = Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / l; if (d > most) { most = d; k = n; } });
    return most <= e ? [a] : [...part(p.slice(0, k + 1)), ...part(p.slice(k))];
  };
  return [...part(turned.slice(0, j + 1)), ...part([...turned.slice(j), turned[0]!])];
}

/** Long sides a single cell from plumb or level are plumb or level: the cell is the grid's, not the thing's. */
function upright(loop: P[], ends: P): P[] {
  const out = loop.map((p): P => [...p]);
  out.forEach((p, i) => {
    const q = out[(i + 1) % out.length]!;
    for (const k of [0, 1] as const) {
      const off = Math.abs(p[k] - q[k]), long = Math.abs(p[1 - k]! - q[1 - k]!);
      if (off > 0 && off <= 1 && long >= 8) p[k] = q[k] = [p[k], q[k]].find((v) => v === 0 || v === ends[k]) ?? (p[k] + q[k]) / 2;
    }
  });
  return out;
}

/** The inside of closed lines (a line inside another is a hole) as triangles: a band between each two heights with a corner. */
function areas(loops: readonly P[][]): P[][] {
  const sides = loops.flatMap((l) => l.map((p, i) => [p, l[(i + 1) % l.length]!] as const)).filter(([p, q]) => p[1] !== q[1]);
  const zs = [...new Set(loops.flat().map((p) => p[1]))].sort((a, b) => a - b), out: P[][] = [];
  for (let k = 1; k < zs.length; k++) {
    const a = zs[k - 1]!, b = zs[k]!, m = (a + b) / 2, x = ([p, q]: readonly [P, P], z: number) => p[0] + (q[0] - p[0]) * (z - p[1]) / (q[1] - p[1]);
    const cut = sides.filter(([p, q]) => (p[1] - m) * (q[1] - m) < 0).map((s) => [x(s, a), x(s, b), x(s, m)] as const).sort((p, q) => p[2] - q[2]);
    for (let i = 1; i < cut.length; i += 2) {
      const [l, r] = [cut[i - 1]!, cut[i]!];
      if (r[0] - l[0] > 1e-9) out.push([[l[0], a], [r[0], a], [r[1], b]]);
      if (r[1] - l[1] > 1e-9) out.push([[l[0], a], [r[1], b], [l[1], b]]);
    }
  }
  return out;
}
