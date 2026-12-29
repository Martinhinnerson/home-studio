// The wall tool (W02, W05, G07): draw connected segments with snapping or typed lengths, drag an end
// (wall.move-end) or a whole wall (wall.move). Previews come from a dry run of the same command:
// the walls a segment joins and its warnings, the walls and openings that follow a move, and the
// command's error when it would be refused.
import { displayUnits, pairText, showArea, showLength } from '../core/display-units.ts';
import type { EditCommand } from './commands.ts';
import { floorSetting, floorWalls } from './edits.ts';
import { bulgeThrough, WALL_THICKNESS } from '../core/edit-ops.ts';
import { arcOf } from '../geom/arc.ts';
import type { Floor, WallArc } from '../core/spec.ts';
import { DRAW, ACCENT, polyline, prismEdges } from './overlay.ts';
import { dist, endToCentre, r3, snapAxis, wallAt, wallFrame, wallLength, wallShape, type P, type WallLine } from './snap.ts';
import { optionBar } from './option-bar.ts';
import { guideLayer } from './guide-layer.ts';
import { axisOnGuide, wallOnGuide } from './guides.ts';
import { Tool, type ToolSnap } from './tool-base.ts';
import { drawnWallPlan } from './room-choices.ts';
import { roomsFollow } from './room-ask.ts';
import { dryRun } from './tool-dry.ts';
import { FollowPreview, followersOf } from './follow-preview.ts';
import { FloatInput } from './tool-input.ts';
import { floorArea, parseDraft, roomChanges, segmentProblem, type Draft } from './tool-logic.ts';
import { ERROR, OK, WARN } from './tool-overlay.ts';
import * as THREE from 'three';
import { t, tn } from './i18n.ts';
import { railingMode } from './tool-switch.ts';
import { LOW_WALL, wallPick } from './wall-pick.ts';

type Grab =
  | { kind: 'end'; src: string; end: 'from' | 'to'; to: P; detach: boolean }
  | { kind: 'wall'; src: string; start: P; by: P; detach: boolean }
  | { kind: 'bend'; src: string; start: P; was: number; bulge: number; detach: boolean };

/** A new line for a wall, with the curve it keeps (its bulge). */
const lineAt = (w: WallLine, from: P, to: P, bulge = w.arc?.bulge ?? 0): WallLine => {
  const { arc: _a, ...rest } = w;
  return { ...rest, from, to, ...(Math.abs(bulge) > 1e-6 && dist(from, to) > 1e-6 ? { arc: arcOf(from, to, bulge) } : {}) };
};

/** Nothing would change. */
const unmoved = (g: Grab, w: WallLine): boolean => (g.kind === 'end' ? dist(g.to, w[g.end]) < 1e-6 : g.kind === 'bend' ? Math.abs(g.bulge - g.was) < 1e-6 : Math.hypot(g.by[0], g.by[1]) < 1e-6);
/** A curved wall's length and radius beside it. */
const curveText = (arc: WallArc): string => t('{length} · radius {radius}', { length: showLength(arc.length), radius: showLength(arc.radius) });

/** What to tell about drawn walls: the graph's warnings and the joints where a wall stayed whole. */
const wallNotes = (changes: Record<string, any>[]): string[] => changes.flatMap((c) => [...c.warnings ?? [], ...(c.skipped ?? []).map((s: { wall: string; why: string }) => t('{wall} stays whole: {why}', { wall: s.wall, why: s.why }))]);

