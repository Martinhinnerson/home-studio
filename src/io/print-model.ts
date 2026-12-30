// A model made for 3D printing (STL, 3MF; #990) turned into a .glb, once: the house keeps only the .glb, and everything after
// this is as for a .glb of one's own. Pure: bytes in, bytes out, the same in the browser's worker and in Bun. The files are
// untrusted: see the limits below and in the two readers.
//
// Print files have z up and any place on the print bed; a .glb has y up. The piece stands on the floor (y = 0), centred, in
// metres. Equal corners become one, and an edge is smooth only where its faces turn less than 30 degrees.
import { hexToLinear, packGlb } from '../export/glb.ts';

/** At most this many triangles: the .glb then always fits in own-model.ts's 64 MB, whatever its edges are like. */
export const MAX_TRIANGLES = 750_000;
/** Each colour is drawn on its own: a file with more has its colours brought together to at most this many. */
export const MAX_COLOURS = 64;
/** What a file without colours looks like, until the person picks one. */
export const PLAIN = 0xc9c5beff;

export type PrintKind = 'stl' | '3mf';
export type PrintProblem =
  | 'damaged'        // cut short, or with numbers, tags or references that make no sense
  | 'empty'          // no triangle to draw
  | 'triangles'      // more than MAX_TRIANGLES (`n`)
  | 'unpacked'       // a zip that becomes too big
  | 'zip'            // a zip, but not a 3MF model
  | 'nested'         // parts inside parts without end, or too deep
  | 'needs';         // a required extension that is not read (`what`)
export class PrintModelError extends Error {
  constructor(readonly problem: PrintProblem, readonly more: { n?: number; what?: string } = {}) { super(problem); this.name = 'PrintModelError'; }
}

export interface Converted {
  glb: Uint8Array;
  extent: [number, number, number];      // width, depth, height in `unit`
  unit: 'm' | 'mm';                      // STL says none: the likely one
  unitKnown: boolean;                    // the file says it
  triangles: number;
  paint?: string;                        // it is all in this one colour, which the person can change
  textures: number;                      // pictures it has, which are not drawn
}

/** Triangles as a reader found them: corners by number, z up, and a colour each (0xRRGGBBAA). */
export interface Soup { pos: ArrayLike<number>; tri: ArrayLike<number>; colour?: Uint32Array; names?: Map<number, string> }

export async function convertPrintModel(kind: PrintKind, bytes: Uint8Array): Promise<Converted> {
  if (kind === 'stl') {
    const soup = (await import('./stl-read.ts')).readStl(bytes), long = Math.max(...extentOf(soup)), unit = stlUnit(long);
    return { ...soupGlb(soup, unit === 'm' ? 1 : 0.001, unit), unitKnown: false, textures: 0 };
  }
  const { soup, metres, textures } = await (await import('./threemf-read.ts')).read3mf(bytes);
  return { ...soupGlb(soup, metres, 'm'), unitKnown: true, textures };
}

/** STL has no unit and is nearly always in millimetres. Only a longest side that would be under a centimetre is metres. */
export const stlUnit = (longest: number): 'm' | 'mm' => (longest <= 8 ? 'm' : 'mm');

function boundsOf(s: Soup): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.tri.length; i++) {
    const v = 3 * s.tri[i]!;
    for (let k = 0; k < 3; k++) { const x = s.pos[v + k]!; if (x < min[k]!) min[k] = x; if (x > max[k]!) max[k] = x; }
  }
  return { min, max };
}
const extentOf = (s: Soup): number[] => { const { min, max } = boundsOf(s); return max.map((v, k) => v - min[k]!); };

const hex = (c: number): string => '#' + (c >>> 8).toString(16).padStart(6, '0');
const SMOOTH = Math.cos(Math.PI / 6 + 1e-3);

