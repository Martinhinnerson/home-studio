// home-studio garden tasks | done | observe <house.yaml> ...   the maintenance calendar and the garden journal (#1016)
// tasks only reads; done and observe write the private sidecar (src/io/garden-journal.ts), never the house file.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { addToJournal, isDay, JournalError, OBSERVATIONS, parseJournal, type Journal, type Observation, type ObservationKind } from '../core/garden-journal.ts';
import { plantedThings } from '../core/garden-planted.ts';
import { addDays, byMonth, byWeek, entriesFor, findTask, gardenTasks, TASK_WORDS, taskMonth, weekGroup, type GardenTask, type TaskList, type WeekGroup, type Window } from '../core/garden-tasks.ts';
import { loadHouse } from '../core/index.ts';
import type { House } from '../core/spec.ts';
import { journalPath, readJournalText, writeJournalText } from '../io/garden-journal.ts';
import { loadPlants } from '../io/garden-plants-load.ts';

export const TASKS_HELP = `usage: home-studio garden tasks <house.yaml> [--from DATE] [--to DATE] [--today DATE] [--bed NAME|ID] [--year [YYYY]] [--json]
What there is to do in the garden: pruning (when, how much, how, and when not to), feeding, dividing, watering and the rest,
for every thing that says which plant it is. Default: from today and four weeks on, and what was missed the last four weeks;
--year: the whole year, month by month. Times are for growing zone 3 and are not moved to your zone. "guessed" marks a task
that rests on something nobody found in a source. Nothing is changed.
home-studio garden done <house.yaml> <task-ref> [--date DATE] [--note TEXT] [--skip] [--dry-run] [--json]
Writes in the garden journal that a task is done (--skip: decided against this year). The ref is the last line of each task.
home-studio garden observe <house.yaml> <thing|plant> <what> [--date DATE] [--note TEXT] [--dry-run] [--json]
Writes down something seen: ${OBSERVATIONS.join(', ')}. <thing>: an id or a name; a plant in a bed's list: <bed>/<plant>.
The journal is <house>.garden.yaml (private/garden.yaml in a project folder): private, never in the house file, an export or a
published page. Dates are YYYY-MM-DD; without --date it is today.`;

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const say = (day: string, year?: number) => `${Number(day.slice(8))} ${MONTH[Number(day.slice(5, 7)) - 1]}${year !== undefined && Number(day.slice(0, 4)) !== year ? ` ${day.slice(0, 4)}` : ''}`;
const span = (w: Window, year?: number) => `${say(w.from, year)} to ${say(w.to, year)}`;
const STATE: Record<GardenTask['state'], string> = { overdue: 'overdue', due: 'now', upcoming: '', passed: 'passed', done: 'done', skipped: 'skipped', 'not-this-year': 'not this year' };

/** One task as lines; `short` leaves out the instructions. */
export function taskText(t: GardenTask, short = false): string[] {
  const one = t.things.length === 1 ? t.things[0]! : null, names = t.cultivars.map((c) => `"${c}"`).join(', ');
  const where = [one && one.kind !== 'bed' && one.name !== one.uid ? one.name : '', t.bed ? `in ${t.bed.name}` : ''].filter(Boolean).join(', ');
  const out = [`  ${TASK_WORDS[t.task]}: ${t.names.en}${names ? ` ${names}` : ''}${t.count !== null && t.count > 1 ? ` x${t.count}` : ''}${where ? ` (${where})` : ''}  ${t.windows.map((w) => span(w, t.year)).join(', or ')}${
    STATE[t.state] ? `  [${STATE[t.state]}${t.entry ? ` ${t.entry.date}` : ''}]` : ''}${t.certainty === 'unmarked' ? '' : `  [${t.certainty}${t.guessed.length ? `: ${t.guessed.join(', ')}` : ''}]`}`];
  const add = (label: string, text: string | null | undefined) => { if (text) out.push(`      ${label}${text}`); };
  if (!short && t.state !== 'done' && t.state !== 'skipped') {
    add('', t.why_not);
    if (t.avoid_now && t.state === 'overdue') add('', 'Do not cut now: wait for the next good time.');
    add('How much: ', t.amount);
    add('How: ', t.how);
    add('', t.instruction);
    if (t.avoid.length) add('Not ', `${[...new Set(t.avoid.map((w) => span(w)))].join(', ')}. ${t.avoid_reason ?? ''}`.trimEnd());
    if (t.every_years && !t.why_not) add('', `About every ${t.every_years} years; ${t.last_done ? `last done ${t.last_done}` : 'no earlier time is noted'}.`);
    for (const n of t.notes) add('', `${n.text}${n.guessed ? ' (guessed)' : ''}`);
  }
  if (t.entry?.note) add('Note: ', t.entry.note);
  add('', t.ref);
  return out;
}

