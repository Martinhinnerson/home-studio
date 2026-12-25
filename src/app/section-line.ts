// Section lines on the drawn plan (#439): an SVG over it with each cut of `sections:` (A8, #221), its letter
// and the arrows showing which side is seen. A selected line's ends drag, and a small bar renames, flips,
// shows and deletes it: each one a section command, one undo step. The lines are a plan layer of their own,
// shown when the house has any unless the user says otherwise. The Select tool asks here only where no object
// is under the pointer, so walls and furniture win; tool-section.ts draws new ones.

import { sectionOf, type SectionCut } from '../core/sections.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { openSectionView } from './section-view.ts';
import { ACCENT } from './overlay.ts';
import type { P } from './snap.ts';

const instances = new WeakMap<Editor, SectionLines>();
/** The editor's section lines, where the app has made them (main.ts). */
export const sectionLines = (ed: Editor): SectionLines | undefined => instances.get(ed);

export type SectionDraft = Pick<SectionCut, 'from' | 'to' | 'look'>;
/** A pointer event's snapped point, kept on the axis through `anchor` with Shift. */
export type Snapper = (ev: PointerEvent, anchor: P) => P | null;
type End = 'from' | 'to';
type At = { clientX: number; clientY: number; pointerType?: string };

const INK = '#24332d';
const n1 = (v: number) => Math.round(v * 10) / 10;
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

export class SectionLines {
  private svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private bar = document.createElement('div');
  private box = document.createElement('input');
  /** The user's choice for this house; without one, shown when the house has sections. */
  private choice: boolean | null = null;
  private session = -1;
  private selectedId: string | null = null;
  private over: string | null = null;
  private press: { id: string; end: End; point: P | null; snap: Snapper } | null = null;
  private draft: SectionDraft | null = null;
  private markup = '';

