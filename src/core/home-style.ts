// Ready-made home styles (#975, docs/home-styles.md). A style is data, not code: the colours and materials of the
// surfaces by room kind, the kitchen, textiles, one metal, at most two wood tones, the window coverings, the lamps and
// which library models stand for the furniture. Pure: no DOM, no I/O; the files live in library/styles and are read
// only when a style is asked for.
import { LIBRARY, paintProblem, type PaintRef } from '../geom/materials.ts';
import { COVERING_TYPES } from '../geom/coverings.ts';
import type { CoveringType } from './spec.ts';

export const STYLE_FORMAT = 'home-studio-style/1';

/** The kinds of room a style can colour differently. `default` is every room the style says nothing else about. */
export const ROOM_KINDS = ['default', 'living', 'kitchen', 'dining', 'bedroom', 'child', 'bathroom', 'hall', 'office', 'utility'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const SURFACES = ['walls', 'ceiling', 'trim', 'floor'] as const;
export type Surface = (typeof SURFACES)[number];

/** The furniture a style names a library model for. */
export const MODEL_SLOTS = ['sofa', 'armchair', 'coffee_table', 'side_table', 'tv_bench', 'bookcase', 'dining_table', 'dining_chair',
  'bed', 'bedside', 'chest', 'wardrobe', 'desk', 'desk_chair', 'hall_bench', 'coat_rack', 'mirror', 'rug', 'plant', 'pictures'] as const;
export type ModelSlot = (typeof MODEL_SLOTS)[number];

export const LAMP_SLOTS = ['ceiling', 'pendant', 'dining', 'floor', 'table', 'window', 'wall'] as const;
export type LampSlot = (typeof LAMP_SLOTS)[number];

export const KITCHEN_PARTS = ['fronts', 'worktop', 'handles', 'splashback'] as const;
export const TEXTILES = ['sofa', 'armchair', 'throw', 'rug', 'curtains', 'blinds'] as const;
export const TEXTILE_LISTS = ['cushions', 'bedding'] as const;

/** A colour or material: a library material id (`oak`, `herringbone`), or a swatch of its own. */
export type StyleMaterial = string | StyleSwatch;
export interface StyleSwatch {
  /** sRGB, lowercase '#rrggbb'. What renders. */
  color: string;
  name?: string;
  /** Names by language, e.g. {sv: 'Kalkvit'}. */
  names?: Record<string, string>;
  /** A library material whose pattern and feel it takes (`wood_floor`, `wall_tiles` ...), coloured `color`. */
  like?: string;
  /** Which maker's paint this is (label only). */
  paint?: PaintRef;
  rough?: number;
  metal?: number;
}

export type RoomSurfaces = Partial<Record<Surface, StyleMaterial>>;

export interface HomeStyle {
  format: typeof STYLE_FORMAT;
  /** Lowercase `a-z0-9-`, the file's name without `.json`. */
  id: string;
  name: string;
  names?: Record<string, string>;
  description?: string;
  /** The description in other languages, by language code (`sv`), for the editor (#978). */
  descriptions?: Record<string, string>;
  /** The household it was worked out for, in one line ("a family with two school children"). */
  household?: string;
  /** Surfaces by room kind; `default` is required and must give every surface. */
  rooms: { default: Required<RoomSurfaces> } & Partial<Record<Exclude<RoomKind, 'default'>, RoomSurfaces>>;
  kitchen: Partial<Record<(typeof KITCHEN_PARTS)[number], StyleMaterial>> & { fronts: StyleMaterial; worktop: StyleMaterial };
  textiles: Partial<Record<(typeof TEXTILES)[number], StyleMaterial>> & { cushions?: StyleMaterial[]; bedding?: StyleMaterial[] };
  /** The one metal for handles, rods and lamps. */
  metal: StyleMaterial;
  /** One or two wood tones for furniture. */
  woods: StyleMaterial[];
  /** How the windows are covered, by room kind (`default` for the rest); `none` leaves them bare. */
  windows: Partial<Record<RoomKind, CoveringType | 'none'>>;
  lamps: Partial<Record<LampSlot, string>>;
  models: Partial<Record<ModelSlot, string>>;
}

export interface StyleIssue { path: string; message: string }
export type StyleResult = { ok: true; style: HomeStyle; warnings: StyleIssue[] } | { ok: false; errors: StyleIssue[] };

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const TOP = ['format', 'id', 'name', 'names', 'description', 'descriptions', 'household', 'rooms', 'kitchen', 'textiles', 'metal', 'woods', 'windows', 'lamps', 'models'];
const SWATCH = ['color', 'name', 'names', 'like', 'paint', 'rough', 'metal'];
/** Library ids that are the builder's internals, never a finish. */
const NOT_A_FINISH = new Set(['wall_cap', 'room_glow', 'car_glass', 'screen', 'solar_panel']);

/** Parse and validate a style from JSON text or a parsed value. Every error is collected, with a path per field. */
export function parseStyle(input: unknown): StyleResult {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch (e) { return { ok: false, errors: [{ path: '', message: `not valid JSON: ${(e as Error).message}` }] }; }
  }
  if (!isObject(data)) return { ok: false, errors: [{ path: '', message: 'a style must be a JSON object' }] };
  const errors: StyleIssue[] = [];
  const warnings: StyleIssue[] = [];
  const err = (path: string, message: string) => { errors.push({ path, message }); };

  for (const k of Object.keys(data)) if (!TOP.includes(k)) err(k, `unknown field '${k}'`);
  if (data.format !== STYLE_FORMAT) err('format', `format must be '${STYLE_FORMAT}'`);
  if (typeof data.id !== 'string' || !ID_RE.test(data.id)) err('id', 'id is lowercase letters, digits and single hyphens');
  if (typeof data.name !== 'string' || !data.name.trim()) err('name', 'name is a non-empty text');
  names(data.names, 'names', err);
  names(data.descriptions, 'descriptions', err);
  for (const k of ['description', 'household']) if (data[k] !== undefined && (typeof data[k] !== 'string' || !(data[k] as string).trim())) err(k, `${k} is text`);

  const material = (v: unknown, at: string) => checkMaterial(v, at, err);

  if (!isObject(data.rooms)) err('rooms', 'rooms is an object of room kinds');
  else {
    for (const [kind, s] of Object.entries(data.rooms)) {
      const at = `rooms.${kind}`;
      if (!(ROOM_KINDS as readonly string[]).includes(kind)) { err(at, `unknown room kind '${kind}'; use ${ROOM_KINDS.join(', ')}`); continue; }
      if (!isObject(s)) { err(at, 'a room kind is an object of surfaces'); continue; }
      for (const [surface, m] of Object.entries(s)) {
        if (!(SURFACES as readonly string[]).includes(surface)) err(`${at}.${surface}`, `unknown surface '${surface}'; use ${SURFACES.join(', ')}`);
        else material(m, `${at}.${surface}`);
      }
    }
    const d = data.rooms.default;
    if (!isObject(d)) err('rooms.default', 'rooms.default is required');
    else for (const s of SURFACES) if (d[s] === undefined) err(`rooms.default.${s}`, `rooms.default must give ${s}`);
  }

  if (!isObject(data.kitchen)) err('kitchen', 'kitchen is {fronts, worktop, handles?, splashback?}');
  else {
    for (const [k, m] of Object.entries(data.kitchen)) {
      if (!(KITCHEN_PARTS as readonly string[]).includes(k)) err(`kitchen.${k}`, `unknown kitchen part '${k}'`);
      else material(m, `kitchen.${k}`);
    }
    for (const k of ['fronts', 'worktop']) if (data.kitchen[k] === undefined) err(`kitchen.${k}`, `kitchen must give ${k}`);
  }

  if (!isObject(data.textiles)) err('textiles', 'textiles is an object');
  else for (const [k, m] of Object.entries(data.textiles)) {
    const at = `textiles.${k}`;
    if ((TEXTILE_LISTS as readonly string[]).includes(k)) {
      if (!Array.isArray(m) || m.length === 0) { err(at, `${k} is a list of materials`); continue; }
      m.forEach((x, i) => material(x, `${at}[${i}]`));
      if (k === 'cushions' && (m.length < 2 || m.length > 3)) warnings.push({ path: at, message: 'two or three cushion colours look lived in; one looks bought as a set, more looks busy' });
    } else if ((TEXTILES as readonly string[]).includes(k)) material(m, at);
    else err(at, `unknown textile '${k}'`);
  }

  if (data.metal === undefined) err('metal', 'metal is required: the one metal for handles, rods and lamps');
  else material(data.metal, 'metal');
  if (!Array.isArray(data.woods) || data.woods.length < 1 || data.woods.length > 2) err('woods', 'woods is a list of one or two wood tones');
  else data.woods.forEach((m, i) => material(m, `woods[${i}]`));

  if (!isObject(data.windows)) err('windows', 'windows is an object of room kinds to a covering');
  else for (const [kind, c] of Object.entries(data.windows)) {
    if (!(ROOM_KINDS as readonly string[]).includes(kind)) err(`windows.${kind}`, `unknown room kind '${kind}'`);
    else if (c !== 'none' && !(COVERING_TYPES as readonly unknown[]).includes(c)) err(`windows.${kind}`, `a covering is ${COVERING_TYPES.join(', ')} or none`);
  }

  slots(data.lamps, 'lamps', LAMP_SLOTS, err);
  slots(data.models, 'models', MODEL_SLOTS, err);

  if (errors.length) return { ok: false, errors };
  return { ok: true, style: data as unknown as HomeStyle, warnings };
}

