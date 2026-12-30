// The maintenance calendar (#1016): what there is to do in the garden, worked out from what is planted, the plant library
// and the garden journal. Pure and read only; nothing of it is stored.
//
// Tasks come from a plant record's `care` list and its `pruning` block; where the record says nothing there is no task.
// The few general rules on top are from docs/garden-research.md and name their section; one that rests on a row marked
// [S] or [?] there makes the task guessed. Dates are the record's thirds of a month, which are for growing zone 3. They are
// NOT moved to the garden's own zone: the research found no official figure for that (B1).
import type { House, P2 } from './spec.ts';
import { cropHow, cropHowFields, cropSteps, CROP_FIELD, frostCaution, type CropTask } from './garden-crops.ts';
import { plantedThings, type PlantedThing } from './garden-planted.ts';
import { findPlant, inPeriod, MONTHS, periodThirds, plantCertainty, REFERENCE_ZONE, type Certainty, type Period, type Plant, type PruningGroup, type Third } from './garden-plants.ts';
import { EMPTY_JOURNAL, type GardenTaskKind, type Journal, type JournalTask } from './garden-journal.ts';

/** upcoming: its time has not come (or lies between two times that are equally good). due: now. overdue: its time has passed
 *  and nothing is noted. passed: the same for something that cannot be caught up (watering, dead-heading, pest checks,
 *  harvest). not-this-year: the plant is too young, or it was done too recently. */
export type TaskState = 'overdue' | 'due' | 'upcoming' | 'passed' | 'done' | 'skipped' | 'not-this-year';
/** Days, both included. */
export interface Window { from: string; to: string }
/** A general rule or fact that is not in the plant's record; `source`: the section of docs/garden-research.md. */
export interface TaskNote { text: string; source: string; guessed?: boolean }
export interface TaskThing { uid: string; name: string; kind: PlantedThing['kind']; count: number | null; at: P2; ref: string }

export interface GardenTask {
  /** `<thing uid>:<task>:<year>`, `.2` after the year for the second time in it; for plants listed in a bed, and for several things in one bed,
   *  `<bed uid>/<plant id>` in the uid's place. The same from run to run. */
  ref: string;
  task: GardenTaskKind;
  plant: string;
  names: { sv: string; en: string; scientific: string };
  cultivars: string[];
  things: TaskThing[];
  bed: { uid: string; name: string } | null;
  /** How many plants; null: not known. */
  count: number | null;
  /** The year its (first) window begins in, and which of that year's times it is, from 1. */
  year: number;
  time: number;
  /** The window that counts now: the current one, else the next, else the last. */
  from: string;
  to: string;
  /** Every window; more than one: any of them will do. */
  windows: Window[];
  state: TaskState;
  /** What the journal says of it. */
  entry: { date: string; note?: string } | null;
  /** Pruning: when not to cut, and why. `avoid_now`: today is such a time. */
  avoid: Window[];
  avoid_reason: string | null;
  avoid_now: boolean;
  /** Pruning: how much and how. */
  amount: string | null;
  how: string | null;
  /** The care row's own words. */
  instruction: string | null;
  notes: TaskNote[];
  every_years: number | null;
  /** When it was last done in an earlier year, by the journal. */
  last_done: string | null;
  /** Why it is not this year. */
  why_not: string | null;
  certainty: Certainty;
  /** What is guessed: fields of the plant record (`pruning.amount`), or a rule (`rule A1`). */
  guessed: string[];
}

export interface TaskList {
  from: string; to: string; today: string;
  reference_zone: number;
  /** The garden's own zone, when the house file says it. */
  zone: number | null;
  cautions: string[];
  tasks: GardenTask[];
  /** Plants the library does not have: nothing is known about their care. */
  unknown: { plant: string; things: { uid: string; name: string }[] }[];
  /** How many planted things do not say which plant they are. */
  no_plant: number;
}

