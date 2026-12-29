// The end of the House tab on every level (#757, #868): the fold with the house's alternatives and its buildings'
// designs, and the buttons for work with the whole house. What is set once is in House settings, lists are in
// Contents and reports in Studies. The buttons are the page's own (index.html, #house-work-actions): they lie there,
// unseen, while the tab does not show them, so that Search can press them from anywhere.
import { alternativesSection } from './alternatives-panel.ts';
import { designsSection } from './designs-panel.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

let lying: HTMLElement | null = null, buttons: HTMLElement[] = [];
/** Hold on to the buttons, and put them back in the page when the panel is emptied. */
function keepButtons(panel: HTMLElement): void {
  if (lying) return;
  lying = document.getElementById('house-work-actions')!;
  buttons = [...lying.children] as HTMLElement[];
  const back = () => { for (const b of buttons) if (!b.isConnected) lying!.append(b); };
  new MutationObserver(back).observe(panel, { childList: true });
}
const action = (id: string) => buttons.find((b) => b.id === id)!;

/** `tab`: the House tab's own element. `building`: whose designs are listed; null: none, not given: every detached building's. */
export function houseWork(ed: Editor, tab: HTMLElement, building?: string | null): HTMLElement[] {
  keepButtons(tab);
  return [
    ...(ed.raw ? [alternativesSection(ed, false, building === null ? null : designsSection(ed, building))] : []),
    h('section', { class: 'house-work', 'aria-label': t('Work with the house') }, h('h4', {}, t('Work with the house')),
      h('div', { class: 'actions' }, action('menu-measure'), action('menu-walk'), action('menu-wishes'))),
  ];
}
