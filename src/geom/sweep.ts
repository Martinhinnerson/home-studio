// A round tube along a line of points (a tap, a handle, a chair's bent frame), with smooth sides and closed ends.
import { cross, dot, sub, type Mesh, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';

const unit = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** `r`: one radius, or one for each point. `closed`: the last point joins the first (a ring). */
export function tube(m: Mesh, pts: V3[], r: number | number[], mat: Material, seg = 8, closed = false): void {
  const n = pts.length, rad = (i: number) => (typeof r === 'number' ? r : r[i]!);
  if (n < 2) return;
  const legs = (i: number): [V3, V3] => {
    const a = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]!, b = pts[i]!, c = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const p = sub(b, a), q = sub(c, b);
    return Math.hypot(...p) < 1e-9 ? [unit(q), unit(q)] : Math.hypot(...q) < 1e-9 ? [unit(p), unit(p)] : [unit(p), unit(q)];
  };
  const t0 = legs(0)[1];
  let side: V3 = unit(cross(t0, Math.abs(t0[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));   // carried from point to point: no twist
  const rings = pts.map((p, i) => {
    const [u, v] = legs(i), t = unit([u[0] + v[0], u[1] + v[1], u[2] + v[2]]), k = dot(side, t);
    side = unit([side[0] - t[0] * k, side[1] - t[1] * k, side[2] - t[2] * k]);
    const up = cross(t, side), cos = Math.max(0.4, dot(u, t)), off = sub(v, u), wide = Math.hypot(...off) > 1e-6 ? unit(off) : null;
    return Array.from({ length: seg }, (_, j) => {
      const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const o: V3 = [side[0] * c + up[0] * s, side[1] * c + up[1] * s, side[2] * c + up[2] * s];
      const w = wide ? (1 / cos - 1) * dot(o, wide) : 0, R = rad(i);             // wider in the bend's plane: the tube keeps its width
      return { p: [0, 1, 2].map((q) => p[q]! + (o[q]! + (wide ? wide[q]! * w : 0)) * R) as V3, n: o };
    });
  });
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const A = rings[i]!, B = rings[(i + 1) % n]!;
    let shift = 0;                                                             // a ring comes back turned: join the nearest points, the first of two as near
    if (closed && i === n - 1) { let best = Infinity; for (let s = 0; s < seg; s++) { const d = Math.hypot(...sub(A[0]!.p, B[s]!.p)); if (d < best - 1e-9) { best = d; shift = s; } } }
    for (let j = 0; j < seg; j++) {
      const k = (j + 1) % seg, a = A[j]!, b = A[k]!, c = B[(k + shift) % seg]!, d = B[(j + shift) % seg]!;
      m.tri(a.p, b.p, c.p, mat, [a.n, b.n, c.n]);
      m.tri(a.p, c.p, d.p, mat, [a.n, c.n, d.n]);
    }
  }
  if (!closed) {
    m.face([...rings[0]!].reverse().map((x) => x.p), mat);
    m.face(rings[n - 1]!.map((x) => x.p), mat);
  }
}

/** Points from `a` to `b` round the corner between them: close to a quarter circle for a right angle. */
export function bend(a: V3, corner: V3, b: V3, steps = 4): V3[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, u = 1 - t, k = 0.55;
    return [0, 1, 2].map((q) => {
      const p1 = a[q]! + (corner[q]! - a[q]!) * k, p2 = b[q]! + (corner[q]! - b[q]!) * k;
      return u * u * u * a[q]! + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * b[q]!;
    }) as V3;
  });
}
