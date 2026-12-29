// A drawing set (#352): one PDF, a page per floor (optionally the site plan and the #408 schedules), at one
// paper size and scale. A floor that does not fit the chosen scale falls back to the most detailed one that
// does, and the page's `reason` says so. Rooms carry name, area and (rectangular rooms) inner width x depth.
// Vector throughout: each page is the existing drawing SVG turned into PDF paths by pdf.ts. Pure.

import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import type { House } from '../core/spec.ts';
import { floorTitle } from '../core/outbuild.ts';
import { schedules, SCHEDULE_IDS, type Schedule } from '../core/schedules.ts';
import { checkLine, DEFAULT_LAYERS, DrawingFitError, houseCodes, SHEETS, drawingSvg, textWidth, type DrawingLayer, type DrawingScale, type SheetSize, type Units } from './drawing.ts';
import { svgsToPdf } from './pdf.ts';
import { sheetWords, type SheetLanguage, type SheetWords } from './sheet-words.ts';
import { overrideLayers, presetOptions } from './presets.ts';
import type { PhaseMarks, Renovation } from '../core/renovation.ts';
import { sectionSvg } from './section.ts';
import { elevationSvg, pickElevations, type ElevationPick } from './elevation.ts';
import type { FacadeModels } from './facade-things.ts';
import { facadeChoices, facadeSvg, type FacadeChoice, type FacadeDrawing } from './facade.ts';
import { faceNames } from './elevation-names.ts';
import { readableSchedule } from './schedule-sheet.ts';

