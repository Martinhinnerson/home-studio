// #355: picking in the site plan: an area on the lawn (paving, a bed, a pond) is picked, not the lawn under
// it; the lawn is picked only where it shows (not on the house); lines and things still win over areas.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { sitePick } from '../src/app/site-pick.ts';

const garden = () => loadHouse(readFileSync(join(import.meta.dir, 'fixtures/site/garden.yaml'), 'utf8')).house;

test('an area drawn over the lawn wins over the lawn', () => {
  const h = garden();
  expect(sitePick(h, [13, 7.5], 0.05)).toBe('patio');
  expect(sitePick(h, [-7, 3], 0.05)).toBe('bed-west');
  expect(sitePick(h, [15.5, 12.5], 0.05)).toBe('pond');
  expect(sitePick(h, [-4, -5], 0.05)).toBe('l-paving');
  expect(sitePick(h, [12, 3], 0.05)).toBe('deck');
});

test('the lawn is picked where it shows, not under the house', () => {
  const h = garden();
  expect(sitePick(h, [-6, 13], 0.05)).toBe('lawn');
  expect(sitePick(h, [18.5, -5], 0.05)).toBe('lawn');
  expect(sitePick(h, [5, 5], 0.05)).toBeNull();
});

test('lines and things still win over the areas they lie on', () => {
  const h = garden();
  expect(sitePick(h, [3, -6], 0.05)).toBe('front-path');
  expect(sitePick(h, [-4, 3], 0.05)).toBe(h.site.outdoor[0].uid!);
});

test('of two overlapping areas of one kind, the later one (drawn on top) wins', () => {
  const h = garden();
  h.site.features!.push({ ...h.site.features!.find((f) => f.uid === 'patio')!, uid: 'patio-2', points: [[12, 7], [14, 7], [14, 8], [12, 8]] });
  expect(sitePick(h, [13, 7.5], 0.05)).toBe('patio-2');
  expect(sitePick(h, [11.5, 8.5], 0.05)).toBe('patio');
});
