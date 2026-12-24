// Composed drawing sheets (B7, #230): sheets: in the house file, views at their own scale, a reference length
// that measures right at print scale for every view type, and views that do not fit flagged, never rescaled.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { composeSheet, sheetSet } from '../src/export/sheets.ts';
import { textWidth } from '../src/export/drawing.ts';
import { FRAME, PAD, STRIP } from '../src/export/sheet.ts';

const base = readFileSync(join(import.meta.dir, 'fixtures/terrain/hillside-walkout.yaml'), 'utf8');
const load = (sheets: string) => { const l = loadHouse(base + sheets, { lenient: true }); return { house: l.house, raw: l.document.raw() }; };
const ONE = `sheets:
  - number: A-101
    title: Garden level
    size: A1
    views:
      - {view: plan, floor: garden, preset: technical, scale: "1:50", at: [20, 20]}
      - {view: section, section: b, scale: "1:50", at: [290, 20]}
      - {view: elevation, wall: "garden.walls[0]", face: inner, scale: 1:50, at: [20, 300]}
  - {number: A-102, size: A3, views: [{view: plan, floor: entry, preset: furnished, scale: 100}]}
`;
/** View n's group and its caption. */
const viewSvg = (svg: string, n: number) => { const a = svg.indexOf(`data-view="${n}"`), b = svg.indexOf(`data-view="${n + 1}"`); return svg.slice(a, b < 0 ? undefined : b); };
/** A dimension chain's line length, mm, and its figure, m. */
const chain = (svg: string, kind: string) => {
  const g = svg.slice(svg.indexOf(`data-dim="${kind}"`));
  const n = (k: string) => Number(g.match(new RegExp(`${k}="([-\\d.]+)"`))![1]);
  return { mm: Math.hypot(n('x2') - n('x1'), n('y2') - n('y1')), m: Number(g.match(/data-len="(\d+)"/)![1]) / 1000 };
};
const translate = (svg: string, n: number) => svg.match(new RegExp(`data-view="${n}"[^>]*transform="translate\\(([-\\d.]+) ([-\\d.]+)\\)"`))!.slice(1).map(Number);

test('sheets load from the house file; a bad one is refused with its place', () => {
  const { house } = load(ONE);
  expect(house.sheets!.map((s) => [s.number, s.size, s.views.map((v) => [v.view, v.scale])])).toEqual([
    ['A-101', 'A1', [['plan', 50], ['section', 50], ['elevation', 50]]], ['A-102', 'A3', [['plan', 100]]]]);
  expect(() => load('sheets: [{number: 1, views: [{view: plan, scale: "1:75"}]}]\n')).toThrow(/sheets\[0\]\.views\[0\]\.scale/);
  expect(() => load('sheets: [{number: 1, views: [{view: section, scale: 50}]}]\n')).toThrow(/names its cut/);
});

