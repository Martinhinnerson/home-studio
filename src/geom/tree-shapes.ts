// Garden trees that look grown rather than turned (#745): a spruce of soft, ragged, drooping tiers; a pine with a
// high, flat crown on a long bare trunk; a birch with a white stem and an airy crown of small clumps; a round
// (deciduous) tree of lumpy clumps. Each tree differs from the next in height, width, lean, the turn of its
// crown and the lumps of its clumps, deterministically from where it stands (and `seed`), so the same file
// always draws the same forest. A measured tree (`source`) keeps its height and width within a few per cent.
// Low in triangles: a spruce about 170, a pine or birch about 600, a round tree about 2300 (as many as the old one).

import type { Material } from './materials.ts';
import type { V3 } from './mesh.ts';
import type { Item } from '../core/spec.ts';
import { PyRandom } from './furniture-rng.ts';
import { icosphere, type B } from './furniture-shapes.ts';

const num = (v: unknown, d: number): number => (v === undefined || v === null || !Number.isFinite(Number(v)) ? d : Number(v));
const TAU = Math.PI * 2;

/** The tree's own randomness: from where it stands (and `seed`), as rng() in furniture-shapes but its own stream. */
function treeRng(it: Item): PyRandom {
  const at = (it.at ?? [0, 0]) as number[];
  return new PyRandom((Math.trunc(Number(at[0]) * 1000 + Number(at[1]) * 7919) ^ 0x745) + Math.trunc(num(it.seed, 0)));
}

/** Draws into `b` through a turn about z and a lean (a shear towards `dir`, `lean` metres per metre up). */
class Grower {
  private c: number; private s: number; private lx: number; private ly: number;
  constructor(private b: B, spin: number, lean: number, dir: number) {
    this.c = Math.cos(spin); this.s = Math.sin(spin);
    this.lx = Math.cos(dir) * lean; this.ly = Math.sin(dir) * lean;
  }
  private p(v: V3): V3 {
    const x = v[0] * this.c - v[1] * this.s, y = v[0] * this.s + v[1] * this.c;
    return [x + this.lx * v[2], y + this.ly * v[2], v[2]];
  }
  private n(v: V3): V3 {
    const x = v[0] * this.c - v[1] * this.s, y = v[0] * this.s + v[1] * this.c;
    const l = Math.hypot(x, y, v[2]) || 1;
    return [x / l, y / l, v[2] / l];
  }
  tri(a: V3, b: V3, c: V3, m: Material, na: V3, nb: V3, nc: V3): void {
    this.b.mesh.tri(this.p(a), this.p(b), this.p(c), m, [this.n(na), this.n(nb), this.n(nc)]);
  }
  /** A tapering stem from (x0, y0, z0) to (x1, y1, z1), radius r0 to r1, `seg` sides, smooth. */
  stem(a: V3, b: V3, r0: number, r1: number, m: Material, seg = 7): void {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1;
    const w: V3 = [d[0] / l, d[1] / l, d[2] / l];
    const u0: V3 = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = norm(cross(w, u0)), v = cross(w, u);
    const ring = (o: V3, r: number, k: number): [V3, V3] => {
      const t = (k / seg) * TAU, cx = Math.cos(t), sx = Math.sin(t);
      const n: V3 = [u[0] * cx + v[0] * sx, u[1] * cx + v[1] * sx, u[2] * cx + v[2] * sx];
      return [[o[0] + n[0] * r, o[1] + n[1] * r, o[2] + n[2] * r], n];
    };
    for (let k = 0; k < seg; k++) {
      const [p0, n0] = ring(a, r0, k), [p1, n1] = ring(a, r0, k + 1), [q0] = ring(b, r1, k), [q1] = ring(b, r1, k + 1);
      this.tri(p0, p1, q1, m, n0, n1, n1);
      this.tri(p0, q1, q0, m, n0, n1, n0);
    }
  }
  /** A lumpy clump: a coarse icosphere, each vertex pushed in or out by up to `lump`, squashed by `squash`. */
  clump(c: V3, r: number, m: Material, rnd: PyRandom, lump = 0.2, squash = 1, sub = 2): void {
    const { verts, faces } = icosphere(sub);
    const k = verts.map(() => 1 + rnd.uniform(-lump, lump));
    const P = verts.map((v, i) => [c[0] + v[0] * r * k[i], c[1] + v[1] * r * k[i], c[2] + v[2] * r * k[i] * squash] as V3);
    // normals: the sphere's, tilted by the lumps (the average of the faces round each vertex)
    const N = verts.map(() => [0, 0, 0] as V3);
    for (const f of faces) {
      const fn = cross(sub3(P[f[1]], P[f[0]]), sub3(P[f[2]], P[f[0]]));
      for (const i of f) { N[i][0] += fn[0]; N[i][1] += fn[1]; N[i][2] += fn[2]; }
    }
    const NN = N.map((n, i) => { const s = norm(n), v = verts[i]; return norm([s[0] + v[0], s[1] + v[1], s[2] + v[2] / (squash || 1)]); });
    for (const f of faces) this.tri(P[f[0]], P[f[1]], P[f[2]], m, NN[f[0]], NN[f[1]], NN[f[2]]);
  }
}

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** `shape`: round (default), conifer (a spruce), pine or birch. `r` the crown's radius, `h` the height (conifer
 *  and pine), `trunk` the bare stem under a round tree's or a birch's crown. */
