// Measured drawings: one floor, or the site, on an A4 or A3 sheet at a standard scale (1:50, 1:100,
// 1:200, 1:500) as SVG in real millimetres, so it prints at 100 % and measures with a ruler. The plan
// itself comes from the plan renderers (planLayers, sitePlanSvg) in house metres under one
// translate+scale; on top of it, in sheet millimetres: outer dimension chains, room names with their
// areas, opening widths, the frame, the title block, a scale bar and a north arrow (the plan has
// north up: y north). Pure: no file system, no DOM; the CLI (src/cli/drawing.ts) and the editor
// (src/app/drawing-export.ts) call it. Tested in test/export-drawing.test.ts.

import { planWells } from '../geom/well-plan.ts';
import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import { csvCell } from '../core/csv.ts';
import { floorTitle, rampSlope } from '../core/outbuild.ts';
import { siteLayout } from './site-sheet.ts';
import { arcFrame, arcPoint } from '../geom/arc.ts';
import { feetInches as feetInchesPlain, showArea } from '../core/display-units.ts';
import { leafHeight } from '../geom/openings.ts';
import { overheadDoorPlan } from '../geom/plan-walls.ts';
import { hasSwing, slidePoints, swingLeaves } from '../geom/door-forms.ts';
import type { Door, Floor, House, Rect, Side, Wall } from '../core/spec.ts';
import { planLayers, type Layer } from '../cli/render-plan.ts';
import { planBounds } from '../app/plan.ts';
import { featureBounds as featureBox, labelPoint, siteBounds, sitePlanSvg } from '../app/plan-site.ts';
import { alongWall } from '../app/plan-dims.ts';
import type { PlanOpening } from '../app/plan-pick.ts';
import { project, wallLinesFromWalls, type P, type WallLine } from '../app/snap.ts';
import { planDimensions, planOpenings, type DimChain, type PlanDims } from '../core/auto-dims.ts';
import type { LinkedDim } from '../core/linked-dims.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomInside } from '../geom/room-inside.ts';
import { itemFootprint } from '../geom/site-features.ts';
import { headroomOf } from './headroom.ts';
import { electricalLayer } from './electrical-plan.ts';
import { audioLayer } from './audio-plan.ts';
import { parcelLayer } from './parcel-plan.ts';
import { sheetLang, sheetWords, SHEET_SV, type SheetLanguage, type SheetWords } from './sheet-words.ts';
import type { PhaseMarks } from '../core/renovation.ts';
import type { DrawingStyle } from './presets.ts';
import { overlayGeometry, type OverlayGeometry, type OverlaySpec } from '../core/overlay.ts';
import { OUTSIDE as PAPER_OUTSIDE } from '../app/plan-style.ts';

export type SheetSize = 'A4' | 'A3' | 'A2' | 'A1';
export type Orientation = 'landscape' | 'portrait';
export type DrawingScale = 50 | 100 | 200 | 500 | 24 | 48 | 96 | 192;
export const SCALES: DrawingScale[] = [50, 100, 200, 500];
/** Architects' scales, most detailed first: 1/2", 1/4", 1/8" and 1/16" to the foot (#496). Offered with feet and inches. */
export const IMPERIAL_SCALES: DrawingScale[] = [24, 48, 96, 192];
/** A scale given in words: 50, "1:50", "1/4" = 1'-0"", "1/4in". Null: not a scale of ours (see SCALES, IMPERIAL_SCALES). */
export function parseScale(text: string | number): DrawingScale | null {
  const t = String(text).trim().replace(/\s+/g, '');
  const m = /^1:(\d+)$/.exec(t) ?? /^(\d+)$/.exec(t);
  const n = m ? Number(m[1]) : (() => {
    const q = /^(?:(\d+)\/(\d+)|(\d+(?:\.\d+)?))(?:"|in|inch)?(?:=1(?:'|ft)(?:-?0(?:"|in)?)?)?$/.exec(t.replace(/[″”]/g, '"').replace(/[′’]/g, "'"));
    if (!q) return NaN;
    const inches = q[3] !== undefined ? Number(q[3]) : Number(q[1]) / Number(q[2]);
    return inches > 0 ? Math.round(12 / inches) : NaN;
  })();
  return [...SCALES, ...IMPERIAL_SCALES].includes(n as DrawingScale) ? (n as DrawingScale) : null;
}
/** The scale as written on a sheet: 1:50, or 1/4" = 1'-0" for an architects' scale. */
export function scaleLabel(scale: number): string {
  const i = IMPERIAL_SCALES.indexOf(scale as DrawingScale);
  return i < 0 ? `1:${scale}` : `${['1/2', '1/4', '1/8', '1/16'][i]}" = 1'-0"`;
}
/** The scales to choose from, most detailed first: the standard ones, with feet and inches the architects' first. */
export const scalesFor = (units: Units | undefined, scale?: number): DrawingScale[] =>
  units === 'ft-in' || IMPERIAL_SCALES.includes(scale as DrawingScale) ? [...IMPERIAL_SCALES, ...SCALES].sort((a, b) => a - b) : SCALES;
/** A scale bar for 1:`scale`: segments of nice lengths (metres; feet with feet and inches) at least ~10 mm wide, 3 or 5 of them. */
export function scaleBarSpec(scale: number, units: Units = 'mm'): { unit: number; n: number; seg: number; suffix: string } {
  const metric = ({ 50: 1, 100: 1, 200: 2, 500: 5 } as Record<number, number>)[scale];
  if (units !== 'ft-in' && metric) return { unit: metric, n: scale === 50 ? 3 : 5, seg: metric * 1000 / scale, suffix: 'm' };
  const per = units === 'ft-in' ? 304.8 / scale : 1000 / scale;   // mm on the sheet per foot, or per metre
  const unit = [1, 2, 5, 10, 20, 50, 100].find((u) => u * per >= 10) ?? 100, seg = unit * per;
  return { unit, n: seg >= 18 ? 3 : 5, seg, suffix: units === 'ft-in' ? 'ft' : 'm' };
}
/** Landscape width x height, mm. */
export const SHEETS: Record<SheetSize, [number, number]> = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594] };
export type Units = 'mm' | 'm' | 'ft-in';

/** The line every drawing sheet carries unless turned off or replaced by the person's own note, in the sheet's language. */
export const CHECK_LINE = { en: 'Check measurements on site', sv: SHEET_SV['Check measurements on site'] };
export function checkLine(o: { check?: boolean; note?: string }, language?: string): string {
  return o.check ?? !o.note ? CHECK_LINE[sheetLang(language)] : '';
}
/** Where the line goes in the title block: on the date's row, right of the date, against the column rule. */
export function checkPlace(date: string, line: string): { size: number; fits: boolean } {
  const room = 53 - textWidth(date, 2.6) - 2;
  let size = 2.2;
  while (size > 1.5 && textWidth(line, size) > room) size -= .1;
  return { size, fits: textWidth(line, size) <= room };
}
export const UNITS: readonly Units[] = ['mm', 'm', 'ft-in'];
/** The units as the title block names them. */
export const unitsText = (u: Units): string => (u === 'ft-in' ? 'feet and inches' : u);
/** What can be on a sheet. rooms: the floor fills; walls: walls, openings and door swings; furniture:
 *  furniture symbols (site: outdoor things); labels: room names (site: feature names); areas: room areas;
 *  dims: the outer dimension chains; openings: widths of the inner openings; codes: door/window codes
 *  (D1, W1, as in the measurement list); grid: a metre grid under the plan; north: the north arrow;
 *  scalebar: the scale bar; sizes: a rectangular room's inner width x depth under its area (off by default). The frame and the title block are always there. */
export type DrawingLayer = 'rooms' | 'walls' | 'furniture' | 'labels' | 'areas' | 'dims' | 'openings' | 'codes' | 'grid' | 'north' | 'scalebar' | 'sizes' | 'audio' | 'parcel';
export const DRAWING_LAYERS: DrawingLayer[] = ['rooms', 'walls', 'furniture', 'labels', 'areas', 'dims', 'openings', 'codes', 'grid', 'north', 'scalebar', 'sizes', 'audio', 'parcel'];
/** On unless asked for: the grid and the codes are extras. */
export const DEFAULT_LAYERS: DrawingLayer[] = DRAWING_LAYERS.filter((l) => l !== 'grid' && l !== 'codes' && l !== 'sizes' && l !== 'audio' && l !== 'parcel');
/** The default layers of a page: a site page also has the parcel (outline, setbacks); a floor plan does not. */
export const defaultLayers = (site: boolean): DrawingLayer[] => site ? [...DEFAULT_LAYERS, 'parcel'] : [...DEFAULT_LAYERS];

export interface DrawingOptions extends SheetLanguage, PlannedOption {
  floor?: string;            // a floor id, or 'site'; default the first floor
  sheet?: SheetSize;         // default A3
  orientation?: Orientation; // default: landscape, else portrait when only that fits
  scale?: DrawingScale;      // default: the most detailed standard scale that fits
  title?: string;            // default the house's name
  layers?: DrawingLayer[];   // default DEFAULT_LAYERS (all but grid and codes)
  units?: Units;             // the figures on the dimensions: mm (default), m, or ft-in (areas then in ft²)
  levels?: boolean;          // the title block also gives the floor level and ceiling height (floors)
  note?: string;             // a free line in the title block (e.g. 'Drawn from the model, not measured')
  /** The title block's "Check measurements on site" (checkLine). Default: on, unless there is a `note`; false: off. */
  check?: boolean;
  date?: Date | string;      // the title block's date (default today)
  electrical?: boolean;      // the electrical plan (#232): points, lamps, switch links, circuits legend (floors only)
  /** A renovation phase (#231): 'demolition' marks what is demolished (cross-hatched, dashed outline), 'proposed'
   *  what is new (hatched, heavy solid outline). The marks are on this house's ids (src/core/renovation.ts).
   *  `proposals` (Q6, #328): the new elements that are only proposed, not approved: dashed outline, paler fill. */
  phase?: { view: 'demolition' | 'proposed'; marks: PhaseMarks; proposals?: PhaseMarks };
  /** The preset this look came from (#228; src/export/presets.ts resolves one into layers and style). */
  preset?: string;
  /** Room fill and wall and furniture tone (#228); default the plan's own. */
  style?: DrawingStyle;
  /** Only the plan and what is on it at `scale` (required), on a sheet just its size: no frame, title block,
   *  north arrow, scale bar or legend. For placing views on a composed sheet (#230). */
  bare?: boolean;
  /** Other levels as a faint reference under this floor (B2, #226): `above` / `below` / a floor id, each with its own
   *  opacity 0..1. Walls, openings and stairs in a distinct dashed grey, never in the room fill; listed in the legend. */
  overlay?: OverlaySpec[];
}

