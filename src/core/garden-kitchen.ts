// The kitchen garden (#1017): for a house, the plant library and a year, what is sown, planted out and harvested in each bed and
// when, what the bed held in earlier years, and what that says of crop rotation; and, for no house at all, what can be sown on a
// day. Pure and read only; nothing of it is stored.
//
// A vegetable bed is a drawn bed (`type: bed`) with a crop in it: a vegetable, herb, fruit or berry of the library that has
// `cultivation`. A crop that is sown every year (`cultivation.yearly`) says which year with `planted`, and the rows of earlier
// years stay in the bed's list: they are its history. Without `planted` it is taken as sown there every year, and says nothing
// of rotation. What stands for years (rhubarb, strawberries, berry bushes) is in every year from its planting, outside rotation.
//
// Dates are the record's thirds of a month for growing zone 3 and are NOT moved to the garden's zone: no official figure exists
// (docs/garden-research.md B1). The rotation is the four-bed one of Riksförbundet Svensk Trädgård (section C).
import { cropHow, cropSteps, frostCaution, type CropTask } from './garden-crops.ts';
import { plantedThings, type PlantedThing } from './garden-planted.ts';
import { findPlant, plantCertainty, REFERENCE_ZONE, ROTATION_GROUPS, type FrostTolerance, type Plant, type RotationGroup } from './garden-plants.ts';
import { addDays, periodWindow, type Window } from './garden-tasks.ts';
import type { House } from './spec.ts';

/** A group comes back to the same bed in the fourth year after. */
export const ROTATION_YEARS = 4;
export const GROUP_WORDS: Record<RotationGroup, string> = {
  legume: 'peas and beans', hungry: 'hungry crops (cabbages, squash, leek, garlic)', root: 'roots, lettuce, onion and herbs', potato: 'potatoes',
};

export interface KitchenStep {
  task: CropTask;
  /** Days, both included; more than one: any of them will do. */
  windows: Window[];
  /** The other way to begin (sow outdoors in place of indoors and planting out). */
  instead: CropTask | null;
  how: string | null;
  /** The days to sow again, for a crop sown a little at a time; the window's first day is the first sowing. */
  again: string[];
  frost: string | null;
  guessed: boolean;
}
export interface KitchenCrop {
  plant: string;
  names: { sv: string; en: string; scientific: string };
  cultivars: string[];
  count: number | null;
  /** As written in the house file; null: not said. */
  planted: string | null;
  yearly: boolean;
  steps: KitchenStep[];
  frost: FrostTolerance | null;
  spacing: number | null; row_spacing: number | null; depth: number | null;
  soil_temp: number | null; days_to_harvest: number | null;
  rotation: RotationGroup | null;
  note: string | null;
  /** The guessed fields of `cultivation`. */
  guessed: string[];
}
export interface RotationWarning { group: RotationGroup; plants: string[]; earlier: { year: number; plants: string[] }[]; /** The first year it fits again. */ from_year: number; guessed: boolean; text: string }
export interface BedRotation {
  /** What grew in the bed in earlier years, the latest first. */
  history: { year: number; plants: string[]; groups: RotationGroup[] }[];
  /** This year's groups. */
  groups: RotationGroup[];
  warnings: RotationWarning[];
  /** The group that fits next; `year`: this year when no group is in the bed yet, else the first free one. null: no year is known. */
  next: { year: number; group: RotationGroup; fits: boolean; text: string } | null;
  /** Yearly crops that do not say their year. */
  undated: string[];
}
export interface KitchenBed { bed: string; name: string; crops: KitchenCrop[]; rotation: BedRotation; unknown: string[] }
export interface KitchenPlan {
  year: number;
  reference_zone: number;
  zone: number | null;
  cautions: string[];
  beds: KitchenBed[];
}

const CROP_TYPES = ['vegetable', 'herb', 'fruit', 'berry'];
export const isCrop = (p: Plant): boolean => !!p.cultivation && (!!p.cultivation.yearly || CROP_TYPES.includes(p.type));
const nameOf = (p: Plant) => ({ sv: p.names.sv, en: p.names.en, scientific: p.names.scientific });
const uniq = <T>(l: T[]): T[] => [...new Set(l)];
const words = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const plural = (g: RotationGroup) => GROUP_WORDS[g][0]!.toUpperCase() + GROUP_WORDS[g].slice(1);

/** The days to sow again inside a window, after its first day. */
export function sowAgain(w: Window, weeks: number | undefined): string[] {
  const out: string[] = [];
  if (weeks) for (let d = addDays(w.from, weeks * 7); d <= w.to; d = addDays(d, weeks * 7)) out.push(d);
  return out;
}

