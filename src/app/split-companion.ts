// The 3D pane of "Side by side" (split-view.ts): the house the editor has built, seen through a camera of its own.
// It builds nothing: its meshes are copies that share the editor's geometry and materials, with their own
// visibility (the floor's 3D view while the editor shows the plan) and, during a drag, the dragged things'
// places. It draws only when something changed. It looks and selects; editing is the plan pane's.
// The walls are the editor's 3D view's (#780): whole or cut (vp.wholeWalls), and, whole, lowered when in the
// camera's way (cutaway.ts, a cutaway of this pane's own camera).

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { roofIndexOfSrc } from '../core/roof-level.ts';
import { Cutaway } from './cutaway.ts';
import { frameBox, orbitPosition } from '../viewer/profiles.ts';
import { detailLook, editRatio, onDetail } from './detail.ts';
import type { Editor, Selection } from './editor.ts';
import { Highlight, type Mark } from './highlight.ts';
import { createLook, LOOK, type Look } from './look.ts';
import { onCanvasChange } from './canvas-theme.ts';
import { isSurface, markOf, type MarkView } from './selection-draw.ts';
import { layerOf } from './split-logic.ts';
import { floorOf, isGarden, pickInfo } from './three-scene.ts';
import { frameKey } from '../core/frame.ts';
import { lensMove } from './lens-logic.ts';
import { groundAxes, orbitRound, panGround, type CameraPane } from './camera-moves.ts';
import { wallsNow } from './cutaway.ts';
import { applyVisibility, nearPlane } from './viewport.ts';
import { WithinView } from './within-view.ts';

const CLICK_PX = 5;

export class Companion implements CameraPane {
  readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  readonly camera = new THREE.PerspectiveCamera(LOOK.fov, 1, 0.05, 2000);
  readonly controls: OrbitControls;
  /** Frames drawn (tests: it draws only when something changed). */
  frames = 0;
  private readonly scene = new THREE.Scene();
  private readonly root = new THREE.Group();            // house coordinates
  readonly model = new THREE.Group();
  private readonly none = new THREE.Group();
  private readonly look: Look;
  private readonly highlight: Highlight;
  /** The building the home is in (#917), beside the copies as it is beside the editor's model: never picked. */
  readonly within: WithinView;
  /** Walls between this camera and what it looks at, lowered. */
  readonly cutaway = new Cutaway();
  private readonly prepared = new Set<THREE.Object3D>();   // the copies that have materials for it
  private cutAt = 0;
  private wallChoice = '';
  /** Each of the editor's floor roots and its copy here, object by object. */
  private copies = new Map<THREE.Object3D, { root: THREE.Object3D; kids: THREE.Object3D[]; pairs: [THREE.Object3D, THREE.Object3D][] }>();
  private layered: THREE.Object3D[] = [];
  private shownKey = '';
  private marks: [Mark[], Mark | null] | null = null;
  private marksDirty = true;
  private frame3d = 0;
  private fitted = false;                               // the camera is where Fit put it: a new size fits again
  private framed = -1;                                  // the house (ed.session) the camera was framed for
  private level = '';
  private z = 0;
  private room = '';
  private down: { x: number; y: number; id: number } | null = null;
  private hoverAt: PointerEvent | null = null;
  private hoverFrame = 0;
  private readonly resize: ResizeObserver;
  private readonly offDetail: () => void;

