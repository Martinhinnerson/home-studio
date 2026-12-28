// Two gestures for selections of several things (#209): dragging a box round them (Select tool in the plan: a mouse
// drag on empty paper, or Shift-drag, #773) and dragging a mixed selection: walls, rooms, stairs,
// lamps and furniture together, in steps of the snap grid. Both only draw until the button is released.
import type { EditCommand } from './commands.ts';
import { displayUnits, lengthsIn, showLength } from '../core/display-units.ts';
import { Group } from 'three';
import type { Editor, Selection } from './editor.ts';
import { itemPlace } from './edits.ts';
import { ACCENT, polyline } from './overlay.ts';
import { footprints, visibleObjects } from './selection-draw.ts';
import { moveSelection, selectObjects, unlocked } from './selection-actions.ts';
import { inBox, refOf, type P } from './selection-set.ts';
import { onAxis } from './tool-base.ts';
import { toolOverlay } from './tool-overlay.ts';
import { FollowPreview } from './follow-preview.ts';
import { t } from './i18n.ts';
import { plainDrag, sayPlainDragSelects, squareMayStart } from './square-select.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

export class BoxSelect {
  /** the next drag is a box without Shift (the Selection menu's "Select by box", for touch) */
  armed = false;
  /** A plain drag takes the square's things instead of what was selected; Shift and "Add with a box" add them. */
  private adds = true;
  private from: P | null = null;
  private to: P | null = null;
  constructor(private ed: Editor) {}

  get active(): boolean { return !!this.from; }

  begin(ev: PointerEvent): boolean {
    const adds = ev.shiftKey || this.armed;
    if (!squareMayStart(this.ed) || !(adds || plainDrag(ev))) return false;
    this.adds = adds;
    this.from = this.ed.vp.floorPoint(ev);
    this.to = null;
    return !!this.from;
  }
  move(ev: PointerEvent): void {
    const p = this.ed.vp.floorPoint(ev), a = this.from;
    if (!p || !a) return;
    this.to = p;
    const z = this.ed.vp.floorZ() + 0.04, touch = p[0] < a[0];
    const ring: [number, number, number][] = [[a[0], a[1], z], [p[0], a[1], z], [p[0], p[1], z], [a[0], p[1], z]];
    this.ed.overlay.set('select-box', polyline(ring, touch ? '#0b9b6a' : ACCENT, true));
    const n = inBox(visibleObjects(this.ed), a, p, touch).length;
    toolOverlay(this.ed.vp).tag('select-box', touch ? t('{n} touched', { n }) : t('{n} inside', { n }), [p[0], p[1], z], 'plain');
  }
  /** Select what the square holds, or add it to the selection. */
  end(): void {
    const { from, to, adds } = this;
    this.cancel();
    this.armed = false;
    if (!from || !to) return;
    const found = selectObjects(this.ed, inBox(visibleObjects(this.ed), from, to, to[0] < from[0]), adds);
    if (adds) { if (!found) this.ed.toast(t('Nothing in the box. Drag to the left to take what it touches too.')); return; }
    if (!found) this.ed.select(null);
    if (!sayPlainDragSelects(this.ed) && !found) this.ed.toast(t('Nothing in the box. Hold Space and drag to move the drawing.'));
  }
  cancel(): void {
    this.from = this.to = null;
    this.ed.overlay.set('select-box', null);
    toolOverlay(this.ed.vp).clear('select-box');
  }
}

/** Several things of which some are not placed items: the item drag can't take them all. */
export function isMixed(ed: Editor): boolean {
  const all = ed.selected;
  return all.length > 1 && all.some((s) => s.kind !== 'item' || !s.uid || !itemPlace(ed.doc?.findItem(s.uid)?.item));
}

export class GroupMover {
  axis: 'x' | 'y' | null = null;
  private start: P | null = null;
  private by: P = [0, 0];
  private shapes: P[][] = [];
  private refs: string[] = [];
  readonly follows: FollowPreview;
  constructor(private ed: Editor) { this.follows = new FollowPreview(ed, 'follow-group', true); }

  get active(): boolean { return !!this.start; }

  /** One thing on a floor that drags on its own through here: a solid block, a balcony, a sensor. Garden features drag by
   *  their points (tool-site.ts), and a room's outline does not leave its walls behind (#214). */
  takes(s: Selection): boolean { return s.kind === 'entry' && s.path[0] === 'floors' && /^[^.\s]+\.(blocks|chimneys|balconies|motion|leaks|power)\[\d+\]$/.test(refOf(s)); }

  begin(ev: PointerEvent): boolean {
    const p = this.ed.vp.floorPoint(ev);
    const { free } = unlocked(this.ed);
    if (!p) return false;
    if (!free.length) { this.ed.toast(t('Everything selected is locked.')); return false; }
    this.start = p;
    this.by = [0, 0];
    this.axis = null;
    // a door or window rides on its wall: only what really moves is drawn moving
    const refs = new Set(free.map(refOf));
    this.refs = [...refs];
    this.shapes = [...footprints(this.ed, free.filter((s) => s.kind !== 'opening' || refs.has(s.wall!))).values()].flat();
    return true;
  }
  move(ev: PointerEvent): void {
    const p = this.ed.vp.floorPoint(ev), a = this.start;
    if (!p || !a) return;
    const step = ev.altKey ? 0 : this.ed.gridStep;
    const snap = (v: number) => r3(step ? Math.round(v / step) * step : v);
    const q = ev.shiftKey && !this.axis ? onAxis(a, p) : p;
    this.by = [this.axis === 'y' ? 0 : snap(q[0] - a[0]), this.axis === 'x' ? 0 : snap(q[1] - a[1])];
    const z = this.ed.vp.floorZ() + 0.05, group = new Group();
    for (const s of this.shapes) group.add(polyline(s.map(([x, y]): [number, number, number] => [x + this.by[0], y + this.by[1], z]), ACCENT, true));
    this.ed.overlay.set('group-move', group);
    const still = Math.hypot(...this.by) < 1e-4;
    const cmds: EditCommand[] = [{ op: 'group.move', refs: this.refs, by: this.by, fixed: this.ed.states.fixedWalls(this.ed.raw) }];
    if (still) this.follows.clear();
    else this.follows.show(cmds);
    this.ed.live(still ? [] : cmds);
    toolOverlay(this.ed.vp).tag('group-move', lengthsIn(t('moved {d} m', { d: Math.hypot(...this.by).toFixed(2) }), [Math.hypot(...this.by)]) + (displayUnits() === 'm' ? ` (${this.by[0].toFixed(2)}, ${this.by[1].toFixed(2)})` : ` (${showLength(this.by[0])}, ${showLength(this.by[1])})`), [p[0], p[1], z], 'plain');
  }
  end(moved: boolean): void {
    const by = this.by;
    this.cancel();
    if (moved && Math.hypot(...by) >= 1e-4) moveSelection(this.ed, by);
  }
  cancel(): void {
    this.start = null;
    this.shapes = [];
    this.follows.clear();
    this.ed.overlay.set('group-move', null);
    toolOverlay(this.ed.vp).clear('group-move');
  }
}
