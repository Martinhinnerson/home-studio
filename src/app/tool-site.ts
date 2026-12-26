// The Site level's drawing tools (task #45; moved here from the old separate site editor): Paths and
// roads, Fences and hedges (line features) and Areas (polygon features). They run in the normal viewer,
// in the plan and in 3D, on the ground. Click points, Enter or double-click ends, Escape drops
// the draft. A new feature is selected, and while it is, its points show as handles: drag one to move
// it, drag the small handle in the middle of an edge to push that edge out or in (#747: a deck grows on that
// side, a fence's run moves across; feature.push), Alt-click a handle to remove it, Alt-click a segment to add
// a point, or pick "Add gate" and click a segment of a fence, hedge or wall. Every change is one step of undo, through editor.edit(); the file's
// own validation (doc.house()) refuses a bad shape and the draft stays. Every change is a command
// (feature.add, feature.set, gate.add: src/core/ops/garden.ts) through applyCommands, as in `home-studio edit`.

import { displayUnits, pairText, showLength } from '../core/display-units.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { FEATURE_TYPES } from '../core/site-features.ts';
import { freehandLine, freehandOutline, selfCrossing, simplifyLine, simplifyRing, type XY } from '../geom/freehand.ts';
import { siteTargets, snapCorner, snapRectCorner, snapSketch } from '../geom/sketch-snap.ts';
import { uidKey, uids } from '../core/normalize.ts';
import type { Editor } from './editor.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { dist, project, r3, snapGrid, type P } from './snap.ts';
import { optionBar } from './option-bar.ts';
import { onAxis, Tool } from './tool-base.ts';
import { sitePick } from './site-pick.ts';
import { WidthHandles } from './tool-path-width.ts';
import { hasTerrain, suggestRetaining } from './tool-retaining.ts';
import * as THREE from 'three';
import { t } from './i18n.ts';
import { featureWord } from './words.ts';
import { inBrackets } from './shortcuts.ts';
import { pushOutline, sideFace } from '../geom/block-solid.ts';
import { pushLine } from '../core/ops/garden.ts';
import { insertRampPoint, removeRampPoint } from './ramp-logic.ts';
import { railingRest, railTargets, snapRail } from './railing-snap.ts';
import { railingMode } from './tool-switch.ts';

export type SiteKind = 'paths' | 'fences' | 'areas' | 'railings';

const KINDS: Record<SiteKind, { types: string[]; hint: string }> = {
  paths: { types: ['path', 'road', 'driveway', 'kerb', 'edging'],
    hint: t('Click points to draw a path or road; Enter or double-click ends, Esc drops it. Select a feature{key} to drag its points with this tool, or the small handle mid-segment to move that segment across; Alt-click a point removes it, Alt-click a segment adds one. Shift: along an axis, Alt: no snapping.') },
  fences: { types: ['fence', 'hedge', 'wall', 'rail'],
    hint: t('Click points to draw a fence, hedge or garden wall; Enter or double-click ends. Pick Add gate, then click a segment of the selected line to add a gate. Drag the small handle mid-segment to move that run across. Alt-click a point removes it, Alt-click a segment adds one. Shift: along an axis, Alt: no snapping.') },
  railings: { types: ['railing'],
    hint: t('Click points to draw a railing; Enter or double-click ends, Esc drops it. Points snap to wall faces, deck, balcony and stair edges. On a deck it stands on the deck; on a floor at that floor. Select a railing{key} to drag its points, or the small handle mid-segment to move that run across; Alt-click a point removes it, Alt-click a segment adds one. Shift: along an axis, Alt: no snapping.') },
  areas: { types: ['lawn', 'paving', 'deck', 'bed', 'water', 'terrace', 'pool'],
    hint: t('Click corners to draw a lawn, paving, deck, bed, pond, terrace or pool; Enter or double-click closes it, Esc drops it. Select an area{key} to drag its corners with this tool, or the small handle mid-edge to push that edge out or in; Alt-click a corner removes it, Alt-click an edge adds one. Shift: along an axis, Alt: no snapping.') },
};


/** #92: how the Areas tool draws an outline: click corners, drag a rectangle, or sketch it freehand. */
export type DrawMode = 'points' | 'rect' | 'freehand';
const DRAW_MODES: [DrawMode, string, string][] = [
  ['points', t('Points'), t('Click corners; Enter or double-click closes the outline')],
  ['rect', t('Rectangle'), t('Drag from corner to corner')],
  ['freehand', t('Freehand'), t('Drag to sketch the outline; it is simplified to a clean shape when you let go')],
];
/** #199: the draw mode keys. P, R and F are taken (paint, turn, fit), with Shift too, so these are free letters. */
const MODE_KEY: Record<DrawMode, string> = { points: 'j', rect: 'y', freehand: 'z' };
const MODE_HINT: Record<DrawMode, string> = {
  points: KINDS.areas.hint,
  rect: t('Drag from one corner to the opposite one to draw a rectangular lawn, paving, deck, bed, pond, terrace or pool. Select an area{key} to drag its corners. Shift: along an axis, Alt: no snapping.'),
  freehand: t('Drag to sketch the outline of a lawn, bed, pond or other area; let go to close it. It becomes a clean shape with fewer corners the further you zoom out; drag its corners after. Esc drops the sketch.'),
};

/** #194: the line tools draw Points or Freehand (a rectangle is for areas). */
const LINE_FREEHAND_HINT: Record<SiteKind, string> = {
  paths: t('Drag to sketch a path or road along the ground; let go to place it, simplified to a few points. Its ends and bends snap to nearby points and edges. Esc drops the sketch. Shift: along an axis, Alt: no snapping.'),
  fences: t('Drag to sketch a fence, hedge or garden wall; let go to place it, simplified to a few points. Its ends and bends snap to nearby points and edges. Esc drops the sketch. Shift: along an axis, Alt: no snapping.'),
  railings: t('Drag to sketch a railing; let go to place it, simplified to a few points. Its ends and bends snap to nearby points and edges. Esc drops the sketch. Shift: along an axis, Alt: no snapping.'),
  areas: '',
};

