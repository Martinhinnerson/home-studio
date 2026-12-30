// A thing in the house as a piece made of parts (#856), for the piece editor. What a built-in type draws is boxes,
// cylinders, balls and profiles (src/geom/furniture-shapes.ts): the same drawing code is run on a builder that writes
// those down as model parts instead of drawing them, so a sofa opens as its own cushions, legs and back at its own
// size. Models from files (the kit, the library, a .glb) are one shape each and have no parts. No DOM.
import { LIB, drawnFromModel, modelPaint, notPaint } from '../geom/furniture.ts';
import { B, TYPES } from '../geom/furniture-shapes.ts';
import { closetSensorDoors } from '../geom/furniture-built-in.ts';
import { HAS_FLUE } from '../geom/heating.ts';
import { specMaterial } from '../geom/furniture-library.ts';
import { Materials, type Material } from '../geom/materials.ts';
import { Mesh, type V2 } from '../geom/mesh.ts';
import { buildModel } from '../geom/model-build.ts';
import type { HouseDocument, Path } from './document.ts';
import { applyRule, type SizeRule } from './piece-size.ts';
import { HOUSE_MODEL, MODEL_LIMITS, type ModelCategory, type ModelPart, type ModelRole, type ModelSpec, type P2, type P3, type SpecMaterial } from './model-spec.ts';
import { parseModelSpec } from './model-spec-parse.ts';
import { PIECE_KEYS, replaceItem } from './ops/item-replace.ts';
import { mm, scaled } from './piece-parts.ts';
import type { House, Item } from './spec.ts';

/** Drawn each in its own way, not of parts: planting, ground and water. */
const NOT_PIECES = new Set(['tree', 'bush', 'hedge', 'paving', 'water', 'flowerbed', 'planter', 'stones', 'import']);
const CATEGORY: Record<string, ModelCategory> = {
  sofa: 'Living', armchair: 'Living', rug: 'Living', tv: 'Living', piano: 'Living', speaker: 'Living', plant: 'Living', table: 'Dining', round_table: 'Dining', chair: 'Dining',
  desk: 'Office', bed: 'Bedroom', wardrobe: 'Storage', closet: 'Storage', bookcase: 'Storage', sideboard: 'Storage', kitchen: 'Kitchen', island: 'Kitchen', kitchen_unit: 'Kitchen', fridge: 'Kitchen',
  washer: 'Bathroom', toilet: 'Bathroom', washbasin: 'Bathroom', bathtub: 'Bathroom', shower: 'Bathroom', lamppost: 'Lighting',
  wood_stove: 'Other', fireplace: 'Other', tiled_stove: 'Other', sauna_heater: 'Bathroom', sauna_bench: 'Bathroom', dryer: 'Bathroom', dishwasher: 'Kitchen', oven: 'Kitchen', water_heater: 'Other', wall_heat_pump: 'Other',
  car: 'Outdoor', fence: 'Outdoor', parasol: 'Outdoor', trampoline: 'Outdoor', mailbox: 'Outdoor', shed: 'Outdoor', pergola: 'Outdoor',
};

/** What a thing stops doing when it becomes a piece of its own. `options`: the type's own choices (a kitchen's units);
 *  `component`: it no longer follows the definition; `screen`: the TV no longer lights up while it plays; `pattern`: a
 *  surface is drawn in its plain colour. */
export type Loss = 'options' | 'component' | 'screen' | 'pattern';
/** Why a thing has no parts to open. `kit`: a ready-made model of the furniture kit; `library`, `file`: a model from
 *  the library or a file of one's own; `plant`: planting, ground or water; `doors`: a closet whose doors follow
 *  sensors; `flue`: a fire
 *  whose pipe follows the ceiling; `many`: more parts than a piece can have; `shape`: drawn in a way that is not parts; `missing`: its model
 *  is not in the house file, or is not valid. */
export type NoParts = 'kit' | 'library' | 'file' | 'import' | 'plant' | 'doors' | 'flue' | 'many' | 'shape' | 'missing';

