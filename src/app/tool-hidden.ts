// The "In the walls" tool (#268): draw a run on the plan point by point, select one, drag, add and remove its points,
// delete it. A run whose points are all in one wall is kept in that wall (with its depth), else as a path on the plan.
import { wallFrameOf } from '../core/hidden.ts';
import type { EditCommand } from './commands.ts';
import { button, el, runFields } from './hidden-bar.ts';
import { legendMarkup, runShapes, shapesMarkup, type P3 } from './hidden-draw.ts';
import { hiddenLayer, marksFor, type HiddenLayer } from './hidden-layer.ts';
import { wallWithAll, type PlanWall } from './hidden-shape.ts';
import { deviceSymbols } from './plan-devices.ts';
import { dist, r3, type P } from './snap.ts';
import { ACCENT } from './overlay.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';

interface Grab { id: string; pts: P[]; i: number; inserted: boolean }

export class HiddenTool extends Tool {
  readonly name = 'hidden';
  readonly hint = t('Click to start a run and add points; Enter or Finish ends it. Click a run to select it, drag its points, click + to add one. Delete removes. Alt turns snapping off.');
  private draft: P[] = [];
  private next: P | null = null;
  private vertex: number | null = null;
  private grab: Grab | null = null;
  private bar = el('div', { id: 'walls-bar', class: 'float' });
  private off: (() => void) | null = null;
  private shown = '';

  private get layer(): HiddenLayer { return hiddenLayer(this.ed)!; }

  get guidance() {
    const selected = !!this.layer?.selected;
    return { step: this.draft.length ? t('Click the next point; Enter or Finish ends the run.') : selected ? t('Drag a point, click + to add one, Delete removes.')
      : t('Click where the run starts, or click a run to select it.'), finish: this.draft.length > 0, cancel: this.draft.length > 0 };
  }

  activate(): void {
    super.activate();
    this.layer.set(true);
    this.layer.extra = () => this.marks();
    this.ed.vp.el.append(this.bar);
    this.off = this.layer.onChange(() => this.fill());
    this.shown = '';
    this.fill();
  }
  deactivate(): void {
    this.draft = [];
    this.next = this.vertex = this.grab = null;
    this.layer.extra = null;
    this.layer.select(null);
    this.off?.();
    this.bar.remove();
    super.deactivate();
  }
  cancel(): void { this.grab = null; this.redraw(); }

  private redraw(): void { this.ed.vp.requestRender(); }
  private fill(): void {
    if (!this.layer.on) return void this.bar.replaceChildren();
    const sel = this.layer.selected;
    const run = sel ? this.layer.run(sel)?.run : null;
    const acts: HTMLElement[] = [];
    if (this.draft.length) acts.push(button(t('Finish'), 'finish', () => this.finish()), button(t('Cancel'), 'cancel', () => this.reset()));
    if (run && this.vertex !== null) acts.push(button(t('Remove point'), 'remove-point', () => this.removePoint()));
    if (run) acts.push(button(t('Delete run'), 'delete', () => { this.vertex = null; this.layer.remove(run.id); }), button(t('Done'), 'done', () => this.layer.select(null)));
    const head = run ? `${run.id}` : t('New run');
    const legend = el('div', { class: 'walls-legend-row' });       // shown on a phone, where the legend would cover the plan
    legend.innerHTML = legendMarkup(this.layer.house()?.floors[this.vp.floor]?.hidden?.map((r) => r.kind) ?? []);
    this.bar.replaceChildren(el('strong', {}, head), ...runFields(this.layer, { id: 'walls', wall: true, height: true, redraw: () => this.fill() }), el('div', { class: 'acts' }, ...acts), legend);
    // the floor list stands at the top left: the card goes beside it, so the floor can be changed while the tool is on (#739)
    const floors = document.getElementById('floors');
    this.bar.style.left = floors && floors.offsetWidth > 0 ? `${Math.round(floors.getBoundingClientRect().right - this.ed.vp.el.getBoundingClientRect().left) + 8}px` : '';
  }
  private reset(): void {
    this.draft = [];
    this.next = null;
    this.showSnap(null);
    this.ed.emit('status');
    this.fill();
    this.redraw();
  }

  // --- where things are -------------------------------------------------------------------------------------

