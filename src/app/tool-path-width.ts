// The width handles of a selected path, driveway or road on the plan (#380). A pair of handles at each width station
// (drag one to set the width there, Alt-click to remove the station) and a "+" halfway between stations (tap to add
// one, or drag to add it and set its width). The handles are HTML and keep their size on the screen, as the floor
// opening's do (tool-void-handles.ts). The path follows while dragged, the release is one step of undo and Escape
// drops the drag. The points along the centre line stay tool-site.ts's own, and win where they are nearer.
import { showLength } from '../core/display-units.ts';
import type { SiteFeature } from '../core/spec.ts';
import { centreLine } from '../geom/path-profile.ts';
import type { EditCommand } from './commands.ts';
import type { Path } from './document.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { removePoint, widthFor, widthHandles, widthsAfter, writeWidth, type WidthHandle } from './path-shape-logic.ts';
import { r3 } from './snap.ts';
import { Tool } from './tool-base.ts';

/** How near a press counts as on a handle, screen pixels: a mouse, and a finger (44 px across). */
const REACH = 12, TOUCH_REACH = 22;
const WIDE = ['path', 'driveway', 'road'];

interface Target { at: Path; f: SiteFeature }

export class WidthHandles extends Tool {
  readonly name = 'width-handles';
  readonly hint = '';
  private box = document.createElement('div');
  private els: HTMLDivElement[] = [];
  private held: Target & { h: WidthHandle; width: number | null } | null = null;

  constructor(ed: Editor, private readonly on: () => boolean) {
    super(ed);
    this.box.className = 'wall-handles width-handles';
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') ed.vp.requestRender(); });
  }

  /** The selected path with handles here, or null. Read from the file: the built house lags an edit by a moment. */
  private target(): Target | null {
    const ed = this.ed, vp = ed.vp, s = ed.selection;
    if (!this.on() || vp.mode !== 'plan' || vp.roof || ed.selected.length !== 1 || s?.path[1] !== 'features' || typeof s.path[2] !== 'number') return null;
    if (ed.states.isLocked(s.path) || (s.src && ed.states.hides(s.src))) return null;
    const built = ed.house?.site.features?.[s.path[2]], raw: any = ed.doc?.get(s.path);
    if (!built || !raw || !WIDE.includes(built.type) || !Array.isArray(raw.points)) return null;
    const f: SiteFeature = {
      ...built, points: raw.points.map((p: number[]) => [+p[0], +p[1]]),
      width: typeof raw.width === 'number' ? raw.width : built.width, widths: Array.isArray(raw.widths) && raw.widths.length ? raw.widths : null,
    };
    return { at: s.path, f };
  }

  /** The feature as the drag would leave it. */
  private dragged(): SiteFeature | null {
    const d = this.held;
    return d && (d.width === null ? d.f : { ...d.f, widths: widthsAfter(d.f, d.h, d.width).widths });
  }

  private screen(p: readonly [number, number]): [number, number] {
    const site = this.ed.house!.site;
    return this.ed.vp.toScreen([p[0], p[1], site.grade + 0.1]);
  }

  private place(): void {
    const f = this.dragged() ?? this.target()?.f;
    let list = f ? widthHandles(f) : [];
    // while an added station is dragged it shows as a station, not as the "+" it came from
    if (this.held) list = list.filter((h) => h.k !== null || Math.abs(h.s - this.held!.h.s) > 1e-6);
    while (this.els.length < list.length) this.els.push(this.box.appendChild(Object.assign(document.createElement('div'), { className: 'wall-handle width-handle' })));
    this.els.forEach((el, i) => {
      const h = list[i];
      el.hidden = !h;
      if (!h) return;
      el.dataset.part = h.k === null ? 'add' : 'size';
      el.dataset.station = h.k === null ? '' : String(h.k);
      el.dataset.side = String(h.side);
      el.textContent = h.k === null ? '+' : '';
      const [x, y] = this.screen(h.at);
      el.style.transform = `translate(${x}px, ${y}px)`;
    });
  }

  /** The handle under the pointer: the nearest within reach, unless one of the path's points (or its centre line) is
   *  nearer, so that a narrow path zoomed out can still have its points and itself dragged. */
  private under(ev: PointerEvent | MouseEvent): (Target & { h: WidthHandle }) | null {
    const o = this.target();
    if (!o) return null;
    const rect = this.ed.vp.el.getBoundingClientRect();
    const far = (p: readonly [number, number]) => { const [x, y] = this.screen(p); return Math.hypot(ev.clientX - rect.left - x, ev.clientY - rect.top - y); };
    const near = widthHandles(o.f, centreLine(o.f)).map((h) => ({ h, d: far(h.at) })).sort((a, b) => a.d - b.d)[0];
    if (!near || near.d > ((ev as PointerEvent).pointerType === 'touch' ? TOUCH_REACH : REACH)) return null;
    if (far(near.h.centre) < near.d || o.f.points.some((p) => far(p) <= near.d)) return null;
    return { ...o, h: near.h };
  }

  /** The pointer is on a handle: its cursor. */
  hovering(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.ed.vp.el.style.cursor = 'grab';
    return !!hit;
  }

  down(ev: PointerEvent): boolean {
    if (ev.shiftKey) return false;            // Shift at the press is about the selection
    const hit = this.under(ev);
    if (!hit) return false;
    this.ov.clearNote();
    this.held = { ...hit, width: null };
    this.ed.vp.el.style.cursor = 'grabbing';
    return true;
  }
  get dragging(): boolean { return !!this.held; }

  drag(ev: PointerEvent): void {
    const d = this.held;
    if (!d) return;
    const to = this.ed.vp.sitePoint(ev, this.ed.house?.site);
    if (!to) return;
    d.width = widthFor(d.h, [to[0], to[1]], ev.altKey ? 0 : this.ed.gridStep);
    this.ov.track(ev);
    this.ed.live([{ op: 'feature.set', feature: `site.features[${d.at[2]}]`, widths: widthsAfter(d.f, d.h, d.width).widths.map((w) => ({ ...w, width: r3(w.width) })) } as unknown as EditCommand]);
    this.ov.tag('site-len', t('width {length}', { length: showLength(d.width) }), [d.h.at[0], d.h.at[1], this.ed.house!.site.grade + 0.1], 'dim');
    this.ed.vp.requestRender();
  }

  up(ev: PointerEvent, moved: boolean): void {
    const d = this.held;
    if (!d) return;
    this.cancel();
    if (!moved && ev.altKey) {
      if (d.h.k !== null) this.change((doc) => removePoint(doc, d.at, 'width', d.f, d.h.k!));
      return;
    }
    // a press without a drag adds a station at a "+" and does nothing at a station
    if (d.h.k !== null && (!moved || d.width === null || Math.abs(d.width - d.h.width) < 1e-6)) return;
    this.change((doc) => writeWidth(doc, d.at, d.f, d.h, moved ? d.width : null));
  }

  cancel(): void {
    if (!this.held) return;
    this.held = null;
    this.ov.tag('site-len', null);
    this.ed.live?.(null);
    this.ed.vp.requestRender();
  }

  /** One undo step; the file's own check runs inside, so a refused change leaves it as it was. */
  private change(fn: (doc: NonNullable<Editor['doc']>) => void): void {
    let message = '';
    const ok = this.ed.edit((doc) => { try { fn(doc); doc.house(); } catch (e) { message = (e as Error).message; throw e; } });
    if (!ok) this.ov.note(message || t('the change was refused'), 'error', 6000);
  }
}