export interface TaskOptions {
  plants: readonly Plant[];
  journal?: Journal;
  /** Days YYYY-MM-DD, both included. */
  from: string; to: string; today: string;
  /** How long a task whose time has passed is still listed, in days before `from` (as long as `from` is not after today); 28 when left out. */
  overdueDays?: number;
  /** Only this bed (its uid). */
  bed?: string;
  /** What is planted, when the caller has worked it out already. */
  things?: PlantedThing[];
}

/** The tasks in words, for lists. */
export const TASK_WORDS: Record<GardenTaskKind, string> = {
  prune: 'Prune', establish: 'Water, first season', plant: 'Plant', fertilise: 'Fertilise', mulch: 'Mulch', water: 'Water when dry', deadhead: 'Dead-head', 'cut-back': 'Cut back', divide: 'Divide',
  stake: 'Stake', 'tie-in': 'Tie in', thin: 'Thin', 'winter-protect': 'Protect for winter', uncover: 'Uncover', 'pest-check': 'Look for pests', lift: 'Lift', rake: 'Rake', clip: 'Clip',
  'sow-indoors': 'Sow indoors', 'sow-outdoors': 'Sow outdoors', 'prick-out': 'Prick out', 'harden-off': 'Harden off', 'plant-out': 'Plant out', harvest: 'Harvest',
};

// ---- days ---------------------------------------------------------------------------------------------------------------

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const yearOf = (day: string) => Number(day.slice(0, 4));
const startOf = (t: Third, year: number) => iso(year, Math.floor((t - 1) / 3) + 1, [1, 11, 21][(t - 1) % 3]!);
const endOf = (t: Third, year: number) => ((t - 1) % 3 === 2 ? iso(year, Math.floor((t - 1) / 3) + 2, 0) : iso(year, Math.floor((t - 1) / 3) + 1, [10, 20][(t - 1) % 3]!));
/** A period of thirds as days, beginning in `year`; one that runs over the new year ends in the next. */
export function periodWindow([from, to]: Period, year: number): Window { return { from: startOf(from, year), to: endOf(to, from <= to ? year : year + 1) }; }
const holds = (w: Window, day: string) => day >= w.from && day <= w.to;
const touches = (w: Window, from: string, to: string) => w.from <= to && w.to >= from;
const distance = (w: Window, day: string) => (holds(w, day) ? 0 : day < w.from ? daysBetween(day, w.from) : daysBetween(w.to, day));

// ---- the general rules --------------------------------------------------------------------------------------------------

/** A2 "Shrub maintenance" [R] (F33): thinning the old stems starts 5 to 6 years after planting. */
const THINNING_FROM_YEAR = 5;
const THINNED: readonly PruningGroup[] = ['after-bloom', 'renewal'];
/** A1 "Apple, pear: planted, first ~10 years" [R] (F35, F40): built up in late winter to spring, February or March to May. */
const YOUNG_POME_YEARS = 10, SPRING_CUT: Period = [4, 15];
/** A1 "Plum, sweet cherry: young" [R] (F50). */
const YOUNG_STONE_YEARS = 5;
/** Groups whose windows are a choice, not several rounds: apple and pear by the aim (A1 [R]: SLUA, F48, F35), and a conifer hedge "May and/or
 *  August, at least once a year" (A1 "Thuja" [S]). */
const EITHER: Partial<Record<PruningGroup, { guessed: boolean }>> = { 'pome-fruit': { guessed: false }, 'conifer-hedge': { guessed: true } };
/** D "New trees and shrubs", "Perennials, roses, annuals, newly planted" and "Young apple" [R] (F16, F40): the first season. Only the apple row
 *  gives months (April or May to August); for the others the same months are our reading. */
const FIRST_SEASON: Period = [13, 24];
const WOODY = ['tree', 'shrub', 'hedge', 'climber', 'fruit', 'berry'], SOFT = ['perennial', 'grass', 'annual'];
/** A care row that says the same as pruning does for these groups; one task is enough. */
const SAME_AS_PRUNING: Partial<Record<PruningGroup, GardenTaskKind>> = { 'cut-back': 'cut-back', 'evergreen-light': 'deadhead', hedge: 'clip', 'conifer-hedge': 'clip' };
/** Nothing to catch up when the time has passed. */
const PASSING: readonly GardenTaskKind[] = ['water', 'establish', 'deadhead', 'pest-check', 'harvest'];

