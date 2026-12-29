// The House tab's Foundation block (#379) without the DOM: which settings each type uses, their defaults, the step
// rows after an add, edit or removal, and the lines of the summary. The figures are geom/foundation.ts's own.
import type { Foundation, House } from '../core/spec.ts';
import { areaText, lenText, showLength, volText } from '../core/display-units.ts';
import { baseFootprint, CRAWL_DEFAULT, SILL_DEFAULT, SLAB_DEFAULT, SPACING_DEFAULT, WALL_DEFAULT, type FoundationReport, type FoundationType } from '../geom/foundation.ts';
import { msg, t } from './i18n.ts';

export type LengthKey = 'level' | 'sill' | 'slab' | 'wall' | 'spacing' | 'crawl';
export type Step = { at: number; level: number };

export const TYPE_NAMES: Record<FoundationType, string> = { slab: msg('Slab'), stepped: msg('Stepped'), walkout: msg('Walk-out'), piers: msg('Piers'), raised: msg('Raised') };
export const TYPE_LINES: Record<FoundationType, string> = {
  slab: msg('A flat concrete slab, with a wall round the edge where the ground is lower.'),
  stepped: msg('The floor steps up or down in one direction to follow the slope.'),
  walkout: msg('The lowest floor is dug into the slope and opens onto the ground on the low side. Its wall holds back the hill.'),
  piers: msg('The floor rests on a grid of piers, with a crawl space under it.'),
  raised: msg('A wall round the edge and piers in the middle hold the floor above a crawl space.'),
};
export const FIELD_NAMES: Record<LengthKey, string> = {
  level: msg('Lowest floor level'), sill: msg('Floor above lowest ground'), slab: msg('Slab thickness'),
  wall: msg('Wall thickness'), spacing: msg('Pier spacing'), crawl: msg('Crawl space height'),
};

/** The length settings a type uses, in the order shown. Stepped also has an axis and its steps. */
export function fieldsFor(type: FoundationType): LengthKey[] {
  return ({
    slab: ['level', 'slab', 'wall'], stepped: ['level', 'slab', 'wall'], walkout: ['level', 'sill', 'slab', 'wall'],
    piers: ['level', 'spacing', 'crawl'], raised: ['level', 'spacing', 'crawl', 'wall'],
  } as Record<FoundationType, LengthKey[]>)[type];
}

/** What applies when the file gives no value. A walk-out's level follows the ground: the report's floor. */
export function defaultOf(key: LengthKey, house: House, report: FoundationReport | null): number | undefined {
  const type = house.foundation?.type ?? 'slab';
  if (key === 'level') return type === 'walkout' ? (house.foundation?.level === undefined ? report?.floor.min : undefined) : baseFootprint(house)?.floor.z;
  if (key === 'spacing') return SPACING_DEFAULT[type === 'piers' ? 'piers' : 'raised'];
  return { sill: SILL_DEFAULT, slab: SLAB_DEFAULT, wall: WALL_DEFAULT, crawl: CRAWL_DEFAULT }[key];
}

const half = (v: number) => Math.round(v * 10) / 10;

/** The list with one more step: half way from the last one (or the start of the footprint) to its far edge, half a metre lower. */
export function addStep(steps: Step[], axis: 'x' | 'y', rect: [number, number, number, number]): Step[] {
  const [lo, hi] = axis === 'x' ? [rect[0], rect[2]] : [rect[1], rect[3]];
  const last = steps[steps.length - 1];
  const from = last?.at ?? lo;
  let at = half((from + Math.max(hi, from)) / 2);
  if (at <= from) at = half(from + 1);
  return [...steps, { at, level: half((last?.level ?? 0) - 0.5) }];
}
export const editStep = (steps: Step[], i: number, key: keyof Step, value: number): Step[] => steps.map((s, k) => (k === i ? { ...s, [key]: value } : s));
/** null when no step is left: the key goes from the file. */
export const removeStep = (steps: Step[], i: number): Step[] | null => (steps.length > 1 ? steps.filter((_, k) => k !== i) : null);

export interface Summary { figures: [string, string][]; problems: string[] }

const span = (a: number, b: number) => (Math.abs(a - b) < 0.005 ? lenText(a) : t('{low} to {high}', { low: showLength(a, (x) => x.toFixed(2)), high: lenText(b) }));

export function summaryOf(r: FoundationReport, floor: string, foundation: Foundation | undefined, detached = false): Summary {
  const figures: [string, string][] = [
    [t('Concrete'), volText(r.quantities.concrete)],
    [detached ? t('Ground under the building') : t('Ground under the house'), span(r.ground.min, r.ground.max)],
    [t('Floor level ({floor})', { floor }), span(r.floor.min, r.floor.max)],
    [t('Floor above the ground at the edge'), span(r.exposed.min, r.exposed.max)],
  ];
  if (r.piers) figures.push([t('Piers'), t('{n}, {height} high', { n: r.piers.count, height: span(r.piers.min, r.piers.max) })]);
  if (r.quantities.wells) figures.push([t('Window wells'), String(r.quantities.wells.count)]);
  const stepped = r.doors.filter((d) => d.steps > 0).length;
  if (stepped) figures.push([t('Outer doors needing steps'), String(stepped)]);
  const problems: string[] = [];
  if (foundation?.type === 'stepped' && !foundation.steps?.length) problems.push(t('No steps yet, so it behaves as a slab.'));
  if (r.holes.needsExcavation) problems.push(t('The ground rises {height} too high over {area}: dig it out or add a retaining wall.', { height: lenText(r.holes.maxDepth), area: areaText(r.holes.area, 1) }));
  const buried = r.doors.filter((d) => d.kind === 'buried');
  if (buried.length) problems.push(t('Ground covers the bottom of {n} outer doors, by up to {height}.', { n: buried.length, height: lenText(Math.max(...buried.map((d) => -d.rise))) }));
  const dark = (r.windows ?? []).filter((w) => !w.well);
  if (dark.length) problems.push(t('Windows with the ground above their lower edge: {n}, by up to {height}.', { n: dark.length, height: lenText(Math.max(...dark.map((w) => w.ground - w.sill))) }));
  if (r.piers?.short) problems.push(t('{n} piers are shorter than the crawl space height.', { n: r.piers.short }));
  return { figures, problems };
}
