// home-studio section <house.yaml> <id> [-o FILE.svg|.pdf|.png] [--scale 1:50] ...   (A8, #221)
// home-studio elevation <house.yaml> <wall> [--face inner|outer|left|right] [-o FILE] ...
// Measured sections and wall elevations on a sheet at a standard scale: print at 100 %.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { sectionOf } from '../core/sections.ts';
import { imperial } from '../core/display-units.ts';
import { DrawingFitError, IMPERIAL_SCALES, parseScale, SCALES, SHEETS, UNITS, type DrawingScale, type SheetSize, type Units } from '../export/drawing.ts';
import { sectionSvg } from '../export/section.ts';
import { elevationSvg, type Face } from '../export/elevation.ts';
import { savePdf } from './pdf-fonts.ts';
import { cliLanguage } from '../app/sheet-names.ts';
import type { SheetLanguage } from '../export/sheet-words.ts';
import { findFont, rasterise } from './render-plan.ts';

const COMMON = `  -o, --out FILE         .svg, .pdf or .png (default: <house>-<name>-1-<scale>-a3.svg next to the house)
  --scale 1:50           50, 100, 200 or 500 (default: the most detailed that fits; one that does not fit is an error)
  --sheet A4|A3          default A3
  --orientation landscape|portrait
  --lang en|sv           the language of the sheet's words (default the house's language, else English)
  --title TEXT  --date TEXT  --note TEXT  --no-check  --units mm|m  --dpi N (PNG)  --json (also print what is drawn)
  --planned              also draw the planned parts of the house (house_parts with built: false), without what
                         they replace, for drawings of a planned change such as a building permit; by default only what is built is drawn`;
const SECTION_HELP = `usage: home-studio section <house.yaml> <id> [options]
A vertical cut along a line of the house's sections: (format.md, Sections): earth, ramps, slabs (open over stairs
and voids), walls, roof, dormers and stairs cut and hatched; sloping ceilings along the roof; walls, stairs,
balustrades and dormers past the cut thin; level marks, heights and the cut walls' positions.
  --from x,y --to x,y    a cut not in the file (with <id> as its name); --look left|right, --depth M
${COMMON}`;
const ELEVATION_HELP = `usage: home-studio elevation <house.yaml> <wall> [options]
One face of a wall: its openings, finish bands, electrical points at their heights and the things against it,
dimensioned. <wall> is a wall id or place (ground.walls[0]).
  --face inner|outer|left|right   default inner on an outer wall, else left (seen from the wall's from point)
  --floor ID
${COMMON}
Heights follow the model: item.set {z} and electrical.set {height} move them.`;

function args(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opt.json = 'on';
    else if (a === '--no-check') opt.check = 'off';
    else if (a === '--planned') opt.planned = 'on';
    else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  return { pos, opt };
}

function common(opt: Record<string, string>, house: { language: string }) {
  const o: { sheet?: SheetSize; scale?: DrawingScale; orientation?: 'landscape' | 'portrait'; title?: string; date?: string; note?: string; units?: Units; check?: boolean; planned?: boolean } & SheetLanguage = cliLanguage(opt.lang, house.language);
  if (opt.check) o.check = false;
  if (opt.planned) o.planned = true;
  if (opt.sheet) { const s = opt.sheet.toUpperCase() as SheetSize; if (!SHEETS[s]) throw Error('--sheet: A4 or A3'); o.sheet = s; }
  if (opt.scale) { const s = parseScale(opt.scale); if (!s) throw Error(`--scale: one of ${[...SCALES, ...IMPERIAL_SCALES].map((x) => '1:' + x).join(', ')}, or e.g. 1/4"=1'-0"`); o.scale = s; }
  if (opt.orientation) { if (opt.orientation !== 'landscape' && opt.orientation !== 'portrait') throw Error('--orientation: landscape or portrait'); o.orientation = opt.orientation; }
  if (opt.units) { if (!UNITS.includes(opt.units as Units)) throw Error('--units: mm, m or ft-in'); o.units = opt.units as Units; } else if (imperial()) o.units = 'ft-in';
  for (const k of ['title', 'date', 'note'] as const) if (opt[k]) o[k] = opt[k];
  return o;
}

