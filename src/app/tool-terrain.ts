// The Terrain tool of the Site level (#154, docs/terrain-plan.md): spot heights, contour lines and flat pads on
// site.terrain, in the site plan and in 3D (picking on the flat ground plane; #157 picks on the sloped mesh).
// - Point: click to place a spot height at the tool bar's height; the height field takes the focus, and typing
//   a new height there and Enter changes the point just placed.
// - Contour line: click points; Enter or double-click ends it. "ring" closes it.
// - Pad: click corners; Enter or double-click closes it, flat inside.
// - Sculpt: the brushes Raise, Lower, Smooth and Flatten (tool-sculpt.ts, #246).
// - Ground profile: two clicks, or a selected line, open the chart of the ground along it (ground-profile.ts, #247).
// Every control's handles show while the tool is on: drag one to move it, click one to select it, Alt-click a
// line's vertex to remove it, Alt-click a line's segment to add one. Every change is one command (terrain.*:
// src/core/ops/terrain.ts) through applyCommands, so one undo step, the same ops `home-studio edit` runs.

import { showLength } from '../core/display-units.ts';
import type { EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { solveTerrain, groundAt } from '../geom/terrain.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { dist, r3, snapGrid, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { neighboursOf } from './straight.ts';
import { hitSrc, isTerrainPath, terrainPick, terrainShape, type TerrainHit, type TerrainShape } from './terrain-edit.ts';
import * as THREE from 'three';
import { msg, t, tn } from './i18n.ts';
import { SculptBrush } from './tool-sculpt.ts';
import { groundProfile } from './ground-profile.ts';
import { selectedLine } from './ground-profile-logic.ts';
import { houseNow } from './planting-logic.ts';

export type TerrainMode = 'point' | 'line' | 'pad' | 'sculpt' | 'profile';
const MODES: [TerrainMode, string][] = [['point', t('Point')], ['line', t('Contour line')], ['pad', t('Pad')], ['sculpt', t('Sculpt')], ['profile', t('Ground profile')]];
const MUTED = '#8a6d3b';

type Grab = { hit: Extract<TerrainHit, { kind: 'point' | 'line' }>; from: P; to: P };

export class TerrainTool extends Tool {
  readonly name = 'terrain';
  mode: TerrainMode = 'point';
  /** The height of the next control, metres above the garden's level (the tool bar's field). */
  height = 0;
  /** Contour lines: draw a ring. */
  ring = false;
  /** #771: a pad levels the ground where it is drawn (its height is the ground's there now); typing a height turns it off. */
  padGround = true;
  /** The draft: points so far. */
  pts: P[] = [];
  private grab: Grab | null = null;
  private cursor: P | null = null;
  private live = false;
  /** The spot height just placed: the height field changes it until something else is selected. */
  private placed: string | null = null;
  readonly sculpt: SculptBrush;

  constructor(ed: Editor) {
    super(ed);
    this.sculpt = new SculptBrush(ed, () => this.ov);
    ed.onLive?.add(() => { if (this.live && this.mode === 'sculpt') this.sculpt.draw(); });
    ed.on((what) => {
      if (!this.live) return;
      if (what === 'selection' || what === 'doc') this.offerLine();
      if (what === 'selection' && this.placed && ed.selection?.src !== this.placed) this.placed = null;
      if (what === 'selection' || what === 'doc' || what === 'model') this.handles();
      if (what === 'model' && this.mode === 'sculpt') this.sculpt.draw();
    });
  }

  get hint(): string {
    if (this.mode === 'sculpt') return this.sculpt.hint;
    if (this.mode === 'profile') return t('Click two points on the plan to see the ground along the line between them, or select a contour line or path and use it. Shift: straight lines, Alt: no snapping.');
    return this.mode === 'point'
      ? t('Click to place a spot height, then type its height and Enter. Drag a handle to move a point or a line\'s vertex; click one to select it; Alt-click a vertex removes it, Alt-click a line adds one. Shift: straight lines, Alt: no snapping.')
      : this.mode === 'line'
        ? t('Click points of a contour line (every point on it is at its height); Enter or double-click ends it, Esc drops it. Alt-click a vertex removes it, Alt-click a line adds one. Shift: straight lines, Alt: no snapping.')
        : t('Click the corners of a flat pad; Enter or double-click closes it, Esc drops it. Alt-click a vertex removes it, Alt-click an edge adds one. Shift: straight lines, Alt: no snapping.');
  }

  get guidance() {
    if (!this.pts.length) return null;
    if (this.mode === 'profile') return { step: t('Click where the profile ends.'), finish: false, cancel: true };
    const min = this.minPoints, what = this.mode === 'pad' ? t('Pad') : this.ring ? t('Ring') : t('Contour line');
    return { step: tn(this.pts.length, '{what} at {height}: {n} point', '{what} at {height}: {n} points', { what, height: this.mode === 'pad' && this.padGround ? t('the ground\'s height') : fmtH(this.height) }) + (this.pts.length < min ? t(', {min} needed.', { min }) : t('. Enter or double-click ends it.')), finish: this.pts.length >= min, cancel: true };
  }

  private get closed(): boolean { return this.mode === 'pad' || (this.mode === 'line' && this.ring); }
  private get minPoints(): number { return this.closed ? 3 : 2; }
  /** site.terrain as the file has it now (the built house lags an edit by a build). */
  private get terrain(): TerrainShape | null { return terrainShape(this.ed.raw); }

  options(el: HTMLElement): void {
    // segment buttons, and the native select on narrow screens (the style sheet shows one of them)
    el.innerHTML = `<span class="seg" role="group" aria-label="${t('Terrain tool')}" id="terrain-mode">${MODES.map(([k, l]) => `<button type="button" data-mode="${k}"${k === 'profile' ? ` title="${l}"` : ''}>${k === 'profile' ? t('Profile') : l}</button>`).join('')}</span>
      <label class="native-option">${t('make')} <select id="terrain-kind">${MODES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <span id="sculpt-options" hidden></span>
      <label id="terrain-h-l">${t('height')} <input type="number" id="terrain-h" step="0.05" style="width:5em" aria-label="${t('Height above the garden\'s level')}"> m</label>
      <button type="button" id="terrain-profile-line" hidden>${t('Along the selected line')}</button>
      <label id="terrain-ring-l"><input type="checkbox" id="terrain-ring"> ${t('ring')}</label>`;
    const h = el.querySelector<HTMLInputElement>('#terrain-h')!, ring = el.querySelector<HTMLInputElement>('#terrain-ring')!;
    const kind = el.querySelector<HTMLSelectElement>('#terrain-kind')!;
    const sync = () => {
      for (const b of el.querySelectorAll<HTMLButtonElement>('#terrain-mode button')) { b.classList.toggle('on', b.dataset.mode === this.mode); b.setAttribute('aria-pressed', String(b.dataset.mode === this.mode)); }
      kind.value = this.mode;
      el.querySelector<HTMLElement>('#terrain-ring-l')!.hidden = this.mode !== 'line';
      // #771: a pad's height is empty, "ground", until one is typed: the pad levels the ground at its height there now
      const ground = this.mode === 'pad' && this.padGround;
      h.placeholder = this.mode === 'pad' ? t('ground') : '';
      h.title = this.mode === 'pad' ? t('Empty: the pad levels the ground at its height there now (the mean over its outline). Type a height to use that instead.') : '';
      h.value = ground ? '' : String(this.height);
      el.querySelector<HTMLElement>('#terrain-h-l')!.hidden = this.mode === 'sculpt' || this.mode === 'profile';
      this.offerLine();
      el.querySelector<HTMLElement>('#sculpt-options')!.hidden = this.mode !== 'sculpt';
      const hint = document.getElementById('hint');
      if (hint) { hint.textContent = this.hint + ' ' + t('Space-drag pans.'); hint.title = hint.textContent; }
    };
    const choose = (m: TerrainMode) => { this.mode = m; this.placed = null; if (this.pts.length) this.drop(); this.sculpt.leave(); this.showSnap(null); sync(); this.preview(); };
    this.sculpt.options(el.querySelector<HTMLElement>('#sculpt-options')!);
    el.querySelector<HTMLButtonElement>('#terrain-profile-line')!.onclick = () => { const l = this.lineSelected(); if (l) { this.drop(); groundProfile(this.ed).open(l); } };
    h.value = String(this.height);
    ring.checked = this.ring;
    for (const b of el.querySelectorAll<HTMLButtonElement>('#terrain-mode button')) b.onclick = () => choose(b.dataset.mode as TerrainMode);
    kind.onchange = () => choose(kind.value as TerrainMode);
    ring.onchange = () => { this.ring = ring.checked; this.preview(); };
    h.onchange = () => {
      const v = parseFloat(h.value.replace(',', '.'));
      if (this.mode === 'pad' && !h.value.trim()) { this.padGround = true; this.preview(); return; }    // emptied: at the ground again
      if (!Number.isFinite(v)) { h.value = this.mode === 'pad' && this.padGround ? '' : String(this.height); return; }
      this.height = r3(v);
      if (this.mode === 'pad') this.padGround = false;
      // "click to place, then type the height": the point just placed takes it
      if (this.mode === 'point' && this.placed && this.ed.selection?.src === this.placed) this.run({ op: 'terrain.point.set', point: this.placed, h: this.height });
      this.preview();
    };
    h.onkeydown = (e) => { if (e.key === 'Enter') { h.dispatchEvent(new Event('change')); h.blur(); } };
    sync();
  }

  private lineSelected(): P[] | null {
    const house = houseNow(this.ed);
    return house ? selectedLine(house, this.ed.selection?.path) : null;
  }

  /** "Along the selected line" shows while a contour line, pad or path is selected. */
  private offerLine(): void {
    const b = document.getElementById('terrain-profile-line');
    if (b) b.hidden = this.mode !== 'profile' || !this.lineSelected();
  }

  activate(): void { super.activate(); this.live = true; this.handles(); }

  deactivate(): void {
    this.live = false;
    this.pts = [];
    this.grab = null;
    this.cursor = null;
    this.placed = null;
    this.sculpt.leave();
    super.deactivate();
  }

  /** A brush stroke's end: one command, one undo step. */
  private stroked(c: EditCommand | null): void {
    const changes = c && this.commit([c]);
    if (changes && !changes[0]?.nodes) this.ov.note(t('Nothing to change here: the ground under the brush is held by a control, or is already so.'), 'info', 3000);
    this.sculpt.draw();
  }

  /** A stroke may end where it began. */
  get sketching(): boolean { return !!this.sculpt.stroke; }

  cancel(): void {
    if (this.sculpt.stroke) this.sculpt.cancel();
    this.grab = null;
    this.ov.clear('terrain-grab');
    this.handles();
  }

  // ---- where things are ---------------------------------------------------------------------------

  /** The ground's height at p (absolute): on the solved terrain in 3D, the site plane in the plan. */
  private z(p: P): number {
    const site = this.ed.house?.site;
    if (this.vp.mode === 'plan' || !site) return this.fz;
    const g = solveTerrain(site);
    return g ? groundAt(g, p[0], p[1]) : this.fz;
  }

  protected at3(p: P, dz = 0.02): [number, number, number] { return [p[0], p[1], this.z(p) + dz]; }

  /** The selected control, as a hit (kind and index). */
  private selected(): { kind: 'point' | 'line'; i: number } | null {
    const s = this.ed.selection;
    if (!s || !isTerrainPath(s.path)) return null;
    return { kind: s.path[2] === 'points' ? 'point' : 'line', i: Number(s.path[3]) };
  }

  /** The handles of every control (the selected one in the accent colour), and the selected line's outline.
   *  Until the plan draws the terrain itself (plan-terrain.ts, #153), every line's outline shows here. */
  private handles(): void {
    const t = this.terrain;
    if (!t || !this.live) { this.ov.clear('terrain-handles'); return; }
    const g = new THREE.Group(), size = Math.max(0.05, this.tol(5)), sel = this.selected();
    const planDraws = this.vp.mode === 'plan' && !!document.querySelector('[data-terrain-line], [data-terrain-point]');
    t.points.forEach((q, i) => g.add(marker(this.at3(q.at, 0.1), sel?.kind === 'point' && sel.i === i ? ACCENT : MUTED, size * 1.3)));
    t.lines.forEach((l, i) => {
      const on = sel?.kind === 'line' && sel.i === i;
      if (on || !planDraws) g.add(polyline(l.points.map((q) => this.at3(q, 0.06)), on ? ACCENT : MUTED, l.closed));
      for (const q of l.points) g.add(marker(this.at3(q, 0.1), on ? ACCENT : MUTED, size));
    });
    this.ov.set('terrain-handles', g);
  }

  private hitAt(ev: PointerEvent | MouseEvent, segments: boolean, px = 10): TerrainHit | null {
    const raw = this.vp.floorPoint(ev);
    return raw ? terrainPick(this.terrain, raw, this.tol(px), segments) : null;
  }

  /** The pointer on the ground: a control's point, a feature's point, the plot's or the house's corner, else the
   *  grid (Alt: free). `skip` leaves out the point being dragged. */
  private point(ev: PointerEvent | MouseEvent, skip?: P): P | null {
    const raw = this.vp.floorPoint(ev);
    if (!raw) return null;
    if (ev.altKey) return [r3(raw[0]), r3(raw[1])];
    const site = this.snapSite, t = this.terrain;
    const cands: P[] = [];
    for (const q of t?.points ?? []) cands.push(q.at);
    for (const l of t?.lines ?? []) cands.push(...l.points);
    for (const f of site?.features ?? []) for (const q of f.points) cands.push([q[0], q[1]]);
    for (const r of site ? [site.plot, site.footprint] : []) cands.push([r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]);
    cands.push(...this.pts);
    let best: P | null = null, bd = this.tol();
    for (const q of cands) { if (skip && dist(q, skip) < 1e-9) continue; const d = dist(raw, q); if (d < bd) { bd = d; best = [q[0], q[1]]; } }
    return best ?? snapGrid(raw, this.ed.gridStep);
  }

  /** Shift: straight from the last point; a pad's or ring's last corner square with its first point too (#849). */
  private next(ev: PointerEvent): P | null {
    const n = this.pts.length;
    return this.straight(this.point(ev), ev, { a: this.pts[n - 1] ?? null, b: this.closed && n > 2 ? this.pts[0]! : null, beyondA: this.pts[n - 2], beyondB: this.pts[1] }, true);
  }

  // ---- drawing -----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    if (this.mode === 'sculpt') return this.sculpt.hover(ev);
    this.ov.track(ev);
    const p = this.next(ev);
    this.cursor = p;
    this.showSnap(p ? { p, kind: 'none' } : null);
    this.preview();
  }

  private preview(): void {
    if (!this.pts.length) { this.ov.clear('terrain-draft'); this.ov.tag('terrain-len', null); return; }
    const pts = this.cursor && !this.grab ? [...this.pts, this.cursor] : this.pts;
    this.ov.set('terrain-draft', polyline(pts.map((p) => this.at3(p, 0.06)), DRAW, this.closed && pts.length > 2));
    const last = pts[pts.length - 1];
    this.ov.tag('terrain-len', this.mode === 'profile' ? showLength(dist(this.pts[0]!, last)) : fmtH(this.height), this.at3(last, 0.06), 'dim');
  }

  down(ev: PointerEvent): boolean {
    if (this.mode === 'sculpt') return this.sculpt.down(ev);
    if (this.mode === 'profile' || this.pts.length || ev.altKey) return false;
    const hit = this.hitAt(ev, false);
    if (!hit || hit.kind === 'segment') return false;
    const t = this.terrain!;
    const from: P = hit.kind === 'point' ? t.points[hit.i].at : t.lines[hit.i].points[hit.vertex];
    this.grab = { hit, from, to: from };
    return true;
  }

  drag(ev: PointerEvent): void {
    if (this.mode === 'sculpt') return this.sculpt.drag(ev);
    const g = this.grab, t = this.terrain;
    if (!g || !t) return;
    // a line's point: the segments beside it straight; a spot height has none, so it stays level with where it was
    const l0 = g.hit.kind === 'point' ? null : t.lines[g.hit.i];
    const p = this.straight(this.point(ev, g.from), ev, l0 ? neighboursOf(l0.points, (g.hit as { vertex: number }).vertex, l0.closed) : { a: g.from, b: null });
    if (!p) return;
    g.to = p;
    this.ov.track(ev);
    this.showSnap({ p, kind: 'none' });
    if (g.hit.kind === 'point') this.ov.set('terrain-grab', marker(this.at3(p, 0.12), ACCENT, Math.max(0.06, this.tol(7))));
    else {
      const l = t.lines[g.hit.i], v = g.hit.vertex;
      this.ov.set('terrain-grab', polyline(l.points.map((q, k) => this.at3(k === v ? p : q, 0.08)), ACCENT, l.closed));
    }
    this.ed.live([this.dragCommand(g, t)]);
  }

  private dragCommand(g: NonNullable<TerrainTool['grab']>, t: NonNullable<TerrainTool['terrain']>): EditCommand {
    const src = hitSrc(g.hit);
    if (g.hit.kind === 'point') return { op: 'terrain.point.set', point: src, at: [g.to[0], g.to[1]] };
    const v = g.hit.vertex;
    return { op: 'terrain.line.set', line: src, points: t.lines[g.hit.i].points.map((q, k) => k === v ? [g.to[0], g.to[1]] : [q[0], q[1]]) };
  }

  up(ev: PointerEvent, moved: boolean): void {
    if (this.mode === 'sculpt') {
      return this.stroked(this.sculpt.end(ev));
    }
    const g = this.grab, t = this.terrain;
    this.grab = null;
    this.ov.clear('terrain-grab');
    if (!g || !t) return this.handles();
    if (!moved || dist(g.to, g.from) < 1e-6) {           // a tap on a handle selects its control
      if (!moved) this.selectSrc(hitSrc(g.hit));
      return this.handles();
    }
    const src = hitSrc(g.hit);
    this.run(this.dragCommand(g, t));
    this.selectSrc(src);
  }

  click(ev: PointerEvent): void {
    if (this.mode === 'sculpt') return;
    if (ev.altKey && !this.pts.length && this.mode !== 'profile') return this.altClick(ev);
    const p = this.next(ev);
    if (!p) return;
    if (this.mode === 'point') return this.addPoint(p);
    if (this.pts.length && dist(this.pts[this.pts.length - 1], p) < 1e-4) return;
    // a click on the first point closes a ring or a pad
    if (this.closed && this.pts.length >= 3 && dist(this.pts[0], p) < 1e-4) return this.finish();
    if (this.mode === 'profile' && this.pts.length) {
      const line = [this.pts[0]!, p];
      this.drop();
      return groundProfile(this.ed).open(line);
    }
    this.pts.push(p);
    this.preview();
  }

  dblclick(): void { if (this.mode !== 'sculpt' && this.mode !== 'profile') this.finish(); }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.pts.length && this.mode !== 'profile') { this.finish(); return true; }
    if (e.key === 'Escape' && (this.pts.length || this.grab)) { this.drop(); return true; }
    if (e.key === 'Backspace' && this.pts.length) { this.pts.pop(); this.preview(); return true; }
    return false;
  }

  private drop(): void { this.pts = []; this.grab = null; this.ov.clear('terrain-draft'); this.ov.clear('terrain-grab'); this.ov.tag('terrain-len', null); this.handles(); }

  private addPoint(p: P): void {
    const n = this.terrain?.points.length ?? 0;
    if (!this.run({ op: 'terrain.point.add', at: [p[0], p[1]], h: this.height })) return;
    const src = `site.terrain.points[${n}]`;
    this.selectSrc(src);
    this.placed = src;
    // then type the height: the field in the tool bar, its text selected
    const h = document.querySelector<HTMLInputElement>('#terrain-h');
    if (h) { h.focus(); h.select(); }
  }

  /** The draft as a contour line or a pad: one command, one undo step. */
  private finish(): void {
    if (this.pts.length < this.minPoints) {
      if (this.pts.length) this.ov.note(t(this.mode === 'pad' ? msg('A pad needs at least {n} points.') : this.ring ? msg('A ring needs at least {n} points.') : msg('A contour line needs at least {n} points.'), { n: this.minPoints }), 'warning', 3000);
      return;
    }
    const n = this.terrain?.lines.length ?? 0;
    const c: Record<string, unknown> = { op: 'terrain.line.add', points: this.pts.map((p) => [p[0], p[1]]), h: this.height };
    if (this.closed) c.closed = true;
    if (this.mode === 'pad') c.flat = true;
    if (this.mode === 'pad' && this.padGround) { c.op = 'terrain.level'; delete c.h; delete c.closed; delete c.flat; }   // #771: at the ground's height there
    if (!this.run(c as EditCommand)) return;
    this.drop();
    this.selectSrc(`site.terrain.lines[${n}]`);
  }

  /** Alt-click: a line's vertex is removed, a point on a line's segment is added. */
  private altClick(ev: PointerEvent): void {
    const hit = this.hitAt(ev, true, 12), ground = this.terrain;
    if (!hit || !ground) return this.ov.note(t('Alt-click a vertex of a contour line to remove it, or the line to add one.'), 'info', 3000);
    if (hit.kind === 'point') return this.ov.note(t('A spot height has no vertices; select it and press Delete to remove it.'), 'info', 3000);
    const l = ground.lines[hit.i], src = hitSrc(hit);
    if (hit.kind === 'line') {
      const min = l.closed ? 3 : 2;
      if (l.points.length <= min) return this.ov.note(t(l.closed ? msg('A closed line keeps at least {n} points. Delete the line instead.') : msg('A contour line keeps at least {n} points. Delete the line instead.'), { n: min }), 'warning', 3000);
      if (this.run({ op: 'terrain.line.set', line: src, points: l.points.filter((_, k) => k !== hit.vertex) })) this.selectSrc(src);
      return;
    }
    const g = this.point({ clientX: ev.clientX, clientY: ev.clientY, altKey: false } as PointerEvent);   // Alt is the click that adds it
    const p: P = g && dist(g, hit.foot) < this.tol(14) ? g : hit.foot;
    const pts: number[][] = l.points.map((q) => [q[0], q[1]]);
    pts.splice(hit.after + 1, 0, [p[0], p[1]]);
    if (this.run({ op: 'terrain.line.set', line: src, points: pts })) this.selectSrc(src);
  }

  private selectSrc(src: string): void {
    const s = this.ed.selectionFrom({ src });
    if (s) this.ed.select(s);
  }

  /** One command, one undo step: the same op `home-studio edit` runs. */
  private run(c: EditCommand): boolean { return this.commit([c]) !== null; }
}

const fmtH = (h: number) => `${h > 0 ? '+' : ''}${showLength((Math.round(h * 100) / 100))}`;

const made = new WeakMap<Editor, TerrainTool>();
export function makeTerrainTool(ed: Editor): Record<string, Tool> { const tool = new TerrainTool(ed); made.set(ed, tool); return { terrain: tool }; }

/** #771 "Level an area": the Terrain tool, drawing a pad at the ground's height (the Site level must be shown). */
export function levelArea(ed: Editor): void {
  const tool = made.get(ed);
  if (!tool) return;
  tool.padGround = true;
  document.querySelector<HTMLButtonElement>('#tools [data-tool=terrain]')?.click();
  document.querySelector<HTMLButtonElement>('#terrain-mode [data-mode=pad]')?.click();
}
