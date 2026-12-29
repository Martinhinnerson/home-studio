// The lines of a solid model seen straight on, with what lies behind left out (#874): the facade drawings. It takes
// triangles and asks of every edge, piece by piece, which surface is nearest just left and just right of it. A line
// is drawn where the two differ: in depth, in the way they face, or in material. So a triangle's edge inside a flat
// face, an edge behind something and an edge between two parts that touch all give nothing by the same rule, and no
// order of painting is needed. Where two parts run through each other (a chimney through a roof) their meeting line
// is tried as well. Exact on the model's own numbers: no picture is made on the way. Pure.

export type P2D = [number, number];
/** A triangle as seen: x to the viewer's right, z up, d away from the viewer (metres). */
export interface SeenTriangle {
  p: [[number, number, number], [number, number, number], [number, number, number]];   // [x, z, d] each
  mat: string;
  /** Part of a round surface (a pipe, a bent wall): no line between its neighbouring facets. */
  smooth?: boolean;
  /** The part it belongs to; triangles of one part are not cut against each other. */
  part: number;
  /** Clear glass (a railing's): what is behind it is seen through it, in the lightest lines. */
  clear?: boolean;
  /** Something that stands or hangs outside the building (#907): the lines round it are its own. */
  of?: ThingKind;
  /** Part of a silhouette: no lines inside it, but round its glass (another `mat`). */
  card?: boolean;
}
export type ThingKind = 'outdoor' | 'blinds' | 'lamps';
/** outline: against the sky; edge: something stands well in front of what is behind it; detail: the rest; through: behind clear glass. */
export type LineKind = 'outline' | 'edge' | 'detail' | 'through';
export interface SeenLine { a: P2D; b: P2D; kind: LineKind; /** the thing outside the building it belongs to; none: the building */ of?: ThingKind }

export interface HiddenOptions {
  /** Below this a surface point is under the ground there (metres; x, z, d of the point): neither drawn nor seen through. */
  buried?: (x: number, z: number, d: number) => boolean;
  /** Heights where something may go under the ground: a line is looked at more often near them. */
  groundRange?: [number, number];
  /** Steps in depth smaller than this give no line (metres). */
  minStep?: number;
}

const OFF = 0.0005;            // how far beside a line the surfaces are looked for
const TIE = 0.0015;            // surfaces this near each other are one (faces laid on each other)
const SHORT = 0.0004;          // pieces shorter than this are not looked at
const THIN = 0.07, GAP = 0.13;   // a thing or a gap narrower than this has light lines
const DEEP = 0.2;              // a step in depth that gives the stronger line
const DASH = 0.06, BREAK = 0.006;   // a piece this short may be a stray one (`tidied`); a break in a line no wider than this is closed
const REACH = 0.05;           // so far from the end of a line a stray piece on it still belongs to it
const FOOT = 0.5;              // a line whose step in depth runs out over no more than this (a dormer's side at its foot) is as strong to its end
const BEND = Math.cos(8 * Math.PI / 180), ROUND = Math.cos(31 * Math.PI / 180);
const CELL = 0.25;

interface Tri { x: [number, number, number]; z: [number, number, number]; a: number; b: number; c: number; n: [number, number, number]; front: boolean; mat: string; smooth: boolean; part: number; d0: number; d1: number; p: SeenTriangle['p']; of?: ThingKind; card?: boolean }

export function visibleLines(input: readonly SeenTriangle[], o: HiddenOptions = {}): SeenLine[] {
  const own = piecesSeen(input, o), clear = input.filter((t) => t.clear);
  // behind clear glass: the lines of the house without the glass, where the glass stands in front of them
  const all = clear.length ? [...own, ...piecesSeen(input.filter((t) => !t.clear), o, clear)] : own;
  // a lamp or a blind is small: strong lines round it would run together on paper, as a baluster's would
  for (const l of all) if ((l.of === 'lamps' || l.of === 'blinds') && l.kind !== 'through') l.kind = 'detail';
  return byThing(all, (lines) => joined(lines, undefined, true));
}