const RAIN: TaskNote = { text: 'Not needed in a week with 20-30 mm of rain.', source: 'D' };                       // F16 [R]
const PRUNING_NOTES: Partial<Record<PruningGroup, TaskNote[]>> = {
  bleeder: [{ text: 'At most 25 % of the leaves in one season, and no cut thicker than 15 cm.', source: 'A2' }],     // HB, SS 990001 [R]
  'pome-fruit': [{ text: 'Avoid taking branches thicker than 10 cm.', source: 'A2' }],                               // F35 [R]
  'stone-fruit': [{ text: 'Avoid taking branches thicker than 10 cm.', source: 'A2' }],                              // F35 [R]
  'clematis-3': [{ text: 'Sources differ on the height: 5-10 cm or 20-30 cm above the ground.', source: 'A1', guessed: true }],   // F43 [R], others [S]
  hedge: [{ text: 'Look for birds\' nests first.', source: 'A3', guessed: true }],                                   // [S]
  'conifer-hedge': [{ text: 'Once a year is enough; any of the times will do.', source: 'A1', guessed: true },          // [S]
    { text: 'Look for birds\' nests first.', source: 'A3', guessed: true }],                         // [S]
};

/** D, first year: litres per plant for trees and shrubs, per square metre for perennials and roses, 40 for an apple. */
function firstSeason(plant: Plant): { text: string; guessed: boolean } | null {
  // a strawberry is a berry that is watered like a perennial
  if (plant.pruning.group === 'rose' || SOFT.includes(plant.type) || (plant.type === 'berry' && plant.drawn.as === 'bed')) return { text: '25-30 litres a square metre, once a week.', guessed: true };
  if (plant.id.startsWith('malus-')) return { text: 'At least 40 litres each time; about once a week in dry weather.', guessed: false };
  return WOODY.includes(plant.type) ? { text: '30-50 litres a plant, once a week.', guessed: true } : null;
}

// ---- one thing's tasks --------------------------------------------------------------------------------------------------

/** One time a year that a plant's record asks for something; `periods` more than one: any of them will do. */
interface Job { task: GardenTaskKind; time: number; periods: Period[]; every?: number; instruction?: string; fields: string[]; rules: string[]; notes: TaskNote[];
  /** For the planting of what then stands for years: only while it waits to be planted. */
  once?: boolean;
  /** A crop's step in the year after it was sown or planted (garlic); a step that this other one makes needless. */
  later?: boolean; instead?: CropTask }

const overlap = (a: Period, b: Period) => periodThirds(a).some((t) => inPeriod(t, b));

