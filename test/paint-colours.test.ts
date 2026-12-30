// What the Paint panel shows (#1003): the house's colours, the recent ones' order, the arrow keys among the squares.
import { expect, test } from 'bun:test';
import { materialRefs } from '../src/core/material-catalogue.ts';
import { COLOUR_SETS, houseColours, materialCounts, setOf, squareTo, steadyOrder } from '../src/app/paint-colours.ts';

const house = {
  name: 'oak', material_favourites: ['walnut'], models: { chair: { parts: [{ material: 'brass' }] } },
  materials: { sage: { name: 'Sage', color: '#8fae9c' }, tiles: { name: 'Bathroom', like: 'wall_tiles' }, unused: { color: '#010203' } },
  floors: [{
    id: 'ground', facade: 'brick',
    walls: [[0, 0, 1, 0], { from: [0, 0], to: [0, 3], finish: { e: 'sage', w: ['sage', { material: '#B5533C', z: [0, 1] }] } }],
    rooms: [{ key: 'hall', name: 'white', floor: 'wood_floor' }, { key: 'bath', floor: 'tiles' }],
    furniture: [{ type: 'box', material: '#b5533c' }, { type: 'door', kind: 'oak', material: 'sage' }],
  }],
};

test('every place that names a material is counted, in one walk', () => {
  const counts = materialCounts(house);
  expect(Object.fromEntries(counts)).toEqual({ brick: 1, sage: 3, '#b5533c': 2, wood_floor: 1, tiles: 1, wall_tiles: 1 });
  for (const id of ['brick', 'sage', 'wood_floor', 'tiles', 'wall_tiles', 'oak', 'white', 'walnut', 'brass']) expect([id, counts.get(id) ?? 0]).toEqual([id, materialRefs(house, id).length]);
});

test('in this house: the most used first, the plain walls\' white and what is not used yet last', () => {
  const list = houseColours(house);
  expect(list.slice(0, 2)).toEqual([{ id: 'sage', uses: 3 }, { id: '#b5533c', uses: 2 }]);
  expect(list.slice(-2)).toEqual([{ id: 'wall', uses: 0 }, { id: 'unused', uses: 0 }]);
  expect(new Set(list.map((c) => c.id)).size).toBe(list.length);
  expect(houseColours({ floors: [{ walls: [{ material: 'brick' }] }] })).toEqual([{ id: 'brick', uses: 1 }]);
  expect(houseColours({})).toEqual([]);
  expect(houseColours({ materials: null, floors: [null, { walls: null }] })).toEqual([]);
});

test('a big house takes no time worth noticing', () => {
  const walls = Array.from({ length: 4000 }, (_, i) => ({ from: [i, 0], to: [i, 3], finish: { e: 'sage', w: [{ material: '#b5533c', offset: 1, width: 2 }] } }));
  const furniture = Array.from({ length: 4000 }, (_, i) => ({ type: 'box', name: `Box ${i}`, at: [i, 1], size: [1, 1, 1], material: '#' + i.toString(16).padStart(6, '0') }));
  const big = { ...house, floors: [{ walls, furniture }] };
  let best = Infinity;
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); houseColours(big); best = Math.min(best, performance.now() - t0); }
  expect(best).toBeLessThan(150);
});

test('recent colours keep their places; new ones come first', () => {
  expect(steadyOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['a', 'b', 'c']);
  expect(steadyOrder(['a', 'b', 'c'], ['d', 'a', 'b'])).toEqual(['d', 'a', 'b']);
  expect(steadyOrder([], ['x', 'y'])).toEqual(['x', 'y']);
});

test('arrow keys go to the neighbour, up and down to the nearest square of the next row', () => {
  // three in a row, then two
  const spots = [[0, 0], [40, 0], [80, 0], [0, 40], [40, 40]].map(([left, top]) => ({ left: left!, top: top! }));
  const from = (i: number, key: string) => squareTo(spots, i, key);
  expect([from(0, 'ArrowRight'), from(2, 'ArrowRight'), from(4, 'ArrowRight'), from(0, 'ArrowLeft')]).toEqual([1, 3, null, null]);
  expect([from(1, 'ArrowDown'), from(2, 'ArrowDown'), from(4, 'ArrowDown'), from(4, 'ArrowUp'), from(0, 'ArrowUp')]).toEqual([4, 4, null, 1, null]);
  expect([from(2, 'Home'), from(1, 'End'), from(0, 'Home'), from(1, 'Tab')]).toEqual([0, 4, null, null]);
  const three = [0, 40, 80].map((top) => ({ left: 0, top }));
  expect([squareTo(three, 0, 'ArrowDown'), squareTo(three, 2, 'ArrowUp')]).toEqual([1, 1]);
});

test('a colour of a set knows its set', () => {
  expect(setOf('#C8D6E5')).toBe('Mist|colours');
  expect(setOf('#123456')).toBeNull();
  for (const s of COLOUR_SETS) for (const c of s.colours) expect(setOf(c)).toBe(s.name);
});