export function natureTree(b: B, it: Item): void {
  const r = num(it.r, 1.3);
  const shape = (it.shape as string | undefined) ?? 'round';
  const rnd = treeRng(it);
  const k = it.source ? 0.3 : 1;                     // a measured tree: its size as measured
  const hs = 1 + rnd.uniform(-0.12, 0.12) * k, ws = 1 + rnd.uniform(-0.14, 0.14) * k;
  const lean = rnd.uniform(0, shape === 'birch' ? 0.07 : shape === 'conifer' ? 0.025 : 0.045), dir = rnd.uniform(0, TAU);
  const g = new Grower(b, rnd.uniform(0, TAU), lean, dir);
  const own = it.material as string | undefined;
  if (shape === 'conifer') return spruce(b, g, rnd, r * ws, num(it.h, r * 3.6) * hs, b.M.get(own ?? 'conifer'));
  if (shape === 'pine') return pine(b, g, rnd, r * ws, num(it.h, r * 4.2) * hs, b.M.get(own ?? 'pine_needles'));
  if (shape === 'birch') return birch(b, g, rnd, r * ws, num(it.trunk, 1.4) * hs, own);
  return round(b, g, rnd, r * ws, num(it.trunk, 1.4) * hs, own);
}

/** Tiers of drooping, ragged skirts, each a low cone whose rim goes in and out and hangs at its tips. */
function spruce(b: B, g: Grower, rnd: PyRandom, r: number, h: number, m: Material): void {
  g.stem([0, 0, 0], [0, 0, h * 0.8], 0.06 + r * 0.035, 0.02, b.M.get('trunk'), 6);
  const z0 = h * rnd.uniform(0.07, 0.15), n = Math.max(6, Math.min(12, Math.round(h / 1.05))), seg = 9;
  const span = (h - z0) / n;
  for (let i = 0; i < n; i++) {
    const t = i / n, zb = z0 + (h - z0) * t;
    const rb = (r * Math.pow(1 - t, 0.92) * rnd.uniform(0.86, 1.06)) + 0.12;
    const top = i === n - 1 ? h : zb + span * rnd.uniform(1.6, 1.9);
    const apex: V3 = [0, 0, top], turn = rnd.uniform(0, TAU), slope = rb / (top - zb || 1);
    const rim: V3[] = [], rimN: V3[] = [];
    for (let s = 0; s < seg; s++) {
      const a = turn + (s / seg) * TAU, rr = rb * rnd.uniform(0.76, 1.1);
      rim.push([Math.cos(a) * rr, Math.sin(a) * rr, zb - rb * 0.2 * rnd.uniform(0.5, 1.3)]);
      rimN.push(norm([Math.cos(a), Math.sin(a), slope * 0.9]));
    }
    const under: V3 = [0, 0, zb + span * 0.45], up: V3 = [0, 0, 1], down: V3 = [0, 0, -1];
    for (let s = 0; s < seg; s++) {
      const q = (s + 1) % seg;
      g.tri(apex, rim[s], rim[q], m, up, rimN[s], rimN[q]);
      g.tri(under, rim[q], rim[s], m, down, down, down);
    }
  }
}

/** A long bare stem and a high, flattish crown of a few lumpy clumps. As a Scots pine: grey-brown bark at the foot,
 *  orange-brown higher up and on the limbs, blue-green needles (#782). */
