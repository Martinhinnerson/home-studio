// House templates (N5, #308): a new user starts from a villa, a two-storey house, a 1½-storey house (#891), a house on a hillside, an
// apartment, a cottage, a small one-room cottage, a house with a garage or an empty plot, sized by a few parameters, instead of from nothing.
// `templates()` lists them with their parameters (defaults and ranges, for a form or the CLI); `makeHouse(id, params)`
// writes a commented house file: outer walls with windows, rooms laid out round a corridor with a door each, a U stair
// in the hall when there is more than one storey, a roof, a plot with a path, a terrace and a few trees.
//
// Pure and node-free (the editor's New house dialog can use it too). Every id follows from the layout, never random,
// so the same parameters give the same file. No Home Assistant bindings, no personal data: a template is made up.

import { flowString } from './document.ts';
import { migrateRoofLevel } from '../migrate/roof-level.ts';
import { SMALL_COTTAGE, SMALL_WALL, smallCottageLayout } from './template-small-cottage.ts';
import { HALF_STOREY, halfStoreyLayout } from './template-half-storey.ts';

export interface TemplateParam {
  name: string;
  label: string;
  type: 'number' | 'integer' | 'choice';
  /** 'm' metres, 'deg' degrees */
  unit?: 'm' | 'deg';
  default: number | string;
  min?: number;
  max?: number;
  /** a length measured outside the outer walls (else wall centre lines) */
  outside?: boolean;
  /** a sensible step for a form's spinner */
  step?: number;
  choices?: string[];
  help: string;
}

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  params: TemplateParam[];
}

export type TemplateValues = Record<string, number | string>;

export interface MadeHouse {
  /** the house file */
  text: string;
  /** the parameters used, defaults filled in (and the depth, if it had to grow) */
  params: TemplateValues;
  /** what was changed to make the parameters fit ("2 bedrooms fit, not 5") */
  notes: string[];
}

export class TemplateError extends Error {}

/** Gives a name a template writes into the house (floors, rooms, doors, things, materials) in the reader's language.
 *  The English text is the key, with {placeholders} and, for a second meaning, a `|context`; the editor passes its
 *  own, everyone else gets `english`. Ids, keys, comments and geometry never go through it. */
export type Say = (english: string, vars?: Record<string, string | number>) => string;
export const english: Say = (s, vars) => s.replace(/\|[a-z ]+$/, '').replace(/\{(\w+)\}/g, (m, k) => String(vars?.[k] ?? m));

type Roof = 'gable' | 'hip' | 'shed' | 'flat' | 'gambrel' | 'half-hip';
const ROOFS: Roof[] = ['gable', 'hip', 'shed', 'flat', 'gambrel', 'half-hip'];

/** How a template looks: façades, roof, frames. Library material ids, or ones declared in `materials`. */
interface Style {
  look: string;
  facade: string;
  upper?: string;
  roof: string;
  materials: Record<string, Record<string, unknown>>;
  /** white corner boards on its façade (#885), as wide as given (metres) */
  corners?: number;
}

interface Def {
  id: string;
  name: string;
  description: string;
  kind: 'house' | 'apartment' | 'empty';
  defaults: { width?: number; depth?: number; storeys?: number; storey_height: number; roof?: Roof; pitch?: number; bedrooms?: number;
    plot_width?: number; plot_depth?: number; slope?: number; cars?: number; knee?: number };
  style: Style;
  hillside?: boolean;
  garage?: boolean;
  /** one room and a bathroom (template-small-cottage.ts): its own sizes, one storey, a gable roof, no bedrooms */
  small?: boolean;
  /** a room floor under a gable roof with knee walls (template-half-storey.ts): its own layout and sizes */
  halfStorey?: boolean;
}

const FRAME_DARK = { frame: { color: '#2b2e31', name: 'Window frame', rough: 0.5 } };

const DEFS: Def[] = [
  { id: 'villa', name: 'Villa', kind: 'house', description: 'A one-storey villa: living room and kitchen to the south, bedrooms off a corridor, a hip roof.',
    defaults: { width: 14, depth: 9, storeys: 1, storey_height: 2.5, roof: 'hip', pitch: 22, bedrooms: 3, plot_width: 32, plot_depth: 30 },
    style: { look: 'white render, black frames and a black standing-seam roof', facade: 'render', roof: 'roof_seam', materials: { ...FRAME_DARK } } },
  { id: 'two-storey', name: 'Two-storey house', kind: 'house', description: 'Living room, kitchen and a shower room downstairs, bedrooms and a bathroom upstairs, a U stair in the hall.',
    defaults: { width: 10, depth: 8, storeys: 2, storey_height: 2.5, roof: 'gable', pitch: 35, bedrooms: 3, plot_width: 28, plot_depth: 30 },
    style: { look: 'white render below, black boards above, black frames and a black standing-seam roof', facade: 'render', upper: 'boards_black', roof: 'roof_seam', materials: { ...FRAME_DARK } } },
  { id: 'one-and-a-half', name: '1½-storey house', kind: 'house', halfStorey: true, description: 'The Swedish 1½-storey house: bedrooms under a gable roof with knee walls, two dormers and roof windows.',
    defaults: { width: 11, depth: 8, storey_height: 2.5, knee: 1.1, pitch: 40, plot_width: 28, plot_depth: 30 },
    style: { look: 'yellow-painted boards, white frames and corner boards and a red tiled roof', facade: 'boards_yellow', roof: 'roof_tiles', corners: 0.12,
      materials: { boards_yellow: { name: 'Yellow paint', like: 'boards', color: '#d8ad58' }, frame: { color: '#f4f2ee', name: 'Window frame' }, roof_tiles: { color: '#8f4535' } } } },
  { id: 'hillside', name: 'Hillside house', kind: 'house', hillside: true, description: 'A two-storey house on a level pad cut into a slope that rises to the north, under a low shed roof.',
    defaults: { width: 11, depth: 8, storeys: 2, storey_height: 2.5, roof: 'shed', pitch: 8, bedrooms: 3, plot_width: 32, plot_depth: 34, slope: 3 },
    style: { look: 'grey timber boards, black frames and a standing-seam shed roof', facade: 'boards_grey', roof: 'roof_seam',
      materials: { ...FRAME_DARK, boards_grey: { name: 'Grey boards', like: 'boards', color: '#8c8a83' } } } },
  { id: 'apartment', name: 'Apartment', kind: 'apartment', description: 'One flat on one floor with a balcony; no garden and no roof.',
    defaults: { width: 11, depth: 8, storey_height: 2.6, bedrooms: 2 },
    style: { look: 'light render outside, a glass balcony railing', facade: 'render', roof: 'roof_seam', materials: { render: { color: '#e6e2da' } } } },
  { id: 'cottage', name: 'Cottage', kind: 'house', description: 'A small red cottage with white frames under a steep tiled roof.',
    defaults: { width: 9, depth: 7.2, storeys: 1, storey_height: 2.4, roof: 'gable', pitch: 45, bedrooms: 2, plot_width: 26, plot_depth: 24 },
    style: { look: 'red-painted boards, white frames and a dark tiled roof', facade: 'cottage_red', roof: 'roof_tiles',
      materials: { cottage_red: { name: 'Red paint', like: 'boards', color: '#8e2c22' }, frame: { color: '#f4f2ee', name: 'Window frame' }, roof_tiles: { color: '#3d3a38' } } } },
  { id: 'small-cottage', name: 'Small cottage', kind: 'house', small: true, description: 'One room with a kitchenette and a bathroom under a low tiled gable roof.',
    defaults: { width: 4.5, depth: 5.5, storey_height: 2.4, pitch: 22, plot_width: 18, plot_depth: 18 },
    style: { look: 'red-painted boards, white frames and corner boards and a dark tiled roof', facade: 'cottage_red', roof: 'roof_tiles', corners: 0.1,
      materials: { cottage_red: { name: 'Red paint', like: 'boards', color: '#8e2c22' }, frame: { color: '#f4f2ee', name: 'Window frame' }, roof_tiles: { color: '#3d3a38' } } } },
  { id: 'garage', name: 'House with garage', kind: 'house', garage: true, description: 'A one-storey house with a detached garage beside it and a driveway to the street.',
    defaults: { width: 11, depth: 8.5, storeys: 1, storey_height: 2.5, roof: 'gable', pitch: 27, bedrooms: 2, plot_width: 34, plot_depth: 30, cars: 1 },
    style: { look: 'red brick, white frames and a tiled roof', facade: 'brick', roof: 'roof_tiles', materials: { frame: { color: '#f4f2ee', name: 'Window frame' } } } },
  { id: 'empty', name: 'Empty plot', kind: 'empty', description: 'A plot of lawn with nothing on it: draw the house yourself.',
    defaults: { storey_height: 2.5, plot_width: 24, plot_depth: 20 },
    style: { look: '', facade: 'render', roof: 'roof_tiles', materials: {} } },
];

