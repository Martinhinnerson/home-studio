// The built-in furniture and garden types, drawn from boxes, cylinders, balls and profiles (a port of
// ha-house3d builder/house3d_builder/blender/furniture.py). Each draws one item in its own
// coordinates: centred on (0, 0), base at z 0, width along x, front towards +y at rot 0.

import { Mesh, faceNormal, type V2, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { Item } from '../core/spec.ts';
import { PyRandom } from './furniture-rng.ts';

/** A Mesh with the Python builder's call shapes (bevels are accepted and left out: they don't
 *  change an object's size). */
export class B {
  constructor(public mesh: Mesh, public M: Materials) {}

  box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, m: Material, _bevel = 0): void {
    this.mesh.box(x0, y0, x1, y1, z0, z1, m);
  }

  /** A vertical cylinder whose ring starts on +y, as Blender's does (it sets an odd-sided ring's width). */
  cyl(cx: number, cy: number, r: number, z0: number, z1: number, m: Material, _bevel = 0, seg = 32): void {
    if (z1 < z0) [z0, z1] = [z1, z0];
    this.cone(cx, cy, r, r, z0, z1, m, seg);
  }

  cone(cx: number, cy: number, r0: number, r1: number, z0: number, z1: number, m: Material, seg = 24): void {
    const tmp = new Mesh();
    tmp.cyl(0, 0, r0, z0, z1, m, seg, r1);
    this.mesh.add(tmp, [cx, cy, 0], 90);
  }

  hcyl(cx: number, cy: number, cz: number, r: number, length: number, m: Material, axis: 'x' | 'y' = 'x', seg = 24): void {
    this.mesh.hcyl(cx, cy, cz, r, length, m, axis, seg);
  }

  /** A ball: Blender's icosphere (sub subdivisions, a vertex at each pole), squashed vertically. */
  ball(cx: number, cy: number, cz: number, r: number, m: Material, squash = 1, sub = 3): void {
    const { verts, faces } = icosphere(sub);
    for (const f of faces) {
      const p = f.map((i) => [cx + verts[i][0] * r, cy + verts[i][1] * r, cz + verts[i][2] * r * squash] as V3) as [V3, V3, V3];
      const n = f.map((i) => { const v = verts[i]; const l = Math.hypot(v[0], v[1], v[2] / (squash || 1)); return [v[0] / l, v[1] / l, v[2] / (squash || 1) / l] as V3; }) as [V3, V3, V3];
      this.mesh.tri(p[0], p[1], p[2], m, n);
    }
  }

  poly(verts: V3[], faces: number[][], m: Material): void {
    this.mesh.poly(verts, faces, m);
  }

  prism(pts: V2[], w0: number, w1: number, m: Material, axis: 'x' | 'y' = 'y'): void {
    this.mesh.prism(pts, w0, w1, m, axis);
  }
}

// Blender's icosahedron (bmesh create_icosphere), unit radius
const ICO: V3[] = [[0, 0, -200], [144.72, -105.144, -89.443], [-55.277, -170.128, -89.443], [-178.885, 0, -89.443],
  [-55.277, 170.128, -89.443], [144.72, 105.144, -89.443], [55.277, -170.128, 89.443], [-144.72, -105.144, 89.443],
  [-144.72, 105.144, 89.443], [55.277, 170.128, 89.443], [178.885, 0, 89.443], [0, 0, 200]].map((v) => v.map((c) => c / 200) as V3);
const icoCache = new Map<number, { verts: V3[]; faces: number[][] }>();

export function icosphere(sub: number): { verts: V3[]; faces: number[][] } {
  sub = Math.max(1, Math.min(4, Math.trunc(sub)));
  const hit = icoCache.get(sub);
  if (hit) return hit;
  const verts = ICO.map((v) => [...v] as V3);
  const d = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const edge = d(verts[0], verts[1]);
  let faces: number[][] = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    if (Math.abs(d(verts[i], verts[j]) - edge) < 1e-3 && Math.abs(d(verts[j], verts[k]) - edge) < 1e-3 && Math.abs(d(verts[i], verts[k]) - edge) < 1e-3) {
      const n = faceNormal([verts[i], verts[j], verts[k]]), c = [0, 1, 2].map((q) => verts[i][q] + verts[j][q] + verts[k][q]);
      faces.push(n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > 0 ? [i, j, k] : [i, k, j]);
    }
  }
  for (let s = 1; s < sub; s++) {
    const mid = new Map<string, number>();
    const at = (a: number, b: number): number => {
      const key = a < b ? a + ',' + b : b + ',' + a;
      let i = mid.get(key);
      if (i === undefined) {
        const p = [0, 1, 2].map((q) => (verts[a][q] + verts[b][q]) / 2), l = Math.hypot(p[0], p[1], p[2]);
        i = verts.push([p[0] / l, p[1] / l, p[2] / l]) - 1;
        mid.set(key, i);
      }
      return i;
    };
    faces = faces.flatMap(([a, b, c]) => { const ab = at(a, b), bc = at(b, c), ca = at(c, a); return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]; });
  }
  const out = { verts, faces };
  icoCache.set(sub, out);
  return out;
}

type Shape = (b: B, it: Item) => void;

const num = (v: unknown, d: number): number => (v === undefined || v === null ? d : Number(v));

