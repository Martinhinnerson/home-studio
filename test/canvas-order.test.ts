import { expect, test } from 'bun:test';
import { readingOrder, sentence, step, type Stop, type StopKind } from '../src/app/canvas-order.ts';

const s = (ref: string, kind: StopKind, x: number, y: number, room?: string): Stop => ({ ref, kind, at: [x, y], ...(room ? { room } : {}) });

test('rooms, walls, openings, then things room by room, each north to south and west to east', () => {
  const stops = [
    s('lamp_hall', 'item', 6, 5, 'r[1]'), s('loose', 'item', 0, 9), s('sofa', 'item', 1, 1, 'r[0]'), s('chair', 'item', 3, 4, 'r[0]'),
    s('w[10]', 'wall', 4, 0), s('w[2]', 'wall', 4, 6), s('o', 'opening', 2, 0),
    s('r[1]', 'room', 6, 3), s('r[0]', 'room', 2, 3.1),
  ];
  const order = ['r[0]', 'r[1]', 'w[2]', 'w[10]', 'o', 'chair', 'sofa', 'lamp_hall', 'loose'];
  expect(readingOrder(stops).map((x) => x.ref)).toEqual(order);
  expect(readingOrder([...stops].reverse()).map((x) => x.ref)).toEqual(order);
});

test('stepping goes on past each end instead of wrapping', () => {
  expect(step(3, -1, false)).toBe(0);
  expect(step(3, -1, true)).toBeNull();
  expect(step(3, 1, false)).toBe(2);
  expect(step(3, 2, false)).toBeNull();
  expect(step(3, 0, true)).toBeNull();
  expect(step(3, 2, true)).toBe(1);
  expect(step(0, -1, false)).toBeNull();
});

test('a thing in words leaves out what the name already says', () => {
  expect(sentence({ name: 'Table lamp', kind: 'Lamp', room: 'Kitchen', floor: 'Ground floor' })).toBe('Table lamp, Kitchen, Ground floor');
  expect(sentence({ name: 'Sofa 1', kind: 'Furniture', room: 'Kitchen', floor: 'Ground floor' })).toBe('Sofa 1, Furniture, Kitchen, Ground floor');
  expect(sentence({ name: 'Kitchen', kind: 'Room', floor: 'Ground floor' })).toBe('Kitchen, Room, Ground floor');
  expect(sentence({ name: 'Inner wall', extra: ['10.00 m', '2 openings'], floor: 'Ground floor' })).toBe('Inner wall, 10.00 m, 2 openings, Ground floor');
});
