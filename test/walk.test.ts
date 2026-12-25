// Walk at eye height (#586): where a walk starts and which way it faces (src/viewer/walk.ts).
import { expect, test } from 'bun:test';
import { EYE, faceOfHeading, pickFace, pickStart, walkPlace, type WalkRoom } from '../src/viewer/walk.ts';

const room = (key: string, floor: string, x0: number, z0: number, x1: number, z1: number): WalkRoom => ({
  key, floor, x: (x0 + x1) / 2, z: (z0 + z1) / 2, area: (x1 - x0) * (z1 - z0), holds: (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1,
});
const rooms = [room('living', 'ground', 0, 0, 6, 4), room('nook', 'ground', 0, 0, 2, 2), room('hall', 'ground', 6, 0, 8, 4), room('bed', 'upper', 0, 0, 8, 4)];
const view = (floor: string | null, target: { x: number; z: number } | null) => ({ floor, base: 'ground', target, hall: (f: string) => (f === 'ground' ? 'hall' : null) });

test('a walk starts where one looks, in the smallest room that holds the spot', () => {
  expect(pickStart(rooms, view('ground', { x: 1, z: 1 }))).toMatchObject({ floor: 'ground', x: 1, z: 1, room: { key: 'nook' } });
  expect(pickStart(rooms, view('upper', { x: 1, z: 1 }))).toMatchObject({ floor: 'upper', room: { key: 'bed' } });
});

test('without a room in view it starts at the entrance, else in the largest room', () => {
  expect(pickStart(rooms, view(null, null))).toMatchObject({ floor: 'ground', x: 7, z: 2, room: { key: 'hall' } });
  expect(pickStart(rooms, view('ground', { x: 20, z: 20 }))).toMatchObject({ room: { key: 'hall' } });
  expect(pickStart(rooms, view('upper', { x: 20, z: 20 }))).toMatchObject({ floor: 'upper', room: { key: 'bed' } });
  expect(pickStart(rooms.slice(3), view(null, null))).toMatchObject({ floor: 'upper' });
  expect(pickStart([], view('ground', { x: 1, z: 1 }))).toBeNull();
});

test('the wanted way when there is room, else the longest', () => {
  const east = Math.PI / 2;
  expect(pickFace(() => 3, 1)).toBe(1);
  expect(pickFace((a) => (Math.abs(a - east) < 0.01 ? 5 : 0.5), 0)).toBeCloseTo(east);
  expect(pickFace((a) => (Math.abs(a - Math.PI) < 0.01 ? 4 : 0.5), null)).toBeCloseTo(Math.PI);
});

test('headings and places keep the house\'s own north and east', () => {
  const ahead = (face: number) => [Math.sin(face), -Math.cos(face)].map((v) => Math.round(v) + 0);   // [east, north]
  expect(ahead(faceOfHeading(0))).toEqual([0, 1]);
  expect(ahead(faceOfHeading(90))).toEqual([1, 0]);
  const at = walkPlace({ _game: { floor: 'ground', pos: { x: 2, z: -3 }, face: faceOfHeading(245) } })!;
  expect(at).toMatchObject({ floor: 'ground', x: 2, y: 3 });
  expect(at.heading).toBeCloseTo(245);
  expect(walkPlace({})).toBeNull();
  expect(EYE).toBe(1.6);
});