export function sz(it: Item, w: number, d: number, h: number | null = null): [number, number, number | null] {
  const s = (it.size ?? []) as number[];
  return [s.length > 0 ? Number(s[0]) : w, s.length > 1 ? Number(s[1]) : d, s.length > 2 ? Number(s[2]) : h];
}

const mat = (b: B, it: Item, def: string): Material => b.M.get((it.material as string | undefined) ?? def);
const get = (b: B, it: Item, key: string, def: string): Material => b.M.get((it[key] as string | undefined) ?? def);

export function rng(it: Item): PyRandom {
  const at = (it.at ?? [0, 0]) as number[];
  return new PyRandom(Math.trunc(Number(at[0]) * 1000 + Number(at[1]) * 7919) + Math.trunc(num(it.seed, 0)));
}

const box: Shape = (b, it) => {
  const [w, d, h] = sz(it, 1.0, 0.5, 0.8);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h!, mat(b, it, 'white'));
};

const cylinder: Shape = (b, it) => {
  b.cyl(0, 0, num(it.r, 0.3), 0, num(it.h, 0.8), mat(b, it, 'white'));
};

const parts: Shape = (b, it) => {
  for (const p of (it.parts ?? []) as Record<string, unknown>[]) {
    const m = b.M.get((p.material as string | undefined) ?? (it.material as string | undefined) ?? 'white');
    if (p.box) { const v = (p.box as number[]).map(Number); b.box(v[0], v[1], v[2], v[3], v[4], v[5], m); }
    else if (p.cyl) { const v = (p.cyl as number[]).map(Number); b.cyl(v[0], v[1], v[2], v[3], v[4], m); }
    else if (p.ball) { const v = (p.ball as number[]).map(Number); b.ball(v[0], v[1], v[2], v[3], m, num(p.squash, 1)); }
  }
};

const sofa: Shape = (b, it) => {
  const [w, d] = sz(it, 2.2, 0.9);
  const m = mat(b, it, 'fabric'), c = get(b, it, 'cushions', 'cushion');
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0.08, 0.42, m);
  b.box(-w / 2, -d / 2, w / 2, -d / 2 + 0.22, 0.42, 0.85, m);
  for (const sx of [-1, 1]) b.box(sx * w / 2 - (sx > 0 ? 0.18 : 0), -d / 2, sx * w / 2 + (sx > 0 ? 0 : 0.18), d / 2, 0.42, 0.62, m);
  const n = Math.max(1, Math.round((w - 0.36) / 0.7));
  const cw = (w - 0.36) / n;
  for (let k = 0; k < n; k++) {
    const x = -w / 2 + 0.18 + k * cw;
    b.box(x + 0.01, -d / 2 + 0.22, x + cw - 0.01, d / 2 - 0.02, 0.42, 0.52, c);
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.cyl(sx * (w / 2 - 0.08), sy * (d / 2 - 0.08), 0.025, 0, 0.08, b.M.get('black'));
};

const armchair: Shape = (b, it) => sofa(b, { ...it, size: it.size ?? [0.85, 0.85], material: it.material ?? 'fabric_warm' });

const bed: Shape = (b, it) => {
  const [w, d] = sz(it, 1.6, 2.05);
  const frame = mat(b, it, 'oak'), linen = get(b, it, 'bedding', 'bedding');
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0.1, 0.32, frame);
  b.box(-w / 2 + 0.03, -d / 2 + 0.03, w / 2 - 0.03, d / 2 - 0.03, 0.32, 0.5, linen);
  b.box(-w / 2, -d / 2 - 0.06, w / 2, -d / 2, 0.1, 1.0, frame);
  for (const sx of w > 1.2 ? [-1, 1] : [0]) {
    const x = sx ? sx * w / 4 : 0, hw = Math.min(0.32, w / 4 - 0.04);
    b.box(x - hw, -d / 2 + 0.08, x + hw, -d / 2 + 0.45, 0.5, 0.62, b.M.get('white'));
  }
};

const table: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 1.6, 0.9, 0.74);
  const h = h0!, m = mat(b, it, 'oak');
  b.box(-w / 2, -d / 2, w / 2, d / 2, h - 0.04, h, m);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const x = sx * (w / 2 - 0.08), y = sy * (d / 2 - 0.08);
    b.box(x - 0.025, y - 0.025, x + 0.025, y + 0.025, 0, h - 0.04, m);
  }
};

const round_table: Shape = (b, it) => {
  const [w, , h0] = sz(it, 1.1, 1.1, 0.74);
  const h = h0!, m = mat(b, it, 'oak');
  b.cyl(0, 0, w / 2, h - 0.04, h, m);
  b.cyl(0, 0, 0.05, 0.04, h - 0.04, m);
  b.cyl(0, 0, 0.25, 0, 0.04, m);
};

const chair: Shape = (b, it) => {
  const seat = mat(b, it, 'grey'), legs = get(b, it, 'legs', 'oak');
  b.box(-0.21, -0.21, 0.21, 0.21, 0.40, 0.46, seat);
  b.box(-0.21, -0.21, 0.21, -0.17, 0.46, 0.90, seat);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.box(sx * 0.19 - 0.015, sy * 0.19 - 0.015, sx * 0.19 + 0.015, sy * 0.19 + 0.015, 0, 0.40, legs);
};

