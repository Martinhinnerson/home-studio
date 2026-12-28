// The handles of the selected roof (#872), the same with the Select tool and the Roof tool, in the plan and in 3D: a
// square on each side (size), the ridge (drag up or down: pitch), the eaves (overhang), its dormers, roof windows and
// chimney, and in 3D one for the whole roof; in the plan a drag on the roof itself moves it. The house follows while
// dragged, the release is one command and one step of undo, Escape leaves everything as it was. HTML, so they keep
// their size on the screen. What a drag comes to is in roof-grips.ts.
import { pairText, saidIn, showLength } from '../core/display-units.ts';
import { frameKey } from '../core/frame.ts';
import { roofInfo } from '../core/ops/roof.ts';
import { rawRoofs, roofAt, roofIndexOfSrc, roofRef } from '../core/roof-level.ts';
import type { House } from '../core/spec.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { plainRefusal } from './refusals.ts';
import { gripCommand, roofGrips, type Pull, type RoofGrip } from './roof-grips.ts';
import type { P } from './snap.ts';
import { onAxis, Tool } from './tool-base.ts';
import { dryRun } from './tool-dry.ts';
import { docHouse } from './tool-roof.ts';

const REACH = 14, TOUCH_REACH = 24;
/** Two opposite sides nearer than this on the screen show no handles. */
const ROOM = 34;
const r2 = (v: number) => Math.round(v * 100) / 100;
const PART: Record<RoofGrip['kind'], string> = { size: 'size', move: 'move', pitch: 'pitch', overhang: 'overhang', dormer: 'on', window: 'on', chimney: 'on' };

export class RoofHandles extends Tool {
  readonly name = 'roof-handles';
  readonly hint = '';
  private box = document.createElement('div');
  private els: HTMLDivElement[] = [];
  private held: { house: House; i: number; g: RoofGrip; from: P; y: number; cmd: EditCommand | null } | null = null;

  constructor(ed: Editor, private readonly on: () => boolean, /** a drag on the roof in the plan moves it */ private readonly body: boolean) {
    super(ed);
    this.box.className = 'wall-handles';
    ed.vp.el.append(this.box);
    const prev = ed.vp.onRender;
    ed.vp.onRender = () => { prev?.(); this.place(); };
    ed.on?.((what) => { if (what === 'selection' || what === 'doc') ed.vp.requestRender(); });
    ed.onLive?.add(() => { if (this.held) ed.vp.requestRender(); });
  }

  private get flat(): boolean { return this.vp.mode === 'plan'; }

  /** The selected roof (or the one a selected dormer, roof window is on), when it can be changed here. */
  private roof(): { house: House; i: number } | null {
    const ed = this.ed, vp = ed.vp, s = ed.selection, at = s?.kind === 'roof' && ed.selected.length === 1 ? roofAt(s.path) : null;
    if (!this.on() || !at || vp.site || !ed.doc || ed.alternative || ed.states.isLocked(s!.path)) return null;
    const house = docHouse(ed), roof = house?.site.roofs[at.i], info = roof && roofInfo(house!, at.i);
    if (!house || !info || ed.states.hides(roofRef(house, at.i))) return null;
    if (!vp.roof) return info.floor === this.floorId ? { house, i: at.i } : null;
    const floor = house.floors.find((f) => f.id === info.floor);
    return frameKey(floor ?? {}) === frameKey({ frame: vp.placedAs }) && !vp.otherRoof(roofIndexOfSrc(roof.src) ?? at.i) ? { house, i: at.i } : null;
  }

  private screen(g: RoofGrip): [number, number] { return this.vp.toScreen(this.flat ? [g.at[0], g.at[1], this.fz + 0.05] : g.at); }

  private grips(house: House, i: number): RoofGrip[] {
    const all = roofGrips(house, i, !this.flat);
    const far = (a: string, b: string) => {
      const [p, q] = [a, b].map((side) => all.find((g) => g.kind === 'size' && g.side === side));
      if (!p || !q) return true;
      const [x0, y0] = this.screen(p), [x1, y1] = this.screen(q);
      return Math.hypot(x1 - x0, y1 - y0) >= ROOM;
    };
    const we = far('w', 'e'), sn = far('s', 'n');
    return all.filter((g) => g.kind !== 'size' || (g.side === 'w' || g.side === 'e' ? we : sn));
  }

  private place(): void {
    const at = this.held ?? this.roof(), house = this.held ? this.ed.trialHouse ?? this.held.house : at?.house;
    const list = at && house?.site.roofs[at.i] ? this.grips(house, at.i) : [];
    while (this.els.length < list.length) this.els.push(this.box.appendChild(Object.assign(document.createElement('div'), { className: 'wall-handle roof-handle' })));
    this.els.forEach((el, k) => {
      const g = list[k];
      el.hidden = !g;
      if (!g) return;
      el.dataset.part = PART[g.kind];
      el.dataset.roof = g.kind === 'size' ? g.side : g.kind;
      const [x, y] = this.screen(g);
      el.style.transform = `translate(${x}px, ${y}px)`;
    });
  }

