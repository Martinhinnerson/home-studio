// home-studio garden list <house.yaml> [--json]: everything planted in the garden (#1014), read only.
// tasks, done and observe (#1016): garden-tasks.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { plantedThings, type PlantedThing } from '../core/garden-planted.ts';
import { loadHouse } from '../core/index.ts';
import { runGardenTasks, TASKS_HELP } from './garden-tasks.ts';

const HELP = `usage: home-studio garden list <house.yaml> [--json]
Everything planted in the garden: the trees, bushes, hedges, flowerbeds and planters in site.outdoor, the drawn hedges,
the plants listed in each drawn bed (plants:) and the plantings. For each: which plant it is (plant), its variety
(cultivar), when it was planted, how many there are, and the drawn bed its middle lies in. Nothing is changed.
"no plant yet" means that the file does not say which plant it is: set it with item.set (trees, bushes, hedges,
flowerbeds, planters), feature.set (drawn hedges: plant; beds: plants) or planting.set.
--json: {version, plants: [{uid, src, kind, name, bed, plant, cultivar, planted, count, at}]}; null: not said or not known.
The year of these plants and its gaps: home-studio garden calendar --help.
Whether each plant fits its place: home-studio garden fit --help.
Exit codes: 0 done, 1 wrong usage, 2 the house cannot be read.`;

/** The list as lines: what stands in no bed first, then bed by bed. */
export function gardenText(list: PlantedThing[], bedName: (uid: string) => string): string {
  if (!list.length) return 'nothing is planted in this garden';
  const row = (x: PlantedThing) => {
    const what = x.plant ? x.plant + (x.cultivar ? ` "${x.cultivar}"` : '') : 'no plant yet' + (x.cultivar ? ` (variety "${x.cultivar}")` : '');
    return ['  ' + what, x.kind === 'bed' ? 'listed' : x.kind, x.count === null ? '' : `x${x.count}`, x.planted ? `planted ${x.planted}` : '', x.kind === 'bed' ? '' : x.uid];
  };
  const rows = list.map(row), wide = [0, 1, 2, 3].map((k) => Math.max(...rows.map((r) => r[k]!.length)));
  const line = (r: string[]) => r.map((c, k) => (k < 4 ? c.padEnd(wide[k]!) : c)).join('  ').trimEnd();
  const out: string[] = [];
  for (const bed of [null, ...new Set(list.flatMap((x) => (x.bed ? [x.bed] : [])))]) {
    const mine = list.flatMap((x, i) => (x.bed === bed ? [line(rows[i]!)] : []));
    if (mine.length) out.push(bed === null ? 'in no bed' : `in ${bedName(bed)} (${bed})`, ...mine);
  }
  const unnamed = list.filter((x) => !x.plant).length;
  return [...out, `${list.length} planted${unnamed ? `, ${unnamed} with no plant yet` : ''}`].join('\n');
}

export async function runGarden(argv: string[]): Promise<number> {
  if (argv[0] === 'calendar' || argv[0] === 'gaps') {      // the year chart and its gaps (#1014): garden-calendar.ts
    const { runGardenCalendar, CALENDAR_HELP } = await import('./garden-calendar.ts');
    if (argv.includes('--help') || argv.includes('-h')) { console.log(CALENDAR_HELP); return 0; }
    return runGardenCalendar(argv);
  }
  if (argv[0] === 'fit') return (await import('./garden-fit.ts')).runGardenFit(argv.slice(1));   // #1015: its own help
  if (argv[0] === 'kitchen' || argv[0] === 'sow') return (await import('./garden-kitchen.ts')).runGardenKitchen(argv[0], argv.slice(1));   // #1017: its own help
  if (argv[0] === 'check-plants') return (await import('./garden-observed.ts')).runCheckPlants(argv.slice(1));   // #1022: its own help
  if (argv.includes('--help') || argv.includes('-h')) { console.log(`${HELP}\n\n${TASKS_HELP}\n\nusage: home-studio garden check-plants [--json]   the plant library's bloom periods against open observations (--help)\nusage: home-studio garden kitchen <house.yaml> | garden sow   the kitchen garden's year, and what can be sown now (--help)`); return 0; }
  if (argv[0] === 'tasks' || argv[0] === 'done' || argv[0] === 'observe') return runGardenTasks(argv[0], argv.slice(1));
  const json = argv.includes('--json'), odd = argv.find((a) => a.startsWith('-') && a !== '--json');
  const [what, path, ...more] = argv.filter((a) => !a.startsWith('-'));
  if (what !== 'list' || !path || more.length || odd) { console.error(odd ? `unknown option ${odd}\n${HELP}` : HELP); return 1; }
  const file = resolve(path);
  let house;
  try { house = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }).house; }
  catch (e) { console.error(`${file}: ${e instanceof Error ? e.message : e}`); return 2; }
  const plants = plantedThings(house);
  if (json) console.log(JSON.stringify({ version: 1, plants }, null, 1));
  else console.log(gardenText(plants, (uid) => house.site.features?.find((f) => f.uid === uid)?.name ?? uid));
  return 0;
}
