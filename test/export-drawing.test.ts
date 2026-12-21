import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { DrawingFitError, drawingSvg, mmText } from '../src/export/drawing.ts';
import { pathOps, svgToPdf } from '../src/export/pdf.ts';

const YAML = `house: Test cottage
site: {plot: [-10, -10, 15, 14]}
floors:
  - id: main
    name: Main floor
    z: 0
    walls:
      - {from: [0, 0], to: [5, 0], openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [5, 0], to: [5, 4]}
      - {from: [5, 4], to: [0, 4], openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [2.5, 0], to: [2.5, 4], openings: [{type: door, offset: 1.5, width: 0.8}]}
    rooms:
      - {key: a, name: West room, rects: [[0, 0, 2.5, 4]]}
      - {key: b, name: East room, rects: [[2.5, 0, 5, 4]]}
`;
const house = () => loadHouse(YAML, { lenient: true }).house;
const DATE = '2026-12-21';
const attr = (svg: string, name: string) => svg.match(new RegExp(`<svg[^>]* ${name}="([^"]*)"`))![1];

test('a 5 m wall measures 100 mm on the sheet at 1:50', () => {
  const d = drawingSvg(house(), { scale: 50, sheet: 'A4', date: DATE });
  const a = d.toSheet([0, 0]), b = d.toSheet([5, 0]);
  expect(b[0] - a[0]).toBeCloseTo(100, 6);
  expect(d.toSheet([0, 4])[1] - a[1]).toBeCloseTo(-80, 6);       // north is up
  expect(d.svg).toContain('scale(20)');                            // the plan group: 20 mm a metre
  // the overall chain along the south side: from x = the wall's outer face to the other, figure in mm
  const overall = d.svg.match(/<g data-dim="overall" data-side="s">\s*<line x1="([\d.]+)"[^>]*x2="([\d.]+)"/)!;
  const len = Number(overall[2]) - Number(overall[1]);
  const fig = Number(d.svg.match(/<g data-dim="overall" data-side="s">[\s\S]*?data-len="(\d+)"/)![1]);
  expect(len).toBeCloseTo(fig / 1000 * 20, 1);
  expect(fig).toBeGreaterThanOrEqual(5000);
  // the scale bar's unit is 1 m = 20 mm
  expect(d.svg).toContain('data-scalebar="1" data-scalebar-mm="20"');
  expect(drawingSvg(house(), { scale: 100, date: DATE }).svg).toContain('data-scalebar-mm="10"');
});

test('the SVG is the sheet in millimetres', () => {
  for (const [sheet, orientation, w, h] of [['A4', 'landscape', 297, 210], ['A4', 'portrait', 210, 297], ['A3', 'landscape', 420, 297], ['A3', 'portrait', 297, 420]] as const) {
    const d = drawingSvg(house(), { sheet, orientation, scale: 50, date: DATE });
    expect([d.width, d.height]).toEqual([w, h]);
    expect(attr(d.svg, 'width')).toBe(`${w}mm`);
    expect(attr(d.svg, 'height')).toBe(`${h}mm`);
    expect(attr(d.svg, 'viewBox')).toBe(`0 0 ${w} ${h}`);
  }
});

test('the title block names the house, floor, scale, date and sheet', () => {
  const d = drawingSvg(house(), { sheet: 'A3', scale: 100, date: DATE });
  const tb = (k: string) => d.svg.match(new RegExp(`data-tb="${k}">([^<]*)<`))![1];
  expect(tb('title')).toBe('Test cottage');
  expect(tb('floor')).toBe('Main floor');
  expect(tb('scale')).toBe('Scale 1:100');
  expect(tb('date')).toBe(DATE);
  expect(tb('sheet')).toBe('A3 landscape');
  expect(d.svg).toContain('data-north');
  expect(d.fileName).toBe('test-cottage-main-1-100-a3');
  expect(drawingSvg(house(), { title: 'Plan A', date: DATE }).svg).toContain('data-tb="title">Plan A<');
});

test('dimensions: chains, room names and areas, opening widths', () => {
  const d = drawingSvg(house(), { scale: 50, date: DATE });
  expect(d.svg).toMatch(/data-room="a"[^>]*>West room</);
  expect(d.svg).toMatch(/data-area="b"[^>]*>10\.0 m²</);
  // the inner door is labelled; the outer openings are in the chains
  expect(d.svg).toMatch(/data-opening="main.walls\[4\]:0"[^>]*>800</);
  expect(d.svg).not.toContain('data-opening="main.walls[0]');
  expect(d.svg).toMatch(/data-dim="chain" data-side="s"[\s\S]*?data-len="900"/);
  expect(d.svg).toMatch(/data-dim="chain" data-side="n"[\s\S]*?data-len="1200"/);
  expect(mmText(12.345)).toBe('12 345');
  const bare = drawingSvg(house(), { scale: 50, date: DATE, layers: ['walls'] }).svg;
  expect(bare).not.toContain('data-dim');
  expect(bare).not.toContain('data-room=');
});

