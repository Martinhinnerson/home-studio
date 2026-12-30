// Furniture, devices and garden things (a port of ha-home-studio the old Blender builder's blender/
// furniture.py). Each item is {type, at: [x, y], rot (degrees, counter-clockwise), size: [width,
// depth(, height)], material, name, z (its base above the floor)}. At rot 0 a piece's width runs
// east-west and its front faces north (+y); `at` is its centre. Things that follow Home Assistant (a
// TV that glows while playing, a washing machine that runs) are the same items with an `entity` and
// a `kind`.
//
// Many types are drawn with a model from the Kenney Furniture Kit (LIB below), painted with the
// item's materials. `style: simple` (or `defaults: {furniture: simple}`) keeps the plain built-in
// shapes. `model:` places a kit model by name, a library model (`lib:<id>`) or a .glb file of the
// house's own, stretched to the item's size. `type: import` brings in every object of a .glb as it
// is (see importModel).

import { Mesh, type V3 } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { SceneNode } from './scene.ts';
import type { Floor, House, Item } from '../core/spec.ts';
import type { ReadFile } from '../io/contracts.ts';
import { readGlb } from '../io/glb-read.ts';
import { B, GROUND_TYPES, TYPES, sz } from './furniture-shapes.ts';
import type { RunTop } from './kitchen-unit.ts';
import { closetSensorNodes } from './furniture-built-in.ts';
import { drape } from './terrain-drape.ts';
import { flueOf, HAS_FLUE, HEATING_SIZES, type Flue } from './heating.ts';
import { groundAt, type TerrainGrid } from './terrain.ts';
import { load, place, placeSpec } from './furniture-library.ts';
import { HOUSE_MODEL, type ModelSpec } from '../core/model-spec.ts';
import { pieceKind } from '../core/device-looks.ts';
import { matureYears } from '../core/plantings.ts';
import { isPlantType } from '../core/plant-identity.ts';
import { freshNode, holdNodes, trianglesOf, type BuildKeep } from './keep.ts';

export { TYPES, GROUND_TYPES } from './furniture-shapes.ts';

export interface ThingContext {
  house: House;
  floor: Floor | null;   // the floor it stands on (the garden: the base floor, or null)
  z: number;             // that floor's level
  zBase: number;         // where the item's base is, relative to the floor (the garden: grade - floor z)
  ground: boolean;       // in the garden (site.outdoor): the viewer treats it as the garden whatever its type
  mats: Materials;
  readFile: ReadFile;
  terrain?: TerrainGrid;  // the sloped ground, for garden paving that drapes on it (#180)
  /** The ceiling over a point of the floor, above the floor (a fire's flue goes up to it, #879). */
  ceiling?: (x: number, y: number) => number;
  flue?: Flue;            // this thing's, already worked out
}

type Pick = string | ((w: number, d: number) => string);

