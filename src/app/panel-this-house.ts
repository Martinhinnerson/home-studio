// "This house" in the House tab (#757): one group for what is about the whole house and is not a file: its alternatives,
// measurements, place, usual sizes, wishes and files. It gathers the folds the tab already makes, and the buttons that
// were under File ▸ Project. The buttons are the page's own (index.html, #this-house-actions): they lie there, unseen,
// while the tab does not show them, so that Search can press them from anywhere. The same group on every level.
import { alternativesSection } from './alternatives-panel.ts';
import type { Editor } from './editor.ts';
import { areasSection } from './panel-areas.ts';
import { t } from './i18n.ts';
import { houseSources } from './panel-history.ts';
import { houseSection } from './panel-house.ts';
import { collapsible } from './panel-layout.ts';
import { h } from './panel.ts';

let lying: HTMLElement | null = null, buttons: HTMLElement[] = [];
/** Hold on to the buttons, and put them back in the page when the panel is emptied. */
function keepButtons(panel: HTMLElement): void {
  if (lying) return;
  lying = document.getElementById('this-house-actions')!;
  buttons = [...lying.children] as HTMLElement[];
  const back = () => { for (const b of buttons) if (!b.isConnected) lying!.append(b); };
  new MutationObserver(back).observe(panel, { childList: true });
}
const action = (id: string) => buttons.find((b) => b.id === id)!;

/** `tab`: the House tab as drawn so far; its folds about the house move into the group. `floor`: whose own measurements are listed. */
export function thisHouse(ed: Editor, tab: HTMLElement, floor = -1): HTMLElement {
  keepButtons(tab);
  const group = collapsible(h('details', { class: 'this-house', 'data-this-house': '' }) as HTMLDetailsElement, 'house:this-house', true);
  group.append(h('summary', {}, t('This house')));
  const measured = (ed.raw && houseSources(ed, floor)) || h('details', { class: 'history-sec', 'data-history': 'house-sources' }, h('summary', {}));
  const summary = measured.querySelector('summary')!;
  if (measured.childElementCount > 1) summary.after(h('h5', {}, t('Where the measurements come from')));
  summary.textContent = t('Measurements and measuring session');
  summary.after(action('menu-measure'));
  const site = ed.raw ? tab.querySelector<HTMLElement>('[data-house-site]') ?? houseSection(ed) : null;
  const folds = (...ids: string[]) => ids.flatMap((id) => site?.querySelector<HTMLElement>(`:scope > [data-house-more=${id}]`) ?? []);
  group.append(...(ed.raw ? [alternativesSection(ed), areasSection(ed)] : []), measured, ...folds('place', 'site', 'defaults', 'language'),
    action('menu-renovation'), action('menu-renovation-why'), action('menu-quantities'), action('menu-walk'), action('menu-wishes'), action('menu-assets'));
  return group;
}