const GROUP: Record<WeekGroup, string> = { overdue: 'Overdue', 'this-week': 'This week', 'next-two-weeks': 'Next two weeks', 'this-month': 'This month', later: 'Later', closed: 'Done, skipped or passed' };

/** The list as text, by week or, with `year`, month by month. */
export function tasksText(l: TaskList, year?: number): string {
  const out = [year !== undefined ? `Garden tasks ${year}` : `Garden tasks, ${l.from} to ${l.to}`, ...l.cautions], put = (title: string, rows: string[]) => { if (rows.length) out.push('', title, ...rows); };
  if (year !== undefined) {
    for (const m of byMonth(l.tasks.filter((t) => t.state !== 'not-this-year'), year)) put(MONTH_LONG[m.month - 1]!, m.tasks.flatMap((t) => taskText(t, true)));
    put('Not this year', l.tasks.filter((t) => t.state === 'not-this-year').flatMap((t) => [taskText(t, true)[0]!, `      ${t.why_not}`]));
  } else for (const g of byWeek(l.tasks.filter((t) => t.state !== 'not-this-year'), l.from > l.today ? l.from : l.today)) put(GROUP[g.group], g.tasks.flatMap((t) => taskText(t, g.group === 'closed')));
  if (!l.tasks.some((t) => t.state !== 'not-this-year')) out.push('', 'nothing to do in this time');
  put('Unknown plants: not in the plant library, so nothing is known about their care', l.unknown.map((u) => `  ${u.plant}  (${u.things.map((x) => x.name).join(', ')})`));
  if (l.no_plant) out.push('', `${l.no_plant} planted ${l.no_plant === 1 ? 'thing does' : 'things do'} not say which plant ${l.no_plant === 1 ? 'it is' : 'they are'}: see home-studio garden list`);
  return out.join('\n');
}

class Usage extends Error {}
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

