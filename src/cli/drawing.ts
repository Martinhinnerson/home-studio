// home-studio drawing <house.yaml> --out FILE.svg|.png|.pdf [--floor ID|site] [--sheet A4|A3]
//   [--scale 50|100|200|500] [--orientation landscape|portrait] [--title TEXT] [--dpi N] [--layers a,b]
//   [--no-furniture] [--grid] [--codes] [--units mm|m|ft-in] [--levels] [--note TEXT] [--list FILE.csv] ...
// A measured floor plan (or the site plan) on a sheet at a standard scale: print it at 100 %.

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import type { FacadeModels } from '../export/facade-things.ts';
import { modelsBeside } from './facade-files.ts';
import { facadeChoices, facadeKey, facadeSvg, parseFacade } from '../export/facade.ts';
import { loadHouse, problemText } from '../core/index.ts';
import { forOthers } from '../core/house-parts.ts';
import type { House } from '../core/spec.ts';
import { defaultLayers, DRAWING_LAYERS, DrawingFitError, drawingSvg, measurementCsv, measurementList, parseScale, SCALES, IMPERIAL_SCALES, UNITS, type DrawingLayer, type DrawingOptions, type Units } from '../export/drawing.ts';
import { imperial } from '../core/display-units.ts';
import { parseOverlay } from '../core/overlay.ts';
import { savePdf } from './pdf-fonts.ts';
import { cliLanguage } from '../app/sheet-names.ts';
import { sheetWords } from '../export/sheet-words.ts';
import { PRESET_NAMES, overrideLayers, presetOptions } from '../export/presets.ts';
import { findFont, rasterise } from './render-plan.ts';

const HELP = `usage: home-studio drawing <house.yaml> --out FILE.svg|.png|.pdf|.dxf [options]
  --floor ID|site        a floor id (default the first) or the site plan
  --facade SIDE          instead of a floor: a whole side of the house as it is seen, north, east, south or west, with roof,
                         levels and the ground line; --facade Garage:north for a detached building
  --loose                with --facade: also garden furniture and other loose things outside; by default only what is
                         fixed to the building is drawn, and the title block names the rest
  --sheet A4|A3          default A3
  --scale 50|100|200|500|1/4"=1'-0" default: the most detailed that fits; a scale that does not fit is an error
  --orientation landscape|portrait   default landscape, else portrait when only that fits
  --title TEXT           the title block's title (default the house's name)
  --dpi N                PNG resolution (default 200)
  --preset NAME          ${PRESET_NAMES.join(', ')} (default drawing): layers, fills and line weights
  --layers a,b|+a,-b     exactly these of ${DRAWING_LAYERS.join(', ')} (default: all but grid and codes; the site page also has parcel),
                         or + / - on top of the preset; for this export only
  --<layer> / --no-<layer>   one layer on or off, from the default or from --layers: --no-furniture, --no-areas,
                         --no-labels (room names), --no-dims (outer dimension chains), --no-openings (opening
                         widths), --no-north, --no-scalebar, --no-rooms, --no-walls, --grid (1 m grid),
                         --codes (door and window codes D1, W1 ... as in the list). Also --furniture off|on.
  --units mm|m|ft-in     the figures on the dimensions (default mm); ft-in also gives areas in ft²
  --overlay above:0.3    another level as a faint reference (above, below, floor id; :opacity)
  --levels               the title block also gives the floor's level and height
  --note TEXT            a free line in the title block; it replaces "Check measurements on site"
  --no-check             leave out "Check measurements on site" (on by default)
  --lang en|sv           the language of the sheet's words (default the house's language, else English)
  --date TEXT            the title block's date (default today)
  --electrical           the electrical plan: switches, outlets and other points with mounting heights (mm) and
                         circuit ids, lamps, switch -> lamp links, the fuse box and a circuits legend; by default
                         only the rooms, walls, room names, north arrow and scale bar under it (--layers to change)
  --phase existing|demolition|proposed   a renovation phase of alternative --alt NAME (#231): existing is the house
                         as it stands; demolition marks what the alternative demolishes (cross-hatched, dashed);
                         proposed draws the house with the alternative taken on and marks what is new
  --alt NAME             the alternative for --phase (see alt list)
  --format dxf           (or --out x.dxf) CAD file in metres instead of a sheet: --floor F, --site or --facade SIDE; layers WALLS, DOORS,
                         WINDOWS, ROOMS, ROOM-LABELS, FURNITURE, DIMENSIONS, ...; same layer toggles; --units for figures
  --site                 the site plan (same as --floor site)
  --planned              also draw the planned parts of the house (house_parts with built: false), without what
                         they replace, for drawings of a planned change such as a building permit; by default only what is built is drawn
  --list FILE.csv        also write the measurement list: every door, window and room with its size, and empty
                         columns for what you measure on site (all floors; with --floor only that one)
The sheet is in real millimetres: print at 100 % (no fit-to-page) and measure with a ruler.`;