export interface Drawing {
  svg: string;
  width: number;             // mm
  height: number;            // mm
  sheet: SheetSize;
  orientation: Orientation;
  scale: DrawingScale;
  floor: string;             // floor id or 'site'
  floorName: string;
  title: string;
  fileName: string;          // without extension: house-floor-1-50-a3
  /** House metres (x east, y north) to sheet millimetres (y down). */
  toSheet(p: P): P;
  /** The automatic dimensions of the floor (with the floor's `dimensions:` applied), when drawn. */
  dims?: PlanDims;
  /** Chains not drawn for want of room on the sheet (a small room at a small scale). */
  dimsDropped?: string[];
  /** Every figure and label written on the plan, sheet mm, and what it is. */
  boxes: { what: string; box: Rect }[];
}

/** The chosen scale leaves the drawing too big for the sheet. `fitsAt`: the most detailed standard
 *  scale that fits (and in which orientation), or null when none does. */
export class DrawingFitError extends Error {
  constructor(message: string, readonly scale: number, readonly fitsAt: { scale: DrawingScale; orientation: Orientation } | null) {
    super(message);
    this.name = 'DrawingFitError';
  }
}

// --- sheet layout, mm --------------------------------------------------------------------------
const FRAME = 10;            // the frame's inset from the sheet edge
const PAD = 5;               // between the frame and the drawing
const TB: [number, number] = [100, 30];   // the title block
const STRIP = TB[1];         // the band along the bottom: title block, scale bar, north arrow
const ROW1 = 7, TIER = 6;    // dimension chains: the first tier, mm out from the drawing, and each next one
const LABEL_ROOM = 5;        // past the outermost chain, for its figures
const INK = '#1d2321', THIN = '#56605c', DIM = '#1d2321', OPEN = '#0b4f8a', HEAD = '#b5651d';

const f2 = (n: number) => String(Math.round(n * 100) / 100);
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** A length as a figure: millimetres, or metres with two decimals. */
export const lengthText = (m: number, units: Units = 'mm') => units === 'm' ? m.toFixed(2) : units === 'ft-in' ? feetInchesPlain(m, 16, true) : mmText(m);
export const areaLabel = (a: number, units: Units = 'mm') => showArea(a, (v) => `${v.toFixed(1)} m²`, units === 'ft-in' ? 'ft-in' : 'm');
/** Millimetres, grouped in thousands with a thin space: 12 345. */
export const mmText = (m: number) => { const v = String(Math.round(m * 1000)); return v.length <= 4 ? v : v.slice(0, -3) + ' ' + v.slice(-3); };
/** Rough Helvetica/Arial width of a text, in units of its font size. */
export function textWidth(s: string, size: number, bold = false): number {
  let w = 0;
  for (const c of s) w += c === ' ' ? .278 : /[il.,:;'|!]/.test(c) ? .24 : /[fjtr()\-\[\]]/.test(c) ? .32 : /[mwMW]/.test(c) ? .86 : /[A-Z]/.test(c) ? .68 : .556;
  return w * size * (bold ? 1.06 : 1);
}
/** A pale fill for a room in the soft style (#228), the same for the same name on every export. */
const SOFT = ['#f3e6d3', '#e3ecdf', '#dfe8ef', '#efe0e3', '#ece9d6', '#e2e0ee', '#e6efe9', '#f1e4da'];
function softFill(key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SOFT[h % SOFT.length];
}

const slug = (x: string) => x.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

function dateText(d: Date | string | undefined): string {
  if (typeof d === 'string') return d;
  const t = d ?? new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

const OVERLAY = '#7d8a96';
/** The reference floors of an overlay request; `above` / `below` with no such floor are skipped, an unknown id is an error. */
function overlays(house: House, floor: Floor, specs: OverlaySpec[] | undefined) {
  const out: { geo: OverlayGeometry; opacity: number }[] = [];
  for (const s of specs ?? []) {
    if (!(s.opacity >= 0 && s.opacity <= 1)) throw Error(`Overlay opacity ${s.opacity}: use 0..1`);
    const geo = overlayGeometry(house, floor.id, s.floor);
    if (!geo) {
      if (s.floor === 'above' || s.floor === 'below') continue;
      if (!house.floors.some((f) => f.id === s.floor)) throw Error(`Overlay: no floor '${s.floor}'; floors: ${house.floors.map((f) => f.id).join(', ')}`);
      continue;   // the floor itself
    }
    out.push({ geo, opacity: s.opacity });
  }
  return out;
}
/** The reference geometry as one group in plan metres (y up, like planLayers): dashed grey outlines, no fill. */
function overlaySvg(geo: OverlayGeometry, opacity: number): string {
  const q = (n: number) => Math.round(n * 1e4) / 1e4, pt = (p: readonly number[]) => `${q(p[0])} ${q(p[1])}`;
  const parts: string[] = [];
  for (const s of geo.segments) {
    if (s.kind === 'wall') {
      const L = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) || 1, h = (s.thickness ?? .1) / 2, nx = -(s.b[1] - s.a[1]) / L * h, ny = (s.b[0] - s.a[0]) / L * h;
      parts.push(`<path data-overlay-wall="${esc(s.src)}" d="M${pt([s.a[0] + nx, s.a[1] + ny])} L${pt([s.b[0] + nx, s.b[1] + ny])} L${pt([s.b[0] - nx, s.b[1] - ny])} L${pt([s.a[0] - nx, s.a[1] - ny])} Z" stroke-width=".02" stroke-dasharray=".14 .08"/>`);
    } else if (s.kind === 'opening') parts.push(`<path data-overlay-opening="${esc(s.src)}" d="M${pt(s.a)} L${pt(s.b)}" stroke-width="${q((s.thickness ?? .1) * .7)}" stroke-opacity=".45"/>`);
    else parts.push(`<path data-overlay-stair="${esc(s.src)}" d="M${pt(s.a)} L${pt(s.b)}" stroke-width=".02" stroke-dasharray=".08 .05"/>`);
  }
  return `<g transform="scale(1 -1)"><g data-layer="overlay" data-overlay-floor="${esc(geo.floor)}" data-overlay-opacity="${opacity}" opacity="${opacity}" fill="none" stroke="${OVERLAY}">${parts.join('')}</g></g>`;
}

interface Reserve { n: number; e: number; s: number; w: number }

/** The drawing area inside the frame, above the bottom band. */
function area(sheet: SheetSize, o: Orientation) {
  const [a, b] = SHEETS[sheet], W = o === 'landscape' ? a : b, H = o === 'landscape' ? b : a;
  return { W, H, x0: FRAME + PAD, y0: FRAME + PAD, x1: W - FRAME - PAD, y1: H - FRAME - STRIP - PAD };
}

function fits(ext: Rect, rs: Reserve | ((scale: number) => Reserve), sheet: SheetSize, o: Orientation, scale: number): boolean {
  const K = 1000 / scale, a = area(sheet, o), r = typeof rs === 'function' ? rs(scale) : rs;
  return (ext[2] - ext[0]) * K + r.w + r.e <= a.x1 - a.x0 && (ext[3] - ext[1]) * K + r.n + r.s <= a.y1 - a.y0;
}

function choose(ext: Rect, rs: (scale: number) => Reserve, o: DrawingOptions, sheet: SheetSize, what: string): { scale: DrawingScale; orientation: Orientation } {
  const orients: Orientation[] = o.orientation ? [o.orientation] : ['landscape', 'portrait'];
  const SC = scalesFor(o.units, o.scale);
  const first = (scales: DrawingScale[], os: Orientation[]) => {
    for (const s of scales) for (const or of os) if (fits(ext, rs, sheet, or, s)) return { scale: s, orientation: or };
    return null;
  };
  if (o.scale) {
    if (!SC.includes(o.scale)) throw Error(`Scale 1:${o.scale}: use one of ${SC.map((s) => '1:' + s).join(', ')}`);
    const hit = first([o.scale], orients);
    if (hit) return hit;
    const better = first(SC.filter((s) => s > o.scale!), orients) ?? (o.orientation ? first(SC.filter((s) => s >= o.scale!), ['landscape', 'portrait']) : null);
    const K = 1000 / o.scale, a = area(sheet, orients[0]), r = rs(o.scale);
    const need = `${Math.round((ext[2] - ext[0]) * K + r.w + r.e)} x ${Math.round((ext[3] - ext[1]) * K + r.n + r.s)} mm`;
    const room = `${Math.round(a.x1 - a.x0)} x ${Math.round(a.y1 - a.y0)} mm`;
    throw new DrawingFitError(`${what} does not fit ${sheet} ${orients.join(' or ')} at ${scaleLabel(o.scale)}: it needs ${need} with its dimensions, ` +
      `the sheet has ${room}. ` + (better ? `The smallest scale that fits is ${scaleLabel(better.scale)} (${better.orientation}).` :
      sheet === 'A4' ? 'No standard scale fits; try --sheet A3.' : 'No standard scale fits.'), o.scale, better);
  }
  const hit = first(SC, orients);
  if (hit) return hit;
  throw new DrawingFitError(`${what} does not fit ${sheet} at any standard scale${sheet === 'A4' ? '; try A3' : ''}`, SC[SC.length - 1], null);
}

// --- geometry helpers --------------------------------------------------------------------------

function inPoly(p: P, pts: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inRoom(f: Floor, p: P): boolean {
  return f.rooms.some((r) => r.points ? inPoly(p, r.points) : r.rects.some(([x, y, u, v]) => p[0] > x && p[0] < u && p[1] > y && p[1] < v));
}

const SIDES: Record<Side, P> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

/** The door hung in an opening, if any: its swing direction. */
function doorSwing(doors: Door[], a: P, b: P): P | undefined {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  for (const d of doors) {
    const t = ((d.hinge[0] - a[0]) * (b[0] - a[0]) + (d.hinge[1] - a[1]) * (b[1] - a[1])) / len;
    const off = Math.abs((d.hinge[0] - a[0]) * (b[1] - a[1]) - (d.hinge[1] - a[1]) * (b[0] - a[0])) / len;
    if (t > -0.15 && t < len + 0.15 && off < 0.4) return d.opens_vec ?? SIDES[d.opens];
  }
}

// --- the measurement list ----------------------------------------------------------------------

export interface MeasureRow {
  floor: string;             // floor id
  floorName: string;
  code: string;              // D1, W2 ... with the floor's letter first (G-D1); '' for a room
  what: string;              // Door, Window or Room
  name: string;              // the room's name; '' for openings
  width: number;             // mm: an opening's width, a room's inner size east-west
  height: number;            // mm: an opening's height, a room's inner size north-south
  wall?: string;             // the opening's wall (its source id) and index in it
  index?: number;
}

/** Each floor's letter for the codes: its id's first letter, two when taken. */
function floorLetters(house: House): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  for (const f of house.floors) {
    const one = f.id.slice(0, 1).toUpperCase();
    const c = used.has(one) ? f.id.slice(0, 2).toUpperCase() : one;
    used.add(c); out.set(f.id, c);
  }
  return out;
}

/** The codes of a floor's doors and windows, in wall order: `wall:index` -> code. */
function openingCodes(f: Floor, letter: string, ops: PlanOpening[], say: SheetWords['say']): Map<string, string> {
  const out = new Map<string, string>();
  let d = 0, w = 0;
  for (const op of ops) {
    if (op.type === 'door') out.set(`${op.wall}:${op.index}`, `${letter}-${say('D|door')}${++d}`);
    else if (op.type === 'window') out.set(`${op.wall}:${op.index}`, `${letter}-${say('W|window')}${++w}`);
  }
  return out;
}

/** The door and window codes of the whole house, by `<wall src>:<index of the opening along the wall>`: what the
 *  `codes` layer draws, the measurement list and the drawing set's opening schedule say. */
export function houseCodes(house: House, o: SheetLanguage = {}): Map<string, string> {
  const letters = floorLetters(house), { say } = sheetWords(o, house.language);
  return new Map(house.floors.flatMap((f) => [...openingCodes(f, letters.get(f.id)!, planOpenings(f.walls, wallLinesFromWalls(f.walls)), say)]));
}

/** What to measure on site: every door and window (width, height) and every room (inner size), as the
 *  model has them, for one floor or all of them. The drawing's `codes` layer shows the same codes. */
export function measurementList(house: House, floor?: string, o: SheetLanguage & PlannedOption = {}): MeasureRow[] {
  house = forOthers(house, o.planned);   // a planned part (#843) is not drawn for others unless asked for
  const { say } = sheetWords(o, house.language);
  const letters = floorLetters(house), rows: MeasureRow[] = [];
  const floors = floor && floor !== 'site' ? house.floors.filter((f) => f.id === floor) : floor === 'site' ? [] : house.floors;
  if (floor && floor !== 'site' && !floors.length) throw Error(`No floor '${floor}'; floors: ${house.floors.map((f) => f.id).join(', ')}`);
  for (const f of floors) {
    const lines = wallLinesFromWalls(f.walls), ops = planOpenings(f.walls, lines), codes = openingCodes(f, letters.get(f.id)!, ops, say);
    const base = { floor: f.id, floorName: floorTitle(f) };
    for (const op of ops) {
      const code = codes.get(`${op.wall}:${op.index}`);
      if (!code) continue;
      const w = f.walls[lines.find((l) => l.src === op.wall)!.index], o = w.ops[op.index];
      const height = op.type === 'door' ? leafHeight(o.head, f) : (o.head ?? f.head) - (o.sill ?? f.sill);
      rows.push({ ...base, code, what: say(op.type === 'door' ? 'Door' : 'Window'), name: '', width: Math.round((op.b - op.a) * 1000), height: Math.round(height * 1000), wall: op.wall, index: op.index });
    }
    for (const r of f.rooms) {
      const g = roomInside(f, r);
      rows.push({ ...base, code: '', what: say('Room'), name: r.name || r.key, width: Math.round((g.bounds[2] - g.bounds[0]) * 1000), height: Math.round((g.bounds[3] - g.bounds[1]) * 1000) });
    }
  }
  return rows;
}

/** The measurement list as CSV (semicolons, as a spreadsheet in most European locales wants), with
 *  empty columns to write the measured sizes in. */
export function measurementCsv(rows: MeasureRow[], o: SheetLanguage = {}): string {
  const { say } = sheetWords(o);
  const head = ['Floor', 'Code', 'What', 'Name', 'Model width (mm)', 'Model height (mm)', 'Measured width (mm)', 'Measured height (mm)'].map((h) => say(h));
  return [head, ...rows.map((r) => [r.floorName, r.code, r.what, r.name, r.width, r.height, '', ''])].map((r) => r.map((v) => csvCell(v)).join(';')).join('\n') + '\n';
}

// --- the sheet ---------------------------------------------------------------------------------

/** A saved dimension's two ends and the left normal of a→b, house metres (a broken one: from the end that
 *  still resolves, a metre along). Its line, as stored, is `offset` along the normal. */
function linkedLine(d: LinkedDim): { a: P; b: P; n: P } | null {
  const off = (p: P, n: P, k: number): P => [p[0] + n[0] * k, p[1] + n[1] * k];
  const ends: [P, P] | null = d.p ?? (d.anchor ? [d.anchor.at, off(d.anchor.at, d.anchor.dir, 1)] : null);
  if (!ends) return null;
  const [a, b] = ends, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return l < 1e-3 ? null : { a, b, n: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] };
}
/** Where a saved dimension's stored line lies: outside the drawing's extent on a side (how far, metres), or
 *  inside ('in'). Only lines along x or y have a side; one at an angle (null) is drawn where it is. */
