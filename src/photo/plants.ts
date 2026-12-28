// Wild plants and pine bark (#841): heather that covers the ground in carpets, shrubs with branches instead of clipped balls,
// and a pine's trunk in bark all the way up. Pure; house metres, meshes with y up.
import type { V3 } from '../geom/mesh.ts';
import { readPng } from '../io/png-read.ts';
import type { TriMesh } from './foliage.ts';
import { rough, type Painted } from './grass.ts';
import { random, writePng } from './image.ts';

/** Thin pointed leaves and twigs, each three triangles, collected into one mesh. */
class Blades {
  pos: number[] = []; nrm: number[] = []; paint: number[] = []; idx: number[] = [];
  add(at: V3, to: V3, wide: number, face: number, color: V3, low: number, high: number, up = 0.8): void {
    const w = wide / 2, sx = Math.cos(face) * w, sz = Math.sin(face) * w, b = this.pos.length / 3, mid = (q: number) => at[q]! + (to[q]! - at[q]!) * 0.5;
    this.pos.push(at[0] - sx * 0.5, at[1], at[2] - sz * 0.5, at[0] + sx * 0.5, at[1], at[2] + sz * 0.5, mid(0) - sx, mid(1), mid(2) - sz, mid(0) + sx, mid(1), mid(2) + sz, to[0], to[1], to[2]);
    const nx = -Math.sin(face), nz = Math.cos(face), l = Math.hypot(nx, up, nz);
    for (let v = 0; v < 5; v++) { const s = v < 2 ? low : v < 4 ? (low + high) / 2 : high; this.nrm.push(nx / l, up / l, nz / l); for (const c of color) this.paint.push(Math.min(1, c * s)); }
    this.idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
  }
  mesh(): Painted { return { pos: Float32Array.from(this.pos), nrm: Float32Array.from(this.nrm), uv: new Float32Array(this.pos.length / 3 * 2), idx: Uint32Array.from(this.idx), paint: Float32Array.from(this.paint) }; }
}

const HEATH = { sprigs: 12500, high: 0.36, green: [0.095, 0.115, 0.03] as V3, brown: [0.17, 0.095, 0.042] as V3 };
/** A square of heather, its middle at 0: upright sprigs, dark inside, green and brown with some tips in the plant's own colour. */
export function heath(size: number, wider: number, color: V3, seed: number): Painted {
  const rnd = random(seed), out = new Blades(), n = Math.max(6, Math.round(HEATH.sprigs * size * size / wider ** 1.5));
  const humps = Array.from({ length: Math.max(1, Math.round(11 * size * size)) }, () => ({ x: (rnd() - 0.5) * size, z: (rnd() - 0.5) * size, r: 0.13 + 0.17 * rnd() }));
  for (let i = 0; i < n; i++) {
    const x = (rnd() - 0.5) * size, z = (rnd() - 0.5) * size; let hump = 0; for (const h of humps) hump = Math.max(hump, 1 - Math.hypot(x - h.x, z - h.z) / h.r);
    const top = HEATH.high * (0.42 + 0.58 * Math.sqrt(hump)) * (0.88 + 0.2 * rnd()), long = 0.03 + 0.035 * rnd(), y = Math.max(-0.01, (top - long) * rnd() ** 0.45), deep = (y + long) / HEATH.high, a = rnd() * 2 * Math.PI, lean = long * (0.2 + 1.1 * rnd());
    const pick = rnd(), light = 0.75 + 0.5 * rnd(), c = (pick < 0.08 && deep > 0.6 ? color.map((v) => v * 0.8) : pick < 0.38 ? HEATH.brown : HEATH.green).map((v) => v * light) as V3;
    out.add([x, y, z], [x + Math.cos(a) * lean, y + long, z + Math.sin(a) * lean], 0.0062 * wider * (0.7 + 0.6 * rnd()), rnd() * Math.PI, c, 0.08 + 0.8 * deep ** 1.8, 0.2 + 1.1 * deep ** 1.3);
  }
  return out.mesh();
}

