import { showLength } from '../core/display-units.ts';
import * as THREE from 'three';
import type { Editor } from './editor.ts';
import { ACCENT, marker, polyline } from './overlay.ts';
import { dist, r3, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';
import { linkAt, linkPair, type Link, type LinkPick } from './linked-snap.ts';
import { autoDims } from './plan-autodims.ts';
import { applyCommands } from './commands.ts';
import { validFree } from './free-dims.ts';

// Fixed plan coordinates in metres. No model objects or twin bindings.
type Dimension = { a: P; b: P; offset: number };
function dimensions(ed: Editor): Dimension[] {
  const list = ed.raw.floors?.[ed.vp.floor]?.plan_dimensions;
  return Array.isArray(list) ? list : [];
}
const valid = (d: Dimension) => validFree(d);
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
  ed.overlay.label(key, showLength(length, (m) => m.toFixed(3) + ' m'), [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, z], { className: 'dim' });
}

/** The floor's fixed dimensions. In the drawn plan the automatic dimensions draw them, where the Select tool can
 *  pick them (#920, plan-autodims.ts); here where those are not shown (the plain plan, an alternative). */
export function showDimensions(ed: Editor, visible: boolean): number {
  const group = new THREE.Group();
  ed.overlay.clearLabels('saved-dim:');
  const drawn = autoDims(ed);
  if (drawn) drawn.showFree = visible;
  if (visible && ed.doc && !ed.vp.site && ed.vp.mode === 'plan' && !drawn?.visible) {
    dimensions(ed).forEach((d, i) => {
      if (valid(d)) draw(ed, group, d, 'saved-dim:' + i, '#216377');
    });
  }
  ed.overlay.set('saved-dims', group.children.length ? group : null);
  return group.children.length ? ed.vp.metresPerPixel() : 0;
}

// "Link again" on a broken saved dimension: the next two picks become its ends.
const again = new WeakMap<Editor, string>();
export const linkAgain = (ed: Editor, id: string) => void again.set(ed, id);

