// Which plant a garden thing is (#1014): the keys and their checks, the edit ops, what is planted where, `garden list`,
// `inspect`, and what Properties makes of typed text.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { parsePlant, parsePlanted } from '../src/app/panel-plant.ts';
import { build } from '../src/build.ts';
import { inspect } from '../src/cli/inspect.ts';
import { gardenText } from '../src/cli/garden.ts';
import { HouseDocument } from '../src/core/document.ts';
import { plantedThings } from '../src/core/garden-planted.ts';
import { normalize } from '../src/core/normalize.ts';
import { unrecognized } from '../src/core/unrecognized.ts';

const FLOORS = `floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [5, 0], outer: true}
      - {from: [5, 0], to: [5, 4], outer: true}
      - {from: [5, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: hall, rects: [[0, 0, 5, 4]]}]
    furniture: [{id: chest, type: box, at: [2, 2], size: [1, 0.5, 0.5]}]
`;
const HOUSE = `house: Garden  # keep me
site:
  plot: [-20, -20, 30, 30]
  outdoor:
    - {id: lilac, type: bush, at: [-9, 1], plant: syringa-vulgaris, cultivar: Mme Lemoine, planted: 2019}   # by the gate
    - {id: oak, type: tree, at: [-15, 10], planted: 2020-05-12}
    - {id: box, type: planter, rect: [8, 0, 10, 1]}
    - {id: bench, type: box, at: [12, 2], size: [1.5, 0.4, 0.45]}
  features:
    - {id: long, type: bed, name: Long bed, points: [[-12, 0], [-6, 0], [-6, 6], [-12, 6]]}
    - id: round
      type: bed
      name: Round bed
      points: [[10, 10], [14, 10], [14, 14], [10, 14]]
      plants:
        # from the neighbour
        - {plant: hosta-sieboldiana, count: 3}   # shade
        - {plant: salvia-nemorosa, cultivar: Caradonna, planted: 2024-05}   # sun
    - {id: beech, type: hedge, points: [[-18, -10], [0, -10]], plant: fagus-sylvatica, planted: "2015"}
  plantings:
    - {id: grasses, species: grass, area: [[-11, 3], [-7, 3], [-7, 5], [-11, 5]], spacing: 0.8, plant: molinia-caerulea}
${FLOORS}`;
const house = (text = HOUSE) => normalize(HouseDocument.parse(text).raw());
const run = (text: string, ...cs: object[]) => { const doc = HouseDocument.parse(text); applyCommands(doc, cs as EditCommand[]); return doc.toString(); };
const site = (body: string) => `house: A\nsite:\n  plot: [-20, -20, 30, 30]\n${body}\n${FLOORS}`;

