// The base of the editor's tools: what every tool can react to, and the helpers they share (snapping,
// the tools' overlay, committing a command batch as one undo step).
import { displayUnits, showLength } from '../core/display-units.ts';
import type { Editor } from './editor.ts';
import { type CommandHooks, applyCommands, type EditCommand } from './commands.ts';
import { dryRun } from './tool-dry.ts';
import { runNotes } from './run-notes.ts';
import { floorId, floorWalls } from './edits.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { straightCorner, straightFrom, type Neighbours } from './straight.ts';
import { bestSnap, buildSnapContext, dist, r3, type P, type SnapCandidate, type SnapContext, type Snapped, type WallLine } from './snap.ts';
import { guideLayer } from './guide-layer.ts';
import { guideCandidates, guidesOf, snapName } from './guides.ts';
import { otherFloors } from './other-floor.ts';
import { otherFloorOf } from './other-floor-logic.ts';
import { roomShape, shapeRings } from './tool-logic.ts';
import { toolOverlay, type ToolOverlay } from './tool-overlay.ts';
import { t } from './i18n.ts';
import * as THREE from 'three';

/** A snapped pointer: the point, its old-style kind (for colours) and the ranked candidate (G03/G04). */
export type ToolSnap = Snapped & { cand?: SnapCandidate };

const SNAPPED_KIND: Record<SnapCandidate['kind'], Snapped['kind']> = {
  endpoint: 'end', intersection: 'end', midpoint: 'line', centre: 'line', perpendicular: 'line', 'on-wall-line': 'line', 'on-wall-face': 'face', extension: 'line', grid: 'grid',
  guide: 'line', 'guide-intersection': 'end',
};

/** Shift while a whole thing is moved: `p` on the line through `a` along x or y, whichever it is nearer. (Drawing point
 *  by point and dragging a point: Tool.lock and Tool.straight, #849.) */
export function onAxis(a: P, p: P): P {
  return Math.abs(p[0] - a[0]) >= Math.abs(p[1] - a[1]) ? [p[0], a[1]] : [a[0], p[1]];
}

export abstract class Tool {
  /** Alt was held when the drag began and still is: that press had a meaning of its own (detach a wall, add a corner). */
  protected pressAlt = false;
  /** One rule in every tool (#360): Alt suspends all snapping, Shift makes it straight (a point: its edges, #849; a
   *  whole thing: along x or y), Ctrl/⌘ copies. */
  protected unsnapped(ev: { altKey: boolean }): boolean {
    if (!ev.altKey) this.pressAlt = false;
    return ev.altKey && !this.pressAlt;
  }
  /** A snapped point on a straight line from `a` while Shift is held (#849): along x or y, at 45 degrees, or in line with
   *  or square to the edge that comes to `a` from `before`. */
  protected lock<S extends ToolSnap | null>(s: S, ev: { shiftKey: boolean; altKey?: boolean }, a: P | undefined, before?: P | null): S | ToolSnap {
    if (!s || !a || !ev.shiftKey) { this.showStraight(null); return s; }
    const q = straightFrom(a, s.p, before, ev.altKey ? 0 : this.ed.gridStep);
    this.showStraight([[a, q]]);
    return dist(q, s.p) < 1e-6 ? s : { p: q, kind: 'axis' };
  }
  /** The same for what can only lie along x and y (a stair, a floor opening's corner, a room dragged with its walls). */
  protected level<S extends ToolSnap | null>(s: S, ev: { shiftKey: boolean }, a: P | undefined): S | ToolSnap {
    if (!s || !a || !ev.shiftKey) return s;
    const q = onAxis(a, s.p);
    return dist(q, s.p) < 1e-6 ? s : { p: [r3(q[0]), r3(q[1])], kind: 'axis' };
  }
  /** Shift on a point between two others (one dragged, or the next one of an outline being closed): the edges beside it
   *  straight, both where both can be. */
  protected straight(p: P | null, ev: { shiftKey: boolean; altKey?: boolean }, n: Neighbours, squareOnly = false): P | null {
    if (!p || !ev.shiftKey || (!n.a && !n.b)) { this.showStraight(null); return p; }
    const got = straightCorner(p, n, this.tol(24), ev.altKey ? 0 : this.ed.gridStep, squareOnly);
    this.showStraight(got.held.map((from) => [from, got.p]));
    return got.p;
  }

