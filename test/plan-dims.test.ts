import { expect, test } from 'bun:test';
import { lengthLabel, scaleBar, wallDims } from '../src/app/plan-dims.ts';
import type { WallLine } from '../src/app/snap.ts';

const wall = (i: number, from: [number, number], to: [number, number], thickness = 0.2): WallLine =>
  ({ src: `f.walls[${i}]`, index: i, from, to, thickness, outer: false });

// A 6 × 4 box of 0.2 m walls with a 0.1 m partition at x = 2.5.
const walls = [
  wall(0, [0, 0], [6, 0]), wall(1, [6, 0], [6, 4]), wall(2, [6, 4], [0, 4]), wall(3, [0, 4], [0, 0]),
  wall(4, [2.5, 0], [2.5, 4], 0.1),
];

test('clear length runs between the faces of the walls met at each end', () => {
  const d = wallDims(walls[1], walls);
  expect(d.centre).toBeCloseTo(4);
  expect(d.clear).toBeCloseTo(3.8);
  expect(d.start).toBeCloseTo(0.1);
  // A wall running on in line is not a face; a T-junction in the middle doesn't cut the length.
  expect(wallDims(walls[0], walls).clear).toBeCloseTo(5.8);
  expect(wallDims(wall(9, [0, 0], [6, 0]), [wall(8, [6, 0], [9, 0])]).clear).toBeCloseTo(6);
});

test('a diagonal wall meeting the end cuts more', () => {
  const w = wall(0, [0, 0], [4, 0]);
  const diag = wall(1, [4, 0], [6, 2], 0.2);
  expect(wallDims(w, [w, diag]).clear).toBeCloseTo(4 - 0.1 / Math.sin(Math.PI / 4));
});

test('openings make a chain whose total is the clear length', () => {
  const ops = [{ wall: 'f.walls[0]', index: 1, a: 3, b: 4.2, type: 'window' }, { wall: 'f.walls[0]', index: 0, a: 1, b: 1.9, type: 'door' }];
  const d = wallDims(walls[0], walls, ops);
  expect(d.chain.map(c => [+c.a.toFixed(2), +c.b.toFixed(2), c.opening])).toEqual([
    [0.1, 1, undefined], [1, 1.9, 0], [1.9, 3, undefined], [3, 4.2, 1], [4.2, 5.9, undefined]]);
  expect(d.chain.reduce((s, c) => s + c.b - c.a, 0)).toBeCloseTo(d.clear);
});

test('offsets to the nearest parallel walls, face to face', () => {
  const d = wallDims(walls[4], walls);
  expect(d.offsets.map(o => +o.length.toFixed(3)).sort()).toEqual([2.35, 3.35]);
  expect(wallDims(walls[0], walls).offsets.map(o => +o.length.toFixed(3))).toEqual([3.8]);
});

test('labels and the scale bar', () => {
  expect(lengthLabel(0.456)).toBe('46 cm');
  expect(lengthLabel(3.8)).toBe('3.80 m');
  expect(scaleBar(0.01, 100)).toEqual({ metres: 1, px: 100 });
  expect(scaleBar(0.027, 100).metres).toBe(2);
  expect(scaleBar(0.04, 100).metres).toBe(5);
});
