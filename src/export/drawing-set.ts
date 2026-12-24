// A drawing set (#352): one PDF, a page per floor (optionally the site plan and the #408 schedules), at one
// paper size and scale. A floor that does not fit the chosen scale falls back to the most detailed one that
// does, and the page's `reason` says so. Rooms carry name, area and (rectangular rooms) inner width x depth.
// Vector throughout: each page is the existing drawing SVG turned into PDF paths by pdf.ts. Pure.

import type { House } from '../core/spec.ts';
import { schedules, SCHEDULE_IDS, type Schedule } from '../core/schedules.ts';
import { DEFAULT_LAYERS, DrawingFitError, SHEETS, drawingSvg, textWidth, type DrawingLayer, type DrawingScale, type SheetSize } from './drawing.ts';
import { svgsToPdf } from './pdf.ts';

export interface DrawingSetOptions {
  paper?: SheetSize;         // default A3
  scale?: DrawingScale;      // default 50
  site?: boolean;            // also the site plan
  schedules?: boolean;       // also the schedules, as last pages
  raw?: unknown;             // the document's raw data (the schedules need it)
  date?: string;
  title?: string;
  units?: 'mm' | 'm';
}
export interface SetPage { kind: 'floor' | 'site' | 'schedules'; name: string; scale?: DrawingScale; reason?: string }
export interface DrawingSet { pdf: Uint8Array; pages: SetPage[] }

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
  const layers: DrawingLayer[] = [...DEFAULT_LAYERS, 'sizes'];
  const date = o.date ?? new Date().toISOString().slice(0, 10);
  const svgs: string[] = [], pages: SetPage[] = [];
  const ids: { id: string; kind: 'floor' | 'site' }[] = [...house.floors.map((f) => ({ id: f.id, kind: 'floor' as const })), ...(o.site ? [{ id: 'site', kind: 'site' as const }] : [])];
  for (const { id, kind } of ids) {
    const base = { floor: id, sheet: paper, layers, title: o.title, date, units: o.units, levels: kind === 'floor' };
    let reason: string | undefined, d;
    try { d = drawingSvg(house, { ...base, scale: want }); }
    catch (e) {
      if (!(e instanceof DrawingFitError)) throw e;
      d = drawingSvg(house, base);          // the most detailed scale that fits
      reason = `${e.message} Drawn at 1:${d.scale}.`;
    }
    svgs.push(d.svg); pages.push({ kind, name: d.floorName, scale: d.scale, ...(reason ? { reason } : {}) });
  }
  if (o.schedules) {
    const list = schedules(o.raw, house, SCHEDULE_IDS);
    for (const s of schedulePages(list, paper, o.title ?? (house.name || 'House'), date)) { svgs.push(s); pages.push({ kind: 'schedules', name: 'Schedules' }); }
  }
  return { pdf: svgsToPdf(svgs, { title: `${o.title ?? (house.name || 'House')} · drawing set` }), pages };
}
