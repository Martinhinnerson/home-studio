// What can be painted on a thing, and the key each part's colour is written under (#994, #996). One list for the Paint
// tool, Properties and agents.
//
//   paintParts(piece, model?) -> [{ part, label, key, now, also? }]
//
//   piece  the thing as the house file has it, merged with its component (`wholePiece` does that)
//   model  what its model is made of. Worked out here for kit, library and house models. Give it (`ownModelData`) for a
//          .glb file of the house's own, which has to be read first; without it such a file counts as one part, `frame`.
//
//   The main part comes first: it is the one a click with Paint colours. An empty list: nothing on it takes a colour.
//   part   which part: a role of a model (`frame`, `fabric`, `metal` ...) or the key itself on a built-in shape
//   label  what to call it, in English. Nothing shows it yet: who does gives each a text to translate ("Leaves" and
//          "Frame" are other things elsewhere in the interface: a door's leaves, a door's frame)
//   key    the key of the piece that colours it now. `material` paints the main part of most things, but a part's own key
//          wins over it, also when the component gives it, and `bedding` and `legs` stand for more than one part
//   now    the material or colour it is drawn with; undefined when only the model's file knows
//   also   other keys to write with it: a model that keeps its own materials gets `keep_materials: painted`, which means
//          "the model's own materials, but for the parts this piece names" (#995)
//   unseen part keys the piece has that never showed, as the model kept its own materials. With that mark they would:
//          they are taken off the piece in the same step. One its component gives stays there, so the piece gets the
//          model's own colour for it (`[key, colour]`, the colour when it is known)
//
// `paintKeys(part, material)` gives the keys to write on the piece. Never write them on the component: others use it.
// Lamps are not in here: their colour is the light's.
import table from '../../library/paint-parts.json';
import modelIndex from '../../library/models/index.json';
import { drawnFromModel, LIB, lampLink, notPaint, PAINT_KEYS } from '../geom/furniture.ts';
import { hasWallUnits } from '../geom/furniture-built-in.ts';
import { unitOf } from '../geom/kitchen-unit.ts';
import type { Item } from './spec.ts';
import { ROLE_DEFAULT, type Loaded } from '../geom/furniture-library.ts';
import { applyComponent, resolveComponents } from './components.ts';
import { HOUSE_MODEL, type ModelSpec } from './model-spec.ts';
import { FEATURE_TYPES } from './site-features.ts';

export interface PaintPart { part: string; label: string; key: string; now: string | undefined; also?: Record<string, string>; unseen?: [key: string, colour?: string][] }
export interface ModelData {
  /** its parts, the main one first, each with its own colour when that is known */
  parts: [role: string, colour?: string][];
  /** the part that `material` paints, when the model says so itself */
  main?: string;
  /** it is drawn with its own materials unless the piece says otherwise */
  keep?: boolean;
  /** for a model that keeps its own: the parts it has when the piece paints it all the same (`keep_materials: false`). They
   *  are the roles of its materials, not the keys in `parts` */
  roles?: string[];
}
type Piece = Record<string, any>;

const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const has = (v: unknown) => v !== undefined && v !== null;

/** The piece with what its component gives it. */
export function wholePiece(piece: Piece, raw: any): Piece {
  if (typeof piece?.component !== 'string') return piece;
  const r = applyComponent(piece, resolveComponents(raw?.components).defs, 'thing');
  return 'item' in r ? r.item : piece;
}

interface LibModel { model: string; keep_materials?: boolean; roles?: Record<string, string> }
let library: Map<string, LibModel> | null = null;
/** What a kit, library or house model is made of; undefined for a file of the house's own and for no model at all. */
export function modelData(model: string, models?: Record<string, ModelSpec> | null): ModelData | undefined {
  if (model.startsWith(HOUSE_MODEL)) {
    const id = model.slice(HOUSE_MODEL.length), spec = models && Object.hasOwn(models, id) ? models[id] : undefined;
    if (!spec?.parts?.length || !spec.materials) return { parts: [] };                  // drawn as a box that says so
    const parts = new Map<string, string>();
    for (const m of [spec.materials[spec.parts[0]!.material], ...Object.values(spec.materials)]) if (m?.role && !parts.has(m.role)) parts.set(m.role, String(m.color ?? ''));
    return { parts: [...parts].map(([role, c]) => [role, c || undefined]) };
  }
  const line = Object.hasOwn(table, model) ? (table as Record<string, string>)[model] : undefined;
  if (line === undefined) return undefined;
  const parts = line.split(' ').filter(Boolean).map((p) => p.split('=') as [string, string?]);
  library ??= new Map((modelIndex.models as unknown as LibModel[]).map((m) => [m.model, m]));
  const lib = library.get(model);
  const main = parts[0]?.[0].endsWith('*') ? parts[0][0].slice(0, -1) : undefined;
  return { parts: parts.map(([p, c]) => [p.replace('*', ''), c]), ...(main ? { main } : {}), ...(lib?.keep_materials ? { keep: true, roles: [...new Set(Object.values(lib.roles ?? {}).map((r) => r.replace(/_dark$/, '')))].filter((r) => r in ROLE_DEFAULT) } : {}) };
}

