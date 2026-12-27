// The geometry kernel: solids built from boxes, cylinders, balls, slabs and extruded profiles,
// collected per material into one mesh. House coordinates: metres, x east, y north, z up.
// Faces are flat-shaded (each triangle has its own vertices and normal) unless a shape asks for
// smooth normals (cylinders, balls). No three.js here, so it runs anywhere.

import { triangulate } from './triangulate.ts';
import type { Material } from './materials.ts';

export type V3 = [number, number, number];
export type V2 = [number, number];

export interface Group {
  material: Material;
  pos: number[];        // x, y, z per vertex, 3 vertices per triangle
  nrm: number[];
}

/** Something tried to add to a mesh that is kept between the editor's builds (keep.ts). */
export class HeldMeshError extends Error {
  constructor() { super('a mesh kept between builds was added to'); }
}

export class Mesh {
  groups = new Map<Material, Group>();
  /** Kept between the editor's builds and shared by their models (keep.ts): it is not to be added to any more. */
  held = false;

  get empty(): boolean {
    for (const g of this.groups.values()) if (g.pos.length) return false;
    return true;
  }

  triangles(): number {
    let n = 0;
    for (const g of this.groups.values()) n += g.pos.length / 9;
    return n;
  }

  private group(m: Material): Group {
    if (this.held) throw new HeldMeshError();
    let g = this.groups.get(m);
    if (!g) this.groups.set(m, (g = { material: m, pos: [], nrm: [] }));
    return g;
  }

  /** One triangle with its own normals (flat when n is not given). */
  tri(a: V3, b: V3, c: V3, m: Material, n?: [V3, V3, V3]): void {
    const g = this.group(m);
    const f = n ?? (() => { const fn = faceNormal([a, b, c]); return [fn, fn, fn] as [V3, V3, V3]; })();
    g.pos.push(...a, ...b, ...c);
    g.nrm.push(...f[0], ...f[1], ...f[2]);
  }

