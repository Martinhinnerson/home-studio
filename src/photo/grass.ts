// Grass that stands up (#829): squares of real blades laid over the ground near the camera, each blade a few triangles.
// A few squares are made once and placed many times, so thousands of square metres cost little. Farther away the blades are
// fewer and wider, and beyond that the ground's own picture is enough. Also leaves on hedges and bushes. Pure; house metres.
import type { V3 } from '../geom/mesh.ts';
import type { TriMesh } from './foliage.ts';
import { random } from './image.ts';

/** What grows: a mown lawn, or grass left to itself with dry straws among the green. */
export type Growth = 'lawn' | 'wild';
/** What covers one kind of ground: `mesh` makes a square of it, `tall` how high it stands at a place. */
export interface Cover { mesh: (size: number, wider: number, seed: number) => Painted; tall: (x: number, y: number) => number }
export interface Eye { position: V3; target: V3; fov: number; aspect: number }
interface Kind { /** blades per m² up close */ blades: number; low: number; high: number; width: number; /** share of dry blades */ dry: number; /** how much blades stand together in tufts */ tufts: number }
const KINDS: Record<Growth, Kind> = {
  lawn: { blades: 9000, low: 0.025, high: 0.055, width: 0.0032, dry: 0.08, tufts: 0.15 },
  wild: { blades: 4200, low: 0.05, high: 0.19, width: 0.0034, dry: 0.27, tufts: 0.75 },
};
/** Rings round the camera: up to `to` metres, blades `wider` times as wide and as many fewer, in squares of at most `size`. */
export const RINGS = [{ to: 14, wider: 1, size: 0.5 }, { to: 32, wider: 2.2, size: 1 }, { to: 75, wider: 5, size: 2 }] as const;
const SMALLEST = 0.125, VARIANTS = 4;
const STRAW: V3 = [0.36, 0.27, 0.12];

export type Painted = TriMesh & { paint: Float32Array };

/** A square of blades, its middle at 0 and y up. `thick` 0..1: how much of the full number of blades stands there. */
export function sward(growth: Growth, size: number, wider: number, color: V3, thick: number, seed: number): Painted {
  const k = KINDS[growth], rnd = random(seed), n = Math.max(3, Math.round(k.blades * size * size * thick / wider ** 1.5));
  const pos = new Float32Array(n * 15), nrm = new Float32Array(n * 15), paint = new Float32Array(n * 15), uv = new Float32Array(n * 10), idx = new Uint32Array(n * 9);
  // tufts keep their size in metres, whatever the size of the square
  const tufts = Array.from({ length: Math.max(1, Math.round(26 * size * size)) }, () => ({ x: (rnd() - 0.5) * size, z: (rnd() - 0.5) * size, r: 0.03 + 0.07 * rnd(), tall: 0.75 + 0.7 * rnd(), dry: rnd() }));
  for (let i = 0; i < n; i++) {
    const tuft = rnd() < k.tufts ? tufts[Math.floor(rnd() * tufts.length)]! : null, a = rnd() * 2 * Math.PI, far = tuft ? tuft.r * Math.sqrt(rnd()) : 0;
    const x = tuft ? tuft.x + Math.cos(a) * far : (rnd() - 0.5) * size, z = tuft ? tuft.z + Math.sin(a) * far : (rnd() - 0.5) * size;
    const h = (k.low + (k.high - k.low) * rnd() ** 1.6) * (tuft ? tuft.tall : 0.7), to = tuft ? a + (rnd() - 0.5) * 2 : rnd() * 2 * Math.PI, lean = h * (0.15 + 0.75 * rnd()), w = k.width * wider * (0.7 + 0.6 * rnd()) / 2;
    const face = to + Math.PI / 2 + (rnd() - 0.5) * 1.2, sx = Math.cos(face) * w, sz = Math.sin(face) * w, lx = Math.cos(to) * lean, lz = Math.sin(to) * lean, tip = Math.sqrt(Math.max(0.1, 1 - (lean / h) ** 2 * 0.6)) * h;
    pos.set([x - sx, -0.012, z - sz, x + sx, -0.012, z + sz, x + lx * 0.32 - sx * 0.85, tip * 0.6, z + lz * 0.32 - sz * 0.85, x + lx * 0.32 + sx * 0.85, tip * 0.6, z + lz * 0.32 + sz * 0.85, x + lx, tip, z + lz], i * 15);
    const up = 1.1, nx = Math.cos(to), nz = Math.sin(to), l = Math.hypot(nx, up, nz);
    const dry = rnd() < (tuft ? k.dry * (0.4 + 1.2 * tuft.dry) : k.dry), light = 0.7 + 0.6 * rnd(), yellow = 0.85 + 0.4 * rnd();
    const c: V3 = dry ? [STRAW[0] * light, STRAW[1] * light, STRAW[2] * light] : [color[0] * light * yellow, color[1] * light, color[2] * light * 0.85];
    for (let v = 0; v < 5; v++) {
      nrm.set([nx / l, up / l, nz / l], i * 15 + v * 3);
      const shade = v < 2 ? 0.45 : v < 4 ? 0.9 : 1.1;      // darker down among the others
      for (let q = 0; q < 3; q++) paint[i * 15 + v * 3 + q] = Math.min(1, c[q]! * shade);
    }
    idx.set([0, 1, 2, 1, 3, 2, 2, 3, 4].map((v) => v + i * 5), i * 9);
  }
  return { pos, nrm, uv, idx, paint };
}

