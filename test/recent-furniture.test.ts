// "Recently placed" furniture (#341): the stored list and what of it can be placed now.
import { expect, test } from 'bun:test';
import { addRecent, availableRecent, parseRecent, recentKey, RECENT_STORED, type Recent } from '../src/app/recent-furniture.ts';

const SIZE = [1, 0.5, 0.8];

test('what was placed is remembered, newest first and once each', () => {
  let list: Recent[] = [];
  list = addRecent(list, 'sofa');
  list = addRecent(list, 'box', { model: 'lib:cabinet', size: SIZE });
  list = addRecent(list, 'box', undefined, 'shelf');
  list = addRecent(list, 'sofa');
  expect(list).toEqual([{ type: 'sofa' }, { type: 'box', piece: 'shelf' }, { type: 'box', model: 'lib:cabinet', size: SIZE }]);
  // the same model at another size is another entry; the own piece is one whatever else is said
  expect(addRecent(list, 'box', { model: 'lib:cabinet', size: [2, 0.5, 0.8] }).length).toBe(4);
  expect(addRecent(list, 'box', { model: 'house:x' }, 'shelf').length).toBe(3);
  for (let i = 0; i < 30; i++) list = addRecent(list, `t${i}`);
  expect(list.length).toBe(RECENT_STORED);
  expect(list[0]).toEqual({ type: 't29' });
});

test('old lists of type names still work; broken values are left out', () => {
  expect(parseRecent('["sofa","bed","sofa"]')).toEqual([{ type: 'sofa' }, { type: 'bed' }]);
  for (const bad of [null, '', '{', '7', '"sofa"', '{"type":"sofa"}', 'null']) expect(parseRecent(bad)).toEqual([]);
  expect(parseRecent(JSON.stringify([null, 3, {}, { type: 5 }, { type: 'box', model: 4, size: [1, 'a', 1] }, '']))).toEqual([{ type: 'box' }]);
});

test('only what still exists can be placed, at most six', () => {
  const have = {
    types: new Set(['sofa', 'box', 'bed']), library: [{ model: 'lib:a' }], models: { own: {} }, used: [{ model: 'things.glb' }],
    mine: [{ id: 'shelf' }], kit: (m: string) => m === 'loungeSofa',
  };
  const list: Recent[] = [
    { type: 'sofa' }, { type: 'gone' }, { type: 'box', model: 'lib:a', size: SIZE }, { type: 'box', model: 'lib:gone' },
    { type: 'box', piece: 'shelf' }, { type: 'box', piece: 'gone' }, { type: 'box', model: 'house:own' },
    { type: 'box', model: 'house:toString' }, { type: 'sofa', model: 'loungeSofa' }, { type: 'box', model: 'things.glb' },
    { type: 'box', model: 'other.glb' }, { type: 'bed' },
  ];
  expect(availableRecent(list, have, 99).map((r) => [r.kind, recentKey(r.entry)])).toEqual([
    ['type', 'sofa||'], ['library', 'box|lib:a|1x0.5x0.8'], ['mine', 'mine:shelf'], ['house', 'box|house:own|'],
    ['kit', 'sofa|loungeSofa|'], ['house', 'box|things.glb|'], ['type', 'bed||'],
  ]);
  expect(availableRecent(list, have).length).toBe(6);
});