/** type: [kit model (or a choice by width and depth), default size, the role `material` paints, default materials per role] */
export const LIB: Record<string, [Pick, V3 | null, string, Record<string, string>]> = {
  sofa: ['loungeDesignSofa', [2.2, 0.9, 0.8], 'fabric', { fabric: 'fabric', metal: 'black' }],
  armchair: ['loungeDesignChair', [0.85, 0.85, 0.8], 'fabric', { fabric: 'fabric_warm', metal: 'black' }],
  bed: [(w) => (w >= 1.2 ? 'bedDouble' : 'bedSingle'), [1.6, 2.05, 0.75], 'frame', { frame: 'oak', fabric: 'fabric_light', soft: 'bedding', metal: 'steel' }],
  table: ['table', [1.6, 0.9, 0.74], 'frame', { frame: 'oak' }],
  chair: ['chairModernCushion', [0.44, 0.46, 0.88], 'fabric', { fabric: 'grey', metal: 'black' }],
  desk: ['desk', [1.4, 0.7, 0.74], 'frame', { frame: 'white', metal: 'black' }],
  wardrobe: ['bookcaseClosedDoors', [1.2, 0.6, 2.2], 'frame', { frame: 'white', metal: 'steel' }],
  sideboard: ['cabinetTelevisionDoors', [1.6, 0.45, 0.6], 'frame', { frame: 'white', metal: 'steel' }],
  fridge: ['kitchenFridgeLarge', [0.6, 0.62, 1.85], 'soft_metal', { soft_metal: 'white', dark: 'grey' }],
  washer: ['washer', [0.6, 0.6, 0.85], 'soft_metal', { soft_metal: 'white', soft: 'white', metal: 'steel' }],
  toilet: ['toilet', [0.38, 0.62, 0.8], 'soft', { soft: 'porcelain', soft_metal: 'porcelain', dark: 'steel' }],
  washbasin: ['bathroomSink', [0.6, 0.45, 0.9], 'soft', { soft: 'porcelain', soft_metal: 'porcelain' }],
  bathtub: ['bathtub', [1.7, 0.75, 0.55], 'soft', { soft: 'porcelain', soft_metal: 'porcelain', dark: 'steel' }],
  plant: ['pottedPlant', null, 'plant', { plant: 'plant', frame: 'pot' }],
  dryer: ['dryer', [0.6, 0.6, 0.85], 'soft_metal', { soft_metal: 'white', soft: 'white', metal: 'steel' }],
  dishwasher: ['lib:dishwasher-front', HEATING_SIZES.dishwasher!, 'frame', { frame: 'white' }],
  oven: ['lib:oven-cabinet', HEATING_SIZES.oven!, 'frame', { frame: 'white', dark: 'black' }],
};

/** Appliances drawn from a model of the kit or the library (#880). Their entry in LIB is for the thing without a
 *  `model:` of its own: with one it is painted and sized as before they were types. */
const APPLIANCE_MODELS = new Set(['dryer', 'dishwasher', 'oven']);
const libEntry = (t: string, model: unknown) => (model && APPLIANCE_MODELS.has(t) ? undefined : LIB[t]);

/** Keys a device passes on to the viewer (extra data some kinds use). */
export const DEVICE_KEYS = ['presence', 'lock', 'navigate', 'tap', 'boost', 'hot_water', 'supply', 'label', 'activity', 'location', 'tilt',
  'alert', 'alert_text', 'steam', 'remaining', 'status', 'lift', 'slide', 'dir', 'charging',
  'soc', 'power', 'progress', 'tags'];

/** Keys that say what a thing is to the viewer, passed on as they are: `role` (stairs, window, walls ...),
 *  `upper` (1: a part above the cut, shown with the walls at full height; 2: one that never fades),
 *  `shell` (part of the floor's outside, shown from outside), `ceiling`, `stretch` (a door leaf's height in the
 *  views with walls at full height, as a factor). */
export const VIEWER_KEYS = ['role', 'upper', 'shell', 'ceiling', 'stretch'];

/** Keys that are a type's own option, so not the viewer key of the same name (a kitchen's `upper: true` is "has wall cabinets"). */
const OWN_OPTIONS: Record<string, string[]> = { kitchen: ['upper'] };

export const PAINT_KEYS = ['frame', 'fabric', 'soft', 'metal', 'dark', 'glass', 'plant', 'soft_metal', 'lamp'];

/** An item's `lamp:` is a link when it is a light entity id (`light.hall`), else the paint of the `lamp` role
 *  (a material name or a colour: `lamp: porcelain`, `lamp: "#eee"`). Neither a material nor a colour starts with `light.`. */
export function lampLink(v: unknown): string | null {
  return typeof v === 'string' && /^light\.[A-Za-z0-9_]+$/.test(v.trim()) ? v.trim() : null;
}

export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
}

/** The item's paint per role: its `material` (the main role) and its role keys. */
/** Whether this key of the item is no colour: `lamp` when it names a light, `plant` on what grows, where it says which plant
 *  it is (#1014, src/core/plant-identity.ts). */
export const notPaint = (it: { type?: unknown; [k: string]: unknown }, key: string): boolean => (key === 'lamp' && !!lampLink(it.lamp)) || (key === 'plant' && isPlantType(it.type));

