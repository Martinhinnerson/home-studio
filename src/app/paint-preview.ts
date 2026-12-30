// The colour on the part before the click (#1010): while Paint points at something in 3D, what a click would paint is
// drawn over it in the new colour. Nothing of the house or of the drawn model is changed: the faces are copied into a
// mesh of their own that no pick finds, and it is gone with `clearPaint`, any key and any press. Fetched with import().
//
//   const p = new PaintPreview(ed);   p.showPaint({ clicked, material, reach });   p.clearPaint();   p.close();
// Call showPaint when what is under the pointer changes, not for each move: a wall's place along it is part of what is asked.
//
// What to draw comes from the `paint` command itself (`preview: true`), so it is what a click would do and no more. A wall's
// faces are a piece of a mesh all the floor's walls share: the triangles in the face's plane, cut at the part's ends, as
// the builder finds them (geom/floor.ts finish). A floor is an object of its own. On a piece of furniture the part is what
// is drawn in the material the part has now; when another part has the same one they cannot be told apart, and then
// nothing is drawn: the outline says enough. The same for the original, and for doors, stairs and roofs.
// test/paint-preview.test.ts holds it against the built house, triangle by triangle.
import * as THREE from 'three';
import { paint } from '#paint';
import { paintParts, wholePiece } from '../core/paint-parts.ts';
import type { PaintChange } from '../core/ops/paint.ts';
import type { House } from '../core/spec.ts';
import { sideNormal, type FaceSide } from '../geom/face-segment.ts';
import { Materials } from '../geom/materials.ts';
import { outerSide } from '../geom/outer-side.ts';
import { analyzeWalls } from '../geom/wall-graph.ts';
import type { Editor } from './editor.ts';
import { command, lockedOf, type Clicked, type Reach } from './paint-reach.ts';
import { floorOf } from './three-scene.ts';

export interface PaintShow { clicked: Clicked; material: string; reach: Reach }
/** Triangles to draw over `mesh`, in its own coordinates. */
export interface Faces { mesh: THREE.Mesh; pos: number[]; nrm: number[] }

/** So many things at most: past that a click still paints them all, and the outline tells. */
const MOST = 60;
/** Their other parts are drawn in the same material without being named: no telling them apart. */
const UNSURE = new Set(['wood_stove', 'dishwasher']);
const SKIN = 0.04, NEAR = 0.003;

type V = [number, number, number];
/** The part of a triangle with `lo <= u(p) <= hi`, as triangles. */
function cut(tri: V[], u: (p: V) => number, lo: number, hi: number): V[][] {
  let poly = tri;
  for (const [sign, end] of [[1, lo], [-1, hi]] as const) {
    if (!Number.isFinite(end)) continue;
    const next: V[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!, a = sign * (u(p) - end), b = sign * (u(q) - end);
      if (a >= -1e-6) next.push(p);
      if (a > 1e-6 && b < -1e-6 || a < -1e-6 && b > 1e-6) { const k = a / (a - b); next.push([0, 1, 2].map((c) => p[c]! + (q[c]! - p[c]!) * k) as V); }
    });
    poly = next;
    if (poly.length < 3) return [];
  }
  return poly.slice(2).map((p, i) => [poly[0]!, poly[i + 1]!, p]);
}

const WALLS = new Set(['walls', 'wall_upper', 'facade']);
/** Every triangle of a mesh, with its material: the corners' index. */
function* triangles(mesh: THREE.Mesh, only?: (m: THREE.Material) => boolean): Generator<number> {
  const mats = [mesh.material].flat();
  for (const g of mesh.geometry.groups) if (!only || only(mats[g.materialIndex ?? 0]!)) for (let i = g.start; i < g.start + g.count; i += 3) yield i;
}

/** What of the drawn model has another colour after these changes; null when it cannot be shown truly. `model` is in house
 *  coordinates under its parent, as Viewport.model is. */
