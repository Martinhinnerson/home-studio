// Mirror about a line (#210), from Arrange: click where the line starts and ends, or click on a wall to use its
// centre line. The mirror image of the selection follows the pointer; Finish (or Enter) makes it, one undo step.
// The line keeps to horizontal, vertical and 45 degrees unless Alt is held.
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { dryRun } from './tool-dry.ts';
import { ACCENT, polyline, selectionPrism, wallPoly } from './overlay.ts';
import { dist, r3, type P, type WallLine } from './snap.ts';
import { arrange, arrangePlan, type Arrangement } from './selection-actions.ts';
import { Tool, type ToolSnap } from './tool-base.ts';
import { t } from './i18n.ts';

const MIN = 0.1;      // metres: shorter than this is one point, not a line

/** `to` moved onto the nearest line through `from` along the grid or at 45 degrees. */
export function held(from: P, to: P): P {
  const step = Math.PI / 4, at = Math.round(Math.atan2(to[1] - from[1], to[0] - from[0]) / step) * step;
  const u: P = [Math.cos(at), Math.sin(at)], s = (to[0] - from[0]) * u[0] + (to[1] - from[1]) * u[1];
  return [r3(from[0] + u[0] * s), r3(from[1] + u[1] * s)];
}

export class MirrorLineTool extends Tool {
  readonly name = 'mirror-line';
  readonly hint = t('Click two points to draw the mirror line, or click a wall to mirror about it. Alt: any angle. Enter finishes, Escape cancels.');
  private start: P | null = null;
  private line: [P, P] | null = null;
  copy = false;
  /** what Finish would run now says no, and why */
  private why = '';
  private shown = '';
  constructor(ed: Editor, private leave: () => void) { super(ed); }

  get guidance() {
    const step = this.line ? this.why || t('Press Finish to mirror, or click to draw another line.')
      : this.start ? t('Choose where the mirror line ends.') : t('Choose where the mirror line starts, or click a wall.');
    return { step, finish: !!this.line && !this.why, cancel: true };
  }

  get holdsPreview(): boolean { return !!this.line; }
  activate(): void { super.activate(); this.reset(); }
  deactivate(): void { this.reset(); super.deactivate(); }
  cancel(): void {}

  options(el: HTMLElement): void {
    const label = document.createElement('label'), box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'mirror-copy';
    box.checked = this.copy;
    box.onchange = () => { this.copy = box.checked; this.shown = ''; if (this.line) this.preview(this.line); this.ed.emit('status'); };
    label.append(box, t('Keep a copy'));
    const head = document.createElement('span');
    head.textContent = t('Mirror about a line');
    el.append(head, label);
  }

  private reset(): void {
    this.start = this.line = null;
    this.why = this.shown = '';
    this.ed.live(null);
    this.showSnap(null);
    for (const key of ['tool-mirror-line', 'tool-mirror-wall']) this.ed.overlay.set(key, null);
   
  }

  private what(line: [P, P]): Arrangement { return { op: 'select.mirror', axis: { line }, copy: this.copy }; }

  private draw(key: string, a: P, b: P, color: string, extra = 0): void {
    const l = dist(a, b) || 1, u: P = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    this.ed.overlay.set(key, polyline([this.at3([a[0] - u[0] * extra, a[1] - u[1] * extra], 0.06), this.at3([b[0] + u[0] * extra, b[1] + u[1] * extra], 0.06)], color));
  }

