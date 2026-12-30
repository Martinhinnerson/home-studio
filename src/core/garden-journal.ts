// The garden journal (#1016): what was done in the garden and what was seen there. A private sidecar beside the house
// file, `<house>.garden.yaml`, in the manner of records.ts: things are named by their stable uid (normalize.ts), comments
// are kept, and nothing of it is ever in the house file, an export or a published page. Pure; where the file is and how
// it is written: src/io/garden-journal.ts. The format is in docs/format.md, "The garden journal".
import { isMap, isSeq, parseDocument, type Document } from 'yaml';
import { CARE_TASKS, type CareTask } from './garden-plants.ts';
import { plantedProblem, plantIdProblem } from './plant-identity.ts';

export const JOURNAL_FORMAT = 'home-studio-garden/1';
/** What can be done: the care tasks of a plant record, pruning, and the watering of a new plant (garden-tasks.ts). */
export const GARDEN_TASKS = [...CARE_TASKS, 'prune', 'establish'] as const;
export type GardenTaskKind = CareTask | 'prune' | 'establish';
export const OBSERVATIONS = ['bloom_start', 'bloom_end', 'leaf_out', 'autumn_colour', 'harvest', 'lost', 'other'] as const;
export type ObservationKind = (typeof OBSERVATIONS)[number];

export interface JournalTask {
  task: GardenTaskKind;
  /** The uid of the thing, or of a bed: then everything in the bed, or with `plant` that plant in it. */
  thing: string;
  plant?: string;
  /** Tells two rows of the same plant in one bed apart, by their `planted`. */
  planted?: string;
  /** YYYY-MM-DD. */
  date: string;
  /** The year of the task it answers, and which of the year's times (1 the first); left out: the one nearest the date. */
  year?: number;
  time?: number;
  /** Decided against for that year; left out: done. */
  skipped?: boolean;
  note?: string;
}
export interface Observation { thing?: string; plant?: string; what: ObservationKind; date: string; note?: string }
export interface Journal { tasks: JournalTask[]; observations: Observation[] }
export const EMPTY_JOURNAL: Journal = { tasks: [], observations: [] };

export class JournalError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A day YYYY-MM-DD that exists. */
export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v);
}
const text = (max: number) => (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? null : `must be a text of at most ${max} characters`);
const whole = (lo: number, hi: number) => (v: unknown): string | null => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? null : `must be a whole number from ${lo} to ${hi}`);
const oneOf = (of: readonly string[]) => (v: unknown): string | null => (of.includes(v as string) ? null : `is one of ${of.join(', ')}`);
const day = (v: unknown): string | null => (isDay(v) ? null : 'must be a day, YYYY-MM-DD');

type Checks = Record<string, (v: unknown) => string | null>;
const TASK_CHECKS: Checks = {
  task: oneOf(GARDEN_TASKS), thing: text(300), plant: plantIdProblem, planted: plantedProblem, date: day, year: whole(1900, 2200), time: whole(1, 36),
  skipped: (v) => (typeof v === 'boolean' ? null : 'must be true or false'), note: text(2000),
};
const OBSERVATION_CHECKS: Checks = { thing: text(300), plant: plantIdProblem, what: oneOf(OBSERVATIONS), date: day, note: text(2000) };

function problem(v: unknown, checks: Checks, required: string[]): string | null {
  if (!isObj(v)) return `must be {${Object.keys(checks).join(', ')}}`;
  for (const k of required) if (v[k] === undefined || v[k] === null) return `${k} is required`;
  for (const [k, x] of Object.entries(v)) {
    if (!Object.hasOwn(checks, k)) return `'${k}' is not a key here (${Object.keys(checks).join(', ')})`;
    const why = checks[k]!(x);
    if (why) return why.startsWith(k) ? why : `${k} ${why}, got ${JSON.stringify(x)}`;
  }
  return null;
}
/** Why `v` is no done or skipped task; null: it is one. */
export const taskEntryProblem = (v: unknown): string | null => problem(v, TASK_CHECKS, ['task', 'thing', 'date']);
/** Why `v` is no observation; null: it is one. */
export const observationProblem = (v: unknown): string | null =>
  problem(v, OBSERVATION_CHECKS, ['what', 'date']) ?? ((v as Observation).thing || (v as Observation).plant ? null : 'thing or plant is required');

export interface JournalFile { doc: Document; journal: Journal }

/** The sidecar's text, checked; an empty text is an empty journal. */
export function parseJournal(source: string): JournalFile {
  const doc = parseDocument(source);
  if (doc.errors.length) throw new JournalError(`garden journal: ${doc.errors[0]!.message}`);
  const raw = doc.toJS() ?? {};
  if (!isObj(raw)) throw new JournalError('garden journal: must be a mapping {format, tasks, observations}');
  for (const k of Object.keys(raw)) if (!['format', 'tasks', 'observations'].includes(k)) throw new JournalError(`garden journal: '${k}' is not a key (format, tasks, observations)`);
  if (raw.format !== undefined && raw.format !== JOURNAL_FORMAT) throw new JournalError(`garden journal: format must be ${JOURNAL_FORMAT}, got ${JSON.stringify(raw.format)}`);
  const list = <T>(key: 'tasks' | 'observations', check: (v: unknown) => string | null): T[] => {
    const v = raw[key] ?? [];
    if (!Array.isArray(v)) throw new JournalError(`garden journal: ${key} must be a list`);
    v.forEach((e, i) => { const why = check(e); if (why) throw new JournalError(`garden journal: ${key}[${i}]: ${why}`); });
    return v.map((e) => (e.planted === undefined ? e : { ...e, planted: String(e.planted) }));
  };
  return { doc, journal: { tasks: list('tasks', taskEntryProblem), observations: list('observations', observationProblem) } };
}

const HEAD = `# What was done and seen in the garden (home-studio garden done, garden observe). Private: keep it out of version control
# and shared folders. Things are named by their id in the house file.
format: ${JOURNAL_FORMAT}
`;

/** The sidecar's text with entries added last in their lists; comments and what was there stay. */
export function addToJournal(source: string, add: Partial<Journal>): string {
  for (const e of add.tasks ?? []) { const why = taskEntryProblem(e); if (why) throw new JournalError(why); }
  for (const e of add.observations ?? []) { const why = observationProblem(e); if (why) throw new JournalError(why); }
  let { doc } = parseJournal(source);
  if (!isMap(doc.contents)) doc = parseDocument(source.trim() ? `${source.trimEnd()}\n${HEAD}` : HEAD);   // only comments, or nothing
  for (const key of ['tasks', 'observations'] as const) {
    const entries = add[key];
    if (!entries?.length) continue;
    let seq = doc.get(key, true);
    if (!isSeq(seq)) { doc.set(key, doc.createNode([])); seq = doc.get(key, true); }
    if (!isSeq(seq)) throw new JournalError(`garden journal: ${key} must be a list`);
    seq.flow = false;
    for (const e of entries) seq.add(doc.createNode(e, { flow: true }));
  }
  return doc.toString({ lineWidth: 0 });
}