  /** A planar polygon, counter-clockwise seen from the side it faces. */
  face(pts: V3[], m: Material): void {
    if (pts.length < 3) return;
    const n = faceNormal(pts);
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) return;           // degenerate
    if (pts.length === 3) return this.tri(pts[0], pts[1], pts[2], m, [n, n, n]);
    if (pts.length === 4 && convex4(pts, n)) {
      this.tri(pts[0], pts[1], pts[2], m, [n, n, n]);
      this.tri(pts[0], pts[2], pts[3], m, [n, n, n]);
      return;
    }
    for (const [i, j, k] of triangulate(pts, n)) this.tri(pts[i], pts[j], pts[k], m, [n, n, n]);
  }

  /** An axis-aligned box. top: the material of its upward face (a wall's cut). */
  box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, m: Material, top?: Material | null): void {
    [x0, x1] = x0 < x1 ? [x0, x1] : [x1, x0];
    [y0, y1] = y0 < y1 ? [y0, y1] : [y1, y0];
    [z0, z1] = z0 < z1 ? [z0, z1] : [z1, z0];
    if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6 || z1 - z0 < 1e-6) return;
    const p = (x: number, y: number, z: number): V3 => [x, y, z];
    this.face([p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)], top ?? m);   // top
    this.face([p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)], m);          // bottom
    this.face([p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)], m);          // south
    this.face([p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1)], m);          // north
    this.face([p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1)], m);          // west
    this.face([p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)], m);          // east
  }

  /** A box without its underside (an upper wall part standing on the cut). */
  boxOpenBottom(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, m: Material): void {
    if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6 || z1 - z0 < 1e-6) return;
    const p = (x: number, y: number, z: number): V3 => [x, y, z];
    this.face([p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)], m);
    this.face([p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)], m);
    this.face([p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1)], m);
    this.face([p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1)], m);
    this.face([p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)], m);
  }

  /** A vertical cylinder (seg sides, smooth), or a frustum with r1 at the top. */
  cyl(cx: number, cy: number, r: number, z0: number, z1: number, m: Material, seg = 24, r1 = r, top?: Material): void {
    const ring = (rad: number, z: number): V3[] =>
      Array.from({ length: seg }, (_, i) => { const a = (i / seg) * Math.PI * 2; return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, z] as V3; });
    const lo = ring(r, z0), hi = ring(r1, z1);
    const slope = (r - r1) / Math.max(1e-9, z1 - z0);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      const ni = sideNormal(i / seg, slope), nj = sideNormal(j / seg, slope);
      if (r1 > 1e-6) {
        this.tri(lo[i], lo[j], hi[j], m, [ni, nj, nj]);
        this.tri(lo[i], hi[j], hi[i], m, [ni, nj, ni]);
      } else {
        this.tri(lo[i], lo[j], hi[i], m, [ni, nj, ni]);
      }
    }
    if (r1 > 1e-6) this.face(hi, top ?? m);
    if (r > 1e-6) this.face([...lo].reverse(), m);
  }

  /** A lying cylinder along x or y, centred on (cx, cy, cz). */
  hcyl(cx: number, cy: number, cz: number, r: number, length: number, m: Material, axis: 'x' | 'y' = 'x', seg = 20): void {
    const pts: V3[][] = [[], []];
    for (let e = 0; e < 2; e++) {
      const u = (e ? 1 : -1) * length / 2;
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2, s = Math.sin(a) * r, c = Math.cos(a) * r;
        pts[e].push(axis === 'x' ? [cx + u, cy + c, cz + s] : [cx + c, cy + u, cz + s]);
      }
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      const nv = (k: number): V3 => { const a = (k / seg) * Math.PI * 2; return axis === 'x' ? [0, Math.cos(a), Math.sin(a)] : [Math.cos(a), 0, Math.sin(a)]; };
      const [a, b, c, d] = [pts[0][i], pts[0][j], pts[1][j], pts[1][i]];
      const flip = axis === 'y';
      if (flip) { this.tri(a, c, b, m, [nv(i), nv(j), nv(j)]); this.tri(a, d, c, m, [nv(i), nv(i), nv(j)]); }
      else { this.tri(a, b, c, m, [nv(i), nv(j), nv(j)]); this.tri(a, c, d, m, [nv(i), nv(j), nv(i)]); }
    }
    this.face(axis === 'x' ? [...pts[0]].reverse() : pts[0], m);
    this.face(axis === 'x' ? pts[1] : [...pts[1]].reverse(), m);
  }

  /** A ball (a UV sphere, smooth), squashed vertically by `squash`. */
  ball(cx: number, cy: number, cz: number, r: number, m: Material, squash = 1, rings = 10, seg = 16): void {
    const P = (i: number, j: number): [V3, V3] => {
      const th = (i / rings) * Math.PI, ph = (j / seg) * Math.PI * 2;
      const n: V3 = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
      return [[cx + n[0] * r, cy + n[1] * r, cz + n[2] * r * squash], n];
    };
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < seg; j++) {
        const [a, na] = P(i, j), [b, nb] = P(i + 1, j), [c, nc] = P(i + 1, j + 1), [d, nd] = P(i, j + 1);
        if (i > 0) this.tri(a, b, d, m, [na, nb, nd]);
        if (i < rings - 1) this.tri(b, c, d, m, [nb, nc, nd]);
      }
    }
  }

  /** A flat polygon [(x, y)] from z0 to z1 (any winding; may be concave). */
  slab(pts: V2[], z0: number, z1: number, m: Material, top?: Material): void {
    if (pts.length < 3 || z1 - z0 < 1e-6) return;
    const ccw = signedArea(pts) > 0 ? pts : [...pts].reverse();
    this.face(ccw.map(([x, y]) => [x, y, z1] as V3), top ?? m);
    this.face([...ccw].reverse().map(([x, y]) => [x, y, z0] as V3), m);
    for (let i = 0; i < ccw.length; i++) {
      const [ax, ay] = ccw[i], [bx, by] = ccw[(i + 1) % ccw.length];
      this.face([[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]], m);
    }
  }

  /** A profile [(u, z)] extruded from w0 to w1: along y (u is x) or along x (u is y).
   *  top: the material of faces that look up (a wall's cut). */
  prism(pts: V2[], w0: number, w1: number, m: Material, axis: 'x' | 'y' = 'y', top?: Material | null): void {
    if (pts.length < 3) return;
    if (w1 < w0) [w0, w1] = [w1, w0];
    // P maps profile (u, z) at w to 3D. Along y: (u, w, z); along x: (w, u, z).
    const P = axis === 'y' ? (u: number, z: number, w: number): V3 => [u, w, z] : (u: number, z: number, w: number): V3 => [w, u, z];
    // a CCW profile in (u, z) faces -y at w0 when extruded along y (the u-z plane seen from -y is x right, z up)
    let prof = pts;
    if (signedArea(prof) < 0) prof = [...prof].reverse();
    const nearFirst = axis === 'y';                       // along y: the near cap (w0) faces -y and sees the profile CCW
    const n = prof.length;
    const cap0 = prof.map(([u, z]) => P(u, z, w0)), cap1 = prof.map(([u, z]) => P(u, z, w1));
    this.face(nearFirst ? cap0 : [...cap0].reverse(), m);
    this.face(nearFirst ? [...cap1].reverse() : cap1, m);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const q: V3[] = nearFirst ? [cap0[j], cap0[i], cap1[i], cap1[j]] : [cap0[i], cap0[j], cap1[j], cap1[i]];
      const fn = faceNormal(q);
      this.face(q, top && fn[2] > 0.3 ? top : m);
    }
  }

  /** A closed solid from vertices and faces (indices). Faces must be consistently wound; the
   *  whole solid is turned inside out if it comes out with a negative volume. */
  poly(verts: V3[], faces: number[][], m: Material): void {
    let vol = 0;
    for (const f of faces) for (let k = 1; k + 1 < f.length; k++) vol += dot(verts[f[0]], cross(verts[f[k]], verts[f[k + 1]]));
    for (const f of faces) {
      const pts = f.map((i) => verts[i]);
      this.face(vol < 0 ? pts.reverse() : pts, m);
    }
  }

  /** An open surface: faces as given (their winding says which way they face). */
  surface(verts: V3[], faces: number[][], m: Material): void {
    for (const f of faces) this.face(f.map((i) => verts[i]), m);
  }

  /** Another mesh's triangles, transformed (turned rot degrees about z, then moved by t). */
  add(o: Mesh, t: V3 = [0, 0, 0], rot = 0, scale: V3 = [1, 1, 1], paint?: (m: Material) => Material): void {
    const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
    const sx = scale[0], sy = scale[1], sz = scale[2], tx = t[0], ty = t[1], tz = t[2];
    const flip = sx * sy * sz < 0;
    for (const g of o.groups.values()) {
      const dst = this.group(paint ? paint(g.material) : g.material);
      const P = g.pos, N = g.nrm, dp = dst.pos, dn = dst.nrm;
      // vertex by vertex, in the triangle's order (the second and third swapped when the scale mirrors it); the
      // sums are written as they always were, so every number comes out the same bit for bit
      for (let i = 0; i < P.length; i += 9) {
        for (let k = 0; k < 3; k++) {
          const j = i + 3 * (flip && k ? 3 - k : k);
          const x = P[j] * sx, y = P[j + 1] * sy, z = P[j + 2] * sz;
          let nx = N[j] / sx, ny = N[j + 1] / sy, nz = N[j + 2] / sz;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l; ny /= l; nz /= l;
          dp.push(x * c - y * s + tx, x * s + y * c + ty, z + tz);
          dn.push(nx * c - ny * s, nx * s + ny * c, nz);
        }
      }
    }
  }

  /** The bounding box of every vertex, or null when empty. */
  bounds(): { min: V3; max: V3 } | null {
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    let any = false;
    for (const g of this.groups.values()) {
      for (let i = 0; i < g.pos.length; i += 3) {
        any = true;
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], g.pos[i + k]); max[k] = Math.max(max[k], g.pos[i + k]); }
      }
    }
    return any ? { min, max } : null;
  }
}

export function faceNormal(pts: V3[]): V3 {
  // Newell's method: robust for any planar polygon
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const l = Math.hypot(nx, ny, nz);
  return l < 1e-12 ? [0, 0, 0] : [nx / l, ny / l, nz / l];
}

export function signedArea(pts: V2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function sideNormal(t: number, slope: number): V3 {
  const a = t * Math.PI * 2, l = Math.hypot(1, slope);
  return [Math.cos(a) / l, Math.sin(a) / l, slope / l];
}

function convex4(p: V3[], n: V3): boolean {
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    const cr = cross(sub(b, a), sub(c, b));
    if (dot(cr, n) < -1e-12) return false;
  }
  return true;
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
