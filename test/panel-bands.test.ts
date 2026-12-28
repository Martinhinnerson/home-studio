// The model behind "Tiles and bands", "Base units" and "Change look…" in Properties (#860).
import { expect, test } from 'bun:test';
import { addBand, bandHeights, faceParts, newBand, removeBand, setBand, setBase, wallFaces } from '../src/app/band-logic.ts';
import { addUnit, equalUnits, runLength } from '../src/app/kitchen-units-logic.ts';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { kitchenProblem } from '../src/geom/furniture-built-in.ts';
import { unitRows, unitsValue } from '../src/app/component-logic.ts';

test('a wall has two faces, under the keys the file uses', () => {
  expect(wallFaces({ from: [0, 0], to: [4, 0] }).map((f) => f.key)).toEqual(['n', 's']);
  expect(wallFaces([0, 0, 0, 3]).map((f) => f.key)).toEqual(['e', 'w']);
  expect(wallFaces({ from: [0, 0], to: [3, 3] }).map((f) => f.key)).toEqual(['left', 'right']);
  expect(wallFaces({ from: [0, 0], to: [4, 0], bulge: 0.5 }).map((f) => f.key)).toEqual(['left', 'right']);
  // walking west, the north side is on the right
  expect(wallFaces({ from: [4, 0], to: [0, 0], finish: { right: '#111111' } })[0]).toEqual({ side: 'n', key: 'right', value: '#111111' });
});

test('adding, changing and removing a band keeps the face\'s own material', () => {
  const one = addBand('#c8d6e5', newBand(2.5))!;
  expect(one).toEqual(['#c8d6e5', { material: 'wall_tiles', z: [0.9, 1.5] }]);
  const moved = setBand(one, 1, { z: [1, 1.6], width: 2 });
  expect(faceParts(moved)).toEqual({ base: '#c8d6e5', bands: [{ at: 1, band: { material: 'wall_tiles', z: [1, 1.6], width: 2 } }] });
  expect(setBand(moved, 1, { width: null })).toEqual(['#c8d6e5', { material: 'wall_tiles', z: [1, 1.6] }]);
  expect(removeBand(moved, 1)).toBe('#c8d6e5');
  expect(removeBand([{ material: 'boards' }], 0)).toBeNull();
  expect(setBase(one, null)).toEqual([{ material: 'wall_tiles', z: [0.9, 1.5] }]);
  expect(setBase([{ material: 'boards' }], '#000000')).toEqual(['#000000', { material: 'boards' }]);
});

test('a band without heights is the whole height', () => {
  expect(bandHeights({ material: 'a' }, 1, 1.2, 2.5)).toEqual([0, 1.2]);
  expect(bandHeights({ material: 'a', z: [0, 1.2] }, 1, null, 2.5)).toBeNull();
  expect(bandHeights({ material: 'a', z: [0.9, 1.5] }, 1, null, 2.5)).toEqual([0.9, 2.5]);
});

const HOUSE = `house: T
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [4, 0], finish: {s: "#ffffff"}} # the north wall
    furniture:
      - {id: run, type: kitchen, at: [2, 0.4], size: [2.4, 0.62], units: 4} # the run
`;

test('a band is one wall.set that the house takes, with comments kept', () => {
  const doc = HouseDocument.parse(HOUSE);
  const [face] = wallFaces(doc.get(['floors', 0, 'walls', 0])).filter((f) => f.side === 's');
  applyCommands(doc, [{ op: 'wall.set', wall: 'ground.walls[0]', finish: { [face!.key]: addBand(face!.value, newBand(2.5)) } }]);
  expect((doc.raw() as any).floors[0].walls[0].finish.s).toEqual(['#ffffff', { material: 'wall_tiles', z: [0.9, 1.5] }]);
  expect(doc.toString()).toContain('# the north wall');
  expect(doc.house().floors[0]!.walls[0]!.bands!.s).toEqual([{ material: 'wall_tiles', z0: 0.9, z1: 1.5 }]);
  // from above to is refused (the editor then leaves the file as it was)
  expect(() => applyCommands(doc, [{ op: 'wall.set', wall: 'ground.walls[0]', finish: { s: [{ material: 'wall_tiles', z: [2, 1] }] } }])).toThrow();
});

test('a count of units becomes widths that fit the run, and item.set writes them', () => {
  expect(equalUnits(2.4, 4)).toEqual([0.6, 0.6, 0.6, 0.6]);
  expect(equalUnits(2, 3)).toEqual([0.666, 0.666, 0.666]);
  expect(equalUnits(5, 1)).toEqual([1.666, 1.666, 1.666]);
  expect(equalUnits(1.8)).toEqual([0.6, 0.6, 0.6]);
  expect(runLength('island', undefined)).toBe(1.8);
  for (const [run, n] of [[2.4, 4], [2, 3], [5, 1], [0.25, 9]] as const) expect(kitchenProblem({ type: 'kitchen', size: [run], units: equalUnits(run, n) })).toBeNull();
  const doc = HouseDocument.parse(HOUSE);
  applyCommands(doc, [{ op: 'item.set', id: 'run', units: unitsValue([{ w: 0.8, kind: 'drawers', drawers: 2 }, { w: 0.6, kind: 'door' }]) }]);
  expect((doc.raw() as any).floors[0].furniture[0].units).toEqual([{ w: 0.8, kind: 'drawers', drawers: 2 }, 0.6]);
  expect(doc.toString()).toContain('# the run');
});

test('a filler stays a filler when another unit is changed', () => {
  const units = [{ w: 0.3, kind: 'filler' }, 0.6];
  expect(unitsValue(unitRows(units))).toEqual(units);
});

test('one more unit on a full run is taken from the others, keeping their kinds', () => {
  const add = (units: unknown[], run: number) => { const next = addUnit(unitRows(units), run); return next && unitsValue(next); };
  // room: at the end, at most 60 cm
  expect(add([0.6], 2.4)).toEqual([0.6, 0.6]);
  expect(add([0.6, 0.6], 1.45)).toEqual([0.6, 0.6, 0.25]);
  // full: the widest is split
  expect(add([0.6, { w: 1.2, kind: 'drawers', drawers: 2 }, 0.6], 2.4)).toEqual([0.6, { w: 0.6, kind: 'drawers', drawers: 2 }, 0.6, 0.6]);
  expect(add([{ w: 0.601, kind: 'corner' }], 0.601)).toEqual([{ w: 0.301, kind: 'corner' }, 0.3]);
  // a filler keeps its width
  expect(add([{ w: 1, kind: 'filler' }, 0.6], 1.6)).toEqual([{ w: 1, kind: 'filler' }, 0.3, 0.3]);
  // none wide enough to halve: all share the length
  expect(add([0.15, 0.15, 0.15], 0.45)).toEqual([0.112, 0.112, 0.112, 0.112]);
  expect(add([0.1, 0.1, 0.1], 0.3)).toBeNull();
  const doc = HouseDocument.parse(HOUSE);
  applyCommands(doc, [{ op: 'item.set', id: 'run', units: add(equalUnits(2.4, 4), 2.4)! }]);
  expect((doc.raw() as any).floors[0].furniture[0].units).toEqual([0.3, 0.3, 0.6, 0.6, 0.6]);
});
