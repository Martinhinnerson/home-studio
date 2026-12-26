import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { planBounds } from '../src/app/plan.ts';
import { labelPlacer, sitePlanSvg } from '../src/app/plan-site.ts';

const house = () => loadHouse(readFileSync(join(import.meta.dir, '../examples/bungalow/house.yaml'), 'utf8'), { lenient: true }).house;

test('a floor plan frames the building, not a far bollard or garden thing (#681)', () => {
  const f = house().floors[0];
  const before = planBounds(f);
  f.furniture.push({ type: 'bollard', at: [before[2] + 20, before[3] + 15], uid: 'far' } as never);
  f.furniture.push({ type: 'chair', rect: [before[0] - 12, before[1] - 12, before[0] - 11, before[1] - 11], uid: 'far2' } as never);
  expect(planBounds(f)).toEqual(before);
  const inside = [(before[0] + before[2]) / 2, (before[1] + before[3]) / 2];
  f.furniture.push({ type: 'chair', at: inside, size: [.5, .5], uid: 'in' } as never);
  expect(planBounds(f)).toEqual(before);
});

test('the site plan draws a pond as an ellipse and keeps hedges and beds coloured', () => {
  const svg = sitePlanSvg(house());
  const pond = house().site.outdoor.find(i => i.type === 'water')!;
  expect(svg).toContain(`<ellipse data-item="${pond.uid}"`);
  expect(svg).not.toContain(`<path data-item="${pond.uid}"`);
  expect(svg).toContain('#3f6a3a');   // hedge (a garden feature since #747)
  expect(svg).toContain('#7a5638');   // bed or planter
});

test('a pond with points is its polygon', () => {
  const h = house();
  h.site.outdoor.push({ type: 'water', points: [[0, 0], [2, 0], [1, 2]], uid: 'poly', name: 'Poly' } as never);
  expect(sitePlanSvg(h)).toMatch(/<path data-item="poly"[^>]*fill="#6ea8c0"/);
});

test('no two site labels overlap', () => {
  const svg = sitePlanSvg(house());
  const texts = [...svg.matchAll(/<text transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(1 -1\)"[^>]*font-size="([\d.]+)"[^>]*>([^<]*)</g)]
    .map(m => { const [x, y, s, t] = [+m[1], +m[2], +m[3], m[4]], w = t.length * s * .55 / 2; return [x - w, y - s * .2, x + w, y + s * .8, t] as const; });
  expect(texts.length).toBeGreaterThan(5);
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j];
    expect(a[0] >= b[2] || a[2] <= b[0] || a[1] >= b[3] || a[3] <= b[1]).toBe(true);
  }
});

test('labelPlacer drops a name that finds no free place when asked', () => {
  const p = labelPlacer();
  for (let k = 0; k < 5; k++) p.take(0, k * .22 * 1.1 - .22 * 2.2, 'Terrace chair 1', .22);
  expect(p.place(0, 0, 'Terrace chair 2', .22, true)).toBeNull();
});