function pine(b: B, g: Grower, rnd: PyRandom, r: number, h: number, m: Material): void {
  const foot = b.M.get('pine_bark_grey'), bark = b.M.get('pine_bark'), z1 = h * rnd.uniform(0.55, 0.66), kx = rnd.uniform(-0.25, 0.25) * r, ky = rnd.uniform(-0.25, 0.25) * r;
  const rt = 0.08 + r * 0.05;
  g.stem([0, 0, 0], [kx * 0.5, ky * 0.5, z1 * 0.55], rt, rt * 0.8, foot);
  // up into the top clump, also on a tall, narrow tree
  g.stem([kx * 0.5, ky * 0.5, z1 * 0.55], [kx, ky, Math.max(h * 0.85, h - r * 0.5)], rt * 0.8, rt * 0.3, bark);
  const n = 5 + Math.floor(rnd.uniform(0, 3));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd.uniform(-0.5, 0.5), d = i === 0 ? 0 : rnd.uniform(0.35, 0.75) * r;
    const z = i === 0 ? h - r * 0.45 : z1 + (h - z1) * rnd.uniform(0.25, 0.75);
    const c: V3 = [kx + Math.cos(a) * d, ky + Math.sin(a) * d, z];
    if (i) g.stem([kx * 0.9, ky * 0.9, Math.max(z1, z - (h - z1) * 0.35)], c, rt * 0.35, rt * 0.15, bark, 4);
    g.clump(c, r * (i === 0 ? 0.5 : rnd.uniform(0.3, 0.45)), m, rnd, 0.25, 0.6);
  }
}

/** A white, slightly bending stem and an airy, upright crown of small clumps with sky between them. */
function birch(b: B, g: Grower, rnd: PyRandom, r: number, trunk: number, own: string | undefined): void {
  const bark = b.M.get('birch_bark'), leaves = b.M.get(own ?? 'leaves'), light = b.M.get('leaves_light');
  const top = trunk + r * 2.0, mid = trunk + r * 1.0, bx = rnd.uniform(-0.12, 0.12) * r, by = rnd.uniform(-0.12, 0.12) * r;
  const rt = 0.06 + r * 0.03;
  g.stem([0, 0, 0], [bx, by, trunk + r * 0.5], rt, rt * 0.75, bark);
  g.stem([bx, by, trunk + r * 0.5], [bx * 0.4, by * 0.4, top - r * 0.25], rt * 0.75, rt * 0.25, bark);
  const n = 8 + Math.floor(rnd.uniform(0, 4));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd.uniform(-0.4, 0.4), f = i < 2 ? rnd.uniform(0, 0.3) : rnd.uniform(0.45, 0.85);
    const z = mid + rnd.uniform(-0.75, 0.85) * r * (i < 2 ? 0.6 : 1);
    const taper = 1 - Math.abs(z - mid) / (r * 1.6 || 1);      // no crown (r: 0): no place to divide by
    const c: V3 = [bx * 0.6 + Math.cos(a) * f * r * 0.8 * taper, by * 0.6 + Math.sin(a) * f * r * 0.8 * taper, z];
    if (i % 3 === 0 && f > 0.4) g.stem([bx * 0.6, by * 0.6, z - r * 0.35], c, rt * 0.3, rt * 0.12, bark, 4);
    g.clump(c, r * rnd.uniform(0.3, 0.42), i % 2 ? light : leaves, rnd, 0.28, 1.1, 1 + (i < 3 ? 1 : 0));
  }
}

/** A stem with a few limbs into a crown of lumpy clumps, a big one in the middle. */
function round(b: B, g: Grower, rnd: PyRandom, r: number, trunk: number, own: string | undefined): void {
  const bark = b.M.get('trunk'), leaves = b.M.get(own ?? 'leaves'), light = b.M.get('leaves_light');
  const top = trunk + r * 0.75, rt = 0.09 + r * 0.05;
  g.stem([0, 0, 0], [0, 0, trunk + r * 0.45], rt, rt * 0.7, bark);
  g.clump([0, 0, top + r * 0.1], r * 0.82, leaves, rnd, 0.12, 0.85, 3);
  const n = 5 + Math.floor(rnd.uniform(0, 3));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd.uniform(-0.35, 0.35), d = r * rnd.uniform(0.5, 0.68);
    const c: V3 = [Math.cos(a) * d, Math.sin(a) * d, top + r * rnd.uniform(-0.35, 0.2)];
    if (i % 2 === 0) g.stem([0, 0, trunk * 0.9], [c[0] * 0.6, c[1] * 0.6, c[2] - r * 0.25], rt * 0.45, rt * 0.2, bark, 5);
    g.clump(c, r * rnd.uniform(0.48, 0.64), i % 2 ? light : leaves, rnd, 0.14, 0.85, 3);
  }
}
