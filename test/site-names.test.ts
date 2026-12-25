// Names on the site plan at any zoom (#608).
import { expect, test } from 'bun:test';
import { arrangeNames, MAX_PX, MIN_PX, type SiteName } from '../src/app/site-names.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { loadHouse } from '../src/core/index.ts';
import { readFileSync } from 'node:fs';

const names: SiteName[] = [
  { x: 0, y: 0, text: 'Small path', size: 0.3, rank: 300 },
  { x: 0, y: 0.4, text: 'House', size: 0.4, rank: 400 },
  { x: 20, y: 0, text: 'Lawn', size: 0.3, rank: 301 },
];

test('far out a name is as high as can be read, and the one that matters most keeps its place', () => {
  const far = arrangeNames(names, 0.06);
  for (const n of far) expect(n.size).toBeCloseTo(0.66, 9);
  expect(far.map((n) => n.shown)).toEqual([false, true, true]);
});

test('closer in the others get room, and no name fills the view', () => {
  const near = arrangeNames(names, 0.005);
  expect(near.every((n) => n.shown)).toBe(true);
  for (const mpp of [0.2, 0.05, 0.02, 0.01, 0.002]) for (const n of arrangeNames(names, mpp)) {
    expect(n.size / mpp).toBeGreaterThanOrEqual(MIN_PX - 1e-9);
    expect(n.size / mpp).toBeLessThanOrEqual(MAX_PX + 1e-9);
  }
});

test('a turned name takes the room it stands on', () => {
  const pair = (deg: number) => arrangeNames([{ x: 0, y: 0, text: '101.50 metres', size: 0.3, deg, rank: 2 }, { x: 0, y: 1, text: 'A', size: 0.3, rank: 1 }], 0.03)[1]!.shown;
  expect(pair(0)).toBe(true);
  expect(pair(90)).toBe(false);
});

test('a drawing for export is as it was: the ranks are only written for the screen', () => {
  const house = loadHouse(readFileSync('test/fixtures/terrain/house.yaml', 'utf8')).house;
  const plain = sitePlanSvg(house), screen = sitePlanSvg(house, { rank: true });
  expect(plain).not.toContain('data-rank');
  expect(screen).toContain('data-rank');
  expect(screen.replace(/ data-rank="[^"]*"/g, '')).toBe(plain);
});
