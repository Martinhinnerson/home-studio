// home-studio drawing <house.yaml> --out FILE.svg|.png|.pdf [--floor ID|site] [--sheet A4|A3]
//   [--scale 50|100|200|500] [--orientation landscape|portrait] [--title TEXT] [--dpi N] [--layers a,b]
//   [--no-furniture] [--grid] [--codes] [--units mm|m] [--levels] [--note TEXT] [--list FILE.csv] ...
// A measured floor plan (or the site plan) on a sheet at a standard scale: print it at 100 %.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { DEFAULT_LAYERS, DRAWING_LAYERS, DrawingFitError, drawingSvg, measurementCsv, measurementList, type DrawingLayer, type DrawingOptions } from '../export/drawing.ts';
import { svgToPdf } from '../export/pdf.ts';
import { findFont, rasterise } from './render-plan.ts';

const HELP = `usage: home-studio drawing <house.yaml> --out FILE.svg|.png|.pdf [options]
  --floor ID|site        a floor id (default the first) or the site plan
  --sheet A4|A3          default A3
  --scale 50|100|200|500 default: the most detailed that fits; a scale that does not fit is an error
  --orientation landscape|portrait   default landscape, else portrait when only that fits
  --title TEXT           the title block's title (default the house's name)
  --dpi N                PNG resolution (default 200)
  --layers a,b           exactly these of ${DRAWING_LAYERS.join(', ')} (default: all but grid and codes)
  --<layer> / --no-<layer>   one layer on or off, from the default or from --layers: --no-furniture, --no-areas,
                         --no-labels (room names), --no-dims (outer dimension chains), --no-openings (opening
                         widths), --no-north, --no-scalebar, --no-rooms, --no-walls, --grid (1 m grid),
                         --codes (door and window codes D1, W1 ... as in the list). Also --furniture off|on.
  --units mm|m           the figures on the dimensions (default mm)
  --levels               the title block also gives the floor's level and height
  --note TEXT            a free line in the title block
  --date TEXT            the title block's date (default today)
  --list FILE.csv        also write the measurement list: every door, window and room with its size, and empty
                         columns for what you measure on site (all floors; with --floor only that one)
The sheet is in real millimetres: print at 100 % (no fit-to-page) and measure with a ruler.`;

export async function runDrawing(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {}, toggles = new Map<DrawingLayer, boolean>();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--help' || argv[i] === '-h') return console.log(HELP);
    const a = argv[i], name = a.replace(/^--(no-)?/, '');
    if (a.startsWith('--') && DRAWING_LAYERS.includes(name as DrawingLayer)) {   // --furniture, --no-furniture, --furniture off
      const next = argv[i + 1], word = next && /^(on|off|true|false|yes|no)$/.test(next) ? argv[++i] : '';
      toggles.set(name as DrawingLayer, !a.startsWith('--no-') && !/^(off|false|no)$/.test(word));
    } else if (a === '--levels') opt.levels = /^(off|false|no)$/.test(argv[i + 1] ?? '') ? (i++, '') : 'on';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (!pos[0] || !opt.out) { console.error(HELP); process.exit(1); }
  const file = resolve(pos[0]), out = resolve(opt.out), ext = extname(out).toLowerCase();
  if (!['.svg', '.png', '.pdf'].includes(ext)) { console.error(`--out: use a .svg, .png or .pdf file, not '${ext || out}'`); process.exit(1); }
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); process.exit(2); }
  const o: DrawingOptions = { floor: opt.floor, title: opt.title };
  if (opt.sheet) o.sheet = opt.sheet.toUpperCase() as DrawingOptions['sheet'];
  if (opt.scale) o.scale = Number(opt.scale.replace(/^1:/, '')) as DrawingOptions['scale'];
  if (opt.orientation) {
    if (opt.orientation !== 'landscape' && opt.orientation !== 'portrait') { console.error('--orientation: landscape or portrait'); process.exit(1); }
    o.orientation = opt.orientation;
  }
  if (opt.layers) {
    const ls = opt.layers.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = ls.filter((l) => !DRAWING_LAYERS.includes(l as DrawingLayer));
    if (bad.length) { console.error(`--layers: unknown ${bad.join(', ')}; use ${DRAWING_LAYERS.join(', ')}`); process.exit(1); }
    o.layers = ls as DrawingLayer[];
  }
  if (toggles.size) {
    const on = new Set<DrawingLayer>(o.layers ?? DEFAULT_LAYERS);
    for (const [l, v] of toggles) v ? on.add(l) : on.delete(l);
    o.layers = DRAWING_LAYERS.filter((l) => on.has(l));
  }
  if (opt.units) {
    if (opt.units !== 'mm' && opt.units !== 'm') { console.error('--units: mm or m'); process.exit(1); }
    o.units = opt.units;
  }
  if (opt.levels) o.levels = true;
  if (opt.note) o.note = opt.note;
  if (opt.date) o.date = opt.date;
  let d;
  try { d = drawingSvg(loaded.house, o); }
  catch (e) {
    if (e instanceof DrawingFitError) { console.error(e.message); process.exit(3); }
    throw e;
  }
  if (opt.list) {
    try { await writeFile(resolve(opt.list), measurementCsv(measurementList(loaded.house, opt.floor))); }
    catch (e) { console.error((e as Error).message); process.exit(1); }
  }
  let what = '';
  if (ext === '.svg') await writeFile(out, d.svg);
  else if (ext === '.pdf') await writeFile(out, svgToPdf(d.svg, { title: `${d.title} · ${d.floorName} · 1:${d.scale}` }));
  else {
    const dpi = Number(opt.dpi ?? 200);
    if (!(dpi >= 20 && dpi <= 600)) { console.error('--dpi: 20 to 600'); process.exit(1); }
    const font = findFont();
    if (!font) console.warn('no font found for PNG text (set HOME_STUDIO_FONT=<file.ttf>); the PNG has no text');
    const px = Math.round(d.width / 25.4 * dpi);
    const png = await rasterise(d.svg, px, font);
    await writeFile(out, png);
    what = `, ${px} x ${Math.round(d.height / 25.4 * dpi)} px at ${dpi} dpi`;
  }
  console.log(`${d.floor === 'site' ? 'site plan' : `floor ${d.floor}`}: ${d.sheet} ${d.orientation}, 1:${d.scale}${what} -> ${out}` +
    `\nprint at 100 % (actual size)`);
}
