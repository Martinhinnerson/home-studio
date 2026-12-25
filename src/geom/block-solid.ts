// A block as a solid (#223): its faces, pushing a side along its normal, and its cuts (recesses and holes).
// Every cut is a rectangle on a side face or on the top, so each removes a vertical prism: a rectangle in plan
// between two heights. The solid is therefore the outline from the floor up minus those prisms, and its mesh,
// its plan section and the check that two cuts do not overlap all come from one division of the outline into
// convex cells by the cuts' edges.
//
// "Outline" here is the corners in the order the file has them (a rect: from its south-west corner
// counter-clockwise, so its sides are 0 south, 1 east, 2 north, 3 west). Side i runs from corner i to i + 1.
import type { P2 } from '../core/spec.ts';
import type { Material } from './materials.ts';
import { Mesh, signedArea, type V3 } from './mesh.ts';
import { triangulate } from './triangulate.ts';

export type BlockSide = number | 'n' | 's' | 'e' | 'w';
/** A cut as the file has it: on a side, `at` is [along the face from its left end, above the floor]; on the top,
 *  [along side 0, in from it]. `size` is [across, up] (top: [along side 0, in from it]). */
export interface CutSpec { side: BlockSide | 'top'; at: [number, number]; size: [number, number]; depth?: number | null; hole?: boolean }
/** A cut as what it takes away: a rectangle in plan between two heights. */
export interface CutVolume { foot: P2[]; z0: number; z1: number }

export const CUT_OUTSIDE = 'The cut is outside the face';
export const CUT_DEEP = 'The cut is deeper than the block there. Make it a hole to go all the way through';
export const CUT_SMALL = 'A cut must be at least 1 cm each way';
export const CUT_OVERLAP = 'The cut overlaps another cut';
export const BLOCK_CROSSES = 'The outline would cross itself';
export const BLOCK_THIN = 'The block would be thinner than 1 cm';
export const SIDE_UNKNOWN = 'Give the side as its number: no side faces clearly that way';

const LEAST = 0.01;
/** How far a value may be past a face's edge and still be on it (corners are kept to the millimetre). */
const TOL = 0.002;
/** A cut's footprint starts this far outside its face, so that no skin is left over it. */
const PROUD = 0.001;

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const crs = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const along = (p: P2, u: P2, s: number): P2 => [p[0] + u[0] * s, p[1] + u[1] * s];

export const rectOutline = (r: readonly number[]): P2[] => {
  const x0 = Math.min(r[0]!, r[2]!), x1 = Math.max(r[0]!, r[2]!), y0 = Math.min(r[1]!, r[3]!), y1 = Math.max(r[1]!, r[3]!);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
};

/** A side face: `a` its left end seen from outside, `u` along it to the right, `n` out of the block. */
export interface Face { a: P2; u: P2; n: P2; len: number }
export function sideFace(pts: readonly P2[], i: number): Face {
  const ccw = signedArea(pts as P2[]) > 0, p = pts[i]!, q = pts[(i + 1) % pts.length]!;
  const [a, b] = ccw ? [p, q] : [q, p];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  return { a, u, n: [u[1], -u[0]], len };
}

const COMPASS: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
/** The number of a side given as a number or as the way it faces; a text says why there is none. */
export function sideIndex(pts: readonly P2[], side: unknown): number | string {
  if (typeof side === 'number') return Number.isInteger(side) && side >= 0 && side < pts.length ? side : `side is 0 to ${pts.length - 1}`;
  const dir = typeof side === 'string' ? COMPASS[side] : undefined;
  if (!dir) return 'side is a number, n, s, e, w or top';
  const facing = pts.map((_, i) => dot(sideFace(pts, i).n, dir));
  const best = Math.max(...facing);
  // of an L's two sides that face the same way, the outermost; two at 45 degrees face neither way clearly
  const same = facing.map((f, i) => ({ f, i, out: dot(sideFace(pts, i).a, dir) })).filter((c) => c.f > best - 1e-3).sort((a, b) => b.out - a.out);
  if (best < 0.71) return SIDE_UNKNOWN;
  return same[0]!.i;
}

