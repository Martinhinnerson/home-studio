// home-studio garden kitchen <house.yaml> | garden sow   the kitchen garden's year per bed, and what can be sown now (#1017).
// Read only. The working out is src/core/garden-kitchen.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { isDay } from '../core/garden-journal.ts';
import { GROUP_WORDS, kitchenPlan, sowNow, type KitchenBed, type KitchenCrop, type KitchenPlan, type SowList, type SowRow } from '../core/garden-kitchen.ts';
import { MONTHS } from '../core/garden-plants.ts';
import { TASK_WORDS, type Window } from '../core/garden-tasks.ts';
import { loadHouse } from '../core/index.ts';
import { loadPlants } from '../io/garden-plants-load.ts';

export const KITCHEN_HELP = `usage: home-studio garden kitchen <house.yaml> [--year YYYY] [--bed <name|uid>] [--json]
       home-studio garden sow [--date YYYY-MM-DD] [--json]
kitchen: the year of each vegetable bed: when each crop is sown indoors, sown outdoors, planted out and harvested, when to sow
again, how deep and how far apart, frost, and crop rotation: a warning when a group (peas and beans; cabbages, squash, leek and
garlic; roots, lettuce, onion and herbs; potatoes) comes back to a bed within four years, and which group fits next.
A vegetable bed is a drawn bed with a crop in its plants list. Say which year a crop is for with planted, and keep the rows of
earlier years, they are the bed's history: plants: [{plant: pisum-sativum, planted: 2026}, {plant: allium-porrum, planted: 2027}].
A crop without planted is taken as sown there every year and says nothing of rotation. Garlic is planted the autumn before.
sow: what of the whole plant library can be sown or planted out on a day (today when left out), and what comes next. No house.
DATES ARE FOR GROWING ZONE 3 in an ordinary year and are not moved to your zone; (guessed) marks a time that rests only on
hobby calendars or on nobody. Nothing is changed. What to do this week, and noting it done: home-studio garden tasks.
--json kitchen: {version, year, reference_zone, zone, cautions, beds: [{bed, name, crops: [{plant, names, count, planted, yearly,
steps: [{task, windows: [{from, to}], instead, how, again, frost, guessed}], rotation, guessed}], rotation: {history, groups,
warnings, next, undated}, unknown}]}; sow: {version, date, reference_zone, cautions, now: [{plant, names, task, from, to, how,
again_weeks, frost, guessed}], next}.
Exit codes: 0 done, 1 wrong usage, 2 the house or the plant library cannot be read, 4 no such bed.`;

const say = (day: string, year: number) => { const m = MONTHS[Number(day.slice(5, 7)) - 1]!; return `${Number(day.slice(8))} ${m[0]!.toUpperCase()}${m.slice(1)}${Number(day.slice(0, 4)) === year ? '' : ` ${day.slice(0, 4)}`}`; };
const span = (w: Window, year: number) => `${say(w.from, year)} to ${say(w.to, year)}`;

function cropText(c: KitchenCrop, year: number): string[] {
  const out = [`  ${c.names.en} (${c.names.sv})${c.cultivars.length ? ` ${c.cultivars.map((x) => `"${x}"`).join(', ')}` : ''}${c.count !== null && c.count > 1 ? ` x${c.count}` : ''}${c.planted ? `, ${c.yearly && c.planted.length === 4 ? 'for' : 'planted'} ${c.planted}` : c.yearly ? ', no year said' : ''}`];
  for (const s of c.steps) {
    out.push(`      ${TASK_WORDS[s.task]}: ${s.windows.map((w) => span(w, year)).join(', or ')}${s.guessed ? ' (guessed)' : ''}${s.instead === 'sow-outdoors' ? ', or sow outdoors' : ''}${s.how ? `. ${s.how}` : ''}`);
    if (s.again.length) out.push(`          again ${s.again.map((d) => say(d, year)).join(', ')}`);
    if (s.frost) out.push(`          ${s.frost}`);
  }
  if (!c.steps.length) out.push('      nothing to sow, plant or pick this year');
  if (c.note) out.push(`      ${c.note}`);
  return out;
}

