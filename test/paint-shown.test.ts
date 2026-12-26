// #723: the words of the Paint tool's messages.
import { expect, test } from 'bun:test';
import { floorWords, itemTint, itemWords, wallWords } from '../src/app/paint-shown.ts';
import { normalize } from '../src/core/normalize.ts';

test('a message names the part, the room and the material', () => {
  expect(wallWords('n', false, 'Kitchen', 'Sage')).toBe('Painted the wall’s north face in Kitchen with Sage');
  expect(wallWords('left', false, 'Kitchen', 'Sage')).toBe('Painted the wall in Kitchen with Sage');
  expect(wallWords('n', true, 'Kitchen', 'Sage')).toBe('Painted the wall’s whole north face with Sage');
  expect(wallWords('left', true, null, 'Sage')).toBe('Painted the wall’s whole face with Sage');
  expect(wallWords('n', false, null, 'Sage', true)).toBe('Painted the outside of the wall with Sage');
  expect(wallWords('n', false, null, 'Sage')).toBe('Painted the wall with Sage');
  expect(floorWords('Hall', 'Oak')).toBe('Painted the floor in Hall with Oak');
  expect(itemWords({ type: 'round_table' }, 'Oak')).toBe('Painted Round table with Oak');
  expect(itemWords({ type: 'sofa', name: 'Our sofa' }, 'Oak')).toBe('Painted Our sofa with Oak');
});

test('only a material of its own tints an item', () => {
  const tint = itemTint(normalize({ house: 'T', materials: { sage: { color: '#8fae9c' } }, floors: [{ id: 'g', z: 0, walls: [], rooms: [] }] } as any));
  const of = (material?: string) => tint({ type: 'sofa', material } as any);
  expect([of('sage'), of('#b5533c'), of('oak'), of('gone'), of()]).toEqual(['#8fae9c', '#b5533c', '#d2a878', undefined, undefined]);
});