export interface Piece {
  spec: ModelSpec;
  /** the house's model it is drawn with already; else it was drawn by code and becomes a model when it is saved */
  model?: string;
  /** the thing's own colours are over the model's: `spec` shows them */
  painted?: boolean;
  /** the piece is drawn this much larger in the house than `spec` says (only when it could not be worked in) */
  stretch?: P3;
  loses: Loss[];
}
export type Opened = { ok: true; piece: Piece } | { ok: false; why: NoParts; /** its simple built-in shape can be opened instead */ simple?: true };

class Unlike extends Error {}

/** The builder's calls, written down as parts. */
class Recorder extends B {
  parts: ModelPart[] = [];
  used = new Map<string, Material>();
  private add(part: Record<string, unknown>, m: Material): void {
    this.used.set(m.key, m);
    this.parts.push({ ...part, material: m.key } as unknown as ModelPart);
  }
  override box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, m: Material): void {
    const size = [Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)];
    if (Math.min(...size) < 1e-6) return;                         // as Mesh.box
    this.add({ shape: 'box', at: [(x0 + x1) / 2, (y0 + y1) / 2, Math.min(z0, z1)], size }, m);
  }
  override cone(cx: number, cy: number, r0: number, r1: number, z0: number, z1: number, m: Material): void {
    const h = z1 - z0;
    if (h < 1e-6 || Math.max(r0, r1) < 1e-6) return;
    const flip = r0 * 4 < r1, wide = flip ? r1 : r0, top = (flip ? r0 : r1) / wide;
    this.add({ shape: 'cylinder', at: [cx, cy, z0], size: [2 * wide, 2 * wide, h], ...(Math.abs(top - 1) > 1e-6 ? { top } : {}), ...(flip ? { rot: [180, 0, 0] } : {}) }, m);
  }
  override hcyl(cx: number, cy: number, cz: number, r: number, length: number, m: Material, axis: 'x' | 'y' = 'x'): void {
    this.add({ shape: 'cylinder', at: [cx, cy, cz - length / 2], size: [2 * r, 2 * r, length], rot: axis === 'x' ? [0, 90, 0] : [90, 0, 0] }, m);
  }
  override ball(cx: number, cy: number, cz: number, r: number, m: Material, squash = 1): void {
    this.add({ shape: 'ellipsoid', at: [cx, cy, cz - r * squash], size: [2 * r, 2 * r, 2 * r * squash] }, m);
  }
  override prism(pts: V2[], w0: number, w1: number, m: Material, axis: 'x' | 'y' = 'y'): void {
    const mid = (w0 + w1) / 2, thick = Math.abs(w1 - w0);
    const [u, z] = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))];
    this.add({ shape: 'panel', plane: axis === 'y' ? 'xz' : 'yz', at: axis === 'y' ? [u, mid, z] : [mid, u, z], points: pts.map((p) => [p[0] - u, p[1] - z]), thick }, m);
  }
  override poly(): void { throw new Unlike('drawn from single faces'); }
}

const round = (p: ModelPart): ModelPart => {
  const out = structuredClone(p) as any;
  out.at = out.at.map(mm);
  if (out.size) out.size = out.size.map((v: number) => Math.max(0.001, mm(v)));
  if (out.points) { out.points = out.points.map((q: P2) => q.map(mm)); out.thick = Math.max(0.001, mm(out.thick)); }
  if (out.top !== undefined) out.top = mm(out.top);
  return out;
};
const NEAR = 0.0006;
const near = (a: number, b: number) => Math.abs(a - b) < NEAR;
/** What two parts must share to be copies of each other: all but where they are. */
const look = (p: ModelPart) => { const { at, ...rest } = p; return JSON.stringify(rest); };
/** Mirroring it only moves it. */
const even = (p: ModelPart) => p.shape !== 'panel' && !p.repeat && !p.mirror && (!p.rot || (p.shape === 'cylinder' && p.top === undefined && p.rot.filter(Boolean).length === 1 && p.rot.every((r) => r % 90 === 0)));

