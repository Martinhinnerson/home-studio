// #427: collections as the editor keeps them (a fixed list, a saved search) and the answers to a search's questions.
// Fictional house; nothing on disk is written.
import { describe, expect, test } from 'bun:test';
import { addCollection, confirmMembers, deleteCollection, fixedCollection, isFixed, membership, newId, renameCollection, savedFind, setMembers } from '../src/app/collection-data.ts';
import { settle, questionKey } from '../src/app/find-query.ts';
import { collectionsOf, effectiveTargets, previewCollection } from '../src/core/collections.ts';
import { HouseDocument } from '../src/core/document.ts';
import { validate } from '../src/core/validate.ts';
import { houseElements, parseQuery, runFilter } from '../src/core/spatial-filter.ts';

const YAML = `house: Test   # keep me
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: bed_a, name: Bedroom north, rects: [[0, 0, 4, 4]]}
      - {key: bed_b, name: Bedroom south, rects: [[4, 0, 8, 4]]}
    lamps:
      - {id: lamp, kind: ceiling, at: [2, 2]}
      - {id: lamp-10, kind: ceiling, at: [6, 2]}
      - {id: festoon, kind: string, at: [3, 3]}
`;
const open = () => {
  const doc = HouseDocument.parse(YAML);
  return { doc, now: () => { const house = doc.house(), raw = doc.raw(); return { house, raw, els: houseElements(house, raw) }; } };
};
const one = (doc: HouseDocument) => collectionsOf(doc.raw())[0]!;

describe('a fixed list', () => {
  test('holds exactly its ids, in the core too, and says what is gone', () => {
    const { doc, now } = open();
    addCollection(doc, fixedCollection('a', 'A', ['lamp']));
    expect(isFixed(one(doc))).toBe(true);
    let { house, raw } = now();
    expect(membership(one(doc), house, raw)).toMatchObject({ fixed: true, members: ['lamp'], gone: [] });
    expect(effectiveTargets(one(doc), house, raw)).toEqual(['lamp']);      // not lamp-10, whose id contains it
    setMembers(doc, 'a', ['lamp', 'lamp-10']);
    doc.remove(['floors', 0, 'lamps', 0]);
    ({ house, raw } = now());
    expect(membership(one(doc), house, raw)).toMatchObject({ members: ['lamp-10'], gone: ['lamp'] });
    expect(doc.toString()).toContain('# keep me');
  });

  test('is a valid house file: later edits are not refused', () => {
    const { doc } = open();
    addCollection(doc, fixedCollection('a', 'A', ['lamp']));
    expect(validate(doc.raw()).filter((p) => JSON.stringify(p).includes('collections'))).toEqual([]);
  });

  test('of decorative and ordinary lights together is also what the core targets', () => {
    const { doc, now } = open();
    addCollection(doc, fixedCollection('d', 'D', ['festoon', 'lamp']));
    const { house, raw } = now();
    expect(effectiveTargets(one(doc), house, raw).sort()).toEqual(['festoon', 'lamp']);
    expect(previewCollection(one(doc), house, raw).notes).toEqual([]);
  });
});

test('a saved search follows the house; rename, confirm and delete', () => {
  const { doc, now } = open();
  addCollection(doc, savedFind('f', 'Lamps', { kind: ['lamp'] }, 'lamps', ['lamp', 'lamp-10']));
  renameCollection(doc, 'f', 'All lamps');
  doc.remove(['floors', 0, 'lamps', 0]);
  let { house, raw } = now();
  expect(membership(one(doc), house, raw)).toMatchObject({ fixed: false, members: ['lamp-10'], gone: ['lamp'], left: [] });
  confirmMembers(doc, 'f', ['lamp-10']);
  ({ house, raw } = now());
  expect(membership(one(doc), house, raw).gone).toEqual([]);
  expect(one(doc).name).toBe('All lamps');
  deleteCollection(doc, 'f');
  expect(doc.raw().collections).toBeUndefined();
});

test('ids come from the name and do not collide', () => {
  expect(newId('Kök & hall!', [])).toBe('kok-hall');
  expect(newId('Kök & hall!', ['kok-hall'])).toBe('kok-hall-2');
  expect(newId('!!!', [])).toBe('collection');
});

test('an answered question goes into the filter', () => {
  const { now } = open();
  const { house, raw, els } = now(), floors = house.floors.map((f) => f.id);
  const p = parseQuery('lamps in the bedroom', house, raw, els);
  const first = settle(p, new Map(), els, floors);
  expect(first.open.map((x) => x.ask)).toEqual(['room']);
  const done = settle(p, new Map([[questionKey(first.open[0]!.q), 'main/bed_b']]), els, floors);
  expect(done.open).toEqual([]);
  expect(runFilter(done.filter, house, raw).rows.map((r) => r.id)).toEqual(['lamp-10']);
  // near a room: the room's answer also settles "near what?"
  const near = parseQuery('lamps near the bedroom', house, raw, els), q = settle(near, new Map(), els, floors).open;
  const room = q.find((x) => x.q.options.includes('main/bed_a'))!;
  expect(settle(near, new Map([[questionKey(room.q), 'main/bed_a']]), els, floors)).toMatchObject({ open: [], filter: { near: { target: 'main/bed_a' } } });
});
