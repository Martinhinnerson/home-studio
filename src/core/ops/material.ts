// The house's own materials as validated ops (task #124): material.add, material.set, material.delete.
// A material is `materials.<id>: {color, name, rough, metal, alpha, like, pattern, scale, cover}`. Each op takes a
// HouseDocument, changes it through the document (comments and order stay) and throws OpError with the field.
// Deleting a material that something uses is refused unless `replace_with` names another one.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { LIBRARY, PATTERNS, paintProblem } from '../../geom/materials.ts';
import { MATERIAL_KINDS } from '../material-kinds.ts';
import { favouriteMaterial, replaceMaterial } from './material-replace.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export const MATERIAL_FIELDS = ['name', 'color', 'rough', 'metal', 'alpha', 'like', 'pattern', 'scale', 'cover', 'paint', 'kind', 'tags'] as const;
export const MATERIAL_COVERS = ['grass', 'leaf', 'roof', 'paved'];
const ID = /^[a-z0-9][a-z0-9_]*$/;
/** Keys whose text is a name or an identity, never a material reference. */
export const NOT_REFS = new Set(['name', 'id', 'uid', 'key', 'entity', 'label', 'area', 'src', 'text']);

function unit(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new OpError(`${field} is a number from 0 to 1`, field);
  return v;
}

function field(doc: HouseDocument, id: string, k: string, v: unknown): unknown {
  switch (k) {
    case 'name': if (typeof v !== 'string' || !v.trim()) throw new OpError('name is text', k); return v.trim();
    case 'color': if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) throw new OpError('color is #rrggbb', k); return v.toLowerCase();
    case 'rough': case 'metal': case 'alpha': return unit(v, k);
    case 'like': {
      if (typeof v !== 'string' || !v) throw new OpError('like is a material id', k);
      if (v === id) throw new OpError('a material cannot be like itself', k);
      const own = doc.raw().materials ?? {};
      if (!LIBRARY[v] && !own[v]) throw new OpError(`like: no material '${v}' (a builder id like brick, or one of the house's)`, k);
      return v;
    }
    case 'pattern': if (typeof v !== 'string' || !PATTERNS.has(v)) throw new OpError(`pattern is one of ${[...PATTERNS].join(', ')}`, k); return v;
    case 'scale': if (typeof v !== 'number' || !(v >= 0.01) || v > 100) throw new OpError('scale is a number from 0.01 to 100 (1 = real size)', k); return v;
    case 'paint': {
      const why = paintProblem(v);
      if (why) throw new OpError(why, k);
      const p = v as Record<string, string>;
      return { vendor: p.vendor, code: p.code, ...(p.name ? { name: p.name.trim() } : {}), ...(p.ncs ? { ncs: p.ncs.trim() } : {}) };
    }
    case 'kind': if (typeof v !== 'string' || !(MATERIAL_KINDS as readonly string[]).includes(v)) throw new OpError(`kind is one of ${MATERIAL_KINDS.join(', ')}`, k); return v;
    case 'tags': {
      if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.trim())) throw new OpError('tags is a list of words', k);
      return [...new Set(v.map((x: string) => x.trim().toLowerCase()))];
    }
    case 'cover': if (typeof v !== 'string' || !MATERIAL_COVERS.includes(v)) throw new OpError(`cover is ${MATERIAL_COVERS.join(', ')}`, k); return v;
  }
  throw new OpError(`material has no field '${k}'; use ${MATERIAL_FIELDS.join(', ')}`, k);
}

function checkFields(doc: HouseDocument, id: string, fields: Record<string, unknown>, nullOk: boolean) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (!(MATERIAL_FIELDS as readonly string[]).includes(k)) throw new OpError(`material has no field '${k}'; use ${MATERIAL_FIELDS.join(', ')}`, k);
    if (v === null) {
      if (!nullOk) continue;
      if (k === 'color') throw new OpError('a material needs a color', k);
      out[k] = null;
    } else out[k] = field(doc, id, k, v);
  }
  return out;
}

const own = (doc: HouseDocument, id: string): Record<string, any> => {
  const m = doc.raw().materials;
  if (!isObj(m) || !isObj(m[id])) throw new OpError(`no material '${id}' in this house`, 'material');
  return m[id];
};

