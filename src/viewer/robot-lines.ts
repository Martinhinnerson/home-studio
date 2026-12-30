// A robot's lines as flat bands on the ground (#949): the pure part, from points in house metres to the numbers three.js
// draws. A band is widened in the shader (robots.ts), so that it can be seen from far away as well as close by; here each
// vertex only knows its place, which way is sideways, which edge it is and how far along the line it lies.
import type { P2 } from '../core/spec.ts';

export interface Bands {
  /** three.js x, y, z; two vertices (left, right) at each cross-section. */
  position: Float32Array;
  /** Sideways in x and z, as long as a corner needs. */
  side: Float32Array;
  /** Edge (-1 or 1) and metres from the start of its line. */
  along: Float32Array;
  index: Uint32Array;
  /** Vertices and indices used: the arrays may be longer (they are kept and filled again). */
  vertices: number;
  indices: number;
}

const grown = (n: number) => Math.max(64, Math.ceil(n * 1.5));

/** The bands of the lines. `height(x, y)`: the ground under a point. `step`: on sloping ground a stretch is cut into
 *  pieces at most this long, so that it follows the slope (0: the ground is flat). `into`: arrays to fill again. */
export function bands(lines: readonly (readonly P2[])[], height: (x: number, y: number) => number, step = 0, into?: Bands): Bands {
  let sections = 0;
  for (const l of lines) for (let i = 1; i < l.length; i++) sections += 2 + (step > 0 ? Math.floor(Math.hypot(l[i]![0] - l[i - 1]![0], l[i]![1] - l[i - 1]![1]) / step) : 0);
  const vNeed = sections * 2, iNeed = sections * 6;
  const out: Bands = into && into.position.length >= vNeed * 3 && into.index.length >= iNeed ? into : {
    position: new Float32Array(grown(vNeed) * 3), side: new Float32Array(grown(vNeed) * 2), along: new Float32Array(grown(vNeed) * 2), index: new Uint32Array(grown(iNeed)), vertices: 0, indices: 0,
  };
  const { position: P, side: S, along: A, index: I } = out;
  let v = 0, n = 0;
  const cross = (x: number, y: number, sx: number, sy: number, d: number, joined: boolean) => {
    const h = height(x, y);
    for (let e = 0; e < 2; e++) {
      const k = v + e, s = e ? 1 : -1;
      P[k * 3] = x; P[k * 3 + 1] = h; P[k * 3 + 2] = -y;
      S[k * 2] = sx * s; S[k * 2 + 1] = -sy * s;
      A[k * 2] = s; A[k * 2 + 1] = d;
    }
    if (joined) { I[n] = v - 2; I[n + 1] = v - 1; I[n + 2] = v; I[n + 3] = v; I[n + 4] = v - 1; I[n + 5] = v + 1; n += 6; }
    v += 2;
  };
  for (const l of lines) {
    let d = 0, open = false;
    for (let i = 1; i < l.length; i++) {
      const [ax, ay] = l[i - 1]!, [bx, by] = l[i]!, len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-6) continue;
      const ux = (bx - ax) / len, uy = (by - ay) / len;
      if (!open) cross(ax, ay, -uy, ux, d, false);
      const pieces = step > 0 ? Math.floor(len / step) : 0;
      for (let k = 1; k <= pieces; k++) { const u = k / (pieces + 1); cross(ax + (bx - ax) * u, ay + (by - ay) * u, -uy, ux, d + len * u, true); }
      d += len;
      const c = l[i + 1], cl = c ? Math.hypot(c[0] - bx, c[1] - by) : 0;
      if (cl < 1e-6) { cross(bx, by, -uy, ux, d, true); open = false; continue; }
      const wx = (c![0] - bx) / cl, wy = (c![1] - by) / cl, dot = ux * wx + uy * wy;
      if (dot > 0.35) {                                   // a bend: one cross-section, square to the middle of it
        const mx = -(uy + wy), my = ux + wx, ml = Math.hypot(mx, my), k = 1 / Math.max(0.5, (mx * -uy + my * ux) / ml);
        cross(bx, by, mx / ml * k, my / ml * k, d, true);
        open = true;
      } else { cross(bx, by, -uy, ux, d, true); open = false; }   // a sharp turn (the end of a stripe): it ends, and starts again
    }
  }
  out.vertices = v; out.indices = n;
  return out;
}

/** Which part of the ground the lines have passed over, `half` metres to each side, as a picture: one byte a cell, 255
 *  fully inside. Passing twice makes it no darker, and that is why it is a picture and no wider band. */