/** The same for a .glb file of the house's own, once it is read (furniture-library.ts, load). */
export function ownModelData(l: Pick<Loaded, 'unit' | 'own' | 'roles'>): ModelData {
  const size = new Map<string, number>(), colour = new Map<string, string>();
  for (const [m, g] of l.unit.groups) { const r = l.roles.get(m)!.replace(/_dark$/, ''); size.set(r, (size.get(r) ?? 0) + g.pos.length); }
  if (l.roles.size === 1) for (const m of l.own.groups.keys()) { colour.set([...size.keys()][0]!, m.color); break; }
  return { parts: [...size.keys()].filter((r) => r in ROLE_DEFAULT).sort((a, b) => size.get(b)! - size.get(a)!).map((r) => [r, colour.get(r)]) };
}

// ---- built-in shapes: what `material` is when it is left out, and the keys of their other parts (furniture-shapes.ts,
// furniture-built-in.ts, heating.ts, kitchen-unit.ts, boats.ts, tree-shapes.ts) -------------------------------------
const PLAIN: Record<string, string> = {
  box: 'white', cylinder: 'white', sofa: 'fabric', armchair: 'fabric_warm', bed: 'oak', table: 'oak', round_table: 'oak', chair: 'grey', desk: 'white', wardrobe: 'white',
  closet: 'white', bookcase: 'white', sideboard: 'white', kitchen: 'cabinet', island: 'cabinet', kitchen_unit: 'cabinet', fridge: 'white', washer: 'white', dryer: 'white',
  dishwasher: 'white', oven: 'white', toilet: 'porcelain', washbasin: 'porcelain', bathtub: 'porcelain', shower: 'floor_tiles', speaker: 'black', radiator: 'white', rug: 'rug',
  piano: 'black', car: 'black', tree: 'leaves', bush: 'hedge', paving: 'pavers', fence: 'fence', water: 'pond', flowerbed: 'soil', planter: 'decking', parasol: 'fabric_light',
  trampoline: '#3f7cc4', mailbox: '#2f5f8f', shed: 'boards', stones: 'stone', pergola: 'timber', hedge: 'hedge', sport_boat: 'white', small_motorboat: 'white',
  wood_stove: '#26272a', fireplace: 'render', tiled_stove: 'porcelain', sauna_heater: 'steel', sauna_bench: '#d9b98a', water_heater: 'white', wall_heat_pump: 'white',
};
const MORE: Record<string, [key: string, label: string, now?: string][]> = {
  bed: [['bedding', 'Bedding', 'bedding']], chair: [['legs', 'Legs', 'oak']], closet: [['frame', 'Body', 'white']],
  kitchen: [['worktop', 'Worktop', 'worktop']], island: [['worktop', 'Worktop', 'worktop']], shed: [['roof', 'Roof', 'roof_tiles'], ['door', 'Door', 'white']],
  sport_boat: [['stripe', 'Stripe'], ['fabric', 'Cushions']], small_motorboat: [['stripe', 'Stripe'], ['fabric', 'Cushions']],
};
const FRONTS = new Set(['closet', 'kitchen', 'island', 'kitchen_unit']);

