// A changed ceiling height (#775): walls written at the old ceiling follow, others stay and are named, confirmed
// ones stay, and the floor above is reported when the two no longer meet.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument } from '../src/app/document.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { floorLevelGap } from '../src/core/ops/floor-height.ts';
import { buildFloor, floorOptions } from '../src/geom/floor.ts';
import { floorReached } from '../src/geom/stairwell.ts';
import { stairFindings } from '../src/core/inspect/stairs.ts';
import { Materials } from '../src/geom/materials.ts';
import { toWire, type WireNode } from '../src/app/wire.ts';

const HOUSE = `house: Two floors
floors:
  - id: basement
    z: -2.7
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}              # no height of its own
      - {from: [8, 0], to: [8, 6], outer: true, top: 2.5}    # written out by an import
      - {from: [8, 6], to: [0, 6], outer: true, top: 2.1}    # a lower bay
      - {from: [0, 6], to: [0, 0], outer: true, top: 2.5, confirmed: [height]}
  - id: ground
    name: Main floor
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
  - id: upper
    z: 2.7
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
`;
const run = (doc: HouseDocument, c: Record<string, unknown>) => applyCommands(doc, [c as unknown as EditCommand])[0] as any;
const tops = (doc: HouseDocument) => (doc.raw() as any).floors[0].walls.map((w: any) => w.top);

