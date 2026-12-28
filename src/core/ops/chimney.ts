// Chimneys through the floors as commands (#859, core/chimneys.ts): chimney.add, .set, .push, .delete, the fireplace
// openings (chimney.opening.*), and chimney.from, which makes one chimney of a roof's own chimney and the solid blocks
// drawn under it when somebody asks for that. A chimney is "<floor>.chimneys[k]" (the floor it starts on) or an alias.
import type { HouseDocument, Path } from '../document.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { CHIMNEY_DEFAULTS, CHIMNEY_SRC, chimneyAt, chimneyFloors, chimneyPart, chimneyRect, reaches, type Chimney, type ChimneyOpening } from '../chimneys.ts';
import { cutVolumes, keptCuts, rectOutline, sideFace } from '../../geom/block-solid.ts';
import { stackOf } from '../outbuild.ts';
import type { House, P2, Side } from '../spec.ts';
import { roofAt, roofIndex, roofsOf } from './roof.ts';

export const CHIMNEY_KEYS = ['name', 'at', 'size', 'material', 'to', 'above'] as const;
export const CHIMNEY_OPENING_KEYS = ['floor', 'side', 'at', 'size', 'depth'] as const;
const SIDES = ['s', 'e', 'n', 'w'] as const;          // as a rect's outline numbers them
export type ChimneyCommand = { op: string; [k: string]: unknown };
export type ChimneyTarget = { kind: 'chimney'; fi: number; k: number };
type Aliases = Map<string, { kind: string; [k: string]: unknown }>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const srcOf = (raw: any, fi: number, k: number) => `${raw.floors[fi].id}.chimneys[${k}]`;
const pathOf = (t: { fi: number; k: number }): Path => ['floors', t.fi, 'chimneys', t.k];
/** The house now, what is wrong with a chimney said without its place in the file. */
const houseOf = (doc: HouseDocument): House => {
  try { return doc.house(); } catch (e) { throw new OpError((e as Error).message.replace(/^\S+\.chimneys\[\d+\], opening \d+: /, '')); }
};
const chimneyOf = (h: House, src: string): Chimney => chimneyAt(h, src) ?? (() => { throw new OpError(`there is no chimney ${src}`, 'chimney'); })();

function target(doc: HouseDocument, v: unknown, aliases: Aliases): { fi: number; k: number } {
  if (typeof v !== 'string' || !v) throw new OpError('chimney is "ground.chimneys[0]" or an alias', 'chimney');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'chimney') throw new OpError(`${v} is not a chimney alias from this batch`, 'chimney');
    return { fi: t.fi as number, k: t.k as number };
  }
  const m = CHIMNEY_SRC.exec(v);
  if (!m) throw new OpError(`expected a chimney like "ground.chimneys[0]", not '${v}'`, 'chimney');
  const raw = doc.raw(), fi = floorIndex(raw, m[1]), k = Number(m[2]);
  if (!isObj(raw.floors[fi].chimneys?.[k])) throw new OpError(`there is no chimney ${v}`, 'chimney');
  return { fi, k };
}

function pair(v: unknown, field: string, len: Len, signed: boolean): P2 {
  if (!Array.isArray(v) || v.length !== 2) throw new OpError(`${field} is two lengths`, field);
  return v.map((x) => r3(len(x, field, signed))) as P2;
}

/** The chimney's own fields as given, checked. */
function fieldsOf(c: ChimneyCommand, len: Len): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of CHIMNEY_KEYS) if (c[k] !== undefined) out[k] = c[k];
  if (out.at != null) out.at = pair(out.at, 'at', len, true);
  if (out.size != null) {
    out.size = pair(out.size, 'size', len, false);
    if (!(out.size as P2).every((v) => v > 0.05)) throw new OpError('size is [w, d], more than 5 cm each', 'size');
  }
  if (out.above != null) out.above = r3(len(out.above, 'above'));
  if (out.material != null && (typeof out.material !== 'string' || !/^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/.test(out.material))) throw new OpError('material is a material id or "#rrggbb"', 'material');
  if (out.name != null && (typeof out.name !== 'string' || !out.name.trim())) throw new OpError('name must be a non-empty string', 'name');
  if (out.to != null && typeof out.to !== 'string') throw new OpError('to is a floor id', 'to');
  return out;
}

