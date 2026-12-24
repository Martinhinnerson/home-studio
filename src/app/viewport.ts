import type { Site } from '../core/spec.ts';
import { groundAt, solveTerrain, type TerrainGrid } from '../geom/terrain.ts';
import { createAO } from '../viewer/ao.ts';
// The editor's viewport: a three.js renderer with an orbit camera (the floor view and the outside
// view) and an orthographic camera from above (the plan, with a metre grid). The model sits under
// a root turned -90° about x, so everything under it is in house coordinates (z up). The builder
// cuts the walls at each floor's `cut` (the parts above it carry extras upper), so the floor views
// only hide those parts (updateVisibility). Renders on demand.

import { MetricGrid } from './grid.ts';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MaterialCache, dispose, floorOf, pickInfo, toThree } from './three-scene.ts';
import type { WireNode, WireRoot } from './wire.ts';
import type { PlanLayer } from './plan-pick.ts';
import { Cutaway, type CutWall } from './cutaway.ts';
import { Highlight } from './highlight.ts';
import { LOOK, createLook, type Look } from './look.ts';

export type ViewMode = 'floor' | 'plan';
/** The realistic view (realistic.ts): lights the scene before a frame and draws it. */
export interface Realistic {
  /** Set up this frame's light; false: this frame is the editor's own. `busy`: walls or the view are moving. */
  prepare(busy: boolean): boolean;
  draw(camera: THREE.Camera): void;
}
type AOPass = Awaited<ReturnType<typeof createAO>>;

/** Make the AO's output go over the sky already on the screen. The sky is drawn first, straight to the screen, as
 *  without AO (a background is not tone mapped there; the output pass would tone map it). The scene then goes over
 *  it, premultiplied. */
export function composeAO(pass: AOPass): void {
  pass.out.material.transparent = true;
  pass.out.material.blending = THREE.CustomBlending;
  pass.out.material.blendSrc = THREE.OneFactor;
  pass.out.material.blendDst = THREE.OneMinusSrcAlphaFactor;
  pass.out.material.blendSrcAlpha = THREE.OneFactor;
  pass.out.material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
}
const HOUSE_ROLES = new Set(['walls', 'wall_upper', 'floor', 'stairs']);
/** The perspective camera's near plane for a camera this far from its target: it follows the
 *  distance so a far view keeps its depth precision (from 120 m with a 5 cm near plane, a lawn 1 cm
 *  over the ground plate flickered through it in stripes). */
export function nearPlane(distance: number): number {
  return Math.max(0.05, distance / 200);
}

const terrainRanges = new WeakMap<TerrainGrid, [number, number]>();
function terrainRange(grid: TerrainGrid): [number, number] {
  const cached = terrainRanges.get(grid);
  if (cached) return cached;
  let low = Infinity, high = -Infinity;
  for (const h of grid.h) { low = Math.min(low, h); high = Math.max(high, h); }
  const range: [number, number] = [low, high];
  terrainRanges.set(grid, range);
  return range;
}

