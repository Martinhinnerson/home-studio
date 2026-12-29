// The City apartment example (#919): a home inside its building (site.within, #917) with a city round it. Mechanisms,
// not exact contents: nothing to complain of, the home in the building's facades with its windows in the building's rows,
// and invented neighbours, some of them high, that do not stand on the streets.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { contextBuildings } from '../src/core/geo.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { facingInside, withinData } from '../src/geom/within.ts';
import { sidesOf, windowsAlong } from '../src/geom/within-mesh.ts';

const dir = join(import.meta.dir, '../examples/city-apartment');
const read = () => loadHouse(readFileSync(join(dir, 'house.yaml'), 'utf8'), { dir });

test('it loads without a warning, and the tour has nothing to say: a home up in its building does not hang in the air', () => {
  const { house, warnings } = read();
  expect(warnings).toEqual([]);
  expect(inspectHouse(house).findings).toEqual([]);
});

test('its views say how the building is shown: whole from the street, cut at the apartment (#924)', () => {
  const by = new Map(read().house.views!.map((v) => [v.id, v]));
  expect(by.get('street')!.building).toBe('whole');
  expect(by.get('cut')).toMatchObject({ floor: 'all', building: 'cut' });
});

test('the home is flush with two facades, its windows look out and stand in the building\'s rows', () => {
  const { house } = read(), w = house.site.within!, windows = w.windows as Exclude<typeof w.windows, false>;
  expect(w.on_floor).toBeGreaterThan(0);
  expect(w.on_floor).toBeLessThan(w.floors - 1);
  expect(facingInside(house)).toEqual([]);
  expect(withinData(house)!.storeys[w.on_floor]!.home).toEqual(['home']);
  let seen = 0;
  for (const side of sidesOf(w.outline)) for (const wall of house.floors[0]!.walls.filter((x) => x.outer)) {
    const horizontal = Math.abs(side.dir[0]) > 0.5;
    if (wall.horiz !== horizontal) continue;
    const [x0, y0, x1, y1] = wall.rect, face = horizontal ? (side.out[1] < 0 ? y0 : y1) : side.out[0] < 0 ? x0 : x1, line = horizontal ? side.a[1] : side.a[0];
    if (Math.abs(face - line) > 0.001) continue;
    const rows = windowsAlong(side.length, windows).map((u) => (horizontal ? side.a[0] + side.dir[0] * u : side.a[1] + side.dir[1] * u));
    for (const o of wall.ops) { seen++; expect(Math.min(...rows.map((r) => Math.abs(r - (o.a + o.b) / 2)))).toBeLessThan(0.05); }
  }
  expect(seen).toBeGreaterThan(4);
});

test('the balcony furniture is the floor\'s own, so it stands on the balcony whatever floor of the building the home is on (#925)', () => {
  const { house } = read(), home = house.floors[0]!, [x0, y0, x1, y1] = home.balconies![0]!.rect;
  const on = home.furniture.filter((x) => x.at && x.at[0]! > x0 && x.at[0]! < x1 && x.at[1]! > y0 && x.at[1]! < y1);
  expect(on.length).toBeGreaterThan(2);
  for (const x of on) expect(x.z ?? 0).toBe(0);
});

test('the neighbours are invented, all drawn, some much higher than the home, and none stands in a street', () => {
  const file = JSON.parse(readFileSync(join(dir, 'context.geojson'), 'utf8')), { house } = read(), site = house.site;
  expect(JSON.stringify(file)).not.toContain('OpenStreetMap');
  const near = contextBuildings(file, site.geo!, { plot: site.plot });
  expect(near.length).toBe(file.features.length);
  expect(near.filter((b) => b.h > 28).length).toBeGreaterThan(2);
  const roads = (site.features ?? []).filter((f) => f.type === 'road');
  expect(roads.length).toBeGreaterThan(2);
  for (const r of roads) for (const b of near) for (const [x, y] of b.p) {
    const along = r.points[0]![1] === r.points[1]![1], off = along ? y - r.points[0]![1] : x - r.points[0]![0];
    expect(Math.abs(off)).toBeGreaterThan((r.width ?? 4) / 2);
  }
});
