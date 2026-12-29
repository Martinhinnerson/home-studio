import { showLength, displayUnits, saidIn } from '../core/display-units.ts';
import { written } from './shortcuts.ts';
import { DimensionTool } from './tool-dimension.ts';
import { GuideTool } from './tool-guides.ts';
import { DevicesTool } from './tool-devices.ts';
import { StairTool } from './tool-stair.ts';
import { RoofTool } from './tool-roof.ts';
// The editor's tools. Each reacts to the pointer over the viewport: a tap (click), a drag it takes
// (down returns true: the camera stays put), hovering, and keys. They change the house only through
// editor.edit(): the walls, openings and rooms tools (tool-walls.ts, tool-openings.ts, tool-rooms.ts)
// through the command layer (applyCommands), one undo step per commit.

import { MoveTool } from './tool-move.ts';
import type { Editor, Selection } from './editor.ts';
import { ACCENT, polyline } from './overlay.ts';
import { dist, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { WallTool } from './tool-walls.ts';
import { WallHandles } from './tool-wall-handles.ts';
import { VoidHandles } from './tool-void-handles.ts';
import { BlockHandles } from './tool-block-handles.ts';
import { SizeHandles } from './tool-size-handles.ts';
import { RoofHandles } from './tool-roof-handles.ts';
import { WallTopHandle } from './tool-wall-top.ts';
import { nudgeRoof, turnRoof, turnRoofCommands } from './roof-actions.ts';
import { OpeningTool } from './tool-openings.ts';
import { RoomTool } from './tool-rooms.ts';
import { PaintTool } from './tool-paint.ts';
import { SiteTool } from './tool-site.ts';
import { BoxSelect } from './tool-group.ts';
import { cycleAt, toggle } from './selection-actions.ts';
import { isSurface } from './selection-draw.ts';
import { RailingGapHandles } from './tool-railing-gaps.ts';
import { refOf } from './selection-set.ts';
import { autoDims } from './plan-autodims.ts';
import { typeLength } from './type-length.ts';
import { sectionLines } from './section-line.ts';
import { parcelView } from './parcel-view.ts';
import { siteBuildings } from './site-building.ts';
import { SectionTool } from './tool-section.ts';
import { HiddenTool } from './tool-hidden.ts';
import { t } from './i18n.ts';
import { pointEdit } from './point-edit.ts';
import type { EditCommand } from './commands.ts';
import { buildingUnder } from './building-view.ts';

export { MoveTool, Tool, WallTool, OpeningTool, RoomTool, PaintTool };

// --- Select ----------------------------------------------------------------------------------

export class SelectTool extends MoveTool {
  readonly name = 'select';
  readonly hint = t('Click to select, then drag to move: furniture, lamps, stairs, doors and windows (along their wall) and, in the plan, walls. Shift keeps to an axis, Alt turns snapping off, {mod} copies. A drag on anything that is not selected never moves it: in the plan it draws a selection square (hold Space and drag to move the view), in 3D it moves the view. Drag the ring to turn. Arrows nudge; Enter types a distance to a wall. Floors and ground: double-click selects one (or click a room’s name). Shift-click adds, Shift-drag adds a square to the selection, Alt-click takes the next object underneath.', { mod: written('Mod') });
  /** A selected garden feature (path, road, fence, lawn ...) shows its points and they drag here too (#173), as in the Site tools. */
  private readonly points = new SiteTool(this.ed, 'paths', true);   // #355: and a drag on the selected feature moves it whole
  private grabbing = false;
  readonly box = new BoxSelect(this.ed);
  /** A selected wall's ends and middle drag (#354). */
  private readonly handles = new WallHandles(this.ed, (cmds) => this.commit(cmds));
  /** A selected floor opening's corners and sides (#494). */
  private readonly openings = new VoidHandles(this.ed, () => this.handling);
  /** The sides of selected furniture, the jambs of a selected door or window (#218). */
  private readonly sizes = new SizeHandles(this.ed, () => this.handling, this.slider);
  /** The faces of a selected solid block (#223). */
  private readonly blocks = new BlockHandles(this.ed, () => this.handling);
  /** The top of a selected low wall, in 3D (#908). */
  private readonly wallTop = new WallTopHandle(this.ed, () => this.handling);
  /** A selected roof's sides, ridge, eaves and what is on it, at the roof level (#872). */
  private readonly roofs = new RoofHandles(this.ed, () => this.handling && this.vp.roof, true);
  readonly gaps = new RailingGapHandles(this.ed, () => this.handling);      // a deck railing's openings (#847)
  private handling = false;
  /** What was selected before the press: an Alt-click goes on from there. */
  private before: Selection[] = [];
  /** The pointer's last place, waiting for the next frame to be outlined. */
  private over: PointerEvent | null = null;

  private readonly buildings = siteBuildings(this.ed);    // #601: a detached building moves as one thing on the site plan
  activate(): void { super.activate(); this.points.activate(); this.handles.show(true); this.handling = true; }

  /** A floor or the ground is not a thing to the Select tool (#366), except at the Site level, or a room when the
   *  plan's layers say rooms are picked first. */
  private passes(s: Selection | null): boolean { return !this.vp.site && isSurface(this.ed, s) && !(s!.kind === 'room' && this.vp.activeLayer === 'rooms'); }
  /** What a click here takes: a floor or ground surface is as empty space, but a room's name tag takes its room. */
  private target(ev: PointerEvent | MouseEvent): Selection | null {
    const s = this.ed.pickSelection(ev), room = this.ed.overlay.roomTagAt(ev.clientX, ev.clientY);
    if (s && !this.passes(s) && !(s.kind === 'void' && room)) return s;     // a room's name over an opening is the room's
    return room ? this.ed.selectionFrom({ src: room }) : null;
  }

  /** What a right click takes (#332): as a click, but a floor or the ground too. */
  thingAt(ev: MouseEvent): Selection | null {
    if (!this.vp.roof && this.ed.selected.length === 1 && pointEdit(this.ed)?.under(ev)) return this.ed.selection;      // a point or edge of it (#848)
    return this.vp.roof ? this.ed.pickSelection(ev) : this.target(ev as PointerEvent) ?? this.ed.pickSelection(ev);
  }
  /** R and the menu turn the selected garden thing too (#850). */
  turnSelected(deg: number): void { if (turnRoof(this.ed, deg)) return; if (!pointEdit(this.ed)?.turnable()) super.turnSelected(deg); else pointEdit(this.ed)!.turn(deg); }
  turnedCommands(deg: number): EditCommand[] { const roof = turnRoofCommands(this.ed, deg); if (roof.length) return roof; return this.points.turnCommands(deg) ?? super.turnedCommands(deg); }

  /** At the roof level: a roof, or a thing in the garden (a deck, its railing), but not the ground (#847). */
  private roofTarget(ev: PointerEvent): Selection | null { const s = this.ed.pickSelection(ev); return this.passes(s) ? null : s; }

  private isSelected(s: Selection): boolean {
    return this.ed.selected.some((x) => refOf(x) === refOf(s));
  }
  /** Whether a drag also moves what is not selected (Settings, off by default). */
  static dragsAny = false;
  /** May a drag from here move `s`? Only once it is selected (#483): a drag that starts on anything else is as on
   *  empty floor (a selection square, or the view), so it never moves a thing. With the setting on: anything in the plan, and things in
   *  3D; by touch never, and in 3D not walls and openings, for there most of the screen is something. */
  private grabs(s: Selection, ev: PointerEvent): boolean {
    if (this.isSelected(s) || (s.kind === 'opening' && this.isSelected({ ...s, kind: 'wall', src: s.wall }) && this.ed.selected.length > 1)) return true;
    if (!SelectTool.dragsAny || ev.pointerType === 'touch') return false;
    return s.kind === 'item' || this.vp.mode === 'plan';
  }
  /** A finger held on a thing that is not selected: select it, so that the same press can move it. */
  holdPress(ev: PointerEvent): boolean {
    const s = !this.vp.roof && this.target(ev);
    if (!s || this.passes(s) || this.isSelected(s) || this.ed.states.isLocked(s.path)) return false;
    this.ed.select(s);
    return this.down(ev);
  }
  protected canGrab(ev: PointerEvent): boolean {
    if (this.vp.mode !== 'plan') return false;
    const s = this.ed.pickSelection(ev);
    return !!s && !ev.shiftKey && !this.passes(s) && this.grabs(s, ev) && !this.ed.states.isLocked(s.path) && (['item', 'wall', 'stair', 'void'].includes(s.kind) || this.group.takes(s));
  }
  hover(ev: PointerEvent): void {
    if (this.vp.roof) return this.roofs.hovering(ev) || this.points.hovering(ev) ? this.leave() : this.ed.hover(this.roofTarget(ev));
    if (this.handles.hover(ev) || this.openings.hovering(ev) || this.sizes.hovering(ev) || this.blocks.hovering(ev) || this.wallTop.hovering(ev) || this.points.hovering(ev)) return this.leave();
    super.hover(ev);
    // once a frame: in 3D each look under the pointer casts a ray through the model
    if (!this.over) requestAnimationFrame(() => {
      const at = this.over;
      this.over = null;
      if (!at) return;
      const object = this.target(at);
      this.ed.hover(object);
      if (!object && this.buildings.at(at)) return void (this.vp.el.style.cursor = 'move');
      const line = sectionLines(this.ed)?.hover(object ? null : at);
      if (autoDims(this.ed)?.hover(object || line ? null : at) || line || this.tagAt(at)) this.vp.el.style.cursor = 'pointer';
    });
    this.over = ev;
  }
  leave(): void { this.over = null; this.ed.hover(null); autoDims(this.ed)?.hover(null); sectionLines(this.ed)?.hover(null); }

  down(ev: PointerEvent): boolean {
    // the roof level: a tap takes a roof or a garden thing, a drag moves the view unless it starts on the selected
    // roof or a handle of it (#872), or on a handle of the selected deck or railing (#847)
    if (this.vp.roof) { if (this.roofs.down(ev)) { this.leave(); return true; } this.points.bodyDrags = false; return (this.grabbing = !ev.shiftKey && this.vp.mode !== 'plan' && this.points.down(ev)); }
    this.ov.clearNote();
    this.leave();
    this.before = this.ed.selected;
    // Shift at the press is about what is selected: a box in the plan, or adding with a click
    // (a point of the selected garden thing, or an end of the selected wall, is dragged straight with it, #849)
    if (ev.shiftKey && !this.box.armed) {
      if (this.points.onPoint(ev)) return (this.grabbing = this.points.down(ev));
      if (this.handles.down(ev)) return true;
    }
    if (ev.shiftKey || this.box.armed) return this.box.begin(ev);
    // what nothing takes starts a selection square (#773), or leaves the drag to the view
    return this.take(ev) || this.box.begin(ev);
  }
  /** A press on a handle or on something that drags. */
  private take(ev: PointerEvent): boolean {
    // a floor or the ground selected from a floor view does not move with a drag (#366)
    this.points.bodyDrags = !this.passes(this.ed.selection);
    if (this.buildings.down(ev)) return true;
    if (this.openings.down(ev) || this.sizes.down(ev) || this.blocks.down(ev) || this.wallTop.down(ev)) return true;
    this.grabbing = this.points.down(ev);
    if (this.grabbing || this.handles.down(ev) || this.pressHandle(ev)) return true;
    // an end of the selected section line (#439)
    if (sectionLines(this.ed)?.down(ev, (e, anchor) => this.lock(this.snap(e), e, anchor)?.p ?? null)) return true;
    // an automatic dimension (#434), only where no object is: walls, things and name tags go first
    if (autoDims(this.ed)?.visible && !this.target(ev) && autoDims(this.ed)!.down(ev)) return true;
    const s = this.pressed(ev);
    // a floor or the ground is never dragged (in a box selection it takes the group along)
    if (!s || (this.passes(s) && this.ed.selected.length <= 1) || !this.grabs(s, ev)) return false;
    if (super.down(ev)) return true;
    if (this.vp.mode !== 'plan' || this.ed.states.isLocked(s.path)) return false;
    if (s.kind === 'wall' && this.ed.selected.length <= 1 + Number(!this.isSelected(s))) {
      this.ed.select(s);
      return this.handles.body(ev);
    }
    if (s.kind === 'stair' || s.kind === 'void' || this.group.takes(s)) {
      if (!this.isSelected(s)) this.ed.select(s);
      return this.group.begin(ev);
    }
    return false;
  }
  drag(ev: PointerEvent): void {
    if (this.roofs.dragging) return this.roofs.drag(ev);
    if (this.buildings.dragging) return this.buildings.drag(ev);
    if (sectionLines(this.ed)?.dragging) sectionLines(this.ed)!.drag(ev);
    else if (autoDims(this.ed)?.dragging) autoDims(this.ed)!.drag(ev);
    else if (this.handles.dragging) this.handles.drag(ev);
    else if (this.openings.dragging) this.openings.drag(ev);
    else if (this.sizes.dragging) this.sizes.drag(ev);
    else if (this.blocks.dragging) this.blocks.drag(ev);
    else if (this.wallTop.dragging) this.wallTop.drag(ev);
    else if (this.grabbing) this.points.drag(ev);
    else if (this.box.active) this.box.move(ev);
    else super.drag(ev);
  }
  up(ev: PointerEvent, moved: boolean): void {
    if (this.roofs.dragging) { this.roofs.up(ev, moved); if (!moved) this.click(ev); return; }
    if (this.buildings.dragging) { if (!this.buildings.up(moved)) this.click(ev); return; }
    if (sectionLines(this.ed)?.dragging) { sectionLines(this.ed)!.up(moved); return this.showSnap(null); }
    if (autoDims(this.ed)?.dragging) return autoDims(this.ed)!.up(moved);
    if (this.handles.dragging) { if (!moved && ev.shiftKey) { this.handles.cancel(); return this.click(ev); } this.handles.up(ev, moved); if (!moved && ev.altKey) this.click(ev); return; }
    if (this.openings.dragging) { this.openings.up(ev, moved); if (!moved && ev.altKey) this.click(ev); return; }
    if (this.sizes.dragging) return this.sizes.up(ev, moved);
    if (this.blocks.dragging) return this.blocks.up(ev, moved);
    if (this.wallTop.dragging) return this.wallTop.up(ev, moved);
    if (this.grabbing) { this.grabbing = false; if (!moved && ev.shiftKey) { this.points.cancel(); return this.click(ev); } return this.points.up(ev, moved); }
    if (this.box.active) { if (moved) return this.box.end(); this.box.cancel(); return this.click(ev); }
    super.up(ev, moved);
  }
  cancel(): void { this.roofs.cancel(); this.buildings.cancel(); this.grabbing = false; this.handles.cancel(); this.openings.cancel(); this.sizes.cancel(); this.blocks.cancel(); this.wallTop.cancel(); this.box.cancel(); this.points.cancel(); autoDims(this.ed)?.cancel(); sectionLines(this.ed)?.cancel(); super.cancel(); }
  deactivate(): void { this.roofs.cancel(); this.buildings.cancel(); this.buildings.pick(null); typeLength(this.ed).close(); this.leave(); this.handles.show(false); this.handling = false; this.openings.cancel(); this.sizes.cancel(); this.blocks.cancel(); this.wallTop.cancel(); this.grabbing = this.box.armed = false; this.box.cancel(); this.points.deactivate(); autoDims(this.ed)?.select(null); sectionLines(this.ed)?.select(null); super.deactivate(); }
  click(ev: PointerEvent): void {
    if (this.vp.roof) return this.ed.select(this.roofTarget(ev));
    if (ev.altKey) {
      this.ed.select(this.before[0] ?? null, this.before.slice(1));      // the press may have selected the thing on top
      if (this.points.altEdit(ev)) return;      // a point of the selected garden thing, added or removed (#771, #848)
      return cycleAt(this.ed, ev);
    }
    if (!ev.shiftKey) {
      const type = this.tagAt(ev);              // a length of the selection: type a new one (#453)
      if (type) return type();
      const object = this.target(ev);
      // the property line lies on the ground: it wins over the ground and areas, not over things (#384)
      const line = !object || isSurface(this.ed, object) || this.isArea(object) ? parcelView(this.ed).pick(ev) : null;
      if (line) { this.ed.select(null); return parcelView(this.ed).open(line); }
      // section lines and dimensions only where no object is
      if (object) { autoDims(this.ed)?.select(null); sectionLines(this.ed)?.select(null); }
      else if (sectionLines(this.ed)?.click(ev)) return void autoDims(this.ed)?.select(null);
      else if (autoDims(this.ed)?.click(ev)) return;
      return this.ed.select(object);
    }
    const s = this.ed.pickSelection(ev);        // adding is deliberate: floors and ground too
    if (s) toggle(this.ed, s);
  }
  private isArea(s: Selection): boolean {
    const f = s.path[0] === 'site' && s.path[1] === 'features' ? this.ed.house?.site.features?.[Number(s.path[2])] : null;
    return f?.shape === 'area' && f.type !== 'deck' && f.type !== 'terrace';     // those stand up from the ground (#847)
  }
  private tagAt(ev: { clientX: number; clientY: number; pointerType?: string }): (() => void) | null {
    return this.ed.overlay.clickAt(ev.clientX, ev.clientY, ev.pointerType === 'touch' ? 12 : 2);
  }
  key(e: KeyboardEvent): boolean { return nudgeRoof(this.ed, e) || this.buildings.key(e) || sectionLines(this.ed)?.key(e) || autoDims(this.ed)?.key(e) || this.points.key(e) || super.key(e); }
  dblclick(ev: MouseEvent): void {
    if (this.vp.roof) return;
    if (ev.shiftKey || ev.altKey || this.tagAt(ev)) return;
    const building = buildingUnder(this.ed, ev);                  // at the Site level, with detached buildings (#598)
    if (building !== undefined) return this.ed.openBuilding(building);
    if (!this.target(ev) && autoDims(this.ed)?.click(ev as PointerEvent)) return;
    const s = this.ed.pickSelection(ev as PointerEvent);
    if (s && this.passes(s)) this.ed.select(s);
  }
}

// --- Measure -----------------------------------------------------------------------------------

export class MeasureTool extends Tool {
  get guidance() {
    const n = this.pts.length;
    return { step: this.done ? t('Temporary measurement. Start a new measurement or clear this one.') : !n ? t('Choose a start point.') :
      n === 1 ? t('Choose an end point.') : t('Add a point or finish measuring.'),
      finish: n > 1 && !this.done, cancel: n > 0 };
  }
  readonly name = 'measure';
  readonly hint = t('Temporary measurement, never saved. Click points to measure a chain of distances and its total (snaps to wall ends, faces and the grid). Double-click or Enter ends, Escape clears. Never changes the house.');
  private pts: P[] = [];
  private done = false;

  hover(ev: PointerEvent): void {
    const s = this.lock(this.snap(ev), ev, this.done ? undefined : this.pts.at(-1), this.pts.at(-2));
    this.showSnap(s);
    if (s && this.pts.length && !this.done) this.show([...this.pts, s.p]);
  }

  private clear(): void {
    this.pts = [];
    this.done = false;
    this.ed.overlay.set('tool-measure', null);
    this.ed.overlay.clearLabels('tool-measure');
  }

  private show(pts: P[]): void {
    this.ed.overlay.set('tool-measure', polyline(pts.map(p => this.at3(p, 0.05)), ACCENT));
    this.ed.overlay.clearLabels('tool-measure');
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], d = dist(a, b);
      total += d;
      if (pts.length > 2) this.ed.overlay.label('tool-measure-' + i, showLength(d, (m) => m.toFixed(3) + ' m'), this.at3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.05),
        { className: 'dim', span: [this.at3(a, 0.05), this.at3(b, 0.05)] });
    }
    if (pts.length < 2) return;
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const text = pts.length > 2 ? saidIn(t('total {n} m · {n2} parts', { n: total.toFixed(3), n2: pts.length - 1 }), [[total.toFixed(3), total]])
      : displayUnits() === 'm' ? `${total.toFixed(3)} m  (Δx ${Math.abs(b[0] - a[0]).toFixed(2)}, Δy ${Math.abs(b[1] - a[1]).toFixed(2)})`
        : `${showLength(total)}  (Δx ${showLength(Math.abs(b[0] - a[0]))}, Δy ${showLength(Math.abs(b[1] - a[1]))})`;
    this.ed.overlay.label('tool-measure', text, this.at3(pts.length > 2 ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.05));
  }

  /** The measured points and total (for checks; nothing of it is stored in the house). */
  get measured(): { points: P[]; total: number } {
    let total = 0;
    for (let i = 1; i < this.pts.length; i++) total += dist(this.pts[i - 1], this.pts[i]);
    return { points: this.pts.map(p => [p[0], p[1]] as P), total };
  }

  click(ev: PointerEvent): void {
    const s = this.lock(this.snap(ev), ev, this.done ? undefined : this.pts.at(-1), this.pts.at(-2));
    if (!s) return;
    if (this.done) this.clear();
    if (this.pts.length && dist(this.pts[this.pts.length - 1], s.p) < 1e-4) return;
    this.pts.push(s.p);
    this.show(this.pts);
  }

  dblclick(): void { if (this.pts.length > 1) { this.done = true; this.show(this.pts); } }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.pts.length > 1 && !this.done) { this.dblclick(); return true; }
    if (e.key === 'Escape' && this.pts.length) { this.clear(); return true; }
    if (e.key === 'Backspace' && this.pts.length && !this.done) {
      this.pts.pop();
      if (this.pts.length) this.show(this.pts); else this.clear();
      return true;
    }
    return false;
  }

  deactivate(): void { this.pts = []; this.done = false; super.deactivate(); }
}

export function makeTools(ed: Editor): Record<string, Tool> {
  const list = [new SelectTool(ed), new WallTool(ed), new OpeningTool(ed), new RoomTool(ed), new PaintTool(ed), new MeasureTool(ed), new DimensionTool(ed), new DevicesTool(ed), new RoofTool(ed)];
  (list as Tool[]).push(new StairTool(ed), new GuideTool(ed), new SectionTool(ed), new HiddenTool(ed));
  return Object.fromEntries(list.map((t) => [t.name, t]));
}
