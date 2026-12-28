// The piece in the piece editor (#856, piece-editor.ts), in 3D: turned freely, a part chosen by a click and dragged to
// move it, with handles for its size and its height above the floor. It draws what it is given and says what the
// person does; the piece itself is changed by the editor.
import { dragEscape } from './drag-escape.ts';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelSpec, P3 } from '../core/model-spec.ts';
import { partCentre, partSize, turned } from '../core/piece-parts.ts';
import { solids } from '../geom/model-build.ts';
import { t } from './i18n.ts';
import { clear, frame, stage } from './model-view.ts';

/** House x, y (front), z (up) and three's axes, turned so the front is seen (as in model-view.ts). */
const to3 = (p: readonly number[]) => new THREE.Vector3(-p[0]!, p[2]!, p[1]!);
const toHouse = (v: THREE.Vector3): P3 => [-v.x, v.z, v.y];

export type Drag = { kind: 'move'; by: P3 } | { kind: 'size'; axis: 0 | 1 | 2; by: number; keep: -1 | 1 };
export interface ViewHost {
  /** A part was clicked; null: nothing was. */
  pick(part: number | null): void;
  /** The selected part is dragged: how far since the drag began. `done`: let go; `fine`: not to whole steps. */
  drag(d: Drag, done: boolean, fine: boolean): void;
  /** The drag was given up. */
  dropDrag(): void;
}
type Handle = { el: HTMLElement; axis: 0 | 1 | 2; end: 1 | -1 } | { el: HTMLElement; axis: 'up'; end: 1 };
export type Side = 'corner' | 'front' | 'side' | 'top';
const LOOK: Record<Side, [number, number, number]> = { corner: [0.55, 0.45, 1], front: [0, 0.02, 1], side: [1, 0.02, 0], top: [0, 1, 0.001] };

export class PieceView {
  readonly el = document.createElement('div');
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = stage();
  private camera = new THREE.PerspectiveCamera(28, 1);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private marks = new THREE.Group();
  private ground = new THREE.Group();
  private front = document.createElement('span');
  private handles: Handle[] = [];
  private spec: ModelSpec | null = null;
  private selected = -1;
  private resizes = new ResizeObserver(() => this.resize());
  private due = 0;
  private framed = false;
  private ray = new THREE.Raycaster();
  private dragging: { pointer: number; target: HTMLElement; to: (e: PointerEvent) => Drag | null; last: Drag | null } | null = null;
  private pressed: { pointer: number; x: number; y: number } | null = null;

