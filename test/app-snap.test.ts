import { describe, expect, test } from 'bun:test';
import { faceSide, project, snapAxis, snapGrid, snapPoint, snapToWalls, wallAt, wallUnder, type WallLine } from '../src/app/snap.ts';

const walls: WallLine[] = [
  { src: 'g.walls[0]', index: 0, from: [0, 0], to: [10, 0], thickness: 0.3, outer: true },
  { src: 'g.walls[1]', index: 1, from: [10, 0], to: [10, 8], thickness: 0.3, outer: true },
  { src: 'g.walls[2]', index: 2, from: [4, 0], to: [4, 8], thickness: 0.12, outer: false },
];

describe('snapping', () => {
  test('grid', () => {
    expect(snapGrid([1.234, -0.26], 0.05)).toEqual([1.25, -0.25]);
    expect(snapGrid([1.234, 2], 0)).toEqual([1.234, 2]);
  });
  test('wall ends win over faces and the grid', () => {
    const s = snapPoint([9.95, 0.04], walls, { grid: 0.5, tol: 0.1 });
    expect(s.kind).toBe('end');
    expect(s.p).toEqual([10, 0]);
  });
  test('faces of a wall', () => {
    const s = snapPoint([2.03, 0.17], walls, { grid: 0.05, tol: 0.1 });
    expect(s.kind).toBe('face');
    expect(s.p[1]).toBeCloseTo(0.15);
    expect(s.p[0]).toBeCloseTo(2.05);
  });
  test('excluding the dragged wall', () => {
    const s = snapPoint([4.02, 8.02], walls, { grid: 0.5, tol: 0.1, exclude: 'g.walls[2]' });
    expect(s.kind).toBe('grid');
    expect(s.p).toEqual([4, 8]);
  });
  test('axis snap keeps walls straight', () => {
    expect(snapAxis([0, 0], [5, 0.3])).toEqual([5, 0]);
    expect(snapAxis([0, 0], [0.2, 4])).toEqual([0, 4]);
    expect(snapAxis([0, 0], [3, 3])).toEqual([3, 3]);
  });
  test('project and wallAt', () => {
    const p = project([3, 1], walls[0]);
    expect(p.t).toBeCloseTo(3);
    expect(p.d).toBeCloseTo(1);
    expect(wallAt([6, 0.1], walls)?.wall.src).toBe('g.walls[0]');
    expect(wallAt([6, 1], walls)).toBeNull();
  });
  test('items snap flush against walls', () => {
    // a 2 x 0.9 sofa near the south wall's inside face (y = 0.15)
    const p = snapToWalls([2, 0.7], [2, 0.9], 0, walls, 0.2);
    expect(p[1]).toBeCloseTo(0.6);
    // turned 90°: its depth runs east-west, against the east wall's inside face (x = 9.85)
    const q = snapToWalls([9.3, 4], [2, 0.9], 90, walls, 0.2);
    expect(q[0]).toBeCloseTo(9.4);
  });
  test('face side', () => {
    expect(faceSide([3, 0.2], walls[0])).toBe('n');
    expect(faceSide([3, -0.2], walls[0])).toBe('s');
    expect(faceSide([3.9, 2], walls[2])).toBe('w');
    expect(faceSide([1, 0.5], { from: [0, 0], to: [2, 2] })).toBe('right');
  });
});

test('wallUnder: at a junction the wall that runs past the point wins', () => {
  const long = { src: 'a', index: 0, from: [6.5, 2.1] as [number, number], to: [6.5, 4.2] as [number, number], thickness: 0.1, outer: false };
  const stub = { src: 'b', index: 1, from: [6.6, 3.2] as [number, number], to: [6.7, 3.2] as [number, number], thickness: 0.1, outer: false };
  expect(wallUnder([6.5500001, 3.17], [long, stub])?.wall.src).toBe('a');
  expect(wallUnder([6.65, 3.25], [long, stub])?.wall.src).toBe('b');
  expect(wallUnder([8, 3], [long, stub])).toBeNull();
});

test('snap does not jump through walls and uses true rotated extents', () => {
  expect(snapToWalls([2, 0.3], [2, 0.9], 0, walls, 0.1)).toEqual([2, 0.3]);
  expect(snapToWalls([2, 1.18], [2, 1], 45, walls, 0.1)).toEqual([2, 1.211]);
});
