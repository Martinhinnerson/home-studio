// A drawing set (#352): one PDF, a page per floor (optionally the site plan and the #408 schedules), at one
// paper size and scale. A floor that does not fit the chosen scale falls back to the most detailed one that
// does, and the page's `reason` says so. Rooms carry name, area and (rectangular rooms) inner width x depth.
// Vector throughout: each page is the existing drawing SVG turned into PDF paths by pdf.ts. Pure.

import type { House } from '../core/spec.ts';
import { schedules, SCHEDULE_IDS, type Schedule } from '../core/schedules.ts';
import { DEFAULT_LAYERS, DrawingFitError, SHEETS, drawingSvg, textWidth, type DrawingLayer, type DrawingScale, type SheetSize, type Units } from './drawing.ts';
import { svgsToPdf } from './pdf.ts';
import { overrideLayers, presetOptions } from './presets.ts';
import type { PhaseMarks, Renovation } from '../core/renovation.ts';
import { sectionSvg } from './section.ts';
import { elevationFaces, elevationSvg } from './elevation.ts';

export interface DrawingSetOptions {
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
  /** Also a page per section cut (house.sections) and per wall face with electrical points or things against it
   *  (#221), after the floor pages. Off by default. Elevations need `raw` for wall ids. */
  sections?: boolean;
  /** The floor pages' drawing preset (#228; default the set's own: the drawing with room sizes), and `layers`
   *  (`+dims,-furniture`) on top of it. Electrical pages use the electrical preset. */
  preset?: string;
  layers?: string;
}
export interface SetPage { kind: 'floor' | 'site' | 'schedules' | 'demolition' | 'proposed' | 'electrical' | 'section' | 'elevation'; name: string; scale?: DrawingScale; reason?: string }
export interface DrawingSet { pdf: Uint8Array; pages: SetPage[]; svgs: string[] }   // svgs: each page's SVG, in page order

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The schedules as sheet-size SVG pages (landscape), rows split over pages as needed. */
function schedulePages(list: Schedule[], paper: SheetSize, title: string, date: string): string[] {
  const [W, H] = SHEETS[paper], M = 15, RH = 5.5, FS = 3.2, pages: string[] = [];
  let body: string[] = [], y = M + 8;
  const flush = () => {
    if (!body.length) return;
    pages.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#fff"/>` +
      `<text x="${M}" y="${M}" font-size="5" font-weight="700" fill="#1d2321">${esc(title)} · Schedules</text>` +
      `<text x="${W - M}" y="${M}" font-size="3" text-anchor="end" fill="#56605c">${esc(date)}</text>${body.join('')}</svg>`);
    body = []; y = M + 8;
  };
  for (const s of list) {
    const cell = (c: { v: string | number }) => String(c.v);
    const rows = [...s.rows, ...(s.totals ? [s.totals] : [])];
    const w = s.columns.map((c, i) => Math.min(70, Math.max(textWidth(c.label, FS, true), ...rows.map((r) => textWidth(cell(r[i]), FS))) + 4));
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
    y += RH;
  }
  flush();
  return pages;
}

export function drawingSet(house: House, o: DrawingSetOptions = {}): DrawingSet {
  const paper = o.paper ?? 'A3', want = o.scale ?? 50;
  const look = o.preset ? presetOptions(o.preset, o.layers) : { layers: o.layers ? presetOptions('drawing', o.layers).layers : [...DEFAULT_LAYERS, 'sizes'] as DrawingLayer[] };
  const elecLook = presetOptions('electrical');
  const date = o.date ?? new Date().toISOString().slice(0, 10);
  const svgs: string[] = [], pages: SetPage[] = [];
  const words = { note: o.note, check: o.check };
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
    const base = { ...words, ...(elec ? elecLook : kind === 'site' ? { ...look, layers: siteLayers() } : look), floor: id, sheet: paper, title: o.title, date, units: o.units, levels: kind !== 'site', phase, electrical: elec || (kind !== 'site' && !!(look as { electrical?: boolean }).electrical) };
    let reason: string | undefined, d;
    try { d = drawingSvg(h, { ...base, scale: want }); }
    catch (e) {
      if (!(e instanceof DrawingFitError)) throw e;
      d = drawingSvg(h, base);          // the most detailed scale that fits
      reason = `${e.message} Drawn at 1:${d.scale}.`;
    }
    const name = phase ? `${d.floorName} · ${phase.view}` : d.floorName;
    svgs.push(d.svg); pages.push({ kind, name, scale: d.scale, ...(reason ? { reason } : {}) });
  }
  if (o.sections) {
    const fitted = <T extends { svg: string; name: string; scale: DrawingScale }>(draw: (scale?: DrawingScale) => T): { d: T; reason?: string } => {
      try { return { d: draw(want) }; }
      catch (e) { if (!(e instanceof DrawingFitError)) throw e; const d = draw(); return { d, reason: `${e.message}. Drawn at 1:${d.scale}.` }; }
    };
    const base = { ...words, sheet: paper, title: o.title, date, units: o.units };
    for (const cut of house.sections ?? []) {
      const { d, reason } = fitted((scale) => sectionSvg(house, cut, { ...base, scale }));
      svgs.push(d.svg); pages.push({ kind: 'section', name: d.name, scale: d.scale, ...(reason ? { reason } : {}) });
    }
    for (const f of elevationFaces(house, o.raw)) {
      const { d, reason } = fitted((scale) => elevationSvg(house, o.raw, f.wall, { ...base, face: f.face, floor: f.floor, scale }));
      svgs.push(d.svg); pages.push({ kind: 'elevation', name: d.name, scale: d.scale, ...(reason ? { reason } : {}) });
    }
  }
  if (o.schedules) {
    const list = schedules(o.raw, house, SCHEDULE_IDS);
    for (const s of schedulePages(list, paper, o.title ?? (house.name || 'House'), date)) { svgs.push(s); pages.push({ kind: 'schedules', name: 'Schedules' }); }
  }
  return { pdf: svgsToPdf(svgs, { title: `${o.title ?? (house.name || 'House')} · drawing set` }), pages, svgs };
}
