// The Stair tool (#120): pick the kind, click the foot of the stair, then click where its first flight
// ends (the direction snaps to n, s, e or w). The stair climbs to the floor above: the preview shows
// every tread at its height, the steps and the rise, and the warnings stair.add would give. A placed
// or clicked stair gets handles: run (the far end), width (the first flight's inner edge) and, for an
// L or U stair, turn (the far side across: drag it over the first flight to turn the other way).
// Everything goes through the command layer (stair.add / stair.set), one undo step per commit.
import { displayUnits, showLength } from '../core/display-units.ts';
// Its other mode, "Floor opening", cuts the floor without a stair (voids and hatches, tool-void.ts).
import * as THREE from 'three';
import type { Side, Stair } from '../core/spec.ts';
import { floorAbove } from '../core/ops/stair.ts';
import { stairLayout, stairProblems, type V2 } from '../geom/stair-layout.ts';
import { problemText } from './stair-words.ts';
import type { EditCommand } from './commands.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { optionBar, type OptionBar } from './option-bar.ts';
import { r3, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';
import { VoidDraw } from './tool-void.ts';
import { VoidHandles } from './tool-void-handles.ts';

export type StairKind = 'straight' | 'landing' | 'l' | 'u';
const DIRS: Record<Side, V2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

/** A stair as the tool sees it: its foot (the middle of the first step's front edge), the way up,
 *  how far it runs, the first flight's width, and across: from the first flight's outer edge to the far side. */
export interface StairFrame { foot: P; up: Side; run: number; width: number; across: number; turn: 'left' | 'right'; kind: StairKind; landing?: number }

const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
/** Towards the turn (an L or U stair), or the right going up (a straight one). */
function turnAxis(up: Side, turn: 'left' | 'right'): V2 {
  const U = DIRS[up], right: V2 = [U[1], -U[0]];
  return turn === 'left' ? [-right[0], -right[1]] : right;
}
/** The rect's corner the layout measures from (stair-layout.ts' origin). */
const origin = (f: StairFrame): P => {
  const V = turnAxis(f.up, f.turn);
  return [f.foot[0] - V[0] * f.width / 2, f.foot[1] - V[1] * f.width / 2];
};
export function frameRect(f: StairFrame): [number, number, number, number] {
  const U = DIRS[f.up], V = turnAxis(f.up, f.turn), O = origin(f);
  const far: P = [O[0] + U[0] * f.run + V[0] * f.across, O[1] + U[1] * f.run + V[1] * f.across];
  return [r3(Math.min(O[0], far[0])), r3(Math.min(O[1], far[1])), r3(Math.max(O[0], far[0])), r3(Math.max(O[1], far[1]))];
}
/** The stair entry's keys for a frame (rect, up, shape, turn, width, landing). */
export function frameKeys(f: StairFrame): Record<string, unknown> {
  const k: Record<string, unknown> = { rect: frameRect(f), up: f.up };
  if (f.kind === 'l' || f.kind === 'u') Object.assign(k, { shape: f.kind, turn: f.turn, width: r3(f.width) });
  if (f.kind === 'landing' || f.kind === 'u') k.landing = r3(f.landing ?? f.width);
  return k;
}
/** The frame of a stair in the file (the inverse of frameRect). */
export function frameOf(st: Stair): StairFrame {
  const up = st.up ?? 'n', turn = st.turn ?? 'right';
  const kind: StairKind = st.shape === 'l' || st.shape === 'u' ? st.shape : st.landing !== undefined ? 'landing' : 'straight';
  const [x0, y0, x1, y1] = st.rect;
  const U = DIRS[up], V = turnAxis(up, turn);
  const ox = U[0] > 0 || V[0] > 0 ? x0 : x1, oy = U[1] > 0 || V[1] > 0 ? y0 : y1;
  const run = Math.abs(U[0]) ? x1 - x0 : y1 - y0, across = Math.abs(U[0]) ? y1 - y0 : x1 - x0;
  const width = kind === 'l' ? st.width ?? Math.min(run, across) / 2 : kind === 'u' ? st.width ?? across / 2 : across;
  return { foot: [ox + V[0] * width / 2, oy + V[1] * width / 2], up, run, width, across, turn, kind, landing: st.landing };
}

/** A new stair's frame from its foot and the end of its first flight, by kind and width. */
export function newFrame(kind: StairKind, foot: P, end: P, width: number, turn: 'left' | 'right'): StairFrame | null {
  const dx = end[0] - foot[0], dy = end[1] - foot[1];
  const up: Side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : (dy > 0 ? 'n' : 's');
  const run = r3(Math.abs(Math.abs(dx) > Math.abs(dy) ? dx : dy));
  if (run < 0.6) return null;
  const across = kind === 'u' ? 2 * width : kind === 'l' ? width + Math.max(0.8, r3(run / 2)) : width;
  return { foot, up, run, width, across, turn, kind, landing: kind === 'landing' || kind === 'u' ? width : undefined };
}

/** "6, 7" as [6, 7]; undefined for blank; null when it is not a list of whole numbers. */
export function flightList(text: string): number[] | undefined | null {
  if (!text.trim()) return undefined;
  const list = text.split(/[\s,+]+/).filter(Boolean).map(Number);
  return list.every((n) => Number.isInteger(n) && n >= 1) ? list : null;
}

type Handle = 'run' | 'width' | 'turn';

export class StairTool extends Tool {
  readonly name = 'stairs';
  get hint(): string {
    return this.mode === 'void' ? this.voids.hint : t('Click the foot of the stair, then where its first flight ends: it climbs to the floor above. Drag a stair\'s handles to change its run, width and turn. Shift: along an axis, Alt: no snapping. Escape cancels.');
  }
  /** What is drawn: a stair, or an opening without one. */
  mode: 'stair' | 'void' = 'stair';
  private readonly voids = new VoidDraw(this.ed);
  private active = false;
  /** The selected opening's corners and sides (#494), while none is being drawn. */
  private readonly openings = new VoidHandles(this.ed, () => this.active && this.mode === 'void' && !this.voids.drawing);
  kind: StairKind = 'straight';
  turn: 'left' | 'right' = 'right';
  width = 1.0;
  z = 0;
  railing: 'none' | 'left' | 'right' | 'both' = 'none';
  flights = '';    // steps per flight, "6, 7" (blank: shared by length)
  private foot: P | null = null;
  private current: number | null = null;          // the stair (index on the viewed floor) with handles
  private grab: { handle: Handle; frame: StairFrame } | null = null;
  private draft: StairFrame | null = null;

  get guidance() {
    if (this.mode === 'void') return this.voids.guidance;
    return { step: this.foot ? t('Click where the first flight ends.') : this.current !== null ? t('Drag a handle, or click the foot of a new stair.') : t('Click the foot of the stair.'),
      finish: false, cancel: !!this.foot || this.current !== null };
  }

  constructor(ed: ConstructorParameters<typeof Tool>[0]) {
    super(ed);
    ed.on?.((what) => { if (what === 'doc' && !this.grab && this.mode === 'stair') this.showHandles(); });
  }

  /** The first choice in the bar, put there last so that the digit keys (#199) still pick the shape or the kind. */
  private modeChips(el: HTMLElement, bar: OptionBar): void {
    const chips = bar.chips({ id: 'stair-cuts', label: t('Cut the floor with'), value: this.mode,
      options: [{ value: 'stair', label: t('Stair') }, { value: 'void', label: t('Floor opening'), title: t('A void or loft hatch: an opening without a stair') }],
      onPick: (v) => {
        this.cancel(); this.reset(); this.voids.reset(); this.current = null; this.clearHandles();
        this.mode = v as StairTool['mode'];
        this.options(el);
        this.vp.requestRender();
        bar.hint(this.hint);
        el.dispatchEvent(new Event('change', { bubbles: true }));      // the drawing guide follows the mode
      } });
    el.prepend(chips.el);
  }

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    if (this.mode === 'void') { this.voids.bar(bar); return this.modeChips(el, bar); }
    const kind = bar.chips({ id: 'stair-kinds', label: t('Stair shape'), value: this.kind, native: { id: 'stair-kind', label: 'kind' },
      options: [{ value: 'straight', label: t('Straight') }, { value: 'landing', label: t('Landing'), title: t('Straight, landing halfway') },
        { value: 'l', label: 'L', title: t('L (quarter turn)') }, { value: 'u', label: 'U', title: t('U (half turn)') }],
      onPick: (v) => { this.kind = v as StairKind; sync(); } });
    const turn = bar.chips({ id: 'stair-turns', label: t('Turn direction'), value: this.turn, native: { id: 'stair-turn', label: 'turn' },
      options: [{ value: 'right', label: t('Turn right') }, { value: 'left', label: t('Turn left') }],
      onPick: (v) => { this.turn = v as 'left' | 'right'; } });
    const width = bar.number({ id: 'stair-width', label: t('Width'), unit: 'm', step: 0.05, min: 0.5, max: 4, required: true, width: '4.5em', value: String(this.width), onInput: (v) => { this.width = Number(v); } });
    const z = bar.number({ id: 'stair-z', label: t('Starts at'), unit: 'm', step: 0.05, min: 0, width: '4.5em', value: String(this.z), onInput: (v) => { this.z = Number(v); } });
    const railing = bar.chips({ id: 'stair-railings', label: t('Railing sides'), value: this.railing, native: { id: 'stair-railing', label: 'railing' },
      options: [{ value: 'none', label: t('No rail') }, { value: 'left', label: t('Left') }, { value: 'right', label: t('Right') }, { value: 'both', label: t('Both') }],
      onPick: (v) => { this.railing = v as StairTool['railing']; } });
    const fl = Object.assign(document.createElement('label'), { id: 'stair-flights-l', textContent: t('Steps per flight ') });
    const flights = fl.appendChild(Object.assign(document.createElement('input'), { id: 'stair-flights', type: 'text', placeholder: t('auto, e.g. 6, 7'), value: this.flights }));
    flights.style.width = '6em';
    el.append(fl);
    // keep the aria names the native controls always had
    kind.native!.setAttribute('aria-label', t('Stair kind'));
    turn.native!.setAttribute('aria-label', t('Stair turn'));
    railing.native!.setAttribute('aria-label', t('Stair railing'));
    width.input.setAttribute('aria-label', t('Stair width'));
    z.input.setAttribute('aria-label', t('Stair start height'));
    flights.setAttribute('aria-label', t('Stair flights'));
    const sync = () => { turn.el.hidden = this.kind === 'straight' || this.kind === 'landing'; };
    flights.onchange = () => {
      const list = flightList(flights.value);
      if (list === null) { flights.value = this.flights; this.ov.note(t('Steps per flight: whole numbers, one per flight, like 6, 7'), 'warning', 4000); return; }
      this.flights = flights.value.trim();
      const s = this.ed.selection;
      if (this.current !== null && s?.kind === 'stair') {   // the stair being edited takes it now
        const changes = this.commit([{ op: 'stair.set', stair: `${this.floorId}.stairs[${this.current}]`, flights: list ?? null } as EditCommand]);
        if (changes) { const warn = (changes[0]?.warnings as string[] | undefined)?.[0]; if (warn) this.ov.note(warn, 'warning', 6000); }
      }
    };
    sync();
    this.modeChips(el, bar);
  }

  activate(): void {
    super.activate();
    this.active = true;
    this.vp.requestRender();
    const s = this.ed.selection;
    this.current = s?.kind === 'stair' && s.path[1] === this.vp.floor ? Number(s.path[3]) : null;
    if (this.mode === 'stair') this.showHandles();
  }
  deactivate(): void { this.active = false; this.openings.cancel(); this.vp.requestRender(); this.voids.reset(); this.reset(); this.current = null; this.clearHandles(); super.deactivate(); }
  cancel(): void {
    this.openings.cancel();
    this.voids.cancel();
    if (this.grab) { this.grab = null; this.reset(); this.showHandles(); }       // the dragged preview goes too
  }
  private reset(): void {
    this.foot = null;
    this.draft = null;
    this.showSnap(null);
    this.ed.overlay.set('tool-stair', null);
    this.ov.tag('stair', null);
    this.ov.clearNote();
  }

  // --- the floor above, and the preview -----------------------------------------------------

  /** How high the floor above is over this one (undefined: none). */
  private gap(): { id: string; gap: number } | undefined {
    const h = this.ed.house;
    return h?.floors[this.vp.floor] && floorAbove(h, this.vp.floor);      // of its own building, as stair.add counts
  }
  private floorHeight(): number { return this.ed.house?.floors[this.vp.floor]?.height ?? 2.5; }

  /** The stair entry a frame makes (what stair.add would write, its rise from the floor above). */
  private entry(f: StairFrame, z = this.z): Stair {
    const g = this.gap();
    return { ...(frameKeys(f) as any), ...(z ? { z } : {}), ...(g ? { rise: r3(g.gap - z) } : {}), src: '' } as Stair;
  }

  /** Every tread outlined at its height (in Plan just over the floor), the walking line, and a tag. */
  private preview(st: Stair, color = ACCENT): void {
    const L = stairLayout(st, this.floorHeight());
    const g = new THREE.Group();
    const fz = this.fz, flat = this.vp.mode === 'plan';
    const walk: [number, number, number][] = [];
    for (const p of L.parts) for (const t of p.treads) {
      const [x0, y0, x1, y1] = t.rect, z = fz + (flat ? 0.05 : t.z);
      g.add(polyline([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], color, true));
      walk.push([(x0 + x1) / 2, (y0 + y1) / 2, z + 0.01]);
    }
    if (walk.length > 1) g.add(polyline(walk, DRAW));
    this.ed.overlay.set('tool-stair', g);
    const above = this.gap();
    const warn = stairProblems(st, this.floorHeight(), above);
    const top = walk.at(-1);
    this.ov.tag('stair', (displayUnits() === 'm' ? t('{steps} steps · {cm} cm each · rise {rise} m', { steps: L.steps, cm: (L.riser * 100).toFixed(1), rise: L.rise.toFixed(2) }) : t('{steps} steps · {each} each · rise {rise}', { steps: L.steps, each: showLength(L.riser), rise: showLength(L.rise) })) + (above ? ' → ' + above.id : ''),
      top ? [top[0], top[1], top[2] + 0.05] : undefined, 'plain');
    if (warn.length) this.ov.note(problemText(warn[0]!), 'warning'); else this.ov.clearNote();
  }

  // --- placing a new stair -------------------------------------------------------------------

  dblclick(): void { if (this.mode === 'void') this.voids.dblclick(); }

  hover(ev: PointerEvent): void {
    if (this.mode === 'void') {
      if (this.openings.hovering(ev)) return this.voids.showNothing();
      this.vp.el.style.cursor = '';
      return this.voids.hover(ev);
    }
    if (this.grab) return;
    const s = this.level(this.snap(ev), ev, this.foot ?? undefined);
    this.showSnap(s);
    if (!s || !this.foot) { this.vp.el.style.cursor = this.handleAt(ev) ? 'grab' : ''; return; }
    const f = newFrame(this.kind, this.foot, s.p, this.width, this.turn);
    this.draft = f;
    if (f) this.preview(this.entry(f));
    else { this.ed.overlay.set('tool-stair', null); this.ov.tag('stair', t('at least 0.6 m'), this.at3(s.p)); }
  }

  click(ev: PointerEvent): void {
    if (this.mode === 'void') return this.voids.click(ev);
    const s = this.level(this.snap(ev), ev, this.foot ?? undefined);
    if (!s) return;
    if (!this.foot) {
      // a stair under the pointer gets the handles; elsewhere a new stair starts
      const hit = this.ed.pickSelection(ev, { only: ['stairs'] });
      if (hit?.kind === 'stair' && hit.path[1] === this.vp.floor) {
        this.ed.select(hit);
        this.current = Number(hit.path[3]);
        this.showHandles();
        return;
      }
      this.foot = s.p;
      this.current = null;
      this.clearHandles();
      return;
    }
    const f = newFrame(this.kind, this.foot, s.p, this.width, this.turn);
    if (!f) return;
    const cmd: Record<string, unknown> = { op: 'stair.add', floor: this.floorId, ...frameKeys(f) };
    if (this.z) cmd.z = this.z;
    if (this.railing !== 'none') cmd.railing = this.railing;
    const flights = flightList(this.flights);
    if (flights) cmd.flights = flights;
    const changes = this.commit([cmd as EditCommand]);
    if (!changes) return;
    const id = String(changes[0]?.id ?? '');
    const k = Number(/\[(\d+)\]$/.exec(id)?.[1]);
    this.reset();
    const warn = (changes[0]?.warnings as string[] | undefined)?.[0];
    if (warn) this.ov.note(warn, 'warning', 6000);
    if (Number.isInteger(k)) {
      this.current = k;
      const sel = this.ed.selectionFrom({ src: id });
      if (sel) this.ed.select(sel);
      this.showHandles();
    }
  }

  key(e: KeyboardEvent): boolean {
    if (this.mode === 'void') return this.voids.key(e);
    if (e.key === 'Escape' && (this.foot || this.grab)) { if (this.grab) this.cancel(); this.reset(); this.showHandles(); return true; }
    if (e.key === 'Escape' && this.current !== null) { this.current = null; this.clearHandles(); return true; }
    return false;
  }

  // --- the handles -----------------------------------------------------------------------------

  /** The stair with handles, as the file has it now. */
  private stair(): Stair | null {
    if (this.current === null) return null;
    const st = this.ed.house?.floors[this.vp.floor]?.stairs[this.current];
    return st ?? null;
  }
  /** Where each handle is (plan x, y). */
  handles(f: StairFrame): Record<Handle, P | null> {
    const U = DIRS[f.up], V = turnAxis(f.up, f.turn), O = origin(f);
    const at = (s: number, t: number): P => [r3(O[0] + U[0] * s + V[0] * t), r3(O[1] + U[1] * s + V[1] * t)];
    const turned = f.kind === 'l' || f.kind === 'u';
    const firstEnd = f.kind === 'l' ? f.run - f.width : f.kind === 'u' ? f.run - (f.landing ?? f.width) : f.run;
    return {
      run: at(f.run, f.width / 2),
      width: at(Math.max(0.2, firstEnd / 2), turned ? f.width : f.across),
      turn: turned ? at(f.kind === 'l' ? f.run - f.width / 2 : f.run / 2, f.across) : null,
    };
  }
  private clearHandles(): void { this.ed.overlay.set('tool-stair-handles', null); this.vp.el.style.cursor = ''; }
  private showHandles(): void {
    const st = this.stair();
    if (!st || this.foot) { if (!this.foot) this.clearHandles(); return; }
    const f = frameOf(st), g = new THREE.Group();
    const L = stairLayout(st, this.floorHeight());
    const z = this.fz + (this.vp.mode === 'plan' ? 0.08 : L.base + 0.05);
    for (const [, p] of Object.entries(this.handles(f))) if (p) g.add(marker([p[0], p[1], z], ACCENT, Math.max(0.05, this.tol(6))));
    this.ed.overlay.set('tool-stair-handles', g);
  }
  private handleAt(ev: PointerEvent): Handle | null {
    const st = this.stair(), p = this.pointerPoint(ev);
    if (!st || !p) return null;
    const hs = this.handles(frameOf(st)), tol = this.tolAt(p, 10);
    let best: Handle | null = null, bd = tol;
    for (const [k, q] of Object.entries(hs) as [Handle, P | null][]) {
      if (!q) continue;
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d <= bd) { bd = d; best = k; }
    }
    return best;
  }

  /** The frame after dragging a handle to p. */
  dragged(h: Handle, f: StairFrame, p: P): StairFrame {
    const U = DIRS[f.up], V = turnAxis(f.up, f.turn), O = origin(f);
    const s = r3(dot([p[0] - O[0], p[1] - O[1]], U)), t = r3(dot([p[0] - O[0], p[1] - O[1]], V));
    if (h === 'run') {
      const min = f.kind === 'straight' ? 0.6 : f.kind === 'landing' ? (f.landing ?? f.width) + 1 : (f.kind === 'l' ? f.width : f.landing ?? f.width) + 0.5;
      return { ...f, run: Math.max(min, s) };
    }
    if (h === 'width') {
      if (f.kind === 'straight' || f.kind === 'landing') {
        const w = Math.max(0.5, t);
        return { ...f, width: w, across: w, foot: [O[0] + V[0] * w / 2, O[1] + V[1] * w / 2] };
      }
      const max = f.kind === 'u' ? f.across / 2 : f.across - 0.5;
      const w = Math.min(max, Math.max(0.5, t));
      return { ...f, width: w, foot: [O[0] + V[0] * w / 2, O[1] + V[1] * w / 2], ...(f.kind === 'u' && f.landing === undefined ? {} : {}) };
    }
    // turn: across the far side; over the first flight turns the other way (the first flight stays)
    if (t < -0.3) {
      const across = Math.max(f.kind === 'u' ? 2 * f.width : f.width + 0.5, f.width - t);
      return { ...f, turn: f.turn === 'left' ? 'right' : 'left', across };
    }
    return { ...f, across: Math.max(f.kind === 'u' ? 2 * f.width : f.width + 0.5, t) };
  }

  down(ev: PointerEvent): boolean {
    if (this.mode === 'void') return this.openings.down(ev) || this.voids.down(ev);
    if (this.foot) return false;
    const h = this.handleAt(ev);
    const st = this.stair();
    if (!h || !st) return false;
    this.grab = { handle: h, frame: frameOf(st) };
    this.showSnap(null);
    this.vp.el.style.cursor = 'grabbing';
    return true;
  }
  drag(ev: PointerEvent): void {
    if (this.mode === 'void') return this.openings.dragging ? this.openings.drag(ev) : this.voids.drag(ev);
    const g = this.grab, st = this.stair(), p = this.pointerPoint(ev);
    if (!g || !st || !p) return;
    const f = this.dragged(g.handle, g.frame, p);
    this.draft = f;
    this.preview({ ...st, ...(frameKeys(f) as any) }, ACCENT);
    const cmd = this.dragCommand(g.frame, f);
    this.ed.live(cmd ? [cmd] : []);
  }
  /** What the drag from `was` to `f` changes in the file; null when nothing. */
  private dragCommand(was: Parameters<typeof frameKeys>[0], f: Parameters<typeof frameKeys>[0]): EditCommand | null {
    const keys = frameKeys(f), before = frameKeys(was);
    const cmd: Record<string, unknown> = { op: 'stair.set', stair: `${this.floorId}.stairs[${this.current}]` };
    for (const [k, v] of Object.entries(keys)) if (JSON.stringify(before[k]) !== JSON.stringify(v)) cmd[k] = v;
    return Object.keys(cmd).length > 2 ? cmd as EditCommand : null;
  }
  up(ev: PointerEvent, moved: boolean): void {
    if (this.mode === 'void') return this.openings.dragging ? this.openings.up(ev, moved) : this.voids.up(ev, moved);
    const g = this.grab, f = this.draft, st = this.stair();
    this.grab = null;
    this.vp.el.style.cursor = '';
    if (!moved || !g || !f || !st) { this.reset(); if (!moved) this.click(ev); else this.showHandles(); return; }
    const cmd = this.dragCommand(g.frame, f);
    this.reset();
    if (cmd) {
      const changes = this.commit([cmd]);
      const warn = (changes?.[0]?.warnings as string[] | undefined)?.[0];
      if (warn) this.ov.note(warn, 'warning', 6000);
    }
    this.showHandles();
  }
}