/** Four alike in the four corners (legs) as one mirrored part, so a change to one is a change to all; and with
 *  `pairs`, two alike on either side of the middle too. */
function mirrored(parts: ModelPart[], pairs: boolean): ModelPart[] {
  const out: ModelPart[] = [], gone = new Set<number>();
  parts.forEach((p, i) => {
    if (gone.has(i)) return;
    if (!even(p)) return void out.push(p);
    const [x, y, z] = p.at, find = (a: number, b: number) => parts.findIndex((q, j) => j !== i && !gone.has(j) && look(q) === look(p) && near(q.at[0], a) && near(q.at[1], b) && near(q.at[2], z));
    const take = (mirror: 'x' | 'y' | 'xy', others: number[]) => {
      for (const j of others) gone.add(j);
      out.push({ ...p, at: [mirror === 'y' ? x : Math.abs(x), mirror === 'x' ? y : Math.abs(y), z], mirror });
    };
    if (Math.abs(x) > NEAR && Math.abs(y) > NEAR) {
      const four = [find(-x, y), find(x, -y), find(-x, -y)];
      if (four.every((j) => j >= 0)) return take('xy', four);
    }
    if (pairs) {
      if (Math.abs(x) > NEAR && find(-x, y) >= 0) return take('x', [find(-x, y)]);
      if (Math.abs(y) > NEAR && find(x, -y) >= 0) return take('y', [find(x, -y)]);
    }
    out.push(p);
  });
  return out;
}

/** Runs of `least` or more alike at even distances (a radiator's fins, a roof's slats) as one repeated part. */
function repeated(parts: ModelPart[], least: number): ModelPart[] {
  const out: ModelPart[] = [];
  for (let i = 0; i < parts.length;) {
    const p = parts[i]!, q = parts[i + 1];
    let n = 1;
    if (q && !p.repeat && look(p) === look(q)) {
      const step = [0, 1, 2].map((k) => q.at[k]! - p.at[k]!);
      const at = (k: number, by: number[]) => { const r = parts[i + k]; return !!r && look(r) === look(p) && r.at.every((v, a) => Math.abs(v - p.at[a]! - k * by[a]!) < 0.0021); };
      while (at(n, step)) n++;
      // the step in whole millimetres, as the file keeps it: taken over the whole run, and only while it still fits
      const whole = [0, 1, 2].map((k) => mm((parts[i + n - 1]!.at[k]! - p.at[k]!) / Math.max(1, n - 1)));
      if (n >= least && Array.from({ length: n }, (_, k) => at(k, whole)).every(Boolean)) { out.push({ ...p, repeat: { count: n, step: whole as P3 } }); i += n; continue; }
    }
    out.push(p);
    i++;
  }
  return out;
}

/** What a material is, from its name and look; only used when the whole thing is painted later. */
function roleOf(m: Material, main: string | null): ModelRole {
  if (m.alpha < 0.6) return 'glass';
  if (main) return main as ModelRole;
  if (m.metal > 0.3) return 'metal';
  const k = m.key;
  if (/fabric|cushion|rug|carpet/.test(k)) return 'fabric';
  if (/bedding|porcelain/.test(k)) return 'soft';
  if (/plant|leaves/.test(k)) return 'plant';
  if (/black|dark|screen|glass|water/.test(k)) return 'dark';
  return 'frame';
}
const key = (k: string, taken: Record<string, unknown>): string => {
  const base = k.startsWith('#') ? 'colour' : k.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 36) || 'colour';
  let out = base;
  for (let n = 2; Object.hasOwn(taken, out); n++) out = `${base}-${n}`;
  return out;
};
const hex = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : '#cccccc');
/** How a material of the house looks on a part of a piece, and what it is. */
export const lookOf = (m: Material): SpecMaterial => plain(m, roleOf(m, null));
const plain = (m: Material, role: ModelRole): SpecMaterial => ({ color: hex(m.color), role, rough: mm(m.rough), ...(m.metal ? { metal: mm(m.metal) } : {}) });

