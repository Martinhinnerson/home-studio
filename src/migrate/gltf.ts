// Low-level glTF access for the migration tools: read a .glb's nodes, meshes and materials as they
// are (names, extras, primitives), in house coordinates, and write one object back out as a .glb of
// its own. Unlike src/io/glb-read.ts (which makes a Model for the builder) this keeps the file's own
// primitives, normals, UVs and materials, so an object extracted from a baked model is the same
// object, byte for byte in its shape. No dependencies; runs in Bun and the browser.
//
// glTF is y up; the house is z up: (x, y, z) glTF = (x, z, -y) house, so house (x, y, z) = glTF (x, -z, y).

export type V3 = [number, number, number];
export type M4 = number[];          // 4x4, column-major (glTF order)

export interface Gltf {
  json: Record<string, any>;
  bin: Uint8Array;
}

export interface Prim {
  material: number | null;          // index into json.materials
  pos: Float64Array;                // house coordinates, after the transform given
  nrm: Float64Array | null;
  uv: Float64Array | null;
  idx: Uint32Array;
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

export function parseGlb(bytes: Uint8Array): Gltf {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a .glb file');
  let off = 12;
  let json: Record<string, any> | null = null;
  let bin: Uint8Array = new Uint8Array(0);
  while (off < bytes.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json) throw new Error('.glb without a JSON chunk');
  return { json, bin };
}

export function readAccessor(g: Gltf, i: number): { data: Float64Array; size: number; count: number } {
  const a = g.json.accessors[i];
  const size = COMPONENTS[a.type];
  const out = new Float64Array(a.count * size);
  if (a.bufferView === undefined) return { data: out, size, count: a.count };
  const bv = g.json.bufferViews[a.bufferView];
  const cb = BYTES[a.componentType];
  const stride = bv.byteStride || cb * size;
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(g.bin.buffer, g.bin.byteOffset, g.bin.byteLength);
  for (let k = 0; k < a.count; k++) {
    for (let c = 0; c < size; c++) {
      const p = base + k * stride + c * cb;
      let v: number;
      switch (a.componentType) {
        case 5126: v = dv.getFloat32(p, true); break;
        case 5125: v = dv.getUint32(p, true); break;
        case 5123: v = dv.getUint16(p, true); break;
        case 5122: v = dv.getInt16(p, true); break;
        case 5121: v = dv.getUint8(p); break;
        default: v = dv.getInt8(p);
      }
      out[k * size + c] = v;
    }
  }
  return { data: out, size, count: a.count };
}

// ---------------------------------------------------------------- matrices (column-major)
export const IDENTITY: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mul(a: M4, b: M4): M4 {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

export function apply(m: M4, p: V3): V3 {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
}

export function applyDir(m: M4, p: V3): V3 {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]];
}

export function translation(x: number, y: number, z: number): M4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