describe('in the file', () => {
  test('read into the house', () => {
    const { site } = house();
    expect(site.outdoor[0]).toMatchObject({ plant: 'syringa-vulgaris', cultivar: 'Mme Lemoine', planted: 2019 });
    expect(site.features![2]).toMatchObject({ plant: 'fagus-sylvatica', planted: '2015' });
    expect(site.features![1]!.plants).toEqual([{ plant: 'hosta-sieboldiana', count: 3 }, { plant: 'salvia-nemorosa', cultivar: 'Caradonna', planted: '2024-05' }]);
    expect(site.plantings![0]).toMatchObject({ plant: 'molinia-caerulea' });
    expect(HouseDocument.parse(HOUSE).toString()).toBe(HOUSE);
  });

  test('what is wrong is said with its place', () => {
    const bad = (body: string) => expect(() => house(site(body)));
    bad('  outdoor: [{type: bush, at: [9, 9], plant: Syringa vulgaris}]').toThrow(/site\.outdoor\[0\]: plant is a plant's id/);
    bad('  outdoor: [{type: bush, at: [9, 9], cultivar: 7}]').toThrow(/site\.outdoor\[0\]: cultivar is the name/);
    bad('  features: [{type: hedge, points: [[9, 9], [12, 9]], planted: last spring}]').toThrow(/site\.features\[0\] \(hedge\): planted is a year/);
    bad('  features: [{type: hedge, points: [[9, 9], [12, 9]], planted: 2023-02-30}]').toThrow(/planted is a year/);
    bad('  features: [{type: fence, points: [[9, 9], [12, 9]], plant: a}]').toThrow(/'plant' is only for hedge/);
    const bed = (rest: string) => bad(`  features: [{type: bed, points: [[9, 9], [12, 9], [12, 12]], ${rest}}]`);
    bed('plant: a').toThrow(/a bed lists what grows in it under plants/);
    bed('plants: rose').toThrow(/plants is a list/);
    bed('plants: [rose]').toThrow(/plants\[0\] must be \{plant/);
    bed('plants: [{count: 2}]').toThrow(/plants\[0\]: give plant/);
    bed('plants: [{plant: a}, {plant: b, count: 0}]').toThrow(/plants\[1\]: count is how many/);
    bed('plants: [{plant: a, colour: red}]').toThrow(/plants\[0\]: 'colour' is not a key/);
    bad('  plantings: [{id: p, species: grass, area: [[9, 9], [12, 9], [12, 12]], plant: "Å"}]').toThrow(/site\.plantings\[0\]: plant is/);
  });

  test('an old unreadable planting date stays no error, but is said', () => {
    const raw = HouseDocument.parse(site('  outdoor: [{type: tree, at: [9, 9], planted: long ago}, {type: bench, at: [12, 9], plant: rosa}]')).raw();
    expect(normalize(raw).site.outdoor).toHaveLength(2);
    expect(unrecognized(raw).filter((x) => /planted|plant'/.test(x))).toEqual([expect.stringMatching(/^site\.outdoor\[0\]\.planted: planted is a year/), expect.stringMatching(/^site\.outdoor\[1\]\.plant: 'plant' is only read on tree/)]);
  });

  test('a thing with a plant is built as without one', async () => {
    const built = async (text: string) => { const { nodes, twin, stats } = await build(house(text), { readFile: async () => { throw new Error('no files'); } }); return JSON.stringify({ nodes, twin: { ...twin, build: null }, stats }); };   // build: the file's own hash
    const plain = HOUSE.replace(/, (plant|cultivar): [^,}]+/g, '').replace(/ {6}plants:\n( {8}.*\n){3}/, '');
    expect(plain).not.toContain('plant:');
    expect((await built(HOUSE)) === (await built(plain))).toBe(true);
  });
});

describe('edit ops', () => {
  test('item.set sets and clears, and keeps the comments', () => {
    const text = run(HOUSE, { op: 'item.set', id: 'oak', plant: 'quercus-robur' }, { op: 'item.set', id: 'lilac', cultivar: null });
    expect(text).toContain('{id: oak, type: tree, at: [-15, 10], planted: 2020-05-12, plant: quercus-robur}');
    expect(text).toContain('plant: syringa-vulgaris, planted: 2019}   # by the gate');
    expect(run(text, { op: 'item.set', id: 'oak', plant: null }, { op: 'item.set', id: 'lilac', cultivar: 'Mme Lemoine' })).toContain('{id: oak, type: tree, at: [-15, 10], planted: 2020-05-12}');
  });

  test('item.add takes them; what does not grow, and what is indoors, does not', () => {
    const text = run(HOUSE, { op: 'item.add', site: true, type: 'tree', at: [20, 20], id: 'apple', plant: 'malus-domestica', cultivar: 'Aroma', planted: '2026-10' });
    expect(house(text).site.outdoor.at(-1)).toMatchObject({ plant: 'malus-domestica', cultivar: 'Aroma', planted: '2026-10' });
    expect(() => run(HOUSE, { op: 'item.set', id: 'bench', plant: 'rosa' })).toThrow(/plant is for a tree, bush/);
    expect(() => run(HOUSE, { op: 'item.set', id: 'chest', planted: 2020 })).toThrow(/on a floor/);
    expect(() => run(HOUSE, { op: 'item.set', id: 'oak', plant: 'Quercus robur' })).toThrow(/plant is a plant's id/);
    expect(() => run(HOUSE, { op: 'item.set', id: 'oak', planted: '2020-13' })).toThrow(/planted is a year/);
  });

  test('another piece in its place is another plant', () => {
    const it = house(run(HOUSE, { op: 'item.replace', id: 'lilac', type: 'shed' })).site.outdoor[0]!;
    expect([it.plant, it.cultivar, it.planted]).toEqual([undefined, undefined, undefined]);
  });

  test('feature.set: a hedge, and a bed\'s list with the comments of the entries that stay', () => {
    expect(house(run(HOUSE, { op: 'feature.set', feature: 'beech', cultivar: 'Purpurea', planted: null })).site.features![2]).toMatchObject({ plant: 'fagus-sylvatica', cultivar: 'Purpurea' });
    const sage = { plant: 'salvia-nemorosa', cultivar: 'Caradonna', planted: '2024-05' };
    const one = run(HOUSE, { op: 'feature.set', feature: 'round', plants: [sage] });
    expect(one).toContain('planted: 2024-05}   # sun');
    expect(one).not.toContain('hosta');
    const more = run(HOUSE, { op: 'feature.set', feature: 'round', plants: [{ plant: 'hosta-sieboldiana', count: 5 }, sage, { plant: 'rosa-rugosa' }] });
    expect(more).toContain('- {plant: hosta-sieboldiana, count: 5}   # shade');
    expect(house(more).site.features![1]!.plants).toHaveLength(3);
    expect(house(run(HOUSE, { op: 'feature.set', feature: 'round', plants: null })).site.features![1]!.plants).toBeUndefined();
    expect(house(run(HOUSE, { op: 'feature.set', feature: 'long', plants: [sage] })).site.features![0]!.plants).toEqual([sage]);
    expect(() => run(HOUSE, { op: 'feature.set', feature: 'round', plants: [{ plant: 'X' }] })).toThrow(/plants\[0\]: plant is/);
    expect(() => run(HOUSE, { op: 'feature.set', feature: 'long', plant: 'rosa' })).toThrow(/under plants/);
    expect(run(HOUSE, { op: 'feature.set', feature: 'beech', type: 'fence' })).not.toContain('fagus');
  });

  test('planting.set and planting.add', () => {
    const text = run(HOUSE, { op: 'planting.set', id: 'grasses', plant: null, cultivar: 'Moorhexe', planted: 2022 }, { op: 'planting.add', id: 'new', species: 'shrub', stroke: [[20, 20], [24, 20]], plant: 'rosa-rugosa' });
    const [a, b] = house(text).site.plantings!;
    expect(a).toMatchObject({ cultivar: 'Moorhexe', planted: '2022' });
    expect(a!.plant).toBeUndefined();
    expect(b!.plant).toBe('rosa-rugosa');
    expect(() => run(HOUSE, { op: 'planting.set', id: 'grasses', planted: 'x' })).toThrow(/planted is a year/);
  });

  test('item.to-feature keeps the plant', () => {
    const text = site('  outdoor:\n    - {id: h, type: hedge, at: [9, 9], size: [4, 0.6, 1.2], plant: buxus-sempervirens, planted: 2018}\n    - {id: f, type: flowerbed, at: [9, 14], plant: rosa-rugosa, cultivar: Hansa}');
    const [h, f] = house(run(text, { op: 'item.to-feature', id: 'h' }, { op: 'item.to-feature', id: 'f' })).site.features!;
    expect(h).toMatchObject({ type: 'hedge', plant: 'buxus-sempervirens', planted: '2018' });
    expect(f!.plants).toEqual([{ plant: 'rosa-rugosa', cultivar: 'Hansa' }]);
  });
});

describe('what is planted', () => {
  test('one row a thing and one a listed plant, with the bed each stands in', () => {
    const list = plantedThings(house());
    expect(list.map((x) => [x.uid, x.kind, x.bed, x.plant, x.count === null ? null : x.count > 1 ? 'many' : 1])).toEqual([
      ['lilac', 'bush', 'long', 'syringa-vulgaris', 1], ['oak', 'tree', null, null, 1], ['box', 'planter', null, null, null],
      ['round', 'bed', 'round', 'hosta-sieboldiana', 'many'], ['round', 'bed', 'round', 'salvia-nemorosa', null],
      ['beech', 'hedge', null, 'fagus-sylvatica', null], ['grasses', 'planting', 'long', 'molinia-caerulea', 'many']]);
    expect(list[0]).toMatchObject({ src: 'site.outdoor[0]', cultivar: 'Mme Lemoine', planted: '2019', at: [-9, 1] });
    expect(list[2]!.at).toEqual([9, 0.5]);
    expect(list[3]!.src).toBe('site.features[1].plants[0]');
  });

  test('of two beds over each other the smaller one has it', () => {
    const h = house(site('  outdoor: [{type: bush, at: [10, 10]}]\n  features:\n    - {id: small, type: bed, points: [[9, 9], [11, 9], [11, 11], [9, 11]]}\n    - {id: big, type: bed, points: [[6, 6], [16, 6], [16, 16], [6, 16]]}\n    - {id: lawn, type: lawn, points: [[9.5, 9.5], [10.5, 9.5], [10.5, 10.5], [9.5, 10.5]]}'));
    expect(plantedThings(h)[0]!.bed).toBe('small');
  });

  test('the text groups by bed', () => {
    const out = gardenText(plantedThings(house()), (uid) => ({ long: 'Long bed', round: 'Round bed' })[uid]!);
    expect(out).toMatch(/^in no bed\n {2}no plant yet +tree +x1 +planted 2020-05-12 +oak\n/);
    expect(out).toMatch(/in Long bed \(long\)\n {2}syringa-vulgaris "Mme Lemoine" +bush +x1 +planted 2019 +lilac\n/);
    expect(out).toMatch(/\n7 planted, 2 with no plant yet$/);
    expect(gardenText([], String)).toBe('nothing is planted in this garden');
  });
});

describe('on the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'garden-planted-')), file = join(dir, 'house.yaml');
  writeFileSync(file, HOUSE);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (...args: string[]) => { const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), ...args]); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };

  test('garden list', () => {
    const j = cli('garden', 'list', file, '--json');
    expect(j.code).toBe(0);
    expect(JSON.parse(j.out)).toEqual({ version: 1, plants: JSON.parse(JSON.stringify(plantedThings(house()))) });
    expect(cli('garden', 'list', file).out).toContain('in Round bed (round)');
    expect(cli('garden', 'list').code).toBe(1);
    expect(cli('garden', 'list', join(dir, 'none.yaml')).code).toBe(2);
  }, 60_000);

  test('inspect shows them; drawn things and plantings when asked for', async () => {
    const rows = async (...a: string[]) => (await inspect([file, ...a])).result as any[];
    expect(await rows('--id', 'lilac', '--fields', 'plant,cultivar,planted')).toEqual([{ plant: 'syringa-vulgaris', cultivar: 'Mme Lemoine', planted: 2019 }]);
    expect((await rows('--id', 'round'))[0]).toMatchObject({ kind: 'feature', type: 'bed', bounds: [10, 10, 14, 14], plants: [{ plant: 'hosta-sieboldiana', count: 3 }, { plant: 'salvia-nemorosa' }] });
    expect((await rows('--kind', 'plantings', '--fields', 'id,plant'))).toEqual([{ id: 'grasses', plant: 'molinia-caerulea' }]);
    expect((await rows('--floor', 'site')).map((r) => r.id)).toEqual(['lilac', 'oak', 'box', 'bench']);
  });
});

test('Properties: a name as people write it becomes an id; a year is a number', () => {
  expect(parsePlant(' Syringa vulgaris ')).toEqual({ ok: true, value: 'syringa-vulgaris' });
  expect(parsePlant('Hydrangea × hortensis')).toEqual({ ok: true, value: 'hydrangea-hortensis' });
  expect(parsePlant('Äppelträd')).toEqual({ ok: true, value: 'appeltrad' });
  expect(parsePlant('')).toEqual({ ok: true, value: null });
  expect(parsePlant('a/b').ok).toBe(false);
  expect(parsePlanted('2021')).toEqual({ ok: true, value: 2021 });
  expect(parsePlanted('2021-05-01')).toEqual({ ok: true, value: '2021-05-01' });
  expect(parsePlanted('May').ok).toBe(false);
});