/** The item with `at` and `size`, as buildThing (geom/furniture.ts) reads a rectangle. */
function squared(item: Item): Item {
  if (!item.rect || item.at) return { ...item };
  const [x0, y0, x1, y1] = item.rect.map(Number) as [number, number, number, number];
  return { ...item, at: [(x0 + x1) / 2, (y0 + y1) / 2], size: [Math.abs(x1 - x0), Math.abs(y1 - y0), ...(item.size ?? []).slice(2)] };
}

const extent = (spec: ModelSpec): P3 => { const b = buildModel(spec).bounds()!; return [0, 1, 2].map((k) => b.max[k]! - b.min[k]!) as P3; };

/** What the built-in type draws for this item, as a piece; or why it cannot be one. `simple`: the item is drawn from
 *  the kit now, and its simple shape is stretched to the size it has. */
export function recorded(item: Item, mats: Materials, name: string, simple = false): { spec: ModelSpec; patterned: boolean } | NoParts {
  const it = squared(item), type = String(it.type || 'box');
  if (NOT_PIECES.has(type)) return 'plant';
  if (!Object.hasOwn(TYPES, type)) return 'shape';
  const said = simple ? LIB[type]?.[1] ?? null : null;
  if (said) it.size = [0, 1, 2].map((k) => Number(it.size?.[k] ?? said[k]));
  const b = new Recorder(new Mesh(), mats);
  try { TYPES[type]!(b, it); } catch (e) { if (e instanceof Unlike) return 'shape'; throw e; }
  if (b.mesh.triangles() || !b.parts.length) return 'shape';
  let parts = repeated(mirrored(b.parts.map(round), false), 6);
  if (parts.length > MODEL_LIMITS.parts) parts = repeated(mirrored(parts, true), 2);
  if (parts.length > MODEL_LIMITS.parts) return 'many';
  const materials: Record<string, SpecMaterial> = {}, names = new Map<string, string>();
  const main = it.material === undefined ? null : LIB[type]?.[2] ?? null;
  for (const [k, m] of b.used) {
    const n = key(k, materials);
    names.set(k, n);
    materials[n] = plain(m, roleOf(m, main && k === it.material ? main : null));
  }
  for (const p of parts) p.material = names.get(p.material)!;
  let spec: ModelSpec = { name: name.trim().slice(0, MODEL_LIMITS.name) || type, category: CATEGORY[type] ?? 'Other', size: [1, 1, 1], materials, parts };
  const drawn = extent(spec);
  if (said) {
    spec.size = drawn;
    spec = scaled(spec, it.size!.slice(0, 3).map((v, k) => Number(v) / drawn[k]!) as P3) ?? spec;
  } else {
    // the size the item says, where what is drawn agrees with it (a bed's headboard stands a little outside); else what is drawn
    spec.size = drawn.map((v, k) => { const s = Number(it.size?.[k]); return s > 0 && Math.abs(s - v) <= Math.max(0.02, s * MODEL_LIMITS.fit) ? mm(s) : Math.max(MODEL_LIMITS.min, mm(v)); }) as P3;
  }
  const r = parseModelSpec(spec);
  if (!r.ok) return Object.keys(materials).length > MODEL_LIMITS.materials ? 'many' : 'shape';
  return { spec: r.spec, patterned: [...b.used.values()].some((m) => m.extras.pattern) };
}

const OPTIONS: Record<string, string[]> = {
  kitchen: ['units', 'handle', 'worktop', 'plinth', 'counter', 'sink', 'hob', 'upper', 'upper_material'], island: ['units', 'handle', 'worktop', 'plinth', 'counter', 'sink', 'hob'],
  closet: ['doors', 'door_style'], pergola: ['roof', 'open'], shed: ['roof', 'door'],
};

/** A thing of the house, opened as a piece. `item` is the normalized one; `raw` the entry as the file has it.
 *  `simple`: a thing drawn from the kit, as its simple built-in shape. */