function write(doc: HouseDocument, path: Path, cur: Record<string, any>, given: Record<string, unknown>): void {
  for (const [f, v] of Object.entries(given)) {
    if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
}

/** The openings kept where they stood in the room after the chimney's outline changed. */
function keepOpenings(doc: HouseDocument, t: { fi: number; k: number }, was: Chimney): void {
  const e = doc.raw().floors[t.fi].chimneys[t.k];
  if (!Array.isArray(e.openings) || !e.openings.length) return;
  const now = rectOutline(chimneyRect({ at: e.at, size: e.size ?? CHIMNEY_DEFAULTS.size }));
  keptCuts(rectOutline(chimneyRect(was)), now, e.openings).forEach((at, n) => { if (at) doc.set([...pathOf(t), 'openings', n, 'at'], at); });
}

function push(doc: HouseDocument, c: ChimneyCommand, t: { fi: number; k: number }, was: Chimney, len: Len): string[] {
  const by = r3(len(c.by, 'by', true)), side = c.side as Side;
  if (!SIDES.includes(side as any)) throw new OpError('side is n, s, e or w', 'side');
  if (!by) throw new OpError('by is how far the side moves out (metres; negative: in)', 'by');
  const a = side === 'e' || side === 'w' ? 0 : 1, out = side === 'e' || side === 'n' ? 1 : -1;
  const size: P2 = [...was.size], at: P2 = [...was.at];
  size[a] = r3(size[a]! + by);
  if (!(size[a]! > 0.05)) throw new OpError('The chimney would be thinner than 5 cm', 'by');
  at[a] = Math.round((at[a]! + (out * by) / 2) * 1e4) / 1e4;
  doc.set([...pathOf(t), 'at'], at);
  doc.set([...pathOf(t), 'size'], size);
  keepOpenings(doc, t, was);
  return ['at', 'size'];
}

/** A fireplace opening's fields where they are not given: in the middle of the side, 30 cm up. */
export function openingDefaults(c: Pick<Chimney, 'size'>, side: Side, floorHeight: number): { at: P2; size: P2; depth: number } {
  const [w, d] = side === 'n' || side === 's' ? c.size : [c.size[1], c.size[0]];
  const width = r3(Math.max(0.05, Math.min(0.8, w - 0.2, w * 0.8))), height = r3(Math.min(0.6, floorHeight / 3)), depth = r3(Math.max(0.02, Math.min(0.4, d - 0.1, d * 0.7)));
  return { at: [r3((w - width) / 2), r3(Math.min(0.3, floorHeight / 6))], size: [width, height], depth };
}

function opening(doc: HouseDocument, c: ChimneyCommand, t: { fi: number; k: number }, was: Chimney, len: Len): Record<string, unknown> {
  const path: Path = [...pathOf(t), 'openings'], raw = doc.raw(), count = was.openings.length;
  const given: Record<string, unknown> = {};
  for (const f of CHIMNEY_OPENING_KEYS) if (c[f] !== undefined) given[f] = c[f];
  for (const f of ['at', 'size']) if (given[f] != null) given[f] = pair(given[f], f, len, true);
  if (given.depth != null) given.depth = r3(len(given.depth, 'depth', true));
  if (given.side != null && !SIDES.includes(given.side as any)) throw new OpError('side is n, s, e or w', 'side');
  if (given.floor != null) {
    const id = String(raw.floors[floorIndex(raw, given.floor)].id);
    if (!was.floors.includes(id)) throw new OpError(`the chimney does not go through floor ${id} (it goes through ${was.floors.join(', ')})`, 'floor');
    given.floor = id;
  }
  if (c.op === 'chimney.opening.add') {
    const floor = String(given.floor ?? was.floors[0]), side = (given.side ?? 's') as Side;
    const own = openingDefaults(was, side, chimneyPart(doc.house().floors, was, was.floors.indexOf(floor)));
    const o: Record<string, unknown> = { floor, side, at: given.at ?? own.at, size: given.size ?? own.size, depth: given.depth ?? own.depth };
    doc.insert(path, count, o);
    return { opening: count, fields: Object.keys(o) };
  }
  const n = typeof c.opening === 'string' && /^\d+$/.test(c.opening) ? Number(c.opening) : c.opening;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n >= count) throw new OpError(count ? `opening is 0 to ${count - 1}` : 'the chimney has no openings', 'opening');
  if (c.op === 'chimney.opening.delete') {
    doc.remove(count > 1 ? [...path, n] : path);
    return { opening: n, removed: true };
  }
  const fields = Object.keys(given);
  if (!fields.length) throw new OpError(`give a field to set: ${CHIMNEY_OPENING_KEYS.join(', ')}`, 'opening');
  for (const f of ['side', 'at', 'size', 'depth']) if (given[f] === null) throw new OpError(`an opening keeps its ${f}`, f);
  write(doc, [...path, n], raw.floors[t.fi].chimneys[t.k].openings[n], given);
  return { opening: n, fields };
}