/** `join` for the building's lines, and for those of each kind of thing outside it by themselves. */
export function byThing(lines: readonly SeenLine[], join: (lines: readonly SeenLine[]) => SeenLine[]): SeenLine[] {
  const kinds = new Set(lines.flatMap((l) => l.of ?? []));
  if (!kinds.size) return join(lines);
  return [...join(lines.filter((l) => !l.of)), ...[...kinds].flatMap((of) => join(lines.filter((l) => l.of === of)).map((l) => ({ ...l, of })))];
}

/** `veil`: only the pieces with one of these in front of them, all as `through`. */
function piecesSeen(input: readonly SeenTriangle[], o: HiddenOptions, veil?: readonly SeenTriangle[]): SeenLine[] {
  const minStep = o.minStep ?? 0.004;
  const tris: Tri[] = [], edges = new Map<string, { tri: number[]; p: [number, number, number]; q: [number, number, number] }>();
  const q4 = (v: number) => Math.round(v * 1e4);
  const vkey = (p: readonly number[]) => `${q4(p[0]!)},${q4(p[1]!)},${q4(p[2]!)}`;
  for (const t of input) {
    const [A, B, C] = t.p;
    const ux = B[0] - A[0], uz = B[1] - A[1], ud = B[2] - A[2], vx = C[0] - A[0], vz = C[1] - A[1], vd = C[2] - A[2];
    let nx = uz * vd - ud * vz, nz = ud * vx - ux * vd, nd = ux * vz - uz * vx;
    const l = Math.hypot(nx, nz, nd);
    if (l < 1e-9) continue;
    nx /= l; nz /= l; nd /= l;
    if (Math.abs(nd) < 1e-3) continue;                  // seen edge on: its neighbours' edges are its lines
    // which way the model says it faces is kept for faces laid on each other; the plane itself is turned to the viewer
    const front = nd > 0;
    if (nd > 0) { nx = -nx; nz = -nz; nd = -nd; }
    const a = -nx / nd, b = -nz / nd, i = tris.length;
    tris.push({ x: [A[0], B[0], C[0]], z: [A[1], B[1], C[1]], a, b, c: A[2] - a * A[0] - b * A[1], n: [nx, nz, nd], front, mat: t.mat, smooth: !!t.smooth, part: t.part,
      d0: Math.min(A[2], B[2], C[2]), d1: Math.max(A[2], B[2], C[2]), p: t.p, of: t.of, card: t.card });
    for (let k = 0; k < 3; k++) {
      const p = t.p[k]!, r = t.p[(k + 1) % 3]!, kp = vkey(p), kr = vkey(r);
      if (kp === kr) continue;
      const key = kp < kr ? `${kp}|${kr}` : `${kr}|${kp}`, e = edges.get(key);
      if (e) e.tri.push(i); else edges.set(key, { tri: [i], p, q: r });
    }
  }
  if (!tris.length) return [];

  // --- a grid over the picture ---
  const least = (k: 'x' | 'z') => tris.reduce((m, t) => Math.min(m, t[k][0], t[k][1], t[k][2]), Infinity), X0 = least('x'), Z0 = least('z');
  const cells = new Map<number, number[]>(), cell = (i: number, j: number) => i * 65536 + j;
  const span = (lo: number, hi: number, o0: number): [number, number] => [Math.max(0, Math.floor((lo - o0 - 0.001) / CELL)), Math.floor((hi - o0 + 0.001) / CELL)];
  tris.forEach((t, i) => {
    const [i0, i1] = span(Math.min(...t.x), Math.max(...t.x), X0), [j0, j1] = span(Math.min(...t.z), Math.max(...t.z), Z0);
    for (let u = i0; u <= i1; u++) for (let v = j0; v <= j1; v++) {
      if (i1 > i0 && j1 > j0 && !touchesCell(t, X0 + u * CELL, Z0 + v * CELL)) continue;
      const k = cell(u, v), c = cells.get(k);
      if (c) c.push(i); else cells.set(k, [i]);
    }
  });

  // what a single face hides in a whole cell is left out of it: most of a house is inside or on the other side
  const alive = new Uint8Array(tris.length);
  for (const [k, list] of cells) {
    const x = X0 + Math.floor(k / 65536) * CELL, z = Z0 + (k % 65536) * CELL, at = [[x - 0.001, z - 0.001], [x + CELL + 0.001, z - 0.001], [x + CELL + 0.001, z + CELL + 0.001], [x - 0.001, z + CELL + 0.001]] as const;
    let hides = Infinity;
    for (const i of list) {
      const t = tris[i]!;
      if (at.every(([u, v]) => covers(t, u, v))) hides = Math.min(hides, Math.max(...at.map(([u, v]) => depthAt(i, u, v))));
    }
    const kept = hides < Infinity ? list.filter((i) => {
      const t = tris[i]!;
      return Math.max(t.d0, Math.min(...at.map(([u, v]) => depthAt(i, u, v)))) <= hides + 0.002;
    }) : list;
    if (kept.length < list.length) cells.set(k, kept);
    for (const i of kept) alive[i] = 1;
  }

  const panes = (veil ?? []).flatMap((t) => paneOf(t) ?? []);
  // --- the lines to try: each place in the picture once ---
  const tried = new Map<string, [P2D, P2D]>(), q3 = (v: number) => Math.round(v * 5000);
  const tryLine = (ax: number, az: number, bx: number, bz: number) => {
    if (Math.hypot(bx - ax, bz - az) < 0.002) return;
    const ka = `${q3(ax)},${q3(az)}`, kb = `${q3(bx)},${q3(bz)}`, key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (!tried.has(key)) tried.set(key, [[ax, az], [bx, bz]]);
  };
  for (const e of edges.values()) {
    if (!e.tri.some((i) => alive[i])) continue;
    if (e.tri.length === 2) {
      const [s, t] = [tris[e.tri[0]!]!, tris[e.tri[1]!]!], c = s.n[0] * t.n[0] + s.n[1] * t.n[1] + s.n[2] * t.n[2];
      // inside a flat face, or along a round one: never a line, unless one of them folds back under the other
      const beside = side(s, e.p, e.q) * side(t, e.p, e.q) < 0;
      if (beside && s.mat === t.mat && (c > 0.999999 || (s.smooth && t.smooth && c > ROUND))) continue;
    }
    tryLine(e.p[0], e.p[1], e.q[0], e.q[1]);
  }
  // where two parts run through each other
  const met = new Set<number>();
  for (const list of cells.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const s = tris[list[i]!]!, t = tris[list[j]!]!;
    if (s.part === t.part || s.d0 > t.d1 || t.d0 > s.d1) continue;
    const key = list[i]! * 1e6 + list[j]!;
    if (met.has(key)) continue;
    met.add(key);
    const m = crossing(s, t);
    if (m) tryLine(m[0][0], m[0][1], m[1][0], m[1][1]);
  }

  // --- each of them, piece by piece ---
  const found: SeenLine[] = [], stamp = new Int32Array(tris.length).fill(-1);
  let round = 0;
  for (const [A, B] of tried.values()) {
    round++;
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]), dx = (B[0] - A[0]) / len, dz = (B[1] - A[1]) / len;
    const near: number[] = [];
    const steps = Math.ceil(len / (CELL / 2));
    let last = -1;
    for (let s = 0; s <= steps; s++) {
      const x = A[0] + dx * len * s / steps, z = A[1] + dz * len * s / steps;
      const u = Math.floor((x - X0) / CELL), v = Math.floor((z - Z0) / CELL), k = cell(u, v);
      if (k === last) continue;
      last = k;
      for (let a = Math.max(0, u - 1); a <= u + 1; a++) for (let b = Math.max(0, v - 1); b <= v + 1; b++) for (const i of cells.get(cell(a, b)) ?? []) {
        if (stamp[i] === round) continue;
        stamp[i] = round; near.push(i);
      }
    }
    // each surface's reach along the line, just left (0) and just right (1) of it
    const reach: { i: number; t0: number; t1: number }[][] = [[], []], cuts = [0, len];
    for (const i of near) for (const sd of [0, 1]) {
      const off = sd ? -OFF : OFF, r = clip(tris[i]!, A[0] - dz * off, A[1] + dx * off, dx, dz, len);
      if (!r) continue;
      reach[sd]!.push({ i, t0: r[0], t1: r[1] });
      cuts.push(r[0], r[1]);
    }
    if (o.groundRange && Math.max(A[1], B[1]) >= o.groundRange[0] - 0.01 && Math.min(A[1], B[1]) <= o.groundRange[1] + 0.01) {
      for (let s = 0.4; s < len; s += 0.4) cuts.push(s);
    }
    cuts.sort((p, q) => p - q);
    const over = panes.flatMap((t) => { const r = clip(t, A[0], A[1], dx, dz, len); return r ? [{ t, t0: r[0], t1: r[1] }] : []; });
    if (veil && !over.length) continue;
    for (const v of over) cuts.push(v.t0, v.t1);
    let from = 0;
    const runs: { t0: number; t1: number; kind: LineKind; was: LineKind; step: number; end: number; of?: ThingKind }[] = [];   // step, end: how deep the step is where the run begins and ends
    const put = (t0: number, t1: number, { kind, was, step, of }: { kind: LineKind | null; was: LineKind | null; step: number; of?: ThingKind }) => {
      if (!kind) return;
      const run = runs[runs.length - 1];
      if (run && run.kind === kind && run.was === was && run.of === of && t0 - run.t1 < 0.0011) { run.t1 = t1; run.end = step; }
      else runs.push({ t0, t1, kind, was: was!, step, end: step, of });
    };
    for (const c of cuts) {
      if (c - from < SHORT) continue;
      const on = reach.map((l) => l.filter((r) => r.t0 <= from + SHORT && r.t1 >= c - SHORT).map((r) => r.i));
      const look = (t: number) => {
        const x = A[0] + dx * t, z = A[1] + dz * t;
        const l = nearest(on[0]!, x, z, -dz, dx), r = nearest(on[1]!, x, z, dz, -dx);
        const of = tris[l < 0 || (r >= 0 && depthAt(r, x, z) < depthAt(l, x, z)) ? r : l]?.of;      // the nearer of the two has the line
        const was = between(l, r, x, z), step = l >= 0 && r >= 0 ? Math.abs(depthAt(l, x, z) - depthAt(r, x, z)) : 0;
        if (veil) {
          const d = Math.min(l >= 0 ? depthAt(l, x, z) : Infinity, r >= 0 ? depthAt(r, x, z) : Infinity);
          const seen = was && over.some((v) => t >= v.t0 && t <= v.t1 && v.t.a * x + v.t.b * z + v.t.c < d - TIE);
          return { l, r, kind: seen ? 'through' as const : null, was: seen ? 'through' as const : null, step: 0, of };
        }
        return { l, r, kind: lighter(was, l, r, x, z, dx, dz), was, step, of };
      };
      const same = (p: ReturnType<typeof look>, q: ReturnType<typeof look>) => p.l === q.l && p.r === q.r && p.kind === q.kind && p.of === q.of;
      const w = c - from, e = Math.min(w * 0.05, 0.002);
      const split = (t0: number, p: ReturnType<typeof look>, t1: number, q: ReturnType<typeof look>, deep: number) => {
        if (same(p, q)) { put(t0, t1, p); return; }
        const m = (t0 + t1) / 2;
        if (t1 - t0 < SHORT || deep > 30) { put(t0, m, p); put(m, t1, q); return; }
        const v = look(m);
        split(t0, p, m, v, deep + 1); split(m, v, t1, q, deep + 1);
      };
      split(from, look(from + e), c, look(c - e), 0);
      from = c;
    }
    // a step that runs out into a slope: the line stays as strong to its end
    runs.forEach((r, i) => {
      if (r.kind !== 'detail' || r.was !== 'detail' || r.t1 - r.t0 > FOOT) return;
      const from = (o: typeof r | undefined, at: number, there: number) => !!o && o.of === r.of && o.kind === 'edge' && o.t1 - o.t0 > r.t1 - r.t0 && Math.min(Math.abs(o.t0 - r.t1), Math.abs(o.t1 - r.t0)) < 0.0011 && at > DEEP - 0.02 && at > there + 0.01;
      if (from(runs[i - 1], r.step, r.end) || from(runs[i + 1], r.end, r.step)) r.kind = 'edge';
    });
    // only in a corner is there something beside the line: it stays as strong as the rest of it
    runs.forEach((r, i) => { if (r.kind !== r.was && r.t1 - r.t0 < 0.4 && [runs[i - 1], runs[i + 1]].some((o) => o && o.of === r.of && o.kind === r.was && Math.min(Math.abs(o.t0 - r.t1), Math.abs(o.t1 - r.t0)) < 0.0011)) r.kind = r.was; });
    for (const r of runs) found.push({ a: [A[0] + dx * r.t0, A[1] + dz * r.t0], b: [A[0] + dx * r.t1, A[1] + dz * r.t1], kind: r.kind, ...(r.of ? { of: r.of } : {}) });
  }
  return found;

  function depthAt(i: number, x: number, z: number): number { const t = tris[i]!; return t.a * x + t.b * z + t.c; }
  /** How far away the nearest surface at a point is; Infinity where there is none. */
  function depthSeen(x: number, z: number): number {
    let d = Infinity;
    for (const i of cells.get(cell(Math.floor((x - X0) / CELL), Math.floor((z - Z0) / CELL))) ?? []) {
      const v = depthAt(i, x, z);
      if (v < d && covers(tris[i]!, x, z)) d = v;
    }
    return d;
  }
  /** A baluster, a rail, the gap between two: a strong line on each side of them would make a black bar on paper. */
  function lighter(kind: LineKind | null, l: number, r: number, x: number, z: number, dx: number, dz: number): LineKind | null {
    if (kind !== 'outline' && kind !== 'edge') return kind;
    const left = l >= 0 && (r < 0 || depthAt(l, x, z) < depthAt(r, x, z)), k = left ? 1 : -1, own = depthAt(left ? l : r, x, z);
    if (depthSeen(x - dz * THIN * k, z + dx * THIN * k) > own + DEEP) return 'detail';
    return kind === 'outline' && depthSeen(x + dz * GAP * k, z - dx * GAP * k) < Infinity ? 'detail' : kind;
  }
  /** The nearest surface at a point on one side (sx, sz) of a line: its number, -1 the sky, -2 the earth. */
  function nearest(list: number[], x: number, z: number, sx: number, sz: number): number {
    let best = -1, d = Infinity;
    for (const i of list) {
      const t = tris[i]!, v = t.a * x + t.b * z + t.c;
      if (v < d - TIE) { best = i; d = v; }
      else if (v <= d + TIE) {              // laid on each other: the one that faces the viewer, then the first
        const b = tris[best]!;
        // two that meet here: the one in front a little way in on this side
        const in5 = ((t.a - b.a) * sx + (t.b - b.b) * sz) * 0.005;
        if (Math.abs(in5) > 1e-5) { if (in5 < 0) best = i; d = Math.min(d, v); continue; }
        if (Number(t.front) > Number(b.front) || (t.front === b.front && i < best)) best = i;
        d = Math.min(d, v);
      }
    }
    return best >= 0 && o.buried?.(x, z, d) ? -2 : best;
  }
  function between(l: number, r: number, x: number, z: number): LineKind | null {
    if (l === r || l === -2 || r === -2) return null;     // the ground has its own line
    if (l === -1 || r === -1) return 'outline';
    const s = tris[l]!, t = tris[r]!;
    if (s.card && s.part === t.part && s.mat === t.mat) return null;
    const step = Math.abs(s.a * x + s.b * z + s.c - (t.a * x + t.b * z + t.c));
    if (step > DEEP) return 'edge';
    if (step > minStep) return 'detail';
    const c = s.n[0] * t.n[0] + s.n[1] * t.n[1] + s.n[2] * t.n[2];
    if (s.mat !== t.mat) return 'detail';
    return c < (s.smooth && t.smooth ? ROUND : BEND) ? 'detail' : null;
  }
}