  private straightShown = false;
  /** The lines a point is held to, drawn a little past it; gone when Shift or the button is let go. */
  private showStraight(lines: [P, P][] | null): void {
    if (!lines) { if (this.straightShown) { this.straightShown = false; this.ov.set('straight', null); } return; }
    const g = new THREE.Group(), past = this.tol(60);
    for (const [a, b] of lines) {
      const L = dist(a, b);
      if (L > 1e-6) g.add(polyline([this.at3(a, 0.07), this.at3([b[0] + ((b[0] - a[0]) * past) / L, b[1] + ((b[1] - a[1]) * past) / L], 0.07)], '#e040fb'));
    }
    this.ov.set('straight', g);
    if (this.straightShown) return;
    this.straightShown = true;
    const ends = ['pointerup', 'pointercancel', 'keyup', 'blur'], done = (e: Event) => {
      if (e.type === 'keyup' && (e as KeyboardEvent).key !== 'Shift') return;
      for (const x of ends) window.removeEventListener(x, done);
      this.showStraight(null);
    };
    for (const x of ends) window.addEventListener(x, done);
  }

  private snapCtx: { floor: number; grid: number; hidden: number; ctx: SnapContext } | null = null;
  private prevSnap: SnapCandidate | null = null;

  abstract readonly name: string;
  /** What is shown waits for an answer (Finish), so it stays when the pointer leaves the drawing. */
  get holdsPreview(): boolean { return false; }
  /** A drawing step can finish with Enter, cancel with Escape, or need another canvas point.
   *  `does`: what the Finish button says instead. */
  get guidance(): { step: string; finish: boolean; cancel: boolean; does?: string } | null { return null; }
  abstract readonly hint: string;
  constructor(protected ed: Editor) {
    // the snap context is rebuilt after every change of the house
    ed.on?.((what) => { if (what === 'doc') this.snapCtx = null; });
  }
  /** The drag taken is a sketch that may end where it began (a freehand outline, #92): not a cancelled drag. */
  get sketching(): boolean { return false; }
  /** Take the drag that starts here? */
  down(_ev: PointerEvent): boolean { return false; }
  drag(_ev: PointerEvent): void {}
  up(_ev: PointerEvent, _moved: boolean): void {}
  /** Abandon the drag this tool took (Escape, blur, lost pointer, out-and-back): put any preview
   *  back, change nothing, and keep drafts that are not part of the drag (a wall chain, an outline). */
  cancel(): void {}
  click(_ev: PointerEvent): void {}
  dblclick(_ev: MouseEvent): void {}
  hover(_ev: PointerEvent): void {}
  /** The pointer left the drawing. */
  pointerLeft(): void {}
  key(_e: KeyboardEvent): boolean { return false; }
  activate(): void { this.ov.tool = this.name; }
  deactivate(): void {
    globalThis.dispatchEvent?.(new Event('home-studio:tool-left'));      // Repeat's panel closes (tool-repeat.ts)
    this.ed.overlay.clearTool();
    guideLayer(this.ed).highlight([]);
    this.ov.clear();
    this.ov.clearNote();
    this.ed.live?.(null);             // what a click would have placed (#495)
  }
  options(_el: HTMLElement): void {}

  /** Guide crossings with a wall's face snap to its centre line (the wall tool: drawn walls join there). */
  protected get guidesToCentre(): boolean { return false; }

