// Render's "Season" (#455, #326): the viewer's simulated season (viewer/season.ts) for the date of "Sun and time".
// One date drives both: choosing a named season moves the date to that season's day, and picking a date in another
// season turns the choice into "As the date". While a season is on the viewer shows a clear sky and no device
// states, so the panel's weather and device controls step aside. View only: nothing is written to the house.

import type { SeasonInfo, SeasonSpec } from '../viewer/contract.ts';
import { SEASON_NAMES, resolveSeason, seasonOf, type SeasonName } from '../viewer/season.ts';
import { h } from './panel.ts';
import { lang, t } from './i18n.ts';

export type SeasonChoice = 'off' | 'date' | SeasonName;
export const SEASON_CHOICES: readonly SeasonChoice[] = ['off', 'date', ...SEASON_NAMES];

const day = (date: string) => new Date(`${date}T12:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The date (YYYY-MM-DD) a chosen season is shown on: the current one if it is in that season, else the season's
 *  own day in the same year. */
export function seasonDate(choice: SeasonChoice, date: string, latitude: number): string {
  if (choice === 'off' || choice === 'date' || seasonOf(day(date), latitude) === choice) return date;
  return iso(resolveSeason({ season: choice }, day(date), { latitude, longitude: 0 }).date);
}

/** The choice after the date was picked by hand: a named season the date has left becomes "As the date". */
export function choiceForDate(choice: SeasonChoice, date: string, latitude: number): SeasonChoice {
  return choice === 'off' || choice === 'date' || seasonOf(day(date), latitude) === choice ? choice : 'date';
}

/** What to ask the viewer for (null: off). */
export function seasonSpec(choice: SeasonChoice, at: Date): SeasonSpec | null {
  return choice === 'off' ? null : choice === 'date' ? { date: at } : { season: choice, date: at };
}

/** What each choice is called (Render's panel and the Realistic one). */
export const NAMES: Record<SeasonChoice, () => string> = {
  off: () => t('Off'), date: () => t('As the date'),
  spring: () => t('Spring'), summer: () => t('Summer'), autumn: () => t('Autumn'), winter: () => t('Winter'),
};

/** The viewer's own label, in the app's language. */
function labelText(info: SeasonInfo): string {
  if (lang === 'en') return info.label;
  return t('Simulated: {season}, {when} — not observed weather',
    { season: NAMES[info.season]().toLowerCase(), when: new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(info.date)) });
}

export interface SeasonSection {
  el: HTMLElement;
  /** Show the choice and what the viewer says it is showing. */
  draw(choice: SeasonChoice, info: SeasonInfo | null): void;
}

export function seasonSection(choose: (choice: SeasonChoice) => void): SeasonSection {
  const select = h('select', { 'data-sim': 'season', 'aria-label': t('Season') }) as HTMLSelectElement;
  select.replaceChildren(...SEASON_CHOICES.map((c) => new Option(NAMES[c](), c)));
  select.onchange = () => choose(select.value as SeasonChoice);
  const label = h('p', { class: 'render-season-label', role: 'status', 'data-season': 'label', hidden: '' });
  const note = h('p', { class: 'muted' });
  const el = h('section', { class: 'render-sec render-season' }, h('h5', {}, t('Season')), select, label, note);
  return {
    el,
    draw(choice, info) {
      select.value = choice;
      const text = info ? labelText(info) : '';
      if (label.textContent !== text) label.textContent = text;
      label.hidden = !info;
      note.textContent = info
        ? t('A season has a clear sky and shows no devices, so weather, lamps and sensors wait until it is off. Outdoor lights follow the sun.')
        : t('Leaves, snow, garden growth and outdoor lights as they would be on the date.');
    },
  };
}
