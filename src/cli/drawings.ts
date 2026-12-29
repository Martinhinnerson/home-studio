// home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50|100|200|500] [--site] [--schedules]   (#352)
// A drawing set: one PDF with a page per floor, with room names, areas and inner sizes.

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { imperial } from '../core/display-units.ts';
import { IMPERIAL_SCALES, parseScale, scaleLabel, SCALES, SHEETS, type DrawingScale, type SheetSize, type Units } from '../export/drawing.ts';
import { drawingSet } from '../export/drawing-set.ts';
import { pickElevations } from '../export/elevation.ts';
import { forOthers } from '../core/house-parts.ts';
import { savePdf } from './pdf-fonts.ts';
import { cliLanguage } from '../app/sheet-names.ts';
import { modelsBeside } from './facade-files.ts';

const HELP = `usage: home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50] [--site] [--schedules] [--sections] [--facades] [--elevations facades|inside|all|none|WALL[:FACE],...] [--units mm|m|ft-in] [--date TEXT] [--alt NAME] [--note TEXT] [--no-check] [--lang en|sv] [--no-electrical] [--preset NAME] [--layers +a,-b] [--planned]
One PDF, a page per floor (then the site plan with --site, the schedules with --schedules), each with a title
block (house, floor, scale, date, north arrow) and every room's name, area and, if rectangular, inner width x depth.
When the house has electrical points or circuits, an electrical plan per floor follows the floor pages
(--no-electrical leaves them out). With --alt NAME, also a demolition and a proposed page for each floor the alternative changes (#231).
--facades adds the facades: a page for each side of the house and of every detached building, the whole side with its
roof, levels and the ground line, all four at one scale.
--sections adds a page per section cut and the facades. --elevations chooses instead: facades, inside (the inner
faces with electrical points or things against them), all, none, or walls by id or place (ground.walls[0]), each with
:inner, :outer, :left or :right for its face if you like. It also works without --sections.
With --schedules the plans carry the door and window codes (G-D1) the opening schedule uses.
--preset NAME and --layers +a,-b give the floor pages a drawing preset and layer changes (drawing --help).
Every title block says "Check measurements on site" ; --note TEXT replaces it, --no-check
leaves it out. --lang is the language of the sheets' words (default the house's language, else English).
--loose also draws garden furniture and other loose things outside on the facades; by default only what is fixed to
the building is drawn, and the title block names the rest.
--planned also draws the planned parts of the house (house_parts with built: false), without what they replace, for
drawings of a planned change such as a building permit; by default only what is built is drawn.
Default A3 at 1:50. A floor that does not fit takes the most detailed scale that does, and the reason is printed.`;

export async function runDrawings(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {}, flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--site' || a === '--schedules' || a === '--sections' || a === '--facades' || a === '--no-electrical' || a === '--no-check' || a === '--planned' || a === '--loose') flags.add(a.slice(2));
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0] || !opt.pdf) { console.error(HELP); return 1; }
  const paper = (opt.paper ?? 'A3').toUpperCase() as SheetSize;
  if (!SHEETS[paper]) { console.error('--paper: A3 or A4'); return 1; }
  const scale = opt.scale ? parseScale(opt.scale) ?? undefined : undefined;
  if (opt.scale && !scale) { console.error(`--scale: one of ${[...SCALES, ...IMPERIAL_SCALES].join(', ')}, or e.g. 1/4"=1'-0"`); return 1; }
  const file = resolve(pos[0]);
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  let renovation;
  if (opt.alt) {
    try { renovation = await (await import('./renovation.ts')).renovationFor(file, opt.alt); } catch (e) { console.error((e as Error).message); return 2; }
  }
  if (opt.preset || opt.layers) {
    try { (await import('../export/presets.ts')).presetOptions(opt.preset ?? 'drawing', opt.layers); } catch (e) { console.error((e as Error).message); return 1; }
  }
  let lang;
  try { lang = cliLanguage(opt.lang, loaded.house.language); } catch (e) { console.error((e as Error).message); return 1; }
  const elevations = opt.elevations === undefined ? undefined : ['facades', 'inside', 'all', 'none'].includes(opt.elevations) ? opt.elevations as 'facades' | 'inside' | 'all' | 'none' : opt.elevations.split(',').map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(elevations)) {
    try { pickElevations(forOthers(loaded.house, flags.has('planned')), loaded.document.raw(), elevations); } catch (e) { console.error(`--elevations: ${(e as Error).message}`); return 1; }
  }
  const sides = flags.has('facades') || elevations === 'facades' || elevations === 'all' || (elevations === undefined && flags.has('sections'));
  const set = drawingSet(loaded.house, { ...lang, ...(sides ? { models: await modelsBeside(loaded.house, file, flags.has('loose')), loose: flags.has('loose') } : {}), planned: flags.has('planned'), elevations, preset: opt.preset, layers: opt.layers, renovation, paper, scale, site: flags.has('site'), schedules: flags.has('schedules'), sections: flags.has('sections'), ...(flags.has('facades') ? { facades: true } : {}), ...(flags.has('no-electrical') ? { electrical: false } : {}), raw: loaded.document.raw(),
    date: opt.date, note: opt.note, ...(flags.has('no-check') ? { check: false } : {}), units: (opt.units as Units | undefined) ?? (imperial() ? 'ft-in' : undefined) });
  await savePdf(resolve(opt.pdf), set.svgs, set.pdfTitle);
  for (const [i, p] of set.pages.entries()) console.log(`page ${i + 1}: ${p.name}${p.scale ? ` ${scaleLabel(p.scale)}` : ''}${p.reason ? ` (${p.reason})` : ''}`);
  console.log(`${set.pages.length} page${set.pages.length === 1 ? '' : 's'}, ${paper} -> ${resolve(opt.pdf)}`);
  return 0;
}