export function pieceOf(house: Pick<House, 'materials' | 'models' | 'defaults'>, item: Item, name: string, simple = false): Opened {
  const type = String(item.type || 'box'), model = typeof item.model === 'string' ? item.model : '', mats = new Materials(house.materials ?? {}, true);
  if (type === 'import') return { ok: false, why: 'import' };
  if (model.startsWith(HOUSE_MODEL)) {
    const id = model.slice(HOUSE_MODEL.length), own = Object.hasOwn(house.models ?? {}, id) ? house.models![id]! : null;
    if (!own) return { ok: false, why: 'missing' };
    const shown = asPainted(own, item, type, mats), it = squared(item);
    const stretch = own.size.map((v, k) => (it.size?.[k] ? Number(it.size[k]) / v : k === 2 && it.size?.[0] ? Number(it.size[0]) / own.size[0] : 1)) as P3;
    return { ok: true, piece: { spec: shown.spec, model: id, loses: shown.patterned ? ['pattern'] : [], ...(shown.painted ? { painted: true } : {}), ...(stretch.some((v) => Math.abs(v - 1) > 1e-3) ? { stretch } : {}) } };
  }
  const canSimple = !NOT_PIECES.has(type) && Object.hasOwn(LIB, type);
  if (model && !simple) return { ok: false, why: model.startsWith('lib:') ? 'library' : /\.(glb|gltf)$/i.test(model) ? 'file' : 'kit', ...(canSimple ? { simple: true as const } : {}) };
  if (!model && !simple && drawnFromModel(item, house.defaults?.furniture)) {
    const from = LIB[type]?.[0];
    return { ok: false, why: typeof from === 'string' && from.startsWith('lib:') ? 'library' : 'kit', ...(canSimple ? { simple: true as const } : {}) };
  }
  if (HAS_FLUE.has(type) && item.flue !== 'none') return { ok: false, why: 'flue' };
  if (type === 'closet' && closetSensorDoors(item).length) return { ok: false, why: 'doors' };
  const r = recorded(item, mats, name, simple);
  if (typeof r === 'string') return { ok: false, why: r };
  const loses: Loss[] = [];
  if (OPTIONS[type]) loses.push('options');
  if (item.component) loses.push('component');
  if (type === 'tv' && item.entity) loses.push('screen');
  if (r.patterned) loses.push('pattern');
  return { ok: true, piece: { spec: r.spec, loses } };
}

/** The model as this thing shows it: its own paint in the model's materials. */
function asPainted(own: ModelSpec, item: Item, type: string, mats: Materials): { spec: ModelSpec; painted: boolean; patterned: boolean } {
  const get = specMaterial(own, modelPaint(item, type, own), mats, item.keep_materials !== false), spec = structuredClone(own);
  let painted = false, patterned = false;
  for (const [k, s] of Object.entries(own.materials)) {
    const base: Material = { key: k, name: k, color: s.color, rough: s.rough ?? 0.7, metal: s.metal ?? 0, alpha: s.role === 'glass' ? 0.35 : 1, extras: {} }, m = get(base);
    if (hex(m.color) === s.color && mm(m.rough) === mm(base.rough) && mm(m.metal) === mm(base.metal)) continue;
    spec.materials[k] = plain(m, s.role);
    painted = true;
    if (m.extras.pattern) patterned = true;
  }
  return { spec, painted, patterned };
}

