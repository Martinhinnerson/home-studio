import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { Cutaway, inLowered, loweredTop, lowerWalls, outsides, wallBox, wallsNow, type CutWall } from '../src/app/cutaway.ts';

// a 10 × 6 house: four outer walls and one inner wall across the middle (x = 5)
const wall = (rect: CutWall['rect'], outer: boolean, horiz: boolean): CutWall => ({ rect, horiz, outer });
const walls: CutWall[] = [
  wall([0, 0, 10, 0.3], true, true),       // 0 south
  wall([0, 5.7, 10, 6], true, true),       // 1 north
  wall([9.7, 0, 10, 6], true, false),      // 2 east
  wall([0, 0, 0.3, 6], true, false),       // 3 west
  wall([4.85, 0.3, 5.15, 5.7], false, false), // 4 inner, runs north-south
  wall([0.3, 2.85, 4.85, 3.15], false, true),  // 5 inner, runs east-west, west half
];
const at = (cam: [number, number], target: [number, number] = [5, 3]) => lowerWalls(walls, { cam: { x: cam[0], y: cam[1] }, target: { x: target[0], y: target[1] } });
const set = (r: boolean[]) => r.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);

test('outer walls whose outside faces the camera lower', () => {
  expect(outsides(walls).slice(0, 4)).toEqual(['s', 'n', 'e', 'w']);
  expect(set(at([5, -10]))).toContain(0);            // camera south: the south wall
  expect(set(at([5, -10]))).not.toContain(1);
  expect(set(at([5, 16]))).toEqual(expect.arrayContaining([1]));
  expect(set(at([20, 3]))).toContain(2);
  expect(set(at([-10, 3]))).toContain(3);
});

test('a diagonal view lowers both outer walls facing the camera, none of the far ones', () => {
  const r = set(at([-8, -8]));
  expect(r).toEqual(expect.arrayContaining([0, 3]));
  expect(r).not.toContain(1);
  expect(r).not.toContain(2);
});

test('the camera inside the house does not lower the outer walls it looks from', () => {
  expect(set(at([2, 1], [8, 4]))).not.toContain(0);
  expect(set(at([2, 1], [8, 4]))).not.toContain(3);
});

test('inner walls lower on the camera side of the target when they cross the view', () => {
  expect(set(at([-2, 3], [8, 3]))).toContain(4);       // looking east: the wall at x=5 is between
  expect(set(at([-2, 3], [3, 3]))).not.toContain(4);   // target west of it: it is behind the target
  expect(set(at([8, 3], [8.5, 3]))).not.toContain(4);
  expect(set(at([5.01, -10], [5, 3]))).not.toContain(4); // seen edge on
});

test('nothing lowers straight from above, and the result does not depend on the camera height', () => {
  expect(set(at([5, 3]))).toEqual([]);
  expect(set(at([5.1, 3.1]))).toEqual([]);
});

test('an explicit out side wins', () => {
  const w: CutWall[] = [{ rect: [0, 0, 4, 0.3], horiz: true, outer: true, out: 'n' }, wall([0, 3.7, 4, 4], true, true)];
  expect(outsides(w)[0]).toBe('n');
});

test('the box above a corner wall reaches past its end, the one along a continuing wall does not', () => {
  const south = wallBox(walls[0], 's', walls);
  expect(south[0]).toBeLessThan(0 - 0.02);                // the corner: nothing goes on west of x=0
  const long: CutWall[] = [wall([0, 0, 5, 0.3], true, true), wall([5, 0, 10, 0.3], true, true), walls[1]];
  const a = wallBox(long[0], 's', long);
  expect(a[2]).toBeCloseTo(5.02, 5);                      // another wall goes on at x=5
});

test('lowered height runs from the top to the cut', () => {
  expect(loweredTop(1.25, 3.4, 0)).toBeCloseTo(3.4);
  expect(loweredTop(1.25, 3.4, 1)).toBeCloseTo(1.25);
  expect(loweredTop(1.25, 3.4, 0.5)).toBeCloseTo((1.25 + 3.4) / 2);
});

