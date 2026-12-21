import { expect, test } from 'bun:test';
import { validate } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';

test('floor dimensions validate, survive a wall edit and stay outside physical geometry', async () => {
  const doc = HouseDocument.parse(await Bun.file('test/fixtures/editor/house.yaml').text());
  const path = ['floors', 0, 'plan_dimensions'];
  const before = doc.house();
  const line = { a: [0, 0], b: [6, 0], offset: -0.5 };
  doc.set(path, [line]);
  expect(validate(doc.raw())).toEqual([]);
  expect(doc.house()).toEqual(before);
  doc.set(['floors', 0, 'walls', 0, 'to'], [5, 0]);
  expect(HouseDocument.parse(doc.toString()).get(path)).toEqual([line]);
  doc.set(path, [{ ...line, a: [1] }]);
  expect(validate(doc.raw()).length).toBeGreaterThan(0);
});