test('a floor that does not fit says so with the smallest scale that fits', () => {
  const big = loadHouse(YAML.replaceAll('[5, 0]', '[30, 0]').replaceAll('[5, 4]', '[30, 4]').replace('[2.5, 0, 5, 4]', '[2.5, 0, 30, 4]'), { lenient: true }).house;
  let err: unknown;
  try { drawingSvg(big, { sheet: 'A4', scale: 50, date: DATE }); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(DrawingFitError);
  const e = err as DrawingFitError;
  expect(e.message).toMatch(/does not fit A4 .* at 1:50/);
  expect(e.fitsAt).toEqual({ scale: 200, orientation: 'landscape' });
  expect(e.message).toContain('1:200');
  // without a scale the most detailed that fits is chosen
  expect(drawingSvg(big, { sheet: 'A4', date: DATE }).scale).toBe(200);
  expect(drawingSvg(house(), { sheet: 'A4', date: DATE }).scale).toBe(50);
});

test('the site sheet: plot, house and setbacks', () => {
  const d = drawingSvg(house(), { floor: 'site', date: DATE });
  expect(d.floor).toBe('site');
  expect(d.svg).toContain('data-plan="site"');
  expect(d.svg).toContain('data-tb="floor">Site plan<');
  expect(d.svg).toMatch(/data-dim="overall" data-side="s"[\s\S]*?data-len="25000"/);   // the plot, -10..15
  expect(d.svg).toMatch(/data-dim="overall" data-side="w"[\s\S]*?data-len="24000"/);
  expect(() => drawingSvg(house(), { floor: 'nope' })).toThrow(/No floor 'nope'/);
});

// --- files -------------------------------------------------------------------------------------

function checkPdf(bytes: Uint8Array) {
  const s = new TextDecoder('latin1').decode(bytes);
  expect(s.startsWith('%PDF-1.4')).toBe(true);
  expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
  const xref = Number(s.match(/startxref\n(\d+)\n%%EOF/)![1]);
  expect(s.slice(xref, xref + 4)).toBe('xref');
  const [, count] = s.slice(xref).match(/xref\n0 (\d+)\n/)!.map(Number);
  const offs = [...s.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  expect(offs.length).toBe(count - 1);
  offs.forEach((o, i) => expect(s.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  const len = Number(s.match(/<< \/Length (\d+) >>\nstream\n/)![1]);
  const start = s.indexOf('stream\n') + 7;
  expect(s.slice(start + len, start + len + 10)).toBe('\nendstream');
  return s;
}

test('the PDF is a valid one-page vector file the size of the sheet', () => {
  const d = drawingSvg(house(), { sheet: 'A3', scale: 50, date: DATE });
  const s = checkPdf(svgToPdf(d.svg, { title: 'Test' }));
  const box = s.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)!.map(Number);
  expect(box[1]).toBeCloseTo(420 / 25.4 * 72, 1);
  expect(box[2]).toBeCloseTo(297 / 25.4 * 72, 1);
  expect(s).toContain('/BaseFont /Helvetica');
  expect(s).toContain('(Test cottage) Tj');
  expect(s).toContain(' re');                     // rectangles stay vectors
  expect(s).not.toContain('/Image');
  expect(pathOps('M0 0 A1 1 0 0 1 1 1')).toMatch(/0 0 m\n.* c$/);
});

const cli = join(import.meta.dir, '../src/cli/main.ts');
test('the CLI writes SVG, PDF and PNG at the stated dpi, and a scale that does not fit fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-drawing-'));
  const file = join(dir, 'house.yaml');
  writeFileSync(file, YAML);
  const run = (...a: string[]) => Bun.spawnSync([process.execPath, cli, 'drawing', file, ...a]);
  const png = run('--out', join(dir, 'a.png'), '--sheet', 'A4', '--scale', '50', '--dpi', '100');
  expect(png.exitCode).toBe(0);
  const b = readFileSync(join(dir, 'a.png'));
  expect(b.subarray(1, 4).toString()).toBe('PNG');
  expect(b.readUInt32BE(16)).toBe(Math.round(297 / 25.4 * 100));
  expect(b.readUInt32BE(20)).toBe(Math.round(210 / 25.4 * 100));
  expect(run('--out', join(dir, 'a.pdf'), '--floor', 'site').exitCode).toBe(0);
  checkPdf(new Uint8Array(readFileSync(join(dir, 'a.pdf'))));
  expect(run('--out', join(dir, 'a.svg')).exitCode).toBe(0);
  expect(readFileSync(join(dir, 'a.svg'), 'utf8')).toContain('width="420mm"');
  const bad = run('--out', join(dir, 'b.svg'), '--floor', 'site', '--sheet', 'A4', '--scale', '50');
  expect(bad.exitCode).toBe(3);
  expect(bad.stderr.toString()).toMatch(/does not fit A4.*smallest scale that fits is 1:200/s);
});