export async function runDrawing(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {}, toggles = new Map<DrawingLayer, boolean>();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--help' || argv[i] === '-h') return console.log(HELP);
    const a = argv[i], name = a.replace(/^--(no-)?/, '');
    if (a === '--no-check' || a === '--check') { opt.check = a === '--check' ? 'on' : 'off'; continue; }
    if (a.startsWith('--') && DRAWING_LAYERS.includes(name as DrawingLayer)) {   // --furniture, --no-furniture, --furniture off
      const next = argv[i + 1], word = next && /^(on|off|true|false|yes|no)$/.test(next) ? argv[++i] : '';
      toggles.set(name as DrawingLayer, !a.startsWith('--no-') && !/^(off|false|no)$/.test(word));
    } else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a === '--site') opt.floor = 'site';
    else if (a === '--electrical') opt.electrical = 'on';
    else if (a === '--planned') opt.planned = 'on';
    else if (a === '--loose') opt.loose = 'on';
    else if (a === '--levels') opt.levels = /^(off|false|no)$/.test(argv[i + 1] ?? '') ? (i++, '') : 'on';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (!pos[0] || !opt.out) { console.error(HELP); process.exit(1); }
  const file = resolve(pos[0]), out = resolve(opt.out), ext = extname(out).toLowerCase();
  const dxf = opt.format === 'dxf' || (!opt.format && ext === '.dxf');
  if (opt.format && opt.format !== 'dxf') { console.error('--format: dxf (svg, png and pdf follow --out)'); process.exit(1); }
  if (!dxf && !['.svg', '.png', '.pdf'].includes(ext)) { console.error(`--out: use a .svg, .png, .pdf or .dxf file, not '${ext || out}'`); process.exit(1); }
  const phase = opt.phase;
  if (phase && !['existing', 'demolition', 'proposed'].includes(phase)) { console.error('--phase: existing, demolition or proposed'); process.exit(1); }
  if ((phase === 'demolition' || phase === 'proposed') && !opt.alt) { console.error(`--phase ${phase}: name the alternative with --alt NAME (see alt list)`); process.exit(1); }
  let phaseOpt: DrawingOptions['phase'], phaseHouse: House | undefined;
  if (phase === 'demolition' || phase === 'proposed') {
    try {
      const r = await (await import('./renovation.ts')).renovationFor(file, opt.alt);
      phaseOpt = phase === 'demolition' ? { view: 'demolition', marks: r.demolish } : { view: 'proposed', marks: r.added };
      phaseHouse = phase === 'demolition' ? r.existing : r.proposed;
    } catch (e) { console.error((e as Error).message); process.exit(2); }
  }
  const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); process.exit(2); }
  const house = phaseHouse ?? loaded.house;
  const o: DrawingOptions = { floor: opt.floor, title: opt.title, phase: phaseOpt, planned: !!opt.planned };
  try { Object.assign(o, cliLanguage(opt.lang, house.language)); } catch (e) { console.error((e as Error).message); process.exit(1); }
  if (phase === 'existing' && !opt.note) { opt.note = sheetWords(o).say('Existing'); opt.check ||= 'on'; }      // not the person's own note
  if (opt.sheet) o.sheet = opt.sheet.toUpperCase() as DrawingOptions['sheet'];
  if (opt.scale) { const sc = parseScale(opt.scale); if (!sc) { console.error(`--scale: ${[...SCALES, ...IMPERIAL_SCALES].map((x) => '1:' + x).join(', ')} or e.g. 1/4"=1'-0"`); process.exit(1); } o.scale = sc; }
  if (opt.orientation) {
    if (opt.orientation !== 'landscape' && opt.orientation !== 'portrait') { console.error('--orientation: landscape or portrait'); process.exit(1); }
    o.orientation = opt.orientation;
  }
  if (opt.preset) {
    try { Object.assign(o, presetOptions(opt.preset)); } catch (e) { console.error(`--preset: ${(e as Error).message}`); process.exit(1); }
    if (opt.floor === 'site' && o.layers) o.layers = DRAWING_LAYERS.filter((l) => l === 'parcel' || o.layers!.includes(l));
    if (o.electrical && opt.floor === 'site') { console.error('--preset electrical: a floor, not the site'); process.exit(1); }
  }
  if (opt.layers) {
    try { o.layers = overrideLayers(o.layers ?? (opt.electrical ? ['rooms', 'walls', 'labels', 'north', 'scalebar'] : defaultLayers(opt.floor === 'site')), opt.layers); }
    catch (e) { console.error(`--layers: ${(e as Error).message}`); process.exit(1); }
  }
  if (opt.electrical) {
    if (opt.floor === 'site') { console.error('--electrical: a floor, not the site'); process.exit(1); }
    o.electrical = true;
    o.layers ??= ['rooms', 'walls', 'labels', 'north', 'scalebar'];
  }
  if (toggles.size) {
    const on = new Set<DrawingLayer>(o.layers ?? defaultLayers(opt.floor === 'site'));
    for (const [l, v] of toggles) v ? on.add(l) : on.delete(l);
    o.layers = DRAWING_LAYERS.filter((l) => on.has(l));
  }
  if (opt.units) {
    if (!UNITS.includes(opt.units as Units)) { console.error('--units: mm, m or ft-in'); process.exit(1); }
    o.units = opt.units as Units;
  } else if (imperial()) o.units = 'ft-in';
  if (opt.overlay) {
    try { o.overlay = parseOverlay(opt.overlay); } catch (e) { console.error(`--overlay: ${(e as Error).message}`); process.exit(1); }
  }
  if (opt.levels) o.levels = true;
  if (opt.note) o.note = opt.note;
  if (opt.check) o.check = opt.check === 'on';
  if (opt.date) o.date = opt.date;
  let facade: ReturnType<typeof parseFacade> | undefined, models: FacadeModels | undefined;
  if (opt.loose && opt.facade === undefined) { console.error('--loose: only with --facade'); process.exit(1); }
  if (opt.facade !== undefined) {
    const not = ['floor', 'preset', 'layers', 'overlay', 'electrical', 'levels', 'list', 'phase'].filter((k) => opt[k]);
    if (not.length || toggles.size) { console.error(`--facade: not with ${not.length ? not.map((k) => `--${k}`).join(', ') : 'layers'}`); process.exit(1); }
    try { facade = parseFacade(forOthers(house, !!opt.planned), opt.facade); }
    catch (e) { console.error(`--facade: ${(e as Error).message}\nfacades: ${facadeChoices(house, o).map((c) => `${facadeKey(c)} (${c.name})`).join(', ')}`); process.exit(1); }
    models = await modelsBeside(house, file, !!opt.loose);
    if (dxf) {
      const x = (await import('../export/dxf.ts')).facadeDxf(house, facade.side, { ...o, building: facade.building, models, loose: !!opt.loose });
      await writeFile(out, x.dxf);
      return console.log(`${x.name}: DXF in metres -> ${out}\nlayers: ${Object.entries(x.layers).map(([n, c]) => `${n} ${c}`).join(', ')}`);
    }
  }
  if (dxf) {
    const x = (await import('../export/dxf.ts')).drawingDxf(house, { floor: o.floor, layers: o.layers, units: o.units, electrical: o.electrical, planned: o.planned });
    await writeFile(out, x.dxf);
    return console.log(`${x.floor === 'site' ? 'site plan' : `floor ${x.floor}`}: DXF in metres -> ${out}\nlayers: ${Object.entries(x.layers).map(([n, c]) => `${n} ${c}`).join(', ')}`);
  }
  let d;
  try { d = facade ? facadeSvg(house, facade.side, { ...o, building: facade.building, models, loose: !!opt.loose }) : drawingSvg(house, o); }
  catch (e) {
    if (e instanceof DrawingFitError) { console.error(e.message); process.exit(3); }
    throw e;
  }
  if (opt.list) {
    try { await writeFile(resolve(opt.list), measurementCsv(measurementList(house, opt.floor, o), o)); }
    catch (e) { console.error((e as Error).message); process.exit(1); }
  }
  let what = '';
  if (ext === '.svg') await writeFile(out, d.svg);
  else if (ext === '.pdf') await savePdf(out, [d.svg], `${d.title} · ${'floorName' in d ? d.floorName : d.name} · 1:${d.scale}`);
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
  console.log(`${!('floor' in d) ? d.name : d.floor === 'site' ? 'site plan' : `floor ${d.floor}`}: ${d.sheet} ${d.orientation}, 1:${d.scale}${what} -> ${out}` +
    `\nprint at 100 % (actual size)`);
}
