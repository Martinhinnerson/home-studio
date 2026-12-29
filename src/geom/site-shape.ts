// Plane geometry for the garden's features (site.features): rounded corners, a line's two sides at a
// width, lengths along a line, and "this area minus those" as trapezoids (a lawn with the paths and
// beds cut out, the ground with a pond cut out). Pure: no meshes, used by the builder and the 2D plan.

export type P = [number, number];

const EPS = 1e-9;

export function signedArea(p: P[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** The polygon counter-clockwise. */
export function ccw(p: P[]): P[] {
  return signedArea(p) < 0 ? [...p].reverse() : p;
}

/** Drops repeated points (and a last point equal to the first). */
export function clean(p: P[], closed = false): P[] {
  const out: P[] = [];
  for (const q of p) if (!out.length || Math.hypot(q[0] - out.at(-1)![0], q[1] - out.at(-1)![1]) > 1e-6) out.push([q[0], q[1]]);
  if (closed && out.length > 2 && Math.hypot(out[0][0] - out.at(-1)![0], out[0][1] - out.at(-1)![1]) <= 1e-6) out.pop();
  return out;
}

/** Corners rounded with radius r (each corner as much as its two sides allow: up to half of each). */
export function fillet(p: P[], r: number, closed: boolean, step = Math.PI / 12): P[] {
  if (r <= 0 || p.length < 3) return p;
  const n = p.length, out: P[] = [];
  for (let i = 0; i < n; i++) {
    const end = !closed && (i === 0 || i === n - 1);
    if (end) { out.push(p[i]); continue; }
    const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n];
    const la = Math.hypot(b[0] - a[0], b[1] - a[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const d0: P = [(b[0] - a[0]) / la, (b[1] - a[1]) / la], d1: P = [(c[0] - b[0]) / lc, (c[1] - b[1]) / lc];
    const turn = Math.atan2(d0[0] * d1[1] - d0[1] * d1[0], d0[0] * d1[0] + d0[1] * d1[1]);
    if (Math.abs(turn) < 1e-3) { out.push(b); continue; }
    const half = Math.abs(turn) / 2;
    const t = Math.min(r * Math.tan(half), la / 2, lc / 2);
    const rr = t / Math.tan(half);
    const s = Math.sign(turn);                         // left turn: the centre is on the left
    const p0: P = [b[0] - d0[0] * t, b[1] - d0[1] * t];
    const cx = p0[0] - d0[1] * rr * s, cy = p0[1] + d0[0] * rr * s;
    const k = Math.max(2, Math.ceil(Math.abs(turn) / step));
    const a0 = Math.atan2(p0[1] - cy, p0[0] - cx);
    for (let j = 0; j <= k; j++) {
      const ang = a0 + (turn * j) / k;
      out.push([cx + rr * Math.cos(ang), cy + rr * Math.sin(ang)]);
    }
  }
  return clean(out, closed);
}

export function lengthOf(p: P[], closed = false): number {
  let s = 0;
  const m = closed ? p.length : p.length - 1;
  for (let i = 0; i < m; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return s;
}

/** The point s metres along the line and the direction there. */
export function pointAt(p: P[], s: number, closed = false): { at: P; dir: P } {
  const m = closed ? p.length : p.length - 1;
  let acc = 0;
  for (let i = 0; i < m; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < EPS) continue;
    if (s <= acc + l + 1e-9 || i === m - 1) {
      const t = Math.max(0, Math.min(1, (s - acc) / l));
      return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
    }
    acc += l;
  }
  return { at: p[0], dir: [1, 0] };
}

/** The part of the line from s0 to s1 metres along it (an open polyline). */
export function between(p: P[], s0: number, s1: number, closed = false): P[] {
  const out: P[] = [pointAt(p, s0, closed).at];
  const m = closed ? p.length : p.length - 1;
  let acc = 0;
  for (let i = 0; i < m; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    acc += Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc > s0 + 1e-6 && acc < s1 - 1e-6) out.push(b);
  }
  out.push(pointAt(p, s1, closed).at);
  return clean(out);
}

/** The runs of a line between gaps ([from, to] metres along it, sorted, not overlapping). A closed
 *  line with gaps becomes open runs from one gap to the next. */
export function runs(p: P[], closed: boolean, gaps: [number, number][]): P[][] {
  const L = lengthOf(p, closed);
  if (!gaps.length) return [closed ? [...p, p[0]] : p];
  const g = [...gaps].sort((a, b) => a[0] - b[0]);
  const out: P[][] = [];
  if (closed) {
    for (let i = 0; i < g.length; i++) {
      const from = g[i][1], to = i + 1 < g.length ? g[i + 1][0] : g[0][0] + L;
      if (to - from < 1e-6) continue;
      const loop = [...p, p[0]], loop2 = [...loop, ...p.slice(1), p[0]];
      out.push(between(loop2, from, to));
    }
    return out;
  }
  let cur = 0;
  for (const [a, b] of g) { if (a - cur > 1e-6) out.push(between(p, cur, a)); cur = b; }
  if (L - cur > 1e-6) out.push(between(p, cur, L));
  return out;
}

/** The unit normal to the left of the line at each point, scaled so that offsets keep the sides
 *  parallel (a mitre, limited to 4x). */
export function mitres(p: P[], closed: boolean): P[] {
  const n = p.length, out: P[] = [];
  const dirAt = (i: number): P => {
    const a = p[i], b = p[(i + 1) % n];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  for (let i = 0; i < n; i++) {
    const din = i > 0 || closed ? dirAt((i - 1 + n) % n) : dirAt(0);
    const dout = i < n - 1 || closed ? dirAt(i) : dirAt(n - 2);
    const n0: P = [-din[1], din[0]], n1: P = [-dout[1], dout[0]];
    let mx = n0[0] + n1[0], my = n0[1] + n1[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { out.push(n1); continue; }
    mx /= ml; my /= ml;
    const c = Math.max(0.25, mx * n1[0] + my * n1[1]);
    out.push([mx / c, my / c]);
  }
  return out;
}

/** The line's footprint at a width, as quads (one per segment; overlapping a little at bends). */
export function stripQuads(p: P[], width: number, closed: boolean): P[][] {
  const m = mitres(p, closed), h = width / 2, n = p.length;
  const L = p.map((q, i) => [q[0] + m[i][0] * h, q[1] + m[i][1] * h] as P);
  const R = p.map((q, i) => [q[0] - m[i][0] * h, q[1] - m[i][1] * h] as P);
  const out: P[][] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    out.push(ccw([R[i], R[j], L[j], L[i]]));
  }
  return out;
}

export function inside(pt: P, poly: P[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function boundsOf(polys: P[][]): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

interface Edge { x0: number; y0: number; x1: number; y1: number; poly: number }

/** The union of the polygons `keep` minus the union of `cut`, as counter-clockwise trapezoids
 *  (or triangles): a sweep across y, with a break at every corner and crossing. */
export function areaMinus(keep: P[][], cut: P[][]): P[][] {
  return mergeRows(slabsMinus(keep, cut));
}

/** areaMinus before stacked pieces are joined: every piece lies between two neighbouring levels of the sweep.
 *  Only the levels the kept area spans are swept, with the edges that reach them (the ground clips each of its
 *  cells against every hole near it, #776): the pieces are the same, in the same order, as sweeping everything. */
export function slabsMinus(keep: P[][], cut: P[][]): P[][] {
  const polys = [...keep, ...cut].filter((p) => p.length >= 3);
  const nKeep = keep.filter((p) => p.length >= 3).length;
  const cb = boundsOf(keep);
  if (!cb) return [];
  // the levels' window: outside the kept area's heights nothing is kept. It is a hundred times wider than the levels'
  // own tolerance (1e-7), so the levels inside are the ones a sweep of everything finds (they could only differ with
  // a hundred corners in the hundredth of a millimetre under the kept area).
  const M = 1e-5, w0 = cb[1] - M, w1 = cb[3] + M;
  const edges: Edge[] = [];
  const ys: number[] = [];
  for (let k = 0; k < polys.length; k++) {
    const p = polys[k];
    if (k >= nKeep) {                                  // a cut entirely off the kept area changes nothing
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
      if (x1 < cb[0] || x0 > cb[2] || y1 < cb[1] || y0 > cb[3]) continue;
    }
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      if (Math.abs(a[1] - b[1]) < EPS) continue;
      const lo = a[1] < b[1] ? a : b, hi = a[1] < b[1] ? b : a;
      if (lo[1] >= w0 && lo[1] <= w1) ys.push(lo[1]);  // every corner in the window is a level
      if (hi[1] >= w0 && hi[1] <= w1) ys.push(hi[1]);
      if (hi[1] <= w0 || lo[1] >= w1) continue;        // never beside the kept area
      edges.push({ x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1], poly: k });
    }
  }
  edges.sort((a, b) => a.y0 - b.y0);
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    for (let j = i + 1; j < edges.length && edges[j].y0 < e.y1; j++) {
      const f = edges[j];
      const lo = Math.max(e.y0, f.y0), hi = Math.min(e.y1, f.y1);
      if (hi - lo < EPS) continue;
      const d0 = (e.x0 + ((e.x1 - e.x0) * (lo - e.y0)) / (e.y1 - e.y0)) - (f.x0 + ((f.x1 - f.x0) * (lo - f.y0)) / (f.y1 - f.y0));
      const d1 = (e.x0 + ((e.x1 - e.x0) * (hi - e.y0)) / (e.y1 - e.y0)) - (f.x0 + ((f.x1 - f.x0) * (hi - f.y0)) / (f.y1 - f.y0));
      if ((d0 > EPS && d1 < -EPS) || (d0 < -EPS && d1 > EPS)) ys.push(lo + ((hi - lo) * d0) / (d0 - d1));
    }
  }
  ys.sort((a, b) => a - b);
  const levels: number[] = [];
  for (const y of ys) if (!levels.length || y - levels[levels.length - 1] > 1e-7) levels.push(y);
  const out: P[][] = [];
  const parity = new Uint8Array(polys.length);
  const act: { xa: number; xb: number; xm: number; poly: number }[] = [];
  for (let k = 0; k + 1 < levels.length; k++) {
    const ya = levels[k], yb = levels[k + 1], ym = (ya + yb) / 2;
    if (ym <= w0) continue;
    if (ym >= w1) break;
    act.length = 0;
    for (let i = 0; i < edges.length && edges[i].y0 < ym; i++) {
      const e = edges[i];
      if (e.y1 <= ym) continue;
      const dx = e.x1 - e.x0, dy = e.y1 - e.y0;
      act.push({ xa: e.x0 + (dx * (ya - e.y0)) / dy, xb: e.x0 + (dx * (yb - e.y0)) / dy, xm: e.x0 + (dx * (ym - e.y0)) / dy, poly: e.poly });
    }
    if (act.length < 2) continue;
    act.sort((a, b) => a.xm - b.xm);
    parity.fill(0);
    let inKeep = 0, inCut = 0, on: (typeof act)[number] | null = null;
    for (const e of act) {
      const was = inKeep > 0 && inCut === 0;
      const isKeep = e.poly < nKeep;
      parity[e.poly] ^= 1;
      const d = parity[e.poly] ? 1 : -1;
      if (isKeep) inKeep += d; else inCut += d;
      const now = inKeep > 0 && inCut === 0;
      if (!was && now) on = e;
      else if (was && !now && on) {
        const q: P[] = [];
        for (const v of [[on.xa, ya], [e.xa, ya], [e.xb, yb], [on.xb, yb]] as P[]) {
          if (!q.length || Math.hypot(v[0] - q.at(-1)![0], v[1] - q.at(-1)![1]) > 1e-9) q.push(v);
        }
        if (q.length > 3 && Math.hypot(q[0][0] - q.at(-1)![0], q[0][1] - q.at(-1)![1]) <= 1e-9) q.pop();
        if (q.length >= 3 && Math.abs(signedArea(q)) > 1e-10) out.push(q);
        on = null;
      }
    }
  }
  return out;
}

/** Joins trapezoids stacked exactly on top of each other with straight sides (fewer triangles). */
function mergeRows(tr: P[][]): P[][] {
  const quads = tr.filter((q) => q.length === 4);
  const rest = tr.filter((q) => q.length !== 4);
  const key = (x0: number, x1: number, y: number) => `${x0.toFixed(7)}|${x1.toFixed(7)}|${y.toFixed(7)}`;
  const byBottom = new Map<string, P[]>();
  for (const q of quads) byBottom.set(key(q[0][0], q[1][0], q[0][1]), q);
  const used = new Set<P[]>();
  const out: P[][] = [];
  for (const q of quads.sort((a, b) => a[0][1] - b[0][1])) {
    if (used.has(q)) continue;
    used.add(q);
    let cur = q;
    for (;;) {
      const next = byBottom.get(key(cur[3][0], cur[2][0], cur[3][1]));
      if (!next || used.has(next)) break;
      const straight = (a: P, b: P, c: P) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 1e-9;
      if (!straight(cur[0], cur[3], next[3]) || !straight(cur[1], cur[2], next[2])) break;
      used.add(next);
      cur = [cur[0], cur[1], next[2], next[3]];
    }
    out.push(cur);
  }
  return [...out, ...rest];
}

export function areaOf(polys: P[][]): number {
  return polys.reduce((s, p) => s + Math.abs(signedArea(p)), 0);
}

/** The outer boundary of the union of `polys` (each counter-clockwise) as segments, each running counter-clockwise
 *  round the union (the outside on its right): every edge split where another polygon's edge crosses or touches it,
 *  and the pieces whose outside lies in one of `all` dropped. Edges are also split where `cuts` cross them. */
export function outline(polys: P[][], all: P[][], cuts: P[][] = []): [P, P][] {
  const out: [P, P][] = [];
  const cross = (a: P, b: P, c: P, d: P): number | null => {
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
    return t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : null;
  };
  const onEdge = (a: P, b: P, p: P): number | null => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
    if (t <= 1e-9 || t >= 1 - 1e-9) return null;
    return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]) < 1e-6 ? t : null;
  };
  for (const raw of polys) {
    const p = ccw(raw);
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1e-6) continue;                                             // the same corner twice: an edge with no direction (#825)
      const ts = [0, 1];
      for (const q of [...all, ...cuts]) for (let k = 0; k < q.length; k++) {
        const c = q[k], d = q[(k + 1) % q.length];
        const t = cross(a, b, c, d) ?? onEdge(a, b, c);
        if (t !== null) ts.push(t);
        const t2 = onEdge(a, b, d);
        if (t2 !== null) ts.push(t2);
      }
      ts.sort((x, y) => x - y);
      const nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l;
      for (let k = 1; k < ts.length; k++) {
        if (ts[k] - ts[k - 1] < 1e-9) continue;
        const at = (t: number): P => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
        const m = at((ts[k] + ts[k - 1]) / 2), probe: P = [m[0] + nx * 1e-3, m[1] + ny * 1e-3];
        if (!all.some((q) => inside(probe, q))) out.push([at(ts[k - 1]), at(ts[k])]);
      }
    }
  }
  return out;
}
