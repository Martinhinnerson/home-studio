import type { Site } from '../core/spec.ts';
import { roofIndexOfSrc } from '../core/roof-level.ts';
import { groundAt, solveTerrain, type TerrainGrid } from '../geom/terrain.ts';
import { createAO } from '../viewer/ao.ts';
// The editor's viewport: a three.js renderer with an orbit camera (the floor view and the outside
// view) and an orthographic camera from above (the plan, with a metre grid). The model sits under
// a root turned -90° about x, so everything under it is in house coordinates (z up). The builder
// cuts the walls at each floor's `cut` (the parts above it carry extras upper), so the floor views
// only hide those parts (updateVisibility). Renders on demand.

import { MetricGrid } from './grid.ts';
import { canvasDark, holdLight, paintToolLines } from './canvas-theme.ts';
import * as THREE from 'three';
import { otherBuildings } from './building-floors.ts';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { MaterialCache, dispose, floorOf, pickInfo, toThree } from './three-scene.ts';
import type { WireNode, WirePatch, WireRoot } from './wire.ts';
import type { PlanLayer } from './plan-pick.ts';
import { groundAxes, orbitRound, panGround } from './camera-moves.ts';
import { Cutaway, wallsNow, type CutWall } from './cutaway.ts';
import { Highlight } from './highlight.ts';
import { DETAIL, detailLook, editRatio, onDetail } from './detail.ts';
import { Nature } from './nature.ts';
import { PLANT_LAYER, TreeBatch } from './tree-batch.ts';
import { XRay } from './xray.ts';
import { lensMove } from './lens-logic.ts';
import { LOOK, createLook, type Look } from './look.ts';
import { frameKey, toOwn, toSite, type SiteFrame } from '../core/frame.ts';
import { frameBox, orbitPosition } from '../viewer/profiles.ts';
import { viewCover } from './sheet-logic.ts';
import { together } from './worktop-parts.ts';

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

export interface FloorInfo { id: string; name: string; z: number; cut: number; height: number; building?: string | null; frame?: SiteFrame; siteLamps?: Set<string>; walls?: CutWall[] }

