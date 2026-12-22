// Solid blocks as commands (#87): block.add, block.set and block.delete on floors[i].blocks. A block is
// a solid mass that is not a room (a chimney or closet core): drawn filled in the plan, a filled top at
// the floor view's cut, a boundary for rooms. A block is "<floor>.blocks[k]" or an alias.
import type { HouseDocument, Path } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError, floorIndex } from '../edit-ops.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export const BLOCK_KEYS = ['name', 'rect', 'points', 'height', 'material'] as const;
export const BLOCK_ADD_FIELDS = ['floor', ...BLOCK_KEYS];
export const BLOCK_SET_FIELDS = ['block', ...BLOCK_KEYS];
export type BlockCommand = { op: string; [k: string]: unknown };
export type BlockTarget = { kind: 'block'; fi: number; k: number };
type Aliases = Map<string, { kind: string; [k: string]: unknown }>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const REF = /^([^.\s]+)\.blocks\[(\d+)\]$/;
const src = (raw: any, fi: number, k: number) => `${raw.floors[fi].id}.blocks[${k}]`;
const check = (doc: HouseDocument) => { try { normalize(doc.raw()); } catch (e) { throw new OpError((e as Error).message); } };

function target(doc: HouseDocument, v: unknown, aliases: Aliases): { fi: number; k: number } {
  if (typeof v !== 'string' || !v) throw new OpError('block is "ground.blocks[0]" or an alias', 'block');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'block') throw new OpError(`${v} is not a block alias from this batch`, 'block');
    return { fi: t.fi as number, k: t.k as number };
  }
  const m = REF.exec(v);
  if (!m) throw new OpError(`expected a block like "ground.blocks[0]", not '${v}'`, 'block');
  const raw = doc.raw(), fi = floorIndex(raw, m[1]), k = Number(m[2]);
  if (!isObj(raw.floors[fi].blocks?.[k])) throw new OpError(`there is no block ${v}`, 'block');
  return { fi, k };
}

export function blockCommand(doc: HouseDocument, c: BlockCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: BlockTarget } {
  const given: Record<string, unknown> = {};
  for (const k of BLOCK_KEYS) if (c[k] !== undefined) given[k] = c[k];
  if (given.rect != null) {
    if (!Array.isArray(given.rect) || given.rect.length !== 4) throw new OpError('rect is [x0, y0, x1, y1] in metres', 'rect');
    const [a, b, d, e] = given.rect.map((v) => r3(len(v, 'rect', true)));
    given.rect = [Math.min(a, d), Math.min(b, e), Math.max(a, d), Math.max(b, e)];
  }
  if (given.points != null) {
    if (!Array.isArray(given.points) || given.points.length < 3 || !given.points.every((p) => Array.isArray(p) && p.length === 2)) throw new OpError('points is a list of at least three [x, y]', 'points');
    given.points = (given.points as unknown[][]).map((p) => p.map((v) => r3(len(v, 'points', true))));
  }
  if (given.height != null) { given.height = len(given.height, 'height'); if (!((given.height as number) > 0.01)) throw new OpError('height must be more than 1 cm (null: the floor\'s height)', 'height'); }
  if (given.material != null && (typeof given.material !== 'string' || !/^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/.test(given.material))) throw new OpError('material is a material id or "#rrggbb"', 'material');
  if (given.name != null && (typeof given.name !== 'string' || !given.name.trim())) throw new OpError('name must be a non-empty string', 'name');
  const raw = doc.raw();
  if (c.op === 'block.add') {
    if (typeof c.floor !== 'string' || !c.floor) throw new OpError('floor must be a floor id', 'floor');
    if ((given.rect == null) === (given.points == null)) throw new OpError('give rect or points (one of them)', 'rect');
    const fi = floorIndex(raw, c.floor), ordered: Record<string, unknown> = {};
    for (const k of BLOCK_KEYS) if (given[k] != null) ordered[k] = given[k];
    const list = raw.floors[fi].blocks, k = Array.isArray(list) ? list.length : 0;
    doc.insert(['floors', fi, 'blocks'], k, ordered);
    check(doc);
    return { change: { id: src(raw, fi, k), ...(ordered.rect ? { rect: ordered.rect } : { points: ordered.points }) }, target: { kind: 'block', fi, k } };
  }
  const t = target(doc, c.block, aliases);
  const path: Path = ['floors', t.fi, 'blocks', t.k];
  const id = src(raw, t.fi, t.k);
  if (c.op === 'block.delete') {
    if (raw.floors[t.fi].blocks.length > 1) doc.remove(path); else doc.remove(['floors', t.fi, 'blocks']);
    for (const [a, v] of aliases) {
      if (v.kind !== 'block' || v.fi !== t.fi) continue;
      if (v.k === t.k) aliases.delete(a); else if ((v.k as number) > t.k) aliases.set(a, { ...v, k: (v.k as number) - 1 });
    }
    return { change: { id, removed: true } };
  }
  const fields = Object.keys(given);
  if (!fields.length) throw new OpError(`give a field to set: ${BLOCK_KEYS.join(', ')}`, 'block');
  const cur = raw.floors[t.fi].blocks[t.k];
  if (given.rect != null && cur.points !== undefined && given.points == null) doc.remove([...path, 'points']);
  if (given.points != null && cur.rect !== undefined && given.rect == null) doc.remove([...path, 'rect']);
  for (const f of ['rect', 'points']) if (given[f] === null) throw new OpError(`a block keeps its outline: give the other of rect and points instead of removing ${f}`, f);
  for (const [f, v] of Object.entries(given)) {
    if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
  check(doc);
  return { change: { id, fields }, target: { kind: 'block', ...t } };
}

export const BLOCK_OPS = ['block.add', 'block.set', 'block.delete'];
export const BLOCK_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'block.add', fields: BLOCK_ADD_FIELDS, summary: 'add a solid block that is not a room (a chimney or closet core) to a floor: rect [x0, y0, x1, y1] or points, height (default: the floor\'s height), material (wall). Cut like a wall in the floor view (a filled top), filled in the plan, and a boundary for rooms (room.add from_click). Alias names it', example: '{"op":"block.add","floor":"ground","rect":[5.3,1.8,7.1,5.2],"height":2.5,"as":"core"}' },
  { op: 'block.set', fields: BLOCK_SET_FIELDS, summary: 'change a block ("ground.blocks[0]" or alias); null removes an optional key (height: back to the floor\'s)', example: '{"op":"block.set","block":"ground.blocks[0]","height":null,"material":"brick"}' },
  { op: 'block.delete', fields: ['block'], summary: 'delete a block', example: '{"op":"block.delete","block":"ground.blocks[0]"}' },
];