const desk: Shape = (b, it) => table(b, { ...it, size: it.size ?? [1.4, 0.7, 0.74], material: it.material ?? 'white' });

const wardrobe: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 1.2, 0.6, 2.2);
  const h = h0!;
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h, mat(b, it, 'white'));
  const n = Math.max(1, Math.round(w / 0.5));
  for (let k = 1; k < n; k++) {
    const x = -w / 2 + k * w / n;
    b.box(x - 0.003, d / 2, x + 0.003, d / 2 + 0.004, 0.05, h - 0.05, b.M.get('grey'));
  }
};

const bookcase: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 0.9, 0.35, 2.0);
  const h = h0!, m = mat(b, it, 'white');
  b.box(-w / 2, -d / 2, w / 2, -d / 2 + 0.02, 0, h, m);
  for (const sx of [-1, 1]) b.box(sx * w / 2 - (sx > 0 ? 0.02 : 0), -d / 2, sx * w / 2 + (sx > 0 ? 0 : 0.02), d / 2, 0, h, m);
  const shelves = Math.max(2, Math.trunc(h / 0.38));
  const books = ['#8a4b3c', '#3e5a74', '#c9a86a', '#5c7351', '#6d5a7a'].map((c) => b.M.get(c));
  for (let k = 0; k <= shelves; k++) {
    const z = k * (h - 0.02) / shelves;
    b.box(-w / 2, -d / 2, w / 2, d / 2, z, z + 0.02, m);
    if (k < shelves) {
      let x = -w / 2 + 0.04, j = 0;
      while (x < w / 2 - 0.12) {
        const bw = 0.03 + 0.02 * ((k + j) % 3);
        b.box(x, -d / 2 + 0.04, x + bw, d / 2 - 0.05, z + 0.02, z + 0.02 + 0.2 + 0.04 * ((j + k) % 3), books[(j + k) % 5]);
        x += bw + 0.005;
        j++;
      }
    }
  }
};

const sideboard: Shape = (b, it) => {
  const [w, d, h] = sz(it, 1.6, 0.45, 0.75);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0.1, h!, mat(b, it, 'white'));
  for (const sx of [-1, 1]) b.box(sx * (w / 2 - 0.06) - 0.02, -0.02, sx * (w / 2 - 0.06) + 0.02, 0.02, 0, 0.1, b.M.get('black'));
};

const kitchen: Shape = (b, it) => {
  const [w, d] = sz(it, 2.4, 0.62);
  const m = mat(b, it, 'cabinet'), top = get(b, it, 'worktop', 'worktop');
  b.box(-w / 2, -d / 2, w / 2, d / 2 - 0.02, 0.1, 0.87, m);
  b.box(-w / 2, -d / 2 + 0.05, w / 2, d / 2 - 0.08, 0, 0.1, b.M.get('black'));
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0.87, 0.91, top);
  const n = Math.max(1, Math.round(w / 0.6));
  for (let k = 1; k < n; k++) {
    const x = -w / 2 + k * w / n;
    b.box(x - 0.002, d / 2 - 0.02, x + 0.002, d / 2 - 0.016, 0.12, 0.85, b.M.get('grey'));
  }
  if (it.sink ?? true) b.box(-0.25, -0.15, 0.25, 0.2, 0.905, 0.912, b.M.get('steel'));
  if ((it.hob ?? true) && w > 1.4) {
    const hx = w / 2 - 0.45;
    b.box(hx - 0.3, -0.25, hx + 0.3, 0.25, 0.91, 0.915, b.M.get('black'));
  }
  if (it.upper ?? true) b.box(-w / 2, -d / 2, w / 2, -d / 2 + 0.35, 1.45, 2.2, m);
};

const island: Shape = (b, it) => {
  const [w, d] = sz(it, 1.8, 0.9);
  kitchen(b, { ...it, size: [w, d], upper: false, sink: it.sink ?? false, hob: it.hob ?? false });
};

const fridge: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 0.6, 0.62, 1.85);
  const h = h0!;
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h, mat(b, it, 'white'));
  b.box(-w / 2 + 0.02, d / 2, w / 2 - 0.02, d / 2 + 0.004, h * 0.62, h * 0.625, b.M.get('grey'));
  b.box(w / 2 - 0.06, d / 2, w / 2 - 0.04, d / 2 + 0.03, h * 0.66, h * 0.9, b.M.get('steel'));
};

const washer: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 0.6, 0.6, 0.85);
  const h = h0!;
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h, mat(b, it, 'white'));
  b.hcyl(0, d / 2 + 0.005, h * 0.45, 0.17, 0.02, b.M.get('steel'), 'y');
  b.hcyl(0, d / 2 + 0.012, h * 0.45, 0.13, 0.02, b.M.get('glass'), 'y');
};

const toilet: Shape = (b, it) => {
  const p = mat(b, it, 'porcelain');
  b.box(-0.18, -0.35, 0.18, -0.17, 0.4, 0.8, p);
  b.cyl(0, 0.02, 0.19, 0.0, 0.42, p);
  b.cyl(0, 0.02, 0.2, 0.42, 0.45, b.M.get('white'));
};

