// A kitchen planner project brought into a house (#1025, #1029): a made-up project in the planner's own JSON shape (fixtures).
import { expect, test } from 'bun:test';
import { markedElements } from '../src/core/certainty.ts';
import { HouseDocument } from '../src/core/document.ts';
import { fitKitchen, kitchenItems, kitchenOps, piecesInWalls, PlannerError, readPlannerProject } from '../src/io/kitchen-planner.ts';
import type { Rect } from '../src/core/spec.ts';
import { applyCommands } from '../src/app/commands.ts';
import { KITCHEN_HOUSE, PROJECT as project } from './fixtures/kitchen-planner.ts';

test('reads each cabinet for what its options say it is, with its size in metres', () => {
  const k = readPlannerProject(JSON.stringify(project));
  expect(k.units.filter((u) => !u.linear).map((u) => u.unit)).toEqual(['base_drawers', 'base_dishwasher', 'base_drawers', 'wall_door', 'tall_fridge', 'tall_oven', 'panel', 'panel']);
  const [sink, , hob, wall, fridge] = k.units;
  // with a plinth run drawn, the floor cabinets stand on their legs (8 cm) with no toe kick of their own
  expect(sink).toMatchObject({ sink: true, drawers: 2, z: 0.08, size: [0.8, 0.62, 0.83], plinth: 0, facing: 270 });
  expect(sink!.at).toEqual([0.4, 2.19]);              // the front stands 20 mm out, so the footprint's middle moves 10 mm
  expect(hob).toMatchObject({ hob: true });
  expect(wall).toMatchObject({ z: 1.48, size: [0.8, 0.396, 0.8] });
  expect(fridge).toMatchObject({ facing: 180, size: [0.6, 0.62, 2.2] });
  expect(k.left).toEqual(['a narrow filler', 'an accessory without a size of its own', 'a worktop or plinth run (each cabinet draws its own)',
    'the colour of the plinth (the file names only the product): the house\'s materials are kept']);
});

test('without runs drawn: the corner filler carries the worktop and each cabinet its own plinth', () => {
  const bare = structuredClone(project);
  const lv = bare.core.buildingDocument.buildings[0]!.levels[0]!;
  lv.furnitures = lv.furnitures.filter((f) => !('embedResourceInfo' in f));
  const k = readPlannerProject(JSON.stringify(bare));
  expect(k.units.map((u) => u.unit)).toEqual(['base_drawers', 'base_dishwasher', 'base_drawers', 'wall_door', 'tall_fridge', 'tall_oven', 'panel', 'worktop', 'panel']);
  expect(k.units[0]).toMatchObject({ z: 0, size: [0.8, 0.62, 0.91] });
  expect(k.units[0]!.plinth).toBeUndefined();
  expect(k.units[7]).toMatchObject({ z: 0.88, size: [0.675, 0.675, 0.028] });
  expect(k.look.runs).toBe(false);
});

