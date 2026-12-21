// Shaped openings: their outlines in the wall's plane (u along the wall, z up), and the plane
// regions the builder fills: the wall round the shape (its box less the shape), the frame (the
// shape less its inset) and the glass, as trapezoids in vertical strips. Pure geometry.

import { signedArea, type V2 } from './mesh.ts';

export type Shape = 'round' | 'hex' | 'arch' | 'polygon';

/** The outline (counter-clockwise in u, z) of a round (an ellipse in its box), hexagonal (points
 *  left and right) or arched (a half ellipse `rise` high on top; default half the width) opening
 *  from a to b along the wall and from sill to head. */
export function outlineOf(shape: Exclude<Shape, 'polygon'>, a: number, b: number, sill: number, head: number, rise?: number | null): V2[] {
  const w = b - a, cu = (a + b) / 2, cz = (sill + head) / 2;
  const r = (v: number) => Number(v.toFixed(5));
  if (shape === 'round') {
    const n = 32;
    return Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2 - Math.PI / 2;
      return [r(cu + (Math.cos(t) * w) / 2), r(cz + (Math.sin(t) * (head - sill)) / 2)] as V2;
    });
  }
  if (shape === 'hex') return [[a, cz], [a + w / 4, sill], [b - w / 4, sill], [b, cz], [b - w / 4, head], [a + w / 4, head]].map(([u, z]) => [r(u), r(z)] as V2);
  const k = Math.min(rise ?? w / 2, head - sill);
  const spring = head - k, n = 16;
  const arc = Array.from({ length: n - 1 }, (_, i) => {
    const t = ((i + 1) / n) * Math.PI;
    return [r(cu + (Math.cos(t) * w) / 2), r(spring + Math.sin(t) * k)] as V2;
  });
  return [[a, sill], [b, sill], [b, r(spring)], ...arc, [a, r(spring)]];
}

/** Whether a polygon's edges cross one another (not counting neighbours meeting at a corner). */
export function selfCrossing(p: V2[]): boolean {
  const n = p.length;
  const cross = (o: V2, a: V2, b: V2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      const a = p[i], b = p[(i + 1) % n], c = p[j], d = p[(j + 1) % n];
      const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    }
  }
  return false;
}

/** The outline moved inwards by d (each edge parallel, corners mitred; a corner's mitre at most 3 d). */
export function inset(poly: V2[], d: number): V2[] {
  const p = signedArea(poly) > 0 ? poly : [...poly].reverse();
  const n = p.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n];
    const n1 = norm([-(b[1] - a[1]), b[0] - a[0]]), n2 = norm([-(c[1] - b[1]), c[0] - b[0]]);   // inward normals (left of a CCW edge)
    const m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const cos = m[0] * n1[0] + m[1] * n1[1];
    const len = Math.min(3 * d, d / Math.max(1e-6, cos));
    out.push([b[0] + m[0] * len, b[1] + m[1] * len]);
  }
  return out;
}

function norm(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

/** The region inside `outer` and outside every one of `holes`, as trapezoids (u, z; counter-clockwise)
 *  in vertical strips between the polygons' corners: exact for any simple polygons. */
export function between(outer: V2[], holes: V2[][] = []): V2[][] {
  const polys = [outer, ...holes];
  const us = [...new Set(polys.flat().map((p) => Number(p[0].toFixed(9))))].sort((a, b) => a - b);
  const edges: [V2, V2][] = polys.flatMap((p) => p.map((q, i) => [q, p[(i + 1) % p.length]] as [V2, V2]));
  const out: V2[][] = [];
  for (let i = 0; i + 1 < us.length; i++) {
    const u0 = us[i], u1 = us[i + 1];
    if (u1 - u0 < 1e-9) continue;
    const um = (u0 + u1) / 2;
    const at = (e: [V2, V2], u: number) => e[0][1] + ((e[1][1] - e[0][1]) * (u - e[0][0])) / (e[1][0] - e[0][0]);
    const crossing = edges.filter(([p, q]) => Math.min(p[0], q[0]) <= um && um <= Math.max(p[0], q[0]) && Math.abs(q[0] - p[0]) > 1e-12)
      .sort((e, f) => at(e, um) - at(f, um));
    for (let k = 0; k + 1 < crossing.length; k += 2) {
      const lo = crossing[k], hi = crossing[k + 1];
      const t: V2[] = [[u0, at(lo, u0)], [u1, at(lo, u1)], [u1, at(hi, u1)], [u0, at(hi, u0)]];
      const clean = t.filter((p, j) => j === 0 || Math.hypot(p[0] - t[j - 1][0], p[1] - t[j - 1][1]) > 1e-9);
      if (clean.length >= 3 && Math.abs(signedArea(clean)) > 1e-10) out.push(clean);
    }
  }
  return out;
}

/** A convex polygon cut at height h: the part below (keep 'below') or above it. */
export function cutAt(poly: V2[], h: number, keep: 'below' | 'above'): V2[] {
  const f = (p: V2) => (keep === 'below' ? p[1] - h : h - p[1]);
  const out: V2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp <= 1e-9) out.push(p);
    if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out.length >= 3 && Math.abs(signedArea(out)) > 1e-10 ? out : [];
}

/** Whether a polygon (either winding) is convex. */
export function isConvex(p: V2[]): boolean {
  let sign = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-12) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** A shaped outline under a ceiling `limit` high: unchanged when it fits, cut flat at the limit
 *  (as a plain window's head is) when it sticks out; null when the part left is under `min` high.
 *  A hollow (non-convex) outline that sticks out cannot be cut honestly: throws `unfit()`'s error. */
export function clipOutline(outline: V2[], limit: number, min: number, unfit: () => Error): V2[] | null {
  const top = Math.max(...outline.map((p) => p[1])), bottom = Math.min(...outline.map((p) => p[1]));
  if (top <= limit + 1e-9) return outline;
  if (limit - bottom < min) return null;
  if (!isConvex(outline)) throw unfit();
  const cut = cutAt(outline, limit, 'below');
  return cut.length ? cut : null;
}
