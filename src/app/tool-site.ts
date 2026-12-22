// The Site level's drawing tools (task #45; moved here from the old separate site editor): Paths and
// roads, Fences and hedges (line features) and Areas (polygon features). They run in the normal viewer,
// in the plan and in 3D, on the ground. Click points, Enter or double-click ends, Escape drops
// the draft. A new feature is selected, and while it is, its points show as handles: drag one to move
// it, Alt-click a handle to remove it, Alt-click a segment to add a point, or pick "Add gate" and click a
// segment of a fence, hedge or wall. Every change is one step of undo, through editor.edit(); the file's
// own validation (doc.house()) refuses a bad shape and the draft stays. Every change is a command
// (feature.add, feature.set, gate.add: src/core/ops/garden.ts) through applyCommands, as in `home-studio edit`.

import { applyCommands, type EditCommand } from './commands.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { FEATURE_TYPES } from '../core/site-features.ts';
import { freehandOutline, selfCrossing } from '../geom/freehand.ts';
import { uidKey, uids } from '../core/normalize.ts';
import type { Editor } from './editor.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { dist, project, r3, snapGrid, type P } from './snap.ts';
import { optionBar } from './option-bar.ts';
import { Tool } from './tool-base.ts';
import * as THREE from 'three';

export type SiteKind = 'paths' | 'fences' | 'areas';

const KINDS: Record<SiteKind, { types: string[]; hint: string }> = {
  paths: { types: ['path', 'road', 'driveway', 'kerb', 'edging'],
    hint: 'Click points to draw a path or road; Enter or double-click ends, Esc drops it. Select a feature (V) to drag its points with this tool; Alt-click a point removes it, Alt-click a segment adds one. Shift: no snapping.' },
  fences: { types: ['fence', 'hedge', 'wall', 'rail'],
    hint: 'Click points to draw a fence, hedge or garden wall; Enter or double-click ends. Pick Add gate, then click a segment of the selected line to add a gate. Alt-click a point removes it, Alt-click a segment adds one. Shift: no snapping.' },
  areas: { types: ['lawn', 'paving', 'deck', 'bed', 'water', 'terrace', 'pool'],
    hint: 'Click corners to draw a lawn, paving, deck, bed, pond, terrace or pool; Enter or double-click closes it, Esc drops it. Select an area (V) to drag its corners with this tool; Alt-click a corner removes it, Alt-click an edge adds one. Shift: no snapping.' },
};

/** #92: the chips' names for the types (the file's type names where they read well). */
const TYPE_LABEL: Record<string, string> = { water: 'Pond', wall: 'Garden wall', kerb: 'Kerb', edging: 'Edging' };
const typeLabel = (t: string) => TYPE_LABEL[t] ?? t.charAt(0).toUpperCase() + t.slice(1);

/** #92: how the Areas tool draws an outline: click corners, drag a rectangle, or sketch it freehand. */
export type DrawMode = 'points' | 'rect' | 'freehand';
const DRAW_MODES: [DrawMode, string, string][] = [
  ['points', 'Points', 'Click corners; Enter or double-click closes the outline'],
  ['rect', 'Rectangle', 'Drag from corner to corner'],
  ['freehand', 'Freehand', 'Drag to sketch the outline; it is simplified to a clean shape when you let go'],
];
/** #199: the draw mode keys. P, R and F are taken (paint, turn, fit), with Shift too, so these are free letters. */
const MODE_KEY: Record<DrawMode, string> = { points: 'j', rect: 'y', freehand: 'z' };
const MODE_HINT: Record<DrawMode, string> = {
  points: KINDS.areas.hint,
  rect: 'Drag from one corner to the opposite one to draw a rectangular lawn, paving, deck, bed, pond, terrace or pool. Select an area (V) to drag its corners. Shift: no snapping.',
  freehand: 'Drag to sketch the outline of a lawn, bed, pond or other area; let go to close it. It becomes a clean shape with fewer corners the further you zoom out; drag its corners after. Esc drops the sketch.',
};