export class WallTool extends Tool {
  get guidance() {
    const n = this.chain.length;
    if (this.curveEnd) return { step: t('Click a point the curve goes through.'), finish: false, cancel: true };
    return { step: !n ? t('Choose a wall start.') : n === 1 ? t('Pick an end or type a length.') : t('Continue or finish. Drawn walls stay.'),
      finish: n > 1, cancel: n > 0 };
  }
  readonly name = 'walls';
  readonly hint = t('Click points to draw walls, or type a length (3.5, 3.5 < 90, x 2 y 1) and Enter. Enter, Esc or double-click ends. Drag a wall end or a wall to move it and the rooms on it (press Alt first: on its own). While drawing or dragging, Shift: straight lines, Alt: no snapping.');
  /** The chain being drawn: its points so far. */
  chain: P[] = [];
  private grab: Grab | null = null;
  /** Where the wall being dragged would be, from and to. */
  preview: [P, P] | null = null;
  /** ... and its bulge there (0: straight). */
  previewBulge = 0;
  private outer = false;
  /** Solid-block mode (#87): two clicks, opposite corners, make a block.add rect instead of walls. */
  private block = false;
  /** ... or a chimney that goes on up through the floors and the roof (#859): chimney.add from the same two clicks. */
  private chimney = false;
  /** ... and how high it is made, metres ('': as high as the ceiling; #888). */
  private blockHeight = String(LOW_WALL);
  /** Draw mode (#198): Chain (click points), Rectangle (two corners, four walls) or Curve (#543: start, end and a
   *  point the wall goes through; the next one starts at the end). */
  private drawMode: 'chain' | 'rect' | 'curve' = 'chain';
  /** Curve: the end chosen, while the point it goes through is being picked. */
  private curveEnd: P | null = null;
  private thickness = '';
  private cursor: P | null = null;
  private typed: Draft | null = null;
  private lastEv: PointerEvent | null = null;
  private input: FloatInput | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  readonly follows = new FollowPreview(this.ed, 'follow-wall', true);

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    railingMode(bar, 'walls', 'walls');      // #762: railings are a mode of Walls at a floor
    if (wallPick.want) { this.block = true; wallPick.want = null; }      // asked for in Search (#888)
    const type = this.block ? 'block' : this.outer ? 'outer' : 'inner';
    bar.chips({ id: 'wall-types', label: t('Wall type'), value: type, native: { id: 'wall-type', label: 'type' },
      options: [{ value: 'inner', label: t('Inner') }, { value: 'outer', label: t('Outer') },
        { value: 'block', label: t('Low / block'), title: t('Two clicks, opposite corners: a low wall, or a solid block (a chimney or closet core), as high as you choose') }],
      onPick: (v) => { this.outer = v === 'outer'; this.block = v === 'block'; this.chimney &&= this.block; sync(); this.finish(); } });
    // in the place of the ways to draw a wall: the bar gets no higher over the drawing
    const blocks = bar.chips({ id: 'block-kinds', label: t('Solid block'), value: this.chimney ? 'chimney' : 'floor',
      options: [{ value: 'floor', label: t('This floor'), title: t('Two clicks, opposite corners: a low wall, or a solid block (a chimney or closet core), as high as you choose') },
        { value: 'chimney', label: t('Chimney'), title: t('Two clicks, opposite corners: a chimney from this floor up through the floors above and the roof') }],
      onPick: (v) => { this.chimney = v === 'chimney'; sync(); this.finish(); } });
    const modes = bar.chips({ id: 'wall-modes', label: t('Draw'), value: this.drawMode,
      options: [{ value: 'chain', label: t('Chain'), title: t('Click points; walls join end to end') }, { value: 'rect', label: t('Rectangle'), title: t('Two clicks, opposite corners: four walls') }, { value: 'curve', label: t('Curve'), title: t('Three clicks: start, end and a point the curved wall goes through') }],
      onPick: (v) => { this.drawMode = v as 'chain' | 'rect' | 'curve'; this.finish(); } });
    const presets = bar.chips({ id: 'wall-presets', label: t('Thickness'), value: this.thickness,
      options: [{ value: '', label: t('Auto'), title: t('The floor\'s wall thickness') }, ...['0.08', '0.12', '0.2', '0.3'].map((v) => ({ value: v, label: showLength(+v, (m) => `${Math.round(m * 100)} cm`) }))],
      onPick: (v) => { this.thickness = v; custom.set(v); } });
    const custom = bar.number({ id: 'wall-t', label: t('custom'), unit: 'm', step: 0.01, min: WALL_THICKNESS.min, max: WALL_THICKNESS.max, value: this.thickness,
      onInput: (v) => { this.thickness = v; presets.set(v); } });
    // a block is asked for its height instead (#888)
    const heights = bar.chips({ id: 'block-heights', label: t('Height'), value: this.blockHeight,
      options: [{ value: String(LOW_WALL), label: showLength(LOW_WALL) }, { value: '', label: t('Full height'), title: t('Up to the ceiling') }],
      onPick: (v) => { this.blockHeight = v; tall.set(v); } });
    const tall = bar.number({ id: 'block-h', label: t('Height'), unit: 'm', step: 0.05, min: 0.05, max: 10, value: this.blockHeight,
      onInput: (v) => { this.blockHeight = v; heights.set(v); } });
    const sync = () => {
      modes.el.hidden = presets.el.hidden = custom.el.hidden = this.block;
      blocks.el.hidden = !this.block;
      heights.el.hidden = tall.el.hidden = !this.block || this.chimney;       // a chimney goes on through the roof
    };
    sync();
  }

  private get inp(): FloatInput {
    this.input ??= new FloatInput(this.vp.el, '3.5 · 3.5 < 90 · x 2 y 1', {
      input: (text) => this.typedChanged(text),
      enter: (text) => this.typedEnter(text),
      close: () => { this.typed = null; this.showPending(); },
    }, 'wall-input');
    return this.input;
  }

  activate(): void { super.activate(); }

  deactivate(): void {
    this.grab = null;
    this.preview = null;
    this.finish();
    super.deactivate();
  }

  cancel(): void {
    this.grab = null;
    this.follows.clear();
    this.preview = null;
    clearTimeout(this.timer);
    this.ov.clear('move');
    this.ov.note(null);
    this.ed.overlay.set('tool-snap', null);
    this.ov.tag('snap', null);
    guideLayer(this.ed).highlight([]);
    this.ed.overlay.set('tool-line', null);
    this.ed.overlay.label('tool-len', null);
  }

  /** Drop the pending segment; the walls drawn stay. */
  private finish(): void {
    this.chain = [];
    this.curveEnd = null;
    this.typed = null;
    clearTimeout(this.timer);
    this.input?.close();
    this.ov.clear('wall');
    this.ov.clearNote();
  }

  private get defaultThickness(): number {
    const t = parseFloat(this.thickness);
    if (t > 0) return t;
    return floorSetting(this.ed.raw, this.vp.floor, this.outer ? 'outer_wall' : 'wall', this.outer ? 0.3 : 0.12);
  }

  /** The ranked snap (anchored at the chain's last point, for perpendicular feet); off the walls and
   *  rooms the segment keeps to the axes. */
  private point(ev: PointerEvent | MouseEvent, exclude?: string): ToolSnap | null {
    const s = this.snap(ev, exclude, this.chain[this.chain.length - 1]);
    if (s && this.chain.length && !ev.altKey && (s.kind === 'grid' || s.kind === 'none')) {
      const a = this.chain[this.chain.length - 1];
      const q = snapAxis(a, s.p);
      if (q !== s.p) return { p: [r3(q[0]), r3(q[1])], kind: 'axis' };
    }
    if (ev.shiftKey && this.chain.length) return this.lock(s, ev, this.chain[this.chain.length - 1], this.chain[this.chain.length - 2]);
    return s && this.chain.length ? this.levelOnGuide(s, this.chain[this.chain.length - 1]) : s;
  }

  protected get guidesToCentre(): boolean { return true; }

  /** On a guide, a nearly level or upright segment from `a` goes to the exact crossing with that axis (#211). */
  private levelOnGuide(s: ToolSnap, a: P): ToolSnap {
    const g = s.cand?.kind === 'guide' ? guideLayer(this.ed).shown().find((x) => x.id === s.cand!.target) : undefined;
    const q = g && axisOnGuide(a, s.p, g);
    if (!g || !q) return s;
    return { p: [r3(q[0]), r3(q[1])], kind: 'end', cand: { ...s.cand!, kind: 'guide-intersection', target: `${g.id}|axis`, detail: 'axis', point: q } };
  }

  // ---- drawing ----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    this.ov.track(ev);
    const s = this.point(ev);
    this.showSnap(s);
    this.cursor = s?.p ?? null;
    if (this.input?.isOpen) {
      this.input.moveTo(ev);
      if (this.input.value.trim()) this.typedChanged(this.input.value);
      return;
    }
    if (!this.chain.length) {
      if (this.ov.noteKind === 'info' || this.ov.noteKind === 'warning') this.ov.note(null);
      return;
    }
    this.showPending();
  }

  /** The pending segment: from the chain's last point to the typed point, else the pointer. */
  private pending(): [P, P] | null {
    if (!this.chain.length) return null;
    const a = this.chain[this.chain.length - 1];
    if (this.curveEnd) return [a, this.curveEnd];
    const b = this.typed?.ok ? this.typed.p : this.cursor;
    return b ? this.joined(a, b, !this.typed?.ok) : null;
  }

  /** Ends drawn onto the face of a wall they meet at an angle go to its centre line, so they join (#46).
   *  A typed end stays where it was typed. */
  private joined(a: P, b: P, moveB = true): [P, P] {
    const walls = this.walls;
    const a2 = this.chain.length === 1 ? endToCentre(a, b, walls) : a;
    const b2 = moveB ? endToCentre(b, a2, walls) : b;
    return a2 === a && b2 === b ? [a, b] : [a2, b2];
  }

  private blockRect(): [number, number, number, number] | null {
    const a = this.chain[0], b = this.cursor;
    if (!a || !b) return null;
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  }

  private showPending(): void {
    clearTimeout(this.timer);
    if (this.block || this.drawMode === 'rect') {       // the rectangle being drawn
      const r = this.blockRect();
      if (!r) { this.ov.clear('wall'); return; }
      const bad = r[2] - r[0] < 0.05 || r[3] - r[1] < 0.05;
      this.ov.set('wall-line', prismEdges([[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], this.fz, this.fz + 0.05, bad ? ERROR : DRAW));
      this.ov.tag('wall-len', `${pairText(r[2] - r[0], r[3] - r[1])}${this.chimney ? t(' · chimney') : this.block ? (parseFloat(this.blockHeight) > 0 ? t(' · {height} high', { height: showLength(parseFloat(this.blockHeight)) }) : t(' · solid block')) : t(' · four walls')}`, this.at3([(r[0] + r[2]) / 2, (r[1] + r[3]) / 2]), 'dim');
      return;
    }
    const seg = this.pending();
    if (!seg) { this.ov.clear('wall'); return; }
    const [a, b] = seg;
    const thick = this.defaultThickness;
    const bulge = this.curveEnd && this.cursor ? bulgeThrough(a, b, this.cursor) : 0;
    const problem = bulge ? null : segmentProblem(a, b, this.allWalls);
    const typed = !!this.typed?.ok && !this.curveEnd, line = lineAt({ src: '', index: -1, from: a, to: b, thickness: thick, outer: false }, a, b, bulge);
    this.ov.set('wall-line', prismEdges(wallShape(line), this.fz, this.fz + 0.05, problem ? ERROR : typed ? ACCENT : DRAW));
    const L = wallLength(line), deg = ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 360) % 360;
    this.ov.tag('wall-len', line.arc ? curveText(line.arc) : `${showLength(L)} · ${deg.toFixed(0)}°${typed ? t(' (typed)') : ''}`, this.at3(wallFrame(line, L / 2).p), 'dim');
    if (problem) {
      this.ov.clear('wall-join');
      this.ov.note(problem, 'error');
      return;
    }
    // Which walls it joins, and the wall graph's warnings, from a dry run of wall.add.
    this.timer = setTimeout(() => {
      const now = this.pending();
      if (!now || dist(now[0], a) > 1e-9 || dist(now[1], b) > 1e-9) return;
      const r = dryRun(this.ed.doc!, [this.addCmd(a, b, bulge)]);
      if (!r.ok) {
        this.ov.clear('wall-join');
        this.ov.set('wall-line', prismEdges(wallShape(line), this.fz, this.fz + 0.05, ERROR));
        this.ov.note(r.message, 'error');
        return;
      }
      const c = r.changes[0];
      const joins: string[] = c.joins ?? [];
      const g = new THREE.Group();
      for (const w of this.allWalls) if (joins.includes(w.src)) g.add(prismEdges(wallShape(w, w.thickness + 0.04), this.fz, this.fz + 0.08, OK));
      this.ov.set('wall-joins', joins.length ? g : null);
      this.ov.tag('wall-join-tag', joins.length ? t('joins {list}', { list: joins.map((s) => s.replace(/^.*\./, '')).join(', ') }) : null, this.at3(b, 0.1), 'ok');
      const warnings = wallNotes([c]);
      this.ov.note(warnings.length ? warnings.join('; ') : null, 'warning');
    }, 30);
  }

  private addCmd(a: P, b: P, bulge = 0): EditCommand {
    const cmd: EditCommand = { op: 'wall.add', floor: this.floorId, from: a, to: b, split: true };     // walls split where it meets them (#363)
    const t = parseFloat(this.thickness);
    if (t > 0) cmd.thickness = t;
    if (this.outer) cmd.outer = true;
    if (bulge) cmd.bulge = bulge;
    return cmd;
  }

  /** Commit the segment a-b; the chain goes on from b (or ends when b closes it). */
  private addSegment(a0: P, b0: P, typed = false, bulge = 0): boolean {
    const [a, b] = this.joined(a0, b0, !typed);
    if (this.chain.length === 1) this.chain[0] = a;
    const problem = bulge ? null : segmentProblem(a, b, this.allWalls);
    if (problem) { this.refused(problem); return false; }
    const changes = this.commit([this.addCmd(a, b, bulge)]);
    if (!changes) return false;
    const c = changes[0];
    const sel = this.ed.selectionFrom({ src: c.id });
    if (sel) this.ed.select(sel);
    roomsFollow(this.ed, drawnWallPlan(this.ed.doc!, this.floorId, [...this.chain, b]));     // rooms follow, same undo step (#421)
    this.typed = null;
    if (dist(this.chain[0], b) < 0.02) { this.finish(); return true; }     // closed
    this.chain.push(b);
    const notes = wallNotes(changes);
    if (notes.length) this.ov.note(notes.join('; '), 'warning', 5000);
    this.showPending();
    return true;
  }

  click(ev: PointerEvent): void {
    const s = this.point(ev);
    if (!s) return;
    if (!this.chain.length) {
      this.chain = [s.p];
      return;
    }
    if (!this.block && this.drawMode === 'rect') {
      this.cursor = s.p;
      const r = this.blockRect();
      if (!r || r[2] - r[0] < 0.05 || r[3] - r[1] < 0.05) return this.finish();
      const [x0, y0, x1, y1] = r.map(r3), ring: P[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      const changes = this.commit(ring.map((a, i) => this.addCmd(a, ring[(i + 1) % 4])));
      this.finish();
      const notes = changes ? wallNotes(changes) : [];
      if (notes.length) this.ov.note(notes.join('; '), 'warning', 5000);
      const sel = changes ? this.ed.selectionFrom({ src: changes[0].id }) : null;
      if (sel) this.ed.select(sel);
      if (changes) roomsFollow(this.ed, drawnWallPlan(this.ed.doc!, this.floorId, ring, true));
      return;
    }
    if (this.block) {
      this.cursor = s.p;
      const r = this.blockRect();
      if (!r || r[2] - r[0] < 0.05 || r[3] - r[1] < 0.05) return this.finish();
      const changes = this.commit([this.chimney ? { op: 'chimney.add', floor: this.floorId, at: [r3((r[0] + r[2]) / 2), r3((r[1] + r[3]) / 2)], size: [r3(r[2] - r[0]), r3(r[3] - r[1])] } : { op: 'block.add', floor: this.floorId, rect: r.map(r3), ...(parseFloat(this.blockHeight) > 0 ? { height: parseFloat(this.blockHeight) } : {}) }]);
      this.finish();
      const sel = changes ? this.ed.selectionFrom({ src: changes[0].id }) : null;
      if (sel) this.ed.select(sel);
      return;
    }
    const a = this.chain[this.chain.length - 1];
    if (this.curveEnd) {
      const b = this.curveEnd, bulge = bulgeThrough(a, b, s.p);
      this.curveEnd = null;
      this.cursor = s.p;
      if (!this.addSegment(a, b, true, bulge)) this.curveEnd = b;        // refused: another point
      return;
    }
    if (dist(a, s.p) < 0.02) return this.finish();
    if (this.drawMode === 'curve') {
      const [a1, b1] = this.joined(a, s.p);
      if (this.chain.length === 1) this.chain[0] = a1;
      this.curveEnd = b1;
      this.input?.close();
      return this.showPending();
    }
    this.addSegment(a, s.p);
  }

  dblclick(): void { this.finish(); }

  private typedChanged(text: string): void {
    const a = this.chain[this.chain.length - 1];
    if (!a) return;
    this.typed = text.trim() ? parseDraft(text, a, this.cursor) : null;
    this.input?.error(this.typed && !this.typed.ok ? this.typed.message : null);
    this.showPending();
  }

  private typedEnter(text: string): boolean {
    if (!text.trim()) { this.input?.close(); this.finish(); return false; }
    const a = this.chain[this.chain.length - 1];
    if (!a) return false;
    const d = parseDraft(text, a, this.cursor);
    if (!d.ok) { this.input?.error(d.message); return false; }
    const ok = this.addSegment(a, d.p, true);
    if (!ok) this.input?.error(this.ov.noteText ?? 'refused');
    return ok;
  }

  key(e: KeyboardEvent): boolean {
    if (!this.block && this.drawMode === 'chain' && this.chain.length && !e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9.,+\-<@xXyY]$/.test(e.key)) {
      this.inp.open(e.key, this.lastEv);
      return true;
    }
    if ((e.key === 'Escape' || e.key === 'Enter') && this.chain.length) {
      this.finish();
      return true;
    }
    return false;
  }

  // ---- resize and move (W05) --------------------------------------------------------------------

  down(ev: PointerEvent): boolean {
    this.ov.clearNote();     // a new gesture: the last refusal has been read
    if (this.chain.length || (this.vp.drafting && this.vp.hiddenLayers.has('walls'))) return false;
    const p = this.vp.floorPoint(ev);
    if (!p) return false;
    this.pressAlt = false;
    const tol = this.tol();
    for (const w of this.walls)
      for (const end of ['from', 'to'] as const)
        if (dist(p, w[end]) <= tol) {
          this.grab = { kind: 'end', src: w.src, end, to: w[end], detach: ev.altKey };
          this.pressAlt = ev.altKey;     // Alt at the press detaches; Alt pressed later turns snapping off
          return true;
        }
    const hit = wallAt(p, this.walls, tol * 0.5);
    if (hit) {
      this.grab = { kind: 'wall', src: hit.wall.src, start: p, by: [0, 0], detach: ev.altKey };
      this.pressAlt = ev.altKey;
      return true;
    }
    return false;
  }

  /** The same drag, taken on a handle of the selected wall (Select tool, #354). */
  beginHandle(w: WallLine, part: 'from' | 'to' | 'mid' | 'bend', ev: PointerEvent): boolean {
    this.ov.clearNote();
    const p = this.vp.floorPoint(ev);
    if (!p) return false;
    this.pressAlt = ev.altKey;
    const bulge = w.arc?.bulge ?? 0;
    this.grab = part === 'bend' ? { kind: 'bend', src: w.src, start: p, was: bulge, bulge, detach: false }
      : part === 'mid' ? { kind: 'wall', src: w.src, start: p, by: [0, 0], detach: ev.altKey }
      : { kind: 'end', src: w.src, end: part, to: w[part], detach: ev.altKey };
    return true;
  }

  private moveCmd(g: Grab): EditCommand {
    if (g.kind === 'bend') return { op: 'wall.set', wall: g.src, bulge: g.bulge || null };
    const detach = g.detach ? { detach: true } : {};
    return g.kind === 'end'
      ? { op: 'wall.move-end', wall: g.src, end: g.end, at: g.to, ...detach }
      : { op: 'wall.move', wall: g.src, by: g.by, ...detach };
  }

  drag(ev: PointerEvent): void {
    const g = this.grab;
    if (!g) return;
    this.ov.track(ev);
    const w0 = this.walls.find((w) => w.src === g.src);
    if (!w0) return;
    let f: P, to: P, onGuide: ReturnType<typeof wallOnGuide> = null;
    if (g.kind === 'end') {
      const s0 = this.snap(ev, g.src);
      if (!s0) return;
      const other = g.end === 'from' ? w0.to : w0.from, s = this.levelOnGuide(s0, other);
      g.to = ev.shiftKey ? this.lock(s, ev, other)!.p : this.unsnapped(ev) || (s.kind !== 'grid' && s.kind !== 'none') ? s.p : (snapAxis(other, s.p) as P);
      [f, to] = g.end === 'from' ? [g.to, w0.to] : [w0.from, g.to];
      this.showSnap(s);
    } else if (g.kind === 'bend') {
      const p = this.vp.floorPoint(ev);
      if (!p) return;
      const u = wallFrame({ from: w0.from, to: w0.to }, 0).u, step = this.ed.gridStep, reach = dist(w0.from, w0.to) / 2;
      let bulge = g.was + (p[1] - g.start[1]) * u[0] - (p[0] - g.start[0]) * u[1];      // off the straight line, + to the left
      if (!this.unsnapped(ev)) {
        const tol = this.tol() / 2;
        if (Math.abs(bulge) < tol) bulge = 0;                                            // straight
        else if (Math.abs(Math.abs(bulge) - reach) < tol) bulge = Math.sign(bulge) * reach;      // half a circle
        else if (step > 0) bulge = Math.round(bulge / step) * step;
      }
      g.bulge = r3(bulge);
      [f, to] = [w0.from, w0.to];
    } else {
      const p = this.vp.floorPoint(ev);
      if (!p) return;
      let d: P = [p[0] - g.start[0], p[1] - g.start[1]];
      if (!this.unsnapped(ev)) {
        // across the wall only, so the walls joined to it stay straight; in grid steps
        const L = dist(w0.from, w0.to) || 1;
        const nx = -(w0.to[1] - w0.from[1]) / L, ny = (w0.to[0] - w0.from[0]) / L;
        let k = d[0] * nx + d[1] * ny;
        // its centre line or a face on a construction guide (#376), else the grid
        onGuide = w0.arc ? null : wallOnGuide(w0, [nx, ny], k, guideLayer(this.ed).shown(), this.tolAt(p));
        if (onGuide) k = onGuide.k;
        else if (this.ed.gridStep > 0) k = Math.round(k / this.ed.gridStep) * this.ed.gridStep;
        d = [r3(nx * k), r3(ny * k)];
      }
      g.by = d;
      guideLayer(this.ed).highlight(onGuide ? [onGuide.id] : []);
      f = [w0.from[0] + d[0], w0.from[1] + d[1]];
      to = [w0.to[0] + d[0], w0.to[1] + d[1]];
    }
    this.preview = [f, to];
    const line = lineAt(w0, f, to, g.kind === 'bend' ? g.bulge : undefined);
    this.previewBulge = line.arc?.bulge ?? 0;
    this.ov.set('move-wall', prismEdges(wallShape(line), this.fz, this.fz + 0.05, DRAW));
    const label = g.kind === 'bend' ? line.arc ? curveText(line.arc) : t('straight') : g.kind === 'end' ? `${showLength(wallLength(line))}` : displayUnits() === 'm' ? t('moved {d} m', { d: Math.hypot(g.by[0], g.by[1]).toFixed(2) }) : t('moved {length}', { length: showLength(Math.hypot(g.by[0], g.by[1])) });
    this.ov.tag('move-len', label + (onGuide ? t(' · on a guide') : '') + (g.detach ? t(' · on its own') : ''), this.at3(wallFrame(line, wallLength(line) / 2).p), 'dim');
    clearTimeout(this.timer);
    const cmd = this.moveCmd(g);
    this.follows.show([cmd]);
    this.ed.live([cmd]);
    this.timer = setTimeout(() => { if (this.grab === g) this.previewMove(g, cmd, w0); }, 30);
  }

  /** The walls that follow and the openings that go along, or the command's error. */
  private previewMove(g: Grab, cmd: EditCommand, w0: WallLine): void {
    const zero = unmoved(g, w0);
    if (zero) { this.ov.clear('move-'); this.ov.note(null); return; }
    const r = dryRun(this.ed.doc!, [cmd]);
    const ruled = r.ok ? followersOf(this.ed.raw, [cmd], this.ed.doc!.free) : null;
    if (!r.ok || ruled?.refusal) {
      const message = r.ok ? ruled!.refusal! : r.message;
      const own = this.ov;
      own.set('move-follow', null);
      own.set('move-openings', null);
      own.clear('move-room');
      own.note(message, 'error');
      own.tag('move-state', 'refused', this.at3(g.kind === 'end' ? g.to : w0.from, 0.1), 'error');
      return;
    }
    const raw = r.doc.raw(), fi = this.vp.floor;
    for (const o of ruled?.openings ?? []) { const at = raw.floors[o.floor]?.walls?.[o.wall]?.openings?.[o.index]; if (at) at.offset = o.offset; }
    const moved: string[] = r.changes[0].moved ?? [];
    const after = floorWalls(raw, fi);
    const follow = new THREE.Group(), ops = new THREE.Group();
    const f = this.ed.house?.floors[fi];
    let nOps = 0;
    for (const w of after) {
      if (!moved.includes(w.src)) continue;
      if (w.src !== g.src) follow.add(prismEdges(wallShape(w, w.thickness + 0.02), this.fz, this.fz + 0.06, OK));
      const rw = raw.floors[fi].walls[w.index];
      for (const o of Array.isArray(rw) ? [] : rw?.openings ?? []) {
        const width = +(o.width ?? (o.type === 'door' ? 0.9 : 1.2)), off = +(o.offset ?? 0);
        const top = o.type === 'window' ? (o.head ?? f?.head ?? 2.1) : (f?.door_height ?? 2.1);
        ops.add(prismEdges(wallShape(w, w.thickness + 0.06, off, off + width), this.fz, this.fz + Math.min(top, 0.6), WARN));
        nOps++;
      }
    }
    this.ov.set('move-follow', follow.children.length ? follow : null);
    this.ov.set('move-openings', ops.children.length ? ops : null);
    const others = moved.filter((s) => s !== g.src).length;
    const nRooms = this.previewRooms(raw, this.ed.states.state(r.doc.house()).floors[fi], r.changes[0].rooms ?? []);
    if (g.kind === 'bend') { this.ov.tag('move-state', nRooms ? tn(nRooms, '{n} room follows', '{n} rooms follow') : null, this.at3(w0.from, 0.1), 'ok'); this.ov.clearNote(); return; }
    this.ov.tag('move-state', [others ? tn(others, '{n} joined wall follows', '{n} joined walls follow') : g.detach ? t('on its own') : t('nothing joined'), nOps ? tn(nOps, '{n} opening goes along', '{n} openings go along') : '', nRooms ? tn(nRooms, '{n} room follows', '{n} rooms follow') : ''].filter(Boolean).join(' · '),
      this.at3(g.kind === 'end' ? g.to : [(w0.from[0] + w0.to[0]) / 2 + g.by[0], (w0.from[1] + w0.to[1]) / 2 + g.by[1]], 0.1), 'ok');
    this.ov.clearNote();
  }

  /** The new outlines of the rooms that follow, each with its floor inside the walls (#712) before and after. */
  private previewRooms(raw: any, built: Floor, keys: string[]): number {
    const fi = this.vp.floor, rooms = roomChanges(this.ed.raw.floors[fi].rooms ?? [], raw.floors[fi].rooms ?? [], keys);
    const g = new THREE.Group();
    this.ov.clear('move-room');
    for (const r of rooms) {
      const from = floorArea(this.ed.stateHouse?.floors[fi], this.ed.raw.floors[fi].rooms ?? [], r.key) ?? r.from, to = floorArea(built, raw.floors[fi].rooms ?? [], r.key) ?? r.to;
      for (const ring of r.rings) g.add(polyline(ring.map((p) => this.at3(p, 0.03)), OK, true));
      this.ov.tag(`move-room-${r.key}`, displayUnits() === 'm' ? `${from.toFixed(2)} → ${to.toFixed(2)} m²` : `${showArea(from)} → ${showArea(to)}`, this.at3(r.at, 0.1), 'plain');
    }
    this.ov.set('move-rooms', rooms.length ? g : null);
    return rooms.length;
  }

  up(ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.preview = null;
    clearTimeout(this.timer);
    this.follows.clear();
    this.ov.clear('move');
    this.ov.tag('snap', null);
    this.ed.overlay.set('tool-snap', null);
    guideLayer(this.ed).highlight([]);
    if (!g) return;
    if (!moved) return this.click(ev);
    const w0 = this.walls.find((w) => w.src === g.src);
    const zero = !w0 || unmoved(g, w0);
    if (!zero) this.commit([this.moveCmd(g)]);
    const sel = this.ed.selectionFrom({ src: g.src });
    if (sel) this.ed.select(sel);
  }
}
