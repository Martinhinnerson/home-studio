// The GLB reader: a .glb (or a .gltf with embedded data: URIs) -> a Model in house coordinates
// (z up). Every node with a mesh becomes one ModelNode with its world transform applied. glTF
// (x, y, z) becomes (x, -z, y), the inverse of the writer (src/export/glb.ts). Textures, UVs,
// skins and morph targets are ignored; KHR_materials_unlit materials are read as ordinary ones.
// No three.js and no DOM: it runs in Bun and in the browser.

import { Mesh, type V3 } from '../geom/mesh.ts';
import type { Material } from '../geom/materials.ts';
import type { Model, ModelNode } from './contracts.ts';

type M4 = number[];   // 4x4, column-major (glTF order)
interface Json { [k: string]: any }

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

export class GlbError extends Error {}

/** linear channel (0..1) -> sRGB, the inverse of the writer's conversion. */
export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** linear [r, g, b] -> "#rrggbb". */
export function linearToHex(rgb: number[]): string {
  return '#' + [0, 1, 2].map((k) => {
    const v = Math.round(Math.min(1, Math.max(0, linearToSrgb(rgb[k] ?? 0))) * 255);
    return v.toString(16).padStart(2, '0');
  }).join('');
}

export function readGlb(bytes: Uint8Array, opts: { name?: string } = {}): Model {
  const what = opts.name ?? 'model';
  const { json, bin } = parseContainer(bytes, what);
  if (json.asset?.version && !String(json.asset.version).startsWith('2')) throw new GlbError(`${what}: glTF ${json.asset.version} is not supported (2.0 only)`);

  const buffers: Uint8Array[] = (json.buffers ?? []).map((b: Json, i: number) => {
    if (b.uri === undefined) {
      if (!bin) throw new GlbError(`${what}: buffer ${i} has no data`);
      return bin;
    }
    const data = decodeDataUri(b.uri);
    if (!data) throw new GlbError(`${what}: buffer ${i} refers to an external file (${b.uri}); only .glb and embedded data: URIs are read`);
    return data;
  });

  const accessorCache = new Map<number, Float64Array>();
  const accessor = (i: number): { data: Float64Array; size: number; count: number } => {
    const a = json.accessors?.[i];
    if (!a) throw new GlbError(`${what}: no accessor ${i}`);
    const size = COMPONENTS[a.type];
    if (!size) throw new GlbError(`${what}: accessor ${i} has unknown type ${a.type}`);
    let data = accessorCache.get(i);
    if (!data) {
      data = readAccessor(json, buffers, a, size, what, i);
      accessorCache.set(i, data);
    }
    return { data, size, count: a.count };
  };

  // materials, by glTF index
  const materials: Material[] = [];
  const usedKeys = new Set<string>();
  const matCache = new Map<number, Material>();
  const material = (i: number | undefined): Material => {
    const k = i ?? -1;
    let m = matCache.get(k);
    if (m) return m;
    m = makeMaterial(i === undefined ? undefined : json.materials?.[i], i, usedKeys);
    matCache.set(k, m);
    materials.push(m);
    return m;
  };

  // the scene's root nodes; without scenes, every node that is nobody's child
  const allNodes: Json[] = json.nodes ?? [];
  let roots: number[];
  const scene = json.scenes?.[json.scene ?? 0];
  if (scene) roots = scene.nodes ?? [];
  else {
    const child = new Set<number>();
    for (const n of allNodes) for (const c of n.children ?? []) child.add(c);
    roots = allNodes.map((_, i) => i).filter((i) => !child.has(i));
  }

  const out: ModelNode[] = [];
  const visiting = new Set<number>();
  const walk = (ni: number, parent: M4): void => {
    const n = allNodes[ni];
    if (!n) throw new GlbError(`${what}: no node ${ni}`);
    if (visiting.has(ni)) throw new GlbError(`${what}: node ${ni} is its own ancestor`);
    visiting.add(ni);
    const world = mul(parent, localMatrix(n));
    if (n.mesh !== undefined) {
      const gm = json.meshes?.[n.mesh];
      if (!gm) throw new GlbError(`${what}: node ${ni} refers to missing mesh ${n.mesh}`);
      const mesh = new Mesh();
      for (const p of gm.primitives ?? []) addPrimitive(mesh, p, world, accessor, material, what);
      out.push({
        name: n.name ?? gm.name ?? `${what}_${ni}`,
        extras: isObject(n.extras) ? { ...n.extras } : {},
        mesh,
        origin: toHouse([world[12], world[13], world[14]]),
      });
    }
    for (const c of n.children ?? []) walk(c, world);
    visiting.delete(ni);
  };
  for (const r of roots) walk(r, IDENTITY);

  return { nodes: out, materials };
}