/** material.add: a new material of the house. `id` is lowercase letters, digits and `_`. */
export function addMaterial(doc: HouseDocument, id: unknown, fields: Record<string, unknown>) {
  if (typeof id !== 'string' || !ID.test(id)) throw new OpError('id is lowercase letters, digits and _ (e.g. red_brick)', 'id');
  const mats = doc.raw().materials;
  if (isObj(mats) && mats[id]) throw new OpError(`material '${id}' exists already; use material.set`, 'id');
  if (fields.color === undefined || fields.color === null) throw new OpError('a material needs a color (#rrggbb)', 'color');
  const spec = checkFields(doc, id, fields, false);
  if (isObj(mats)) doc.set(['materials', id], spec); else doc.set(['materials'], { [id]: spec });
  return { id, fields: spec };
}

/** material.set: change fields of one of the house's materials; `null` removes one (not the color). */
export function setMaterial(doc: HouseDocument, id: string, fields: Record<string, unknown>) {
  own(doc, id);
  const spec = checkFields(doc, id, fields, true);
  if (!Object.keys(spec).length) throw new OpError(`give a field to change: ${MATERIAL_FIELDS.join(', ')}`, 'material');
  for (const [k, v] of Object.entries(spec)) {
    if (v === null) { if (own(doc, id)[k] !== undefined) doc.remove(['materials', id, k]); } else doc.set(['materials', id, k], v);
  }
  return { id, fields: spec };
}

/** Every place that names material `id`, as paths into the file (the `materials` section's own `like` included). */
export function materialUses(raw: any, id: string): (string | number)[][] {
  const found: (string | number)[][] = [];
  const walk = (v: unknown, path: (string | number)[], key: string) => {
    if (typeof v === 'string') { if (v === id && !NOT_REFS.has(key)) found.push(path); return; }
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i], key));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) {
      if (path.length === 0 && (k === 'models' || k === 'material_favourites')) continue;   // a model's parts name its own materials; favourites are no use
      if (path.length === 0 && k === 'materials') {
        for (const [mid, m] of Object.entries(x as Record<string, any>)) if (isObj(m) && m.like === id) found.push(['materials', mid, 'like']);
        continue;
      }
      walk(x, [...path, k], k);
    }
  };
  walk(raw, [], '');
  return found;
}

/** material.delete: remove it; if it is in use, `replaceWith` (a material id or #rrggbb) takes its place. */
export function deleteMaterial(doc: HouseDocument, id: string, replaceWith?: unknown) {
  own(doc, id);
  const uses = materialUses(doc.raw(), id);
  let replaced = 0;
  if (uses.length) {
    if (replaceWith === undefined || replaceWith === null) {
      throw new OpError(`material '${id}' is used in ${uses.length} place${uses.length === 1 ? '' : 's'} (${uses.slice(0, 3).map(p => p.join('.')).join(', ')}${uses.length > 3 ? ', …' : ''}); give replace_with to put another material there`, 'replace_with');
    }
    if (typeof replaceWith !== 'string' || !replaceWith) throw new OpError('replace_with is a material id or #rrggbb', 'replace_with');
    if (replaceWith === id) throw new OpError('replace_with must be a different material', 'replace_with');
    if (replaceWith.startsWith('#')) { if (!/^#[0-9a-fA-F]{6}$/.test(replaceWith)) throw new OpError('replace_with: a colour is #rrggbb', 'replace_with'); }
    else if (!LIBRARY[replaceWith] && !isObj(doc.raw().materials?.[replaceWith])) throw new OpError(`replace_with: no material '${replaceWith}'`, 'replace_with');
    for (const p of uses) {
      if (p[0] === 'materials') { // a `like` cannot be a colour: take the replacement's pattern base or drop it
        if (replaceWith.startsWith('#')) doc.remove(p); else doc.set(p, replaceWith);
      } else doc.set(p, replaceWith);
      replaced++;
    }
  }
  doc.remove(['materials', id]);
  if (!Object.keys(doc.raw().materials ?? {}).length) doc.remove(['materials']);
  const fav = doc.raw().material_favourites;
  if (Array.isArray(fav) && fav.includes(id)) {
    const rest = fav.filter((x: unknown) => x !== id);
    if (rest.length) doc.set(['material_favourites'], rest); else doc.remove(['material_favourites']);
  }
  return { id, replaced, replace_with: replaced ? replaceWith : undefined };
}

export const MATERIAL_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'material.add', fields: ['id', ...MATERIAL_FIELDS], summary: 'add a material of the house: id (a-z, 0-9, _), color #rrggbb (required), name, rough, metal, alpha (0 to 1), like (a builder or house material whose pattern and weather it takes), pattern (brick, herringbone, floor_tiles …), scale (pattern size, 1 = real), cover (grass|leaf|roof|paved), paint ({vendor a-z0-9_, code, name?, ncs?}: which paint maker the color is), kind and tags (catalogue search). Then use the id anywhere a material goes', example: '{"op":"material.add","id":"fasad","name":"Light brick","color":"#d9cfc0","pattern":"brick","scale":1.2}' },
  { op: 'material.set', fields: ['id', ...MATERIAL_FIELDS], summary: 'change fields of one of the house\'s materials; null removes a field (not the color; paint:null drops the paint record)', example: '{"op":"material.set","id":"fasad","color":"#cfc3b0","rough":0.9}' },
  { op: 'material.replace', fields: ['from', 'to', 'scope', 'surfaces', 'preview'], summary: 'replace a finish on walls/floors: from (id, #rrggbb or {vendor, code}; exact matches only, lookalikes are skipped and listed), to, scope house|floor:id|rooms:a,b, surfaces walls|floors|ceilings|all, preview lists changes', example: '{"op":"material.replace","from":"wall","to":"jotun_white","scope":{"rooms":["kitchen"]},"surfaces":"walls"}' },
  { op: 'material.favourite', fields: ['id', 'on'], summary: 'star (on, default true) or unstar a material in the catalogue', example: '{"op":"material.favourite","id":"oak"}' },
  { op: 'material.delete', fields: ['id', 'replace_with'], summary: 'delete a house material; refused while something uses it unless replace_with (a material id or #rrggbb) takes its place everywhere', example: '{"op":"material.delete","id":"fasad","replace_with":"brick"}' },
];