/** `scale`: metres in one of the file's units. */
export function soupGlb(s: Soup, scale: number, unit: 'm' | 'mm'): Omit<Converted, 'unitKnown' | 'textures'> {
  const count = s.tri.length / 3;
  if (count > MAX_TRIANGLES) throw new PrintModelError('triangles', { n: count });
  if (!count) throw new PrintModelError('empty');
  const { min, max } = boundsOf(s), size = max.map((v, k) => (v - min[k]!) * scale);
  if (!size.every((v) => v < 1e6)) throw new PrintModelError('damaged');      // NaN and Infinity too
  if (Math.max(...size) <= 0) throw new PrintModelError('empty');

  // corners in the .glb's own axes, to the micrometre; equal ones are one
  const cx = (min[0]! + max[0]!) / 2, cy = (min[1]! + max[1]!) / 2, corners = count * 3;
  const at = new Float32Array(corners * 3), bits = new Int32Array(at.buffer), vert = new Uint32Array(corners);
  let mask = 15;
  while (mask < corners * 2) mask = mask * 2 + 1;
  const table = new Int32Array(mask + 1).fill(-1);
  const um = (v: number) => Math.round(v * scale * 1e6) / 1e6 + 0;
  let verts = 0;
  for (let i = 0; i < corners; i++) {
    const v = 3 * s.tri[i]!, o = 3 * verts;
    at[o] = um(s.pos[v]! - cx); at[o + 1] = um(s.pos[v + 2]! - min[2]!); at[o + 2] = -um(s.pos[v + 1]! - cy) + 0;
    const a = bits[o]!, b = bits[o + 1]!, c = bits[o + 2]!;
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b) ^ Math.imul(c, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = (h ^ (h >>> 13)) & mask;
    for (;;) {
      const t = table[h]!;
      if (t < 0) { table[h] = verts; vert[i] = verts++; break; }
      if (bits[3 * t] === a && bits[3 * t + 1] === b && bits[3 * t + 2] === c) { vert[i] = t; break; }
      h = (h + 1) & mask;
    }
  }

  // each triangle's normal, and the angle at each corner; those without an area go
  const nrm = new Float32Array(corners), angle = new Float32Array(corners), kept = new Uint8Array(count);
  let triangles = 0;
  for (let t = 0; t < count; t++) {
    const p = [vert[3 * t]! * 3, vert[3 * t + 1]! * 3, vert[3 * t + 2]! * 3];
    const e = p.map((_, k) => { const q = p[(k + 1) % 3]!, r = p[k]!; return [at[q]! - at[r]!, at[q + 1]! - at[r + 1]!, at[q + 2]! - at[r + 2]!]; });
    const [u, v] = [e[0]!, e[1]!], nx = u[1]! * v[2]! - u[2]! * v[1]!, ny = u[2]! * v[0]! - u[0]! * v[2]!, nz = u[0]! * v[1]! - u[1]! * v[0]!;
    const l = Math.hypot(nx, ny, nz), len = e.map((d) => Math.hypot(d[0]!, d[1]!, d[2]!));
    if (!(l > 1e-6 * Math.max(...len) ** 2)) continue;
    kept[t] = 1;
    triangles++;
    nrm[3 * t] = nx / l; nrm[3 * t + 1] = ny / l; nrm[3 * t + 2] = nz / l;
    for (let k = 0; k < 3; k++) angle[3 * t + k] = Math.asin(Math.min(1, l / (len[k]! * len[(k + 2) % 3]!))) || 0;
    // asin gives an obtuse angle's supplement
    for (let k = 0; k < 3; k++) { const a = e[k]!, b = e[(k + 2) % 3]!; if (a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! > 0) angle[3 * t + k] = Math.PI - angle[3 * t + k]!; }
  }
  if (!triangles) throw new PrintModelError('empty');

  // the faces round each corner, gathered into groups that turn less than 30 degrees from the group's first: one normal
  // each, by angle. A group is a sector of the sphere, so a corner has few of them, however many faces meet there.
  const start = new Uint32Array(verts + 1);
  for (let i = 0; i < corners; i++) if (kept[(i / 3) | 0]) start[vert[i]! + 1]!++;
  for (let v = 0; v < verts; v++) start[v + 1]! += start[v]!;
  const round = new Uint32Array(triangles * 3), fill = start.slice(0, verts);
  for (let i = 0; i < corners; i++) if (kept[(i / 3) | 0]) round[fill[vert[i]!]!++] = i;
  const outP = new Float32Array(triangles * 9), outN = new Float32Array(triangles * 9), out = new Uint32Array(corners), first: number[] = [];
  let made = 0;
  for (let v = 0; v < verts; v++) {
    const from = made;
    first.length = 0;
    for (let j = start[v]!; j < start[v + 1]!; j++) {
      const i = round[j]!, f = 3 * ((i / 3) | 0), x = nrm[f]!, y = nrm[f + 1]!, z = nrm[f + 2]!;
      let g = 0;
      while (g < first.length) { const h = first[g]!; if (nrm[h]! * x + nrm[h + 1]! * y + nrm[h + 2]! * z > SMOOTH) break; g++; }
      if (g === first.length) {
        first.push(f);
        for (let k = 0; k < 3; k++) outP[3 * made + k] = at[3 * v + k]!;
        made++;
      }
      const o = 3 * (from + g), w = angle[i]!;
      outN[o]! += x * w; outN[o + 1]! += y * w; outN[o + 2]! += z * w;
      out[i] = from + g;
    }
    for (let g = from; g < made; g++) {
      const o = 3 * g, l = Math.hypot(outN[o]!, outN[o + 1]!, outN[o + 2]!), f = first[g - from]!;
      for (let k = 0; k < 3; k++) outN[o + k] = (l > 1e-9 ? outN[o + k]! / l : nrm[f + k]!) + 0;
    }
  }

  // one group of triangles per colour
  const colour = fewer(s.colour, kept), by = new Map<number, number>();
  for (let t = 0; t < count; t++) if (kept[t]) { const c = colour ? colour[t]! : PLAIN; by.set(c, (by.get(c) ?? 0) + 1); }
  const wide = made >= 65535, step = wide ? 4 : 2, parts: Uint8Array[] = [], views: object[] = [], accessors: object[] = [];
  let length = 0;
  const add = (a: Float32Array | Uint32Array | Uint16Array, target: number): number => {
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target });
    parts.push(bytes);
    length += (bytes.length + 3) & ~3;
    return views.length - 1;
  };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < made * 3; i++) { const v = outP[i]!, k = i % 3; if (v < lo[k]!) lo[k] = v; if (v > hi[k]!) hi[k] = v; }
  accessors.push({ bufferView: add(outP.subarray(0, made * 3), 34962), componentType: 5126, count: made, type: 'VEC3', min: lo, max: hi });
  accessors.push({ bufferView: add(outN.subarray(0, made * 3), 34962), componentType: 5126, count: made, type: 'VEC3' });
  const lists = new Map([...by].map(([c, n]) => [c, { idx: wide ? new Uint32Array(n * 3) : new Uint16Array(n * 3), n: 0 }]));
  for (let t = 0; t < count; t++) if (kept[t]) {
    const l = lists.get(colour ? colour[t]! : PLAIN)!;
    for (let k = 0; k < 3; k++) l.idx[l.n++] = out[3 * t + k]!;
  }
  const one = by.size === 1 && ([...by.keys()][0]! & 255) === 255, materials: object[] = [], primitives: object[] = [];
  for (const [c, { idx }] of lists) {
    const alpha = (c & 255) / 255, name = s.names?.get(c)?.replace(/[^\p{L}\p{N} _.-]+/gu, ' ').trim().slice(0, 40);
    accessors.push({ bufferView: add(idx, 34963), componentType: step === 4 ? 5125 : 5123, count: idx.length, type: 'SCALAR' });
    // the colour is in the name, so that two files' "Body" are two materials
    materials.push({ name: one ? 'frame' : `${name || 'Colour'} ${hex(c)}${alpha < 1 ? ` ${Math.round(alpha * 100)}%` : ''}`, doubleSided: true, ...(alpha < 1 ? { alphaMode: 'BLEND' } : {}),
      pbrMetallicRoughness: { baseColorFactor: [...hexToLinear(hex(c)), alpha].map((v) => Math.round(v * 1e6) / 1e6), metallicFactor: 0, roughnessFactor: 0.6 } });
    primitives.push({ attributes: { POSITION: 0, NORMAL: 1 }, indices: accessors.length - 1, material: materials.length - 1, mode: 4 });
  }
  const bin = new Uint8Array(length);
  let o = 0;
  for (const p of parts) { bin.set(p, o); o += (p.length + 3) & ~3; }
  const json = { asset: { version: '2.0', generator: 'home-studio' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Model' }], meshes: [{ primitives }], materials, accessors, bufferViews: views, buffers: [{ byteLength: length }] };
  return { glb: packGlb(new TextEncoder().encode(JSON.stringify(json)), bin), extent: size.map((v) => v / (unit === 'm' ? 1 : 0.001)) as [number, number, number], unit, triangles, ...(one ? { paint: hex([...by.keys()][0]!) } : {}) };
}

/** At most MAX_COLOURS: with more, near ones become one, their mean. See-through ones stay apart from solid ones. */
function fewer(colour: Uint32Array | undefined, kept: Uint8Array): Uint32Array | undefined {
  if (!colour) return undefined;
  const seen = new Set<number>();
  for (let t = 0; t < colour.length; t++) if (kept[t]) seen.add(colour[t]!);
  if (seen.size <= MAX_COLOURS) return colour;
  for (let bits = 5; ; bits--) {
    const cut = (0xff << (8 - bits)) & 0xff, groups = new Map<number, number[]>();
    for (const c of seen) {
      const key = (c >>> 24 & cut) * 131072 + (c >>> 16 & cut) * 512 + (c >>> 8 & cut) * 2 + ((c & 255) === 255 ? 1 : 0);
      const g = groups.get(key);
      if (g) g.push(c); else groups.set(key, [c]);
    }
    if (groups.size > MAX_COLOURS) continue;      // at one bit there are at most 16
    const to = new Map<number, number>();
    for (const g of groups.values()) {
      const mean = [24, 16, 8, 0].reduce((n, sh) => n * 256 + Math.round(g.reduce((m, c) => m + (c >>> sh & 255), 0) / g.length), 0);
      for (const c of g) to.set(c, mean);
    }
    return colour.map((c, t) => (kept[t] ? to.get(c)! : c));
  }
}
