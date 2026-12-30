// The pages of the House settings window (#868): which section stands on which, made of the sections' own builders. Only
// the page on show is built.
import { buildingName } from './building-view.ts';
import type { Editor } from './editor.ts';
import { openRules } from './house-check.ts';
import type { CategoryId } from './house-settings-places.ts';
import { t } from './i18n.ts';
import { homeBuildingSection } from './home-building-panel.ts';
import { limitsSection } from './limits-panel.ts';
import { missingSection } from './missing-panel.ts';
import { neighbourRows } from './neighbour-rows.ts';
import { definitionsSection } from './panel-components.ts';
import { foundationSection } from './panel-foundation.ts';
import { linksSection } from './panel-ha-links.ts';
import { houseSources } from './panel-history.ts';
import { languageSection, nameSection, plotSection, sizesSection } from './panel-house.ts';
import { parcelSection } from './panel-parcel.ts';
import { peopleSection } from './panel-people.ts';
import { placeSection } from './panel-place.ts';
import { rulesSection } from './panel-rules.ts';
import { groundBuildings, settleSection } from './panel-settle.ts';
import { groundShape } from './panel-terrain.ts';
import { h } from './panel.ts';

/** A section by its id in SECTIONS; without a title where the page's own says it. */
function section(id: string, title: string, body: (HTMLElement | null)[], heading = true): HTMLElement | null {
  const inside = body.filter((x): x is HTMLElement => !!x);
  return inside.length ? h('section', { 'data-settings': id, 'aria-label': title, tabindex: '-1' }, ...(heading ? [h('h4', {}, title)] : []), ...inside) : null;
}

/** The page's button for the files, which lies in the page (index.html, #house-work-actions) while it is not shown. */
function filesButton(): HTMLElement | null { return document.getElementById('menu-assets'); }
/** Put the borrowed button back before the page is emptied, so that Search can press it from anywhere. */
export function giveBack(page: HTMLElement): void {
  const b = page.querySelector('#menu-assets');
  if (b) document.getElementById('house-work-actions')?.append(b);
}

/** The building the ground page is about (null: the house), until another is chosen there. */
let building: string | null = null;
/** The window opens on the building on show. */
export function startAtBuilding(ed: Editor): void {
  const { vp } = ed, own = ed.raw?.floors?.[ed.floorIndex]?.building;
  building = vp.site ? null : vp.roof ? vp.roofBuilding : typeof own === 'string' && own ? own : null;
}
function buildingRow(all: (string | null)[], of: string | null, again: () => void): HTMLElement {
  const pick = h('select', { id: 'settings-building' }, ...all.map((b) => h('option', { value: b ?? '' }, buildingName(b)))) as HTMLSelectElement;
  pick.value = of ?? '';
  pick.onchange = () => { building = pick.value || null; again(); };
  return h('div', { class: 'row settings-building' }, h('label', { for: 'settings-building' }, t('Building')), h('div', { class: 'vals' }, pick));
}

/** `again`: draws the page again. */
export function pageOf(ed: Editor, category: CategoryId, again: () => void): HTMLElement[] {
  const all: Record<CategoryId, () => (HTMLElement | null)[]> = {
    general: () => [
      section('rename-house', t('Name of the house'), [nameSection(ed)]),
      section('house-language', t('Language of the house file'), [languageSection(ed)]),
      section('measured', t('Where the measurements come from'), [houseSources(ed)]),
      section('files', t('Files the house uses'), [filesButton()]),
    ],
    sizes: () => [section('usual-sizes', t('Usual sizes'), [sizesSection(ed)], false)],
    components: () => [section('components', t('Components and styles'), [definitionsSection(ed)], false)],
    place: () => [
      section('place-on-map', t('Place on map'), [placeSection(ed)], false),
      section('home-building', t('The building your home is in'), [homeBuildingSection(ed)]),
      section('fetch-neighbours', t('Neighbouring houses'), [neighbourRows(ed)]),
    ],
    plot: () => [section('plot-ground', t('Plot and garden level'), [plotSection(ed)]), section('plot:line', t('Property line'), [parcelSection(ed)])],
    ground: () => {
      const all = groundBuildings(ed), of = all.includes(building) ? building : all[0] ?? null;
      return [
        section('plot:ground', t('Slope of the plot'), [groundShape(ed)]),
        all.length > 1 ? buildingRow(all, of, again) : null,
        section('foundation', t('Foundation'), [foundationSection(ed, of)]),
        section('sit-on-ground', t('Building and ground'), [settleSection(ed, of)]),
      ];
    },
    rules: () => {
      const rules = h('button', { type: 'button', 'data-act': 'design-rules' }, t('Design rules…')) as HTMLButtonElement;
      rules.onclick = () => openRules(ed);
      return [
        section('design-rules', t('Design rules'), [h('p', { class: 'sub' }, t('What Check the house looks for, and the distances it goes by.')), rules]),
        section('kept-rules', t('Kept rules'), [rulesSection(ed)]),
        section('plot:limits', t('Limits on what may be built'), [limitsSection(ed)]),
      ];
    },
    ha: () => [linksSection(ed), section('missing', t('Not linked'), [missingSection(ed, again)]), section('people', t('Who is in which room'), [peopleSection(ed)])],
  };
  return all[category]().filter((x): x is HTMLElement => !!x);
}
