// item.add and item.set (#118): furniture and garden things on a floor (`furniture`) or on the site
// (`site.outdoor`) through the document, so the editor's Furniture tab and `home-studio edit` share them.
// Lamps, devices and site features have their own commands. Same rules as edit-ops.ts: validate, change
// the file through the document (comments and order stay), throw OpError and leave the caller to drop
// the staged text.
import { checkBelongs } from '../belongs.ts';
import { didYouMean } from '../unrecognized.ts';
import type { HouseDocument, Path } from '../document.ts';
import { uidKey, uids } from '../normalize.ts';
import type { P2 } from '../spec.ts';
import { HOUSE_SCHEMA } from '../validate.ts';
import { OpError } from '../edit-ops.ts';
import { referenceImpact } from '../references.ts';
import { HOUSE_MODEL } from '../model-spec.ts';
import { houseModel } from './model.ts';
import { componentProblem } from './component.ts';
import { resolveComponents } from '../components.ts';
import { LIBRARY } from '../../geom/materials.ts';
import { isPlantType, PLANT_KEYS, PLANT_TYPES, plantKeysProblem } from '../plant-identity.ts';
import modelIndex from '../../../library/models/index.json';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const MATERIAL = /^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/;

/** Keys beyond the common ones that an item may carry, passed through as they are (see docs/format.md, Furniture). */
export const ITEM_EXTRA_KEYS = ['facing', 'style', 'frame', 'fabric', 'soft', 'metal', 'soft_metal', 'dark', 'legs', 'bedding', 'r', 'h', 'trunk', 'shape', 'alt', 'greens',
  'leafy', 'roof', 'rim', 'colors', 'density', 'door', 'open', 'sink', 'hob', 'upper', 'exterior', 'points', 'lamp', 'role', 'keep_materials',
  // a garden thing held at a floor's level, like a deck's `level` (#682): the floor views below that floor leave it out
  'level',
  // which plant a tree, bush, hedge, flowerbed or planter is, and since when (#1014, src/core/plant-identity.ts)
  ...PLANT_KEYS,
  // what a garden thing belongs to (#857): a detached building's name, or `house`
  'building',
  // what a thing with an entity is to the viewer (screen, speaker ...), as on a device
  'kind',
  // kitchen run and closet (src/geom/furniture-built-in.ts)
  'units', 'handle', 'worktop', 'upper_material', 'doors', 'door_style', 'sensor_doors', 'plinth', 'counter',
  // one kitchen cabinet (src/geom/kitchen-unit.ts)
  'unit', 'front_style', 'drawers', 'hinge', 'corner', 'downdraft', 'microwave',
  // the kitchen run it is part of (#939, src/core/kitchen-run.ts)
  'run',
  // a boat (src/geom/boats.ts): the colour of its stripe, and whether it floats where no water is drawn
  'stripe', 'afloat',
  // the fires and the sauna bench (src/geom/heating.ts)
  'flue', 'base', 'front', 'levels',
  // the house's reusable definition it follows (#222, src/core/components.ts)
  'component'] as const;
/** Every field item.add takes besides the target (`floor` or `site`). */
export const ITEM_ADD_FIELDS = ['type', 'model', 'at', 'rect', 'rot', 'z', 'size', 'material', 'name', 'id', 'entity', ...ITEM_EXTRA_KEYS] as const;
export const ITEM_SET_FIELDS = ['model', 'at', 'rot', 'z', 'size', 'material', 'name', 'entity', ...ITEM_EXTRA_KEYS] as const;

/** The furniture and garden types the schema lists. */
export const ITEM_TYPES: string[] = (HOUSE_SCHEMA.properties?.floors?.items?.properties?.furniture?.items?.properties?.type?.examples ?? []) as string[];

interface LibModel { id: string; size: number[]; model: string }
const libraryModel = (id: string): LibModel | undefined => (modelIndex.models as LibModel[]).find((m) => m.model === id);

/** Checks a `model:` value and gives the model's own size, when it is one that has a size (lib:, house:). */
export function modelSize(doc: HouseDocument, model: unknown, type: unknown): number[] | undefined {
  if (typeof model !== 'string' || !model) throw new OpError('model is lib:<id>, house:<id>, a kit name or a .glb path', 'model');
  if (model.startsWith('lib:')) {
    const lib = libraryModel(model);
    if (!lib) throw new OpError(`there is no library model '${model}' (see \`library list\`)`, 'model');
    return lib.size;
  }
  if (!model.startsWith(HOUSE_MODEL)) return undefined;
  if (type === 'import') throw new OpError('type import brings in a .glb file; give a house model another type (or none)', 'model');
  return houseModel(doc.raw(), model).size;
}

export interface ItemFields {
  type?: string; model?: string | null; at?: P2; rect?: number[]; rot?: number | null; z?: number | null; size?: number[] | null;
  material?: string | null; name?: string | null; id?: string; entity?: string | null; extra?: Record<string, unknown>;
}

