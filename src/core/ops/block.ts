// Solid blocks as commands (#87): block.add, block.set and block.delete on floors[i].blocks. A block is
// a solid mass that is not a room (a chimney or closet core): drawn filled in the plan, a filled top at
// the floor view's cut, a boundary for rooms. A block is "<floor>.blocks[k]" or an alias.
// block.push moves a side or the top, and block.cut.add/.set/.delete edit its recesses and holes (#223);
// a cut is its block and its number in `cuts`.
import type { HouseDocument, Path } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { cutVolumes, keptCuts, pushOutline, rectOutline, sideIndex, type CutSpec } from '../../geom/block-solid.ts';
import type { P2 } from '../spec.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export const BLOCK_KEYS = ['name', 'rect', 'points', 'height', 'material'] as const;
export const BLOCK_ADD_FIELDS = ['floor', ...BLOCK_KEYS];
export const BLOCK_SET_FIELDS = ['block', ...BLOCK_KEYS];
export const CUT_KEYS = ['side', 'at', 'size', 'depth', 'hole'] as const;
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

/** A block's corners as the file has them: what side numbers count (a rect: south, east, north, west). */
export const blockOutline = (b: { rect?: number[]; points?: number[][] }): P2[] => (b.rect ? rectOutline(b.rect) : b.points!.map((p) => [p[0]!, p[1]!] as P2));

/** The first cut that no longer fits the block, said plainly. */
function fits(doc: HouseDocument, fi: number, k: number, floorHeight: number): void {
  const b = doc.raw().floors[fi].blocks[k];
  if (!Array.isArray(b.cuts) || !b.cuts.every((c: unknown) => isObj(c) && Array.isArray(c.at) && Array.isArray(c.size))) return;   // normalize says what is wrong
  const got = cutVolumes(blockOutline(b), Number(b.height ?? floorHeight), b.cuts as CutSpec[]);
  if (!Array.isArray(got)) throw new OpError(got.problem, 'cuts', `cuts[${got.cut}]: ${got.problem}`);
}

function push(doc: HouseDocument, c: BlockCommand, t: { fi: number; k: number }, floorHeight: number, len: Len): string[] {
  const path: Path = ['floors', t.fi, 'blocks', t.k];
  const b = doc.raw().floors[t.fi].blocks[t.k], by = len(c.by, 'by', true);
  if (!by) throw new OpError('by is how far the side moves out (metres; negative: in)', 'by');
  if (c.side === 'top') {
    const h = r3(Number(b.height ?? floorHeight) + by);
    if (!(h > 0.01)) throw new OpError('The block would be thinner than 1 cm', 'by');
    doc.set([...path, 'height'], h);
    return ['height'];
  }
  const was = blockOutline(b);
  const i = sideIndex(was, typeof c.side === 'string' && /^\d+$/.test(c.side) ? Number(c.side) : c.side);
  if (typeof i === 'string') throw new OpError(i, 'side');
  const got = pushOutline(was, i, by);
  if (typeof got === 'string') throw new OpError(got, 'by');
  const now = got.map((p) => [r3(p[0]), r3(p[1])] as P2);
  if (b.rect) {
    // one number of the rect moves: the lowest or highest x or y, wherever the file has it
    const axis = i % 2 ? 0 : 1, high = i === 1 || i === 2, pair = [axis, axis + 2];
    const n = pair.reduce((m, q) => ((high ? b.rect[q] > b.rect[m] : b.rect[q] < b.rect[m]) ? q : m), pair[0]!);
    doc.set([...path, 'rect', n], now[i]![axis]);
  } else {
    now.forEach((p, v) => p.forEach((x, a) => { if (Math.abs(x - b.points[v][a]) > 1e-9 && (v === i || v === (i + 1) % now.length)) doc.set([...path, 'points', v, a], x); }));
  }
  if (Array.isArray(b.cuts)) keptCuts(was, now, b.cuts).forEach((at, n) => { if (at) doc.set([...path, 'cuts', n, 'at'], at); });
  return [b.rect ? 'rect' : 'points'];
}

