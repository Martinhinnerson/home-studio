// #718: a drawing sheet is in one language: the one chosen for it, else the house file's, else (in the editor) the editor's.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { drawingSvg, measurementCsv, measurementList } from '../src/export/drawing.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { composeSheet } from '../src/export/sheets.ts';
import { SHEET_SV, sheetWords } from '../src/export/sheet-words.ts';
import { sheetLanguage, thingNames } from '../src/app/sheet-names.ts';
import { words as SV } from '../src/app/lang/sv.ts';

const root = join(import.meta.dir, '..'), DATE = '2026-01-01';
const open = (f: string) => { const file = join(root, f), l = loadHouse(readFileSync(file, 'utf8'), { dir: dirname(file), lenient: true }); return { house: l.house, raw: l.document.raw() }; };
const villa = open('examples/small-villa/house.yaml'), wired = open('test/fixtures/electrical/house.yaml');
const SPEC = { id: 's', number: 'A1', size: 'A1', orientation: 'landscape', src: 'sheets[0]', views: [{ view: 'plan', scale: 50, src: 'a' }, { view: 'plan', floor: 'site', scale: 200, src: 'b' }] } as never;
const plain = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]!);
const tb = (svg: string, k: string) => svg.match(new RegExp(`data-tb="${k}"[^>]*>([^<]*)<`))?.[1];

test('the choice for the sheet, then the house file, then the editor; English when nothing says', () => {
  expect(sheetLanguage({ language: 'sv' }, 'en', 'en').language).toBe('en');
  expect(sheetLanguage({ language: 'sv' }, 'en').language).toBe('sv');
  expect(sheetLanguage({}, 'sv').language).toBe('sv');
  expect(sheetLanguage({ language: 'de' }, 'sv').language).toBe('sv');
  expect(sheetWords({}, undefined).lang).toBe('en');
  expect(sheetWords({}, 'sv').lang).toBe('sv');
  expect(sheetWords({ language: 'en' }, 'sv').lang).toBe('en');
  expect(thingNames('sv')('Herringbone')).toBe('Fiskben');
  expect(thingNames('sv')('toString')).toBe('toString');
});

test('a Swedish sheet: title block, scale, paper, units and the check line', () => {
  const svg = drawingSvg(villa.house, { date: DATE, levels: true, language: 'sv', scale: 50 }).svg;
  expect(tb(svg, 'scale')).toBe('Skala 1:50');
  expect(tb(svg, 'sheet')).toBe('A3 liggande');
  expect(tb(svg, 'check')).toBe('Kontrollera måtten på plats');
  expect(tb(svg, 'note')).toMatch(/^Golvnivå \+0\.00 m · rumshöjd /);
  expect(svg).toContain('>Mått i mm<');
  expect(drawingSvg({ ...villa.house, language: 'sv' }, { date: DATE, levels: true, scale: 50 }).svg).toBe(svg);
  expect(drawingSvg({ ...villa.house, language: 'sv' }, { date: DATE, language: 'en' }).svg).toBe(drawingSvg(villa.house, { date: DATE }).svg);
  expect(tb(drawingSvg(villa.house, { floor: 'site', date: DATE, language: 'sv' }).svg, 'floor')).toBe('Situationsplan');
});

test('no page of a Swedish set, or of its composed sheets, keeps an English word of the sheets', () => {
  const same = new Set(Object.entries(SHEET_SV).filter(([k, v]) => k === v).map(([k]) => k));
  const english = Object.keys(SHEET_SV).filter((k) => !same.has(k)).map((k) => k.replace(/\|.*$/, '').replace(/\{\w+\}/g, '').replace(/\s+/g, ' ').trim()).filter((k) => k.length > 3);
  const own = new Set<string>();         // what people named in the house file
  JSON.stringify([villa.raw, wired.raw], (_k, v) => { if (typeof v === 'string') own.add(v); return v; });
  for (const h of [villa, wired]) {
    const set = drawingSet(h.house, { raw: h.raw, site: true, sections: true, date: DATE, language: 'sv', names: thingNames('sv'), units: 'ft-in' });
    const sheets = [composeSheet({ ...h.house, language: 'sv' }, h.raw, SPEC, { date: DATE }).svg];
    for (const svg of [...set.svgs, ...sheets]) for (const s of plain(svg)) {
      if (own.has(s)) continue;
      for (const w of english) expect(new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(s) ? `'${w}' in '${s}'` : '').toBe('');
    }
  }
});

test('every word the sheet exporters say has Swedish', () => {
  const missing: string[] = [];
  for (const f of readdirSync(join(root, 'src/export'))) {
    const src = readFileSync(join(root, 'src/export', f), 'utf8');
    if (!src.includes("from './sheet-words.ts'")) continue;
    for (const m of src.matchAll(/\bsay\(([^()]*?)(?:, \{|\))/g)) for (const q of m[1]!.matchAll(/'([^']+)'/g)) {
      const before = m[1]!.slice(0, q.index);
      if (/===\s*$/.test(before)) continue;                       // a value compared, not said
      if (!Object.hasOwn(SHEET_SV, q[1]!)) missing.push(`${f}: ${q[1]}`);
    }
  }
  expect(missing).toEqual([]);
  // the same English is the same Swedish in the editor, but for words whose meaning differs on a sheet
  const differs = Object.keys(SHEET_SV).filter((k) => Object.hasOwn(SV, k) && SV[k] !== SHEET_SV[k]);
  expect(differs.map((k) => `${k}: ${SV[k]} / ${SHEET_SV[k]}`)).toEqual([]);
  for (const [k, v] of Object.entries(SHEET_SV)) expect([...v.matchAll(/\{\w+\}/g)].map(String).sort()).toEqual([...k.matchAll(/\{\w+\}/g)].map(String).sort());
});

test('the measurement list in the sheet’s language', () => {
  const o = { language: 'sv' as const }, csv = measurementCsv(measurementList(villa.house, undefined, o), o);
  expect(csv).toStartWith('Våning;Littera;Vad;Namn;');
  expect(csv).toContain(';Fönster;');
  expect(csv).not.toContain('Window');
});

test('an opening in the floor is named in the sheet’s language, whatever the editor is in', () => {
  const upper = (language: 'en' | 'sv') => plain(drawingSvg(villa.house, { floor: 'upper', date: DATE, language }).svg);
  expect(upper('en')).toContain('void');
  expect(upper('sv')).toContain('öppet');
  expect(upper('sv')).not.toContain('void');
});
