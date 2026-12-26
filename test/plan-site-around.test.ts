// The site plan's view-only surroundings (#743): the neighbours' outlines, faint, and a map ground under the plot.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';

const house = () => loadHouse(readFileSync(join(import.meta.dir, '../examples/bungalow/house.yaml'), 'utf8'), { lenient: true }).house;

test('the site plan draws the neighbours\' outlines only when given, under the plot', () => {
  const h = house();
  expect(sitePlanSvg(h)).not.toContain('plan-neighbours');
  const svg = sitePlanSvg(h, { neighbours: [[[20, 0], [28, 0], [28, 7], [20, 7]], [[1, 1], [2, 2]]], under: '<g class="plan-map-ground"/>' });
  const path = /<path class="plan-neighbours"[^>]* d="([^"]+)"/.exec(svg);
  expect(path?.[1]).toBe('M20 0 L28 0 L28 7 L20 7Z');                 // a ring of two points is left out
  expect(svg.indexOf('plan-map-ground')).toBeLessThan(svg.indexOf('plan-neighbours'));
  expect(svg.indexOf('plan-neighbours')).toBeLessThan(svg.indexOf('<rect'));
});