function names(v: unknown, at: string, err: (p: string, m: string) => void) {
  if (v === undefined) return;
  if (!isObject(v)) { err(at, `${at} is {language: text}`); return; }
  for (const [lang, t] of Object.entries(v)) {
    if (!LANG_RE.test(lang)) err(`${at}.${lang}`, `'${lang}' is not a language code`);
    else if (typeof t !== 'string' || !t.trim()) err(`${at}.${lang}`, 'a name is text');
  }
}

function slots(v: unknown, at: string, allowed: readonly string[], err: (p: string, m: string) => void) {
  if (!isObject(v)) { err(at, `${at} is an object of slots to library model ids`); return; }
  for (const [k, id] of Object.entries(v)) {
    if (!allowed.includes(k)) err(`${at}.${k}`, `unknown slot '${k}'; use ${allowed.join(', ')}`);
    else if (typeof id !== 'string' || !ID_RE.test(id)) err(`${at}.${k}`, 'a model is a library model id, e.g. sofa-3-seat');
  }
}

function checkMaterial(v: unknown, at: string, err: (p: string, m: string) => void) {
  if (typeof v === 'string') {
    if (!LIBRARY[v] || NOT_A_FINISH.has(v)) err(at, `'${v}' is not a library material; give one (oak, herringbone ...) or a swatch {color, name}`);
    return;
  }
  if (!isObject(v)) { err(at, 'a material is a library id or {color, name?, like?, paint?}'); return; }
  for (const k of Object.keys(v)) if (!SWATCH.includes(k)) err(`${at}.${k}`, `a swatch has no field '${k}'`);
  if (typeof v.color !== 'string' || !HEX_RE.test(v.color)) err(`${at}.color`, 'color is #rrggbb');
  if (v.name !== undefined && (typeof v.name !== 'string' || !v.name.trim())) err(`${at}.name`, 'name is text');
  names(v.names, `${at}.names`, err);
  if (v.like !== undefined && (typeof v.like !== 'string' || !LIBRARY[v.like] || NOT_A_FINISH.has(v.like))) err(`${at}.like`, `like is a library material id`);
  if (v.paint !== undefined) { const p = paintProblem(v.paint); if (p) err(`${at}.paint`, p); }
  for (const k of ['rough', 'metal']) if (v[k] !== undefined && (typeof v[k] !== 'number' || (v[k] as number) < 0 || (v[k] as number) > 1)) err(`${at}.${k}`, `${k} is a number from 0 to 1`);
}