const P = {
  width: (d: number): TemplateParam => ({ name: 'width', label: 'Width', type: 'number', unit: 'm', default: d, min: 6, max: 24, step: 0.1, help: 'the footprint east to west, outer wall centre lines' }),
  depth: (d: number): TemplateParam => ({ name: 'depth', label: 'Depth', type: 'number', unit: 'm', default: d, min: 6, max: 14, step: 0.1, help: 'the footprint south to north; grows if the rooms or the stair need it' }),
  storeys: (d: number): TemplateParam => ({ name: 'storeys', label: 'Storeys', type: 'integer', default: d, min: 1, max: 3, step: 1, help: 'floors above the ground; more than one gets a stair' }),
  storey_height: (d: number): TemplateParam => ({ name: 'storey_height', label: 'Ceiling height', type: 'number', unit: 'm', default: d, min: 2.3, max: 3.2, step: 0.05, help: 'floor to ceiling on every storey' }),
  roof: (d: Roof): TemplateParam => ({ name: 'roof', label: 'Roof', type: 'choice', default: d, choices: [...ROOFS], help: 'gable, hip (four slopes), shed (one slope), flat, gambrel (brutet tak: the pitch is its upper slopes) or half-hip (halvvalmat: the gables\' tops hipped)' }),
  pitch: (d: number): TemplateParam => ({ name: 'pitch', label: 'Roof pitch', type: 'number', unit: 'deg', default: d, min: 3, max: 60, step: 1, help: 'degrees; a flat roof ignores it' }),
  bedrooms: (d: number): TemplateParam => ({ name: 'bedrooms', label: 'Bedrooms', type: 'integer', default: d, min: 0, max: 8, step: 1, help: 'as many as fit are laid out' }),
  plot_width: (d: number): TemplateParam => ({ name: 'plot_width', label: 'Plot width', type: 'number', unit: 'm', default: d, min: 12, max: 120, step: 1, help: 'east to west; grows to the house plus 4 m (and the garage)' }),
  plot_depth: (d: number): TemplateParam => ({ name: 'plot_depth', label: 'Plot depth', type: 'number', unit: 'm', default: d, min: 12, max: 120, step: 1, help: 'south to north; grows to the house plus 10 m' }),
  slope: (d: number): TemplateParam => ({ name: 'slope', label: 'Slope', type: 'number', unit: 'm', default: d, min: 0.5, max: 8, step: 0.1, help: 'how much higher the north edge of the plot is than the south edge' }),
  cars: (d: number): TemplateParam => ({ name: 'cars', label: 'Garage cars', type: 'integer', default: d, min: 1, max: 2, step: 1, help: 'a garage for one car (3.8 m wide) or two (6.4 m)' }),
};

function paramsOf(d: Def): TemplateParam[] {
  const v = d.defaults, out: TemplateParam[] = [];
  if (d.small) {
    const { width, depth } = SMALL_COTTAGE, small = `; width x depth is at most ${SMALL_COTTAGE.areaMax} m²`;
    return [
      { ...P.width(v.width!), ...width, label: 'Width, outside', outside: true, help: `the outside of the walls, east to west${small}` },
      { ...P.depth(v.depth!), ...depth, label: 'Depth, outside', outside: true, help: `the outside of the walls, south to north${small}` },
      { ...P.storey_height(v.storey_height), min: 2.2, max: 2.8, help: 'floor to ceiling (the wall height)' },
      { ...P.pitch(v.pitch!), min: 10, max: 45, help: 'degrees' },
      P.plot_width(v.plot_width!), P.plot_depth(v.plot_depth!),
    ];
  }
  if (d.halfStorey) {
    return [
      { ...P.width(v.width!), ...HALF_STOREY.width, help: 'along the ridge, east to west, outer wall centre lines' },
      { ...P.depth(v.depth!), ...HALF_STOREY.depth, help: 'across the roof, south to north, outer wall centre lines' },
      { ...P.storey_height(v.storey_height), min: 2.4, max: 2.7, help: 'floor to ceiling on the ground floor, and upstairs where the ceiling is flat' },
      { name: 'knee', label: 'Knee wall', type: 'number', unit: 'm', default: v.knee!, min: 1, max: 1.2, step: 0.05, help: 'how high the outer walls stand upstairs before the roof starts' },
      { ...P.pitch(v.pitch!), min: 38, max: 45 },
      P.plot_width(v.plot_width!), P.plot_depth(v.plot_depth!),
    ];
  }
  if (d.kind !== 'empty') out.push(P.width(v.width!), P.depth(v.depth!));
  if (d.kind === 'house') out.push(P.storeys(v.storeys!));
  out.push(P.storey_height(v.storey_height));
  if (d.kind === 'house') out.push(P.roof(v.roof!), P.pitch(v.pitch!));
  if (d.kind !== 'empty') out.push(P.bedrooms(v.bedrooms!));
  if (d.kind !== 'apartment') out.push(P.plot_width(v.plot_width!), P.plot_depth(v.plot_depth!));
  if (d.hillside) out.push(P.slope(v.slope!));
  if (d.garage) out.push(P.cars(v.cars!));
  return out;
}

/** The templates, in the order to offer them, with their parameters. */
export function templates(): TemplateInfo[] {
  return DEFS.map((d) => ({ id: d.id, name: d.name, description: d.description, params: paramsOf(d) }));
}

/** The other templates' outer walls: their width and depth are the centre lines of these. */
const OUTER_WALL = 0.3;

/** The width and depth to ask a template for, to stand where a building of this OUTSIDE size stands; null when it
 *  cannot be made about that size. A template measured outside takes a side shorter or longer than its range at the
 *  range's end. */
export function sizeFor(id: string, width: number, depth: number): { width: number; depth: number } | null {
  const def = DEFS.find((d) => d.id === id);
  if (!def || def.kind === 'empty') return null;
  const [pw, pd] = paramsOf(def);
  if (def.small) {
    const at = { width: clamp(width, pw!.min!, pw!.max!), depth: clamp(depth, pd!.min!, pd!.max!) };
    return at.width * at.depth <= SMALL_COTTAGE.areaMax + 1e-9 ? at : null;
  }
  const at = { width: r2(width - OUTER_WALL), depth: r2(depth - OUTER_WALL) };
  return at.width >= pw!.min! && at.width <= pw!.max! && at.depth >= pd!.min! && at.depth <= pd!.max! ? at : null;
}

/** Which template to offer for a building of this outside size: the small cottage when the building is small, else
 *  the cottage; with the width and depth to ask it for. Null when neither can be made about that size. */