const washbasin: Shape = (b, it) => {
  const [w, d] = sz(it, 0.6, 0.45);
  const p = mat(b, it, 'porcelain');
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0.45, 0.85, get(b, it, 'cabinet', 'white'));
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0.85, 0.9, p);
  b.cyl(0, -d / 2 + 0.06, 0.015, 0.9, 1.05, b.M.get('steel'));
};

const bathtub: Shape = (b, it) => {
  const [w, d] = sz(it, 1.7, 0.75);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, 0.55, mat(b, it, 'porcelain'));
  b.box(-w / 2 + 0.08, -d / 2 + 0.08, w / 2 - 0.08, d / 2 - 0.08, 0.45, 0.56, b.M.get('water'));
};

const shower: Shape = (b, it) => {
  const [w, d] = sz(it, 0.9, 0.9);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, 0.04, mat(b, it, 'floor_tiles'));
  b.box(-w / 2, d / 2 - 0.01, w / 2, d / 2, 0.04, 2.0, b.M.get('glass'));
  b.box(w / 2 - 0.01, -d / 2, w / 2, d / 2, 0.04, 2.0, b.M.get('glass'));
  b.cyl(-w / 2 + 0.1, -d / 2 + 0.1, 0.012, 0.04, 2.0, b.M.get('steel'));
  b.cyl(-w / 2 + 0.2, -d / 2 + 0.2, 0.1, 1.95, 1.97, b.M.get('steel'));
};

/** A flat screen; `z` is its bottom edge. The viewer lights the material "Screen" while it plays. */
const tv: Shape = (b, it) => {
  const [w] = sz(it, 1.2, 0.06);
  const h = w * 9 / 16;
  b.box(-w / 2, -0.03, w / 2, 0.03, 0, h, b.M.get('black'));
  b.box(-w / 2 + 0.015, 0.03, w / 2 - 0.015, 0.033, 0.015, h - 0.015, b.M.get('screen'));
};

const speaker: Shape = (b, it) => {
  const [w, d, h] = sz(it, 0.12, 0.12, 0.18);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h!, mat(b, it, 'black'));
};

const radiator: Shape = (b, it) => {
  const [w, , h] = sz(it, 1.0, 0.1, 0.6);
  const m = mat(b, it, 'white');
  for (let k = 0; k < Math.trunc(w / 0.05); k++) {
    const x = -w / 2 + k * 0.05;
    b.box(x, -0.05, x + 0.04, 0.05, 0.15, 0.15 + h!, m);
  }
};

const plant: Shape = (b, it) => {
  const r = num(it.r, 0.16);
  b.cyl(0, 0, r * 0.8, 0, r * 1.6, b.M.get('pot'));
  b.ball(0, 0, r * 2.9, r * 1.5, b.M.get('plant'), 1.1);
  b.ball(r * 0.9, r * 0.4, r * 2.3, r * 1.0, b.M.get('plant'));
  b.ball(-r * 0.8, -r * 0.6, r * 2.4, r * 0.9, b.M.get('plant'));
};

const rug: Shape = (b, it) => {
  const [w, d] = sz(it, 2.0, 1.4);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, 0.012, mat(b, it, 'rug'));
};

const piano: Shape = (b, it) => {
  const [w, d] = sz(it, 1.4, 0.4);
  b.box(-w / 2, -d / 2, w / 2, d / 2 - 0.15, 0, 0.95, mat(b, it, 'black'));
  b.box(-w / 2 + 0.04, d / 2 - 0.15, w / 2 - 0.04, d / 2, 0.7, 0.76, b.M.get('white'));
};

/** A car seen from outside; front towards +y at rot 0. `material` is the paint. */
const car: Shape = (b, it) => {
  const [w, d] = sz(it, 1.85, 4.6);
  const m = mat(b, it, 'black'), glass = b.M.get('car_glass'), tyre = b.M.get('#1a1b1d');
  const k = d / 4.6;
  const body: V2[] = [[-d / 2, 0.36], [d / 2 - 0.05, 0.36], [d / 2, 0.5], [d / 2, 0.68], [d / 2 - 0.25, 0.8], [1.05 * k, 0.93],
    [-1.6 * k, 0.98], [-d / 2 + 0.05, 0.92], [-d / 2, 0.75]];
  b.prism(body, -w / 2, w / 2, m, 'x');
  b.prism([[1.05 * k, 0.92], [0.25 * k, 1.42], [-1.25 * k, 1.45], [-1.95 * k, 0.97]], -w / 2 + 0.1, w / 2 - 0.1, glass, 'x');
  b.prism([[0.2 * k, 1.42], [-1.2 * k, 1.445], [-1.22 * k, 1.5], [0.15 * k, 1.48]], -w / 2 + 0.12, w / 2 - 0.12, m, 'x');
  const bp = -0.42 * k;
  const pillars: V2[][] = [[[1.05 * k, 0.92], [0.25 * k, 1.43], [0.25 * k - 0.1, 1.43], [1.05 * k - 0.13, 0.92]],
    [[bp + 0.05, 0.93], [bp + 0.05, 1.45], [bp - 0.05, 1.45], [bp - 0.05, 0.93]],
    [[-1.5 * k, 0.96], [-1.0 * k, 1.455], [-1.25 * k, 1.455], [-1.95 * k, 0.97]]];
  for (const sx of [-1, 1]) {
    const [x0, x1] = [sx * (w / 2 - 0.15), sx * (w / 2 - 0.088)].sort((a, c) => a - c);
    for (const p of pillars) b.prism(p, x0, x1, m, 'x');
  }
  for (const sy of [-1, 1]) {
    const yy = sy * (d / 2 - 0.85 * k);
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 - 0.13);
      b.hcyl(x, yy, 0.34, 0.34, 0.24, tyre, 'x');
      b.hcyl(x + sx * 0.01, yy, 0.34, 0.2, 0.23, b.M.get('steel'), 'x');
    }
  }
  for (const sx of [-1, 1]) {
    b.box(sx * (w / 2 - 0.28) - 0.2, d / 2 - 0.02, sx * (w / 2 - 0.28) + 0.2, d / 2 + 0.005, 0.62, 0.68, b.M.get('#f4f4ef'));
    b.box(sx * (w / 2 - 0.25) - 0.22, -d / 2 - 0.005, sx * (w / 2 - 0.25) + 0.22, -d / 2 + 0.02, 0.78, 0.84, b.M.get('#b3262b'));
  }
  for (const sx of [-1, 1]) b.box(sx * (w / 2 + 0.03) - 0.07, 0.9 * k - 0.05, sx * (w / 2 + 0.03) + 0.07, 0.9 * k + 0.05, 0.92, 1.03, m);
};

