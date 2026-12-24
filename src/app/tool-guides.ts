// The Guides tool (#211): drag a wall's edge to pull out a construction guide parallel to it, or click the
// edge and type the distance. A guide drags to a new distance, takes a typed one, and Delete removes it.
// Session state only (guide-layer.ts): no command, no undo step, nothing in the house file.
import { lengthsIn } from '../core/display-units.ts';
import { guideLayer, guideStroke } from './guide-layer.ts';
import { guideAt, guideLine, parallel, pull, toLine, type Guide, type GuideFrom, type GuideSpec } from './guides.ts';
import { optionBar } from './option-bar.ts';
import { ACCENT, polyline } from './overlay.ts';
import { project, r3, wallAt, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { lengthInput } from './length-input.ts';
import { msg, t } from './i18n.ts';

const REACH = 8;      // screen pixels to a wall's edge or a guide

/** `id`: the guide being changed; without it, a new one. */
interface Draft { id?: string; spec: GuideSpec }

export class GuideTool extends Tool {
  get guidance() {
    return { step: this.selected ? t('Drag the guide or type its distance. Delete removes it.')
      : this.edge ? t('Type a distance, or drag from the edge.') : t('Drag a wall edge, or click it and type a distance.'),
      finish: false, cancel: !!(this.selected || this.edge) };
  }
  readonly name = 'guides';
  readonly hint = t('Drag a wall edge to pull out a guide, or click the edge and type a distance. Walls and Rooms snap to guides and their crossings; hold Alt to suspend snapping. Guides are never saved in the house.');
  private from: GuideFrom = 'face';
  private grab: Draft | null = null;
  /** The clicked wall edge a typed distance starts from. */
  private edge: GuideSpec | null = null;
  private input: FloatInput | null = null;
  private lastEv: PointerEvent | null = null;
  private bar: { distance: HTMLInputElement; show(metres: string): void; remove: HTMLButtonElement; clear: HTMLButtonElement; from: { set(v: string): void } } | null = null;

  private get layer() { return guideLayer(this.ed); }
  private get selected(): Guide | null { return this.layer.shown().find((g) => g.id === this.layer.selected) ?? null; }
  /** What a typed distance applies to. */
  private get target(): Draft | null {
    const g = this.selected;
    return g ? { id: g.id, spec: g } : this.edge ? { spec: this.edge } : null;
  }

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    const from = bar.chips({ id: 'guide-from', label: t('Measure from'), value: this.from,
      options: [{ value: 'face', label: t('Wall face') }, { value: 'centre', label: t('Centre line'), title: t('Where the house file places its walls') }],
      onPick: (v) => this.measureFrom(v as GuideFrom) });
    const field = bar.number({ id: 'guide-distance', label: 'distance', unit: 'm', step: 0.01, min: 0, onInput: () => {} }), distance = field.input;
    distance.onchange = () => {
      const problem = distance.value.trim() ? this.setDistance(distance.value) : null;
      if (problem) this.ov.note(problem, 'error', 4000);
    };
    const remove = bar.button({ id: 'guide-remove', label: t('Remove'), title: t('Remove the selected guide (Delete)'), onClick: () => this.remove() }).el;
    const clear = bar.button({ id: 'guide-clear', label: t('Clear all'), title: t('Remove the guides of every floor'), onClick: () => { this.edge = null; this.layer.clear(); this.sync(); } }).el;
    this.bar = { distance, show: field.set, remove, clear, from };
    this.sync();
  }

  activate(): void { super.activate(); this.sync(); }
  deactivate(): void {
    this.input?.close();
    this.grab = this.edge = null;
    this.layer.selected = null;
    this.vp.el.style.cursor = '';
    super.deactivate();
    this.layer.draw();
  }
  cancel(): void { this.grab = null; this.ov.clear('guide'); this.sync(); }

  /** Bring the bar, the drawing and the step text up to date with what is selected. */
  private sync(): void {
    const target = this.target, b = this.bar, n = this.layer.guides.count;
    if (b) {
      b.distance.disabled = !target;
      b.show(this.selected ? String(this.selected.offset) : '');
      b.remove.disabled = !this.selected;
      b.clear.disabled = !n;
      b.clear.textContent = n ? t('Clear all ({n})', { n }) : t('Clear all');
    }
    this.ov.set('guide-edge', this.edge ? this.edgeLine(this.edge) : null);
    this.layer.draw();
    this.ed.emit('status');
  }

  /** The wall's own edge the distance starts from. */
  private edgeLine(s: GuideSpec) {
    const { o, u } = parallel(s.wall, s.side * (s.from === 'face' ? s.wall.thickness / 2 : 0));
    const { len } = project(s.wall.from, s.wall);
    return polyline([this.at3(o, 0.05), this.at3([o[0] + u[0] * len, o[1] + u[1] * len], 0.05)], ACCENT);
  }

  private preview(s: GuideSpec | null, at?: P): void {
    this.ov.set('guide-new', s && guideStroke(s, this.fz + 0.05, true, () => this.vp.metresPerPixel()));
    const w = s?.wall;
    const p = s && w ? toLine(at ?? [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2], guideLine(s)).foot : null;
    this.ov.tag('guide-tag', s && lengthsIn(t(s.from === 'face' ? msg('{d} m from the wall face') : msg('{d} m from the centre line'), { d: s.offset.toFixed(3) }), [s.offset], 3), p ? this.at3(p, 0.05) : undefined, 'dim');
  }

  /** The guide or the wall edge under p: within a few screen pixels at any zoom. */
  private under(p: P): Draft | null {
    const tol = REACH * this.vp.metresPerPixel();
    const g = guideAt(p, this.layer.shown(), tol);
    if (g) return { id: g.id, spec: g };
    const hit = wallAt(p, this.walls, tol);
    return hit && { spec: { ...pull(p, hit.wall, this.from), offset: 0 } };
  }

  // ---- pointer ----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    this.ov.track(ev);
    if (this.input?.isOpen) return;
    const p = this.vp.floorPoint(ev), hit = p && this.under(p);
    this.vp.el.style.cursor = hit ? 'move' : '';
    this.layer.highlight(hit?.id ? [hit.id] : []);
    const edge = hit && !hit.id ? hit.spec : this.edge;
    this.ov.set('guide-edge', edge && this.edgeLine(edge));
    const s = hit?.id ? hit.spec : null;
    this.ov.tag('guide-tag', s && lengthsIn(t(s.from === 'face' ? msg('{d} m from the wall face') : msg('{d} m from the centre line'), { d: s.offset.toFixed(3) }), [s.offset], 3), p ? this.at3(p, 0.05) : undefined, 'dim');
  }

  down(ev: PointerEvent): boolean {
    this.lastEv = ev;
    this.ov.clearNote();
    const p = this.vp.floorPoint(ev);
    this.grab = p && this.under(p);
    this.layer.highlight([]);
    return !!this.grab;
  }

  drag(ev: PointerEvent): void {
    const p = this.vp.floorPoint(ev), g = this.grab;
    if (!p || !g) return;
    g.spec = pull(p, g.spec.wall, g.spec.from, ev.altKey ? 0 : this.ed.gridStep);
    this.ov.set('guide-edge', this.edgeLine(g.spec));
    this.preview(g.spec, p);
  }

  up(ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.ov.clear('guide');
    if (!g) return;
    if (moved) return this.put(g);
    this.lastEv = ev;
    this.layer.selected = g.id ?? null;
    this.edge = g.id ? null : g.spec;
    this.sync();
  }

  click(): void { this.drop(); }
  private drop(): void {
    this.edge = null;
    this.layer.selected = null;
    this.ov.clear('guide');
    this.sync();
  }

  // ---- changes ----------------------------------------------------------------------------------

  private put(d: Draft): void {
    const { guides, floor } = this.layer;
    if (d.id) guides.update(floor, d.id, d.spec);
    this.layer.selected = d.id ?? guides.add(floor, d.spec).id;
    this.edge = null;
    this.sync();
  }

  private remove(): void {
    const g = this.selected;
    if (g) this.layer.guides.remove(this.layer.floor, g.id);
    this.drop();
  }

  /** Measure from the face or the centre line; a selected guide stays where it is when it can. */
  private measureFrom(from: GuideFrom): void {
    this.from = from;
    const g = this.selected;
    if (g && g.from !== from) {
      const offset = Math.round((g.offset + (from === 'centre' ? 1 : -1) * g.wall.thickness / 2) * 1e6) / 1e6;
      if (offset >= 0) this.layer.guides.update(this.layer.floor, g.id, { ...g, from, offset });
    }
    if (this.edge) this.edge = { ...this.edge, from };
    this.sync();
  }

  /** Give the selected guide, or a new one from the clicked edge, a typed distance; why not, or null. */
  private setDistance(text: string): string | null {
    const target = this.target, r = lengthInput(text);
    if (!r.ok) return r.message;
    if (target) this.put({ id: target.id, spec: { ...target.spec, offset: r3(r.metres) } });
    return null;
  }

  private get inp(): FloatInput {
    this.input ??= new FloatInput(this.vp.el, t('distance: 1.25 · 80 cm'), {
      input: (text) => {
        const target = this.target, r = lengthInput(text);
        this.input?.error(null);
        this.preview(target && r.ok ? { ...target.spec, offset: r3(r.metres) } : null);
      },
      enter: (text) => {
        const problem = this.setDistance(text);
        if (problem) this.input?.error(problem); else this.input?.close();
        return false;
      },
      close: () => this.preview(null),
    }, 'guide-input');
    return this.input;
  }

  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (this.target && !this.grab && /^[0-9.,]$/.test(e.key)) { this.inp.open(e.key, this.lastEv); return true; }
    if (e.key === 'Escape' && this.target) { this.drop(); return true; }
    // never on to the editor's own Delete
    if (e.key === 'Delete' || e.key === 'Backspace') { this.remove(); return true; }
    return false;
  }
}