interface Args { pos: string[]; flags: Set<string>; value: Record<string, string> }
function readArgs(argv: string[], flags: string[], values: string[]): Args {
  const a: Args = { pos: [], flags: new Set(), value: {} };
  for (let i = 0; i < argv.length; i++) {
    const w = argv[i]!;
    if (flags.includes(w)) { a.flags.add(w); if (w === '--year' && /^\d{4}$/.test(argv[i + 1] ?? '')) a.value[w] = argv[++i]!; }
    else if (values.includes(w)) { const v = argv[++i]; if (v === undefined) throw new Usage(`${w} needs a value`); a.value[w] = v; }
    else if (w.startsWith('--')) throw new Usage(`unknown option ${w}`);
    else a.pos.push(w);
  }
  for (const k of ['--from', '--to', '--today', '--date']) if (a.value[k] !== undefined && !isDay(a.value[k])) throw new Usage(`${k} is a day, YYYY-MM-DD, got '${a.value[k]}'`);
  return a;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The one of `list` with this id, else with this name. */
function pick<T extends { uid: string; name?: string }>(list: T[], wanted: string, what: string): T | null {
  const id = list.find((x) => x.uid === wanted);
  if (id) return id;
  const named = list.filter((x, i) => x.name !== undefined && same(x.name, wanted) && list.findIndex((y) => y.uid === x.uid) === i);
  if (named.length > 1) throw new Usage(`several ${what} are called '${wanted}': use an id (${named.map((x) => x.uid).join(', ')})`);
  return named[0] ?? null;
}
const bedsOf = (house: House) => (house.site.features ?? []).filter((f) => f.type === 'bed');

function tasks(house: House, journal: Journal, a: Args, json: boolean): void {
  const today = a.value['--today'] ?? localToday(), yearly = a.flags.has('--year');
  if (yearly && (a.value['--from'] ?? a.value['--to'])) throw new Usage('--year is a whole year: leave out --from and --to, and write --year 2027 for another one');
  const year = yearly ? Number(a.value['--year'] ?? today.slice(0, 4)) : undefined;
  const from = year !== undefined ? `${year}-01-01` : a.value['--from'] ?? today, to = year !== undefined ? `${year}-12-31` : a.value['--to'] ?? addDays(from, 27);
  if (to < from) throw new Usage(`--to (${to}) is before --from (${from})`);
  let bed: string | undefined;
  if (a.value['--bed'] !== undefined) {
    const beds = bedsOf(house), hit = pick(beds, a.value['--bed'], 'beds');
    if (!hit) throw new Usage(`no bed '${a.value['--bed']}'${beds.length ? ` (${beds.map((b) => b.name).join(', ')})` : ': this garden has no drawn bed'}`);
    bed = hit.uid;
  }
  const list = gardenTasks(house, { plants: loadPlants(), journal, from, to, today, ...(yearly ? { overdueDays: 0 } : {}), ...(bed ? { bed } : {}) });
  if (!json) { console.log(tasksText(list, year)); return; }
  const day = from > today ? from : today;
  console.log(JSON.stringify({ version: 1, ...(year !== undefined ? { year } : {}), ...list, tasks: list.tasks.map((t) => ({ ...t, ...(year !== undefined ? { month: taskMonth(t, year) } : { group: weekGroup(t, day) }) })) }, null, 1));
}

/** Runs `garden tasks`, `done` or `observe`; exit 0 done, 1 wrong usage or refused, 2 a file cannot be read. */
export async function runGardenTasks(what: 'tasks' | 'done' | 'observe', argv: string[]): Promise<number> {
  try {
    const a = what === 'tasks' ? readArgs(argv, ['--json', '--year'], ['--from', '--to', '--today', '--bed'])
      : readArgs(argv, ['--json', '--dry-run', ...(what === 'done' ? ['--skip'] : [])], ['--date', '--note']);
    if (a.pos.length !== { tasks: 1, done: 2, observe: 3 }[what]) { console.error(TASKS_HELP); return 1; }
    const file = resolve(a.pos[0]!), json = a.flags.has('--json'), dry = a.flags.has('--dry-run');
    let house: House, source: string;
    try { house = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }).house; source = readJournalText(file); }
    catch (e) { console.error(`${file}: ${e instanceof Error ? e.message : e}`); return 2; }
    const { journal } = parseJournal(source);
    if (what === 'tasks') { tasks(house, journal, a, json); return 0; }

    const today = localToday(), date = a.value['--date'] ?? today, note = a.value['--note']?.trim();
    if (date > today) throw new Usage(`--date ${date} has not been yet`);
    let add: Partial<Journal>, text: string;
    if (what === 'done') {
      const ref = a.pos[1]!, skipped = a.flags.has('--skip');
      const t = findTask(house, ref, { plants: loadPlants(), journal, today: date });
      if (!t) throw new Usage(`no task '${ref}': the refs are in home-studio garden tasks${/:\d{4}/.test(ref) ? ` --year ${/:(\d{4})/.exec(ref)![1]}` : ''}`);
      if (t.entry && t.state === (skipped ? 'skipped' : 'done')) {
        console.log(json ? JSON.stringify({ version: 1, written: false, already: t.entry, ref }) : `already ${t.state}, ${t.entry.date}: ${ref}\nnothing written`);
        return 0;
      }
      add = { tasks: entriesFor(t, date, { skipped, ...(note ? { note } : {}) }) };
      text = `${TASK_WORDS[t.task]}: ${t.names.en}, ${skipped ? 'skipped' : 'done'} ${date}${t.things.length > 1 ? ` (${t.things.length} things)` : ''}`;
    } else {
      const wanted = a.pos[1]!, seen = a.pos[2]!;
      if (!(OBSERVATIONS as readonly string[]).includes(seen)) throw new Usage(`'${seen}' is not something to observe (${OBSERVATIONS.join(', ')})`);
      const planted = plantedThings(house), places = [...planted, ...bedsOf(house)], cut = wanted.lastIndexOf('/');
      let of: Pick<Observation, 'thing' | 'plant'> | null = null;
      const thing = pick(places, wanted, 'things'), bed = cut > 0 && !thing ? pick(bedsOf(house), wanted.slice(0, cut), 'beds') : null;
      if (thing) of = { thing: thing.uid };
      else if (bed) {
        const plant = wanted.slice(cut + 1);
        if (!planted.some((x) => x.bed === bed.uid && x.plant === plant)) throw new Usage(`${bed.name} has no ${plant}`);
        of = { thing: bed.uid, plant };
      } else if (planted.some((x) => x.plant === wanted) || loadPlants().some((p) => p.id === wanted)) of = { plant: wanted };
      if (!of) throw new Usage(`nothing planted, no bed and no plant is called '${wanted}': see home-studio garden list`);
      add = { observations: [{ ...of, what: seen as ObservationKind, date, ...(note ? { note } : {}) }] };
      text = `${seen} ${date}: ${thing?.name ?? wanted}`;
    }
    const next = addToJournal(source, add);
    if (!dry) writeJournalText(file, next);
    const side = journalPath(file);
    if (json) console.log(JSON.stringify({ version: 1, written: !dry, ...(dry ? { dryRun: true } : {}), file: side, ...add }, null, 1));
    else console.log(dry ? `${text}\nwould add to ${side}: ${JSON.stringify([...(add.tasks ?? []), ...(add.observations ?? [])])}\nnothing written` : `${text}\nsaved to ${side} (private: keep it out of version control and shared folders)`);
    return 0;
  } catch (e) {
    if (e instanceof Usage) { console.error(`garden ${what}: ${e.message}`); return 1; }
    if (e instanceof JournalError) { console.error(e.message); return 2; }
    throw e;
  }
}