test('the look as the planner draws it: the style\'s colours, grip-less fronts, the worktop\'s boards and the plinth run', () => {
  const k = readPlannerProject(JSON.stringify(project));
  expect(k.look.colours).toEqual({ fronts: { color: '#687a5d', word: 'green' }, wall_fronts: { color: '#f1f0eb', word: 'white' }, worktop: { color: '#c69e6d', word: 'oak' } });
  expect(k.look.unknown).toEqual(['plinth']);
  // push openers or an empty handle: none; the hob cabinet has a handle; the rest go with most of the kitchen
  expect(k.units.filter((u) => !u.linear).map((u) => u.handle ?? '-')).toEqual(['none', 'none', '-', 'none', 'none', 'none', '-', '-']);
  // one board 2.4 m long, 35 mm past the frames (15 mm past the fronts), cut round the sink and hob cabinets, which keep their own piece
  const tops = k.units.filter((u) => u.linear === 'worktop');
  expect(tops.reduce((s, u) => s + u.size[0] * u.size[1], 0)).toBeCloseTo(2.4 * 0.635 - 2 * 0.8 * 0.62, 2);
  expect(tops.every((u) => u.z === 0.882 && u.size[2] === 0.028)).toBe(true);
  expect(k.units.filter((u) => u.linear === 'plinth')).toEqual([
    { unit: 'plinth', linear: 'plinth', at: [1.225, 1.95], z: 0, facing: 90, size: [2.45, 0.01, 0.08] },
    { unit: 'plinth', linear: 'plinth', at: [2.45, 1.675], z: 0, facing: 0, size: [0.55, 0.01, 0.08] },
  ]);
  const house = HouseDocument.parse(KITCHEN_HOUSE), floor = house.house().floors[0]!;
  const fit = fitKitchen(k, floor.walls.map((w) => w.rect))!;
  const ops = kitchenOps(k, fit, { floor: 'main', items: floor.furniture, materials: ['kitchen_fronts'], material: 'house_fronts', handle: 'knob',
    materialName: (p) => `kök ${p}` });
  // a material for each colour, named by the caller, clear of the house's own ids
  expect(ops.filter((o) => o.op === 'material.add')).toEqual([
    { op: 'material.add', id: 'kitchen_fronts_2', name: 'kök fronts', color: '#687a5d' },
    { op: 'material.add', id: 'kitchen_wall_fronts', name: 'kök wall_fronts', color: '#f1f0eb' },
    { op: 'material.add', id: 'kitchen_worktop', name: 'kök worktop', color: '#c69e6d' },
  ]);
  const add = ops.filter((o) => o.op === 'item.add');
  expect(add[0]).toMatchObject({ unit: 'base_drawers', sink: true, material: 'kitchen_fronts_2', worktop: 'kitchen_worktop', handle: 'none', plinth: 0, z: 0.08 });
  expect(add[1]).toMatchObject({ unit: 'base_dishwasher', worktop: 'none' });
  expect(add[2]).toMatchObject({ hob: true, handle: 'knob' });            // the caller's handle where the file names one
  expect(add[3]).toMatchObject({ unit: 'wall_door', material: 'kitchen_wall_fronts' });
  expect(add.filter((o) => o.unit === 'worktop').every((o) => o.worktop === 'kitchen_worktop')).toBe(true);
  expect(add.filter((o) => o.unit === 'plinth').every((o) => o.material === undefined)).toBe(true);   // no colour said: black
  // the ops make a house that reads
  const doc = HouseDocument.parse(KITCHEN_HOUSE);
  applyCommands(doc, ops as never, false, { maxOps: ops.length });
  expect(doc.house().floors[0]!.furniture.filter((i) => i.type === 'kitchen_unit').length).toBe(add.length + 1);
});

test('a file that only names products keeps the caller\'s materials and says so', () => {
  const plain = structuredClone(project);
  plain.linkedStacks[0]!.productResourceInfos = [];
  const k = readPlannerProject(JSON.stringify(plain));
  expect(k.look.colours).toEqual({});
  expect(k.left.at(-1)).toBe('the colour of the fronts, wall cabinets\' fronts, worktop, plinth (the file names only the product): the house\'s materials are kept');
  const ops = kitchenOps(k, { turn: 0, shift: [0, 0] }, { floor: 'main', items: [], material: 'white', worktop: 'oak' });
  expect(ops.some((o) => o.op === 'material.add')).toBe(false);
  expect(ops[0]).toMatchObject({ material: 'white', worktop: 'oak' });
});