/** A pane of glass as a surface, or null when it is seen edge on. */
function paneOf(t: SeenTriangle): Tri | null {
  const [A, B, C] = t.p, u = B.map((v, k) => v - A[k]!), v = C.map((w, k) => w - A[k]!);
  const nx = u[1]! * v[2]! - u[2]! * v[1]!, nz = u[2]! * v[0]! - u[0]! * v[2]!, nd = u[0]! * v[1]! - u[1]! * v[0]!, l = Math.hypot(nx, nz, nd);
  if (l < 1e-9 || Math.abs(nd) / l < 1e-3) return null;
  const a = -nx / nd, b = -nz / nd;
  return { x: [A[0], B[0], C[0]], z: [A[1], B[1], C[1]], a, b, c: A[2] - a * A[0] - b * A[1], n: [nx / l, nz / l, nd / l], front: nd > 0, mat: t.mat, smooth: false, part: t.part, d0: 0, d1: 0, p: t.p };
}

/** On which side of p-q the triangle lies in the picture. */
function side(t: Tri, p: readonly number[], q: readonly number[]): number {
  const cx = (t.x[0] + t.x[1] + t.x[2]) / 3, cz = (t.z[0] + t.z[1] + t.z[2]) / 3;
  return (q[0]! - p[0]!) * (cz - p[1]!) - (q[1]! - p[1]!) * (cx - p[0]!);
}

