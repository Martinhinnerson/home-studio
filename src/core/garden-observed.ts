// When plants are seen in flower and in fruit in Sweden (#1022): the reader of library/plants-observed/flowering.json and
// the check of the plant library's bloom periods against it. Pure: no DOM, no I/O (the file is read by
// src/io/garden-observed-load.ts; it is made by hand with tools/garden-observed.ts, never fetched at run time).
// docs/garden-observed.md says what the table is, where it comes from and what it cannot say.
//
// THE NUMBERS ARE DAYS WHEN PEOPLE REPORTED THE PLANT IN FLOWER, not the day it opened: the 10th percentile is a little
// after the start, the 90th is drawn out by plants that linger and by where and when people walk. The plants are mostly
// wild or run wild; a cultivar in a garden can differ from its species.
import { formatThird, thirdOfDate, THIRDS, type Period, type Plant, type Third } from './garden-plants.ts';

export const OBSERVED_FORMAT = 'home-studio-plants-observed/1';
/** The middle of the latitude band that holds reference zone 3 (Mälardalen): what a plant file's periods are compared with. */
export const REFERENCE_LATITUDE = 59.5;
export const OBSERVED_STAGES = ['flowering', 'fruiting'] as const;
export type ObservedStage = (typeof OBSERVED_STAGES)[number];

/** Records, then the 10th, 50th and 90th percentile day of the year (1 to 365). p10 after p90: the season runs over the new year. */
export type ObservedCell = [n: number, p10: number, p50: number, p90: number];
export interface ObservedSpecies {
  /** The scientific name that was asked for. */
  name: string;
  /** The Swedish name Dyntaxa prefers, where it has one. */
  sv?: string;
  /** The key of the taxon in the GBIF backbone; its records include subspecies, varieties and synonyms. */
  gbif: number;
  /** `genus`: every species of the genus together. */
  rank: 'species' | 'genus';
  /** One cell per band of the table, south to north; null: fewer records than the minimum. */
  flowering: (ObservedCell | null)[];
  fruiting?: (ObservedCell | null)[];
}
export interface ObservedSource { id: string; name: string; url: string; licence: string; licence_url: string; citation: string; accessed: string; used_for: string }
export interface ObservedTable {
  format: typeof OBSERVED_FORMAT;
  /** The day the records were fetched. */
  made: string;
  tool: string;
  sources: ObservedSource[];
  /** Latitude bands [from, to), south to north. */
  bands: [number, number][];
  min_records: number;
  notes: string[];
  /** By key: the scientific name in lower case with hyphens, × written x (`forsythia-x-intermedia`). */
  species: Record<string, ObservedSpecies>;
  /** Keys that were asked for and have too few records in every band. */
  not_covered: string[];
}

/** `Forsythia × intermedia` -> `forsythia-x-intermedia`: the key of a scientific name, the way library plant ids are written. */
export function observedKey(scientific: string): string {
  return scientific.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/×/g, ' x ').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Month and day of a day of the year, in a year that is not a leap year (366 counts as 31 December). */
export function dateOfDay(day: number): { month: number; day: number } {
  let d = Math.min(365, Math.max(1, Math.round(day))), m = 0;
  while (d > DAYS[m]!) d -= DAYS[m++]!;
  return { month: m + 1, day: d };
}
/** The third of a month a day of the year falls in. */
export function thirdOfDay(day: number): Third { const d = dateOfDay(day); return thirdOfDate(d.month, d.day); }
/** `26 May`. */
export function formatDay(day: number): string {
  const d = dateOfDay(day);
  return `${d.day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.month - 1]}`;
}

/** The band a latitude lies in; outside Sweden's bands the nearest one. */
export function bandIndex(table: Pick<ObservedTable, 'bands'>, latitude: number): number {
  const i = table.bands.findIndex(([from, to]) => latitude >= from && latitude < to);
  if (i >= 0) return i;
  return latitude < table.bands[0]![0] ? 0 : table.bands.length - 1;
}

/** How a plant record was matched to a row of the table. `species`: the record is that species (or hybrid) itself.
 *  `cultivar`: the record is a cultivar or a cultivar group, the row is its wild or parent species. `genus`: the record
 *  is a whole genus and so is the row. */
export type ObservedMatch = 'species' | 'cultivar' | 'genus';
export interface ObservedRow { key: string; match: ObservedMatch; species: ObservedSpecies }

/** The row of the table for a plant record, if any. A cultivar (`'Karl Foerster'`) or a group (`(Viticella-gruppen)`) is
 *  matched to its species and flagged. A record that is only a genus (`Hosta`) matches a genus row. A group with no
 *  species in its name (floribunda roses) matches nothing: the wild roses say nothing about it. */