test('appliances come in as their cabinets\' options, and cover panels on open ends as pieces of their own (#1030)', () => {
  const k = readPlannerProject(JSON.stringify(project));
  const [sink, dishwasher, hob, , fridge, oven, panel] = k.units, cover = k.units.at(-1);
  expect(sink).toMatchObject({ sink: true });                          // the tap comes with the sink
  expect(dishwasher).toMatchObject({ unit: 'base_dishwasher' });
  expect(hob).toMatchObject({ hob: true, downdraft: true });
  expect(oven).toMatchObject({ unit: 'tall_oven', microwave: true });
  expect(fridge!.microwave).toBeUndefined();
  // the oven's right cover panel is also a piece of the project's own: it comes in once
  expect(panel).toMatchObject({ unit: 'panel', at: [2.69, 0.594], z: 0, facing: 180, size: [0.012, 0.62, 2.28] });
  expect(k.units.filter((u) => u.unit === 'panel')).toHaveLength(2);
  // the fridge's left one, as seen from its front (it looks west: north), its back in line with the cabinet's
  expect(cover).toMatchObject({ unit: 'panel', at: [2.69, 1.806], facing: 180, size: [0.012, 0.62, 2.28] });
  const items = kitchenItems(k, { turn: 0, shift: [0, 0] });
  expect(items[2]).toMatchObject({ hob: true, downdraft: true });
  expect(items[5]).toMatchObject({ unit: 'tall_oven', microwave: true });
  expect(items[6]).toMatchObject({ unit: 'panel', size: [0.012, 0.62, 2.28] });
  expect(items[6]!.worktop).toBeUndefined();
});

test('fits the kitchen to the room whose walls it was drawn against, turned or not', () => {
  const k = readPlannerProject(JSON.stringify(project));
  // the same room in a house, 10 m east and 5 m north, walls 0.2 m thick
  const walls: Rect[] = [[9.8, 7.5, 13.2, 7.7], [13.0, 4.8, 13.2, 7.7], [9.8, 4.8, 10.0, 7.7]];
  const fit = fitKitchen(k, walls)!;
  expect(fit).toMatchObject({ turn: 0, shift: [10, 5], against: 6, of: 6 });
  const items = kitchenItems(k, fit, { prefix: 'k', material: 'fronts' });
  expect(items[0]).toMatchObject({ type: 'kitchen_unit', id: 'k-1', unit: 'base_drawers', at: [10.4, 7.19], rot: 180, sink: true, material: 'fronts' });
  expect(items.find((i) => i.unit === 'plinth')).toMatchObject({ at: [11.225, 6.95], rot: 0 });
  expect(items[4]).toMatchObject({ unit: 'tall_fridge', rot: 90 });
  // the room turned a quarter: the kitchen turns with it
  const turned = walls.map(([x0, y0, x1, y1]) => [-y1, x0, -y0, x1] as Rect);
  expect(fitKitchen(k, turned)).toMatchObject({ turn: 90, against: 6 });
});

test('a file that is not a planner project is refused', () => {
  expect(() => readPlannerProject('<html>')).toThrow(PlannerError);
  expect(() => readPlannerProject('{"core":{}}')).toThrow(PlannerError);
});

test('the ops for a house: the old units where it lands go first, the new ids are free, names in the house language', () => {
  const k = readPlannerProject(JSON.stringify(project));
  const house = HouseDocument.parse(KITCHEN_HOUSE).house(), floor = house.floors[0]!;
  const fit = fitKitchen(k, floor.walls.map((w) => w.rect))!;
  expect(fit).toMatchObject({ turn: 0, shift: [0.1, 0.1], against: 6 });
  const items = [...floor.furniture, { uid: 'kitchen-1', type: 'box' }];
  const ops = kitchenOps(k, fit, { floor: 'main', items, replace: true, names: (u) => u.unit });
  const adds = ops.filter((o) => o.op === 'item.add');
  expect(ops.filter((o) => o.op === 'item.delete')).toEqual([{ op: 'item.delete', id: 'old-unit' }]);
  expect(adds.map((o) => o.id)).toEqual(k.units.map((_, i) => `kitchen2-${i + 1}`));
  expect(adds[0]).toMatchObject({ op: 'item.add', floor: 'main', name: 'base_drawers', at: [0.5, 2.29] });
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
  expect(piecesInWalls(k, { turn: fit.turn, shift: [fit.shift[0], fit.shift[1] + 0.1] }, walls).map((u) => u.unit)).toEqual(expect.arrayContaining(['base_drawers', 'base_dishwasher', 'base_drawers', 'wall_door']));
});