  /** Show what mirroring about this line would give, or why it cannot be done. */
  private preview(line: [P, P]): void {
    this.draw('tool-mirror-line', line[0], line[1], ACCENT, 1.5);
    const key = JSON.stringify([line, this.copy]);
    if (key === this.shown) return;
    this.shown = key;
    const plan = arrangePlan(this.ed, this.what(line));
    let why = '', cmd: EditCommand | null = null;
    if ('why' in plan) why = plan.why;
    else {
      const dry = dryRun(this.ed.doc!.toString(), [plan.cmd]);
      if (dry.ok) cmd = plan.cmd;
      else why = dry.message;
    }
    this.why = why;
    this.ed.overlay.set('tool-mirror-wall', null);
    // the wall that is in the way, outlined in red over the walls
    if ('why' in plan && plan.wall) {
      const [a, b] = plan.wall, z = this.at3(a, 0.06)[2];
      const wall = this.walls.find((w) => (dist(w.from, a) < 0.01 && dist(w.to, b) < 0.01) || (dist(w.from, b) < 0.01 && dist(w.to, a) < 0.01));
      this.ed.overlay.set('tool-mirror-wall', selectionPrism(wallPoly(a, b, wall?.thickness ?? 0.15), z, z, '#c0392b'));
    }
    this.ed.live(cmd ? [cmd] : null);
    this.ed.emit('status');
  }

  /** The wall whose body the pointer is on: its ends are better places to start a line at. */
  private wallUnder(s: ToolSnap, ev: PointerEvent): WallLine | null {
    const p = this.pointerPoint(ev);
    if (!p || s.cand?.kind === 'endpoint' || s.cand?.kind === 'intersection') return null;
    return this.walls.find((w) => {
      const l = dist(w.from, w.to);
      if (l < MIN || w.arc) return false;
      const u: P = [(w.to[0] - w.from[0]) / l, (w.to[1] - w.from[1]) / l], at = (p[0] - w.from[0]) * u[0] + (p[1] - w.from[1]) * u[1];
      return at >= 0 && at <= l && Math.abs((p[0] - w.from[0]) * u[1] - (p[1] - w.from[1]) * u[0]) <= w.thickness / 2 + this.tolAt(p, ev.pointerType === 'touch' ? 14 : 6);
    }) ?? null;
  }

  private end(ev: PointerEvent): P | null {
    const s = this.snap(ev, undefined, this.start!);
    if (!s) return null;
    const p = ev.altKey ? s.p : held(this.start!, s.p);
    this.showSnap(dist(p, s.p) < 1e-6 ? s : { p, kind: 'axis' });
    return dist(this.start!, p) < MIN ? null : p;
  }

  hover(ev: PointerEvent): void {
    if (this.line) return;
    if (this.start) {
      const p = this.end(ev);
      if (p) this.preview([this.start, p]);
      return;
    }
    const s = this.snap(ev);
    this.showSnap(s);
    const wall = s && this.wallUnder(s, ev);
    if (wall) this.preview([wall.from, wall.to]);
    else if (this.shown) { this.why = this.shown = ''; this.ed.live(null); for (const key of ['tool-mirror-line', 'tool-mirror-wall']) this.ed.overlay.set(key, null); this.ed.emit('status'); }
  }

  click(ev: PointerEvent): void {
    if (this.line) this.line = null, this.start = null;
    if (!this.start) {
      const s = this.snap(ev);
      if (!s) return;
      const wall = this.wallUnder(s, ev);
      if (wall) this.line = [wall.from, wall.to];
      else this.start = s.p;
      if (this.line) this.preview(this.line);
      else { this.why = this.shown = ''; this.ed.live(null); this.ed.overlay.set('tool-mirror-line', null); this.ed.overlay.set('tool-mirror-wall', null); }
    } else {
      const p = this.end(ev);
      if (!p) return;
      this.line = [this.start, p];
      this.preview(this.line);
    }
    if (this.line) this.showSnap(null);
    this.ed.emit('status');
  }

  private finish(): void {
    const line = this.line;
    if (!line || this.why) return;
    this.ed.live(null);
    if (arrange(this.ed, this.what(line))) this.leave();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') { this.leave(); return true; }
    if (e.key === 'Enter') { this.finish(); return true; }
    // Delete must not take the selection away while it is being mirrored
    return e.key === 'Delete' || e.key === 'Backspace';
  }
}