function linkedSide(d: LinkedDim, ext: Rect): { side: Side; dist: number; ax: 0 | 1; c: number; nAx: number } | 'in' | null {
  const g = linkedLine(d);
  if (!g) return null;
  const ax = Math.abs(g.n[0]) < 1e-6 ? 1 : Math.abs(g.n[1]) < 1e-6 ? 0 : null;
  if (ax === null) return null;
  const c = g.a[ax] + g.n[ax] * d.offset;
  if (c < ext[ax] - 1e-6) return { side: ax === 1 ? 's' : 'w', dist: ext[ax] - c, ax, c, nAx: g.n[ax] };
  if (c > ext[ax + 2] + 1e-6) return { side: ax === 1 ? 'n' : 'e', dist: c - ext[ax + 2], ax, c, nAx: g.n[ax] };
  return 'in';
}

/** Saved associative dimensions (#227, src/core/linked-dims.ts): an aligned dimension between its two ends,
 *  `offset` metres to the left of a→b; a broken one dashed in red with "?" from the end that still resolves.
 *  The stored offset is the person's wish: a line that would fall among the automatic chains on its side
 *  (`rows`: the outermost one's distance from the drawing, mm) is drawn in a tier of its own past them, and
 *  one inside the building is shifted clear of the inside chains. Only the drawn place moves. */
function linkedDims(S: Sheet, list: LinkedDim[], toSheet: (p: P) => P, size: number, units: Units, boxes: { what: string; box: Rect }[],
  textBox: (at: P, s: string, size: number, rot?: number) => Rect, ext: Rect, rows: Record<Side, number>, K: number) {
  const BROKEN = '#c62828';
  const off = (p: P, n: P, k: number): P => [p[0] + n[0] * k, p[1] + n[1] * k];
  const hit = (b: Rect, which: (what: string) => boolean) => boxes.some(({ what, box: r }) => which(what) && r[0] < b[2] && b[0] < r[2] && r[1] < b[3] && b[1] < r[3]);
  const used: Record<Side, number> = { n: 0, s: 0, e: 0, w: 0 };
  for (const d of list) {
    const g = linkedLine(d);
    if (!g) continue;
    const { a, b, n } = g;
    const lineBox = (k: number): Rect => {
      const p = toSheet(off(a, n, k)), q = toSheet(off(b, n, k));
      return [Math.min(p[0], q[0]) - .9, Math.min(p[1], q[1]) - .9, Math.max(p[0], q[0]) + .9, Math.max(p[1], q[1]) + .9];
    };
    // where to draw it: the stored offset, unless that is among the automatic chains
    let eff = d.offset;
    const where = linkedSide(d, ext);
    if (where && where !== 'in') {
      const mm = where.dist * K, row = rows[where.side];
      if (row > 0 && mm < row + TIER / 2) {
        const sign = where.side === 's' || where.side === 'w' ? -1 : 1;
        const c2 = (sign < 0 ? ext[where.ax] : ext[where.ax + 2]) + sign * (row + TIER * ++used[where.side]) / K;
        eff = d.offset + (c2 - where.c) / where.nAx;
      }
    } else if (where === 'in') {
      const inside = (k: number) => { const p = off(a, n, k); return p[0] >= ext[0] - 1e-6 && p[0] <= ext[2] + 1e-6 && p[1] >= ext[1] - 1e-6 && p[1] <= ext[3] + 1e-6; };
      for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
        const e = d.offset + k * TIER / 2 / K;
        if (k && !inside(e)) continue;
        if (!hit(lineBox(e), (w) => w.startsWith('line ') || w.startsWith('dim '))) { eff = e; break; }
      }
    }
    const qa = toSheet(off(a, n, eff)), qb = toSheet(off(b, n, eff)), pa = toSheet(a), pb = toSheet(b);
    const broken = !d.p, ink = broken ? BROKEN : DIM, dash = broken ? ' stroke-dasharray="1.2 .8"' : '';
    const sideAttr = where && where !== 'in' ? ` data-side="${where.side}"` : '';
    S.push(`<g data-dim="linked" data-key="${esc(d.id)}"${sideAttr}${broken ? ` data-broken="${esc(d.broken ?? '')}"` : ''}>`);
    const L = Math.hypot(qb[0] - qa[0], qb[1] - qa[1]) || 1, u: P = [(qb[0] - qa[0]) / L, (qb[1] - qa[1]) / L];
    for (const [p, q] of [[pa, qa], [pb, qb]] as [P, P][]) {
      const e = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (e > .3 && !(broken && p === pb)) S.line(off(p, [(q[0] - p[0]) / e, (q[1] - p[1]) / e], .6), off(q, [(q[0] - p[0]) / e, (q[1] - p[1]) / e], 1), .13, broken ? BROKEN : THIN, dash);
    }
    S.line(qa, qb, .18, ink, dash + ' data-line=""');
    const own = `line ${d.id}`;
    boxes.push({ what: own, box: lineBox(eff) });
    for (const q of broken ? [qa] : [qa, qb]) S.line(off(q, [u[0] + u[1], u[1] - u[0]], -.64), off(q, [u[0] + u[1], u[1] - u[0]], .64), .35, ink);
    // the figure above the line, upright; else beside it or pushed along, clear of what is written there
    let rot = Math.atan2(u[1], u[0]) * 180 / Math.PI;
    if (rot > 90.01 || rot <= -90) rot += rot > 0 ? -180 : 180;
    const up: P = [Math.sin(rot * Math.PI / 180), -Math.cos(rot * Math.PI / 180)];
    const label = broken ? '?' : d.text ?? lengthText(d.value!, units);
    const mid: P = [(qa[0] + qb[0]) / 2, (qa[1] + qb[1]) / 2], w = textWidth(label, size) + 1, dir: P = [Math.cos(rot * Math.PI / 180), Math.sin(rot * Math.PI / 180)];
    const tries = [[.8, 0], [-size - .7, 0], ...[1, -1, 2, -2].flatMap((k) => [[.8, k * w], [-size - .7, k * w]])];
    let at = off(mid, up, .8);
    for (const [across, along] of tries) { const p = off(off(mid, up, across), dir, along); if (!hit(textBox(p, label, size, rot), (x) => x !== own)) { at = p; break; } }
    boxes.push({ what: `dim ${d.id}`, box: textBox(at, label, size, rot) });
    S.text(at, label, size, { rot: rot || undefined, fill: ink, halo: true, weight: broken ? 700 : undefined, data: d.value != null ? `data-len="${Math.round(d.value * 1000)}"` : 'data-len="?"' });
    S.push('</g>');
  }
}

