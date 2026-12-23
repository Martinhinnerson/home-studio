// home-studio sun <house.yaml> [--date YYYY-MM-DD]... [--lat N --lon E] [--north DEG] [--tz HOURS|ZONE] [--json]   (H6, #265)
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { studyDay, defaultDates, type DayStudy } from '../core/sun-study.ts';
class CliFailure extends Error {}

const HELP = `usage: home-studio sun <house.yaml> [--date YYYY-MM-DD] [--lat N --lon E] [--north DEG] [--tz HOURS|ZONE] [--json]
Hours of direct sun per window on a day (default: both solstices and equinoxes of this year; --date repeatable as a
comma list). Location: site.geo (or site.latitude/longitude) in the house file, else --lat/--lon. --north: compass bearing of the
plan's +y axis (default site.geo.north_deg, else 0: y is north). --tz: a time zone such as Europe/Stockholm (daylight saving followed) or a fixed UTC
offset in hours (default: the offset longitude/15, rounded, no daylight saving).
A window counts as lit when the sun is above the horizon, in front of the facade and not blocked by the house's own walls
or roofs. Gable triangles, balconies, terrain, neighbours, terrace shade and weather are not modelled yet.`;

export async function runSun(argv: string[]): Promise<number> {
  try { return await run(argv); }
  catch (e) { if (e instanceof CliFailure) { console.error(e.message); return 2; } throw e; }
}

async function run(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opt.json = '';
    else if (argv[i] === '--help') { console.log(HELP); return 0; }
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (!pos[0]) { console.log(HELP); return 1; }
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
  const site = loaded.house.site;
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
  const dates = opt.date ? opt.date.split(',') : defaultDates(new Date().getUTCFullYear());
  for (const d of dates) if (!/^\d{4}-\d\d-\d\d$/.test(d)) throw new CliFailure(`bad date '${d}', want YYYY-MM-DD`);
  const place = { latitude, longitude, north, tz };
  const days: DayStudy[] = dates.map(d => studyDay(loaded.house, d, place));
  if ('json' in opt) { console.log(JSON.stringify({ version: 1, place, days }, null, 1)); return 0; }
  console.log(`sun at ${latitude}, ${longitude} (${typeof tz === 'string' ? tz : `UTC${tz >= 0 ? '+' : ''}${tz}`}, north ${north}°)`);
  for (const d of days) {
    console.log(`\n${d.date}  sunrise ${d.sunrise ?? '-'}  sunset ${d.sunset ?? '-'}${d.state === 'normal' ? '' : '  (' + d.state + ')'}`);
    if (!d.windows.length) console.log('  no windows in outer walls');
    for (const w of d.windows) console.log(`  ${w.id.padEnd(28)} ${w.facing.padEnd(3)} ${String(w.bearing).padStart(3)}°  ${w.hours.toFixed(1).padStart(5)} h  ${w.first ? w.first + '-' + w.last : '-'}${w.hours < w.unobstructedHours ? `  (${w.unobstructedHours.toFixed(1)} h without the house's own shade)` : ''}`);
  }
  return 0;
}
