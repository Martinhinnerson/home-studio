// "Pinned" furniture (#342): the stored list, what a card counts as, and entries whose model is gone.
import { expect, test } from 'bun:test';
import { isPinned, parsePinned, pinnedRows, pinOf, togglePin, type Pin } from '../src/app/pinned-furniture.ts';
import { missingFavourites } from '../src/app/materials-library.ts';
import { HouseDocument } from '../src/app/document.ts';
import { applyCommands } from '../src/app/commands.ts';

const SIZE = [1, 0.5, 0.8];
const library = [{ model: 'lib:a', size: SIZE }];

test('pinning keeps the order, is undone by pinning again and survives the stored text', () => {
  let list: Pin[] = [];
  list = togglePin(list, { type: 'sofa' }, 'Sofa');
  list = togglePin(list, { type: 'box', model: 'lib:a' }, 'A');
  list = togglePin(list, { type: 'box', piece: 'p1' }, 'Shelf');
  expect(parsePinned(JSON.stringify(list))).toEqual(list);
  expect(isPinned(list, { type: 'box', piece: 'p1' })).toBe(true);
  list = togglePin(list, { type: 'sofa' }, 'Soffa');   // whatever it is called now
  expect(list.map((x) => x.name)).toEqual(['A', 'Shelf']);
});

test('broken values are left out, nothing falls off the end', () => {
  for (const bad of [null, '', '{', '7', '{"type":"sofa"}', 'null']) expect(parsePinned(bad)).toEqual([]);
  expect(parsePinned(JSON.stringify([null, {}, { type: 'sofa', name: 3 }, 'sofa']))).toEqual([{ type: 'sofa' }]);
  expect(parsePinned(JSON.stringify(Array.from({ length: 40 }, (_, i) => `t${i}`))).length).toBe(40);
});

test('a Library model at its own size is the same pin with or without the size', () => {
  expect(pinOf({ type: 'box', model: 'lib:a', size: SIZE }, library)).toEqual({ type: 'box', model: 'lib:a' });
  expect(pinOf({ type: 'box', model: 'lib:a', size: [2, 0.5, 0.8] }, library).size).toEqual([2, 0.5, 0.8]);
  expect(pinOf({ type: 'box', model: 'house:x', size: SIZE }, library).size).toEqual(SIZE);
});

test('a pin whose model, piece or type is gone stays, as missing, and comes back with it', () => {
  const list: Pin[] = [{ type: 'box', model: 'lib:gone', name: 'Old cabinet' }, { type: 'box', piece: 'p1', name: 'Shelf' }, { type: 'sofa' }, { type: 'nothing' }];
  const have = { types: new Set(['sofa', 'box']), library: [] as { model: string }[], models: {}, used: [] as { model: string }[], mine: [] as { id: string }[], kit: () => false };
  expect(pinnedRows(list, have).map((r) => r.kind)).toEqual(['missing', 'missing', 'type', 'missing']);
  expect(pinnedRows([{ type: 'box', model: 'house:shelf', name: 'Of another house' }], have)).toEqual([]);
  expect(pinnedRows(list, { ...have, library: [{ model: 'lib:gone' }], mine: [{ id: 'p1' }] }).map((r) => r.kind)).toEqual(['library', 'mine', 'type', 'missing']);
});

test('a starred material that is gone is listed as missing and can be unstarred', () => {
  const doc = HouseDocument.parse(`house: x
material_favourites: [oak, gone, "#ff0000", sage]
materials:
  sage: {color: "#99aa99"}
floors:
  - {id: ground, z: 0, walls: [{from: [0, 0], to: [4, 0]}]}
`);
  expect(missingFavourites(doc.raw())).toEqual(['gone']);
  applyCommands(doc, [{ op: 'material.favourite', id: 'gone', on: false }]);
  expect(missingFavourites(doc.raw())).toEqual([]);
  expect((doc.raw() as any).material_favourites).toEqual(['oak', '#ff0000', 'sage']);
});