/** Whether a point is inside the outline or within `eps` of it. */
function within(pts: readonly P2[], p: P2, eps = 1e-6): boolean {
  if (pts.some((a, i) => distToSegment(p, a, pts[(i + 1) % pts.length]!) <= eps)) return true;
  return inside(pts, p);
}
function inside(pts: readonly P2[], p: P2): boolean {
  let in_ = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!, [xj, yj] = pts[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) in_ = !in_;
  }
  return in_;
}
function distToSegment(p: P2, a: P2, b: P2): number {
  const ab = sub(b, a), l = dot(ab, ab), s = l ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l)) : 0;
  return Math.hypot(p[0] - a[0] - ab[0] * s, p[1] - a[1] - ab[1] * s);
}
const crosses = (a: P2, b: P2, c: P2, d: P2) => {
  const s = (p: P2, q: P2, r: P2) => { const v = crs(sub(q, p), sub(r, p)); return Math.abs(v) < 1e-9 ? 0 : Math.sign(v); };
  return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0;
};
/** Whether a rectangle lies in the outline (touching it is in). */
function rectWithin(pts: readonly P2[], rect: P2[]): boolean {
  const mid: P2 = [rect.reduce((s, p) => s + p[0], 0) / 4, rect.reduce((s, p) => s + p[1], 0) / 4];
  // drawn in a hair, so that a side on the outline is not read as through it
  const r = rect.map((p) => { const d = sub(p, mid), l = Math.hypot(d[0], d[1]) || 1; return along(p, [d[0] / l, d[1] / l], -Math.min(TOL, l / 2)); });
  return r.every((p) => within(pts, p)) && r.every((a, i) => pts.every((c, k) => !crosses(a, r[(i + 1) % 4]!, c, pts[(k + 1) % pts.length]!)))
    && pts.every((p) => !inside(r, p));
}

/** What one cut takes away from a block `height` high, or why it cannot be. */
export function cutVolume(pts: readonly P2[], height: number, c: CutSpec): CutVolume | string {
  const [u, v] = c.at, [w, h] = c.size, hole = c.hole === true;
  if (![u, v, w, h].every(Number.isFinite)) return 'a cut is {side, at: [x, y], size: [width, height], depth} or hole: true';
  if (!(w >= LEAST - 1e-9 && h >= LEAST - 1e-9) || (!hole && !(Number(c.depth) >= LEAST - 1e-9))) return CUT_SMALL;
  if (hole && c.depth != null) return 'A hole goes all the way through: leave the depth out';
  const d = Number(c.depth);
  if (c.side === 'top') {
    const f = sideFace(pts, 0), inward: P2 = [-f.n[0], -f.n[1]];
    const corner = (s: number, t: number) => along(along(f.a, f.u, s), inward, t);
    const foot = [corner(u, v), corner(u + w, v), corner(u + w, v + h), corner(u, v + h)];
    if (!rectWithin(pts, foot)) return CUT_OUTSIDE;
    if (!hole && d > height - LEAST + 1e-9) return CUT_DEEP;
    // a footprint on the outline is taken a hair past it
    const [s0, s1, t0, t1] = [u <= TOL ? u - PROUD : u, u + w >= f.len - TOL ? u + w + PROUD : u + w, v <= TOL ? v - PROUD : v, v + h];
    return { foot: [corner(s0, t0), corner(s1, t0), corner(s1, t1), corner(s0, t1)], z0: hole ? -1 : height - d, z1: height + 1 };
  }
  const i = sideIndex(pts, c.side);
  if (typeof i === 'string') return i;
  const f = sideFace(pts, i), inward: P2 = [-f.n[0], -f.n[1]];
  if (u < -TOL || u + w > f.len + TOL || v < -TOL || v + h > height + TOL) return CUT_OUTSIDE;
  const rect = (s0: number, s1: number, t0: number, t1: number): P2[] =>
    [along(along(f.a, f.u, s0), inward, t0), along(along(f.a, f.u, s1), inward, t0), along(along(f.a, f.u, s1), inward, t1), along(along(f.a, f.u, s0), inward, t1)];
  if (!hole && !rectWithin(pts, rect(u, u + w, 0, d + LEAST))) return CUT_DEEP;
  const far = hole ? Math.max(...pts.map((p) => dot(sub(p, f.a), inward))) + 0.01 : d;
  return { foot: rect(u, u + w, -PROUD, far), z0: v <= TOL ? -1 : v, z1: v + h >= height - TOL ? height + 1 : v + h };
}

/** The volumes of a block's cuts, or the first one that cannot be and why. */
export function cutVolumes(pts: readonly P2[], height: number, cuts: readonly CutSpec[]): CutVolume[] | { cut: number; problem: string } {
  const out: CutVolume[] = [];
  for (let k = 0; k < cuts.length; k++) {
    const v = cutVolume(pts, height, cuts[k]!);
    if (typeof v === 'string') return { cut: k, problem: v };
    out.push(v);
    const shared = solidCells(pts, out).cells.some((c) => c.in.includes(k) && c.in.some((j) => j !== k
      && Math.min(out[j]!.z1, v.z1, height) - Math.max(out[j]!.z0, v.z0, 0) > 1e-6));
    if (shared) return { cut: k, problem: CUT_OVERLAP };
  }
  return out;
}