/** A turn about the z axis (house coordinates), degrees counter-clockwise seen from above. */
export function rotZ(deg: number): M4 {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** A node's local matrix (glTF coordinates). */
export function localMatrix(n: Record<string, any>): M4 {
  if (Array.isArray(n.matrix)) return n.matrix.slice();
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/** glTF -> house: (x, y, z) -> (x, -z, y) as a matrix. */
export const GL_TO_HOUSE: M4 = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
/** house -> glTF: (x, y, z) -> (x, z, -y). */
export const HOUSE_TO_GL: M4 = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];

/** Every node's world matrix in house coordinates (glTF world matrix, then turned z up). */
export function worldMatrices(g: Gltf): Map<number, M4> {
  const out = new Map<number, M4>();
  const nodes = g.json.nodes ?? [];
  const isChild = new Set<number>();
  for (const n of nodes) for (const c of n.children ?? []) isChild.add(c);
  const walk = (i: number, parent: M4) => {
    const m = mul(parent, localMatrix(nodes[i]));
    out.set(i, mul(GL_TO_HOUSE, m));
    for (const c of nodes[i].children ?? []) walk(c, m);
  };
  nodes.forEach((_: unknown, i: number) => { if (!isChild.has(i)) walk(i, IDENTITY); });
  return out;
}

/** The node's turn about the vertical axis (degrees), when its rotation is only that; else null. */
export function nodeYaw(n: Record<string, any>): number | null {
  if (Array.isArray(n.matrix)) return null;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  if (Math.abs(x) > 1e-6 || Math.abs(z) > 1e-6) return null;
  return (2 * Math.atan2(y, w) * 180) / Math.PI;
}

/** A node's mesh, its vertices in the node's own frame (glTF) turned by `m` (which should end in house coordinates). */
export function nodePrims(g: Gltf, i: number, m: M4): Prim[] {
  const n = g.json.nodes[i];
  if (n.mesh === undefined) return [];
  const out: Prim[] = [];
  for (const p of g.json.meshes[n.mesh].primitives) {
    if (p.mode !== undefined && p.mode !== 4) continue;          // triangles only
    const P = readAccessor(g, p.attributes.POSITION);
    const pos = new Float64Array(P.count * 3);
    for (let k = 0; k < P.count; k++) pos.set(apply(m, [P.data[3 * k], P.data[3 * k + 1], P.data[3 * k + 2]]), 3 * k);
    let nrm: Float64Array | null = null;
    if (p.attributes.NORMAL !== undefined) {
      const N = readAccessor(g, p.attributes.NORMAL);
      nrm = new Float64Array(N.count * 3);
      for (let k = 0; k < N.count; k++) {
        const v = applyDir(m, [N.data[3 * k], N.data[3 * k + 1], N.data[3 * k + 2]]);
        const l = Math.hypot(v[0], v[1], v[2]) || 1;
        nrm.set([v[0] / l, v[1] / l, v[2] / l], 3 * k);
      }
    }
    const uv = p.attributes.TEXCOORD_0 !== undefined ? readAccessor(g, p.attributes.TEXCOORD_0).data : null;
    let idx: Uint32Array;
    if (p.indices !== undefined) idx = Uint32Array.from(readAccessor(g, p.indices).data);
    else idx = Uint32Array.from({ length: P.count }, (_, k) => k);
    out.push({ material: p.material ?? null, pos, nrm, uv, idx });
  }
  return out;
}

export function triangleCount(prims: Prim[]): number {
  return prims.reduce((s, p) => s + p.idx.length / 3, 0);
}

export interface Box3 { min: V3; max: V3 }

export function bounds(prims: Prim[]): Box3 | null {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (const p of prims) for (let k = 0; k < p.pos.length; k += 3) {
    any = true;
    for (let c = 0; c < 3; c++) {
      if (p.pos[k + c] < min[c]) min[c] = p.pos[k + c];
      if (p.pos[k + c] > max[c]) max[c] = p.pos[k + c];
    }
  }
  return any ? { min, max } : null;
}

/** A material as the house file writes one: {name, color, rough, metal, alpha, emissive} (sRGB colours). */
export function materialSpec(m: Record<string, any>): Record<string, any> {
  const pbr = m.pbrMetallicRoughness ?? {};
  const c = pbr.baseColorFactor ?? [1, 1, 1, 1];
  const out: Record<string, any> = { name: m.name ?? 'material', color: hexOf(c) };
  out.rough = round(pbr.roughnessFactor ?? 1, 3);
  if ((pbr.metallicFactor ?? 1) > 0) out.metal = round(pbr.metallicFactor ?? 1, 3);
  if ((c[3] ?? 1) < 1) out.alpha = round(c[3], 3);
  if (Array.isArray(m.emissiveFactor) && m.emissiveFactor.some((v: number) => v > 0)) out.emissive = hexOf(m.emissiveFactor);
  for (const k of ['pattern', 'cover']) if (m.extras?.[k]) out[k] = m.extras[k];
  return out;
}

function srgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function hexOf(rgb: number[]): string {
  return '#' + [0, 1, 2].map((k) => Math.round(Math.min(1, Math.max(0, srgb(rgb[k] ?? 0))) * 255).toString(16).padStart(2, '0')).join('');
}

export function round(v: number, n = 4): number {
  const f = 10 ** n;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

// ---------------------------------------------------------------- writing one object out
/** A .glb with one node `name` holding `prims` (house coordinates; written y up) and the materials
 *  they use, copied from `g` (names, colours, extras). */
export function writeObjectGlb(g: Gltf, name: string, prims: Prim[], extras?: Record<string, unknown>): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const views: Record<string, any>[] = [];
  const accessors: Record<string, any>[] = [];
  const push = (arr: Float32Array | Uint32Array, target: number, type: string, comp: number, count: number, minmax?: [number[], number[]]) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (length % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, target });
    chunks.push(bytes);
    length += bytes.byteLength;
    const a: Record<string, any> = { bufferView: views.length - 1, componentType: comp, count, type };
    if (minmax) { a.min = minmax[0]; a.max = minmax[1]; }
    accessors.push(a);
    return accessors.length - 1;
  };
  const matMap = new Map<number, number>();
  const materials: Record<string, any>[] = [];
  const primitives: Record<string, any>[] = [];
  for (const p of prims) {
    const n = p.pos.length / 3;
    const pos = new Float32Array(n * 3);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < n; k++) {
      const v = [p.pos[3 * k], p.pos[3 * k + 2], -p.pos[3 * k + 1]];        // house -> glTF
      for (let c = 0; c < 3; c++) { pos[3 * k + c] = v[c]; min[c] = Math.min(min[c], pos[3 * k + c]); max[c] = Math.max(max[c], pos[3 * k + c]); }
    }
    const attributes: Record<string, number> = { POSITION: push(pos, 34962, 'VEC3', 5126, n, [min, max]) };
    if (p.nrm) {
      const nrm = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) nrm.set([p.nrm[3 * k], p.nrm[3 * k + 2], -p.nrm[3 * k + 1]], 3 * k);
      attributes.NORMAL = push(nrm, 34962, 'VEC3', 5126, n);
    }
    if (p.uv) attributes.TEXCOORD_0 = push(Float32Array.from(p.uv), 34962, 'VEC2', 5126, n);
    const prim: Record<string, any> = { attributes, indices: push(Uint32Array.from(p.idx), 34963, 'SCALAR', 5125, p.idx.length) };
    if (p.material !== null) {
      if (!matMap.has(p.material)) {
        const m = { ...g.json.materials[p.material] };
        delete m.pbrMetallicRoughness?.baseColorTexture;
        delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture;
        matMap.set(p.material, materials.length);
        materials.push(m);
      }
      prim.material = matMap.get(p.material);
    }
    primitives.push(prim);
  }
  const node: Record<string, any> = { name, mesh: 0 };
  if (extras && Object.keys(extras).length) node.extras = extras;
  const json: Record<string, any> = {
    asset: { version: '2.0', generator: 'home-studio debake' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [node],
    meshes: [{ name, primitives }], materials, accessors, bufferViews: views, buffers: [{ byteLength: length }],
  };
  if (!materials.length) delete json.materials;
  return packGlb(json, chunks, length);
}

function packGlb(json: Record<string, any>, chunks: Uint8Array[], binLength: number): Uint8Array {
  let jtext = new TextEncoder().encode(JSON.stringify(json));
  const jpad = (4 - (jtext.length % 4)) % 4;
  const jbytes = new Uint8Array(jtext.length + jpad);
  jbytes.set(jtext);
  jbytes.fill(0x20, jtext.length);
  const bpad = (4 - (binLength % 4)) % 4;
  const total = 12 + 8 + jbytes.length + 8 + binLength + bpad;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jbytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jbytes, 20);
  let off = 20 + jbytes.length;
  dv.setUint32(off, binLength + bpad, true);
  dv.setUint32(off + 4, 0x004e4942, true);
  off += 8;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  jtext = new Uint8Array(0);
  return out;
}
