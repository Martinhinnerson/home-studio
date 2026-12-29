// Templates start without blocked walkways (#628): every template at its defaults and at the ends of its width, depth and
// storeys ranges gives no layout finding (blocked door, no free walkway inside an opening) from check or tour. The
// mechanics, not the positions: furniture keeps off the doors' and openings' clearance zones, garden things off the house.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { planHouse, templates } from '../src/core/templates.ts';
import { layoutFindings } from '../src/core/inspect/layout.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { CATALOGUE } from '../src/app/catalogue.ts';

const nominal = (t: string) => CATALOGUE.find((c) => c.type === t)?.size;

for (const t of templates()) {
  if (t.id === 'empty') continue;
  const ends = (k: 'min' | 'max') => Object.fromEntries(t.params.filter((p) => ['width', 'depth', 'storeys'].includes(p.name)).map((p) => [p.name, p[k]]));
  // the small cottage has an area limit: its two longest shapes instead of both sides at their ends
  const largest = t.id === 'small-cottage' ? [{ width: 5, depth: 8 }, { width: 8, depth: 5 }] : [ends('max')];
  const cases: Record<string, unknown>[] = [{}, ends('min'), ...largest, ...(t.params.some((p) => p.name === 'storeys') ? [{ storeys: 3 }] : []),
    ...(t.params.some((p) => p.name === 'bedrooms') ? [{ bedrooms: 4 }] : [])];
  for (const params of cases) {
    test(`${t.id} ${JSON.stringify(params)}: no blocked doors or walkways`, () => {
      const { house } = loadHouse(planHouse(t.id, params).text);
      expect(layoutFindings(house, { nominal }).map((f) => `${f.reason} [${f.ref}]`)).toEqual([]);
      const tour = inspectHouse(house, { nominal }).findings.filter((f) => f.detector === 'walkway' || f.detector === 'doors' || f.floor === 'site');   // and nothing in the garden (#651)
      expect(tour.map((f) => `${f.reason} [${f.ref}]`)).toEqual([]);
    });
  }
}

// furniture moves clear of the doorway, it is not left out (#628): at the defaults each template keeps its sofa, coffee table and beds
const KEPT: Record<string, [number, number, number]> = { villa: [1, 1, 3], 'two-storey': [1, 1, 3], 'one-and-a-half': [1, 1, 4], hillside: [1, 1, 3], apartment: [1, 1, 2], cottage: [1, 1, 2], garage: [1, 1, 2] };
for (const [id, [sofas, tables, beds]] of Object.entries(KEPT)) {
  test(`${id} defaults keep ${sofas} sofa, ${tables} coffee table, ${beds} beds`, () => {
    const text = planHouse(id, {}).text;
    const n = (re: RegExp) => (text.match(re) ?? []).length;
    expect(n(/type: sofa/g)).toBeGreaterThanOrEqual(sofas);
    expect(n(/tableCoffee/g)).toBeGreaterThanOrEqual(tables);
    expect(n(/type: bed/g)).toBeGreaterThanOrEqual(beds);
  });
}