// --- in the house ------------------------------------------------------------------------------------------------
/** Every thing of the house that can hold a model, as built. */
export function things(house: Pick<House, 'floors' | 'site'>): Item[] {
  const lists: unknown[] = [...house.floors.flatMap((f) => [f.furniture, f.devices, f.lamps]), house.site?.outdoor];
  return lists.flatMap((l) => (Array.isArray(l) ? (l as Item[]) : []));
}
const OWN = new Set(['uid', 'src', 'id', 'name', 'at', 'rect', 'rot', 'z', 'entity', 'kind', 'note', 'notes', 'confirmed', 'guessed', 'provenance', 'tags', 'label', 'level', 'rules']);
const sameThing = (it: Item) => JSON.stringify(Object.entries(squared(it)).filter(([k, v]) => !OWN.has(k) && v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The things that would follow a change for all: those drawn with the same house model, or for a thing drawn by code
 *  those of the same type, size, colours and options (four chairs round a table). The thing itself is first. */
export function alike(house: Pick<House, 'floors' | 'site'>, item: Item): Item[] {
  const model = typeof item.model === 'string' && item.model.startsWith(HOUSE_MODEL) ? item.model : null, as = model ? '' : sameThing(item);
  return [item, ...things(house).filter((x) => x.uid !== item.uid && (model ? x.model === model : sameThing(x) === as))];
}

/** Keys that paint a thing over its model's colours. */
const PAINT = ['material', 'frame', 'fabric', 'soft', 'metal', 'dark', 'glass', 'plant', 'soft_metal', 'legs', 'bedding', 'keep_materials'];
export const unpaint = (doc: HouseDocument, path: Path) => {
  const it = doc.get(path) as Record<string, unknown>;
  for (const k of PAINT) if (it[k] !== undefined && !notPaint(it, k)) doc.remove([...path, k]);
  if (typeof it.lamp === 'string' && !it.lamp.startsWith('light.')) doc.remove([...path, 'lamp']);
};
const itemAt = (doc: HouseDocument, uid: string) => { const hit = doc.findItem(uid); if (!hit) throw new Error('this thing is no longer in the house'); return hit; };

/** Write a model over the one the house has: only what differs, so comments stay with the parts they are about.
 *  `from[i]`: which of the old parts part i was, or null for a new one; the new ones are last. */
export function writeModel(doc: HouseDocument, id: string, spec: ModelSpec, from: readonly (number | null)[]): void {
  const path: Path = ['models', id], raw = doc.get(path) as any, kept = from.filter((v): v is number => v !== null);
  const count = Array.isArray(raw?.parts) ? raw.parts.length : 0;
  const lined = kept.every((v, i) => v < count && (i === 0 || v > kept[i - 1]!)) && from.slice(0, kept.length).every((v) => v !== null);
  if (lined) {
    for (let i = count - 1; i >= 0; i--) if (!kept.includes(i)) doc.remove([...path, 'parts', i]);
    spec.parts.forEach((p, i) => { if (i < kept.length) doc.set([...path, 'parts', i], p); else doc.insert([...path, 'parts'], i, p); });
  }
  const { parts, ...rest } = spec;
  for (const [k, v] of Object.entries(lined ? rest : spec)) doc.set([...path, k], v);
}

/** Give a thing the house model `id`, in the place of what it is drawn as now. Its id, name, place, turn, height, Home
 *  Assistant link and notes stay. `type`: what it is (a component may be where it says so). */
export function useModel(doc: HouseDocument, uid: string, id: string, size: SizeRule, type = 'box'): void {
  const { path, item } = itemAt(doc, uid), model = HOUSE_MODEL + id;
  const made = typeof item.model === 'string' && item.model.startsWith(HOUSE_MODEL) && !item.component, next = applyRule(item, size);
  const placed = path[0] === 'site' ? path[1] === 'outdoor' : path[2] === 'furniture';
  if (made || !placed) {
    unpaint(doc, path);
    if (item.model !== model) doc.set([...path, 'model'], model);
    if (next && JSON.stringify(next) !== JSON.stringify(item.size)) doc.set([...path, 'size'], next);
    if (!made) for (const k of ['component', 'parts', ...PIECE_KEYS]) if (!PAINT.includes(k) && !KEEP.includes(k) && (doc.get(path) as any)[k] !== undefined) doc.remove([...path, k]);
    return;
  }
  const keep = KEEP.filter((k) => item[k] !== undefined && !(k === 'upper' && item.type === 'kitchen')).map((k) => [k, item[k]] as const);
  replaceItem(doc, uid, { type: type === 'parts' || type === 'cylinder' ? 'box' : type, model, ...(next ? { size: next } : {}) });
  const now = itemAt(doc, uid).path;
  for (const [k, v] of keep) doc.set([...now, k], v);
}
/** What the thing is to the viewer, not how it is drawn: kept (replaceItem takes them with the old piece). */
const KEEP = ['exterior', 'upper', 'stretch'];