export interface FloorInfo { id: string; name: string; z: number; cut: number; height: number; building?: string | null; siteLamps?: Set<string>; walls?: CutWall[] }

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
  /** The Site level of the floor switcher: the whole house and the garden, drawn and edited at ground level (siteZ). */
  site = false;
  roof = false;                        // the roof level (setRoof)
  siteZ = 0;
  showContext = true;                         // 3D shows the surroundings (garden, terrain, floors below) round the floor; off: the floor alone
  wholeWalls = false;
  autoHalfWalls = true;
  showGrid = false;
  drawing = true;
  private paper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  get drafting() { return this.mode === 'plan' && this.drawing; }

  setDrawing(markup: string): void {
    this.paper.innerHTML = markup;
    this.requestRender();
  }

  /** Plan layers hidden by the user: not drawn, never picked. */
  readonly hiddenLayers = new Set<PlanLayer>(['electrical']);   // the sockets and switches: only when wanted (#435)
  /** Layers a tool is showing while it works; they go away with it unless the user has chosen since. */
  private lent = new Set<PlanLayer>();
  onLayers: () => void = () => {};
  lendLayer(layer: PlanLayer, on: boolean): void {
    if (on ? !this.hiddenLayers.has(layer) : !this.lent.has(layer)) return;
    this.setLayerVisible(layer, on);
    if (on) this.lent.add(layer);
    this.onLayers();
  }
  /** The layer picked first: the user's choice, else the tool's (autoLayer). */
  activeLayer: PlanLayer | null = null;
  autoLayer: PlanLayer | null = null;
  get pickLayer(): PlanLayer | null { return this.activeLayer ?? this.autoLayer; }

  setLayerVisible(layer: PlanLayer, on: boolean): void {
    this.lent.delete(layer);
    if (on) this.hiddenLayers.delete(layer); else this.hiddenLayers.add(layer);
    this.el.classList.toggle('hide-' + layer, !on);
    this.requestRender();
  }

  moveSymbol(uid: string, dx: number, dy: number): void {
    for (const el of this.paper.querySelectorAll<SVGElement>('[data-uid]')) {
      if (el.dataset.uid !== uid) continue;
      el.dataset.origin ??= el.getAttribute('transform') ?? '';
      el.setAttribute('transform', 'translate(' + dx + ' ' + dy + ') ' + el.dataset.origin);
    }
  }
  gridOverride: boolean | null = null;
  /** The snap step (m): the finest grid line, drawn when it is far enough apart on the screen. */
  gridStep = 0.05;
  onGrid: ((spacing: number | null) => void) | null = null;
  private model = new THREE.Group();
  private roots = new Map<string, { obj: THREE.Object3D; hash: string }>();
  private mats = new MaterialCache();
  private plate = new THREE.MeshBasicMaterial({ visible: false });
  private grid: MetricGrid;
  private dirty = true;
  private raycaster = new THREE.Raycaster();
  /** Walls between the camera and the target lower with whole walls (cutaway.ts). */
  readonly cutaway = new Cutaway();
  private cutAt = 0;
  private framed = false;
  /** A tour or video is showing (film-stage.ts): no tool overlay, selection or grid; `size` draws that many pixels. */
  filming: { size?: [number, number] } | null = null;
  setFilming(filming: Viewport['filming']): void {
    this.filming = filming;
    this.overlay.visible = !filming;
    this.renderer.setPixelRatio(filming?.size ? 1 : Math.min(2, window.devicePixelRatio || 1));
    this.resize();
  }
  readonly look: Look;
  realistic: Realistic | null = null;
  /** Counts changes of what the model shows (a build, a floor, a toggle). */
  modelVersion = 0;
  /** The outlines of the selection and of what the pointer is over. */
  readonly highlight: Highlight;
  private views = new Map<ViewMode, { target: THREE.Vector3; position: THREE.Vector3; floorZ: number; fov: number }>();
  onRender: (() => void) | null = null;

  constructor(readonly el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.grid = new MetricGrid(this.renderer.getPixelRatio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.paper.id = 'plan-paper';
    this.paper.setAttribute('preserveAspectRatio', 'none');
    el.prepend(this.paper);
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.requestRender());
    this.root.rotation.x = -Math.PI / 2;
    this.root.add(this.model, this.overlay, this.grid.mesh);
    this.scene.add(this.root);
    this.highlight = new Highlight(this.renderer, this.model, this.root, (m) => this.cutaway.patch(m));
    this.look = createLook(this.renderer, this.scene);
    this.look.setMode(this.mode);
    this.persp = new THREE.PerspectiveCamera(LOOK.fov, 1, 0.05, 2000);
    this.persp.position.set(10, 18, 22);
    this.ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -500, 500);
    this.ortho.up.set(0, 0, -1);                // north (house +y, world -z) is up on screen
    this.ortho.position.set(0, 100, 0);
    this.controls = this.makeControls();
    const interrupt = () => { this.glide = null; };
    el.addEventListener('pointerdown', interrupt, true);
    el.addEventListener('wheel', interrupt, { capture: true, passive: true });
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.dirty) return;
      this.dirty = false;
      const cutting = this.runCutaway();
      if (cutting) this.dirty = true;
      this.updateGrid();
      const real = this.realistic?.prepare(cutting || !!this.glide) ? this.realistic : null;
      this.look.sync(this.controls.target, this.overlay);
      const background = this.scene.background;
      const moving = this.glide?.();
      this.el.classList.toggle('gliding', !!moving);
      if (moving) this.dirty = true;
      else this.glide = null;
      this.paper.style.display = this.drafting && !moving ? 'block' : 'none';
      if (this.drafting && !moving) {
        const m = this.metresPerPixel();
        const w = m * this.el.clientWidth, h = m * this.el.clientHeight;
        this.paper.setAttribute('viewBox', [this.ortho.position.x - w/2, this.ortho.position.z - h/2, w, h].join(' '));
        this.scene.background = null;
        this.model.visible = false;
      }
      if (!moving) this.fitNear();
      try { if (real) real.draw(moving ?? this.camera); else this.draw(moving ?? this.camera); }
      finally { this.model.visible = true; this.scene.background = background; }
      if (!this.filming) this.highlight.render(moving ?? this.camera, this.drafting && !moving);
      this.onRender?.();
    };
    loop();
  }

  private fitNear(): void {
    const near = nearPlane(this.persp.position.distanceTo(this.controls.target));
    if (Math.abs(near - this.persp.near) < 1e-4) return;
    this.persp.near = near;
    this.persp.updateProjectionMatrix();
  }

  private readonly sky = new THREE.Scene();
  private readonly depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  private ao?: Awaited<ReturnType<typeof createAO>>;
  private aoVersion = 0;
  private aoUnavailable?: () => void;

  async setAO(enabled: boolean, unavailable?: () => void): Promise<void> {
    const version = ++this.aoVersion;
    this.aoUnavailable = unavailable;
    if (this.ao) {
      this.disposeAO(this.ao);
      this.ao = undefined;
    }
    this.requestRender();
    if (!enabled) return;
    try {
      if (!this.renderer.extensions.has('EXT_color_buffer_float')) throw new Error('Floating point targets unavailable');
      const pass = await createAO(this.scene, this.persp);
      if (version !== this.aoVersion) return this.disposeAO(pass);
      composeAO(pass);
      this.ao = pass;
      this.requestRender();
    } catch (error) {
      console.warn('Ambient occlusion unavailable', error);
      if (version === this.aoVersion) unavailable?.();
    }
  }

  disposeAO(a: AOPass): void {
    a.rt.dispose();
    a.rt2.dispose();
    // Three r170 omits these two materials from GTAOPass.dispose().
    a.gtao.gtaoMaterial.dispose();
    a.gtao.blendMaterial.dispose();
    a.gtao.dispose();
    a.out.dispose();
  }

  /** One frame of the scene, with `a`'s ambient occlusion when given (3D through the editor's camera only). */
  draw(camera: THREE.Camera, a: AOPass | null | undefined = this.ao, failed?: () => void): void {
    const r = this.renderer;
    if (a && camera === this.persp && this.mode !== 'plan') {
      try {
        const { x, y } = r.getDrawingBufferSize(new THREE.Vector2());
        if (x !== a.rt.width || y !== a.rt.height) {
          a.rt.setSize(x, y);
          a.rt2.setSize(x, y);
          a.gtao.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
        }
        const sky = this.scene.background;
        this.sky.background = sky;
        r.setRenderTarget(null);
        r.render(this.sky, camera);
        this.scene.background = null;
        const autoClear = r.autoClear, shadows = r.shadowMap.autoUpdate;
        try {
          // Transparent things (glass, clouds, overlays) stay out of the AO passes: blended into the linear
          // target they came out more opaque and bluer than the screen's blending of encoded colours. They are
          // drawn to the screen after the composite, against a depth of the opaque scene, as without AO.
          // (Colour writes off, not hidden, so they still cast shadows.)
          const clear = new Set<THREE.Material>(), opaque = new Set<THREE.Material>();
          this.scene.traverseVisible((o) => {
            const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
            // a material that is never drawn (a room's pick plate) stays out: hiding and showing it again drew it (#370)
            if (m) for (const x of Array.isArray(m) ? m : [m]) if (x.visible) (x.transparent ? clear : opaque).add(x);
          });
          for (const x of clear) if (!x.colorWrite) clear.delete(x);   // nor turn colour on where it was off
          const set = (ms: Set<THREE.Material>, f: (m: THREE.Material) => void) => ms.forEach(f);
          set(clear, (m) => { m.colorWrite = false; });
          try {
            r.setRenderTarget(a.rt);
            r.setClearAlpha(0);
            r.render(this.scene, camera);
            r.autoClear = false;
            a.gtao.render(r, a.rt2, a.rt, 0, false);
            a.out.render(r, a.rt, a.rt2, 0, false);
          } finally { set(clear, (m) => { m.colorWrite = true; }); }
          if (clear.size) {
            r.setRenderTarget(null);
            r.clearDepth();
            r.shadowMap.autoUpdate = false;     // the shadow maps are already drawn this frame
            set(clear, (m) => { m.visible = false; });
            this.scene.overrideMaterial = this.depthOnly;
            try { r.render(this.scene, camera); }
            finally { this.scene.overrideMaterial = null; set(clear, (m) => { m.visible = true; }); }
            set(opaque, (m) => { m.visible = false; });
            try { r.render(this.scene, camera); } finally { set(opaque, (m) => { m.visible = true; }); }
          }
        } finally { this.scene.background = sky; r.autoClear = autoClear; r.shadowMap.autoUpdate = shadows; }
        return;
      } catch (error) {
        console.warn('Ambient occlusion unavailable', error);
        r.setRenderTarget(null);
        if (failed) failed();
        else { this.aoUnavailable?.(); void this.setAO(false); }
      }
    }
    r.render(this.scene, camera);
  }

  private runCutaway(): boolean {
    const now = performance.now(), dt = Math.min(0.05, (now - this.cutAt) / 1000);
    this.cutAt = now;
    const shown = new Set<string>();
    for (const r of this.model.children) if (r.visible && r.userData.floor !== undefined) shown.add(String(r.userData.floor));
    const idx = new Map(this.floors.map((f, i) => [f.id, i]));
    return this.cutaway.update({
      model: this.model, floors: this.floors, dt, cam: this.persp.position, target: this.controls.target,
      // Only the viewed floor's walls stand in the way; the floors below shown as surroundings keep theirs (the Site level: all).
      shown: (id) => shown.has(id) && (this.site || this.roof ? (idx.get(id) ?? Infinity) <= this.floor : idx.get(id) === this.floor),
      active: this.mode === 'floor' && this.wholeWalls && this.autoHalfWalls,
    });
  }

  get camera(): THREE.Camera {
    return this.mode === 'plan' ? this.ortho : this.persp;
  }

  private makeControls(): OrbitControls {
    const c = new OrbitControls(this.mode === 'plan' ? this.ortho : this.persp, this.renderer.domElement);
    c.enableDamping = false;
    c.zoomToCursor = true;
    c.screenSpacePanning = true;
    if (this.mode === 'plan') {
      c.enableRotate = false;
      c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
      c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    } else {
      c.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
      c.maxPolarAngle = Math.PI * 0.495;
    }
    c.addEventListener('change', () => { this.glide = null; this.requestRender(); });
    return c;
  }

  requestRender(): void {
    this.dirty = true;
  }

  resize(): void {
    const size = this.filming?.size;
    const [w, h] = size ?? [this.el.clientWidth || 1, this.el.clientHeight || 1];
    this.renderer.setSize(w, h, !size);                  // a video's size leaves the canvas's place on screen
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
      this.cutaway.release(v.obj);
      this.releaseItems(v.obj);
      dispose(v.obj);
      this.roots.delete(k);
    }
    for (const r of roots) {
      if (!r.node) continue;
      const obj = this.convert(r.node);
      this.cutaway.prepare(obj);
      this.roots.set(r.key, { obj, hash: r.hash });
      this.model.add(obj);
    }
    this.mats.prune(this.model.children);
    this.look.fit(this.modelBox());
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
      this.releaseItems(v.obj);
      dispose(v.obj);
    }
    this.roots.clear();
    this.highlight.set([], null);
    this.mats.prune([]);
    this.requestRender();
  }

  /** Frame the next model shown (a newly opened house). */
  reframe(): void {
    this.glide = null;
    this.views.clear();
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
    this.prepareItems(obj);
    return obj;
  }

  /** Furniture is cut at the floor's cut height like the walls (#138): its meshes get own material copies
   *  (the cache shares them with walls) carrying one clipping plane, switched on in updateVisibility. */
  private itemClones = new Map<THREE.Object3D, THREE.Material[]>();
  private cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
  private prepareItems(root: THREE.Object3D): void {
    const own: THREE.Material[] = [];
    const groups: THREE.Object3D[] = [];
    const walk = (o: THREE.Object3D, item: boolean) => {
      const x = o.userData;
      if (x.exterior !== undefined || x.room !== undefined || x.upper) return;
      const inItem = item || (!!x.uid && x.role !== 'ground_item' && x.role !== 'ground');
      if (inItem && !item) groups.push(o);
      const m = o as THREE.Mesh;
      if (inItem && m.isMesh && !x.cutItem) {
        x.cutItem = true;
        const clone = (mat: THREE.Material) => { const c = mat.clone(); c.clippingPlanes = null; own.push(c); return c; };
        m.material = Array.isArray(m.material) ? m.material.map(clone) : clone(m.material);
      }
      for (const c of o.children) walk(c, inItem);
    };
    walk(root, false);
    if (own.length) this.itemClones.set(root, own);
    if (groups.length) this.itemGroups.set(root, groups);
  }
  private releaseItems(root: THREE.Object3D): void {
    for (const m of this.itemClones.get(root) ?? []) m.dispose();
    this.itemClones.delete(root);
    for (const g of this.itemGroups.get(root) ?? []) {
      const lid = g.userData.capMesh as THREE.Mesh | undefined;
      if (lid) { lid.geometry.dispose(); (lid.material as THREE.Material).dispose(); }
    }
    this.itemGroups.delete(root);
  }

  /** A flat lid at the cut (#182): the item's bounding box in its own frame, cut at the cut height, in its main colour,
   *  a little darker, so cut furniture reads solid like a wall's top. Made on the first cut, hidden otherwise. */
  private itemGroups = new Map<THREE.Object3D, THREE.Object3D[]>();
  private liftLid(g: THREE.Object3D, cutWorld: THREE.Vector3, on: boolean): void {
    let lid = g.userData.capMesh as THREE.Mesh | undefined;
    if (!on) { if (lid) lid.visible = false; return; }
    g.updateWorldMatrix(true, true);
    const inv = g.matrixWorld.clone().invert();
    const z = cutWorld.clone().applyMatrix4(inv).z;
    let box = g.userData.lidBox as THREE.Box3 | undefined;
    if (!box) {
      box = new THREE.Box3();
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || o.userData.cap || !m.geometry) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        box!.union(m.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
      });
      g.userData.lidBox = box;
    }
    if (box.isEmpty() || !(box.min.z + 1e-4 < z && z < box.max.z - 1e-4)) { if (lid) lid.visible = false; return; }
    if (!lid) {
      let colour: THREE.Color | null = null, best = 0;   // the main colour: that of the biggest part
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || o.userData.cap || !m.geometry.boundingBox) return;
        const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
        const v = m.geometry.boundingBox.getSize(new THREE.Vector3());
        const vol = v.x * v.y * v.z * Math.abs(m.scale.x * m.scale.y * m.scale.z);
        if (mat?.color && vol >= best) { best = vol; colour = mat.color.clone(); }
      });
      const mat = new THREE.MeshLambertMaterial({ color: (colour ?? new THREE.Color(0x888888) as THREE.Color).multiplyScalar(0.8), side: THREE.DoubleSide });
      lid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      lid.userData = { cap: true, cutItem: true };
      lid.raycast = () => {};
      lid.castShadow = lid.receiveShadow = false;
      g.add(lid);
      g.userData.capMesh = lid;
    }
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    lid.position.set(mid.x, mid.y, z);
    lid.scale.set(size.x, size.y, 1);
    lid.visible = true;
  }

  /** The cut plane for the furniture of the floor looked at: on in the floor view without whole walls. */
  private cutItems(): void {
    const f = this.floors[this.floor];
    const on = this.mode === 'floor' && !this.wholeWalls && !this.site && !this.roof && !!f && f.cut !== undefined;
    if (on) {
      this.root.updateMatrixWorld(true);
      this.cutPlane.constant = new THREE.Vector3(0, 0, f.z + f.cut).applyMatrix4(this.root.matrixWorld).y;
      this.renderer.localClippingEnabled = true;
    }
    const cutWorld = on ? new THREE.Vector3(0, 0, f.z + f.cut).applyMatrix4(this.root.matrixWorld) : null;
    for (const [root, mats] of this.itemClones) {
      const own = on && String(root.userData.floor) === String(f.id);
      for (const m of mats) m.clippingPlanes = own ? [this.cutPlane] : null;
      if (own || this.itemGroups.get(root)?.some(g => g.userData.capMesh?.visible))
        for (const g of this.itemGroups.get(root) ?? []) this.liftLid(g, cutWorld!, own);
    }
  }

  setFloors(floors: FloorInfo[]): void {
    this.floors = floors;
    if (this.floor >= floors.length) this.floor = Math.max(0, floors.length - 1);
    this.updateVisibility();
  }

  // The actual controls always belong to the destination. A render-only camera
  // lets a second switch or an edit interrupt without saving a partial pose.
  private glide: (() => THREE.PerspectiveCamera | null) | null = null;
  /** Drop a running view-mode glide (a saved view takes over the camera). */
  stopGlide(): void { this.glide = null; }

  private pose() {
    return {
      rotation: this.camera.quaternion.clone(), target: this.controls.target.clone(),
      height: this.metresPerPixel() * (this.el.clientHeight || 1),
      fov: this.mode === 'plan' ? 0 : this.persp.fov,
    };
  }

  setMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    this.glide = null;
    const animate = this.framed && (mode === 'plan' || this.mode === 'plan')
      && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = this.pose();
    this.restoreMode(mode);
    // Picking and gestures use the destination camera while the glide is rendered.
    this.camera.updateMatrixWorld();
    if (!animate) return;
    const to = this.pose();
    const camera = this.persp.clone();
    const start = performance.now();
    this.glide = () => {
      const t = (performance.now() - start) / 360;
      if (t >= 1) return null;
      const u = t * t * (3 - 2 * t);
      // Narrow the lens towards orthographic while holding the visible span
      // at the focus plane. Interpolate zoom in stops for large scale changes.
      const height = from.height * (to.height / from.height) ** u;
      camera.fov = Math.max(0.5, THREE.MathUtils.lerp(from.fov, to.fov, u));
      const distance = height / (2 * Math.tan(camera.fov * Math.PI / 360));
      camera.far = Math.max(this.persp.far, distance * 2);
      camera.near = Math.max(this.persp.near, distance - height * 8);
      camera.updateProjectionMatrix();
      camera.quaternion.slerpQuaternions(from.rotation, to.rotation, u);
      camera.position.lerpVectors(from.target, to.target, u);
      camera.translateZ(distance);
      return camera;
    };
    this.requestRender();
  }

  private restoreMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    if (this.framed) this.views.set(this.mode, {
      target: this.controls.target.clone(), position: this.camera.position.clone(),
      floorZ: this.floorZ(), fov: this.persp.fov,
    });
    this.controls.dispose();
    this.mode = mode;
    this.look.setMode(mode);
    this.controls = this.makeControls();
    this.updateVisibility();
    const saved = this.views.get(mode);
    if (!saved) {
      if (this.framed) this.frame();
      return;
    }
    const dy = this.floorZ() - saved.floorZ;
    this.controls.target.copy(saved.target);
    this.controls.target.y += dy;
    this.camera.position.copy(saved.position);
    this.camera.position.y += dy;
    if (mode !== 'plan') {
      this.persp.fov = saved.fov;
      this.persp.updateProjectionMatrix();
    }
    this.controls.update();
  }

  /** Choose the Site level (on) or go back to the floor looked at (off). */
  /** Choose the roof level (#423): the floor under it stays the viewed floor, the house shows whole with its roofs. */
  setRoof(on: boolean): void {
    if (on === this.roof) return;
    this.roof = on;
    this.updateVisibility();
  }

  setSite(on: boolean): void {
    if (on === this.site) return;
    const z = this.floorZ();
    this.site = on;
    const dy = this.floorZ() - z;
    this.camera.position.y += dy;
    this.controls.target.y += dy;
    this.controls.update();
    this.updateVisibility();
  }

  changeFloor(index: number): void {
    const z = this.floorZ();
    this.floor = index;
    const dy = this.floorZ() - z;
    this.camera.position.y += dy;
    this.controls.target.y += dy;
    this.controls.update();
    this.updateVisibility();
  }

  floorZ(): number {
    if (this.site) return this.siteZ;
    return this.floors[this.floor]?.z ?? 0;
  }

  /** What shows, as the Home Assistant card shows it. The builder has split the walls at the cut:
   *  the parts above it (extras upper) are hidden in the floor views and shown with whole walls; the
   *  floors below the one looked at stand whole (no ceilings); the floors above it are hidden; a floor's exterior (roofs, gables) and the outer
   *  walls' upper parts (shell) show only from outside, where outer doors stand at full height (stretch). */
  updateVisibility(): void {
    const outside = this.site || this.roof;
    const index = new Map(this.floors.map((x, i) => [x.id, i]));
    const isolated = !outside && (this.drafting || !this.showContext) && this.floors.length > 0;
    const below = this.floorZ() >= -0.01;
    for (const root of this.model.children) {
      const fid = root.userData.floor;
      const i = fid !== undefined ? index.get(String(fid)) ?? -1 : -1;
      const own = i === this.floor;
      // a detached building's floors and the house's do not stack: inside, only the viewed one's show (#122)
      const apart = i >= 0 && (this.floors[i]?.building ?? null) !== (this.floors[this.floor]?.building ?? null);
      root.visible = isolated ? own : outside || (i <= this.floor && !apart);
      // The garden, the site and the terrain belong to the house's main floor, but they are the surroundings of every floor:
      // when that floor's root is hidden (a floor above the one looked at), its ground still shows (#172).
      const groundOnly = !root.visible && !isolated && !apart;
      if (groundOnly) root.visible = true;
      // The floor looked at is cut (unless whole walls); the floors below it stand whole, as on the card.
      const whole = own ? this.mode === 'floor' && this.wholeWalls : !outside && i >= 0 && i < this.floor;
      const hasGround = (o: THREE.Object3D): boolean => o.userData.role === 'ground' || o.userData.role === 'ground_item' || o.children.some(hasGround);
      const walk = (o: THREE.Object3D, ext: boolean) => {
        const x = o.userData;
        if (x.ctxHid) { o.visible = true; x.ctxHid = false; }
        if (groundOnly && !hasGround(o) && !(x.role === 'lamp' && this.floors[i]?.siteLamps?.has(x.src))) { o.visible = false; x.ctxHid = true; return; }
        if (x.exterior !== undefined) {
          o.visible = outside;
          for (const c of o.children) walk(c, true);
          return;
        }
        if (!ext) {
          if (x.upper) o.visible = outside ? !!x.shell || x.role === 'stairs' : whole && !x.ceiling;   // a stair's part above the cut shows whole from outside too
          else if (x.room !== undefined) o.visible = !outside;
          // Garden lights belong to a floor in the twin, even when the site is hidden.
          else if (x.role === 'lamp') o.visible = !isolated || !this.floors[i]?.siteLamps?.has(x.src);
          else if (x.role === 'ground_item' || x.role === 'ground') o.visible = outside || !isolated;   // the surroundings: the garden, the site, the terrain
          else if (x.role === 'floor_layer') o.visible = false;   // a floor's build-up layers (#37): only the card lifts them apart
        }
        if (x.stretch) o.scale.z = outside || whole ? Number(x.stretch) : 1;
        for (const c of o.children) walk(c, ext);
      };
      for (const c of root.children) walk(c, false);
    }
    this.cutItems();
    this.modelVersion++;
    this.requestRender();
  }

  private updateGrid(): void {
    const plan = this.mode === 'plan';
    const show = !this.filming && (this.gridOverride ?? (plan || this.showGrid));
    const t = this.controls.target, mpp = this.metresPerPixel();
    // The plan: a square over the view. 3D: round the target, fading out, on the floor and under the furniture.
    const half = plan ? mpp * Math.max(this.el.clientWidth, this.el.clientHeight) * 0.62 + 1 :
      Math.min(120, Math.max(10, this.persp.position.distanceTo(t) * 0.8));
    const spacing = this.grid.update(show, { centre: [t.x, -t.z], half, z: this.floorZ() + 0.012, step: this.gridStep, mpp, fade: !plan });
    if (spacing !== undefined) this.onGrid?.(spacing);
  }

  /** The bounding box of the house (its walls and floors, not the garden, roofs or things outside), in house coordinates.
   *  floorOnly: the floor looked at (the whole house when that floor has nothing built yet). */
  modelBox(floorOnly = false): THREE.Box3 {
    if (floorOnly) {
      const box = this.boxOf(String(this.floors[this.floor]?.id ?? ''));
      if (!box.isEmpty()) return box;
    }
    return this.boxOf(null);
  }

  private boxOf(floor: string | null): THREE.Box3 {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const add = (m: THREE.Mesh) => {
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).applyMatrix4(inv));
    };
    const meshes: THREE.Mesh[] = [];
    for (const r of this.model.children) if (r.userData.floor !== undefined && (floor === null || String(r.userData.floor) === floor)) r.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    for (const m of meshes) if (HOUSE_ROLES.has(String(m.userData.role)) || m.userData.room !== undefined) add(m);
    if (box.isEmpty()) for (const m of meshes) if (m.userData.role !== 'ground' && m.userData.role !== 'ground_item') add(m);
    if (box.isEmpty() && floor === null) box.set(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 3));
    return box;
  }

  /** Tight framing for a requested visible item, with a little surrounding context (preview --focus). */
  focusItem(uid: string): boolean {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    for (const obj of this.objectsWhere(x => x.uid === uid || String(x.uid ?? '').startsWith(uid + '/'))) {
      if (visible(obj)) box.expandByObject(obj);
    }
    if (box.isEmpty()) return false;
    this.frame(box.applyMatrix4(this.root.matrixWorld.clone().invert()).expandByScalar(0.35));
    return true;
  }

  /** Tight framing for a box in house metres (z up): a stair, wall or room named by preview --focus.
   *  The camera keeps frame()'s angle and backs off until the box's eight corners just fit the view. */
  focusBox(min: number[], max: number[]): void {
    const box = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)).expandByScalar(0.35);
    if (this.mode === 'plan') return this.frame(box);
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    this.persp.fov = LOOK.fov;
    this.persp.updateProjectionMatrix();
    const back = new THREE.Vector3(-0.32, 1.36, 1).normalize();
    const right = new THREE.Vector3().crossVectors(this.persp.up, back).normalize();
    const up = new THREE.Vector3().crossVectors(back, right);
    const tan = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
    let distance = 0;
    // house (x, y, z) is world (x, z, -y): the corners as offsets from the centre, in world axes
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const p = new THREE.Vector3(x * size.x, z * size.z, y * size.y).multiplyScalar(0.5);
      const span = Math.max(Math.abs(p.dot(right)) / this.persp.aspect, Math.abs(p.dot(up)));
      distance = Math.max(distance, p.dot(back) + span / tan);
    }
    const centre = new THREE.Vector3(c.x, c.z, -c.y);
    this.controls.target.copy(centre);
    this.persp.position.copy(centre).addScaledVector(back, distance * 1.04);
    this.controls.update();
    this.requestRender();
  }

  /** Zoom about the target: factor > 1 comes closer (the zoom buttons, + and −). */
  zoomBy(factor: number): void {
    const c = this.controls;
    if (this.mode === 'plan') {
      this.ortho.zoom = THREE.MathUtils.clamp(this.ortho.zoom * factor, c.minZoom, c.maxZoom);
      this.ortho.updateProjectionMatrix();
    } else {
      const off = this.persp.position.clone().sub(c.target);
      off.setLength(THREE.MathUtils.clamp(off.length() / factor, Math.max(c.minDistance, 0.3), Math.min(c.maxDistance, 1500)));
      this.persp.position.copy(c.target).add(off);
    }
    c.update();
    this.requestRender();
  }

  /** Screen right and screen up as directions on the ground (house x, y; unit length). In the plan
   *  they are east and north; in 3D, the camera's right and its forward along the ground. */
  groundAxes(): { right: [number, number]; up: [number, number] } {
    if (this.mode === 'plan') return { right: [1, 0], up: [0, 1] };
    const f = this.controls.target.clone().sub(this.persp.position);
    let fx = f.x, fy = -f.z;                       // world (x, -z) is house (x, y)
    const L = Math.hypot(fx, fy);
    if (L < 1e-6) { fx = 0; fy = 1; } else { fx /= L; fy /= L; }
    return { right: [fy, -fx], up: [fx, fy] };
  }

  /** Pan by metres along the ground: right and up as groundAxes() gives them (the camera keys). */
  panBy(right: number, up: number): void {
    const { right: r, up: u } = this.groundAxes();
    const dx = r[0] * right + u[0] * up, dy = r[1] * right + u[1] * up;
    const d = new THREE.Vector3(dx, 0, -dy);
    this.controls.target.add(d);
    this.camera.position.add(d);
    this.controls.update();
    this.requestRender();
  }

  /** Orbit about the target around the vertical by radians (3D views; Q and E). */
  orbitBy(rad: number): void {
    if (this.mode === 'plan') return;
    const off = this.persp.position.clone().sub(this.controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad);
    this.persp.position.copy(this.controls.target).add(off);
    this.controls.update();
    this.requestRender();
  }

  /** How many metres the view shows across (near the target). */
  visibleWidth(): number { return this.metresPerPixel() * (this.el.clientWidth || 1); }

  /** Fit a box (house coordinates), else the floor looked at (the whole house from outside). */
  frame(focus?: THREE.Box3): void {
    const b = focus ?? this.modelBox(!this.site);
    const c = b.getCenter(new THREE.Vector3());
    const size = b.getSize(new THREE.Vector3());
    const r = Math.max(size.x, size.y, 4);
    const target = new THREE.Vector3(c.x, this.floorZ(), -c.y);       // to world (y up)
    this.controls.target.copy(target);
    if (this.mode === 'plan') {
      const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
      const half = focus ? Math.max(size.y / 2, ((size.x / 2) * h) / w) * 1.1 + 0.15 : Math.max(size.y / 2, ((size.x / 2) * h) / w) * 1.22 + 1;
      this.ortho.top = half; this.ortho.bottom = -half;
      this.ortho.zoom = 1;
      this.fitOrtho();
      this.ortho.position.set(target.x, target.y + 100, target.z);
    } else {
      const outside = this.site || this.roof;
      this.persp.fov = LOOK.fov;
      this.persp.updateProjectionMatrix();
      if (outside) {
        const k = Math.tan(THREE.MathUtils.degToRad(22.5)) / Math.tan(THREE.MathUtils.degToRad(LOOK.fov / 2));   // the offsets were made for 45°
        this.persp.position.set(target.x - r * 0.575 * k, target.y + r * 2.185 * k, target.z + r * 1.725 * k);
      } else {
        const floor = this.floors[this.floor];
        const height = focus ? size.z : (this.wholeWalls ? floor?.height : floor?.cut) ?? 1.2;
        this.controls.target.y = focus ? c.z : this.floorZ() + height / 2;
        const back = new THREE.Vector3(-0.32, 1.36, 1).normalize();
        const right = new THREE.Vector3().crossVectors(this.persp.up, back).normalize();
        const up = new THREE.Vector3().crossVectors(back, right);
        // Fit all eight corners, including their depth towards the camera.
        const tan = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
        let distance = 4;
        for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
          const p = new THREE.Vector3(x * size.x, y * height, z * size.y).multiplyScalar(0.5);
          const span = Math.max(Math.abs(p.dot(right)) / this.persp.aspect, Math.abs(p.dot(up)));
          distance = Math.max(distance, p.dot(back) + 1.18 * span / tan);
        }
        this.persp.position.copy(this.controls.target).addScaledVector(back, distance);
      }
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

  /** Pointer on the Site's ground. A cutout or hidden mesh uses the continuous terrain instead. */
  sitePoint(ev: { clientX: number; clientY: number }, site?: Site): [number, number] | null {
    const grade = site?.grade ?? this.floorZ();
    const grid = site?.terrain && solveTerrain(site);
    if (this.mode === 'plan' || !grid) return this.floorPoint(ev, grade);

    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    const ground = this.objectsWhere(x => x.role === 'ground').filter(visible);
    const hit = this.raycaster.intersectObjects(ground, false).find(h => h.face && h.face.normal.z > 0);
    if (hit) return [hit.point.x, -hit.point.z];

    // Intersect the sampled surface where the ray lies within the grid's height range.
    const ray = this.raycaster.ray;
    if (Math.abs(ray.direction.y) < 1e-8) return this.floorPoint(ev, grade);
    const [low, high] = terrainRange(grid);
    const a = (low - ray.origin.y) / ray.direction.y, b = (high - ray.origin.y) / ray.direction.y;
    let near = Math.max(0, Math.min(a, b)), far = Math.max(a, b);
    if (far < near) return null;
    const p = new THREE.Vector3();
    const delta = (t: number) => {
      ray.at(t, p);
      return p.y - groundAt(grid, p.x, -p.z);
    };
    const start = delta(near), end = delta(far);
    if (Math.abs(start) < 1e-8) return [ray.at(near, p).x, -p.z];
    if (Math.abs(end) < 1e-8) return [p.x, -p.z];
    if (Math.sign(start) === Math.sign(end)) return this.floorPoint(ev, grade);
    for (let k = 0; k < 24; k++) {
      const t = (near + far) / 2;
      if (Math.sign(delta(t)) === Math.sign(start)) near = t;
      else far = t;
    }
    ray.at((near + far) / 2, p);
    return [p.x, -p.z];
  }

  /** The nearest visible object under the pointer that tells what it is (src or uid, or a wall's or
   *  window's shared object: extras.wallPart), with the hit point (house coordinates). In the floor
   *  views only the floor looked at (and the garden) can be picked. */
  pick(ev: { clientX: number; clientY: number }, filter?: (x: Record<string, any>) => boolean, surfaces = false): { obj: THREE.Object3D; extras: Record<string, any>; normal: [number, number, number]; point: [number, number, number] } | null {
    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    const hits = this.raycaster.intersectObjects(this.model.children, true);
    const fid = this.floors[this.floor]?.id;
    for (const h of hits) {
      if (!visible(h.object)) continue;
      if (h.object.userData.cutPatched && this.cutaway.hides(h.point)) continue;   // a lowered wall: only what is left of it
      const info = pickInfo(h.object) ?? (surfaces ? { obj: h.object, extras: h.object.userData } : null);
      if (!info) continue;
      if (this.drafting && (info.extras.role === 'lamp' || (info.extras.uid && this.hiddenLayers.has('items')))) continue;
      if (!this.site && !this.roof && info.extras.role !== 'ground_item' && floorOf(info.obj) !== fid) continue;
      if (filter && !filter(info.extras)) continue;
      const n = (h.face?.normal.clone() ?? new THREE.Vector3(0,1,0)).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld));
      return { ...info, normal: [n.x,-n.z,n.y], point: [h.point.x, -h.point.z, h.point.y] };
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
