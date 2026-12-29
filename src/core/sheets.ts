// Drawing sheets (B7, #230): `sheets:` in the house file. Each sheet is a paper size with a number, a title
// and views placed on it at a fixed scale: a floor plan (in a #228 preset), a section cut, a wall face or a whole
// side of a building (#874).
// src/export/sheets.ts composes them; a view that does not fit at its scale is flagged, never rescaled.

export type SheetPaper = 'A4' | 'A3' | 'A2' | 'A1';
/** A side of a building by the way it looks. The four are enough for any building; the ones between name a turned one exactly. */
export const FACADE_SIDES = ['north', 'east', 'south', 'west', 'northeast', 'southeast', 'southwest', 'northwest'] as const;
export type FacadeSide = typeof FACADE_SIDES[number];
export type SheetScale = 50 | 100 | 200 | 500 | 24 | 48 | 96 | 192;
export interface SheetViewSpec {
  view: 'plan' | 'section' | 'elevation' | 'facade';
  floor?: string;          // plan: a floor id or 'site' (default the first floor); elevation: the wall's floor
  section?: string;        // section: a cut's id in sections:
  wall?: string;           // elevation: a wall id or place
  face?: 'inner' | 'outer' | 'left' | 'right';
  side?: FacadeSide;       // facade: the side of the building (#874)
  building?: string;       // facade: a detached building's name (default the house itself)
  loose?: boolean;         // facade: garden furniture and other loose things outside too (#907)
  preset?: string;         // plan: a drawing preset (default drawing)
  layers?: string;         // plan: `+dims,-furniture` on top of the preset
  overlay?: string;        // plan: another level as a faint reference, `above:0.3,below:0.2` (#226)
  scale: SheetScale;
  at?: [number, number];   // the view's top-left corner, mm from the sheet's top-left; default: next free place
  title?: string;          // under the view; default the floor's, section's or face's name
  src: string;             // "sheets[0].views[1]"
}
export interface SheetSpec {
  id: string;
  number: string;
  title?: string;
  size: SheetPaper;
  orientation: 'landscape' | 'portrait';
  views: SheetViewSpec[];
  src: string;
}

const PAPERS: SheetPaper[] = ['A4', 'A3', 'A2', 'A1'];
const SCALES: SheetScale[] = [50, 100, 200, 500, 24, 48, 96, 192];   // the last four: 1/2", 1/4", 1/8", 1/16" to the foot (#496)
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, at: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`${at} must be text`);
  return String(v);
};

/** 50, '1:50' or '50' -> 50. */
export function scaleOf(v: unknown, at: string): SheetScale {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim().replace(/^1\s*:\s*/, '')) : NaN;
  if (!SCALES.includes(n as SheetScale)) throw new Error(`${at} is one of ${SCALES.map((s) => '1:' + s).join(', ')}`);
  return n as SheetScale;
}

function viewOf(v: unknown, at: string): SheetViewSpec {
  if (!isObj(v)) throw new Error(`${at} must be a mapping {view, scale, at, ...}`);
  const view = v.view;
  if (view !== 'plan' && view !== 'section' && view !== 'elevation' && view !== 'facade') throw new Error(`${at}.view is plan, section, elevation or facade`);
  const out: SheetViewSpec = { view, scale: scaleOf(v.scale, `${at}.scale`), src: at };
  if (v.at !== undefined) {
    if (!Array.isArray(v.at) || v.at.length !== 2 || !v.at.every((n: unknown) => typeof n === 'number' && Number.isFinite(n))) throw new Error(`${at}.at must be [x, y] in mm from the sheet's top-left`);
    out.at = [v.at[0], v.at[1]];
  }
  for (const k of ['floor', 'section', 'wall', 'preset', 'layers', 'overlay', 'title', 'building'] as const) { const s = str(v[k], `${at}.${k}`); if (s !== undefined) out[k] = s; }
  if (v.face !== undefined) {
    if (!['inner', 'outer', 'left', 'right'].includes(v.face)) throw new Error(`${at}.face is inner, outer, left or right`);
    out.face = v.face;
  }
  if (v.side !== undefined) {
    if (!FACADE_SIDES.includes(v.side)) throw new Error(`${at}.side is ${FACADE_SIDES.join(', ')}`);
    out.side = v.side;
  }
  if (v.loose !== undefined) {
    if (typeof v.loose !== 'boolean') throw new Error(`${at}.loose is true or false`);
    out.loose = v.loose;
  }
  if (view === 'facade' && !out.side) throw new Error(`${at}: a facade view names its side (side: north)`);
  if (view === 'section' && !out.section) throw new Error(`${at}: a section view names its cut (section: <id>)`);
  if (view === 'elevation' && !out.wall) throw new Error(`${at}: an elevation view names its wall (wall: <id>)`);
  return out;
}

function sheetOf(v: unknown, at: string, i: number): SheetSpec {
  if (!isObj(v)) throw new Error(`${at} must be a mapping {number, title, size, views}`);
  const number = str(v.number, `${at}.number`) ?? String(i + 1);
  const id = str(v.id, `${at}.id`) ?? number;
  const size = String(v.size ?? 'A3').toUpperCase() as SheetPaper;
  if (!PAPERS.includes(size)) throw new Error(`${at}.size is ${PAPERS.join(', ')}`);
  const orientation = v.orientation ?? 'landscape';
  if (orientation !== 'landscape' && orientation !== 'portrait') throw new Error(`${at}.orientation is landscape or portrait`);
  if (!Array.isArray(v.views)) throw new Error(`${at}.views must be a list`);
  const title = str(v.title, `${at}.title`);
  return { id, number, ...(title !== undefined ? { title } : {}), size, orientation, views: v.views.map((x, j) => viewOf(x, `${at}.views[${j}]`)), src: at };
}

export function sheetsOf(raw: unknown): SheetSpec[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('sheets must be a list');
  const out = raw.map((v, i) => sheetOf(v, `sheets[${i}]`, i)), seen = new Set<string>();
  for (const s of out) { if (seen.has(s.id)) throw new Error(`sheets: id '${s.id}' is used twice`); seen.add(s.id); }
  return out;
}
