// What a menu entry would do, shown while the mouse rests on it or the keyboard is on it (#340): the entry's own
// commands on Editor.live(), so nothing is changed, saved or sent. Leaving the entry, closing the menu or running
// it puts the drawing back first. Touch shows nothing: there the first tap runs the entry.
import type { Draft, Editor } from './editor.ts';

/** How long the mouse rests on an entry before it is shown. */
const DELAY = 120;
/** whether the last thing used was the keyboard: focus moved by a click or a touch shows nothing */
let keyboard = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { keyboard = true; }, true);
  window.addEventListener('pointerdown', () => { keyboard = false; }, true);
}

/** `draftOf`: what running the entry would do to the house, or null (nothing to show: it asks, opens or is held).
 *  Returns what puts the drawing back; the menu calls it when it closes. A click in the menu does so by itself,
 *  before the entry runs. */
export function menuPreview(ed: Editor, menu: HTMLElement, draftOf: (entry: HTMLButtonElement) => Draft | null): () => void {
  let on: HTMLButtonElement | null = null, timer: ReturnType<typeof setTimeout> | undefined, shown = false;
  const clear = () => {
    clearTimeout(timer);
    on = null;
    if (!shown) return;
    shown = false;
    ed.live(null);
  };
  const entry = (target: EventTarget | null): HTMLButtonElement | null => {
    const b = (target as Element | null)?.closest?.('button');
    return b && menu.contains(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
  };
  const show = (b: HTMLButtonElement) => {
    if (menu.hidden || !ed.doc) return;
    const draft = draftOf(b);
    if (!draft || ('length' in draft && !draft.length)) return;
    shown = true;
    ed.live(draft);
  };
  const go = (b: HTMLButtonElement | null, delay: number) => {
    if (b === on) return;
    clear();
    on = b;
    if (!b) return;
    if (delay) timer = setTimeout(() => show(b), delay);
    else show(b);
  };
  // a move, not an entering: a menu that opens under a resting mouse shows nothing
  menu.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') go(entry(e.target), DELAY); });
  menu.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') clear(); });
  menu.addEventListener('focusin', (e) => { if (keyboard) go(entry(e.target), 0); });
  menu.addEventListener('focusout', (e) => { if (!menu.contains(e.relatedTarget as Node | null)) clear(); });
  menu.addEventListener('click', clear, true);
  return clear;
}
