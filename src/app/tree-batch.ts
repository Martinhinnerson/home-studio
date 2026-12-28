// The garden's trees and bushes drawn in one go per material (#745): a forest of a hundred or more trees was two
// draw calls a tree, three or four with the shadows. Each plant stays in the model as it was (picked, selected,
// outlined, hidden with its floor, moved by an edit), but on a layer of its own that the cameras leave out; one
// merged mesh per material draws what is shown of them, made again when a plant is shown, hidden, added or taken
// away; a plant that only moved (or was made again with as many corners) is written into its place (#824). Each
// plant gets its own shade of green, lighter or darker and warmer or cooler, from where it stands.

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

/** One merged mesh: everything shown of the plants in one source material. */
interface Buffer { mesh: THREE.Mesh; pos: Float32Array; nrm: Float32Array; col: Float32Array; touched: boolean }
/** Where one of a plant's groups lies in its material's buffer (vertices). */
interface Span { of: THREE.Material; start: number; count: number; from: number }
/** A plant as it was drawn into the batch: its object and geometry, where it stood (its world matrix), its places. */
interface Drawn { mesh: THREE.Mesh; geometry: THREE.BufferGeometry; at: number[]; spans: Span[] }

export class TreeBatch {
  readonly group = new THREE.Group();
  private sources: THREE.Mesh[] = [];
  private seen = new Float64Array(0);
  /** what the batch was made of, plant by plant (null: not shown) */
  private drawn: (Drawn | null)[] = [];
  private buffers = new Map<THREE.Material, Buffer>();
  /** The batch's own material for each of the plants' materials: kept from one build of the batch to the next, so
   *  moving a tree does not have the shaders compiled again (#824). `version`: the source's when it was copied. */
  private owned = new Map<THREE.Material, { mat: THREE.Material; version: number }>();
  /** How often the batch was made from nothing, and how often only the plants that changed were written (checks). */
  readonly work = { built: 0, patched: 0, materials: 0, /** plants written corner by corner, and plants copied as they were drawn */ written: 0, copied: 0 };
  /** the root's place when the batch was last written (the batch is in the root's coordinates) */
  private rooted: number[] = [];

  constructor(parent: THREE.Object3D) {
    this.group.name = 'Plants';
    this.group.userData.nature = true;
    parent.add(this.group);
  }

  /** After a build: the plants of `model` (furniture-like garden things all of plant materials) go on their layer. */
  collect(model: THREE.Object3D): void {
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
    // sync() sees which plants are others than those drawn (an edit elsewhere left their objects in place,
    // viewport.patchRoot: the batch stands)
  }

  /** Before each frame (`root`: what the batch's coordinates are in; `shown`: the model is drawn at all). */
  sync(root: THREE.Object3D, model: THREE.Object3D, shown: boolean): void {
    this.group.visible = shown;
    if (!shown) return;
    if (!this.sources.length && !this.group.children.length) return;
    model.updateMatrixWorld();
    const n = this.sources.length, sig = new Float64Array(n * 17);
    this.sources.forEach((s, i) => {
      let on = true;
      for (let p: THREE.Object3D | null = s; p && p !== model; p = p.parent) if (!p.visible) { on = false; break; }
      sig[i * 17] = on ? 1 : 0;
      if (on) sig.set(s.matrixWorld.elements, i * 17 + 1);
    });
    // which plants are to be drawn again: moved, or another object (an edit sends the changed plant anew)
    const again: number[] = [];
    let fits = n === this.drawn.length && sig.length === this.seen.length;
    for (let i = 0; i < n && fits; i++) {
      const s = this.sources[i]!, was = this.drawn[i]!, on = sig[i * 17] === 1;
      if (on !== !!was) { fits = false; break; }
      if (!on) continue;
      let moved = s.geometry !== was.geometry;
      for (let k = 1; k < 17 && !moved; k++) if (sig[i * 17 + k] !== this.seen[i * 17 + k]) moved = true;
      if (!moved) continue;
      if (!this.fitsIn(s, was)) fits = false;
      else again.push(i);
    }
    if (fits && !again.length) return;
    this.seen = sig;
    root.updateMatrixWorld();
    const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    if (!fits) return this.build(toRoot);
    // the same plants, some of them elsewhere or made again with as many corners: only theirs are written
    this.work.patched++;
    const moved = !sameNumbers(this.rooted, toRoot.elements);
    this.rooted = [...toRoot.elements];
    for (let i = 0; i < n; i++) {
      const was = this.drawn[i];
      if (!was || (!moved && !again.includes(i))) continue;
      const s = this.sources[i]!;
      was.mesh = s; was.geometry = s.geometry; was.at = [...s.matrixWorld.elements];
      this.write(s, was.spans, toRoot, true);
    }
    this.flush(false);
  }