  constructor(private host: ViewHost) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.canvas = this.renderer.domElement;
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', t('The piece in 3D. Arrow keys move the selected part, Page Up and Page Down raise and lower it.'));
    this.el.className = 'pe-view';
    this.front.className = 'pe-front';
    this.front.textContent = t('Front|of a piece');
    this.el.append(this.canvas, this.front);
    this.scene.add(this.ground, this.group, this.marks);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.addEventListener('change', () => this.draw());
    for (const [axis, end] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], ['up', 1]] as const) {
      const el = document.createElement('div');
      el.className = `pe-handle${axis === 'up' ? ' up' : ''}`;
      el.dataset.handle = `${axis === 'up' ? 'up' : 'xyz'[axis]}${end > 0 ? '+' : '-'}`;
      el.title = axis === 'up' ? t('Drag to raise or lower the part') : axis === 2 ? t('Drag to change the height') : axis === 0 ? t('Drag to change the width') : t('Drag to change the depth');
      el.hidden = true;
      el.addEventListener('pointerdown', (e) => this.grab(e, el, axis === 'up' ? this.alongUp(e) : this.alongAxis(e, axis, end)));
      this.el.append(el);
      this.handles.push({ el, axis, end } as Handle);
    }
    // before the turning: a press on the selected part moves it, anything else turns the piece
    this.canvas.addEventListener('pointerdown', (e) => this.down(e), true);
    this.canvas.addEventListener('pointerup', (e) => this.up(e));
    this.canvas.addEventListener('pointercancel', () => { this.pressed = null; });
    this.resizes.observe(this.el);
  }

  show(spec: ModelSpec, selected: number): void {
    this.spec = spec;
    this.selected = selected;
    clear(this.group);
    clear(this.marks);
    const accent = new THREE.Color(getComputedStyle(this.el).getPropertyValue('--pe-mark').trim() || '#0f7a5a');
    for (const s of solids(spec)) for (const g of s.mesh.groups.values()) {
      const turn = (a: number[]) => { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) { out[i] = -a[i]!; out[i + 1] = a[i + 2]!; out[i + 2] = a[i + 1]!; } return out; };
      const geo = new THREE.BufferGeometry(), m = g.material;
      geo.setAttribute('position', new THREE.BufferAttribute(turn(g.pos), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(turn(g.nrm), 3));
      const mat = new THREE.MeshStandardMaterial({ color: m.color, roughness: m.rough, metalness: Math.min(m.metal, 0.6), transparent: m.alpha < 1, opacity: m.alpha });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData = { part: s.part, side: s.side };
      this.group.add(mesh);
      if (s.part !== selected) continue;
      mat.emissive = accent;
      mat.emissiveIntensity = 0.18;
      // its edges, also through what stands before it
      const edges = new THREE.EdgesGeometry(geo, 30);
      this.marks.add(new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: accent })),
        new THREE.LineSegments(edges.clone(), new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.35, depthTest: false })));
    }
    if (!this.framed && this.el.clientWidth) this.look('corner');
    this.draw();
  }

  /** See the whole piece from this side. */
  look(side: Side): void {
    if (!this.group.children.length) return;
    this.framed = true;
    const middle = frame(this.camera, this.group), far = this.camera.position.distanceTo(middle);
    this.camera.position.copy(middle).addScaledVector(new THREE.Vector3(...LOOK[side]).normalize(), far);
    this.camera.near = far / 200;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(middle);
    this.controls.update();
    this.floor();
    this.draw();
  }

  /** The floor under the piece: squares of 10 cm, or 50 cm under a large one. */
  private floor(): void {
    clear(this.ground);
    const box = new THREE.Box3().setFromObject(this.group), reach = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z, 0.1) * 1.35;
    const step = reach > 1.6 ? 0.5 : 0.1, n = Math.ceil(reach / step);
    const grid = new THREE.GridHelper(2 * n * step, 2 * n, 0x8a948c, 0xb9c1ba);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    grid.position.y = -0.0015;
    this.ground.add(grid);
    this.ground.userData.front = n * step;
  }

  /** The way a step to the right and a step away from the viewer go on the piece's own axes, as whole axes. */
  ways(): { right: P3; away: P3 } {
    const whole = (v: THREE.Vector3): P3 => { const [x, y] = toHouse(v); return Math.abs(x) > Math.abs(y) ? [Math.sign(x), 0, 0] : [0, Math.sign(y) || 1, 0]; };
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), ahead = this.camera.getWorldDirection(new THREE.Vector3());
    ahead.y = 0;
    if (ahead.lengthSq() < 0.05) ahead.copy(up).setY(0);           // from straight above: up on the screen
    return { right: whole(right), away: whole(ahead) };
  }

  // --- dragging ---------------------------------------------------------------------------------------------------
  private aim(e: { clientX: number; clientY: number }): THREE.Ray {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    return this.ray.ray;
  }
  private hit(e: PointerEvent): THREE.Intersection | null {
    this.aim(e);
    return this.ray.intersectObjects(this.group.children, false)[0] ?? null;
  }
  /** How far along the line through `from` in direction `dir` the pointer is. */
  private along(e: PointerEvent, from: THREE.Vector3, dir: THREE.Vector3): number | null {
    const ray = this.aim(e), w = from.clone().sub(ray.origin), b = dir.dot(ray.direction), k = 1 - b * b;
    return k < 1e-3 ? null : (b * w.dot(ray.direction) - w.dot(dir)) / k;
  }
  private alongAxis(e: PointerEvent, axis: 0 | 1 | 2, end: 1 | -1) {
    const p = this.spec!.parts[this.selected]!, way = turned([0, 1, 2].map((k) => (k === axis ? end : 0)) as P3, p.rot);
    const from = to3(partCentre(p)), dir = to3(way).normalize(), start = this.along(e, from, dir);
    return (m: PointerEvent): Drag | null => { const now = this.along(m, from, dir); return start === null || now === null ? null : { kind: 'size', axis, by: now - start, keep: end > 0 ? -1 : 1 }; };
  }
  private alongUp(e: PointerEvent) {
    const from = to3(partCentre(this.spec!.parts[this.selected]!)), dir = new THREE.Vector3(0, 1, 0), start = this.along(e, from, dir);
    return (m: PointerEvent): Drag | null => { const now = this.along(m, from, dir); return start === null || now === null ? null : { kind: 'move', by: [0, 0, now - start] }; };
  }
  /** Over the floor as the part lies; seen nearly from the side, sideways and up. A mirrored copy moves its own way. */
  private across(e: PointerEvent, at: THREE.Vector3, side: P3) {
    const look = this.camera.getWorldDirection(new THREE.Vector3()), flat = Math.abs(look.y) > 0.25;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(flat ? new THREE.Vector3(0, 1, 0) : look.clone().setY(0).normalize(), at);
    const point = (m: PointerEvent) => this.aim(m).intersectPlane(plane, new THREE.Vector3()), start = point(e);
    return (m: PointerEvent): Drag | null => {
      const now = point(m);
      if (!start || !now) return null;
      const by = toHouse(now.sub(start));
      return { kind: 'move', by: by.map((v, k) => Math.max(-12, Math.min(12, v * side[k]!))) as P3 };
    };
  }

  private down(e: PointerEvent): void {
    if (this.dragging || e.button) return;
    this.pressed = { pointer: e.pointerId, x: e.clientX, y: e.clientY };
    const hit = this.hit(e);
    if (hit?.object.userData.part !== this.selected || this.selected < 0) return;
    this.grab(e, this.canvas, this.across(e, hit.point, hit.object.userData.side));
  }
  private up(e: PointerEvent): void {
    const p = this.pressed;
    this.pressed = null;
    if (!p || p.pointer !== e.pointerId || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) return;
    this.host.pick(this.hit(e)?.object.userData.part ?? null);
  }

  private grab(e: PointerEvent, target: HTMLElement, to: (e: PointerEvent) => Drag | null): void {
    if (this.dragging || e.button) return;
    e.stopImmediatePropagation();                                  // not a turn of the piece as well
    if (target !== this.canvas) e.preventDefault();
    this.canvas.focus({ preventScroll: true });
    target.setPointerCapture(e.pointerId);
    const x = e.clientX, y = e.clientY;
    let far = false;
    const d = (this.dragging = { pointer: e.pointerId, target, to, last: null });
    const off = dragEscape(() => this.dragging === d && this.escape());
    const move = (m: PointerEvent) => {
      if (m.pointerId !== d.pointer || this.dragging !== d) return;
      far ||= Math.hypot(m.clientX - x, m.clientY - y) > 4;
      if (!far) return;
      this.pressed = null;
      const next = to(m);
      if (next) this.host.drag((this.dragging.last = next), false, m.altKey);
    };
    const end = (m: PointerEvent) => {
      if (m.pointerId !== d.pointer) return;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      off();
      if (this.dragging !== d) return;                             // Escape gave it up
      this.dragging = null;
      if (m.type === 'pointercancel') this.host.dropDrag();
      else if (d.last) this.host.drag(d.last, true, m.altKey);
      this.draw();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  }

  /** Give up the drag. False: nothing is being dragged. */
  escape(): boolean {
    if (!this.dragging) return false;
    this.dragging = null;
    this.host.dropDrag();
    return true;
  }

  // --- drawing ----------------------------------------------------------------------------------------------------
  private resize(): void {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!this.framed) this.look('corner');
    this.draw();
  }

  private draw(): void {
    this.due ||= requestAnimationFrame(() => { this.due = 0; this.renderer.render(this.scene, this.camera); this.place(); });
  }

  private onScreen(p: THREE.Vector3): { x: number; y: number; seen: boolean } {
    const v = p.clone().project(this.camera);
    return { x: ((v.x + 1) / 2) * this.el.clientWidth, y: ((1 - v.y) / 2) * this.el.clientHeight, seen: v.z < 1 && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02 };
  }

  /** The handles and the word at the front, where they belong on the picture. */
  private place(): void {
    const at = this.onScreen(new THREE.Vector3(0, 0, Number(this.ground.userData.front ?? 0.5)));
    this.front.hidden = !at.seen;
    this.front.style.transform = `translate(-50%, 0) translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    const p = this.spec?.parts[this.selected];
    for (const h of this.handles) {
      h.el.hidden = !p;
      if (!p) continue;
      const c = partCentre(p), s = partSize(p), local = [0, 1, 2].map((k) => (k === (h.axis === 'up' ? 2 : h.axis) ? h.end : 0)) as P3;
      const way = h.axis === 'up' ? local : turned(local, p.rot);
      const reach = h.axis === 'up' ? this.topOf(p) - c[2] : s[h.axis] / 2;
      const edge = this.onScreen(to3(c.map((v, k) => v + way[k]! * reach))), out = this.onScreen(to3(c.map((v, k) => v + way[k]! * (reach + 0.1))));
      const dx = out.x - edge.x, dy = out.y - edge.y, l = Math.hypot(dx, dy), px = this.camera.position.distanceTo(to3(c));
      // a line that points at the viewer cannot be dragged along
      const flat = l * px < this.el.clientHeight * 0.04;
      h.el.hidden = flat || !edge.seen;
      const gap = h.axis === 'up' ? 46 : 16;
      h.el.style.transform = `translate(-50%, -50%) translate(${(edge.x + (l ? dx / l : 0) * gap).toFixed(1)}px, ${(edge.y + (l ? dy / l : 0) * gap).toFixed(1)}px)`;
    }
  }
  private topOf(p: ModelSpec['parts'][number]): number {
    const c = partCentre(p), s = partSize(p);
    return c[2] + [0, 1, 2].reduce((n, k) => n + Math.abs(turned([0, 1, 2].map((i) => (i === k ? s[k]! / 2 : 0)) as P3, p.rot)[2]), 0);
  }

  dispose(): void {
    cancelAnimationFrame(this.due);
    this.resizes.disconnect();
    this.controls.dispose();
    for (const g of [this.group, this.marks, this.ground]) clear(g);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