/** #193: the width chips; other line types have the field only. */
const WIDTH_PRESETS: Record<string, number[]> = { path: [0.8, 1.2, 1.5], driveway: [3], road: [5] };
/** #762: a railing's styles, the default (bars) first. */
const RAILING_STYLES: [string, string][] = [['', t('Bars')], ['glass', t('Glass')], ['panel', t('Panel|fence')], ['board', t('Board')], ['picket', t('Picket')], ['mesh', t('Mesh')], ['rail', t('Rail')]];
const FENCE_STYLES: [string, string][] = [['', t('Picket')], ['board', t('Board')], ['panel', t('Panel|fence')], ['mesh', t('Mesh')], ['glass', t('Glass')]];
const GATED = ['fence', 'hedge', 'wall'];
const STEPPED = ['terrace', 'deck'];

/** What is selected: a garden feature, a ramp's centre line (#771) or a contour line or pad (#771). bound: a railing
 *  on a stair (#764): its line is the stair's (from the built house), only its ends move, along the flight. */
interface Picked { kind: 'feature' | 'ramp' | 'terrain'; path: (string | number)[]; index: number; uid: string; raw: any; points: P[]; closed: boolean; bound?: boolean }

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
  /** #762: the Railing tool's style and height for the next railing. */
  private railStyle = '';
  private railHeight = '';
  private gateMode = false;
  private gateChips: { set(v: string): void } | null = null;
  private grab: { index: number; to: P } | null = null;
  /** #747: an edge's middle handle dragged: which edge, where the press was, and how far it has moved (metres). */
  private edge: { k: number; from: P; by: number } | null = null;
  /** #355: the selected feature dragged whole (the Select tool only): where the press was and the offset so far. */
  private body: { from: P; by: P } | null = null;
  /** Off: a drag on the selected feature is the camera's (the Select tool, a ground surface outside the Site level, #366). */
  bodyDrags = true;
  private cursor: P | null = null;
  private live = false;
  /** #196: Redraw is armed (the next drag sketches the selected feature's new points) or sketching; and the bar's refresh. */
  private redraw = false;
  private redrawing = false;
  /** #380: the width handles of a selected path, driveway or road, made when the tool is first used. */
  private widths: WidthHandles | null = null;
  private barSync: (() => void) | null = null;
  /** #196: the uid of the feature this tool has just drawn and selected: the chips keep choosing the next type
   *  (not retyping it) until the user picks a feature themselves (any later selection change clears it). */
  private fresh: string | null = null;
  private selecting = false;

  /** `move`: a drag on the selected feature itself moves it whole (#355; the Select tool, where a press does not draw). */
  constructor(ed: Editor, readonly kind: SiteKind, private readonly move = false) {
    super(ed);
    this.name = kind;
    this.baseHint = KINDS[kind].hint;
    this.type = KINDS[kind].types[0];
    ed.on((what) => { if (what === 'selection' && !this.selecting) this.fresh = null; if (this.live && (what === 'selection' || what === 'doc' || what === 'model')) { this.handles(); this.barSync?.(); } });
  }

  get hint(): string {
    if (this.redraw) return t('Drag to sketch the new shape of the selected feature; let go to replace its points. Esc cancels.');
    const hint = this.kind === 'areas' ? MODE_HINT[this.mode] : this.mode === 'freehand' ? LINE_FREEHAND_HINT[this.kind] : this.baseHint;
    return hint.replace('{key}', inBrackets('tool:select'));     // the Select tool's key may be the user's own (#349)
  }
  /** A freehand sketch may end where it began: the viewer must not take that for a cancelled drag. */
  get sketching(): boolean { return !!this.sketch; }

  private get def() { return FEATURE_TYPES[this.type as keyof typeof FEATURE_TYPES]; }
  private get isLine(): boolean { return this.def.shape === 'line'; }
  private get minPoints(): number { return this.isLine ? 2 : 3; }

  options(el: HTMLElement): void {
    // #92, #197: the types as chips (the native select stays for the keyboard and scripts, out of sight), and
    // for areas the draw mode; the controls come from the shared option bar
    const types = KINDS[this.kind].types, noun = this.kind === 'areas' ? t('Area') : this.kind === 'paths' ? t('Path') : this.kind === 'railings' ? t('Railing') : t('Line');
    const bar = optionBar(el);
    // #762: railings are a mode of Walls (at a floor) and of Fences & hedges (on the site)
    if (this.kind === 'fences' || this.kind === 'railings') railingMode(bar, this.kind, this.vp.site ? 'fences' : 'walls');
    const chips = bar.chips({ id: 'site-types', label: t('{noun} type', { noun }), scroll: true, native: { id: 'site-type', label: t('type') },
      options: types.map((t) => ({ value: t, label: featureWord(t) })), value: this.type,
      onPick: (t) => { const f = this.target(); if (f) return void this.retype(f, t); this.type = t; this.width = ''; width.set(''); this.steps = ''; steps.input.value = ''; sync(); } });
    if (this.kind !== 'areas' && this.mode === 'rect') this.mode = 'points';
    const modes = bar.chips({ id: 'site-mode', label: t('Draw'), value: this.mode,
      options: DRAW_MODES.filter(([k]) => this.kind === 'areas' || k !== 'rect').map(([k, t, tip]) => ({ value: k, label: t, title: tip, id: `site-${k}`, key: MODE_KEY[k] })),
      onPick: (m) => {
        this.mode = m as DrawMode;
        if (this.mode !== 'points' && this.pts.length) { this.pts = []; this.ov.clear('site-'); this.handles(); }
        sync();
      } });
    // #193: width presets as chips (path 0.8/1.2/1.5 m, driveway 3 m, road 5 m) beside a custom field
    const effective = () => parseFloat(this.width) || (this.def.width ?? 0);
    const presetRows = Object.entries(WIDTH_PRESETS).map(([k, ws]) => {
      const row = bar.chips({ id: `site-width-${k}`, label: t('{type} width', { type: featureWord(k) }), value: '',
        options: ws.map((w) => ({ value: String(w), label: showLength(w, (m) => `${m} m`), title: displayUnits() === 'm' ? t('{w} m wide', { w }) : '' })),
        onPick: (v) => { this.width = v; width.set(v); sync(); } });
      return { type: k, row };
    });
    const width = bar.number({ id: 'site-width', label: t('width'), unit: 'm', step: 0.01, min: 0.01, value: this.width, onInput: (v) => { this.width = v; sync(); } });
    const steps = bar.select({ id: 'site-steps', label: t('steps'), value: this.steps, onChange: (v) => { this.steps = v; },
      options: [['', t('none')], ['n', t('north')], ['e', t('east')], ['s', t('south')], ['w', t('west')]] });
    // #193: the fence style as chips (the native select #site-style stays, out of sight)
    const style = bar.chips({ id: 'site-styles', label: t('Fence style'), scroll: true, value: this.style, native: { id: 'site-style', label: t('style') },
      options: FENCE_STYLES.map(([v, t]) => ({ value: v, label: t })), onPick: (v) => { this.style = v; } });
    const styleBox = style.el.nextElementSibling as HTMLElement;
    // #762: the next railing's style and height (a selected one changes in Properties)
    const railStyle = bar.chips({ id: 'railing-styles', label: t('Railing style'), scroll: true, value: this.railStyle, native: { id: 'railing-style', label: t('style') },
      options: RAILING_STYLES.map(([v, label]) => ({ value: v, label })), onPick: (v) => { this.railStyle = v; } });
    const railHeight = bar.number({ id: 'railing-height', label: t('height'), unit: 'm', step: 0.05, min: 0.3, value: this.railHeight, onInput: (v) => { this.railHeight = v; } });
    railHeight.input.placeholder = '1.0';
    // #193: gate is a mode, Draw | Add gate, not a checkbox
    const gate = bar.chips({ id: 'site-gate-mode', label: t('Gate'), value: this.gateMode ? 'gate' : 'draw',
      options: [{ value: 'draw', label: t('Draw'), id: 'site-draw', title: t('Draw the line') }, { value: 'gate', label: t('Add gate'), id: 'site-gate', title: t('Click a segment of the selected line to add a gate') }],
      onPick: (v) => { this.gateMode = v === 'gate'; } });
    this.gateChips = gate;
    // #196: with a feature of this tool's shape selected, the type chips show and change its type, and
    // Redraw / Simplify edit its points; each is one command, one undo step, the id unchanged
    const redrawBtn = bar.button({ id: 'site-redraw', label: t('Redraw'), title: t('Sketch a new outline for the selected feature (same id, name and properties)'), onClick: () => { this.redraw = !this.redraw; sync(); } });
    const simplifyBtn = bar.button({ id: 'site-simplify', label: t('Simplify'), title: t('Fewer corners: removes the points that barely change the shape'), onClick: () => { const f = this.editTarget(); if (f) this.simplify(f); } });
    const retaining = bar.button({ id: 'site-retaining', label: t('Suggest retaining walls'), title: t('Look for steep ground beside flat pads, paths, decks and ramps, and choose which walls to add'), onClick: () => suggestRetaining(this.ed) });
    const sync = () => {
      retaining.el.hidden = this.type !== 'wall' || !hasTerrain(this.ed);
      const sel = this.target(), edit = this.editTarget();
      if (!edit) this.redraw = false;
      chips.set(sel ? String(sel.raw.type) : this.type);
      for (const b of [redrawBtn.el, simplifyBtn.el]) b.hidden = !edit;
      redrawBtn.el.setAttribute('aria-pressed', String(this.redraw));
      if (edit) simplifyBtn.el.disabled = edit.points.length <= (this.isLineOf(edit) ? 2 : 3);
      modes?.set(this.mode);
      bar.hint(this.hint + ' ' + t('Space-drag pans.'));
      width.input.placeholder = String(this.def.width ?? '');
      width.el.hidden = !this.isLine;
      for (const { type, row } of presetRows) {
        row.el.hidden = type !== this.type;
        if (type === this.type) row.set(String(effective()));
      }
      steps.el.hidden = !STEPPED.includes(this.type);
      gate.el.hidden = !GATED.includes(this.type);
      style.el.hidden = styleBox.hidden = this.type !== 'fence';
      railStyle.el.hidden = (railStyle.el.nextElementSibling as HTMLElement).hidden = railHeight.el.hidden = this.type !== 'railing';
      if (this.type === 'railing') { width.el.hidden = true; types.length < 2 && (chips.el.hidden = true); }
      if (!GATED.includes(this.type)) { this.gateMode = false; gate.set('draw'); }
      this.preview();
    };
    this.barSync = sync;
    sync();
  }

  activate(): void {
    super.activate();
    this.live = true;
    if (this.kind === 'paths') this.widths ??= new WidthHandles(this.ed, () => this.live && !this.pts.length && !this.redraw);
    this.handles();
    this.ed.vp.requestRender?.();
  }

  /** The pointer is on a width handle (the Select tool asks for its cursor). */
  hovering(ev: PointerEvent): boolean {
    if (this.widths?.hovering(ev)) return true;
    const f = this.picked();
    return !!f && !this.pts.length && (this.handleAt(f, ev) >= 0 || (!this.gateMode && this.edgeAt(f, ev) >= 0));
  }

  deactivate(): void {
    this.live = false;
    this.widths?.cancel();
    this.ed.vp.requestRender?.();
    this.redraw = this.redrawing = false;
    this.barSync = null;
    this.pts = [];
    this.sketch = null;
    this.rect = null;
    this.grab = null;
    this.body = null;
    this.edge = null;
    this.cursor = null;
    super.deactivate();
  }

  cancel(): void {
    this.widths?.cancel();
    this.redraw = this.redrawing = false;
    this.barSync?.();
    this.grab = null;
    this.body = null;
    this.edge = null;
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
    if (!s || !doc || s.path[0] !== 'site') return null;
    const pointsOf = (raw: any): P[] => raw.points.map((p: number[]) => [+p[0], +p[1]] as P);
    // a ramp's centre line, a contour line or a pad (#771): their points, edited as a line's
    if (s.path[1] === 'ramps' && typeof s.path[2] === 'number') {
      const raw: any = doc.get(s.path);
      if (!raw || !Array.isArray(raw.points)) return null;
      return { kind: 'ramp', path: s.path, index: s.path[2], uid: this.ed.house?.site.ramps?.[s.path[2]]?.uid ?? '', raw, points: pointsOf(raw), closed: false };
    }
    if (s.path[1] === 'terrain' && s.path[2] === 'lines' && typeof s.path[3] === 'number') {
      const raw: any = doc.get(s.path);
      if (!raw || !Array.isArray(raw.points)) return null;
      return { kind: 'terrain', path: s.path, index: s.path[3], uid: this.ed.house?.site.terrain?.lines[s.path[3]]?.uid ?? '', raw, points: pointsOf(raw), closed: raw.closed === true };
    }
    if (s.path[1] !== 'features' || typeof s.path[2] !== 'number') return null;
    const raw: any = doc.get(s.path);
    const home = this.ed.house?.site.features?.[s.path[2]];
    if (raw?.type === 'railing' && raw.stair && home?.stair && home.points.length >= 2) {
      return { kind: 'feature', path: s.path, index: s.path[2], uid: s.uid ?? '', raw, points: home.points.map((p) => [+p[0], +p[1]] as P), closed: false, bound: true };
    }
    if (!raw || !Array.isArray(raw.points)) return null;
    return { kind: 'feature', path: s.path, index: s.path[2], uid: s.uid ?? '', raw, points: pointsOf(raw),
      closed: FEATURE_TYPES[raw.type as keyof typeof FEATURE_TYPES]?.shape === 'area' || !!home?.closed };
  }

  /** The selected feature when it is one this tool edits: one of this tool's own types (#196). */
  private editTarget(): Picked | null {
    const f = this.picked();
    return f && f.kind === 'feature' && KINDS[this.kind].types.includes(String(f.raw.type)) ? f : null;
  }

  /** The selected feature the type chips retype: not one just drawn (its chips are for the next feature). */
  private target(): Picked | null {
    const f = this.editTarget();
    return f && f.uid !== this.fresh ? f : null;
  }

  /** #196: change the selected feature's type (same id, name and points). */
  private retype(f: Picked, t: string): void {
    // the first retype writes the uid as an explicit id (it came from the old type), which the editor takes for
    // a different object: select it again
    if (f.raw.type !== t && this.run({ op: 'feature.set', feature: `site.features[${f.index}]`, type: t }) && f.uid) { this.selecting = true; this.ed.select(this.ed.selectionFrom({ uid: f.uid })); this.selecting = false; }
    this.barSync?.();
  }

  /** #196: fewer corners, at a tolerance that grows until one is gone (the zoom sets where it starts). One undo step. */
  private simplify(f: Picked): void {
    if (f.bound) return this.ov.note(t('A railing on a stair follows the flight: drag its ends along it.'), 'info', 3000);
    const line = this.isLineOf(f) && !f.closed, min = this.isLineOf(f) ? 2 : 3;
    const pts = f.points.map((p) => [p[0], p[1]] as XY);
    for (let tol = Math.max(0.05, this.tol(8)), k = 0; k < 6; k++, tol *= 2) {
      const out = (line ? simplifyLine(pts, tol) : simplifyRing(pts, tol)).map(([x, y]) => [r3(x), r3(y)] as XY);
      if (out.length >= pts.length || out.length < min || (!this.isLineOf(f) && selfCrossing(out))) continue;
      this.run({ op: 'feature.set', feature: `site.features[${f.index}]`, points: out });
      return;
    }
    this.ov.note(t('Nothing more to simplify.'), 'info', 2500);
  }

  private handles(): void {
    const f = this.picked();
    if (!f || this.pts.length) { this.ov.clear('site-handles'); this.ov.clear('site-edges'); return; }
    const g = new THREE.Group(), size = Math.max(0.05, this.tol(6));
    for (const p of f.bound ? [f.points[0]!, f.points.at(-1)!] : f.points) g.add(marker(this.at3(p, 0.1), ACCENT, size));
    this.ov.set('site-handles', g);
    // #747: the edges' middles, smaller, in a group of their own
    const e = new THREE.Group();
    e.name = 'site-edges';
    for (const m of this.edgeMids(f)) e.add(marker(this.at3(m.at, 0.1), DRAW, size * 0.7));
    this.ov.set('site-edges', e);
  }

  /** #747: the middle of each edge (a line's each segment) and the way pushing it moves: out of an area, to a
   *  line's left. */
  private edgeMids(f: Picked): { k: number; at: P; n: P }[] {
    const pts = f.points, area = !this.isLineOf(f), count = f.bound ? 0 : f.closed ? pts.length : pts.length - 1;
    const out: { k: number; at: P; n: P }[] = [];
    for (let k = 0; k < count; k++) {
      const a = pts[k]!, b = pts[(k + 1) % pts.length]!, L = dist(a, b);
      if (L < 1e-6) continue;
      const n: P = area ? sideFace(pts as [number, number][], k).n as P : [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      out.push({ k, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n });
    }
    return out;
  }

  /** The edge handle under the pointer (screen pixels), or -1. */
  private edgeAt(f: Picked, ev: PointerEvent, px = 9): number {
    const r = this.vp.el.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = -1, bd = px;
    for (const m of this.edgeMids(f)) {
      const s = this.vp.toScreen(this.at3(m.at, 0.1)), d = Math.hypot(s[0] - x, s[1] - y);
      if (d < bd) { bd = d; best = m.k; }
    }
    return best;
  }

  /** The points with edge k pushed `by` metres, or why not. */
  private pushed(f: Picked, k: number, by: number): P[] | string {
    const pts = f.points.map((p) => [p[0], p[1]] as [number, number]);
    const got = this.isLineOf(f) ? pushLine(pts, k, by, f.closed) : pushOutline(pts, k, by);
    return typeof got === 'string' ? got : got.map((p) => [r3(p[0]), r3(p[1])] as P);
  }

  /** The handle under the pointer, in screen pixels: a handle floats a little over the ground, so the
   *  ground point under the pointer is not where it is drawn (#183). */
  private handleAt(f: Picked, ev: PointerEvent, px = 10): number {
    const r = this.vp.el.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = -1, bd = px;
    f.points.forEach((p, i) => {
      if (f.bound && i > 0 && i < f.points.length - 1) return;       // #764: only the ends of a railing on a stair
      const s = this.vp.toScreen(this.at3(p, 0.1)), d = Math.hypot(s[0] - x, s[1] - y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  protected at3(p: P, dz = 0.02): [number, number, number] {
    if (this.kind === 'railings' && !this.vp.site) return [p[0], p[1], this.fz + dz];      // #762: drawn on the viewed floor
    const site = this.ed.house?.site;
    const grid = this.vp.mode !== 'plan' && site?.terrain && solveTerrain(site);
    if (grid) return [p[0], p[1], groundAt(grid, p[0], p[1]) + dz];
    // flat ground lies at the site's grade, not at the level of the floor being looked at: a feature selected
    // from a floor view (#183) has its handles on the ground, as the pointer (sitePoint) picks it
    return [p[0], p[1], (site?.grade ?? this.fz) + dz];
  }

  /** The pointer on the ground: the grid, or a feature's point, the plot's or the house's corner (Alt: free). */
  private point(ev: PointerEvent | MouseEvent, skip?: { uid: string; index: number }): P | null {
    if (this.kind === 'railings' || (skip && this.picked()?.raw.type === 'railing')) return this.railPoint(ev, skip);
    const raw = this.vp.sitePoint(ev, this.ed.house?.site);
    if (!raw) return null;
    if (ev.altKey) return [r3(raw[0]), r3(raw[1])];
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

  /** #762: a railing's point: a deck's, balcony's, stair's or railing's corner, a wall's end or face (the floor's snap),
   *  a deck's, balcony's or stair's edge, the draft's points, else the grid (Alt: free). */
  private railPoint(ev: PointerEvent | MouseEvent, skip?: { uid: string; index: number }): P | null {
    const floor = this.vp.site ? null : this.floorId;
    const raw = this.kind === 'railings' && floor ? this.pointerPoint(ev) : this.vp.sitePoint(ev, this.ed.house?.site);
    if (!raw) return null;
    if (ev.altKey) return [r3(raw[0]), r3(raw[1])];
    const tol = this.tol(), at: P = [raw[0], raw[1]];
    const targets = railTargets(this.ed.house, floor, skip);
    targets.corners.push(...this.pts);
    const r = (q: P | null): P | null => (q ? [r3(q[0]), r3(q[1])] : null);
    const corner = snapRail(at, { corners: targets.corners, edges: [] }, tol);
    if (corner) return r(corner);
    if (floor) {
      const s = this.snap(ev);
      if (s && s.cand && s.cand.kind !== 'grid') return s.p;
    }
    return r(snapRail(at, { corners: [], edges: targets.edges }, tol, false)) ?? snapGrid(raw, this.ed.gridStep);
  }

  /** #195: a rectangle's corner: a feature or plot point, else aligned to the house's and plot's edges and the
   *  axis-aligned edges of features, else onto another edge, else the grid (Alt: free). */
  private rectPoint(ev: PointerEvent): P | null {
    const raw = this.vp.sitePoint(ev, this.ed.house?.site);
    if (!raw) return null;
    if (ev.altKey) return [r3(raw[0]), r3(raw[1])];
    const s = snapRectCorner([raw[0], raw[1]], siteTargets(this.snapSite), this.tol(8), (q) => snapGrid(q, this.ed.gridStep));
    return s.p;
  }

  /** Shift: along x or y from `a`. */
  private axis(p: P | null, ev: { shiftKey: boolean }, a: P | undefined): P | null { return p && a && ev.shiftKey ? onAxis(a, p) : p; }

  // ---- drawing -----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    if (this.widths?.hovering(ev)) return;
    this.ov.track(ev);
    const p = this.axis(this.point(ev), ev, this.pts.at(-1));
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
      this.ov.tag('site-len', `${showLength(dist(a, this.cursor))}`, this.at3([(a[0] + this.cursor[0]) / 2, (a[1] + this.cursor[1]) / 2], 0.06), 'dim');
    }
  }

  down(ev: PointerEvent): boolean {
    if (this.pts.length) return false;
    if (this.widths?.down(ev)) return true;
    if (ev.altKey) {      // Alt on the selected feature edits its points (click); else it draws without snapping
      const f = this.picked();
      if (this.move || this.mode === 'points' || (f && (this.handleAt(f, ev) >= 0 || this.segmentAt(f, ev)))) return false;
    }
    if (this.redraw) {
      const q = this.editTarget() && this.vp.sitePoint(ev, this.ed.house?.site);
      if (!q) return false;
      this.sketch = [[q[0], q[1]]];
      this.redrawing = true;
      return true;
    }
    const f = this.picked();
    const i = f ? this.handleAt(f, ev) : -1;
    if (f && i >= 0) {
      this.grab = { index: i, to: f.points[i] };
      return true;
    }
    const k = f && !ev.altKey && !this.gateMode ? this.edgeAt(f, ev) : -1;
    if (f && k >= 0) {
      const q = this.vp.sitePoint(ev, this.ed.house?.site);
      if (q) { this.edge = { k, from: [q[0], q[1]], by: 0 }; return true; }
    }
    // #355: a press on the selected feature itself (the one picked there, not a bed on top of a lawn) moves it whole;
    // a press with Shift is the selection's (#209: the box, adding), Shift during the drag keeps to an axis
    if (this.move && this.bodyDrags && f && !f.bound && !ev.shiftKey) {
      const q = this.vp.sitePoint(ev, this.ed.house?.site);
      if (q && this.ed.house && sitePick(this.ed.house, [q[0], q[1]], this.tol(6)) === f.uid) {
        this.body = { from: [q[0], q[1]], by: [0, 0] };
        return true;
      }
    }
    // #92: a rectangle or a freehand sketch starts where the press is (a handle of the selection wins)
    if (this.mode === 'points' || (this.mode === 'rect' && this.kind !== 'areas')) return false;
    if (this.mode === 'rect') {
      const p = this.rectPoint(ev);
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
      this.ov.tag('site-len', pairText(w, d), this.at3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.06), 'dim');
    }
  }

  drag(ev: PointerEvent): void {
    if (this.widths?.dragging) return this.widths.drag(ev);
    if (this.sketch) {
      const p = this.vp.sitePoint(ev, this.ed.house?.site);
      if (p) this.sketch.push([p[0], p[1]]);
      this.ov.track(ev);
      // #195: the marker shows where the end of the sketch would snap to (Alt: nowhere)
      const near = p && !ev.altKey ? snapCorner([p[0], p[1]], siteTargets(this.snapSite), this.tol(8)) : null;
      this.showSnap(near ? { p: near.p, kind: 'none' } : null);
      return this.showSketch();
    }
    if (this.rect) {
      const p = this.rectPoint(ev);
      if (p) this.rect.to = p;
      this.ov.track(ev);
      this.showSnap(p ? { p, kind: 'none' } : null);
      return this.showSketch();
    }
    const f = this.picked();
    if (this.body && f) {
      const q = this.vp.sitePoint(ev, this.ed.house?.site);
      if (!q) return;
      // the offset in grid steps (Alt: free), so a feature on the grid stays on it
      const step = ev.altKey ? 0 : this.ed.gridStep, snap = (v: number) => r3(step > 0 ? Math.round(v / step) * step : v);
      const to = ev.shiftKey ? onAxis(this.body.from, [q[0], q[1]]) : q;
      this.body.by = [snap(to[0] - this.body.from[0]), snap(to[1] - this.body.from[1])];
      const [dx, dy] = this.body.by;
      this.ov.track(ev);
      this.ov.set('site-grab', polyline(f.points.map((p) => this.at3([p[0] + dx, p[1] + dy], 0.08)), ACCENT, f.closed));
      this.ed.live(dx || dy ? [this.pointsCommand(f, f.points.map((p) => [r3(p[0] + dx), r3(p[1] + dy)]))] : []);
      this.ov.tag('site-len', t('moved {length}', { length: showLength(Math.hypot(dx, dy)) }), this.at3([q[0], q[1]], 0.08), 'dim');
      return;
    }
    if (this.edge && f) {
      const q = this.vp.sitePoint(ev, this.ed.house?.site), m = this.edgeMids(f).find((e) => e.k === this.edge!.k);
      if (!q || !m) return;
      // across the edge only, in grid steps (Alt: free)
      const step = ev.altKey ? 0 : this.ed.gridStep, along = (q[0] - this.edge.from[0]) * m.n[0] + (q[1] - this.edge.from[1]) * m.n[1];
      const by = r3(step > 0 ? Math.round(along / step) * step : along), pts = by ? this.pushed(f, m.k, by) : f.points;
      this.ov.track(ev);
      if (typeof pts === 'string') { this.ov.tag('site-len', pts, this.at3([q[0], q[1]], 0.08), 'dim'); return; }
      this.edge.by = by;
      this.ov.set('site-grab', polyline(pts.map((p) => this.at3(p, 0.08)), ACCENT, f.closed));
      this.ed.live(by ? [this.pointsCommand(f, pts)] : []);
      this.ov.tag('site-len', (by > 0 ? '+' : by < 0 ? '−' : '') + showLength(Math.abs(by)), this.at3([m.at[0] + m.n[0] * by, m.at[1] + m.n[1] * by], 0.08), 'dim');
      return;
    }
    if (!this.grab || !f) return;
    const o = f.points[this.grab.index]!, p = this.axis(this.point(ev, { uid: f.uid, index: this.grab.index }), ev, [o[0], o[1]]);
    if (!p) return;
    this.grab.to = p;
    this.ov.track(ev);
    this.showSnap({ p, kind: 'none' });
    if (f.bound) {      // #764: the end moves along the flight; the live house shows where it comes to
      this.ed.live([this.endCommand(f, this.grab.index, p)]);
      return;
    }
    const pts = f.points.map((q, i) => i === this.grab!.index ? p : q);
    this.ov.set('site-grab', polyline(pts.map((q) => this.at3(q, 0.08)), ACCENT, f.closed));
    this.ed.live([this.pointsCommand(f, pts.map((q) => [q[0], q[1]]))]);
  }
  private endCommand(f: { index: number }, point: number, to: P): EditCommand { return { op: 'railing.point', railing: `site.features[${f.index}]`, point, to: [r3(to[0]), r3(to[1])] } as EditCommand; }
  /** The command that gives f these points (as many as it has: a ramp keeps its levels). */
  private pointsCommand(f: Pick<Picked, 'kind' | 'index'>, points: P[], levels?: number[]): EditCommand {
    const pts = points.map((p) => [p[0], p[1]]);
    if (f.kind === 'ramp') return { op: 'ramp.set', ramp: `site.ramps[${f.index}]`, points: pts, ...(levels ? { levels } : {}) } as EditCommand;
    if (f.kind === 'terrain') return { op: 'terrain.line.set', line: `site.terrain.lines[${f.index}]`, points: pts } as EditCommand;
    return { op: 'feature.set', feature: `site.features[${f.index}]`, points: pts } as EditCommand;
  }

  /** #771: Alt-click on the selected ramp or contour line in the Select tool: on a point removes it, on a
   *  segment adds one (else the Alt-click is the Select tool's: what is under the pointer, in turn). */
  altEdit(ev: PointerEvent): boolean {
    const f = this.picked();
    if (!f || f.kind === 'feature' || this.pts.length) return false;
    const i = this.handleAt(f, ev);
    if (i >= 0) { this.removePoint(f, i); return true; }
    if (!this.segmentAt(f, ev)) return false;
    this.insertPoint(f, ev);
    return true;
  }

  up(ev: PointerEvent, moved: boolean): void {
    if (this.widths?.dragging) return this.widths.up(ev, moved);
    if (this.sketch || this.rect) return this.endShape(moved, ev.altKey);
    const g = this.grab, f = this.picked(), body = this.body, edge = this.edge;
    this.grab = null;
    this.body = null;
    this.edge = null;
    this.ov.clear('site-grab');
    if (edge) {
      this.ov.tag('site-len', null);
      if (!f || !moved || !edge.by) return this.handles();
      // one command, one undo step (#747); a ramp's or contour line's points pushed the same way (#771)
      if (f.kind !== 'feature') { const pts = this.pushed(f, edge.k, edge.by); if (typeof pts !== 'string') this.run(this.pointsCommand(f, pts)); return; }
      this.run({ op: 'feature.push', feature: `site.features[${f.index}]`, edge: edge.k, by: edge.by } as EditCommand);
      return;
    }
    if (body) {
      this.ov.tag('site-len', null);
      const [dx, dy] = body.by;
      if (!f || !moved || (!dx && !dy)) return this.handles();
      // one command, one undo step: every point moved by the same offset (gates sit along the line, so they move with it)
      this.run(this.pointsCommand(f, f.points.map((q) => [r3(q[0] + dx), r3(q[1] + dy)])));
      return;
    }
    if (!g || !f || !moved) return this.handles();
    if (dist(g.to, f.points[g.index]) < 1e-6) return this.handles();
    if (f.bound) { this.run(this.endCommand(f, g.index, g.to)); return; }
    this.run(this.pointsCommand(f, f.points.map((q, i) => i === g.index ? [g.to[0], g.to[1]] : [q[0], q[1]])));
  }

  click(ev: PointerEvent): void {
    const f = this.picked();
    if (this.gateMode && f && !this.pts.length) return this.addGate(f, ev);
    if (ev.altKey && !this.pts.length) {
      if (!f) return this.ov.note(t('Select a feature{key} first, then Alt-click its points.', { key: inBrackets('tool:select') }), 'info', 3000);
      if (f.bound) return this.ov.note(t('A railing on a stair follows the flight: drag its ends along it.'), 'info', 3000);
      const i = this.handleAt(f, ev);
      if (i >= 0) return this.removePoint(f, i);
      return this.insertPoint(f, ev);
    }
    const p = this.axis(this.point(ev), ev, this.pts.at(-1));
    if (!p) return;
    if (this.pts.length && dist(this.pts[this.pts.length - 1], p) < 1e-4) return;
    this.pts.push(p);
    this.handles();
    this.preview();
  }

  dblclick(): void { this.finish(); }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.pts.length) { this.finish(); return true; }
    if (e.key === 'Escape' && this.redraw) { this.redraw = this.redrawing = false; this.sketch = null; this.ov.clear('site-sketch'); this.barSync?.(); return true; }
    if (e.key === 'Escape' && this.widths?.dragging) { this.widths.cancel(); return true; }
    if (e.key === 'Escape' && (this.pts.length || this.grab)) { this.pts = []; this.grab = null; this.ov.clear('site-'); this.handles(); return true; }
    if (e.key === 'Backspace' && this.pts.length) { this.pts.pop(); this.preview(); this.handles(); return true; }
    return false;
  }

  /** #92: the rectangle or the freehand sketch, let go: an area of the chosen type, one step of undo. */
  private endShape(moved: boolean, free = false): void {
    if (this.redrawing) return this.endRedraw(moved);
    const sketch = this.sketch, rect = this.rect;
    this.sketch = null;
    this.rect = null;
    this.ov.clear('site-sketch');
    this.ov.tag('site-len', null);
    this.showSnap(null);
    if (!moved) return this.ov.note(this.mode === 'rect' ? t('Drag from one corner to the opposite one.') : t('Drag to sketch the outline.'), 'info', 2500);
    let pts: P[] = [];
    if (rect) {
      const { from: a, to: b } = rect;
      if (Math.abs(b[0] - a[0]) < 0.05 || Math.abs(b[1] - a[1]) < 0.05) return this.ov.note(t('Drag a larger rectangle.'), 'info', 2500);
      pts = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
    } else if (sketch) {
      // the simplification's reach is a few screen pixels: zoomed out, fewer corners
      const tol = Math.max(0.02, this.tol(4));
      if (this.isLine) {
        pts = freehandLine(sketch, tol);
        if (!pts.length) return this.ov.note(t('That sketch is too short; drag along the line.'), 'warning', 3000);
        // #195: the ends and each bend snap to nearby points and edges (Alt: none)
        if (!free) pts = snapSketch(pts, siteTargets(this.snapSite), this.tol(8), false);
        if (pts.length < 2) return this.ov.note(t('That sketch is too short; drag along the line.'), 'warning', 3000);
      } else {
        pts = freehandOutline(sketch, tol);
        if (!pts.length) return this.ov.note(t('That sketch has no area; drag round the outline.'), 'warning', 3000);
        if (!free) pts = snapSketch(pts, siteTargets(this.snapSite), this.tol(8), true);
        if (pts.length < 3) return this.ov.note(t('That sketch has no area; drag round the outline.'), 'warning', 3000);
      }
      if (!this.isLine && selfCrossing(pts)) return this.ov.note(t('The outline crosses itself; sketch it again without crossing.'), 'warning', 3500);
    }
    this.pts = pts;
    this.finish();
    if (this.pts.length) { this.pts = []; this.handles(); }    // refused: the message is showing; drop the draft
  }

  /** #196: the sketch of a Redraw, let go: it replaces the selected feature's points, one undo step. */
  private endRedraw(moved: boolean): void {
    const sketch = this.sketch, f = this.editTarget();
    this.sketch = null;
    this.redrawing = false;
    this.ov.clear('site-sketch');
    if (!moved || !sketch || !f) return void this.ov.note(t('Drag to sketch the new shape.'), 'info', 2500);
    const line = this.isLineOf(f), tol = Math.max(0.02, this.tol(4));
    const pts = line ? freehandLine(sketch, tol) : freehandOutline(sketch, tol);
    if (!pts.length) return void this.ov.note(line ? t('That stroke is too short; drag along the new line.') : t('That sketch has no area; drag round the outline.'), 'warning', 3000);
    if (!line && selfCrossing(pts)) return void this.ov.note(t('The outline crosses itself; sketch it again without crossing.'), 'warning', 3500);
    if (this.run({ op: 'feature.set', feature: `site.features[${f.index}]`, points: pts })) { this.redraw = false; this.barSync?.(); }
  }

  /** Make the draft a feature: one step of undo. */
  private finish(): void {
    if (this.pts.length < this.minPoints) {
      if (this.pts.length) this.ov.note(t('A {type} needs at least {n} points.', { type: featureWord(this.type).toLowerCase(), n: this.minPoints }), 'warning', 3000);
      return;
    }
    const entry: Record<string, unknown> = { op: 'feature.add', type: this.type, points: this.pts.map((p) => [p[0], p[1]]) };
    const w = parseFloat(this.width);
    if (this.isLine && w > 0 && w !== this.def.width) entry.width = w;
    if (this.steps && STEPPED.includes(this.type)) entry.steps = this.steps;
    if (this.style && this.type === 'fence') entry.style = this.style;
    if (this.type === 'railing') {
      // #762: where it stands (on a deck, a balcony's slab, the floor or the garden), its style and height
      Object.assign(entry, railingRest(this.ed.house, this.pts, this.vp.site ? null : this.floorId));
      if (this.railStyle) entry.style = this.railStyle;
      const h = parseFloat(this.railHeight);
      if (h > 0 && h !== 1) entry.height = h;
    }
    const known = new Set(this.featureUids());
    if (!this.run(entry as EditCommand)) return;
    this.pts = [];
    this.ov.clear('site-');
    const uid = this.featureUids().find((u) => !known.has(u));    // the new feature (not always the last one)
    if (uid) { this.selecting = true; this.ed.select(this.ed.selectionFrom({ uid })); this.selecting = false; this.fresh = uid; }
    this.handles();
  }

  private featureUids(): string[] {
    const raw = this.ed.raw, map = uids(raw);
    return (raw.site?.features ?? []).map((_: unknown, i: number) => map.get(uidKey('site', 'features', i)) ?? '');
  }

  private removePoint(f: Picked, i: number): void {
    const min = this.isLineOf(f) && !(f.kind === 'terrain' && f.closed) ? 2 : 3;
    const word = f.kind === 'ramp' ? t('Ramp') : f.kind === 'terrain' ? (f.raw.flat ? t('Pad') : t('Contour line')) : featureWord(String(f.raw.type));
    if (f.points.length <= min) return this.ov.note(t('A {type} keeps at least {n} points. Delete the feature instead.', { type: word.toLowerCase(), n: min }), 'warning', 3000);
    if (f.kind === 'ramp') {
      const r = removeRampPoint(f.points, this.levels(f), i);
      if (r) this.run(this.pointsCommand(f, r.points, r.levels));
      return;
    }
    this.run(this.pointsCommand(f, f.points.filter((_, k) => k !== i)));
  }

  /** A ramp's levels, one per point. */
  private levels(f: Picked): number[] { return Array.isArray(f.raw.levels) ? f.raw.levels.map(Number) : f.points.map(() => 0); }

  private isLineOf(f: Picked): boolean { return f.kind !== 'feature' || FEATURE_TYPES[f.raw.type as keyof typeof FEATURE_TYPES]?.shape === 'line'; }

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
    if (!s) return this.ov.note(t('Alt-click closer to a segment.'), 'info', 2500);
    const p = this.pointOn(s, f, ev);
    if (f.kind === 'ramp') {
      const r = insertRampPoint(f.points, this.levels(f), s.after, p);
      this.run(this.pointsCommand(f, r.points, r.levels));
      return;
    }
    const pts = [...f.points];
    pts.splice(s.after + 1, 0, p);
    this.run(this.pointsCommand(f, pts));
  }

  /** The new point: where the pointer is, on the grid, unless that leaves the segment (then the foot). */
  private pointOn(s: { foot: P }, _f: Picked, ev: PointerEvent): P {
    const g = this.point({ clientX: ev.clientX, clientY: ev.clientY, altKey: false, shiftKey: false } as PointerEvent);   // Alt is the click that adds it
    return g && dist(g, s.foot) < this.tol(14) ? g : s.foot;
  }

  private addGate(f: Picked, ev: PointerEvent): void {
    if (!GATED.includes(String(f.raw.type))) return this.ov.note(t('Gates go in a fence, hedge or garden wall.'), 'info', 3000);
    const s = this.segmentAt(f, ev);
    if (!s) return this.ov.note(t('Click closer to a segment of the selected line.'), 'info', 2500);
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
    if (!ok) this.ov.note(message || t('the change was refused'), 'error', 6000);
    else this.ov.clearNote();
    return ok;
  }
}

export function makeSiteTools(ed: Editor): Record<string, Tool> {
  return Object.fromEntries((['paths', 'fences', 'areas', 'railings'] as SiteKind[]).map((k) => [k, new SiteTool(ed, k)]));
}
