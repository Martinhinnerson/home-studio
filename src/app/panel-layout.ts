// The side panel's layout, kept per browser (#348, #336): its width, moved by a divider, and which collapsible
// sections are open, by a key that is not the shown title. A stored value that is missing, old or wrong is
// ignored. On the phone layout the panel is a sheet under the view: no divider, and the width is left alone.

import { dragEscape } from './drag-escape.ts';

export const LAYOUT_KEY = 'home-studio:panel-layout';
export const DEFAULT_WIDTH = 320, MIN_WIDTH = 260, MAX_WIDTH = 640, MIN_CANVAS = 360;
/** The same limit as the phone layout in style.css. */
export const PHONE = '(max-width: 820px)';
/** A phone held sideways (#627); the same condition as landscape.css. */
export const SHORT_TOUCH = '(pointer: coarse) and (max-height: 500px) and (orientation: landscape)';
/** A phone either way up. */
export const COMPACT = `${PHONE}, ${SHORT_TOUCH}`;
/** The same on a touch screen: where Paint is a low sheet (#1008, paint-picker.css). */
export const COMPACT_TOUCH = `${PHONE} and (pointer: coarse), ${SHORT_TOUCH}`;
const KEY_STEP = 16, KEY_BIG = 64;

export interface PanelLayout { width: number | null; open: Record<string, boolean> }

export function readLayout(raw: string | null): PanelLayout {
  const out: PanelLayout = { width: null, open: {} };
  try {
    const v = JSON.parse(raw ?? 'null') as { width?: unknown; open?: unknown } | null;
    if (typeof v?.width === 'number' && Number.isFinite(v.width) && v.width > 0) out.width = v.width;
    if (v?.open && typeof v.open === 'object' && !Array.isArray(v.open)) {
      for (const [k, on] of Object.entries(v.open)) if (typeof on === 'boolean') out.open[k] = on;
    }
  } catch { /* not ours, or broken: the defaults */ }
  return out;
}

/** The width shown for `wanted` when the panel and the canvas share `room` pixels, and the largest there is now. */
export function clampWidth(wanted: number, room: number): { width: number; max: number } {
  const max = Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, room - MIN_CANVAS)));
  return { width: Math.round(Math.max(MIN_WIDTH, Math.min(max, wanted))), max };
}

/** The width a key on the divider asks for; 'reset'; null: not the divider's key. Left widens: the divider moves left. */
export function keyWidth(key: string, shift: boolean, width: number, max: number): number | 'reset' | null {
  const step = shift ? KEY_BIG : KEY_STEP;
  if (key === 'ArrowLeft') return Math.min(max, width + step);
  if (key === 'ArrowRight') return Math.max(MIN_WIDTH, width - step);
  if (key === 'Home') return MIN_WIDTH;
  if (key === 'End') return max;
  return key === 'Enter' ? 'reset' : null;
}

let layout: PanelLayout | null = null;                 // kept here too, so private mode still works for the page
function current(): PanelLayout {
  if (!layout) {
    let raw: string | null = null;
    try { raw = localStorage.getItem(LAYOUT_KEY); } catch { /* storage unavailable */ }
    layout = readLayout(raw);
  }
  return layout;
}
function keep(): void {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(current())); } catch { /* for this page only */ }
}

export const sectionOpen = (key: string, fallback: boolean): boolean => current().open[key] ?? fallback;

/** Open `details` as it was left (else `fallback`), and remember it when a person opens or closes it. A flow that
 *  needs it open sets `.open` itself afterwards. */
export function collapsible<T extends HTMLDetailsElement>(details: T, key: string, fallback = false): T {
  details.dataset.section = key;
  details.open = sectionOpen(key, fallback);
  // the click (Enter and Space click too), not the later toggle event: the panel may be drawn again in between
  details.addEventListener('click', (e) => {
    const summary = (e.target as Element).closest('summary');
    if (summary?.parentElement !== details) return;
    current().open[key] = !details.open;
    keep();
  });
  return details;
}

/** The divider on the panel's left edge. Returns what puts the whole layout back to the defaults. */
export function mountPanelDivider(main: HTMLElement, divider: HTMLElement): () => void {
  const phone = matchMedia(COMPACT);
  const beside = () => ['#tools', '#chat'].reduce((a, s) => a + (main.querySelector<HTMLElement>(`:scope > ${s}`)?.offsetWidth ?? 0), 0);
  let shown = DEFAULT_WIDTH, max = MAX_WIDTH;
  const apply = () => {
    if (phone.matches) { main.style.removeProperty('--panel-w'); return; }
    ({ width: shown, max } = clampWidth(current().width ?? DEFAULT_WIDTH, main.clientWidth - beside()));
    main.style.setProperty('--panel-w', `${shown}px`);
    divider.setAttribute('aria-valuemin', String(MIN_WIDTH));
    divider.setAttribute('aria-valuemax', String(max));
    divider.setAttribute('aria-valuenow', String(shown));
  };
  const choose = (width: number | null) => {
    current().width = width === null ? null : clampWidth(width, main.clientWidth - beside()).width;
    apply();
  };
  let grab: number | null = null;                      // the pointer's distance from the panel's left edge
  divider.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grab = shown - (panelRight() - e.clientX);
    divider.setPointerCapture(e.pointerId);
    divider.classList.add('dragging');
    divider.focus({ preventScroll: true });
    const before = current().width, off = dragEscape(() => {
      off();
      if (grab === null) return false;
      grab = null; moved = false;
      divider.classList.remove('dragging');
      choose(before ?? null);
      return true;
    });
    divider.addEventListener('lostpointercapture', off, { once: true });
  });
  const panelRight = () => divider.parentElement!.getBoundingClientRect().right;
  let moved = false;
  divider.addEventListener('pointermove', (e) => {
    if (grab === null) return;
    const width = Math.round(panelRight() - e.clientX + grab);
    if (width !== shown) { moved = true; choose(width); }
  });
  const release = () => {
    if (grab === null) return;
    grab = null;
    divider.classList.remove('dragging');
    if (moved) keep();
    moved = false;
  };
  divider.addEventListener('pointerup', release);
  divider.addEventListener('pointercancel', release);
  divider.addEventListener('lostpointercapture', release);
  divider.addEventListener('dblclick', () => { choose(null); keep(); });
  divider.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const to = keyWidth(e.key, e.shiftKey, shown, max);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    choose(to === 'reset' ? null : to);
    keep();
  });
  const watch = new ResizeObserver(apply);
  watch.observe(main);
  const chat = main.querySelector(':scope > #chat');
  if (chat) watch.observe(chat);                       // the chat dock takes its share
  phone.addEventListener('change', apply);
  apply();
  return () => {
    layout = { width: null, open: {} };
    try { localStorage.removeItem(LAYOUT_KEY); } catch { /* storage unavailable */ }
    apply();
  };
}