function paintOf(it: Item, role: string, base: Record<string, string> = {}): Record<string, string> {
  const paint: Record<string, string> = { ...base };
  if (it.material !== undefined) paint[role] = String(it.material);
  for (const r of PAINT_KEYS) if (it[r] !== undefined && !notPaint(it, r)) paint[r] = String(it[r]);   // e.g. frame: walnut, fabric: "#556677"
  if (it.bedding !== undefined) paint.soft = String(it.bedding);
  if (it.legs !== undefined) paint.frame = paint.metal = String(it.legs);          // a chair's or sofa's legs, wood or metal
  return paint;
}

/** Whether an item's own size gives all three: width, depth and height. */
export const fullSize = (size: unknown): boolean => Array.isArray(size) && size.length > 2;

/** The size an item drawn from a model has when it writes none (or only some of its numbers), and where that
 *  comes from. `libSize`: a library model's real size (its model.json), when `model` is lib:. */
export function defaultSize(t: string, it: { model?: unknown; r?: unknown; size?: unknown }, libSize?: ArrayLike<unknown> | null): { size: V3; from: 'catalogue' | 'model' | 'built-in' } {
  // a library piece takes the sizes its own size does not give from its model: a rug of size [2.4, 1.6] keeps the rug's height (#987)
  if (typeof it.model === 'string' && it.model.startsWith('lib:') && !fullSize(it.size) && libSize) return { size: Array.from(libSize, Number) as V3, from: 'model' };
  if (t === 'plant' && !it.size) {
    const r = Number(it.r ?? 0.16);
    return { size: [r * 2.4, r * 2.4, r * 4.6], from: 'catalogue' };
  }
  const own = libEntry(t, it.model)?.[1];
  return own ? { size: own, from: 'catalogue' } : { size: [1.0, 0.5, 0.8], from: 'built-in' };
}

/** Whether an item is drawn from a model (LIB, or its own `model`) and not as a built-in shape. */
export function drawnFromModel(it: { type?: unknown; model?: unknown; style?: unknown }, houseStyle?: unknown): boolean {
  const style = (it.style as string | undefined) ?? (houseStyle as string | undefined) ?? 'library';
  return Boolean(it.model) || (style === 'library' && String(it.type || 'box') in LIB);
}

/** The item's own paint on a house model, per role. `material` paints the type's main role when the model has it, else
 *  the role of its first part. */
export function modelPaint(it: Item, t: string, spec: ModelSpec): Record<string, string> {
  const roles = new Set(Object.values(spec.materials).map((m) => m.role));
  const main = LIB[t]?.[2], role = main && roles.has(main as never) ? main : spec.materials[spec.parts[0].material].role;
  return paintOf(it, role);
}

/** `model: house:<id>` (#418). A model the house does not have (or that is not valid: normalize warns) is drawn as a
 *  magenta box of the item's size, so the rest of the house still builds. */
function houseModel(mesh: Mesh, it: Item, t: string, model: string, ctx: ThingContext): void {
  const id = model.slice(HOUSE_MODEL.length);
  const models = ctx.house.models ?? {};
  const spec: ModelSpec | undefined = Object.hasOwn(models, id) ? models[id] : undefined;
  if (!spec) {
    console.warn(`${it.src}: this house has no valid model '${id}' under models:; drawn as a magenta box`);
    const [w, d, h] = sz(it, 0.5, 0.5, 0.5);
    mesh.box(-w / 2, -d / 2, w / 2, d / 2, 0, h ?? 0.5, ctx.mats.get('#ff00ff'));
    return;
  }
  const [w, d, h0] = sz(it, spec.size[0], spec.size[1], spec.size[2]);
  const h = h0 ?? (w / spec.size[0]) * spec.size[2];
  placeSpec(mesh, spec, [w, d, h], modelPaint(it, t, spec), ctx.mats, it.keep_materials !== false, lampLink(it.lamp) ?? undefined);
}

/** Draw the item with a model (from LIB or its own `model`) into `mesh`; false when it has none. For a
 *  house's own model file: where the file's origin is, in the item's coordinates (else null). */