function bedText(b: KitchenBed, year: number): string[] {
  const r = b.rotation, out = ['', `${b.name} (${b.bed})`];
  out.push(...(b.crops.length ? b.crops.flatMap((c) => cropText(c, year)) : [`  nothing is planned here for ${year}`]));
  if (r.history.length || r.groups.length || r.undated.length || r.next) out.push('  Rotation', ...rotationText(b));
  if (b.unknown.length) out.push(`  Not in the plant library, so nothing is known: ${b.unknown.join(', ')}`);
  return out;
}
function rotationText(b: KitchenBed): string[] {
  const r = b.rotation, out: string[] = [];
  for (const h of r.history) out.push(`      ${h.year}: ${h.plants.join(', ')}`);
  for (const w of r.warnings) out.push(`      Careful: ${w.text}${w.guessed ? ' (guessed)' : ''}`);
  if (r.next) out.push(`      ${r.next.text}`);
  else out.push('      No year is known for any crop in a rotation group here: write planted: <year> on them, and keep the rows from year to year.');
  if (r.undated.length) out.push(`      No year said, so not counted: ${r.undated.join(', ')}.`);
  return out;
}

export function kitchenText(p: KitchenPlan): string {
  return [`Kitchen garden ${p.year}`, ...p.cautions, ...(p.beds.length ? p.beds.flatMap((b) => bedText(b, p.year)) : ['', 'no vegetable bed: a drawn bed counts when its plants list has a vegetable, herb or berry (home-studio garden kitchen --help)'])].join('\n');
}

export function sowText(l: SowList): string {
  const year = Number(l.date.slice(0, 4)), out = [`What to sow and plant out on ${l.date}`, ...l.cautions];
  const row = (r: SowRow) => [`  ${r.names.en} (${r.names.sv})  until ${say(r.to, year)}${r.guessed ? ' (guessed)' : ''}${r.again_weeks ? `, again every ${r.again_weeks} weeks` : ''}${r.how ? `. ${r.how}` : ''}`, ...(r.frost ? [`      ${r.frost}`] : [])];
  for (const t of ['sow-indoors', 'sow-outdoors', 'plant-out'] as const) { const mine = l.now.filter((r) => r.task === t); if (mine.length) out.push('', TASK_WORDS[t], ...mine.flatMap(row)); }
  if (!l.now.length) out.push('', 'nothing now');
  if (l.next.length) out.push('', `Next, from ${say(l.next[0]!.from, year)}: ${l.next.map((r) => `${r.names.en} (${TASK_WORDS[r.task].toLowerCase()})`).join(', ')}`);
  return out.join('\n');
}

export async function runGardenKitchen(what: 'kitchen' | 'sow', argv: string[]): Promise<number> {
  const usage = (why?: string) => { console.error(why ? `garden ${what}: ${why}` : KITCHEN_HELP); return 1; };
  if (argv.includes('--help') || argv.includes('-h')) { console.log(KITCHEN_HELP); return 0; }
  const takes = what === 'kitchen' ? ['--year', '--bed'] : ['--date'], value: Record<string, string> = {}, words: string[] = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (takes.includes(a)) { const v = argv[++i]; if (v === undefined) return usage(`${a} needs a value`); value[a] = v; }
    else if (a.startsWith('-')) return usage(`unknown option ${a}`);
    else words.push(a);
  }
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const date = value['--date'] ?? today, year = value['--year'] ?? today.slice(0, 4), wanted = value['--bed'];
  if (!isDay(date)) return usage(`--date is a day, YYYY-MM-DD, got '${date}'`);
  if (!/^(19|20|21)\d\d$/.test(year)) return usage(`--year is a year, such as 2027, got '${year}'`);
  if (words.length !== (what === 'kitchen' ? 1 : 0)) return usage(what === 'sow' && words.length ? 'takes no house: garden kitchen <house.yaml> is the plan of a house' : undefined);
  let plants;
  try { plants = loadPlants(); } catch (e) { console.error(`the plant library cannot be read:\n${e instanceof Error ? e.message : e}`); return 2; }
  if (what === 'sow') { const l = sowNow(plants, date); console.log(json ? JSON.stringify({ version: 1, ...l }, null, 1) : sowText(l)); return 0; }

  const file = resolve(words[0]!);
  let house;
  try { house = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }).house; }
  catch (e) { console.error(`${file}: ${e instanceof Error ? e.message : e}`); return 2; }
  const plan = kitchenPlan(house, plants, Number(year));
  if (wanted !== undefined) {
    const id = plan.beds.filter((b) => b.bed === wanted), hits = id.length ? id : plan.beds.filter((b) => b.name.trim().toLowerCase() === wanted.trim().toLowerCase());
    if (hits.length > 1) return usage(`several beds are called '${wanted}': use an id (${hits.map((b) => b.bed).join(', ')})`);
    if (!hits.length) { console.error(`no vegetable bed is called '${wanted}'${plan.beds.length ? `; there are: ${plan.beds.map((b) => `${b.name} (${b.bed})`).join(', ')}` : ''}`); return 4; }
    plan.beds = hits;
  }
  console.log(json ? JSON.stringify({ version: 1, ...plan }, null, 1) : kitchenText(plan));
  return 0;
}
