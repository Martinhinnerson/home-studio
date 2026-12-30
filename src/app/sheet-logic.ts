// The phone's bottom sheet (#219): its three heights, and how far the view moves so the selected thing
// stays above it. Pure (no DOM); phone-sheet.ts applies it.

export type SheetSize = 'small' | 'half' | 'full';
export const SHEET_SIZES: readonly SheetSize[] = ['small', 'half', 'full'];
export const SHEET_KEY = 'home-studio:sheet';
/** The inspector starts out of the way; the chat starts where its proposals can be read. */
export interface SheetSizes { panel: SheetSize; chat: SheetSize }
export const DEFAULT_SIZES: SheetSizes = { panel: 'small', chat: 'half' };

export function readSizes(raw: string | null): SheetSizes {
  const out = { ...DEFAULT_SIZES };
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<Record<keyof SheetSizes, unknown>> | null;
    for (const k of ['panel', 'chat'] as const) if (SHEET_SIZES.includes(v?.[k] as SheetSize)) out[k] = v![k] as SheetSize;
  } catch { /* not ours, or broken: the defaults */ }
  return out;
}

/** The height of a size in pixels: `base` is the small sheet (its place in the layout), `room` all there is above the tools.
 *  `low`: the half size is only this high (what Paint shows of itself, #1008). */
export function sheetHeight(size: SheetSize, base: number, room: number, low?: number): number {
  if (size === 'small') return Math.min(base, room);
  if (size === 'half' && low) return Math.min(room, Math.max(base, low));
  return size === 'full' ? room : Math.min(room, Math.max(base, Math.round(room * 0.6)));
}

/** The size a dragged height settles on. */
export function nearestSize(height: number, base: number, room: number, low?: number): SheetSize {
  const off = (s: SheetSize) => Math.abs(sheetHeight(s, base, room, low) - height);
  return SHEET_SIZES.reduce((best, s) => (off(s) < off(best) ? s : best));
}

export const nextSize = (size: SheetSize): SheetSize => SHEET_SIZES[(SHEET_SIZES.indexOf(size) + 1) % SHEET_SIZES.length]!;

export interface Span { top: number; bottom: number }
/** Less free view than this is not worth moving into (the sheet is at full height). */
export const MIN_VIEW = 60;

/**
 * How many pixels the view's content moves up so that `thing` shows in `free`, the part of the view nothing
 * covers. 0 when nothing covers it from below. `before` is the free part as it was: a thing that was not in
 * it had been panned away, and is left there; null for a thing just selected. All in screen pixels.
 */
export function panToShow(thing: Span, free: Span, before: Span | null, margin = 8): number {
  if (free.bottom - free.top < MIN_VIEW || thing.bottom <= free.bottom) return 0;
  const centre = (thing.top + thing.bottom) / 2;
  if (before && (free.bottom >= before.bottom || centre < before.top || centre > before.bottom)) return 0;
  // taller than what is free: it stays put when it already shows in half of that (a tapped lawn must not jump
  // away under the finger), else it moves up until it does
  if (thing.bottom - thing.top > free.bottom - free.top - 2 * margin) return Math.max(0, thing.top - (free.top + free.bottom) / 2);
  return thing.bottom - free.bottom + margin;
}

/**
 * How much of the view's head and foot is covered, for framing (#749, #942). `sheet`: what the raised sheet
 * takes from the view's foot; `bars`: what floats over what is left, which the sheet has pushed up with it. A
 * sheet that leaves too little to show anything in counts as not there. All in screen pixels.
 */
export function viewCover(view: Span, sheet: number, bars: Span[]): { top: number; bottom: number } {
  const under = view.bottom - view.top - sheet < MIN_VIEW ? 0 : Math.max(0, sheet);
  const foot = view.bottom - under, height = foot - view.top;
  let top = 0, bottom = 0;
  for (const b of under === sheet ? bars : []) {
    if (b.bottom <= view.top || b.top >= foot) continue;
    if ((b.top + b.bottom) / 2 > view.top + height / 2) bottom = Math.max(bottom, Math.min(foot - b.top + 8, height * 0.6));
    else top = Math.max(top, Math.min(b.bottom - view.top + 8, height * 0.6));
  }
  return { top, bottom: under + bottom };
}
