// Roofs as planar faces: a polygon in plan lifted onto a sloping plane, and a slab of the roof's
// thickness on it. What roofs that run into another roof (cut along the valleys where they meet) and
// roofs with dormers (a hole cut in the slope) are built from. Pure geometry, no house knowledge.

import type { SiteFrame } from '../core/frame.ts';
import { Mesh, signedArea, type V2, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';

/** A plane over the plan: z = a x + b y + c. */
export interface Plane { a: number; b: number; c: number }
export const zAt = (p: Plane, x: number, y: number): number => p.a * x + p.b * y + p.c;
export const lift = (p: Plane, dz: number): Plane => ({ a: p.a, b: p.b, c: p.c + dz });

/** A roof face: its outline in plan (convex, counter-clockwise) and the plane of its underside. */
/** `frame`: where its building stands on the site, when the face is in that building's own coordinates (#603). */
export interface Face { poly: V2[]; plane: Plane; frame?: SiteFrame }

const EPS = 1e-9;

/** The part of a convex polygon where f(p) <= 0, f linear (Sutherland–Hodgman against one line). */
export function clipHalf(poly: V2[], f: (p: V2) => number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp <= EPS) out.push(p);
    if ((fp < -EPS && fq > EPS) || (fp > EPS && fq < -EPS)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return clean(out);
}

/** Drops repeated points; null when what is left has no area. */
function clean(poly: V2[]): V2[] {
  const out: V2[] = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-7) out.push(p);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-7) out.pop();
  return out.length >= 3 && Math.abs(signedArea(out)) > 1e-8 ? out : [];
}

/** A convex polygon clipped to another convex polygon. */
export function clipConvex(poly: V2[], by: V2[]): V2[] {
  const ccw = signedArea(by) > 0 ? by : [...by].reverse();
  let out = poly;
  for (let i = 0; i < ccw.length && out.length; i++) {
    const a = ccw[i], b = ccw[(i + 1) % ccw.length];
    // inside: to the left of a -> b
    out = clipHalf(out, (p) => -((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])));
  }
  return out;
}

/** A convex polygon without an axis-aligned rectangle [x0, y0, x1, y1]: up to four convex pieces. */
export function minusRect(poly: V2[], r: [number, number, number, number]): V2[][] {
  const [x0, y0, x1, y1] = r;
  const pieces = [
    clipHalf(poly, (p) => p[0] - x0),                                                       // west of it
    clipHalf(clipHalf(poly, (p) => x1 - p[0]), (p) => x0 - p[0]),                           // east of it
    clipHalf(clipHalf(clipHalf(poly, (p) => x0 - p[0]), (p) => p[0] - x1), (p) => p[1] - y0), // south of it
    clipHalf(clipHalf(clipHalf(poly, (p) => x0 - p[0]), (p) => p[0] - x1), (p) => y1 - p[1]), // north of it
  ];
  return pieces.filter((p) => p.length);
}

/** The pieces of a convex polygon outside an axis-aligned rectangle (as minusRect). */
export const outside = minusRect;

/** A slab: the polygon lifted onto the plane (its underside) and dz higher (its top), closed round
 *  its edges. */
export function slab(mesh: Mesh, poly: V2[], plane: Plane, dz: number, m: Material): void {
  if (poly.length < 3) return;
  const ccw = signedArea(poly) > 0 ? poly : [...poly].reverse();
  const n = ccw.length;
  const verts: V3[] = [...ccw.map(([x, y]) => [x, y, zAt(plane, x, y)] as V3), ...ccw.map(([x, y]) => [x, y, zAt(plane, x, y) + dz] as V3)];
  const faces: number[][] = [[...Array(n).keys()].reverse(), [...Array(n).keys()].map((i) => i + n)];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, ((i + 1) % n) + n, i + n]);
  mesh.poly(verts, faces, m);
}

/** A slab from points already lifted (its underside), dz higher on top. */
export function slab3(mesh: Mesh, pts: V3[], dz: number, m: Material): void {
  if (pts.length < 3) return;
  const n = pts.length;
  const verts: V3[] = [...pts, ...pts.map(([x, y, z]) => [x, y, z + dz] as V3)];
  const faces: number[][] = [[...Array(n).keys()].reverse(), [...Array(n).keys()].map((i) => i + n)];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, ((i + 1) % n) + n, i + n]);
  mesh.poly(verts, faces, m);
}

/** A square bar from p to q, r its half-width, turned 45° about its axis (a ridge cap). */
export function bar(mesh: Mesh, p: V3, q: V3, r: number, m: Material): void {
  const d: V3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const l = Math.hypot(...d);
  if (l < 1e-6) return;
  const t: V3 = [d[0] / l, d[1] / l, d[2] / l];
  // two directions across it: one level, one up
  let s: V3 = [-t[1], t[0], 0];
  const sl = Math.hypot(...s);
  s = sl < 1e-6 ? [1, 0, 0] : [s[0] / sl, s[1] / sl, 0];
  const u: V3 = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]];
  const ring = (c: V3): V3[] => [[0, 1], [1, 0], [0, -1], [-1, 0]].map(([a, b]) =>
    [c[0] + (s[0] * a + u[0] * b) * r, c[1] + (s[1] * a + u[1] * b) * r, c[2] + (s[2] * a + u[2] * b) * r] as V3);
  const verts = [...ring(p), ...ring(q)];
  const faces = [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  mesh.poly(verts, faces, m);
}

/** The part of polygon `poly` on the plane `plane` (raised by dz) that is not under the roof
 *  faces `under` (their tops), inside the rectangle `foot` (that roof's outline): what of a lower
 *  roof shows where it runs into a higher one. Outside `foot` all of it stays. */
export function notUnder(poly: V2[], plane: Plane, dz: number, under: Face[], foot: [number, number, number, number]): V2[][] {
  const out = outside(poly, foot);
  const inner = clipConvex(poly, [[foot[0], foot[1]], [foot[2], foot[1]], [foot[2], foot[3]], [foot[0], foot[3]]]);
  if (!inner.length) return out;
  for (const f of under) {
    const part = clipConvex(inner, f.poly);
    if (!part.length) continue;
    // keep where this roof's top is above the other's top
    const kept = clipHalf(part, (p) => zAt(f.plane, p[0], p[1]) - (zAt(plane, p[0], p[1]) + dz));
    if (kept.length) out.push(kept);
  }
  return out;
}