/** Which way is seen: true for what may be in the picture, with some room, and for all that is close by. */
export function inSight(eye: Eye): (x: number, y: number, room: number) => boolean {
  const dx = eye.target[0] - eye.position[0], dy = eye.target[1] - eye.position[1], l = Math.hypot(dx, dy) || 1, dz = eye.target[2] - eye.position[2];
  const down = Math.abs(Math.atan2(dz, l)), up = eye.fov * Math.PI / 360;
  // looking steeply down, the sides reach round behind: then everything near counts
  const half = down + up > 1.2 ? Math.PI : Math.min(Math.PI, Math.atan(Math.tan(up) * eye.aspect / Math.cos(Math.min(1.2, down + up))) + 0.06), c = Math.cos(half);
  return (x, y, room) => { const a = x - eye.position[0], b = y - eye.position[1], d = Math.hypot(a, b); return d < room + 3 || (a * dx + b * dy) / l > d * c - room; };
}

/** The top of the ground on a fine grid round the camera: how high, what it is, and where something stands or lies on it. */
export class Ground {
  static readonly CELL = 0.125;
  /** Something stands or lies there. */
  static readonly TAKEN = 255;
  readonly x0: number; readonly y0: number; readonly n: number;
  readonly high: Float32Array; readonly kind: Uint8Array;
  constructor(eye: V3, reach = RINGS[RINGS.length - 1]!.to) {
    const c = 2 * SMALLEST * 8;                            // whole squares of the largest size
    this.x0 = Math.floor((eye[0] - reach) / c) * c; this.y0 = Math.floor((eye[1] - reach) / c) * c;
    this.n = Math.ceil((2 * reach + 2 * c) / Ground.CELL / 16) * 16;
    this.high = new Float32Array(this.n * this.n).fill(-Infinity); this.kind = new Uint8Array(this.n * this.n);
  }
  private each(t: readonly number[], i: number, f: (at: number, z: number) => void): void {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [t[i]!, t[i + 1]!, t[i + 2]!, t[i + 3]!, t[i + 4]!, t[i + 5]!, t[i + 6]!, t[i + 7]!, t[i + 8]!], s = Ground.CELL;
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-9) return;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - this.x0) / s - 0.5)), i1 = Math.min(this.n - 1, Math.floor((Math.max(ax, bx, cx) - this.x0) / s - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - this.y0) / s - 0.5)), j1 = Math.min(this.n - 1, Math.floor((Math.max(ay, by, cy) - this.y0) / s - 0.5));
    for (let j = j0; j <= j1; j++) for (let q = i0; q <= i1; q++) {
      const x = this.x0 + (q + 0.5) * s, y = this.y0 + (j + 0.5) * s, u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) f(j * this.n + q, u * az + v * bz + (1 - u - v) * cz);
    }
  }
  /** A triangle of ground; `kind` 0 for ground where nothing grows. */
  lay(t: readonly number[], i: number, kind: number): void { this.each(t, i, (at, z) => { if (z > this.high[at]!) { this.high[at] = z; this.kind[at] = kind; } }); }
  /** A triangle of anything else: nothing grows where it lies on the ground or stands just above it. After all `lay`. */
  cover(t: readonly number[], i: number, from = -0.03): void { this.each(t, i, (at, z) => { const h = z - this.high[at]!; if (h > from && h < 0.8) this.kind[at] = Ground.TAKEN; }); }
  /** What kind of ground a place is; undefined: out of reach. */
  at(x: number, y: number): number | undefined { const i = Math.floor((x - this.x0) / Ground.CELL), j = Math.floor((y - this.y0) / Ground.CELL); return i >= 0 && j >= 0 && i < this.n && j < this.n && this.high[j * this.n + i]! > -Infinity ? this.kind[j * this.n + i] : undefined; }
  /** Another kind takes over the free places where `where` says so. After all `cover`. */
  sow(kind: number, where: (x: number, y: number, was: number) => boolean): void { for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) { const at = j * this.n + i, was = this.kind[at]!; if (was !== Ground.TAKEN && this.high[at]! > -Infinity && where(this.x0 + (i + 0.5) * Ground.CELL, this.y0 + (j + 0.5) * Ground.CELL, was)) this.kind[at] = kind; } }

  /** Squares that hold one kind of ground each, following its slope: [kind, ring, size, middle x, y, z, slope in x, slope in y]. */
  squares(eye: Eye, put: (kind: number, ring: number, size: number, x: number, y: number, z: number, sx: number, sy: number) => void): void {
    const seen = inSight(eye), S = Ground.CELL, top = RINGS[RINGS.length - 1]!.size, step = Math.round(top / S);
    const visit = (i: number, j: number, w: number): void => {
      const size = w * S, x = this.x0 + (i + w / 2) * S, y = this.y0 + (j + w / 2) * S, d = Math.hypot(x - eye.position[0], y - eye.position[1]);
      if (!seen(x, y, size)) return;
      const ring = RINGS.findIndex((r) => d <= r.to); if (ring < 0) return;
      let whole = size <= RINGS[ring]!.size;
      const kind = this.kind[j * this.n + i]!, at = (a: number, b: number) => this.high[(j + b) * this.n + i + a]!;
      if (whole) for (let b = 0; b < w && whole; b++) for (let a = 0; a < w; a++) if (this.kind[(j + b) * this.n + i + a] !== kind) { whole = false; break; }
      if (whole) {
        if (!kind || kind === Ground.TAKEN) return;
        if (w === 1) { put(kind, ring, size, x, y, at(0, 0), 0, 0); return; }
        const m = w - 1, [p, q, r, s] = [at(0, 0), at(m, 0), at(0, m), at(m, m)], run = m * S, sx = (q + s - p - r) / 2 / run, sy = (r + s - p - q) / 2 / run, z = (p + q + r + s) / 4;
        const off = Math.max(Math.abs(p - (z - (sx + sy) * run / 2)), Math.abs(at(m >> 1, m >> 1) - z));
        if (off < 0.02 + 0.01 * ring) { put(kind, ring, size, x, y, z, sx, sy); return; }
      }
      if (w === 1) return;
      const h = w >> 1; visit(i, j, h); visit(i + h, j, h); visit(i, j + h, h); visit(i + h, j + h, h);
    };
    for (let j = 0; j + step <= this.n; j += step) for (let i = 0; i + step <= this.n; i += step) visit(i, j, step);
  }
}