class Sheet {
  parts: string[] = [];
  push(s: string) { this.parts.push(s); }
  line(a: P, b: P, w = .18, c = INK, extra = '') {
    this.parts.push(`<line x1="${f2(a[0])}" y1="${f2(a[1])}" x2="${f2(b[0])}" y2="${f2(b[1])}" stroke="${c}" stroke-width="${w}"${extra}/>`);
  }
  text(at: P, s: string, size: number, o: { weight?: number; anchor?: string; rot?: number; fill?: string; halo?: boolean; data?: string } = {}) {
    const rot = o.rot ? ` transform="rotate(${f2(o.rot)} ${f2(at[0])} ${f2(at[1])})"` : '';
    const halo = o.halo ? ` stroke="#fff" stroke-width="${f2(size / 4)}" stroke-linejoin="round" paint-order="stroke"` : '';
    this.parts.push(`<text x="${f2(at[0])}" y="${f2(at[1])}" font-size="${f2(size)}"${o.weight ? ` font-weight="${o.weight}"` : ''} text-anchor="${o.anchor ?? 'middle'}" ` +
      `fill="${o.fill ?? INK}"${halo}${rot}${o.data ? ' ' + o.data : ''}>${esc(s)}</text>`);
  }
}

/** The building (walls, rooms, stairs) with the furniture drawn at or next to it. Outdoor lamps, garden items and the
 *  like far from the walls would only shrink the plan on the sheet (planBounds counts devices and their symbols too). */
export function buildingBounds(f: Floor): Rect {
  const core = [...f.walls.map((w) => w.rect), ...f.rooms.flatMap((r) => r.rects ?? []), ...f.stairs.map((s) => s.rect)];
  if (!core.length) return planBounds(f);
  const u = (bs: Rect[]): Rect => [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
  const c = u(core), M = 1;
  const near = (b: Rect) => b[0] >= c[0] - M && b[1] >= c[1] - M && b[2] <= c[2] + M && b[3] <= c[3] + M;
  const boxes = [...core, ...planWells(f).flatMap((g) => g.outer.map((q): Rect => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))]))];   // window wells (#890)
  for (const i of f.furniture) {
    const b: Rect | undefined = i.rect ?? (i.at ? [i.at[0] - .5, i.at[1] - .5, i.at[0] + .5, i.at[1] + .5] : undefined);
    if (b && near(b)) boxes.push(b);
  }
  return u(boxes);
}

/** What the floor's door swings and leaves cover, metres (as plan-walls.ts draws them), or null with no doors. */
export function swingBounds(f: Floor): Rect | null {
  const dirs: Record<Side, P> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
  const xs: number[] = [], ys: number[] = [];
  for (const d of f.doors.flatMap(swingLeaves)) {
    if (d.overhead) { for (const [px, py] of overheadDoorPlan(d).track) { xs.push(px); ys.push(py); } continue; }
    if (!hasSwing(d)) { for (const [px, py] of slidePoints(d)) { xs.push(px); ys.push(py); } continue; }
    const [x, y] = d.hinge, [u, v] = d.free, [nx, ny] = d.opens_vec ?? dirs[d.opens];
    const dx = u - x, dy = v - y, sign = dx * ny - dy * nx > 0 ? 1 : -1;
    const angle = Math.min(180, Math.abs(d.swing)) * Math.PI / 180;
    xs.push(x); ys.push(y);
    for (let i = 0; i <= 24; i++) {
      const a = angle * i / 24, c = Math.cos(a), sn = sign * Math.sin(a);
      xs.push(x + dx * c - dy * sn); ys.push(y + dx * sn + dy * c);
    }
  }
  return xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null;
}

// --- renovation phases (#231) ------------------------------------------------------------------
const DEMO = '#b3261e', NEW = '#0b4f8a';

/** Marks of a renovation phase over the plan, in sheet mm. Demolition: walls cross-hatched with a dashed outline,
 *  removed openings a dashed box with a cross, removed rooms a dashed outline. Proposed: walls hatched one way with a
 *  heavy solid outline and a light fill, new openings a heavy box, new rooms a heavy outline. The hatching and the
 *  line style carry the meaning without the colour; a legend says which is which. */
function phaseOverlay(S: Sheet, f: Floor, ph: NonNullable<DrawingOptions['phase']>, toSheet: (p: P) => P, say: SheetWords['say']) {
  const demo = ph.view === 'demolition', col = demo ? DEMO : NEW, kind = demo ? 'demolish' : 'new';
  const dash = demo ? ' stroke-dasharray="1.2 .8"' : '';
  const pts = (q: P[]) => q.map((p) => toSheet(p).map(f2).join(',')).join(' ');
  const lines = wallLinesFromWalls(f.walls), walls = new Set(ph.marks.walls), opens = new Set(ph.marks.openings);
  const local = (l: WallLine) => {
    const L = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]) || 1, u: P = [(l.to[0] - l.from[0]) / L, (l.to[1] - l.from[1]) / L], n: P = [-u[1], u[0]];
    return { L, at: (s: number, v: number): P => [l.from[0] + u[0] * s + n[0] * v, l.from[1] + u[1] * s + n[1] * v] };
  };
  // a band across a wall from s0 to s1 along it, hatched at 45°, one way or both
  const pr = ph.proposals, tentative = (list: keyof PhaseMarks, id: string) => !demo && !!pr?.[list].includes(id);
  const PDASH = ' stroke-dasharray="2 1"';
  const band = (l: WallLine, s0: number, s1: number, data: string, fill: string, both: boolean, cross = false, prop = false) => {
    const { at } = local(l), h = l.thickness / 2 + (cross ? .05 : 0);
    S.push(`<g data-phase="${kind}" ${data}${prop ? ' data-proposal="1"' : ''}>`);
    S.push(`<polygon points="${pts([at(s0, -h), at(s1, -h), at(s1, h), at(s0, h)])}" fill="${prop ? '#eef4fa' : fill}" stroke="${col}" stroke-width="${demo ? .35 : .5}"${prop ? PDASH : dash}/>`);
    const step = .12, span = 2 * h;
    for (const dir of both ? [1, -1] : [1]) {
      for (let u = s0 - span; u < s1; u += step) {
        const a = Math.max(0, (s0 - u) / span), b = Math.min(1, (s1 - u) / span);
        if (b <= a) continue;
        const p = (t: number) => at(u + t * span, dir * (t * span - h));
        S.line(toSheet(p(a)), toSheet(p(b)), .15, col);
      }
    }
    if (cross) { S.line(toSheet(at(s0, -h)), toSheet(at(s1, h)), .25, col); S.line(toSheet(at(s0, h)), toSheet(at(s1, -h)), .25, col); }
    S.push('</g>');
  };
  for (const l of lines) if (walls.has(l.src)) band(l, 0, local(l).L, `data-wall="${esc(l.src)}"`, demo ? '#fff' : '#dbe8f5', demo, false, tentative('walls', l.src));
  for (const op of planOpenings(f.walls, lines)) {
    const id = `${op.wall}:${op.index}`;
    if (!opens.has(id) || (!demo && walls.has(op.wall))) continue;   // a new wall's openings are part of it
    const l = lines.find((x) => x.src === op.wall)!;
    if (demo) band(l, op.a, op.b, `data-opening="${esc(id)}"`, 'none', false, true);
    else {
      const { at } = local(l), h = l.thickness / 2 + .06;
      const prop = tentative('openings', id);
      S.push(`<polygon data-phase="new" data-opening="${esc(id)}"${prop ? ' data-proposal="1"' : ''} points="${pts([at(op.a, -h), at(op.b, -h), at(op.b, h), at(op.a, h)])}" fill="none" stroke="${NEW}" stroke-width=".6"${prop ? PDASH : ''}/>`);
    }
  }
  const rooms = new Set(ph.marks.rooms);
  for (const r of f.rooms) {
    if (!rooms.has(`${f.id}/${r.key}`)) continue;
    const outlines: P[][] = r.points ? [r.points as P[]] : r.rects.map(([x, y, u, v]) => [[x, y], [u, y], [u, v], [x, v]] as P[]);
    const prop = tentative('rooms', `${f.id}/${r.key}`);
    for (const q of outlines) S.push(`<polygon data-phase="${kind}" data-room-phase="${esc(r.key)}"${prop ? ' data-proposal="1"' : ''} points="${pts(q)}" fill="${prop ? '#eef4fa' : 'none'}"${prop ? ' fill-opacity=".5"' : ''} stroke="${col}" stroke-width="${demo ? .3 : .45}"${demo ? ' stroke-dasharray="3 1.5"' : prop ? PDASH : ''}/>`);
  }
  const items = new Set(ph.marks.items);
  for (const it of f.furniture) {
    if (!items.has(it.src)) continue;
    const b: Rect | undefined = it.rect ?? (it.at ? [it.at[0] - .3, it.at[1] - .3, it.at[0] + .3, it.at[1] + .3] : undefined);
    const prop = tentative('items', it.src);
    if (b) S.push(`<polygon data-phase="${kind}" data-item="${esc(it.src)}"${prop ? ' data-proposal="1"' : ''} points="${pts([[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]])}" fill="none" stroke="${col}" stroke-width=".3"${prop ? PDASH : dash}/>`);
  }
  // the legend, top left inside the frame
  const x = FRAME + 3, y = FRAME + 9;
  S.push(`<g data-phase-legend="${ph.view}">`);
  S.push(`<rect x="${x}" y="${y - 2.6}" width="9" height="3.4" fill="${demo ? '#fff' : '#dbe8f5'}" stroke="${col}" stroke-width="${demo ? .35 : .5}"${dash}/>`);
  for (let i = 0; i < 5; i++) {
    S.line([x + i * 2, y + .8], [x + i * 2 + 1.6, y - 2.6], .15, col);
    if (demo) S.line([x + i * 2, y - 2.6], [x + i * 2 + 1.6, y + .8], .15, col);
  }
  S.text([x + 11, y], say(demo ? 'To be demolished (dashed, cross-hatched); new work not shown' : 'New (heavy outline, hatched); demolished work not shown'), 2.4, { anchor: 'start', fill: INK });
  if (pr && Object.values(pr).some((l) => l.length)) {
    S.push(`<rect x="${x}" y="${y + 2.4}" width="9" height="3.4" fill="#eef4fa" stroke="${col}" stroke-width=".5"${PDASH}/>`);
    S.text([x + 11, y + 5], say('Proposal, not approved (dashed, pale)'), 2.4, { anchor: 'start', fill: INK });
  }
  S.push('</g>');
}

