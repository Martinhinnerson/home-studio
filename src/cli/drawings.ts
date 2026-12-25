// home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50|100|200|500] [--site] [--schedules]   (#352)
// A drawing set: one PDF with a page per floor, with room names, areas and inner sizes.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { imperial } from '../core/display-units.ts';
import { IMPERIAL_SCALES, parseScale, scaleLabel, SCALES, SHEETS, type DrawingScale, type SheetSize, type Units } from '../export/drawing.ts';
import { drawingSet } from '../export/drawing-set.ts';

const HELP = `usage: home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50] [--site] [--schedules] [--sections] [--units mm|m|ft-in] [--date TEXT] [--alt NAME] [--note TEXT] [--no-check] [--no-electrical] [--preset NAME] [--layers +a,-b]
One PDF, a page per floor (then the site plan with --site, the schedules with --schedules), each with a title
block (house, floor, scale, date, north arrow) and every room's name, area and, if rectangular, inner width x depth.
When the house has electrical points or circuits, an electrical plan per floor follows the floor pages
(--no-electrical leaves them out). With --alt NAME, also a demolition and a proposed page for each floor the alternative changes (#231).
--sections adds a page per section cut and per wall face with electrical points or things against it.
--preset NAME and --layers +a,-b give the floor pages a drawing preset and layer changes (drawing --help).
Every title block says "Check measurements on site" (in the house's language); --note TEXT replaces it, --no-check
leaves it out.
Default A3 at 1:50. A floor that does not fit takes the most detailed scale that does, and the reason is printed.`;

export async function runDrawings(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {}, flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--site' || a === '--schedules' || a === '--sections' || a === '--no-electrical' || a === '--no-check') flags.add(a.slice(2));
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
  const set = drawingSet(loaded.house, { preset: opt.preset, layers: opt.layers, renovation, paper, scale, site: flags.has('site'), schedules: flags.has('schedules'), sections: flags.has('sections'), ...(flags.has('no-electrical') ? { electrical: false } : {}), raw: loaded.document.raw(),
    date: opt.date, note: opt.note, ...(flags.has('no-check') ? { check: false } : {}), units: (opt.units as Units | undefined) ?? (imperial() ? 'ft-in' : undefined) });
  await writeFile(resolve(opt.pdf), set.pdf);
  for (const [i, p] of set.pages.entries()) console.log(`page ${i + 1}: ${p.name}${p.scale ? ` ${scaleLabel(p.scale)}` : ''}${p.reason ? ` (${p.reason})` : ''}`);
  console.log(`${set.pages.length} page${set.pages.length === 1 ? '' : 's'}, ${paper} -> ${resolve(opt.pdf)}`);
  return 0;
}