describe('floor.set height', () => {
  test('walls written at the old ceiling follow; lower and confirmed ones stay and are named', () => {
    // a confirmed wall without its own top would refuse the whole change; this one has its own, so it stays
    const doc = HouseDocument.parse(HOUSE);
    const r = run(doc, { op: 'floor.set', floor: 'basement', height: 2.7 });
    expect(tops(doc)).toEqual([undefined, 2.7, 2.1, 2.5]);
    expect(r.walls.followed.map((w: any) => w.wall)).toEqual([1]);
    expect(r.walls.kept.map((w: any) => [w.wall, w.top, w.side])).toEqual([[2, 2.1, 'north']]);
    expect(r.walls.confirmed.map((w: any) => w.wall)).toEqual([3]);
    expect(doc.toString()).toContain('# written out by an import');
    const built = doc.house({ dir: '.' }).floors[0]!;
    expect(built.height).toBe(2.7);
    expect(built.walls.map((w) => w.top ?? built.height)).toEqual([2.7, 2.7, 2.1, 2.5]);
  });

  test('the house\'s usual ceiling height does the same for floors without their own', () => {
    const doc = HouseDocument.parse(HOUSE.replace('    height: 2.5\n', ''));
    const r = run(doc, { op: 'house.set', defaults: { height: 2.7 } });
    expect(tops(doc)).toEqual([undefined, 2.7, 2.1, 2.5]);
    expect(r.walls.followed).toHaveLength(1);
  });

  const gapOf = (doc: HouseDocument, id: string) => floorLevelGap(doc.raw(), doc.house({ dir: '.' }), id);
  const levels = (doc: HouseDocument) => (doc.raw() as any).floors.map((f: any) => f.z);

  test('the floor above: a floor structure is no fault, up to 0.5 m', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(gapOf(doc, 'basement')).toBeNull();                 // 0.2 m between
    for (const height of [2.2, 2.7]) { run(doc, { op: 'floor.set', floor: 'basement', height }); expect(gapOf(doc, 'basement')).toBeNull(); }
  });

  test('a cellar moves itself, lowered or raised; the ground floor stays', () => {
    const doc = HouseDocument.parse(HOUSE);
    const low = run(doc, { op: 'floor.set', floor: 'basement', height: 1.6 }).level;
    expect([low.subject.floor, low.moves, low.gap, low.by, low.leaves]).toEqual(['basement', ['basement'], 1.1, 0.9, 0.2]);
    expect(levels(doc)).toEqual([-2.7, 0, 2.7]);               // never moved without being asked
    applyCommands(doc, low.commands);
    expect(levels(doc)).toEqual([-1.8, 0, 2.7]);
    expect(gapOf(doc, 'basement')).toBeNull();
    const high = run(doc, { op: 'floor.set', floor: 'basement', height: 2 }).level;
    expect([high.subject.floor, high.gap, high.by]).toEqual(['basement', -0.2, -0.4]);
    applyCommands(doc, high.commands);
    expect(levels(doc)).toEqual([-2.2, 0, 2.7]);
  });

  test('over the base floor the next floor and those above move', () => {
    const doc = HouseDocument.parse(HOUSE);
    const up = run(doc, { op: 'floor.set', floor: 'ground', height: 2.9 }).level;
    expect([up.subject.floor, up.moves, up.by]).toEqual(['upper', ['upper'], 0.4]);
    applyCommands(doc, up.commands);
    expect(levels(doc)).toEqual([-2.7, 0, 3.1]);
  });

  test('the gap there was is left: flush stays flush, 0.25 m stays, a wrong one gets a stair\'s 0.2 m', () => {
    for (const [z, keep] of [[-2.5, 0], [-2.75, 0.25], [-3, 0.5]] as const) {
      const doc = HouseDocument.parse(HOUSE.replace('    z: -2.7\n', `    z: ${z}\n`));
      const g = run(doc, { op: 'floor.set', floor: 'basement', height: 1.6 }).level;
      expect(g.leaves).toBe(keep);
      applyCommands(doc, g.commands);
      expect(levels(doc)[0]).toBeCloseTo(-1.6 - keep, 6);
    }
    const doc = HouseDocument.parse(HOUSE.replace('    z: -2.7\n', '    z: -5\n'));      // 2.5 m between already
    expect(run(doc, { op: 'floor.set', floor: 'basement', height: 2.4 }).level.leaves).toBe(0.2);
    expect(floorLevelGap(doc.raw(), doc.house({ dir: '.' }), 'basement')!.leaves).toBe(0.2);
  });

  test('raised into the floor above: the earlier gap comes back', () => {
    const doc = HouseDocument.parse(HOUSE);
    const g = run(doc, { op: 'floor.set', floor: 'ground', height: 3 }).level;    // 0.2 m between until now
    expect([g.gap, g.leaves, g.by]).toEqual([-0.3, 0.2, 0.5]);
    applyCommands(doc, g.commands);
    expect(levels(doc)).toEqual([-2.7, 0, 3.2]);
  });

  test('a default stair ends at the ground floor again after the move, with nothing for the house check', () => {
    const doc = HouseDocument.parse(HOUSE.replace('  - id: ground\n', '    stairs:\n      - {rect: [1, 1, 2, 4.5], up: n}\n  - id: ground\n'));
    const top = () => stairFindings(doc.house({ dir: '.' })).filter((f) => f.key.endsWith(':top'));
    expect(top()).toEqual([]);
    const g = run(doc, { op: 'floor.set', floor: 'basement', height: 2.1 }).level;
    expect(top()).toHaveLength(1);
    applyCommands(doc, g.commands);
    expect(stairFindings(doc.house({ dir: '.' }))).toEqual([]);
    const f = doc.house({ dir: '.' }).floors[0]!;
    expect(f.z + f.height + 0.2).toBeCloseTo(0, 6);
  });

  const TWO = `house: Two cellars
floors:
  - {id: deep, z: -5.4, height: 2.5, walls: &w [{from: [0, 0], to: [6, 0]}, {from: [6, 0], to: [6, 5]}]}
  - {id: cellar, z: -2.7, height: 2.5, walls: *w}
  - {id: ground, z: 0, height: 2.5, walls: *w}
  - {id: shed-cellar, building: Shed, z: -2.6, height: 2.4, walls: &s [{from: [10, 0], to: [13, 0]}, {from: [13, 0], to: [13, 3]}]}
  - {id: shed, building: Shed, z: 0, height: 2.4, walls: *s}
`;
  test('two cellar levels: the floor changed goes with those under it', () => {
    const doc = HouseDocument.parse(TWO);
    const upper = run(doc, { op: 'floor.set', floor: 'cellar', height: 1.9 }).level;
    expect([upper.subject.floor, upper.moves, upper.by]).toEqual(['cellar', ['deep', 'cellar'], 0.6]);
    applyCommands(doc, upper.commands);
    expect(levels(doc)).toEqual([-4.8, -2.1, 0, -2.6, 0]);
    const lower = run(doc, { op: 'floor.set', floor: 'deep', height: 3 }).level;
    expect([lower.subject.floor, lower.moves, lower.by]).toEqual(['deep', ['deep'], -0.5]);
    applyCommands(doc, lower.commands);
    expect(levels(doc)).toEqual([-5.3, -2.1, 0, -2.6, 0]);
  });

  test('a detached building with a cellar moves only its own cellar', () => {
    const doc = HouseDocument.parse(TWO);
    const g = run(doc, { op: 'floor.set', floor: 'shed-cellar', height: 1.8 }).level;
    expect([g.next.floor, g.moves, g.by]).toEqual(['shed', ['shed-cellar'], 0.6]);
    applyCommands(doc, g.commands);
    expect(levels(doc)).toEqual([-5.4, -2.7, 0, -2, 0]);
  });

  test('a stair from the cellar follows the ceiling; after the move it arrives 0.2 m above the floor', () => {
    const doc = HouseDocument.parse(HOUSE.replace('  - id: ground\n', '    stairs:\n      - {rect: [1, 1, 2, 4.5], up: n}\n      - {rect: [3, 1, 4, 4.5], up: n, rise: 2.7}\n  - id: ground\n'));
    const reach = () => { const h = doc.house({ dir: '.' }); return h.floors[0]!.stairs.map((s) => floorReached(h.floors, 0, s)); };
    expect(reach()).toEqual([1, 1]);
    const g = run(doc, { op: 'floor.set', floor: 'basement', height: 1.6 }).level;
    expect(reach()).toEqual([-1, 1]);                          // lowered, not yet moved
    applyCommands(doc, g.commands);
    expect(reach()).toEqual([1, -1]);                          // the stair with its own rise now climbs past the floor
  });

  test('a confirmed level is named, for whichever floors would move; floors beside each other are left alone', () => {
    const doc = HouseDocument.parse(TWO.replace('{id: deep, z: -5.4,', '{id: deep, confirmed: [z], z: -5.4,'));
    expect(run(doc, { op: 'floor.set', floor: 'cellar', height: 1.9 }).level.confirmed).toEqual(['deep']);
    const above = HouseDocument.parse(HOUSE.replace('    z: 2.7\n', '    z: 2.7\n    confirmed: [z]\n'));
    expect(run(above, { op: 'floor.set', floor: 'ground', height: 2.9 }).level.confirmed).toEqual(['upper']);
    const split = HouseDocument.parse(`house: Split
floors:
  - {id: low, z: 0, height: 2.5, walls: [{from: [0, 0], to: [4, 0]}, {from: [4, 0], to: [4, 4]}]}
  - {id: half, z: 1.2, height: 2.5, walls: [{from: [4, 0], to: [8, 0]}, {from: [8, 0], to: [8, 4]}]}
`);
    expect(floorLevelGap(split.raw(), split.house({ dir: '.' }), 'low')).toBeNull();
  });

  test('no example house is reported', () => {
    for (const name of ['small-villa', 'bungalow', 'hillside-house', 'city-apartment']) {
      const doc = HouseDocument.parse(readFileSync(join(import.meta.dir, '../examples', name, 'house.yaml'), 'utf8'));
      const h = doc.house({ dir: '.' });
      for (const f of h.floors) expect([name, f.id, floorLevelGap(doc.raw(), h, f.id)]).toEqual([name, f.id, null]);
    }
  });
});

