// The Property line tool (#384), in the plot view. With no line yet: click corner by corner, or type each side's
// length and direction ("12.5 < 90", "x 3 y -2"); the first corner or Finish closes it. With a line: drag its
// corners, tap a corner or a side to type a length or setback, add or remove corners, and set the setbacks. Every
// change is one command (parcel.*, src/core/ops/parcel.ts), one undo step, as in `home-studio edit`.
import { showArea, showLength } from '../core/display-units.ts';
import type { P2 } from '../core/spec.ts';
import { houseFootprints } from '../geom/setbacks.ts';
import { markedElements } from '../core/certainty.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { optionBar, type OptionBar } from './option-bar.ts';
import { bringInParcel } from './parcel-import.ts';
import { parcelArea, sides } from './parcel-logic.ts';
import { parcelView, type ParcelPick, type ParcelState } from './parcel-view.ts';
import { dist, r3, snapGrid, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { neighboursOf } from './straight.ts';
import { FloatInput } from './tool-input.ts';
import { parseDraft } from './tool-logic.ts';

export class ParcelTool extends Tool {
  readonly name = 'parcel';
  private draft: P[] = [];
  private cursor: P | null = null;
  private selected: ParcelPick | null = null;
  private grab: { corner: number; to: P | null } | null = null;
  private closing = false;
  private live = false;
  private bar: HTMLElement | null = null;
  private typing: FloatInput | null = null;
  private lastEv: PointerEvent | null = null;

  constructor(ed: Editor) {
    super(ed);
    parcelView(ed);     // made first, so that it has dropped its reading before the tool asks again
    ed.on?.((what) => { if (this.live && what === 'doc') { this.clampSelected(); this.refresh(); } });
  }

  private get view() { return parcelView(this.ed); }
  private get house() { return this.view.house; }
  private get parcel() { return this.house?.site.parcel; }

  get hint(): string {
    if (this.parcel) return t('Drag a corner to move it. Tap a corner or a side to change it. Alt-click a side adds a corner, Alt-click a corner removes it. Shift: straight lines, Alt: no snapping.');
    return t('Click corner by corner, or type a length and direction (12.5 < 90) and Enter. Click the first corner or press Finish to close. Backspace takes back a corner. Shift: straight lines, Alt: no snapping.');
  }
  get guidance() {
    if (this.parcel || !this.house) return null;
    const n = this.draft.length;
    return { step: !n ? t('Choose the first corner of the property line.') : n < 3 ? t('Choose the next corner, or type the side.') : t('Continue, or close the line.'), finish: n >= 3, cancel: n > 0 };
  }

  private state(): ParcelState { return { selected: this.selected, draft: this.draft, cursor: this.parcel ? null : this.cursor, closing: this.closing }; }

  activate(): void {
    super.activate();
    this.live = true;
    this.view.state = () => this.state();
    this.ed.vp.requestRender();
  }
  deactivate(): void {
    this.live = false;
    this.view.state = null;
    this.reset();
    this.selected = null;
    this.bar = null;
    super.deactivate();
    this.ed.vp.requestRender();
  }
  cancel(): void {
    if (this.grab) { this.grab = null; this.ed.live?.(null); this.ed.vp.requestRender(); }
  }
  private reset(): void {
    this.draft = [];
    this.cursor = null;
    this.grab = null;
    this.closing = false;
    this.typing?.close();
  }

  /** Takes up a corner or side (from the Select tool or the panel). */
  choose(pick: ParcelPick | null): void {
    this.selected = pick;
    this.refresh();
  }

  private clampSelected(): void {
    const n = this.parcel?.outline.length ?? 0;
    if (this.selected && this.selected.index >= n) this.selected = null;
    if (this.parcel && this.draft.length) this.draft = [];
  }

  private refresh(): void {
    if (this.bar) this.build();
    this.ed.vp.requestRender();
    this.ed.emit('status');
  }

  private run(...cmds: EditCommand[]): boolean { return !!this.commit(cmds); }

  // ---- the option bar -----------------------------------------------------------------------------

  options(el: HTMLElement): void {
    this.bar = el;
    this.build();
  }

  private build(): void {
    const el = this.bar!, house = this.house;
    const bar = optionBar(el);
    bar.hint(this.hint + ' ' + t('Space-drag pans.'));
    if (!house) return;
    const note = (text: string, id: string) => el.append(Object.assign(document.createElement('span'), { id, className: 'parcel-note', textContent: text }));
    if (!house.site.parcel) return this.buildDrawing(el, bar, note);
    const sel = this.selected, list = sides(house);
    if (sel?.kind === 'side' && list[sel.index]) {
      const side = list[sel.index]!;
      note(t('Side {n}', { n: sel.index + 1 }), 'parcel-what');
      this.length(bar, 'parcel-length', t('Length'), side.length, (v) => v !== null && this.run({ op: 'parcel.side.set', side: side.index, length: v }));
      this.length(bar, 'parcel-side-setback', t('Setback of this side'), side.own ? side.setback : null, (v) => this.run({ op: 'parcel.side.set', side: side.index, setback: v }));
      bar.button({ id: 'parcel-add', label: t('Add corner'), title: t('A new corner in the middle of this side'), onClick: () => this.addCorner(side.index, [(side.from[0] + side.to[0]) / 2, (side.from[1] + side.to[1]) / 2]) });
      bar.button({ id: 'parcel-done', label: t('Done'), onClick: () => this.choose(null) });
      return;
    }
    if (sel?.kind === 'corner') {
      note(t('Corner {n}', { n: sel.index + 1 }), 'parcel-what');
      bar.button({ id: 'parcel-remove-corner', label: t('Remove corner'), onClick: () => this.removeCorner(sel.index) }).el.disabled = list.length <= 3;
      bar.button({ id: 'parcel-done', label: t('Done'), onClick: () => this.choose(null) });
      return;
    }
    const p = house.site.parcel;
    note(t('Area {area}', { area: showArea(parcelArea(house), (a) => `${Math.round(a)} m²`) }), 'parcel-area');
    this.length(bar, 'parcel-setback', t('Setback, all sides'), p.setbacks.default || null, (v) => this.run({ op: 'parcel.set', setback: v }));
    bar.toggle({ id: 'parcel-eaves', label: t('Count the eaves'), checked: !!p.setbacks.count_eaves, onChange: (on) => { if (!this.run({ op: 'parcel.set', count_eaves: on })) this.refresh(); } });
    const marked = markedElements(this.ed.raw).find((e) => e.kind === 'parcel');
    for (const [q, label] of [['position', t('Corners confirmed')], ['length', t('Lengths confirmed')], ['setback', t('Setbacks confirmed')]] as const) {
      bar.toggle({ id: `parcel-confirm-${q}`, label, checked: !!marked?.confirmed.has(q), onChange: (on) => {
        const cmds = (on ? [{ op: 'confirm', id: 'parcel', quantities: [q] }]
          : [{ op: 'unlock', quantities: [`parcel:${q}`] }, { op: 'unmark', id: 'parcel', quantities: [q] }]) as unknown as EditCommand[];
        if (!this.run(...cmds)) this.refresh();
      } });
    }
    this.fromFile(bar);
    bar.button({ id: 'parcel-delete', label: t('Remove the line'), onClick: () => this.run({ op: 'parcel.delete' }) });
  }

  private buildDrawing(el: HTMLElement, bar: OptionBar, note: (text: string, id: string) => void): void {
    const input = Object.assign(document.createElement('input'), { id: 'parcel-next', type: 'text', placeholder: '12.5 < 90', autocomplete: 'off' });
    input.setAttribute('aria-label', t('Next side: length and direction'));
    input.style.width = '8em';
    const label = document.createElement('label');
    label.append(t('Next side') + ' ', input);
    el.append(label);
    const add = () => { if (this.typed(input.value)) input.value = ''; };
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(); } };
    const first = !this.draft.length;
    bar.button({ id: 'parcel-next-add', label: t('Add side'), onClick: add }).el.disabled = first;
    input.disabled = first;
    bar.button({ id: 'parcel-undo', label: t('Undo corner'), onClick: () => this.pop() }).el.disabled = first;
    this.fromFile(bar);
    note(t('No setback is set on a new line: the local rules decide.'), 'parcel-rules');
  }

  private fromFile(bar: OptionBar): void {
    bar.button({ id: 'parcel-from-file', label: t('Bring in from a file…'), onClick: () => bringInParcel(this.ed) });
  }

  /** A length field that commits on change; empty is null. */
  private length(bar: OptionBar, id: string, label: string, value: number | null, commit: (v: number | null) => void): void {
    const field = bar.number({ id, label, unit: 'm', step: 0.01, min: 0, value: value === null ? '' : String(r3(value)), onInput: () => {} });
    field.input.addEventListener('change', () => {
      const text = field.get();
      const v = text === '' ? null : Number(text);
      if (v !== null && !Number.isFinite(v)) return;
      commit(v);
      this.refresh();
    });
  }

  // ---- drawing a new line -------------------------------------------------------------------------

  /** The pointer on the ground: a corner drawn, of a building, a feature or the plot, else the grid (Alt: free). */
  private point(ev: PointerEvent, skip?: number): P | null {
    const house = this.house, raw = this.vp.sitePoint(ev, house?.site);
    if (!raw || !house) return null;
    if (this.unsnapped(ev)) return [r3(raw[0]), r3(raw[1])];
    const cands: P2[] = [...this.draft];
    house.site.parcel?.outline.forEach((q, i) => { if (i !== skip) cands.push(q); });
    for (const f of houseFootprints(house)) cands.push(...(f.poly ?? []));
    for (const f of house.site.features ?? []) for (const q of f.points) cands.push([q[0], q[1]]);
    let best: P2 | null = null, bd = this.tol(10);
    for (const q of cands) { const d = dist(raw, q); if (d < bd) { bd = d; best = q; } }
    return best ? [best[0], best[1]] : snapGrid(raw, this.ed.gridStep);
  }

  /** The next corner: with Shift straight from the last one, and square with the first where both can be (#849). */
  private next(ev: PointerEvent): P | null {
    const d = this.draft, n = d.length;
    return this.straight(this.point(ev), ev, { a: d[n - 1] ?? null, b: n > 2 ? d[0]! : null, beyondA: d[n - 2], beyondB: d[1] }, true);
  }

  private closes(ev: PointerEvent): boolean {
    return this.draft.length >= 3 && this.view.near(ev, this.draft[0]!, ev.pointerType === 'touch' ? 22 : 10);
  }

  private add(p: P): void {
    const last = this.draft[this.draft.length - 1];
    if (last && dist(last, p) < 1e-3) return;
    this.draft.push(p);
    this.refresh();
  }

  private typed(text: string): boolean {
    const from = this.draft[this.draft.length - 1];
    if (!from || !text.trim()) return false;
    const d = parseDraft(text, from, this.cursor);
    if (!d.ok) { this.typing?.error(d.message); this.ov.note(d.message, 'error', 5000); return false; }
    this.ov.clearNote();
    const first = this.draft[0]!;
    // typed sides that come back to the start close the line
    if (this.draft.length >= 3 && dist(d.p, first) < 0.01) { this.finish(); return true; }
    this.add(d.p);
    return true;
  }

  private pop(): void {
    this.draft.pop();
    this.closing = false;
    this.refresh();
  }

  private finish(): void {
    if (this.draft.length < 3) { this.ov.note(t('A property line needs at least 3 corners.'), 'warning', 3000); return; }
    if (!this.run({ op: 'parcel.set', outline: this.draft.map((p) => [p[0], p[1]]) })) return;
    this.reset();
    this.refresh();
  }

  // ---- changing a line ----------------------------------------------------------------------------

  private addCorner(side: number, at: P): void {
    if (this.run({ op: 'parcel.corner.add', side, at: [r3(at[0]), r3(at[1])] })) this.choose({ kind: 'corner', index: side + 1 });
  }
  private removeCorner(corner: number): void {
    if ((this.parcel?.outline.length ?? 0) <= 3) return void this.ov.note(t('A property line needs at least 3 corners.'), 'warning', 3000);
    this.selected = null;
    if (!this.run({ op: 'parcel.corner.delete', corner })) this.selected = { kind: 'corner', index: corner };
    this.refresh();
  }

  down(ev: PointerEvent): boolean {
    this.ov.clearNote();
    if (!this.parcel || ev.altKey) return false;
    const pick = this.view.pick(ev);
    if (pick?.kind !== 'corner') return false;
    this.grab = { corner: pick.index, to: null };
    return true;
  }

  drag(ev: PointerEvent): void {
    const g = this.grab, from = g && this.parcel?.outline[g.corner];
    if (!g || !from) return;
    const p = this.straight(this.point(ev, g.corner), ev, neighboursOf(this.parcel!.outline as P[], g.corner, true));
    if (!p) return;
    g.to = p;
    this.ov.track(ev);
    this.ed.live?.([{ op: 'parcel.corner.set', corner: g.corner, at: [p[0], p[1]] }]);
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.ed.live?.(null);
    if (!g) return;
    this.selected = { kind: 'corner', index: g.corner };
    if (moved && g.to) this.run({ op: 'parcel.corner.set', corner: g.corner, at: [g.to[0], g.to[1]] });
    this.refresh();
  }

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    if (this.parcel) { this.vp.el.style.cursor = this.view.pick(ev) ? 'pointer' : ''; return; }
    this.ov.track(ev);
    this.cursor = this.next(ev);
    this.closing = this.closes(ev);
    if (this.closing) this.cursor = this.draft[0]!;
    this.typing?.moveTo(ev);
    this.vp.requestRender();
  }

  click(ev: PointerEvent): void {
    this.lastEv = ev;
    if (this.parcel) {
      const pick = this.view.pick(ev);
      if (ev.altKey && pick?.kind === 'corner') return this.removeCorner(pick.index);
      if (ev.altKey && pick?.kind === 'side') {
        const p = this.point(ev);
        const side = sides(this.house!)[pick.index]!, a = side.from, b = side.to;
        const q = p ?? a, k = Math.max(0.05, Math.min(0.95, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / (side.length * side.length)));
        return this.addCorner(pick.index, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
      }
      return this.choose(pick);
    }
    if (this.closes(ev)) return this.finish();
    const p = this.next(ev);
    if (p) this.add(p);
  }

  dblclick(): void { if (!this.parcel && this.draft.length >= 3) this.finish(); }

  private get inp(): FloatInput {
    this.typing ??= new FloatInput(this.vp.el, '12.5 · 12.5 < 90 · x 3 y -2', {
      input: () => this.typing?.error(null),
      enter: (text) => this.typed(text),
      close: () => {},
    }, 'parcel-typed');
    return this.typing;
  }

  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (!this.parcel) {
      if (!this.draft.length) return false;
      if (/^[0-9.,+\-<@xXyY]$/.test(e.key)) { this.inp.open(e.key, this.lastEv); return true; }
      if (e.key === 'Enter') { this.finish(); return true; }
      if (e.key === 'Escape') { this.reset(); this.ov.clearNote(); this.refresh(); return true; }
      if (e.key === 'Backspace') { this.pop(); return true; }
      return false;
    }
    if (e.key === 'Escape') {
      if (this.grab) { this.cancel(); return true; }
      if (this.selected) { this.choose(null); return true; }
      return false;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
      if (this.selected.kind === 'corner') this.removeCorner(this.selected.index);
      return true;
    }
    return false;
  }
}

/** A short line for a side: its length, and its setback when it has one. */
export const sideText = (length: number, setback: number): string => {
  const len = showLength(length, (m) => `${m.toFixed(2)} m`);
  return setback > 0 ? t('{length}, setback {setback}', { length: len, setback: showLength(setback, (m) => `${m.toFixed(2)} m`) }) : len;
};