export function facesOf(model: THREE.Object3D, house: House, raw: any, changes: PaintChange[], find: (uid: string) => any): Faces[] | null {
  if (!changes.length || changes.length > MOST) return null;
  model.updateWorldMatrix(true, true);
  const home = new THREE.Matrix4().copy(model.matrixWorld).invert(), out: Faces[] = [], meshes: THREE.Mesh[] = [];
  model.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const infoOf = (o: THREE.Object3D | null): Record<string, any> => { for (; o && o !== model; o = o.parent) if (o.userData.uid || o.userData.src || o.userData.over) return o.userData; return {}; };

  // --- wall faces, all of a floor in one go
  const faces = changes.filter((c) => c.part === 'face'), floors = new Map<string, PaintChange[]>();
  for (const c of faces) { const f = c.ref.replace(/\.walls\[\d+\]$/, ''); floors.set(f, [...floors.get(f) ?? [], c]); }
  for (const [fid, list] of floors) {
    const fl = house.floors.find((f) => String(f.id) === fid);
    if (!fl) return null;
    const graph = analyzeWalls(fl.walls), planes: { n: [number, number]; at: number; o: [number, number]; d: [number, number]; lo: number; hi: number; bands: any[]; a: number }[] = [];
    for (const c of list) {
      const wi = fl.walls.findIndex((w) => w.src === c.ref), w = fl.walls[wi], g = graph.segments[wi];
      if (!w || !g || g.arc) return null;                                        // a curved wall has no one plane
      const N = sideNormal(g.dir, c.side as FaceSide), out = w.outer && !!fl.facade && w.angle == null && outerSide(fl, w) === c.side;
      if (w.outer && fl.facade && w.angle != null) return null;
      const at = g.a[0] * N[0] + g.a[1] * N[1] + g.thickness / 2 + (out ? SKIN : 0), past = (e: number) => e + (out ? SKIN : 0) + 1e-3;
      planes.push({ n: N, at, o: g.a, d: g.dir, lo: c.a! < 1e-3 ? -past(g.ext[0]) : c.a!, hi: c.b! > g.length - 1e-3 ? g.length + past(g.ext[1]) : c.b!, a: g.a[0] * g.dir[0] + g.a[1] * g.dir[1],
        bands: (((w as any).bands ?? {})[c.side!] ?? []).filter((b: any) => b.z0 != null || b.z1 != null) });
    }
    const v = new THREE.Vector3(), n = new THREE.Vector3(), toHouse = new THREE.Matrix4(), back = new THREE.Matrix4(), turn = new THREE.Matrix3();
    for (const mesh of meshes) {
      if (!WALLS.has(String(mesh.userData.role)) || floorOf(mesh) !== fid || /^roof/.test(String(mesh.userData.src ?? ''))) continue;   // the roof's gable stands in the wall's plane, and is not the wall
      toHouse.multiplyMatrices(home, mesh.matrixWorld);
      back.copy(toHouse).invert();
      turn.getNormalMatrix(toHouse);
      const p = mesh.geometry.attributes.position!, q = mesh.geometry.attributes.normal!, f: Faces = { mesh, pos: [], nrm: [] };
      for (const i of triangles(mesh)) {
        n.fromBufferAttribute(q as THREE.BufferAttribute, i).applyMatrix3(turn).normalize();
        if (Math.abs(n.z) > 0.3) continue;
        let tri: V[] | null = null;
        for (const s of planes) {
          if (n.x * s.n[0] + n.y * s.n[1] < 0.9) continue;
          tri ??= [0, 1, 2].map((k) => v.fromBufferAttribute(p as THREE.BufferAttribute, i + k).applyMatrix4(toHouse).toArray() as V);
          if (tri.some((c) => Math.abs(c[0] * s.n[0] + c[1] * s.n[1] - s.at) > NEAR) || Math.max(...tri.map((c) => c[2])) <= fl.z + 0.001) continue;
          // tiles or a dado at a height of their own stay over the paint
          if (s.bands.some((b) => tri!.every((c) => c[2] - fl.z >= (b.z0 ?? -Infinity) - 1e-4 && c[2] - fl.z <= (b.z1 ?? Infinity) + 1e-4))) continue;
          for (const t of cut(tri, (c) => c[0] * s.d[0] + c[1] * s.d[1] - s.a, s.lo, s.hi)) for (const c of t) { f.pos.push(...v.fromArray(c).applyMatrix4(back).toArray()); f.nrm.push(q.getX(i), q.getY(i), q.getZ(i)); }
        }
      }
      if (f.pos.length) out.push(f);
    }
  }

  // --- floors and pieces: objects of their own
  for (const c of changes) {
    if (c.part === 'face') continue;
    const now = c.from;
    let mine: THREE.Mesh[];
    if (c.part === 'floor') {
      const [fid, key] = c.ref.split('/'), room = house.floors.find((f) => String(f.id) === fid)?.rooms.find((r) => r.key === key);
      mine = meshes.filter((m) => m.userData.role === 'floor' && m.userData.src === room?.src);
    } else {
      const item = find(c.ref);
      if (!item || !now) return null;
      const whole = wholePiece(item, raw), feature = item.points && !item.at;
      if (feature || UNSURE.has(whole.type)) return null;
      const list = paintParts(whole, { models: house.models, style: raw.defaults?.furniture });
      if (list.some((x) => x.part !== c.part && x.now === now)) return null;
      mine = meshes.filter((m) => { const x = infoOf(m); return x.uid === c.ref || String(x.uid ?? '').startsWith(`${c.ref}/`) || Array.isArray(x.over) && x.over.includes(c.ref); });
    }
    const shades = [now, `${now} shade`], is = (m: THREE.Material) => { const k = String(m.userData.key ?? ''); return shades.includes(k) || k.startsWith(`shade:${now}:`); };
    let any = false;
    for (const mesh of mine) {
      if (out.some((f) => f.mesh === mesh)) { any = true; continue; }            // a worktop several cabinets share
      const f: Faces = { mesh, pos: [], nrm: [] }, p = mesh.geometry.attributes.position!, q = mesh.geometry.attributes.normal!;
      for (const i of triangles(mesh, c.part === 'floor' ? undefined : is)) for (let k = i; k < i + 3; k++) { f.pos.push(p.getX(k), p.getY(k), p.getZ(k)); f.nrm.push(q.getX(k), q.getY(k), q.getZ(k)); }
      if (f.pos.length) { out.push(f); any = true; }
    }
    if (!any && c === changes[0]) return null;
  }
  return out.length ? out : null;
}

