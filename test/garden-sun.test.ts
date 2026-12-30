// Sun on the beds (#1015): what shades them, bare trees in winter, the classes, and that windows and terraces are as before.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BARE_PASS, gardenSun, spread, stretches, sunClass } from '../src/core/garden-sun.ts';
import { loadHouse } from '../src/core/index.ts';
import { studyDay } from '../src/core/sun-study.ts';
import { sunTable } from '../src/core/sun-table.ts';
import type { P2 } from '../src/core/spec.ts';

const PLACE = { latitude: 59.3, longitude: 18.1, north: 0 };
const HOUSE = (outdoor = '', features = '') => `house: Garden
site:
  geo: {lat: 59.3, lon: 18.1}
  plot: [-20, -20, 30, 30]
  outdoor: [${outdoor}]
  features:
    - {type: bed, name: Border, points: [[0, -8], [6, -8], [6, -7], [0, -7]]}
    - {type: terrace, name: Patio, points: [[1, -3], [5, -3], [5, -1], [1, -1]]}
${features}
floors:
  - id: ground
    z: 0
    height: 2.6
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{id: south, type: window, offset: 2, width: 1.5}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms: [{key: room, name: Room, rects: [[0, 0, 8, 6]]}]
ha_entities: {sun: [windows, terraces]}
`;
const study = (text: string, o: Parameters<typeof gardenSun>[2] = {}) => gardenSun(loadHouse(text).house, PLACE, { year: 2026, ...o });
const border = (text: string, o?: Parameters<typeof gardenSun>[2]) => study(text, o).places.find((p) => p.name === 'Border')!;
const JUNE = 5, FEB = 1, JULY = 6;
const TREE = (shape: string) => `{type: tree, shape: ${shape}, at: [3, -11], r: 2.5, ${shape === 'round' ? 'trunk: 0.2' : 'h: 7'}}`;

test('an open bed has nearly all the sun there is', () => {
  const r = study(HOUSE()), b = r.places[0]!;
  expect(r.basis).toBe('modelled');
  expect(r.places.map((p) => p.kind)).toEqual(['bed']);
  expect(b).toMatchObject({ id: 'site:bed:border', src: 'site.features[0]', area: 6, class: 'full_sun', plants_take: 0 });
  expect(b.months).toHaveLength(12);
  for (const [i, h] of b.months.entries()) expect(h).toBeLessThanOrEqual(r.sun_up[i]!);
  expect(b.months[FEB]).toBe(r.sun_up[FEB]!);          // the low winter sun is in the south, the house north of the bed
  expect(r.sun_up[JUNE]).toBeGreaterThan(15);
  expect(r.obstructions).toEqual(['walls', 'roofs']);
});

test('a tree south of the bed takes summer sun, and a smaller share when it is bare', () => {
  const open = border(HOUSE()), tree = border(HOUSE(TREE('round')));
  expect(tree.months[JUNE]!).toBeLessThan(open.months[JUNE]! - 1);
  expect(tree.plants_take).toBeGreaterThan(1);
  // the same crown in February, bare against a spruce that keeps its needles
  const lost = (m: number, t: typeof tree) => open.months[m]! - t.months[m]!;
  const green = border(HOUSE(TREE('conifer')));
  expect(lost(FEB, tree)).toBeGreaterThan(0);
  expect(lost(FEB, tree) / open.months[FEB]!).toBeLessThan(lost(JULY, tree) / open.months[JULY]! + 0.2);
  expect(lost(FEB, green)).toBeGreaterThan(lost(FEB, tree) * 1.5);
  expect(BARE_PASS).toBeGreaterThan(0.5);
});

test('bare or not is all that differs between a deciduous and an evergreen bush of one shape', () => {
  const bush = (shape: string) => border(HOUSE(`{type: bush, shape: ${shape}, at: [3, -9.2], r: 1.2}`));
  const clump = bush('clump'), box = bush('ball');
  expect(clump.months[JUNE]).toBe(box.months[JUNE]!);
  expect(clump.months[FEB]!).toBeGreaterThan(box.months[FEB]!);
});

test('hedges shade, drawn and placed, solid in winter too; a gate lets the sun through', () => {
  const open = border(HOUSE()), hedge = (more = '') => `    - {type: hedge, points: [[-6, -9], [12, -9]], width: 0.8, height: 2${more}}`;
  const drawn = border(HOUSE('', hedge())), placed = border(HOUSE('{type: hedge, at: [3, -9], size: [18, 0.8, 2]}')), gate = border(HOUSE('', hedge(', gates: [{at: 9, width: 2}]')));
  expect(drawn.months[JUNE]!).toBeLessThan(open.months[JUNE]! - 1);
  expect(drawn.months[FEB]).toBe(0);
  expect(placed.months).toEqual(drawn.months);
  expect(gate.months[FEB]!).toBeGreaterThan(0);
  expect(border(HOUSE('{type: hedge, at: [3, -9], size: [0.8, 18, 2], rot: 90}')).months).toEqual(drawn.months);
});

