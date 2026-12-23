// Solar position (NOAA's approximation, good to a fraction of a degree) and sunrise/sunset. Pure; no house knowledge.
// Azimuth is degrees clockwise from north (0 N, 90 E, 180 S); elevation is degrees above the horizon.
import { utcOffset } from './playback.ts';

const RAD = Math.PI / 180;

/** A local time zone: an IANA name ('Europe/Stockholm', daylight saving included) or a fixed UTC offset in hours. */
export type Zone = string | number;

/** The zone's UTC offset in minutes at instant `t` (ms). */
export const zoneOffset = (t: number, zone: Zone): number => (typeof zone === 'number' ? zone * 60 : utcOffset(t, zone));

/** The instant (ms UTC) the clock in `zone` shows `minutes` after midnight on `date` (YYYY-MM-DD). `minutes` may
 *  run past the day (1440: the next midnight). A time the clock skips in spring is taken an hour later. */
export function zonedTime(date: string, minutes: number, zone: Zone): number {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  const at = (offset: number) => wall - offset * 60000;
  // the offsets a day before and after differ only round a change; take the one that reads back as `wall`
  const a = zoneOffset(wall - 86400000, zone), b = zoneOffset(wall + 86400000, zone);
  if (a !== b && zoneOffset(at(a), zone) !== a && zoneOffset(at(b), zone) === b) return at(b);
  return at(a);
}

/** Minutes after local midnight that the clock in `zone` shows at instant `t`. */
export function zonedMinutes(t: number, zone: Zone): number {
  return ((((t / 60000 + zoneOffset(t, zone)) % 1440) + 1440) % 1440);
}

export interface SunPos { elevation: number; azimuth: number }

export function sunPosition(at: Date, latitude: number, longitude: number): SunPos {
  const jd = at.getTime() / 86400000 + 2440587.5, t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * m * RAD) * (0.019993 - 0.000101 * t) + Math.sin(3 * m * RAD) * 0.000289;
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * RAD);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos((125.04 - 1934.136 * t) * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
  const y = Math.tan((eps / 2) * RAD) ** 2;
  const eqt = 4 / RAD * (y * Math.sin(2 * l0 * RAD) - 2 * e * Math.sin(m * RAD) + 4 * e * y * Math.sin(m * RAD) * Math.cos(2 * l0 * RAD)
    - 0.5 * y * y * Math.sin(4 * l0 * RAD) - 1.25 * e * e * Math.sin(2 * m * RAD));
  const minutes = at.getUTCHours() * 60 + at.getUTCMinutes() + at.getUTCSeconds() / 60 + at.getUTCMilliseconds() / 60000;
  const ha = ((minutes + eqt + 4 * longitude) / 4 - 180) * RAD;
  const lat = latitude * RAD;
  const cosZ = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const zen = Math.acos(Math.max(-1, Math.min(1, cosZ)));
  let az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / RAD + 180;
  az = ((az % 360) + 360) % 360;
  return { elevation: 90 - zen / RAD, azimuth: az };
}

/** Unit vector towards the sun in house axes (x east, y north, z up), the plan turned `north` degrees
 *  (the compass bearing of the house's +y axis; 0 when +y is north). */
export function sunVector(p: SunPos, north = 0): [number, number, number] {
  const az = (p.azimuth - north) * RAD, el = p.elevation * RAD;
  return [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
}

export interface SunTimes { sunrise: Date | null; sunset: Date | null; state: 'normal' | 'polar-night' | 'midnight-sun' }

/** Sunrise and sunset (sun centre at -0.833°) in the 24 h from `dayStartUtc`, found by scanning per minute. */
export function sunTimes(dayStartUtc: Date, latitude: number, longitude: number): SunTimes {
  const H = -0.833, t0 = dayStartUtc.getTime();
  let prev = sunPosition(dayStartUtc, latitude, longitude).elevation;
  let sunrise: Date | null = null, sunset: Date | null = null, anyUp = prev > H, anyDown = prev <= H;
  for (let i = 1; i <= 1440; i++) {
    const cur = sunPosition(new Date(t0 + i * 60000), latitude, longitude).elevation;
    if (cur > H) anyUp = true; else anyDown = true;
    const at = () => new Date(t0 + (i - 1 + (H - prev) / (cur - prev)) * 60000);
    if (prev <= H && cur > H && !sunrise) sunrise = at();
    if (prev > H && cur <= H && !sunset) sunset = at();
    prev = cur;
  }
  return { sunrise, sunset, state: anyUp && anyDown ? 'normal' : anyUp ? 'midnight-sun' : 'polar-night' };
}
