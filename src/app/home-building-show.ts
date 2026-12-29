// Show ▸ Around it ▸ "Building round the home" (#917): whole, see-through, cut above the home or off. The choice is
// within-mode.ts's, of this browser; the row is there only while the open home is in a building.
import { WITHIN_MODES, type WithinMode } from '../core/within.ts';
import { msg, t } from './i18n.ts';
import { h } from './panel.ts';
import { onWithinMode, setWithinMode, withinMode } from './within-mode.ts';

export const BUILDING_MODES: Record<WithinMode, string> = { whole: msg('Whole'), through: msg('See-through'), cut: msg('Cut above the home'), off: msg('Off') };

/** The choice itself; `mark`: the panel's own data attribute (Show's or Live's). */
export function buildingSelect(mark: 'data-around' | 'data-surround'): HTMLSelectElement {
  const select = h('select', { [mark]: 'building', 'aria-label': t('Building round the home') }, ...WITHIN_MODES.map((m) => h('option', { value: m }, t(BUILDING_MODES[m])))) as HTMLSelectElement;
  select.value = withinMode();
  select.onchange = () => setWithinMode(select.value as WithinMode);
  return select;
}

export function buildingRow(): { row: HTMLElement; fill(there: boolean): void } {
  const select = buildingSelect('data-around');
  const row = h('div', { class: 'row', 'data-show': 'building', hidden: '' },
    h('label', { title: t('The apartment house your home is in: all of it, see-through, without what is above your home, or not at all. Kept in this browser.') }, t('Building round the home')), select);
  onWithinMode(() => { select.value = withinMode(); });
  return { row, fill(there) { row.hidden = !there; } };
}
