// The garden's trees and bushes drawn in one go per material (#745): a forest of a hundred or more trees was two
// draw calls a tree, three or four with the shadows. Each plant stays in the model as it was (picked, selected,
// outlined, hidden with its floor, moved by an edit), but on a layer of its own that the cameras leave out; one
// merged mesh per material draws what is shown of them, rebuilt when a plant is shown, hidden or moved. Each plant
// gets its own shade of green, lighter or darker and warmer or cooler, from where it stands.

import * as THREE from 'three';
import { patchNature } from './nature.ts';

/** The layer the plants themselves are on: picked by the editor's raycaster, never drawn by a camera. */
export const PLANT_LAYER = 5;
const BARK = new Set(['trunk', 'birch_bark', 'pine_bark', 'pine_bark_grey']);

function plantMaterial(m: THREE.Material): boolean {
  const x = m.userData ?? {};
  return x.cover === 'leaf' || BARK.has(String(x.key)) || x.key === 'grass_tall';
}

const fract = (v: number) => v - Math.floor(v);

/** A plant's shade (a colour to multiply its leaves by) from where it stands: brighter or darker, warmer or cooler. */
export function plantTint(x: number, y: number, out = new THREE.Color()): THREE.Color {
  const h1 = fract(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453), h2 = fract(Math.sin(x * 39.346 + y * 11.135) * 24634.6345);
  const b = 0.72 + 0.5 * h1, w = (h2 - 0.5) * 0.36;
  return out.setRGB(b * (1 + w), b * (1 + w * 0.3), b * (1 - w * 1.3));
}

export class TreeBatch {
  readonly group = new THREE.Group();
  private sources: THREE.Mesh[] = [];
  private seen = new Float64Array(0);
  private owned: THREE.Material[] = [];

  constructor(parent: THREE.Object3D) {
    this.group.name = 'Plants';
    this.group.userData.nature = true;
    parent.add(this.group);
  }

  /** After a build: the plants of `model` (furniture-like garden things all of plant materials) go on their layer. */
  collect(model: THREE.Object3D): void {
    const before = this.sources;
    this.sources = [];
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let garden = false;
      for (let p: THREE.Object3D | null = o; p && p !== model; p = p.parent) {
        if (p.userData.feature !== undefined) return;            // a hedge or a bed of the site's features: as it is
        if (p.userData.role === 'ground_item') garden = true;
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!garden || !mats.length || !mats.every(plantMaterial)) return;
      mesh.layers.set(PLANT_LAYER);
      this.sources.push(mesh);
    });
    // the very same plants as before (an edit elsewhere left their objects in place, viewport.patchRoot): the batch stands
    if (before.length === this.sources.length && before.every((m, i) => m === this.sources[i])) return;
    this.seen = new Float64Array(0);
  }

  /** Before each frame (`root`: what the batch's coordinates are in; `shown`: the model is drawn at all). */
  sync(root: THREE.Object3D, model: THREE.Object3D, shown: boolean): void {
    this.group.visible = shown;
    if (!shown) return;
    if (!this.sources.length && !this.group.children.length) return;
    model.updateMatrixWorld();
    const sig = new Float64Array(this.sources.length * 17);
    this.sources.forEach((s, i) => {
      let on = true;
      for (let p: THREE.Object3D | null = s; p && p !== model; p = p.parent) if (!p.visible) { on = false; break; }
      sig[i * 17] = on ? 1 : 0;
      if (on) sig.set(s.matrixWorld.elements, i * 17 + 1);
    });
    if (sig.length === this.seen.length && sig.every((v, i) => v === this.seen[i])) return;
    this.seen = sig;
    this.build(root);
  }

  private clear(): void {
    for (const c of [...this.group.children]) { (c as THREE.Mesh).geometry.dispose(); this.group.remove(c); }
    for (const m of this.owned) m.dispose();
    this.owned = [];
  }

  private build(root: THREE.Object3D): void {
    this.clear();
    root.updateMatrixWorld();
    const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4(), N = new THREE.Matrix3();
    const by = new Map<THREE.Material, { pos: number[]; nrm: number[]; col: number[] }>();
    const v = new THREE.Vector3(), n = new THREE.Vector3(), tint = new THREE.Color(), white = new THREE.Color(1, 1, 1);
    this.sources.forEach((s, i) => {
      if (!this.seen[i * 17]) return;
      M.multiplyMatrices(toRoot, s.matrixWorld);
      N.getNormalMatrix(M);
      const g = s.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute, nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
      const mats = Array.isArray(s.material) ? s.material : [s.material];
      const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : pos.count, materialIndex: 0 }];
      v.setFromMatrixPosition(M);
      plantTint(v.x, v.y, tint);
      for (const gr of groups) {
        const m = mats[gr.materialIndex ?? 0];
        if (!m) continue;
        let b = by.get(m);
        if (!b) by.set(m, (b = { pos: [], nrm: [], col: [] }));
        const c = BARK.has(String(m.userData.key)) ? white : tint;
        const end = Math.min(gr.start + gr.count, g.index ? g.index.count : pos.count);
        for (let k = gr.start; k < end; k++) {
          const q = g.index ? g.index.getX(k) : k;
          v.fromBufferAttribute(pos, q).applyMatrix4(M);
          b.pos.push(v.x, v.y, v.z);
          if (nrm) { n.fromBufferAttribute(nrm, q).applyMatrix3(N).normalize(); b.nrm.push(n.x, n.y, n.z); } else b.nrm.push(0, 0, 1);
          b.col.push(c.r, c.g, c.b);
        }
      }
    });
    for (const [m, b] of by) {
      if (!b.pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      geo.computeBoundingSphere();
      const mat = m.clone() as THREE.MeshStandardMaterial;
      mat.vertexColors = true;
      if (m.userData.cover === 'leaf') patchNature(mat, 'leaf');
      this.owned.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      this.group.add(mesh);
    }
  }

  /** How many plants are drawn by the batch, and in how many meshes (for checks). */
  stats(): { plants: number; meshes: number } {
    let plants = 0;
    for (let i = 0; i < this.sources.length; i++) if (this.seen[i * 17]) plants++;
    return { plants, meshes: this.group.children.length };
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }
}
