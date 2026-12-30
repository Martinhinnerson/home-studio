// Render's "Sun and time" (#265, #393): the simulated clock (a date and a time of day that move the sun and its
// shadows) with sunrise and sunset marked, and each window's hours of direct sun that day (core/sun-study.ts) on
// the viewed floor. Everything here drives the preview only; none of it is an edit. data-sim/data-sun are for tests.

import type { House } from '../core/spec.ts';
import { studyDay, type DayStudy, type WindowSun } from '../core/sun-study.ts';
import { h } from './panel.ts';
import type { SimulatedStates } from './render-sim.ts';
import { SUN } from './sim-weather.ts';
import { upFaces } from './panel-place.ts';
import { t } from './i18n.ts';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** The viewer draws the sun's light from no lower than this (viewer/core.ts). */
const LOWEST_LIGHT = 14;
export const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** Where the house is for the sun; without a position: 50° N and the longitude of the browser's time zone. */
export function sunPlace(site: { latitude?: number; longitude?: number } | undefined): { latitude: number; longitude: number; timeZone: string } {
  return {
    latitude: site?.latitude ?? 50,
    longitude: site?.longitude ?? -new Date().getTimezoneOffset() / 4,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** 'sun 20° up, S', or 'sun down, N'. */
export const sunText = (elevation: number, azimuth: number): string =>
  t('sun {where}, {direction}', { where: elevation > 0 ? t('{deg}° up', { deg: Math.round(elevation) }) : t('down'), direction: t(COMPASS[Math.round(azimuth / 45) % 8]!) });

/** Each window's hours of direct sun on `date`, for Render and the Realistic view; null when it cannot be told. */
export function windowStudy(house: House, date: string, place: { latitude: number; longitude: number; timeZone?: string }): DayStudy | null {
  const { latitude, longitude, timeZone } = place;
  try { return studyDay(house, date, { latitude, longitude, north: house.site.geo?.north ?? 0, tz: timeZone ?? 0 }); }
  catch { return null; }
}

/** What the hours take into account. */
export const shadeNote = (): string => t('Walls and roofs shade; terrain, trees, neighbours, balconies and weather do not.')
  + ' ' + t('A window is judged at its middle. Dormer windows and roof windows are not listed.');

/** The windows of the floor shown ('all' and 'outdoor': every floor), with their hours; `pick` makes each a button. */
export function windowList(house: House | null, study: DayStudy, floor: string, pick?: (w: WindowSun) => void): HTMLElement[] {
  const out: HTMLElement[] = [];
  const floors = (house?.floors ?? []).filter((f) => floor === 'all' || floor === 'outdoor' || f.id === floor);
  for (const f of floors) {
    const list = study.windows.filter((w) => w.floor === f.id);
    if (!list.length) continue;
    if (floors.length > 1) out.push(h('h6', {}, f.name || f.id));
    const seen = new Map<string, number>();
    out.push(h('ul', {}, ...list.map((w: WindowSun) => {
      const base = `${w.room ?? t('Window')}, ${t(w.facing)}`, n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const cells = [h('span', {}, n > 1 ? `${base} (${n})` : base),
        h('b', {}, `${w.hours.toFixed(1)} h`),
        h('small', { class: 'muted' }, w.spells.length > 1 ? t('in {n} spells: {spells}', { n: w.spells.length, spells: w.spells.map((s) => s.join('–')).join(', ') })
          : w.first ? t('between {first} and {last}', { first: w.first, last: w.last! }) : t('no direct sun'))];
      const attrs = { 'data-window': w.id, title: t('{id} · faces {bearing}°', { id: w.id, bearing: w.bearing }) };
      if (!pick) return h('li', attrs, ...cells);
      const button = h('button', { type: 'button' }, ...cells) as HTMLButtonElement;
      button.onclick = () => pick(w);
      return h('li', attrs, button);
    })));
  }
  if (!out.length) out.push(h('p', { class: 'muted' }, t('No windows in outer walls here.')));
  return out;
}

export interface SunSection {
  el: HTMLElement;
  /** The floor on screen ('all' and 'outdoor' list every floor). */
  setFloor(floor: string): void;
  /** Show another date (a season was chosen). */
  setDate(date: string): void;
  /** Show the source's own date and time again (an automation try-out moved them). */
  sync(): void;
}

/** `located` is false when the house file gives no latitude or longitude and the place is assumed. */
export function sunSection(src: SimulatedStates, house: House | null, located: boolean,
  changed: (what: 'date' | 'time') => void = () => {}): SunSection {
  const { latitude, longitude, timeZone } = src.place;
  const north = house?.site.geo?.north ?? 0;         // the bearing of +y (#406)
  let floor = 'all';
  let study: DayStudy | null = null;

  const date = h('input', { type: 'date', 'data-sim': 'date', 'aria-label': t('Date') }) as HTMLInputElement;
  date.value = src.settings.date;
  const readout = h('span', { class: 'muted sun-readout' });
  const time = h('input', { type: 'range', min: '0', max: '1435', step: '5', 'data-sim': 'time', 'aria-label': t('Time of day') }) as HTMLInputElement;
  time.value = String(src.settings.minutes);
  const track = h('div', { class: 'sun-track', 'aria-hidden': 'true' });
  const marks = h('p', { class: 'sun-marks muted', 'data-sun': 'marks' }, '');
  const low = h('p', { class: 'sun-note muted', 'data-sun': 'low', hidden: '' },
    t('Low sun: the 3D view draws its shadows as from {LOWEST_LIGHT}° up. The hours below use its true height.', { LOWEST_LIGHT }));
  const windows = h('div', { class: 'sun-windows', 'data-sun': 'windows' });
  const about = h('p', { class: 'sun-note muted' },
    shadeNote() + ' ' + (north ? upFaces(north) : t('+y is north.'))
    + (timeZone ? t(' Times in {timeZone}.', { timeZone }) : '')
    + (located ? '' : t(' The house has no latitude and longitude: {lat}° N is assumed.', { lat: Math.round(latitude) })));

  const showSun = () => {
    const a = src.state(SUN)?.attributes ?? {};
    const el = Number(a.elevation), az = Number(a.azimuth);
    const sun = sunText(el, az);
    readout.textContent = `${hhmm(src.settings.minutes)} · ${sun}`;
    time.setAttribute('aria-valuetext', `${hhmm(src.settings.minutes)}, ${sun}`);
    low.hidden = !(el > 0 && el < LOWEST_LIGHT);
  };

  const showMarks = () => {
    const rise = study?.sunrise, set = study?.sunset;
    marks.textContent = !study ? ''
      : study.state === 'polar-night' ? t('The sun does not rise.')
      : study.state === 'midnight-sun' ? t('The sun does not set.')
      : t('Sunrise {n} · Sunset {n2}', { n: rise ?? '–', n2: set ?? '–' });
    // the daylight on the slider's own scale; the insets are half the thumb
    const at = (m: number) => `calc(8px + (100% - 16px) * ${(Math.min(1435, m) / 1435).toFixed(4)})`;
    const from = rise ? minutesOf(rise) : 0, to = set ? minutesOf(set) : 1440;
    const spans: [number, number][] = !study || study.state === 'polar-night' ? []
      : study.state === 'midnight-sun' ? [[0, 1440]] : from <= to ? [[from, to]] : [[0, to], [from, 1440]];
    track.replaceChildren(...spans.map(([a, b]) => h('span', { class: 'day', style: `left:${at(a)};width:calc(${at(b)} - ${at(a)})` })),
      ...[[rise, t('Sunrise')], [set, t('Sunset')]].flatMap(([t, name]) => (t ? [h('span', { class: 'mark', 'data-sun': name!.toLowerCase(), title: `${name} ${t}`, style: `left:${at(minutesOf(t))}` })] : [])));
  };

  const showWindows = () => {
    windows.replaceChildren(...(study ? windowList(house, study, floor) : []));
  };

  const restudy = () => {
    study = house ? windowStudy(house, src.settings.date, src.place) : null;
    showMarks();
    showWindows();
  };

  time.oninput = () => { src.update({ minutes: Number(time.value) }); showSun(); changed('time'); };
  const useDate = (d: string) => { src.update({ date: d }); showSun(); restudy(); };
  date.onchange = () => { if (date.value) { useDate(date.value); changed('date'); } };
  showSun();
  restudy();

  const el = h('section', { class: 'render-sec sun' }, h('h5', {}, t('Sun and time')),
    h('div', { class: 'row' }, date, readout), time, track, marks, low,
    h('details', { open: '' }, h('summary', {}, h('h5', {}, t('Direct sun by window'))), windows), about);
  return { el, setFloor: (f) => { if (f !== floor) { floor = f; showWindows(); } }, setDate: (d) => { date.value = d; useDate(d); },
    sync: () => { time.value = String(src.settings.minutes); if (date.value !== src.settings.date) { date.value = src.settings.date; restudy(); } showSun(); } };
}