describe('the façade and the floor above', () => {
  const house = (z: number, more = '') => HouseDocument.parse(`house: Basement
floors:
  - id: basement
    z: ${z}
    height: 2.5
    facade: concrete
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true${more}}
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
`).house({ dir: '.' });
  /** The highest point of the built walls of a floor, above it. */
  const built = (h: ReturnType<typeof house>, i: number) => {
    const f = h.floors[i]!;
    let top = -Infinity;
    const walk = (n: WireNode, wall: boolean, z: number) => {
      const is = wall || n.name.startsWith('Wall'), at = z + (n.loc?.[2] ?? 0);
      if (is) for (const g of n.groups ?? []) for (let k = 2; k < g.pos.length; k += 3) top = Math.max(top, g.pos[k]! + at);
      for (const c of n.children ?? []) walk(c, is, at);
    };
    for (const n of buildFloor(f, h, new Materials(h.materials), floorOptions(h, i)).objects) walk(toWire(n), false, 0);
    return Math.round((top - f.z) * 1000) / 1000;
  };

  test('reaches it across a floor structure of up to 0.5 m', () => {
    for (const z of [-2.7, -3]) {                              // 0.2 and exactly 0.5 between
      const h = house(z);
      expect(floorOptions(h, 0).skinTop).toBeCloseTo(-z, 6);
      expect(built(h, 0)).toBeCloseTo(-z, 2);
    }
  });

  test('stops at the ceiling over a wider gap, unless a wall has its own top', () => {
    const h = house(-3.1);                                     // 0.6 m between
    expect(floorOptions(h, 0).skinTop).toBe(2.5);
    expect(built(h, 0)).toBeCloseTo(2.5, 2);
    expect(built(house(-3.1, ', top: 3.1'), 0)).toBeCloseTo(3.1, 2);
  });

  test('a floor beside, at a split level, is reached only across a floor structure and is not reported', () => {
    const split = (z: number) => HouseDocument.parse(`house: Split
floors:
  - {id: low, z: 0, height: 2.5, walls: [{from: [0, 0], to: [4, 0], outer: true}, {from: [4, 0], to: [4, 4], outer: true}]}
  - {id: half, z: ${z}, height: 2.5, walls: [{from: [4, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 4], outer: true}]}
`);
    for (const [z, top] of [[1.2, 1.2], [2.8, 2.8], [3.4, 2.5]] as const) {
      const doc = split(z), h = doc.house({ dir: '.' });
      expect(floorOptions(h, 0).skinTop).toBe(top);
      expect(built(h, 0)).toBeCloseTo(2.5 > top ? 2.5 : top, 2);
      expect(floorLevelGap(doc.raw(), h, 'low')).toBeNull();
    }
  });
});