test('the bushes and the hedge in a bed do not shade it; a tree in it does', () => {
  const open = border(HOUSE());
  expect(border(HOUSE('{type: bush, at: [3, -7.5], r: 0.6}', '    - {type: hedge, points: [[0.5, -7.9], [5.5, -7.9]], width: 0.2, height: 1}')).months).toEqual(open.months);
  expect(border(HOUSE('{type: tree, at: [3, -7.5], r: 2.5, trunk: 2}')).season).toBeLessThan(open.season - 0.5);
});

test('a bed north of the house, a neighbour, and a lawn cut round the house', () => {
  const north = '    - {type: bed, name: North, points: [[2, 6.3], [6, 6.3], [6, 6.8], [2, 6.8]]}\n    - {type: lawn, points: [[-10, -10], [18, -10], [18, 16], [-10, 16]]}';
  const r = study(HOUSE('', north)), by = (n: string) => r.places.find((p) => p.name === n)!;
  expect(by('North').months[FEB]).toBe(0);
  expect(by('North').season).toBeLessThan(by('Border').season / 2 + 2);
  expect(by('Lawn')).toMatchObject({ kind: 'lawn', area: 728 });
  expect(by('Lawn').least).toBeGreaterThan(0);              // no point of it inside the house
  expect(study(HOUSE('', north), { lawns: false }).places.map((p) => p.kind)).toEqual(['bed', 'bed']);
  const near = [{ p: [[-5, -14], [11, -14], [11, -10], [-5, -10]] as P2[], h: 8 }] as NonNullable<Parameters<typeof gardenSun>[2]>['neighbours'];
  const dark = study(HOUSE(), { neighbours: near });
  expect(dark.obstructions).toContain('neighbours');
  expect(dark.places[0]!.season).toBeLessThan(by('Border').season - 4);
});

test('south of the equator the growing season and the leaves turn', () => {
  const r = gardenSun(loadHouse(HOUSE()).house, { latitude: -35, longitude: 149, north: 0 }, { year: 2026 });
  expect(r.season).toEqual([11, 12, 1, 2]);
  expect(r.sun_up[0]!).toBeGreaterThan(r.sun_up[6]!);
});

test('the classes: six hours, two of them in the middle of the day, and three', () => {
  expect([6, 5.9, 3, 2.9, 0].map((h) => sunClass(h, 2))).toEqual(['full_sun', 'part_shade', 'part_shade', 'shade', 'shade']);
  expect([sunClass(9, 1.9), sunClass(9, 2), sunClass(2.9, 0)]).toEqual(['part_shade', 'full_sun', 'shade']);
});

test('the north side of a low house: over six hours of low sun, and still part shade; the other sides are full sun', () => {
  const bed = (name: string, x0: number, y0: number, x1: number, y1: number) => `    - {type: bed, name: ${name}, points: [[${x0}, ${y0}], [${x1}, ${y0}], [${x1}, ${y1}], [${x0}, ${y1}]]}`;
  const text = HOUSE('', [bed('North', 1, 6.2, 7, 7.2), bed('East', 8.2, 1, 9.2, 5), bed('West', -1.2, 1, -0.2, 5), bed('South', 1, -1, 7, -0.2)].join('\n'));
  const r = study(text), by = (n: string) => r.places.find((p) => p.name === n)!;
  expect(by('North').season).toBeGreaterThanOrEqual(6);
  expect(by('North')).toMatchObject({ midday: 0, class: 'part_shade' });
  for (const n of ['East', 'West', 'South', 'Border']) expect(by(n).class).toBe('full_sun');
  expect(by('East').midday).toBeWithin(3, 4.5);        // half of the middle of the day, well clear of the limit
  expect(by('Border').midday).toBeLessThanOrEqual(6);
  // where the clock is far from the sun the middle of the day is still when the sun is highest
  expect(gardenSun(loadHouse(HOUSE()).house, { latitude: 59.3, longitude: 175, north: 0 }, { year: 2026 }).places[0]!.midday).toBeCloseTo(by('Border').midday, 0);
});

