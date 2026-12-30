// Plant knowledge for the garden manager (#1013): the record of one plant as library/plants/<id>.yaml holds it, its
// parser and checker, and what a plant offers in each part of the year. Pure: no DOM, no I/O (the files are read by
// src/io/garden-plants-load.ts). docs/garden-plants.md describes the file; docs/garden-plan.md the whole garden manager.
//
// Time of year is counted in thirds of a month, 36 a year: 1 is early January, 2 mid January, 3 late January ... 36 late
// December. A file writes a third as `may-3` (late May). A period is [from, to], both included; from after to runs over
// the new year ([nov-1, mar-3]). EVERY PERIOD IN A PLANT FILE IS FOR SWEDISH GROWING ZONE 3 (Mälardalen); moving the
// calendar to another zone is the reader's work (#1014), never the file's.
import { parse } from 'yaml';
import { SPECIES } from './plantings.ts';

export const PLANT_FORMAT = 'home-studio-plant/1';
export const THIRDS = 36;
/** The zone every period of a plant file is written for. */
export const REFERENCE_ZONE = 3;

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
/** A third of a month, 1 to 36. */
export type Third = number;
/** From and to, both included; from > to runs over the new year. */
export type Period = [Third, Third];

export const PLANT_TYPES = ['tree', 'shrub', 'perennial', 'bulb', 'annual', 'climber', 'grass', 'hedge', 'vegetable', 'herb', 'fruit', 'berry'] as const;
export type PlantType = (typeof PLANT_TYPES)[number];
export const PLANT_USES = ['hedge', 'screen', 'specimen', 'ground-cover', 'edging', 'cut-flower', 'pollinators', 'edible', 'container', 'woodland', 'naturalising'] as const;
export const SUN = ['sun', 'part-shade', 'shade'] as const;
export const SOIL_TYPES = ['any', 'sandy', 'loam', 'clay', 'humus-rich', 'well-drained', 'poor'] as const;
export const SOIL_PH = ['any', 'acid', 'neutral', 'alkaline'] as const;
export const MOISTURE = ['dry', 'medium', 'moist', 'wet'] as const;
/** Colour names a chart can draw; a file says the nuance in `note`. */
export const COLOURS = ['white', 'cream', 'yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'green', 'brown', 'bronze', 'silver', 'black'] as const;
export type Colour = (typeof COLOURS)[number];
/** Hardiness of a perennial as Swedish nurseries print it: A the hardiest (the whole country in a good place) to D. */
export const PERENNIAL_CLASSES = ['A', 'B', 'C', 'D'] as const;

/** How a plant is pruned; the maintenance calendar (#1016) turns a group and its windows into tasks.
 *  none: only dead and damaged wood. after-bloom: flowers on older wood, cut right after flowering. spring-hard: flowers on
 *  this year's shoots, cut back before growth starts. renewal: some of the oldest stems out at the base each year.
 *  bleeder: loses sap in late winter and spring, cut in July to September. pome-fruit: apple and pear. stone-fruit: cherry
 *  and plum, in leaf. hedge: a clipped deciduous hedge. conifer-hedge: clipped, never into old brown wood.
 *  evergreen-light: deadhead and shape only. rose: bedding roses, hard in spring. clematis-1/2/3: the three clematis
 *  groups. cut-back: a perennial or grass cut to the ground once a year. bulb: nothing but the leaves left to wither.
 *  subshrub: lavender and the like, into green wood only. */
export const PRUNING_GROUPS = ['none', 'after-bloom', 'spring-hard', 'renewal', 'bleeder', 'pome-fruit', 'stone-fruit', 'hedge', 'conifer-hedge',
  'evergreen-light', 'rose', 'clematis-1', 'clematis-2', 'clematis-3', 'cut-back', 'bulb', 'subshrub'] as const;
export type PruningGroup = (typeof PRUNING_GROUPS)[number];

export const CARE_TASKS = ['plant', 'fertilise', 'mulch', 'water', 'deadhead', 'cut-back', 'divide', 'stake', 'tie-in', 'thin', 'winter-protect',
  'uncover', 'pest-check', 'lift', 'rake', 'clip', 'sow-indoors', 'sow-outdoors', 'prick-out', 'harden-off', 'plant-out', 'harvest'] as const;
export type CareTask = (typeof CARE_TASKS)[number];

/** The four beds of the usual Swedish crop rotation, in the order they follow each other in one bed (Riksförbundet Svensk Trädgård,
 *  docs/garden-research.md C): legume: peas and beans, which leave nitrogen. hungry: cabbages, squash, leek, garlic. root: roots,
 *  lettuce, onion, dill, parsley. potato. */
export const ROTATION_GROUPS = ['legume', 'hungry', 'root', 'potato'] as const;
export type RotationGroup = (typeof ROTATION_GROUPS)[number];
/** hardy: stands frost. light: a few degrees below zero. tender: none. */
export const FROST = ['hardy', 'light', 'tender'] as const;
export type FrostTolerance = (typeof FROST)[number];

/** What draws it today: a tree, a bush, a hedge, or only a row in a bed's `plants`. */
export const DRAWN_AS = ['tree', 'bush', 'hedge', 'bed'] as const;

export interface PlantNames { scientific: string; sv: string; en: string; also?: string[] }
export interface PlantSize {
  /** Mature height in metres, [least, most]. */
  height: [number, number];
  /** Mature width in metres, [least, most]. */
  spread: [number, number];
  years_to_maturity?: number;
  note?: string;
}
export interface Hardiness {
  /** The harshest Swedish zone (1 mildest to 8) it is reliably grown in: 5 reads "zones 1 to 5". Trees, shrubs and climbers. */
  zone?: number;
  /** Perennials, bulbs and grasses have no official zone; nurseries print A (hardiest) to D. */
  class?: (typeof PERENNIAL_CLASSES)[number];
  note?: string;
}
export interface Soil { types: (typeof SOIL_TYPES)[number][]; ph?: (typeof SOIL_PH)[number]; note?: string }
export interface Bloom { periods: Period[]; colours: Colour[]; scented?: boolean; note?: string }
export interface Foliage {
  /** When the leaves are a reason to look at it, other than autumn colour (new growth, variegation, silver leaves). */
  periods?: Period[];
  colours?: Colour[];
  autumn?: { periods: Period[]; colours: Colour[] };
  note?: string;
}
export interface Berries { periods: Period[]; colours: Colour[]; edible?: boolean; note?: string }
export interface Winter { periods: Period[]; what: string }
export interface Pruning {
  group: PruningGroup;
  /** The best time. */
  prefer?: Period[];
  /** When not to cut, and `avoid_reason` says why. */
  avoid?: Period[];
  avoid_reason?: string;
  /** How much, in words ("a third of the oldest stems", "to 20 cm"). */
  amount?: string;
  how?: string;
}
export interface Care { task: CareTask; when: Period[]; every_years?: number; note?: string }
/** The kitchen garden's dates (#1017) and a fruit's harvest. All periods are for zone 3 like the rest. */
export interface Cultivation {
  sow_indoors?: Period[]; sow_outdoors?: Period[]; plant_out?: Period[]; harvest?: Period[];
  /** Metres between plants, and between rows. */
  spacing?: number; row_spacing?: number;
  /** Sowing or planting depth in metres. */
  depth?: number;
  /** Days from sowing or planting out to the first harvest. */
  days_to_harvest?: number;
  rotation?: RotationGroup;
  /** Sown or planted anew every year; left out: it stands for years, or for good. */
  yearly?: boolean;
  frost?: FrostTolerance;
  /** The least soil temperature for sowing or setting it outdoors, °C. */
  soil_temp?: number;
  /** Sown a little at a time: again after so many weeks, while the time for sowing outdoors lasts. */
  sow_every_weeks?: number;
  note?: string;
}
export interface Cultivar { name: string; note?: string }
export interface Drawn { as: (typeof DRAWN_AS)[number]; species?: string; note?: string }
export interface PlantSource { name: string; url?: string; for?: string[] }

export interface Plant {
  id: string;
  names: PlantNames;
  type: PlantType;
  uses?: (typeof PLANT_USES)[number][];
  size: PlantSize;
  evergreen: boolean;
  hardiness: Hardiness;
  sun: (typeof SUN)[number][];
  soil: Soil;
  moisture: (typeof MOISTURE)[number][];
  bloom?: Bloom;
  foliage?: Foliage;
  berries?: Berries;
  winter?: Winter;
  pruning: Pruning;
  care: Care[];
  cultivation?: Cultivation;
  cultivars?: Cultivar[];
  drawn: Drawn;
  /** Facts nobody found in a source: field paths (`bloom`, `size.years_to_maturity`) or `all`. */
  guessed?: string[] | 'all';
  /** Facts a person checked in their own garden or against a printed reference: the truth, like a confirmed measurement. */
  confirmed?: string[] | 'all';
  sources: PlantSource[];
  notes?: string;
}

export interface PlantIssue { path: string; message: string }
export type PlantResult = { ok: true; plant: Plant; warnings: PlantIssue[] } | { ok: false; errors: PlantIssue[] };

const TOP_KEYS = ['format', 'id', 'names', 'type', 'uses', 'size', 'evergreen', 'hardiness', 'sun', 'soil', 'moisture', 'bloom', 'foliage', 'berries', 'winter',
  'pruning', 'care', 'cultivation', 'cultivars', 'drawn', 'guessed', 'confirmed', 'sources', 'notes'];
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** `may-3` or 15 as a third of the year (1 to 36); undefined when it is neither. */
export function parseThird(v: unknown): Third | undefined {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 1 && v <= THIRDS ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const m = /^([a-z]{3})-([123])$/.exec(v.trim().toLowerCase());
  const month = m ? MONTHS.indexOf(m[1] as (typeof MONTHS)[number]) : -1;
  return month < 0 ? undefined : month * 3 + Number(m![2]);
}
/** 15 as `may-3`. */
export function formatThird(t: Third): string { return `${MONTHS[Math.floor((t - 1) / 3)]}-${((t - 1) % 3) + 1}`; }
/** The month of a third, 1 to 12. */
export function thirdMonth(t: Third): number { return Math.floor((t - 1) / 3) + 1; }
/** The third a day falls in: the 1st to 10th, 11th to 20th, and the rest of the month. */
export function thirdOfDate(month: number, day: number): Third { return (month - 1) * 3 + (day <= 10 ? 1 : day <= 20 ? 2 : 3); }
/** Whether a third is inside a period (a period may run over the new year). */
export function inPeriod(t: Third, [from, to]: Period): boolean { return from <= to ? t >= from && t <= to : t >= from || t <= to; }
/** The thirds of a period, in order from its start. */
export function periodThirds([from, to]: Period): Third[] {
  const n = (from <= to ? to - from : to + THIRDS - from) + 1;
  return Array.from({ length: n }, (_, i) => ((from - 1 + i) % THIRDS) + 1);
}

/** Collects problems under a path, in the manner of home-style.ts. */
class Check {
  errors: PlantIssue[] = [];
  warnings: PlantIssue[] = [];
  err(path: string, message: string): undefined { this.errors.push({ path, message }); return undefined; }
  warn(path: string, message: string) { this.warnings.push({ path, message }); }
  keys(v: Record<string, unknown>, path: string, allowed: readonly string[]) {
    for (const k of Object.keys(v)) if (!allowed.includes(k)) this.err(path ? `${path}.${k}` : k, `is not a key here (${allowed.join(', ')})`);
  }
  text(v: unknown, path: string, required = true): string | undefined {
    if (v === undefined || v === null) return required ? this.err(path, 'is required') : undefined;
    return isText(v) ? v.trim() : this.err(path, 'must be a text');
  }
  bool(v: unknown, path: string, required = false): boolean | undefined {
    if (v === undefined || v === null) return required ? this.err(path, 'is required (true or false)') : undefined;
    return typeof v === 'boolean' ? v : this.err(path, 'must be true or false');
  }
  num(v: unknown, path: string, lo: number, hi: number, required = false): number | undefined {
    if (v === undefined || v === null) return required ? this.err(path, 'is required') : undefined;
    return isNum(v) && v >= lo && v <= hi ? v : this.err(path, `must be a number from ${lo} to ${hi}, got ${JSON.stringify(v)}`);
  }
  one<T extends string>(v: unknown, path: string, of: readonly T[], required = true): T | undefined {
    if (v === undefined || v === null) return required ? this.err(path, `is required (${of.join(', ')})`) : undefined;
    return of.includes(v as T) ? (v as T) : this.err(path, `must be one of ${of.join(', ')}, got ${JSON.stringify(v)}`);
  }
  /** A list of names from a set; one name alone is a list of one. */
  many<T extends string>(v: unknown, path: string, of: readonly T[], required = true): T[] | undefined {
    if (v === undefined || v === null) return required ? this.err(path, `is required (a list of ${of.join(', ')})`) : undefined;
    const list = Array.isArray(v) ? v : [v];
    if (!list.length) return this.err(path, 'must not be empty');
    const out: T[] = [];
    list.forEach((x, i) => { const o = this.one(x, `${path}[${i}]`, of); if (o && !out.includes(o)) out.push(o); });
    return out;
  }
  range(v: unknown, path: string, lo: number, hi: number): [number, number] | undefined {
    if (isNum(v)) v = [v, v];
    if (!Array.isArray(v) || v.length !== 2 || !isNum(v[0]) || !isNum(v[1])) return this.err(path, 'must be [least, most] in metres, or one number');
    if (v[0] < lo || v[1] > hi || v[0] > v[1]) return this.err(path, `must be from ${lo} to ${hi} m with least <= most, got ${JSON.stringify(v)}`);
    return [v[0], v[1]];
  }
  /** One period [from, to], a single third, or a list of periods. */
  periods(v: unknown, path: string, required = true): Period[] | undefined {
    if (v === undefined || v === null) return required ? this.err(path, 'is required (a period like [may-2, jun-1])') : undefined;
    const one = (p: unknown, at: string): Period | undefined => {
      if (!Array.isArray(p)) { const t = parseThird(p); return t ? [t, t] : this.err(at, `must be a period [from, to] of thirds like may-3 (1 early, 2 mid, 3 late), got ${JSON.stringify(p)}`); }
      if (p.length !== 2) return this.err(at, `a period is [from, to], got ${JSON.stringify(p)}`);
      const a = parseThird(p[0]), b = parseThird(p[1]);
      if (!a || !b) return this.err(at, `${JSON.stringify(a ? p[1] : p[0])} is not a third of a month (jan-1 ... dec-3, or 1 to ${THIRDS})`);
      return [a, b];
    };
    const nested = Array.isArray(v) && v.some((x) => Array.isArray(x));
    const list = nested ? (v as unknown[]).map((p, i) => one(p, `${path}[${i}]`)) : [one(v, path)];
    if (!list.length) return this.err(path, 'must not be empty');
    return list.every((p) => p) ? (list as Period[]) : undefined;
  }
}

const put = <T extends object, K extends keyof T>(o: T, k: K, v: T[K] | undefined) => { if (v !== undefined) o[k] = v; };

/** Whether a dotted path names something the record holds (`bloom`, `size.height`, `pruning.prefer`). */
function holds(rec: Record<string, unknown>, path: string): boolean {
  let at: unknown = rec;
  for (const part of path.split('.')) {
    if (!isObj(at) || at[part] === undefined || at[part] === null) return false;
    at = at[part];
  }
  return true;
}

/** Checks one plant record that has been read from YAML or JSON already. */
export function checkPlant(raw: unknown): PlantResult {
  const c = new Check();
  if (!isObj(raw)) return { ok: false, errors: [{ path: '', message: 'a plant file is a mapping {format, id, names, type ...}' }] };
  c.keys(raw, '', TOP_KEYS);
  if (raw.format !== PLANT_FORMAT) c.err('format', `must be ${PLANT_FORMAT}, got ${JSON.stringify(raw.format)}`);
  const id = c.text(raw.id, 'id');
  if (id && !ID.test(id)) c.err('id', `must be lower case words joined by hyphens (syringa-vulgaris), got ${JSON.stringify(id)}`);

  const names = {} as PlantNames;
  if (!isObj(raw.names)) c.err('names', 'is required: {scientific, sv, en}');
  else {
    c.keys(raw.names, 'names', ['scientific', 'sv', 'en', 'also']);
    for (const k of ['scientific', 'sv', 'en'] as const) put(names, k, c.text(raw.names[k], `names.${k}`));
    if (raw.names.also !== undefined) {
      if (!Array.isArray(raw.names.also) || !raw.names.also.every(isText)) c.err('names.also', 'must be a list of other names');
      else names.also = raw.names.also.map((s: string) => s.trim());
    }
  }

  const type = c.one(raw.type, 'type', PLANT_TYPES);
  const uses = c.many(raw.uses, 'uses', PLANT_USES, false);

  const size = {} as PlantSize;
  if (!isObj(raw.size)) c.err('size', 'is required: {height: [least, most], spread: [least, most]} in metres');
  else {
    c.keys(raw.size, 'size', ['height', 'spread', 'years_to_maturity', 'note']);
    put(size, 'height', c.range(raw.size.height, 'size.height', 0.02, 60));
    put(size, 'spread', c.range(raw.size.spread, 'size.spread', 0.02, 40));
    put(size, 'years_to_maturity', c.num(raw.size.years_to_maturity, 'size.years_to_maturity', 0.2, 200));
    put(size, 'note', c.text(raw.size.note, 'size.note', false));
  }

  const evergreen = c.bool(raw.evergreen, 'evergreen', true);

  const hardiness: Hardiness = {};
  if (!isObj(raw.hardiness)) c.err('hardiness', 'is required: {zone: 1-8} for woody plants, {class: A-D} or {note} for the others');
  else {
    c.keys(raw.hardiness, 'hardiness', ['zone', 'class', 'note']);
    const zone = c.num(raw.hardiness.zone, 'hardiness.zone', 1, 8);
    if (zone !== undefined && !Number.isInteger(zone)) c.err('hardiness.zone', 'must be a whole zone, 1 to 8 (say "3 (4)" in the note)');
    else put(hardiness, 'zone', zone);
    put(hardiness, 'class', c.one(raw.hardiness.class, 'hardiness.class', PERENNIAL_CLASSES, false));
    put(hardiness, 'note', c.text(raw.hardiness.note, 'hardiness.note', false));
    if (raw.hardiness.zone == null && raw.hardiness.class == null && raw.hardiness.note == null) c.err('hardiness', 'needs a zone, a class or a note');
  }

  const sun = c.many(raw.sun, 'sun', SUN);
  const soil = {} as Soil;
  if (!isObj(raw.soil)) c.err('soil', 'is required: {types: [...], ph, note}');
  else {
    c.keys(raw.soil, 'soil', ['types', 'ph', 'note']);
    put(soil, 'types', c.many(raw.soil.types, 'soil.types', SOIL_TYPES));
    put(soil, 'ph', c.one(raw.soil.ph, 'soil.ph', SOIL_PH, false));
    put(soil, 'note', c.text(raw.soil.note, 'soil.note', false));
  }
  const moisture = c.many(raw.moisture, 'moisture', MOISTURE);

  const section = <T extends object>(key: string, allowed: readonly string[], fill: (v: Record<string, unknown>, out: T) => void): T | undefined => {
    const v = raw[key];
    if (v === undefined || v === null) return undefined;
    if (!isObj(v)) return c.err(key, `must be a mapping {${allowed.join(', ')}}`);
    c.keys(v, key, allowed);
    const out = {} as T;
    fill(v, out);
    return out;
  };

  const bloom = section<Bloom>('bloom', ['periods', 'colours', 'scented', 'note'], (v, o) => {
    put(o, 'periods', c.periods(v.periods, 'bloom.periods'));
    put(o, 'colours', c.many(v.colours, 'bloom.colours', COLOURS));
    put(o, 'scented', c.bool(v.scented, 'bloom.scented'));
    put(o, 'note', c.text(v.note, 'bloom.note', false));
  });
  const foliage = section<Foliage>('foliage', ['periods', 'colours', 'autumn', 'note'], (v, o) => {
    put(o, 'periods', c.periods(v.periods, 'foliage.periods', false));
    put(o, 'colours', c.many(v.colours, 'foliage.colours', COLOURS, false));
    if (v.autumn !== undefined && v.autumn !== null) {
      if (!isObj(v.autumn)) c.err('foliage.autumn', 'must be {periods, colours}');
      else {
        c.keys(v.autumn, 'foliage.autumn', ['periods', 'colours']);
        const periods = c.periods(v.autumn.periods, 'foliage.autumn.periods'), colours = c.many(v.autumn.colours, 'foliage.autumn.colours', COLOURS);
        if (periods && colours) o.autumn = { periods, colours };
      }
    }
    put(o, 'note', c.text(v.note, 'foliage.note', false));
    if (!v.periods && !v.autumn && !v.note) c.err('foliage', 'needs periods, autumn or a note');
  });
  const berries = section<Berries>('berries', ['periods', 'colours', 'edible', 'note'], (v, o) => {
    put(o, 'periods', c.periods(v.periods, 'berries.periods'));
    put(o, 'colours', c.many(v.colours, 'berries.colours', COLOURS));
    put(o, 'edible', c.bool(v.edible, 'berries.edible'));
    put(o, 'note', c.text(v.note, 'berries.note', false));
  });
  const winter = section<Winter>('winter', ['periods', 'what'], (v, o) => {
    put(o, 'periods', c.periods(v.periods, 'winter.periods'));
    put(o, 'what', c.text(v.what, 'winter.what'));
  });

  const pruning = {} as Pruning;
  if (!isObj(raw.pruning)) c.err('pruning', `is required: {group: ${PRUNING_GROUPS.join(' | ')}, prefer, avoid, avoid_reason, amount, how}`);
  else {
    const p = raw.pruning;
    c.keys(p, 'pruning', ['group', 'prefer', 'avoid', 'avoid_reason', 'amount', 'how']);
    put(pruning, 'group', c.one(p.group, 'pruning.group', PRUNING_GROUPS));
    put(pruning, 'prefer', c.periods(p.prefer, 'pruning.prefer', false));
    put(pruning, 'avoid', c.periods(p.avoid, 'pruning.avoid', false));
    put(pruning, 'avoid_reason', c.text(p.avoid_reason, 'pruning.avoid_reason', false));
    put(pruning, 'amount', c.text(p.amount, 'pruning.amount', false));
    put(pruning, 'how', c.text(p.how, 'pruning.how', false));
    if (pruning.avoid && !pruning.avoid_reason) c.err('pruning.avoid_reason', 'says why the avoid window is there');
    if (pruning.prefer && pruning.avoid) {
      const clash = pruning.prefer.flatMap(periodThirds).find((t) => pruning.avoid!.some((a) => inPeriod(t, a)));
      if (clash) c.err('pruning.avoid', `${formatThird(clash)} is in both prefer and avoid`);
    }
    if (pruning.group && !['none', 'bulb'].includes(pruning.group) && !pruning.prefer) c.err('pruning.prefer', `is required for the group ${pruning.group}`);
  }

  const care: Care[] = [];
  if (raw.care !== undefined && !Array.isArray(raw.care)) c.err('care', 'must be a list of {task, when, every_years, note}');
  else (raw.care as unknown[] | undefined ?? []).forEach((e, i) => {
    const at = `care[${i}]`;
    if (!isObj(e)) return void c.err(at, 'must be {task, when, every_years, note}');
    c.keys(e, at, ['task', 'when', 'every_years', 'note']);
    const task = c.one(e.task, `${at}.task`, CARE_TASKS), when = c.periods(e.when, `${at}.when`);
    const one: Care = { task: task!, when: when! };
    put(one, 'every_years', c.num(e.every_years, `${at}.every_years`, 1, 50));
    put(one, 'note', c.text(e.note, `${at}.note`, false));
    if (task && when) care.push(one);
  });

  const cultivation = section<Cultivation>('cultivation', ['sow_indoors', 'sow_outdoors', 'plant_out', 'harvest', 'spacing', 'row_spacing', 'depth', 'days_to_harvest', 'rotation', 'yearly', 'frost', 'soil_temp', 'sow_every_weeks', 'note'], (v, o) => {
    for (const k of ['sow_indoors', 'sow_outdoors', 'plant_out', 'harvest'] as const) put(o, k, c.periods(v[k], `cultivation.${k}`, false));
    put(o, 'spacing', c.num(v.spacing, 'cultivation.spacing', 0.01, 30));
    put(o, 'row_spacing', c.num(v.row_spacing, 'cultivation.row_spacing', 0.01, 30));
    put(o, 'depth', c.num(v.depth, 'cultivation.depth', 0, 1));
    put(o, 'days_to_harvest', c.num(v.days_to_harvest, 'cultivation.days_to_harvest', 1, 400));
    put(o, 'rotation', c.one(v.rotation, 'cultivation.rotation', ROTATION_GROUPS, false));
    put(o, 'yearly', c.bool(v.yearly, 'cultivation.yearly'));
    put(o, 'frost', c.one(v.frost, 'cultivation.frost', FROST, false));
    put(o, 'soil_temp', c.num(v.soil_temp, 'cultivation.soil_temp', 0, 30));
    put(o, 'sow_every_weeks', c.num(v.sow_every_weeks, 'cultivation.sow_every_weeks', 1, 12));
    if (o.sow_every_weeks !== undefined && !o.sow_outdoors) c.err('cultivation.sow_every_weeks', 'is for a crop with sow_outdoors');
    put(o, 'note', c.text(v.note, 'cultivation.note', false));
  });

  let cultivars: Cultivar[] | undefined;
  if (raw.cultivars !== undefined && raw.cultivars !== null) {
    if (!Array.isArray(raw.cultivars)) c.err('cultivars', 'must be a list of {name, note}');
    else cultivars = raw.cultivars.flatMap((e: unknown, i: number) => {
      if (!isObj(e)) { c.err(`cultivars[${i}]`, 'must be {name, note}'); return []; }
      c.keys(e, `cultivars[${i}]`, ['name', 'note']);
      const name = c.text(e.name, `cultivars[${i}].name`), note = c.text(e.note, `cultivars[${i}].note`, false);
      return name ? [{ name, ...(note ? { note } : {}) }] : [];
    });
  }

  const drawn = {} as Drawn;
  if (!isObj(raw.drawn)) c.err('drawn', `is required: {as: ${DRAWN_AS.join(' | ')}, species: ${Object.keys(SPECIES).join(' | ')}}`);
  else {
    c.keys(raw.drawn, 'drawn', ['as', 'species', 'note']);
    put(drawn, 'as', c.one(raw.drawn.as, 'drawn.as', DRAWN_AS));
    const species = c.one(raw.drawn.species, 'drawn.species', Object.keys(SPECIES), drawn.as === 'tree' || drawn.as === 'bush');
    put(drawn, 'species', species);
    put(drawn, 'note', c.text(raw.drawn.note, 'drawn.note', false));
    if (species && (drawn.as === 'tree' || drawn.as === 'bush') && SPECIES[species].type !== drawn.as) c.err('drawn.species', `${species} is drawn as a ${SPECIES[species].type}, not a ${drawn.as}`);
  }

  const marks = (key: 'guessed' | 'confirmed'): string[] | 'all' | undefined => {
    const v = raw[key];
    if (v === undefined || v === null) return undefined;
    if (v === 'all') return 'all';
    if (!Array.isArray(v) || !v.every(isText)) return c.err(key, 'must be `all` or a list of field paths (bloom, size.height)');
    for (const p of v as string[]) {
      if (['format', 'id', 'guessed', 'confirmed', 'sources'].includes(p.split('.')[0])) c.err(key, `${p} cannot carry a mark`);
      else if (!holds(raw, p)) c.err(key, `${p} is not a field of this record`);
    }
    return [...new Set(v as string[])];
  };
  const guessed = marks('guessed'), confirmed = marks('confirmed');
  if (guessed === 'all' && confirmed !== undefined || confirmed === 'all' && guessed !== undefined) c.err('confirmed', 'a record that is `all` guessed or confirmed has no other mark');
  else if (Array.isArray(guessed) && Array.isArray(confirmed)) {
    for (const g of guessed) for (const k of confirmed) {
      if (g === k || g.startsWith(`${k}.`) || k.startsWith(`${g}.`)) c.err('confirmed', `${k} is marked both confirmed and guessed (${g})`);
    }
  }

  const sources: PlantSource[] = [];
  if (!Array.isArray(raw.sources) || !raw.sources.length) c.err('sources', 'is required: at least one {name, url, for}');
  else raw.sources.forEach((e: unknown, i: number) => {
    const at = `sources[${i}]`;
    if (!isObj(e)) return void c.err(at, 'must be {name, url, for}');
    c.keys(e, at, ['name', 'url', 'for']);
    const name = c.text(e.name, `${at}.name`), url = c.text(e.url, `${at}.url`, false);
    if (url && !/^https?:\/\/\S+$/.test(url)) c.err(`${at}.url`, 'must be an http(s) address');
    let fields: string[] | undefined;
    if (e.for !== undefined && e.for !== null) {
      if (!Array.isArray(e.for) || !e.for.every(isText)) c.err(`${at}.for`, 'must be a list of field paths');
      else { fields = e.for as string[]; for (const p of fields) if (!holds(raw, p)) c.err(`${at}.for`, `${p} is not a field of this record`); }
    }
    if (name) sources.push({ name, ...(url ? { url } : {}), ...(fields ? { for: fields } : {}) });
  });
  const notes = c.text(raw.notes, 'notes', false);

  // what is worth a second look but does not stop the record
  if (type && ['tree', 'shrub', 'climber', 'hedge', 'fruit', 'berry'].includes(type) && hardiness.zone === undefined && !c.errors.length) c.warn('hardiness.zone', `a ${type} usually has a zone`);
  if (size.height && size.spread && drawn.as === 'tree' && size.height[1] < 2) c.warn('drawn.as', 'a plant under 2 m is drawn as a tree');
  if (!bloom && !foliage && !berries && !winter && !cultivation) c.warn('', 'nothing says when this plant is worth looking at (bloom, foliage, berries, winter)');

  if (c.errors.length) return { ok: false, errors: c.errors };
  const plant: Plant = { id: id!, names, type: type!, size, evergreen: evergreen!, hardiness, sun: sun!, soil, moisture: moisture!, pruning, care, drawn, sources };
  put(plant, 'uses', uses); put(plant, 'bloom', bloom); put(plant, 'foliage', foliage); put(plant, 'berries', berries); put(plant, 'winter', winter);
  put(plant, 'cultivation', cultivation); put(plant, 'cultivars', cultivars); put(plant, 'guessed', guessed); put(plant, 'confirmed', confirmed); put(plant, 'notes', notes);
  return { ok: true, plant, warnings: c.warnings };
}

/** One plant file's text (YAML; JSON is YAML too). */
export function parsePlant(text: string): PlantResult {
  let raw: unknown;
  try { raw = parse(text); } catch (e) { return { ok: false, errors: [{ path: '', message: `not valid YAML: ${(e as Error).message.split('\n')[0]}` }] }; }
  return checkPlant(raw);
}

export function formatPlantIssues(issues: PlantIssue[]): string { return issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('\n'); }

export interface PlantFile { file: string; plant?: Plant; errors: PlantIssue[]; warnings: PlantIssue[] }
export interface PlantLibrary { plants: Plant[]; files: PlantFile[] }

/** Every plant of a set of files, checked one by one and together: a file is named after its id and no id comes twice.
 *  `plants` holds the valid ones sorted by id; `files` says what was wrong with the rest. */
export function plantLibrary(files: { file: string; text: string }[]): PlantLibrary {
  const seen = new Map<string, string>();
  const out = [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)).map(({ file, text }): PlantFile => {
    const r = parsePlant(text);
    if (!r.ok) return { file, errors: r.errors, warnings: [] };
    const errors: PlantIssue[] = [];
    const base = file.replace(/^.*[\\/]/, '').replace(/\.(ya?ml|json)$/, '');
    if (base !== r.plant.id) errors.push({ path: 'id', message: `id '${r.plant.id}' does not match the file name ${file}` });
    const first = seen.get(r.plant.id);
    if (first) errors.push({ path: 'id', message: `id '${r.plant.id}' is also in ${first}` });
    else seen.set(r.plant.id, file);
    return errors.length ? { file, errors, warnings: r.warnings } : { file, plant: r.plant, errors, warnings: r.warnings };
  });
  return { plants: out.flatMap((f) => (f.plant ? [f.plant] : [])).sort((a, b) => (a.id < b.id ? -1 : 1)), files: out };
}

