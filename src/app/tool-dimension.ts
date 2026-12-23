import * as THREE from 'three';
import type { Editor } from './editor.ts';
import { ACCENT, polyline } from './overlay.ts';
import { dist, r3, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';

// Fixed plan coordinates in metres. No model objects or twin bindings.
type Dimension = { a: P; b: P; offset: number };
const point = (p: unknown): p is P => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
function dimensions(ed: Editor): Dimension[] {
  const list = ed.raw.floors?.[ed.vp.floor]?.plan_dimensions;
  return Array.isArray(list) ? list : [];
}
function valid(d: Dimension) {
  return point(d?.a) && point(d.b) && Number.isFinite(d.offset) && dist(d.a, d.b) > 0;
}
function geometry({ a, b, offset }: Dimension) {
  const length = dist(a, b), x = (b[0] - a[0]) / length, y = (b[1] - a[1]) / length;
  const shift = (p: P): P => [p[0] - offset * y, p[1] + offset * x];
  const normal = (p: P) => (p[1] - a[1]) * x - (p[0] - a[0]) * y;
  const hit = (p: P, tol: number) => {
    const t = (p[0] - a[0]) * x + (p[1] - a[1]) * y;
    return t >= 0 && t <= length && Math.abs(normal(p) - offset) <= tol;
  };
  return { length, x, y, start: shift(a), end: shift(b), normal, hit };
}

function draw(ed: Editor, group: THREE.Group, d: Dimension, key: string, color: string) {
  const { length, x, y, start, end } = geometry(d);
  const z = ed.vp.floorZ() + 0.06, tick = ed.vp.metresPerPixel() * 4;
  const line = (a: P, b: P) => group.add(polyline([[...a, z], [...b, z]], color));
  line(start, end);
  line(d.a, start);
  line(d.b, end);
  const dx = (x - y) * tick, dy = (y + x) * tick;
  for (const [u, v] of [start, end]) line([u - dx, v - dy], [u + dx, v + dy]);
  ed.overlay.label(key, length.toFixed(3) + ' m', [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, z], { className: 'dim' });
}

export function showDimensions(ed: Editor, visible: boolean): number {
  const group = new THREE.Group();
  ed.overlay.clearLabels('saved-dim:');
  if (visible && ed.doc && !ed.vp.site && ed.vp.mode === 'plan') {
    dimensions(ed).forEach((d, i) => {
      if (valid(d)) draw(ed, group, d, 'saved-dim:' + i, '#216377');
    });
  }
  ed.overlay.set('saved-dims', group.children.length ? group : null);
  return group.children.length ? ed.vp.metresPerPixel() : 0;
}

export class DimensionTool extends Tool {
  get guidance() {
    return { step: this.index >= 0 ? t('Drag to move or Delete to remove.') :
      [t('Choose a start point.'), t('Choose an end point.'), t('Place the line to finish and save.')][this.points.length],
      finish: false, cancel: !!(this.points.length || this.draft) };
  }
  readonly name = 'dimension';
  readonly hint = t('Saved annotation in Plan. Click two points, then place the line. Drag a saved line to move it or click it and press Delete. Escape cancels.');
  private points: P[] = [];
  private index = -1;
  private draft?: Dimension;

  constructor(ed: Editor) {
    super(ed);
    ed.on?.(what => { if (what === 'doc' && (this.points.length || this.draft)) this.reset(); });
  }
  private get path() { return ['floors', this.vp.floor, 'plan_dimensions']; }
  private reset() {
    this.showSnap(null);
    this.points = [];
    this.index = -1;
    this.draft = undefined;
    this.ed.overlay.set('tool-dimension', null);
    this.ed.overlay.clearLabels('tool-dimension');
  }
  deactivate() { this.reset(); super.deactivate(); }
  cancel() { this.reset(); }
  private preview(d: Dimension) {
    this.draft = d;
    const g = new THREE.Group();
    draw(this.ed, g, d, 'tool-dimension', ACCENT);
    this.ed.overlay.set('tool-dimension', g);
  }
  down(ev: PointerEvent) {
    if (this.points.length) return false;
    this.reset();
    const p = this.pointerPoint(ev);
    if (!p) return false;
    const list = dimensions(this.ed);
    this.index = list.findIndex(d => valid(d) && geometry(d).hit(p, this.tol(7)));
    if (this.index < 0) return false;
    this.preview(list[this.index]);
    return true;
  }
  drag(ev: PointerEvent) {
    const p = this.pointerPoint(ev);
    if (p && this.draft) this.preview({ ...this.draft, offset: r3(geometry(this.draft).normal(p)) });
  }
  up(_ev: PointerEvent, moved: boolean) {
    const d = this.draft;
    if (moved && d && this.index >= 0) {
      this.ed.edit(doc => doc.set([...this.path, this.index, 'offset'], d.offset));
      this.reset();
    }
  }
  hover(ev: PointerEvent) {
    if (this.index >= 0) return;
    if (this.points.length === 2) return this.drag(ev);
    const s = this.lock(this.snap(ev), ev, this.points[0]);
    this.showSnap(s);
    if (s && this.points.length && dist(this.points[0], s.p) >= 0.001)
      this.preview({ a: this.points[0], b: s.p, offset: 0 });
  }
  click(ev: PointerEvent) {
    if (this.points.length === 2) {
      this.drag(ev);
      const d = this.draft!;
      this.ed.edit(doc => {
        const list = doc.get(this.path);
        if (list === undefined) doc.set(this.path, [d]);
        else if (Array.isArray(list)) doc.insert(this.path, list.length, d);
        else throw new Error('Expected plan_dimensions to be a list');
      });
      this.reset();
      return;
    }
    const s = this.lock(this.snap(ev), ev, this.points[0]);
    if (!s || (this.points.length && dist(this.points[0], s.p) < 0.001)) return;
    this.points.push(s.p);
    this.showSnap(null);
    if (this.points.length === 2) this.preview({ a: this.points[0], b: s.p, offset: 0 });
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape' && (this.points.length || this.draft)) { this.reset(); return true; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    if (this.index >= 0) {
      this.ed.edit(doc => doc.remove([...this.path, this.index]));
      this.reset();
    }
    return true;
  }
}