  private under(ev: PointerEvent): { house: House; i: number; g: RoofGrip } | null {
    const at = this.roof();
    if (!at) return null;
    const rect = this.vp.el.getBoundingClientRect(), x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    const near = this.grips(at.house, at.i).map((g) => { const [sx, sy] = this.screen(g); return { g, d: Math.hypot(sx - x, sy - y) }; }).sort((a, b) => a.d - b.d)[0];
    if (near && near.d <= (ev.pointerType === 'touch' ? TOUCH_REACH : REACH)) return { ...at, g: near.g };
    // the roof itself, in the plan: only the selected one, so a drag elsewhere still moves the view
    const s = this.ed.selection!, part = roofAt(s.path)!;
    if (!this.body || !this.flat || ev.shiftKey || part.k !== undefined || part.w !== undefined) return null;
    const hit = roofAt(this.ed.pickSelection(ev)?.path ?? []);
    return hit?.i === at.i && hit.k === undefined && hit.w === undefined ? { ...at, g: { kind: 'move', at: [0, 0, this.fz] } } : null;
  }

  hover(ev: PointerEvent): void { this.hovering(ev); }
  hovering(ev: PointerEvent): boolean {
    const hit = this.under(ev);
    if (hit) this.vp.el.style.cursor = hit.g.kind === 'pitch' ? 'ns-resize' : hit.g.kind === 'size' ? 'grab' : 'move';
    return !!hit;
  }

  /** Where the pointer is on the ground: at the handle's own height in 3D. */
  private ground(ev: PointerEvent, g: RoofGrip): P | null { return this.vp.floorPoint(ev, this.flat ? this.fz : g.at[2]); }

  down(ev: PointerEvent): boolean {
    const hit = this.under(ev), from = hit && this.ground(ev, hit.g);
    if (!hit || !from) return false;
    this.ov.clearNote();
    this.pressAlt = false;
    this.held = { ...hit, from, y: ev.clientY, cmd: null };
    return true;
  }
  get dragging(): boolean { return !!this.held; }

  drag(ev: PointerEvent): void {
    const d = this.held, p = d && this.ground(ev, d.g);
    if (!d || !p) return;
    this.ov.track(ev);
    const free = this.unsnapped(ev), to = ev.shiftKey ? onAxis(d.from, p) : p;
    const pull: Pull = { by: [to[0] - d.from[0], to[1] - d.from[1]], up: d.y - ev.clientY, step: free ? 0 : this.ed.gridStep, reach: free ? 0 : this.tol(10) };
    const cmd = gripCommand(d.house, this.ed.raw, d.i, d.g, pull), got = cmd ? dryRun(this.ed.doc!, [cmd]) : null;
    if (got && !got.ok) this.ov.note(plainRefusal(got.message), 'error', 6000);      // the last one that was allowed stays
    else { this.ov.clearNote(); d.cmd = cmd; }
    this.said(d);
    this.ed.live(d.cmd ? [d.cmd] : []);
    this.vp.requestRender();
  }

  /** What the drag comes to, beside the handle. */
  private said(d: NonNullable<RoofHandles['held']>): void {
    const c = d.cmd as Record<string, any> | null, roof = d.house.site.roofs[d.i]!, info = roofInfo(d.house, d.i)!;
    let text = '';
    if (d.g.kind === 'pitch') {
      const pitch = c?.pitch ?? roof.pitch, rh = info.eave + info.half * Math.tan((pitch * Math.PI) / 180);
      text = saidIn(t('{pitch}° · ridge {height} m', { pitch, height: r2(rh) }), [[r2(rh), rh]]);
    } else if (d.g.kind === 'overhang') {
      const v = typeof c?.overhang === 'object' ? c.overhang.eaves : c?.overhang ?? roof.overhang;
      text = `${t('Overhang')} ${showLength(v)}`;
    } else if (d.g.kind === 'size') {
      const q = c?.rect ?? info.rect;
      text = pairText(q[2] - q[0], q[3] - q[1]);
    } else if (d.g.kind === 'move') text = c ? `${showLength(c.by[0])}, ${showLength(c.by[1])}` : '';
    const at = d.g.kind === 'move' && this.flat ? [...d.from, this.fz] as [number, number, number] : d.g.at;
    this.ov.tag('grab', text || null, this.flat ? [at[0], at[1], this.fz + 0.05] : at, 'dim');
  }

  private end(): void {
    this.held = null;
    this.ov.tag('grab', null);
    this.vp.el.style.cursor = '';
    this.vp.requestRender();
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const d = this.held;
    if (!d) return;
    this.end();
    if (!moved || !d.cmd) return;
    this.ov.clearNote();
    const src = this.ed.selection?.src, own = !!rawRoofs(this.ed.raw)[d.i]?.rect;
    if (!this.commit([d.cmd])) return this.ov.note(plainRefusal(this.refusal) || t('the change was refused'), 'error', 6000);
    this.ed.select(this.ed.selectionFrom({ src: src?.startsWith('site.roof.') || src === 'site.roof' ? roofRef(docHouse(this.ed)!, d.i) : src }));
    if (!own && (d.g.kind === 'size' || d.g.kind === 'move')) this.ov.note(t('The roof now has a size of its own and no longer follows the outer walls. Properties puts it back.'), 'info', 6000);
  }
  cancel(): void { if (this.held) { this.ov.clearNote(); this.end(); } }
}