export function observedRow(table: ObservedTable, plant: Pick<Plant, 'id' | 'names'>): ObservedRow | undefined {
  const full = plant.names.scientific;
  const bare = full.replace(/'[^']*'|‘[^’]*’|"[^"]*"/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const made = bare !== full.trim();
  const words = bare.split(' ').filter((w) => w !== '×' && w !== 'x');
  const seen = new Set<string>(), tries: string[] = [];
  const add = (k: string) => { if (k && !seen.has(k)) { seen.add(k); tries.push(k); } };
  if (words.length >= 2) add(observedKey(bare));
  add(plant.id);
  // the id without the cultivar's words: `spiraea-x-cinerea-grefsheim` -> `spiraea-x-cinerea`, never down to the genus
  const parts = plant.id.split('-');
  for (let n = parts.length - 1; n >= 2; n--) if (!(n === 2 && parts[1] === 'x')) add(parts.slice(0, n).join('-'));
  for (const key of tries) {
    const species = table.species[key];
    if (species && species.rank === 'species') return { key, match: made || key !== observedKey(full) ? 'cultivar' : 'species', species };
  }
  if (words.length === 1 && !made) {
    const key = observedKey(bare), species = table.species[key];
    if (species && species.rank === 'genus') return { key, match: 'genus', species };
  }
  return undefined;
}

export interface ObservedWindow {
  stage: ObservedStage;
  /** The band that was asked for and the band the numbers are from: they differ when the first has too few records. */
  band: [number, number];
  from_band: [number, number];
  /** True when the numbers are from a neighbouring band: the season there is earlier (south) or later (north). */
  fallback: boolean;
  records: number;
  /** Days of the year. */
  p10: number; p50: number; p90: number;
  /** The 10th to 90th percentile as thirds of a month, and the third of the median. */
  period: Period;
  peak: Third;
}

/** When a species is seen in flower (or fruit) at a latitude. With too few records in that band the nearest band that
 *  has enough answers, the southern one first at equal distance, and `fallback` says so. */
export function observedWindow(table: ObservedTable, species: ObservedSpecies, latitude: number, stage: ObservedStage = 'flowering'): ObservedWindow | undefined {
  const cells = species[stage];
  if (!cells) return undefined;
  const at = bandIndex(table, latitude);
  const order = table.bands.map((_, i) => i).sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || a - b);
  const from = order.find((i) => cells[i]);
  if (from === undefined) return undefined;
  const [records, p10, p50, p90] = cells[from]!;
  return { stage, band: table.bands[at]!, from_band: table.bands[from]!, fallback: from !== at, records, p10, p50, p90, period: [thirdOfDay(p10), thirdOfDay(p90)], peak: thirdOfDay(p50) };
}

/** Thirds from a to b the short way round the year: positive when b is later. */
export function thirdsApart(a: Third, b: Third): number {
  const d = ((b - a) % THIRDS + THIRDS) % THIRDS;
  return d > THIRDS / 2 ? d - THIRDS : d;
}

export type BloomVerdict = 'agrees' | 'differs' | 'other-band' | 'not-covered' | 'no-bloom';
export interface BloomCheck {
  id: string;
  name: string;
  verdict: BloomVerdict;
  /** The record's bloom: its periods, and the span from the first start to the last end. */
  record?: Period[];
  span?: Period;
  /** How sure the record says it is of its bloom periods. */
  certainty?: 'confirmed' | 'guessed' | 'unmarked';
  match?: ObservedMatch;
  key?: string;
  observed?: ObservedWindow;
  /** Observed minus record, in thirds: positive when the observed season starts (ends) later than the record says. */
  start?: number;
  end?: number;
}

/** A plant record's bloom against the observed 10th to 90th percentile in its latitude band. `differs`: the start or the
 *  end is more than `tolerance` thirds away. `other-band`: the only records are from another band, so nothing is
 *  concluded. The record is never changed: the owner decides (docs/garden-observed.md). */
