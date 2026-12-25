// The Home Assistant panel's decisions without a page (src/ha/panel-logic.ts): no house to edit (#646), and a publish
// Home Assistant refused (#647).
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { hasHouse, houseCounts, isEmptyHouse, isRefusal, refusal } from '../src/ha/panel-logic.ts';
import { sensorHouse } from './ha-files-fixture.ts';

test('a house is opened only when Home Assistant has one (#646)', () => {
  expect(hasHouse({ text: 'house: A\n', source: 'draft' })).toBe(true);
  expect(hasHouse({ text: 'house: A\n', source: 'published' })).toBe(true);
  expect(hasHouse({ text: null, source: 'none' })).toBe(false);
  expect(hasHouse({ text: null, source: 'draft' })).toBe(false);
});

test('a house is counted by its floors, rooms and walls (#647)', () => {
  const sensor = houseCounts(HouseDocument.parse(sensorHouse()).house({ dir: '.' }));
  expect(sensor).toEqual({ name: 'Sensor fixture', floors: 1, rooms: 1, walls: 4 });
  expect(isEmptyHouse(sensor)).toBe(false);
  const blank = houseCounts(HouseDocument.parse('house: New house\nfloors:\n  - {id: ground, z: 0}\n  - {id: upper, z: 3}\n').house({ dir: '.' }));
  expect(blank).toEqual({ name: 'New house', floors: 2, rooms: 0, walls: 0 });
  expect(isEmptyHouse(blank)).toBe(true);
  expect(isEmptyHouse({ name: '', floors: 1, rooms: 0, walls: 3 })).toBe(false);
});

test('only a different house is a refusal that may be forced (#647)', () => {
  expect(isRefusal({ code: 'different_house', message: 'Not published: this would replace Villa', reason: 'different_house' })).toBe(true);
  expect(isRefusal({ code: 'publish', message: 'Not published', reason: 'different_house' })).toBe(true);
  expect(isRefusal({ code: 'different_house', message: ' ' })).toBe(false);
  expect(isRefusal({ code: '409', message: 'This build is of draft revision 1, but the draft is at 2.' })).toBe(false);
  expect(isRefusal({ code: 'stale', message: 'saved elsewhere' })).toBe(false);
  expect(isRefusal({ code: '500', message: 'could not store' })).toBe(false);
  expect(isRefusal(null)).toBe(false);
  const empty = { name: 'New house', floors: 1, rooms: 0, walls: 0 };
  expect(refusal(' Empty house \n', empty)).toEqual({ reason: 'Empty house', house: empty, anyway: false });
  expect(refusal('Fewer rooms', { ...empty, rooms: 2, walls: 8 }).anyway).toBe(true);
});
