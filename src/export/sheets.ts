// Composed drawing sheets (B7, #230): the house file's `sheets:` as pages, each with the frame and title block
// of sheet.ts and its views at their own scale, each placed at `at` (top-left, sheet mm) with its title, scale
// and a scale bar under it. A view keeps its scale: one that leaves the drawing area or overlaps another is
// flagged in `problems` (and outlined in red), never shrunk. Sheet millimetres throughout, so 1 m at 1:50 is
// 20 mm in the SVG and the PDF. Pure.

import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import type { House } from '../core/spec.ts';
import type { SheetSpec, SheetViewSpec } from '../core/sheets.ts';
import { SHEETS, drawingSvg, checkLine, scaleLabel, textWidth, type DrawingScale, type Units } from './drawing.ts';
import { parseOverlay } from '../core/overlay.ts';
import { presetOf, presetOptions } from './presets.ts';
import { sectionSvg } from './section.ts';
import { elevationSvg } from './elevation.ts';
import { facadeSvg } from './facade.ts';
import type { FacadeModels } from './facade-things.ts';
import { FRAME, Ink, INK, PAD, STRIP, esc, f2, frame, scaleBar, svgDoc, type Placement, type Pt } from './sheet.ts';
import { svgsToPdf } from './pdf.ts';
import { sheetWords, type SheetLanguage } from './sheet-words.ts';

/** Room under a view for its title, scale and scale bar, mm. */
export const CAPTION = 13;
const GAP = 10;

export interface PlacedView {
  index: number; kind: SheetViewSpec['view']; name: string; scale: DrawingScale; preset?: string;
  /** The drawing's box on the sheet, mm: [x0, y0, x1, y1] (the caption is under it). */
  box: [number, number, number, number];
  /** The view's own coordinates to sheet mm: plan (x, y) house metres; section (s, z); elevation and facade (x, z). */
  toSheet(a: number, b: number): Pt;
}
export interface ComposedSheet { id: string; number: string; title: string; svg: string; views: PlacedView[]; problems: string[] }
export interface SheetSetResult { /** with Helvetica only, as DrawingSet's */ readonly pdf: Uint8Array; pdfTitle: string; sheets: ComposedSheet[]; problems: string[] }
export interface SheetOptions extends SheetLanguage, PlannedOption { date?: string; units?: Units; title?: string; check?: boolean; /** for the facades (#907) */ models?: FacadeModels }

interface Drawn { svg: string; w: number; h: number; name: string; toSheet(a: number, b: number): Pt; preset?: string }

function drawView(house: House, raw: unknown, v: SheetViewSpec, o: SheetOptions): Drawn {
  const scale = v.scale as DrawingScale, lang = { language: o.language, names: o.names }, { say } = sheetWords(o, house.language);
  if (v.view === 'plan') {
    const p = presetOptions(v.preset ?? 'drawing', v.layers);
    const d = drawingSvg(house, { ...p, floor: v.floor, scale, bare: true, units: o.units, ...lang, ...(v.overlay ? { overlay: parseOverlay(v.overlay) } : {}) });
    const label = presetOf(p.preset!).id === 'drawing' || p.electrical ? '' : ` · ${say(presetOf(p.preset!).label)}`;
    return { svg: d.svg, w: d.width, h: d.height, name: d.floorName + label, toSheet: (x, y) => d.toSheet([x, y]) as Pt, preset: p.preset };
  }
  if (v.view === 'section') {
    const cut = house.sections?.find((s) => s.id === v.section);
    if (!cut) throw Error(`no section '${v.section}'; sections: ${(house.sections ?? []).map((s) => s.id).join(', ') || 'none'}`);
    const d = sectionSvg(house, cut, { scale, bare: true, units: o.units, ...lang });
    return { svg: d.svg, w: d.width, h: d.height, name: d.name, toSheet: d.toSheet };
  }
  if (v.view === 'facade') {
    const d = facadeSvg(house, v.side!, { building: v.building, models: o.models, loose: v.loose, scale, bare: true, units: o.units, ...lang });
    return { svg: d.svg, w: d.width, h: d.height, name: d.name, toSheet: d.toSheet };
  }
  const d = elevationSvg(house, raw, v.wall!, { scale, bare: true, units: o.units, ...lang, face: v.face, floor: v.floor });
  return { svg: d.svg, w: d.width, h: d.height, name: d.name, toSheet: d.toSheet };
}