export function checkCommon(f: ItemFields) {
  if (f.rot !== undefined && f.rot !== null && !Number.isFinite(f.rot)) throw new OpError('rot is degrees', 'rot');
  if (f.z !== undefined && f.z !== null && !Number.isFinite(f.z)) throw new OpError('z is a height in metres', 'z');
  const lv = f.extra?.level;
  if (lv !== undefined && lv !== null && (typeof lv !== 'string' || !lv)) throw new OpError('level is a floor id (null removes)', 'level');
  const keep = f.extra?.keep_materials;
  if (keep !== undefined && keep !== null && typeof keep !== 'boolean' && keep !== 'painted') throw new OpError('keep_materials is true, false or painted (null removes)', 'keep_materials');
  if (f.size !== undefined && f.size !== null && (!Array.isArray(f.size) || (f.size.length !== 3 && f.size.length !== 2) || !f.size.every((v) => Number.isFinite(v) && v > 0))) throw new OpError('size is [width, depth, height] in metres (the height may be left out)', 'size');
  if (f.material !== undefined && f.material !== null && (typeof f.material !== 'string' || !MATERIAL.test(f.material))) throw new OpError('material is a material id or "#rrggbb"', 'material');
  if (f.entity !== undefined && f.entity !== null && (typeof f.entity !== 'string' || !ENTITY.test(f.entity))) throw new OpError(`entity is an HA entity id like media_player.tv, not ${JSON.stringify(f.entity)}`, 'entity');
  if (f.name !== undefined && f.name !== null && (typeof f.name !== 'string' || !f.name.trim())) throw new OpError('name is a non-empty string', 'name');
}
const checkAt = (at: unknown) => {
  if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) throw new OpError('at is [x, y] in metres', 'at');
};

/** Add furniture to a floor (`fi`) or a garden thing to the site (`'site'`). Returns the new item's uid. */
function checkOwner(doc: HouseDocument, outdoor: boolean, f: { extra?: Record<string, unknown> }) {
  if (f.extra?.building === undefined) return;
  if (!outdoor && f.extra.building !== null) throw new OpError('building is for a garden thing: furniture belongs to its floor', 'building');
  checkBelongs(doc.raw(), f.extra.building);
}