/** A crop's steps sown or planted in `year`; its harvest may be in the next. */
function stepsOf(plant: Plant, year: number): (KitchenStep & { later: boolean })[] {
  return cropSteps(plant).map((s) => {
    const windows = s.periods.map((p) => periodWindow(p, year + (s.later ? 1 : 0)));
    return { task: s.task, windows, instead: s.instead ?? null, how: cropHow(plant, s.task), again: s.task === 'sow-outdoors' ? windows.flatMap((w) => sowAgain(w, plant.cultivation!.sow_every_weeks)) : [],
      frost: frostCaution(plant, s.task), guessed: plantCertainty(plant, `cultivation.${s.task.replaceAll('-', '_')}`) === 'guessed', later: s.later };
  });
}

interface Row { x: PlantedThing; plant: Plant; year: number | null; /** The growing season it takes up: the year after for garlic. */ season: number | null }

function cropOf(rows: Row[], year: number): KitchenCrop {
  const { plant, x } = rows[0]!, c = plant.cultivation!, sown = rows[0]!.year;
  let steps = stepsOf(plant, year);
  if (!c.yearly) {
    // it stands there: planted in its own year, picked in the years after
    steps = steps.filter((s) => (s.task === 'harvest' ? sown === null || sown < year : sown === year));
  } else if (sown === null) steps = steps.map((s) => (s.later ? stepsOf(plant, year - 1).find((y) => y.task === s.task && y.later)! : s));
  else if (sown < year) steps = stepsOf(plant, sown).filter((s) => s.later);
  return {
    plant: plant.id, names: nameOf(plant), cultivars: uniq(rows.flatMap((r) => (r.x.cultivar ? [r.x.cultivar] : []))),
    count: rows.some((r) => r.x.count === null) ? null : rows.reduce((n, r) => n + r.x.count!, 0), planted: x.planted, yearly: !!c.yearly,
    steps: steps.map(({ later: _, ...s }) => s), frost: c.frost ?? null, spacing: c.spacing ?? null, row_spacing: c.row_spacing ?? null, depth: c.depth ?? null,
    soil_temp: c.soil_temp ?? null, days_to_harvest: c.days_to_harvest ?? null, rotation: c.rotation ?? null, note: c.note ?? null,
    guessed: Object.keys(c).filter((k) => plantCertainty(plant, `cultivation.${k}`) === 'guessed'),
  };
}

function rotationOf(rows: Row[], year: number): BedRotation {
  // a later year's plan says nothing here, but garlic set this autumn is in the ground for the next season
  const yearly = rows.filter((r) => r.plant.cultivation!.yearly && (r.year === null || r.year <= year)), at = (y: number) => yearly.filter((r) => r.season === y);
  const groupsOf = (l: Row[]) => ROTATION_GROUPS.filter((g) => l.some((r) => r.plant.cultivation!.rotation === g)), names = (l: Row[]) => uniq(l.map((r) => r.plant.names.en));
  const history = uniq(yearly.flatMap((r) => (r.season !== null && r.season < year ? [r.season] : []))).sort((a, b) => b - a).map((y) => ({ year: y, plants: names(at(y)), groups: groupsOf(at(y)) }));
  const groups = groupsOf(at(year)), coming = groupsOf(at(year + 1));
  const warn = (year: number, group: RotationGroup): RotationWarning[] => {
    const of = (y: number) => at(y).filter((r) => r.plant.cultivation!.rotation === group);
    const earlier = [year - 1, year - 2, year - 3].flatMap((y) => (of(y).length ? [{ year: y, plants: names(of(y)) }] : []));
    if (!earlier.length) return [];
    const plants = names(of(year)), from_year = earlier[0]!.year + ROTATION_YEARS;
    // sure only when somebody has said so of a crop on both sides
    const sure = (l: Row[]) => l.some((r) => plantCertainty(r.plant, 'cultivation.rotation') !== 'guessed');
    const guessed = !sure(of(year)) || !earlier.some((e) => sure(of(e.year)));
    return [{ group, plants, earlier, from_year, guessed, text: `${words(plants)}: the same group was here in ${words(earlier.map((e) => `${e.year} (${words(e.plants)})`))}. ${plural(group)} should come back to a bed after ${ROTATION_YEARS} years, here in ${from_year}.` }];
  };
  const warnings = [...groups.flatMap((g) => warn(year, g)), ...coming.flatMap((g) => warn(year + 1, g))];
  // the group after the latest one, unless it was here too lately; when all were, the one that has been away the longest
  let next: BedRotation['next'] = null;
  const known = [...(coming.length ? [{ year: year + 1, groups: coming }] : []), ...(groups.length ? [{ year, groups }] : []), ...history.filter((h) => h.groups.length)], latest = known[0];
  if (latest) {
    const to = Math.max(year, latest.year + 1), seen = (g: RotationGroup) => known.find((h) => h.groups.includes(g))?.year ?? -Infinity;
    const start = Math.max(...latest.groups.map((g) => ROTATION_GROUPS.indexOf(g)));
    // several groups in one year: go on from the last of them, legumes and potatoes together being the turn of the round
    const from = latest.groups.includes('legume') && latest.groups.includes('potato') && !latest.groups.includes('root') ? ROTATION_GROUPS.indexOf(latest.groups.includes('hungry') ? 'hungry' : 'legume') : start;
    const order = ROTATION_GROUPS.map((_, i) => ROTATION_GROUPS[(from + 1 + i) % ROTATION_GROUPS.length]!);
    const free = order.find((g) => to - seen(g) >= ROTATION_YEARS), group = free ?? [...order].sort((a, b) => seen(a) - seen(b))[0]!;
    next = { year: to, group, fits: !!free, text: free ? `${plural(group)} fit here in ${to}: next in the round after ${words(latest.groups.map((g) => GROUP_WORDS[g]))} in ${latest.year}.`
      : `Every group has been here in the last ${ROTATION_YEARS - 1} years. ${plural(group)} have been away the longest, since ${seen(group)}.` };
  }
  return { history, groups, warnings, next, undated: names(yearly.filter((r) => r.year === null)) };
}