test('1 m at 1:50 measures 20 mm on the sheet in each view type', () => {
  const { house, raw } = load(ONE);
  const s = composeSheet(house, raw, house.sheets![0], { date: '2026-12-24' });
  expect(s.problems).toEqual([]);
  expect(s.svg).toMatch(/width="841mm" height="594mm" viewBox="0 0 841 594"/);   // one SVG unit is one mm
  for (const v of s.views) {
    const a = v.toSheet(0, 0), b = v.toSheet(1, 0), c = v.toSheet(0, 1);
    expect(Math.abs(b[0] - a[0])).toBeCloseTo(20, 6);
    expect(Math.abs(c[1] - a[1])).toBeCloseTo(20, 6);
    expect(viewSvg(s.svg, v.index)).toContain('data-scalebar-mm="20"');
  }
  // measured in the SVG itself: the plan's metres are scaled by 20 under a plain translate, and the plan's and
  // the section's overall dimension lines are 20 mm per metre of their figure
  expect(viewSvg(s.svg, 1)).toMatch(/data-plan="garden" transform="translate\([-\d.]+ [-\d.]+\) scale\(20\)"/);
  for (const n of [1, 2]) { const c = chain(viewSvg(s.svg, n), 'overall'); expect(c.m).toBeGreaterThan(5); expect(c.mm).toBeCloseTo(c.m * 20, 1); }
  // the elevation's face: the 10 m wall is 200 mm wide, placed at its `at`
  const face = viewSvg(s.svg, 3).match(/<polygon points="([^"]+)"[^>]*data-face=/)![1].split(' ').map((p) => Number(p.split(',')[0]));
  expect(Math.max(...face) - Math.min(...face)).toBeCloseTo(200, 1);
  expect(translate(s.svg, 3)).toEqual([20, 300]);
  // and the PDF page is the sheet's size in points
  const set = sheetSet(house, raw, { date: '2026-12-24' });
  const pdf = new TextDecoder('latin1').decode(set.pdf), box = [...pdf.matchAll(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  expect(box.length).toBe(2);
  expect(box[0][0]).toBeCloseTo(841 / 25.4 * 72, 0);
  expect(box[1][0]).toBeCloseTo(420 / 25.4 * 72, 0);
});

test('a view that does not fit at its scale, or overlaps another, is flagged and keeps its scale', () => {
  const { house, raw } = load(`sheets:
  - number: S1
    size: A4
    views:
      - {view: section, section: b, scale: "1:50", at: [15, 15]}
      - {view: plan, floor: entry, scale: "1:200", at: [20, 20]}
`);
  const s = composeSheet(house, raw, house.sheets![0], { date: '2026-12-24' });
  expect(s.problems[0]).toMatch(/view 1 .*does not fit at 1:50/);
  expect(s.problems[1]).toMatch(/view 2 .*overlaps view 1/);
  expect(s.views.map((v) => v.scale)).toEqual([50, 200]);
  expect(s.svg).toContain('data-problem-box="1"');
  expect(sheetSet(house, raw).problems.length).toBe(2);
});

test('views without `at` flow onto the sheet; a sheet with one scale says it in the title block', () => {
  const { house, raw } = load(ONE);
  const s = composeSheet(house, raw, house.sheets![1], { date: '2026-12-24' });
  expect(s.problems).toEqual([]);
  expect(translate(s.svg, 1)).toEqual([15, 15]);
  expect(s.svg).toContain('data-preset="furnished"');
  expect(s.svg).toMatch(/data-tb="scale"[^>]*>Scale 1:100</);
  expect(s.svg).toMatch(/data-tb="number"[^>]*>A-102</);
  expect(composeSheet(house, raw, house.sheets![0]).svg).toMatch(/data-tb="scale"[^>]*>Scale 1:50</);
});

/** Every point drawn by view n, sheet mm: its sheet-mm marks (clipped hatching left out) and, in the plan's
 *  metres, the door leaves and swings (start, end and middle of each arc). */
function drawnPoints(svg: string, n: number): { pts: [number, number][]; doors: number } {
  let g = svg.slice(svg.indexOf(`data-view="${n}"`), svg.indexOf(`data-caption="${n}"`));
  const [tx, ty] = g.match(/transform="translate\(([-\d.]+) ([-\d.]+)\)"/)!.slice(1).map(Number);
  const pts: [number, number][] = [];
  let doors = 0;
  const plan = g.match(/<g data-plan="[^"]*" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)">/);
  if (plan) {
    const [ox, oy, K] = plan.slice(1).map(Number), at = (x: number, y: number): [number, number] => [tx + ox + K * x, ty + oy - K * y];
    for (const m of g.matchAll(/class="plan-door"[^>]*><path[^>]* d="M([-\d.]+) ([-\d.]+) A([\d.]+) [\d.]+ 0 0 [01] ([-\d.]+) ([-\d.]+)"\/><path[^>]* d="M([-\d.]+) ([-\d.]+) L/g)) {
      const [u, v, r, ex, ey, hx, hy] = m.slice(1).map(Number);
      const mx = (u + ex) / 2 - hx, my = (v + ey) / 2 - hy, l = Math.hypot(mx, my) || 1;
      pts.push(at(u, v), at(ex, ey), at(hx, hy), at(hx + mx / l * r, hy + my / l * r)); doors++;
    }
    g = g.replace(/<g data-plan=[\s\S]*?<\/g><\/g><\/g>(?=\n)/, '');
  }
  g = g.replace(/<clipPath[\s\S]*?<\/clipPath>/g, '').replace(/<g clip-path="[^"]*"[^>]*>[\s\S]*?<\/g>/g, '');
  const num = (t: string, k: string) => Number(t.match(new RegExp(` ${k}="([-\\d.]+)"`))?.[1] ?? NaN);
  for (const [t] of g.matchAll(/<line [^>]*>/g)) pts.push([tx + num(t, 'x1'), ty + num(t, 'y1')], [tx + num(t, 'x2'), ty + num(t, 'y2')]);
  for (const [t] of g.matchAll(/<rect [^>]*>/g)) if (!Number.isNaN(num(t, 'x'))) pts.push([tx + num(t, 'x'), ty + num(t, 'y')], [tx + num(t, 'x') + num(t, 'width'), ty + num(t, 'y') + num(t, 'height')]);
  for (const m of g.matchAll(/<poly(?:gon|line) points="([^"]+)"/g)) for (const p of m[1].trim().split(/\s+/)) { const [x, y] = p.split(',').map(Number); pts.push([tx + x, ty + y]); }
  for (const m of g.matchAll(/<text ([^>]*)>([^<]*)</g)) {
    const x = num(m[1], 'x'), y = num(m[1], 'y'), w = m[1].includes('rotate(') ? 0 : textWidth(m[2], num(m[1], 'font-size'));
    const a = m[1].match(/text-anchor="(\w+)"/)?.[1], x0 = a === 'start' ? x : a === 'end' ? x - w : x - w / 2;
    pts.push([tx + x0, ty + y], [tx + x0 + w, ty + y]);
  }
  return { pts, doors };
}

test('everything a view draws, door swings and dimension tiers too, lies inside its box and the drawing area', () => {
  const { house, raw } = load(ONE.replace('sheets:\n', `sheets:
  - number: A-100
    size: A2
    views:
      - {view: plan, floor: entry, preset: presentation, scale: "1:50"}
      - {view: plan, floor: garden, preset: technical, scale: "1:50"}
`));
  let doors = 0;
  for (const spec of house.sheets!) {
    const s = composeSheet(house, raw, spec, { date: '2026-12-24' }), [a, b] = spec.size === 'A1' ? [841, 594] : spec.size === 'A2' ? [594, 420] : [420, 297];
    expect(s.problems).toEqual([]);
    for (const v of s.views) {
      const [x0, y0, x1, y1] = v.box, { pts, doors: d } = drawnPoints(s.svg, v.index);
      expect(pts.length).toBeGreaterThan(4);
      doors += d;
      const out = pts.filter(([x, y]) => x < x0 - .01 || x > x1 + .01 || y < y0 - .01 || y > y1 + .01);
      expect({ sheet: spec.number, view: v.index, out }).toEqual({ sheet: spec.number, view: v.index, out: [] });
      expect(x0).toBeGreaterThanOrEqual(FRAME + PAD - .01); expect(y0).toBeGreaterThanOrEqual(FRAME + PAD - .01);
      expect(x1).toBeLessThanOrEqual(a - FRAME - PAD + .01); expect(y1).toBeLessThanOrEqual(b - FRAME - STRIP - PAD + .01);
    }
  }
  expect(doors).toBeGreaterThan(0);
});