async function library(mesh: Mesh, it: Item, t: string, ctx: ThingContext): Promise<false | V3 | null> {
  const entry = libEntry(t, it.model);
  let model: Pick | undefined = (it.model as string | undefined) || entry?.[0];
  if (!model) return false;
  if (typeof model === 'string' && model.startsWith(HOUSE_MODEL)) { houseModel(mesh, it, t, model, ctx); return null; }
  const libSize = typeof model === 'string' && model.startsWith('lib:') && !fullSize(it.size) ? (await load(model, ctx.readFile)).info?.size : undefined;
  const { size } = defaultSize(t, it, libSize);
  const [w, d, h0] = sz(it, size[0], size[1], size[2]);
  if (typeof model === 'function') model = model(w, d);
  const l = await load(model, ctx.readFile);
  const h = h0 ?? (w / (l.ext[0] || 1)) * l.ext[2];              // keep the model's proportions
  // a library piece that says which part `material` paints (#937) has colours of its own, whatever type it is placed as
  const own = typeof l.info?.main === 'string' ? l.info.main : null;
  // `keep_materials: painted` (#995): the file's own colours, except the parts this item names by key (never `material`, which
  // such a model has not shown before: an old one in a house file must not start to)
  const painted = it.keep_materials === 'painted';
  const paint = painted ? paintOf({ ...it, material: undefined }, '') : own ? paintOf(it, own) : paintOf(it, entry?.[2] ?? 'frame', entry?.[3]);
  const ownFile = /\.(glb|gltf)$/i.test(model) && !model.startsWith('lib:');
  // a library model that came in with its own materials (model.json: keep_materials) keeps them unless the item says `keep_materials: false`;
  // its plain "Glow" material becomes the glow of the item's `lamp: light.x`
  // an appliance drawn from a library model is white unless it says otherwise, not the model's own dark fronts
  const keep = it.keep_materials === undefined ? l.info?.keep_materials === true && !(APPLIANCE_MODELS.has(t) && !it.model) : painted ? 'painted' : it.keep_materials === true;
  const box: [number, number, number, number, number, number] = t === 'dishwasher' && !it.model ? dishwasherCarcass(mesh, w, d, h, ctx.mats) : [-w / 2, -d / 2, w / 2, d / 2, 0, h];
  // the library's oven cabinet has its door on the side the others have their right end: it is turned a quarter
  const turned = t === 'oven' && !it.model, into = turned ? new Mesh() : mesh;
  const origin = place(into, l, model, turned ? [-d / 2, -w / 2, d / 2, w / 2, 0, h] : box, paint, typeof it.facing === 'string' ? it.facing : undefined, ctx.mats, keep, ownFile, lampLink(it.lamp) ?? undefined);
  if (turned) {
    mesh.add(into, [0, 0, 0], 90);
    mesh.hcyl(0, d / 2 + 0.012, h * 0.6, 0.01, w * 0.7, ctx.mats.get('steel'), 'x', 12);   // the oven's handle
  }
  return ownFile ? origin : null;
}

/** The library's dishwasher is the front panel of a built-in one: a cabinet behind it, a toe kick and a handle make
 *  it a whole appliance. Returns the box the front goes in. */
function dishwasherCarcass(mesh: Mesh, w: number, d: number, h: number, mats: Materials): [number, number, number, number, number, number] {
  const plinth = Math.min(0.09, h * 0.12), back = d / 2 - 0.06;
  mesh.box(-w / 2, -d / 2, w / 2, back - 0.05, 0, plinth, mats.get('door_dark'));
  mesh.box(-w / 2, -d / 2, w / 2, back, plinth, h, mats.get('white'));
  mesh.hcyl(0, d / 2 - 0.01, h - 0.08, 0.01, w * 0.7, mats.get('steel'), 'x', 12);
  return [-w / 2, back, w / 2, d / 2 - 0.02, plinth, h];
}

/** The item's type when nothing can draw it (no built-in shape, no `model`); else null. */
export function unknownType(item: Record<string, unknown>): string | null {
  const t = String(item.type || 'box');
  return t === 'import' || t in TYPES || item.model ? null : t;
}

/** One furniture, device or garden item. Pergolas (and items with `exterior: true`) go to the
 *  outside view only. */