export interface Heath { at: V3; /** as drawn in the house: the middle of a carpet much wider than this */ radius: number }
/** How far inside a carpet of heather a place is: 0 at its ragged edge, 1 in the middle; below 0: outside. Neighbours run together. */
export function carpet(list: readonly Heath[]): (x: number, y: number) => number {
  const wide = list.map((h) => ({ x: h.at[0], y: h.at[1], r: h.radius * 4.4 }));
  return (x, y) => {
    let sum = 0;
    for (const h of wide) { const d = Math.hypot(x - h.x, y - h.y) / h.r; if (d < 1.4) sum += (1 - d / 1.4) ** 2; }
    return sum ? (sum - 0.09) * 1.5 + 0.38 * rough(x * 1.7 + 11, y * 1.7) + 0.12 * rough(x * 6, y * 6 + 4) : -1;
  };
}

/** A shrub left to itself, 1 high and 1 from its middle to its edge: stems that spread from the ground, leaves along them. */
export function shrub(color: V3, seed: number): Painted {
  const rnd = random(seed), out = new Blades(), bark: V3 = [0.11, 0.075, 0.045];
  const stems = 26 + Math.floor(rnd() * 8);
  for (let s = 0; s < stems; s++) {
    const a = rnd() * 2 * Math.PI, far = 0.2 + 0.85 * Math.sqrt(rnd()), tall = (1.08 - 0.62 * far) * (0.65 + 0.5 * rnd()), foot = 0.25 * rnd();
    const at = (t: number): V3 => { const d = foot + (far - foot) * t ** 0.8; return [Math.cos(a) * d, tall * t * (1.25 - 0.25 * t), Math.sin(a) * d]; };
    for (let k = 0; k < 4; k++) out.add(at(k / 4), at((k + 1) / 4), 0.022 * (1.15 - k / 5), rnd() * Math.PI, bark, 0.8, 1);
    const n = 70 + Math.floor(50 * rnd()), light = 0.75 + 0.5 * rnd();
    for (let k = 0; k < n; k++) {
      const t = 0.22 + 0.8 * rnd() ** 0.75, p = at(Math.min(1.02, t)), loose = 0.05 + 0.13 * (1 - Math.abs(t - 0.6)), q: V3 = [p[0] + (rnd() - 0.5) * 2 * loose, Math.max(0.01, p[1] + (rnd() - 0.5) * 1.6 * loose), p[2] + (rnd() - 0.5) * 2 * loose];
      const to = rnd() * 2 * Math.PI, up = rnd() * 1.2 - 0.35, l = 0.06 + 0.05 * rnd(), warm = 0.8 + 0.5 * rnd(), shade = (0.4 + 0.7 * Math.min(1, Math.hypot(q[0], q[1], q[2]))) * light;
      out.add(q, [q[0] + Math.cos(to) * Math.cos(up) * l, q[1] + Math.sin(up) * l, q[2] + Math.sin(to) * Math.cos(up) * l], l * 0.55, to + Math.PI / 2, [color[0] * warm, color[1], color[2] * 0.9], shade, shade * 1.15, 1.6);
    }
  }
  return out.mesh();
}

/** A tuft of tall grass, 1 high and 1 from its middle to its edge: green below, straw above, the tips bent over. */
export function tuft(seed: number): Painted {
  const rnd = random(seed), out = new Blades();
  for (let i = 0; i < 260; i++) {
    const a = rnd() * 2 * Math.PI, foot = 0.22 * Math.sqrt(rnd()), far = foot + (0.25 + 0.75 * rnd()) * rnd() ** 0.7, tall = 0.35 + 0.65 * rnd(), face = a + Math.PI / 2 + (rnd() - 0.5), light = 0.7 + 0.5 * rnd();
    const at = (d: number, y: number): V3 => [Math.cos(a) * d, y, Math.sin(a) * d], knee = at(foot + (far - foot) * 0.4, tall * 0.75), c: V3 = rnd() < 0.45 ? [0.36 * light, 0.27 * light, 0.12 * light] : [0.13 * light, 0.17 * light, 0.045 * light];
    out.add(at(foot, 0), knee, 0.022, face, c, 0.45, 0.9); out.add(knee, at(far, tall * (0.75 + 0.25 * rnd())), 0.016, face, c, 0.9, 1.1);
  }
  return out.mesh();
}

