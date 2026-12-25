// The Guides tool (#211): drag a wall's edge to pull out a construction guide parallel to it, or click the
// edge and type the distance. A guide drags to a new distance, takes a typed one, and Delete removes it.
// Square to a wall, a press on the wall puts the guide across it there, measured from the wall's nearer end
// (#376). ⌘/Ctrl-drag a guide, or "New from this", pulls another guide out of it. A finger has a wider reach,
// keeps its distance to the line it holds, and reads the measure above itself.
// Session state only (guide-layer.ts): no command, no undo step, nothing in the house file.
import { lengthsIn } from '../core/display-units.ts';
import { guideLayer, guideStroke } from './guide-layer.ts';
import { guideAt, guideBase, guideLine, parallel, pull, squareBase, toLine, type Guide, type GuideFrom, type GuideSpec } from './guides.ts';
import { optionBar } from './option-bar.ts';
import { ACCENT, polyline } from './overlay.ts';
import { project, r3, wallAt, type P } from './snap.ts';
import { written } from './shortcuts.ts';
import { Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { lengthInput } from './length-input.ts';
import { msg, t } from './i18n.ts';

const REACH = 8, TOUCH_REACH = 24;      // screen pixels to a wall's edge or a guide: a mouse, and a finger or pen
const FINGER = 52;                      // how far above a finger its measure stands

const big = (ev: PointerEvent) => ev.pointerType === 'touch' || ev.pointerType === 'pen';

/** `id`: the guide being changed; without it, a new one. */
interface Draft { id?: string; spec: GuideSpec }
/** A press: `held`, the guide it is on; `by`, from a finger to the line it took hold of. */
interface Grab extends Draft { held?: Guide; by: P }
type Direction = 'parallel' | 'square';

export class GuideTool extends Tool {
  get guidance() {
    return { step: this.selected ? t('Drag the guide or type its distance. Delete removes it.')
      : this.edge ? this.edge.of === 'guide' ? t('Type a distance from the guide, or drag from it.') : t('Type a distance, or drag from the edge.')
        : this.direction === 'square' ? t('Click a wall where the guide crosses it, or its end.') : t('Drag a wall edge, or click it and type a distance.'),
      finish: false, cancel: !!(this.selected || this.edge) };
  }
  readonly name = 'guides';
  readonly hint = t('Drag a wall edge to pull out a guide, or click the edge and type a distance. Walls and Rooms snap to guides and their crossings; hold Alt to suspend snapping. Guides are never saved in the house.')
    + ' ' + t('Furniture, doors, windows and dragged walls snap to them too. {mod}-drag a guide to pull a new one from it.', { mod: written('Mod') });
  private direction: Direction = 'parallel';
  private from: GuideFrom = 'face';
  private grab: Grab | null = null;
  /** The clicked wall edge a typed distance starts from. */
  private edge: GuideSpec | null = null;
  /** The guide `edge` is the line of ("New from this"). */
  private source: string | null = null;
  private input: FloatInput | null = null;
  private lastEv: PointerEvent | null = null;
  private bar: { distance: HTMLInputElement; show(metres: string): void; remove: HTMLButtonElement; clear: HTMLButtonElement; pull: HTMLButtonElement; hide: HTMLButtonElement; from: { el: HTMLElement; set(v: string): void } } | null = null;

  private get layer() { return guideLayer(this.ed); }
  private get selected(): Guide | null { return this.layer.shown().find((g) => g.id === this.layer.selected) ?? null; }
  /** What a typed distance applies to. */
  private get target(): Draft | null {
    const g = this.selected;
    return g ? { id: g.id, spec: g } : this.edge ? { spec: this.edge } : null;
  }

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    bar.chips({ id: 'guide-direction', label: t('Direction'), value: this.direction,
      options: [{ value: 'parallel', label: t('Along the wall') }, { value: 'square', label: t('Square to it'), title: t('Across the wall, measured from its nearer end') }],
      onPick: (v) => { this.direction = v as Direction; this.drop(); } });
    const from = bar.chips({ id: 'guide-from', label: t('Measure from'), value: this.from,
      options: [{ value: 'face', label: t('Wall face') }, { value: 'centre', label: t('Centre line'), title: t('Where the house file places its walls') }],
      onPick: (v) => this.measureFrom(v as GuideFrom) });
    const field = bar.number({ id: 'guide-distance', label: t('distance'), unit: 'm', step: 0.01, min: 0, onInput: () => {} }), distance = field.input;
    distance.onchange = () => {
      const problem = distance.value.trim() ? this.setDistance(distance.value) : null;
      if (problem) this.ov.note(problem, 'error', 4000);
    };
    const pullNew = bar.button({ id: 'guide-pull', label: t('New from this'), title: t('Pull a new guide out of the selected one: drag from it, or type the distance'), onClick: () => this.pullNew() }).el;
    const remove = bar.button({ id: 'guide-remove', label: t('Remove'), title: t('Remove the selected guide (Del)'), onClick: () => this.remove() }).el;
    const clear = bar.button({ id: 'guide-clear', label: t('Clear all'), title: t('Remove the guides of every floor'), onClick: () => { this.edge = null; this.layer.clear(); this.sync(); } }).el;
    const hide = bar.button({ id: 'guide-hide', label: t('Hide|guides'), title: t('Hide or show the guides without clearing them. Nothing snaps to hidden guides.'), onClick: () => this.layer.hide(!this.layer.hidden) }).el;
    this.bar = { distance, show: field.set, remove, clear, pull: pullNew, hide, from };
    this.sync();
  }

  activate(): void { super.activate(); this.layer.onHide = () => this.drop(); this.sync(); }
  deactivate(): void {
    this.input?.close();
    this.layer.onHide = null;
    this.source = null;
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
      b.remove.disabled = b.pull.disabled = !this.selected;
      b.from.el.hidden = this.direction === 'square';
      b.hide.disabled = !n;
      b.hide.textContent = this.layer.hidden ? t('Show|guides') : t('Hide|guides');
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

  /** The distance in words. */
  private text(s: GuideSpec): string {
    return lengthsIn(t(s.of === 'end' ? msg('{d} m from the wall end') : s.of === 'guide' ? msg('{d} m from the guide') : s.from === 'face' ? msg('{d} m from the wall face') : msg('{d} m from the centre line'),
      { d: s.offset.toFixed(3) }), [s.offset], 3);
  }

  /** Where the measure stands: at the pointer, but clear of a finger. */
  private tagPoint(ev: PointerEvent, p: P, s: GuideSpec): P {
    if (!big(ev)) return toLine(p, guideLine(s)).foot;
    const top = this.vp.el.getBoundingClientRect().top;
    return this.vp.floorPoint({ clientX: ev.clientX, clientY: ev.clientY + (ev.clientY - top > FINGER + 24 ? -FINGER : FINGER) }) ?? p;
  }

  private preview(s: GuideSpec | null, at?: P): void {
    this.ov.set('guide-new', s && guideStroke(s, this.fz + 0.05, true, () => this.vp.metresPerPixel()));
    const w = s?.wall;
    const p = at ?? (s && w ? toLine([(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2], guideLine(s)).foot : null);
    this.ov.tag('guide-tag', s && this.text(s), p ? this.at3(p, 0.05) : undefined, 'dim');
  }

  /** The guide or the wall edge under p, the nearer: within a few screen pixels at any zoom. */
  private under(p: P, ev: PointerEvent): Grab | null {
    const px = this.vp.metresPerPixel(), tol = (big(ev) ? TOUCH_REACH : REACH) * px;
    const g = guideAt(p, this.layer.shown(), tol), hit = wallAt(p, this.walls, tol);
    const line = g && toLine(p, guideLine(g));
    if (g && line && (!hit || Math.abs(line.d) <= Math.min(Math.abs(hit.d), Math.abs(Math.abs(hit.d) - hit.wall.thickness / 2)) + 1e-6)) {
      const by: P = big(ev) ? [line.foot[0] - p[0], line.foot[1] - p[1]] : [0, 0];
      return this.source === g.id && this.edge ? { spec: this.edge, by } : { id: g.id, spec: g, held: g, by };
    }
    if (!hit) return null;
    if (this.direction === 'square') {
      const base = squareBase(hit.wall, hit.t), end = toLine(p, parallel(base.wall, 0));
      // near the end means the end
      return { spec: { ...base, ...pull(Math.abs(end.d) <= tol ? end.foot : p, base.wall, 'centre', this.step(ev)) }, by: [0, 0] };
    }
    const spec = { ...pull(p, hit.wall, this.from), offset: 0 }, off = Math.abs(hit.d) - hit.wall.thickness / 2;
    // a finger beside the wall holds its face, however far off it is
    const foot = big(ev) && off > 0 ? project(p, hit.wall).foot : p, k = big(ev) && off > 0 ? off / Math.abs(hit.d) : 0;
    return { spec, by: [(foot[0] - p[0]) * k, (foot[1] - p[1]) * k] };
  }

  private step(ev: { altKey: boolean }): number { return ev.altKey ? 0 : this.ed.gridStep; }

  // ---- pointer ----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    this.ov.track(ev);
    if (this.input?.isOpen) return;
    const p = this.vp.floorPoint(ev), hit = p && this.under(p, ev);
    this.vp.el.style.cursor = hit ? 'move' : '';
    this.layer.highlight(hit?.id ? [hit.id] : []);
    const edge = hit && !hit.id ? hit.spec : this.edge;
    this.ov.set('guide-edge', edge && this.edgeLine(edge));
    if (hit?.spec.of === 'end' && !hit.id) return this.preview(hit.spec, this.tagPoint(ev, p!, hit.spec));     // where a click puts it
    this.ov.set('guide-new', null);
    const s = hit?.id ? hit.spec : null;
    this.ov.tag('guide-tag', s && this.text(s), p ? this.at3(p, 0.05) : undefined, 'dim');
  }

  down(ev: PointerEvent): boolean {
    this.lastEv = ev;
    this.ov.clearNote();
    const p = this.vp.floorPoint(ev);
    this.grab = p && this.under(p, ev);
    this.layer.highlight([]);
    return !!this.grab;
  }

  drag(ev: PointerEvent): void {
    const at = this.vp.floorPoint(ev), g = this.grab;
    if (!at || !g) return;
    const p: P = [at[0] + g.by[0], at[1] + g.by[1]], copy = !!g.held && (ev.ctrlKey || ev.metaKey);
    const base: Pick<GuideSpec, 'wall' | 'of'> & { from?: GuideFrom } = copy ? guideBase(g.held!) : g.held ?? g.spec;
    g.id = copy ? undefined : g.held?.id;
    g.spec = { ...(base.of ? { of: base.of } : {}), ...pull(p, base.wall, base.from ?? 'centre', this.step(ev)) };
    this.ov.set('guide-edge', this.edgeLine(g.spec));
    this.preview(g.spec, this.tagPoint(ev, p, g.spec));
  }

  up(ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.ov.clear('guide');
    if (!g) return;
    if (moved) return this.put(g);
    this.lastEv = ev;
    if (!g.id && g.spec.of === 'end') return this.put(g);      // a click on the wall is where it crosses
    if (g.id || g.spec.of !== 'guide') this.source = null;
    this.layer.selected = g.id ?? null;
    this.edge = g.id ? null : g.spec;
    this.sync();
  }

  click(): void { this.drop(); }
  private drop(): void {
    this.edge = this.source = null;
    this.layer.selected = null;
    this.ov.clear('guide');
    this.sync();
  }

  // ---- changes ----------------------------------------------------------------------------------

  private put(d: Draft): void {
    const { guides, floor } = this.layer;
    if (this.layer.hidden) this.layer.hide(false);            // a new one is never put out of sight
    if (d.id) guides.update(floor, d.id, d.spec);
    this.layer.selected = d.id ?? guides.add(floor, d.spec).id;
    this.edge = this.source = null;
    this.sync();
  }

  /** The selected guide's own line becomes what the next one is pulled or typed from. */
  private pullNew(): void {
    const g = this.selected;
    if (!g) return;
    this.edge = { ...guideBase(g), side: g.side, from: 'centre', offset: 0 };
    this.source = g.id;
    this.layer.selected = null;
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
    if (g && !g.of && g.from !== from) {
      const offset = Math.round((g.offset + (from === 'centre' ? 1 : -1) * g.wall.thickness / 2) * 1e6) / 1e6;
      if (offset >= 0) this.layer.guides.update(this.layer.floor, g.id, { ...g, from, offset });
    }
    if (this.edge && !this.edge.of) this.edge = { ...this.edge, from };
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