export async function buildThing(item: Item, ctx: ThingContext): Promise<{ nodes: SceneNode[]; exterior?: SceneNode[] }> {
  const t = item.type || 'box';
  if (t === 'import') return importModel(item, ctx);
  if (unknownType(item) !== null) {
    throw new Error(`${item.src}: unknown furniture type '${t}' (one of ${Object.keys(TYPES).sort().join(', ')})`);
  }
  const it: Item = { ...item };
  if (it.rect && !it.at) {                              // paving, rugs ...: a rectangle instead of at + size
    const [x0, y0, x1, y1] = it.rect.map(Number);
    it.at = [(x0 + x1) / 2, (y0 + y1) / 2];
    it.size = [Math.abs(x1 - x0), Math.abs(y1 - y0), ...((it.size as number[] | undefined) ?? []).slice(2)];
  }
  const name = (it.name as string | undefined) || capitalize(t.replace(/_/g, ' '));
  const exterior = Boolean(it.exterior ?? t === 'pergola');
  const mesh = new Mesh();
  const useLib = drawnFromModel(it, ctx.house.defaults?.furniture);
  const drawn = useLib ? await library(mesh, it, t, ctx) : false;
  if (drawn === false) {
    const builder = new B(mesh, ctx.mats);
    if (HAS_FLUE.has(t)) builder.flue = ctx.flue ?? flueOf(it, t, { ceiling: ctx.ceiling, walls: ctx.floor?.walls, zBase: ctx.zBase });
    TYPES[t](builder, it);
  }
  const at = (it.at ?? [0, 0]) as number[];
  if (t === 'paving' && ctx.terrain && drawn === false) {        // #180: garden paving is laid on the slope, as `site.features` paving is
    const g = ctx.terrain, flat = ctx.z + ctx.zBase + Number(it.z ?? 0), world = new Mesh(), draped = new Mesh();
    world.add(mesh, [Number(at[0]), Number(at[1]), 0], Number(it.rot ?? 0));
    drape(draped, world, g, (x, y) => groundAt(g, x, y) - (ctx.z + ctx.zBase));
    return { nodes: [{ name, mesh: draped, loc: [0, 0, flat], rot: 0, extras: { ...(item.src ? { src: item.src } : {}), role: 'ground_item', ...(it.uid ? { uid: it.uid } : {}) } }] };
  }
  // a house's own model file: the object's origin is the file's (the mesh in the file's own coordinates,
  // so what the viewer draws from them, a floor's or a roof's pattern, lies as it does in the file)
  let shift: V3 = [0, 0, 0];
  let body = mesh;
  if (drawn && Math.hypot(drawn[0], drawn[1], drawn[2]) > 1e-9) {
    body = new Mesh();
    body.add(mesh, [-drawn[0], -drawn[1], -drawn[2]]);
    const r = (Number(it.rot ?? 0) * Math.PI) / 180;
    shift = [drawn[0] * Math.cos(r) - drawn[1] * Math.sin(r), drawn[0] * Math.sin(r) + drawn[1] * Math.cos(r), drawn[2]];
  }
  const extras: Record<string, unknown> = {};
  if (item.src) extras.src = item.src;
  extras.role = ctx.ground || GROUND_TYPES.has(t) ? 'ground_item' : 'furniture';
  if (it.uid) extras.uid = it.uid;
  if ((it.run_top as RunTop | undefined)?.over) extras.over = (it.run_top as RunTop).over;     // a joined worktop: the cabinets under it (#944)
  // what it is to the viewer, when it is more than a thing (a model of stairs or of a window, a part above the cut)
  for (const k of VIEWER_KEYS) if (!OWN_OPTIONS[t]?.includes(k) && it[k] !== undefined && it[k] !== null && it[k] !== false) extras[k] = it[k];
  // a plant with a planting date grows in a simulated season (#326): when, and years to its mature size
  if ((t === 'tree' || t === 'bush' || t === 'hedge') && it.planted !== undefined && it.planted !== null) {
    extras.planted = String(it.planted);
    extras.mature = Number(it.mature_years ?? matureYears(t, it.shape as string | undefined));
  }
  // a lamp's fitting of its own (`lamp: light.x`, no device): tapped, it is that light
  const link = lampLink(it.lamp);
  if (!it.entity && link) extras.entity_id = link;
  const sensorDoors = t === 'closet' ? closetSensorNodes(it, ctx.mats, name, (m) => new B(m, ctx.mats)) : [];   // a closet's entity drives these doors, not the closet
  if (it.entity && !sensorDoors.length) {
    extras.entity_id = it.entity;
    // a Tech piece says what it is (#981); a car charger piece keeps what it was before unless the file says
    extras.kind = it.kind ?? (it.model !== 'lib:ev-charger' ? pieceKind(it.model) : undefined) ?? 'running';
    for (const k of DEVICE_KEYS) if (it[k] !== undefined && it[k] !== null) extras[k] = it[k];
  }
  const node: SceneNode = {
    name, mesh: body,
    loc: [Number(at[0]) + shift[0], Number(at[1]) + shift[1], ctx.z + ctx.zBase + Number(it.z ?? 0) + shift[2]],
    rot: Number(it.rot ?? 0),
    extras,
    ...(sensorDoors.length ? { children: sensorDoors } : {}),
  };
  return exterior ? { nodes: [], exterior: [node] } : { nodes: [node] };
}