// ---------------------------------------------------------------------------------------------

function parseContainer(bytes: Uint8Array, what: string): { json: Json; bin?: Uint8Array } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 12 && dv.getUint32(0, true) === 0x46546c67) {
    const version = dv.getUint32(4, true);
    if (version !== 2) throw new GlbError(`${what}: GLB version ${version} is not supported`);
    const total = Math.min(dv.getUint32(8, true), bytes.byteLength);
    let o = 12, json: Json | undefined, bin: Uint8Array | undefined;
    while (o + 8 <= total) {
      const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
      const body = bytes.subarray(o + 8, o + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
      else if (type === 0x004e4942 && !bin) bin = body;
      o += 8 + len;
    }
    if (!json) throw new GlbError(`${what}: GLB without a JSON chunk`);
    return { json, bin };
  }
  // a .gltf: JSON text (maybe with a BOM)
  let text: string;
  try { text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''); } catch { text = ''; }
  if (text.trimStart().startsWith('{')) {
    try { return { json: JSON.parse(text) }; } catch (e) { throw new GlbError(`${what}: bad glTF JSON: ${(e as Error).message}`); }
  }
  throw new GlbError(`${what}: not a GLB or glTF file`);
}

function decodeDataUri(uri: string): Uint8Array | undefined {
  const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(uri);
  if (!m) return undefined;
  if (!m[1]) return new TextEncoder().encode(decodeURIComponent(m[2]));
  const s = atob(m[2]);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function readAccessor(json: Json, buffers: Uint8Array[], a: Json, size: number, what: string, ai: number): Float64Array {
  const count: number = a.count ?? 0;
  const out = new Float64Array(count * size);
  const ct: number = a.componentType;
  const cb = BYTES[ct];
  if (!cb) throw new GlbError(`${what}: accessor ${ai} has unknown component type ${ct}`);
  const get = (dv: DataView, o: number): number => {
    switch (ct) {
      case 5126: return dv.getFloat32(o, true);
      case 5125: return dv.getUint32(o, true);
      case 5123: return a.normalized ? dv.getUint16(o, true) / 65535 : dv.getUint16(o, true);
      case 5122: return a.normalized ? Math.max(dv.getInt16(o, true) / 32767, -1) : dv.getInt16(o, true);
      case 5121: return a.normalized ? dv.getUint8(o) / 255 : dv.getUint8(o);
      default: return a.normalized ? Math.max(dv.getInt8(o) / 127, -1) : dv.getInt8(o);
    }
  };
  if (a.bufferView !== undefined) {
    const bv = json.bufferViews?.[a.bufferView];
    if (!bv) throw new GlbError(`${what}: accessor ${ai} refers to missing bufferView ${a.bufferView}`);
    const buf = buffers[bv.buffer];
    if (!buf) throw new GlbError(`${what}: bufferView ${a.bufferView} refers to missing buffer ${bv.buffer}`);
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const elem = cb * size;
    const stride = bv.byteStride || elem;
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    if (count && base + stride * (count - 1) + elem > buf.byteLength) throw new GlbError(`${what}: accessor ${ai} runs past its buffer`);
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) out[i * size + k] = get(dv, base + i * stride + k * cb);
  }
  if (a.sparse) {
    const sp = a.sparse;
    const idxA = { count: sp.count, componentType: sp.indices.componentType, type: 'SCALAR', bufferView: sp.indices.bufferView, byteOffset: sp.indices.byteOffset };
    const valA = { count: sp.count, componentType: ct, normalized: a.normalized, type: a.type, bufferView: sp.values.bufferView, byteOffset: sp.values.byteOffset };
    const idx = readAccessor(json, buffers, idxA, 1, what, ai), val = readAccessor(json, buffers, valA, size, what, ai);
    for (let i = 0; i < sp.count; i++) for (let k = 0; k < size; k++) out[idx[i] * size + k] = val[i * size + k];
  }
  return out;
}

