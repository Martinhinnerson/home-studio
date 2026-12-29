// A glTF writer for photos (#823) with what src/export/glb.ts leaves out: texture coordinates, pictures, colours per vertex
// and one mesh placed many times. One buffer, as Bloodshot reads it.
import { packGlb } from '../export/glb.ts';
import type { TriMesh } from './foliage.ts';

export interface Look { color?: readonly number[]; rough?: number; metal?: number; picture?: number; bumps?: number; bumpiness?: number; /** light it gives off, red, green and blue */ glow?: readonly number[] }

export class Gltf {
  private parts: Uint8Array[] = []; private length = 0;
  private views: object[] = []; private accessors: object[] = []; private images: object[] = []; private textures: object[] = [];
  private materials: object[] = []; private meshes: object[] = []; private nodes: object[] = [];
  triangles = 0;

  private view(a: Uint8Array | Float32Array | Uint32Array): number {
    const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), pad = (4 - (b.length % 4)) % 4;
    this.views.push({ buffer: 0, byteOffset: this.length, byteLength: b.length });
    this.parts.push(b); if (pad) this.parts.push(new Uint8Array(pad));
    this.length += b.length + pad;
    return this.views.length - 1;
  }
  private numbers(a: Float32Array | Uint32Array, type: string, size: number, range = false): number {
    const j: Record<string, unknown> = { bufferView: this.view(a), componentType: a instanceof Uint32Array ? 5125 : 5126, count: a.length / size, type };
    if (range) {
      const min = Array(size).fill(Infinity), max = Array(size).fill(-Infinity);
      for (let i = 0; i < a.length; i++) { const k = i % size; if (a[i]! < min[k]) min[k] = a[i]; if (a[i]! > max[k]) max[k] = a[i]; }
      j.min = min; j.max = max;
    }
    this.accessors.push(j);
    return this.accessors.length - 1;
  }
  picture(b: Uint8Array): number {
    this.images.push({ bufferView: this.view(b), mimeType: b[0] === 0xff ? 'image/jpeg' : 'image/png' });
    this.textures.push({ source: this.images.length - 1 });
    return this.textures.length - 1;
  }
  look(l: Look): number {
    const c = (l.color ?? [1, 1, 1]).map((v) => Math.max(0, Math.min(1, v)));
    this.materials.push({ pbrMetallicRoughness: { baseColorFactor: [...c, 1], roughnessFactor: l.rough ?? 0.8, metallicFactor: l.metal ?? 0, ...(l.picture === undefined ? {} : { baseColorTexture: { index: l.picture } }) },
      ...(l.bumps === undefined ? {} : { normalTexture: { index: l.bumps, scale: l.bumpiness ?? 1 } }),
      ...(l.glow ? { emissiveFactor: l.glow.map((v) => v / Math.max(...l.glow!, 1)), extensions: { KHR_materials_emissive_strength: { emissiveStrength: Math.max(...l.glow, 1) } } } : {}) });
    return this.materials.length - 1;
  }
  /** Positions and normals already y up. -1: it has no triangle with an area, and placing it does nothing. */
  mesh(m: TriMesh & { paint?: Float32Array }, look: number): number {
    if (!m.idx.length) return -1;
    this.meshes.push({ primitives: [{ attributes: { POSITION: this.numbers(m.pos, 'VEC3', 3, true), NORMAL: this.numbers(m.nrm, 'VEC3', 3), TEXCOORD_0: this.numbers(m.uv, 'VEC2', 2), ...(m.paint ? { COLOR_0: this.numbers(m.paint, 'VEC3', 3) } : {}) }, indices: this.numbers(m.idx, 'SCALAR', 1), material: look }] });
    this.triangles += m.idx.length / 3;
    return this.meshes.length - 1;
  }
  place(name: string, mesh: number, matrix?: number[]): void { if (mesh >= 0) this.nodes.push({ name, mesh, ...(matrix ? { matrix } : {}) }); }

  bytes(): Uint8Array {
    const bin = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) { bin.set(p, at); at += p.length; }
    const j = { asset: { version: '2.0', generator: 'home-studio photo' }, buffers: [{ byteLength: bin.length }], bufferViews: this.views, accessors: this.accessors, images: this.images, textures: this.textures, materials: this.materials, meshes: this.meshes, nodes: this.nodes, scenes: [{ nodes: this.nodes.map((_, i) => i) }], scene: 0 };
    return packGlb(new TextEncoder().encode(JSON.stringify(j)), bin);
  }
}