/** What the record asks for in any year, before the plant's age and the journal are looked at. */
function jobsOf(plant: Plant): Job[] {
  const p = plant.pruning, out: Job[] = [], either = EITHER[p.group], same = SAME_AS_PRUNING[p.group];
  if (p.prefer && p.group !== 'none' && p.group !== 'bulb') {
    const fields = (['prefer', 'avoid', 'amount', 'how'] as const).filter((k) => p[k] !== undefined).map((k) => `pruning.${k}`);
    const rounds = either ? [p.prefer] : p.prefer.map((w) => [w]);
    rounds.forEach((periods, i) => out.push({ task: 'prune', time: i + 1, periods, fields, rules: either?.guessed && periods.length > 1 ? ['rule A1'] : [], notes: [...(PRUNING_NOTES[p.group] ?? [])] }));
  }
  const times = new Map<GardenTaskKind, number>();
  for (const c of plant.care) for (const when of c.when) {
    const time = (times.get(c.task) ?? 0) + 1;
    times.set(c.task, time);
    const twin = c.task === same && c.every_years === undefined ? out.find((j) => j.task === 'prune' && j.periods.some((w) => overlap(w, when))) : undefined;
    if (twin) { if (c.note) { twin.instruction = [twin.instruction, c.note].filter(Boolean).join(' '); if (!twin.fields.includes('care')) twin.fields.push('care'); } continue; }
    const notes: TaskNote[] = c.task === 'water' ? [RAIN] : [];
    // D "Evergreens" [R] (F16): in late autumn, if dry
    if (c.task === 'water' && plant.evergreen && WOODY.includes(plant.type) && when[0] >= 25) notes.push({ text: '50-60 litres a plant, if the autumn is dry.', source: 'D' });
    out.push({ task: c.task, time, periods: [when], ...(c.every_years ? { every: c.every_years } : {}), ...(c.note ? { instruction: c.note } : {}), fields: ['care'], rules: [], notes, ...(c.task === 'plant' && !['annual', 'vegetable'].includes(plant.type) ? { once: true } : {}) });
  }
  // the kitchen garden's year (#1017, section C)
  const crop = plant.cultivation;
  for (const s of cropSteps(plant)) {
    const time = (times.get(s.task) ?? 0) + 1, how = cropHow(plant, s.task), frost = frostCaution(plant, s.task), notes: TaskNote[] = [];
    times.set(s.task, time);
    if (frost) notes.push({ text: frost, source: 'B2', guessed: true });
    if (s.task === 'sow-outdoors' && crop?.sow_every_weeks) notes.push({ text: `A little at a time: again every ${crop.sow_every_weeks} weeks. Note it done after the last sowing.`, source: 'C' });
    if (s.instead) notes.push({ text: s.instead === 'sow-outdoors' ? 'Or sow it outdoors instead.' : 'Not needed if it was started indoors.', source: 'C' });
    out.push({ task: s.task, time, periods: s.periods, ...(how ? { instruction: how } : {}), fields: [`cultivation.${CROP_FIELD[s.task]}`, ...cropHowFields(plant, s.task)], rules: [], notes,
      ...(!crop?.yearly && s.task !== 'harvest' ? { once: true } : {}), ...(s.later ? { later: true } : {}), ...(s.instead ? { instead: s.instead } : {}) });
  }
  return out;
}

/** A thing with what its tasks are named by. */
interface Owner { x: PlantedThing; cultivars: string[]; key: string; plant: Plant; planted: { day: string; year: number; exact: boolean } | null }

/** An entry of the journal is about this plant: named by its uid, or by the bed it is in, with or without the plant. */
const about = (e: JournalTask, { x }: Owner) => (e.thing === x.uid || (x.bed !== null && e.thing === x.bed)) && (!e.plant || e.plant === x.plant) && (!e.planted || e.planted === x.planted);

/** The year and time an entry answers: as it says, else the one whose window is nearest its date. */
function answers(e: JournalTask, jobs: Job[]): { year: number; time: number } | null {
  const at = yearOf(e.date), years = e.year !== undefined ? [e.year] : [at - 1, at, at + 1];
  let best: { year: number; time: number; off: number } | null = null;
  for (const year of years) for (const j of jobs) {
    if (j.task !== e.task || (e.time !== undefined && e.time !== j.time)) continue;
    const off = Math.min(...j.periods.map((p) => distance(periodWindow(p, year), e.date)));
    if (!best || off < best.off) best = { year, time: j.time, off };
  }
  return best && { year: best.year, time: best.time };
}

function stateNow(windows: Window[], task: GardenTaskKind, today: string): { state: TaskState; now: Window } {
  const current = windows.find((w) => holds(w, today)), next = windows.find((w) => w.from > today);
  if (current) return { state: 'due', now: current };
  if (next) return { state: 'upcoming', now: next };
  return { state: PASSING.includes(task) ? 'passed' : 'overdue', now: windows.at(-1)! };
}

