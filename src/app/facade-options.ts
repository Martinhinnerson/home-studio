// The facades (#874) in the export dialogs' Plan lists: a group after the floors and the site plan, four for each
// building, named in the editor's language as the drawing names them. A choice's value is `facade:` and facadeKey.
import { forOthers } from '../core/house-parts.ts';
import type { House } from '../core/spec.ts';
import { facadeChoices, facadeKey, parseFacade, type FacadeSide } from '../export/facade.ts';
import { facadeBuildings } from '../export/facade-model.ts';
import { h } from './panel.ts';
import { lang, t } from './i18n.ts';
import { sheetLanguage } from './sheet-names.ts';

const MARK = 'facade:';

/** Planned parts counted in: a building that is still to be built has facades too, once they are included. */
export const facadeNames = (house: House, planned = true): [string, string][] =>
  facadeChoices(house, { ...sheetLanguage(undefined, lang, lang), planned }).map((c) => [facadeKey(c), c.name]);

/** Adds the group; nothing for a house without walls. */
export function addFacades(select: HTMLSelectElement, house: House): void {
  const list = facadeNames(house);
  if (list.length) select.append(h('optgroup', { label: t('Facades') }, ...list.map(([key, name]) => h('option', { value: MARK + key }, name))));
}

/** Says so when the building chosen is itself only planned and the drawing leaves planned parts out. */
export function checkPlanned(house: House, building: string | null, planned?: boolean): void {
  if (!facadeBuildings(forOthers(house, planned)).includes(building)) throw new Error(t('This building is only planned. Tick “Include planned parts” to draw it.'));
}

/** The facade a Plan list has chosen; null for a floor or the site plan. */
export function chosenFacade(house: House, value: string): { side: FacadeSide; building: string | null } | null {
  return value.startsWith(MARK) ? parseFacade(house, value.slice(MARK.length)) : null;
}
