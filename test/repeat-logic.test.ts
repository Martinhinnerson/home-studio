// Repeating anything along a line (#854): what can be repeated, where the copies go, their names, and that the
// commands keep shapes, drop every Home Assistant binding and can share a component.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/index.ts';
import { uids } from '../src/core/normalize.ts';
import { applyCommands } from '../src/app/commands.ts';
import { alikeCommands, canKeepAlike, copyCommands, fillOffsets, firstSpacing, MAX_COPIES, originOf, repeatThings, rowOffsets, type Path } from '../src/app/repeat-logic.ts';

const HOUSE = `house: Repeat
site:
  features:
    - {type: deck, name: Deck, z: 0.2, material: oak, points: [[0, 6], [0.3, 6], [0.3, 9], [0, 9]]} # narrow
    - {type: fence, name: Fence, points: [[0, 12], [4, 12]], gates: [{at: 1, width: 1, entity: binary_sensor.gate}]}
    - {type: railing, name: Rail, on: 'site:deck:deck', points: [[0, 6], [0, 9]]}
  outdoor:
    - {id: bush, type: bush, name: Bush 1, at: [8, 8], entity: sensor.soil, installs: [{entity: sensor.soil}]}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [4, 0]}]
    rooms: []
    lamps:
      - {id: hall, kind: ceiling, name: Hall, at: [1, 1], z: 2.3, entity: light.hall}
      - {kind: spots, points: [[2, 1], [2, 2]], entity: light.spots}
    furniture:
      - {id: chair, type: chair, at: [2, 2], rot: 37, confirmed: [position]}
      - {type: chair, at: [3, 2]}
`;
const FEATURE = (i: number): Path => ['site', 'features', i];
const BUSH: Path = ['site', 'outdoor', 0];
const LAMP = (i: number): Path => ['floors', 0, 'lamps', i];
const CHAIR = (i: number): Path => ['floors', 0, 'furniture', i];

function run(paths: Path[], count = 10, spacing = 0.5, angle = 0) {
  const doc = HouseDocument.parse(HOUSE);
  const things = repeatThings(doc.raw(), paths)!;
  const row = rowOffsets(count, spacing, angle, things.length);
  if (!('offsets' in row)) throw new Error(row.problem);
  const changes = applyCommands(doc, copyCommands(doc.raw(), things, row.offsets), false, { maxOps: MAX_COPIES }) as any[];
  return { doc, things, changes, raw: doc.raw() as any };
}

describe('what can be repeated', () => {
  const raw = HouseDocument.parse(HOUSE).raw();
  test('furniture, lamps, garden things, areas and lines, several together', () => {
    expect(repeatThings(raw, [CHAIR(0), LAMP(0), LAMP(1), BUSH, FEATURE(0), FEATURE(1)])!.map((x) => x.uid).length).toBe(6);
  });
  test('not walls, nothing, a mix with a wall, or a railing that stands on a deck', () => {
    expect(repeatThings(raw, [['floors', 0, 'walls', 0]])).toBeNull();
    expect(repeatThings(raw, [])).toBeNull();
    expect(repeatThings(raw, [CHAIR(0), ['floors', 0, 'walls', 0]])).toBeNull();
    expect(repeatThings(raw, [FEATURE(2)])).toBeNull();
  });
});

describe('where the copies go', () => {
  test('a row in a direction', () => {
    expect(rowOffsets(2, 0.4, -90, 1)).toEqual({ offsets: [[0, -0.4], [0, -0.8]] });
    expect(rowOffsets(1, 2, 180, 1)).toEqual({ offsets: [[-2, 0]] });
  });
  test('filling to an end point, by number or by spacing', () => {
    expect(fillOffsets([0, 0], [3, 4], { count: 5 }, 1)).toEqual({ offsets: [[0.6, 0.8], [1.2, 1.6], [1.8, 2.4], [2.4, 3.2], [3, 4]] });
    expect(fillOffsets([0, 0], [0, 1], { spacing: 0.4 }, 1)).toEqual({ offsets: [[0, 0.4], [0, 0.8]] });
    expect(fillOffsets([0, 0], [0, 0.3], { spacing: 0.4 }, 1)).toEqual({ problem: 'short' });
    expect(fillOffsets([1, 1], [1, 1], { count: 2 }, 1)).toEqual({ problem: 'short' });
  });
  test('limits', () => {
    expect(rowOffsets(0, 1, 0, 1)).toEqual({ problem: 'count' });
    expect(rowOffsets(1.5, 1, 0, 1)).toEqual({ problem: 'count' });
    expect(rowOffsets(1, 0, 0, 1)).toEqual({ problem: 'spacing' });
    expect(rowOffsets(MAX_COPIES + 1, 1, 0, 1)).toEqual({ problem: 'many' });
    expect(rowOffsets(101, 1, 0, 2)).toEqual({ problem: 'many' });
    expect(fillOffsets([0, 0], [100, 0], { spacing: 0.1 }, 1)).toEqual({ problem: 'many' });
  });
  test('the origin of a set and the first spacing', () => {
    const raw = HouseDocument.parse(HOUSE).raw();
    expect(originOf(repeatThings(raw, [CHAIR(0)])!)).toEqual([2, 2]);
    expect(firstSpacing(repeatThings(raw, [CHAIR(0)])!)).toBe(0.6);
    expect(firstSpacing(repeatThings(raw, [FEATURE(1)])!)).toBe(4);
  });
});