/** The tasks of one thing that begin in the years `first` to `last`. */
function tasksOf(o: Owner, journal: Journal, first: number, last: number, today: string, bed: GardenTask['bed']): GardenTask[] {
  const { x, plant, planted } = o, p = plant.pruning, base = jobsOf(plant), out: GardenTask[] = [];
  const wet = planted && firstSeason(plant), firstYear = planted && (planted.exact && planted.day > periodWindow(FIRST_SEASON, planted.year).to ? planted.year + 1 : planted.year);
  if (wet) base.push({ task: 'establish', time: 1, periods: [FIRST_SEASON], instruction: wet.text, fields: [], rules: wet.guessed ? ['rule D'] : [], notes: [RAIN] });
  const yearly = !!plant.cultivation?.yearly;
  const entries = journal.tasks.filter((e) => about(e, o)).flatMap((e) => { const a = answers(e, base); return a ? [{ e, ...a }] : []; });

  for (let year = first; year <= last; year++) {
    const age = planted && year - planted.year;
    for (const j of base) {
      if (j.task === 'establish' && year !== firstYear) continue;
      // what stands in the garden is planted already; the record's planting time is for one that is not yet
      const waiting = !!planted && planted.day.slice(0, x.planted!.length) > today.slice(0, x.planted!.length);
      if (j.once && !(waiting && year === planted!.year)) continue;
      if (age !== null && age < 0) continue;
      // a crop of one year has its tasks in that year only; from the day it is in the ground there is only the harvest left
      if (yearly && planted && (age !== (j.later ? 1 : 0) || (planted.exact && !waiting && ['sow-indoors', 'sow-outdoors', 'plant-out'].includes(j.task)))) continue;
      if (j.task === 'harvest' && !yearly && age === 0) continue;
      // the first season's watering says it all while it lasts
      if (j.task === 'water' && wet && year === firstYear && overlap(j.periods[0]!, FIRST_SEASON)) continue;

      let periods = j.periods, whyNot: string | null = null;
      const notes = [...j.notes], rules = [...j.rules];
      if (j.task === 'prune') {
        if (THINNED.includes(p.group) && age !== null && age < THINNING_FROM_YEAR) whyNot = `Planted ${x.planted}: thinning starts about ${THINNING_FROM_YEAR} years after planting (A2).`;
        if (p.group === 'pome-fruit') {
          const spring = periods.filter((w) => inPeriod(w[0], SPRING_CUT));
          if (age !== null && age < YOUNG_POME_YEARS && spring.length) {
            if (spring.length < periods.length) notes.push({ text: `The first ${YOUNG_POME_YEARS} years or so it is cut in late winter to spring, which builds up the crown.`, source: 'A1' });
            periods = spring;
          } else if (periods.length > 1) notes.push({ text: 'Any of the times will do: a winter or spring cut makes it grow, a cut in leaf slows it down.', source: 'A1' });
        }
        if (p.group === 'stone-fruit' && age !== null && age < YOUNG_STONE_YEARS) notes.push({ text: `The crown of a tree in its first ${YOUNG_STONE_YEARS} years is built up in late winter to spring, about a month before the buds open; the time here is for upkeep.`, source: 'A1' });
      }
      // D "Established trees and shrubs" [R] (F16)
      if (j.task === 'water' && ['tree', 'shrub', 'hedge'].includes(plant.type) && firstYear !== null && year > firstYear) notes.push({ text: 'An established tree or shrub needs none in an ordinary dry spell.', source: 'D' });

      let windows = periods.map((w) => periodWindow(w, year)).sort((a, b) => (a.from < b.from ? -1 : 1));
      if (planted?.exact && j.task !== 'plant') windows = windows.filter((w) => w.to >= planted.day).map((w) => ({ from: w.from < planted.day ? planted.day : w.from, to: w.to }));
      if (!windows.length) continue;

      const mine = entries.filter((h) => h.e.task === j.task && h.time === j.time);
      const entry = mine.filter((h) => h.year === year).at(-1)?.e ?? null;
      const before = mine.filter((h) => h.year < year && !h.e.skipped).sort((a, b) => a.year - b.year).at(-1) ?? null;
      if (j.every) {
        const since = before?.year ?? planted?.year;
        if (since === undefined) rules.push('last time not known');
        else if (year - since < j.every) whyNot = `About every ${j.every} years; ${before ? 'last done' : 'planted'} ${before ? before.e.date : x.planted}.`;
      }
      const other = j.instead && entries.find((h) => h.e.task === j.instead && h.year === year && !h.e.skipped);
      if (other) whyNot = `${TASK_WORDS[other.e.task]}: done ${other.e.date} instead.`;
      const at = stateNow(windows, j.task, today), now = at.now, state = at.state === 'overdue' && j.instead ? 'passed' : at.state;
      const prune = j.task === 'prune', marks = j.fields.map((f) => [f, plantCertainty(plant, f)] as const);
      const guessed = [...marks.filter(([, c]) => c === 'guessed').map(([f]) => f), ...rules];
      const avoid = !prune ? [] : (p.avoid ?? []).flatMap((w) => [periodWindow(w, year - 1), periodWindow(w, year)]).filter((w) => touches(w, iso(year, 1, 1), iso(year, 12, 31)));
      out.push({
        ref: `${o.key}:${j.task}:${year}${j.time > 1 ? `.${j.time}` : ''}`, task: j.task, plant: plant.id, names: { sv: plant.names.sv, en: plant.names.en, scientific: plant.names.scientific },
        cultivars: o.cultivars, things: [], bed, count: x.count, year, time: j.time, from: now.from, to: now.to, windows,
        state: entry ? (entry.skipped ? 'skipped' : 'done') : whyNot ? 'not-this-year' : state,
        entry: entry && { date: entry.date, ...(entry.note ? { note: entry.note } : {}) },
        avoid, avoid_reason: prune ? p.avoid_reason ?? null : null, avoid_now: prune && (p.avoid ?? []).some((w) => [-1, 0].some((d) => holds(periodWindow(w, yearOf(today) + d), today))),
        amount: prune ? p.amount ?? null : null, how: prune ? p.how ?? null : null, instruction: j.instruction ?? null, notes,
        every_years: j.every ?? null, last_done: before?.e.date ?? null, why_not: entry ? null : whyNot,
        certainty: guessed.length ? 'guessed' : marks.length && marks.every(([, c]) => c === 'confirmed') ? 'confirmed' : 'unmarked', guessed,
      });
      const t = out.at(-1)!;
      t.things.push({ uid: x.uid, name: x.name, kind: x.kind, count: x.count, at: x.at, ref: t.ref });
    }
  }
  return out;
}

