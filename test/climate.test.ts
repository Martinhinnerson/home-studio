// site.climate and a bed's soil and moisture (#1015): read, checked, set with commands and kept with their comments.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { inspect } from '../src/cli/inspect.ts';
import { bedGround, climateProblem } from '../src/core/climate.ts';
import { houseToBatch } from '../src/core/house-batch.ts';
import { loadHouse } from '../src/core/index.ts';

const HOUSE = (climate = '', bed = '') => `house: Garden
site:
  grade: -0.2   # below the floor
${climate}  features:
    - {type: bed, name: Border, points: [[0, -4], [6, -4], [6, -2], [0, -2]]${bed}}
floors:
  - id: ground
    z: 0
    height: 2.6
    walls: [{from: [0, 0], to: [8, 0], outer: true}]
`;
const FULL = `  climate:
    zone: 3        # read on the zone map
    zone_source: zonkartan.se 2026-12
    soil: clay
    exposure: sheltered
`;
const edit = (text: string, ...ops: object[]) => { const l = loadHouse(text); applyCommands(l.document, ops as EditCommand[]); return l.document.toString(); };
const climate = (text: string) => loadHouse(text).house.site.climate;

test('read: the four keys, a bed that says otherwise, and an old file as before', () => {
  const h = loadHouse(HOUSE(FULL, ', soil: sand, moisture: dry')).house;
  expect(h.site.climate).toEqual({ zone: 3, zone_source: 'zonkartan.se 2026-12', soil: 'clay', exposure: 'sheltered' });
  expect(bedGround(h, h.site.features![0]!)).toEqual({ soil: 'sand', moisture: 'dry' });
  const plain = loadHouse(HOUSE()).house;
  expect('climate' in plain.site).toBe(false);
  expect('soil' in plain.site.features![0]!).toBe(false);
  expect(bedGround(plain, plain.site.features![0]!)).toEqual({ soil: 'unknown', moisture: 'normal' });
  expect(bedGround(loadHouse(HOUSE(FULL)).house, {})).toEqual({ soil: 'clay', moisture: 'normal' });
});

test('what is wrong is said', () => {
  for (const [c, says] of [['zone: 9', /zone/], ['zone: 2.5', /zone/], ['zone: "3"', /zone/], ['soil: mud', /soil/], ['exposure: calm', /exposure/], ['zones: 3', /zones/]] as const)
    expect(() => loadHouse(HOUSE(`  climate: {${c}}\n`))).toThrow(says);
  expect(climateProblem('zone', 9)).toMatch(/1 to 8.*zonkartan\.se/);
  for (const [k, v] of [['zone', '3'], ['soil', 'mud'], ['exposure', 'calm'], ['zone_source', ' '], ['zones', 3]] as const) expect(climateProblem(k, v)).toContain(k);
  expect(() => loadHouse(HOUSE('', ', moisture: soggy'))).toThrow(/moisture/);
  expect(() => loadHouse(HOUSE().replace('type: bed', 'type: lawn').replace('-2]]', '-2]], soil: clay'))).toThrow(/'soil' is only for bed/);
});

test('site.set climate: keys given merge, null removes one, comments stay', () => {
  const next = edit(HOUSE(FULL), { op: 'site.set', climate: { zone: 4, soil: null } });
  expect(next).toContain('zone: 4        # read on the zone map');
  expect(next).toContain('grade: -0.2   # below the floor');
  expect(climate(next)).toEqual({ zone: 4, zone_source: 'zonkartan.se 2026-12', exposure: 'sheltered' });
  expect(climate(edit(HOUSE(), { op: 'site.set', climate: { zone: 3 } }))).toEqual({ zone: 3 });
  expect(edit(HOUSE(FULL), { op: 'site.set', climate: null })).not.toContain('climate');
  expect(edit(HOUSE('  climate: {zone: 3}\n'), { op: 'site.set', climate: { zone: null } })).not.toContain('climate');
  // in a house with no site at all, together with the position
  const bare = edit('house: B\nfloors: [{id: g, z: 0, height: 2.5}]\n', { op: 'site.set', geo: { lat: 59, lon: 18 }, climate: { zone: 3, soil: null } });
  expect(climate(bare)).toEqual({ zone: 3 });
  // the position never gives a zone
  expect(climate(edit(HOUSE(), { op: 'site.set', geo: { lat: 59, lon: 18 } }))).toBeUndefined();
  for (const bad of [{ zone: 0 }, {}, 3, { soil: 'mud' }, { place: 'x' }]) expect(() => edit(HOUSE(), { op: 'site.set', climate: bad })).toThrow(/climate/);
});

test('feature.add and feature.set take soil and moisture for a bed', () => {
  const next = edit(HOUSE(), { op: 'feature.set', feature: 'Border', soil: 'peat', moisture: 'wet' }, { op: 'feature.add', type: 'bed', name: 'Herbs', points: [[0, -8], [2, -8], [2, -6]], soil: 'sand' });
  const f = loadHouse(next).house.site.features!;
  expect([f[0]!.soil, f[0]!.moisture, f[1]!.soil]).toEqual(['peat', 'wet', 'sand']);
  expect(edit(next, { op: 'feature.set', feature: 'Border', soil: null, moisture: null })).not.toContain('peat');
  expect(() => edit(HOUSE(), { op: 'feature.set', feature: 'Border', soil: 'mud' })).toThrow(/soil/);
});

test('the difference between two houses is commands for them', () => {
  expect(JSON.stringify(houseToBatch(HOUSE(FULL), HOUSE(FULL.replace('zone: 3 ', 'zone: 5 '))))).toContain('"climate":{"zone":5}');
});

test('inspect shows them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-climate-'));
  try {
    const file = join(dir, 'house.yaml');
    writeFileSync(file, HOUSE(FULL, ', moisture: moist'));
    expect((await inspect([file])).result).toMatchObject({ site: { climate: { zone: 3, soil: 'clay' }, beds: [{ id: 'site:bed:border', moisture: 'moist' }] } });
    writeFileSync(file, HOUSE());
    expect((await inspect([file])).result).not.toHaveProperty('site');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
