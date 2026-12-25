// #553 · a detached building's floor root says so (extras building), so the viewer keeps it in every floor view
// instead of leaving the hole its footprint cuts in the lawn
import { expect, test } from 'bun:test';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build } from '../src/build.ts';

test('the floor root of a detached building carries building: true, the house floors do not', async () => {
  const raw = HouseDocument.parse(`house: Yard
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [6, 0], outer: true}, {from: [6, 0], to: [6, 5], outer: true}, {from: [6, 5], to: [0, 5], outer: true}, {from: [0, 5], to: [0, 0], outer: true}]
    rooms: [{key: hall, rects: [[0, 0, 6, 5]]}]
  - id: shed
    building: Shed
    z: 0
    walls: [{from: [10, 0], to: [13, 0], outer: true}, {from: [13, 0], to: [13, 3], outer: true}, {from: [13, 3], to: [10, 3], outer: true}, {from: [10, 3], to: [10, 0], outer: true}]
    rooms: [{key: shed, rects: [[10, 0, 13, 3]]}]
`).raw();
  const r = await build(normalize(raw), { readFile: async () => { throw Error('no models'); }, now: new Date(0) });
  const by = (k: string) => r.nodes.find((n) => n.extras?.floor === k)!;
  expect(by('shed').extras?.building).toBe(true);
  expect(by('ground').extras?.building).toBeUndefined();
  // #597: which building, in the model and in twin.json
  expect(by('shed').extras?.building_name).toBe('Shed');
  expect(by('ground').extras?.building_name).toBeUndefined();
  const floors = r.twin.floors as Record<string, { building?: string }>;
  expect(floors.shed!.building).toBe('Shed');
  expect('building' in floors.ground!).toBe(false);
});