test('single plants: nothing shades itself or its equals, a tree and a high hedge do, and the beds are as without them', () => {
  const things = '{id: a, type: bush, at: [3, -12], r: 0.5}, {id: b, type: bush, at: [3.4, -12], r: 0.5}, {id: t, type: tree, at: [-10, -12], r: 2.5, trunk: 2}';
  const text = HOUSE(things, '    - {id: high, type: hedge, points: [[10, -14], [20, -14]], height: 3}');
  const patch = (id: string, x: number, y: number) => ({ id, points: [[x, y]] as P2[], mid: 0.4, top: 0.75 });
  const r = study(text, { patches: [patch('a', 3, -12), patch('t', -10, -12), patch('x', -10, -11), patch('y', 15, -13.4)] }), by = new Map(r.patches!.map((p) => [p.id, p]));
  const alone = (id: string, x: number, y: number) => study(HOUSE(), { patches: [patch(id, x, y)] }).patches![0]!;
  expect(by.get('a')!.season).toBeGreaterThan(alone('a', 3, -12).season - 1);      // the tree and the hedge far off take a little low sun
  expect(study(HOUSE('{id: a, type: bush, at: [3, -12], r: 0.5}, {id: b, type: bush, at: [3.4, -12], r: 0.5}'), { patches: [patch('a', 3, -12)] }).patches![0]).toEqual(alone('a', 3, -12));
  expect(study(HOUSE('{id: t, type: tree, at: [-10, -12], r: 2.5, trunk: 2}'), { patches: [patch('t', -10, -12)] }).patches![0]!.plants_take).toBe(0);
  expect(by.get('x')!.plants_take).toBeGreaterThan(2);
  expect(by.get('y')!.season).toBeLessThan(by.get('a')!.season - 3);
  expect(r.places).toEqual(study(text).places);
  expect(study(text).patches).toBeUndefined();
});

test('points over an outline, a bent one too, and a hedge without its gates', () => {
  const l: P2[] = [[0, 0], [10, 0], [10, 0.5], [0.5, 0.5], [0.5, 10], [0, 10]], pts = spread(l, 12);
  expect(pts.length).toBeGreaterThanOrEqual(7);
  expect(pts.some(([x]) => x > 5) && pts.some(([, y]) => y > 5)).toBe(true);
  expect(spread([[0, 0], [6, 0], [6, 1], [0, 1]], 12).length).toBeWithin(10, 19);
  expect(stretches([[0, 0], [10, 0]], false, [{ at: 5, width: 2 }])).toEqual([[[0, 0], [4, 0]], [[6, 0], [10, 0]]]);
  expect(stretches([[0, 0], [4, 0], [4, 4]], true)).toHaveLength(3);
});

test('windows and terraces are as before: trees and hedges do not shade them', () => {
  const bare = loadHouse(HOUSE()), green = loadHouse(HOUSE(`{type: tree, at: [3, -4], r: 2.5, trunk: 2}`, '    - {type: hedge, points: [[-1, -3.5], [9, -3.5]], height: 3}'));
  const place = { ...PLACE, tz: 1 };
  expect(studyDay(green.house, '2026-06-21', place)).toEqual(studyDay(bare.house, '2026-06-21', place));
  const days = (l: typeof bare) => sunTable(l.house, l.document.raw(), { now: '2026-06-01T00:00:00Z' })!;
  expect(days(green).elements).toEqual(days(bare).elements);
  expect(days(green).obstructions).toEqual(['walls', 'roofs']);
});

test('home-studio sun --beds: a table that says it is modelled, and --json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-beds-'));
  try {
    const file = join(dir, 'house.yaml');
    writeFileSync(file, HOUSE(TREE('birch')));
    const run = (...args: string[]) => Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'sun', file, '--beds', ...args]);
    const text = run('--year', '2026').stdout.toString();
    expect(text).toContain('modelled under a clear sky from what is drawn, not measured');
    expect(text).toMatch(/Border .*full sun.*trees, bushes and hedges take/);
    expect(text).toContain('in the way: walls, roofs, trees');
    expect(text).toMatch(/Border .*full sun; \d\.\d h of it round noon/);
    expect(text).toContain('at least 2 of them in the 6 hours round noon by the sun');
    const j = JSON.parse(run('--year', '2026', '--json').stdout.toString());
    expect(j).toMatchObject({ version: 1, basis: 'modelled', year: 2026, season: [5, 6, 7, 8], full_sun: 6, part_shade: 3, midday_full_sun: 2, midday: 6, places: [{ id: 'site:bed:border', class: 'full_sun' }] });
    expect(run('--year', 'soon').exitCode).toBe(2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