/** What the model shows for one view (the editor's own, or the split's 3D pane, split-companion.ts). */
export interface ShownView {
  floors: FloorInfo[];
  floor: number;
  outside: boolean;        // the site or roof level
  isolated: boolean;       // the floor alone
  wholeOwn: boolean;       // the viewed floor's walls stand whole
  roofs?: RoofBuildings;   // which building each roof stands on; only with detached buildings
  hidden?: ReadonlySet<string>;   // detached buildings hidden in the view (#746)
}
/** A roof's index (roofIndexOfSrc) -> its building (null: the house). */
export type RoofBuildings = ReadonlyMap<number, string | null>;
/** Hide and show the floor roots' parts (see Viewport.updateVisibility). */
export function applyVisibility(model: THREE.Object3D, view: ShownView): void {
  const { floors, floor, outside, isolated, roofs, hidden } = view;
  const viewed = floors[floor]?.building ?? null;
  // Every roof hangs under one floor root of the house, whatever it stands on. With detached buildings (#599) each
  // of its parts shows exactly when its own building is shown closed, not when that root is.
  const roofOn = (x: Record<string, any>): string | null | undefined => {
    const k = roofs && x.src !== undefined ? roofIndexOfSrc(String(x.src)) : null;
    return k === null ? undefined : roofs!.get(k) ?? null;
  };
  const roofShown = (building: string | null) => !hidden?.has(building ?? '') && (outside || (!isolated && building !== viewed));
  const hasRoof = (o: THREE.Object3D): boolean => { const b = roofOn(o.userData); return (b !== undefined && roofShown(b)) || o.children.some(hasRoof); };
  const index = new Map(floors.map((x, i) => [x.id, i]));
  for (const root of model.children) {
    const fid = root.userData.floor;
    const i = fid !== undefined ? index.get(String(fid)) ?? -1 : -1;
    const own = i === floor;
    // Inside, only the viewed building's floors stack; with the surroundings on, the others stand round it closed,
    // as from the Site level: their outsides, never their rooms (#122, #599).
    const apart = i >= 0 && (floors[i]?.building ?? null) !== (floors[floor]?.building ?? null);
    const closed = outside || (apart && !isolated);
    root.visible = (isolated ? own : closed || i <= floor) && !hidden?.has(floors[i]?.building ?? '');
    // The garden, the site and the terrain belong to the house's main floor, but they are the surroundings of every floor:
    // when that floor's root is hidden (a floor above the one looked at), its ground still shows (#172).
    const groundOnly = !root.visible && !isolated;
    if (groundOnly) root.visible = true;
    // The floor looked at is cut (unless whole walls); the floors below it stand whole, as on the card.
    const whole = own ? view.wholeOwn : !closed && i >= 0 && i < floor;
    const hasGround = (o: THREE.Object3D): boolean => o.userData.role === 'ground' || o.userData.role === 'ground_item' || o.children.some(hasGround);
    const walk = (o: THREE.Object3D, ext: boolean) => {
      const x = o.userData;
      if (x.ctxHid) { o.visible = true; x.ctxHid = false; }
      if (ext && x.finish && x.role === 'ceiling') { o.visible = false; return; }   // a room's own flat ceiling (#892) is for eyes inside: with the roof hidden it would lie over the rooms
      const on = roofOn(x);
      if (on !== undefined) {
        o.visible = roofShown(on);
        for (const c of o.children) walk(c, true);
        return;
      }
      if (groundOnly && !hasGround(o) && !hasRoof(o) && !(x.role === 'lamp' && floors[i]?.siteLamps?.has(x.src))) { o.visible = false; x.ctxHid = true; return; }
      if (x.exterior !== undefined) {
        const roofsOnly = !closed && hasRoof(o);         // another building's roof, in a root that is not closed
        o.visible = closed || roofsOnly;
        for (const c of o.children) {
          if (roofsOnly && roofOn(c.userData) === undefined) { c.visible = false; c.userData.ctxHid = true; } else walk(c, true);
        }
        return;
      }
      if (!ext) {
        if (x.upper) o.visible = closed ? !!x.shell || x.role === 'stairs' : whole && !x.ceiling;   // a stair's part above the cut shows whole from outside too
        else if (x.room !== undefined) o.visible = !closed;
        // Garden lights belong to a floor in the twin, even when the site is hidden.
        else if (x.role === 'lamp') o.visible = !isolated || !floors[i]?.siteLamps?.has(x.src);
        else if (x.role === 'ground_item' || x.role === 'ground') o.visible = closed || !isolated;   // the surroundings: the garden, the site, the terrain
        else if (x.role === 'floor_layer') o.visible = false;   // a floor's build-up layers (#37): only the card lifts them apart
      }
      // `full`: this view draws the door at full height; a lowered wall may hold it short meanwhile (cutaway.ts)
      if (x.stretch) { x.full = closed || whole; o.scale.z = x.full ? Number(x.stretch) : 1; }
      for (const c of o.children) walk(c, ext);
    };
    for (const c of root.children) walk(c, false);
  }
}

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
  roofBuildings?: RoofBuildings;
  /** The Site level of the floor switcher: the whole house and the garden, drawn and edited at ground level (siteZ). */
  site = false;
  roof = false;                        // the roof level (setRoof)
  roofBuilding: string | null = null;  // the building the roof level was opened from (#598)
  siteZ = 0;
  showContext = true;                         // 3D shows the surroundings (garden, terrain, floors below) round the floor; off: the floor alone
  wholeWalls = false;
  autoHalfWalls = true;
  /** The person's own lens, degrees (lens.ts, #832). A saved view or a film may show another meanwhile (persp.fov). */
  lens: number = LOOK.fov;
  showGrid = false;
  drawing = true;
  private paper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  get drafting() { return this.mode === 'plan' && this.drawing; }

  /** The plan's own drawing (setDrawing). */
  get drawn(): SVGSVGElement { return this.paper; }
  setDrawing(markup: string): void {
    this.paper.innerHTML = markup;
    this.requestRender();
  }

  /** Buildings hidden in the view (houses-panel.ts, #746): view state, never in the file. */
  readonly hiddenBuildings = new Set<string>();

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
      if (dx || dy) el.dataset.by = dx + ' ' + dy; else delete el.dataset.by;
    }
    for (const el of this.paper.querySelectorAll<SVGElement>('[data-over]')) {      // a kitchen run's worktop goes with its cabinets (#944)
      const over = JSON.parse(el.dataset.over!) as string[];
      if (!over.includes(uid)) continue;
      const by = together(over.map((u) => this.paper.querySelector<SVGElement>(`[data-uid="${CSS.escape(u)}"]`)?.dataset.by));
      el.dataset.origin ??= el.getAttribute('transform') ?? '';
      el.setAttribute('transform', (by ? `translate(${by}) ` : '') + el.dataset.origin);
    }
  }
  gridOverride: boolean | null = null;
  /** The snap step (m): the finest grid line, drawn when it is far enough apart on the screen. */
  gridStep = 0.05;
  onGrid: ((spacing: number | null) => void) | null = null;
  /** The floor roots (read by the split's 3D pane; only this class changes them). */
  readonly model = new THREE.Group();
  private roots = new Map<string, { obj: THREE.Object3D; hash: string; kids: THREE.Object3D[] }>();      // kids: the root's objects as sent, in that order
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
    if (filming) this.xray.set(false);
    holdLight(!!filming);
    this.filming = filming;
    this.overlay.visible = !filming;
    this.drawnWith();
  }
  /** The person's Detail (detail.ts, #837) for the view being edited; a film or a picture is always drawn in full. */
  drawInFull(on: boolean): void { this.full = on; this.drawnWith(); }
  private full = false;
  private drawnWith(): void {
    const film = this.filming ?? (this.full ? {} : null);
    this.renderer.setPixelRatio(film?.size ? 1 : film ? Math.min(DETAIL.high.ratio, window.devicePixelRatio || 1) : editRatio());
    this.look.shadows((film ? DETAIL.high : detailLook()).shadows);
    this.grid.pixelRatio = this.renderer.getPixelRatio();
    this.resize();
  }
  readonly look: Look;
  realistic: Realistic | null = null;
  /** Called before each frame, told whether Realistic draws it (the surroundings while editing, surroundings-view.ts). */
  beforeFrame: ((real: boolean) => void) | null = null;
  /** Counts changes of what the model shows (a build, a floor, a toggle). */
  modelVersion = 0;
  /** The outlines of the selection and of what the pointer is over. */
  readonly highlight: Highlight;
  /** Lawns, water, shore rock and the land past the plot (#745). */
  readonly nature: Nature;
  /** The garden's plants drawn one mesh per material (#745). */
  readonly trees: TreeBatch;
  /** See-through walls and roofs while held (#337). */
  readonly xray: XRay;
  private views = new Map<ViewMode, { target: THREE.Vector3; position: THREE.Vector3; floorZ: number; fov: number; lens: number }>();
  onRender: (() => void) | null = null;

  constructor(readonly el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(editRatio());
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
    this.nature = new Nature(this.root);
    this.trees = new TreeBatch(this.root);
    this.raycaster.layers.enable(PLANT_LAYER);       // the plants themselves are picked; their batch is drawn
    this.renderer.localClippingEnabled = true;      // X-ray's solid copy of a selected wall
    this.xray = new XRay({
      model: this.model, root: this.root, threeD: () => this.mode !== 'plan', outside: () => this.site || this.roof,
      key: () => `${this.mode}|${this.floors[this.floor]?.id}|${this.site}|${this.roof}`, floors: () => this.floors,
      selected: () => this.highlight.selected, cut: (m) => this.cutaway.patch(m), redraw: () => this.requestRender(),
    });
    this.look = createLook(this.renderer, this.scene);
    this.look.shadows(detailLook().shadows);
    this.look.setMode(this.mode);
    onDetail(() => this.drawnWith());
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
      this.xray.sync();
      const real = this.realistic?.prepare(cutting || !!this.glide) ? this.realistic : null;
      this.beforeFrame?.(!!real);
      this.look.sync(this.controls.target, this.overlay);
      paintToolLines(this.overlay, this.mode === 'plan' && canvasDark());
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
      this.nature.sync(this.mode !== 'plan');
      this.trees.sync(this.root, this.model, this.model.visible);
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
      // Only the viewed floor's walls stand in the way; the floors below shown as surroundings keep theirs.
      shown: (id) => shown.has(id) && idx.get(id) === this.floor,
      active: wallsNow(this).lower,
    });
  }

  /** A floor whose coordinates are not the ones on screen (#603). */
  private elsewhere(id: string | null | undefined): boolean {
    const f = this.floors.find((x) => x.id === id);
    return !!f && frameKey(f) !== frameKey({ frame: this.placedAs });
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
    for (const r of roots) {
      const have = this.roots.get(r.key);
      if (r.patch ? have?.hash !== r.patch.from || r.patch.children.some((c) => typeof c === 'number' && !have.kids[c]) : !r.node && have?.hash !== r.hash) return false;
    }
    const next = new Map(roots.map((r) => [r.key, r]));
    this.xray.restore();                       // updateVisibility below puts it on the new model
    for (const [k, v] of [...this.roots]) {
      if (next.get(k) && !next.get(k)!.node) continue;
      this.model.remove(v.obj);
      for (const o of v.kids) this.cutaway.release(o);
      dispose(v.obj);
      this.roots.delete(k);
    }
    for (const r of roots) {
      if (r.patch) { this.patchRoot(r.key, r.hash, r.patch); continue; }
      if (!r.node) continue;
      const obj = this.convert(r.node), kids = [...obj.children];
      this.cutKids(obj, kids);
      this.roots.set(r.key, { obj, hash: r.hash, kids });
      this.model.add(obj);
    }
    this.mats.prune(this.model.children);
    this.fitSun();
    this.updateVisibility();
    this.nature.rebuild(this.model, this.root);
    this.trees.collect(this.model);
    if (!this.framed) {
      this.framed = true;
      this.frame();
    }
    return true;
  }

  /** A floor root that changed in part (wire.ts): its objects that are as they were stay, the others are made anew. */
  private patchRoot(key: string, hash: string, patch: WirePatch): void {
    const cur = this.roots.get(key)!, obj = cur.obj, top = patch.top;
    const stays = new Set<THREE.Object3D>();
    const kids = patch.children.map((c) => {
      if (typeof c !== 'number') return this.convert(c);
      stays.add(cur.kids[c]!);
      return cur.kids[c]!;
    });
    for (const o of cur.kids) {
      obj.remove(o);
      if (stays.has(o)) continue;
      this.cutaway.release(o);
      dispose(o);
    }
    obj.name = top.name;
    obj.position.set(...(top.loc ?? [0, 0, 0]));
    obj.rotation.z = top.rot ? (top.rot * Math.PI) / 180 : 0;
    obj.scale.set(...(top.scale ?? [1, 1, 1]));
    obj.userData = { ...(top.extras ?? {}) };
    for (const o of kids) obj.add(o);
    this.cutKids(obj, kids.filter((o) => !stays.has(o)));
    this.roots.set(key, { obj, hash, kids });
  }

  /** The cutaway's own materials, kept per object of a root so that one object can go without the others. */
  private cutKids(root: THREE.Object3D, kids: THREE.Object3D[]): void {
    if (root.userData.exterior !== undefined) return;
    for (const o of kids) this.cutaway.prepare(o);
  }

  /** Take every floor root away (a new house is opened). */
  clearModel(): void {
    this.xray.restore();
    for (const v of this.roots.values()) {
      this.model.remove(v.obj);
      dispose(v.obj);
    }
    this.roots.clear();
    this.highlight.set([], null);
    this.mats.prune([]);
    this.nature.rebuild(this.model, this.root);
    this.trees.collect(this.model);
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
    return obj;
  }

  setFloors(floors: FloorInfo[], roofBuildings?: RoofBuildings): void {
    this.floors = floors;
    this.roofBuildings = roofBuildings;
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

  /** Another building came into view (#598): the plan or the 3D view, whichever is not shown, frames it when it is next. */
  forgetOtherViews(): void {
    for (const mode of [...this.views.keys()]) if (mode !== this.mode) this.views.delete(mode);
  }

  private restoreMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    if (this.framed) this.views.set(this.mode, {
      target: this.controls.target.clone(), position: this.camera.position.clone(),
      floorZ: this.floorZ(), fov: this.persp.fov, lens: this.lens,
    });
    this.controls.dispose();
    this.mode = mode;
    this.look.setMode(mode);
    this.controls = this.makeControls();
    this.updateVisibility();
    const saved = this.ownLens(mode, this.views.get(mode));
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

  /** Another lens (#832): the camera moves so that what it looks at keeps its size. The plan has none. */
  setLens(deg: number): void {
    this.lens = deg;
    if (this.mode === 'plan') { this.persp.fov = deg; return; }
    const k = lensMove(this.persp.fov, deg), t = this.controls.target;
    this.glide = null;
    this.persp.fov = deg;
    this.persp.updateProjectionMatrix();
    this.persp.position.sub(t).multiplyScalar(k).add(t);
    this.controls.update();
    this.requestRender();
  }

  /** A camera kept with the person's lens comes back with the one they have now; one of a saved view keeps its own. */
  private ownLens<P extends { target: THREE.Vector3; position: THREE.Vector3; fov: number; lens: number }>(mode: ViewMode, p: P | undefined): P | undefined {
    if (!p || mode === 'plan' || p.fov !== p.lens || p.lens === this.lens) return p;
    return { ...p, position: p.position.clone().sub(p.target).multiplyScalar(lensMove(p.fov, this.lens)).add(p.target), fov: this.lens, lens: this.lens };
  }

  /** Where the camera is, and the other view's saved one, to come back to (#345). */
  keepCamera() {
    const pose = () => ({ target: this.controls.target.clone(), position: this.camera.position.clone(), floorZ: this.floorZ(), fov: this.persp.fov, lens: this.lens });
    return { frame: this.placedAs, mode: this.mode, pose: pose(), views: new Map(this.views), ortho: { top: this.ortho.top, bottom: this.ortho.bottom, zoom: this.ortho.zoom } };
  }

  /** False when there is nothing saved for the view shown now (it was not visited before). */
  restoreCamera(kept: ReturnType<Viewport['keepCamera']>): boolean {
    this.glide = null;
    this.views.clear();
    // kept while another building was open: the same spot in this one's coordinates (#603)
    const here = (v: typeof kept.pose) => {
      const to = { ...v, target: v.target.clone(), position: v.position.clone() };
      if (frameKey({ frame: kept.frame }) !== frameKey({ frame: this.placedAs })) for (const q of [to.target, to.position]) this.reseat(q, kept.frame, this.placedAs);
      return to;
    };
    for (const [k, v] of kept.views) this.views.set(k, here(v));
    Object.assign(this.ortho, kept.ortho);
    this.fitOrtho();
    if (kept.mode !== this.mode) this.views.set(kept.mode, here(kept.pose));
    const to = this.ownLens(this.mode, kept.mode === this.mode ? here(kept.pose) : this.views.get(this.mode));
    if (!to) return false;
    const dy = this.floorZ() - to.floorZ;
    this.controls.target.copy(to.target).y += dy;
    this.camera.position.copy(to.position).y += dy;
    if (this.mode !== 'plan') { this.persp.fov = to.fov; this.persp.updateProjectionMatrix(); }
    this.controls.update();
    this.requestRender();
    return true;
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
    if (this.around) this.fitSun();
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

  /** Where the building on screen stands, when it has a place of its own (#603). Its floors are edited in their own metres:
   *  while one is open, what the editor calls house coordinates are that building's, and the rest of the model is turned
   *  the other way round it. So it is square on the screen, and no tool needs to know. The Site level has none. */
  placedAs: SiteFrame | undefined;
  private placedFor: string | null = null;

  /** Turns the model to the building on screen. The camera keeps looking at the same spot from the same side. */
  private placeModel(): void {
    const building = this.site ? null : this.roof ? this.roofBuilding : this.floors[this.floor]?.building ?? null;
    const next = building === null ? undefined : this.floors.find((f) => f.building === building)?.frame;
    const was = this.placedAs, same = this.placedFor === building;
    this.placedFor = building;
    if (frameKey({ frame: was }) === frameKey({ frame: next })) return;
    this.placedAs = next;
    const [x, y] = toOwn(next, [0, 0]);
    this.model.position.set(x, y, 0);
    this.model.rotation.z = (-(next?.rot ?? 0) * Math.PI) / 180;
    this.root.updateMatrixWorld(true);
    if (same) return;                    // the open building itself was moved or turned: it stays put on the screen
    this.stopGlide();
    for (const v of this.views.values()) { this.reseat(v.target, was, next); this.reseat(v.position, was, next); }
    this.reseat(this.controls.target, was, next);
    this.reseat(this.camera.position, was, next);
    this.controls.update();
  }

  /** The same spot on the site in another frame's coordinates (a world position: x, up, -y). */
  private reseat(v: THREE.Vector3, from: SiteFrame | undefined, to: SiteFrame | undefined): void {
    const [x, y] = toOwn(to, toSite(from, [v.x, -v.z]));
    v.set(x, v.y, -y);
  }

  /** What shows, as the Home Assistant card shows it. The builder has split the walls at the cut:
   *  the parts above it (extras upper) are hidden in the floor views and shown with whole walls; the
   *  floors below the one looked at stand whole (no ceilings); the floors above it are hidden; a floor's exterior (roofs, gables) and the outer
   *  walls' upper parts (shell) show only from outside, where outer doors stand at full height (stretch). */
  updateVisibility(): void {
    this.placeModel();
    const outside = this.site || this.roof;
    applyVisibility(this.model, {
      floors: this.floors, floor: this.floor, outside,
      isolated: !outside && (this.drafting || !this.showContext) && this.floors.length > 0,
      wholeOwn: this.mode === 'floor' && this.wholeWalls, roofs: this.roofBuildings, hidden: this.hiddenBuildings,
    });
    this.modelVersion++;
    this.xray.sync(true);
    this.requestRender();
  }

  private updateGrid(): void {
    const plan = this.mode === 'plan';
    const show = !this.filming && (this.gridOverride ?? (plan || this.showGrid));
    const t = this.controls.target, mpp = this.metresPerPixel();
    // The plan: a square over the view. 3D: round the target, fading out, on the floor and under the furniture.
    const half = plan ? mpp * Math.max(this.el.clientWidth, this.el.clientHeight) * 0.62 + 1 :
      Math.min(120, Math.max(10, this.persp.position.distanceTo(t) * 0.8));
    this.grid.ink(plan);
    const spacing = this.grid.update(show, { centre: [t.x, -t.z], half, z: this.floorZ() + 0.012, step: this.gridStep, mpp, fade: !plan });
    if (spacing !== undefined) this.onGrid?.(spacing);
  }

  /** The box of the building the home is in, when it is shown (#917, within-view.ts), in house coordinates. */
  around?: () => THREE.Box3 | null;
  private aroundOutside(): THREE.Box3 | null { return this.site ? this.around?.() ?? null : null; }
  /** The sun's shadow reaches over the house, and from outside over the building it is in. */
  fitSun(): void { this.look.fit(this.modelBox(), this.aroundOutside() ?? undefined); }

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
    this.persp.fov = this.lens;
    this.persp.updateProjectionMatrix();
    // the viewer's framing (house metres, z up); house (x, y, z) is world (x, z, -y)
    const view = frameBox(box.min.toArray(), box.max.toArray(), this.persp.aspect, { fov: this.persp.fov });
    const world = ([x, y, z]: [number, number, number]) => new THREE.Vector3(x, z, -y);
    this.controls.target.copy(world(view.target));
    this.persp.position.copy(world(orbitPosition(view)));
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
    return groundAxes({ position: this.persp.position, target: this.controls.target });
  }

  /** Pan by metres along the ground: right and up as groundAxes() gives them (the camera keys). */
  panBy(right: number, up: number): void {
    panGround({ position: this.camera.position, target: this.controls.target }, this.groundAxes(), right, up);
    this.controls.update();
    this.requestRender();
  }

  /** Orbit about the target around the vertical by radians (3D views; Q and E). */
  orbitBy(rad: number): void {
    if (this.mode === 'plan') return;
    orbitRound({ position: this.persp.position, target: this.controls.target }, rad);
    this.controls.update();
    this.requestRender();
  }

  /** How many metres the view shows across (near the target). */
  visibleWidth(): number { return this.metresPerPixel() * (this.el.clientWidth || 1); }

  /** What `frame` fits at the roof level when no box is given (main.ts: the roofs of the building on screen). */
  roofFocus?: () => THREE.Box3 | undefined;
  /** At the roof level: roof i stands on another building than the one on screen (#738). Seen, never taken. */
  otherRoof(i: number): boolean { return this.roof && otherBuildings(this.roofBuildings, this.roofBuilding, i); }

  /** The pixels at the bottom and top of the view that are covered: by a raised bottom sheet (phone-sheet.ts
   *  sets --sheet-cover: #942), and on a phone-wide window by floating bars (the tool bar: #749). frame() fits
   *  the box into what is left. */
  coverInsets(): { top: number; bottom: number } {
    const w = this.el.clientWidth;
    if (!w) return { top: 0, bottom: 0 };
    const v = this.el.getBoundingClientRect(), bars: DOMRect[] = [];
    const sheet = parseFloat(this.el.closest('main')?.style.getPropertyValue('--sheet-cover') || '0');
    if (w > 500) return viewCover(v, sheet, bars);   // wider than a phone held upright: the bar does not span the view
    for (const e of this.el.querySelectorAll<HTMLElement>('#context-bar')) {
      if (!e.checkVisibility()) continue;
      const r = e.getBoundingClientRect();
      if (r.width >= v.width * 0.5) bars.push(r);
    }
    const out = viewCover(v, sheet, bars);
    // inside one of several buildings the centred "Whole plot" button (#746) sits at the top; the roof level and the
    // floors share a framing, and the button comes a frame after the floor, so the space is kept from the view itself
    const inside = !this.site && (this.roof ? this.roofBuilding : this.floors[this.floor]?.building);
    if (inside) {
      const b = this.el.querySelector<HTMLElement>('#back-to-plot')?.getBoundingClientRect();
      out.top = Math.max(out.top, b?.height ? b.bottom - v.top + 8 : 120);
    }
    return out;
  }

  /** Fit a box (house coordinates), else the floor looked at (the whole house from outside). `cover`: what bars cover,
   *  by default coverInsets(); a caller that has made room for its own card already passes none. */
  frame(focus?: THREE.Box3, cover = this.coverInsets()): void {
    focus ??= this.roof ? this.roofFocus?.() : undefined;
    const round = focus ? null : this.aroundOutside();              // from outside: the whole building the home is in (#917)
    const b = focus ?? this.modelBox(!this.site);
    if (round) b.union(round);
    const c = b.getCenter(new THREE.Vector3());
    const size = b.getSize(new THREE.Vector3());
    const target = new THREE.Vector3(c.x, this.floorZ(), -c.y);       // to world (y up)
    this.controls.target.copy(target);
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    const free = Math.max(h - cover.top - cover.bottom, h * 0.3) / h;       // the share of the height left for the box
    const lift = (cover.bottom - cover.top) / 2;                              // px the free area's middle sits above the view's
    const r = Math.max(size.x, size.y, 4, round ? size.z * 1.3 : 0) / free;
    if (round && this.mode !== 'plan') { target.y = c.z; this.controls.target.y = c.z; }
    if (this.mode === 'plan') {
      const fit = Math.max(size.y / 2, ((size.x / 2) * h * free) / w);
      const half = (focus ? fit * 1.1 + 0.15 : fit * 1.22 + 1) / free;
      target.z += (lift * 2 * half) / h;                                   // the view's middle goes below the box's
      this.controls.target.copy(target);
      this.ortho.top = half; this.ortho.bottom = -half;
      this.ortho.zoom = 1;
      this.fitOrtho();
      this.ortho.position.set(target.x, target.y + 100, target.z);
    } else {
      const outside = this.site || this.roof;
      const tanFull = Math.tan(THREE.MathUtils.degToRad(this.lens / 2));
      this.persp.fov = this.lens;
      this.persp.updateProjectionMatrix();
      if (outside) {
        const k = Math.tan(THREE.MathUtils.degToRad(22.5)) / Math.tan(THREE.MathUtils.degToRad(this.lens / 2));   // the offsets were made for 45°
        this.persp.position.set(target.x - r * 0.575 * k, target.y + r * 2.185 * k, target.z + r * 1.725 * k);
      } else {
        const floor = this.floors[this.floor];
        const height = focus ? size.z : (this.wholeWalls ? floor?.height : floor?.cut) ?? 1.2;
        this.controls.target.y = focus ? c.z : this.floorZ() + height / 2;
        const back = new THREE.Vector3(-0.32, 1.36, 1).normalize();
        const right = new THREE.Vector3().crossVectors(this.persp.up, back).normalize();
        const up = new THREE.Vector3().crossVectors(back, right);
        // Fit all eight corners, including their depth towards the camera.
        const tan = Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)) * free;
        const aspect = this.persp.aspect / free;
        let distance = 4;
        for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
          const p = new THREE.Vector3(x * size.x, y * height, z * size.y).multiplyScalar(0.5);
          const span = Math.max(Math.abs(p.dot(right)) / aspect, Math.abs(p.dot(up)));
          distance = Math.max(distance, p.dot(back) + 1.18 * span / tan);
        }
        this.persp.position.copy(this.controls.target).addScaledVector(back, distance);
      }
      if (lift) {                                                         // slide the view up the screen, off the bars
        const forward = this.controls.target.clone().sub(this.persp.position);
        const up = new THREE.Vector3().crossVectors(new THREE.Vector3().crossVectors(forward, this.persp.up), forward).normalize();
        const shift = up.multiplyScalar(-(lift * 2 * tanFull * forward.length()) / h);
        this.controls.target.add(shift);
        this.persp.position.add(shift);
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

  /** Pointer on the Site's ground. A cutout or hidden mesh uses the continuous terrain instead, and so does
   *  `solved`: the ground `site` says, whatever is drawn now (a brush stroke in progress, #246). */
  sitePoint(ev: { clientX: number; clientY: number }, site?: Site, solved = false): [number, number] | null {
    const grade = site?.grade ?? this.floorZ();
    const grid = site?.terrain && solveTerrain(site);
    if (this.mode === 'plan' || !grid) return this.floorPoint(ev, grade);

    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    const ground = solved ? [] : this.objectsWhere(x => x.role === 'ground').filter(visible);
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

  /** How far a house point is from the camera. */
  eyeDistance(p: [number, number, number]): number {
    return this.camera.position.distanceTo(new THREE.Vector3(p[0], p[2], -p[1]));
  }

  /** The nearest visible object under the pointer that tells what it is (src or uid, or a wall's or
   *  window's shared object: extras.wallPart), with the hit point (house coordinates). In the floor
   *  views only the floor looked at (and the garden) can be picked. */
  pick(ev: { clientX: number; clientY: number }, filter?: (x: Record<string, any>) => boolean, surfaces = false, anywhere = false): { obj: THREE.Object3D; extras: Record<string, any>; /** the key of the material there */ mat?: string; normal: [number, number, number]; point: [number, number, number] } | null {
    this.raycaster.setFromCamera(this.ndc(ev), this.camera);
    this.xray.sync();
    const hits = this.raycaster.intersectObjects(this.model.children, true);
    const fid = this.floors[this.floor]?.id;
    for (const h of hits) {
      if (!visible(h.object) || this.xray.passes(h.object, h.point)) continue;
      if (h.object.userData.cutPatched && this.cutaway.hides(h.point)) continue;   // a lowered wall: only what is left of it
      const info = pickInfo(h.object) ?? (surfaces ? { obj: h.object, extras: h.object.userData } : null);
      if (!info) continue;
      if (this.drafting && (info.extras.role === 'lamp' || ((info.extras.uid || info.extras.over) && this.hiddenLayers.has('items')))) continue;
      // the garden, and a deck raised to a floor's level (#524), are taken from every floor's view
      if (!this.site && !this.roof && info.extras.role !== 'ground_item' && info.extras.role !== 'deck' && floorOf(info.obj) !== fid) continue;
      // a turned building is edited from its own floors, in its own coordinates, and the garden from the site (#603)
      const strange = this.elsewhere(floorOf(info.obj)) && (this.site || this.roof), garden = info.extras.role === 'ground_item' || info.extras.role === 'deck';
      // the roofs all hang on one floor of the house: at the roof level each says for itself whose it is (#738)
      const roof = this.roof && this.roofBuildings ? roofIndexOfSrc(String(info.extras.src ?? '')) : null;
      if (((roof === null ? strange : this.otherRoof(roof)) && !anywhere) || (this.placedAs && garden)) continue;
      // in a floor view the only roofs shown are other buildings' (#599): surroundings, not things of this floor
      if (!this.site && !this.roof && this.roofBuildings && roofIndexOfSrc(String(info.extras.src ?? '')) !== null) continue;
      if (filter && !filter(info.extras)) continue;
      const n = (h.face?.normal.clone() ?? new THREE.Vector3(0,1,0)).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld));
      const m = (h.object as THREE.Mesh).material, mat = (Array.isArray(m) ? m[h.face?.materialIndex ?? 0] : m)?.userData.key as string | undefined;
      return { ...info, mat, normal: [n.x,-n.z,n.y], point: [h.point.x, -h.point.z, h.point.y] };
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
