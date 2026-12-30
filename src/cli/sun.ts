// home-studio sun <house.yaml> [--date YYYY-MM-DD]... [--lat N --lon E] [--north DEG] [--tz HOURS|ZONE] [--json]   (H6, #265)
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { studyDay, defaultDates, type DayStudy, type Place } from '../core/sun-study.ts';
import { incidenceOf, isSun, sunAt, sunMinutes, sunTable } from '../core/sun-table.ts';
import { neighbours } from '../build.ts';
import { plannedHouse } from '../core/part-states.ts';
import type { House } from '../core/spec.ts';

export class CliFailure extends Error {}

const HELP = `usage: home-studio sun <house.yaml> [--date YYYY-MM-DD] [--lat N --lon E] [--north DEG] [--tz HOURS|ZONE] [--json]
Hours of direct sun per window on a day (default: both solstices and equinoxes of this year; --date repeatable as a
comma list). Location: site.geo (or site.latitude/longitude) in the house file, else --lat/--lon. --north: compass bearing of the
plan's +y axis (default site.geo.north_deg, else 0: y is north). --tz: a time zone such as Europe/Stockholm (daylight saving followed) or a fixed UTC
offset in hours (default: the offset longitude/15, rounded, no daylight saving).
A window counts as lit when the sun is above the horizon, in front of the facade and not blocked by the house's own walls
or roofs. It is judged at its middle: part of it can be in sun while that point is shaded. Dormer windows and roof windows are not
listed. Gable triangles, balconies, terrain, neighbours, terrace shade and weather are not modelled yet.

home-studio sun <house.yaml> --table [--at ISO] [--json]   (K10, #287)
The sun table publish ships to Home Assistant for the windows and terraces ha_entities.sun selects (walls, roofs,
site.context neighbours and terrain block the sun): per element, in sun at --at (default now) and sun minutes that UTC day.`;

export async function runSun(argv: string[]): Promise<number> {
  try { return await run(argv); }
  catch (e) { if (e instanceof CliFailure) { console.error(e.message); return 2; } throw e; }
}

/** The options of `sun` and `solar`. */
export function optionsOf(argv: string[]): { pos: string[]; opt: Record<string, string> } {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (['--json', '--table', '--help'].includes(argv[i])) opt[argv[i].slice(2)] = '';
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  return { pos, opt };
}

/** Where the house stands and its time zone: the options, else its file. */
export function placeOf(opt: Record<string, string>, site: House['site']): Place {
  const latitude = opt.lat !== undefined ? Number(opt.lat) : site.latitude, longitude = opt.lon !== undefined ? Number(opt.lon) : site.longitude;
  if (latitude == null || longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude))
    throw new CliFailure('no location: the house has no site.latitude/longitude; pass --lat and --lon');
  const north = opt.north ? Number(opt.north) : site.geo?.north ?? 0;
  if (!Number.isFinite(north)) throw new CliFailure('--north must be a number');
  let tz: string | number = Math.round(longitude / 15);
  if (opt.tz !== undefined) {
    tz = /^[+-]?\d+(\.\d+)?$/.test(opt.tz) ? Number(opt.tz) : opt.tz;
    if (typeof tz === 'string') {
      try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { throw new CliFailure(`unknown time zone '${tz}' (want a name like Europe/Stockholm, or UTC offset hours)`); }
    }
  }
  return { latitude, longitude, north, tz };
}

/** `--date`: one or more, with commas between them; null: not given. */
export function datesOf(date: string | undefined): string[] | null {
  const dates = date ? date.split(',') : null;
  for (const d of dates ?? []) if (!/^\d{4}-\d\d-\d\d$/.test(d)) throw new CliFailure(`bad date '${d}', want YYYY-MM-DD`);
  return dates;
}

async function run(argv: string[]): Promise<number> {
  const { pos, opt } = optionsOf(argv);
  if ('help' in opt) { console.log(HELP); return 0; }
  if (!pos[0]) { console.log(HELP); return 1; }
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
  if ('table' in opt) return table(loaded, file, opt);
  const site = loaded.house.site;
  const place = placeOf(opt, site), { latitude, longitude, north, tz } = place, dates = datesOf(opt.date) ?? defaultDates(new Date().getUTCFullYear());
  const days: DayStudy[] = dates.map(d => studyDay(plannedHouse(loaded.house), d, place));
  if ('json' in opt) { console.log(JSON.stringify({ version: 1, place, days }, null, 1)); return 0; }
  console.log(`sun at ${latitude}, ${longitude} (${typeof tz === 'string' ? tz : `UTC${tz >= 0 ? '+' : ''}${tz}`}, north ${north}°)`);
  console.log('judged at the middle of each window; dormer windows and roof windows are not listed');
  for (const d of days) {
    console.log(`\n${d.date}  sunrise ${d.sunrise ?? '-'}  sunset ${d.sunset ?? '-'}${d.state === 'normal' ? '' : '  (' + d.state + ')'}`);
    if (!d.windows.length) console.log('  no windows in outer walls');
    for (const w of d.windows) console.log(`  ${w.id.padEnd(28)} ${w.facing.padEnd(3)} ${String(w.bearing).padStart(3)}°  ${w.hours.toFixed(1).padStart(5)} h${w.spells.length > 1 ? ` in ${w.spells.length} spells: ${w.spells.map((s) => s.join('-')).join(', ')}` : `  ${w.first ? w.first + '-' + w.last : '-'}`}${w.hours < w.unobstructedHours ? `  (${w.unobstructedHours.toFixed(1)} h without the house's own shade)` : ''}`);
  }
  return 0;
}

async function table(loaded: ReturnType<typeof loadHouse>, file: string, opt: Record<string, string>): Promise<number> {
  const at = opt.at ? Date.parse(opt.at) : Date.now();
  if (!Number.isFinite(at)) throw new CliFailure(`bad --at '${opt.at}', want an ISO time`);
  const ctx = await neighbours(loaded.house, async (p) => new Uint8Array(await readFile(resolve(dirname(file), p))));
  const t = sunTable(loaded.house, loaded.document.raw(), { neighbours: ctx });
  if (!t) { console.log('no sun table: the house has no ha_entities.sun (list windows, terraces or element references)'); return 0; }
  if ('json' in opt) { console.log(JSON.stringify(t, null, 1)); return 0; }
  const day = new Date(at).toISOString().slice(0, 10), d0 = Date.parse(day + 'T00:00:00Z');
  console.log(`sun table ${t.revision}: ${t.elements.length} element(s), blocked by ${t.obstructions.join(', ')}${t.available ? '' : `; unavailable: ${t.reason}`}`);
  for (const u of t.unresolved ?? []) console.log(`  ${u}: names no outer window or terrace`);
  for (const e of t.elements) {
    const c = sunAt(e, at);
    console.log(`  ${e.name.padEnd(28)} ${e.kind.padEnd(7)} ${(e.facing ?? '').padEnd(3)} ${c === null ? 'unavailable' : isSun(c) ? `sun (incidence ${incidenceOf(c)}°)` : c === '.' ? 'night' : 'shade'}  ${c === null ? '' : `${sunMinutes(e, d0, d0 + 86400000)} min on ${day} (UTC)`}`);
  }
  return 0;
}