export function checkBloom(plants: readonly Plant[], table: ObservedTable, opt: { latitude?: number; tolerance?: number } = {}): BloomCheck[] {
  const latitude = opt.latitude ?? REFERENCE_LATITUDE, tolerance = opt.tolerance ?? 1;
  return plants.map((plant): BloomCheck => {
    const base = { id: plant.id, name: plant.names.scientific };
    const periods = plant.bloom?.periods ?? [];
    if (!periods.length) return { ...base, verdict: 'no-bloom' };
    // the span: from the start that comes first in the year to the end that comes last (a winter bloom keeps its own order)
    const span: Period = periods.length === 1 ? periods[0]! : [Math.min(...periods.map((p) => p[0])), Math.max(...periods.map((p) => p[1]))];
    const marks = plant as Pick<Plant, 'guessed' | 'confirmed'>;
    const marked = (list: unknown) => list === 'all' || (Array.isArray(list) && list.some((p) => p === 'bloom' || p === 'bloom.periods'));
    const certainty = marked(marks.confirmed) ? 'confirmed' : marked(marks.guessed) ? 'guessed' : 'unmarked';
    const mine = { ...base, record: periods, span, certainty } as const;
    const row = observedRow(table, plant);
    const observed = row && observedWindow(table, row.species, latitude);
    if (!row || !observed) return { ...mine, verdict: 'not-covered' };
    const start = thirdsApart(span[0], observed.period[0]), end = thirdsApart(span[1], observed.period[1]);
    const verdict: BloomVerdict = observed.fallback ? 'other-band' : Math.abs(start) > tolerance || Math.abs(end) > tolerance ? 'differs' : 'agrees';
    return { ...mine, verdict, match: row.match, key: row.key, observed, start, end };
  });
}

const period = (p: Period) => `${formatThird(p[0])}..${formatThird(p[1])}`;
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** The check as lines: the differences first, then what agrees, then what the table cannot say. */
export function bloomCheckText(rows: readonly BloomCheck[], table: ObservedTable, opt: { latitude?: number; tolerance?: number } = {}): string {
  const band = table.bands[bandIndex(table, opt.latitude ?? REFERENCE_LATITUDE)]!, tolerance = opt.tolerance ?? 1;
  const line = (r: BloomCheck) => {
    const o = r.observed!;
    const how = r.match === 'cultivar' ? ` [as its species ${r.key}]` : r.match === 'genus' ? ' [the whole genus]' : '';
    const where = o.fallback ? `, from band ${o.from_band[0]}-${o.from_band[1]}` : '';
    return `  ${r.id}: record ${r.record!.map(period).join(' + ')}${r.certainty === 'unmarked' ? '' : ` (${r.certainty})`}, seen ${period(o.period)} (${formatDay(o.p10)} to ${formatDay(o.p90)}, median ${formatDay(o.p50)}, ${o.records} records${where}); start ${signed(r.start!)}, end ${signed(r.end!)}${how}`;
  };
  const out = [`Bloom periods of the plant library against the days plants were seen in flower at ${band[0]}-${band[1]}°N (10th to 90th percentile; tolerance ${tolerance} third${tolerance === 1 ? '' : 's'}).`,
    'These are days of reports, not of opening: a real season starts a little before the first figure. Wild and naturalised plants, not cultivars.'];
  const part = (title: string, list: BloomCheck[], f: (r: BloomCheck) => string) => { if (list.length) out.push(`${title} (${list.length}):`, ...list.map(f)); };
  part('Differs', rows.filter((r) => r.verdict === 'differs'), line);
  part('Agrees', rows.filter((r) => r.verdict === 'agrees'), line);
  part('Only records from another band, nothing concluded', rows.filter((r) => r.verdict === 'other-band'), line);
  part('Not covered by the observations', rows.filter((r) => r.verdict === 'not-covered'), (r) => `  ${r.id}: record ${r.record!.map(period).join(' + ')}`);
  part('No bloom in the record', rows.filter((r) => r.verdict === 'no-bloom'), (r) => `  ${r.id}`);
  return out.join('\n');
}

/** The 10th, 50th and 90th percentile day of a count per day of the year (index 1 to 366), or undefined with nothing
 *  counted. A season over the new year (snowdrop in December and February) is cut where the year is quietest: the 30
 *  days with the fewest records, 1 January when nothing is quieter, and counted from there. */
export function dayPercentiles(perDay: ArrayLike<number>): { n: number; p10: number; p50: number; p90: number } | undefined {
  const count = (d: number) => perDay[d] ?? 0;
  let n = 0;
  for (let d = 1; d <= 366; d++) n += count(d);
  if (!n) return undefined;
  const quiet = (cut: number) => { let s = 0; for (let k = 0; k < 30; k++) s += count(((cut - 1 + k) % 366) + 1); return s; };
  let cut = 1, least = quiet(1);
  for (let c = 2; c <= 366; c++) { const q = quiet(c); if (q < least) { least = q; cut = c; } }
  const at = (share: number) => {
    const want = Math.max(1, Math.ceil(share * n));
    let run = 0;
    for (let k = 0; k < 366; k++) { const d = ((cut - 1 + k) % 366) + 1; run += count(d); if (run >= want) return Math.min(d, 365); }
    return 365;
  };
  return { n, p10: at(0.1), p50: at(0.5), p90: at(0.9) };
}

