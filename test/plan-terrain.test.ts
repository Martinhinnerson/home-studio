// The terrain on the site plan (#153): contour lines, controls, relief, and no change without terrain.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { contourInterval, contourLines, heightText } from '../src/app/plan-terrain.ts';
import { labelPlacer, sitePlanSvg } from '../src/app/plan-site.ts';
import type { TerrainGrid } from '../src/geom/terrain.ts';

const raw = () => parse(readFileSync(join(import.meta.dir, 'fixtures/terrain/house.yaml'), 'utf8'));
const house = (r = raw()) => normalize(r);

/** A plane rising 0.1 m per metre in x (0..5 m over 51 nodes), flat in y. */
function plane(): TerrainGrid {
  const nx = 51, ny = 21, step = 0.1, h = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = 0.1 * (i * step) - 0.03;
  return { x0: 0, y0: 0, step, nx, ny, h };
}

describe('contour lines', () => {
  test('on a plane they are straight, evenly spaced and in order', () => {
    const lines = contourLines(plane(), 0, 0.25);
    expect(lines.map((l) => l.h)).toEqual([0, 0.25]);          // the plane spans -0.03 .. 0.47
    for (const l of lines) {
      expect(l.chains.length).toBe(1);
      const ch = l.chains[0];
      for (const [x] of ch) expect(x).toBeCloseTo((l.h + 0.03) / 0.1, 5);   // x = (h+0.03)/0.1: a vertical line
      expect(ch[0][1]).toBeCloseTo(0, 5);
      expect(ch[ch.length - 1][1]).toBeCloseTo(2, 5);
    }
    expect(lines[1].chains[0][0][0] - lines[0].chains[0][0][0]).toBeCloseTo(2.5, 5);
  });
  test('whole metres are strong, the rest fine; the interval follows the height range', () => {
    expect(contourInterval(2)).toBe(0.25);
    expect(contourInterval(8)).toBe(0.5);
    expect(contourInterval(30)).toBe(1);
    const nx = 3, ny = 3, h = new Float32Array(9).map((_, k) => (k % 3) * 1.3);       // 0 .. 2.6 in x
    const lines = contourLines({ x0: 0, y0: 0, step: 1, nx, ny, h }, 0, 0.5);
    expect(lines.filter((l) => l.strong).map((l) => l.h)).toEqual([1, 2]);
    expect(lines.filter((l) => !l.strong).map((l) => l.h)).toEqual([0.5, 1.5, 2.5]);
  });
  test('heights read +0.6 / -1.25 / 0', () => {
    expect([heightText(0.6), heightText(-1.25), heightText(0.001)]).toEqual(['+0.6', '-1.25', '0']);
  });
});

describe('the site plan with terrain', () => {
  const h = house();
  const svg = sitePlanSvg(h);
  test('contours are drawn, with a label for each strong line', () => {
    const labels = [...svg.matchAll(/data-contour-label="([^"]+)"/g)].map((m) => Number(m[1]));
    expect(labels.length).toBeGreaterThan(2);
    for (const l of labels) expect(Math.abs(l - Math.round(l))).toBeLessThan(1e-9);     // whole metres only
    const fine = new Set([...svg.matchAll(/data-contour="([^"]+)"/g)].map((m) => Number(m[1])));
    expect([...fine].some((v) => Math.abs(v - Math.round(v)) > 1e-9)).toBe(true);        // and finer lines
  });
  test('controls carry their data attributes', () => {
    const t = h.site.terrain!;
    for (const p of t.points) expect(svg).toContain(`data-terrain-point="${p.uid}"`);
    for (const l of t.lines) {
      expect(svg).toContain(`data-terrain-line="${l.uid}"`);
      expect(svg).toContain(`data-terrain-label="${l.uid}"`);
    }
    const pad = t.lines.find((l) => l.flat)!, bank = t.lines.find((l) => !l.closed)!;
    expect(svg).toContain(`data-terrain-hatch="${pad.uid}"`);
    expect(svg).not.toContain(`data-terrain-hatch="${bank.uid}"`);
    expect(new RegExp(`data-terrain-line="${bank.uid}"[^>]*stroke-dasharray`).test(svg)).toBe(true);       // open: dashed
    expect(new RegExp(`data-terrain-line="${pad.uid}"[^>]*stroke-dasharray`).test(svg)).toBe(false);       // closed: solid
    expect(svg.match(/data-terrain-corner/g)!.length).toBe(4);
  });
  test('relief is off by default and on by option', () => {
    expect(svg).not.toContain('data-terrain-relief');
    expect(sitePlanSvg(h, { relief: true })).toContain('data-terrain-relief');
    expect(sitePlanSvg(h, { contours: false })).not.toContain('data-contour=');
    expect(sitePlanSvg(h, { terrain: false })).not.toContain('data-terrain-point');
  });
  test('the markup is well formed enough for the rasteriser', () => {
    expect(svg).not.toMatch(/<g data-terrain-[a-z]+ [a-z]/);
  });
});

describe('without terrain', () => {
  test('the site plan is identical, whatever the terrain options', () => {
    const r = raw();
    delete r.site.terrain;
    const h = house(r);
    const base = sitePlanSvg(h);
    expect(base).not.toContain('terrain');
    expect(base).not.toContain('data-contour');
    expect(sitePlanSvg(h, { relief: true, contours: true, terrain: true })).toBe(base);
  });
});

test('names keep clear of each other and of the height texts (#569)', () => {
  const names = labelPlacer();
  names.take(0, 0.12, '+1.28 flat', 0.3);
  const [, y] = names.place(0, 0, 'Entry terrace', 0.3);
  expect(Math.abs(y - 0.12)).toBeGreaterThanOrEqual(0.3);
  expect(names.place(10, 0, 'Entry terrace', 0.3)).toEqual([10, 0]);    // nothing near: where it was asked
});