// ---- the list -----------------------------------------------------------------------------------------------------------

const CLOSED: readonly TaskState[] = ['done', 'skipped', 'not-this-year'];
const RANK: Record<TaskState, number> = { overdue: 0, due: 1, upcoming: 2, passed: 3, done: 4, skipped: 5, 'not-this-year': 6 };
const bedRef = (t: GardenTask) => `${t.bed!.uid}/${t.plant}:${t.task}:${t.year}${t.time > 1 ? `.${t.time}` : ''}`;

/** The same task on the same plant in the same bed, in the same state, as one line; the rest as they are. Every ref is one line's only. */
function merge(all: GardenTask[]): GardenTask[] {
  const groups = new Map<string, GardenTask[]>();
  for (const t of all) {
    const key = t.bed ? JSON.stringify([t.bed.uid, t.plant, t.task, t.year, t.time, t.windows, t.state, t.entry, t.why_not, t.last_done, t.guessed, t.notes]) : t.ref;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const own = (g: GardenTask[]) => g.some((t) => t.ref === (t.bed && bedRef(t)));
  const order = [...groups.values()].sort((a, b) => Number(own(b)) - Number(own(a)) || Number(CLOSED.includes(a[0]!.state)) - Number(CLOSED.includes(b[0]!.state)));
  const taken = new Set<string>(), out: GardenTask[] = [];
  for (const g of order) {
    const ref = g.length > 1 ? bedRef(g[0]!) : g[0]!.ref;
    if (g.length > 1 && taken.has(ref)) { for (const t of g) { taken.add(t.ref); out.push(t); } continue; }
    taken.add(ref);
    out.push(g.length === 1 ? g[0]! : {
      ...g[0]!, ref, things: g.flatMap((t) => t.things), cultivars: [...new Set(g.flatMap((t) => t.cultivars))],
      count: g.some((t) => t.count === null) ? null : g.reduce((n, t) => n + t.count!, 0),
    });
  }
  return out;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The rows of a bed's list that are the same plant from the same year are one row; the key each owner's tasks are named by. */
function ownersOf(things: PlantedThing[], plants: readonly Plant[]): Owner[] {
  const rows = new Map<string, PlantedThing & { cultivars: string[] }>();
  const single: PlantedThing[] = [];
  for (const x of things) {
    if (x.kind !== 'bed') { single.push(x); continue; }
    const key = JSON.stringify([x.uid, x.plant, x.planted]), had = rows.get(key);
    if (had) { had.count = had.count === null || x.count === null ? null : had.count + x.count; if (x.cultivar) had.cultivars.push(x.cultivar); }
    else rows.set(key, { ...x, cultivars: x.cultivar ? [x.cultivar] : [] });
  }
  const list = [...rows.values()];
  return [...single.map((x) => ({ ...x, cultivars: x.cultivar ? [x.cultivar] : [] })), ...list].flatMap((x): Owner[] => {
    const plant = findPlant(plants, x.plant);
    if (!plant) return [];
    // a crop of one year is told apart by the year in its ref already
    const yearOfRow = (y: PlantedThing) => (y.planted ?? '').slice(0, 4), yearly = !!plant.cultivation?.yearly;
    const apart = x.kind === 'bed' && list.filter((y) => y.uid === x.uid && y.plant === x.plant && (!yearly || !y.planted || !x.planted || yearOfRow(y) === yearOfRow(x))).length > 1;
    const m = /^(\d{4})(-\d\d)?(-\d\d)?/.exec(x.planted ?? '');
    return [{ x, cultivars: [...new Set(x.cultivars)], plant, key: x.kind === 'bed' ? `${x.uid}/${x.plant}${apart ? `@${x.planted ?? ''}` : ''}` : x.uid,
      planted: m && { day: `${m[1]}${m[2] ?? '-01'}${m[3] ?? '-01'}`, year: Number(m[1]), exact: !!m[2] } }];
  });
}

/** Every task whose window touches the days from `from` to `to`, by its place in time. */
export function gardenTasks(house: House, o: TaskOptions): TaskList {
  const journal = o.journal ?? EMPTY_JOURNAL;
  const things = (o.things ?? plantedThings(house)).filter((x) => o.bed === undefined || x.bed === o.bed || x.uid === o.bed);
  const bedOf = (uid: string | null) => (uid === null ? null : { uid, name: house.site.features?.find((f) => f.uid === uid)?.name ?? uid });
  const owners = ownersOf(things, o.plants), all: GardenTask[] = [];
  const late = o.from <= o.today ? addDays(o.from, -(o.overdueDays ?? 28)) : o.from;
  const listed = (t: GardenTask) => t.windows.some((x) => touches(x, o.from, o.to)) || (t.state === 'overdue' && t.to >= late && t.to < o.from);
  for (const w of owners) all.push(...tasksOf(w, journal, yearOf(o.from) - 1, yearOf(o.to), o.today, bedOf(w.x.bed)).filter(listed));

  const unknown = new Map<string, { uid: string; name: string }[]>();
  for (const x of things) if (x.plant && !findPlant(o.plants, x.plant)) {
    const of = unknown.get(x.plant) ?? [];
    if (!of.some((y) => y.uid === x.uid)) of.push({ uid: x.uid, name: x.name });
    unknown.set(x.plant, of);
  }
  const zone = house.site.climate?.zone ?? null, undated = owners.filter((w) => !w.planted && !w.plant.cultivation?.yearly).length;
  const cautions = [`All times are for growing zone ${REFERENCE_ZONE} in an ordinary year.${zone !== null && zone !== REFERENCE_ZONE ? ` This garden is in zone ${zone}, and the times are not moved for that: expect them to be off.` : ''}`];
  if (undated) cautions.push(`${undated} of the plants do not say when they were planted, so nothing is adjusted to their age.`);
  return {
    from: o.from, to: o.to, today: o.today, reference_zone: REFERENCE_ZONE, zone, cautions,
    tasks: merge(all).sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to) || RANK[a.state] - RANK[b.state] || compare(a.task, b.task) || compare(a.names.en, b.names.en) || compare(a.ref, b.ref)),
    unknown: [...unknown].sort(([a], [b]) => compare(a, b)).map(([plant, of]) => ({ plant, things: of })),
    no_plant: things.filter((x) => !x.plant).length,
  };
}