  /** The groups of a plant as the batch draws them: material, first corner, how many. */
  private groupsOf(s: THREE.Mesh): { of: THREE.Material; from: number; count: number }[] {
    const g = s.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute, total = g.index ? g.index.count : pos.count;
    const mats = Array.isArray(s.material) ? s.material : [s.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const out: { of: THREE.Material; from: number; count: number }[] = [];
    for (const gr of groups) {
      const m = mats[gr.materialIndex ?? 0];
      if (m) out.push({ of: m, from: gr.start, count: Math.max(0, Math.min(gr.start + gr.count, total) - gr.start) });
    }
    return out;
  }

  /** Would the plant, as it is now, fill exactly the places it was drawn into? */
  private fitsIn(s: THREE.Mesh, was: Drawn): boolean {
    const now = this.groupsOf(s);
    if (now.length !== was.spans.length) return false;
    for (let k = 0; k < now.length; k++) {
      const a = now[k]!, b = was.spans[k]!;
      if (a.of !== b.of || a.count !== b.count || a.from !== b.from || this.owned.get(a.of)?.version !== a.of.version) return false;
    }
    return true;
  }

  /** The plant's corners, normals and shade into its places. */
  private write(s: THREE.Mesh, spans: Span[], toRoot: THREE.Matrix4, grow = false): void {
    this.work.written++;
    M.multiplyMatrices(toRoot, s.matrixWorld);
    N.getNormalMatrix(M);
    const g = s.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute, nrm = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    v.setFromMatrixPosition(M);
    plantTint(v.x, v.y, tint);
    for (const sp of spans) {
      const b = this.buffers.get(sp.of)!, round = grow ? b.mesh.geometry.boundingSphere : null;
      const c = BARK.has(String(sp.of.userData.key)) ? WHITE : tint;
      let o = sp.start * 3;
      for (let k = sp.from; k < sp.from + sp.count; k++, o += 3) {
        const q = g.index ? g.index.getX(k) : k;
        v.fromBufferAttribute(pos, q).applyMatrix4(M);
        b.pos[o] = v.x; b.pos[o + 1] = v.y; b.pos[o + 2] = v.z;
        round?.expandByPoint(v);
        if (nrm) { n3.fromBufferAttribute(nrm, q).applyMatrix3(N).normalize(); b.nrm[o] = n3.x; b.nrm[o + 1] = n3.y; b.nrm[o + 2] = n3.z; }
        else { b.nrm[o] = 0; b.nrm[o + 1] = 0; b.nrm[o + 2] = 1; }
        b.col[o] = c.r; b.col[o + 1] = c.g; b.col[o + 2] = c.b;
      }
      b.touched = true;
    }
  }

  /** What was written goes to the graphics card with the next frame. `whole`: the ball round a mesh (what decides
   *  whether it is in view) is worked out from all its corners; else write() has widened it round what it wrote, which
   *  leaves it a little large after a plant moved inwards: drawn when it need not be, never the other way. */
  private flush(whole = true): void {
    for (const b of this.buffers.values()) {
      if (!b.touched) continue;
      b.touched = false;
      const geo = b.mesh.geometry;
      for (const name of ['position', 'normal', 'color']) (geo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
      if (whole || !geo.boundingSphere) geo.computeBoundingSphere();
    }
  }

  /** The batch's material for one of the plants' materials: the one it has, unless the plants' own was changed. */
  private materialFor(m: THREE.Material): THREE.Material {
    const have = this.owned.get(m);
    if (have && have.version === m.version) return have.mat;
    have?.mat.dispose();
    const mat = m.clone() as THREE.MeshStandardMaterial;
    mat.vertexColors = true;
    if (m.userData.cover === 'leaf') patchNature(mat, 'leaf');
    this.owned.set(m, { mat, version: m.version });
    this.work.materials++;
    return mat;
  }

  private clear(): void {
    for (const c of [...this.group.children]) { (c as THREE.Mesh).geometry.dispose(); this.group.remove(c); }
    this.buffers = new Map();
    this.drawn = [];
  }

  private build(toRoot: THREE.Matrix4): void {
    // what was drawn, to copy from: a plant that stands as it stood is the same numbers (one tree deleted of a
    // hundred: the others are not worked out again)
    // By where it stands, then held against its corners: an edit that takes one tree away sends the trees after it
    // again (their place in the file is in their label), as other objects of the same numbers.
    const was = new Map<string, Drawn[]>(), old = this.buffers;
    if (sameNumbers(this.rooted, toRoot.elements)) for (const d of this.drawn) if (d) { const k = d.at.join(), l = was.get(k); if (l) l.push(d); else was.set(k, [d]); }
    this.rooted = [...toRoot.elements];
    this.buffers = new Map();
    this.clear();
    this.work.built++;
    // how much of each material, then the plants into their places
    const sizes = new Map<THREE.Material, number>();
    this.drawn = this.sources.map((s, i) => {
      if (!this.seen[i * 17]) return null;
      const spans: Span[] = [];
      for (const gr of this.groupsOf(s)) {
        const start = sizes.get(gr.of) ?? 0;
        sizes.set(gr.of, start + gr.count);
        spans.push({ of: gr.of, start, count: gr.count, from: gr.from });
      }
      return { mesh: s, geometry: s.geometry, at: [...s.matrixWorld.elements], spans };
    });
    for (const [m, count] of sizes) {
      if (!count) continue;
      const pos = new Float32Array(count * 3), nrm = new Float32Array(count * 3), col = new Float32Array(count * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(geo, this.materialFor(m));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      this.group.add(mesh);
      this.buffers.set(m, { mesh, pos, nrm, col, touched: false });
    }
    for (const d of this.drawn) {
      if (!d) continue;
      d.spans = d.spans.filter((sp) => this.buffers.has(sp.of));
      const from = was.get(d.at.join())?.find((w) => sameGeometry(w.geometry, d.geometry) && w.spans.length === d.spans.length
        && d.spans.every((sp, k) => { const o = w.spans[k]!; return o.of === sp.of && o.count === sp.count && o.from === sp.from && old.has(o.of); }));
      if (from) {
        d.spans.forEach((sp, k) => {
          const o = from.spans[k]!, a = old.get(o.of)!, b = this.buffers.get(sp.of)!, i0 = o.start * 3, i1 = (o.start + o.count) * 3;
          b.pos.set(a.pos.subarray(i0, i1), sp.start * 3);
          b.nrm.set(a.nrm.subarray(i0, i1), sp.start * 3);
          b.col.set(a.col.subarray(i0, i1), sp.start * 3);
          b.touched = true;
        });
        this.work.copied++;
      } else this.write(d.mesh, d.spans, toRoot);
    }
    this.flush();
    // the materials of plants that are gone
    for (const [m, o] of [...this.owned]) if (!this.buffers.has(m)) { o.mat.dispose(); this.owned.delete(m); }
  }

  /** How many plants are drawn by the batch, and in how many meshes (for checks). */
  stats(): { plants: number; meshes: number } {
    let plants = 0;
    for (let i = 0; i < this.sources.length; i++) if (this.seen[i * 17]) plants++;
    return { plants, meshes: this.group.children.length };
  }

  dispose(): void {
    this.clear();
    for (const o of this.owned.values()) o.mat.dispose();
    this.owned.clear();
    this.group.removeFromParent();
  }
}

/** The same corners, normals and order: the same object, or another of the same numbers. */
function sameGeometry(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
  if (a === b) return true;
  for (const name of ['position', 'normal']) {
    const x = a.getAttribute(name) as THREE.BufferAttribute | undefined, y = b.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!x !== !y || (x && y && (x.itemSize !== y.itemSize || !sameNumbers(x.array, y.array)))) return false;
  }
  if (!a.index !== !b.index || (a.index && b.index && !sameNumbers(a.index.array, b.index.array))) return false;
  return true;
}

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const M = new THREE.Matrix4(), N = new THREE.Matrix3(), v = new THREE.Vector3(), n3 = new THREE.Vector3(), tint = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
