// home-studio garden fit <house.yaml> [--bed <name|uid>] [--json]: does each plant fit its place (#1015)? Read only. The
// working out is src/core/garden-fit.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { neighbours } from '../build.ts';
import { fitSun, fitText, gardenFit } from '../core/garden-fit.ts';
import type { GardenSun } from '../core/garden-sun.ts';
import { loadHouse } from '../core/index.ts';
import { plannedHouse } from '../core/part-states.ts';
import { loadPlants } from '../io/garden-plants-load.ts';
import { placeOf } from './sun.ts';

export const FIT_HELP = `usage: home-studio garden fit <house.yaml> [--bed <name|uid>] [--json]
Holds each plant against its place, bed by bed, problems first:
  hardiness  its growing zone against site.climate.zone: a colder plot is a problem; a plant at its own limit gets nothing
  sun        full sun, part shade or shade where it stands (as sun --beds, modelled from the drawing) against what it wants
  soil       the bed's soil, else the plot's, against what it wants; moisture only where the bed says it
  space      nearer a building, a fence or the edge of the plot (site.parcel) than half its grown width; two trees or bushes
             nearer than half their widths together; a bed whose listed plants need more room than it has
problem: not expected to do well there; caution: look at it; note: worth knowing. A finding that rests on a guess in the
plant library says so. What is not known is not judged: a plant the library lacks, a thing with no plant named, a plot
with no zone or soil. Without site.geo in the house file the sun is left out. Nothing is changed. --bed: one bed only.
--json: {version, zone, sun, garden: [finding], groups: [{bed, name, plants, findings: [{level, kind, uid, src, bed, plant,
who, what, text, used, certainty, record_note}]}], counts: {problem, caution, note}, judged, unknown: [{plant, count}], no_plant}.
Exit codes: 0 done, with findings or without, 1 wrong usage, 2 the house or the plant library cannot be read, 4 no such bed.`;

const NO_SUN = 'sun not judged: the house has no position. Set it in House settings ▸ Place on map (site.geo: {lat, lon}).';

export async function runGardenFit(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(FIT_HELP); return 0; }
  const usage = (why?: string) => { console.error(why ? `${why}\n${FIT_HELP}` : FIT_HELP); return 1; };
  let json = false, bed: string | undefined;
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (a === '--bed') { bed = argv[++i]; if (bed === undefined) return usage('--bed needs a bed: its uid or name'); }
    else if (a.startsWith('--bed=')) bed = a.slice(6);
    else if (a.startsWith('-')) return usage(`unknown option ${a}`);
    else words.push(a);
  }
  if (words.length !== 1) return usage();
  const file = resolve(words[0]!);
  let house, plants;
  try { house = plannedHouse(loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }).house); }
  catch (e) { console.error(`${file}: ${e instanceof Error ? e.message : e}`); return 2; }
  try { plants = loadPlants(); } catch (e) { console.error(`the plant library cannot be read:\n${e instanceof Error ? e.message : e}`); return 2; }
  const beds = (house.site.features ?? []).filter((f) => f.type === 'bed');
  if (bed !== undefined && !beds.some((f) => f.uid === bed || f.name.toLowerCase() === bed!.toLowerCase())) {
    console.error(`no bed is called '${bed}'${beds.length ? `; there ${beds.length === 1 ? 'is' : 'are'}: ${beds.map((f) => `${f.name} (${f.uid})`).join(', ')}` : '; this garden has no drawn beds'}`);
    return 4;
  }
  let sun: GardenSun | null = null;
  if (house.site.latitude != null && house.site.longitude != null) {
    const near = await neighbours(house, async (p) => new Uint8Array(await readFile(resolve(dirname(file), p))));
    sun = fitSun(house, plants, placeOf({}, house.site), { neighbours: near });
  }
  const fit = gardenFit(house, plants, { sun, bed });
  console.log(json ? JSON.stringify({ version: 1, ...fit }, null, 1) : fitText(fit, NO_SUN));
  return 0;
}
