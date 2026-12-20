// The editor's viewport: a three.js renderer with an orbit camera (the floor view and the outside
// view) and an orthographic camera from above (the plan, with a metre grid). The model sits under
// a root turned -90° about x, so everything under it is in house coordinates (z up). Walls are cut
// at the floor's `cut` height like a plan: objects above the cut (extras upper) are hidden and a
// clipping plane cuts wall objects the builder didn't split. Renders on demand.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SceneNode } from '../geom/scene.ts';
import { MaterialCache, dispose, pickInfo, toThree } from './three-scene.ts';

export type ViewMode = 'floor' | 'plan' | 'outside';
export interface FloorInfo { id: string; name: string; z: number; cut: number; height: number }

const WALL_ROLES = new Set(['walls', 'wall_upper', 'facade', 'window', 'door', 'trim']);

export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly root = new THREE.Group();           // house coordinates
  readonly overlay = new THREE.Group();        // tool previews, selection, in house coordinates
  readonly persp: THREE.PerspectiveCamera;
  readonly ortho: THREE.OrthographicCamera;
  controls: OrbitControls;
  mode: ViewMode = 'floor';
  floors: FloorInfo[] = [];
  floor = 0;
  wholeWalls = false;
  showGrid = false;
  private model = new THREE.Group();
  private mats = new MaterialCache();
  private wallMats = new MaterialCache();
  private clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
  private grid: THREE.Group | null = null;
  private dirty = true;
  private raycaster = new THREE.Raycaster();
  private framed = false;
  onRender: (() => void) | null = null;

  constructor(readonly el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color('#e9edf1');
    this.root.rotation.x = -Math.PI / 2;
    this.root.add(this.model, this.overlay);
    this.scene.add(this.root);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#8d8a80', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(-12, 25, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = sun.shadow.camera as THREE.OrthographicCamera;
    s.left = s.bottom = -30; s.right = s.top = 30; s.far = 100;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);
    this.persp = new THREE.PerspectiveCamera(45, 1, 0.05, 2000);
    this.persp.position.set(10, 18, 22);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -500, 500);
    this.ortho.up.set(0, 0, -1);                // north (house +y, world -z) is up on screen
    this.ortho.position.set(0, 100, 0);
    this.controls = this.makeControls();
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.dirty) return;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      this.onRender?.();
    };
    loop();
  }

  get camera(): THREE.Camera {
    return this.mode === 'plan' ? this.ortho : this.persp;
  }

  private makeControls(): OrbitControls {
    const c = new OrbitControls(this.mode === 'plan' ? this.ortho : this.persp, this.renderer.domElement);
    c.enableDamping = false;
    c.screenSpacePanning = true;
    if (this.mode === 'plan') {
      c.enableRotate = false;
      c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    } else {
      c.maxPolarAngle = Math.PI * 0.495;
    }
    c.addEventListener('change', () => this.requestRender());
    return c;
  }

  requestRender(): void {
    this.dirty = true;
  }

  resize(): void {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.fitOrtho();
    this.requestRender();
  }

  private fitOrtho(): void {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    const half = (this.ortho.top - this.ortho.bottom) / 2 || 10;
    this.ortho.left = (-half * w) / h;
    this.ortho.right = (half * w) / h;
    this.ortho.top = half;
    this.ortho.bottom = -half;
    this.ortho.updateProjectionMatrix();
  }

  /** Show a newly built model (one root per floor plus the site). */
  setModel(nodes: SceneNode[]): void {
    for (const c of [...this.model.children]) {
      this.model.remove(c);
      dispose(c);
    }
    for (const n of nodes) this.model.add(this.convert(n));
    this.updateVisibility();
    if (!this.framed) {
      this.framed = true;
      this.frame();
    }
  }

  /** Replace the roots of some floors only (the floors that changed). */
  replaceFloors(nodes: SceneNode[], changed: Set<string>): void {
    const keep = new Map<string, THREE.Object3D>();
    for (const c of this.model.children) {
      const key = c.userData.floor !== undefined ? String(c.userData.floor) : 'site';
      if (!changed.has(key)) keep.set(key, c);
    }
    for (const c of [...this.model.children]) {
      this.model.remove(c);
      const key = c.userData.floor !== undefined ? String(c.userData.floor) : 'site';
      if (!keep.has(key)) dispose(c);
    }
    for (const n of nodes) {
      const key = n.extras?.floor !== undefined ? String(n.extras.floor) : 'site';
      this.model.add(keep.get(key) ?? this.convert(n));
    }
    this.updateVisibility();
    if (!this.framed) {
      this.framed = true;
      this.frame();
    }
  }

  /** Frame the next model shown (a newly opened house). */
  reframe(): void {
    this.framed = false;
  }

  private convert(n: SceneNode): THREE.Object3D {
    const obj = toThree(n, this.mats);
    // wall objects get their own materials, which carry the cut's clipping plane
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !WALL_ROLES.has(String(o.userData.role))) return;
      const list = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => this.clipped(x as THREE.MeshStandardMaterial));
      m.material = Array.isArray(m.material) ? list : list[0];
    });
    return obj;
  }

  private clipCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  private clipped(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    let c = this.clipCache.get(m);
    if (!c) {
      c = m.clone();
      c.clippingPlanes = [this.clip];
      c.userData = m.userData;
      this.clipCache.set(m, c);
    }
    return c;
  }

  setFloors(floors: FloorInfo[]): void {
    this.floors = floors;
    if (this.floor >= floors.length) this.floor = Math.max(0, floors.length - 1);
    this.updateVisibility();
  }

  setMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    const target = this.controls.target.clone();
    this.controls.dispose();
    this.mode = mode;
    this.controls = this.makeControls();
    this.controls.target.copy(target);
    if (mode === 'plan') {
      this.ortho.position.set(target.x, this.floorZ() + 100, target.z);
      this.ortho.lookAt(target.x, this.floorZ(), target.z);
    }
    this.controls.update();
    this.updateVisibility();
    if (this.framed) this.frame();
  }

  floorZ(): number {
    return this.floors[this.floor]?.z ?? 0;
  }

  /** The cut, whole walls, which floors show, the grid. */
  updateVisibility(): void {
    const f = this.floors[this.floor];
    const outside = this.mode === 'outside';
    const whole = this.wholeWalls || outside;
    this.clip.constant = whole || !f ? 1e6 : f.z + f.cut + 0.003;   // just above the cap, which the builder puts at the cut
    const index = new Map(this.floors.map((x, i) => [x.id, i]));
    for (const root of this.model.children) {
      const fid = root.userData.floor;
      const i = fid !== undefined ? index.get(String(fid)) ?? 0 : -1;
      root.visible = outside || fid === undefined || i <= this.floor;
      root.traverse((o) => {
        if (o === root) return;
        const x = o.userData;
        if (x.exterior) o.visible = outside;
        else if (x.upper) o.visible = whole || (x.upper === 2);
        else if (x.role === 'ground_item' || x.role === 'ground') o.visible = outside || this.floorZ() >= -0.01;   // not over a basement
      });
    }
    this.updateGrid();
    this.requestRender();
  }

  private updateGrid(): void {
    const show = this.mode === 'plan' || this.showGrid;
    if (this.grid) {
      this.root.remove(this.grid);
      this.grid.traverse((o) => (o as THREE.LineSegments).geometry?.dispose());
      this.grid = null;
    }
    if (!show) return;
    const box = this.modelBox();
    const x0 = Math.floor(box.min.x) - 2, x1 = Math.ceil(box.max.x) + 2, y0 = Math.floor(box.min.y) - 2, y1 = Math.ceil(box.max.y) + 2;
    const fine: number[] = [], bold: number[] = [];
    const z = this.floorZ() + 0.012;
    for (let x = x0; x <= x1; x++) (x % 5 === 0 ? bold : fine).push(x, y0, z, x, y1, z);
    for (let y = y0; y <= y1; y++) (y % 5 === 0 ? bold : fine).push(x0, y, z, x1, y, z);
    const g = new THREE.Group();
    for (const [pts, color, opacity] of [[fine, '#7a8794', 0.35], [bold, '#4d5a66', 0.6]] as [number[], string, number][]) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })));
    }
    g.renderOrder = 1;
    this.grid = g;
    this.root.add(g);
  }

  /** The bounding box of the house (floors, not the garden), in house coordinates. */
  modelBox(): THREE.Box3 {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    for (const r of this.model.children) {
      if (r.userData.floor === undefined) continue;
      r.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || o.userData.exterior) return;
        m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).applyMatrix4(inv);
        box.union(b);
      });
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 3));
    return box;
  }

  /** Look at the whole house. */
  frame(): void {
    const b = this.modelBox();
    const c = b.getCenter(new THREE.Vector3());
    const size = b.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.y, 4);
    const target = new THREE.Vector3(c.x, this.floorZ(), -c.y);       // to world (y up)
    this.controls.target.copy(target);
    if (this.mode === 'plan') {
      const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
      const half = Math.max(size.y / 2, ((size.x / 2) * h) / w) * 1.15 + 1;
      this.ortho.top = half; this.ortho.bottom = -half;
      this.ortho.zoom = 1;
      this.fitOrtho();
      this.ortho.position.set(target.x, target.y + 100, target.z);
    } else {
      const d = r * (this.mode === 'outside' ? 2.3 : 1.5);
      this.persp.position.set(target.x - d * 0.25, target.y + d * 0.95, target.z + d * 0.75);
    }
    this.controls.update();
    this.requestRender();
  }

  // --- picking -------------------------------------------------------------------------------

  private ndc(ev: { clientX: number; clientY: number }): THREE.Vector2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  }

  /** Where the pointer meets the plane z (house coordinates, default: the current floor). */
  floorPoint(ev: { clientX: number; clientY: number }, z = this.floorZ()): [number, number] | null {
    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -z);
    const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return hit ? [hit.x, -hit.z] : null;
  }

  /** The nearest visible object under the pointer that has src or uid, with the hit point (house coordinates). */
  pick(ev: { clientX: number; clientY: number }, filter?: (x: Record<string, any>) => boolean): { obj: THREE.Object3D; extras: Record<string, any>; point: [number, number, number] } | null {
    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    const hits = this.raycaster.intersectObjects(this.model.children, true);
    const clipY = this.clip.constant;
    for (const h of hits) {
      if (!visible(h.object)) continue;
      if (WALL_ROLES.has(String(h.object.userData.role)) && h.point.y > clipY + 1e-3) continue;
      const info = pickInfo(h.object);
      if (!info || (filter && !filter(info.extras))) continue;
      return { ...info, point: [h.point.x, -h.point.z, h.point.y] };
    }
    return null;
  }

  /** All objects whose extras match (every part of a wall shares its src). */
  objectsWhere(pred: (x: Record<string, any>) => boolean): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    this.model.traverse((o) => { if (o.userData && pred(o.userData)) out.push(o); });
    return out;
  }

  /** Screen position (CSS pixels in the viewport) of a house point. */
  toScreen(p: [number, number, number]): [number, number] {
    const v = new THREE.Vector3(p[0], p[2], -p[1]).project(this.camera);
    return [((v.x + 1) / 2) * this.el.clientWidth, ((1 - v.y) / 2) * this.el.clientHeight];
  }

  /** How many metres one screen pixel is near the target (for snapping tolerances). */
  metresPerPixel(): number {
    if (this.mode === 'plan') return (this.ortho.top - this.ortho.bottom) / this.ortho.zoom / (this.el.clientHeight || 1);
    const d = this.persp.position.distanceTo(this.controls.target);
    return (2 * d * Math.tan((this.persp.fov * Math.PI) / 360)) / (this.el.clientHeight || 1);
  }
}

function visible(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}
