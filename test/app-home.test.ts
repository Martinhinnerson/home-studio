// #305: the card's small plan, the files a house is missing and the house drawn without their models, a draft's
// differences, and pinned entries in the recent list.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { draftDiff, houseName, missingFiles, planThumb, withoutModels } from '../src/app/home-logic.ts';
import { RECENT_MAX, recentAfter } from '../src/app/recent.ts';

const house = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');

test('the card picture is a small plan without words, within its size', () => {
  const picture = planThumb(house);
  expect(picture).toStartWith('<svg');
  expect(picture).not.toContain('<text');
  expect(planThumb(house, 10)).toBe('');              // too big even as walls and rooms: no picture
  expect(planThumb('floors: [')).toBe('');
  expect(planThumb('house: A\nfloors:\n  - {id: g, z: 0}\n')).toBe('');
});

test('missing files are the ones the house names and cannot read', async () => {
  const text = 'floors:\n  - furniture:\n      - {type: import, model: assets/a.glb}\n      - {type: box, model: assets/b.glb}\n      - {type: box, model: "lib:chair"}\n';
  const read = async (p: string) => { if (p !== 'assets/b.glb') throw new Error('no'); };
  expect(await missingFiles(text, read)).toEqual(['assets/a.glb']);
  expect(await missingFiles(': [', read)).toEqual([]);
});

test('objects with a missing model are left out of a copy, the rest is the same', () => {
  const value = { floors: [{ furniture: [{ model: './assets/a.glb' }, { model: 'assets/b.glb' }], walls: [1] }], site: { x: [2] } };
  const out = withoutModels(value, new Set(['assets/a.glb']));
  expect(out.floors[0]!.furniture).toEqual([{ model: 'assets/b.glb' }]);
  expect(value.floors[0]!.furniture.length).toBe(2);
  expect(out.floors[0]!.walls).toBe(value.floors[0]!.walls);
  expect(out.site).toBe(value.site);
  expect(withoutModels(value, new Set(['other.glb']))).toBe(value);
});

test('what a draft differs in from the file', () => {
  expect(draftDiff(house, house)!.changes).toEqual([]);
  expect(draftDiff(house, house.replace(/^house: .*$/m, 'house: Another'))!.changes.length).toBe(1);
  expect(draftDiff(house, 'a: [')).toBeNull();
  expect(houseName('house: Cabin\n')).toBe('Cabin');
  expect(houseName(': [')).toBe('');
});

test('pinned projects stay, beside the newest others', () => {
  const list = [{ id: 'pin', opened: 0, pinned: true }, ...Array.from({ length: RECENT_MAX }, (_, i) => ({ id: `e${i}`, opened: i + 1 }))];
  const added = recentAfter(list, { id: 'new', opened: 100 }, new Set());
  expect(added.drop).toEqual(['e0']);
  expect(added.keep.map((e) => e.id)).toContain('pin');
  expect(added.keep.length).toBe(RECENT_MAX + 1);
});