describe('the copies', () => {
  test('a narrow deck ten times keeps its shape', () => {
    const { raw } = run([FEATURE(0)]);
    const copies = raw.site.features.slice(3);
    expect(copies.length).toBe(10);
    expect(copies.map((d: any) => d.name)).toEqual(Array.from({ length: 10 }, (_, i) => `Deck ${i + 2}`));
    expect(copies[9].points).toEqual([[5, 6], [5.3, 6], [5.3, 9], [5, 9]]);
    expect(copies[9].z).toBe(0.2);
    expect(new Set(uids(raw).values()).size).toBe(uids(raw).size);
  });
  test('a bush and a lamp: new ids, numbered names, no binding or history', () => {
    const { raw } = run([BUSH, LAMP(0)]);
    const bushes = raw.site.outdoor.slice(1), lamps = raw.floors[0].lamps.slice(2);
    expect([bushes.length, lamps.length]).toEqual([10, 10]);
    expect(bushes[0]).toMatchObject({ name: 'Bush 2', at: [8.5, 8] });
    expect(new Set([...bushes, ...lamps].map((x: any) => x.id)).size).toBe(20);
    for (const x of [...bushes, ...lamps]) {
      expect(x.entity).toBeUndefined();
      expect(x.installs).toBeUndefined();
    }
    expect(lamps[0].z).toBe(2.3);
  });
  test('a lamp of points and a gate with a sensor', () => {
    const { raw } = run([LAMP(1), FEATURE(1)], 1, 1, 90);
    expect(raw.floors[0].lamps.at(-1).points).toEqual([[2, 2], [2, 3]]);
    expect(raw.floors[0].lamps.at(-1).entity).toBeUndefined();
    expect(raw.site.features.at(-1).gates).toEqual([{ at: 1, width: 1 }]);
    expect(raw.site.features[1].gates[0].entity).toBe('binary_sensor.gate');
  });
  test('the confirmed source is left as it is, its copy is unmarked', () => {
    const { raw } = run([CHAIR(0)], 1);
    expect(raw.floors[0].furniture[0].confirmed).toEqual(['position']);
    expect(raw.floors[0].furniture.at(-1).confirmed).toBeUndefined();
  });
  test('two hundred at once', () => {
    const { raw } = run([BUSH], MAX_COPIES, 0.1);
    expect(raw.site.outdoor.length).toBe(MAX_COPIES + 1);
  }, 60000);
});

describe('keep them alike', () => {
  const alike = (paths: Path[]) => {
    const { doc, things, changes } = run(paths, 3, 1);
    expect(canKeepAlike(HouseDocument.parse(HOUSE).raw(), things)).toBe(true);
    const ids = things.map((_, j) => changes.filter((c) => c.op === 'item.copy').filter((__, i) => i % things.length === j).map((c) => c.id));
    applyCommands(doc, alikeCommands(doc.raw(), things, ids), false, { maxOps: MAX_COPIES });
    doc.house();
    return doc.raw() as any;
  };
  test('a deck, a bush, a ceiling lamp and an unnamed chair each share one component with their copies', () => {
    const raw = alike([FEATURE(0), BUSH, LAMP(0), CHAIR(1)]);
    expect(Object.keys(raw.components).length).toBe(4);
    for (const list of [raw.site.features.filter((f: any) => f.type === 'deck'), raw.site.outdoor, raw.floors[0].lamps.filter((l: any) => l.name?.startsWith('Hall'))]) {
      expect(list.length).toBe(4);
      expect(new Set(list.map((x: any) => x.component)).size).toBe(1);
      expect(list[0].component).toBeDefined();
    }
    expect(raw.site.features[0]).toMatchObject({ name: 'Deck', points: [[0, 6], [0.3, 6], [0.3, 9], [0, 9]] });
    expect(raw.components[raw.site.features[0].component]).toMatchObject({ material: 'oak', z: 0.2 });
    expect(raw.site.outdoor[0].entity).toBe('sensor.soil');
    expect(raw.floors[0].furniture.filter((x: any) => x.component).length).toBe(4);
  });
  test('a fence with a gate shares its look, never its gates', () => {
    const raw = alike([FEATURE(1)]);
    expect(JSON.stringify(raw.components)).not.toContain('binary_sensor');
    expect(raw.site.features[1].gates[0].entity).toBe('binary_sensor.gate');
  });
  test('not offered for a confirmed thing', () => {
    const raw = HouseDocument.parse(HOUSE).raw();
    expect(canKeepAlike(raw, repeatThings(raw, [CHAIR(0)])!)).toBe(false);
  });
});