function addPrimitive(
  mesh: Mesh, p: Json, world: M4,
  accessor: (i: number) => { data: Float64Array; size: number; count: number },
  material: (i: number | undefined) => Material, what: string,
): void {
  const mode = p.mode ?? 4;
  if (mode !== 4 && mode !== 5 && mode !== 6) return;            // points and lines: nothing to show
  if (p.attributes?.POSITION === undefined) return;
  const pos = accessor(p.attributes.POSITION);
  if (pos.size !== 3) throw new GlbError(`${what}: POSITION is not VEC3`);
  const nrm = p.attributes.NORMAL !== undefined ? accessor(p.attributes.NORMAL) : undefined;
  const n = pos.count;
  const ind = p.indices !== undefined ? accessor(p.indices).data : undefined;
  const order: number[] = ind ? Array.from(ind) : Array.from({ length: n }, (_, i) => i);

  // triangles as vertex indices
  const tris: [number, number, number][] = [];
  if (mode === 4) for (let i = 0; i + 2 < order.length; i += 3) tris.push([order[i], order[i + 1], order[i + 2]]);
  else if (mode === 5) for (let i = 0; i + 2 < order.length; i++) tris.push(i % 2 ? [order[i + 1], order[i], order[i + 2]] : [order[i], order[i + 1], order[i + 2]]);
  else for (let i = 1; i + 1 < order.length; i++) tris.push([order[0], order[i], order[i + 1]]);

  const nm = normalMatrix(world);
  const flip = det3(world) < 0;
  const P = (i: number): V3 => {
    if (i >= n || i < 0) throw new GlbError(`${what}: index ${i} out of range`);
    const d = pos.data, x = d[3 * i], y = d[3 * i + 1], z = d[3 * i + 2];
    return toHouse([
      world[0] * x + world[4] * y + world[8] * z + world[12],
      world[1] * x + world[5] * y + world[9] * z + world[13],
      world[2] * x + world[6] * y + world[10] * z + world[14],
    ]);
  };
  const N = (i: number): V3 => {
    const d = nrm!.data, x = d[3 * i], y = d[3 * i + 1], z = d[3 * i + 2];
    let v: V3 = [nm[0] * x + nm[3] * y + nm[6] * z, nm[1] * x + nm[4] * y + nm[7] * z, nm[2] * x + nm[5] * y + nm[8] * z];
    const l = Math.hypot(v[0], v[1], v[2]);
    v = l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
    return toHouse(v);
  };
  const m = material(p.material);
  for (let [a, b, c] of tris) {
    if (flip) [b, c] = [c, b];
    const pa = P(a), pb = P(b), pc = P(c);
    if (nrm) mesh.tri(pa, pb, pc, m, [N(a), N(b), N(c)]);
    else mesh.tri(pa, pb, pc, m);
  }
}

function makeMaterial(gm: Json | undefined, index: number | undefined, used: Set<string>): Material {
  if (!gm) {
    const key = uniqueKey('glb:Default', used);
    return { key, name: 'Default', color: '#ffffff', rough: 1, metal: 1, alpha: 1, extras: {} };
  }
  const name: string = gm.name ?? `Material ${index}`;
  const pbr = gm.pbrMetallicRoughness ?? {};
  const base: number[] = pbr.baseColorFactor ?? [1, 1, 1, 1];
  const alphaMode = gm.alphaMode ?? 'OPAQUE';
  const m: Material = {
    key: uniqueKey('glb:' + name, used),
    name,
    color: linearToHex(base),
    rough: r6(pbr.roughnessFactor ?? 1),
    metal: r6(pbr.metallicFactor ?? 1),
    alpha: alphaMode === 'OPAQUE' ? 1 : r6(base[3] ?? 1),
    extras: {},
  };
  if (Array.isArray(gm.emissiveFactor)) m.emissive = linearToHex(gm.emissiveFactor);
  if (isObject(gm.extras)) {
    for (const [k, v] of Object.entries(gm.extras)) {
      if (typeof v === 'string' || typeof v === 'number') m.extras[k] = v;
      else if (typeof v === 'boolean') m.extras[k] = v ? 1 : 0;
      else if (v !== null && v !== undefined) m.extras[k] = JSON.stringify(v);
    }
  }
  return m;
}

/** "glb:<name>"; a second material with the same name gets ".2", ".3" ... */
function uniqueKey(key: string, used: Set<string>): string {
  let k = key;
  for (let i = 2; used.has(k); i++) k = `${key}.${i}`;
  used.add(k);
  return k;
}

/** float32 noise off (0.949999988 -> 0.95) */
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** glTF (x, y, z) -> house (x, -z, y). */
function toHouse(p: V3): V3 {
  return [p[0] + 0, -p[2] + 0, p[1] + 0];
}

const IDENTITY: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function localMatrix(n: Json): M4 {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix.slice();
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  return [
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function mul(a: M4, b: M4): M4 {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

function det3(m: M4): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
}

/** The inverse transpose of the upper 3x3, column-major 3x3 (for normals). */
function normalMatrix(m: M4): number[] {
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const D = -(b * i - c * h), E = a * i - c * g, F = -(a * h - b * g);
  const G = b * f - c * e, H = -(a * f - c * d), I = a * e - b * d;
  const det = a * A + b * B + c * C || 1;
  // inverse = adj / det, adj = cofactor^T; inverse transpose = cofactor / det.
  // Cofactor matrix rows: [A B C], [D E F], [G H I] (row-major) -> column-major:
  return [A / det, D / det, G / det, B / det, E / det, H / det, C / det, F / det, I / det];
}