  protected get vp() { return this.ed.vp; }
  protected get ov(): ToolOverlay { return toolOverlay(this.ed.vp); }
  // What the tools snap to and take hold of leaves out what is hidden or isolated away (#375). Validation,
  // commands, joined walls, saving and exports use the whole house (ed.raw, ed.house).
  protected get walls(): WallLine[] { return this.allWalls.filter((w) => !this.ed.states.hides(w.src)); }
  /** Every wall of the floor, hidden ones too: for checks of what is there, not for snapping. */
  protected get allWalls(): WallLine[] { return floorWalls(this.ed.raw, this.vp.floor); }
  protected get snapSite() { return this.ed.shownHouse?.site; }
  protected get fz(): number { return this.vp.floorZ(); }
  protected get floorId(): string { return floorId(this.ed.raw, this.vp.floor); }
  protected tol(px = 12): number { return Math.max(0.05, px * this.vp.metresPerPixel()); }

  /** The snap reach at a floor point: `px` screen pixels there (in 3D the scale changes with depth;
   *  the camera's target is not where the pointer is). */
  protected tolAt(p: P, px = 12): number {
    if (this.vp.mode === 'plan') return px * this.vp.metresPerPixel();     // the same pixels at every zoom (#211)
    const z = this.fz, a = this.vp.toScreen([p[0], p[1], z]), bx = this.vp.toScreen([p[0] + 0.1, p[1], z]), by = this.vp.toScreen([p[0], p[1] + 0.1, z]);
    const pix = (Math.hypot(bx[0] - a[0], bx[1] - a[1]) + Math.hypot(by[0] - a[0], by[1] - a[1])) / 2;
    if (!(pix > 1e-6) || !Number.isFinite(pix)) return this.tol(px);
    return Math.min(1, Math.max(0.05, (px * 0.1) / pix));
  }

  /** The pointer on the viewed floor (house x, y). In 3D over a wall of this floor it is where the
   *  pointer meets the wall (its top or a face), not the floor seen past the wall's top (#46). */
  protected pointerPoint(ev: PointerEvent | MouseEvent): P | null {
    const p = this.vp.floorPoint(ev);
    if (this.vp.mode === 'plan' || !this.ed.ready) return p;
    const hit = this.vp.pick(ev, (x) => !!x.wallPart && x.role !== 'window');
    if (!hit || String(hit.extras.floor) !== this.floorId) return p;
    const w = this.ed.wallAtPoint(this.floorId, hit.point);
    return w ? [hit.point[0], hit.point[1]] : p;
  }

  /** The snap context of the viewed floor: its walls (house file lines), rooms and the grid. */
  protected snapContext(): SnapContext {
    const floor = this.vp.floor, grid = this.ed.gridStep, hidden = this.ed.states.version;
    const c = this.snapCtx;
    if (c && c.floor === floor && c.grid === grid && c.hidden === hidden) return c.ctx;
    const raw = this.ed.raw;
    const rooms = (raw?.floors?.[floor]?.rooms ?? []).flatMap((r: any, i: number) => {
      const s = this.ed.states.hides(`${this.floorId}.rooms[${i}]`) ? null : roomShape(r);
      return s ? shapeRings(s).map((points, k) => ({ id: `${r.key}#${k}`, points })) : [];
    });
    const ctx = buildSnapContext({ walls: this.walls, rooms, grid: grid > 0 ? grid : 0 });
    this.snapCtx = { floor, grid, hidden, ctx };
    return ctx;
  }