function shapeParts(it: Piece, type: string): PaintPart[] {
  const part = (key: string, label: string, now?: string): PaintPart => ({ part: key, label, key, now: text(it[key]) ?? now });
  if (type === 'kitchen_unit') {
    const unit: string = unitOf(it), bare = it.worktop === 'none' || it.worktop === false;
    if (unit === 'worktop') return bare ? [] : [part('worktop', 'Worktop', 'worktop')];
    if (unit === 'plinth') return [part('material', 'Plinth', 'black')];
    if (unit === 'panel') return [part('material', 'Panel', 'cabinet')];
    const open = unit.endsWith('_open'), fronts = part('material', open ? 'Body' : 'Fronts', 'cabinet');
    const top = unit.startsWith('base_') && !bare ? [part('worktop', 'Worktop', 'worktop')] : [];
    return [fronts, ...top, ...(open ? [] : [part('frame', 'Body', fronts.now), ...(it.handle === 'none' ? [] : [part('metal', 'Handles', 'steel')])])];
  }
  if (type === 'parts') {
    const list = (Array.isArray(it.parts) ? it.parts : []) as Piece[];
    return list.some((p) => !has(p?.material)) ? [part('material', 'All of it', 'white')] : [];
  }
  let now: string | undefined = PLAIN[type];
  if (!now) return [];
  if (type === 'tree' || type === 'bush') {
    const shape = String(it.shape ?? '');
    if (shape === 'conifer' || shape === 'column') now = 'conifer'; else if (shape === 'pine') now = 'pine_needles'; else if (shape === 'grass') now = 'grass_tall';
    else if (type === 'bush' && shape !== 'ball' && Array.isArray(it.greens) && it.greens.length) return [];        // its greens are a list
  }
  const more = (MORE[type] ?? []).map(([key, label, d]) => part(key, label, d));
  if (type === 'kitchen' && hasWallUnits(it as Item)) more.unshift(part('upper_material', 'Wall units', text(it.material) ?? now));     // #1000
  if (type === 'pergola' && has(it.roof) && it.roof !== 'slats' && it.roof !== 'glass') more.push(part('cover', 'Roof', 'roof_metal'));
  return [part('material', FRONTS.has(type) ? 'Fronts' : more.length ? 'Main part' : 'All of it', now), ...more];
}

// ---- things drawn from a model ------------------------------------------------------------------------------------
const ROLE_LABEL: Record<string, string> = { frame: 'Frame', fabric: 'Fabric', soft: 'Light parts', metal: 'Metal', soft_metal: 'Body', dark: 'Dark parts', glass: 'Glass', plant: 'Leaves', lamp: 'Lamp shade' };
/** Better words for some kinds of things: by its type, else by its model's name. */
const NAMES: [RegExp, Record<string, string>][] = [
  [/sofa|armchair|chair|stool|bench|pouffe|footstool/, { metal: 'Legs', frame: 'Legs', soft: 'Cushions' }],
  [/bed(?!side|ding)|cot|mattress/, { soft: 'Bedding', fabric: 'Blanket' }],
  [/kitchen(cabinet|bar)|cabinet|wardrobe|sideboard|chest|dresser|drawer|bookcaseclosed|dishwasher|oven/, { frame: 'Fronts', metal: 'Handles' }],
  [/toilet|bath|basin|shower|washstand/, { soft: 'Porcelain' }],
  [/plant|(^|-)pots?(-|$)/, { frame: 'Pot', soft: 'Pot', dark: 'Soil' }],
];

