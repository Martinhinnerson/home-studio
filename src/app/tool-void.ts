// Drawing a floor opening without a stair (#475, #486): the Stairs tool's "Floor opening" mode, as both cut the
// floor. A rectangle by a drag or two clicks, or corners along x and y by clicking (Enter or a double click
// finishes, the last corner is added where one is needed). A void (double-height space, gallery) or a loft hatch,
// with or without a guard. A click inside an opening selects it; the inspector edits it. void.add, one undo step.
import { pairText } from '../core/display-units.ts';
import type { EditCommand } from './commands.ts';
import { t } from './i18n.ts';
import type { OptionBar } from './option-bar.ts';
import { DRAW, marker, polyline } from './overlay.ts';
import { dist, type P } from './snap.ts';
import { onAxis, Tool } from './tool-base.ts';

type Box = [number, number, number, number];
const box = (a: P, b: P): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
const corners = ([x0, y0, x1, y1]: Box): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Clicked corners as a closed outline along x and y: the corner the last edge still needs is added. */
export function closeOutline(pts: P[]): P[] {
  const first = pts[0], last = pts.at(-1), before = pts.at(-2);
  if (!first || !last || !before || Math.abs(first[0] - last[0]) < 1e-6 || Math.abs(first[1] - last[1]) < 1e-6) return pts;
  const wentUp = Math.abs(before[0] - last[0]) < 1e-6;
  return [...pts, wentUp ? [first[0], last[1]] : [last[0], first[1]]];
}

export class VoidDraw extends Tool {
  readonly name = 'stairs';
  kind: 'void' | 'hatch' = 'void';
  draw: 'rect' | 'points' = 'rect';
  /** null: the kind's default (a void is guarded, a hatch is not) */
  private guard: boolean | null = null;
  private start: P | null = null;      // the first corner of a rectangle, waiting for the second
  private from: P | null = null;       // where the drag began
  private to: P | null = null;
  private pts: P[] = [];

  get hint(): string {
    return t('Drag out the opening, or click two corners. Points: click corners, Backspace removes the last, Enter or double-click finishes. Click inside an opening to select it. Escape cancels.');
  }
  get guidance() {
    const n = this.pts.length;
    const step = this.draw === 'rect' ? (this.start ? t('Click the opposite corner.') : t('Drag, or click two corners.'))
      : n < 3 ? t('Pick corner {n} of 3 or more.', { n: n + 1 }) : t('{n} corners · Add another or finish.', { n });
    return { step, finish: n >= 3, cancel: n > 0 || !!this.start };
  }

  bar(bar: OptionBar): void {
    bar.chips({ id: 'void-kinds', label: t('Kind of opening'), value: this.kind,
      options: [{ value: 'void', label: t('Void'), title: t('Double-height space or gallery') }, { value: 'hatch', label: t('Hatch'), title: t('Loft hatch') }],
      onPick: (v) => { this.kind = v as VoidDraw['kind']; this.guard = null; guard.input.checked = this.kind === 'void'; } });
    bar.chips({ id: 'void-draws', label: t('Draw'), value: this.draw,
      options: [{ value: 'rect', label: t('Rectangle') }, { value: 'points', label: t('Points'), title: t('Click corners; Enter or double-click finishes') }],
      onPick: (v) => { this.draw = v as VoidDraw['draw']; this.reset(); } });
    const guard = bar.toggle({ id: 'void-guard', label: t('Guard'), checked: this.guard ?? this.kind === 'void', onChange: (on) => { this.guard = on; } });
    guard.el.title = t('A balustrade along the open edges, not along walls');
  }

  /** A rectangle or an outline is under way: handles would be in its way. */
  get drawing(): boolean { return !!(this.start || this.from || this.pts.length); }
  /** Nothing under the pointer: it is over a handle. */
  showNothing(): void { this.showSnap(null); }

  reset(): void {
    this.start = this.from = this.to = null;
    this.pts = [];
    this.showSnap(null);
    this.ed.overlay.set('tool-void', null);
    this.ov.tag('void', null);
  }
  deactivate(): void { this.reset(); super.deactivate(); }
  cancel(): void {
    if (!this.from) return;
    if (!this.start) return this.reset();
    this.from = this.to = null;                // the first corner was clicked before this drag: it stays (#866)
    this.showSnap(null);
    this.show([this.start], false, null);
  }