  constructor(private ed: Editor) {
    instances.set(ed, this);
    const vp = ed.vp;
    this.svg.id = 'plan-sections';
    vp.renderer.domElement.after(this.svg);                   // over the grid, under the HTML labels
    this.bar.id = 'section-bar';
    this.bar.className = 'float';
    this.bar.hidden = true;
    vp.el.append(this.bar);
    this.box.type = 'checkbox';
    this.box.dataset.layer = 'sections';
    this.box.setAttribute('aria-label', t('Show {layer}', { layer: t('Section lines') }));
    this.box.onchange = () => { this.choice = this.box.checked; if (!this.choice) this.select(null); vp.requestRender(); };
    ed.on((what) => {
      if (what === 'selection' && ed.selection) this.select(null);
      if (what === 'doc') {
        if (ed.session !== this.session) { this.session = ed.session; this.choice = null; this.select(null); }
        if (this.selectedId && !this.cut(this.selectedId)) this.select(null);
        this.box.checked = this.shown;
        this.fill();
        vp.requestRender();
      }
    });
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.render(); };
  }

  /** The house file's cuts that can be drawn. */
  cuts(): SectionCut[] {
    const list = this.ed.doc ? this.ed.raw.sections : null;
    return (Array.isArray(list) ? list : []).flatMap((v, i) => { try { return [sectionOf(v, `sections[${i}]`)]; } catch { return []; } });
  }
  private cut(id: string): SectionCut | undefined { return this.cuts().find((c) => c.id === id); }
  get shown(): boolean { return this.choice ?? this.cuts().length > 0; }
  /** On screen now: the layer on, in the drawn plan of a floor. */
  get visible(): boolean {
    const vp = this.ed.vp;
    return !!this.ed.doc && !this.ed.alternative && this.shown && vp.drafting && !vp.site && !vp.roof && !vp.filming;
  }
  get selected(): string | null { return this.selectedId; }

  /** The layer's row in the plan's layer list: name, shown, and no "click picks first" (objects always win). */
  layerRow(): HTMLElement[] {
    const name = document.createElement('span');
    name.textContent = t('Section lines');
    this.box.checked = this.shown;
    return [name, this.box, document.createElement('span')];
  }

  /** The Section line tool turns the layer on. */
  reveal(): void {
    if (!this.shown) this.choice = true;
    this.box.checked = true;
    this.ed.vp.requestRender();
  }

  select(id: string | null): void {
    if (id === this.selectedId) return;
    this.selectedId = id;
    this.bar.replaceChildren();
    if (id === null) { this.bar.hidden = true; this.press = null; } else this.fill();
    this.ed.vp.requestRender();
  }

  preview(d: SectionDraft | null): void {
    this.draft = d;
    this.ed.vp.requestRender();
  }

  // --- changes, each one command and one undo step ------------------------------------------------

  private run(cmd: EditCommand): boolean {
    return this.ed.edit((d) => { applyCommands(d, [cmd]); });
  }

  /** A new cut with the next free letter, selected. */
  add(d: SectionDraft): void {
    const used = new Set(this.cuts().map((c) => c.id.toLowerCase()));
    let id = [...'abcdefghijklmnopqrstuvwxyz'].find((c) => !used.has(c));
    for (let n = 2; !id; n++) if (!used.has(`s${n}`)) id = `s${n}`;
    if (this.run({ op: 'section.add', id, name: id.toUpperCase(), from: d.from, to: d.to, look: d.look })) this.select(id);
  }

  private flip(): void {
    const c = this.selectedId && this.cut(this.selectedId);
    if (c) this.run({ op: 'section.set', id: c.id, look: c.look === 'left' ? 'right' : 'left' });
  }

  private remove(): void {
    const id = this.selectedId;
    if (id && this.run({ op: 'section.delete', id })) this.select(null);
  }

  // --- the bar of the selected line ---------------------------------------------------------------

  private fill(): void {
    const c = this.selectedId ? this.cut(this.selectedId) : undefined;
    if (!c) return;
    let input = this.bar.querySelector('input');
    if (!input) {
      const label = document.createElement('label');
      input = document.createElement('input');
      input.type = 'text';
      input.id = 'section-name';
      input.size = 10;
      label.append(t('Section'), input);
      const name = input, id = c.id;
      const commit = () => {
        const now = this.cut(id), value = name.value.trim();
        if (now && value !== now.name) this.run({ op: 'section.set', id, name: value || id.toUpperCase() });
      };
      name.onchange = commit;
      name.onkeydown = (e) => {
        if (e.key === 'Enter') { commit(); name.blur(); }
        if (e.key === 'Escape') { name.value = this.cut(id)?.name ?? ''; name.blur(); e.stopPropagation(); }
      };
      const button = (text: string, act: string, run: () => void, title?: string) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.dataset.act = act;
        if (title) b.title = title;
        b.onclick = run;
        return b;
      };
      this.bar.replaceChildren(label,
        button(t('Flip'), 'flip', () => this.flip(), t('Look the other way (X)')),
        button(t('Show section'), 'show', () => openSectionView(this.ed, id)),
        button(t('Delete'), 'delete', () => this.remove()));
    }
    if (document.activeElement !== input) input.value = c.name;
  }

  // --- drawing -------------------------------------------------------------------------------------

  private screen(p: P): P {
    return this.ed.vp.toScreen([p[0], p[1], this.ed.vp.floorZ()]) as P;
  }

  /** A cut on screen: its ends, the unit along it and the unit towards the side seen. */
  private geometry(c: SectionDraft): { a: P; b: P; u: P; n: P } {
    const a = this.screen(c.from), b = this.screen(c.to), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    // left of from → to on the plan is, with the screen's y downwards, (u.y, -u.x)
    const n: P = c.look === 'left' ? [u[1], -u[0]] : [-u[1], u[0]];
    return { a, b, u, n };
  }

  private line(c: SectionDraft, letter: string, id: string | null): string {
    const { a, b, u, n } = this.geometry(c), sel = id !== null && id === this.selectedId;
    const colour = sel || id === null ? ACCENT : INK, width = sel || (id !== null && id === this.over) ? 2.2 : 1.4;
    const at = (p: P, along: number, out = 0): string => `${n1(p[0] + u[0] * along + n[0] * out)} ${n1(p[1] + u[1] * along + n[1] * out)}`;
    let s = `<g class="section-line${sel ? ' selected' : ''}"${id === null ? ' data-draft=""' : ` data-section="${escape(id)}"`} data-look="${c.look}">`;
    s += `<path d="M${at(a, 0)}L${at(b, 0)}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-dasharray="14 4 2 4"/>`;
    for (const [p, out] of [[a, -1], [b, 1]] as [P, number][]) {
      // a heavy stroke at the end, an arrow the way the cut looks, and the letter beyond the end
      s += `<path d="M${at(p, -out * 14)}L${at(p, 0)}" stroke="${colour}" stroke-width="4" fill="none"/>`;
      s += `<path d="M${at(p, -out * 7, 2)}L${at(p, -out * 7, 18)}" stroke="${colour}" stroke-width="1.6" fill="none"/>`;
      s += `<path data-arrow="" d="M${at(p, -out * 7, 22)}L${at(p, -out * 12, 12)}L${at(p, -out * 2, 12)}Z" fill="${colour}"/>`;
      const [x, y] = [p[0] + u[0] * out * 15, p[1] + u[1] * out * 15];
      s += `<circle cx="${n1(x)}" cy="${n1(y)}" r="10" fill="#fff" stroke="${colour}" stroke-width="1.4"/>`;
      s += `<text x="${n1(x)}" y="${n1(y + 4)}" text-anchor="middle" font-size="11" font-weight="700" fill="${colour}">${escape(letter)}</text>`;
    }
    if (sel) for (const [p, end] of [[a, 'from'], [b, 'to']] as [P, End][]) s += `<circle data-end="${end}" cx="${n1(p[0])}" cy="${n1(p[1])}" r="6" fill="#fff" stroke="${ACCENT}" stroke-width="2.5"/>`;
    return s + '</g>';
  }

  /** The cut as it is drawn: with the end being dragged where it now is. */
  private live(c: SectionCut): SectionCut {
    const p = this.press;
    return p?.point && p.id === c.id ? { ...c, [p.end]: p.point } : c;
  }

  private render(): void {
    const visible = this.visible;
    if (!visible && this.selectedId !== null) this.select(null);
    const markup = visible
      ? this.cuts().map((c) => this.line(this.live(c), c.id.toUpperCase(), c.id)).join('') + (this.draft ? this.line(this.draft, '', null) : '')
      : '';
    if (markup !== this.markup) this.svg.innerHTML = this.markup = markup;
    this.placeBar();
  }

  private placeBar(): void {
    const c = this.selectedId ? this.cut(this.selectedId) : undefined;
    this.bar.hidden = !c || !!this.press?.point;
    if (!c || this.bar.hidden) return;
    const { a, b } = this.geometry(c), W = this.ed.vp.el.clientWidth, H = this.ed.vp.el.clientHeight;
    const w = this.bar.offsetWidth, h = this.bar.offsetHeight, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    const clamp = (v: number, max: number) => Math.max(8, Math.min(v, max - 8));
    this.bar.style.left = clamp(cx - w / 2, W - w) + 'px';
    // under the line's middle, above it when there is no room over the controls along the bottom (two rows on a phone)
    this.bar.style.top = clamp(cy + 30 + h < H - (W < 600 ? 110 : 60) ? cy + 30 : cy - h - 30, H - h) + 'px';
  }

  // --- the pointer ----------------------------------------------------------------------------------

  private pointer(ev: At): P {
    const r = this.ed.vp.el.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  /** The line under the pointer (its line, or a letter). */
  private at(ev: At): string | null {
    if (!this.visible) return null;
    const p = this.pointer(ev), reach = ev.pointerType === 'touch' ? 14 : 6;
    let best: string | null = null, near = Infinity;
    for (const c of this.cuts()) {
      const { a, b, u } = this.geometry(c);
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const k = Math.max(0, Math.min(L, (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]));
      let d = Math.hypot(p[0] - a[0] - u[0] * k, p[1] - a[1] - u[1] * k) - reach;
      for (const [end, out] of [[a, -1], [b, 1]] as [P, number][]) d = Math.min(d, Math.hypot(p[0] - end[0] - u[0] * out * 15, p[1] - end[1] - u[1] * out * 15) - 10);
      if (d <= 0 && d < near) { best = c.id; near = d; }
    }
    return best;
  }

  hover(ev: PointerEvent | null): boolean {
    const id = (ev && this.at(ev)) ?? null;
    if (id !== this.over) { this.over = id; this.ed.vp.requestRender(); }
    return id !== null;
  }

  /** Take a drag from here? Only on an end of the selected line; elsewhere a drag moves the view. */
  down(ev: PointerEvent, snap: Snapper): boolean {
    const c = this.selectedId && this.visible ? this.cut(this.selectedId) : undefined;
    if (!c) return false;
    const p = this.pointer(ev), { a, b } = this.geometry(c), reach = ev.pointerType === 'touch' ? 20 : 9;
    const da = Math.hypot(p[0] - a[0], p[1] - a[1]), db = Math.hypot(p[0] - b[0], p[1] - b[1]);
    if (Math.min(da, db) > reach) return false;
    this.press = { id: c.id, end: da <= db ? 'from' : 'to', point: null, snap };
    return true;
  }
  get dragging(): boolean { return !!this.press; }

  drag(ev: PointerEvent): void {
    const p = this.press, c = p && this.cut(p.id);
    if (!p || !c) return;
    p.point = p.snap(ev, p.end === 'from' ? c.to : c.from) ?? p.point;
    this.ed.vp.requestRender();
  }

  up(moved: boolean): void {
    const p = this.press;
    this.press = null;
    this.ed.vp.requestRender();
    if (!p || !moved || !p.point) return;
    this.run({ op: 'section.set', id: p.id, [p.end]: p.point });
  }

  cancel(): void {
    if (!this.press) return;
    this.press = null;
    this.ed.vp.requestRender();
  }

  /** A tap that no object took: select the line there, or leave the selected one. */
  click(ev: PointerEvent): boolean {
    const id = this.at(ev);
    if (id) this.ed.select(null);
    this.select(id);
    return !!id;
  }

  key(e: KeyboardEvent): boolean {
    if (!this.selectedId || !this.visible || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Escape') { this.select(null); return true; }
    if (e.key === 'x' || e.key === 'X') { this.flip(); return true; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    this.remove();
    return true;
  }
}
