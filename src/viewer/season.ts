// Simulated seasons (#326, roadmap Q4, extending H6): what a date does to the outside of the house, as a scene
// option of the viewer (`season`, setSeason) and the `seasons` compare render. One date (and the house's place) gives:
// deciduous foliage (autumn tints, bare in winter; conifers and hedges stay), snow and frost on the ground and roofs
// (a surface layer of the existing materials, never new objects), garden growth (plants with a `planted` date grow
// toward their species' mature size), exterior lights on after sunset, and the sun's position.
//
// Simulated, never observed: the viewer keeps this apart from the weather entity and live states, and every label
// says "Simulated: … — not observed weather". Pure: no DOM, no three.js (tests and the CLI import it directly).

import { sunPosition, type SunPos } from '../core/solar.ts';

export type SeasonName = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASON_NAMES: readonly SeasonName[] = ['spring', 'summer', 'autumn', 'winter'];

/** What a host asks for: a season (its default date this year), a date, or both (the date wins for everything but the
 *  name). `badge: false` hides the viewer's own "Simulated" pill (a host that labels the picture itself). */
export interface SeasonSpec { season?: SeasonName; date?: string | number | Date; badge?: boolean }

export interface Place { latitude: number; longitude: number }
/** The viewer's own fallback when neither Home Assistant nor the house file says where the house is. */
export const DEFAULT_PLACE: Readonly<Place> = { latitude: 52, longitude: 0 };

/** Each season's default day in the northern hemisphere (month 0-11, day), at noon; six months later in the south.
 *  Chosen where the season is plain to see: fresh leaves, full summer, autumn colours, deep winter. */