/** The year a ref is about; null: not a ref. */
export function refYear(ref: string): number | null { const m = /:[a-z-]+:(\d{4})(\.\d+)?$/.exec(ref); return m ? Number(m[1]) : null; }

/** What a ref names: one line of the list, one thing's part of a line, or what is still open of a plant in a bed. */
export function findTask(house: House, ref: string, o: Omit<TaskOptions, 'from' | 'to' | 'bed'>): GardenTask | null {
  const year = refYear(ref);
  if (year === null) return null;
  const { tasks } = gardenTasks(house, { ...o, from: iso(year, 1, 1), to: iso(year + 1, 12, 31), overdueDays: 0 });
  const line = tasks.find((t) => t.ref === ref);
  if (line) return line;
  for (const t of tasks) { const x = t.things.find((y) => y.ref === ref); if (x) return { ...t, ref, things: [x], count: x.count }; }
  const open = tasks.filter((t) => t.bed && bedRef(t) === ref && !CLOSED.includes(t.state));
  return open.length ? { ...open[0]!, ref, things: open.flatMap((t) => t.things) } : null;
}

/** The journal's entries that say a task is done, or skipped: one for each thing in it. */
export function entriesFor(t: GardenTask, date: string, o: { skipped?: boolean; note?: string } = {}): JournalTask[] {
  return t.things.map((x) => {
    const at = x.kind === 'bed' ? /@([\d-]+):[a-z-]+:[\d.]+$/.exec(x.ref)?.[1] : undefined;
    return { task: t.task, thing: x.uid, ...(x.kind === 'bed' ? { plant: t.plant } : {}), ...(at ? { planted: at } : {}), date, year: t.year, ...(t.time > 1 ? { time: t.time } : {}),
      ...(o.skipped ? { skipped: true } : {}), ...(o.note ? { note: o.note } : {}) };
  });
}