/** Entry t to another floor's list, the openings that named no floor staying where they are. */
function startOn(doc: HouseDocument, t: { fi: number; k: number }, to: number, aliases: Aliases): { fi: number; k: number } {
  const raw = doc.raw(), from = String(raw.floors[t.fi].id), e = raw.floors[t.fi].chimneys[t.k];
  (Array.isArray(e.openings) ? e.openings : []).forEach((o: any, n: number) => { if (isObj(o) && o.floor == null) doc.set([...pathOf(t), 'openings', n, 'floor'], from); });
  const now = { fi: to, k: doc.transfer(pathOf(t), ['floors', to, 'chimneys']) };
  for (const [a, v] of aliases) {
    if (v.kind !== 'chimney' || v.fi !== t.fi) continue;
    if (v.k === t.k) aliases.set(a, { ...v, ...now }); else if ((v.k as number) > t.k) aliases.set(a, { ...v, k: (v.k as number) - 1 });
  }
  return now;
}

/** Openings on floors the chimney no longer passes are refused, not dropped in silence. */
function openingsFit(h: House, src: string): void {
  const c = chimneyOf(h, src), left = c.openings.findIndex((o) => !c.floors.includes(o.floor));
  if (left >= 0) throw new OpError(`opening ${left} is on floor ${c.openings[left]!.floor}, which the chimney would no longer go through: move or delete it first`, 'to');
}

function add(doc: HouseDocument, floor: unknown, given: Record<string, unknown>, openings?: Record<string, unknown>[]): { change: Record<string, unknown>; target: ChimneyTarget } {
  if (typeof floor !== 'string' || !floor) throw new OpError('floor must be the id of the floor it starts on', 'floor');
  if (given.at == null) throw new OpError('at is the middle of the chimney [x, y]', 'at');
  const raw = doc.raw(), fi = floorIndex(raw, floor), entry: Record<string, unknown> = {};
  for (const k of CHIMNEY_KEYS) if (given[k] != null) entry[k] = given[k];
  if (entry.size === undefined) entry.size = [...CHIMNEY_DEFAULTS.size];
  if (openings?.length) entry.openings = openings;
  const list = raw.floors[fi].chimneys, k = Array.isArray(list) ? list.length : 0;
  doc.insert(['floors', fi, 'chimneys'], k, entry);
  const id = srcOf(raw, fi, k), h = houseOf(doc), c = chimneyOf(h, id);
  openingsFit(h, id);
  return { change: { id, floors: c.floors, roof: c.through }, target: { kind: 'chimney', fi, k } };
}

