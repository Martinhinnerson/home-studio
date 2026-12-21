// The base of the editor's tools: what every tool can react to, and the helpers they share (snapping,
// the tools' overlay, committing a command batch as one undo step).
import type { Editor } from './editor.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { dryRun } from './tool-dry.ts';
import { floorId, floorWalls } from './edits.ts';
import { ACCENT, DRAW, marker } from './overlay.ts';
import { bestSnap, buildSnapContext, r3, type P, type SnapCandidate, type SnapContext, type Snapped, type WallLine } from './snap.ts';
import { roomShape, shapeRings } from './tool-logic.ts';
import { toolOverlay, type ToolOverlay } from './tool-overlay.ts';

/** A snapped pointer: the point, its old-style kind (for colours) and the ranked candidate (G03/G04). */
export type ToolSnap = Snapped & { cand?: SnapCandidate };

const SNAPPED_KIND: Record<SnapCandidate['kind'], Snapped['kind']> = {
  endpoint: 'end', intersection: 'end', midpoint: 'line', centre: 'line', perpendicular: 'line', 'on-wall-face': 'face', extension: 'line', grid: 'grid',
};

export abstract class Tool {
  private snapCtx: { floor: number; grid: number; ctx: SnapContext } | null = null;
  private prevSnap: SnapCandidate | null = null;

  abstract readonly name: string;
  abstract readonly hint: string;
  constructor(protected ed: Editor) {
    // the snap context is rebuilt after every change of the house
    ed.on?.((what) => { if (what === 'doc') this.snapCtx = null; });
  }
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
  key(_e: KeyboardEvent): boolean { return false; }
  activate(): void { this.ov.tool = this.name; }
  deactivate(): void {
    this.ed.overlay.clearTool();
    this.ov.clear();
    this.ov.clearNote();
  }
  options(_el: HTMLElement): void {}

  protected get vp() { return this.ed.vp; }
  protected get ov(): ToolOverlay { return toolOverlay(this.ed.vp); }
  protected get walls(): WallLine[] { return floorWalls(this.ed.raw, this.vp.floor); }
  protected get fz(): number { return this.vp.floorZ(); }
  protected get floorId(): string { return floorId(this.ed.raw, this.vp.floor); }
  protected tol(px = 12): number { return Math.max(0.05, px * this.vp.metresPerPixel()); }

  /** The snap context of the viewed floor: its walls (house file lines), rooms and the grid. */
  protected snapContext(): SnapContext {
    const floor = this.vp.floor, grid = this.ed.gridStep;
    const c = this.snapCtx;
    if (c && c.floor === floor && c.grid === grid) return c.ctx;
    const raw = this.ed.raw;
    const rooms = (raw?.floors?.[floor]?.rooms ?? []).flatMap((r: any) => {
      const s = roomShape(r);
      return s ? shapeRings(s).map((points, k) => ({ id: `${r.key}#${k}`, points })) : [];
    });
    const ctx = buildSnapContext({ walls: this.walls, rooms, grid: grid > 0 ? grid : 0 });
    this.snapCtx = { floor, grid, ctx };
    return ctx;
  }

  /** The pointer on the floor, snapped by the ranked snap (bestSnap: wall ends, crossings, mid points,
   *  faces, room corners, the grid); Shift: no snapping. The same point is previewed and committed. */
  protected snap(ev: PointerEvent | MouseEvent, exclude?: string | string[], anchor?: P): ToolSnap | null {
    const p = this.vp.floorPoint(ev);
    if (!p) return null;
    if (ev.shiftKey) { this.prevSnap = null; return { p: [r3(p[0]), r3(p[1])], kind: 'none' }; }
    const c = bestSnap(p, this.snapContext(), { tolerance: this.tol(), exclude: exclude === undefined ? undefined : Array.isArray(exclude) ? exclude : [exclude], anchor, previous: this.prevSnap });
    this.prevSnap = c;
    if (!c) return { p: [r3(p[0]), r3(p[1])], kind: 'none' };
    return { p: [r3(c.point[0]), r3(c.point[1])], kind: SNAPPED_KIND[c.kind], cand: c };
  }

  protected showSnap(s: ToolSnap | null): void {
    const color = s?.kind === 'end' ? ACCENT : s?.kind === 'face' || s?.kind === 'line' ? '#0b9b6a' : DRAW;
    this.ed.overlay.set('tool-snap', s ? marker([s.p[0], s.p[1], this.fz + 0.02], color, Math.max(0.04, this.tol(5))) : null);
    // candidate type and coordinate before the click (G04)
    const c = s?.cand;
    this.ov.tag('snap', s && c && c.kind !== 'grid' ? `${c.kind} · ${s.p[0].toFixed(2)}, ${s.p[1].toFixed(2)}` : null, s ? this.at3(s.p, 0.02) : undefined, 'plain');
  }

  protected at3(p: P, dz = 0.02): [number, number, number] {
    return [p[0], p[1], this.fz + dz];
  }

  /** Commit a batch through the command layer: one undo step. A refused batch changes nothing and its
   *  message shows beside the pointer; returns the changes, or null. */
  protected commit(cmds: EditCommand[]): Record<string, any>[] | null {
    // asked first on a copy, so a refusal shows once, beside the pointer (not also as the editor's toast)
    const dry = this.ed.doc ? dryRun(this.ed.doc.toString(), cmds) : null;
    if (dry && !dry.ok) { this.ov.note(dry.message, 'error', 6000); return null; }
    let changes: Record<string, any>[] | null = null, error: Error | null = null;
    const ok = this.ed.edit((d) => {
      try { changes = applyCommands(d, cmds); } catch (e) { error = e as Error; throw e; }
    });
    if (!ok) { this.ov.note((error as Error | null)?.message ?? 'the change was refused', 'error', 6000); return null; }
    this.ov.clearNote();
    return changes;
  }
}
