// The floor above or below under the plan (#226): what is drawn and what the tools snap to.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { floorReference, OTHER, otherFloorOf, referenceCandidates } from '../src/app/other-floor-logic.ts';
import { bestSnap, buildSnapContext, wallLinesFromWalls } from '../src/app/snap.ts';

const box = (x: number, y: number, u: number, v: number) => `[{from: [${x}, ${y}], to: [${u}, ${y}], thickness: 0.2}, {from: [${u}, ${y}], to: [${u}, ${v}], thickness: 0.2}, {from: [${u}, ${v}], to: [${x}, ${v}], thickness: 0.2}, {from: [${x}, ${v}], to: [${x}, ${y}], thickness: 0.2}]`;
const house = loadHouse(`house: T\nfloors:\n  - id: low\n    name: Low\n    z: 0\n    walls: ${box(0, 0, 8, 6)}\n    stairs: [{rect: [2, 2, 3, 5], up: n, steps: 14}]\n  - id: mid\n    z: 2.7\n    walls: ${box(1, 1, 5, 4)}\n  - id: top\n    z: 5.4\n    walls: ${box(1, 1, 5, 4)}\n`).house;

test('the floor above and below, and none past the ends', () => {
  expect(floorReference(house, 'low', 'below')).toBeNull();
  expect(floorReference(house, 'top', 'above')).toBeNull();
  const below = floorReference(house, 'mid', 'below')!;
  expect([below.floor, below.name, below.walls.length]).toEqual(['low', 'Low', 4]);
  expect(floorReference(house, 'mid', 'above')!.floor).toBe('top');
  for (const c of [[2, 2], [3, 5], [0, 0], [8, 6]]) expect(below.corners).toContainEqual({ at: c as [number, number] });
});

test('a corner is taken before a wall; out of reach gives nothing', () => {
  const refs = [floorReference(house, 'mid', 'below')!], ctx = buildSnapContext({ grid: 0.05 });
  const at = (x: number, y: number) => bestSnap([x, y], ctx, { tolerance: 0.15, extra: referenceCandidates([x, y], refs, { tolerance: 0.15, grid: 0.05 }) })!;
  expect(at(2.06, 1.95).point).toEqual([2, 2]);                 // the stair's corner
  expect(otherFloorOf(at(2.06, 1.95))).toBe('low');
  expect(at(4.03, 0.02)).toMatchObject({ kind: 'guide', target: OTHER + 'low', point: [4.05, 0] });   // along the wall, on the grid
  // a wall face, unless a wall is being drawn by its centre line
  expect(at(4.03, 0.09).point).toEqual([4.05, 0.1]);
  expect(referenceCandidates([4.03, 0.09], refs, { tolerance: 0.15, grid: 0.05, toCentre: true }).map((c) => c.point)).toEqual([[4.05, 0]]);
  expect(at(6.02, 3.02).kind).toBe('grid');
  expect(otherFloorOf(at(6.02, 3.02))).toBeNull();
});

test('the floor\'s own wall end wins over the other floor\'s corner', () => {
  const top = house.floors[2], ctx = buildSnapContext({ walls: wallLinesFromWalls(top.walls), grid: 0 });
  const c = bestSnap([1.02, 1.03], ctx, { tolerance: 0.2, extra: referenceCandidates([1.02, 1.03], [floorReference(house, 'top', 'below')!], { tolerance: 0.2 }) })!;
  expect([c.kind, otherFloorOf(c)]).toEqual(['endpoint', null]);
});