const colourThere = (doc: HouseDocument, v: unknown): boolean => typeof v === 'string' && (/^#[0-9a-f]{6}$/i.test(v) || Object.hasOwn(LIBRARY, v) || Object.hasOwn(doc.raw().materials ?? {}, v));
/** The plant keys (#1014) go on garden things that grow, in the form the file takes. */
function checkPlant(doc: HouseDocument, outdoor: boolean, extra: Record<string, unknown> | undefined, type: unknown, component: unknown) {
  const given = PLANT_KEYS.find((k) => extra?.[k] !== undefined && extra[k] !== null);
  if (!given) return;
  const is = type ?? (typeof component === 'string' ? resolveComponents(doc.raw().components).defs[component]?.type : undefined) ?? 'box';
  // on what does not grow `plant` is the colour of a model's leaves (#995): a colour or a material there is
  if (given === 'plant' && !isPlantType(is) && colourThere(doc, extra!.plant) && PLANT_KEYS.every((k) => k === 'plant' || extra![k] === undefined || extra![k] === null)) return;
  if (!outdoor || !isPlantType(is)) throw new OpError(`${given} is for a ${PLANT_TYPES.join(', ')} in the garden, not for a ${is}${outdoor ? '' : ' on a floor'}`, given);
  const why = plantKeysProblem(extra!);
  if (why) throw new OpError(why.message, why.key);
}

export function addItem(doc: HouseDocument, target: number | 'site', f: ItemFields) {
  checkCommon(f);
  checkOwner(doc, target === 'site', f);
  const own = f.model === undefined ? undefined : modelSize(doc, f.model, f.type);
  const comp = f.extra?.component;
  const type = f.type ?? (typeof comp === 'string' ? resolveComponents(doc.raw().components).defs[comp]?.type : undefined) ?? (f.model ? 'box' : undefined);
  if (!type) throw new OpError('give a type (or a model)', 'type');
  if (comp !== undefined && comp !== null) { const why = componentProblem(doc.raw(), comp, type); if (why) throw new OpError(why, 'component'); }
  if (ITEM_TYPES.length && !ITEM_TYPES.includes(type)) throw new OpError(`unknown type '${type}'${didYouMean(type, ITEM_TYPES) || '; types are ' + ITEM_TYPES.join(', ')}`, 'type');
  checkPlant(doc, target === 'site', f.extra, type, comp);
  const placed = [f.at, f.rect, f.extra?.points].filter((v) => v !== undefined).length;
  if (placed !== 1) throw new OpError('give at [x, y] or rect [x0, y0, x1, y1] (or points)', 'at');
  if (f.at !== undefined) checkAt(f.at);
  if (f.rect !== undefined && (!Array.isArray(f.rect) || f.rect.length !== 4 || !f.rect.every(Number.isFinite))) throw new OpError('rect is [x0, y0, x1, y1] in metres', 'rect');
  const raw = doc.raw();
  const sec = target === 'site' ? 'site' : String(raw.floors[target].id);
  const list = target === 'site' ? 'outdoor' : 'furniture';
  if (f.id !== undefined && new Set(uids(raw).values()).has(f.id)) throw new OpError(`id '${f.id}' is already used`, 'id');
  const e: Record<string, unknown> = { type };
  if (f.id !== undefined) e.id = f.id;
  if (f.name) e.name = f.name;
  if (f.model) e.model = f.model;
  if (f.at) e.at = f.at.map(r3);
  if (f.rect) e.rect = f.rect.map(r3);
  if (f.rot !== undefined && f.rot !== null) e.rot = f.rot;
  if (f.z !== undefined && f.z !== null) e.z = r3(f.z);
  const size = f.size ?? own;
  if (size) e.size = size.map(r3);
  if (f.material) e.material = f.material;
  if (f.entity) e.entity = f.entity;
  Object.assign(e, f.extra);
  const path: Path = target === 'site' ? ['site', 'outdoor'] : ['floors', target, 'furniture'];
  if (target === 'site') {
    if (!raw.site) doc.set(['site'], {});
    if (!Array.isArray(doc.raw().site.outdoor)) doc.set(['site', 'outdoor'], []);
  }
  const n = ((doc.get(path) ?? []) as unknown[]).length;
  doc.insert(path, n, e);
  return { id: uids(doc.raw()).get(uidKey(sec, list, n))! };
}

export function itemHit(doc: HouseDocument, uid: string): { path: Path; item: any } {
  const hit = doc.findItem(uid);
  if (!hit) throw new OpError('unknown item. Inspect the current revision for IDs', 'id');
  const furniture = hit.path[0] === 'floors' && hit.path[2] === 'furniture';
  const outdoor = hit.path[0] === 'site' && hit.path[1] === 'outdoor';
  if (!furniture && !outdoor) throw new OpError(`'${uid}' is not a furniture or garden item (lamps, devices and features have their own commands)`, 'id');
  return hit;
}

/** Change an item's fields; null removes a key. Removing its HA entity needs dropRefs. Returns the (possibly renamed) uid. */
export function setItem(doc: HouseDocument, uid: string, f: Omit<ItemFields, 'type' | 'rect' | 'id'> & { dropRefs?: boolean }) {
  checkCommon(f);
  if (f.at !== undefined) checkAt(f.at);
  const { path, item } = itemHit(doc, uid);
  checkOwner(doc, path[0] === 'site', f);
  const comp = f.extra?.component;
  if (comp !== undefined && comp !== null) { const why = componentProblem(doc.raw(), comp, item.type); if (why) throw new OpError(why, 'component'); }
  checkPlant(doc, path[0] === 'site', f.extra, item.type, comp ?? item.component);
  if (f.entity === null && typeof item.entity === 'string' && item.entity && !f.dropRefs) {
    const blocking = referenceImpact(doc.raw(), { kind: 'item', id: uid }, 'delete').filter((r) => r.blocking);
    if (blocking.length) throw new OpError(`removing the entity of '${uid}' would drop ${item.entity}; pass drop_refs: true to drop it`, 'drop_refs');
  }
  // another model brings its own size, unless one is given
  const own = f.model === undefined || f.model === null || f.model === item.model ? undefined : modelSize(doc, f.model, item.type);
  if (own && f.size === undefined) f = { ...f, size: own };
  if (f.at) {
    if (!Array.isArray(item.at) && !Array.isArray(item.rect) && !Array.isArray(item.points)) throw new OpError('this item has no position to move', 'at');
    doc.moveItem(uid, f.at.map(r3));
  }
  const keys: Record<string, unknown> = { model: f.model, rot: f.rot, z: f.z === null || f.z === undefined ? f.z : r3(f.z), size: f.size === null || f.size === undefined ? f.size : f.size.map(r3),
    material: f.material, name: f.name, entity: f.entity, ...f.extra };
  for (const [k, v] of Object.entries(keys)) {
    if (v === undefined) continue;
    const now = (doc.get(path) as any)[k];
    if (v === null) { if (now !== undefined) doc.remove([...path, k]); }
    else if (JSON.stringify(v) !== JSON.stringify(now)) doc.set([...path, k], v);
  }
  const list = path[0] === 'site' ? 'outdoor' : 'furniture';
  const sec = path[0] === 'site' ? 'site' : String(doc.raw().floors[path[1] as number].id);
  return { id: uids(doc.raw()).get(uidKey(sec, list, path[path.length - 1] as number))!, from: uid };
}
