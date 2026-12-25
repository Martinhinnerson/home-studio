// `above: closed` on a floor (#629): someone else's slab lies over it (a flat), so it is never open to the sky.

import { expect, test } from 'bun:test';
import { HouseDocument, HouseError, normalize } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { makeHouse } from '../src/core/templates.ts';

const sky = (raw: any) => inspectHouse(normalize(raw)).findings.filter((f) => f.reason.includes('open to the sky'));
const flat = () => HouseDocument.parse(makeHouse('apartment', {})).raw();

test('the apartment template has no open-sky findings', () => {
  const raw = flat();
  expect(raw.floors[0].above).toBe('closed');
  expect(sky(raw)).toEqual([]);
});

test('without the key a floor with no roof is still open to the sky', () => {
  const raw = flat();
  delete raw.floors[0].above;
  expect(sky(raw).length).toBeGreaterThan(0);
});

test('a bad value is refused', () => {
  const raw = flat();
  raw.floors[0].above = 'open';
  expect(() => normalize(raw)).toThrow(HouseError);
  expect(() => normalize(raw)).toThrow(/above must be 'closed'/);
});