type Built = { nodes: SceneNode[]; exterior?: SceneNode[] };

/** buildThing(), from an earlier build of this house when everything it reads is the same (#784): the item, the level
 *  and the height it stands at, whether it is in the garden, and (through keep.begin in build.ts) the house's
 *  materials, defaults, models and files. A thing that is made is made from those alone: buildThing is given nothing
 *  else of the house, so it cannot come to depend on what is not compared. Where the item is written (`src`) only
 *  labels its node, so a thing keeps its model when another is added or removed before it in the list. Paving laid on
 *  a slope is always made (it depends on the whole ground). */
export async function buildThingKept(item: Item, ctx: ThingContext, keep?: BuildKeep): Promise<Built> {
  if (!keep || ctx.terrain) return buildThing(item, ctx);
  const things = keep.kind<Built>('things');
  // an import names every object of its file after where the item is written: its `src` is an input like the rest
  const { src, ...rest } = item;
  const label = (item.type || 'box') !== 'import' && typeof src === 'string' && src !== '';
  // a fire's pipe reads the ceiling over it and the wall behind it, so where it ends is an input too
  const flue = HAS_FLUE.has(String(item.type)) && !item.model ? flueOf(item, String(item.type), { ceiling: ctx.ceiling, walls: ctx.floor?.walls, zBase: ctx.zBase }) : undefined;
  const inputs = { item: label ? rest : item, label, z: ctx.z, zBase: ctx.zBase, ground: ctx.ground, ...(flue ? { flue } : {}) };
  const slot = `${item.type}|${item.at}|${item.rect}|${ctx.ground ? '' : ctx.floor?.id}`;
  let hit = things.get(slot, inputs);
  if (!hit) {
    const only = { defaults: ctx.house.defaults, models: ctx.house.models } as House;
    let made: Built;
    // not from this alone (the item's own error, or a builder that has come to read more): from everything, and not kept
    try { made = await buildThing(item, { house: only, floor: null, z: ctx.z, zBase: ctx.zBase, ground: ctx.ground, mats: ctx.mats, readFile: ctx.readFile, flue }); }
    catch { return buildThing(item, ctx); }
    hit = things.put(slot, inputs, made, trianglesOf(made.nodes) + trianglesOf(made.exterior ?? []));
    holdNodes(hit.nodes);
    if (hit.exterior) holdNodes(hit.exterior);
  }
  const again = (list: SceneNode[]) => list.map((n) => freshNode(n, label ? src as string : undefined));
  return { nodes: again(hit.nodes), ...(hit.exterior ? { exterior: again(hit.exterior) } : {}) };
}

/** An object's name as in its model file ("Sofa.001" is "Sofa" again). */
export function baseName(n: string): string {
  const i = n.lastIndexOf('.');
  return i > 0 && /^\d+$/.test(n.slice(i + 1)) ? n.slice(0, i) : n;
}