/** Whether a triangle reaches into a grid cell (a little widened): no side has the whole cell outside it. */
function touchesCell(t: Tri, x: number, z: number): boolean {
  const e = 0.001, area = (t.x[1] - t.x[0]) * (t.z[2] - t.z[0]) - (t.z[1] - t.z[0]) * (t.x[2] - t.x[0]), s = area > 0 ? 1 : -1;
  for (let k = 0; k < 3; k++) {
    const m = (k + 1) % 3, ex = (t.x[m]! - t.x[k]!) * s, ez = (t.z[m]! - t.z[k]!) * s;
    // the corner of the cell furthest inwards (inwards is to the left of the side)
    const cx = ez > 0 ? x - e : x + CELL + e, cz = ex > 0 ? z + CELL + e : z - e;
    if (ex * (cz - t.z[k]!) - ez * (cx - t.x[k]!) < 0) return false;
  }
  return true;
}

/** The part of the line (x, z) + s·(dx, dz), 0..len, that is over a triangle. */
function clip(t: Tri, x: number, z: number, dx: number, dz: number, len: number): [number, number] | null {
  // all three corners on one side of the line: most of what is near it
  const c0 = (t.x[0] - x) * dz - (t.z[0] - z) * dx, c1 = (t.x[1] - x) * dz - (t.z[1] - z) * dx, c2 = (t.x[2] - x) * dz - (t.z[2] - z) * dx;
  if ((c0 > 0 && c1 > 0 && c2 > 0) || (c0 < 0 && c1 < 0 && c2 < 0)) return null;
  let t0 = 0, t1 = len;
  const area = (t.x[1] - t.x[0]) * (t.z[2] - t.z[0]) - (t.z[1] - t.z[0]) * (t.x[2] - t.x[0]), s = area > 0 ? 1 : -1;
  for (let k = 0; k < 3; k++) {
    const m = (k + 1) % 3, ex = (t.x[m]! - t.x[k]!) * s, ez = (t.z[m]! - t.z[k]!) * s;
    const num = ex * (z - t.z[k]!) - ez * (x - t.x[k]!), den = ex * dz - ez * dx;
    if (Math.abs(den) < 1e-12) { if (num < 0) return null; continue; }
    const v = -num / den;
    if (den > 0) { if (v > t0) t0 = v; } else if (v < t1) t1 = v;
    if (t1 - t0 < SHORT) return null;
  }
  return [t0, t1];
}

