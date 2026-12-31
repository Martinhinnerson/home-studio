// item.replace (#724): another piece in the place of one that stands there. The entry stays the same thing: its id,
// name (unless one is given), place, turn, height above the floor, Home Assistant link, notes and rules. What belongs to the old piece goes:
// its type, model, size, colours, options and component. A size marked confirmed is refused by the certainty guard
// like any other change to it (core/certainty.ts).
import { didYouMean } from '../unrecognized.ts';
import type { HouseDocument } from '../document.ts';
import { uidKey, uids } from '../normalize.ts';
import { resolveComponents } from '../components.ts';
import { OpError } from '../edit-ops.ts';
import { PLANT_KEYS } from '../plant-identity.ts';
import { checkCommon, ITEM_TYPES, itemHit, modelSize, type ItemFields } from './item.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The options and colours a new piece may be given, and the old one's that go. */
export const PIECE_KEYS = ['facing', 'style', 'frame', 'fabric', 'soft', 'metal', 'soft_metal', 'dark', 'plant', 'legs', 'bedding', 'r', 'h', 'trunk', 'shape', 'alt', 'greens', 'leafy', 'roof', 'rim',
  'colors', 'density', 'door', 'open', 'sink', 'hob', 'upper', 'exterior', 'keep_materials', 'units', 'handle', 'worktop', 'upper_material', 'doors', 'door_style', 'sensor_doors', 'plinth', 'counter', 'unit', 'front_style', 'drawers', 'hinge', 'corner', 'downdraft', 'microwave', 'stripe', 'afloat'] as const;
export const ITEM_REPLACE_FIELDS = ['type', 'model', 'size', 'material', 'name', ...PIECE_KEYS] as const;
/** The old piece's shape, colours, definition and which plant it was (#1014): `lamp` only when it is a colour, not a light. */
const OLD_ONLY = ['material', 'component', 'parts', 'stretch', ...PLANT_KEYS, ...PIECE_KEYS];

export function replaceItem(doc: HouseDocument, uid: string, f: ItemFields) {
  const { path, item } = itemHit(doc, uid);
  checkCommon(f);
  const type = f.type ?? (f.model ? 'box' : undefined);
  if (!type) throw new OpError('give the new piece: a type, a model, or both', 'type');
  if (ITEM_TYPES.length && !ITEM_TYPES.includes(type)) throw new OpError(`unknown type '${type}'${didYouMean(type, ITEM_TYPES) || '; types are ' + ITEM_TYPES.join(', ')}`, 'type');
  if (type === 'import' || item.type === 'import') throw new OpError('an imported file (type: import) is not one piece of furniture; delete it and add the new piece', 'id');
  const centre = Array.isArray(item.at) ? null : Array.isArray(item.rect) ? [(+item.rect[0] + +item.rect[2]) / 2, (+item.rect[1] + +item.rect[3]) / 2].map(r3) : undefined;
  if (centre === undefined) throw new OpError('this item has no single place to put another piece in', 'id');
  const own = f.model ? modelSize(doc, f.model, type) : undefined, size = f.size ?? own;
  const was = String(item.type ?? (typeof item.component === 'string' ? resolveComponents(doc.raw().components).defs[item.component]?.type : undefined) ?? 'box');
  // a wardrobe's doors that follow sensors are its Home Assistant link
  const keep = type === 'closet' && item.sensor_doors !== undefined ? ['sensor_doors'] : [];
  const next: Record<string, unknown> = { type, model: f.model || undefined, size: size?.map(r3), material: f.material || undefined, name: f.name || undefined, ...f.extra };
  for (const k of ['model', 'size', ...OLD_ONLY]) if (next[k] === undefined && item[k] !== undefined && !keep.includes(k)) doc.remove([...path, k]);
  if (typeof item.lamp === 'string' && !item.lamp.startsWith('light.')) doc.remove([...path, 'lamp']);
  if (centre) { doc.set([...path, 'at'], centre); doc.remove([...path, 'rect']); }
  for (const [k, v] of Object.entries(next)) if (v !== undefined && v !== null && JSON.stringify(v) !== JSON.stringify((doc.get(path) as any)[k])) doc.set([...path, k], v);
  // an id made from the type would change with it: written down, so what points at the thing still does
  const sec = path[0] === 'site' ? 'site' : String(doc.raw().floors[path[1] as number].id), list = path[0] === 'site' ? 'outdoor' : 'furniture';
  if (uids(doc.raw()).get(uidKey(sec, list, path[path.length - 1] as number)) !== uid) doc.set([...path, 'id'], uid);
  return { id: uid, was: { type: was, ...(item.model ? { model: item.model } : {}) }, type, ...(f.model ? { model: f.model } : {}), ...(size ? { size: size.map(r3) } : {}) };
}
