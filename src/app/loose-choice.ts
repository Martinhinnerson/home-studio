// "Furniture and other loose things outside" where a facade is drawn (#907): off until ticked, as garden furniture can
// cover the doors and windows a permit drawing is to show. Only for a house that has something loose outside.
import type { House } from '../core/spec.ts';
import { hasLoose } from '../export/facade-things.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

export interface LooseChoice { row: HTMLLabelElement; box: HTMLInputElement; /** Shows the row where a facade is chosen and the house has such things. */ show(facade: boolean): void }

export function looseChoice(house: House, on: boolean, labelClass?: string): LooseChoice {
  const box = h('input', { type: 'checkbox', name: 'loose' }) as HTMLInputElement, any = hasLoose(house);
  box.checked = on;
  const row = h('label', labelClass ? { class: labelClass } : {}, h('span', {}, t('Furniture and other loose things outside')), box) as HTMLLabelElement;
  return { row, box, show: (facade) => { row.hidden = !facade || !any; } };
}