export type MaterialCommand = { op: 'material.add' | 'material.set' | 'material.delete' | 'material.replace' | 'material.favourite'; id?: unknown; replace_with?: unknown; [field: string]: unknown };

/** One material command. */
export function materialCommand(doc: HouseDocument, c: MaterialCommand): Record<string, unknown> {
  const { op, id, replace_with: _r, as: _a, ...fields } = c as Record<string, unknown>;
  if (op === 'material.replace') return { ...replaceMaterial(doc, c) };
  if (op === 'material.favourite') return { op, ...favouriteMaterial(doc, id, c.on) };
  if (op === 'material.add') return { op, ...addMaterial(doc, id, fields) };
  if (typeof id !== 'string' || !id) throw new OpError('id is the material\'s id', 'id');
  if (op === 'material.set') return { op, ...setMaterial(doc, id, fields) };
  return { op, ...deleteMaterial(doc, id, c.replace_with) };
}

/** A material id the house does not define: where it is (a path into the file), the id and the key that names it. */
export interface UnknownMaterial { at: (string | number)[]; id: string; key: string }

/** Every material reference in the file (`material`, `*_material`, `facade`, `plinth`, a room's `floor`, a wall's `finish`
 *  sides, the site's `ground`) that is neither a builder id, one of the house's `materials`, nor `#rrggbb`. */
export function unknownMaterials(raw: any): UnknownMaterial[] {
  const own = isObj(raw?.materials) ? raw.materials : {};
  const out: UnknownMaterial[] = [];
  const check = (v: unknown, at: (string | number)[], key: string) => {
    if (typeof v === 'string' && v && !v.startsWith('#') && !LIBRARY[v] && !own[v]) out.push({ at, id: v, key });
  };
  const walk = (v: unknown, at: (string | number)[], key: string, inFinish: boolean) => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, [...at, i], key, inFinish));
    if (!isObj(v)) {
      if (at.length === 0) return;
      const ref = inFinish || key === 'material' || key.endsWith('_material') || key === 'facade' || key === 'plinth'
        || (key === 'floor' && at[at.length - 3] === 'rooms') || (key === 'ground' && at[0] === 'site' && at.length === 2);
      if (ref) check(v, at, key);
      return;
    }
    for (const [k, x] of Object.entries(v)) {
      if (at.length === 0 && (k === 'materials' || k === 'models')) continue;
      walk(x, [...at, k], k, inFinish || k === 'finish');
    }
  };
  walk(raw, [], '', false);
  return out;
}

/** The text for one: "floors[0].furniture[1].material: unknown material 'x_red' ...". */
export function unknownMaterialText(u: UnknownMaterial): string {
  const path = u.at.map((p, i) => (typeof p === 'number' ? `[${p}]` : i ? `.${p}` : p)).join('');
  return `${path}: unknown material '${u.id}'; use a builder id (brick, wood_floor ...), a "#rrggbb" colour, or add it under materials:`;
}
