// The house's own furniture models (#418): model.add, model.set, model.rename, model.remove. A model is
// `models.<id>: ModelSpec` (src/core/model-spec.ts) and items use it as `model: house:<id>`. Each op changes the
// file through the document (comments and order stay) and throws OpError with the field.

import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { HOUSE_MODEL, MODEL_ID, MODEL_LIMITS, type ModelSpec } from '../model-spec.ts';
import { parseModelSpec } from '../model-spec-parse.ts';
import { modelProblems } from '../../geom/model-build.ts';
import { uidKey, uids } from '../normalize.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const models = (raw: any): Record<string, any> => (isObj(raw?.models) ? raw.models : {});

function idOf(id: unknown): string {
  if (typeof id !== 'string' || !MODEL_ID.test(id)) throw new OpError('id is lowercase letters, digits and - (e.g. side-table), at most 48', 'id');
  return id;
}

function existing(doc: HouseDocument, id: unknown): string {
  const key = idOf(id);
  if (!Object.hasOwn(models(doc.raw()), key)) throw new OpError(`this house has no model '${key}' under models:`, 'id');
  return key;
}

function specOf(value: unknown): ModelSpec {
  const r = parseModelSpec(value);
  if (!r.ok) throw new OpError(`spec: ${r.problems.join('; ')}`, 'spec');
  return r.spec;
}

/** The model an item's `model: house:<id>` names; throws when there is none or it is not valid. */
export function houseModel(raw: any, model: string): ModelSpec {
  const id = model.slice(HOUSE_MODEL.length), all = models(raw);
  if (!Object.hasOwn(all, id)) throw new OpError(`this house has no model '${id}' under models: (model.add makes one)`, 'model');
  const r = parseModelSpec(all[id]);
  if (!r.ok) throw new OpError(`models.${id} is not valid: ${r.problems.join('; ')}`, 'model');
  return r.spec;
}

const hinted = (id: string, spec: ModelSpec) => {
  const hints = modelProblems(spec);
  return { id, ...(hints.length ? { hints } : {}) };
};

export function addModel(doc: HouseDocument, id: unknown, value: unknown) {
  const key = idOf(id);
  if (Object.hasOwn(models(doc.raw()), key)) throw new OpError(`model '${key}' exists already; use model.set`, 'id');
  const spec = specOf(value);
  if (isObj(doc.raw().models)) doc.set(['models', key], spec); else doc.set(['models'], { [key]: spec });
  return hinted(key, spec);
}

export function setModel(doc: HouseDocument, id: unknown, value: unknown) {
  const key = existing(doc, id), spec = specOf(value);
  doc.set(['models', key], spec);
  return hinted(key, spec);
}

export function renameModel(doc: HouseDocument, id: unknown, name: unknown) {
  const key = existing(doc, id);
  if (typeof name !== 'string' || !name.trim() || name.length > MODEL_LIMITS.name) throw new OpError(`name is text of 1 to ${MODEL_LIMITS.name} characters`, 'name');
  doc.set(['models', key, 'name'], name.trim());
  return { id: key, name: name.trim() };
}

/** The items that use model `id`, as their ids. */
export function modelUses(raw: any, id: string): string[] {
  const names = uids(raw), used = HOUSE_MODEL + id, out: string[] = [];
  const list = (items: unknown, sec: string, lst: string) => {
    if (Array.isArray(items)) items.forEach((it, i) => { if (isObj(it) && it.model === used) out.push(names.get(uidKey(sec, lst, i)) ?? `${sec}.${lst}[${i}]`); });
  };
  for (const f of Array.isArray(raw?.floors) ? raw.floors : []) for (const lst of ['furniture', 'devices', 'lamps']) list(f?.[lst], String(f?.id), lst);
  list(raw?.site?.outdoor, 'site', 'outdoor');
  return out;
}

export function removeModel(doc: HouseDocument, id: unknown) {
  const key = existing(doc, id);
  const uses = modelUses(doc.raw(), key);
  if (uses.length) throw new OpError(`model '${key}' is used by ${uses.slice(0, 8).join(', ')}${uses.length > 8 ? ` and ${uses.length - 8} more` : ''}; delete those or give them another model first`, 'id');
  doc.remove(['models', key]);
  if (!Object.keys(models(doc.raw())).length) doc.remove(['models']);
  return { id: key };
}

const EXAMPLE_SPEC = '{"name":"Stool","category":"Living","size":[0.4,0.4,0.45],"materials":{"wood":{"color":"#b08d62","role":"frame"}},"parts":[{"shape":"cylinder","material":"wood","at":[0,0,0.41],"size":[0.4,0.4,0.04]},{"shape":"cylinder","material":"wood","at":[0.11,0.11,0],"size":[0.04,0.04,0.41],"mirror":"xy"}]}';

export const MODEL_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'model.add', fields: ['id', 'spec'], summary: 'add a house furniture model: id (a-z, 0-9, -), spec as parts (docs/format.md, Models); use it as model "house:<id>"; fix the hints returned with model.set', example: `{"op":"model.add","id":"stool","spec":${EXAMPLE_SPEC}}` },
  { op: 'model.set', fields: ['id', 'spec'], summary: 'replace a house model (whole spec); its items keep their size', example: `{"op":"model.set","id":"stool","spec":${EXAMPLE_SPEC}}` },
  { op: 'model.rename', fields: ['id', 'name'], summary: 'change a house model\'s name, not its id', example: '{"op":"model.rename","id":"stool","name":"Milking stool"}' },
  { op: 'model.remove', fields: ['id'], summary: 'delete a house model; refused while items use it', example: '{"op":"model.remove","id":"stool"}' },
];

export type ModelCommand = { op: 'model.add' | 'model.set' | 'model.rename' | 'model.remove'; id?: unknown; spec?: unknown; name?: unknown };

export function modelCommand(doc: HouseDocument, c: ModelCommand): Record<string, unknown> {
  switch (c.op) {
    case 'model.add': return { op: c.op, ...addModel(doc, c.id, c.spec) };
    case 'model.set': return { op: c.op, ...setModel(doc, c.id, c.spec) };
    case 'model.rename': return { op: c.op, ...renameModel(doc, c.id, c.name) };
    default: return { op: c.op, ...removeModel(doc, c.id) };
  }
}