export function slug(s: string): string {
  let out = String(s).toLowerCase();
  for (const [a, b] of [['å', 'a'], ['ä', 'a'], ['ö', 'o'], ['é', 'e'], ['ü', 'u'], ['ø', 'o'], ['æ', 'ae']]) out = out.split(a).join(b);
  return out.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

interface Place { move?: number[]; rot?: number; pivot?: number[]; entity?: string; kind?: string; steam?: boolean;
  remaining?: string; status?: string; alert?: string; alert_text?: string }

/** `{type: import, model: things.glb, exterior: false}`: every object in a .glb as it is, with its
 *  own materials, names and extras, at the floor's level (the file's z 0 is the floor). `place` and
 *  `drop` change single objects in it: `place: {name: {move: [dx, dy(, dz)], rot, pivot: [x, y],
 *  entity, kind ...}}` moves an object and turns it counter-clockwise about pivot (default: the
 *  middle of its footprint); `drop: [name ...]` leaves objects out. */
async function importModel(it: Item, ctx: ThingContext): Promise<{ nodes: SceneNode[]; exterior?: SceneNode[] }> {
  const path = String(it.model ?? '');
  let bytes: Uint8Array;
  try {
    bytes = await ctx.readFile(path);
  } catch {
    throw new Error(`${it.src}: model file not found: ${path}`);
  }
  const model = await readGlb(bytes, { name: path });
  const placeAll = (it.place ?? {}) as Record<string, Place>;
  const drop = new Set((it.drop ?? []) as string[]);
  const names = new Set(model.nodes.map((n) => baseName(n.name)));
  const missing = [...Object.keys(placeAll), ...drop].filter((n) => !names.has(n)).sort();
  if (missing.length) throw new Error(`${it.src}: no object ${missing.map((n) => `"${n}"`).join(', ')} in ${path.split('/').pop()}`);
  const out: SceneNode[] = [];
  for (const n of model.nodes) {
    const base = baseName(n.name);
    if (drop.has(base)) continue;
    const extras: Record<string, unknown> = { ...n.extras, src: `${it.src} "${base}"` };
    if (it.uid) extras.uid = `${it.uid}/${slug(base)}`;
    let mesh = n.mesh;
    const o = n.origin;
    let origin: V3 = [o[0], o[1], o[2]];
    const p = placeAll[base];
    if (p) {
      const mv = [...(p.move ?? []).map(Number), 0, 0, 0].slice(0, 3);
      const rot = Number(p.rot ?? 0);
      const moved = new Mesh();
      if (rot) {
        let px: number, py: number;
        if (p.pivot) [px, py] = p.pivot.map(Number);
        else {
          const bb = mesh.bounds();
          px = bb ? (bb.min[0] + bb.max[0]) / 2 : origin[0];
          py = bb ? (bb.min[1] + bb.max[1]) / 2 : origin[1];
        }
        const shifted = new Mesh();
        shifted.add(mesh, [-px, -py, 0]);
        moved.add(shifted, [px + mv[0], py + mv[1], mv[2]], rot);
        const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
        const dx = origin[0] - px, dy = origin[1] - py;
        origin = [px + dx * c - dy * s + mv[0], py + dx * s + dy * c + mv[1], origin[2] + mv[2]];
      } else {
        moved.add(mesh, [mv[0], mv[1], mv[2]]);
        origin = [origin[0] + mv[0], origin[1] + mv[1], origin[2] + mv[2]];
      }
      mesh = moved;
      if (p.entity) { extras.entity_id = p.entity; extras.kind = p.kind ?? 'running'; }
      if (p.steam) extras.steam = true;
      if (p.remaining) extras.remaining = p.remaining;
      if (p.status) extras.status = p.status;
      if (p.alert) { extras.alert = p.alert; if (p.alert_text) extras.alert_text = p.alert_text; }
    }
    // the node at its origin, its mesh relative to it
    const local = new Mesh();
    local.add(mesh, [-origin[0], -origin[1], -origin[2]]);
    out.push({ name: n.name, mesh: local, loc: [origin[0], origin[1], origin[2] + ctx.z], extras });
  }
  return it.exterior ? { nodes: [], exterior: out } : { nodes: out };
}