function covers(t: Tri, x: number, z: number): boolean {
  const s = (t.x[1] - t.x[0]) * (t.z[2] - t.z[0]) - (t.z[1] - t.z[0]) * (t.x[2] - t.x[0]) > 0 ? 1 : -1;
  for (let k = 0; k < 3; k++) { const m = (k + 1) % 3; if (((t.x[m]! - t.x[k]!) * (z - t.z[k]!) - (t.z[m]! - t.z[k]!) * (x - t.x[k]!)) * s < 0) return false; }
  return true;
}

/** Where two triangles cut through each other, in the picture; null when they only touch. */
function crossing(s: Tri, t: Tri): [P2D, P2D] | null {
  const off = (u: Tri, p: readonly number[]) => (p[2]! - (u.a * p[0]! + u.b * p[1]! + u.c)) * -u.n[2];   // distance from u's plane
  const sd = s.p.map((p) => off(t, p)), td = t.p.map((p) => off(s, p)), E = 0.001;
  if (Math.min(...sd) > -E || Math.max(...sd) < E || Math.min(...td) > -E || Math.max(...td) < E) return null;
  const cut = (u: Tri, d: number[]) => {
    const out: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const m = (k + 1) % 3, a = d[k]!, b = d[m]!;
      if (a * b >= 0) continue;
      const f = a / (a - b), p = u.p[k]!, q = u.p[m]!;
      out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f]);
    }
    return out.length === 2 ? out : null;
  };
  const g = cut(s, sd), h = cut(t, td);
  if (!g || !h) return null;
  const v = [0, 1, 2].map((k) => g[1]![k]! - g[0]![k]!), l2 = v[0]! ** 2 + v[1]! ** 2 + v[2]! ** 2;
  if (l2 < 1e-8) return null;
  const at = (p: number[]) => ((p[0]! - g[0]![0]!) * v[0]! + (p[1]! - g[0]![1]!) * v[1]! + (p[2]! - g[0]![2]!) * v[2]!) / l2;
  const [h0, h1] = [at(h[0]!), at(h[1]!)].sort((p, q) => p - q), a = Math.max(0, h0!), b = Math.min(1, h1!);
  if (b - a < 1e-6) return null;
  const pt = (f: number): P2D => [g[0]![0]! + v[0]! * f, g[0]![1]! + v[1]! * f];
  return [pt(a), pt(b)];
}