  private show(pts: P[], closed: boolean, text: string | null): void {
    this.ed.overlay.set('tool-void', pts.length > 1 ? polyline(pts.map((p) => this.at3(p, 0.05)), DRAW, closed)
      : marker(this.at3(pts[0]!, 0.05), DRAW, this.vp.mode === 'plan' ? 6 * this.vp.metresPerPixel() : Math.max(0.05, this.tol(6))));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    this.ov.tag('void', text, this.at3([(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], 0.1), 'dim');
  }
  private showRect(r: Box): void {
    this.show(corners(r), true, pairText(r[2] - r[0], r[3] - r[1]));
  }

  /** The next corner of an outline: along x or y from the last. */
  private next(p: P): P { const last = this.pts.at(-1); return last ? onAxis(last, p) : p; }

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    const s = this.snap(ev);
    this.showSnap(s);
    if (!s) return;
    if (this.draw === 'rect') { if (this.start) this.showRect(box(this.start, s.p)); }
    else if (this.pts.length) this.show([...this.pts, this.next(s.p)], false, null);
  }

  down(ev: PointerEvent): boolean {
    this.ov.track(ev);
    if (this.draw !== 'rect') return false;
    const s = this.snap(ev);
    if (!s) return false;
    this.from = this.start ?? s.p;
    this.to = null;
    return true;
  }
  drag(ev: PointerEvent): void {
    const s = this.from && this.level(this.snap(ev), ev, this.from);
    if (!s || !this.from) return;
    this.showSnap(s);
    this.to = s.p;
    this.showRect(box(this.from, s.p));
  }
  up(ev: PointerEvent, moved: boolean): void {
    const a = this.from, b = this.to;
    this.from = this.to = null;
    if (!moved) return this.click(ev);
    if (a && b) this.add({ rect: box(a, b) });
    else this.reset();
  }

  /** The opening the point is well inside of (on its edge a new corner may still be put). */
  private openingAt(p: P): string | null {
    const tol = this.tolAt(p, 8);
    const v = this.ed.shownHouse?.floors[this.vp.floor]?.voids?.find((x) => x.rects.some(([x0, y0, x1, y1]) => p[0] > x0 + tol && p[0] < x1 - tol && p[1] > y0 + tol && p[1] < y1 - tol));
    return v?.src ?? null;
  }

  click(ev: PointerEvent): void {
    const s = this.snap(ev), at = this.pointerPoint(ev);
    if (!s || !at) return;
    if (!this.start && !this.pts.length) {
      const src = this.openingAt(at);
      if (src) { this.reset(); this.ed.select(this.ed.selectionFrom({ src })); return; }
      if (this.ed.selection?.kind === 'void') this.ed.select(null);
    }
    if (this.draw === 'rect') {
      if (this.start) return this.add({ rect: box(this.start, s.p) });
      this.start = s.p;
      this.show([s.p], false, null);
      return;
    }
    if (this.pts.length >= 3 && dist(this.pts[0]!, s.p) < this.tolAt(s.p)) return this.close();
    const p = this.next(s.p);
    if (this.pts.length && dist(this.pts.at(-1)!, p) < 0.001) return;
    this.pts.push(p);
    this.show(this.pts, false, null);
  }

  private close(): void {
    if (this.pts.length < 3) { this.ov.note(t('Choose at least three corners.'), 'error', 4000); return; }
    this.add({ points: closeOutline(this.pts) });
  }

  private add(shape: { rect: Box } | { points: P[] }): void {
    const cmd = { op: 'void.add', floor: this.floorId, ...shape, kind: this.kind, ...(this.guard === null ? {} : { guard: this.guard }) };
    const changes = this.commit([cmd as unknown as EditCommand]);
    if (!changes) { if ('rect' in shape) this.reset(); return; }     // refused corners stay, to be corrected
    this.reset();
    this.ed.select(this.ed.selectionFrom({ src: String(changes[0]?.id) }));
  }

  dblclick(): void { if (this.draw === 'points' && this.pts.length) this.close(); }

  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Backspace' && this.pts.length) {
      this.pts.pop();
      if (this.pts.length) this.show(this.pts, false, null); else this.reset();
      return true;
    }
    if (e.key === 'Enter' && this.pts.length) { this.close(); return true; }
    if (e.key === 'Escape' && (this.pts.length || this.start || this.from)) { this.reset(); return true; }
    return false;
  }
}