/** `shape`: round (default), conifer or birch. */
const tree: Shape = (b, it) => {
  const r = num(it.r, 1.3);
  const shape = (it.shape as string | undefined) ?? 'round';
  const leaves = b.M.get((it.material as string | undefined) ?? (shape === 'conifer' ? 'conifer' : 'leaves'));
  if (shape === 'conifer') {
    const h = num(it.h, r * 3.6);
    b.cyl(0, 0, 0.07 + r * 0.04, 0, h * 0.3, b.M.get('trunk'), 0, 10);
    const n = 4;
    for (let i = 0; i < n; i++) {
      const z0 = h * (0.15 + 0.2 * i), rr = r * (1 - i / (n + 0.6));
      b.cone(0, 0, rr, rr * 0.2, z0, z0 + h * (i < n - 1 ? 0.42 : 0.4), leaves, 14);
    }
    return;
  }
  const trunk = num(it.trunk, 1.4);
  if (shape === 'birch') {
    b.cyl(0, 0, 0.06 + r * 0.03, 0, trunk + r * 1.2, b.M.get('birch_bark'), 0, 10);
    const top = trunk + r * 0.9, light = b.M.get('leaves_light');
    for (let i = 0; i < 6; i++) {
      const a = (60 * i + 15) * Math.PI / 180;
      b.ball(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45, top + (i % 3) * r * 0.25, r * 0.55, i % 2 ? light : leaves, 0.95, 2);
    }
    b.ball(0, 0, top + r * 0.6, r * 0.55, light, 1.1, 2);
    return;
  }
  b.cyl(0, 0, 0.09 + r * 0.05, 0, trunk + r * 0.5, b.M.get('trunk'), 0, 10);
  const top = trunk + r * 0.75;
  b.ball(0, 0, top, r, leaves, 0.85);
  for (let i = 0; i < 5; i++) {
    const a = (72 * i + 20) * Math.PI / 180;
    b.ball(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, top - r * (i % 2 ? 0.3 : 0.12), r * 0.6,
      i % 2 ? b.M.get('leaves_light') : leaves, 0.85, 2);
  }
};

/** `shape`: clump (default), ball, grass (an ornamental grass tuft) or column (a slim evergreen). A clump's
 *  `greens` [big ball, small balls in turn] paint it in several greens; `seed` varies it. */
const bush: Shape = (b, it) => {
  const r = num(it.r, 0.5);
  const shape = (it.shape as string | undefined) ?? 'clump';
  if (shape === 'grass') {
    grass(b, it, r);
    return;
  }
  if (shape === 'column') {
    const m = mat(b, it, 'conifer'), h = num(it.h, r * 4);
    b.ball(0, 0, h * 0.42, r, m, h * 0.5 / r, 2);
    b.ball(0, 0, h * 0.7, r * 0.75, m, h * 0.36 / r, 2);
    return;
  }
  const m = mat(b, it, 'hedge');
  if (shape === 'ball') { b.ball(0, 0, r * 0.7, r, m, 0.8); return; }
  const rnd = rng(it), alt = get(b, it, 'alt', 'leaves_light');
  // greens: [the big ball's, then the small ones' in turn] (the clump in several greens), instead of material and alt
  const greens = Array.isArray(it.greens) && it.greens.length ? (it.greens as unknown[]).map((g) => b.M.get(String(g))) : null;
  b.ball(0, 0, r * 0.68, r, greens ? greens[0] : m, 0.82, 2);
  for (let i = 0; i < 3; i++) {
    const a = (120 * i + rnd.uniform(0, 60)) * Math.PI / 180;
    const rr = r * rnd.uniform(0.55, 0.72);
    const g = greens ? greens[greens.length > 1 ? 1 + (i % (greens.length - 1)) : 0] : i === 1 ? alt : m;
    b.ball(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, rr * 0.7, rr, g, 0.85, 2);
  }
};