interface Run { t0: number; t1: number; kind: LineKind; at: (s: number) => P2D }
const RANK: LineKind[] = ['through', 'detail', 'edge', 'outline'];
/** Pieces on one straight line made one, and pieces that lie on each other drawn once, the strongest first. `tidy`: short pieces of a
 *  line that differ from the rest of it, and dashes that belong to nothing, are cleared up. */
export function joined(lines: readonly SeenLine[], near = 0.0012, tidy = false): SeenLine[] {
  interface Row { x: number; z: number; dx: number; dz: number; parts: { t0: number; t1: number; kind: LineKind }[] }
  const rows: Row[] = [], by = new Map<string, Row[]>(), A = 0.01, R = 0.02;
  const place = (l: SeenLine) => {
    let ang = Math.atan2(l.b[1] - l.a[1], l.b[0] - l.a[0]);
    if (ang < 0) ang += Math.PI;
    if (ang >= Math.PI - 1e-9) ang -= Math.PI;
    const x = (l.a[0] + l.b[0]) / 2, z = (l.a[1] + l.b[1]) / 2;
    return { ang, rho: z * Math.cos(ang) - x * Math.sin(ang) };
  };
  const long = [...lines].sort((p, q) => size(q) - size(p));
  const turns = Math.round(Math.PI / A);
  for (const l of long) {
    const { ang, rho } = place(l), i = Math.round(ang / A), j = Math.round(rho / R);
    let row: Row | undefined;
    search: for (let u = i - 1; u <= i + 1; u++) for (let v = j - 1; v <= j + 1; v++) {
      // half a turn on is the same line, seen from its other end
      const w = u < 0 ? u + turns : u > turns ? u - turns : u;
      for (const s of w === u ? [v] : [v, -v, -v - 1, -v + 1]) for (const c of by.get(`${w},${s}`) ?? []) {
        const d = (p: P2D) => Math.abs((p[0] - c.x) * c.dz - (p[1] - c.z) * c.dx);
        if (d(l.a) < near && d(l.b) < near) { row = c; break search; }
      }
    }
    if (!row) {
      const s = size(l);
      row = { x: l.a[0], z: l.a[1], dx: (l.b[0] - l.a[0]) / s, dz: (l.b[1] - l.a[1]) / s, parts: [] };
      rows.push(row);
      const k = `${i},${j}`, c = by.get(k);
      if (c) c.push(row); else by.set(k, [row]);
    }
    const at = (p: P2D) => (p[0] - row!.x) * row!.dx + (p[1] - row!.z) * row!.dz, [t0, t1] = [at(l.a), at(l.b)].sort((p, q) => p - q);
    row.parts.push({ t0: t0!, t1: t1!, kind: l.kind });
  }
  const out: SeenLine[] = [];
  const all: Run[][] = [];
  for (const r of rows) {
    const place = (s: number): P2D => [r.x + r.dx * s, r.z + r.dz * s], mine: Run[] = [], cuts = [...new Set(r.parts.flatMap((p) => [p.t0, p.t1]))].sort((a, b) => a - b);
    let run: { t0: number; t1: number; kind: LineKind } | null = null;
    const flush = () => { if (run && run.t1 - run.t0 > 0.003) mine.push({ ...run, at: place }); run = null; };
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]!, b = cuts[i]!, m = (a + b) / 2;
      let k = -1;
      for (const p of r.parts) if (p.t0 <= m && p.t1 >= m) k = Math.max(k, RANK.indexOf(p.kind));
      if (k < 0) { if (b - a > 0.002) flush(); continue; }
      const kind = RANK[k]!;
      if (run && (run.kind === kind || b - a < 0.002)) run.t1 = b;
      else { const t: number = run && a - run.t1 < 0.002 ? run.t1 : a; flush(); run = { t0: t, t1: b, kind }; }
    }
    flush();
    all.push(mine);
  }
  for (const q of (tidy ? tidied(all) : all).flat()) out.push({ a: q.at(q.t0), b: q.at(q.t1), kind: q.kind });
  return out;
}