  private screen = (p: P, z = 0): P => this.layer.project([p[0], p[1], this.fz + z]) ?? [-1e6, -1e6];
  private at(ev: { clientX: number; clientY: number }): P {
    const r = this.ed.vp.el.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }
  /** The plan points of the selected run when it can be changed here (a path, not one in a wall). */
  private points(): P[] | null {
    const run = this.layer.selected ? this.layer.run(this.layer.selected) : null;
    return run && run.floor === this.vp.floor && run.run.path && !run.run.in_wall ? run.run.path : null;
  }
  private height(): number {
    const run = this.layer.selected ? this.layer.run(this.layer.selected)?.run : null;
    return typeof run?.z === 'number' ? run.z : Array.isArray(run?.z) ? run.z[0] : 0;
  }
  private runAt(ev: PointerEvent): string | null {
    const house = this.layer.house();
    if (!house) return null;
    const p = this.at(ev), reach = ev.pointerType === 'touch' ? 16 : 8;
    let best: string | null = null, near = reach;
    for (const s of runShapes(house, this.ed.raw, this.vp.floor)) for (const line of s.lines) {
      const at = line.map((q: P3): P => this.layer.project(q) ?? [-1e6, -1e6]);
      for (let i = 0; i < at.length; i++) {
        const d = segment(p, at[i]!, at[i + 1] ?? at[i]!);
        if (d <= near) { best = s.id; near = d; }
      }
    }
    return best;
  }

  /** Electrical points, lamps and devices, furniture and other runs first; else the walls and grid. */
  private place(ev: PointerEvent): P | null {
    if (this.unsnapped(ev)) return this.snap(ev)?.p ?? null;
    const floor = this.layer.house()?.floors[this.vp.floor], mouse = this.at(ev);
    if (!floor) return null;
    const moving = this.grab?.id;
    const marks: P[] = [
      ...(floor.electrical ?? []).map((q): P => [q.at[0], q.at[1]]),
      ...deviceSymbols(floor).flatMap((s): P[] => (s.points[0] ? [[s.points[0][0]!, s.points[0][1]!]] : [])),
      ...floor.furniture.flatMap((f): P[] => (Array.isArray((f as any).at) ? [[(f as any).at[0], (f as any).at[1]]] : [])),
      ...runShapes(this.layer.house()!, this.ed.raw, this.vp.floor).filter((s) => s.id !== moving).flatMap((s) => s.lines.flatMap((l) => l.map((q): P => [q[0], q[1]]))),
    ];
    let best: P | null = null, near = ev.pointerType === 'touch' ? 16 : 10;
    for (const m of marks) {
      const s = this.screen(m), d = Math.hypot(s[0] - mouse[0], s[1] - mouse[1]);
      if (d < near) { best = [r3(m[0]), r3(m[1])]; near = d; }
    }
    if (best) { this.showSnap({ p: best, kind: 'end' }); return best; }
    const s = this.lock(this.snap(ev), ev, this.draft[this.draft.length - 1], this.draft[this.draft.length - 2]);
    this.showSnap(s);
    return s?.p ?? null;
  }

  // --- the pointer ------------------------------------------------------------------------------------------

  down(ev: PointerEvent): boolean {
    const pts = this.points();
    if (this.draft.length || !pts) return false;
    const p = this.at(ev), z = this.height(), reach = ev.pointerType === 'touch' ? 18 : 10;
    const near = (q: P) => { const s = this.screen(q, z); return Math.hypot(s[0] - p[0], s[1] - p[1]) <= reach; };
    const i = pts.findIndex(near);
    if (i >= 0) { this.grab = { id: this.layer.selected!, pts: pts.map((q): P => [q[0], q[1]]), i, inserted: false }; return true; }
    for (let k = 1; k < pts.length; k++) {
      const m = mid(pts[k - 1]!, pts[k]!);
      if (!near(m)) continue;
      const next = pts.map((q): P => [q[0], q[1]]);
      next.splice(k, 0, m);
      this.grab = { id: this.layer.selected!, pts: next, i: k, inserted: true };
      return true;
    }
    return false;
  }
  drag(ev: PointerEvent): void {
    const g = this.grab, q = g && this.place(ev);
    if (g && q) { g.pts[g.i] = q; this.redraw(); }
  }
  up(_ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.showSnap(null);
    if (!g) return;
    if (moved || g.inserted) {
      this.layer.commit([{ op: 'hidden.set', id: g.id, path: g.pts } as EditCommand], g.id);
      this.vertex = g.i;
    } else this.vertex = g.i;
    this.fill();
    this.redraw();
  }

  hover(ev: PointerEvent): void {
    if (!this.draft.length && this.layer.selected) return;
    this.next = this.place(ev);
    this.redraw();
  }

  click(ev: PointerEvent): void {
    this.ov.clearNote();
    if (!this.draft.length) {
      const hit = this.runAt(ev);
      if (hit) { this.vertex = null; this.ed.select(null); this.layer.select(hit); return this.showSnap(null); }
      if (this.layer.selected) { this.vertex = null; this.layer.select(null); return; }
    }
    const p = this.place(ev);
    if (!p) return;
    const last = this.draft[this.draft.length - 1];
    if (last && dist(last, p) < 0.02) return this.finish();
    this.draft.push(p);
    this.next = null;
    this.ed.emit('status');
    this.fill();
    this.redraw();
  }
  dblclick(): void { if (this.draft.length > 1) this.finish(); }

