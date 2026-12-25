// The Home Assistant panel's decisions without a page (src/ha/panel-logic.ts): no house to edit (#646), and a publish
// Home Assistant refused (#647), a house opened over another draft (#660), and trying again while it does not answer (#661).
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { hasHouse, houseCounts, isEmptyHouse, isRefusal, refusal, replacesOther, retryDelay } from '../src/ha/panel-logic.ts';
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

test('saving over the draft asks only when it holds another house (#660)', () => {
  const villa = { name: 'Villa', floors: 2, rooms: 9, walls: 40 };
  expect(replacesOther(null, villa)).toBe(false);                                     // nothing kept there yet
  expect(replacesOther(villa, { ...villa, rooms: 10 })).toBe(false);                  // the same house, edited
  expect(replacesOther(villa, { ...villa, name: ' villa ' })).toBe(false);
  expect(replacesOther(villa, { ...villa, name: 'Small villa' })).toBe(true);         // an example or another file
  expect(replacesOther(villa, { name: 'Villa', floors: 1, rooms: 0, walls: 0 })).toBe(true);   // emptied
  expect(replacesOther({ name: 'Villa', floors: 1, rooms: 0, walls: 0 }, { name: 'Villa', floors: 1, rooms: 0, walls: 0 })).toBe(false);
});

test('reading the draft is tried again sooner first, then every 30 s (#661)', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 20].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  expect(retryDelay(0)).toBe(1000);
});