export function fittingTemplate(width: number, depth: number): { id: 'small-cottage' | 'cottage'; width: number; depth: number } | null {
  const small = width <= SMALL_COTTAGE.width.max && depth <= SMALL_COTTAGE.depth.max ? sizeFor('small-cottage', width, depth) : null;
  if (small) return { id: 'small-cottage', ...small };
  const big = sizeFor('cottage', width, depth);
  return big && { id: 'cottage', ...big };
}

/** The parameters with defaults filled in; numbers given as text ("10", "2.7 m") are read; out of range is an error. */
export function templateValues(id: string, given: Record<string, unknown> = {}): TemplateValues {
  const def = DEFS.find((d) => d.id === id);
  if (!def) throw new TemplateError(`no template '${id}'. Templates: ${DEFS.map((d) => d.id).join(', ')}`);
  const params = paramsOf(def), out: TemplateValues = {};
  for (const k of Object.keys(given)) {
    if (given[k] === undefined) continue;
    if (!params.some((p) => p.name === k)) throw new TemplateError(`${id} has no parameter '${k}'. Parameters: ${params.map((p) => p.name).join(', ')}`);
  }
  for (const p of params) {
    const g = given[p.name];
    if (g === undefined || g === null || g === '') { out[p.name] = p.default; continue; }
    if (p.type === 'choice') {
      const s = String(g).toLowerCase();
      if (!p.choices!.includes(s)) throw new TemplateError(`${p.name}: '${g}' is not one of ${p.choices!.join(', ')}`);
      out[p.name] = s;
      continue;
    }
    const n = typeof g === 'number' ? g : Number(String(g).trim().replace(/\s*(m|deg|°)$/i, ''));
    if (!Number.isFinite(n)) throw new TemplateError(`${p.name}: '${g}' is not a number`);
    if (p.type === 'integer' && !Number.isInteger(n)) throw new TemplateError(`${p.name}: '${g}' is not a whole number`);
    if ((p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max)) {
      throw new TemplateError(`${p.name}: ${n}${p.unit === 'm' ? ' m' : ''} is out of range (${p.min} to ${p.max})`);
    }
    out[p.name] = n;
  }
  return out;
}

/** A new house file from a template. Throws TemplateError on an unknown template or a parameter out of range. */
export function makeHouse(id: string, params: Record<string, unknown> = {}, opts: { name?: string; say?: Say } = {}): string {
  return planHouse(id, params, opts).text;
}

// ---------------------------------------------------------------------------------------------------------------
// layout: a south band and a north band of rooms with a corridor between them, cut across into cells

const OUT = 0.3, IN = 0.12, HO = OUT / 2, HI = IN / 2, SLAB = 0.2, CORR = 1.25, GRADE = -0.3;
const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
const snap = (v: number) => Math.round(v * 20) / 20 + 0;   // 5 cm
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

type Kind = 'living' | 'kitchen' | 'bedroom' | 'bath' | 'hall' | 'office' | 'utility' | 'family' | 'storage';
type Rect = [number, number, number, number];

/** `name` is the key for Say, `n` its number; comments and ids stay English. */
interface Cell { kind: Kind; min: number; pref: number; grow: number; name: string; n?: number; key: string; x0: number; x1: number }

const cell = (kind: Kind, name: string, key: string, min: number, pref: number, grow = 1): Cell => ({ kind, name, key, min, pref, grow, x0: 0, x1: 0 });

/** Split [0, W] among the cells: preferred widths, the rest shared by `grow`; squeezed towards the minimums if short. */
function partition(cells: Cell[], W: number): Cell[] {
  const sMin = cells.reduce((a, c) => a + c.min, 0), sPref = cells.reduce((a, c) => a + c.pref, 0), sGrow = cells.reduce((a, c) => a + c.grow, 0);
  const widths = cells.map((c) => (sPref <= W ? c.pref + ((W - sPref) * (sGrow ? c.grow / sGrow : 1 / cells.length))
    : c.min + (c.pref - c.min) * Math.max(0, (W - sMin) / (sPref - sMin || 1))));
  let x = 0;
  cells.forEach((c, i) => { c.x0 = x; x = i === cells.length - 1 ? W : snap(x + widths[i]); c.x1 = x; });
  return cells;
}

export interface Opening { type: 'window' | 'door' | 'open'; offset: number; width: number; sill?: number; head?: number; style?: string; door?: Record<string, unknown>; id: string }
export interface Wall { id: string; from: [number, number]; to: [number, number]; outer?: boolean; openings: Opening[]; comment?: string }
export interface RoomOut { key: string; name: string; rects: Rect[]; floor: string }
export interface FloorOut {
  id: string; name: string; z: number; height: number; facade: string | false; building?: string; walls: Wall[]; rooms: RoomOut[];
  stairs: Record<string, unknown>[]; balconies: Record<string, unknown>[]; furniture: { comment?: string; item: Record<string, unknown> }[];
  extra?: Record<string, unknown>;
}

const FLOOR_MAT: Record<Kind, string> = { living: 'herringbone', kitchen: 'floor_tiles', bedroom: 'wood_floor', bath: 'floor_tiles', hall: 'stone_tiles',
  office: 'wood_floor', utility: 'floor_tiles', family: 'wood_floor', storage: 'wood_floor' };

/** Half the wall at a cell's edge: an outer wall's at the house's ends, an inner wall's between cells. */
const half = (edge: boolean) => (edge ? HO : HI);

interface Plan { W: number; D: number; c0: number; c1: number; south: Cell[]; north: Cell[]; hall: Cell }

interface FloorCtx { plan: Plan; pre: string; storey: number; h: number; stair: boolean; arrive: boolean; apartment: boolean; names: Set<string>; say: Say }

/** A unique name: door and thing names must not repeat in the house. */
function unique(names: Set<string>, base: string): string {
  let n = base;
  for (let i = 2; names.has(n); i++) n = `${base} ${i}`;
  names.add(n);
  return n;
}

