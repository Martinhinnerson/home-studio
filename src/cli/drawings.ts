// home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50|100|200|500] [--site] [--schedules]   (#352)
// A drawing set: one PDF with a page per floor, with room names, areas and inner sizes.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { SCALES, SHEETS, type DrawingScale, type SheetSize } from '../export/drawing.ts';
import { drawingSet } from '../export/drawing-set.ts';

const HELP = `usage: home-studio drawings <house.yaml> --pdf OUT.pdf [--paper A3|A4] [--scale 50] [--site] [--schedules] [--units mm|m] [--date TEXT]
One PDF, a page per floor (then the site plan with --site, the schedules with --schedules), each with a title
block (house, floor, scale, date, north arrow) and every room's name, area and, if rectangular, inner width x depth.
Default A3 at 1:50. A floor that does not fit takes the most detailed scale that does, and the reason is printed.`;

export async function runDrawings(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {}, flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--site' || a === '--schedules') flags.add(a.slice(2));
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0] || !opt.pdf) { console.error(HELP); return 1; }
  const paper = (opt.paper ?? 'A3').toUpperCase() as SheetSize;
  if (!SHEETS[paper]) { console.error('--paper: A3 or A4'); return 1; }
  const scale = opt.scale ? Number(opt.scale.replace(/^1:/, '')) as DrawingScale : undefined;
  if (scale && !SCALES.includes(scale)) { console.error(`--scale: one of ${SCALES.join(', ')}`); return 1; }
  const file = resolve(pos[0]);
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  const set = drawingSet(loaded.house, { paper, scale, site: flags.has('site'), schedules: flags.has('schedules'), raw: loaded.document.raw(),
    date: opt.date, units: opt.units as 'mm' | 'm' | undefined });
  await writeFile(resolve(opt.pdf), set.pdf);
  for (const [i, p] of set.pages.entries()) console.log(`page ${i + 1}: ${p.name}${p.scale ? ` 1:${p.scale}` : ''}${p.reason ? ` (${p.reason})` : ''}`);
  console.log(`${set.pages.length} page${set.pages.length === 1 ? '' : 's'}, ${paper} -> ${resolve(opt.pdf)}`);
  return 0;
}
