// "Include planned parts" in the export dialogs (#843): a drawing or a model file for others is made of the house as
// built; this draws the planned parts too, for drawings of a planned change such as a building permit. Shown only when
// the house has a planned part, and off each time the dialog opens.
import { plannedRefs } from '../core/house-parts.ts';
import type { House } from '../core/spec.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

export interface PlannedChoice {
  /** The row for the dialog's form; hidden when the house has no planned part. */
  row: HTMLElement;
  box: HTMLInputElement;
  /** Whether the planned parts go in: checked, and the house (asked again: it may have changed) has one. */
  on(house?: House): boolean;
}

export function plannedChoice(house: House, id: string): PlannedChoice {
  const box = h('input', { type: 'checkbox', name: 'planned', class: 'include-planned', 'aria-describedby': `${id}-planned` }) as HTMLInputElement;
  const row = h('div', { class: 'planned-parts' }, h('label', {}, box, t('Include planned parts')),
    h('p', { class: 'note', id: `${id}-planned` }, t('For drawings of a planned change, such as for a building permit. Without it, only what is built is drawn.')));
  const has = (x: House) => plannedRefs(x).size > 0 || !!x.parts?.some((p) => p.built === false && p.out);      // a part that only takes things away (#935)
  row.hidden = !has(house);
  return { row, box, on: (now = house) => !row.hidden && box.checked && has(now) };
}