function cutCommand(doc: HouseDocument, c: BlockCommand, t: { fi: number; k: number }, len: Len): { cut: number; fields?: string[]; removed?: boolean } {
  const path: Path = ['floors', t.fi, 'blocks', t.k];
  const b = doc.raw().floors[t.fi].blocks[t.k], count = Array.isArray(b.cuts) ? b.cuts.length : 0;
  const given: Record<string, unknown> = {};
  for (const f of CUT_KEYS) if (c[f] !== undefined) given[f] = c[f];
  if (given.side != null) {
    if (typeof given.side === 'string' && /^\d+$/.test(given.side)) given.side = Number(given.side);
    if (given.side !== 'top') {
      const i = sideIndex(blockOutline(b), given.side);
      if (typeof i === 'string') throw new OpError(i, 'side');
    }
  }
  for (const f of ['at', 'size']) {
    if (given[f] == null) continue;
    if (!Array.isArray(given[f]) || (given[f] as unknown[]).length !== 2) throw new OpError(`${f} is two lengths`, f);
    given[f] = (given[f] as unknown[]).map((v) => r3(len(v, f, true)));
  }
  if (given.depth != null) given.depth = r3(len(given.depth, 'depth', true));
  if (given.hole != null && typeof given.hole !== 'boolean') throw new OpError('hole is true or false', 'hole');
  if (given.hole === true && given.depth != null) throw new OpError('A hole goes all the way through: leave the depth out', 'depth');
  if (c.op === 'block.cut.add') {
    for (const f of ['side', 'at', 'size']) if (given[f] == null) throw new OpError(`a cut needs ${f}`, f);
    if (given.hole !== true && given.depth == null) throw new OpError('a cut needs depth, or hole: true', 'depth');
    const cut: Record<string, unknown> = { side: given.side, at: given.at, size: given.size, ...(given.hole === true ? { hole: true } : { depth: given.depth }) };
    doc.insert([...path, 'cuts'], count, cut);
    return { cut: count, fields: Object.keys(cut) };
  }
  const n = typeof c.cut === 'string' && /^\d+$/.test(c.cut) ? Number(c.cut) : c.cut;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n >= count) throw new OpError(count ? `cut is 0 to ${count - 1}` : 'the block has no cuts', 'cut');
  if (c.op === 'block.cut.delete') {
    doc.remove(count > 1 ? [...path, 'cuts', n] : [...path, 'cuts']);
    return { cut: n, removed: true };
  }
  const fields = Object.keys(given);
  if (!fields.length) throw new OpError(`give a field to set: ${CUT_KEYS.join(', ')}`, 'cut');
  const cur = b.cuts[n], at: Path = [...path, 'cuts', n];
  // a hole has no depth, and giving a depth makes it a recess
  if (given.hole === true && cur.depth !== undefined) doc.remove([...at, 'depth']);
  if (given.depth != null && cur.hole !== undefined) { doc.remove([...at, 'hole']); delete given.hole; }
  for (const [f, v] of Object.entries(given)) {
    if (v === null || (f === 'hole' && v === false)) { if (cur[f] !== undefined) doc.remove([...at, f]); } else doc.set([...at, f], v);
  }
  return { cut: n, fields };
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
  const floorHeight = () => normalize(doc.raw()).floors[t.fi]!.height;
  if (c.op === 'block.push' || c.op.startsWith('block.cut.')) {
    const H = floorHeight();
    const change = c.op === 'block.push' ? { id, fields: push(doc, c, t, H, len) } : { id, ...cutCommand(doc, c, t, len) };
    fits(doc, t.fi, t.k, H);
    check(doc);
    return { change, target: { kind: 'block', ...t } };
  }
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
  const H = floorHeight();               // read while the block still has an outline
  if (given.rect != null && cur.points !== undefined && given.points == null) doc.remove([...path, 'points']);
  if (given.points != null && cur.rect !== undefined && given.rect == null) doc.remove([...path, 'rect']);
  for (const f of ['rect', 'points']) if (given[f] === null) throw new OpError(`a block keeps its outline: give the other of rect and points instead of removing ${f}`, f);
  for (const [f, v] of Object.entries(given)) {
    if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
  fits(doc, t.fi, t.k, H);
  check(doc);
  return { change: { id, fields }, target: { kind: 'block', ...t } };
}

export const BLOCK_OPS = ['block.add', 'block.set', 'block.delete', 'block.push', 'block.cut.add', 'block.cut.set', 'block.cut.delete'];
export const BLOCK_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'block.add', fields: BLOCK_ADD_FIELDS, summary: 'add a solid block that is not a room (a chimney or closet core) to a floor: rect [x0, y0, x1, y1] or points, height (default: the floor\'s height), material (wall). Cut like a wall in the floor view (a filled top), filled in the plan, and a boundary for rooms (room.add from_click). Alias names it', example: '{"op":"block.add","floor":"ground","rect":[5.3,1.8,7.1,5.2],"height":2.5,"as":"core"}' },
  { op: 'block.set', fields: BLOCK_SET_FIELDS, summary: 'change a block ("ground.blocks[0]" or alias); null removes an optional key (height: back to the floor\'s)', example: '{"op":"block.set","block":"ground.blocks[0]","height":null,"material":"brick"}' },
  { op: 'block.delete', fields: ['block'], summary: 'delete a block', example: '{"op":"block.delete","block":"ground.blocks[0]"}' },
  { op: 'block.push', fields: ['block', 'side', 'by'], summary: 'push or pull one face of a block by metres (negative: in): side is the number of an outline edge (from corner k to k + 1; a rect: 0 south, 1 east, 2 north, 3 west), n/s/e/w, or "top". The neighbouring sides keep their directions, cuts stay where they are (one on the pushed face goes with it); refused when the outline would cross itself or get thinner than 1 cm', example: '{"op":"block.push","block":"ground.blocks[0]","side":"e","by":0.4}' },
  { op: 'block.cut.add', fields: ['block', ...CUT_KEYS], summary: 'cut a recess or a hole into a block: side (number, n/s/e/w or "top"), at [along the face from its left end seen from outside, above the floor] (top: [along side 0, in from it]), size [width, height], and depth, or hole: true to go all the way through', example: '{"op":"block.cut.add","block":"ground.blocks[0]","side":"s","at":[0.4,0.6],"size":[0.6,0.8],"depth":0.2}' },
  { op: 'block.cut.set', fields: ['block', 'cut', ...CUT_KEYS], summary: 'change cut number `cut` of a block; hole: true drops its depth, a depth makes a hole a recess', example: '{"op":"block.cut.set","block":"ground.blocks[0]","cut":0,"depth":0.3}' },
  { op: 'block.cut.delete', fields: ['block', 'cut'], summary: 'fill a recess or hole again', example: '{"op":"block.cut.delete","block":"ground.blocks[0]","cut":0}' },
];
