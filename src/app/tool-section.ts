// The Section line tool (#439): click where the cut starts and ends on the plan, then the side it looks to.
// The line gets the next free letter; section-line.ts draws it and renames, flips, drags and deletes it.
import { sectionLines, type SectionDraft, type SectionLines } from './section-line.ts';
import { dist, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { t } from './i18n.ts';

const MIN = 0.1;      // metres: the shortest cut the house file takes

export class SectionTool extends Tool {
  get guidance() {
    return { step: this.to ? t('Click the side the section looks to (X flips).') : this.from ? t('Choose where the section line ends.')
      : t('Choose where the section line starts, or select a line.'), finish: false, cancel: !!this.from };
  }
  readonly name = 'section';
  readonly hint = t('Click two points on the plan, then the side to look to. Select a line to drag its ends, rename it or show the section. Escape cancels.');
  private from: P | null = null;
  private to: P | null = null;
  private look: SectionDraft['look'] = 'left';

  private get lines(): SectionLines | undefined { return sectionLines(this.ed); }

  private reset(): void {
    this.from = this.to = null;
    this.showSnap(null);
    this.lines?.preview(null);
    this.ed.emit('status');
  }
  activate(): void { super.activate(); this.lines?.reveal(); }
  deactivate(): void { this.reset(); this.lines?.select(null); super.deactivate(); }
  cancel(): void { this.lines?.cancel(); this.showSnap(null); }

  private preview(to: P): void {
    this.lines?.preview({ from: this.from!, to, look: this.look });
  }
  /** The side of the drawn line the pointer is on. */
  private side(ev: PointerEvent): void {
    const p = this.pointerPoint(ev), a = this.from!, b = this.to!;
    if (!p) return;
    const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (cross) this.look = cross > 0 ? 'left' : 'right';
    this.preview(b);
  }

  down(ev: PointerEvent): boolean {
    this.ov.clearNote();
    return !this.from && !!this.lines?.down(ev, (e, anchor) => this.lock(this.snap(e), e, anchor)?.p ?? null);
  }
  drag(ev: PointerEvent): void { this.lines?.drag(ev); }
  up(_ev: PointerEvent, moved: boolean): void { this.lines?.up(moved); this.showSnap(null); }

  hover(ev: PointerEvent): void {
    if (this.to) return this.side(ev);
    const s = this.lock(this.snap(ev), ev, this.from ?? undefined);
    this.showSnap(s);
    if (this.from && s) this.preview(s.p);
    else this.lines?.hover(ev);
  }

  click(ev: PointerEvent): void {
    if (this.to) {
      this.side(ev);
      const d: SectionDraft = { from: this.from!, to: this.to, look: this.look };
      this.reset();
      this.lines?.add(d);
      return;
    }
    if (!this.from && this.lines?.click(ev)) return this.showSnap(null);
    const s = this.lock(this.snap(ev), ev, this.from ?? undefined);
    if (!s || (this.from && dist(this.from, s.p) < MIN)) return;
    if (this.from) { this.to = s.p; this.showSnap(null); this.preview(s.p); }
    else this.from = s.p;
    this.ed.emit('status');
  }

  key(e: KeyboardEvent): boolean {
    if (this.from) {
      if (e.key === 'Escape') { this.reset(); return true; }
      if (this.to && (e.key === 'x' || e.key === 'X')) { this.look = this.look === 'left' ? 'right' : 'left'; this.preview(this.to); return true; }
      return e.key === 'Delete' || e.key === 'Backspace';
    }
    return !!this.lines?.key(e);
  }
}
