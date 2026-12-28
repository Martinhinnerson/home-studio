// What the tools draw over the model: lines, boxes, markers and labels, in house coordinates,
// always on top. Also the strokes of a selection that has no mesh to outline (highlight.ts does the rest).

import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Viewport } from './viewport.ts';
import { HIGHLIGHT } from './highlight.ts';

export const ACCENT = '#ff7a1a';
export const DRAW = '#1769e0';

export class Overlay {
  private layers = new Map<string, THREE.Object3D>();
  private labels = new Map<string, { el: HTMLDivElement; at: [number, number, number]; span?: [P3, P3]; onClick?: () => void; beside?: Beside; sub?: string }>();
  private labelBox: HTMLDivElement;
  /** Run before the tags are placed on the screen (room-tags.ts moves the room tags, #571). */
  beforePlace: (() => void) | null = null;

  constructor(private vp: Viewport) {
    this.labelBox = document.createElement('div');
    this.labelBox.className = 'labels';
    vp.el.appendChild(this.labelBox);
    const prev = vp.onRender;
    vp.onRender = () => { prev?.(); this.placeLabels(); this.release(); };
  }

  /** The materials of layers that were replaced or cleared: let go after the next frame is drawn, when what replaced
   *  them has taken their shader programs over. Let go at once, a program whose last material it was is thrown away
   *  and compiled again for the new layer: the selection's strokes are drawn again on every move of a drag (#824). */
  private gone: THREE.Material[] = [];
  private release(): void {
    if (!this.gone.length) return;
    for (const m of this.gone) m.dispose();
    this.gone = [];
  }

