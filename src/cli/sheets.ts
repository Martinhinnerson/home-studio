// home-studio sheets <house.yaml> -o set.pdf [--sheet ID] [--svg DIR] [--force]   (B7, #230)
// The house file's `sheets:` as one PDF: each sheet with its views at their scales (src/export/sheets.ts).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { sheetSet } from '../export/sheets.ts';
import { savePdf } from './pdf-fonts.ts';
import { cliLanguage } from '../app/sheet-names.ts';
import { modelsBeside } from './facade-files.ts';

const HELP = `usage: home-studio sheets <house.yaml> -o set.pdf [--sheet ID[,ID]] [--svg DIR] [--units mm|m] [--date TEXT] [--no-check] [--lang en|sv] [--planned] [--force]
The sheets: list of the house file as one PDF, a page per sheet (docs/format.md, Sheets). Each view keeps its
scale: a view that does not fit or overlaps another is an error (exit 3); --force writes it outlined in red.
--no-check leaves "Check measurements on site" out of the title blocks. --lang is the language of the sheets'
words (default the house's language, else English).
--planned also draws the planned parts of the house (house_parts with built: false), without what they replace, for
drawings of a planned change such as a building permit; by default only what is built is drawn.
--svg DIR also writes each sheet as SVG. Print at 100 %.`;

export async function runSheets(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  let force = false, check: boolean | undefined, planned = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--force') force = true;
    else if (a === '--no-check') check = false;
    else if (a === '--planned') planned = true;
    else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  const out = opt.out ?? opt.pdf;
  if (!pos[0] || (!out && !opt.svg)) { console.error(HELP); return 1; }
  if (opt.units && opt.units !== 'mm' && opt.units !== 'm') { console.error('--units: mm or m'); return 1; }
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { console.error(`${file}: ${(e as Error).message}`); return 2; }
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  if (!loaded.house.sheets?.length) { console.error(`${file}: no sheets: list (docs/format.md, Sheets)`); return 2; }
  const only = opt.sheet ? opt.sheet.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
  let lang;
  try { lang = cliLanguage(opt.lang, loaded.house.language); } catch (e) { console.error((e as Error).message); return 1; }
  const sides = loaded.house.sheets.flatMap((s) => s.views.filter((v) => v.view === 'facade'));
  const set = sheetSet(loaded.house, loaded.document.raw(), { ...lang, ...(sides.length ? { models: await modelsBeside(loaded.house, file, sides.some((v) => v.loose)) } : {}), only, check, planned, date: opt.date, units: opt.units as 'mm' | 'm' | undefined });
  if (!set.sheets.length) { console.error(`no sheet ${only!.join(', ')}; sheets: ${loaded.house.sheets.map((s) => s.number).join(', ')}`); return 2; }
  for (const p of set.problems) console.error(p);
  if (set.problems.length && !force) { console.error(`${set.problems.length} problem${set.problems.length === 1 ? '' : 's'}; nothing written (--force writes them flagged)`); return 3; }
  if (out) await savePdf(resolve(out), set.sheets.map((s) => s.svg), set.pdfTitle);
  if (opt.svg) {
    await mkdir(resolve(opt.svg), { recursive: true });
    for (const s of set.sheets) await writeFile(join(resolve(opt.svg), `sheet-${s.number.replace(/[^\w.-]+/g, '_')}.svg`), s.svg);
  }
  for (const [i, s] of set.sheets.entries()) console.log(`page ${i + 1}: ${s.number} ${s.title} · ${s.views.map((v) => `${v.name} 1:${v.scale}`).join(', ')}`);
  console.log(`${set.sheets.length} sheet${set.sheets.length === 1 ? '' : 's'}${out ? ` -> ${resolve(out)}` : ''}${opt.svg ? ` (svg in ${resolve(opt.svg)})` : ''}`);
  return 0;
}