// --- the cells -------------------------------------------------------------------------------

export interface Cells { points: P2[]; cells: { v: number[]; in: number[] }[] }

/** The outline in convex cells, each wholly inside or outside every cut's footprint. Neighbours share their
 *  corners (every cell is split by every edge's whole line), so faces made from them meet without gaps. */
export function solidCells(outline: readonly P2[], volumes: readonly CutVolume[]): Cells {
  const points: P2[] = [];
  const vertex = (p: P2) => {
    const k = points.findIndex((q) => Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6);
    return k >= 0 ? k : points.push(p) - 1;
  };
  const ccw = signedArea(outline as P2[]) > 0 ? [...outline] : [...outline].reverse();
  let cells = triangulate(ccw.map(([x, y]) => [x, y, 0] as V3), [0, 0, 1]).map((t) => t.map((i) => vertex(ccw[i]!)));
  for (const vol of volumes) {
    for (let e = 0; e < vol.foot.length; e++) {
      const a = vol.foot[e]!, d = sub(vol.foot[(e + 1) % vol.foot.length]!, a), l = Math.hypot(d[0], d[1]);
      if (l < 1e-9) continue;
      const off = (i: number) => { const s = crs(d, sub(points[i]!, a)) / l; return Math.abs(s) < 2e-6 ? 0 : s; };
      cells = cells.flatMap((cell) => {
        const s = cell.map(off);
        if (!(s.some((x) => x > 0) && s.some((x) => x < 0))) return [cell];
        const left: number[] = [], right: number[] = [];
        cell.forEach((i, k) => {
          const j = cell[(k + 1) % cell.length]!, si = s[k]!, sj = s[(k + 1) % cell.length]!;
          if (si >= 0) left.push(i);
          if (si <= 0) right.push(i);
          if (si * sj < 0) {
            const p = points[i]!, q = points[j]!, m = vertex(along(p, sub(q, p), si / (si - sj)));
            left.push(m); right.push(m);
          }
        });
        return [left, right];
      });
    }
  }
  return {
    points,
    cells: cells.map((v) => {
      const mid: P2 = [v.reduce((s, i) => s + points[i]![0], 0) / v.length, v.reduce((s, i) => s + points[i]![1], 0) / v.length];
      return { v, in: volumes.flatMap((vol, k) => (inside(vol.foot, mid) ? [k] : [])) };
    }),
  };
}

const solidAt = (cell: { in: number[] }, volumes: readonly CutVolume[], z: number) => !cell.in.some((k) => z > volumes[k]!.z0 && z < volumes[k]!.z1);
/** For each directed edge of a cell, the cell on its other side. */
function neighbours(c: Cells): Map<string, { in: number[] }> {
  const map = new Map<string, { in: number[] }>();
  for (const cell of c.cells) cell.v.forEach((i, k) => map.set(`${i},${cell.v[(k + 1) % cell.v.length]}`, cell));
  return map;
}

/** The block from z0 to z1 less its cuts, as a closed mesh. `top`: the material where it is cut off at z1
 *  (the floor view's cut). `openBottom`: without the faces at z0 (an upper part standing on the lower). */
export function cutMesh(mesh: Mesh, outline: readonly P2[], volumes: readonly CutVolume[], z0: number, z1: number, m: Material, o: { top?: Material | null; openBottom?: boolean } = {}): void {
  if (z1 - z0 < 1e-6) return;
  const c = solidCells(outline, volumes), over = neighbours(c);
  const levels = [...new Set([z0, z1, ...volumes.flatMap((v) => [v.z0, v.z1]).filter((z) => z > z0 + 1e-6 && z < z1 - 1e-6)])].sort((a, b) => a - b);
  const at = (i: number, z: number): V3 => [c.points[i]![0], c.points[i]![1], z];
  for (const cell of c.cells) {
    levels.forEach((z, k) => {
      const below = k > 0 && solidAt(cell, volumes, (levels[k - 1]! + z) / 2);
      const above = k < levels.length - 1 && solidAt(cell, volumes, (z + levels[k + 1]!) / 2);
      if (below && !above) mesh.face(cell.v.map((i) => at(i, z)), k === levels.length - 1 && o.top ? o.top : m);
      if (above && !below && !(k === 0 && o.openBottom)) mesh.face([...cell.v].reverse().map((i) => at(i, z)), m);
      if (!above) return;
      const top = levels[k + 1]!, mid = (z + top) / 2;
      cell.v.forEach((i, e) => {
        const j = cell.v[(e + 1) % cell.v.length]!, next = over.get(`${j},${i}`);
        if (!next || !solidAt(next, volumes, mid)) mesh.face([at(i, z), at(j, z), at(j, top), at(i, top)], m);
      });
    });
  }
}