  /** Replace a named layer's contents (null clears it). */
  set(name: string, obj: THREE.Object3D | null): void {
    const old = this.layers.get(name);
    if (old) {
      this.vp.overlay.remove(old);
      old.traverse(o => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (mat) this.gone.push(mat);
      });
      this.layers.delete(name);
    }
    if (obj) {
      if (name !== 'selection') obj.traverse((o) => { o.renderOrder = 10; });
      this.vp.overlay.add(obj);
      this.layers.set(name, obj);
    }
    this.vp.requestRender();
  }

  /** A text tag at a house point. A dimension tag (className 'dim') is centred on its point and,
   *  given the span it measures, hidden when it doesn't fit along it or would cover an earlier tag. */
  label(name: string, text: string | null, at?: [number, number, number], opts: { className?: string; span?: [P3, P3]; onClick?: () => void; title?: string; sub?: string } & Beside = {}): void {
    let l = this.labels.get(name);
    if (!text || !at) {
      if (l) { l.el.remove(); this.labels.delete(name); }
      this.vp.requestRender();
      return;
    }
    if (!l) {
      const el = document.createElement('div');
      this.labelBox.appendChild(el);
      l = { el, at };
      this.labels.set(name, l);
    }
    l.el.className = name.startsWith('room:') ? 'label room-tag' : 'label' + (opts.className ? ' ' + opts.className : '');
    if (name.startsWith('room:')) {
      // name, then the area beneath it (the card's two-line label); a tiny room keeps just its name
      const [first, ...rest] = text.split('\n');
      l.el.replaceChildren(first);
      if (rest.length) { const small = document.createElement('small'); small.textContent = rest.join('\n'); l.el.append(small); }
      l.el.classList.toggle('tiny', rest.length > 0 && parseFloat(rest[0]) <= 0.5);
    } else l.el.textContent = text;
    l.el.title = opts.title ?? '';
    l.sub = opts.sub;
    if (opts.sub) { const small = document.createElement('small'); small.textContent = opts.sub; l.el.append(small); }
    l.beside = opts.sides || opts.around ? opts : undefined;
    l.at = at;
    l.span = opts.span;
    l.onClick = opts.onClick;
    l.el.classList.toggle('editable', !!opts.onClick);
    this.vp.requestRender();
  }

  clearTool(): void {
    for (const k of [...this.layers.keys()]) if (k.startsWith('tool')) this.set(k, null);
    for (const k of [...this.labels.keys()]) if (k.startsWith('tool')) this.label(k, null);
  }

  clearLabels(prefix: string): void {
    for (const k of [...this.labels.keys()]) if (k.startsWith(prefix)) this.label(k, null);
  }

  /** A label's element, to measure it, and a new point for it. */
  tag(name: string): HTMLDivElement | undefined { return this.labels.get(name)?.el; }
  moveTag(name: string, at: P3): void { const l = this.labels.get(name); if (l) l.at = at; }

  clearRoomLabels(): void {
    for (const k of [...this.labels.keys()]) if (k.startsWith('room:')) this.label(k, null);
  }

  /** What a click on the tag under a client point does (#453), or null. The tags take no pointer events
   *  themselves: handles, drags and tools work through them, and the Select tool asks here on a click. */
  clickAt(x: number, y: number, slack = 2): (() => void) | null {
    for (const { el, onClick } of this.labels.values()) {
      if (!onClick || el.style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack) return onClick;
    }
    return null;
  }

  /** The room (its src) whose name tag is under a client point, or null. */
  roomTagAt(x: number, y: number): string | null {
    for (const [name, { el }] of this.labels) {
      if (!name.startsWith('room:') || el.style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return name.slice(5);
    }
    return null;
  }

  /** Where such a label of this size could go, best first. */
  private besideSpots({ sides, from, around, nearest, widest }: Beside, w: number, h: number): [number, number][] {
    if (around) {
      const pts = around.map((p) => this.vp.toScreen(p)), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const x = Math.min(Math.max((Math.min(...xs) + Math.max(...xs)) / 2, w / 2 + 4), this.vp.el.clientWidth - w / 2 - 4);
      return [[x, Math.max(...ys) + h / 2 + 8], [x, Math.min(...ys) - h / 2 - 8]];
    }
    const c = this.vp.toScreen(from!);
    let pts = sides!.map((p) => this.vp.toScreen(p));
    if (widest) pts = [...pts].sort((a, b) => Math.abs(b[0] - c[0]) - Math.abs(a[0] - c[0]));
    // of the front and the back, the one nearer the viewer is the lower on the screen
    else if (nearest) pts = pts.map((p, i) => ({ p, i })).sort((a, b) => Math.floor(a.i / 2) - Math.floor(b.i / 2) || b.p[1] - a.p[1]).map((x) => x.p);
    return pts.map(([x, y]) => {
      const dx = x - c[0], dy = y - c[1], l = Math.hypot(dx, dy) || 1, nx = dx / l, ny = dy / l;
      const out = Math.abs(nx) * w / 2 + Math.abs(ny) * h / 2 + 6;
      return [x + nx * out, y + ny * out];
    });
  }

  /** Controls that come, go or change size move nothing in the view, so nothing is drawn: the labels that keep from
   *  under them are placed again (#783). Each is watched once; watching it again would report it again. */
  private watched = new WeakSet<Element>();
  private floats = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if ([...this.labels.values()].some((l) => l.beside)) this.vp.requestRender(); });
  private watch(f: Element): void {
    if (this.watched.has(f)) return;
    this.watched.add(f);
    this.floats?.observe(f);
  }

  private placeLabels(): void {
    this.beforePlace?.();
    const placed: {x: number; y: number; w: number; h: number}[] = [];
    const dims: {x: number; y: number; w: number; h: number}[] = [];
    const W = this.vp.el.clientWidth, H = this.vp.el.clientHeight;
    const hits = (list: typeof dims, x: number, y: number, w: number, h: number, gap: number) =>
      list.some(p => Math.abs(x - p.x) < (w + p.w) / 2 + gap && Math.abs(y - p.y) < (h + p.h) / 2 + gap);
    // Dimensions first (they describe the selection), then room tags around them.
    const all = [...this.labels.values()];
    for (const { el, at, span, beside } of all) {
      if (!el.classList.contains('dim') || beside) continue;
      const [x, y] = this.vp.toScreen(at);
      const w = el.offsetWidth, h = el.offsetHeight;
      let fits = x > -w && x < W + w && y > -h && y < H + h;
      if (fits && span) {
        // The tag's extent along the segment must fit inside it.
        const [a, b] = span.map(p => this.vp.toScreen(p));
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
        fits = len >= (Math.abs(b[0] - a[0]) * w + Math.abs(b[1] - a[1]) * h) / len + 6;
      }
      if (fits) fits = !hits(dims, x, y, w, h, 2);
      el.style.visibility = fits ? 'visible' : 'hidden';
      if (fits) dims.push({ x, y, w, h });
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    }
    // The sizes of the selection last (#344): they give way to every measurement, to the far side or out of sight.
    // They also keep from under the controls that float over the view.
    if (all.some((l) => l.beside)) {
      const view = this.vp.el.getBoundingClientRect();
      for (const f of this.vp.el.querySelectorAll('.float')) {
        this.watch(f);
        const r = f.getBoundingClientRect();
        if (r.width && r.height) dims.push({ x: r.left + r.width / 2 - view.left, y: r.top + r.height / 2 - view.top, w: r.width, h: r.height });
      }
      // and off a tool's own tags (the height handle's, what a drag says), which stand above their points
      for (const { el, at } of all) {
        if (el.classList.contains('dim') || el.classList.contains('room-tag')) continue;
        const [x, y] = this.vp.toScreen(at);
        dims.push({ x, y: y - el.offsetHeight * .8, w: el.offsetWidth, h: el.offsetHeight });
      }
    }
    for (const { el, beside, sub } of all) {
      if (!beside) continue;
      const small = el.querySelector('small');
      let spot: [number, number] | null = null;
      // with the small line if there is room, else without it
      for (const whole of sub ? [true, false] : [true]) {
        if (small) small.hidden = !whole;
        const w = el.offsetWidth, h = el.offsetHeight;
        spot = this.besideSpots(beside, w, h).find(([x, y]) => x - w / 2 >= 2 && x + w / 2 <= W - 2 && y - h / 2 >= 2 && y + h / 2 <= H - 2 && !hits(dims, x, y, w, h, 2)) ?? null;
        if (spot) { dims.push({ x: spot[0], y: spot[1], w, h }); break; }
      }
      el.style.visibility = spot ? 'visible' : 'hidden';
      if (spot) el.style.transform = `translate(${spot[0]}px, ${spot[1]}px) translate(-50%, -50%)`;
    }
    for (const { el, at } of all) {
      if (el.classList.contains('dim')) continue;
      const [x, y] = this.vp.toScreen(at);
      if (el.classList.contains('room-tag')) {
        const w = el.offsetWidth, h = el.offsetHeight || 40;
        const overlaps = hits(placed, x, y, w, h, -2) || hits(dims, x, y, w, h, 2);
        el.style.visibility = overlaps ? 'hidden' : 'visible';
        if (!overlaps) placed.push({ x, y, w, h });
        el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        continue;
      }
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -130%)`;
    }
  }
}

type P3 = [number, number, number];

/** A label beside something: at one of `sides` (points on its edges), pushed away from `from` (its middle), or
 *  below or above all of `around`. `nearest`: the edge nearest the viewer first; `widest`: the outermost first. */
interface Beside { sides?: P3[]; from?: P3; around?: P3[]; nearest?: boolean; widest?: boolean }

const lineMat = (color: string, opacity = 1) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity });

export function polyline(pts: [number, number, number][], color = DRAW, closed = false): THREE.Line {
  const v = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  if (closed && v.length) v.push(v[0].clone());
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), lineMat(color));
}

/** The outline of a box standing on a 2D polygon from z0 to z1. */
export function prismEdges(poly: [number, number][], z0: number, z1: number, color = ACCENT): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(prismSegments(poly, z0, z1), 3));
  return new THREE.LineSegments(g, lineMat(color));
}

function prismSegments(poly: [number, number][], z0: number, z1: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    pts.push(ax, ay, z0, bx, by, z0);
    if (z1 !== z0) pts.push(ax, ay, z1, bx, by, z1, ax, ay, z0, ax, ay, z1);
  }
  return pts;
}

export function selectionPrism(poly: [number, number][], z0: number, z1: number, color = HIGHLIGHT): THREE.Group {
  return selectionStroke(prismSegments(poly, z0, z1), color);
}

function selectionStroke(segments: number[], color = HIGHLIGHT): THREE.Group {
  const group = new THREE.Group();
  if (!segments.length) return group;
  // Screen-space strokes keep their width through zoom and on high-DPI screens.
  // The white border gives the line contrast over both light and dark materials.
  for (const [order, stroke, linewidth] of [[8, '#ffffff', 4], [9, color, 2]] as const) {
    const geometry = new LineSegmentsGeometry().setPositions(segments);
    const material = new LineMaterial({ color: stroke, linewidth, depthTest: false, depthWrite: false, transparent: true, toneMapped: false });
    const line = new LineSegments2(geometry, material);
    line.renderOrder = order;
    group.add(line);
  }
  return group;
}

/** A wall's footprint: its centre line widened by its thickness (it runs on by half at the ends). */
export function wallPoly(from: [number, number], to: [number, number], t: number, u0?: number, u1?: number): [number, number][] {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy * t / 2, ny = ux * t / 2;
  const a = u0 ?? -t / 2, b = u1 ?? L + t / 2;
  const P = (u: number, s: number): [number, number] => [from[0] + ux * u + nx * s, from[1] + uy * u + ny * s];
  return [P(a, -1), P(b, -1), P(b, 1), P(a, 1)];
}

/** A white + on a marker of this size, turned to the camera in the plan and in 3D alike. Made after its marker, at the
 *  same place, so that it is drawn over it. */
export function plusOn(p: [number, number, number], size: number): THREE.Group {
  const g = new THREE.Group(), at = new THREE.Vector3(), turn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  for (const [w, d] of [[1.3, 0.3], [0.3, 1.3]] as const) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(size * w, size * d), new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, side: THREE.DoubleSide }));
    bar.position.set(p[0], p[1], p[2]);
    bar.onBeforeRender = (_r, _s, camera) => { bar.matrixWorld.compose(at.setFromMatrixPosition(bar.matrixWorld), camera.getWorldQuaternion(turn), one); };
    g.add(bar);
  }
  return g;
}

export function marker(p: [number, number, number], color = DRAW, size = 0.09): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  m.position.set(p[0], p[1], p[2]);
  return m;
}