/** Soft, irregular noise in about -1..1, never repeating within a plot. */
export function rough(x: number, y: number): number {
  const cell = (a: number, b: number) => { let h = Math.imul(a, 374761393) + Math.imul(b, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1; };
  const at = (u: number, v: number) => { const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g); return (cell(i, j) * (1 - s) + cell(i + 1, j) * s) * (1 - t) + (cell(i, j + 1) * (1 - s) + cell(i + 1, j + 1) * s) * t; };
  return 0.55 * at(x * 0.35, y * 0.35) + 0.3 * at(x * 0.9 + 7, y * 0.9) + 0.15 * at(x * 2.3, y * 2.3 + 3);
}
/** How far bare rock stands above the ground in a wild place, in metres; below 0: it is under the ground. Steep places are
 *  bare first, level ones never. `slope`: metres up per metre along. */
export function rockAt(x: number, y: number, slope: number): number {
  if (slope < 0.06) return -1;
  const swell = rough(x, y) * 0.9 + (Math.min(0.6, slope) - 0.3) * 1.5 - 0.06;
  return 0.4 * swell + 0.05 * rough(x * 3 + 5, y * 3) + 0.02 * rough(x * 9, y * 9 + 5);
}
const steep = (nz: number) => Math.sqrt(Math.max(0, 1 - nz * nz)) / Math.max(0.05, Math.abs(nz));
/** The rock that comes out of this ground, uneven, its edges down in the earth: triangles in house metres. By open water at `level` it is
 *  bare everywhere, so that it goes on down the bank and under the water. */