test('inLowered tests the box in world space', () => {
  const b = [{ x0: 0, z0: -1, x1: 4, z1: 0, y0: 1.26, y1: 3 }];
  expect(inLowered(b, { x: 2, y: 2, z: -0.5 })).toBe(true);
  expect(inLowered(b, { x: 2, y: 1, z: -0.5 })).toBe(false);   // under the cut: stays
  expect(inLowered(b, { x: 5, y: 2, z: -0.5 })).toBe(false);
});

test('Cutaway eases walls down and up, and shrinks doors with them', () => {
  const c = new Cutaway();
  const model = new THREE.Group();
  const floor = new THREE.Group(); floor.userData = { floor: 'g' };
  const door = new THREE.Object3D(); door.userData = { role: 'door', stretch: 1.4 };
  door.position.set(5, 0, -0.15);                      // in the south wall: house (5, 0.15)
  floor.add(door); model.add(floor);
  const f = { id: 'g', z: 0, cut: 1.25, height: 2.6, walls };
  const frame = (cam: [number, number, number], active = true) => c.update({
    model, floors: [f], shown: () => true, active, cam: new THREE.Vector3(...cam), target: new THREE.Vector3(5, 0, -3), dt: 0.05,
  });
  frame([5, 10, 10]);                                  // south of the house (house y = -z = -10)
  expect(c.progress('g', 0)).toBeGreaterThan(0);
  expect(c.progress('g', 1)).toBe(0);
  let n = 0;
  while (frame([5, 10, 10]) && n++ < 100);
  expect(c.progress('g', 0)).toBe(1);
  expect(c.boxes.length).toBeGreaterThan(0);
  const b = c.boxes.find((x) => x.z0 < -0.2 && x.z1 > -0.1 && x.x0 < 1 && x.x1 > 9)!;
  expect(b.y0).toBeCloseTo(1.2508, 3);                // lowered to the cut
  expect(door.scale.z).toBeCloseTo(1, 5);
  expect(c.hides({ x: 5, y: 2, z: -0.15 })).toBe(true);
  expect(c.hides({ x: 5, y: 1, z: -0.15 })).toBe(false);
  n = 0;
  while (frame([5, 10, -10]) && n++ < 100);            // north of the house: the south wall rises
  expect(c.progress('g', 0)).toBe(0);
  expect(door.scale.z).toBeCloseTo(1.4, 5);
  expect(c.hides({ x: 5, y: 2, z: -0.15 })).toBe(false);
  while (frame([5, 10, 10]) && n++ < 200);
  frame([5, 10, 10], false);                           // switched off (cut walls): all whole at once
  while (frame([5, 10, 10], false) && n++ < 300);
  expect(c.boxes).toEqual([]);
  // the walls are still whole (lowering off, or the whole plot): the door rose with them (#864)
  expect(door.scale.z).toBeCloseTo(1.4, 5);
  door.userData.full = false; door.scale.z = 1;        // cut walls: the view draws the door low, and it stays so
  frame([5, 10, 10], false);
  expect(door.scale.z).toBe(1);
});

test('under the roof the walls are always whole; whole or half is a choice for a floor (#845)', () => {
  for (const wholeWalls of [true, false]) for (const autoHalfWalls of [true, false]) {
    const floor = { mode: 'floor', site: false, roof: false, wholeWalls, autoHalfWalls };
    expect(wallsNow(floor)).toEqual({ whole: wholeWalls, lower: wholeWalls && autoHalfWalls });
    expect(wallsNow({ ...floor, mode: 'plan' }).lower).toBe(false);
    for (const at of [{ site: true }, { roof: true }]) expect(wallsNow({ ...floor, ...at })).toEqual({ whole: true, lower: false });
  }
});
