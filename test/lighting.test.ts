// #386: walls block light on the lux grid (windows, passages and open doors let it through), and LED strips and
// lighting keys are set with lamp.add / lamp.set, keeping comments, ids, bindings and the export.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { floorLight, lightingReport, lightingText, loadForLighting } from '../src/core/lighting.ts';
import { floorBlockers, rayBlocked } from '../src/geom/light-blocking.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';

/** Two 4 x 4 rooms; a lamp in the west one, `openings` in the wall between. */
const house = (openings = '', between = '{from: [4, 0], to: [4, 4]') => `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - ${between}${openings ? `, openings: [${openings}]` : ''}}
    rooms:
      - {key: west, name: West, rects: [[0.1, 0.1, 3.94, 3.9]]}
      - {key: east, name: East, rects: [[4.06, 0.1, 7.9, 3.9]]}
    lamps:
      - {entity: light.a, kind: ceiling, at: [2, 2], lumens: 1000}   # over the table
`;
const east = (yaml: string) => lightingReport(loadForLighting(yaml), { plane: 0.8 }).rooms.find((r) => r.room === 'east')!;

describe('walls block light', () => {
  test('a solid wall leaves the next room dark, with nothing to report', () => {
    expect(east(house()).lux).toBeNull();
    expect(lightingText(lightingReport(loadForLighting(house())))).toContain('main/east: East');
  });
  test('an open passage and an open door let light through; a closed door does not', () => {
    const passage = east(house('{type: open, offset: 1.5, width: 1}'));
    expect(passage.lux!.max).toBeGreaterThan(5);
    expect(passage.lux!.min).toBeLessThan(passage.lux!.max / 5);
    expect(passage.lamps).toBe(0);
    expect(lightingText(lightingReport(loadForLighting(house('{type: open, offset: 1.5, width: 1}'))))).toContain('light from other rooms only');
    expect(east(house('{type: door, offset: 1.5, width: 1, door: {open: 90}}')).lux!.max).toBeGreaterThan(5);
    expect(east(house('{type: door, offset: 1.5, width: 1}')).lux).toBeNull();
  });
  test('a window passes light only between its sill and head', () => {
    const f = loadHouse(house('{type: window, offset: 1.5, width: 1, sill: 1.0, head: 2.0}')).house.floors[0]!;
    const walls = floorBlockers(f);
    expect(rayBlocked([3, 2, 1.5], [5, 2, 1.5], walls)).toBe(false);
    expect(rayBlocked([3, 2, 0.8], [5, 2, 0.8], walls)).toBe(true);    // below the sill
    expect(rayBlocked([3, 2, 2.2], [5, 2, 2.2], walls)).toBe(true);    // above the head
    expect(rayBlocked([3, 0.5, 1.5], [5, 0.5, 1.5], walls)).toBe(true); // beside it
    expect(rayBlocked([3, 2, 2.4], [5, 2, 0.4], walls)).toBe(false);   // slanting through
  });
  test('an angled wall blocks, and its passage lets through', () => {
    const at = (openings: string) => east(house(openings, '{from: [3.8, 0], to: [4.2, 4]'));
    expect(at('').lux?.max ?? 0).toBeLessThan(at('{type: open, offset: 1.5, width: 1}').lux!.max);
  });
  test('the grid keeps out of walls and the own room is unshaded', () => {
    const f = loadHouse(house()).house.floors[0]!;
    const light = floorLight(f, { plane: 0.8 });
    const west = light.rooms[0]!;
    expect(west.cells.length).toBe(west.values.length);
    expect(Math.min(...west.values)).toBeGreaterThan(0);
  });
});

describe('strips and lighting keys', () => {
  const doc = () => HouseDocument.parse(house());
  const run = (d: HouseDocument, ...c: Record<string, unknown>[]) => applyCommands(d, c as EditCommand[]);
  const lamps = (d: HouseDocument) => (d.raw() as any).floors[0].lamps;

  test('a strip is added with points and set, and a lamp takes its output, colour and beam', () => {
    const d = doc();
    const id = String(run(d, { op: 'lamp.add', floor: 'main', kind: 'strip', points: [[5, 1], [7, 1]], lm_m: 400, kelvin: 2700 })[0]!.id);
    run(d, { op: 'lamp.set', id, entity: 'light.cove', dir: 'out', out: 'n', z: 2.3 });
    expect(lamps(d)[1]).toEqual({ kind: 'strip', points: [[5, 1], [7, 1]], lm_m: 400, kelvin: 2700, entity: 'light.cove', z: 2.3, dir: 'out', out: 'n' });
    const a = loadHouse(d.toString()).house.floors[0]!.lamps[0]!.uid;
    run(d, { op: 'lamp.set', id: a, lumens: 1500, beam: 90, profile: 'downlight-60' });
    expect(lamps(d)[0]).toEqual({ entity: 'light.a', kind: 'ceiling', at: [2, 2], lumens: 1500, beam: 90, profile: 'downlight-60' });
    expect(d.toString()).toContain('# over the table');
    expect(loadHouse(d.toString()).house.floors[0]!.lamps[0]!.uid).toBe(a);
    expect(validate(d.raw()).filter((p: any) => p.severity !== 'warning')).toEqual([]);
    expect(east(d.toString()).lux!.avg).toBeGreaterThan(0);
    run(d, { op: 'lamp.set', id: a, profile: null, beam: null });
    expect(lamps(d)[0]).toEqual({ entity: 'light.a', kind: 'ceiling', at: [2, 2], lumens: 1500 });
  });
  test('refusals leave the file alone', () => {
    const d = doc(), before = d.toString();
    const a = loadHouse(before).house.floors[0]!.lamps[0]!.uid;
    for (const c of [{ op: 'lamp.add', floor: 'main', kind: 'strip', points: [[5, 1]] }, { op: 'lamp.set', id: a, lumens: -1 }, { op: 'lamp.set', id: a, kelvin: 100 },
      { op: 'lamp.set', id: a, profile: 'nope' }, { op: 'lamp.set', id: a, dir: 'up' }, { op: 'lamp.set', id: a, kind: 'strip' }])
      expect(() => run(d, c)).toThrow();
    expect(d.toString()).toBe(before);
  });
});

describe('reflected light at the work plane (#634)', () => {
  test('a 12 m2 room with a 2500 lm lamp lands at about 150-250 lx on average, and the default plane is 0.8 m', () => {
    const y = `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0], outer: true}
      - {from: [4, 0], to: [4, 3], outer: true}
      - {from: [4, 3], to: [0, 3], outer: true}
      - {from: [0, 3], to: [0, 0], outer: true}
    rooms:
      - {key: r, name: Living room, rects: [[0.1, 0.1, 3.9, 2.9]]}
    lamps:
      - {entity: light.a, kind: ceiling, at: [2, 1.5], lumens: 2500}
`;
    const r = lightingReport(loadForLighting(y)).rooms[0];
    expect(r.lux!.avg).toBeGreaterThan(150);
    expect(r.lux!.avg).toBeLessThan(250);
    const direct = lightingReport(loadForLighting(y.replace('lumens: 2500', 'lumens: 2500')), { plane: 0.8 }).rooms[0];
    expect(direct.lux!.avg).toBeCloseTo(r.lux!.avg, 5);
  });
});