/** Issues as lines, `path: message`. */
export const formatStyleIssues = (issues: StyleIssue[]) => issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('\n');

/** Every library model id the style names, with where: for checking them against library/models. */
export function styleModelRefs(style: HomeStyle): { path: string; id: string }[] {
  const out: { path: string; id: string }[] = [];
  for (const [k, id] of Object.entries(style.lamps)) if (id) out.push({ path: `lamps.${k}`, id });
  for (const [k, id] of Object.entries(style.models)) if (id) out.push({ path: `models.${k}`, id });
  return out;
}

/** The model ids of a style that are not among `known`, as issues. */
export const missingModels = (style: HomeStyle, known: ReadonlySet<string>): StyleIssue[] =>
  styleModelRefs(style).filter((r) => !known.has(r.id)).map((r) => ({ path: r.path, message: `no library model '${r.id}'` }));

/** A room kind's surfaces: its own, and `default` for the rest. */
export function surfacesFor(style: HomeStyle, kind: RoomKind): Required<RoomSurfaces> {
  return { ...style.rooms.default, ...(kind === 'default' ? {} : style.rooms[kind] ?? {}) } as Required<RoomSurfaces>;
}

/** A room kind's window covering: its own, else `default`, else none. */
export const coveringFor = (style: HomeStyle, kind: RoomKind): CoveringType | 'none' => style.windows[kind] ?? style.windows.default ?? 'none';