/** #193: the width chips; other line types have the field only. */
const WIDTH_PRESETS: Record<string, number[]> = { path: [0.8, 1.2, 1.5], driveway: [3], road: [5] };
const FENCE_STYLES: [string, string][] = [['', 'Picket'], ['board', 'Board'], ['panel', 'Panel'], ['mesh', 'Mesh'], ['glass', 'Glass']];
const GATED = ['fence', 'hedge', 'wall'];
const STEPPED = ['terrace', 'deck'];

interface Picked { path: (string | number)[]; index: number; uid: string; raw: any; points: P[]; closed: boolean }

export class SiteTool extends Tool {
  readonly name: SiteKind;
  private baseHint: string;
  /** The Areas tool's draw mode (#92); the line tools always click points. */
  mode: DrawMode = 'points';
  /** A freehand sketch in progress: the pointer's samples on the ground. */
  private sketch: P[] | null = null;
  /** A rectangle being dragged: its first corner and the corner under the pointer. */
  private rect: { from: P; to: P } | null = null;
  /** The draft: points so far. */
  pts: P[] = [];
  type: string;
  private width = '';
  private steps = '';
  private style = '';
  private gateMode = false;
  private gateChips: { set(v: string): void } | null = null;
  private grab: { index: number; to: P } | null = null;
  private cursor: P | null = null;
  private live = false;

  constructor(ed: Editor, readonly kind: SiteKind) {
    super(ed);
    this.name = kind;
    this.baseHint = KINDS[kind].hint;
    this.type = KINDS[kind].types[0];
    ed.on((what) => { if (this.live && (what === 'selection' || what === 'doc' || what === 'model')) this.handles(); });
  }

  get hint(): string { return this.kind === 'areas' ? MODE_HINT[this.mode] : this.baseHint; }
  /** A freehand sketch may end where it began: the viewer must not take that for a cancelled drag. */
  get sketching(): boolean { return !!this.sketch; }

  private get def() { return FEATURE_TYPES[this.type as keyof typeof FEATURE_TYPES]; }
  private get isLine(): boolean { return this.def.shape === 'line'; }
  private get minPoints(): number { return this.isLine ? 2 : 3; }

  options(el: HTMLElement): void {
    // #92, #197: the types as chips (the native select stays for the keyboard and scripts, out of sight), and
    // for areas the draw mode; the controls come from the shared option bar
    const types = KINDS[this.kind].types, noun = this.kind === 'areas' ? 'Area' : this.kind === 'paths' ? 'Path' : 'Line';
    const bar = optionBar(el);
    const chips = bar.chips({ id: 'site-types', label: `${noun} type`, scroll: true, native: { id: 'site-type', label: 'type' },
      options: types.map((t) => ({ value: t, label: typeLabel(t) })), value: this.type,
      onPick: (t) => { this.type = t; this.width = ''; width.input.value = ''; this.steps = ''; steps.input.value = ''; sync(); } });
    const modes = this.kind !== 'areas' ? null : bar.chips({ id: 'site-mode', label: 'Draw', value: this.mode,
      options: DRAW_MODES.map(([k, t, tip]) => ({ value: k, label: t, title: tip, id: `site-${k}`, key: MODE_KEY[k] })),
      onPick: (m) => {
        this.mode = m as DrawMode;
        if (this.mode !== 'points' && this.pts.length) { this.pts = []; this.ov.clear('site-'); this.handles(); }
        sync();
      } });
    // #193: width presets as chips (path 0.8/1.2/1.5 m, driveway 3 m, road 5 m) beside a custom field
    const effective = () => parseFloat(this.width) || (this.def.width ?? 0);
    const presetRows = Object.entries(WIDTH_PRESETS).map(([t, ws]) => {
      const row = bar.chips({ id: `site-width-${t}`, label: `${typeLabel(t)} width`, value: '',
        options: ws.map((w) => ({ value: String(w), label: `${w} m`, title: `${w} m wide` })),
        onPick: (v) => { this.width = v; width.input.value = v; sync(); } });
      return { type: t, row };
    });
    const width = bar.number({ id: 'site-width', label: 'width', unit: 'm', step: 0.01, min: 0.01, value: this.width, onInput: (v) => { this.width = v; sync(); } });
    const steps = bar.select({ id: 'site-steps', label: 'steps', value: this.steps, onChange: (v) => { this.steps = v; },
      options: [['', 'none'], ['n', 'north'], ['e', 'east'], ['s', 'south'], ['w', 'west']] });
    // #193: the fence style as chips (the native select #site-style stays, out of sight)
    const style = bar.chips({ id: 'site-styles', label: 'Fence style', scroll: true, value: this.style, native: { id: 'site-style', label: 'style' },
      options: FENCE_STYLES.map(([v, t]) => ({ value: v, label: t })), onPick: (v) => { this.style = v; } });
    const styleBox = style.el.nextElementSibling as HTMLElement;
    // #193: gate is a mode, Draw | Add gate, not a checkbox
    const gate = bar.chips({ id: 'site-gate-mode', label: 'Gate', value: this.gateMode ? 'gate' : 'draw',
      options: [{ value: 'draw', label: 'Draw', id: 'site-draw', title: 'Draw the line' }, { value: 'gate', label: 'Add gate', id: 'site-gate', title: 'Click a segment of the selected line to add a gate' }],
      onPick: (v) => { this.gateMode = v === 'gate'; } });
    this.gateChips = gate;
    const sync = () => {
      chips.set(this.type);
      modes?.set(this.mode);
      bar.hint(this.hint + ' Space-drag pans.');
      width.input.placeholder = String(this.def.width ?? '');
      width.el.hidden = !this.isLine;
      for (const { type, row } of presetRows) {
        row.el.hidden = type !== this.type;
        if (type === this.type) row.set(String(effective()));
      }
      steps.el.hidden = !STEPPED.includes(this.type);
      gate.el.hidden = !GATED.includes(this.type);
      style.el.hidden = styleBox.hidden = this.type !== 'fence';
      if (!GATED.includes(this.type)) { this.gateMode = false; gate.set('draw'); }
      this.preview();
    };
    sync();
  }

