// A kitchen planner project brought into a house (#1025): a made-up project in the planner's own JSON shape (fixtures).
import { expect, test } from 'bun:test';
import { markedElements } from '../src/core/certainty.ts';
import { HouseDocument } from '../src/core/document.ts';
import { fitKitchen, kitchenItems, kitchenOps, piecesInWalls, PlannerError, readPlannerProject } from '../src/io/kitchen-planner.ts';
import type { Rect } from '../src/core/spec.ts';
import { KITCHEN_HOUSE, PROJECT as project } from './fixtures/kitchen-planner.ts';

test('reads each cabinet for what its options say it is, with its size in metres', () => {
  const k = readPlannerProject(JSON.stringify(project));
  expect(k.units.map((u) => u.unit)).toEqual(['base_drawers', 'base_dishwasher', 'base_drawers', 'wall_door', 'tall_fridge', 'worktop']);
  const [sink, , hob, wall, fridge, corner] = k.units;
  expect(sink).toMatchObject({ sink: true, drawers: 2, size: [0.8, 0.62, 0.91], facing: 270 });
  expect(sink!.at).toEqual([0.4, 2.19]);              // the front stands 20 mm out, so the footprint's middle moves 10 mm
  expect(hob).toMatchObject({ hob: true });
  expect(wall).toMatchObject({ z: 1.48, size: [0.8, 0.396, 0.8] });
  expect(fridge).toMatchObject({ facing: 180, size: [0.6, 0.62, 2.28] });
  expect(corner).toMatchObject({ z: 0.88, size: [0.675, 0.675, 0.028] });
  expect(k.left).toEqual(['an accessory without a size of its own', 'a worktop or plinth run (each cabinet draws its own)']);
});

test('fits the kitchen to the room whose walls it was drawn against, turned or not', () => {
  const k = readPlannerProject(JSON.stringify(project));
  // the same room in a house, 10 m east and 5 m north, walls 0.2 m thick
  const walls: Rect[] = [[9.8, 7.5, 13.2, 7.7], [13.0, 4.8, 13.2, 7.7], [9.8, 4.8, 10.0, 7.7]];
  const fit = fitKitchen(k, walls)!;
  expect(fit).toMatchObject({ turn: 0, shift: [10, 5], against: 5, of: 5 });
  const items = kitchenItems(k, fit, { prefix: 'k', material: 'fronts' });
  expect(items[0]).toMatchObject({ type: 'kitchen_unit', id: 'k-1', unit: 'base_drawers', at: [10.4, 7.19], rot: 180, sink: true, material: 'fronts' });
  expect(items[4]).toMatchObject({ unit: 'tall_fridge', rot: 90 });
  // the room turned a quarter: the kitchen turns with it
  const turned = walls.map(([x0, y0, x1, y1]) => [-y1, x0, -y0, x1] as Rect);
  expect(fitKitchen(k, turned)).toMatchObject({ turn: 90, against: 5 });
});

test('a file that is not a planner project is refused', () => {
  expect(() => readPlannerProject('<html>')).toThrow(PlannerError);
  expect(() => readPlannerProject('{"core":{}}')).toThrow(PlannerError);
});

test('the ops for a house: the old units where it lands go first, the new ids are free, names in the house language', () => {
  const k = readPlannerProject(JSON.stringify(project));
  const house = HouseDocument.parse(KITCHEN_HOUSE).house(), floor = house.floors[0]!;
  const fit = fitKitchen(k, floor.walls.map((w) => w.rect))!;
  expect(fit).toMatchObject({ turn: 0, shift: [0.1, 0.1], against: 5 });
  const items = [...floor.furniture, { uid: 'kitchen-1', type: 'box' }];
  const ops = kitchenOps(k, fit, { floor: 'main', items, replace: true, names: (u) => u.unit });
  expect(ops[0]).toEqual({ op: 'item.delete', id: 'old-unit' });
  expect(ops.slice(1).map((o) => o.id)).toEqual(['kitchen2-1', 'kitchen2-2', 'kitchen2-3', 'kitchen2-4', 'kitchen2-5', 'kitchen2-6']);
  expect(ops[1]).toMatchObject({ op: 'item.add', floor: 'main', name: 'base_drawers', at: [0.5, 2.29] });
  expect(kitchenOps(k, fit, { floor: 'main', items }).some((o) => o.op === 'item.delete')).toBe(false);
});

test('Replace leaves a unit the owner confirmed, and says which', () => {
  const k = readPlannerProject(JSON.stringify(project));
  const house = HouseDocument.parse(KITCHEN_HOUSE.replace('size: [0.6, 0.62, 0.91]}', 'size: [0.6, 0.62, 0.91], confirmed: [position]}'));
  const floor = house.house().floors[0]!, fit = fitKitchen(k, floor.walls.map((w) => w.rect))!;
  const held = new Set(markedElements(house.raw()).filter((e) => e.kind === 'item' && e.confirmed.size).map((e) => e.id));
  expect([...held]).toEqual(['old-unit']);
  let kept: string[] = [];
  const ops = kitchenOps(k, fit, { floor: 'main', items: floor.furniture, replace: true, held, kept: (ids) => { kept = ids; } });
  expect(ops.some((o) => o.op === 'item.delete')).toBe(false);
  expect(kept).toEqual(['old-unit']);
});

test('no piece of the fitted kitchen stands in or beyond a wall; one pushed into a wall is named', () => {
  const k = readPlannerProject(JSON.stringify(project));
  const walls = HouseDocument.parse(KITCHEN_HOUSE).house().floors[0]!.walls.map((w) => w.rect);
  const fit = fitKitchen(k, walls)!;
  expect(piecesInWalls(k, fit, walls)).toEqual([]);
  expect(piecesInWalls(k, { turn: fit.turn, shift: [fit.shift[0], fit.shift[1] + 0.1] }, walls).map((u) => u.unit)).toEqual(['base_drawers', 'base_dishwasher', 'base_drawers', 'wall_door', 'worktop']);
});