export function outcrops(t: { pos: readonly number[]; nrm: readonly number[] }, level = -Infinity): { pos: number[]; nrm: number[] } {
  const pos: number[] = [], nrm: number[] = [], e = 0.04;
  for (let i = 0; i + 8 < t.pos.length; i += 9) {
    const h = [0, 3, 6].map((k) => { const v = rockAt(t.pos[i + k]!, t.pos[i + k + 1]!, steep(t.nrm[i + k + 2]!)), bare = Math.max(0, Math.min(1, 1.6 - (t.pos[i + k + 2]! - level) / 0.6)); return bare ? v + (Math.max(0.05, Math.min(0.12, v)) - v) * bare : v; });
    if (Math.max(...h) < -0.02) continue;
    for (let k = 0; k < 3; k++) {
      const q = i + k * 3, x = t.pos[q]!, y = t.pos[q + 1]!, s = steep(t.nrm[q + 2]!), up = Math.max(-0.3, h[k]!);
      const own = rockAt(x, y, s), a = t.nrm[q]! - (rockAt(x + e, y, s) - own) / e, b = t.nrm[q + 1]! - (rockAt(x, y + e, s) - own) / e, c = t.nrm[q + 2]!, l = Math.hypot(a, b, c);
      pos.push(x, y, t.pos[q + 2]! + up); nrm.push(a / l, b / l, c / l);
    }
  }
  return { pos, nrm };
}

export interface Grown { mesh: Painted; at: number[][]; /** heather and the like, which does not shine as grass does */ dull: boolean }
/** All squares in the picture. `kinds[k - 1]` says what kind number k of the ground is, and its colour. */
export function grow(ground: Ground, eye: Eye, kinds: readonly ({ growth: Growth; color: V3 } | Cover)[]): Grown[] {
  const made = new Map<string, Grown>(), rnd = random(829);
  ground.squares(eye, (kind, ring, size, x, y, z, sx, sy) => {
    const k = kinds[kind - 1]!, r = rough(x + 40, y), v = Math.floor(rnd() * VARIANTS), own = 'mesh' in k ? k : null, thick = !own && (k as { growth: Growth }).growth === 'wild' ? (r < -0.25 ? 0.35 : r < 0.15 ? 0.7 : 1) : 1;
    const key = `${kind}|${ring}|${size}|${v}|${thick}`;
    let g = made.get(key);
    if (!g) made.set(key, g = { mesh: 'mesh' in k ? k.mesh(size, RINGS[ring]!.wider, 1 + v * 97 + ring * 7 + Math.round(size * 1000)) : sward(k.growth, size, RINGS[ring]!.wider, k.color, thick, 1 + v * 97 + ring * 7 + Math.round(size * 1000)), at: [], dull: !!own });
    // turned by quarters; upright, and slid up along the slope. House x, y, z are glTF x, -z, y.
    const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][Math.floor(rnd() * 4)]!, tall = own ? own.tall(x, y) * (0.92 + 0.16 * rnd()) : 0.85 + 0.3 * rnd() + 0.25 * Math.max(0, r);
    const col = (a: number, b: number): [number, number, number, number] => [a, a * sx - b * sy, b, 0];
    g.at.push([...col(c!, -s!), 0, tall, 0, 0, ...col(s!, c!), x, z, -y, 1]);
  });
  return [...made.values()];
}