/** Every problem of a library as text, one file after the other; empty when there is none. */
export function libraryProblems(lib: PlantLibrary): string {
  return lib.files.filter((f) => f.errors.length).map((f) => `${f.file}:\n${formatPlantIssues(f.errors).replace(/^/gm, '  ')}`).join('\n');
}

/** A plant by its id (the `plant:` of an element or of a bed's row); undefined when the library has none. */
export function findPlant(plants: readonly Plant[], id: unknown): Plant | undefined {
  return typeof id === 'string' ? plants.find((p) => p.id === id) : undefined;
}

export type Certainty = 'confirmed' | 'guessed' | 'unmarked';
/** How sure the record is of a field (`bloom`, `bloom.periods`, `size.height`): a mark on a field covers what is inside it. */
export function plantCertainty(plant: Pick<Plant, 'guessed' | 'confirmed'>, path: string): Certainty {
  const covers = (marks: string[] | 'all' | undefined) => marks === 'all' || (!!marks && marks.some((m) => m === path || path.startsWith(`${m}.`)));
  return covers(plant.confirmed) ? 'confirmed' : covers(plant.guessed) ? 'guessed' : 'unmarked';
}

export const INTEREST_KINDS = ['bloom', 'foliage', 'berries', 'winter'] as const;
export type InterestKind = (typeof INTEREST_KINDS)[number];
export type Interest = Record<InterestKind, boolean>;

/** The periods of one kind of interest: `foliage` is the leaves' own periods and the autumn colour together. */
export function interestPeriods(plant: Plant, kind: InterestKind): Period[] {
  if (kind === 'foliage') return [...(plant.foliage?.periods ?? []), ...(plant.foliage?.autumn?.periods ?? [])];
  return plant[kind]?.periods ?? [];
}

/** What the plant offers in one third of the year, in zone 3. */
export function interestAt(plant: Plant, third: Third): Interest {
  const has = (kind: InterestKind) => interestPeriods(plant, kind).some((p) => inPeriod(third, p));
  return { bloom: has('bloom'), foliage: has('foliage'), berries: has('berries'), winter: has('winter') };
}

/** The whole year, third by third: 36 entries, [0] early January. The year chart (#1014) is rows of these. */
export function plantInterest(plant: Plant): Interest[] {
  return Array.from({ length: THIRDS }, (_, i) => interestAt(plant, i + 1));
}

/** Whether anything at all is going on in a third. */
export function hasInterest(i: Interest): boolean { return i.bloom || i.foliage || i.berries || i.winter; }
