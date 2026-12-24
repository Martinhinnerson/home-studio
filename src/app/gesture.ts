// One pointer gesture over the viewport: who owns it, how far it has travelled, and what releasing
// it means. Pure (no DOM), so the rules are unit-tested; main.ts routes the events.

/** Travel (CSS pixels) beyond which a press is a drag, measured as the maximum distance reached. */
export const MOVE_PX = 5;
/** The Select tool moves things only after a little more (#483): a click with an unsteady hand moves nothing. */
export const HOLD_PX = { mouse: 8, touch: 12 };
/** A finger held this long on a thing that is not selected takes it. */
export const LONG_PRESS_MS = 400;

/** What a release does: a tap (click), a drop (commit the drag), an abort (a drag that came back
 *  to where it started: nothing changes) or nothing (the camera had it). */
export type Release = 'tap' | 'drop' | 'abort' | 'none';

export class Gesture<T> {
  /** The largest distance from the start reached so far. */
  travel = 0;
  x: number;
  y: number;

  constructor(
    readonly owner: T,
    readonly id: number,
    readonly x0: number,
    readonly y0: number,
    /** The tool took the drag (the camera stays put). */
    readonly taken: boolean,
    readonly touch = false,
    /** Travel beyond which this press is a drag. */
    readonly slack = MOVE_PX,
  ) {
    this.x = x0;
    this.y = y0;
  }

  /** Track the pointer; true once the gesture is a drag (and stays one). */
  move(x: number, y: number): boolean {
    this.x = x;
    this.y = y;
    this.travel = Math.max(this.travel, Math.hypot(x - this.x0, y - this.y0));
    return this.dragging;
  }

  get dragging(): boolean { return this.travel > this.slack; }

  release(x: number, y: number): Release {
    this.move(x, y);
    if (!this.dragging) return 'tap';
    if (!this.taken) return 'none';
    return Math.hypot(x - this.x0, y - this.y0) <= MOVE_PX ? 'abort' : 'drop';
  }
}
