// Pen and fingers on one view (#219). A pen draws and edits. While it is down, touches do nothing: a palm or
// a resting finger. For a while after a pen was used a single finger only moves the view (two still pan and
// zoom). Without a pen, fingers work as before. PenTouch is pure; installPenTouch keeps the palm off.

/** How long after the pen was last seen a single finger moves the view instead of drawing. */
export const PEN_RECENT_MS = 5 * 60_000;

export class PenTouch {
  private seen = -Infinity;
  private pens = new Set<number>();
  private fingers = new Set<number>();
  private ignored = new Set<number>();

  /** A press. `use` false: it is ignored to its end. `drop`: fingers already down that the pen makes ignored. */
  down(id: number, type: string, now: number, onView = true): { use: boolean; drop: number[] } {
    if (type === 'pen') {
      this.seen = now;
      this.pens.add(id);
      const drop = [...this.fingers];
      for (const f of drop) this.ignored.add(f);
      this.fingers.clear();
      return { use: true, drop };
    }
    this.ignored.delete(id);
    if (type === 'touch' && onView) {
      if (this.pens.size) { this.ignored.add(id); return { use: false, drop: [] }; }
      this.fingers.add(id);
    }
    return { use: true, drop: [] };
  }

  /** A move, hover included: false for an ignored pointer. */
  move(id: number, type: string, now: number): boolean {
    if (type === 'pen') this.seen = now;
    return !this.ignored.has(id);
  }

  /** A release or cancel: false for an ignored pointer. */
  up(id: number, type: string, now: number): boolean {
    if (type === 'pen') this.seen = now;
    this.pens.delete(id);
    this.fingers.delete(id);
    return !this.ignored.delete(id);
  }

  /** A single finger moves the view and draws nothing. */
  fingerPans(now: number): boolean { return this.pens.size > 0 || now - this.seen < PEN_RECENT_MS; }

  reset(): void { this.pens.clear(); this.fingers.clear(); this.ignored.clear(); }
}

/** Listens before everything on the view; an ignored touch reaches neither the tool nor the camera. */
export function installPenTouch(canvas: HTMLElement): { fingerPans(): boolean } {
  const state = new PenTouch();
  let own = false;
  const swallow = (e: Event) => { e.stopImmediatePropagation(); e.preventDefault(); };
  window.addEventListener('pointerdown', (e) => {
    if (own) return;
    const { use, drop } = state.down(e.pointerId, e.pointerType, e.timeStamp, e.target === canvas);
    if (!use) return swallow(e);
    // a palm that landed first: the tool and the camera forget it
    own = true;
    try {
      for (const id of drop) canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch', bubbles: true }));
    } finally { own = false; }
  }, true);
  window.addEventListener('pointermove', (e) => { if (!own && !state.move(e.pointerId, e.pointerType, e.timeStamp)) swallow(e); }, true);
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, (e) => { if (!own && !state.up(e.pointerId, e.pointerType, e.timeStamp)) swallow(e); }, true);
  }
  window.addEventListener('blur', () => state.reset());
  return { fingerPans: () => state.fingerPans(performance.now()) };
}
