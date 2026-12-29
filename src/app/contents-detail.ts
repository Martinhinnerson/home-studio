// What a row of Contents says after the name of a thing on the plot (#868), as the House tab's lists did: the size of an
// area or a line, how many plants, how high a point of the ground is, what kind of thing it is.
import { showArea, showLength } from '../core/display-units.ts';
import type { House } from '../core/spec.ts';
import type { Entry } from './house-search.ts';
import { t, tn } from './i18n.ts';
import { fmt } from './inspector.ts';
import { featureSize } from './panel-site.ts';
import { allPlants } from './planting-logic.ts';
import { itemWord } from './words.ts';

const r1 = (v: number) => fmt(Math.round(v * 10) / 10);

/** Asked for a row when it is made; the plants and the things are read the first time one is asked for. */
export function siteDetails(house: House): (e: Entry) => string {
  const { site } = house;
  let plants: number[] | undefined, types: Map<string, string> | undefined;
  const say = (ref: string): string => {
    const m = /^site\.(features|ramps|plantings|terrain\.points|terrain\.lines)\[(\d+)\]$/.exec(ref), i = Number(m?.[2]);
    if (!m) return itemWord((types ??= new Map(site.outdoor.map((x) => [x.uid, String(x.type)]))).get(ref) ?? '');
    if (m[1] === 'features') {
      const f = site.features?.[i];
      return !f ? '' : f.shape === 'line' ? showLength(featureSize(f.points, false, f.closed), (v) => `${r1(v)} m`) : showArea(featureSize(f.points, true), (v) => `${r1(v)} m²`);
    }
    if (m[1] === 'ramps') return t('Ramp');
    if (m[1] === 'plantings') { const n = (plants ??= allPlants(house).map((g) => g.instances.length))[i]; return n === undefined ? '' : tn(n, '{n} plant', '{n} plants'); }
    const point = m[1] === 'terrain.points', c = point ? site.terrain?.points[i] : site.terrain?.lines[i];
    if (!c) return '';
    const what = point ? t('Spot height') : 'flat' in c && c.flat ? t('Pad') : t('Contour line');
    return `${what} · ${c.h > 0 ? '+' : ''}${showLength(c.h, (v) => `${fmt(v)} m`)}`;
  };
  return (e) => {
    const said = e.level === 'site' && e.ref ? say(e.ref) : '';
    return said.toLowerCase() === e.title.replace(/ \(\d+\)$/, '').toLowerCase() ? '' : said;
  };
}