export interface DrawingSetOptions extends SheetLanguage, PlannedOption {
  paper?: SheetSize;         // default A3
  scale?: DrawingScale;      // default 50
  site?: boolean;            // also the site plan
  schedules?: boolean;       // also the schedules, as last pages
  raw?: unknown;             // the document's raw data (the schedules need it)
  date?: string;
  title?: string;
  /** The title blocks' own line, and the check-on-site line (drawing.ts, checkLine). */
  note?: string;
  check?: boolean;
  units?: Units;
  /** Also a demolition and a proposed page for each floor the renovation touches (#231), after the floor pages. */
  renovation?: Renovation;
  /** An electrical plan page per floor (#232), after the floor pages. Default: on when the house has electrical
   *  points or circuits; a floor with neither points nor lamps gets none. */
  electrical?: boolean;
  /** Also a page per section cut (house.sections, #221), after the floor pages. Off by default. */
  sections?: boolean;
  /** Also the facades (#874): four pages for each building, a whole side each. Default: with `elevations` 'facades' or 'all'. */
  facades?: boolean;
  models?: FacadeModels;     // for the facades: the model files of what stands outside (#907)
  loose?: boolean;           // and garden furniture and other loose things on them
  /** Which wall elevations follow them (#719): a wall's face on one floor. Default: the facades with `sections`, else none. Needs `raw`. */
  elevations?: ElevationPick;
  /** The floor pages' drawing preset (#228; default the set's own: the drawing with room sizes), and `layers`
   *  (`+dims,-furniture`) on top of it. Electrical pages use the electrical preset. */
  preset?: string;
  layers?: string;
}
export interface SetPage { kind: 'floor' | 'site' | 'schedules' | 'demolition' | 'proposed' | 'electrical' | 'section' | 'elevation' | 'facade'; name: string; /** the floor's title alone, on a page of one floor */ place?: string; scale?: DrawingScale; reason?: string }
export interface DrawingSet { /** with Helvetica only: writePdf(svgs, pdfTitle, …) also has other letters (#720) */ readonly pdf: Uint8Array; pdfTitle: string; pages: SetPage[]; svgs: string[] }   // svgs: each page's SVG, in page order

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The schedules as sheet-size SVG pages (landscape), rows split over pages as needed. */
function schedulePages(list: Schedule[], paper: SheetSize, title: string, date: string, { say }: SheetWords, check = ''): string[] {
  const [W, H] = SHEETS[paper], M = 15, RH = 5.5, FS = 3.2, pages: string[] = [];
  let body: string[] = [], y = M + 8;
  const flush = () => {
    if (!body.length) return;
    pages.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>` +
      `<text x="${M}" y="${M}" font-size="5" font-weight="700" fill="#1d2321">${esc(title)} · ${esc(say('Schedules'))}</text>` +
      `<text x="${W - M}" y="${M}" font-size="3" text-anchor="end" fill="#56605c">${esc(date)}</text>${body.join('')}` +
      (check ? `<text x="${M}" y="${H - 6}" font-size="3" fill="#56605c" data-tb="check">${esc(check)}</text>` : '') + '</svg>');
    body = []; y = M + 8;
  };
  for (const s of list) {
    const cell = (c: { v: string | number }) => String(c.v);
    const rows = [...s.rows, ...(s.totals ? [s.totals] : [])];
    const need = s.columns.map((c, i) => Math.max(textWidth(c.label, FS, true), ...rows.map((r) => textWidth(cell(r[i]), FS))) + 4);
    const w = need.reduce((a, b) => a + b, 0) <= W - 2 * M ? need : need.map((n) => Math.min(70, n));
    const total = w.reduce((a, b) => a + b, 0), k = Math.min(1, (W - 2 * M) / total);
    const head = () => {
      if (y + 2 * RH > H - M) flush();
      body.push(`<text x="${M}" y="${y}" font-size="4" font-weight="700" fill="#1d2321">${esc(s.title)}</text>`); y += RH;
      let x = M;
      s.columns.forEach((c, i) => { body.push(`<text x="${c.num ? x + w[i] * k - 2 : x}" y="${y}" font-size="${FS * k}" font-weight="700" text-anchor="${c.num ? 'end' : 'start'}" fill="#1d2321">${esc(c.label)}</text>`); x += w[i] * k; });
      y += RH;
    };
    head();
    for (const r of rows) {
      if (y > H - M) { flush(); head(); }
      let x = M;
      r.forEach((c, i) => { body.push(`<text x="${s.columns[i].num ? x + w[i] * k - 2 : x}" y="${y}" font-size="${FS * k}" text-anchor="${s.columns[i].num ? 'end' : 'start'}" fill="#1d2321">${esc(cell(c))}</text>`); x += w[i] * k; });
      y += RH;
    }
    if (s.id === 'areas') { body.push(`<text x="${M}" y="${y}" font-size="3" fill="#56605c">${esc(say('Estimated from the model after SS 21054; not a certified measurement.'))}</text>`); y += RH; }
    y += RH;
  }
  flush();
  return pages;
}

export function drawingSet(house: House, o: DrawingSetOptions = {}): DrawingSet {
  house = forOthers(house, o.planned);   // a planned part (#843) is not drawn for others unless asked for
  const paper = o.paper ?? 'A3', want = o.scale ?? 50;
  const look = o.preset ? presetOptions(o.preset, o.layers) : { layers: o.layers ? presetOptions('drawing', o.layers).layers : [...DEFAULT_LAYERS, 'sizes'] as DrawingLayer[] };
  const elecLook = presetOptions('electrical');
  const date = o.date ?? new Date().toISOString().slice(0, 10);
  // the opening schedule names doors and windows by the codes on the plan, so the floor pages show them (#719)
  if (o.schedules && !o.layers?.split(',').some((l) => l.trim() === '-codes') && !look.layers?.includes('codes')) look.layers = [...(look.layers ?? []), 'codes'];
  const svgs: string[] = [], pages: SetPage[] = [];
  const words = sheetWords(o, house.language), { say } = words;
  const asked = { note: o.note, check: o.check, language: o.language, names: o.names };
  type Page = { id: string; kind: SetPage['kind']; house: House; phase?: { view: 'demolition' | 'proposed'; marks: PhaseMarks } };
  const ids: Page[] = house.floors.map((f) => ({ id: f.id, kind: 'floor' as const, house }));
  const wired = house.floors.some((f) => f.electrical?.length) || !!house.circuits?.length;
  if (o.electrical ?? wired) {
    for (const f of house.floors) if (f.electrical?.length || f.lamps.length) ids.push({ id: f.id, kind: 'electrical', house });
  }
  if (o.site) ids.push({ id: 'site', kind: 'site', house });
  const r = o.renovation;
  if (r) {
    const touches = (m: PhaseMarks, id: string) => [...m.walls, ...m.openings, ...m.items].some((s) => s.startsWith(id + '.')) || m.rooms.some((s) => s.startsWith(id + '/'));
    for (const f of r.existing.floors) if (touches(r.demolish, f.id)) ids.push({ id: f.id, kind: 'demolition', house: r.existing, phase: { view: 'demolition', marks: r.demolish } });
    for (const f of r.proposed.floors) if (touches(r.added, f.id)) ids.push({ id: f.id, kind: 'proposed', house: r.proposed, phase: { view: 'proposed', marks: r.added } });
  }
  for (const { id, kind, house: h, phase } of ids) {
    const elec = kind === 'electrical';
    const siteLayers = (): DrawingLayer[] => { const b = [...(o.preset ? presetOptions(o.preset).layers! : o.layers ? presetOptions('drawing').layers! : [...DEFAULT_LAYERS, 'sizes'] as DrawingLayer[]), 'parcel' as DrawingLayer]; return o.layers ? overrideLayers(b, o.layers) : b; };
    const base = { ...asked, ...(elec ? elecLook : kind === 'site' ? { ...look, layers: siteLayers() } : look), floor: id, sheet: paper, title: o.title, date, units: o.units, levels: kind !== 'site', phase, electrical: elec || (kind !== 'site' && !!(look as { electrical?: boolean }).electrical) };
    let reason: string | undefined, d;
    try { d = drawingSvg(h, { ...base, scale: want }); }
    catch (e) {
      if (!(e instanceof DrawingFitError)) throw e;
      d = drawingSvg(h, base);          // the most detailed scale that fits
      reason = `${e.message} Drawn at 1:${d.scale}.`;
    }
    const name = phase ? `${d.floorName} · ${say(phase.view)}` : d.floorName;
    svgs.push(d.svg); pages.push({ kind, name, ...(kind === 'site' ? {} : { place: floorTitle(h.floors.find((f) => f.id === id)!) }), scale: d.scale, ...(reason ? { reason } : {}) });
  }
  const pick = o.elevations ?? (o.sections ? 'facades' : 'none');
  const facades = o.facades ?? (pick === 'facades' || pick === 'all');
  if (o.sections || facades || pick !== 'none') {
    const fitted = <T extends { svg: string; name: string; scale: DrawingScale }>(draw: (scale?: DrawingScale) => T): { d: T; reason?: string } => {
      try { return { d: draw(want) }; }
      catch (e) { if (!(e instanceof DrawingFitError)) throw e; const d = draw(); return { d, reason: `${e.message}. Drawn at 1:${d.scale}.` }; }
    };
    const base = { ...asked, sheet: paper, title: o.title, date, units: o.units };
    if (o.sections) for (const cut of house.sections ?? []) {
      const { d, reason } = fitted((scale) => sectionSvg(house, cut, { ...base, scale }));
      svgs.push(d.svg); pages.push({ kind: 'section', name: d.name, scale: d.scale, ...(reason ? { reason } : {}) });
    }
    // the four sides of a building are read together, so they are drawn at one scale: the asked one, else one that fits them all
    const draw = (c: FacadeChoice, scale?: DrawingScale) => facadeSvg(house, c.side, { ...base, models: o.models, loose: o.loose, building: c.building, scale });
    const sides = facades ? facadeChoices(house, o) : [];
    for (const building of new Set(sides.map((c) => c.building))) {
      const own = sides.filter((c) => c.building === building);
      let reason: string | undefined, drawn: FacadeDrawing[];
      try { drawn = own.map((c) => draw(c, want)); }
      catch (e) {
        if (!(e instanceof DrawingFitError)) throw e;
        const scale = Math.max(...own.map((c) => draw(c).scale)) as DrawingScale;
        drawn = own.map((c) => draw(c, scale));
        reason = `${e.message}. Drawn at 1:${scale}.`;
      }
      for (const d of drawn) { svgs.push(d.svg); pages.push({ kind: 'facade', name: d.name, scale: d.scale, ...(reason ? { reason } : {}) }); }
    }
    // the facades are the pages above; the walls named one by one, and the inner faces, are drawn as walls
    const picked = pickElevations(house, o.raw, pick === 'facades' ? 'none' : pick === 'all' ? 'inside' : pick), named = picked.length ? faceNames(house, words) : undefined;
    for (const f of picked) {
      const { d, reason } = fitted((scale) => elevationSvg(house, o.raw, f.wall, { ...base, face: f.face, floor: f.floor, named, scale }));
      svgs.push(d.svg); pages.push({ kind: 'elevation', name: d.name, scale: d.scale, ...(reason ? { reason } : {}) });
    }
  }
  if (o.schedules) {
    const codes = houseCodes(house, o), list = schedules(o.raw, house, ['rooms', 'areas', ...SCHEDULE_IDS.filter((x) => x !== 'rooms' && x !== 'areas')]).map((s) => readableSchedule(s, house, o.raw, codes, words));
    for (const s of schedulePages(list, paper, o.title ?? (house.name || say('House')), date, words, o.note ?? checkLine({ check: o.check }, words.lang))) { svgs.push(s); pages.push({ kind: 'schedules', name: say('Schedules') }); }
  }
  const pdfTitle = `${o.title ?? (house.name || say('House'))} · ${say('drawing set')}`;
  return { get pdf() { return svgsToPdf(svgs, { title: pdfTitle }); }, pdfTitle, pages, svgs };
}
