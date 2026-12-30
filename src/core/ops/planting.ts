// Planting commands (#254): planting.add (an outline or a brush stroke), planting.set, planting.erase (the
// eraser brush: removes the plants within a radius as overrides), planting.override (one plant: removed, moved,
// rescaled or another species, by its index) and planting.delete, on site.plantings. The plants themselves are
// grown at build time (src/geom/planting.ts); these change only the planting's entry. They throw OpError.
import type { HouseDocument } from '../document.ts';
import { HouseError } from '../normalize.ts';
import type { House } from '../spec.ts';
import { OpError } from '../edit-ops.ts';
import { PLANT_KEYS, plantKeysProblem } from '../plant-identity.ts';
import { SPECIES, type Planting } from '../plantings.ts';
import { plantInstances } from '../../geom/planting.ts';

type Len = (v: unknown, field: string, signed?: boolean) => number;
export type PlantingCommand = { op: string; [k: string]: unknown };

const KEYS = ['name', 'species', 'mix', 'area', 'stroke', 'width', 'spacing', 'density', 'seed', 'jitter', 'scale_range', ...PLANT_KEYS];
const ORDER = ['id', 'name', 'species', 'mix', 'area', 'spacing', 'density', 'seed', 'jitter', 'scale_range', ...PLANT_KEYS, 'overrides'];
const SP = Object.keys(SPECIES).join('|');

/** For COMMANDS in src/app/commands.ts (edit --help). Kept short. */
export const PLANTING_COMMANDS = [
  { op: 'planting.add', fields: ['id', ...KEYS], summary: `plant an area: species ${SP} (or mix [{species, weight}]); area [[x,y]...] or stroke [[x,y]...] + width; spacing, density 0-1, seed; plant (which plant it is: an id such as salvia-nemorosa), cultivar, planted`, example: '{"op":"planting.add","species":"shrub","stroke":[[0,8],[6,9]],"width":1.5,"density":0.8}' },
  { op: 'planting.set', fields: ['id', ...KEYS], summary: 'change a planting (null removes a key)', example: '{"op":"planting.set","id":"planting-1","seed":7}' },
  { op: 'planting.erase', fields: ['id', 'at', 'radius'], summary: 'remove its plants within radius of at', example: '{"op":"planting.erase","id":"planting-1","at":[3,8.5],"radius":1}' },
  { op: 'planting.override', fields: ['id', 'index', 'removed', 'at', 'scale', 'species', 'reset'], summary: 'change one plant by index: removed, at, scale, species; reset drops it', example: '{"op":"planting.override","id":"planting-1","index":12,"scale":1.4}' },
  { op: 'planting.delete', fields: ['id'], summary: 'delete a planting', example: '{"op":"planting.delete","id":"planting-1"}' },
];

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const listOf = (doc: HouseDocument): any[] => (Array.isArray(doc.raw()?.site?.plantings) ? doc.raw().site.plantings : []);

function read(doc: HouseDocument, field?: string): House {
  try { return doc.house(); } catch (e) { if (e instanceof HouseError || e instanceof Error) return fail(e.message, field); throw e; }
}

function indexOf(doc: HouseDocument, v: unknown): number {
  const list = listOf(doc);
  const i = typeof v === 'string' ? list.findIndex((p) => isObj(p) && p.id === v) : -1;
  if (i < 0) fail(`there is no planting ${JSON.stringify(v)}${list.length ? ` (${list.map((p) => p.id).join(', ')})` : ''}`, 'id');
  return i;
}

const pts = (v: unknown, field: string, len: Len) => {
  if (!Array.isArray(v)) fail(`${field} is a list of [x, y]`, field);
  return (v as unknown[]).map((p) => (Array.isArray(p) && p.length === 2 ? [r3(len(p[0], field, true)), r3(len(p[1], field, true))] : fail(`${field} is a list of [x, y]`, field)));
};

/** The file keys a command gives (null removes). `stroke` + `width` become area {stroke, width}. */
function keys(c: PlantingCommand, len: Len, now: Record<string, any> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['name', 'species', 'mix', 'seed', 'density', 'jitter', 'scale_range']) if (c[k] !== undefined) out[k] = c[k];
  const why = plantKeysProblem(c);
  if (why) fail(why.message, why.key);
  for (const k of PLANT_KEYS) if (c[k] !== undefined) out[k] = c[k];
  if (c.spacing !== undefined) out.spacing = c.spacing === null ? null : r3(len(c.spacing, 'spacing'));
  if (c.species !== undefined && c.species !== null) out.mix = null;
  if (c.mix !== undefined && c.mix !== null) out.species = null;
  if (c.area !== undefined && c.stroke !== undefined) fail('give area (an outline) or stroke, not both', 'area');
  if (c.area !== undefined) out.area = isObj(c.area) ? { stroke: pts(c.area.stroke, 'area.stroke', len), width: r3(len(c.area.width ?? 1, 'area.width')) } : pts(c.area, 'area', len);
  else if (c.stroke !== undefined) out.area = { stroke: pts(c.stroke, 'stroke', len), width: r3(len(c.width ?? now.area?.width ?? 1, 'width')) };
  else if (c.width !== undefined) {
    if (!isObj(now.area)) fail('width is for a stroke', 'width');
    out.area = { ...now.area, width: r3(len(c.width, 'width')) };
  }
  return out;
}

const ordered = (e: Record<string, unknown>) => Object.fromEntries(Object.entries(e).sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)));