/** An ornamental grass tuft: thin four-sided cones fanning out from the root. Blender's builder bent
 *  each new blade's vertices by their place in the mesh's vertex list, which (as bmesh reuses the
 *  slots of merged vertices) also bent some earlier blades' tips again; this follows the same slots,
 *  so a tuft comes out as it did there. */
function grass(b: B, it: Item, r: number): void {
  const m = mat(b, it, 'grass_tall'), rnd = rng(it);
  const n = Math.trunc(num(it.blades, 14));
  const pool: (V3 | null)[] = [], free: number[] = [];
  const blades: V3[][] = [];
  const alloc = (v: V3): number => {
    const s = free.length ? free.pop()! : pool.push(null) - 1;
    pool[s] = v;
    return s;
  };
  const base = r * 0.11;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n + rnd.uniform(-0.2, 0.2);
    const lean = rnd.uniform(0.25, 0.6) * r, h = r * rnd.uniform(1.6, 2.2);
    const n0 = pool.filter((v) => v).length;
    // bmesh's create_cone: tops and bottoms in this order, the tops then merged into the last one
    const bot: V3[] = [[0, base, 0], [base, 0, 0], [0, -base, 0], [-base, 0, 0]];
    const slot: Record<string, number> = {};
    for (const k of ['t0', 'b0', 'b1', 't1', 'b2', 't2', 'b3', 't3']) slot[k] = alloc(k[0] === 'b' ? bot[Number(k[1])] : [0, 0, h]);
    for (const k of ['t0', 't1', 't2']) { pool[slot[k]] = null; free.push(slot[k]); }
    const live = pool.filter((v): v is V3 => v !== null);
    for (const v of live.slice(n0)) {
      const t = Math.max(0, v[2]) / h;
      v[0] += Math.cos(a) * lean * t * t;
      v[1] += Math.sin(a) * lean * t * t;
    }
    blades.push([pool[slot.b0]!, pool[slot.b1]!, pool[slot.b2]!, pool[slot.b3]!, pool[slot.t3]!]);
  }
  for (const v of blades) b.poly(v, [[3, 2, 1, 0], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]], m);
}

/** A clipped hedge; leafy bumps on the top unless `leafy: false`. */
const hedge: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 4.0, 0.6, 1.2);
  const h = h0!, m = mat(b, it, 'hedge');
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h, m);
  if (!(it.leafy ?? true)) return;
  const rnd = rng(it);
  const longX = w >= d;
  const [L, D] = longX ? [w, d] : [d, w];
  const n = Math.max(2, Math.trunc(L / 0.45));
  for (let i = 0; i < n; i++) {
    const u = -L / 2 + (i + 0.5) * L / n + rnd.uniform(-0.08, 0.08);
    const r = D * 0.44 * rnd.uniform(0.9, 1.05);
    const [x, y] = longX ? [u, 0] : [0, u];
    b.ball(x, y, h - r * 0.72, r, m, 0.75, 2);
  }
};

/** A pergola, carport or porch roof: `h` (underside of the beams), `roof`: slats, solid or glass,
 *  `open`: a side against the house (no posts there). */
const pergola: Shape = (b, it) => {
  const [w, d] = sz(it, 3.0, 3.0);
  const h = num(it.h, 2.4), m = mat(b, it, 'timber');
  const side = it.open as string | undefined;
  const p = 0.12;
  const nx = Math.ceil((w - p) / 3.6), ny = Math.ceil((d - p) / 3.6);
  const xs = Array.from({ length: nx + 1 }, (_, i) => -w / 2 + p / 2 + i * (w - p) / Math.max(1, nx));
  const ys = Array.from({ length: ny + 1 }, (_, i) => -d / 2 + p / 2 + i * (d - p) / Math.max(1, ny));
  for (const x of xs) for (const y of ys) {
    const edge: Record<string, boolean> = { n: y === ys[ys.length - 1], s: y === ys[0], e: x === xs[xs.length - 1], w: x === xs[0] };
    if (!(x === xs[0] || x === xs[xs.length - 1] || y === ys[0] || y === ys[ys.length - 1])) continue;
    if (side && edge[side]) continue;
    b.box(x - p / 2, y - p / 2, x + p / 2, y + p / 2, 0, h, m);
  }
  const bh = 0.2;
  for (const y of [ys[0], ys[ys.length - 1]]) b.box(-w / 2, y - 0.04, w / 2, y + 0.04, h, h + bh, m);
  for (const x of [xs[0], xs[xs.length - 1]]) b.box(x - 0.04, -d / 2, x + 0.04, d / 2, h, h + bh, m);
  const roof = (it.roof as string | undefined) ?? 'slats';
  if (roof === 'slats') {
    const n = Math.max(2, Math.trunc(w / 0.3));
    for (let i = 0; i <= n; i++) {
      const x = -w / 2 + 0.06 + i * (w - 0.12) / n;
      b.box(x - 0.025, -d / 2 - 0.1, x + 0.025, d / 2 + 0.1, h + bh, h + bh + 0.14, m);
    }
  } else if (roof === 'glass') {
    for (const x of xs) b.box(x - 0.04, -d / 2, x + 0.04, d / 2, h + bh, h + bh + 0.12, m);
    b.box(-w / 2 - 0.05, -d / 2 - 0.05, w / 2 + 0.05, d / 2 + 0.05, h + bh + 0.12, h + bh + 0.14, b.M.get('glass'));
  } else {
    b.box(-w / 2 - 0.08, -d / 2 - 0.08, w / 2 + 0.08, d / 2 + 0.08, h + bh, h + bh + 0.16, get(b, it, 'cover', 'roof_metal'));
    b.box(-w / 2 - 0.1, -d / 2 - 0.1, w / 2 + 0.1, d / 2 + 0.1, h + bh + 0.04, h + bh + 0.2, m);
  }
};

