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
import type { Editor } from './editor.ts';
import { ACCENT, polyline } from './overlay.ts';
import { dist, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { WallTool } from './tool-walls.ts';
import { WallHandles } from './tool-wall-handles.ts';
import { OpeningTool } from './tool-openings.ts';
import { RoomTool } from './tool-rooms.ts';
import { PaintTool } from './tool-paint.ts';
import { OpeningSlider, openingUnder } from './tool-opening-drag.ts';
import { SiteTool } from './tool-site.ts';
import { BoxSelect } from './tool-group.ts';
import { cycleAt, toggle } from './selection-actions.ts';

export { MoveTool, Tool, WallTool, OpeningTool, RoomTool, PaintTool };

// --- Select ----------------------------------------------------------------------------------

export class SelectTool extends Tool {
  readonly name = 'select';
  readonly hint = 'Click a wall, an opening, a room or an item to select it. Drag a selected wall\'s handles to move its ends or all of it (tap an end to type a length). Drag a selected door or window to slide it along its wall, a selected garden feature to move it, its points to reshape it. Shift-click adds, Shift-drag in the plan selects a box, Alt-click takes the next object underneath. Drag to orbit, wheel to zoom, right-drag to pan.';
  readonly slider = new OpeningSlider(this.ed, (cmds) => this.commit(cmds));
  /** A selected garden feature (path, road, fence, lawn ...) shows its points and they drag here too (#173), as in the Site tools. */
  private readonly points = new SiteTool(this.ed, 'paths', true);   // #355: and a drag on the selected feature moves it whole
  private grabbing = false;
  readonly box = new BoxSelect(this.ed);
  /** A selected wall's ends and middle drag (#354). */
  private readonly handles = new WallHandles(this.ed, (cmds) => this.commit(cmds));

  activate(): void { super.activate(); this.points.activate(); this.handles.show(true); }

  /** The selected opening under the pointer (a drag slides it, #49). */
  private selectedOpeningUnder(ev: PointerEvent): { src: string; j: number } | null {
    const s = this.ed.selection;
    if (s?.kind !== 'opening') return null;
    const o = openingUnder(this.ed, ev);
    return o && o.src === s.wall && o.j === s.index ? o : null;
  }
  hover(ev: PointerEvent): void {
    if (this.ed.selection?.kind === 'wall') { if (!this.handles.hover(ev)) this.vp.el.style.cursor = ''; return; }
    if (this.ed.selection?.kind !== 'opening') { this.vp.el.style.cursor = ''; return; }
    this.vp.el.style.cursor = this.selectedOpeningUnder(ev) ? 'ew-resize' : '';
  }
  down(ev: PointerEvent): boolean {
    this.ov.clearNote();
    this.grabbing = !this.box.armed && this.points.down(ev);
    if (this.grabbing) return true;
    if (!this.box.armed && this.handles.down(ev)) return true;
    const o = this.selectedOpeningUnder(ev);
    if (o && !this.box.armed) return this.slider.begin(o.src, o.j, ev);
    return this.box.begin(ev);
  }
  drag(ev: PointerEvent): void { if (this.handles.dragging) this.handles.drag(ev); else if (this.grabbing) this.points.drag(ev); else if (this.box.active) this.box.move(ev); else this.slider.move(ev, this.tol(10)); }
  up(ev: PointerEvent, moved: boolean): void {
    if (this.handles.dragging) return this.handles.up(ev, moved);
    if (this.grabbing) { this.grabbing = false; return this.points.up(ev, moved); }
    if (this.box.active) { if (moved) return this.box.end(); this.box.cancel(); return this.click(ev); }
    if (!moved) { this.slider.cancel(); return this.click(ev); }
    this.slider.end(true);
  }
  cancel(): void { this.grabbing = false; this.handles.cancel(); this.box.cancel(); this.points.cancel(); this.slider.cancel(); }
  deactivate(): void { this.handles.show(false); this.grabbing = this.box.armed = false; this.box.cancel(); this.points.deactivate(); this.slider.cancel(); this.vp.el.style.cursor = ''; super.deactivate(); }
  click(ev: PointerEvent): void {
    if (ev.altKey) return cycleAt(this.ed, ev);
    const s = this.ed.pickSelection(ev);
    if (!ev.shiftKey) this.ed.select(s); else if (s) toggle(this.ed, s);
  }
}

// --- Measure -----------------------------------------------------------------------------------

export class MeasureTool extends Tool {
  get guidance() {
    const n = this.pts.length;
    return { step: this.done ? 'Temporary measurement. Start a new measurement or clear this one.' : !n ? 'Choose a start point.' :
      n === 1 ? 'Choose an end point.' : 'Add a point or finish measuring.',
      finish: n > 1 && !this.done, cancel: n > 0 };
  }
  readonly name = 'measure';
  readonly hint = 'Temporary measurement, never saved. Click points to measure a chain of distances and its total (snaps to wall ends, faces and the grid). Double-click or Enter ends, Escape clears. Never changes the house.';
  private pts: P[] = [];
  private done = false;

  hover(ev: PointerEvent): void {
    const s = this.snap(ev);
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
      if (pts.length > 2) this.ed.overlay.label('tool-measure-' + i, d.toFixed(3) + ' m', this.at3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.05),
        { className: 'dim', span: [this.at3(a, 0.05), this.at3(b, 0.05)] });
    }
    if (pts.length < 2) return;
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const text = pts.length > 2 ? `total ${total.toFixed(3)} m · ${pts.length - 1} parts`
      : `${total.toFixed(3)} m  (Δx ${Math.abs(b[0] - a[0]).toFixed(2)}, Δy ${Math.abs(b[1] - a[1]).toFixed(2)})`;
    this.ed.overlay.label('tool-measure', text, this.at3(pts.length > 2 ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.05));
  }

  /** The measured points and total (for checks; nothing of it is stored in the house). */
  get measured(): { points: P[]; total: number } {
    let total = 0;
    for (let i = 1; i < this.pts.length; i++) total += dist(this.pts[i - 1], this.pts[i]);
    return { points: this.pts.map(p => [p[0], p[1]] as P), total };
  }

  click(ev: PointerEvent): void {
    const s = this.snap(ev);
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
  const list = [new SelectTool(ed), new MoveTool(ed), new WallTool(ed), new OpeningTool(ed), new RoomTool(ed), new PaintTool(ed), new MeasureTool(ed), new DimensionTool(ed), new DevicesTool(ed), new RoofTool(ed)];
  (list as Tool[]).push(new StairTool(ed), new GuideTool(ed));
  return Object.fromEntries(list.map((t) => [t.name, t]));
}