  constructor(private ed: Editor, private el: HTMLElement, private tool: () => string, private refuse: () => void) {
    this.camera.fov = ed.vp.lens;
    this.renderer.setPixelRatio(editRatio());
    this.renderer.shadowMap.enabled = true;
    this.root.rotation.x = -Math.PI / 2;
    this.root.add(this.model);
    this.scene.add(this.root);
    this.look = createLook(this.renderer, this.scene);
    this.look.shadows(detailLook().shadows);
    this.look.setMode('floor');
    this.within = new WithinView(ed, ed.vp, { root: this.root, solid: () => true, changed: () => { this.fitSun(); this.requestRender(); } });
    onCanvasChange(() => this.requestRender());
    this.offDetail = onDetail(() => {
      const r = this.el.getBoundingClientRect();
      this.renderer.setPixelRatio(editRatio());
      this.renderer.setSize(r.width, r.height, false);
      this.look.shadows(detailLook().shadows);
      this.requestRender();
    });
    this.highlight = new Highlight(this.renderer, this.model, this.root, (m) => this.cutaway.patch(m));
    const canvas = this.renderer.domElement;
    el.prepend(canvas);
    this.camera.position.set(10, 18, 22);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('change', () => this.requestRender());
    this.controls.addEventListener('start', () => { this.fitted = false; });
    canvas.addEventListener('webglcontextrestored', () => this.requestRender());
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => { this.down = e.button === 0 && e.isPrimary ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null; });
    canvas.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (d && d.id === e.pointerId && Math.hypot(e.clientX - d.x, e.clientY - d.y) <= CLICK_PX) this.click(e);
    });
    canvas.addEventListener('dblclick', (e) => {
      const s = this.tool() === 'select' ? this.pick(e) : null;
      if (isSurface(this.ed, s)) this.ed.select(s);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      this.hoverAt = e;
      this.hoverFrame ||= requestAnimationFrame(() => {
        this.hoverFrame = 0;
        if (this.hoverAt && this.tool() === 'select') this.ed.hover(this.pick(this.hoverAt));
      });
    });
    canvas.addEventListener('pointerleave', () => { this.hoverAt = null; if (this.tool() === 'select') this.ed.hover(null); });
    this.resize = new ResizeObserver(() => this.fitSize());
    this.resize.observe(el);
    this.fitSize();
  }

  private fitSize(): void {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.fitted) this.fit();
    this.draw();                                        // at once: a resized canvas is empty until drawn
  }

  requestRender(): void {
    this.frame3d ||= requestAnimationFrame(() => this.draw());
  }

  /** The editor drew a frame or changed something: draw here too if what is shown here changed. */
  changed(): void {
    const h = this.ed.vp.highlight;
    this.within.sync();
    const walls = `${this.ed.vp.wholeWalls}|${this.ed.vp.autoHalfWalls}`;
    if (walls !== this.wallChoice) { this.wallChoice = walls; this.shownKey = ''; }   // show the parts again
    if (this.camera.fov !== this.ed.vp.lens) {              // the lens is the 3D view's too (#832)
      const t = this.controls.target, k = lensMove(this.camera.fov, this.ed.vp.lens);
      this.camera.fov = this.ed.vp.lens;
      this.camera.updateProjectionMatrix();
      this.camera.position.sub(t).multiplyScalar(k).add(t);
      this.controls.update();
      this.requestRender();
    }
    if (this.key() !== this.shownKey || this.marks?.[0] !== h.selected || this.marks?.[1] !== h.hovered) this.marksDirty = true;
    if (this.follow()) this.marksDirty = true;
    if (this.marksDirty) this.requestRender();
  }

  private key(): string {
    const vp = this.ed.vp;
    return [vp.modelVersion, vp.model.children.map((c) => c.id), vp.floor, vp.site, vp.roof, frameKey({ frame: vp.placedAs }), vp.showContext, this.ed.states.room?.src ?? '', ...vp.hiddenLayers].join('|');
  }

  /** Put what is dragged in the plan (moved there without a build) where it is now; true: something moved. */
  private follow(): boolean {
    let moved = false;
    for (const { pairs } of this.copies.values()) for (const [from, to] of pairs) {
      if (!from.position.equals(to.position)) { to.position.copy(from.position); moved = true; }
      if (!from.quaternion.equals(to.quaternion)) { to.quaternion.copy(from.quaternion); moved = true; }
    }
    return moved;
  }

  /** Copy the floor roots that are new, drop those that are gone and show the parts of the 3D floor view. */
  private sync(): void {
    const key = this.key();
    if (key === this.shownKey) return;
    this.shownKey = key;
    const vp = this.ed.vp, live = new Set(vp.model.children);
    // a root lives on when only some of its objects change (Viewport.patchRoot): its copy is then of another model
    const same = (from: THREE.Object3D, kids: THREE.Object3D[]) => from.children.length === kids.length && from.children.every((o, i) => o === kids[i]);
    for (const [from, c] of [...this.copies]) if (!live.has(from) || !same(from, c.kids)) { this.model.remove(c.root); this.copies.delete(from); }
    for (const from of vp.model.children) {
      if (this.copies.has(from)) continue;
      const root = from.clone(true), a: THREE.Object3D[] = [], b: THREE.Object3D[] = [];
      from.traverse((o) => a.push(o));
      root.traverse((o) => b.push(o));
      this.copies.set(from, { root, kids: [...from.children], pairs: a.map((o, i) => [o, b[i]!]) });
      this.model.add(root);
    }
    this.model.position.copy(vp.model.position);         // the open building's own coordinates (#603)
    this.model.quaternion.copy(vp.model.quaternion);
    for (const o of this.layered) o.visible = true;
    this.layered = [];
    const outside = vp.site || vp.roof;
    applyVisibility(this.model, { floors: vp.floors, floor: vp.floor, outside, isolated: !outside && !vp.showContext && vp.floors.length > 0, wholeOwn: vp.wholeWalls, roofs: vp.roofBuildings });
    const devices = new Set<string>();
    for (const f of this.ed.house?.floors ?? []) for (const d of [...f.devices, ...f.lamps]) if (d.uid) devices.add(d.uid);
    this.model.traverse((o) => {
      const layer = o.visible ? layerOf(o.userData, devices) : null;
      if (layer && layer !== 'electrical' && vp.hiddenLayers.has(layer)) { o.visible = false; this.layered.push(o); }
    });
    this.prepareCuts();
    this.fitSun();
    this.place();
  }

  /** The building the home is in, seen from the whole plot, as the editor's own 3D has it. */
  private around(): THREE.Box3 | null { return this.ed.vp.site ? this.within.box() : null; }
  private fitSun(): void { this.look.fit(this.ed.vp.modelBox(), this.around() ?? undefined); }

  /** Keep the camera with the floor: it moves up and down with it, and frames a new house, level or isolated room. */
  private place(): void {
    const vp = this.ed.vp;
    if (!vp.model.children.length || !vp.floors.length) return;
    const building = vp.site ? '' : (vp.roof ? vp.roofBuilding : vp.floors[vp.floor]?.building) ?? '';
    const level = `${vp.site ? 'site' : vp.roof ? 'roof' : 'floor'}|${building}|${frameKey({ frame: vp.placedAs })}`, room = this.ed.states.room?.src ?? '';
    const z = vp.floorZ();
    if (this.framed !== this.ed.session || level !== this.level || room !== this.room) {
      this.framed = this.ed.session;
      this.level = level;
      this.room = room;
      this.z = z;
      return this.fit();
    }
    this.camera.position.y += z - this.z;
    this.controls.target.y += z - this.z;
    this.z = z;
    this.controls.update();
  }

  /** Frame the floor (the whole house from the site and roof levels, or when asked for). */
  fit(house = false): void {
    const vp = this.ed.vp, floor = !house && !vp.site && !vp.roof, box = vp.modelBox(floor);
    if (floor) {
      const f = vp.floors[vp.floor];
      box.min.z = vp.floorZ();
      box.max.z = box.min.z + ((vp.wholeWalls ? f?.height : f?.cut) ?? 1.2);
    }
    const round = this.around();
    if (round) box.union(round);
    this.frame(box);
    this.fitted = !house;                               // a new size fits the floor again
  }

  /** Look at a box in house coordinates, from this pane's usual side. */
  frame(box: THREE.Box3): void {
    const view = frameBox(box.min.toArray(), box.max.toArray(), this.camera.aspect, { fov: this.camera.fov });
    const world = ([x, y, z]: [number, number, number]) => new THREE.Vector3(x, z, -y);
    this.controls.target.copy(world(view.target));
    this.camera.position.copy(world(orbitPosition(view)));
    this.controls.update();
    this.fitted = false;
    this.requestRender();
  }

  // --- the camera keys (#851), as in the editor's own 3D view ---
  private get eye() { return { position: this.camera.position, target: this.controls.target }; }

  visibleWidth(): number {
    return 2 * this.camera.position.distanceTo(this.controls.target) * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect;
  }

  panBy(right: number, up: number): void {
    this.fitted = false;
    panGround(this.eye, groundAxes(this.eye), right, up);
    this.controls.update();
  }

  orbitBy(rad: number): void {
    this.fitted = false;
    orbitRound(this.eye, rad);
    this.controls.update();
  }

  zoomBy(factor: number): void {
    this.fitted = false;
    const off = this.camera.position.clone().sub(this.controls.target);
    off.setLength(THREE.MathUtils.clamp(off.length() / factor, 0.3, 1500));
    this.camera.position.copy(this.controls.target).add(off);
    this.controls.update();
  }

  /** The meshes to outline here for the editor's selection and hover. */
  private mark(): void {
    const ed = this.ed, vp = ed.vp;
    this.marks = [vp.highlight.selected, vp.highlight.hovered];
    this.marksDirty = false;
    const view: MarkView = {
      mode: 'floor', drafting: false, wholeWalls: vp.wholeWalls, site: vp.site, roof: vp.roof, hiddenLayers: vp.hiddenLayers, floorZ: () => vp.floorZ(),
      objectsWhere: (pred) => { const out: THREE.Object3D[] = []; this.model.traverse((o) => { if (pred(o.userData)) out.push(o); }); return out; },
    };
    const selected: Mark[] = [];
    let hovered: Mark | null = null;
    if (ed.doc && !ed.bare) ed.asDrawn(() => {
      const strokes = new THREE.Group();                // plan strokes: not drawn here
      for (const s of ed.selected) { const m = markOf(ed, s, strokes, view); if (m) selected.push(m); }
      const m = ed.hovered && markOf(ed, ed.hovered, strokes, view);
      if (m) hovered = { ...m, hover: true };
      strokes.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    });
    this.highlight.set(selected, hovered);
  }

  /** How many things are outlined here (tests). */
  get marked(): number { return this.highlight.selected.length; }

  draw(): void {
    cancelAnimationFrame(this.frame3d);
    this.frame3d = 0;
    this.sync();
    this.follow();
    this.within.frame();
    if (this.marksDirty) this.mark();
    const lowering = this.lower();
    const near = nearPlane(this.camera.position.distanceTo(this.controls.target));
    if (Math.abs(near - this.camera.near) > 1e-4) { this.camera.near = near; this.camera.updateProjectionMatrix(); }
    this.look.sync(this.controls.target, this.none);
    this.renderer.render(this.scene, this.camera);
    this.highlight.render(this.camera, false);
    this.frames++;
    if (lowering) this.requestRender();
  }

  /** New copies get materials of their own, cut for this camera (the copied ones are cut for the editor's);
   *  those of copies taken away are freed. */
  private prepareCuts(): void {
    for (const root of this.prepared) if (root.parent !== this.model) { this.cutaway.release(root); this.prepared.delete(root); }
    for (const root of this.model.children) {
      if (this.prepared.has(root)) continue;
      root.traverse((o) => { delete o.userData.cutPatched; });
      this.cutaway.prepare(root);
      this.prepared.add(root);
    }
  }

  /** Lower the walls in this camera's way, as the editor's 3D view does (viewport.ts); true: still moving. */
  private lower(): boolean {
    const vp = this.ed.vp, now = performance.now(), dt = Math.min(0.05, (now - this.cutAt) / 1000);
    this.cutAt = now;
    const shown = new Set<string>();
    for (const r of this.model.children) if (r.visible && r.userData.floor !== undefined) shown.add(String(r.userData.floor));
    return this.cutaway.update({
      model: this.model, floors: vp.floors, dt, cam: this.camera.position, target: this.controls.target,
      shown: (id) => shown.has(id) && vp.floors[vp.floor]?.id === id,      // the viewed floor's walls
      active: wallsNow({ mode: 'floor', site: vp.site, roof: vp.roof, wholeWalls: vp.wholeWalls, autoHalfWalls: vp.autoHalfWalls }).lower,
    });
  }

  /** What the pointer is over, as the editor's own 3D view picks it (viewport.ts pick). */
  pick(ev: { clientX: number; clientY: number }): Selection | null {
    const ed = this.ed, vp = ed.vp;
    if (!ed.ready) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.camera);
    this.scene.updateMatrixWorld();
    const fid = vp.floors[vp.floor]?.id;
    let behind = false;                 // at the roof level: something of the house is in front
    for (const h of ray.intersectObjects(this.model.children, true)) {
      let shown = true;
      for (let o: THREE.Object3D | null = h.object; o; o = o.parent) shown &&= o.visible;
      if (h.object.userData.cutPatched && this.cutaway.hides(h.point)) continue;   // a lowered wall: only what is left of it
      const info = shown ? pickInfo(h.object) : null;
      if (!info) continue;
      const x = info.extras, f = vp.floors.find((q) => q.id === floorOf(info.obj));
      const roof = vp.roof && vp.roofBuildings ? roofIndexOfSrc(String(x.src ?? '')) : null;
      if (roof !== null ? vp.otherRoof(roof) : (vp.site || vp.roof) && f && frameKey(f) !== frameKey({ frame: vp.placedAs })) continue;   // taken from its own floors (#603)
      if (vp.placedAs && (x.role === 'ground_item' || x.role === 'deck')) continue;
      if (vp.roof && roofIndexOfSrc(String(x.src ?? '')) === null && (behind || !isGarden(x))) { behind = true; continue; }     // roofs, and the garden's things (#847)
      if (!vp.site && !vp.roof && x.role !== 'ground_item' && x.role !== 'deck' && floorOf(info.obj) !== fid) continue;
      if (!vp.site && !vp.roof && vp.roofBuildings && roofIndexOfSrc(String(x.src ?? '')) !== null) continue;   // another building's roof (#599)
      return ed.selectionFrom(x, [h.point.x, -h.point.z, h.point.y]);
    }
    return null;
  }

  /** A click selects (Shift or Ctrl/⌘ adds or takes away); with another tool than Select it does nothing. */
  private click(ev: PointerEvent): void {
    if (this.tool() !== 'select') return this.refuse();
    const ed = this.ed;
    if (!ed.ready) return;
    const hit = this.pick(ev);
    // a floor or ground surface is taken by a double click, as in the editor's own views
    const sel = isSurface(ed, hit) && !ed.selected.some((s) => s.src === hit!.src) ? null : hit;
    if (!(ev.shiftKey || ev.ctrlKey || ev.metaKey)) return ed.select(sel);
    if (!sel) return;
    const same = (s: Selection) => JSON.stringify(s.path) === JSON.stringify(sel.path);
    const rest = ed.selected.filter((s) => !same(s));
    const next = rest.length < ed.selected.length ? rest : [...rest, sel];
    ed.select(next[0] ?? null, next.slice(1));
  }

  /** Free everything on the GPU. The shared geometry, materials and textures are freed too, so that nothing keeps
   *  a reference to this renderer; the editor's own renderer uploads them again when it next draws them. */
  dispose(): void {
    this.offDetail();
    cancelAnimationFrame(this.frame3d);
    cancelAnimationFrame(this.hoverFrame);
    this.resize.disconnect();
    this.controls.dispose();
    this.highlight.dispose();
    this.within.dispose();
    const textures = new Set<THREE.Texture>();
    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of [mesh.material].flat()) {
        const map = (m as THREE.MeshStandardMaterial).map;
        if (map) textures.add(map);
        m.dispose();
      }
    });
    for (const t of textures) t.dispose();
    for (const root of this.prepared) this.cutaway.release(root);
    this.prepared.clear();
    (this.scene.environment as THREE.Texture | null)?.dispose();
    (this.scene.background as THREE.Texture | null)?.dispose?.();
    this.scene.traverse((o) => (o as THREE.DirectionalLight).shadow?.dispose?.());
    this.model.clear();
    this.copies.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.frame3d = -1;                                  // nothing is drawn from here on
    this.ed.vp.requestRender();
  }
}