/** chimney.from: one chimney of a roof's chimney and solid blocks that stand over each other. */
function from(doc: HouseDocument, c: ChimneyCommand, len: Len, aliases: Aliases): { change: Record<string, unknown>; target: ChimneyTarget } {
  const h = houseOf(doc), raw = doc.raw(), refs = c.blocks === undefined ? [] : c.blocks;
  if (!Array.isArray(refs) || !refs.every((b) => typeof b === 'string')) throw new OpError('blocks is a list of solid blocks, like ["ground.blocks[0]"]', 'blocks');
  if (!refs.length && c.roof === undefined) throw new OpError('give the roof whose chimney it is, blocks, or both', 'blocks');
  const blocks = [...new Set(refs as string[])].map((ref) => {
    const m = /^([^.\s]+)\.blocks\[(\d+)\]$/.exec(ref), fi = m ? floorIndex(raw, m[1]) : -1, b = m && raw.floors[fi].blocks?.[Number(m[2])];
    if (!m || !isObj(b)) throw new OpError(`there is no block ${ref}`, 'blocks');
    const floor = h.floors.find((f) => f.id === String(raw.floors[fi].id))!, own = floor.blocks!.find((x) => x.src === ref)!;
    if (!own.rect) throw new OpError(`${ref} is not a rectangle: a chimney is one`, 'blocks');
    return { ref, fi, k: Number(m[2]), b, rect: own.rect, floor };
  }).sort((a, b) => a.floor.z - b.floor.z);
  const ri = c.roof === undefined ? -1 : roofIndex(doc, c.roof, aliases as any), roof = ri < 0 ? null : h.site.roofs[ri]!;
  if (roof && !roof.chimney) throw new OpError(`the roof ${roof.name} has no chimney`, 'roof');
  const given = fieldsOf(c, len), low = blocks[0];
  const base = low ? { at: [r3((low.rect[0] + low.rect[2]) / 2), r3((low.rect[1] + low.rect[3]) / 2)] as P2, size: [r3(low.rect[2] - low.rect[0]), r3(low.rect[3] - low.rect[1])] as P2 }
    : { at: roof!.chimney!.at, size: roof!.chimney!.size ?? CHIMNEY_DEFAULTS.size };
  const at = (given.at ?? base.at) as P2, size = (given.size ?? base.size) as P2, rect = chimneyRect({ at, size });
  // the pieces have to stand over each other
  const meets = (q: readonly number[]) => Math.min(q[2]!, rect[2]) - Math.max(q[0]!, rect[0]) > 0.01 && Math.min(q[3]!, rect[3]) - Math.max(q[1]!, rect[1]) > 0.01;
  for (const b of blocks) if (!meets(b.rect)) throw new OpError(`${b.ref} does not stand over the others`, 'blocks');
  if (roof && !meets(chimneyRect({ at: roof.chimney!.at, size: roof.chimney!.size ?? CHIMNEY_DEFAULTS.size }))) throw new OpError(`the chimney of ${roof.name} does not stand over the others`, 'roof');
  const upper = roof ? h.floors.find((f) => f.id === (roof.floor ?? '')) : undefined;
  const any = low?.floor ?? upper ?? stackOf(h.floors, h.floors[0]!).reduce((m, f) => (f.z > m.z ? f : m));
  const stack = stackOf(h.floors, any);
  if (blocks.some((b) => !stack.includes(b.floor)) || (upper && !stack.includes(upper))) throw new OpError('these are in different buildings', 'blocks');
  const start = typeof c.floor === 'string' ? h.floors.find((f) => f.id === c.floor)
    : low?.floor ?? stack.filter((f) => reaches(f, at, 0.3)).reduce((m, f) => (f.z < m.z ? f : m), any);
  if (!start) throw new OpError(`there is no floor ${String(c.floor)}`, 'floor');
  // the recesses drawn in the blocks are its fireplace openings, where they stood
  const outline = rectOutline(rect);
  const openings = blocks.flatMap((b): ChimneyOpening[] => (Array.isArray(b.b.cuts) ? b.b.cuts : []).map((cut: any): ChimneyOpening => {
    const side = typeof cut.side === 'number' ? SIDES[cut.side] : cut.side;
    if (!SIDES.includes(side) || cut.hole) throw new OpError(`${b.ref} has a ${cut.hole ? 'hole through it' : 'cut in its top'}: a chimney has recesses in its sides only`, 'blocks');
    const i = SIDES.indexOf(side), a = sideFace(rectOutline(b.rect), i), f = sideFace(outline, i);
    return { floor: b.floor.id, side, at: [r3(cut.at[0] + (a.a[0] - f.a[0]) * f.u[0] + (a.a[1] - f.a[1]) * f.u[1]), cut.at[1]], size: cut.size, depth: cut.depth };
  }));
  const material = given.material ?? roof?.chimney?.material ?? low?.b.material, name = given.name ?? blocks.find((b) => b.b.name)?.b.name;
  // every piece goes, the last of a floor's list first so that the numbers before it stay
  for (const b of [...blocks].sort((x, y) => y.fi - x.fi || y.k - x.k)) doc.remove(doc.raw().floors[b.fi].blocks.length > 1 ? ['floors', b.fi, 'blocks', b.k] : ['floors', b.fi, 'blocks']);
  if (roof) { roofsOf(doc.raw()); doc.remove(roofAt(doc, ri, 'chimney')); }
  for (const [a, v] of aliases) if (v.kind === 'block' && blocks.some((b) => b.fi === v.fi)) aliases.delete(a);
  const made = add(doc, start.id, { ...given, at, size, ...(material ? { material } : {}), ...(name ? { name } : {}) }, openings as any);
  return { ...made, change: { ...made.change, replaced: [...blocks.map((b) => b.ref), ...(roof ? [`the chimney of ${roof.name}`] : [])] } };
}