/** What a planting grows to, for the report. */
function grown(doc: HouseDocument, i: number, field?: string) {
  const h = read(doc, field);
  const p = h.site.plantings!.find((q) => q.id === listOf(doc)[i].id)!;
  const r = plantInstances(h, p);
  return { h, p, r, report: { id: p.id, src: p.src, plants: r.instances.length, ...(r.warning ? { warning: r.warning } : {}) } };
}

function add(doc: HouseDocument, c: PlantingCommand, len: Len) {
  if (c.area === undefined && c.stroke === undefined) fail('give area (an outline) or stroke [[x, y] ...] with a width', 'area');
  const list = listOf(doc);
  let id = typeof c.id === 'string' && c.id ? c.id : '';
  if (!id) { let n = list.length + 1; while (list.some((p) => p?.id === `planting-${n}`)) n++; id = `planting-${n}`; }
  if (list.some((p) => p?.id === id)) fail(`there is already a planting '${id}'`, 'id');
  const given = keys(c, len);
  if (given.seed === undefined) given.seed = [...id].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7) & 0xffff;   // stable per id
  const entry = ordered({ id, ...given });
  for (const k of Object.keys(entry)) if (entry[k] === null) delete entry[k];
  if (!isObj(doc.raw().site)) doc.set(['site'], {});
  if (!Array.isArray(doc.raw().site.plantings)) doc.set(['site', 'plantings'], []);
  const i = listOf(doc).length;
  doc.insert(['site', 'plantings'], i, entry);
  return { op: 'planting.add', ...grown(doc, i).report };
}

function set(doc: HouseDocument, i: number, c: PlantingCommand, len: Len) {
  const now = listOf(doc)[i];
  const given = keys(c, len, now);
  if (!Object.keys(given).length) fail(`give a key to change (${KEYS.join(', ')})`, 'id');
  for (const [k, v] of Object.entries(given)) {
    if (v === null) { if (now[k] !== undefined) doc.remove(['site', 'plantings', i, k]); }
    else if (JSON.stringify(v) !== JSON.stringify(now[k])) doc.set(['site', 'plantings', i, k], v);
  }
  return { op: 'planting.set', ...grown(doc, i).report, fields: Object.keys(given) };
}

function putOverride(doc: HouseDocument, i: number, index: number, o: Record<string, unknown> | null) {
  const path = ['site', 'plantings', i, 'overrides'];
  const now = listOf(doc)[i].overrides;
  if (o === null) {
    if (isObj(now) && now[index] !== undefined) {
      doc.remove([...path, String(index)]);
      if (!Object.keys(listOf(doc)[i].overrides).length) doc.remove(path);
    }
    return;
  }
  if (!isObj(now)) doc.set(path, {});
  doc.set([...path, String(index)], o);
}

function erase(doc: HouseDocument, i: number, c: PlantingCommand, len: Len) {
  if (!Array.isArray(c.at) || c.at.length !== 2) fail('at is [x, y]', 'at');
  const at = [len((c.at as unknown[])[0], 'at', true), len((c.at as unknown[])[1], 'at', true)];
  const radius = len(c.radius ?? 0.5, 'radius');
  const { p, r } = grown(doc, i);
  const hit = r.instances.filter((g) => Math.hypot(g.at[0] - at[0], g.at[1] - at[1]) <= radius);
  for (const g of hit) putOverride(doc, i, g.index, { removed: true });
  return { op: 'planting.erase', id: p.id, removed: hit.map((g) => g.index), plants: r.instances.length - hit.length };
}

function override(doc: HouseDocument, i: number, c: PlantingCommand, len: Len) {
  if (typeof c.index !== 'number' || !Number.isInteger(c.index) || c.index < 0) fail('index is a plant\'s index (a whole number)', 'index');
  const index = c.index as number;
  const { p, r } = grown(doc, i);
  if (!r.generated.some((g) => g.index === index)) fail(`${p.id} has no plant ${index}`, 'index');
  if (c.reset === true) { putOverride(doc, i, index, null); return { op: 'planting.override', id: p.id, index, reset: true }; }
  const o: Record<string, unknown> = { ...(p.overrides[index] ?? {}) };
  if (c.removed !== undefined) { if (c.removed === true) o.removed = true; else delete o.removed; }
  if (c.at !== undefined) { if (c.at === null) delete o.at; else o.at = pts([c.at], 'at', len)[0]; }
  if (c.scale !== undefined) { if (c.scale === null) delete o.scale; else o.scale = r3(len(c.scale, 'scale')); }
  if (c.species !== undefined) { if (c.species === null) delete o.species; else o.species = c.species; }
  if (!Object.keys(o).length) fail('give removed, at, scale or species (or reset)', 'index');
  putOverride(doc, i, index, o);
  read(doc, 'index');
  return { op: 'planting.override', id: p.id, index, ...o };
}

/** Run one planting command: the change to report. */
export function plantingCommand(doc: HouseDocument, c: PlantingCommand, len: Len): Record<string, unknown> {
  switch (c.op) {
    case 'planting.add': return add(doc, c, len);
    case 'planting.set': return set(doc, indexOf(doc, c.id), c, len);
    case 'planting.erase': return erase(doc, indexOf(doc, c.id), c, len);
    case 'planting.override': return override(doc, indexOf(doc, c.id), c, len);
    case 'planting.delete': {
      const i = indexOf(doc, c.id);
      doc.remove(['site', 'plantings', i]);
      if (!listOf(doc).length) doc.remove(['site', 'plantings']);
      return { op: 'planting.delete', id: c.id };
    }
  }
  return fail(`unknown planting op ${c.op}`);
}

export type { Planting };