/** A line's pieces in order. A short one of another strength than the longer one it goes on from, with no corner or
 *  other line where it begins and ends, is a leftover of how the model is put together: it goes on as that one. A
 *  short one that belongs to nothing at all is left out. */
function tidied(lines: Run[][]): Run[][] {
  const C = 0.5, key = (i: number, j: number) => `${i},${j}`;
  const cells = new Map<string, Run[]>();
  for (const q of lines.flat()) {
    const [a, b] = [q.at(q.t0), q.at(q.t1)], n = Math.max(1, Math.ceil((q.t1 - q.t0) / (C / 2)));
    for (let k = 0, was = ''; k <= n; k++) { const c = key(Math.floor((a[0] + (b[0] - a[0]) * k / n) / C), Math.floor((a[1] + (b[1] - a[1]) * k / n) / C)); if (c !== was) { was = c; const l = cells.get(c); if (l) { if (l[l.length - 1] !== q) l.push(q); } else cells.set(c, [q]); } }
  }
  /** Whether a line other than these comes to a point. */
  const meets = ([x, z]: P2D, but: readonly (Run | undefined)[]) => {
    const i = Math.floor(x / C), j = Math.floor(z / C);
    for (let u = i - 1; u <= i + 1; u++) for (let v = j - 1; v <= j + 1; v++) for (const q of cells.get(key(u, v)) ?? []) {
      if (but.includes(q)) continue;
      const a = q.at(q.t0), b = q.at(q.t1), l = q.t1 - q.t0, dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l, s = Math.max(0, Math.min(l, (x - a[0]) * dx + (z - a[1]) * dz));
      if (Math.hypot(a[0] + dx * s - x, a[1] + dz * s - z) < BREAK) return true;
    }
    return false;
  };
  return lines.map((runs) => {
    const kinds = runs.map((q, i): LineKind | null => {
      const l = q.t1 - q.t0, [p, n] = [runs[i - 1], runs[i + 1]];
      if (l > DASH || q.kind === 'through') return q.kind;
      const next = [p && q.t0 - p.t1 < REACH ? p : undefined, n && n.t0 - q.t1 < REACH ? n : undefined], but = [q, ...next];
      if (meets(q.at(q.t0), but) || meets(q.at(q.t1), but)) return q.kind;
      const long = next.filter((o): o is Run => !!o && o.kind !== 'through' && o.t1 - o.t0 > DASH).sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0))[0];
      return long ? long.kind : next.some(Boolean) ? q.kind : null;
    });
    const out: Run[] = [], stray = (i: number) => !!runs[i] && kinds[i] !== runs[i]!.kind;
    runs.forEach((q, i) => {
      const kind = kinds[i], last = out[out.length - 1];
      if (!kind) return;
      if (last && last.kind === kind && q.t0 - last.t1 < (stray(i) || stray(i - 1) ? REACH : BREAK)) last.t1 = q.t1; else out.push({ ...q, kind });
    });
    return out;
  });
}
const size = (l: SeenLine) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
