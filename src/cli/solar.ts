// home-studio solar <house.yaml> [--date YYYY-MM-DD[,..]] [--lat N --lon E] [--north DEG] [--tz HOURS|ZONE] [--json]   (#962)
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { neighbours } from '../build.ts';
import { loadHouse } from '../core/index.ts';
import { plannedHouse } from '../core/part-states.ts';
import { about, EFFICIENCY, PERFORMANCE, shareText, SKY_MODEL, solarStudy, wattText, type Shader, type SolarStudy } from '../core/solar-yield.ts';
import { defaultDates } from '../core/sun-study.ts';
import { CliFailure, datesOf, optionsOf, placeOf } from './sun.ts';

const HELP = `usage: home-studio solar <house.yaml> [--date YYYY-MM-DD[,..]] [--lat N --lon E] [--north DEG] [--tz HOURS|ZONE] [--json]
What shades each group of solar panels, hour by hour, and what it would make under a clear sky: on the days given (default:
both solstices and equinoxes of this year) and over the year. --lat, --lon, --north and --tz as for \`sun\`.
MODELLED, not measured. The clear sky is the ${SKY_MODEL}; a panel makes its peak_w (else ${EFFICIENCY * 1000} W a square metre) at
1000 W/m², less ${Math.round((1 - PERFORMANCE) * 100)} %. Clouds, dirt, snow, heat and string effects are not included: a real year gives clearly less.
In the way: walls, roofs, chimneys, dormers, site.context neighbours, trees and bushes (solid, also in winter) and the ground.`;

export const SHADERS: Record<Shader, string> = { house: 'the house', dormer: 'a dormer', chimney: 'a chimney', neighbour: 'a neighbour', tree: 'a tree', ground: 'the ground' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const kwh = (v: number) => `${about(v)} kWh`;
const r2 = (v: number) => Math.round(v * 100) / 100 + 0;

/** For --json: as many digits as the model deserves. */
export function rounded(s: SolarStudy): unknown {
  return s.groups.map(({ days, year, peak, ...g }) => ({ ...g, peak: Math.round(peak),
    days: days.map((d) => ({ date: d.date, kwh: about(d.kwh), unshaded_kwh: about(d.free), shaded: d.shaded, hours: d.hours.map((h) => ({ hour: h.hour, lit: h.lit === null ? null : r2(h.lit), w: about(h.w), unshaded_w: about(h.free) })) })),
    year: { year: year.year, kwh: about(year.kwh), unshaded_kwh: about(year.free), shaded_by: year.by.map((b) => ({ what: b.what, kwh: about(b.kwh) })),
      months: year.months.map((m) => ({ month: m.month, day: m.date, kwh: about(m.kwh), unshaded_kwh: about(m.free), lit: m.lit.map((x) => (x === null ? null : r2(x))) })),
      panels: year.panels.map((p) => ({ row: p.row, column: p.column, lost: r2(p.lost) })) } }));
}

export async function runSolar(argv: string[]): Promise<number> {
  try { return await run(argv); }
  catch (e) { if (e instanceof CliFailure) { console.error(e.message); return 2; } throw e; }
}

async function run(argv: string[]): Promise<number> {
  const { pos, opt } = optionsOf(argv);
  if ('help' in opt || !pos[0]) { console.log(HELP); return 'help' in opt ? 0 : 1; }
  const file = resolve(pos[0]);
  let house;
  try { house = plannedHouse(loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }).house); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
  const place = placeOf(opt, house.site), dates = datesOf(opt.date) ?? defaultDates(new Date().getUTCFullYear());
  const study = solarStudy(house, place, dates, await neighbours(house, async (p) => new Uint8Array(await readFile(resolve(dirname(file), p)))) ?? []);
  if ('json' in opt) {
    console.log(JSON.stringify({ version: 1, modelled: true, sky: SKY_MODEL, not_included: ['clouds', 'dirt', 'snow', 'heat', 'string effects'], place, can_shade: study.counted, groups: rounded(study) }, null, 1));
    return 0;
  }
  if (!study.groups.length) { console.log('no solar panels on the roofs (solar: on a roof, or the command solar.add)'); return 0; }
  console.log(`solar panels at ${place.latitude}, ${place.longitude}: modelled for a clear sky (${SKY_MODEL}); clouds, dirt, snow, heat and string effects are not included`);
  for (const g of study.groups) {
    console.log(`\n${g.id}  ${g.count} panels, ${wattText(g.peak)} rated${g.assumed ? ' (from their area)' : ''}, facing ${g.facing} (${g.bearing}°), ${g.tilt}° tilt`);
    for (const d of g.days) {
      console.log(`  ${d.date}  about ${kwh(d.kwh)}${d.shaded.length ? ` (${kwh(d.free)} without shade)` : ''}`);
      for (const s of d.shaded) console.log(`    shade ${s.from}-${s.to}: ${s.by.map((b) => SHADERS[b]).join(', ')}`);
      console.log(`    ${d.hours.map((h) => `${h.hour.slice(0, 2)}h ${h.lit === null ? '-' : shareText(h.lit).replace(' ', '')} ${wattText(h.w).replace(' ', '')}`).join('  ')}`);
    }
    const y = g.year, hours = [...Array(24).keys()].filter((h) => y.months.some((m) => m.lit[h] !== null));
    console.log(`  a year of clear days: about ${kwh(y.kwh)}; shade takes ${y.by.length ? `${shareText(1 - y.kwh / y.free)}: ${y.by.map((b) => SHADERS[b.what]).join(', ')}` : 'nothing'}`);
    console.log(`  in direct sun, per cent of the panels, by month and hour (. = no sun on this slope)\n        ${hours.map((h) => String(h).padStart(3)).join(' ')}     kWh  shade`);
    for (const m of y.months) console.log(`    ${MONTHS[m.month - 1]} ${hours.map((h) => (m.lit[h] === null ? '.' : String(Math.round(m.lit[h]! * 20) * 5)).padStart(3)).join(' ')}  ${String(about(m.kwh)).padStart(6)}  ${m.free - m.kwh > m.free * 0.005 ? shareText(1 - m.kwh / m.free) : '-'}`);
    const worst = y.panels.filter((p) => p.lost >= 0.01).slice(0, 3);
    if (worst.length) console.log(`  lose most: ${worst.map((p) => `row ${p.row} from the eaves, no. ${p.column} from the left: ${shareText(p.lost)}`).join('; ')}`);
  }
  return 0;
}