/** One floor's walls with their openings, its rooms, stair and furniture. */
function layoutFloor(ctx: FloorCtx): Pick<FloorOut, 'walls' | 'rooms' | 'stairs' | 'furniture'> {
  const { plan, pre, h, names, say } = ctx, { W, D, c0, c1, south, north, hall } = plan;
  const roomName = (c: Cell) => say(c.name, c.n === undefined ? undefined : { n: c.n });
  const inComment = (c: Cell) => english(c.name, c.n === undefined ? undefined : { n: c.n }).toLowerCase();
  const ids = new Map<string, number>();
  const oid = (wall: string, t: string) => { const k = `${wall}-${t}`, n = (ids.get(k) ?? 0) + 1; ids.set(k, n); return `${k}${n}`; };
  const S: Wall = { id: `${pre}-s`, from: [0, 0], to: [W, 0], outer: true, openings: [], comment: 'the outer walls, anticlockwise from the south-west corner' };
  const E: Wall = { id: `${pre}-e`, from: [W, 0], to: [W, D], outer: true, openings: [] };
  const N: Wall = { id: `${pre}-n`, from: [W, D], to: [0, D], outer: true, openings: [] };
  const Wd: Wall = { id: `${pre}-w`, from: [0, D], to: [0, 0], outer: true, openings: [] };
  // an opening by its world span on an outer wall: offsets run from each wall's `from`
  const onOuter = (w: Wall, a: number, b: number, o: Omit<Opening, 'offset' | 'width' | 'id'>) => {
    const width = r2(b - a), offset = r2(w === S || w === E ? a : w === N ? W - b : D - b);
    w.openings.push({ ...o, offset, width, id: oid(w.id, o.type === 'window' ? 'win' : o.type) });
  };
  /** A span up to `want` wide centred in [lo, hi], or null if less than `min` fits. */
  const span = (lo: number, hi: number, want: number, min: number): [number, number] | null => {
    const w = Math.floor(Math.min(want, hi - lo) * 20) / 20;
    if (w < min - 1e-9) return null;
    const a = snap((lo + hi - w) / 2);
    return [a, r2(a + w)];
  };
  // where openings may go in a cell's outer wall: 20 cm clear of the walls' faces
  const clearX = (c: Cell): [number, number] => [c.x0 + half(c.x0 === 0) + 0.2, c.x1 - half(c.x1 === W) - 0.2];
  const windowFor = (c: Cell, w: Wall, lo: number, hi: number) => {
    if (c.kind === 'bath') { const s = span(lo, hi, 0.7, 0.5); if (s) onOuter(w, s[0], s[1], { type: 'window', sill: 1.3, head: 2.0 }); return; }
    if (c.kind === 'storage') return;
    const big = c.kind === 'living' || c.kind === 'family';
    const want = c.kind === 'hall' ? 0.8 : c.kind === 'utility' ? 0.9 : big ? 2.4 : c.kind === 'kitchen' ? 1.6 : 1.4;
    const s = span(lo, hi, Math.min(want, (hi - lo) * 0.6), 0.6);
    if (s) onOuter(w, s[0], s[1], { type: 'window', ...(big ? { sill: 0.5 } : {}) });
  };

  // south wall: the living room's terrace (balcony) door and a big window; a window for every other room
  for (const c of south) {
    const [lo, hi] = clearX(c);
    if (c.kind === 'living') {
      const door = { type: 'door' as const, door: { name: unique(names, say(ctx.apartment ? 'Balcony door' : 'Terrace door')), hinge: 'start', opens: 's', glass: [0.12, 0.78] } };
      if (hi - lo >= 3.4) {
        onOuter(S, r2(lo + 0.2), r2(lo + 1.1), door);
        const s = span(lo + 1.5, hi, 2.4, 0.8);
        if (s) onOuter(S, s[0], s[1], { type: 'window', sill: 0.5 });
      } else {
        const s = span(lo, hi, 0.9, 0.9);
        if (s) onOuter(S, s[0], s[1], door);
      }
    } else windowFor(c, S, lo, hi);
  }
  // north wall: the front door (ground floor) in the hall beside the stair; a window for every other room
  for (const c of north) {
    let [lo, hi] = clearX(c);
    if (c === hall && (ctx.stair || ctx.arrive)) lo = c.x0 + HI + 2.05;   // clear of the stair
    if (c === hall && ctx.storey === 0) {
      const s = span(lo, hi, 1.0, 0.9);
      if (s) onOuter(N, s[0], s[1], { type: 'door', door: { name: unique(names, say('Front door')), hinge: 'end', opens: 'n', ...(ctx.apartment ? {} : { glass: [0.7, 0.86] }) } });
    } else windowFor(c, N, lo, hi);
  }
  // the end walls: the end rooms of both bands get a window there too (not a kitchen: its units stand on that wall)
  const ends: [Cell, Wall, number, number][] = [
    [south[0], Wd, HO + 0.25, c0 - HI - 0.25], [north[0], Wd, c1 + HI + 0.25, D - HO - 0.25],
    [south[south.length - 1], E, HO + 0.25, c0 - HI - 0.25], [north[north.length - 1], E, c1 + HI + 0.25, D - HO - 0.25],
  ];
  for (const [c, w, lo, hi] of ends) {
    if (c.kind === 'kitchen' || c.kind === 'hall' || c.kind === 'storage' || c.kind === 'bath') continue;
    const want = c.kind === 'living' || c.kind === 'family' ? 1.6 : 1.2;
    const s = span(lo, hi, Math.min(want, (hi - lo) * 0.6), 0.6);
    if (s) onOuter(w, s[0], s[1], { type: 'window' });
  }

  // the corridor's walls: a door from it into every room (an open passage into the living room and kitchen)
  const walls: Wall[] = [S, E, N, Wd];
  const cs: Wall = { id: `${pre}-corr-s`, from: [0, c0], to: [W, c0], openings: [], comment: `the corridor (part of the ${inComment(hall)}), with a door into every room` };
  walls.push(cs);
  // the world span of every opening from the corridor into a room: furniture keeps clear of it (#628)
  const gates = new Map<Cell, [number, number]>();
  const doorInto = (wall: Wall, c: Cell, side: 'n' | 's', x0: number) => {
    const lo = c.x0 + half(c.x0 === 0) + 0.15, hi = c.x1 - half(c.x1 === W) - 0.15;
    if (c.kind === 'living' || c.kind === 'kitchen' || c.kind === 'family') {
      const s = span(lo, hi, c.kind === 'kitchen' ? 1.0 : 1.6, 0.8);
      if (s) { wall.openings.push({ type: 'open', offset: r2(s[0] - x0), width: r2(s[1] - s[0]), id: oid(wall.id, 'open') }); gates.set(c, s); }
      return;
    }
    const width = c.kind === 'bath' || c.kind === 'storage' ? 0.8 : 0.9;
    if (hi - lo < width) return;
    gates.set(c, [lo, r2(lo + width)]);
    wall.openings.push({ type: 'door', offset: r2(lo - x0), width, id: oid(wall.id, 'door'),
      door: { name: unique(names, say('{room} door', { room: roomName(c) })), hinge: 'start', opens: side } });
  };
  for (const c of south) doorInto(cs, c, 's', 0);
  // north of the corridor: the hall (landing) is open to it, the other rooms are behind walls either side of it
  const runs: Cell[][] = [[]];
  for (const c of north) { if (c === hall) runs.push([]); else runs[runs.length - 1].push(c); }
  runs.filter((r) => r.length).forEach((r, i) => {
    const w: Wall = { id: `${pre}-corr-n${i + 1}`, from: [r[0].x0, c1], to: [r[r.length - 1].x1, c1], openings: [] };
    for (const c of r) doorInto(w, c, 'n', r[0].x0);
    walls.push(w);
  });
  // walls between the rooms: the living room and kitchen open into each other
  south.slice(1).forEach((c, i) => {
    const prev = south[i], w: Wall = { id: `${pre}-div-s${i + 1}`, from: [c.x0, 0], to: [c.x0, c0], openings: [] };
    if (prev.kind === 'living' && c.kind === 'kitchen') {
      const width = snap(Math.min(2.2, c0 - 2 * (HO + 0.25)));
      if (width >= 0.9) w.openings.push({ type: 'open', offset: snap((c0 - width) / 2), width, id: oid(w.id, 'open') });
    }
    if (i === 0) w.comment = 'walls between the rooms';
    walls.push(w);
  });
  north.slice(1).forEach((c, i) => walls.push({ id: `${pre}-div-n${i + 1}`, from: [c.x0, c1], to: [c.x0, D], openings: [] }));

  // rooms: the corridor belongs to the hall (the landing upstairs)
  const rooms: RoomOut[] = [];
  const corridor: Rect = [0, c0, W, c1];
  for (const c of [...south, ...north]) {
    const rect: Rect = south.includes(c) ? [c.x0, 0, c.x1, c0] : [c.x0, c1, c.x1, D];
    rooms.push({ key: c.key, name: roomName(c), rects: c === hall ? [rect, corridor] : [rect], floor: FLOOR_MAT[c.kind] });
  }

  // the stair: a U stair in the hall against its west wall, up to the floor above
  const stairs: Record<string, unknown>[] = [];
  if (ctx.stair) {
    const x0 = r2(hall.x0 + HI + 0.03), y1 = r2(D - HO - 0.03);
    stairs.push({ rect: [x0, c1, r2(x0 + 1.9), y1], up: 'n', shape: 'u', turn: 'right', width: 0.9, landing: 0.9, rise: r2(h + SLAB), material: 'oak', railing: 'both' });
  }

  // furniture: enough to read each room by, nothing that hides the plan
  const furniture: FloorOut['furniture'] = [];
  const thing = (item: Record<string, unknown>, comment?: string) => furniture.push({ item, ...(comment ? { comment } : {}) });
  const nm = (base: string, c?: Cell) => unique(names, say(base, c && { room: roomName(c) }));
  /** The centre for a thing `w` wide, as near `cx` as possible while off the room's door or opening (with 10 cm either side), within [a, b]; null if there is no such place. */
  const offGate = (c: Cell, w: number, cx: number, a: number, b: number): number | null => {
    const g = gates.get(c);
    if (!g) return cx;
    const gl = g[0] - 0.1, gr = g[1] + 0.1;
    if (cx + w / 2 <= gl || cx - w / 2 >= gr) return cx;
    const options = [r2(gl - w / 2), r2(gr + w / 2)].filter((x) => x - w / 2 >= a - 1e-9 && x + w / 2 <= b + 1e-9);
    options.sort((p, q) => Math.abs(p - cx) - Math.abs(q - cx));
    return options.length ? options[0] : null;
  };
  /** Like offGate, but a narrower thing (down to `min`) when the full width has no clear place: furniture moves or shrinks, it is not left out. */
  const fit = (c: Cell, w: number, min: number, cx: number, a: number, b: number): { x: number; w: number } | null => {
    for (let ww = w; ww >= min - 1e-9; ww = r2(ww - 0.1)) { const x = offGate(c, ww, cx, a, b); if (x !== null) return { x, w: ww }; }
    return null;
  };
  for (const c of [...south, ...north]) {
    const isS = south.includes(c);
    const a = c.x0 + half(c.x0 === 0), b = c.x1 - half(c.x1 === W), lo = isS ? HO : c1 + HI, hi = isS ? c0 - HI : D - HO;
    const cx = r2((a + b) / 2), cy = r2((lo + hi) / 2), wd = b - a, dp = hi - lo;
    const wallY = isS ? lo : hi, rot = isS ? 0 : 180, sgn = isS ? 1 : -1;   // the outer wall's side: things face away from it
    const label = inComment(c);
    if (c.kind === 'living') {
      const sw = r2(Math.min(2.4, wd - 1.2));
      const sf = fit(c, sw, 1.5, cx, a, b), sx = sf?.x ?? cx;
      if (sw >= 1.6 && dp >= 2.6 && sf) {
        thing({ type: 'rug', at: [sx, r2(hi - 1.45)], size: [r2(Math.min(2.8, wd - 1, 2 * Math.min(sx - a, b - sx))), r2(Math.min(1.8, dp - 1.4))], material: 'rug', name: nm('Living room rug') }, `${label}: a sofa facing the garden, a coffee table, an armchair`);
        thing({ type: 'sofa', at: [sx, r2(hi - 0.5)], rot: 180, size: [sf.w, 0.92], material: 'fabric', name: nm('Sofa') });
        thing({ type: 'table', model: 'tableCoffee', at: [sx, r2(hi - 1.5)], size: [1.1, 0.6, 0.4], name: nm('Coffee table') });
        if (wd >= 4.4) thing({ type: 'armchair', at: [r2(a + 0.55), r2(hi - 1.5)], rot: -90, material: 'fabric_light', name: nm('Armchair') });
      }
    } else if (c.kind === 'kitchen') {
      const len = r2(Math.min(3.6, dp - 0.3));
      thing({ type: 'kitchen', at: [r2(b - 0.31), r2(lo + 0.1 + len / 2)], rot: 90, size: [len, 0.62], material: 'cabinet', name: nm('Kitchen') }, `${label}: units along the wall, a table for four`);
      if (wd >= 2.9 && dp >= 2.6) {
        const tx = r2(a + Math.min(1.1, (wd - 0.62) / 2)), ty = cy;
        thing({ type: 'table', at: [tx, ty], size: [0.9, 1.4], material: 'oak', name: nm('Dining table') });
        for (const [dx, dy, rr] of [[-0.6, -0.35, -90], [-0.6, 0.35, -90], [0.6, -0.35, 90], [0.6, 0.35, 90]] as const) {
          thing({ type: 'chair', at: [r2(tx + dx), r2(ty + dy)], rot: rr, name: nm('Dining chair') });
        }
      }
    } else if (c.kind === 'bedroom') {
      const bw = wd >= 3.0 ? 1.6 : wd >= 2.2 ? 1.2 : 0.9, bl = 2.0;
      const bf = dp - bl < 1.0 ? fit(c, bw, 0.9, cx, a, b) : { x: cx, w: bw };   // the door swings over a bed that reaches too far into the room
      if (dp >= bl + 0.6 && wd >= bw + 0.3 && bf) {
        thing({ type: 'bed', at: [bf.x, r2(wallY + sgn * (bl / 2 + 0.02))], rot, size: [bf.w, bl], frame: 'oak', name: nm('{room} bed', c) }, label);
        if (dp - bl - 0.7 >= 0.6) {
          const ww = r2(Math.min(1.6, wd - 1.4));
          if (ww >= 0.8) thing({ type: 'wardrobe', at: [r2(b - ww / 2 - 0.02), r2(isS ? hi - 0.31 : lo + 0.31)], rot: isS ? 180 : 0, size: [ww, 0.6, 2.1], name: nm('{room} wardrobe', c) });
        }
      }
    } else if (c.kind === 'bath') {
      thing({ type: 'toilet', at: [r2(a + 0.4), r2(wallY + sgn * 0.33)], rot, name: nm('{room} toilet', c) }, label);
      if (wd >= 1.8) thing({ type: 'washbasin', at: [r2(a + 1.2), r2(wallY + sgn * 0.25)], rot, name: nm('{room} basin', c) });
      if (wd >= 1.9 && dp >= 1.9) thing({ type: 'shower', at: [r2(b - 0.47), r2(isS ? hi - 0.47 : lo + 0.47)], size: [0.9, 0.9], name: nm('{room} shower', c) });
    } else if (c.kind === 'office') {
      if (wd >= 1.8 && dp >= 2.2) {
        thing({ type: 'desk', at: [cx, r2(wallY + sgn * 0.37)], rot, size: [1.4, 0.7], material: 'oak', name: nm('Desk') }, `${label}: a desk under the window`);
        thing({ type: 'chair', model: 'chairDesk', at: [cx, r2(wallY + sgn * 0.95)], rot: rot === 0 ? 180 : 0, size: [0.6, 0.6, 1.0], name: nm('Desk chair') });
      }
    } else if (c.kind === 'utility') {
      if (wd >= 1.4) thing({ type: 'washer', at: [r2(a + 0.35), r2(wallY + sgn * 0.33)], rot, name: nm('Washing machine') }, label);
    } else if (c.kind === 'family') {
      const sw = r2(Math.min(2.2, wd - 1.2));
      const sf = fit(c, sw, 1.5, cx, a, b);
      if (sw >= 1.6 && dp >= 2.4 && sf) thing({ type: 'sofa', at: [sf.x, r2(hi - 0.5)], rot: 180, size: [sf.w, 0.9], material: 'fabric_light', name: nm('{room} sofa', c) }, label);
    } else if (c.kind === 'storage') {
      const ww = r2(Math.min(2.0, wd - 0.3));
      if (ww >= 0.8 && dp >= 1.2) thing({ type: 'wardrobe', at: [cx, r2(wallY + sgn * 0.31)], rot, size: [ww, 0.6, 2.1], name: nm('{room} shelves', c) }, label);
    }
  }
  return { walls, rooms, stairs, furniture };
}

