// The area totals (#882) against a made-up house worked out by hand. The rules and their sources: src/geom/area-totals.ts.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { builtOnly } from '../src/core/house-parts.ts';
import { schedules } from '../src/core/schedules.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { areaTotals, askAbout, highFloor } from '../src/geom/area-totals.ts';
import { applyCommands } from '../src/app/commands.ts';

// Walls on centre lines 10 x 8 m, outer 0.3 thick, inner 0.12: outside 10.3 x 8.3 = 85.49 m², inside 9.7 x 7.7 = 74.69 m².
const RING = `      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
`;
// The ground is the plane z = 0.35 (y - 2) - 2.4: at the basement's floor (10 cm let by) at y = 2, just under the ground floor behind.
const SLOPE = '  terrain: {corners: [-10.1, -10.1, 7.4, 7.4], tension: 0, step: 1}\n';
interface Opts { garage?: string; terrain?: boolean; roofs?: string; ground?: string; parts?: string }
const yaml = (o: Opts = {}) => `house: Sums
site:
  plot: [-20, -20, 30, 30]
  grade: 0
${o.terrain === false ? '' : SLOPE}floors:
  - id: cellar
    z: -2.5
    height: 2.3
    walls:
${RING}    rooms:
      - {key: store, name: Store, rects: [[0, 0, 10, 8]]}
  - id: ground
    z: 0
    height: 2.5
    walls:
${RING}      - {id: mid, from: [7, 0], to: [7, 8]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 7, 8]]}
      - {key: garage, name: Garage, rects: [[7, 0, 10, 8]]${o.garage ?? ', counts_as: secondary'}}
    stairs:
      - {rect: [1, 5, 4, 6], up: e, rise: 2.8}
${o.ground ?? ''}  - id: upper
    z: 2.8
    height: 2.5
    ceiling: {knee: 0.7}
    walls:
${RING}    rooms:
      - {key: loft, name: Loft, rects: [[0, 0, 10, 8]]}
    voids:
      - {rect: [5, 3, 6, 5]}
${o.roofs ?? `  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable, floor: upper, ridge: x, pitch: 45, overhang: 0.4}
      - {name: Terrace, type: flat, floor: ground, rect: [-3.15, 0, -0.15, 4], eave: 2.3, overhang: 0, posts: true}
`}${o.parts ?? ''}`;
const load = (o: Opts = {}) => loadHouse(yaml(o), { lenient: true });
const sums = (o: Opts = {}) => areaTotals(load(o).house)[0]!;
const floor = (o: Opts, id: string) => sums(o).floors.find((f) => f.floor === id)!;

describe('area totals by hand', () => {
  test('a floor with a garage: inner walls count, half to each side', () => {
    const f = floor({}, 'ground');
    // the garage: from the middle of the 0.12 m wall (x = 7) to the outer wall's inside (9.85), 2.85 x 7.7
    expect(f).toEqual({ floor: 'ground', stands: 'above', living: 52.75, secondary: 21.95, gross: 85.49 });
  });
  test('under the roof: 1.90 m and 60 cm more, a stair opening is floor, a void is not', () => {
    // the ceiling is 0.7 m at the walls' outside (y = -0.15) and rises 1 in 1: 1.90 m at 1.2 m in, less 0.6 = 0.6 m in.
    // y from 0.45 to 7.55 = 7.1 m: inside 9.7 x 7.1 = 68.87, outside 10.3 x 7.1 = 73.13; less the void of 1 x 2 m
    expect(floor({}, 'upper')).toEqual({ floor: 'upper', stands: 'above', living: 66.87, secondary: 0, gross: 71.13 });
  });
  test('a basement partly under the ground: living within 6 m of the free wall', () => {
    // the south wall is free, its inside at y = 0.15: 9.7 x 6 living, the last 1.7 m secondary
    expect(floor({}, 'cellar')).toEqual({ floor: 'cellar', stands: 'slope', living: 58.2, secondary: 16.49, gross: 85.49 });
    expect(sums({}).rooms.find((r) => r.key === 'store')!.auto).toBe('both');
  });
  test('on flat ground the same basement is wholly under it, so secondary', () => {
    expect(floor({ terrain: false }, 'cellar')).toMatchObject({ stands: 'under', living: 0, secondary: 74.69 });
  });
  test('the building: sums, and the roofed terrace in the footprint', () => {
    const t = sums();
    expect(t).toMatchObject({ building: null, living: 177.82, secondary: 38.44, gross: 242.11, approximate: [] });
    // 85.49 and the terrace's 3 x 4; the main roof's 0.4 m eaves do not count
    expect(t.footprint).toBe(97.49);
    expect(t.footprintParts).toEqual([{ what: 'roof', name: 'Terrace', area: 12 }]);
    // what limits and setbacks go by stays the outer walls, and the other gross area counts the low floor
    expect(t.limitFootprint).toEqual({ area: 85.49, eaves: false });
    expect(t.wholeGross).toBeCloseTo(3 * 85.49, 2);
  });
});

test('walls not marked as outer that go round the rooms are measured as outer walls', () => {
  const t = areaTotals(loadHouse(yaml().replaceAll(', outer: true', ''), { lenient: true }).house)[0]!, g = t.floors.find((f) => f.floor === 'ground')!;
  // the same ring in the 0.12 m of an inner wall: inside 9.88 x 7.88, the garage from x = 7 to 9.94
  expect(g).toMatchObject({ living: 54.69, secondary: 23.17, gross: 82.17 });
  expect(t.approximate).toEqual([]);
});

