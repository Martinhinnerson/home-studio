// What the tools draw over the model: lines, boxes, markers and labels, in house coordinates,
// always on top. Also the selection outline (the edges of the selected objects).

import * as THREE from 'three';
import type { Viewport } from './viewport.ts';

export const ACCENT = '#ff7a1a';
export const DRAW = '#1769e0';

export class Overlay {
  private layers = new Map<string, THREE.Object3D>();
  private labels = new Map<string, { el: HTMLDivElement; at: [number, number, number] }>();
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
      obj.traverse((o) => { o.renderOrder = 10; });
      this.vp.overlay.add(obj);
      this.layers.set(name, obj);
    }
    this.vp.requestRender();
  }

  label(name: string, text: string | null, at?: [number, number, number]): void {
    let l = this.labels.get(name);
    if (!text || !at) {
      if (l) { l.el.remove(); this.labels.delete(name); }
      this.vp.requestRender();
      return;
    }
    if (!l) {
      const el = document.createElement('div');
      el.className = name.startsWith('room:') ? 'label room-tag' : 'label';
      this.labelBox.appendChild(el);
      l = { el, at };
      this.labels.set(name, l);
    }
    l.el.textContent = text;
    l.at = at;
    this.vp.requestRender();
  }

  clearTool(): void {
    for (const k of [...this.layers.keys()]) if (k.startsWith('tool')) this.set(k, null);
    for (const k of [...this.labels.keys()]) if (k.startsWith('tool')) this.label(k, null);
  }

  clearRoomLabels(): void {
    for (const k of [...this.labels.keys()]) if (k.startsWith('room:')) this.label(k, null);
  }

  private placeLabels(): void {
    const placed: {x: number; y: number; w: number}[] = [];
    for (const { el, at } of this.labels.values()) {
      const [x, y] = this.vp.toScreen(at);
      if (el.classList.contains('room-tag')) {
        const w = el.offsetWidth;
        const overlaps = placed.some(p => Math.abs(x - p.x) < (w + p.w) / 2 + 4 && Math.abs(y - p.y) < 46);
        el.style.visibility = overlaps ? 'hidden' : 'visible';
        if (!overlaps) placed.push({ x, y, w });
        el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        continue;
      }
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -130%)`;
    }
  }
}

const lineMat = (color: string, opacity = 1) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity });

export function polyline(pts: [number, number, number][], color = DRAW, closed = false): THREE.Line {
  const v = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  if (closed && v.length) v.push(v[0].clone());
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(v), lineMat(color));
}

/** The outline of a box standing on a 2D polygon from z0 to z1. */
export function prismEdges(poly: [number, number][], z0: number, z1: number, color = ACCENT): THREE.LineSegments {
  const pts: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    pts.push(ax, ay, z0, bx, by, z0, ax, ay, z1, bx, by, z1, ax, ay, z0, ax, ay, z1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(g, lineMat(color));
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

/** The edges of these objects (their parts), placed in house coordinates. */
export function outlineOf(objs: THREE.Object3D[], root: THREE.Object3D, color = ACCENT): THREE.Group {
  const g = new THREE.Group();
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  for (const o of objs)
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh || !visibleUp(c)) return;
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 25), lineMat(color, 0.95));
      e.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      g.add(e);
    });
  return g;
}

function visibleUp(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}