/** The bands' depths: the corridor between them, the north band deep enough for the U stair. */
function bands(D: number, h: number, storeys: number, notes: string[]): { c0: number; c1: number; D: number } {
  const rise = h + SLAB, steps = Math.ceil(rise / 0.18), flight = Math.ceil((steps - 1) / 2);
  let nb = clamp(snap(D * 0.4), 2.6, 4.2);
  if (storeys > 1) nb = Math.max(nb, snap(0.9 + flight * 0.25 + HO + 0.1));
  const sbMin = 2.8;
  if (D - CORR - nb < sbMin) {
    const need = r2(nb + CORR + sbMin);
    notes.push(`depth raised from ${D} m to ${need} m to fit the rooms${storeys > 1 ? ' and the stair' : ''}`);
    D = need;
  }
  const c0 = snap(D - CORR - nb);
  return { c0, c1: r2(c0 + CORR), D };
}

/** Rooms per storey. One storey: living room, kitchen and bedrooms south; bedrooms, hall and bathroom north. More:
 *  living room, kitchen, a shower room and the stair hall below; bedrooms, a bathroom and the landing above, the north
 *  band's walls the same on every storey so the hall and the bathrooms stack. */
function layout(W: number, D: number, c0: number, c1: number, storeys: number, want: number, notes: string[]): { plans: Plan[]; bedrooms: number } {
  const plans: Plan[] = [];
  let placed = 0, k = 1;
  const bed = () => { const i = k++; return { ...cell('bedroom', i === 1 ? 'Bedroom' : 'Bedroom {n}', `bedroom${i === 1 ? '' : i}`, 2.2, 3.2, 1), ...(i === 1 ? {} : { n: i }) }; };
  if (storeys === 1) {
    const hall = cell('hall', 'Hall', 'hall', 1.7, 2.0, 0.3), bath = cell('bath', 'Bathroom', 'bath', 2.1, 2.5, 0.4);
    const northCap = Math.max(0, Math.floor((W - hall.min - bath.min) / 2.3 + 1e-6));
    const southCap = Math.max(0, Math.floor((W - 4.0 - 2.8) / 3.0 + 1e-6));
    // bedrooms go north first; the south band takes one where the living room and kitchen leave space, and any overflow
    const s = Math.min(southCap, Math.max(Math.min(want, Math.floor((W - 9.0) / 3.0)), want - northCap));
    const n = Math.min(Math.max(0, want - s), northCap);
    placed = s + n;
    const south = [cell('living', 'Living room', 'living', 3.6, 4.8, 2), cell('kitchen', 'Kitchen', 'kitchen', 2.6, 3.4, 1)];
    for (let i = 0; i < s; i++) south.push(bed());
    const north: Cell[] = [];
    for (let i = 0; i < n; i++) north.push(bed());
    north.push(hall, bath);
    if (W - north.reduce((a, c) => a + c.pref, 0) >= 2.2) north.push(cell('utility', 'Utility room', 'utility', 1.6, 2.0, 0.5));
    plans.push({ W, D, c0, c1, south: partition(south, W), north: partition(north, W), hall });
  } else {
    const hall = cell('hall', 'Hall', 'hall', 3.3, 3.5, 0.3), bath = cell('bath', 'Shower room', 'shower', 2.0, 2.4, 0.4);
    const extras = Math.min(2, Math.max(0, Math.floor((W - hall.pref - bath.pref) / 2.5)));
    const ground: Cell[] = [];
    if (extras >= 1) ground.push(cell('office', 'Office', 'office', 2.4, 2.8, 1));
    ground.push(hall, bath);
    if (extras >= 2) ground.push(cell('utility', 'Utility room', 'utility', 2.0, 2.6, 1));
    partition(ground, W);
    plans.push({ W, D, c0, c1, south: partition([cell('living', 'Living room', 'living', 3.6, 4.8, 2), cell('kitchen', 'Kitchen', 'kitchen', 2.6, 3.4, 1)], W), north: ground, hall });
    const southCap = Math.max(1, Math.floor(W / 2.7));
    for (let st = 1; st < storeys; st++) {
      const tag = st === 1 ? '' : ' (top)', kt = st === 1 ? '' : '_top';
      const wantHere = Math.ceil((want - placed) / (storeys - st));
      const sN = Math.min(wantHere, southCap);
      let nN = Math.min(wantHere - sN, ground.filter((c) => c !== hall && c !== bath && c.x1 - c.x0 >= 2.4).length);
      placed += sN + nN;
      const south: Cell[] = [];
      for (let i = 0; i < sN; i++) south.push(bed());
      if (W - south.length * 3.4 >= 3.0) south.push(cell('family', `Family room${tag}`, `family${kt}`, 2.4, 3.6, 2));
      const north = ground.map((g) => {
        const c: Cell = { ...g };
        if (g === hall) Object.assign(c, { name: `Landing${tag}|room`, key: `landing${kt}` });
        else if (g === bath) Object.assign(c, { name: `Bathroom${tag}`, key: `bathroom${kt}` });
        else if (nN > 0 && g.x1 - g.x0 >= 2.4) { nN--; const b = bed(); Object.assign(c, { kind: 'bedroom', name: b.name, n: b.n, key: b.key }); }
        else Object.assign(c, { kind: 'storage', name: `Storage${tag}${g.kind === 'office' ? ' west' : ' east'}`, key: `storage${kt}_${g.kind === 'office' ? 'w' : 'e'}` });
        return c;
      });
      plans.push({ W, D, c0, c1, south: partition(south, W), north, hall: north[ground.indexOf(hall)] });
    }
  }
  if (placed < want) notes.push(`${placed} bedroom${placed === 1 ? '' : 's'} fit, not ${want}: make the house wider${storeys < 3 ? ' or add a storey' : ''}`);
  return { plans, bedrooms: placed };
}