const zoneCaution = (zone: number | null) => `Dates are for growing zone ${REFERENCE_ZONE} in an ordinary year, and many rest on hobby calendars: let the soil, the weather and the seed packet decide.${
  zone !== null && zone !== REFERENCE_ZONE ? ` This garden is in zone ${zone}, and the dates are not moved for that: expect ${zone > REFERENCE_ZONE ? 'a later spring and an earlier autumn' : 'an earlier spring and a later autumn'}.` : ''}`;

/** The year's plan of every vegetable bed, in the file's order. */
export function kitchenPlan(house: House, plants: readonly Plant[], year: number, o: { bed?: string; things?: PlantedThing[] } = {}): KitchenPlan {
  const things = (o.things ?? plantedThings(house)).filter((x) => x.bed !== null && x.plant !== null), zone = house.site.climate?.zone ?? null;
  const beds: KitchenBed[] = [];
  for (const f of house.site.features ?? []) {
    if (f.type !== 'bed' || (o.bed !== undefined && f.uid !== o.bed)) continue;
    const mine = things.filter((x) => x.bed === f.uid);
    const rows = mine.flatMap((x): Row[] => {
      const plant = findPlant(plants, x.plant);
      if (!plant || !isCrop(plant)) return [];
      const y = x.planted === null ? null : Number(x.planted.slice(0, 4));
      return [{ x, plant, year: y, season: y === null ? null : y + (plant.cultivation!.yearly && cropSteps(plant).some((s) => s.later) ? 1 : 0) }];
    });
    if (!rows.length) continue;
    const now = rows.filter((r) => r.year === null || (r.plant.cultivation!.yearly ? r.year === year || r.season === year : r.year <= year));
    const groups = new Map<string, Row[]>();
    for (const r of now) { const key = JSON.stringify([r.plant.id, r.x.planted]); groups.set(key, [...(groups.get(key) ?? []), r]); }
    beds.push({ bed: f.uid, name: f.name, crops: [...groups.values()].map((g) => cropOf(g, year)), rotation: rotationOf(rows, year), unknown: uniq(mine.flatMap((x) => (findPlant(plants, x.plant) ? [] : [x.plant!]))) });
  }
  return { year, reference_zone: REFERENCE_ZONE, zone, cautions: [zoneCaution(zone)], beds };
}

// ---- what can be sown now -----------------------------------------------------------------------------------------------

export interface SowRow { plant: string; names: { sv: string; en: string; scientific: string }; task: CropTask; from: string; to: string; how: string | null; again_weeks: number | null; frost: string | null; guessed: boolean }
export interface SowList { date: string; reference_zone: number; cautions: string[]; now: SowRow[]; /** What can be begun next, when its time has not come. */ next: SowRow[] }

/** What of the whole library can be sown or planted out on a day, what ends first at the top; and what comes next. */
export function sowNow(plants: readonly Plant[], date: string): SowList {
  const year = Number(date.slice(0, 4));
  const all = plants.filter(isCrop).flatMap((p) => [year, year + 1].flatMap((y) => stepsOf(p, y)).filter((s) => s.task !== 'harvest').flatMap((s) => s.windows.map((w): SowRow => ({
    plant: p.id, names: nameOf(p), task: s.task, from: w.from, to: w.to, how: s.how, again_weeks: s.task === 'sow-outdoors' ? p.cultivation!.sow_every_weeks ?? null : null, frost: s.frost, guessed: s.guessed,
  }))));
  const order = (a: SowRow, b: SowRow) => (a.to < b.to ? -1 : a.to > b.to ? 1 : a.names.en < b.names.en ? -1 : 1);
  const coming = all.filter((r) => r.from > date), first = coming.map((r) => r.from).sort()[0];
  return { date, reference_zone: REFERENCE_ZONE, cautions: [zoneCaution(null)], now: all.filter((r) => r.from <= date && r.to >= date).sort(order), next: coming.filter((r) => r.from === first).sort(order) };
}
