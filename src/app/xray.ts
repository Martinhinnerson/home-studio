// X-ray (#337): while it is on, walls, roofs, the slabs above and big furniture are drawn see-through, so
// what is behind them shows, and a click goes through them. It sits on top of the view (cutaway, layers,
// hidden things): meshes get an override material and get their own one back, nothing is written to the
// house, the undo history or the settings. What is selected stays solid; a selected wall or opening has no
// mesh of its own, so the solid copy of the shared wall meshes is clipped to its outline.
// The keys and the button: xray-ui.ts.

import * as THREE from 'three';
import type { Mark } from './highlight.ts';

/** The keys that hold X-ray on, by place (KeyboardEvent.code): the key left of 1 (§ on Swedish keyboards,
 *  ` on US ones). ISO Mac keyboards report that key as IntlBackslash. X itself flips a door. */
export const XRAY_CODES = new Set(['Backquote', 'IntlBackslash']);

export const isXrayKey = (e: { code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean =>
  XRAY_CODES.has(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey;

/** What holds X-ray on: the key, a finger on the button, or a toggle (keyboard, screen reader, command). */
export class Sources {
  key: string | null = null;
  pointer: number | null = null;
  latched = false;
  get on(): boolean { return this.key !== null || this.pointer !== null || this.latched; }
  clear(): void { this.key = this.pointer = null; this.latched = false; }
}

/** Tall with some footprint (a wardrobe), or bulky (a sofa, a bed, a run of kitchen units). Metres. */
export function isBig(w: number, height: number, d: number): boolean {
  return (height >= 1.4 && w * d >= 0.2) || w * d * height >= 1.2;
}

/** Is a mesh of the model see-through? `role` is its own or nearest ancestor's; `above`: its floor is above
 *  the lowest one of its building, in a view that shows the house whole. */
export function seeThrough(p: { role: string; ceiling?: boolean; exterior?: boolean; above?: boolean; big?: boolean }): boolean {
  if (p.role === 'furniture') return !!p.big;
  if (p.role === 'lamp' || p.role === 'electrical' || p.role === 'ground' || p.role === 'ground_item') return false;
  if (p.exterior || p.ceiling) return true;                           // roofs, gables, ceilings
  if (p.role === 'floor' || p.role === 'base_slab' || p.role === 'balcony') return !!p.above;
  return ['walls', 'wall_upper', 'facade', 'trim', 'window', 'door', 'roof', 'ceiling', 'ceiling_low'].includes(p.role);
}

/** How far a kept wall reaches past the selected one's outline (the façade skin and trim). */
const PAD = 0.07;

/** The inward planes of a convex prism (a stand-in solid), in world coordinates, PAD outside its faces. */
export function prismPlanes(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.Plane[] | null {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  if (Math.min(size.x, size.y, size.z) < 0.005) return null;        // a flat footprint keeps nothing solid
  const pos = geometry.getAttribute('position'), index = geometry.index;
  const points = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix));
  const centre = points.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(points.length || 1);
  const planes: THREE.Plane[] = [];
  for (let i = 0; i < (index?.count ?? pos.count); i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => points[index ? index.getX(i + k) : i + k]!);
    const plane = new THREE.Plane().setFromCoplanarPoints(a!, b!, c!);
    if (plane.normal.lengthSq() < 0.5) continue;
    if (plane.distanceToPoint(centre) < 0) plane.negate();
    plane.constant += PAD;
    if (!planes.some((q) => q.normal.dot(plane.normal) > 0.999 && Math.abs(q.constant - plane.constant) < 0.002)) planes.push(plane);
  }
  return planes;
}

export interface XRayView {
  /** The floor roots. */
  model: THREE.Object3D;
  /** 3D (not the plan): X-ray can be on. */
  threeD: () => boolean;
  /** Changes when the view or the floor does: X-ray goes off then. */
  key: () => string;
  /** The house is shown whole (the Site and roof levels). */
  outside: () => boolean;
  floors: () => { id: string; z: number; building?: string | null }[];
  /** What is outlined as selected. */
  selected: () => Mark[];
  /** Where the stand-in solids are (house coordinates). */
  root: THREE.Object3D;
  /** Make a material discard a lowered wall (cutaway.ts). */
  cut: (m: THREE.Material) => void;
  redraw: () => void;
}

export class XRay {
  on = false;
  /** Whether big furniture is see-through too; `preview --xray` keeps it solid (walls and roofs only). */
  furniture = true;
  /** Called when it goes on or off, and when the view changes (the button follows). */
  onChange: () => void = () => {};
  private swapped = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private keep: THREE.Plane[][] = [];
  private readonly copies = new THREE.Group();
  /** The clipped copies of the source materials, one per selected outline. Kept from one press to the next (a new
   *  copy compiles its shader again, which takes a tenth of a second or more) until the source is disposed. */
  private copyMaterials = new Map<THREE.Material, THREE.Material[]>();
  private ghosts?: [THREE.Material, THREE.Material];
  private viewKey = '';
  private selection = '';

  constructor(private view: XRayView) {
    this.copies.name = 'xray';
    view.root.add(this.copies);
  }

  set(on: boolean): void {
    on &&= this.view.threeD();
    if (on === this.on) return;
    this.on = on;
    if (on) {
      this.viewKey = this.view.key();
      this.apply();
    } else this.restore();
    this.view.redraw();
    this.onChange();
  }

  /** After the model or what shows of it changed (`model`), or before a frame or a pick (the selection). */
  sync(model = false): void {
    if (this.on && this.view.key() !== this.viewKey) return this.set(false);
    if (this.on && (model || this.signature() !== this.selection)) this.apply();
    if (model) this.onChange();
  }

  /** Give every mesh its own material back (before the model is changed or freed; `sync(true)` goes on). */
  restore(): void {
    for (const [mesh, material] of this.swapped) mesh.material = material;
    this.swapped.clear();
    this.copies.clear();
    this.keep = [];
    this.selection = '';
  }

  /** A pick goes through this mesh here. */
  passes(object: THREE.Object3D, point: THREE.Vector3): boolean {
    return this.swapped.has(object as THREE.Mesh) && !this.keep.some((v) => v.every((p) => p.distanceToPoint(point) >= 0));
  }

  private signature(): string {
    return this.view.selected().flatMap((m) => m.meshes).map((m) => {
      if (!m.userData.solid) return m.uuid;
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      return [...b.min.toArray(), ...b.max.toArray()].map((n) => n.toFixed(3)).join(',');
    }).join('|') || '-';
  }

  private apply(): void {
    this.restore();
    this.selection = this.signature();
    const solid = new Set<THREE.Object3D>(), volumes: THREE.Plane[][] = [];
    this.view.root.updateWorldMatrix(true, true);
    for (const mesh of this.view.selected().flatMap((m) => m.meshes)) {
      if (!mesh.userData.solid) { solid.add(mesh); continue; }
      const planes = prismPlanes(mesh.geometry, this.view.root.matrixWorld);
      if (planes) volumes.push(planes);
    }
    const [plain, cut] = this.ghosts ??= this.makeGhosts();
    const floors = this.view.floors(), outside = this.view.outside();
    const lowest = (building: string | null) => Math.min(...floors.filter((f) => (f.building ?? null) === building).map((f) => f.z));
    const box = new THREE.Box3(), size = new THREE.Vector3();
    const walk = (o: THREE.Object3D, at: { role: string; exterior: boolean; above: boolean; big: boolean }) => {
      const x = o.userData;
      let { role, exterior, above, big } = at;
      if (x.floor !== undefined) {
        const f = floors.find((q) => q.id === String(x.floor));
        above = outside && !!f && f.z > lowest(f.building ?? null);
      }
      if (x.exterior !== undefined) exterior = true;
      if (x.role !== undefined) {
        role = String(x.role);
        if (role === 'furniture' && at.role !== 'furniture') {       // the piece as a whole, not part by part
          box.setFromObject(o).getSize(size);
          big = this.furniture && isBig(size.x, size.y, size.z);
        }
      }
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && x.room === undefined && seeThrough({ role, exterior, above, big, ceiling: !!x.ceiling })
        && !solid.has(mesh) && [mesh.material].flat().some((m) => m.visible)) {
        this.swapped.set(mesh, mesh.material);
        this.copy(mesh, volumes);
        mesh.material = x.cutPatched ? cut : plain;
      }
      for (const c of o.children) walk(c, { role, exterior, above, big });
    };
    walk(this.view.model, { role: '', exterior: false, above: false, big: false });
    this.keep = volumes;
    this.view.redraw();
  }

  /** The solid part of a see-through mesh inside the selected walls' outlines (not in the model: a pick never
   *  meets it). Drawn with the see-through things, after the opaque pass of the ambient occlusion. */
  private copy(mesh: THREE.Mesh, volumes: THREE.Plane[][]): void {
    if (!volumes.length) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    volumes.forEach((planes, v) => {
      if (planes.some((p) => outsideOf(bounds, p))) return;
      const own = (m: THREE.Material) => {
        let list = this.copyMaterials.get(m);
        if (!list) {
          const made: THREE.Material[] = list = [];
          this.copyMaterials.set(m, made);
          const free = () => {                     // a repainted wall's old colour, a floor root taken away
            m.removeEventListener('dispose', free);
            for (const c of made) c?.dispose();
            this.copyMaterials.delete(m);
          };
          m.addEventListener('dispose', free);
        }
        let c = list[v];
        if (!c) {
          c = list[v] = m.clone();
          if (mesh.userData.cutPatched) this.view.cut(c);
          c.transparent = true;                  // after the opaque things; `depthWrite` stays
        }
        c.clippingPlanes = planes;
        return c;
      };
      const material = this.swapped.get(mesh)!;
      const copy = new THREE.Mesh(mesh.geometry, Array.isArray(material) ? material.map(own) : own(material));
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(this.view.root.matrixWorld).invert().multiply(mesh.matrixWorld);
      copy.renderOrder = -1;
      copy.visible = shown(mesh);
      this.copies.add(copy);
    });
  }

  private makeGhosts(): [THREE.Material, THREE.Material] {
    const make = () => new THREE.MeshStandardMaterial({
      name: 'xray', color: 0x7f9fc2, roughness: 0.7, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide,
    });
    const cut = make();
    this.view.cut(cut);
    return [make(), cut];
  }
}

/** All of the box on the far side of an inward plane. */
function outsideOf(box: THREE.Box3, plane: THREE.Plane): boolean {
  const p = new THREE.Vector3(plane.normal.x > 0 ? box.max.x : box.min.x, plane.normal.y > 0 ? box.max.y : box.min.y, plane.normal.z > 0 ? box.max.z : box.min.z);
  return plane.distanceToPoint(p) < 0;
}

function shown(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}