// ---------------------------------------------------------------------------------------------------------------
// writing

const f = (v: unknown) => flowString(v);
/** A plain scalar where YAML reads it back as the same text, else quoted. */
const q = (s: string) => (/^[A-Za-z][\w .,'()-]*$/.test(s) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(s) && !/\s$/.test(s) ? s : JSON.stringify(s));

function wallText(w: Wall, ind: string): string[] {
  const lines = w.comment ? [`${ind}# ${w.comment}`] : [];
  if (!w.openings.length) return [...lines, `${ind}- ${f({ id: w.id, from: w.from, to: w.to, ...(w.outer ? { outer: true } : {}) })}`];
  lines.push(`${ind}- id: ${w.id}`, `${ind}  from: ${f(w.from)}`, `${ind}  to: ${f(w.to)}`);
  if (w.outer) lines.push(`${ind}  outer: true`);
  lines.push(`${ind}  openings:`);
  for (const o of [...w.openings].sort((a, b) => a.offset - b.offset)) {
    const { id, type, offset, width, ...rest } = o;
    lines.push(`${ind}    - ${f({ id, type, offset, width, ...rest })}`);
  }
  return lines;
}

function floorText(fl: FloorOut): string[] {
  const out = [`  - id: ${fl.id}`, `    name: ${q(fl.name)}`];
  if (fl.building) out.push(`    building: ${q(fl.building)}`);
  out.push(`    z: ${r2(fl.z)}`, `    height: ${r2(fl.height)}`, `    facade: ${fl.facade === false ? 'false' : fl.facade}`);
  for (const [k, v] of Object.entries(fl.extra ?? {})) out.push(`    ${k}: ${f(v)}`);
  out.push('    walls:');
  for (const w of fl.walls) out.push(...wallText(w, '      '));
  out.push('    rooms:');
  for (const r of fl.rooms) out.push(`      - ${f({ key: r.key, name: r.name, rects: r.rects, floor: r.floor })}`);
  if (fl.stairs.length) { out.push('    stairs:'); for (const s of fl.stairs) out.push(`      - ${f(s)}`); }
  if (fl.balconies.length) { out.push('    balconies:'); for (const s of fl.balconies) out.push(`      - ${f(s)}`); }
  if (fl.furniture.length) {
    out.push('    furniture:');
    for (const t of fl.furniture) { if (t.comment) out.push(`      # ${t.comment}`); out.push(`      - ${f(t.item)}`); }
  }
  return out;
}

/** The house's `corner_boards:` line, for a style that has them. */
const cornerLines = (st: Style) => (st.corners ? [`corner_boards: ${f({ material: 'white', width: st.corners })}`, ''] : []);

const STOREY_NAMES = ['Ground floor', 'Upper floor', 'Top floor'];
/** The `materials:` lines, their names said. */
const materialLines = (mats: Style['materials'], say: Say) => Object.entries(mats).map(([k, m]) => `  ${k}: ${f(typeof m.name === 'string' ? { ...m, name: say(m.name) } : m)}`);
const STOREY_IDS = ['ground', 'upper', 'top'];
const STOREY_PRE = ['g', 'u', 't'];

/** The small cottage's house file: one floor, its gable roof along the longer side, a path and two trees. */
function smallCottage(def: Def, v: TemplateValues, name: string, head: string[], say: Say): MadeHouse {
  const W = Number(v.width), D = Number(v.depth), h = Number(v.storey_height), notes: string[] = [];
  if (W * D > SMALL_COTTAGE.areaMax + 1e-9) throw new TemplateError(`${def.id}: at most ${SMALL_COTTAGE.areaMax} m² outside the walls (got ${W} × ${D} m); use the cottage template for a bigger house`);
  const cw = r2(W - SMALL_WALL), cd = r2(D - SMALL_WALL);        // the outer walls' centre lines
  const { doorX, ...lay } = smallCottageLayout(cw, cd, say);
  let PW = Number(v.plot_width), PD = Number(v.plot_depth);
  const needW = r2(W + 8), needD = r2(D + 10);
  if (PW < needW) { notes.push(`plot width raised from ${PW} m to ${needW} m to fit the house`); PW = needW; }
  if (PD < needD) { notes.push(`plot depth raised from ${PD} m to ${needD} m to fit the house`); PD = needD; }
  const x0 = r2(-(PW - cw) / 2), x1 = r2(x0 + PW), y1 = r2(cd + clamp((PD - D) * 0.35, 4, 8)), y0 = r2(y1 - PD);
  const roof = { name: say('Roof'), type: 'gable', ridge: W > D ? 'x' : 'y', pitch: Number(v.pitch), overhang: 0.3, material: def.style.roof };
  const site = ['site:', `  grade: ${GRADE}                  # the garden lies 30 cm under the floor`, `  plot: ${f([x0, y0, x1, y1])}`, '  ground: lawn',
    '  roofs:', `    - ${f(roof)}`, '  outdoor:',
    '    # the path from the front door, two trees',
    `    - ${f({ type: 'paving', rect: [r2(doorX - 0.5), r2(cd + SMALL_WALL / 2), r2(doorX + 0.5), y1], material: 'slabs', name: say('Path') })}`,
    `    - ${f({ type: 'tree', at: [r2(x0 + 2), r2(y0 + 3)], r: 1.4, trunk: 1.6, name: say('Tree') })}`,
    `    - ${f({ type: 'tree', shape: 'birch', at: [r2(x1 - 2), r2(y0 + 3)], r: 1.1, name: say('Birch') })}`];
  const floor: FloorOut = { id: 'ground', name: say('Ground floor'), z: 0, height: h, facade: def.style.facade, stairs: [], balconies: [], extra: { outer_wall: SMALL_WALL, wall: 0.1 }, ...lay };   // on the floor, so they come along on import
  const lines = [...head, `# ${W} × ${D} m outside the walls, one room and a bathroom, ${h} m high, a gable roof at ${v.pitch}°.`,
    `house: ${q(name)}`, '', 'defaults: {outer_wall: 0.2, wall: 0.1}', '',
    `# the look: ${def.style.look}`, 'materials:', ...materialLines(def.style.materials, say), '', ...cornerLines(def.style),
    ...site, '', 'floors:', ...floorText(floor), ''];
  return { text: migrateRoofLevel(lines.join('\n').replace(/\n+$/, '\n'), say('Roof')).text, params: v, notes };
}

/** makeHouse with what it decided: the parameters used and notes on what was changed to make them fit. */
export function planHouse(id: string, given: Record<string, unknown> = {}, opts: { name?: string; say?: Say } = {}): MadeHouse {
  const v = templateValues(id, given), def = DEFS.find((d) => d.id === id)!, notes: string[] = [];
  const name = (opts.name ?? '').trim() || def.name, say = opts.say ?? english;
  const head = [`# ${name}: a new house from the home-studio template "${def.id}" (${def.name.toLowerCase()}).`,
    '# Metres; x east, y north, origin at the house\'s south-west corner. Walls are centre lines; an opening\'s',
    '# offset is measured along its wall from the wall\'s `from` point. Change anything: see docs/format.md.'];
  const lines: string[] = [];

  if (def.kind === 'empty') {
    const PW = Number(v.plot_width), PD = Number(v.plot_depth);
    lines.push(...head, `house: ${q(name)}`, '', 'defaults: {outer_wall: 0.3, wall: 0.12}', '',
      `# a ${PW} × ${PD} m plot of lawn, the origin at its south-west corner: draw the house with the Walls tool`,
      'site:', `  grade: ${GRADE}`, `  plot: ${f([0, 0, PW, PD])}`, '  ground: lawn', '',
      'floors:', '  - id: ground', `    name: ${q(say('Ground floor'))}`, '    z: 0', `    height: ${r2(Number(v.storey_height))}`, '');
    return { text: lines.join('\n'), params: v, notes };
  }

  if (def.small) return smallCottage(def, v, name, head, say);

  const apartment = def.kind === 'apartment';
  const W = Number(v.width), h = Number(v.storey_height), storeys = apartment ? 1 : def.halfStorey ? 2 : Number(v.storeys);
  const names = new Set<string>();   // door and thing names: no two alike
  let D = Number(v.depth), bedrooms = 4, floors: FloorOut[], living: [number, number], doorX: number, roofExtra: Record<string, unknown> = {};
  if (def.halfStorey) {
    const made = halfStoreyLayout({ W, D, h, knee: Number(v.knee), pitch: Number(v.pitch), facade: def.style.facade, say });
    ({ floors, living, doorX, roof: roofExtra } = made);
  } else {
    const want = Number(v.bedrooms), b = bands(D, h, storeys, notes);
    D = b.D;
    const laid = layout(W, D, b.c0, b.c1, storeys, want, notes), { plans } = laid;
    bedrooms = laid.bedrooms;
    floors = plans.map((plan, i) => {
      const lay = layoutFloor({ plan, pre: STOREY_PRE[i], storey: i, h, stair: i < storeys - 1, arrive: i > 0, apartment, names, say });
      const facade = i > 0 && def.style.upper ? def.style.upper : def.style.facade;
      return { id: STOREY_IDS[i], name: say(apartment ? 'Apartment' : STOREY_NAMES[i]), z: r2(i * (h + SLAB)), height: h, facade, ...lay, balconies: [] };
    });
    const room = plans[0].south.find((c) => c.kind === 'living')!, hall = plans[0].hall;
    living = [room.x0, room.x1];
    const front = floors[0].walls.find((w) => w.id === `${STOREY_PRE[0]}-n`)!.openings.find((o) => o.type === 'door');
    doorX = front ? r2(W - front.offset - front.width / 2) : r2((hall.x0 + hall.x1) / 2);
  }

  const site: string[] = [];
  const ground = floors[0], [lx0, lx1] = living;
  if (apartment) {
    // a balcony off the living room
    const bx0 = r2(lx0 + half(lx0 === 0) + 0.1), bx1 = r2(Math.min(lx1 - HI - 0.1, bx0 + 4.0));
    ground.balconies.push({ rect: [bx0, -1.6, bx1, -HO], against: 'n' });
    ground.extra = { ...ground.extra, above: 'closed', below: 'closed' };   // neighbours' flats lie over and under it (#629, #689)
    site.push('# a flat: no garden and no roof (the floors above and below are neighbours\')', 'site:', '  ground: false');
  } else {
    let PW = Number(v.plot_width), PD = Number(v.plot_depth);
    const cars = Number(v.cars ?? 1), gw = cars === 2 ? 6.4 : 3.8, gd = 6.2, gap = 2.5;
    const needW = r2(W + 4 + (def.garage ? gap + gw + 2 : 0)), needD = r2(D + 10);
    if (PW < needW) { notes.push(`plot width raised from ${PW} m to ${needW} m to fit the house${def.garage ? ' and the garage' : ''}`); PW = needW; }
    if (PD < needD) { notes.push(`plot depth raised from ${PD} m to ${needD} m to fit the house`); PD = needD; }
    const x0 = r2(-(PW - W - (def.garage ? gap + gw : 0)) / 2), x1 = r2(x0 + PW);
    const frontDepth = r2(clamp((PD - D) * 0.35, 5, 10)), y1 = r2(D + frontDepth), y0 = r2(y1 - PD);
    const roof = (def.halfStorey ? 'gable' : String(v.roof)) as Roof;
    site.push('site:', `  grade: ${GRADE}                  # the garden lies 30 cm under the ground floor`, `  plot: ${f([x0, y0, x1, y1])}`, '  ground: lawn');
    const main: Record<string, unknown> = { name: say('Roof'), type: roof, ...(roof === 'flat' ? {} : { pitch: Number(v.pitch) }), overhang: roof === 'flat' ? 0.3 : 0.5, material: def.style.roof };
    if (roof === 'shed') main.low = 's';
    Object.assign(main, roofExtra);
    site.push('  roofs:', `    - ${f(main)}`);
    const gx0 = r2(W + gap), gy0 = r2(D - gd);
    if (def.garage) site.push(`    - ${f({ name: say('Garage roof'), floor: 'garage', type: 'gable', ridge: 'y', pitch: 20, overhang: 0.35, material: def.style.roof })}`);
    if (def.hillside) {
      const s = Number(v.slope), lo = r2(-s * 0.35), hi = r2(s * 0.65), m = 1.5;
      const pad: Rect = [-m, -4.5, r2(W + m), r2(D + m)];
      site.push(`  # the ground: a slope rising ${s} m to the north, cut level round the house and the terrace`, '  terrain:',
        `    corners: ${f([lo, lo, hi, hi])}       # SW, SE, NE, NW, metres above the garden's level`,
        '    lines:', `      - ${f({ name: say('House pad'), points: [[pad[0], pad[1]], [pad[2], pad[1]], [pad[2], pad[3]], [pad[0], pad[3]]], closed: true, flat: true, h: 0 })}`,
        '    step: 1');
    }
    const out: string[] = [];
    const od = (item: Record<string, unknown>, comment?: string) => { if (comment) out.push(`    # ${comment}`); out.push(`    - ${f(item)}`); };
    od({ type: 'paving', rect: [r2(doorX - 0.6), r2(D + HO), r2(doorX + 0.6), y1], material: 'slabs', name: say('Path') }, 'the path from the front door to the street');
    if (def.garage) od({ type: 'paving', rect: [r2(gx0 - 0.2), r2(D + 0.2), r2(gx0 + gw + 0.2), y1], material: 'pavers', name: say('Driveway') }, 'the driveway from the garage to the street');
    const tx0 = r2(lx0 + 0.3), tx1 = r2(Math.min(lx1 - 0.3, tx0 + 5.5));
    od({ type: 'paving', rect: [tx0, -3.2, tx1, -HO], material: 'decking', h: 0.25, name: say('Terrace') }, 'the terrace off the living room');
    od({ type: 'table', at: [r2(tx0 + 1.2), -1.7], z: 0.25, size: [1.4, 0.85, 0.74], material: 'timber', name: say('Garden table') });
    out.push('    # a hedge along the street, a few trees');
    const hedge = (a: number, bb: number, nm: string) => { if (bb - a >= 1) od({ type: 'hedge', at: [r2((a + bb) / 2), r2(y1 - 0.5)], size: [r2(bb - a), 0.7, 1.1], name: nm }); };
    hedge(x0 + 0.3, doorX - 0.9, say('Hedge west'));
    hedge(doorX + 0.9, def.garage ? gx0 - 0.5 : x1 - 0.3, say(def.garage ? 'Hedge middle' : 'Hedge east'));
    if (def.garage) hedge(gx0 + gw + 0.5, x1 - 0.3, say('Hedge east'));
    // a squeezed plot's trees still stand clear of the house and its doors
    od({ type: 'tree', at: [r2(x0 + 3), r2(Math.min(y0 + 4, -2.5))], r: 1.8, trunk: 1.8, name: say('Tree') });
    od({ type: 'tree', shape: 'birch', at: [r2(x1 - 3), r2(Math.min(y0 + 5, -2.5))], r: 1.2, name: say('Birch') });
    if (frontDepth >= 7) od({ type: 'tree', shape: 'conifer', at: [r2(x0 + 2.5), r2(y1 - 3)], r: 1.0, name: say('Spruce') });
    site.push('  outdoor:', ...out);

    if (def.garage) {
      const dw = cars === 2 ? 5.0 : 2.5, gx1 = r2(gx0 + gw), gy1 = r2(gy0 + gd);
      const walls: Wall[] = [
        { id: 'gar-s', from: [gx0, gy0], to: [gx1, gy0], outer: true, openings: [], comment: 'outer walls, 20 cm; the sectional garage door faces the street' },
        { id: 'gar-e', from: [gx1, gy0], to: [gx1, gy1], outer: true, openings: [] },
        { id: 'gar-n', from: [gx1, gy1], to: [gx0, gy1], outer: true, openings: [{ id: 'gar-n-door1', type: 'door', style: 'sectional', offset: r2((gw - dw) / 2), width: dw, door: { name: unique(names, say('Garage door')), opens: 's', material: 'garage_panel' } }] },
        { id: 'gar-w', from: [gx0, gy1], to: [gx0, gy0], outer: true, openings: [
          { id: 'gar-w-door1', type: 'door', offset: 1.0, width: 0.9, door: { name: unique(names, say('Garage side door')), hinge: 'start', opens: 'e' } },
          { id: 'gar-w-win1', type: 'window', offset: r2(gd - 2.2), width: 1.0, sill: 1.2 }] },
      ];
      floors.push({ id: 'garage', name: say('Garage'), building: say('Garage'), z: GRADE, height: 2.5, facade: def.style.facade, walls,
        rooms: [{ key: 'garage', name: say('Garage'), rects: [[gx0, gy0, gx1, gy1]], floor: 'concrete' }], stairs: [], balconies: [], extra: { outer_wall: 0.2 },
        furniture: [] });
    }
  }

  const roofTxt = apartment ? '' : def.halfStorey ? `, knee walls of ${v.knee} m under a gable roof at ${v.pitch}°`
    : `, a ${v.roof} roof${v.roof === 'flat' ? '' : ` at ${v.pitch}°`}`;
  lines.push(...head, `# ${W} × ${D} m, ${def.halfStorey ? '1½ storeys' : `${storeys} storey${storeys > 1 ? 's' : ''}`} of ${h} m${roofTxt}, ${bedrooms} bedroom${bedrooms === 1 ? '' : 's'}.`,
    `house: ${q(name)}`, '', 'defaults: {outer_wall: 0.3, wall: 0.12}', '');
  const mats = Object.entries(def.style.materials);
  if (mats.length) lines.push(`# the look: ${def.style.look}`, 'materials:', ...materialLines(def.style.materials, say), '', ...cornerLines(def.style));
  lines.push(...site, '', 'floors:');
  for (const fl of floors) lines.push(...floorText(fl), '');
  // the roofs go on the roof level (#368/#469), not the old site.roofs
  const text = migrateRoofLevel(lines.join('\n').replace(/\n+$/, '\n'), say('Roof')).text;
  return { text, params: { ...v, depth: D }, notes };
}