/** A small spray of leaves standing out from a surface, its foot at 0 and y outwards; about `size` across. */
export function spray(size: number, leaves: number, long: number, wide: number, color: V3, seed: number): Painted {
  const rnd = random(seed), pos: number[] = [], nrm: number[] = [], paint: number[] = [], idx: number[] = [];
  for (let i = 0; i < leaves; i++) {
    const a = rnd() * 2 * Math.PI, d = size / 2 * Math.sqrt(rnd()), x = Math.cos(a) * d, z = Math.sin(a) * d, y = -0.02 + size * 0.28 * rnd();
    const to = rnd() * 2 * Math.PI, up = rnd() * 1.3 - 0.2, l = long * (0.7 + 0.6 * rnd()), w = wide * (0.7 + 0.6 * rnd()) / 2;
    const u: V3 = [Math.cos(to) * Math.cos(up), Math.sin(up), Math.sin(to) * Math.cos(up)], s: V3 = [-Math.sin(to), 0, Math.cos(to)], n: V3 = [u[1] * s[2], u[2] * s[0] - u[0] * s[2], -u[1] * s[0]];
    const flip = n[1] < 0 ? -1 : 1, b = pos.length / 3, light = 0.6 + 0.7 * rnd(), warm = 0.85 + 0.35 * rnd();
    const p = (along: number, out: number) => pos.push(x + u[0] * l * along + s[0] * w * out, y + u[1] * l * along, z + u[2] * l * along + s[2] * w * out);
    p(0, 0); p(0.45, -1); p(0.45, 1); p(1, 0);
    for (let v = 0; v < 4; v++) { const m = Math.hypot(n[0] * flip, n[1] * flip + 0.4, n[2] * flip); nrm.push(n[0] * flip / m, (n[1] * flip + 0.4) / m, n[2] * flip / m); const deep = Math.min(1, 0.5 + 0.7 * (y + 0.02) / (size * 0.28)); paint.push(Math.min(1, color[0] * light * warm * deep), Math.min(1, color[1] * light * deep), Math.min(1, color[2] * light * deep)); }
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  return { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), uv: new Float32Array(pos.length / 3 * 2), idx: Uint32Array.from(idx), paint: Float32Array.from(paint) };
}

/** Places for sprays all over a surface of triangles (house metres), `apart` metres from each other on average, as glTF matrices. */
export function scatter(pos: readonly number[], nrm: readonly number[], apart: number, eye: Eye, reach: number, seed: number, most = 60_000): number[][] {
  const rnd = random(seed), out: number[][] = [], seen = inSight(eye);
  for (let i = 0; i + 8 < pos.length && out.length < most; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => [pos[i + k]!, pos[i + k + 1]!, pos[i + k + 2]!] as V3) as [V3, V3, V3];
    const d = Math.hypot(a[0] - eye.position[0], a[1] - eye.position[1]); if (d > reach || !seen(a[0], a[1], 1)) continue;
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], area = Math.hypot(e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!) / 2;
    const want = area / (apart * apart), n = Math.floor(want) + (rnd() < want % 1 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const p = [0, 1, 2].map((q) => a[q]! + e[q]! * u + f[q]! * v) as V3, m = [0, 1, 2].map((q) => nrm[i + q]!), N = [m[0]!, m[2]!, -m[1]!], l = Math.hypot(...N) || 1;
      const y = N.map((q) => q / l) as V3, turn = rnd() * 2 * Math.PI, s = 0.75 + 0.5 * rnd();
      // any two directions along the surface, turned at random
      const h: V3 = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], x0: V3 = [h[1] * y[2] - h[2] * y[1], h[2] * y[0] - h[0] * y[2], h[0] * y[1] - h[1] * y[0]], r = Math.hypot(...x0), x1 = x0.map((q) => q / r) as V3;
      const z1: V3 = [x1[1] * y[2] - x1[2] * y[1], x1[2] * y[0] - x1[0] * y[2], x1[0] * y[1] - x1[1] * y[0]], C = Math.cos(turn) * s, S = Math.sin(turn) * s;
      const X = x1.map((q, w) => q * C + z1[w]! * S), Z = x1.map((q, w) => -q * S + z1[w]! * C);
      out.push([X[0]!, X[1]!, X[2]!, 0, y[0] * s, y[1] * s, y[2] * s, 0, Z[0]!, Z[1]!, Z[2]!, 0, p[0], p[2], -p[1], 1]);
    }
  }
  return out;
}