  activate(): void { super.activate(); this.live = true; this.handles(); }

  deactivate(): void {
    this.live = false;
    this.pts = [];
    this.sketch = null;
    this.rect = null;
    this.grab = null;
    this.cursor = null;
    super.deactivate();
  }

  cancel(): void {
    this.grab = null;
    this.sketch = null;
    this.rect = null;
    this.ov.clear('site-sketch');
    this.ov.clear('site-grab');
    this.handles();
  }

  // ---- the selected feature and its points -------------------------------------------------------

  /** The selected feature (a site.features entry), from the house file. */
  private picked(): Picked | null {
    const s = this.ed.selection, doc = this.ed.doc;
    if (!s || !doc || s.path[0] !== 'site' || s.path[1] !== 'features' || typeof s.path[2] !== 'number') return null;
    const raw: any = doc.get(s.path);
    if (!raw || !Array.isArray(raw.points)) return null;
    const home = this.ed.house?.site.features?.[s.path[2]];
    return { path: s.path, index: s.path[2], uid: s.uid ?? '', raw, points: raw.points.map((p: number[]) => [+p[0], +p[1]] as P),
      closed: FEATURE_TYPES[raw.type as keyof typeof FEATURE_TYPES]?.shape === 'area' || !!home?.closed };
  }

  private handles(): void {
    const f = this.picked();
    if (!f || this.pts.length) { this.ov.clear('site-handles'); return; }
    const g = new THREE.Group(), size = Math.max(0.05, this.tol(6));
    for (const p of f.points) g.add(marker(this.at3(p, 0.1), ACCENT, size));
    this.ov.set('site-handles', g);
  }

