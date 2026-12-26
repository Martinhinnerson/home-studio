// The site plan's sheet (#721): detached buildings with a readable name, outside measures and the distance to the
// property line; round things round.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import type { House, P2 } from '../src/core/spec.ts';
import { drawingSvg, textWidth } from '../src/export/drawing.ts';
import { siteBuildings } from '../src/export/site-sheet.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml'), 'utf8');
const load = (s: string) => loadHouse(s, { lenient: true }).house;
const house = load(text);
const sheet = (h: House, o = {}) => drawingSvg(h, { floor: 'site', date: '', ...o });
const lens = (svg: string, kind: string) => [...svg.matchAll(new RegExp(`data-site-dim="${kind}" data-building="([^"]+)"`, 'g'))].map((m) => m[1]);
const figures = (svg: string) => [...svg.matchAll(/data-len="(\d+)"/g)].map((m) => Number(m[1]));

test('sizes and distances are measured outside the walls, on a turned building too', () => {
  const [main, one, two] = siteBuildings(house);
  expect(main!.building).toBeNull();
  expect([two!.width, two!.depth, two!.toLine!.length, two!.toBuilding!.length].map((v) => +v.toFixed(3))).toEqual([4.3, 4.3, 15.85, 9.7]);
  expect([one!.width, one!.depth].map((v) => +v.toFixed(3))).toEqual([5.3, 4.3]);      // turned 30°
  // the turned one's highest corner to the plot's top edge, worked out by hand
  const a = Math.PI / 6, top = 8 + 5.15 * Math.sin(a) + 4.15 * Math.cos(a);
  expect(one!.toLine!.length).toBeCloseTo(24 - top, 3);
  expect(one!.toLine!.a[0]).toBeCloseTo(one!.toLine!.b[0], 6);                           // straight up
});

test('the property line is the parcel when there is one, and a building across it has no distance', () => {
  const parcel: P2[] = [[-20, -10], [40, -10], [40, 30], [-20, 30]];
  const h = load(text.replace('  plot: [', `  parcel: {outline: ${JSON.stringify(parcel)}}\n  plot: [`));
  expect(siteBuildings(h)[2]!.toLine!.length).toBeCloseTo(20 - 14.15, 6);
  const cut = load(text.replace('  plot: [', `  parcel: {outline: ${JSON.stringify([[-12, -10], [40, -10], [40, 30], [-12, 30]])}}\n  plot: [`));
  expect(siteBuildings(cut)[2]!.toLine).toBeNull();
});

test('the sheet has each name once, at a readable size, clear of the figures', () => {
  for (const scale of [200, 500] as const) {
    const d = sheet(house, { scale, sheet: 'A2' });
    for (const name of ['Cottage 1', 'Cottage 2']) {
      const got = [...d.svg.matchAll(new RegExp(`<text[^>]*font-size="([\\d.]+)"[^>]*>${name}</text>`, 'g'))];
      expect(got).toHaveLength(1);
      expect(Number(got[0]![1])).toBeGreaterThanOrEqual(2.2);                            // mm on paper
      expect(d.svg).toContain(`data-building-name="${name}"`);
    }
    expect(lens(d.svg, 'size')).toEqual(['Cottage 1', 'Cottage 1', 'Cottage 2', 'Cottage 2']);
    expect(lens(d.svg, 'line')).toEqual(['Cottage 1', 'Cottage 2']);
    expect(figures(d.svg)).toEqual(expect.arrayContaining([5300, 4300, 15850, 9700]));
    const boxes = d.boxes.filter((b) => /^(label Cottage|site )/.test(b.what)).map((b) => b.box);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]).toBe(false)));
  }
  expect(textWidth('Cottage 1', 2.2)).toBeGreaterThan(5);
});

test('names are escaped, and the layers can be turned off', () => {
  const h = load(text.replace('building: Cottage 2', 'building: "Åsa & <b>"'));
  const d = sheet(h);
  expect(d.svg).toContain('>Åsa &amp; &lt;b&gt;</text>');
  expect(d.svg).not.toContain('<b>');
  const bare = sheet(house, { layers: ['rooms', 'walls'] }).svg;
  expect(bare).not.toContain('data-site-dim');
  expect(bare).not.toContain('>Cottage 1<');
});

test('what is round is drawn round; the editor’s plan keeps the names of its own', () => {
  const h = load(text.replace('  grade: -0.3', '  grade: -0.3\n  outdoor:\n    - {type: trampoline, at: [-20, 10], r: 1.6}\n    - {type: trampoline, at: [-20, -10], size: [4, 2, 0.9], rot: 30}\n    - {type: shed, at: [20, -10], size: [3, 2, 2]}'));
  const svg = sitePlanSvg(h);
  expect(svg).toMatch(/<ellipse data-item="[^"]+" data-uid="[^"]+" cx="-20" cy="10" rx="1.6" ry="1.6"/);
  expect(svg).toMatch(/<ellipse [^>]*cx="-20" cy="-10" rx="2" ry="1" transform="rotate\(30 -20 -10\)"/);
  expect(svg).toMatch(/<path data-item="[^"]+"[^>]*d="M18.5/);
  expect(svg).toContain('>Cottage 1</text>');
});
