// Every drawing sheet says "Check measurements on site" (in the house's language) unless it is turned off or the person's
// own note takes its place; it stands beside the date in the title block and runs into nothing, on every paper.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { checkPlace, CHECK_LINE, DrawingFitError, drawingSvg, SCALES, SHEETS, textWidth, type DrawingOptions, type SheetSize } from '../src/export/drawing.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { elevationFaces, elevationSvg } from '../src/export/elevation.ts';
import { sectionSvg } from '../src/export/section.ts';

const file = join(import.meta.dir, '../examples/small-villa/house.yaml');
const loaded = loadHouse(readFileSync(file, 'utf8'), { dir: dirname(file) });
const house = loaded.house, sv = { ...house, language: 'sv' };
const en = CHECK_LINE.en, DATE = '2026-12-25';
const texts = (svg: string) => [...svg.matchAll(/<text ([^>]*data-tb="(\w+)"[^>]*)>([^<]*)</g)].map((m) => {
  const at = (k: string) => Number(m[1]!.match(new RegExp(`(?:^| )${k}="([\\d.]+)"`))![1]);
  return { what: m[2]!, text: m[3]!, x: at('x'), y: at('y'), size: at('font-size'), end: m[1]!.includes('text-anchor="end"') };
});
const check = (svg: string) => texts(svg).find((x) => x.what === 'check')?.text;

test('beside the date, clear of it and of the column rule, on every paper, orientation and scale', () => {
  let drawn = 0;
  for (const h of [house, sv]) for (const sheet of Object.keys(SHEETS) as SheetSize[]) for (const scale of SCALES) for (const orientation of ['landscape', 'portrait'] as const) {
    let svg: string;
    try { svg = drawingSvg(h, { sheet, scale, orientation, date: DATE, levels: true }).svg; }
    catch (e) { if (e instanceof DrawingFitError) continue; throw e; }
    drawn++;
    const tb = texts(svg), line = tb.find((x) => x.what === 'check')!, date = tb.find((x) => x.what === 'date')!, floor = tb.find((x) => x.what === 'floor')!;
    expect(line.text).toBe(h === sv ? 'Kontrollera måtten på plats' : en);
    expect(line.y).toBe(date.y);
    expect(line.end && line.x - textWidth(line.text, line.size)).toBeGreaterThan(date.x + textWidth(date.text, date.size) + 1);
    expect(line.x).toBeLessThan(floor.x + 55);                       // the column rule is 58 mm in, the text starts 3 in
    expect(line.size).toBeGreaterThanOrEqual(1.5);
    expect(tb.find((x) => x.what === 'note')!.y - line.size).toBeGreaterThan(line.y);
  }
  expect(drawn).toBeGreaterThan(20);
});

test('turned off, or replaced by one\'s own note; a long date of one\'s own puts it with the note', () => {
  const draw = (o: DrawingOptions) => drawingSvg(house, { date: DATE, ...o }).svg;
  expect(check(draw({}))).toBe(en);
  expect(check(draw({ check: false }))).toBeUndefined();
  const own = draw({ note: 'As built' });
  expect(check(own)).toBeUndefined();
  expect(own).not.toContain(en);
  expect(check(draw({ note: 'Existing', check: true }))).toBe(en);     // a note the program wrote does not take its place
  const long = 'Friday the twenty-fifth of December';
  expect(checkPlace(long, en).fits).toBe(false);
  expect(texts(draw({ date: long })).find((x) => x.what === 'note')!.text).toBe(en);
});

test('the set, sections and wall elevations carry it too', () => {
  const set = drawingSet(house, { date: DATE, sections: true, raw: loaded.document.raw() });
  expect(set.svgs.length).toBeGreaterThan(2);
  for (const svg of set.svgs) expect(check(svg)).toBe(en);
  for (const svg of drawingSet(house, { date: DATE, sections: true, raw: loaded.document.raw(), check: false }).svgs) expect(check(svg)).toBeUndefined();
  for (const svg of drawingSet(house, { date: DATE, note: 'As built' }).svgs) expect(svg).not.toContain(en);
  const cut = sectionSvg(sv, { id: 'A', from: [-1, 2], to: [20, 2] } as never, { date: DATE });
  expect(check(cut.svg)).toBe(CHECK_LINE.sv);
  const face = elevationFaces(house, loaded.document.raw())[0]!;
  expect(check(elevationSvg(house, loaded.document.raw(), face.wall, { face: face.face, floor: face.floor, date: DATE }).svg)).toBe(en);
});
