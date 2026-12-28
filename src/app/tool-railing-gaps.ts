// The handles of the openings in a selected deck's or terrace's railing (#847), in the plan and in 3D: the square in
// the middle moves an opening along its side, the round ones at its ends make it wider or narrower. The handles are
// HTML and take their own presses, so no tool has to know them; the railing follows while one is dragged, the release
// is one step of undo and Escape drops the drag. The numbers are in Properties (deck-railing.ts).

import { dragEscape } from './drag-escape.ts';
import { showLength } from '../core/display-units.ts';
import type { House, SiteFeature } from '../core/spec.ts';
import { deckTop, railEdges, type RailEdge } from '../geom/site-features.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { gapAt, railKeys, withGap } from './deck-railing-logic.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { toolOverlay } from './tool-overlay.ts';

type Part = 'mid' | 'from' | 'to';
interface Open { house: House; f: SiteFeature; raw: unknown; i: number; edge: RailEdge; from: number; to: number; gap: number }

/** The opening after its handle is taken to `at` (metres along the edge), in steps of `step` (0: none). */
export function draggedGap(o: { edge: RailEdge; from: number; to: number }, part: Part, at: number, step: number): { from: number; to: number } {
  const snap = (v: number) => (step > 0 ? Math.round(v / step) * step : v), L = o.edge.length, w = o.to - o.from;
  if (part === 'mid') { const from = Math.max(0, Math.min(L - w, snap(at - w / 2))); return { from, to: from + w }; }
  if (part === 'from') return { from: Math.max(0, Math.min(o.to - 0.1, snap(at))), to: o.to };
  return { from: o.from, to: Math.min(L, Math.max(o.from + 0.1, snap(at))) };
}

export class RailingGapHandles {
  private box = document.createElement('div');
  private els: HTMLElement[] = [];
  private held: { all: Open[]; o: Open; part: Part; now: { from: number; to: number } | null; id: number; el: HTMLElement } | null = null;

  constructor(private readonly ed: Editor, private readonly on: () => boolean) {
    this.box.className = 'wall-handles railing-gap-handles';
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') ed.vp.requestRender?.(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.held) { e.stopPropagation(); e.preventDefault(); this.drop(); } }, true);
  }

  private openings(): Open[] {
    const ed = this.ed, vp = ed.vp, s = ed.selection, i = s?.path[2];
    if (!this.on() || !ed.ready || ed.selected.length !== 1 || s?.path[0] !== 'site' || s.path[1] !== 'features' || s.path.length !== 3 || typeof i !== 'number') return [];
    if (vp.placedAs || (vp.roof && vp.mode === 'plan') || ed.lookOnly() || ed.states.isLocked(s.path)) return [];
    const house = ed.house, built = house?.site.features?.[i], raw = ed.raw?.site?.features?.[i]?.railing;
    if (!house || !built?.railing || !raw || (built.type !== 'deck' && built.type !== 'terrace')) return [];
    return railEdges(house, built).flatMap((edge) => (edge.railed ? edge.openings : []).flatMap((o) => (o.gap === undefined ? [] : [{ house, f: built, raw, i, edge, from: o.from, to: o.to, gap: o.gap }])));
  }

  private point(o: Open, at: number): [number, number, number] {
    const { a, b, length } = o.edge;
    return [a[0] + ((b[0] - a[0]) * at) / length, a[1] + ((b[1] - a[1]) * at) / length, deckTop(o.house, o.f) + 0.05];
  }

  private place(): void {
    // while one is dragged, the openings are those at the press and the dragged one goes by the pointer
    const d = this.held, all = d ? d.all.map((o) => (o === d.o && d.now ? { ...o, ...d.now } : o)) : this.openings();
    const list = all.flatMap((o) => (['from', 'mid', 'to'] as Part[]).map((part) => ({ o, part, at: part === 'mid' ? (o.from + o.to) / 2 : o[part] })));
    while (this.els.length < list.length) this.els.push(this.make());
    this.els.forEach((el, k) => {
      const x = list[k];
      el.hidden = !x;
      if (!x) return;
      el.dataset.part = x.part === 'mid' ? 'mid' : 'end';
      el.dataset.gap = `${x.o.gap}-${x.part}`;
      el.title = x.part === 'mid' ? t('Drag to move the opening') : t('Drag to change the opening\'s width');
      const [sx, sy] = this.ed.vp.toScreen(this.point(x.o, x.at));
      el.style.transform = `translate(${sx}px, ${sy}px)`;
    });
  }

  private make(): HTMLElement {
    const el = this.box.appendChild(Object.assign(document.createElement('div'), { className: 'wall-handle railing-gap' }));
    el.setAttribute('aria-hidden', 'true');           // the fields in Properties are the keyboard's
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.held) return;
      const [gap, part] = String(el.dataset.gap).split('-'), all = this.openings(), o = all.find((x) => x.gap === Number(gap));
      if (!o) return;
      e.preventDefault();
      e.stopPropagation();
      this.held = { all, o, part: part as Part, now: null, id: e.pointerId, el };
      el.setPointerCapture(e.pointerId);
      const off = dragEscape(() => { if (this.held?.el !== el) return false; this.drop(); off(); return true; });
      el.addEventListener('lostpointercapture', off, { once: true });
    });
    el.addEventListener('pointermove', (e) => { if (this.held?.id === e.pointerId) this.drag(e); });
    el.addEventListener('pointerup', (e) => { if (this.held?.id === e.pointerId) this.drop(true); });
    el.addEventListener('pointercancel', (e) => { if (this.held?.id === e.pointerId) this.drop(); });
    return el;
  }

  /** The place on the edge nearest the pointer on the screen. */
  private along(o: Open, e: PointerEvent): number {
    const r = this.ed.vp.el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, n = 400;
    let best = 0, near = Infinity;
    for (let k = 0; k <= n; k++) {
      const at = (o.edge.length * k) / n, [sx, sy] = this.ed.vp.toScreen(this.point(o, at)), d = Math.hypot(sx - x, sy - y);
      if (d < near) { near = d; best = at; }
    }
    return best;
  }

  private command(o: Open, now: { from: number; to: number }): EditCommand {
    const gap = gapAt(o.edge, o.edge.length - now.to, now.to - now.from);
    return { op: 'feature.set', feature: `site.features[${o.i}]`, railing: withGap(railKeys(o.raw), gap, o.gap) } as EditCommand;
  }

  private drag(e: PointerEvent): void {
    const d = this.held!;
    d.now = draggedGap(d.o, d.part, this.along(d.o, e), e.altKey ? 0 : this.ed.gridStep);
    this.ed.live([this.command(d.o, d.now)]);
    toolOverlay(this.ed.vp).tag('railing-gap', t('width {length}', { length: showLength(d.now.to - d.now.from) }), this.point(d.o, (d.now.from + d.now.to) / 2), 'dim');
    this.ed.vp.requestRender();
  }

  private drop(keep = false): void {
    const d = this.held;
    if (!d) return;
    this.held = null;
    if (d.el.hasPointerCapture(d.id)) d.el.releasePointerCapture(d.id);
    toolOverlay(this.ed.vp).tag('railing-gap', null);
    this.ed.live(null);
    if (keep && d.now && (Math.abs(d.now.from - d.o.from) > 1e-6 || Math.abs(d.now.to - d.o.to) > 1e-6)) this.ed.edit((doc) => { applyCommands(doc, [this.command(d.o, d.now!)]); });
    this.ed.vp.requestRender();
  }
}