function modelParts(piece: Piece, type: string, m: ModelData): PaintPart[] {
  // on what grows `plant` says which plant it is: its leaves have no key of their own there
  let it = piece;
  const grows = notPaint(piece, 'plant');
  if (grows && has(it.plant)) { const { plant: _, ...rest } = it; it = rest; }
  const model = text(it.model), house = !!model?.startsWith(HOUSE_MODEL);
  // an appliance without a model of its own is a library piece that is painted (furniture.ts, APPLIANCE_MODELS)
  const appliance = !model && ['dryer', 'dishwasher', 'oven'].includes(type), plain = appliance || !m.keep;
  const own = it.keep_materials === true || it.keep_materials === 'painted' || (it.keep_materials !== false && !plain);
  const entry = model && ['dryer', 'dishwasher', 'oven'].includes(type) ? undefined : LIB[type];
  // the parts it is drawn with: the same order, and what only one of the two lists has left out or last
  const listed = m.parts.map(([r]) => r), roles = own || !m.roles ? listed : [...listed.filter((r) => m.roles!.includes(r)), ...m.roles.filter((r) => !listed.includes(r))], of = m.main ?? entry?.[2] ?? (house ? roles[0] : 'frame');       // what `material` paints
  const main = roles.includes(of!) && (m.main || entry) ? of! : roles[0];
  const marked = own && !house, look = new Map(m.parts.map(([r, c]) => [r, c] as const)), out: PaintPart[] = [], taken = new Set<string>();
  // keys that do nothing while the model keeps its own materials are no colours of the piece
  const adds = marked && it.keep_materials !== 'painted';
  const unseen = adds ? [...PAINT_KEYS, 'legs', 'bedding'].filter((k) => has(it[k]) && !notPaint(it, k)).map((k): [string, string?] => [k, look.get(k === 'legs' ? 'frame' : k === 'bedding' ? 'soft' : k)]) : [];
  if (unseen.length) it = Object.fromEntries(Object.entries(it).filter(([k]) => !unseen.some(([u]) => u === k)));
  const names = NAMES.find(([re]) => re.test((LIB[type] ? type : String(model ?? type).replace(/^(lib|house):/, '')).toLowerCase()))?.[1];
  for (const role of main ? [main, ...roles.filter((r) => r !== main)] : []) {
    const dark = role.endsWith('_dark');
    if (role === 'lamp' && lampLink(it.lamp)) continue;                       // `lamp:` says which light it is
    if (dark && role !== of && roles.includes(role.slice(0, -5))) continue;   // follows the part it is a shade of
    const base = dark && role !== of ? role.slice(0, -5) : role;
    const legs = has(it.legs) && (base === 'frame' || base === 'metal'), linen = has(it.bedding) && base === 'soft';
    const painted = base === of && !marked && !has(it[base]) && !legs && !linen;
    const key = legs ? 'legs' : linen ? 'bedding' : painted || dark && role === of ? 'material' : base;
    if (taken.has(key) || key === 'plant' && grows) continue;
    taken.add(key);
    const kept = own || house && it.keep_materials !== false;
    const plainNow = (!m.main ? entry?.[3][base] : undefined) ?? (m.keep ? undefined : look.get(role)) ?? ROLE_DEFAULT[base];
    out.push({ part: role, label: key === 'legs' ? 'Legs' : (role === main && names?.[base] === 'Legs' ? undefined : names?.[base]) ?? ROLE_LABEL[base] ?? 'Frame', key, now: text(it[key]) ?? (kept ? look.get(role) : plainNow),
      ...(adds ? { also: { keep_materials: 'painted' } } : {}), ...(unseen.length ? { unseen } : {}) });
  }
  return out;
}

/** The parts of a thing that take a colour, the main one first: see the top of this file.
 *  `models`: the house's own models. `style`: the house's `defaults.furniture`. */
export function paintParts(piece: Piece, opts: { model?: ModelData; models?: Record<string, ModelSpec> | null; style?: unknown; feature?: boolean } = {}): PaintPart[] {
  const type = String(piece.type || 'box');
  if (opts.feature) {                                                         // site.features: paths, decks, fences ...
    const def = Object.hasOwn(FEATURE_TYPES, type) ? FEATURE_TYPES[type as keyof typeof FEATURE_TYPES] : null;
    if (!def) return [];
    const now = text(piece.material) ?? def.material, deck = type === 'deck' || type === 'terrace';
    const rim = { wall: ['Cap', 'concrete'], water: ['Edge', 'stone'], pool: ['Edge', 'stone'] }[type as 'wall'];
    return [{ part: 'material', label: deck ? 'Top' : 'All of it', key: 'material', now }, ...(deck ? [{ part: 'sides', label: 'Sides', key: 'sides', now: text(piece.sides) ?? now }] : []),
      ...(rim && piece.rim !== false && piece.rim !== null ? [{ part: 'rim', label: rim[0]!, key: 'rim', now: text(piece.rim) ?? rim[1] }] : [])];
  }
  if (type === 'import') return [];                                           // a file brought in as it is
  if (!drawnFromModel(piece, opts.style)) return shapeParts(piece, type);
  const pick: string | ((w: number, d: number) => string) = text(piece.model) ?? LIB[type]![0];
  const model = typeof pick === 'function' ? pick(Number(piece.size?.[0] ?? LIB[type]![1]?.[0] ?? 1), 1) : pick;
  return modelParts(piece, type, opts.model ?? modelData(model, opts.models) ?? { parts: [['frame']] });
}

/** What to write on the piece to give a part this material. */
export const paintKeys = (part: PaintPart, material: string): Record<string, string> => ({ [part.key]: material, ...part.also });