export interface ObservedIssue { path: string; message: string }

/** Everything wrong with a table: its head, the order of the bands, and every cell. Empty: the table is sound. */
export function checkObservedTable(raw: unknown): ObservedIssue[] {
  const issues: ObservedIssue[] = [], err = (path: string, message: string) => { issues.push({ path, message }); };
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (!isObj(raw)) return [{ path: '', message: 'must be a mapping' }];
  if (raw.format !== OBSERVED_FORMAT) err('format', `must be ${OBSERVED_FORMAT}`);
  if (typeof raw.made !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.made)) err('made', 'must be a date, 2026-12-30');
  if (!text(raw.tool)) err('tool', 'must name the tool and its version');
  if (!Array.isArray(raw.sources) || !raw.sources.length) err('sources', 'at least one source is required');
  else raw.sources.forEach((s: unknown, i: number) => {
    for (const k of ['id', 'name', 'url', 'licence', 'licence_url', 'citation', 'accessed', 'used_for']) if (!isObj(s) || !text(s[k])) err(`sources[${i}].${k}`, 'is required');
  });
  const bands = Array.isArray(raw.bands) ? raw.bands : [];
  if (!bands.length) err('bands', 'at least one latitude band is required');
  bands.forEach((b: unknown, i: number) => {
    if (!Array.isArray(b) || b.length !== 2 || !b.every((x) => typeof x === 'number' && Number.isFinite(x)) || b[0] >= b[1]) return err(`bands[${i}]`, 'must be [from, to] with from below to');
    if (i && Array.isArray(bands[i - 1]) && bands[i - 1][1] !== b[0]) err(`bands[${i}]`, 'must start where the band before ends');
  });
  const min = raw.min_records;
  if (typeof min !== 'number' || !Number.isInteger(min) || min < 1) err('min_records', 'must be a whole number, 1 or more');
  if (!Array.isArray(raw.notes) || !raw.notes.every(text)) err('notes', 'must be a list of sentences');
  if (!Array.isArray(raw.not_covered) || !raw.not_covered.every(text)) err('not_covered', 'must be a list of keys');
  if (!isObj(raw.species)) { err('species', 'must be a mapping'); return issues; }
  const day = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365;
  for (const [key, s] of Object.entries(raw.species)) {
    const at = `species.${key}`;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key)) err(at, 'the key must be lower case with hyphens');
    if (!isObj(s)) { err(at, 'must be a mapping'); continue; }
    if (!text(s.name)) err(`${at}.name`, 'is required');
    else if (s.rank === 'species' && observedKey(s.name as string) !== key) err(`${at}.name`, 'does not give this key');
    if (s.sv !== undefined && !text(s.sv)) err(`${at}.sv`, 'must be a name');
    if (typeof s.gbif !== 'number' || !Number.isInteger(s.gbif) || s.gbif < 1) err(`${at}.gbif`, 'must be a GBIF taxon key');
    if (s.rank !== 'species' && s.rank !== 'genus') err(`${at}.rank`, 'must be species or genus');
    let any = false;
    for (const stage of OBSERVED_STAGES) {
      const cells = s[stage];
      if (cells === undefined && stage === 'fruiting') continue;
      if (!Array.isArray(cells) || cells.length !== bands.length) { err(`${at}.${stage}`, 'must hold one cell for each band'); continue; }
      cells.forEach((c: unknown, i: number) => {
        if (c === null) return;
        const p = `${at}.${stage}[${i}]`;
        if (!Array.isArray(c) || c.length !== 4 || !Number.isInteger(c[0]) || !c.slice(1).every(day)) return err(p, 'must be [records, p10, p50, p90] with days 1 to 365');
        any = true;
        if (typeof min === 'number' && c[0] < min) err(p, `has fewer records than the minimum of ${min}`);
        // in order, also over the new year: going forward from p10, the median comes before p90
        const fwd = (a: number, b: number) => ((b - a) % 365 + 365) % 365;
        if (fwd(c[1], c[2]) > fwd(c[1], c[3])) err(p, 'the percentiles are not in order');
      });
    }
    if (!any) err(at, 'has no cell at all: it belongs in not_covered');
    if (Array.isArray(raw.not_covered) && raw.not_covered.includes(key)) err(at, 'is also listed as not covered');
  }
  return issues;
}