  /** The handle under the pointer, in screen pixels: a handle floats a little over the ground, so the
   *  ground point under the pointer is not where it is drawn (#183). */
  private handleAt(f: Picked, ev: PointerEvent, px = 10): number {
    const r = this.vp.el.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = -1, bd = px;
    f.points.forEach((p, i) => {
      const s = this.vp.toScreen(this.at3(p, 0.1)), d = Math.hypot(s[0] - x, s[1] - y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  protected at3(p: P, dz = 0.02): [number, number, number] {
    const site = this.ed.house?.site;
    const grid = this.vp.mode !== 'plan' && site?.terrain && solveTerrain(site);
    if (grid) return [p[0], p[1], groundAt(grid, p[0], p[1]) + dz];
    // flat ground lies at the site's grade, not at the level of the floor being looked at: a feature selected
    // from a floor view (#183) has its handles on the ground, as the pointer (sitePoint) picks it
    return [p[0], p[1], (site?.grade ?? this.fz) + dz];
  }

  /** The pointer on the ground: the grid, or a feature's point, the plot's or the house's corner (Shift: free). */
  private point(ev: PointerEvent | MouseEvent, skip?: { uid: string; index: number }): P | null {
    const raw = this.vp.sitePoint(ev, this.ed.house?.site);
    if (!raw) return null;
    if (ev.shiftKey) return [r3(raw[0]), r3(raw[1])];
    const tol = this.tol();
    const site = this.ed.house?.site;
    const cands: P[] = [];
    for (const f of site?.features ?? []) f.points.forEach((q, i) => { if (!(skip && f.uid === skip.uid && i === skip.index)) cands.push([q[0], q[1]]); });
    for (const r of site ? [site.plot, site.footprint] : []) cands.push([r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]);
    for (const q of this.pts) cands.push(q);
    let best: P | null = null, bd = tol;
    for (const q of cands) { const d = dist(raw, q); if (d < bd) { bd = d; best = q; } }
    return best ?? snapGrid(raw, this.ed.gridStep);
  }

  // ---- drawing -----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    const p = this.point(ev);
    this.cursor = p;
    this.showSnap(p ? { p, kind: 'none' } : null);
    this.preview();
  }

  private preview(): void {
    if (!this.pts.length) { this.ov.clear('site-draft'); this.ov.tag('site-len', null); return; }
    const pts = this.cursor && !this.grab ? [...this.pts, this.cursor] : this.pts;
    const closed = !this.isLine && pts.length > 2;
    this.ov.set('site-draft', polyline(pts.map((p) => this.at3(p, 0.06)), DRAW, closed));
    if (this.cursor && this.pts.length) {
      const a = this.pts[this.pts.length - 1];
      this.ov.tag('site-len', `${dist(a, this.cursor).toFixed(2)} m`, this.at3([(a[0] + this.cursor[0]) / 2, (a[1] + this.cursor[1]) / 2], 0.06), 'dim');
    }
  }

  down(ev: PointerEvent): boolean {
    if (this.pts.length || ev.altKey) return false;
    const f = this.picked();
    const i = f ? this.handleAt(f, ev) : -1;
    if (f && i >= 0) {
      this.grab = { index: i, to: f.points[i] };
      return true;
    }
    // #92: a rectangle or a freehand sketch starts where the press is (a handle of the selection wins)
    if (this.kind !== 'areas' || this.mode === 'points') return false;
    if (this.mode === 'rect') {
      const p = this.point(ev);
      if (!p) return false;
      this.rect = { from: p, to: p };
      return true;
    }
    const p = this.vp.sitePoint(ev, this.ed.house?.site);
    if (!p) return false;
    this.sketch = [[p[0], p[1]]];
    return true;
  }

  /** The sketch or the rectangle so far, on the ground. */
  private showSketch(): void {
    if (this.sketch) this.ov.set('site-sketch', polyline(this.sketch.map((p) => this.at3(p, 0.06)), DRAW, false));
    else if (this.rect) {
      const { from: a, to: b } = this.rect;
      this.ov.set('site-sketch', polyline(([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]] as P[]).map((p) => this.at3(p, 0.06)), DRAW, true));
      const w = Math.abs(b[0] - a[0]), d = Math.abs(b[1] - a[1]);
      this.ov.tag('site-len', `${w.toFixed(2)} × ${d.toFixed(2)} m`, this.at3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.06), 'dim');
    }
  }

  drag(ev: PointerEvent): void {
    if (this.sketch) {
      const p = this.vp.sitePoint(ev, this.ed.house?.site);
      if (p) this.sketch.push([p[0], p[1]]);
      this.ov.track(ev);
      return this.showSketch();
    }
    if (this.rect) {
      const p = this.point(ev);
      if (p) this.rect.to = p;
      this.ov.track(ev);
      this.showSnap(p ? { p, kind: 'none' } : null);
      return this.showSketch();
    }
    const f = this.picked();
    if (!this.grab || !f) return;
    const p = this.point(ev, { uid: f.uid, index: this.grab.index });
    if (!p) return;
    this.grab.to = p;
    this.ov.track(ev);
    this.showSnap({ p, kind: 'none' });
    const pts = f.points.map((q, i) => i === this.grab!.index ? p : q);
    this.ov.set('site-grab', polyline(pts.map((q) => this.at3(q, 0.08)), ACCENT, f.closed));
  }

  up(_ev: PointerEvent, moved: boolean): void {
    if (this.sketch || this.rect) return this.endShape(moved);
    const g = this.grab, f = this.picked();
    this.grab = null;
    this.ov.clear('site-grab');
    if (!g || !f || !moved) return this.handles();
    if (dist(g.to, f.points[g.index]) < 1e-6) return this.handles();
    this.run({ op: 'feature.set', feature: `site.features[${f.index}]`, points: f.points.map((q, i) => i === g.index ? [g.to[0], g.to[1]] : [q[0], q[1]]) });
  }

  click(ev: PointerEvent): void {
    const f = this.picked();
    if (this.gateMode && f && !this.pts.length) return this.addGate(f, ev);
    if (ev.altKey && !this.pts.length) {
      if (!f) return this.ov.note('Select a feature (V) first, then Alt-click its points.', 'info', 3000);
      const i = this.handleAt(f, ev);
      if (i >= 0) return this.removePoint(f, i);
      return this.insertPoint(f, ev);
    }
    const p = this.point(ev);
    if (!p) return;
    if (this.pts.length && dist(this.pts[this.pts.length - 1], p) < 1e-4) return;
    this.pts.push(p);
    this.handles();
    this.preview();
  }

  dblclick(): void { this.finish(); }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.pts.length) { this.finish(); return true; }
    if (e.key === 'Escape' && (this.pts.length || this.grab)) { this.pts = []; this.grab = null; this.ov.clear('site-'); this.handles(); return true; }
    if (e.key === 'Backspace' && this.pts.length) { this.pts.pop(); this.preview(); this.handles(); return true; }
    return false;
  }

  /** #92: the rectangle or the freehand sketch, let go: an area of the chosen type, one step of undo. */
  private endShape(moved: boolean): void {
    const sketch = this.sketch, rect = this.rect;
    this.sketch = null;
    this.rect = null;
    this.ov.clear('site-sketch');
    this.ov.tag('site-len', null);
    if (!moved) return this.ov.note(this.mode === 'rect' ? 'Drag from one corner to the opposite one.' : 'Drag to sketch the outline.', 'info', 2500);
    let pts: P[] = [];
    if (rect) {
      const { from: a, to: b } = rect;
      if (Math.abs(b[0] - a[0]) < 0.05 || Math.abs(b[1] - a[1]) < 0.05) return this.ov.note('Drag a larger rectangle.', 'info', 2500);
      pts = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
    } else if (sketch) {
      // the simplification's reach is a few screen pixels: zoomed out, fewer corners
      pts = freehandOutline(sketch, Math.max(0.02, this.tol(4)));
      if (!pts.length) return this.ov.note('That sketch has no area; drag round the outline.', 'warning', 3000);
      if (selfCrossing(pts)) return this.ov.note('The outline crosses itself; sketch it again without crossing.', 'warning', 3500);
    }
    this.pts = pts;
    this.finish();
    if (this.pts.length) { this.pts = []; this.handles(); }    // refused: the message is showing; drop the draft
  }

  /** Make the draft a feature: one step of undo. */
  private finish(): void {
    if (this.pts.length < this.minPoints) {
      if (this.pts.length) this.ov.note(`A ${this.type} needs at least ${this.minPoints} points.`, 'warning', 3000);
      return;
    }
    const entry: Record<string, unknown> = { op: 'feature.add', type: this.type, points: this.pts.map((p) => [p[0], p[1]]) };
    const w = parseFloat(this.width);
    if (this.isLine && w > 0 && w !== this.def.width) entry.width = w;
    if (this.steps && STEPPED.includes(this.type)) entry.steps = this.steps;
    if (this.style && this.type === 'fence') entry.style = this.style;
    if (!this.run(entry as EditCommand)) return;
    this.pts = [];
    this.ov.clear('site-');
    const raw = this.ed.raw, n = (raw.site?.features?.length ?? 1) - 1;
    const uid = uids(raw).get(uidKey('site', 'features', n));
    if (uid) this.ed.select(this.ed.selectionFrom({ uid }));
    this.handles();
  }

  private removePoint(f: Picked, i: number): void {
    const min = this.isLineOf(f) ? 2 : 3;
    if (f.points.length <= min) return this.ov.note(`A ${f.raw.type} keeps at least ${min} points. Delete the feature instead.`, 'warning', 3000);
    this.run({ op: 'feature.set', feature: `site.features[${f.index}]`, points: f.points.filter((_, k) => k !== i) });
  }

  private isLineOf(f: Picked): boolean { return FEATURE_TYPES[f.raw.type as keyof typeof FEATURE_TYPES]?.shape === 'line'; }

  /** The segment of f nearest the pointer: its index (the new point goes after it), the foot, and the distance along the line. */
  private segmentAt(f: Picked, ev: PointerEvent): { after: number; foot: P; at: number; d: number } | null {
    const raw = this.vp.sitePoint(ev, this.ed.house?.site);
    if (!raw) return null;
    const n = f.closed ? f.points.length : f.points.length - 1;
    let offset = 0, best: { after: number; foot: P; at: number; d: number } | null = null;
    for (let k = 0; k < n; k++) {
      const a = f.points[k], b = f.points[(k + 1) % f.points.length];
      const { t, len } = project(raw, { from: a, to: b });
      const tt = Math.max(0, Math.min(len, t)), u = len ? tt / len : 0;
      const foot: P = [r3(a[0] + (b[0] - a[0]) * u), r3(a[1] + (b[1] - a[1]) * u)], d = dist(raw, foot);
      if (!best || d < best.d) best = { after: k, foot, at: offset + tt, d };
      offset += len;
    }
    return best && best.d <= this.tol(14) ? best : null;
  }

  private insertPoint(f: Picked, ev: PointerEvent): void {
    const s = this.segmentAt(f, ev);
    if (!s) return this.ov.note('Alt-click closer to a segment.', 'info', 2500);
    const p = ev.shiftKey ? s.foot : this.pointOn(s, f, ev);
    const pts = [...f.points];
    pts.splice(s.after + 1, 0, p);
    this.run({ op: 'feature.set', feature: `site.features[${f.index}]`, points: pts });
  }

  /** The new point: where the pointer is, on the grid, unless that leaves the segment (then the foot). */
  private pointOn(s: { foot: P }, _f: Picked, ev: PointerEvent): P {
    const g = this.point(ev);
    return g && dist(g, s.foot) < this.tol(14) ? g : s.foot;
  }

  private addGate(f: Picked, ev: PointerEvent): void {
    if (!GATED.includes(String(f.raw.type))) return this.ov.note('Gates go in a fence, hedge or garden wall.', 'info', 3000);
    const s = this.segmentAt(f, ev);
    if (!s) return this.ov.note('Click closer to a segment of the selected line.', 'info', 2500);
    if (this.run({ op: 'gate.add', feature: `site.features[${f.index}]`, at: r3(s.at), width: 1 })) {
      this.gateMode = false;
      this.gateChips?.set('draw');
    }
  }

  /** One command, one undo step: the same op `home-studio edit` runs. */
  private run(c: EditCommand): boolean { return this.change((doc) => { applyCommands(doc, [c]); }); }

  /** One undo step. The file's own check runs inside, so a bad shape is refused and nothing changes. */
  private change(fn: (doc: NonNullable<Editor['doc']>) => void): boolean {
    let message = '';
    const ok = this.ed.edit((doc) => {
      try { fn(doc); doc.house(); } catch (e) { message = (e as Error).message; throw e; }
    });
    if (!ok) this.ov.note(message || 'the change was refused', 'error', 6000);
    else this.ov.clearNote();
    return ok;
  }
}

export function makeSiteTools(ed: Editor): Record<string, Tool> {
  return Object.fromEntries((['paths', 'fences', 'areas'] as SiteKind[]).map((k) => [k, new SiteTool(ed, k)]));
}
