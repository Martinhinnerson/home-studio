// What a selection is in (#338): room, wall, what it stands on, and what several share.
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/app/document.ts';
import { ancestors, shared, standsOn } from '../src/app/trail.ts';
import type { Selection } from '../src/app/editor.ts';

const doc = HouseDocument.parse(`house: x
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: door, offset: 1}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 4]]}
    furniture:
      - {id: table, type: table, at: [2, 2]}
      - {id: chair, type: chair, at: [5, 5]}
    lamps:
      - {id: lamp, kind: table, at: [2, 2], z: 0.75}
      - {id: ceiling, kind: ceiling, at: [2, 2]}
`);
const raw = doc.raw(), floor = doc.house().floors[0]!;
const sel = (s: Partial<Selection>): Selection => ({ kind: 'item', path: ['floors', 0, 'furniture', 0], label: '', ...s }) as Selection;

test('a thing is in its room, and on what it stands on', () => {
  expect(standsOn(raw, 0, 'lamp')).toEqual(['table']);
  expect(standsOn(raw, 0, 'ceiling')).toEqual([]);
  expect(standsOn(raw, 0, 'table')).toEqual([]);
  expect(ancestors(raw, floor, 0, sel({ uid: 'lamp', path: ['floors', 0, 'lamps', 0] }))).toEqual(['ground.rooms[0]', 'table']);
  expect(ancestors(raw, floor, 0, sel({ uid: 'table' }))).toEqual(['ground.rooms[0]']);
  expect(ancestors(raw, floor, 0, sel({ uid: 'chair', path: ['floors', 0, 'furniture', 1] }))).toEqual([]);
});

test('an opening is in its wall; walls and rooms are on the floor', () => {
  expect(ancestors(raw, floor, 0, sel({ kind: 'opening', wall: 'ground.walls[0]', index: 0 }))).toEqual(['ground.walls[0]']);
  expect(ancestors(raw, floor, 0, sel({ kind: 'wall', src: 'ground.walls[0]' }))).toEqual([]);
  expect(ancestors(raw, floor, 0, sel({ kind: 'room', src: 'ground.rooms[0]' }))).toEqual([]);
});

test('several share the start of their trails', () => {
  expect(shared([['r', 't'], ['r']])).toEqual(['r']);
  expect(shared([['r', 't'], ['r', 't']])).toEqual(['r', 't']);
  expect(shared([['r'], []])).toEqual([]);
  expect(shared([['a'], ['b']])).toEqual([]);
  expect(shared([])).toEqual([]);
});