export class DimensionTool extends Tool {
  get guidance() {
    const linked = this.points.length === 2 && !!this.link;
    const step = this.index >= 0 ? t('Drag to move or Delete to remove.')
      : this.relink ? [t('Link again: choose the first end.'), t('Link again: choose the second end.')][this.points.length]!
      : this.points.length === 2 ? linked ? t('Place the line to finish. It follows the house.') : t('Place the line to finish. It will not follow the house.')
      : [t('Choose a start point.'), t('Choose an end point.')][this.points.length]!;
    return { step, finish: false, cancel: !!(this.points.length || this.draft || this.relink) };
  }
  readonly name = 'dimension';
  readonly hint = t('Saved in Plan. Click two points, then place the line. Wall ends and faces, opening edges and room sides are remembered, so the dimension follows them. Drag a line to move it or click it and press Delete. Escape cancels.');
  private points: P[] = [];
  /** What each point sticks to, or null; and the saved dimension the two make. */
  private picks: (LinkPick | null)[] = [];
  private link: Link | null = null;
  private relink: string | null = null;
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
    this.picks = [];
    this.link = null;
    this.index = -1;
    this.draft = undefined;
    this.ed.overlay.set('tool-dimension', null);
    this.ed.overlay.clearLabels('tool-dimension');
  }
  activate() { super.activate(); this.relink = again.get(this.ed) ?? null; again.delete(this.ed); }
  deactivate() { this.reset(); this.relink = null; autoDims(this.ed)?.select(null); super.deactivate(); }
  cancel() { autoDims(this.ed)?.cancel(); this.reset(); }
  private preview(d: Dimension) {
    this.draft = d;
    const g = new THREE.Group();
    draw(this.ed, g, d, 'tool-dimension', ACCENT);
    this.ed.overlay.set('tool-dimension', g);
  }
  /** The linkable thing under the pointer. Alt (no snapping) and Shift (keep to an axis) mean a free point. */
  private pick(ev: PointerEvent): LinkPick | null {
    const at = this.pointerPoint(ev);
    if (!at || ev.altKey || ev.shiftKey) return null;
    const floor = this.ed.house?.floors[this.vp.floor];
    return linkAt(at, this.ed.raw, this.vp.floor, this.walls, floor, this.tol(9));
  }
  /** The point a click here takes, shown with what it is. */
  private aim(ev: PointerEvent): { p: P; pick: LinkPick | null } | null {
    const pick = this.pick(ev);
    const s = pick ? null : this.lock(this.snap(ev), ev, this.points[0]);
    const p = pick?.p ?? s?.p;
    if (!p) return null;
    this.showSnap(s);
    if (pick) this.ed.overlay.set('tool-snap', marker(this.at3(p, 0.02), ACCENT, 5 * this.vp.metresPerPixel()));
    this.ov.tag('snap', pick ? t(pick.name) : t('Free point: will not follow'), this.at3(p, 0.02), 'plain');
    return { p, pick };
  }
  down(ev: PointerEvent) {
    if (this.points.length) return false;
    this.reset();
    const p = this.pointerPoint(ev);
    if (!p) return false;
    const list = dimensions(this.ed);
    this.index = list.findIndex(d => valid(d) && geometry(d).hit(p, this.tol(7)));
    if (this.index < 0) return !this.relink && !this.pick(ev) && !!autoDims(this.ed)?.down(ev, true);
    this.preview(list[this.index]);
    return true;
  }
  drag(ev: PointerEvent) {
    if (autoDims(this.ed)?.dragging) return autoDims(this.ed)!.drag(ev);
    const p = this.pointerPoint(ev);
    if (p && this.draft) this.preview({ ...this.draft, offset: r3(geometry(this.draft).normal(p)) });
  }
  up(_ev: PointerEvent, moved: boolean) {
    if (autoDims(this.ed)?.dragging) return autoDims(this.ed)!.up(moved);
    const d = this.draft;
    if (moved && d && this.index >= 0) {
      this.ed.edit(doc => doc.set([...this.path, this.index, 'offset'], d.offset));
      this.reset();
    }
  }
  hover(ev: PointerEvent) {
    if (this.index >= 0) return;
    if (this.points.length === 2) return this.drag(ev);
    const s = this.aim(ev);
    if (s && this.points.length && dist(this.points[0], s.p) >= 0.001)
      this.preview({ a: this.points[0], b: s.p, offset: 0 });
  }
  click(ev: PointerEvent) {
    autoDims(this.ed)?.select(null);
    if (this.points.length === 2) {
      this.drag(ev);
      const d = this.draft!, link = this.link;
      if (link) this.ed.edit(doc => { applyCommands(doc, [{ op: 'dimension.add', a: link.a, b: link.b, offset: d.offset }]); });
      else {
        this.ed.edit(doc => {
          const list = doc.get(this.path);
          if (list === undefined) doc.set(this.path, [d]);
          else if (Array.isArray(list)) doc.insert(this.path, list.length, d);
          else throw new Error('Expected plan_dimensions to be a list');
        });
        this.ov.note(t('This dimension will not follow the house.'), 'info', 4000);
      }
      this.reset();
      return;
    }
    const s = this.aim(ev);
    if (!s || (this.points.length && dist(this.points[0], s.p) < 0.001)) return;
    if (this.relink && !s.pick) return this.ov.note(t('Choose a wall end or face, an opening edge or a room side.'), 'error', 5000);
    this.points.push(s.p);
    this.picks.push(s.pick);
    this.showSnap(null);
    if (this.points.length < 2) return;
    const [a, b] = this.picks;
    this.link = a && b ? linkPair(this.ed.doc!.toString(), this.vp.floor, a, b) : null;
    if (this.relink) return this.relinkTo(this.relink);
    // a saved one is shown where it will measure; the third click sets how far out its line stands
    if (this.link) this.points = [...this.link.p];
    this.preview({ a: this.points[0], b: this.points[1], offset: 0 });
  }
  private relinkTo(id: string) {
    const link = this.link;
    this.reset();
    if (!link) return this.ov.note(t('Those two cannot be measured between. Choose again.'), 'error', 5000);
    this.relink = null;
    this.ov.clearNote();
    if (this.ed.edit(doc => { applyCommands(doc, [{ op: 'dimension.set', id, a: link.a, b: link.b }]); })) autoDims(this.ed)?.select(id);
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape' && (this.points.length || this.draft || this.relink)) { this.reset(); this.relink = null; return true; }
    if (autoDims(this.ed)?.key(e)) return true;
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    if (this.index >= 0) {
      this.ed.edit(doc => doc.remove([...this.path, this.index]));
      this.reset();
    }
    return true;
  }
}