export const SEASON_DAYS: Readonly<Record<SeasonName, readonly [number, number]>> = {
  spring: [4, 10], summer: [6, 15], autumn: [9, 10], winter: [0, 15],
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** The year's position in months (0 = New Year, 8 = 1 September), southern dates shifted by six months. */
function monthPos(d: Date, latitude: number): number {
  return (d.getMonth() + d.getDate() / 31 + (latitude < 0 ? 6 : 0)) % 12;
}

/** The meteorological season of a date at a latitude (March-May spring in the north, September-November in the south). */
export function seasonOf(d: Date, latitude: number): SeasonName {
  const m = (d.getMonth() + (latitude < 0 ? 6 : 0)) % 12;
  return m >= 2 && m <= 4 ? 'spring' : m >= 5 && m <= 7 ? 'summer' : m >= 8 && m <= 10 ? 'autumn' : 'winter';
}

/** How far into autumn colours and into winter the deciduous leaves are (0-1 each): the viewer's own rule, shared. */
export function leafSeason(d: Date, latitude: number): { autumn: number; winter: number } {
  const m = monthPos(d, latitude);
  const autumn = smooth(8.5, 9.4, m) * (1 - smooth(10.2, 10.9, m));
  const winter = m > 6 ? smooth(10.2, 10.9, m) : 1 - smooth(3.2, 4.2, m);
  return { autumn, winter };
}

/** A date to show: the spec's date, else the season's default day (noon, local time) in `now`'s year. */
export function resolveSeason(spec: SeasonSpec, now: Date, place: Place = DEFAULT_PLACE): { season: SeasonName; date: Date } {
  if (spec.season !== undefined && !SEASON_NAMES.includes(spec.season)) throw new Error(`season is one of ${SEASON_NAMES.join(', ')}`);
  if (spec.date !== undefined && spec.date !== null) {
    const date = spec.date instanceof Date ? new Date(spec.date.getTime()) : new Date(spec.date);
    if (!Number.isFinite(date.getTime())) throw new Error(`season date ${JSON.stringify(spec.date)} is not a date`);
    return { season: spec.season ?? seasonOf(date, place.latitude), date };
  }
  const season = spec.season ?? seasonOf(now, place.latitude);
  const [m, d] = SEASON_DAYS[season];
  return { season, date: new Date(now.getFullYear(), (m + (place.latitude < 0 ? 6 : 0)) % 12, d, 12, 0) };
}

export interface SeasonState {
  season: SeasonName;
  /** Autumn colour and winter tone of deciduous leaves (0-1), as the viewer's `seasons` feature. */
  autumn: number;
  winter: number;
  /** Share of deciduous leaves gone (0 full crown, 1 bare). Conifers and clipped hedges keep theirs. */
  bare: number;
  /** Snow and frost cover (0-1) on the ground, roofs (by slope: the viewer's cover settles on what faces up) and paving. */
  snow: number;
  frost: number;
  /** A rough outdoor temperature (°C) for the date and latitude: ponds freeze below zero. Not a forecast. */
  temperature: number;
  sun: SunPos;
  /** Exterior lights are on: the sun is below the horizon (after sunset, before sunrise). */
  lightsOn: boolean;
}

/** Everything the season changes, for a moment at a place. Deterministic: the same date and place give the same state. */
export function seasonState(date: Date, place: Place = DEFAULT_PLACE, season?: SeasonName): SeasonState {
  const lat = place.latitude, abs = Math.abs(lat), m = monthPos(date, lat);
  const { autumn, winter } = leafSeason(date, lat);
  // snow lies from late November to early March, where winters are cold enough (more of it the further from the equator)
  const snowSeason = m > 6 ? smooth(10.6, 11.3, m) : 1 - smooth(2.3, 3.2, m);
  const snowy = smooth(42, 55, abs), cold = m > 6 ? smooth(9.8, 10.6, m) : 1 - smooth(3.0, 4.0, m);
  const snow = Math.round(snowSeason * snowy * 100) / 100;
  const frost = Math.round(Math.max(0, cold * smooth(35, 50, abs) - snow) * 0.7 * 100) / 100;
  const doy = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / 864e5;
  const phase = 2 * Math.PI * (doy - 200 + (lat < 0 ? 182 : 0)) / 365;
  const temperature = Math.round((27 - 0.4 * abs + Math.max(2, 0.25 * abs - 3) * Math.cos(phase)) * 10) / 10;
  const sun = sunPosition(date, lat, place.longitude);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { season: season ?? seasonOf(date, lat), autumn: r(autumn), winter: r(winter), bare: r(winter), snow, frost, temperature,
    sun: { elevation: r(sun.elevation), azimuth: r(sun.azimuth) }, lightsOn: sun.elevation < -0.833 };
}

// ------------------------------------------------------------------------------------------------ growth

/** The year a `planted` value names, as a fractional year: 2019, "2019", "2019-05" or "2019-05-12". NaN otherwise. */
export function plantedYear(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const m = /^(\d{4})(?:-(\d\d)(?:-(\d\d))?)?$/.exec(v.trim());
  if (!m) return NaN;
  return Number(m[1]) + ((Number(m[2] ?? 1) - 1) + (Number(m[3] ?? 1) - 1) / 31) / 12;
}

const yearOf = (d: Date) => d.getFullYear() + (d.getMonth() + (d.getDate() - 1) / 31) / 12;

/** The size a plant has `age` years after planting, as a share of its species' mature size: planted at `start`,
 *  growing evenly to full size at `mature` years, then no more (capped). */
export function sizeAt(age: number, mature: number, start = 0.3): number {
  return start + (1 - start) * clamp01(Math.max(0, age) / Math.max(0.5, mature));
}

/** How much larger (or smaller) a plant is at `at` than now. The model shows it as it is now; a plant planted in
 *  `planted` takes `mature` years to its species' full size, and never grows past it. 1 for no or a bad date. */
export function growthScale(planted: unknown, at: Date, now: Date, mature = 15): number {
  const p = plantedYear(planted);
  if (!Number.isFinite(p) || !(mature > 0)) return 1;
  const k = sizeAt(yearOf(at) - p, mature) / sizeAt(yearOf(now) - p, mature);
  return Math.round(k * 1000) / 1000;
}

// ------------------------------------------------------------------------------------------------ labels

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "15 Jan 15:00" (with the year: "15 Jan 2031 15:00") in local time, or at a fixed UTC offset (minutes; the house's
 *  clock in the CLI). */
export function shortDate(d: Date, offsetMin?: number, withYear = false): string {
  const t = offsetMin === undefined ? d : new Date(d.getTime() + offsetMin * 60000);
  const [day, mon, h, mi] = offsetMin === undefined ? [t.getDate(), t.getMonth(), t.getHours(), t.getMinutes()]
    : [t.getUTCDate(), t.getUTCMonth(), t.getUTCHours(), t.getUTCMinutes()];
  const year = withYear ? ` ${offsetMin === undefined ? t.getFullYear() : t.getUTCFullYear()}` : '';
  return `${day} ${MONTHS[mon]}${year} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

/** The label every simulated picture carries: "Simulated: winter, 15 Jan 15:00 — not observed weather". */
export function seasonLabel(season: SeasonName, d: Date, offsetMin?: number, withYear = false): string {
  return `Simulated: ${season}, ${shortDate(d, offsetMin, withYear)} — not observed weather`;
}