  /** The pointer on the floor, snapped by the ranked snap (bestSnap: wall ends, crossings, mid points,
   *  faces, room corners, construction guides, the grid); Alt: no snapping. The same point is previewed
   *  and committed. */
  protected snap(ev: PointerEvent | MouseEvent, exclude?: string | string[], anchor?: P, useGuides = true): ToolSnap | null {
    const p = this.pointerPoint(ev);
    if (!p) return null;
    if (this.unsnapped(ev)) { this.prevSnap = null; return { p: [r3(p[0]), r3(p[1])], kind: 'none' }; }
    const ctx = this.snapContext(), opts = { tolerance: this.tolAt(p), exclude: exclude === undefined ? undefined : Array.isArray(exclude) ? exclude : [exclude], anchor, previous: this.prevSnap };
    const extra = useGuides ? guideCandidates(p, guideLayer(this.ed).shown(), { ...opts, walls: ctx.walls, grid: ctx.grid.step, toCentre: this.guidesToCentre }) : [];
    if (useGuides) extra.push(...(otherFloors(this.ed)?.candidates(p, { ...opts, grid: ctx.grid.step, toCentre: this.guidesToCentre }) ?? []));      // the floor above or below (#226)
    const c = bestSnap(p, ctx, { ...opts, extra });
    this.prevSnap = c;
    if (!c) return { p: [r3(p[0]), r3(p[1])], kind: 'none' };
    return { p: [r3(c.point[0]), r3(c.point[1])], kind: SNAPPED_KIND[c.kind], cand: c };
  }

  protected showSnap(s: ToolSnap | null): void {
    const color = s?.kind === 'end' ? ACCENT : s?.kind === 'face' || s?.kind === 'line' ? '#0b9b6a' : DRAW;
    this.ed.overlay.set('tool-snap', s ? marker(this.at3(s.p, 0.02), color, this.vp.mode === 'plan' ? 5 * this.vp.metresPerPixel() : Math.max(0.04, this.tol(5))) : null);
    // candidate type and coordinate before the click (G04)
    const c = s?.cand, other = otherFloorOf(c);
    this.ov.tag('snap', s && c && c.kind !== 'grid' ? `${other ? otherFloors(this.ed)?.name(other) ?? other : snapName(c)} · ${displayUnits() === 'm' ? `${s.p[0].toFixed(2)}, ${s.p[1].toFixed(2)}` : `${showLength(s.p[0])}, ${showLength(s.p[1])}`}` : null, s ? this.at3(s.p, 0.02) : undefined, 'plain');
    guideLayer(this.ed).highlight(guidesOf(c));
  }

  protected at3(p: P, dz = 0.02): [number, number, number] {
    return [p[0], p[1], this.fz + dz];
  }

  /** Something drawn was refused: say why beside the pointer and as a toast (#464). The toast outlives the
   *  draft, which the next click, Enter or a finished rectangle clears along with the pointer's note. */
  protected refused(message: string): void {
    this.ov.note(message, 'error', 6000);
    this.ed.toast(message);
  }

  /** Commit a batch through the command layer: one undo step. A refused batch changes nothing and its
   *  message shows beside the pointer (and, for something new, as a toast); returns the changes, or null. */
  /** Why the last commit was refused, as the command said it (the note shows it in plain words, #484). */
  protected refusal = '';
  protected commit(cmds: EditCommand[], /** only for a batch this program built */ maxOps?: number,
    /** a template's names in the editor's language (#710) */ say?: CommandHooks['say']): Record<string, any>[] | null {
    this.refusal = '';
    // asked first on a copy: a refused change to something there shows once, beside the pointer
    const dry = this.ed.doc ? dryRun(this.ed.doc, cmds, maxOps, say) : null;
    if (dry && !dry.ok) {
      this.refusal = dry.message;
      if (cmds.some((c) => c.op.endsWith('.add'))) this.refused(dry.message);
      else this.ov.note(dry.message, 'error', 6000);
      return null;
    }
    let changes: Record<string, any>[] | null = null, error: Error | null = null;
    const ok = this.ed.edit((d) => {
      try { changes = applyCommands(d, cmds, false, { maxOps, say }); } catch (e) { error = e as Error; throw e; }
    });
    if (!ok) { this.refusal = (error as Error | null)?.message ?? this.ed.refusal; this.ov.note((error as Error | null)?.message ?? (this.ed.refusal || t('the change was refused')), 'error', 6000); return null; }
    this.ov.clearNote();
    const runs = runNotes(changes ?? []);       // wires and pipes a shortened wall no longer carries (#654)
    if (runs.length) this.ed.toast(runs.join(' · '));
    return changes;
  }
}