/** The outline of the block cut level at z: loops, the outer ones counter-clockwise and holes clockwise. */
export function sectionLoops(outline: readonly P2[], volumes: readonly CutVolume[], z: number): P2[][] {
  const c = solidCells(outline, volumes), over = neighbours(c);
  const from = new Map<number, number[]>();
  for (const cell of c.cells) {
    if (!solidAt(cell, volumes, z)) continue;
    cell.v.forEach((i, e) => {
      const j = cell.v[(e + 1) % cell.v.length]!, next = over.get(`${j},${i}`);
      if (!next || !solidAt(next, volumes, z)) from.set(i, [...(from.get(i) ?? []), j]);
    });
  }
  const loops: P2[][] = [];
  for (const [start, list] of from) {
    while (list.length) {
      const loop = [start];
      for (let i = list.pop()!; i !== start && loop.length <= c.points.length; i = from.get(i)!.pop()!) loop.push(i);
      const pts = loop.map((i) => c.points[i]!);
      // without the corners the division made along a straight side
      const tidy = pts.filter((p, k) => Math.abs(crs(sub(p, pts[(k + pts.length - 1) % pts.length]!), sub(pts[(k + 1) % pts.length]!, p))) > 1e-7);
      if (tidy.length >= 3) loops.push(tidy);
    }
  }
  return loops;
}

// --- push and pull ---------------------------------------------------------------------------

/** Side i moved `by` metres out along its normal (in: negative), its neighbours keeping their directions;
 *  or why that cannot be. */
export function pushOutline(pts: readonly P2[], i: number, by: number): P2[] | string {
  const n = pts.length, j = (i + 1) % n, f = sideFace(pts, i);
  const out = pts.map((p) => [...p] as P2);
  for (const [end, other] of [[i, (i + n - 1) % n], [j, (j + 1) % n]] as const) {
    const d = sub(pts[end]!, pts[other]!), c = crs(d, f.u);
    if (Math.abs(c) < 1e-6 * (Math.hypot(d[0], d[1]) || 1)) return 'The side next to it runs the same way. Remove the extra corner first';
    // where the neighbour's line meets the moved side
    const s = crs(sub(along(pts[i]!, f.n, by), pts[other]!), f.u) / c;
    out[end] = along(pts[other]!, d, s);
  }
  // no side turned round, nothing crossing, nothing nearer than 1 cm
  const prev = (i + n - 1) % n;
  for (const e of [prev, i, j]) {
    const a = sub(pts[(e + 1) % n]!, pts[e]!), b = sub(out[(e + 1) % n]!, out[e]!);
    // a side that ran out: pushed in, there is nothing left there; pulled out, it would pass the other way
    if (dot(a, b) <= 0) return by < 0 || Math.hypot(b[0], b[1]) < LEAST ? BLOCK_THIN : BLOCK_CROSSES;
    if (Math.hypot(b[0], b[1]) < LEAST - 2e-3) return BLOCK_THIN;
  }
  for (let a = 0; a < n; a++) for (let b = a + 2; b < n; b++) {
    if (a === 0 && b === n - 1) continue;
    if (crosses(out[a]!, out[a + 1]!, out[b]!, out[(b + 1) % n]!)) return BLOCK_CROSSES;
  }
  for (let v = 0; v < n; v++) for (let e = 0; e < n; e++) {
    if (v === e || v === (e + 1) % n) continue;
    if (![i, j].includes(v) && ![prev, i, j].includes(e)) continue;
    if (distToSegment(out[v]!, out[e]!, out[(e + 1) % n]!) < LEAST - 1e-6) return BLOCK_THIN;
  }
  if (Math.sign(signedArea(out)) !== Math.sign(signedArea(pts as P2[]))) return BLOCK_CROSSES;
  return out;
}

/** The cuts after the outline changed from `was` to `now`, each where it stood: `at` is counted from a
 *  face's left end, which a push of a neighbouring side moves. A cut on the pushed face goes with it. */
export function keptCuts(was: readonly P2[], now: readonly P2[], cuts: readonly CutSpec[]): ([number, number] | null)[] {
  const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
  return cuts.map((c) => {
    const i = c.side === 'top' ? 0 : sideIndex(was, c.side);
    if (typeof i === 'string') return null;
    const a = sideFace(was, i), b = sideFace(now, i), moved = sub(b.a, a.a);
    const at: [number, number] = [r3(c.at[0] - dot(moved, a.u)), c.side === 'top' ? r3(c.at[1] + dot(moved, a.n)) : c.at[1]];
    return at[0] === c.at[0] && at[1] === c.at[1] ? null : at;
  });
}