export function chimneyCommand(doc: HouseDocument, c: ChimneyCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: ChimneyTarget } {
  if (c.op === 'chimney.from') return from(doc, c, len, aliases);
  if (c.op === 'chimney.add') return add(doc, c.floor, fieldsOf(c, len));
  let t = target(doc, c.chimney, aliases);
  const raw = doc.raw(), id = srcOf(raw, t.fi, t.k);
  if (c.op === 'chimney.delete') {
    doc.remove(raw.floors[t.fi].chimneys.length > 1 ? pathOf(t) : ['floors', t.fi, 'chimneys']);
    for (const [a, v] of aliases) {
      if (v.kind !== 'chimney' || v.fi !== t.fi) continue;
      if (v.k === t.k) aliases.delete(a); else if ((v.k as number) > t.k) aliases.set(a, { ...v, k: (v.k as number) - 1 });
    }
    return { change: { id, removed: true } };
  }
  const was = chimneyOf(houseOf(doc), id);
  if (c.op.startsWith('chimney.opening.')) {
    const change = opening(doc, c, t, was, len);
    houseOf(doc);
    return { change: { id, ...change }, target: { kind: 'chimney', ...t } };
  }
  if (c.op === 'chimney.push') {
    const fields = push(doc, c, t, was, len);
    houseOf(doc);
    return { change: { id, fields }, target: { kind: 'chimney', ...t } };
  }
  const given = fieldsOf(c, len), fields = Object.keys(given);
  if (given.at === null) throw new OpError('a chimney keeps its place', 'at');
  const to = c.floor === undefined ? t.fi : floorIndex(raw, c.floor);
  if (!fields.length && c.floor === undefined) throw new OpError(`give a field to set: floor, ${CHIMNEY_KEYS.join(', ')}`, 'chimney');
  write(doc, pathOf(t), raw.floors[t.fi].chimneys[t.k], given);
  if (given.size !== undefined) keepSized(doc, t, was, given.at === undefined);
  if (to !== t.fi) { t = startOn(doc, t, to, aliases); fields.push('floor'); }
  const now = srcOf(doc.raw(), t.fi, t.k), h = houseOf(doc);
  openingsFit(h, now);
  const { floors, through } = chimneyOf(h, now);
  return { change: { id: now, ...(now !== id ? { was: id } : {}), fields, floors, roof: through }, target: { kind: 'chimney', ...t } };
}

/** A new size with the middle where it was keeps the openings in place; with a new place they go with the chimney. */
function keepSized(doc: HouseDocument, t: { fi: number; k: number }, was: Chimney, stays: boolean): void {
  if (stays) keepOpenings(doc, t, was);
  else {
    const e = doc.raw().floors[t.fi].chimneys[t.k], moved = { ...was, at: e.at as P2 };
    keepOpenings(doc, t, moved);
  }
}

/** Before floor `fi` is deleted (ops/floor.ts): the chimneys that start on it start on the next floor they pass, so that
 *  the ones above do not lose theirs. Openings on the deleted floor go with it. */
