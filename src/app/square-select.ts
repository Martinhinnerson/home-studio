// When a selection square may start in the plan (#773): the one place that says so, and the setting for a plain drag.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

/** Settings > Editing > Dragging on empty paper: true is "Selects" (the default), false "Moves the drawing". */
let plainSelects = true;
export const emptyDragSelects = (): boolean => plainSelects;
export function setEmptyDragSelects(on: boolean): void { plainSelects = on; }

/** What a mode that takes the pointer on the drawing for itself (picking a point, placing a house) has in the view
 *  while it lasts. A new mode joins by putting `data-holds-pointer` on its banner or bar inside #viewport. */
const HOLDING = '[data-holds-pointer], #try-banner';

/** May a press start a selection square at all, by any gesture? Only the Select tool asks, so other tools never do. */
export function squareMayStart(ed: Editor): boolean {
  return ed.vp.mode === 'plan' && !!ed.ready && !ed.vp.el.querySelector(HOLDING);
}

/** A drag with no modifier: only the mouse, so that a finger or a pen still moves the view. */
export function plainDrag(ev: PointerEvent): boolean {
  return plainSelects && ev.pointerType === 'mouse' && !ev.ctrlKey && !ev.metaKey;
}

/** A plain drag used to move the view: the first square one makes says so, once per browser, with the way back.
 *  Returns false when it has nothing to say, so that the square's own message can be shown. */
let told = false;
export function sayPlainDragSelects(ed: Editor): boolean {
  const key = 'home-studio:empty-drag-told';
  if (told) return false;
  told = true;
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, '1');
  } catch { /* storage unavailable: once per page */ }
  ed.toast(t('Dragging on empty paper now selects. Hold Space and drag to move the drawing.'), {
    label: t('Move the drawing instead'),
    run: () => {
      const choice = document.getElementById('empty-drag') as HTMLSelectElement;
      choice.value = 'pan';
      choice.dispatchEvent(new Event('change'));
    },
  });
  // style.css keeps this one at the top, clear of the selection's bar
  document.querySelector<HTMLElement>('#toast button')!.dataset.emptyDrag = '';
  return true;
}