export interface Coverage { x0: number; y0: number; cell: number; w: number; h: number; data: Uint8Array<ArrayBuffer> }
export function coverage(lines: readonly (readonly P2[])[], half: number, cell = 0.1, most = 1024): Coverage | null {
  let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity;
  for (const l of lines) if (l.length > 1) for (const p of l) { if (p[0] < ax) ax = p[0]; if (p[1] < ay) ay = p[1]; if (p[0] > bx) bx = p[0]; if (p[1] > by) by = p[1]; }
  if (!(ax < Infinity)) return null;
  const c = Math.max(cell, Math.max(bx - ax, by - ay) / (most - 12 - 2 * Math.ceil(half / cell))), pad = half + 3 * c;
  const x0 = ax - pad, y0 = ay - pad, w = Math.ceil((bx + pad - x0) / c), h = Math.ceil((by + pad - y0) / c), data = new Uint8Array(w * h), r = half + c;
  for (const l of lines) for (let i = 1; i < l.length; i++) {
    const [px, py] = l[i - 1]!, [qx, qy] = l[i]!, dx = qx - px, dy = qy - py, len2 = dx * dx + dy * dy;
    const j0 = Math.max(0, Math.floor((Math.min(py, qy) - r - y0) / c)), j1 = Math.min(h - 1, Math.ceil((Math.max(py, qy) + r - y0) / c));
    for (let j = j0; j <= j1; j++) {
      const y = y0 + (j + 0.5) * c;
      // only the cells near the stretch in this row, so that a long slanting one is no slower than a straight one
      let lo = Math.min(px, qx), hi = Math.max(px, qx);
      if (Math.abs(dy) > 1e-9) {
        const u = (y - r - py) / dy, v = (y + r - py) / dy, a = Math.min(1, Math.max(0, Math.min(u, v))), b = Math.min(1, Math.max(0, Math.max(u, v)));
        lo = Math.min(px + dx * a, px + dx * b); hi = Math.max(px + dx * a, px + dx * b);
      }
      const i0 = Math.max(0, Math.floor((lo - r - x0) / c)), i1 = Math.min(w - 1, Math.ceil((hi + r - x0) / c));
      for (let k = i0; k <= i1; k++) {
        const n = j * w + k;
        if (data[n] === 255) continue;
        const x = x0 + (k + 0.5) * c, u = len2 > 0 ? Math.min(1, Math.max(0, ((x - px) * dx + (y - py) * dy) / len2)) : 0;
        const on = Math.min(1, Math.max(0, (half - Math.hypot(x - px - dx * u, y - py - dy * u)) / c + 0.5)) * 255;
        if (on > data[n]!) data[n] = on;
      }
    }
  }
  return { x0, y0, cell: c, w, h, data };
}

export const sameLines = (a: readonly (readonly P2[])[], b: readonly (readonly P2[])[]): boolean => a === b || (a.length === b.length
  && a.every((l, i) => { const m = b[i]!; return l === m || (l.length === m.length && l.every((p, k) => p === m[k] || (p[0] === m[k]![0] && p[1] === m[k]![1]))); }));

export { middleOf } from '../core/robot-track.ts';

/** An outline as a line that comes back to its start. */
export const closed = (o: readonly P2[]): P2[] => (o.length > 2 ? [...o, o[0]!] : []);

/** Slanting lines across an area, `gap` metres apart: a no-go zone is told by more than its colour. */
export function hatch(outline: readonly P2[], gap = 0.6): P2[][] {
  if (outline.length < 3) return [];
  const w = Math.SQRT1_2, at = (p: P2) => (p[0] - p[1]) * w, ks = outline.map(at), out: P2[][] = [];
  const lo = Math.min(...ks), hi = Math.max(...ks), g = Math.max(gap, (hi - lo) / 60);
  for (let k = Math.ceil(lo / g) * g; k < hi; k += g) {
    const hits: number[] = [];
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length]!, a = at(p) - k, b = at(q) - k;
      if ((a < 0) !== (b < 0)) { const u = a / (a - b); hits.push(((p[0] + (q[0] - p[0]) * u) + (p[1] + (q[1] - p[1]) * u)) * w); }
    });
    hits.sort((a, b) => a - b);
    for (let i = 0; i + 1 < hits.length; i += 2) if (hits[i + 1]! - hits[i]! > 0.05) out.push([hits[i]!, hits[i + 1]!].map((s): P2 => [(s + k) * w, (s - k) * w]));
  }
  return out;
}