// ---- groups for a view --------------------------------------------------------------------------------------------------

export type WeekGroup = 'overdue' | 'this-week' | 'next-two-weeks' | 'this-month' | 'later' | 'closed';
export const WEEK_GROUPS: readonly WeekGroup[] = ['overdue', 'this-week', 'next-two-weeks', 'this-month', 'later', 'closed'];
/** When a task's turn comes, seen from `day`: the week it is in (Monday to Sunday), the two after it, within a month of it, later;
 *  closed: done, skipped, passed or not this year. */
export function weekGroup(t: GardenTask, day: string): WeekGroup {
  if (CLOSED.includes(t.state) || t.state === 'passed') return 'closed';
  if (t.state === 'overdue') return 'overdue';
  const sunday = addDays(day, (7 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7);
  return t.from <= sunday ? 'this-week' : t.from <= addDays(sunday, 14) ? 'next-two-weeks' : t.from <= addDays(day, 31) ? 'this-month' : 'later';
}
export function byWeek(tasks: readonly GardenTask[], day: string): { group: WeekGroup; tasks: GardenTask[] }[] {
  return WEEK_GROUPS.map((group) => ({ group, tasks: tasks.filter((t) => weekGroup(t, day) === group).sort((a, b) => (group === 'this-week' ? compare(a.to, b.to) : 0)) })).filter((g) => g.tasks.length);
}
/** The month a task begins in, 1 to 12, in the overview of `year`: January for one that began the year before. */
export function taskMonth(t: GardenTask, year: number): number { return t.windows[0]!.from < `${year}-01-01` ? 1 : Number(t.windows[0]!.from.slice(5, 7)); }
export function byMonth(tasks: readonly GardenTask[], year: number): { month: number; name: string; tasks: GardenTask[] }[] {
  return MONTHS.map((name, i) => ({ month: i + 1, name, tasks: tasks.filter((t) => taskMonth(t, year) === i + 1) }));
}
