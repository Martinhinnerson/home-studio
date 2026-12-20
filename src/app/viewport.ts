// The editor's viewport: a three.js renderer with an orbit camera (the floor view and the outside
// view) and an orthographic camera from above (the plan, with a metre grid). The model sits under
// a root turned -90° about x, so everything under it is in house coordinates (z up). The builder
// cuts the walls at each floor's `cut` (the parts above it carry extras upper), so the floor views
// only hide those parts (updateVisibility). Renders on demand.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MaterialCache, dispose, floorOf, pickInfo, toThree } from './three-scene.ts';
import type { WireNode, WireRoot } from './wire.ts';

export type ViewMode = 'floor' | 'plan' | 'outside';
const HOUSE_ROLES = new Set(['walls', 'wall_upper', 'floor', 'stairs']);
export interface FloorInfo { id: string; name: string; z: number; cut: number; height: number }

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
  private roots = new Map<string, { obj: THREE.Object3D; hash: string }>();
  private mats = new MaterialCache();
  private plate = new THREE.MeshBasicMaterial({ visible: false });
  private grid: THREE.Group | null = null;
  private dirty = true;
  private raycaster = new THREE.Raycaster();
  private framed = false;
  onRender: (() => void) | null = null;

  constructor(readonly el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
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

  /** Show a build: each floor root that came with its model replaces the one shown; the others stay.
   *  False when a root came without its model and the one shown isn't the same build (the caller then
   *  asks for every root again). */
  applyRoots(roots: WireRoot[]): boolean {
    for (const r of roots) if (!r.node && this.roots.get(r.key)?.hash !== r.hash) return false;
    const next = new Map(roots.map((r) => [r.key, r]));
    for (const [k, v] of [...this.roots]) {
      if (next.get(k) && !next.get(k)!.node) continue;
      this.model.remove(v.obj);
      dispose(v.obj);
      this.roots.delete(k);
    }
    for (const r of roots) {
      if (!r.node) continue;
      const obj = this.convert(r.node);
      this.roots.set(r.key, { obj, hash: r.hash });
      this.model.add(obj);
    }
    this.mats.prune(this.model.children);
    this.updateVisibility();
    if (!this.framed) {
      this.framed = true;
      this.frame();
    }
    return true;
  }

  /** Take every floor root away (a new house is opened). */
  clearModel(): void {
    for (const v of this.roots.values()) {
      this.model.remove(v.obj);
      dispose(v.obj);
    }
    this.roots.clear();
    this.mats.prune([]);
    this.requestRender();
  }

  /** Frame the next model shown (a newly opened house). */
  reframe(): void {
    this.framed = false;
  }

  /** The geometries and materials held (for checking that rebuilds don't leak). */
  memory(): { geometries: number; materials: number; roots: number } {
    let geometries = 0;
    this.model.traverse((o) => { if ((o as THREE.Mesh).isMesh) geometries++; });
    return { geometries, materials: this.mats.size, roots: this.roots.size };
  }

  private convert(n: WireNode): THREE.Object3D {
    const obj = toThree(n, this.mats);
    // a room's plate (the card lights it while someone is in the room): not drawn, but it picks the room
    obj.traverse((o) => {
      if (o.userData.room === undefined || !(o as THREE.Mesh).isMesh) return;
      const m = o as THREE.Mesh;
      m.material = this.plate;
      m.castShadow = m.receiveShadow = false;
    });
    return obj;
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

  /** What shows, as the Home Assistant card shows it. The builder has split the walls at the cut:
   *  the parts above it (extras upper) are hidden in the floor views and shown with whole walls; the
   *  floors above the one looked at are hidden; a floor's exterior (roofs, gables) and the outer
   *  walls' upper parts (shell) show only from outside, where outer doors stand at full height (stretch). */
  updateVisibility(): void {
    const outside = this.mode === 'outside';
    const index = new Map(this.floors.map((x, i) => [x.id, i]));
    const below = this.floorZ() >= -0.01;
    for (const root of this.model.children) {
      const fid = root.userData.floor;
      const i = fid !== undefined ? index.get(String(fid)) ?? -1 : -1;
      const own = i === this.floor;
      root.visible = outside || i <= this.floor;
      const whole = !outside && this.wholeWalls && own;
      const walk = (o: THREE.Object3D, ext: boolean) => {
        const x = o.userData;
        if (x.exterior !== undefined) {
          o.visible = outside;
          for (const c of o.children) walk(c, true);
          return;
        }
        if (!ext) {
          if (x.upper) o.visible = outside ? !!x.shell : whole && !x.ceiling;
          else if (x.room !== undefined) o.visible = !outside;
          else if (x.role === 'ground_item' || x.role === 'ground') o.visible = outside || below;   // not over a basement
        }
        if (x.stretch) o.scale.z = outside || whole ? Number(x.stretch) : 1;
        for (const c of o.children) walk(c, ext);
      };
      for (const c of root.children) walk(c, false);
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

  /** The bounding box of the house (its walls and floors, not the garden, roofs or things outside), in house coordinates. */
  modelBox(): THREE.Box3 {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const add = (m: THREE.Mesh) => {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).applyMatrix4(inv));
    };
    const meshes: THREE.Mesh[] = [];
    for (const r of this.model.children) if (r.userData.floor !== undefined) r.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    for (const m of meshes) if (HOUSE_ROLES.has(String(m.userData.role)) || m.userData.room !== undefined) add(m);
    if (box.isEmpty()) for (const m of meshes) if (m.userData.role !== 'ground' && m.userData.role !== 'ground_item') add(m);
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

  /** The nearest visible object under the pointer that tells what it is (src or uid, or a wall's or
   *  window's shared object: extras.wallPart), with the hit point (house coordinates). In the floor
   *  views only the floor looked at (and the garden) can be picked. */
  pick(ev: { clientX: number; clientY: number }, filter?: (x: Record<string, any>) => boolean): { obj: THREE.Object3D; extras: Record<string, any>; point: [number, number, number] } | null {
    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    const hits = this.raycaster.intersectObjects(this.model.children, true);
    const fid = this.floors[this.floor]?.id;
    for (const h of hits) {
      if (!visible(h.object)) continue;
      const info = pickInfo(h.object);
      if (!info) continue;
      if (this.mode !== 'outside' && info.extras.role !== 'ground_item' && floorOf(info.obj) !== fid) continue;
      if (filter && !filter(info.extras)) continue;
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