/** A flat area (path, drive, terrace): `rect`, or size round `at`; `h` its thickness. */
const paving: Shape = (b, it) => {
  const [w, d] = sz(it, 2.0, 2.0);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, num(it.h, 0.03), mat(b, it, 'pavers'));
};

const fence: Shape = (b, it) => {
  const [w, , h] = sz(it, 4.0, 0.05, 1.1);
  b.box(-w / 2, -0.03, w / 2, 0.03, 0, h!, mat(b, it, 'fence'));
};

/** A pond: an oval of water, with a rim of stones unless `rim: false`. */
const water: Shape = (b, it) => {
  const [w, d] = sz(it, 2.0, 1.4);
  const pond = new Mesh();
  pond.cyl(0, 0, 1, 0, 0.02, mat(b, it, 'pond'), 32);
  b.mesh.add(pond, [0, 0, 0], 0, [w / 2, d / 2, 1]);
  if (it.rim ?? true) {
    const rnd = rng(it);
    const n = Math.trunc(Math.PI * (w + d) / 2 / 0.32);
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * i / n, s = rnd.uniform(0.13, 0.2);
      b.ball(Math.cos(a) * (w / 2 + 0.05), Math.sin(a) * (d / 2 + 0.05), 0.02, s, b.M.get('stone'), 0.5, 1);
    }
  }
};

/** A bed of soil (or `material`) with flowers in `colors` and a few shrubs. */
const flowerbed: Shape = (b, it) => {
  const [w, d] = sz(it, 2.0, 0.8);
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, 0.06, mat(b, it, 'soil'));
  const rnd = rng(it);
  const colors = ((it.colors as string[] | undefined) ?? ['#e2577a', '#f2c14e', '#f7f4ee', '#9b6fc4']).map((c) => b.M.get(c));
  const green = [b.M.get('plant'), b.M.get('plant_light')];
  const n = Math.trunc(w * d * num(it.density, 7));
  for (let i = 0; i < n; i++) {
    const x = rnd.uniform(-w / 2 + 0.12, w / 2 - 0.12), y = rnd.uniform(-d / 2 + 0.12, d / 2 - 0.12);
    const s = rnd.uniform(0.09, 0.16);
    b.ball(x, y, 0.06 + s * 0.8, s, rnd.choice(green), 0.9, 1);
    const fx = x + rnd.uniform(-0.03, 0.03), fy = y + rnd.uniform(-0.03, 0.03);
    b.ball(fx, fy, 0.06 + s * 1.55, s * 0.45, rnd.choice(colors), 0.7, 1);
  }
};

/** A raised bed of boards with soil and rows of plants. */
const planter: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 1.8, 0.8, 0.4);
  const h = h0!, m = mat(b, it, 'decking'), t = 0.04;
  b.box(-w / 2, -d / 2, w / 2, -d / 2 + t, 0, h, m);
  b.box(-w / 2, d / 2 - t, w / 2, d / 2, 0, h, m);
  b.box(-w / 2, -d / 2, -w / 2 + t, d / 2, 0, h, m);
  b.box(w / 2 - t, -d / 2, w / 2, d / 2, 0, h, m);
  b.box(-w / 2 + t, -d / 2 + t, w / 2 - t, d / 2 - t, 0, h - 0.04, b.M.get('soil'));
  const rnd = rng(it);
  const rows = Math.max(1, Math.trunc(d / 0.3));
  for (let r = 0; r < rows; r++) {
    const y = -d / 2 + (r + 0.5) * d / rows;
    let x = -w / 2 + 0.15;
    while (x < w / 2 - 0.1) {
      const s = rnd.uniform(0.07, 0.12);
      b.ball(x, y, h - 0.04 + s * 0.7, s, b.M.get(r % 2 ? 'plant' : 'plant_light'), 0.8, 1);
      x += 0.22;
    }
  }
};

/** A garden parasol on a base; `material` is the canopy. */
const parasol: Shape = (b, it) => {
  const r = num(it.r, 1.3);
  b.cyl(0, 0, 0.25, 0, 0.08, b.M.get('grey'));
  b.cyl(0, 0, 0.022, 0.08, 2.45, b.M.get('white'), 0, 10);
  const n = 8, top = 2.45, edge = 2.0, t = 0.025;
  const ring = (k: number, z: number): V3[] => Array.from({ length: n }, (_, i) => [k * Math.cos(2 * Math.PI * i / n), k * Math.sin(2 * Math.PI * i / n), z] as V3);
  const up: V3[] = [[0, 0, top], ...ring(0.5 * r, top - 0.19), ...ring(r, edge)];
  const vs: V3[] = [...up, ...up.map(([x, y, z]) => [x, y, z - t] as V3)];
  const m0 = 1, m1 = 1 + n, lo = 1 + 2 * n;
  const faces: number[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    for (const [o, flip] of [[0, false], [lo, true]] as [number, boolean][]) {
      const tri = [o, o + m0 + i, o + m0 + j], quad = [o + m0 + i, o + m1 + i, o + m1 + j, o + m0 + j];
      faces.push(...(flip ? [tri.reverse(), quad.reverse()] : [tri, quad]));
    }
    faces.push([m1 + i, lo + m1 + i, lo + m1 + j, m1 + j]);
  }
  b.poly(vs, faces, mat(b, it, 'fabric_light'));
  b.cyl(0, 0, 0.03, top - 0.01, top + 0.07, b.M.get('white'), 0, 8);
};