describe('what a room counts as', () => {
  test('a room marked secondary moves between the sums, and one not counted leaves both', () => {
    const plain = floor({ garage: '' }, 'ground'), none = floor({ garage: ', counts_as: none' }, 'ground');
    expect(plain).toMatchObject({ living: 74.69, secondary: 0, gross: 85.49 });
    expect(none).toMatchObject({ living: 52.75, secondary: 0, gross: 85.49 });
  });
  test('a garage by name alone is asked about, never guessed', () => {
    const t = sums({ garage: '' });
    expect(askAbout(t).map((r) => r.key)).toEqual(['garage']);
    expect(askAbout(sums())).toEqual([]);
  });
  test('a room set living under the ground is living', () => {
    const l = load({ terrain: false });
    applyCommands(l.document, [{ op: 'room.set', floor: 'cellar', room: 'store', counts_as: 'living' }]);
    expect(areaTotals(l.document.house())[0]!.floors[0]).toMatchObject({ living: 74.69, secondary: 0 });
    applyCommands(l.document, [{ op: 'room.set', floor: 'cellar', room: 'store', counts_as: null }]);
    expect(l.document.toString()).not.toContain('store, name: Store, rects: [[0, 0, 10, 8]], counts_as');
    expect(areaTotals(l.document.house())[0]!.floors[0]).toMatchObject({ living: 0, secondary: 74.69 });
    expect(() => applyCommands(l.document, [{ op: 'room.set', floor: 'cellar', room: 'store', counts_as: 'attic' } as never])).toThrow('counts_as');
  });
  test('only the three words, and a house without the key is built as before', () => {
    expect(() => loadHouse(yaml({ garage: ', counts_as: cellar' }))).toThrow('counts_as');
    expect(load({ garage: '' }).house.floors[1]!.rooms[1]).not.toHaveProperty('counts_as');
    expect(load({ garage: ', counts_as: null' }).house.floors[1]!.rooms[1]).not.toHaveProperty('counts_as');
  });
});

describe('the footprint', () => {
  const one = (roofs: string, extra = '') => areaTotals(loadHouse(`house: One
site: {plot: [-20, -20, 30, 30], grade: 0}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
${RING}    rooms:
      - {key: a, name: A, rects: [[0, 0, 10, 8]]}
${extra}${roofs}`, { lenient: true }).house)[0]!;
  const gable = (o: number) => `  - id: roof\n    kind: roof\n    roofs:\n      - {name: Main, type: gable, ridge: x, pitch: 30, overhang: ${o}}\n`;
  test('eaves count from more than 0.5 m, lower than 3 m', () => {
    expect(one(gable(0.5)).footprint).toBe(85.49);
    expect(one(gable(0.6)).footprint).toBeCloseTo(11.5 * 9.5, 2);
  });
  test('a balcony at 2.8 m counts, one at 3.5 m only when it is more than 1.5 m deep', () => {
    const upper = (z: number, deep: number) => one('', `  - id: upper\n    z: ${z}\n    height: 2.4\n    walls:\n${RING}    rooms: []\n    balconies:\n      - {rect: [2, ${-0.15 - deep}, 5, -0.15], against: n, thickness: 0.18}\n`).footprint;
    expect(upper(2.8, 1)).toBeCloseTo(88.49, 2);
    expect(upper(3.5, 1)).toBe(85.49);
    expect(upper(3.5, 2)).toBeCloseTo(91.49, 2);
  });
});

describe('heights', () => {
  test('a high strip narrower than 60 cm does not count', () => {
    const ridge = (top: number) => highFloor((_x, y) => top - Math.abs(y - 4), [0, 0, 10, 8]);
    expect(ridge(2.1)).toEqual([]);                                    // 0.4 m wide
    const [p] = ridge(2.3);                                            // 0.8 m wide: from 3.0 to 5.0 with the strips
    expect(Math.min(...p!.map((q) => q[1]))).toBeCloseTo(3, 4);
    expect(Math.max(...p!.map((q) => q[1]))).toBeCloseTo(5, 4);
  });
});

describe('where they are shown', () => {
  test('the schedule: a row per building and what each room marked otherwise counts as', () => {
    const l = load(), [s] = schedules(l.document.raw(), l.house, ['areas']);
    expect(s!.columns.map((c) => c.label)).toEqual(['Building', 'Living area m²', 'Secondary area m²', 'Footprint m²', 'Gross area m²']);
    expect(s!.rows.map((r) => r.map((c) => c.v))).toEqual([['Main house', 177.82, 38.44, 97.49, 242.11]]);
    expect(s!.note).toContain('SS 21054');
    expect(s!.note).toContain('Secondary: Garage');
  });
  test('the drawing set has them, in Swedish too', () => {
    const l = load();
    const set = drawingSet(l.house, { raw: l.document.raw(), schedules: true, language: 'sv', date: '2026-01-01' });
    const text = set.svgs.join('');
    for (const word of ['Areor', 'Boarea', 'Biarea', 'Byggnadsarea', 'Bruttoarea', 'Huvudhuset']) expect(text).toContain(word);
  });
  test('a planned part counts until it is taken out, as in the other figures', () => {
    const l = load({ parts: 'house_parts:\n  - {id: p, name: Terrace, members: ["roof.roofs[1]"], built: false}\n' });
    expect(areaTotals(l.house)[0]!.footprint).toBe(97.49);
    expect(areaTotals(builtOnly(l.house))[0]!.footprint).toBe(85.49);
  });
});
