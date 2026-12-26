// What a house being tried is measured by (#748): size, height, distances to the other buildings and the plot's edge,
// the total area of those shown and the owner's limits. For the panel, the readout while dragging and the pictures.
import { checkLimits } from '../geom/building-figures.ts';
import { buildingFigures } from '../geom/building-figures.ts';
import { fieldLength, showLength } from '../core/display-units.ts';
import { countTried, edgeDistance, totalFootprint } from '../core/tryout.ts';
import type { House } from '../core/spec.ts';
import { t, tn } from './i18n.ts';
import { area, distanceWords, findingWords, footprintWords, heightWords, length, otherName, statusWords } from './limit-words.ts';
import { h } from './panel.ts';

export const sizeWords = (w: number, d: number): string => `${showLength(w, (m) => `${fieldLength(m)} m`)} × ${showLength(d, (m) => `${fieldLength(m)} m`)}`;

export function edgeWords(house: House, building: string): string {
  const d = edgeDistance(house, building);
  return d === null ? t('cannot be worked out') : d < 0 ? t('{length} outside it', { length: length(-d) }) : length(d);
}

/** One house's own figures as a list of terms. */
export function houseFigures(house: House, building: string): HTMLElement | null {
  const f = buildingFigures(house, building);
  if (!f) return null;
  const rows: [string, string][] = [
    [t('Footprint'), footprintWords(f)], [t('Floor area'), area(f.floorArea)], [t('Highest point'), heightWords(f)],
    ...f.distances.map((d): [string, string] => [t('To {name}', { name: otherName(d.building) }), distanceWords(d)]),
    [t('To the plot edge'), edgeWords(house, building)],
  ];
  return h('dl', {}, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

/** The owner's limits with the tried houses counted; a list, or null without limits. */
export function triedLimits(house: House, spots: string[], shownOnly?: string): HTMLElement | null {
  const counted = countTried(house, spots), limits = counted.house.site.limits ?? [];
  const results = checkLimits(counted.house);
  const mine = results.map((r, i) => ({ r, l: limits[i]! })).filter((x) => !shownOnly || x.l.buildings.includes(shownOnly));
  if (!mine.length) return null;
  const leftOut = new Set<string>();
  return h('ul', { class: 'design-limits' }, ...mine.map(({ r, l }) => h('li', { 'data-limit': l.name, 'data-status': r.status },
    h('strong', {}, l.name), ' ', h('span', { class: `limit-${r.status}` }, statusWords(r.status)),
    ...findingWords(counted.house, l, r, leftOut).map((w) => h('small', {}, w)),
    ...(counted.counted.has(l.name) ? [h('small', { class: 'sub' }, t('Counted as if the limit named: {names}', { names: counted.counted.get(l.name)!.join(', ') }))] : []))));
}

export const totalWords = (house: House, spots: string[]): string => {
  const shown = spots.filter((s) => house.floors.some((f) => f.building === s));
  return tn(shown.length, '{n} house shown, {area} footprint', '{n} houses shown, {area} footprint together', { area: area(totalFootprint(house, shown)) });
};