/** The floor without the door leaves and swings of the openings a demolition removes (#231): those are drawn as a
 *  dashed crossed box by phaseOverlay, not as a working door. The wall keeps its gap, as it stands today. */
function withoutRemovedDoors(f: Floor, marks: PhaseMarks): Floor {
  const removed = new Set([...marks.openings, ...marks.walls.flatMap((src) => (f.walls.find((w) => w.src === src)?.ops ?? []).map((_, i) => `${src}:${i}`))]);
  if (!removed.size) return f;
  const lines = wallLinesFromWalls(f.walls), ops = planOpenings(f.walls, lines).filter((o) => removed.has(`${o.wall}:${o.index}`));
  const doors = f.doors.filter((d) => {
    const wallSrc = d.src.slice(0, d.src.lastIndexOf('.openings['));
    const l = lines.find((x) => x.src === wallSrc);
    if (!l) return true;
    const mid: P = [(d.hinge[0] + d.free[0]) / 2, (d.hinge[1] + d.free[1]) / 2], t = project(mid, l).t;
    return !ops.some((o) => o.wall === wallSrc && t >= o.a - 1e-3 && t <= o.b + 1e-3);
  });
  return doors.length === f.doors.length ? f : { ...f, doors };
}

export function drawingSvg(house: House, opts: DrawingOptions = {}): Drawing {
  house = forOthers(house, opts.planned);   // a planned part (#843) is not drawn for others unless asked for
  const sheet = opts.sheet ?? 'A3';
  if (!SHEETS[sheet]) throw Error(`Sheet '${sheet}': use A4, A3, A2 or A1`);
  const layers = new Set(opts.layers ?? defaultLayers(opts.floor === 'site'));
  const units: Units = opts.units ?? 'mm';
  if (!UNITS.includes(units)) throw Error(`Units '${units}': use mm, m or ft-in`);
  const site = opts.floor === 'site';
  const floor = site ? undefined : opts.floor ? house.floors.find((f) => f.id === opts.floor) : house.floors[0];
  if (!site && !floor) throw Error(`No floor '${opts.floor}'; floors: ${house.floors.map((f) => f.id).join(', ')}, site`);
  const elec = !site && !!opts.electrical;
  const words = sheetWords(opts, house.language), { say } = words;
  const floorName = site ? say('Site plan') : floorTitle(floor!) + (elec ? ` · ${say('Electrical|sheet')}` : '');
  const title = opts.title ?? (house.name || say('House'));

  // what has to fit, metres, and the room the chains take round it, mm
  const dims = layers.has('dims');
  let ext: Rect, plan: PlanDims | null = null, chains: DimChain[] = [];
  if (site) {
    ext = siteBounds(house);
    const pc = layers.has('parcel') ? house.site.parcel : undefined;
    if (pc) ext = [Math.min(ext[0], ...pc.outline.map((p) => p[0])), Math.min(ext[1], ...pc.outline.map((p) => p[1])), Math.max(ext[2], ...pc.outline.map((p) => p[0])), Math.max(ext[3], ...pc.outline.map((p) => p[1]))];
    const [px0, py0, px1, py1] = house.site.plot, fp = house.site.footprint;
    const xs = [px0, fp[0], fp[2], px1].sort((a, b) => a - b), ys = [py0, fp[1], fp[3], py1].sort((a, b) => a - b);
    if (dims) chains = [
      { key: 'site:s', kind: 'exterior', axis: 0, pts: xs, side: 's', tier: 0, offset: 0, source: [] },
      { key: 'site:overall:s', kind: 'overall', axis: 0, pts: [px0, px1], side: 's', tier: 1, offset: 0, source: [] },
      { key: 'site:w', kind: 'exterior', axis: 1, pts: ys, side: 'w', tier: 0, offset: 0, source: [] },
      { key: 'site:overall:w', kind: 'overall', axis: 1, pts: [py0, py1], side: 'w', tier: 1, offset: 0, source: [] },
    ];
  } else {
    ext = buildingBounds(floor!);
    if (dims) { plan = planDimensions(floor!); chains = plan.chains; }
  }
  const chained = plan?.chained ?? new Set<string>();
  const outside = chains.filter((c) => c.side);
  // each side: its tiers, and the furthest offset a person gave a chain there
  // the outermost automatic chain on each side, mm from the drawing (0: none there)
  const rowsAt = (scale: number): Record<Side, number> => {
    const rows = { n: 0, e: 0, s: 0, w: 0 };
    for (const c of outside) rows[c.side!] = Math.max(rows[c.side!], ROW1 + TIER * c.tier! + Math.max(0, c.offset) * 1000 / scale);
    return rows;
  };
  const saved = dims && !site ? floor!.dimensions?.linked ?? [] : [];
  const reserveAt = (scale: number): Reserve => {
    const r = { n: 4, e: 4, s: 4, w: 4 }, rows = rowsAt(scale), count = { n: 0, e: 0, s: 0, w: 0 };
    for (const sd of ['n', 'e', 's', 'w'] as Side[]) if (rows[sd]) r[sd] = Math.max(r[sd], rows[sd] + LABEL_ROOM + 1);
    for (const d of saved) {           // saved dimensions outside (#227): their own place, or a tier past the chains
      const w = linkedSide(d, ext);
      if (!w || w === 'in') continue;
      const mm = w.dist * 1000 / scale, row = rows[w.side];
      r[w.side] = Math.max(r[w.side], (row > 0 && mm < row + TIER / 2 ? row + TIER * ++count[w.side] : mm) + LABEL_ROOM + 1);
    }
    return r;
  };
  const what = site ? 'The site' : `Floor '${floor!.id}'`;
  const bare = !!opts.bare;
  if (bare && !scalesFor(units, opts.scale).includes(opts.scale as DrawingScale)) throw Error(`A bare view needs a scale: one of ${scalesFor(units, opts.scale).map((s) => '1:' + s).join(', ')}`);
  const { scale, orientation } = bare ? { scale: opts.scale!, orientation: 'landscape' as Orientation } : choose(ext, reserveAt, opts, sheet, what);
  const reserve = reserveAt(scale);
  const K = 1000 / scale;
  // a bare view is placed by its box: the door swings that open out past the walls are inside it too
  const swings = bare && !site ? swingBounds(floor!) : null;
  if (swings) {
    const past = (m: number) => m > 0 ? m * K + 2 : 0;
    reserve.w = Math.max(reserve.w, past(ext[0] - swings[0])); reserve.e = Math.max(reserve.e, past(swings[2] - ext[2]));
    reserve.s = Math.max(reserve.s, past(ext[1] - swings[1])); reserve.n = Math.max(reserve.n, past(swings[3] - ext[3]));
  }
  const a = bare ? (() => {
    const W = (ext[2] - ext[0]) * K + reserve.w + reserve.e, H = (ext[3] - ext[1]) * K + reserve.n + reserve.s;
    return { W, H, x0: 0, y0: 0, x1: W, y1: H };
  })() : area(sheet, orientation);
  const W = a.W, H = a.H;
  const style = opts.style;
  // centre the plan and its chains in the drawing area
  const bw = (ext[2] - ext[0]) * K + reserve.w + reserve.e, bh = (ext[3] - ext[1]) * K + reserve.n + reserve.s;
  const left = (a.x0 + a.x1 - bw) / 2 + reserve.w, top = (a.y0 + a.y1 - bh) / 2 + reserve.n;
  const ox = left - ext[0] * K, oy = top + ext[3] * K;
  const toSheet = (p: P): P => [ox + p[0] * K, oy - p[1] * K];
  // what is written on the sheet so far, mm: figures and chains keep clear of it
  const boxes: { what: string; box: Rect }[] = [];
  const clear = (b: Rect, lines = true) => !boxes.some(({ what, box: r }) => (lines || !what.startsWith('line ')) && r[0] < b[2] && b[0] < r[2] && r[1] < b[3] && b[1] < r[3]);
  const textBox = (at: P, s: string, size: number, rot = 0, anchor: 'middle' | 'start' = 'middle', bold = false): Rect => {
    const w = textWidth(s, size, bold), x0 = anchor === 'middle' ? -w / 2 : 0;
    // baseline at `at`; the box from the cap height to a little under the baseline
    const r: Rect = [x0, -size * .75, x0 + w, size * .22];
    if (!rot) return [at[0] + r[0], at[1] + r[1], at[0] + r[2], at[1] + r[3]];
    const c = Math.cos(rot * Math.PI / 180), sn = Math.sin(rot * Math.PI / 180);
    const ps = [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].map(([x, y]) => [at[0] + x * c - y * sn, at[1] + x * sn + y * c]);
    return [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
  };
  const S = new Sheet();
  const ts = scale <= 50 ? 1 : scale <= 100 ? .85 : .75;     // text a little smaller at smaller scales

  if (!bare) S.push(`<rect width="${W}" height="${H}" fill="#fff"/>`);
  // the plan, in house metres: each layer its own group (data-layer), rooms under furniture under walls
  let body: string, overlayLegend: { label: string; opacity: number; floor: string }[] = [];
  if (site) body = `<g data-layer="site">${sitePlanSvg(house, { house: layers.has('rooms') || layers.has('walls'), items: layers.has('furniture'), labels: false, buildingNames: false })}</g>`;
  else {
    const f = opts.phase?.view === 'demolition' ? withoutRemovedDoors(floor!, opts.phase.marks) : floor!;
    const called = { void: say('void|plan'), hatch: say('hatch|plan') };
    const part = (l: Layer, attrs = '') => layers.has(l as DrawingLayer) ? `<g data-layer="${l}"${attrs}>${planLayers(f, [l], called)}</g>` : '';
    let rooms = part('rooms');
    if (style && style.rooms !== 'plain' && layers.has('rooms')) {
      const fill = (key: string) => style.rooms === 'white' ? '#ffffff' : softFill(key);
      rooms = rooms.replace(/<path data-room-index="(\d+)" d="([^"]*)" fill="([^"]*)"([^>]*)\/>/g, (m, i, d, was, rest) =>
        was === PAPER_OUTSIDE ? m : `<path data-room-index="${i}" d="${d}" fill="${fill(f.rooms[Number(i)]?.name || f.rooms[Number(i)]?.key || i)}"${rest}/>`);
    }
    let walls = part('walls');
    if (style) walls = walls.replace(/class="plan-walls" fill="[^"]*"/, `class="plan-walls" fill="${style.walls}"`);
    let furniture = part('furniture', style && style.furniture < 1 ? ` opacity="${style.furniture}"` : '');
    if (style && style.weight !== 1) {
      const heavier = (svg: string) => svg.replace(/stroke-width="([\d.]+)"/g, (_, w) => `stroke-width="${Math.round(Number(w) * style.weight * 1e5) / 1e5}"`);
      walls = heavier(walls); furniture = heavier(furniture);
    }
    const refs = overlays(house, floor!, opts.overlay);
    overlayLegend = refs.map((r) => ({ label: r.geo.label, opacity: r.opacity, floor: floorTitle(house.floors.find((x) => x.id === r.geo.floor)!) }));
    body = rooms + refs.map((r) => overlaySvg(r.geo, r.opacity)).join('') + furniture + walls;
  }
  S.push(`<g data-plan="${site ? 'site' : esc(floor!.id)}" transform="translate(${f2(ox)} ${f2(oy)}) scale(${K})">${body}</g>`);
  if (!site && opts.phase) phaseOverlay(S, floor!, opts.phase, toSheet, say);
  if (!bare && overlayLegend.length) {
    let y = FRAME + 9 + (opts.phase ? 7 : 0);
    S.push('<g data-overlay-legend="">');
    for (const l of overlayLegend) {
      S.line([FRAME + 3, y - .8], [FRAME + 12, y - .8], .3, OVERLAY, ` stroke-dasharray="1.6 1" stroke-opacity="${l.opacity}"`);
      S.text([FRAME + 14, y], `${say(l.label)} (${l.floor}, ${Math.round(l.opacity * 100)} %)`, 2.4, { anchor: 'start', fill: THIN });
      y += 4;
    }
    S.push('</g>');
  }

  // under a sloping ceiling, a dashed line where the headroom is 1.9 m (with the rooms' areas, below)
  const headroom = !site && layers.has('areas') ? headroomOf(floor!, house) : null;
  if (headroom?.lines.length) {
    const d = headroom.lines.map((l) => 'M' + l.map((p) => toSheet(p).map(f2).join(' ')).join(' L')).join(' ');
    S.push(`<path data-headroom="" data-layer="areas" d="${d}" fill="none" stroke="${HEAD}" stroke-width=".3" stroke-dasharray="2 1.2"/>`);
    if (!bare) S.text([FRAME + 3, FRAME + 4], `- - -  ${say('headroom {h}', { h: '1.9 m' })}`, 2.2, { anchor: 'start', fill: HEAD });
  }

  // a metre grid over the plan, thin (5 m at the small scales), over what the plan covers
  if (layers.has('grid')) {
    const step = scale >= 200 ? 5 : 1, gx0 = Math.floor(ext[0] / step) * step, gx1 = Math.ceil(ext[2] / step) * step;
    const gy0 = Math.floor(ext[1] / step) * step, gy1 = Math.ceil(ext[3] / step) * step;
    S.push(`<g data-grid="${step}" data-layer="grid">`);
    for (let x = gx0; x <= gx1; x += step) S.line(toSheet([x, gy0]), toSheet([x, gy1]), .1, '#9aa5a0');
    for (let y = gy0; y <= gy1; y += step) S.line(toSheet([gx0, y]), toSheet([gx1, y]), .1, '#9aa5a0');
    S.push('</g>');
  }
  // opening widths, along each opening on the inside (or away from a door's swing)
  if (!site && layers.has('openings')) {
    const f = floor!, lines = wallLinesFromWalls(f.walls), ops = planOpenings(f.walls, lines);
    const size = 1.9 * ts;
    S.push('<g data-layer="openings">');
    for (const op of ops) {
      const l = lines.find((x) => x.src === op.wall)!;
      if (chained.has(op.wall)) continue;          // the outer chains give these
      const cw = f.walls[l.index];
      if (cw?.arc) {                               // a curved wall (#476): its width along the arc, beside its middle on the room's side
        const o = cw.ops[op.index], u = (o.a + o.b) / 2, h = cw.thickness! / 2 + 1.2 / K + size * .4 / K;
        const side = inRoom(f, arcPoint(cw.arc, u, cw.thickness! / 2 + .3)) ? 1 : -1;
        const fr = arcFrame(cw.arc, u, side * h), at = toSheet(fr.p);
        let rot = -Math.atan2(fr.t[1], fr.t[0]) * 180 / Math.PI;
        if (rot <= -90) rot += 180; if (rot > 90) rot -= 180;
        boxes.push({ what: `opening ${op.wall}:${op.index}`, box: textBox(at, lengthText(o.b - o.a, units), size, rot) });
        S.text(at, lengthText(o.b - o.a, units), size, { fill: OPEN, rot, halo: true, data: `data-opening="${esc(op.wall)}:${op.index}"` });
        continue;
      }
      const pa = alongWall(l, op.a), pb = alongWall(l, op.b), mid = alongWall(l, (op.a + op.b) / 2);
      const L = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]) || 1;
      const n: P = [-(l.to[1] - l.from[1]) / L, (l.to[0] - l.from[0]) / L];   // the wall's left
      let side = 1;
      const swing = op.type === 'door' ? doorSwing(f.doors, pa, pb) : undefined;
      if (swing) side = swing[0] * n[0] + swing[1] * n[1] > 0 ? -1 : 1;
      else {
        const probe = (s: number): P => [mid[0] + n[0] * s * (l.thickness / 2 + .3), mid[1] + n[1] * s * (l.thickness / 2 + .3)];
        side = inRoom(f, probe(1)) ? 1 : inRoom(f, probe(-1)) ? -1 : 1;
      }
      const off = l.thickness / 2 + (1.2 + (side * (n[1] >= 0 ? 1 : -1) < 0 ? size * .75 : 0)) / K;
      const at = toSheet([mid[0] + n[0] * side * off, mid[1] + n[1] * side * off]);
      let rot = -Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]) * 180 / Math.PI;
      if (rot <= -90) rot += 180; if (rot > 90) rot -= 180;
      boxes.push({ what: `opening ${op.wall}:${op.index}`, box: textBox(at, lengthText(op.b - op.a, units), size, rot) });
      S.text(at, lengthText(op.b - op.a, units), size, { fill: OPEN, rot, halo: true, data: `data-opening="${esc(op.wall)}:${op.index}"` });
    }
    S.push('</g>');
  }

  // the radius of each curved wall, to its centre line, beside a stretch of it without openings (#542)
  if (!site && dims && layers.has('openings')) {
    const f = floor!, size = 1.9 * ts, done = new Set<string>();
    S.push('<g data-layer="openings">');
    for (const w of f.walls) {
      if (!w.arc) continue;
      const { arc } = w, circle = [...arc.centre, arc.radius].map((v) => v.toFixed(2)).join();
      if (done.has(circle)) continue;              // the parts of one round wall say it once
      const text = `R ${lengthText(arc.radius, units)}`, cuts = [0, ...w.ops.flatMap((o) => [o.a, o.b]).sort((p, q) => p - q), arc.length];
      const free = cuts.flatMap((c, i) => i % 2 ? [] : [[c, cuts[i + 1]]]).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0])).map(([p, q]) => (p + q) / 2);
      const off = w.thickness! / 2 + (1.2 + size * .4) / K, out = inRoom(f, arcPoint(arc, free[0], off + .3)) ? -1 : 1;
      for (const [u, side] of [out, -out].flatMap((sd) => free.map((m) => [m, sd]))) {
        const fr = arcFrame(arc, u, side * off), at = toSheet(fr.p);
        let rot = -Math.atan2(fr.t[1], fr.t[0]) * 180 / Math.PI;
        if (rot <= -90) rot += 180; if (rot > 90) rot -= 180;
        const box = textBox(at, text, size, rot);
        if (!clear(box)) continue;
        boxes.push({ what: `radius ${w.src}`, box });
        S.text(at, text, size, { rot, halo: true, data: `data-radius="${esc(w.src)}"` });
        done.add(circle);
        break;
      }
    }
    S.push('</g>');
  }

  // door and window codes, on the openings, as in the measurement list
  if (!site && layers.has('codes')) {
    const f = floor!, lines = wallLinesFromWalls(f.walls), ops = planOpenings(f.walls, lines);
    const codes = openingCodes(f, floorLetters(house).get(f.id)!, ops, say), size = 1.7 * ts;
    S.push('<g data-layer="codes">');
    for (const op of ops) {
      const code = codes.get(`${op.wall}:${op.index}`);
      if (!code) continue;
      const l = lines.find((x) => x.src === op.wall)!, cw = f.walls[l.index], o = cw?.ops[op.index];
      const fr = cw?.arc && o ? arcFrame(cw.arc, (o.a + o.b) / 2) : null;   // a curved wall: on the arc (#476)
      const mid = fr ? fr.p as P : alongWall(l, (op.a + op.b) / 2), at = toSheet(mid);
      let rot = fr ? -Math.atan2(fr.t[1], fr.t[0]) * 180 / Math.PI : -Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]) * 180 / Math.PI;
      if (rot <= -90) rot += 180; if (rot > 90) rot -= 180;
      boxes.push({ what: `code ${code}`, box: textBox([at[0], at[1] + size * .35], code, size, rot, 'middle', true) });
      S.text([at[0], at[1] + size * .35], code, size, { weight: 700, fill: OPEN, rot, halo: true, data: `data-code="${code}"` });
    }
    S.push('</g>');
  }

  // the detached buildings of the site plan: their names, sizes and distances to the property line (#721)
  const houseSize = 3 * ts, houseAt = site ? toSheet([(house.site.footprint[0] + house.site.footprint[2]) / 2, (house.site.footprint[1] + house.site.footprint[3]) / 2]) : null;
  const lots = site && (layers.has('rooms') || layers.has('walls')) ? siteLayout(house, { toSheet, size: Math.max(2.2, 2.4 * ts), wide: textWidth, length: (m) => lengthText(m, units),
    taken: layers.has('labels') ? [textBox(houseAt!, house.name || say('House'), houseSize, 0, 'middle', true)] : [], dims, names: layers.has('labels') }) : null;

  // room names and areas (floors), feature and thing names (site)
  if (layers.has('labels') || layers.has('areas') || layers.has('sizes')) {
    if (!site) {
      const names = layers.has('labels'), areas = layers.has('areas'), sizes = layers.has('sizes');
      // each in its layer's group; the white plates go with the first group drawn
      const plates: string[] = [], groups: Record<'labels' | 'areas' | 'sizes', string[]> = { labels: [], areas: [], sizes: [] };
      const into = (g: string[]) => (t: () => void) => { const n = S.parts.length; t(); g.push(...S.parts.splice(n)); };
      for (const room of floor!.rooms) {
        const g = roomGeometry(room), at = toSheet(g.label as P);
        const name = room.name || room.key, roomW = (g.bounds[2] - g.bounds[0]) * K - 2, inside = roomInside(floor!, room), areaText = areaLabel(inside.net, units);
        const bw = inside.bounds[2] - inside.bounds[0], bh = inside.bounds[3] - inside.bounds[1];
        const sizeText = sizes && Math.abs(bw * bh - inside.area) < 0.005 * Math.max(1, inside.area) ? `${lengthText(bw, units)} × ${lengthText(bh, units)}` : '';
        let size = 3 * ts;
        while (size > 1.6 && textWidth(name, size, true) > roomW) size -= .1;
        const usable = headroom?.areas.get(room.key), usableText = usable === undefined ? '' : `≥ ${units === 'ft-in' ? feetInchesPlain(1.9, 16, true) : '1.9 m'}: ${areaLabel(usable, units)}`;
        const plate = Math.max(names ? textWidth(name, size, true) : 0, areas ? textWidth(areaText, size * .8) : 0, textWidth(usableText, size * .7), textWidth(sizeText, size * .7)) + 2;
        const top = names ? at[1] - size * 1.05 : at[1] - size * .5, h = (names && areas ? size * 2.35 : names ? size * 1.4 : size * 1.1) + (sizeText ? size * .9 : 0) + (usableText ? size * .9 : 0);
        plates.push(`<rect x="${f2(at[0] - plate / 2)}" y="${f2(top)}" width="${f2(plate)}" height="${f2(h)}" rx=".6" fill="#fff" fill-opacity=".85"/>`);
        boxes.push({ what: `room ${room.key}`, box: [at[0] - plate / 2, top, at[0] + plate / 2, top + h] });
        if (names) into(groups.labels)(() => S.text([at[0], at[1] - size * .1], name, size, { weight: 700, halo: true, data: `data-room="${esc(room.key)}"` }));
        if (areas) into(groups.areas)(() => S.text([at[0], at[1] + (names ? size * 1.05 : size * .3)], areaText, size * .8, { halo: true, data: `data-area="${esc(room.key)}"` }));
        const sizeY = at[1] + (names ? size * 1.95 : size * 1.2);
        if (sizeText) into(groups.sizes)(() => S.text([at[0], sizeY], sizeText, size * .7, { halo: true, data: `data-size="${esc(room.key)}"` }));
        if (usableText) into(groups.areas)(() => S.text([at[0], sizeY + (sizeText ? size * .9 : 0)], usableText, size * .7, { halo: true, data: `data-headroom-area="${esc(room.key)}"` }));
      }
      let first = true;
      for (const l of ['labels', 'areas', 'sizes'] as const) {
        if (!layers.has(l)) continue;
        S.push(`<g data-layer="${l}">${first ? plates.join('') : ''}${groups[l].join('')}</g>`);
        first = false;
      }
    } else if (layers.has('labels')) {
      // names that fit: the house first, then the larger features and things; a name that would
      // overlap one already placed is left out (small garden furniture would only crowd the sheet)
      const size = Math.max(1.8, 2.2 * ts), placed: Rect[] = [];
      const put = (at: P, name: string, sz: number, weight?: number) => {
        const w = textWidth(name, sz, !!weight) + 1, box: Rect = [at[0] - w / 2, at[1] - sz, at[0] + w / 2, at[1] + sz * .35];
        if (placed.some((r) => r[0] < box[2] && box[0] < r[2] && r[1] < box[3] && box[1] < r[3])) return;
        placed.push(box);
        boxes.push({ what: `label ${name}`, box });
        S.text(at, name, sz, { weight, halo: true, fill: weight ? INK : '#2f4a3c' });
      };
      put(houseAt!, house.name || say('House'), houseSize, 700);
      for (const l of lots?.labels ?? []) placed.push(l.box);
      const areaOf = (q: P[] | null | undefined) => q && q.length > 2 ? Math.abs(q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]; return s + p[0] * r[1] - r[0] * p[1]; }, 0)) / 2 : 0;
      const names: { at: P; name: string; big: number }[] = [];
      for (const ft of house.site.features ?? []) {
        if (ft.type === 'kerb' || ft.type === 'edging' || !ft.name) continue;
        const b = featureBox(ft);
        names.push({ at: labelPoint(ft) as P, name: ft.name, big: (b[2] - b[0]) * (b[3] - b[1]) });
      }
      for (const r of house.site.ramps ?? []) {
        const [a, b] = [r.points[0]!, r.points[r.points.length - 1]!];
        names.push({ at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], name: `${r.name} ${rampSlope(r)} %`, big: Infinity });
      }
      for (const it of house.site.outdoor) {
        const q = itemFootprint(it) as P[] | null, at = it.at ?? (q ? [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2] : null);
        const r = Number(it.r ?? (it.type === 'tree' ? 1.5 : it.type === 'bush' ? .5 : 0)), big = r ? Math.PI * r * r : areaOf(q);
        if (at && it.name && big >= 2) names.push({ at: [Number(at[0]), Number(at[1])], name: String(it.name), big });
      }
      S.push('<g data-layer="labels">');
      for (const x of names.sort((p, q) => (q.big > p.big ? 1 : q.big < p.big ? -1 : 0))) put(toSheet(x.at), x.name, size);
      for (const l of lots?.lines ?? []) if (l.kind === 'leader') S.line(l.from, l.to, .15, INK, ' data-leader=""');
      for (const l of lots?.labels ?? []) if (l.kind === 'name') { boxes.push({ what: `label ${l.text}`, box: l.box }); S.text(l.at, l.text, l.size, { weight: 700, halo: true, data: `data-building-name="${esc(l.building)}"` }); }
      S.push('</g>');
    }
  }

  // the electrical plan's symbols over the plan; its legend goes in the bottom band, after the scale bar
  const elecLayer = elec ? electricalLayer(house, floor!, toSheet, ts, words) : null;
  if (elecLayer) S.push(`<g data-layer="electrical">${elecLayer.plan}</g>`);
  // the audio plan (#325): speakers, listening positions, paths and the stereo angle; estimates, off unless asked for
  if (layers.has('parcel')) { const pl = parcelLayer(house, toSheet, ts, (m) => lengthText(m, units), say); if (pl) S.push(`<g data-layer="parcel">${pl}</g>`); }
  if (!site && layers.has('audio')) { const a = audioLayer(floor!, toSheet, ts, { role: (r) => say(r) }); if (a) S.push(`<g data-layer="audio">${a}</g>`); }

  // the dimension chains: outside ones in their tiers, then the rooms' inside, clear of the labels
  const dimSize = 2.1 * ts;
  if (dims) S.push('<g data-layer="dims">');
  const tick = (p: P) => S.line([p[0] - .9, p[1] + .9], [p[0] + .9, p[1] - .9], .35, DIM);      // a 45° tick
  const attrs = (c: DimChain) => `data-dim="${c.kind === 'openings' || c.kind === 'exterior' ? 'chain' : c.kind}" data-key="${esc(c.key)}"${c.tier !== undefined ? ` data-tier="${c.tier}"` : ''}`;
  /** The figures of a chain whose line runs from P2(pts[0]) to P2(pts[last]); `nearSide` is the side of
   *  the line its figures go first (-1 above / left). Each one where it is clear of what is there. */
  const figures = (c: DimChain, P2: (t: number) => P, horiz: boolean, nearSide: 1 | -1) => {
    for (let i = 0; i + 1 < c.pts.length; i++) {
      const len = c.pts[i + 1] - c.pts[i], p = P2(c.pts[i]), q = P2(c.pts[i + 1]);
      const room = Math.abs(horiz ? q[0] - p[0] : q[1] - p[1]), label = lengthText(len, units);
      const m: P = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], w = textWidth(label, dimSize) + 1;
      const weight = c.kind === 'overall' ? 700 : undefined;
      // above the line where the piece has room for it, else beside; then pushed along, past a neighbour
      const fits = w <= room;
      const acrossOf = (sd: number) => sd < 0 ? -.8 : dimSize + .7;
      const tries: [number, number][] = [];
      for (const sd of fits ? [nearSide, -nearSide] : [-nearSide, nearSide]) tries.push([sd, 0]);
      for (const k of [1, -1, 2, -2]) for (const sd of [-nearSide, nearSide]) tries.push([sd, k * (Math.max(w, room) / 2 + w / 2 + .3)]);
      let pick: { at: P; box: Rect } | null = null;
      for (const [sd, along] of tries) {
        const across = acrossOf(sd);
        const at: P = horiz ? [m[0] + along, m[1] + across] : [m[0] + across, m[1] - along];
        const box = textBox(at, label, dimSize, horiz ? 0 : -90, 'middle', !!weight);
        if (clear(box)) { pick = { at, box }; break; }
        pick ??= { at, box };
      }
      boxes.push({ what: `dim ${c.key}`, box: pick!.box });
      S.text(pick!.at, label, dimSize, { weight, rot: horiz ? undefined : -90, data: `data-len="${Math.round(len * 1000)}"` });
    }
  };
  // the detached buildings' own sizes and distances, over the drawing
  for (const l of lots?.lines ?? []) if (l.kind !== 'leader') {
    const t = Math.atan2(l.to[1] - l.from[1], l.to[0] - l.from[0]) + Math.PI / 4, d: P = [Math.cos(t) * 1.1, Math.sin(t) * 1.1];
    S.line(l.from, l.to, .18, DIM, ` data-site-dim="${l.kind}" data-building="${esc(l.building)}"${l.kind === 'size' ? '' : ' stroke-dasharray="1.2 .7"'}`);
    for (const p of [l.from, l.to]) S.line([p[0] - d[0], p[1] - d[1]], [p[0] + d[0], p[1] + d[1]], .3, DIM);
  }
  for (const l of lots?.labels ?? []) if (l.kind !== 'name') {
    boxes.push({ what: `site ${l.kind} ${l.building}`, box: l.box });
    S.text(l.at, l.text, l.size, { halo: true, rot: l.rot, data: `data-len="${Math.round(l.length! * 1000)}"` });
  }
  for (const c of outside.sort((p, q) => p.tier! - q.tier!)) {
    const side = c.side!, horiz = side === 's' || side === 'n';
    const edge = side === 's' ? toSheet([0, ext[1]])[1] : side === 'n' ? toSheet([0, ext[3]])[1] : side === 'w' ? toSheet([ext[0], 0])[0] : toSheet([ext[2], 0])[0];
    const out = side === 's' || side === 'e' ? 1 : -1;
    const row = ROW1 + TIER * c.tier! + c.offset * K;
    const off = edge + out * row;
    const P2 = (t: number): P => horiz ? [toSheet([t, 0])[0], off] : [off, toSheet([0, t])[1]];
    S.push(`<g ${attrs(c)} data-side="${side}">`);
    S.line(P2(c.pts[0]), P2(c.pts[c.pts.length - 1]), .18, DIM);
    const e0 = edge + out * (c.tier === 0 ? 2 : ROW1 + TIER * (c.tier! - 1) + 1.5), e1 = off + out * 1.5;
    for (const t of c.pts) {
      const p = P2(t);
      S.line(horiz ? [p[0], e0] : [e0, p[1]], horiz ? [p[0], e1] : [e1, p[1]], .13, THIN);
      tick(p);
    }
    figures(c, P2, horiz, -1);
    S.push('</g>');
  }
  const dropped: string[] = [];
  for (const c of chains.filter((x) => !x.side)) {
    const horiz = c.axis === 0, len = (c.pts[c.pts.length - 1] - c.pts[0]) * K;
    const label = lengthText(c.pts[c.pts.length - 1] - c.pts[0], units);
    if (c.kind === 'room' && textWidth(label, dimSize) + 2 > len) { dropped.push(c.key); continue; }   // too small a room on this sheet
    // where across the room: the chain's own place, else the first that is clear of the labels
    const lo = c.range?.[0] ?? c.at!, hi = c.range?.[1] ?? c.at!;
    const cands = c.fixed || !c.range ? [c.at! + c.offset]
      : [.25, .75, .15, .85, .4, .6, .1, .9].map((k) => horiz ? hi - (hi - lo) * k : lo + (hi - lo) * k);
    let done = false;
    for (const at of cands) {
      const P2 = (t: number): P => toSheet(horiz ? [t, at] : [at, t]);
      const a0 = P2(c.pts[0]), a1 = P2(c.pts[c.pts.length - 1]);
      const lineBox: Rect = [Math.min(a0[0], a1[0]) - .9, Math.min(a0[1], a1[1]) - .9, Math.max(a0[0], a1[0]) + .9, Math.max(a0[1], a1[1]) + .9];
      const mids = c.pts.slice(1).map((t, i) => P2((t + c.pts[i]) / 2));
      const labelBoxes = c.pts.slice(1).map((t, i) => {
        const fig = lengthText(t - c.pts[i], units), m = mids[i];
        return textBox(horiz ? [m[0], m[1] - .8] : [m[0] - .8, m[1]], fig, dimSize, horiz ? 0 : -90);
      });
      if (!c.fixed && (!clear(lineBox, false) || !labelBoxes.every((b) => clear(b)))) continue;
      S.push(`<g ${attrs(c)}>`);
      S.line(a0, a1, .15, DIM);
      for (const t of c.pts) tick(P2(t));
      c.pts.slice(1).forEach((t, i) => {
        const m = mids[i], fig = lengthText(t - c.pts[i], units);
        boxes.push({ what: `dim ${c.key}`, box: labelBoxes[i] });
        S.text(horiz ? [m[0], m[1] - .8] : [m[0] - .8, m[1]], fig, dimSize, { rot: horiz ? undefined : -90, halo: true, data: `data-len="${Math.round((t - c.pts[i]) * 1000)}"` });
      });
      boxes.push({ what: `line ${c.key}`, box: lineBox });
      S.push('</g>');
      done = true;
      break;
    }
    if (!done) dropped.push(c.key);
  }
  if (saved.length) linkedDims(S, saved, toSheet, dimSize, units, boxes, textBox, ext, rowsAt(scale), K);   // saved ones (#227)
  if (dims) S.push('</g>');

  // the frame and the title block
  if (!bare) {
    S.push(`<rect x="${FRAME}" y="${FRAME}" width="${W - 2 * FRAME}" height="${H - 2 * FRAME}" fill="none" stroke="${INK}" stroke-width=".5"/>`);
    const tx = W - FRAME - TB[0], ty = H - FRAME - TB[1];
    S.push(`<g data-title-block="">`);
    S.push(`<rect x="${tx}" y="${ty}" width="${TB[0]}" height="${TB[1]}" fill="#fff" stroke="${INK}" stroke-width=".35"/>`);
    S.line([tx, ty + 11], [tx + TB[0], ty + 11], .2);
    S.line([tx, ty + 20.5], [tx + TB[0], ty + 20.5], .2);
    S.line([tx + 58, ty + 11], [tx + 58, ty + TB[1]], .2);
    let tsz = 4.6;
    while (tsz > 2.6 && textWidth(title, tsz, true) > TB[0] - 6) tsz -= .2;
    S.text([tx + 3, ty + 7.4], title, tsz, { weight: 700, anchor: 'start', data: 'data-tb="title"' });
    S.text([tx + 3, ty + 17], floorName, 3.4, { weight: 600, anchor: 'start', data: 'data-tb="floor"' });
    S.text([tx + 61, ty + 17], say('Scale {n}', { n: scaleLabel(scale) }), 3.2, { weight: 600, anchor: 'start', data: 'data-tb="scale"' });
    const phaseNote = opts.phase ? say(opts.phase.view === 'demolition' ? 'Demolition plan' : 'Proposed plan') : '';
    const date = dateText(opts.date), check = checkLine(opts, words.lang), place = checkPlace(date, check);
    const extra = [phaseNote, opts.levels && floor ? say('Level {z} · height {h}', { z: (floor.z >= 0 ? '+' : '') + (units === 'ft-in' ? feetInchesPlain(floor.z, 16, true) : `${floor.z.toFixed(2)} m`), h: units === 'ft-in' ? feetInchesPlain(floor.height, 16, true) : `${floor.height.toFixed(2)} m` }) : '', opts.note ?? '', place.fits ? '' : check].filter(Boolean).join(' · ');       // a long date of one's own: with the rest
    const dy = extra ? ty + 24.4 : ty + 26.5;
    S.text([tx + 3, dy], date, 2.6, { anchor: 'start', data: 'data-tb="date"' });
    if (check && place.fits) S.text([tx + 56, dy], check, place.size, { anchor: 'end', fill: THIN, data: 'data-tb="check"' });
    if (extra) {
      let nsz = 2.2;
      while (nsz > 1.3 && textWidth(extra, nsz) > 55) nsz -= .1;
      S.text([tx + 3, ty + 28.4], extra, nsz, { anchor: 'start', fill: THIN, data: 'data-tb="note"' });
    }
    S.text([tx + 61, ty + 25], `${sheet} ${say(orientation)}`, 2.4, { anchor: 'start', data: 'data-tb="sheet"' });
    S.text([tx + 61, ty + 28.3], say('Dimensions in {units}', { units: say(unitsText(units)) }), 2.2, { anchor: 'start', fill: THIN });
    S.text([tx + TB[0] - 2, ty + 3.6], 'home-studio', 1.8, { anchor: 'end', fill: THIN });
    S.push('</g>');

    // north arrow and scale bar, in the bottom band left of the title block
    const by = H - FRAME - STRIP / 2;
    const nx = FRAME + 9;
    if (layers.has('north')) {
      S.push('<g data-layer="north">');
      // true north on the sheet: up is the plan's +y, which points site.geo's bearing east of north (#406)
      const north = Math.round(((house.site.geo?.north ?? 0) - (floor?.frame?.rot ?? 0)) * 100) / 100, a = -north * Math.PI / 180;
      const turn = north ? ` transform="rotate(${f2(-north)} ${nx} ${by + 1})"` : '';
      S.push(`<g data-north=""${turn}><circle cx="${nx}" cy="${by + 1}" r="5.5" fill="none" stroke="${INK}" stroke-width=".25"/>` +
      `<path d="M${nx} ${by - 5.5} L${nx + 2.6} ${by + 4} L${nx} ${by + 2.4} L${nx - 2.6} ${by + 4} Z" fill="${INK}"/></g>`);
      // the letter stays upright, past the arrow's tip
      S.text(north ? [nx + 8.2 * Math.sin(a), by + 2 - 8.2 * Math.cos(a)] : [nx, by - 7.2], 'N', 3, { weight: 700 });
      S.push('</g>');
    }
    const bar = scaleBarSpec(scale, units);
    if (layers.has('scalebar')) {
      const { unit, n, seg, suffix } = bar;
      const sx = FRAME + 22, sy = by - .8;
      S.push(`<g data-layer="scalebar"><g data-scalebar="${unit}" data-scalebar-mm="${f2(seg)}">`);
      for (let i = 0; i < n; i++) S.push(`<rect x="${f2(sx + i * seg)}" y="${sy}" width="${f2(seg)}" height="1.6" fill="${i % 2 ? '#fff' : INK}" stroke="${INK}" stroke-width=".2"/>`);
      S.push('</g>');
      for (let i = 0; i <= n; i++) S.text([sx + i * seg, sy - 1.3], String(i * unit), 2.2);
      S.text([sx + n * seg + 2, sy + 1.5], suffix, 2.4, { anchor: 'start' });
      S.text([sx, sy + 6], scaleLabel(scale), 2.4, { anchor: 'start', weight: 600 });
      S.push('</g>');
    }

    if (elecLayer) {
      const lx = FRAME + 22 + bar.n * bar.seg + 12;
      S.push(elecLayer.legend(lx, H - FRAME - STRIP, tx - 3 - lx, STRIP));
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="sans-serif" ` +
    `data-scale="${scale}" data-sheet="${sheet}" data-orientation="${orientation}"${opts.preset ? ` data-preset="${esc(opts.preset)}"` : ''}${bare ? ' data-bare=""' : ''}>\n` +
    `<title>${esc(`${title} · ${floorName} · 1:${scale}`)}</title>\n${S.parts.join('\n')}\n</svg>\n`;
  const fileName = [slug(title) || 'house', slug(site ? 'site' : floor!.id) || 'floor', ...(elec ? ['electrical'] : []), '1', String(scale), sheet.toLowerCase()].join('-');
  return { svg, width: W, height: H, sheet, orientation, scale, floor: site ? 'site' : floor!.id, floorName, title, fileName, toSheet, boxes, ...(plan ? { dims: plan, dimsDropped: dropped } : {}) };
}
