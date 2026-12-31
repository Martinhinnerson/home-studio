// The garden's year (#1014): what every named plant of a house offers in each third of a month, bed by bed and for the
// whole garden, the stretches when nothing does and the peaks when nearly everything does. Pure and read only: made from the house and the plant library each
// time, never stored (docs/garden-plan.md).
//
// A row is one plant in one bed (several bushes of the same plant are one row); what stands in no drawn bed is the group
// "elsewhere in the garden". A plant the library does not know keeps its row, with nothing on it. A thing that is part of
// a planned part of the house, or whose `planted` is after `today`, counts like the others and is flagged.
//
// NO ZONE SHIFT YET: every period is the library's, written for zone 3 (REFERENCE_ZONE). `reference` says so, and whether
// the plot's own zone (site.climate) is another; the shift comes with #1015/#1022.
import type { House } from './spec.ts';
import { plantedThings, type PlantedKind, type PlantedThing } from './garden-planted.ts';
import { findPlant, inPeriod, MONTHS, plantCertainty, REFERENCE_ZONE, THIRDS, type Colour, type Period, type Plant, type PlantNames, type PlantType, type Third } from './garden-plants.ts';

/** The lanes of the chart: `foliage` is the leaves' own periods, `autumn` the autumn colour. */
export const CHART_KINDS = ['bloom', 'foliage', 'autumn', 'berries', 'winter'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** Where a gap in flowering is looked for: April to September. Earlier and later flowers count, but their lack is no gap. */
export const BLOOM_SEASON: Period = [10, 27];
/** Where a gap in everything (flowers, leaves, berries) is looked for: April to October. */
export const INTEREST_SEASON: Period = [10, 30];
/** Winter is one question: is there anything at all to look at from November to February? March belongs to no question:
 *  its flowers are bloom, not winter interest, and early spring is a bonus whose lack is no gap (the owner's lead, #1014). */
export const WINTER: Period = [31, 6];
/** A gap shorter than this many thirds (about three weeks) is not reported. */
export const MIN_GAP = 2;

// Peaks: everything at its prime at once. General rules of thumb, the same for every garden:
/** Fewer plants than this in bloom together is no peak: two flowering side by side is a pair, not "everything at once".
 *  So a bed with fewer than three flowering plants has none, and one with three has one only when all three meet. */
export const PEAK_PLANTS = 3;
/** The share of the flowering plants in bloom in the same third that makes a peak: clearly more than half. */
export const PEAK_SHARE = 0.6;
/** Together for longer than this (three months, half the season) is steady flowering, not a peak. */
export const PEAK_LONGEST = 9;
/** A bed that has something in bloom for more than this share of the season (April to September) flowers long enough:
 *  its plants meeting at some point is then no fault, and it gets no `together` peak. */
export const PEAK_SEASON_SHARE = 0.5;
/** Nearly all plants doing all their flowering inside a short span (two months, a third of the season) is a peak too, also
 *  when they follow each other in it and also when a long-flowering plant fills the rest. With three or four plants
 *  "nearly all" is all of them; with five it is four. */
export const SPAN_SHARE = 0.8;
export const SPAN_THIRDS = 6;

export interface CalendarThing {
  uid: string; src: string; kind: PlantedKind; name: string;
  cultivar: string | null; planted: string | null; count: number | null;
  /** In a planned part of the house (a part with `built: false`): not in the garden yet. */
  planned: boolean;
  /** Its `planted` is after `today`. */
  future: boolean;
}

export interface CalendarLane {
  /** 36 thirds, [0] early January. */
  at: boolean[];
  periods: Period[];
  colours: Colour[];
  /** Winter: what there is to look at, in the record's words. */
  what?: string;
  /** The record marks this as guessed. */
  guessed: boolean;
}

export interface CalendarRow {
  /** The plant's id as the house file has it. */
  plant: string;
  /** In the plant library. */
  known: boolean;
  names: PlantNames | null;
  type: PlantType | null;
  /** How many, summed over its things; null when one of them does not say. */
  count: number | null;
  cultivars: string[];
  things: CalendarThing[];
  /** None of it grows yet: every thing is planned or to be planted later. */
  planned: boolean;
  /** Only the kinds the plant has; none for an unknown plant. */
  lanes: Partial<Record<ChartKind, CalendarLane>>;
}

export interface CalendarSummary {
  /** Rows with a known plant that has something to look at in some part of the year. */
  plants: number;
  /** How many plants are in bloom in each third. */
  bloom: number[];
  /** How many plants offer anything at all in each third. */
  interest: number[];
}

export type GapKind = 'bloom' | 'interest' | 'winter';
export interface CalendarGap {
  /** A drawn bed's uid; null: the whole garden. */
  bed: string | null;
  /** The bed's name; "The whole garden". */
  name: string;
  kind: GapKind;
  from: Third; to: Third;
  /** How many thirds it lasts. */
  thirds: number;
  /** A plain sentence in English. */
  text: string;
}

/** `together`: many in bloom in the same third, and a bloom gap elsewhere; `span`: nearly all flower only in a short span. */
export type PeakKind = 'together' | 'span';
export interface CalendarPeak {
  /** A drawn bed's uid; null: the whole garden. */
  bed: string | null;
  name: string;
  kind: PeakKind;
  from: Third; to: Third;
  thirds: number;
  /** The plants that make the peak: those in bloom in its fullest third, or those that flower only in the span. */
  plants: string[];
  /** How many plants of the bed (or garden) flower at all. */
  of: number;
  /** The longest stretch of the season with nothing in bloom; null: there is none (only for `span`). */
  gap: { from: Third; to: Third } | null;
  /** Plain sentences in English. */
  text: string;
}

export interface CalendarBed {
  /** The drawn bed's uid; null: what stands in no bed. */
  bed: string | null;
  name: string;
  rows: CalendarRow[];
  summary: CalendarSummary;
  /** Never for "elsewhere in the garden": that is no composition anybody planned. */
  gaps: CalendarGap[];
  /** At most one, the fullest; never for "elsewhere in the garden". */
  peaks: CalendarPeak[];
}

export interface CalendarReference {
  /** The zone every period is written for. */
  zone: number;
  /** The plot's own zone (site.climate.zone); null: not said. */
  site_zone: number | null;
  /** The plot is in another zone than the periods are for. */
  differs: boolean;
  /** A plain sentence in English. */
  note: string;
}

export interface GardenCalendar {
  reference: CalendarReference;
  /** The beds with a named plant in the file's order, then what stands in no bed. */
  beds: CalendarBed[];
  garden: CalendarSummary;
  /** The whole garden's gaps. */
  gaps: CalendarGap[];
  /** The whole garden's peak, when it has one. */
  peaks: CalendarPeak[];
  /** Plant ids the library has no record of, sorted. */
  unknown: string[];
  /** Planted things in the house, and how many of them do not say which plant they are. */
  planted: number;
  unnamed: number;
}

export const ELSEWHERE = 'elsewhere in the garden';
export const WHOLE_GARDEN = 'The whole garden';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PARTS = ['early', 'mid', 'late'];
/** 18 as "late June". */
export function thirdName(t: Third): string { return `${PARTS[(t - 1) % 3]} ${MONTH_NAMES[Math.floor((t - 1) / 3)]}`; }

/** The reference zone, and whether the plot's is another. */
export function calendarReference(house: Pick<House, 'site'>): CalendarReference {
  const site_zone = house.site.climate?.zone ?? null, differs = site_zone !== null && site_zone !== REFERENCE_ZONE;
  const note = `Periods are for growing zone ${REFERENCE_ZONE} (the reference zone of the plant library).`
    + (differs ? ` This plot is in zone ${site_zone}: ${site_zone! > REFERENCE_ZONE ? 'spring comes later and autumn earlier' : 'spring comes earlier and autumn later'} than shown; the dates are not shifted yet.`
      : site_zone === null ? ' The plot has no zone set, and no dates are shifted.' : '');
  return { zone: REFERENCE_ZONE, site_zone, differs, note };
}

const across = (periods: Period[]): boolean[] => Array.from({ length: THIRDS }, (_, i) => periods.some((p) => inPeriod(i + 1, p)));

/** What a plant's record puts on the chart. */
export function plantLanes(plant: Plant): Partial<Record<ChartKind, CalendarLane>> {
  const out: Partial<Record<ChartKind, CalendarLane>> = {};
  const lane = (kind: ChartKind, path: string, periods: Period[] | undefined, colours: Colour[] | undefined, what?: string) => {
    if (periods?.length) out[kind] = { at: across(periods), periods, colours: colours ?? [], ...(what ? { what } : {}), guessed: plantCertainty(plant, path) === 'guessed' };
  };
  lane('bloom', 'bloom.periods', plant.bloom?.periods, plant.bloom?.colours);
  lane('foliage', 'foliage.periods', plant.foliage?.periods, plant.foliage?.colours);
  lane('autumn', 'foliage.autumn', plant.foliage?.autumn?.periods, plant.foliage?.autumn?.colours);
  lane('berries', 'berries.periods', plant.berries?.periods, plant.berries?.colours);
  lane('winter', 'winter.periods', plant.winter?.periods, undefined, plant.winter?.what);
  return out;
}

/** YYYY, YYYY-MM or YYYY-MM-DD after `today` (YYYY-MM-DD): a year or a month counts from its first day. */
function isFuture(planted: string | null, today: string | undefined): boolean {
  if (!planted || !today) return false;
  const full = planted.length === 4 ? `${planted}-01-01` : planted.length === 7 ? `${planted}-01` : planted;
  return full > today;
}

function summaryOf(rows: CalendarRow[]): CalendarSummary {
  // a crop with nothing to look at is not counted: a vegetable bed has no gaps and no peak (#1017)
  const known = rows.filter((r) => r.known && Object.keys(r.lanes).length), count = (has: (r: CalendarRow, i: number) => boolean) => Array.from({ length: THIRDS }, (_, i) => known.filter((r) => has(r, i)).length);
  return { plants: known.length, bloom: count((r, i) => !!r.lanes.bloom?.at[i]), interest: count((r, i) => CHART_KINDS.some((k) => r.lanes[k]?.at[i])) };
}

/** The runs of thirds inside `season` where `counts` is zero, at least `min` long. */
export function emptyRuns(counts: number[], season: Period, min = MIN_GAP): Period[] {
  const out: Period[] = [];
  let from = 0;
  for (let t = season[0]; t <= season[1] + 1; t++) {
    const empty = t <= season[1] && counts[t - 1] === 0;
    if (empty && !from) from = t;
    if (!empty && from) { if (t - from >= min) out.push([from, t - 1]); from = 0; }
  }
  return out;
}

function gapsOf(bed: string | null, name: string, s: CalendarSummary): CalendarGap[] {
  if (!s.plants) return [];      // nothing is known of what grows here: that is said elsewhere, not as a gap
  const out: CalendarGap[] = [];
  const span = ([from, to]: Period) => (from === to ? `in ${thirdName(from)}` : `from ${thirdName(from)} to ${thirdName(to)}`);
  const bare = emptyRuns(s.interest, INTEREST_SEASON);
  // no bloom inside a stretch with nothing at all is said once, by that stretch
  for (const p of emptyRuns(s.bloom, BLOOM_SEASON)) if (!bare.some((b) => b[0] <= p[0] && p[1] <= b[1])) out.push({ bed, name, kind: 'bloom', from: p[0], to: p[1], thirds: p[1] - p[0] + 1, text: `${name}: nothing in bloom ${span(p)}` });
  for (const p of bare) out.push({ bed, name, kind: 'interest', from: p[0], to: p[1], thirds: p[1] - p[0] + 1, text: `${name}: nothing in bloom and nothing else to look at ${span(p)}` });
  const winter = Array.from({ length: THIRDS }, (_, i) => i + 1).filter((t) => inPeriod(t, WINTER));
  if (winter.every((t) => s.interest[t - 1] === 0)) out.push({ bed, name, kind: 'winter', from: WINTER[0], to: WINTER[1], thirds: winter.length, text: `${name}: nothing to look at in winter, from November to February` });
  return out;
}

/** The part of the season a stretch without bloom is about: where its middle lies, April to September. */
export const SEASON_PARTS = ['spring', 'late spring', 'early summer', 'high summer', 'late summer', 'early autumn'] as const;
export type SeasonPart = (typeof SEASON_PARTS)[number];
export const seasonPart = (gap: { from: Third; to: Third }): SeasonPart => SEASON_PARTS[Math.floor((Math.floor((gap.from + gap.to) / 2) - BLOOM_SEASON[0]) / 3)]!;

/** The peak of a bed or the garden, if it has one. Looked for from January to December: a run over the new year is cut. */
function peaksOf(bed: string | null, name: string, rows: CalendarRow[]): CalendarPeak[] {
  const flowering = rows.filter((r) => r.lanes.bloom), of = flowering.length;
  if (of < PEAK_PLANTS) return [];
  const inBloom = Array.from({ length: THIRDS }, (_, i) => flowering.filter((r) => r.lanes.bloom!.at[i]));
  // the longest gap; of two as long the later one, which is harder to fill by chance
  const gap = emptyRuns(inBloom.map((l) => l.length), BLOOM_SEASON).reduce<Period | null>((a, b) => (a && a[1] - a[0] > b[1] - b[0] ? a : b), null);
  let best: { kind: PeakKind; from: Third; to: Third; plants: CalendarRow[] } | null = null;
  const [s0, s1] = BLOOM_SEASON, covered = inBloom.slice(s0 - 1, s1).filter((l) => l.length).length;
  if (gap && covered <= (s1 - s0 + 1) * PEAK_SEASON_SHARE) {
    const full = inBloom.map((l) => (l.length >= PEAK_PLANTS && l.length / of >= PEAK_SHARE ? 0 : 1));
    for (const [from, to] of emptyRuns(full, [1, THIRDS], 1)) {
      const plants = inBloom.slice(from - 1, to).reduce((a, b) => (b.length > a.length ? b : a));
      if (to - from < PEAK_LONGEST && (!best || plants.length > best.plants.length)) best = { kind: 'together', from, to, plants };
    }
  }
  if (!best) for (let s = 1; s + SPAN_THIRDS - 1 <= THIRDS; s++) {
    const inside = (i: number) => i + 1 >= s && i + 1 < s + SPAN_THIRDS;
    const plants = flowering.filter((r) => r.lanes.bloom!.at.every((on, i) => !on || inside(i)));
    if (plants.length < PEAK_PLANTS || plants.length / of < SPAN_SHARE || (best && plants.length <= best.plants.length)) continue;
    const ats = plants.map((r) => r.lanes.bloom!.at);
    best = { kind: 'span', from: Math.min(...ats.map((a) => a.indexOf(true))) + 1, to: Math.max(...ats.map((a) => a.lastIndexOf(true))) + 1, plants };
  }
  if (!best) return [];
  const { kind, from, to, plants } = best, n = plants.length, one = from === to;
  const who = n === of ? `all ${n} of its flowering plants` : `${n} of its ${of} flowering plants`;
  const when = kind === 'together' ? `bloom at the same time ${one ? `in ${thirdName(from)}` : `between ${thirdName(from)} and ${thirdName(to)}`}`
    : `do all their flowering ${one ? `in ${thirdName(from)}` : `from ${thirdName(from)} to ${thirdName(to)}`}`;
  const rest = gap ? `, and nothing flowers from ${thirdName(gap[0])} to ${thirdName(gap[1])}. Something for ${seasonPart({ from: gap[0], to: gap[1] })} would spread it out.`
    : '. Something that flowers earlier or later would spread it out.';
  return [{ bed, name, kind, from, to, thirds: to - from + 1, plants: plants.map((r) => r.plant), of, gap: gap && { from: gap[0], to: gap[1] }, text: `${name}: ${who} ${when}${rest}` }];
}

export interface CalendarOptions {
  /** YYYY-MM-DD: a `planted` after it is flagged as not planted yet. Left out: nothing is. */
  today?: string;
  /** Only this bed: a drawn bed's uid or name (any case). Unknown: no bed at all; see `bedMatch`. */
  bed?: string;
}

/** The bed a word names: its uid, else its name in any case; null when none or several do. */
export function bedMatch(cal: Pick<GardenCalendar, 'beds'>, word: string): CalendarBed | null {
  const byId = cal.beds.find((b) => b.bed === word);
  if (byId) return byId;
  const w = word.trim().toLowerCase(), named = cal.beds.filter((b) => b.name.toLowerCase() === w);
  return named.length === 1 ? named[0]! : null;
}

/** The garden's year from a house and the plant library. */
export function gardenCalendar(house: House, plants: readonly Plant[], opts: CalendarOptions = {}): GardenCalendar {
  const all = plantedThings(house), named = all.filter((x): x is PlantedThing & { plant: string } => !!x.plant);
  const plannedRefs = new Set((house.parts ?? []).filter((p) => p.built === false).flatMap((p) => p.refs));
  const isPlanned = (x: PlantedThing) => plannedRefs.has(x.uid) || plannedRefs.has(x.src) || plannedRefs.has(x.src.replace(/\.plants\[\d+\]$/, ''));
  const bedNames = new Map((house.site.features ?? []).filter((f) => f.type === 'bed').map((f) => [f.uid, f.name]));

  const groups = new Map<string | null, Map<string, CalendarRow>>();
  for (const id of bedNames.keys()) if (named.some((x) => x.bed === id)) groups.set(id, new Map());
  for (const x of named) {
    const bed = x.bed !== null && groups.has(x.bed) ? x.bed : null;
    if (!groups.has(bed)) groups.set(bed, new Map());
    const rows = groups.get(bed)!;
    let row = rows.get(x.plant);
    if (!row) {
      const plant = findPlant(plants, x.plant);
      row = { plant: x.plant, known: !!plant, names: plant?.names ?? null, type: plant?.type ?? null, count: 0, cultivars: [], things: [], planned: false, lanes: plant ? plantLanes(plant) : {} };
      rows.set(x.plant, row);
    }
    row.things.push({ uid: x.uid, src: x.src, kind: x.kind, name: x.name, cultivar: x.cultivar, planted: x.planted, count: x.count, planned: isPlanned(x), future: isFuture(x.planted, opts.today) });
    row.count = row.count === null || x.count === null ? null : row.count + x.count;
    if (x.cultivar && !row.cultivars.includes(x.cultivar)) row.cultivars.push(x.cultivar);
  }
  const elsewhere = groups.get(null);
  if (elsewhere) { groups.delete(null); groups.set(null, elsewhere); }      // last

  let beds = [...groups].map(([bed, map]): CalendarBed => {
    const rows = [...map.values()];
    for (const r of rows) r.planned = r.things.every((x) => x.planned || x.future);
    const name = bed === null ? ELSEWHERE : bedNames.get(bed) ?? bed, summary = summaryOf(rows);
    return { bed, name, rows, summary, gaps: bed === null ? [] : gapsOf(bed, name, summary), peaks: bed === null ? [] : peaksOf(bed, name, rows) };
  });
  const one = opts.bed === undefined ? undefined : bedMatch({ beds }, opts.bed);
  if (opts.bed !== undefined) beds = one ? [one] : [];
  const rows = beds.flatMap((b) => b.rows);
  // a plant in two beds is one plant of the garden
  const distinct = [...new Map(rows.map((r) => [r.plant, r])).values()], garden = summaryOf(distinct);
  return {
    reference: calendarReference(house), beds, garden,
    gaps: opts.bed === undefined ? gapsOf(null, WHOLE_GARDEN, garden) : [],
    peaks: opts.bed === undefined ? peaksOf(null, WHOLE_GARDEN, distinct) : [],
    unknown: [...new Set(rows.filter((r) => !r.known).map((r) => r.plant))].sort(),
    planted: all.length, unnamed: all.length - named.length,
  };
}

/** Every gap, bed by bed and then the garden's. */
export function calendarGaps(cal: GardenCalendar): CalendarGap[] { return [...cal.beds.flatMap((b) => b.gaps), ...cal.gaps]; }
/** Every peak, bed by bed and then the garden's. */
export function calendarPeaks(cal: GardenCalendar): CalendarPeak[] { return [...cal.beds.flatMap((b) => b.peaks), ...cal.peaks]; }

// ---- as text (the CLI's chart; also what a person can paste) ----

const MARK: Record<ChartKind, string> = { bloom: '*', berries: 'o', autumn: 'a', foliage: 'f', winter: 'w' };
/** Which mark a third shows when several kinds meet. */
const ORDER: ChartKind[] = ['bloom', 'berries', 'autumn', 'foliage', 'winter'];
export const STRIP_LEGEND = '* in bloom, o berries, a autumn colour, f leaves, w winter interest, . nothing';
/** The month letters over a strip: one per three thirds. */
export const STRIP_HEAD = MONTHS.map((m) => m[0]!.toUpperCase() + '  ').join('');

/** A row's year as 36 characters, one per third. */
export function rowStrip(row: Pick<CalendarRow, 'lanes'>): string {
  return Array.from({ length: THIRDS }, (_, i) => { const k = ORDER.find((kind) => row.lanes[kind]?.at[i]); return k ? MARK[k] : '.'; }).join('');
}
/** Counts as 36 characters: . for none, 1 to 9, + for more. */
export function countStrip(counts: number[]): string { return counts.map((n) => (n === 0 ? '.' : n > 9 ? '+' : String(n))).join(''); }

/** The chart as lines of text: one per plant with its strip, grouped by bed, with the counts and the gaps under each. */
export function calendarText(cal: GardenCalendar): string {
  if (!cal.beds.length) return [cal.planted ? `no planted thing says which plant it is (${cal.planted} planted): set plant on a tree, bush, hedge or planting, or plants on a bed` : 'nothing is planted in this garden', cal.reference.note].join('\n');
  const label = (r: CalendarRow) => (r.names ? `${r.names.en} (${r.plant})` : r.plant) + (r.cultivars.length ? ` "${r.cultivars.join('", "')}"` : '');
  const wide = Math.max(14, ...cal.beds.flatMap((b) => b.rows.map((r) => label(r).length))) + 2;
  const line = (name: string, strip: string, tail = '') => `  ${name.padEnd(wide)}${strip}${tail ? '  ' + tail : ''}`.trimEnd();
  const out: string[] = [line('', STRIP_HEAD)];
  const summary = (s: CalendarSummary) => [line('in bloom', countStrip(s.bloom)), line('any interest', countStrip(s.interest))];
  for (const b of cal.beds) {
    out.push(b.bed === null ? `${b.name}:` : `${b.name} (${b.bed}):`);
    for (const r of b.rows) {
      const notes = [r.count === null ? '' : `x${r.count}`, r.known ? '' : 'unknown plant: not in the library', r.planned ? 'not planted yet' : '',
        CHART_KINDS.some((k) => r.lanes[k]?.guessed) ? 'guessed periods' : ''].filter(Boolean).join(', ');
      out.push(line(label(r), r.known ? rowStrip(r) : '?'.repeat(THIRDS), notes));
    }
    out.push(...summary(b.summary), ...b.gaps.map((g) => `  gap: ${g.text}`), ...b.peaks.map((p) => `  peak: ${p.text}`));
  }
  out.push(`${WHOLE_GARDEN} (${cal.garden.plants} known plant${cal.garden.plants === 1 ? '' : 's'}):`, ...summary(cal.garden), ...cal.gaps.map((g) => `  gap: ${g.text}`), ...cal.peaks.map((p) => `  peak: ${p.text}`));
  if (cal.unknown.length) out.push(`not in the plant library (add library/plants/<id>.yaml, docs/garden-plants.md): ${cal.unknown.join(', ')}`);
  if (cal.unnamed) out.push(`${cal.unnamed} planted thing${cal.unnamed === 1 ? ' does' : 's do'} not say which plant ${cal.unnamed === 1 ? 'it is' : 'they are'} (garden list)`);
  out.push(STRIP_LEGEND, cal.reference.note);
  return out.join('\n');
}

/** The gaps and peaks as sentences, bed by bed, with the reference zone. */
export function gapsText(cal: GardenCalendar): string {
  const gaps = calendarGaps(cal), out: string[] = [];
  if (!cal.beds.length) out.push(cal.planted ? 'no planted thing says which plant it is, so nothing can be said of gaps' : 'nothing is planted in this garden');
  else if (!gaps.length) out.push(...calendarPeaks(cal).map((p) => p.text), cal.garden.plants ? 'no gaps where they are looked for: in flowering from April to September, in anything to look at from April to October, and in winter' : 'no plant of this garden is in the plant library, so nothing can be said of gaps');
  else out.push(...[...cal.beds, cal].flatMap((b) => [...b.gaps, ...b.peaks]).map((x) => x.text));
  if (cal.unknown.length) out.push(`not counted, as the plant library does not know them: ${cal.unknown.join(', ')}`);
  out.push(cal.reference.note);
  return out.join('\n');
}