export function rehomeChimneys(doc: HouseDocument, fid: string): void {
  const h = (() => { try { return doc.house(); } catch { return null; } })();
  const fi = floorIndex(doc.raw(), fid), list = h?.floors.find((f) => f.id === fid)?.chimneys ?? [];
  for (let k = list.length - 1; k >= 0; k--) {
    const next = list[k]!.floors[1];
    if (!next) continue;
    const t = { fi, k }, open = list[k]!.openings;
    for (let n = open.length - 1; n >= 0; n--) if (open[n]!.floor === fid) doc.remove(doc.raw().floors[fi].chimneys[k].openings.length > 1 ? [...pathOf(t), 'openings', n] : [...pathOf(t), 'openings']);
    if (doc.raw().floors[fi].chimneys[k].to === fid) doc.remove([...pathOf(t), 'to']);
    startOn(doc, t, floorIndex(doc.raw(), next), new Map());
  }
}

/** The floors a chimney could end on, from where it starts. */
export const chimneyEnds = (h: House, c: Chimney): string[] => chimneyFloors(h.floors, h.floors.find((f) => f.id === c.floors[0])!, c.at).map((f) => f.id);
/** Whether the opening fits, before it is written (the panel's and the tool's own check). */
export const openingFits = (c: Chimney, height: number, o: ChimneyOpening): boolean => Array.isArray(cutVolumes(rectOutline(chimneyRect(c)), height, [...c.openings.filter((x) => x.floor === o.floor), o]));

export const CHIMNEY_OPS = ['chimney.add', 'chimney.set', 'chimney.push', 'chimney.delete', 'chimney.opening.add', 'chimney.opening.set', 'chimney.opening.delete', 'chimney.from'] as const;
export const CHIMNEY_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'chimney.add', fields: ['floor', ...CHIMNEY_KEYS], summary: 'add a chimney that is one thing through the house: it starts on `floor`, has its middle at `at` and goes up through every floor over it and out through the roof. size [along x, along y] (0.6 x 0.6), material (chimney), to: the last floor it goes through, above: metres over the roof (default 0.7 over the roof there, or 0.4 over the ridge). Alias names it. A roof\'s own chimney (roof.set chimney) shows only over the roof', example: '{"op":"chimney.add","floor":"basement","at":[4,3],"size":[0.9,0.6],"material":"brick","as":"stack"}' },
  { op: 'chimney.set', fields: ['chimney', 'floor', ...CHIMNEY_KEYS], summary: 'change a chimney ("basement.chimneys[0]" or alias); floor: the floor it starts on (its place in the file, and so its name here, changes with it); null removes an optional key', example: '{"op":"chimney.set","chimney":"basement.chimneys[0]","to":null,"above":1}' },
  { op: 'chimney.push', fields: ['chimney', 'side', 'by'], summary: 'move one side (n, s, e, w) of a chimney out by metres (negative: in), on every floor; its openings stay where they are', example: '{"op":"chimney.push","chimney":"basement.chimneys[0]","side":"e","by":0.3}' },
  { op: 'chimney.delete', fields: ['chimney'], summary: 'delete a chimney on every floor and over the roof', example: '{"op":"chimney.delete","chimney":"basement.chimneys[0]"}' },
  { op: 'chimney.opening.add', fields: ['chimney', ...CHIMNEY_OPENING_KEYS], summary: 'a fireplace opening in one side of a chimney on one floor: floor (default: where it starts), side (s), at [along the side from its left end seen from outside, above the floor], size [width, height], depth; what is left out is put in the middle of the side', example: '{"op":"chimney.opening.add","chimney":"basement.chimneys[0]","floor":"ground","side":"s"}' },
  { op: 'chimney.opening.set', fields: ['chimney', 'opening', ...CHIMNEY_OPENING_KEYS], summary: 'change opening number `opening` of a chimney', example: '{"op":"chimney.opening.set","chimney":"basement.chimneys[0]","opening":0,"depth":0.3}' },
  { op: 'chimney.opening.delete', fields: ['chimney', 'opening'], summary: 'fill a fireplace opening again', example: '{"op":"chimney.opening.delete","chimney":"basement.chimneys[0]","opening":0}' },
  { op: 'chimney.from', fields: ['roof', 'blocks', 'floor', ...CHIMNEY_KEYS], summary: 'make one chimney of a roof\'s chimney and/or solid blocks that stand over each other, which it replaces; recesses in the blocks become its openings. Only when the owner asks for it', example: '{"op":"chimney.from","roof":"Roof","blocks":["ground.blocks[0]","upper.blocks[0]"]}' },
];
