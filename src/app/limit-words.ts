// What the owner's limits (#687) and a building's figures say in the editor, from their structured fields
// (geom/building-figures.ts), never from the command line's messages.
import { showArea, showLength } from '../core/display-units.ts';
import type { House } from '../core/spec.ts';
import type { SiteLimit } from '../core/limits.ts';
import { buildingFigures, type BuildingFigures, type LimitResult } from '../geom/building-figures.ts';
import { t } from './i18n.ts';

export const area = (m2: number): string => showArea(m2, (a) => `${Math.round(a * 10) / 10} m²`);
export const length = (m: number): string => showLength(m, (x) => `${Math.round(x * 100) / 100} m`);

export function footprintWords(f: BuildingFigures): string {
  const size = f.footprint !== null ? area(f.footprint) : f.footprintAtMost !== undefined ? t('at most {area}', { area: area(f.footprintAtMost) }) : t('cannot be worked out');
  return f.eavesCounted ? t('{size} with eaves', { size }) : size;
}

export function heightWords(f: BuildingFigures): string {
  if (f.unknown.includes('height: it has no roof')) return t('no roof to measure');
  if (f.ridgeHeight === null || !f.ground) return t('cannot be worked out');
  const level = length(f.ground.level), height = length(f.ridgeHeight);
  return f.ground.used === 'average' ? t('{height} above the average ground ({level})', { height, level })
    : f.ground.used === 'grade' ? t('{height} above the ground level ({level})', { height, level })
      : t('{height} above the written level ({level})', { height, level });
}

export const otherName = (b: string | null): string => b ?? t('Main house');

export function distanceWords(d: BuildingFigures['distances'][number]): string {
  return d.distance !== null ? length(d.distance) : d.atLeast !== undefined ? t('at least {length}', { length: length(d.atLeast) }) : t('cannot be worked out');
}

export const optionWords = (o: { count: number; footprint_each: number }): string => (o.count === 1
  ? t('one building of at most {area}', { area: area(o.footprint_each) })
  : t('up to {n} buildings of at most {area} each', { n: o.count, area: area(o.footprint_each) }));

/** The rules of a limit, one line each. */
export function ruleWords(l: SiteLimit): string[] {
  const out: string[] = [];
  if (l.options) out.push(t('Size: {options}', { options: l.options.map(optionWords).join(t(', or ')) }));
  if (l.height_max !== undefined) {
    out.push(l.height_from === undefined ? t('Highest: {height}', { height: length(l.height_max) })
      : t('Highest: {height}, measured from {level}', { height: length(l.height_max), level: length(l.height_from) }));
  }
  if (l.distance_min !== undefined) out.push(t('At least {length} to other buildings', { length: length(l.distance_min) }));
  return out;
}

export const statusWords = (s: LimitResult['status']): string => (s === 'met' ? t('Met') : s === 'not-met' ? t('Not met') : t('Cannot be checked'));

/** Why a limit is not met or cannot be checked, and which of its buildings do not count. `leftOut`: the buildings a
 *  shown design leaves out. */
export function findingWords(house: House, l: SiteLimit, r: LimitResult, leftOut: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const figures = new Map(r.buildings.map((b) => [b, buildingFigures(house, b, { from: l.height_from ?? null })!]));
  for (const b of r.missing) out.push(leftOut.has(b) ? t('{name} is left out, so it does not count.', { name: b }) : t('There is no building {name} yet, so it does not count.', { name: b }));
  if (r.rules.size && r.rules.size !== 'met') {
    const list = [...figures].map(([b, f]) => `${b} ${footprintWords(f)}`).join(', ');
    const allowed = l.options!.map(optionWords).join(t(', or '));
    out.push(r.rules.size === 'not-met' ? t('Size: {list}. Allowed: {allowed}.', { list, allowed }) : t('The sizes cannot be checked: {list}. Allowed: {allowed}.', { list, allowed }));
  }
  for (const [b, f] of figures) {
    if (l.height_max !== undefined) {
      if (f.ridgeHeight === null) out.push(t('The height of {name} cannot be worked out.', { name: b }));
      else if (f.ridgeHeight > l.height_max + 5e-4) out.push(t('{name} is {height} high, the most is {max}.', { name: b, height: heightWords(f), max: length(l.height_max) }));
    }
  }
  if (l.distance_min !== undefined) {
    const min = l.distance_min, seen = new Set<string>();
    for (const [b, f] of figures) for (const d of f.distances) {
      const pair = JSON.stringify([b, d.building].map(String).sort());
      if (seen.has(pair)) continue;
      seen.add(pair);
      if (d.distance !== null && d.distance < min - 5e-4) out.push(t('{a} and {b} are {length} apart, at least {min} is needed.', { a: b, b: otherName(d.building), length: length(d.distance), min: length(min) }));
      else if (d.distance === null && (d.atLeast ?? -1) < min) out.push(t('The distance between {a} and {b} cannot be worked out.', { a: b, b: otherName(d.building) }));
    }
  }
  return out;
}