  private finish(): void {
    const s = this.layer.settings, floor = this.layer.house()?.floors[this.vp.floor];
    if (!floor || !this.draft.length) return;
    const full = s.kind === 'stud' || s.kind === 'insulation';
    if (this.draft.length < 2 && !full && s.kind !== 'wire' && s.kind !== 'pipe') return this.refused(t('This kind of run needs at least two points.'));
    if (s.where === 'height' && s.height === null && !full) return this.refused(t('Type the height first.'));
    const z = full ? undefined : s.where === 'floor' ? 0 : s.where === 'ceiling' ? floor.height : s.height!;
    const walls = floor.walls.flatMap((w): PlanWall[] => {
      try { const f = wallFrameOf(this.layer.house()!, this.ed.raw, w.src); return [{ src: w.src, origin: f.origin, u: f.u, length: f.length, thickness: f.thickness }]; } catch { return []; }
    });
    const inWall = s.where === 'height' || full ? wallWithAll(this.draft, walls) : null;
    const depth = inWall ? s.depth : null;
    const cmd = {
      op: 'hidden.add', floor: floor.id, kind: s.kind,
      ...(inWall ? { in_wall: { wall: inWall.wall, along: inWall.along, ...(depth !== null ? { depth } : {}), ...(inWall.side ? { side: inWall.side } : {}) } } : { path: this.draft }),
      ...(z !== undefined ? { z } : {}), ...(s.size !== null ? { size: s.size } : {}),
      ...marksFor(s.sure, { depth: depth !== null, size: s.size !== null }),
    } as EditCommand;
    const changes = this.layer.commit([cmd]);
    if (!changes) return;
    this.draft = [];
    this.next = null;
    this.showSnap(null);
    this.ed.emit('status');
    this.layer.select(String(changes[0]!.id));
    this.fill();
  }

  private removePoint(): void {
    const pts = this.points(), i = this.vertex;
    if (!pts || i === null) return;
    if (pts.length <= 2) return this.refused(t('A run keeps at least two points. Delete the run instead.'));
    this.vertex = null;
    this.layer.commit([{ op: 'hidden.set', id: this.layer.selected!, path: pts.filter((_, k) => k !== i) } as EditCommand], this.layer.selected!);
    this.fill();
  }

  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (this.draft.length) {
      if (e.key === 'Enter') this.finish();
      else if (e.key === 'Escape') this.reset();
      else if (e.key === 'Delete' || e.key === 'Backspace') { this.draft.pop(); this.ed.emit('status'); this.fill(); this.redraw(); }
      else return false;
      return true;
    }
    if (!this.layer.selected) return false;
    if (e.key === 'Escape') { this.vertex = null; this.layer.select(null); return true; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
    if (this.vertex !== null && (this.points()?.length ?? 0) > 2) this.removePoint();
    else { this.vertex = null; this.layer.remove(this.layer.selected); }
    return true;
  }

  /** The draft and the selected run's points, over the layer. */
  private marks(): string {
    let out = '';
    const dot = (p: P, r: number, fill: string, data: string) => `<circle ${data} cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${r}" fill="${fill}" stroke="${ACCENT}" stroke-width="2"/>`;
    if (this.draft.length) {
      const line = this.next ? [...this.draft, this.next] : this.draft;
      out += shapesMarkup([{ id: 'draft', kind: this.layer.settings.kind, sure: this.layer.settings.sure === 'measured', lines: [line] }], (p: P) => this.screen(p));
      out += this.draft.map((p) => dot(this.screen(p), 4, '#fff', 'data-draft=""')).join('');
    }
    const z = this.height(), pts = this.grab?.pts ?? this.points();
    if (!this.draft.length && this.layer.selected && pts) {
      if (this.grab) out += shapesMarkup([{ id: 'drag', kind: this.layer.run(this.grab.id)!.run.kind, sure: false, lines: [pts] }], (p: P) => this.screen(p, z));
      else out += pts.slice(1).map((q, i) => { const s = this.screen(mid(pts[i]!, q), z); return dot(s, 6, '#fff', `data-mid="${i + 1}"`) + `<path d="M${s[0] - 3} ${s[1]}h6M${s[0]} ${s[1] - 3}v6" stroke="${ACCENT}" stroke-width="1.5"/>`; }).join('');
      out += pts.map((p, i) => dot(this.screen(p, z), 6, this.vertex === i ? ACCENT : '#fff', `data-vertex="${i}"`)).join('');
    }
    if (out !== this.shown) this.shown = out;
    return out;
  }
}
const mid = (a: P, b: P): P => [r3((a[0] + b[0]) / 2), r3((a[1] + b[1]) / 2)];
function segment(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}
