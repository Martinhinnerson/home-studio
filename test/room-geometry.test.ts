import type { P2 } from '../src/core/spec.ts';
import { RoomGeometryError, roomGeometry, roomOutline } from '../src/geom/room-geometry.ts';
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/app/document.ts';
import { addRoom } from '../src/app/edits.ts';

test('invalid room drafts leave the document untouched', () => {
  const d = HouseDocument.parse('house: Test\nfloors: [{id: ground, rooms: []}]\n');
  const before = d.toString();
  expect(() => addRoom(d, 0, { points: [[0,0],[2,2],[0,2],[2,0]] })).toThrow(/intersect/);
  expect(() => addRoom(d, 0, { rect: [0,0,Infinity,1] })).toThrow();
  expect(d.toString()).toBe(before);
});

test('closing point and clockwise winding normalize without mutating input', () => {
  const input: P2[] = [[0,0],[0,2],[2,2],[2,0],[1,0],[0,0]];
  const outline = roomOutline(input);
  expect(outline.points).toEqual(input.slice(0,-1).reverse());
  expect(outline.area).toBe(4);
  expect(input.length).toBe(6);
});

test('rejects short, collinear, repeated, backtracking and touching edges', () => {
  const invalid: P2[][] = [
    [[0,0],[0.0001,0],[1,1]],
    [[0,0],[1,0],[2,0]],
    [[0,0],[1,0],[1,0],[0,1]],
    [[0,0],[2,0],[1,0],[1,1]],
    [[0,0],[2,0],[2,2],[1,0],[0,2]],
    [[0,0],[1,0],[NaN,1]],
  ];
  for (const points of invalid) expect(() => roomOutline(points)).toThrow(RoomGeometryError);
  try {
    roomOutline([[0,0],[2,2],[0,2],[2,0]]);
    throw new Error('expected rejection');
  } catch (e) {
    expect((e as RoomGeometryError).edges).toEqual([0,2]);
  }
});

test('L shaped polygon uses actual outline over normalized bounds', () => {
  const shape = roomGeometry({
    points: [[0,0],[4,0],[4,1],[1,1],[1,4],[0,4]],
    rects: [[0,0,4,4]],
  });
  expect(shape.bounds).toEqual([0,0,4,4]);
  expect(shape.area).toBe(7);
  expect(shape.contains(shape.label)).toBe(true);
  expect(shape.contains([2,2])).toBe(false);
  expect(shape.contains([1,1])).toBe(true);
  expect(shape.contains([0.5,3])).toBe(true);
  expect(shape.contains([-1,1])).toBe(false);
});

test('rectangle union preserves first label anchor and counts overlaps once', () => {
  const shape = roomGeometry({ rects: [[2,1,5,3],[-1,0,3,2],[2,1,5,3],[5,1,6,3]] });
  expect(shape.area).toBe(15);
  expect(shape.bounds).toEqual([-1,0,6,3]);
  expect(shape.label).toEqual([3.5,2]);
  expect(shape.contains([5,2])).toBe(true);
  expect(shape.contains([0,2.5])).toBe(false);
  expect(roomGeometry({ rects: [[6,1,7,3]] }).contains([6,2])).toBe(true);
  expect(shape.contains([6,2])).toBe(true);
});

test('triangle boundary and large offsets remain stable', () => {
  const n = 1e6;
  const shape = roomGeometry({ points: [[n,n],[n+1,n],[n,n+1]] });
  expect(shape.area).toBe(0.5);
  expect(shape.contains([n+0.5,n+0.5])).toBe(true);
  expect(shape.contains([n+0.51,n+0.5])).toBe(false);
  expect(shape.contains(shape.label)).toBe(true);
});

test('measured perimeter follows the union boundary and polygon winding', () => {
  const rect = roomGeometry({ rects: [[0,0,3,4]] });
  expect([rect.perimeter, rect.area]).toEqual([14,12]);
  const union = roomGeometry({ rects: [[0,0,2,2],[1,0,3,2]] });
  expect([union.perimeter, union.area]).toEqual([10,6]);
  const points: P2[] = [[0,0],[3,0],[3,4],[0,4]];
  for (const outline of [points, points.slice().reverse()]) {
    const g = roomGeometry({ points: outline });
    expect([g.perimeter,g.area]).toEqual([14,12]);
  }
  expect(() => roomGeometry({ points: [[0,0],[2,2],[0,2],[2,0]] })).toThrow();
});