/** A bare view's SVG as a group at (x, y): its own wrapper and title gone, its clip ids made its own. */
function embed(svg: string, x: number, y: number, id: string, data: string): string {
  const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).replace(/<title>[\s\S]*?<\/title>/, '');
  const own = inner.replace(/ id="([^"]+)"/g, ` id="${id}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${id}-$1)`);
  return `<g ${data} transform="translate(${f2(x)} ${f2(y)})">${own}</g>`;
}

export function composeSheet(house: House, raw: unknown, spec: SheetSpec, o: SheetOptions = {}): ComposedSheet {
  house = forOthers(house, o.planned);   // a planned part (#843) is not drawn for others unless asked for
  const [a, b] = SHEETS[spec.size], W = spec.orientation === 'landscape' ? a : b, H = spec.orientation === 'landscape' ? b : a;
  // where views may go: inside the frame, above the bottom band of the title block
  const area = { x0: FRAME + PAD, y0: FRAME + PAD, x1: W - FRAME - PAD, y1: H - FRAME - STRIP - PAD };
  const S = new Ink('sh'), problems: string[] = [], views: PlacedView[] = [];
  const words = sheetWords(o, house.language), { say } = words, title = o.title ?? (house.name || say('House'));
  const placed: [number, number, number, number][] = [];
  let cx = area.x0, cy = area.y0, rowH = 0;
  for (const [i, v] of spec.views.entries()) {
    const n = i + 1, where = `sheet ${spec.number} view ${n} (${v.src})`;
    let d: Drawn;
    try { d = drawView(house, raw, v, o); }
    catch (e) { problems.push(`${where}: ${(e as Error).message}`); continue; }
    const capW = Math.max(textWidth(`${n}  ${v.title ?? d.name}`, 3.2, true) + textWidth(`1:${v.scale}`, 2.6) + 4, 60);
    const bw = Math.max(d.w, capW), bh = d.h + CAPTION;
    let x: number, y: number;
    if (v.at) [x, y] = v.at;
    else {
      if (cx > area.x0 && cx + bw > area.x1) { cx = area.x0; cy += rowH + GAP; rowH = 0; }
      x = cx; y = cy;
    }
    cx = Math.max(cx, x + bw + GAP); rowH = Math.max(rowH, y + bh - cy);
    const box: [number, number, number, number] = [x, y, x + d.w, y + d.h], full: [number, number, number, number] = [x, y, x + bw, y + bh];
    const out = full[0] < area.x0 - 1e-6 || full[1] < area.y0 - 1e-6 || full[2] > area.x1 + 1e-6 || full[3] > area.y1 + 1e-6;
    const bad: string[] = [];
    if (out) {
      const roomW = Math.round(area.x1 - area.x0), roomH = Math.round(area.y1 - area.y0);
      bad.push(`does not fit at 1:${v.scale}: it needs ${Math.round(bw)} x ${Math.round(bh)} mm at [${f2(x)}, ${f2(y)}]; ` +
        (bw > roomW || bh > roomH ? `the drawing area is ${roomW} x ${roomH} mm` : `move it inside [${f2(area.x0)}, ${f2(area.y0)}] to [${f2(area.x1)}, ${f2(area.y1)}]`));
    }
    const hit = placed.findIndex((r) => r[0] < full[2] && full[0] < r[2] && r[1] < full[3] && full[1] < r[3]);
    if (hit >= 0) bad.push(`overlaps view ${views[hit]?.index ?? hit + 1}`);
    placed.push(full);
    for (const m of bad) problems.push(`${where}: ${m}`);
    const kind = v.view, id = `v${n}`;
    S.push(embed(d.svg, x, y, id, `data-view="${n}" data-view-kind="${kind}" data-scale="${v.scale}"${d.preset ? ` data-preset="${esc(d.preset)}"` : ''}${bad.length ? ' data-problem=""' : ''}`));
    if (bad.length) S.push(`<rect data-problem-box="${n}" x="${f2(full[0])}" y="${f2(full[1])}" width="${f2(bw)}" height="${f2(bh)}" fill="none" stroke="#c0392b" stroke-width=".5" stroke-dasharray="3 1.5"/>`);
    // the caption: number and title, the scale, a scale bar
    const ty = y + d.h + 5, name = v.title ?? d.name;
    S.push(`<g data-caption="${n}">`);
    S.text([x, ty], `${n}  ${name}`, 3.2, { weight: 700, anchor: 'start' });
    S.text([x + textWidth(`${n}  ${name}`, 3.2, true) + 3, ty], scaleLabel(v.scale), 2.6, { anchor: 'start', data: 'data-caption-scale=""' });
    S.line([x, ty + 1.2], [x + Math.min(bw, Math.max(d.w, 40)), ty + 1.2], .25, INK);
    scaleBar(S, x, ty + 5, v.scale as DrawingScale, '', o.units);
    S.push('</g>');
    const ox = x, oy = y;
    views.push({ index: n, kind, name, scale: v.scale as DrawingScale, ...(d.preset ? { preset: d.preset } : {}), box, toSheet: (p, q) => { const s = d.toSheet(p, q); return [s[0] + ox, s[1] + oy]; } });
  }
  const scales = [...new Set(views.map((v) => v.scale))];
  const P: Placement = { scale: scales[0] ?? 50, orientation: spec.orientation, W, H, x0: area.x0, y0: area.y0, x1: area.x1, y1: area.y1, k: 1000 / (scales[0] ?? 50) };
  frame(S, P, { check: checkLine(o, words.lang), words, sheet: spec.size, title, subject: spec.title ?? say('Sheet {n}', { n: spec.number }), date: o.date, units: o.units ?? 'mm', number: spec.number,
    scaleText: scales.length === 1 ? say('Scale {n}', { n: scaleLabel(scales[0]) }) : say('Scales as shown') });   // each view has its own scale bar
  const svg = svgDoc(P, spec.size, `${title} · ${spec.number} ${spec.title ?? ''}`.trim(), S.parts, ` data-sheet-number="${esc(spec.number)}"`);
  return { id: spec.id, number: spec.number, title: spec.title ?? say('Sheet {n}', { n: spec.number }), svg, views, problems };
}

/** Every sheet (or those in `only`, by id or number) as one PDF. */
export function sheetSet(house: House, raw: unknown, o: SheetOptions & { only?: string[] } = {}): SheetSetResult {
  house = forOthers(house, o.planned);   // a planned part (#843) is not drawn for others unless asked for
  const specs = (house.sheets ?? []).filter((s) => !o.only?.length || o.only.includes(s.id) || o.only.includes(s.number));
  const sheets = specs.map((s) => composeSheet(house, raw, s, o));
  const { say } = sheetWords(o, house.language), pdfTitle = `${o.title ?? (house.name || say('House'))} · ${say('sheets')}`;
  return { get pdf() { return svgsToPdf(sheets.map((s) => s.svg), { title: pdfTitle }); }, pdfTitle, sheets, problems: sheets.flatMap((s) => s.problems) };
}