/** A picture with its colours multiplied (in linear light). */
export function toned(png: Uint8Array, by: V3): Uint8Array {
  const { width, height, rgba } = readPng(png), rgb = new Uint8Array(width * height * 3);
  const table = by.map((k) => Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * Math.min(1, ((v / 255) ** 2.2) * k) ** (1 / 2.2))));
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = table[c]![rgba[i * 4 + c]!]!;
  return writePng(width, height, rgb);
}

/** Splits a scanned trunk where its own picture ends: the foot stays as it was photographed, all above `from` is wrapped in a
 *  bark picture that repeats, grey below and the warm brown of a pine higher up. Null when the picture covers all of it. */
export function wrapTrunk(m: TriMesh, from = 0.22): { foot: TriMesh; trunk: Painted } | null {
  if (!m.uv.some((v) => v > 1.5)) return null;
  const top = m.pos.reduce((t, v, i) => (i % 3 === 1 ? Math.max(t, v) : t), 0), step = 0.5, n = Math.ceil(top / step) + 2, sum = Array.from({ length: n }, () => [0, 0, 0]);
  for (let i = 0; i < m.pos.length; i += 3) { const y = m.pos[i + 1]!, x = m.pos[i]!, z = m.pos[i + 2]!; if (y < from || Math.hypot(x, z) > 0.6) continue; const s = sum[Math.round(y / step)]!; s[0]! += x; s[1]! += z; s[2]!++; }
  const mids = sum.map((s) => (s[2] ? [s[0]! / s[2]!, s[1]! / s[2]!] : null)), known = (k: number) => { for (let d = 0; d < n; d++) { const a = mids[k - d] ?? mids[k + d]; if (a) return a; } return [0, 0]; };
  const middle = (y: number) => { const k = Math.max(0, Math.min(n - 2, Math.floor(y / step))), f = Math.max(0, Math.min(1, y / step - k)), a = known(k), b = known(k + 1); return [a[0]! * (1 - f) + b[0]! * f, a[1]! * (1 - f) + b[1]! * f]; };
  const foot: number[] = [], pos: number[] = [], nrm: number[] = [], uv: number[] = [], paint: number[] = [];
  for (let t = 0; t < m.idx.length; t += 3) {
    const v = [m.idx[t]!, m.idx[t + 1]!, m.idx[t + 2]!];
    if (v.some((i) => m.pos[i * 3 + 1]! < from)) { foot.push(...v); continue; }
    const turn = v.map((i) => { const c = middle(m.pos[i * 3 + 1]!); return Math.atan2(m.pos[i * 3 + 2]! - c[1]!, m.pos[i * 3]! - c[0]!) / 2 / Math.PI; });
    v.forEach((i, k) => {
      const y = m.pos[i * 3 + 1]!, u = turn[k]! - Math.round(turn[k]! - turn[0]!), warm = Math.max(0, Math.min(1, (y / top - 0.3) / 0.3));
      pos.push(m.pos[i * 3]!, y, m.pos[i * 3 + 2]!); nrm.push(m.nrm[i * 3]!, m.nrm[i * 3 + 1]!, m.nrm[i * 3 + 2]!); uv.push(u, -y / 1.1);
      paint.push(0.36 + 0.6 * warm, 0.325 + 0.225 * warm, 0.29 - 0.02 * warm);
    });
  }
  return { foot: { ...m, idx: Uint32Array.from(foot) }, trunk: { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), uv: Float32Array.from(uv), paint: Float32Array.from(paint), idx: Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) } };
}
