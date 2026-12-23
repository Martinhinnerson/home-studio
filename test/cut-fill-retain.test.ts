// Cut and fill over retaining-wall (breakline) terrain (#381): the ground steps at a wall, so a plain grid converges
// slowly; adaptive refinement and the exact cut along the wall make the default step accurate.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import type { P2 } from '../src/core/spec.ts';
import { cutFill, siteBreaks, siteSurface } from '../src/geom/cut-fill.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/terrain/retain.yaml'), 'utf8');
const site = loadHouse(TEXT).house.site;
const flat = { ...site, terrain: undefined };
const [x0, y0, x1, y1] = site.plot;
const plot: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const from = siteSurface(flat), to = siteSurface(site), breaks = siteBreaks(site);

test('the fixture has breaklines and a real step', () => {
  expect(breaks.length).toBeGreaterThan(0);
  expect(to(5, 7.3) - to(5, 7.2)).toBeGreaterThan(1);   // 1.2 m step across the terrace wall
});

test('adaptive estimate converges with --step refinement and beats the plain grid', () => {
  const ref = cutFill(from, to, plot, 0.05, { breaks, maxDepth: 4 });
  const plain = [1, 0.5, 0.25].map((s) => Math.abs(cutFill(from, to, plot, s, { maxDepth: 0 }).fill - ref.fill));
  const adaptive = [1, 0.5, 0.25].map((s) => Math.abs(cutFill(from, to, plot, s, { breaks }).fill - ref.fill));
  expect(adaptive[2]).toBeLessThanOrEqual(adaptive[0] + 1e-9);
  expect(adaptive[2]).toBeLessThan(plain[2]);
  expect(adaptive[2] / ref.fill).toBeLessThan(0.002);    // default step: within 0.2 %
  expect(plain[0]).toBeGreaterThan(adaptive[0]);
});

test('a cut line is refined: fewer leaves than a full fine grid, and the tilt is accurate to 1e-3', () => {
  const r = cutFill(() => 0, (x) => 0.1 * (x - 5.2), [[0, 0], [10, 0], [10, 6], [0, 6]], 0.5);
  expect(r.cut).toBeCloseTo(8.112, 3); expect(r.fill).toBeCloseTo(6.912, 3);
  expect(r.leaves).toBeGreaterThan(r.cells);
  expect(r.leaves).toBeLessThan(r.cells * 16);
});

test('a step surface: exact cut along the breakline', () => {
  // ground rises by 1 m across x = 3.3 (not on a grid line)
  const step = (x: number) => (x > 3.3 ? 1 : 0);
  const r = cutFill(() => 0, step, [[0, 0], [10, 0], [10, 4], [0, 4]], 1, { breaks: [[[3.3, -1], [3.3, 5]]] });
  expect(r.fill).toBeCloseTo(6.7 * 4, 9);
});
