// The GLB writer: a SceneNode tree in house coordinates (z up) -> a binary glTF 2.0 file (y up).
// A point (x, y, z) becomes (x, z, -y); a node's turn about z becomes a turn about +y. One glTF
// primitive per material group, indexed, with identical vertices merged. No three.js and no DOM:
// it runs in Bun and in the browser. The same input always gives the same bytes.

import type { SceneNode } from '../geom/scene.ts';
import type { Mesh, V3 } from '../geom/mesh.ts';
import type { Material } from '../geom/materials.ts';

const ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126, UNSIGNED_SHORT = 5123, UNSIGNED_INT = 5125;

/** sRGB channel (0..1) -> linear, the same as Blender. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** "#rrggbb" -> linear [r, g, b]. */
export function hexToLinear(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`bad colour "${hex}": expected #rrggbb`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => srgbToLinear(c / 255)) as [number, number, number];
}

/** A clean copy of extras for JSON: undefined and null values (at any depth) left out. Empty -> undefined. */
export function cleanExtras(x: Record<string, unknown> | undefined | null): Record<string, unknown> | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const out = clean(x) as Record<string, unknown>;
  return Object.keys(out).length ? out : undefined;
}

function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.filter((e) => e !== undefined && e !== null).map(clean);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, e] of Object.entries(v)) if (e !== undefined && e !== null && typeof e !== 'function') o[k] = clean(e);
    return o;
  }
  if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
  return v;
}

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;    // + 0 turns -0 into 0

class BinWriter {
  private parts: Uint8Array[] = [];
  length = 0;
  add(bytes: Uint8Array): number {
    const at = this.length;
    this.parts.push(bytes);
    this.length += bytes.byteLength;
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) { this.parts.push(new Uint8Array(pad)); this.length += pad; }
    return at;
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.byteLength; }
    return out;
  }
}

interface Json { [k: string]: unknown }

/** doubleSided (default true): every material drawn from both sides, as Blender exports them; the
 *  Home Assistant card's cut and see-through walls rely on it. assetExtras goes to glTF `asset.extras`
 *  (a house build puts its build {id, at} there, the same as twin.json's; see docs/viewer-contract.md). */