const trampoline: Shape = (b, it) => {
  const r = num(it.r, 1.7);
  for (let i = 0; i < 6; i++) {
    const a = 60 * i * Math.PI / 180;
    b.cyl(Math.cos(a) * (r - 0.05), Math.sin(a) * (r - 0.05), 0.03, 0, 0.75, b.M.get('steel'), 0, 8);
  }
  b.cyl(0, 0, r, 0.72, 0.82, mat(b, it, '#3f7cc4'));
  b.cyl(0, 0, r - 0.22, 0.825, 0.835, b.M.get('#2e3134'));
};

const mailbox: Shape = (b, it) => {
  b.box(-0.04, -0.04, 0.04, 0.04, 0, 1.0, b.M.get('trunk'));
  b.box(-0.17, -0.22, 0.17, 0.22, 1.0, 1.2, mat(b, it, '#2f5f8f'));
  b.hcyl(0, 0, 1.2, 0.17, 0.44, mat(b, it, '#2f5f8f'), 'y');
};

/** A garden shed: board walls, a door on the front (+y), a gable roof with the ridge along its width. */
const shed: Shape = (b, it) => {
  const [w, d, h0] = sz(it, 2.6, 2.0, 2.1);
  const h = h0!, m = mat(b, it, 'boards'), roof = get(b, it, 'roof', 'roof_tiles'), white = b.M.get('white');
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, h, m);
  b.box(-w / 2 - 0.05, -d / 2 - 0.05, w / 2 + 0.05, d / 2 + 0.05, 0, 0.12, b.M.get('plinth'));
  b.box(-0.45, d / 2, 0.45, d / 2 + 0.03, 0.05, 1.9, get(b, it, 'door', 'white'));
  b.box(-0.5, d / 2, 0.5, d / 2 + 0.02, 1.9, 1.98, white);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.box(sx * w / 2 - 0.05, sy * d / 2 - 0.05, sx * w / 2 + 0.05, sy * d / 2 + 0.05, 0, h, white);
  if (w > 1.8) {
    b.box(w / 2 - 0.85, d / 2, w / 2 - 0.25, d / 2 + 0.02, 1.0, 1.6, white);
    b.box(w / 2 - 0.8, d / 2 + 0.02, w / 2 - 0.3, d / 2 + 0.03, 1.05, 1.55, b.M.get('glass'));
  }
  const o = 0.25, rh = d * 0.32;
  b.prism([[-d / 2, h], [d / 2, h], [0, h + rh]], -w / 2, w / 2, m, 'x');
  const slope = Math.atan2(rh, d / 2), t = 0.06;
  for (const s of [-1, 1]) {
    const pts: V2[] = [[s * (d / 2 + o), h - o * Math.tan(slope)], [0, h + rh], [0, h + rh + t / Math.cos(slope)],
      [s * (d / 2 + o), h - o * Math.tan(slope) + t / Math.cos(slope)]];
    b.prism(pts, -w / 2 - o, w / 2 + o, roof, 'x');
  }
};

/** Stepping stones along `points` (house coordinates; the item has no `at`). */
const stones: Shape = (b, it) => {
  const rnd = rng(it), m = mat(b, it, 'stone');
  for (const [x, y] of (it.points ?? []) as number[][]) {
    const r = rnd.uniform(0.22, 0.3);
    b.cyl(Number(x), Number(y), r, 0, 0.04, m, 0.015, 10);
  }
};

/** A garden post light (a decoration: a lamp with an entity is a `bollard` or `lantern` under lamps). */
const lamppost: Shape = (b, it) => {
  const h = num(it.h, 0.8);
  b.cyl(0, 0, 0.05, 0, h, b.M.get('black'), 0, 12);
  b.cyl(0, 0, 0.09, h, h + 0.18, b.M.get('#fff3d6'), 0, 12);
  b.cone(0, 0, 0.12, 0.02, h + 0.18, h + 0.26, b.M.get('black'), 12);
};

export const TYPES: Record<string, Shape> = {
  box, cylinder, parts, sofa, armchair, bed, table, round_table, chair, desk, wardrobe, bookcase, sideboard, kitchen, island,
  fridge, washer, toilet, washbasin, bathtub, shower, tv, speaker, radiator, plant, rug, piano, car, tree, bush, hedge, paving,
  fence, water, flowerbed, planter, parasol, trampoline, mailbox, shed, stones, lamppost, pergola,
};

/** Garden types: the viewer treats them as the garden wherever they stand. */
export const GROUND_TYPES = new Set(['tree', 'bush', 'hedge', 'paving', 'fence', 'water', 'car', 'flowerbed', 'planter', 'parasol',
  'trampoline', 'mailbox', 'shed', 'stones', 'lamppost', 'pergola']);
