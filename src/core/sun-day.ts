// Sunrise and sunset as an automation sees them (#652): at the house's position, on a date, on the local clock, and
// how a period such as "between sunset and 17:00" is read. The generated Home Assistant rule is the same every day,
// so a period has one reading for the whole year: it runs past midnight, or it stays within one day. Pure.
import { sunTimes, zonedMinutes, zonedTime, zoneOffset, type Zone } from './solar.ts';

export interface SunSite { latitude: number; longitude: number; tz: Zone }
/** Seconds after local midnight; NaN on a day the sun does not rise or set (as Home Assistant: never true then). */
export interface SunDay { sunrise: number; sunset: number }

/** The house file gives no time zone: this computer's, when it fits the longitude, else the longitude's own. */
export function houseZone(longitude: number): Zone {
  const solar = longitude / 15, here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fits = [0, 6].every((month) => Math.abs(zoneOffset(Date.UTC(2026, month, 1), here) / 60 - solar) <= 3.5);
  return here && fits ? here : Math.round(solar);
}

export function sunSite(site: { latitude?: number; longitude?: number } | undefined, zone?: Zone): SunSite | undefined {
  const lat = site?.latitude, lon = site?.longitude;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  return { latitude: lat, longitude: lon, tz: zone ?? houseZone(lon) };
}

export function sunDay(place: SunSite, date: string): SunDay {
  const t = sunTimes(new Date(zonedTime(date, 0, place.tz)), place.latitude, place.longitude);
  const sec = (at: Date | null) => (at ? Math.min(Math.round(zonedMinutes(at.getTime(), place.tz)), 1439) * 60 : NaN);
  return { sunrise: sec(t.sunrise), sunset: sec(t.sunset) };
}

/** "HH:MM", or "none" on a day without it. */
export const sunHhmm = (sec: number) => (Number.isFinite(sec) ? `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}` : 'none');

const years = new Map<string, SunDay[]>();
/** Every third day of a year, and both solstices. */
export function yearSun(place: SunSite): SunDay[] {
  const key = `${place.latitude},${place.longitude},${place.tz}`;
  let days = years.get(key);
  if (!days) {
    const dates = Array.from({ length: 122 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i * 3)).toISOString().slice(0, 10));
    years.set(key, days = [...dates, '2026-06-21', '2026-12-21'].map((d) => sunDay(place, d)));
  }
  return days;
}

export interface Period {
  /** The period runs past midnight (an `or` in the rule); else it lies within one day (an `and`). */
  wraps: boolean;
  /** One end is the sun, the other a clock time they can pass each other: on some days of the year the reading gives
   *  an empty period (within one day) or the whole day (past midnight). */
  season: boolean;
  sun: 'sunrise' | 'sunset';
  /** The period starts at the sun (else it ends there). */
  starts: boolean;
  /** The clock end, seconds after midnight (NaN: both ends are the sun). */
  clock: number;
}

const H = 3600;
/** When the two ends change order during the year, or nothing is known: a morning time after sunset, and an evening
 *  time before sunrise, are the next day; "sunrise to 02:00" and "23:00 to sunset" too. Else within one day. */
const usual = (sun: 'sunrise' | 'sunset', starts: boolean, at: number): boolean =>
  starts ? at <= (sun === 'sunset' ? 12 : 3) * H : at >= (sun === 'sunset' ? 23 : 12) * H;
/** Without a position: the clock times the sun can plausibly pass. */
const COULD: Record<'sunrise' | 'sunset', [number, number]> = { sunrise: [3 * H, 10 * H], sunset: [14 * H, 23 * H] };

/** How [from, to] is read when an end is the sun; `clockSeconds` reads the other end. */
export function sunPeriod(from: string, to: string, clockSeconds: (v: string) => number, days?: SunDay[]): Period | null {
  const isSun = (x: string): x is 'sunrise' | 'sunset' => x === 'sunset' || x === 'sunrise';
  if (isSun(from) && isSun(to)) return { wraps: from === 'sunset' && to === 'sunrise', season: false, sun: from, starts: true, clock: NaN };
  const starts = isSun(from), sun = starts ? from : to;
  if (!isSun(sun)) return null;
  const at = clockSeconds(starts ? to : from);
  const orders = (days ?? []).map((d) => d[sun]).filter(Number.isFinite).map((e) => (starts ? e > at : at > e));
  if (orders.length) {
    const past = orders.includes(true), within = orders.includes(false);
    return { wraps: past && within ? usual(sun, starts, at) : past, season: past && within, sun, starts, clock: at };
  }
  const [lo, hi] = COULD[sun];
  return { wraps: usual(sun, starts, at), season: at > lo && at < hi, sun, starts, clock: at };
}
