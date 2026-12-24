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
  private labels = new Map<string, { el: HTMLDivElement; at: [number, number, number]; span?: [P3, P3]; onClick?: () => void }>();
  private labelBox: HTMLDivElement;

  constructor(private vp: Viewport) {
    this.labelBox = document.createElement('div');
    this.labelBox.className = 'labels';
    vp.el.appendChild(this.labelBox);
    const prev = vp.onRender;
    vp.onRender = () => { prev?.(); this.placeLabels(); };
  }

  /** Replace a named layer's contents (null clears it). */
  set(name: string, obj: THREE.Object3D | null): void {
    const old = this.layers.get(name);
    if (old) {
      this.vp.overlay.remove(old);
      old.traverse(o => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) mat?.dispose();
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
  label(name: string, text: string | null, at?: [number, number, number], opts: { className?: string; span?: [P3, P3]; onClick?: () => void } = {}): void {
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

  private placeLabels(): void {
    const placed: {x: number; y: number; w: number; h: number}[] = [];
    const dims: {x: number; y: number; w: number; h: number}[] = [];
    const W = this.vp.el.clientWidth, H = this.vp.el.clientHeight;
    const hits = (list: typeof dims, x: number, y: number, w: number, h: number, gap: number) =>
      list.some(p => Math.abs(x - p.x) < (w + p.w) / 2 + gap && Math.abs(y - p.y) < (h + p.h) / 2 + gap);
    // Dimensions first (they describe the selection), then room tags around them.
    const all = [...this.labels.values()];
    for (const { el, at, span } of all) {
      if (!el.classList.contains('dim')) continue;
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
    for (const { el, at } of all) {
      if (el.classList.contains('dim')) continue;
      const [x, y] = this.vp.toScreen(at);
      if (el.classList.contains('room-tag')) {
        const w = el.offsetWidth, h = el.offsetHeight || 40;
        const overlaps = hits(placed, x, y, w, 40, 4) || hits(dims, x, y, w, h, 2);
        el.style.visibility = overlaps ? 'hidden' : 'visible';
        if (!overlaps) placed.push({ x, y, w, h: 40 });
        el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        continue;
      }
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -130%)`;
    }
  }
}

type P3 = [number, number, number];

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

export function selectionPrism(poly: [number, number][], z0: number, z1: number): THREE.Group {
  return selectionStroke(prismSegments(poly, z0, z1));
}

function selectionStroke(segments: number[]): THREE.Group {
  const group = new THREE.Group();
  if (!segments.length) return group;
  // Screen-space strokes keep their width through zoom and on high-DPI screens.
  // The white border gives the line contrast over both light and dark materials.
  for (const [order, color, linewidth] of [[8, '#ffffff', 4], [9, HIGHLIGHT, 2]] as const) {
    const geometry = new LineSegmentsGeometry().setPositions(segments);
    const material = new LineMaterial({ color, linewidth, depthTest: false, depthWrite: false, transparent: true, toneMapped: false });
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

export function marker(p: [number, number, number], color = DRAW, size = 0.09): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  m.position.set(p[0], p[1], p[2]);
  return m;
}