export class PaintPreview {
  private group = new THREE.Group();
  private key = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly off = (): void => this.clearPaint();
  private readonly rebuilt = (what: string): void => { if (what === 'model') this.clearPaint(); };
  constructor(private ed: Editor) {
    this.group.name = 'paint-preview';
    ed.vp.root.add(this.group);
    // before a click, a shortcut (save, undo, X), a menu: whatever it is, it sees the house as it is
    window.addEventListener('pointerdown', this.off, true);
    window.addEventListener('keydown', this.off, true);
    ed.on(this.rebuilt);
  }

  /** Is anything drawn (for checks)? */
  get shown(): number { return this.group.children.length; }

  /** Point at this: the colour comes when the pointer has rested a moment, so moving costs nothing. */
  showPaint(o: PaintShow): void {
    const { ed } = this, key = JSON.stringify([ed.revision, o.material, o.reach, o.clicked.at]);
    if (key === this.key) return;
    this.clearPaint();
    if (!o.material || ed.vp.mode === 'plan' || ed.alternative || matchMedia('(pointer: coarse)').matches) return;
    this.key = key;
    this.timer = setTimeout(() => { this.timer = null; this.draw(o); }, 60);
  }

  clearPaint(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.key = '';
    if (!this.group.children.length) return;
    for (const m of this.group.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.group.clear();
    this.ed.vp.requestRender();
  }

  close(): void {
    this.clearPaint();
    this.group.removeFromParent();
    this.ed.off(this.rebuilt);
    window.removeEventListener('pointerdown', this.off, true);
    window.removeEventListener('keydown', this.off, true);
  }

  private draw({ clicked, material, reach }: PaintShow): void {
    const { ed } = this, house = ed.ready ? ed.house : null;
    if (!house || !ed.doc) return;
    let faces: Faces[] | null = null;
    try {
      const r = paint(ed.doc, { ...command(clicked, material, clicked.noRoom && reach === 'room' ? 'this' : reach, lockedOf(ed)), preview: true });
      faces = facesOf(ed.vp.model, house, ed.raw, r.changes, (uid) => ed.doc!.findItem(uid)?.item);
    } catch { /* the click says why */ }
    if (!faces) return;
    const m = new Materials(house.materials, true).get(material);
    for (const f of faces) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(f.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(f.nrm, 3));
      const mat = new THREE.MeshStandardMaterial({ color: m.color, roughness: m.rough, metalness: m.metal, transparent: m.alpha < 1, opacity: m.alpha, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
      if (f.mesh.userData.cutPatched) ed.vp.cutaway.patch(mat);                 // a lowered wall
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
      mesh.matrixWorld.copy(f.mesh.matrixWorld);
      this.group.add(mesh);
    }
    ed.vp.requestRender();
  }
}