// the first that matches wins: a "kids' bathroom" is a bathroom, a "kitchen and dining" a kitchen
const KIND_WORDS: [RoomKind, string][] = [
  ['bathroom', "bath|bathroom|shower|wc|toilet|lavatory|powder room|ensuite|en-suite|wet room|bad|badrum|dusch|duschrum|toa|toalett|tvättrum"],
  ['utility', "utility|laundry|boiler|plant room|tvättstuga|grovkök|pannrum|förråd|storage|store"],
  ['kitchen', "kitchen|kitchenette|kök|kokvrå|pentry"],
  ['child', "child|children|kid|kids|kid's|kids'|nursery|play room|playroom|barn|barnrum|barnens|lekrum"],
  ['bedroom', "bedroom|bed room|master|guest|guest room|sovrum|gästrum|gäst"],
  ['dining', "dining|dining room|matsal|matrum"],
  ['office', "office|study|den|work room|workroom|kontor|arbetsrum"],
  ['hall', "hall|hallway|entrance|entry|porch|landing|corridor|passage|vestibule|farstu|entré|korridor|tambur|vindfång"],
  ['living', "living|living room|lounge|sitting room|family room|tv room|vardagsrum|allrum|salong|sällskapsrum"],
];
const KIND_RES: [RoomKind, RegExp][] = KIND_WORDS.map(([k, w]) => [k, new RegExp(`(?<![\\p{L}\\d])(${w.replace(/ /g, '\\s*')})(?![\\p{L}\\d])`, 'u')]);

/** What kind of room this is, from its key, name and Home Assistant area (English or Swedish words); `default` if none fits. */
export function roomKindOf(room: { key?: string; name?: string; area?: string }): RoomKind {
  const text = [room.name, room.key, room.area].filter((s): s is string => typeof s === 'string').join(' ').toLowerCase().replace(/[_]+/g, ' ');
  for (const [kind, re] of KIND_RES) if (re.test(text)) return kind;
  return 'default';
}