export function writeGlb(roots: SceneNode[], opts: { generator?: string; doubleSided?: boolean; assetExtras?: Record<string, unknown> } = {}): Uint8Array {
  const nodes: Json[] = [], meshes: Json[] = [], materials: Json[] = [], accessors: Json[] = [], bufferViews: Json[] = [];
  const matIndex = new Map<Material, number>();
  const bin = new BinWriter();

  const view = (bytes: Uint8Array, target: number): number => {
    const byteOffset = bin.add(bytes);
    bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.byteLength, target });
    return bufferViews.length - 1;
  };

  const material = (m: Material): number => {
    let i = matIndex.get(m);
    if (i !== undefined) return i;
    const [r, g, b] = hexToLinear(m.color);
    const alpha = m.alpha ?? 1;
    const j: Json = {
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: [r6(r), r6(g), r6(b), r6(alpha)],
        metallicFactor: r6(m.metal ?? 0),
        roughnessFactor: r6(m.rough ?? 1),
      },
    };
    if (alpha < 1) j.alphaMode = 'BLEND';
    if (opts.doubleSided !== false && !m.oneSided) j.doubleSided = true;
    if (m.emissive) j.emissiveFactor = hexToLinear(m.emissive).map(r6);
    const extras = cleanExtras(m.extras);
    if (extras) j.extras = extras;
    materials.push(j);
    i = materials.length - 1;
    matIndex.set(m, i);
    return i;
  };

  const mesh = (msh: Mesh, name: string): number | undefined => {
    const primitives: Json[] = [];
    for (const g of msh.groups.values()) {
      const n = Math.floor(g.pos.length / 9) * 3;          // whole triangles only
      if (!n) continue;
      // glTF coordinates, rounded to float32, then merged where position and normal are the same
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const x = g.pos[3 * i], y = g.pos[3 * i + 1], z = g.pos[3 * i + 2];
        let nx = g.nrm[3 * i] ?? 0, ny = g.nrm[3 * i + 1] ?? 0, nz = g.nrm[3 * i + 2] ?? 0;
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-12) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 0; nz = 1; }   // no normal: up
        P[3 * i] = x; P[3 * i + 1] = z; P[3 * i + 2] = -y;
        N[3 * i] = nx; N[3 * i + 1] = nz; N[3 * i + 2] = -ny;
      }
      for (let i = 0; i < P.length; i++) { if (P[i] === 0) P[i] = 0; if (N[i] === 0) N[i] = 0; }   // no -0
      const seen = new Map<string, number>();
      const idx = new Uint32Array(n);
      const pos: number[] = [], nrm: number[] = [];
      for (let i = 0; i < n; i++) {
        const key = `${P[3 * i]},${P[3 * i + 1]},${P[3 * i + 2]},${N[3 * i]},${N[3 * i + 1]},${N[3 * i + 2]}`;
        let k = seen.get(key);
        if (k === undefined) {
          k = pos.length / 3;
          seen.set(key, k);
          pos.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]);
          nrm.push(N[3 * i], N[3 * i + 1], N[3 * i + 2]);
        }
        idx[i] = k;
      }
      const count = pos.length / 3;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) {
        if (pos[i + k] < min[k]) min[k] = pos[i + k];
        if (pos[i + k] > max[k]) max[k] = pos[i + k];
      }
      const posF = new Float32Array(pos), nrmF = new Float32Array(nrm);
      accessors.push({ bufferView: view(new Uint8Array(posF.buffer), ARRAY_BUFFER), componentType: FLOAT, count, type: 'VEC3', min, max });
      const aPos = accessors.length - 1;
      accessors.push({ bufferView: view(new Uint8Array(nrmF.buffer), ARRAY_BUFFER), componentType: FLOAT, count, type: 'VEC3' });
      const aNrm = accessors.length - 1;
      // the largest value of a component type is reserved (primitive restart), so uint16 holds at most 65535 vertices
      const small = count < 65535;
      const ib = small ? new Uint16Array(idx) : idx;
      accessors.push({ bufferView: view(new Uint8Array(ib.buffer, ib.byteOffset, ib.byteLength), ELEMENT_ARRAY_BUFFER),
        componentType: small ? UNSIGNED_SHORT : UNSIGNED_INT, count: n, type: 'SCALAR' });
      const aIdx = accessors.length - 1;
      primitives.push({ attributes: { POSITION: aPos, NORMAL: aNrm }, indices: aIdx, material: material(g.material), mode: 4 });
    }
    if (!primitives.length) return undefined;
    meshes.push({ name, primitives });
    return meshes.length - 1;
  };

  const node = (s: SceneNode): number => {
    const j: Json = { name: s.name };
    const i = nodes.length;
    nodes.push(j);
    if (s.loc && (s.loc[0] || s.loc[1] || s.loc[2])) j.translation = toGltf(s.loc).map((v) => v + 0);
    if (s.rot) {
      const h = (s.rot * Math.PI) / 360;
      j.rotation = [0, Math.sin(h) + 0, 0, Math.cos(h)];
    }
    if (s.scale && (s.scale[0] !== 1 || s.scale[1] !== 1 || s.scale[2] !== 1)) j.scale = [s.scale[0], s.scale[2], s.scale[1]];
    if (s.mesh && !s.mesh.empty) {
      const m = mesh(s.mesh, s.name);
      if (m !== undefined) j.mesh = m;
    }
    const extras = cleanExtras(s.extras);
    if (extras) j.extras = extras;
    if (s.children?.length) j.children = s.children.map(node);
    return i;
  };

  const rootIdx = roots.map(node);
  const gltf: Json = {
    asset: { version: '2.0', generator: opts.generator ?? 'home-studio', ...(cleanExtras(opts.assetExtras) ? { extras: cleanExtras(opts.assetExtras) } : {}) },
    scene: 0,
    scenes: [rootIdx.length ? { nodes: rootIdx } : {}],   // the validator refuses empty arrays
  };
  if (nodes.length) gltf.nodes = nodes;
  if (meshes.length) gltf.meshes = meshes;
  if (materials.length) gltf.materials = materials;
  if (accessors.length) gltf.accessors = accessors;
  if (bufferViews.length) gltf.bufferViews = bufferViews;
  const binBytes = bin.bytes();
  if (binBytes.byteLength) gltf.buffers = [{ byteLength: binBytes.byteLength }];

  return packGlb(new TextEncoder().encode(JSON.stringify(gltf)), binBytes);
}

/** (x, y, z) house -> (x, z, -y) glTF. */
export function toGltf(p: V3): V3 {
  return [p[0], p[2], -p[1]];
}

export function packGlb(json: Uint8Array, bin: Uint8Array): Uint8Array {
  const jsonLen = (json.byteLength + 3) & ~3, binLen = (bin.byteLength + 3) & ~3;
  const total = 12 + 8 + jsonLen + (binLen ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);         // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);        // "JSON"
  out.set(json, 20);
  out.fill(0x20, 20 + json.byteLength, 20 + jsonLen);
  if (binLen) {
    const o = 20 + jsonLen;
    dv.setUint32(o, binLen, true);
    dv.setUint32(o + 4, 0x004e4942, true);   // "BIN\0"
    out.set(bin, o + 8);                     // padding stays zero
  }
  return out;
}
