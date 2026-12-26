// Wishes while a building design is shown (#713): the wishes are the house's, so one is added only for a thing the house
// has, and filed where the house has it.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { twinElements } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { newWishTarget, type Lookup, type TwinElement } from '../src/core/wish-targets.ts';

const yaml = readFileSync(join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml'), 'utf8');
const lookup = (text: string): Lookup => {
  const doc = HouseDocument.parse(text);
  return { raw: doc.raw(), elements: twinElements(doc.house({ dir: '.' })) as unknown as TwinElement[], findItem: (uid) => doc.findItem(uid) };
};
// the house, and a design of it: the sofa moved, a bench and a room the house does not have
const design = yaml
  .replace('at: [2, 2], size', 'at: [5, 2], size')
  .replace('floor: wood_floor}\n', 'floor: wood_floor}\n      - {key: new-study, name: Study, rects: [[1, 1, 2, 2]], floor: concrete}\n    # end\n')
  .replace('    furniture:\n      - {id: sofa', '    furniture:\n      - {id: bench, type: box, name: Bench, at: [3, 3], size: [1, 0.4, 0.4]}\n      - {id: sofa');
const house = lookup(yaml), shown = lookup(design);
const item = (uid: string) => ({ kind: 'item', uid });

test('with no design shown the selection is filed as it is', () => {
  expect(newWishTarget(shown, null, item('bench'))).toMatchObject({ designOnly: false, target: { id: 'bench' } });
});
test('a thing only the design has gets no wish', () => {
  expect(newWishTarget(shown, house, item('bench'))).toEqual({ target: null, designOnly: true });
  expect(newWishTarget(shown, house, { kind: 'room', src: 'main.rooms[1]' })).toEqual({ target: null, designOnly: true });
});
test('a thing the house has too is filed where the house has it', () => {
  expect(newWishTarget(shown, house, item('sofa')).target?.at?.slice(0, 2)).toEqual([2, 2]);
  expect(newWishTarget(shown, house, { kind: 'room', src: 'main.rooms[0]' }).target?.id).toBe('floor:main:living');
});
test('nothing that takes a wish is neither', () => {
  expect(newWishTarget(shown, house, { kind: 'wall', src: 'main.walls[0]' })).toEqual({ target: null, designOnly: false });
});