async function write(d: { svg: string; width: number; height: number; title: string; name: string; scale: number; sheet: string; orientation: string; fileName: string }, house: string, opt: Record<string, string>) {
  const out = resolve(opt.out || resolve(dirname(house), d.fileName + '.svg')), ext = extname(out).toLowerCase();
  if (ext === '.pdf') await savePdf(out, [d.svg], `${d.title} · ${d.name} · 1:${d.scale}`);
  else if (ext === '.png') {
    const dpi = Number(opt.dpi ?? 200);
    if (!(dpi >= 20 && dpi <= 600)) throw Error('--dpi: 20 to 600');
    await writeFile(out, await rasterise(d.svg, Math.round(d.width / 25.4 * dpi), findFont()));
  } else if (ext === '.svg') await writeFile(out, d.svg);
  else throw Error(`--out: a .svg, .pdf or .png file, not '${ext || out}'`);
  console.log(`${d.name}: ${d.sheet} ${d.orientation}, 1:${d.scale} -> ${out}\nprint at 100 % (actual size)`);
}

async function load(file: string) {
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) throw Error(`${file}: ${problemText(loaded.problems)}`);
  return loaded;
}

const xy = (s: string, what: string): [number, number] => {
  const v = s.split(',').map(Number);
  if (v.length !== 2 || !v.every(Number.isFinite)) throw Error(`--${what}: x,y in metres`);
  return [v[0], v[1]];
};

export async function runSection(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(SECTION_HELP); return 0; }
  const { pos, opt } = args(argv);
  if (!pos[0] || !pos[1]) { console.error(SECTION_HELP); return 1; }
  try {
    const file = resolve(pos[0]), { house } = await load(file);
    let cut;
    if (opt.from || opt.to) {
      cut = sectionOf({ id: pos[1], from: xy(opt.from ?? '', 'from'), to: xy(opt.to ?? '', 'to'), look: opt.look || undefined, depth: opt.depth ? Number(opt.depth) : undefined }, 'section');
    } else {
      cut = house.sections?.find((s) => s.id === pos[1]);
      if (!cut) throw Error(`No section '${pos[1]}'${house.sections?.length ? `; sections: ${house.sections.map((s) => s.id).join(', ')}` : ' (add one under sections:, or give --from x,y --to x,y)'}`);
    }
    const d = sectionSvg(house, cut, common(opt, house));
    await write(d, file, opt);
    if (opt.json) console.log(JSON.stringify({ pieces: d.pieces, beyond: d.beyond, levels: d.levels, notes: d.notes }));
    return 0;
  } catch (e) { console.error((e as Error).message); return e instanceof DrawingFitError ? 3 : 2; }
}

export async function runElevation(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(ELEVATION_HELP); return 0; }
  const { pos, opt } = args(argv);
  if (!pos[0] || !pos[1]) { console.error(ELEVATION_HELP); return 1; }
  try {
    if (opt.face && !['inner', 'outer', 'left', 'right'].includes(opt.face)) throw Error('--face: inner, outer, left or right');
    const file = resolve(pos[0]), loaded = await load(file);
    const d = elevationSvg(loaded.house, loaded.document.raw(), pos[1], { ...common(opt, loaded.house), face: opt.face as Face | undefined, floor: opt.floor });
    await write(d, file, opt);
    if (opt.json) console.log(JSON.stringify({ wall: d.wall, face: d.face, length: d.length, top: d.top, openings: d.openings, points: d.points, items: d.items, notes: d.notes }));
    return 0;
  } catch (e) { console.error((e as Error).message); return e instanceof DrawingFitError ? 3 : 2; }
}
