// Floor openings without a stair as commands (#475): void.add, void.set and void.delete on
// floors[i].voids. A void (double-height space, gallery edge) or hatch (loft hatch) cuts that floor's
// slab and room floors like a stairwell (geom/stairwell.ts); a void has a balustrade along its open
// edges unless `guard: false`. A void is its id, "<floor>.voids[k]" or an alias.
import type { HouseDocument, Path } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { roomFloorArea } from '../../geom/stairwell.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export const VOID_KEYS = ['id', 'name', 'kind', 'rect', 'points', 'guard'] as const;
export type VoidCommand = { op: string; [k: string]: unknown };
export type VoidTarget = { kind: 'void'; fi: number; k: number };
type Aliases = Map<string, { kind: string; [k: string]: unknown }>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const REF = /^([^.\s]+)\.voids\[(\d+)\]$/;
const src = (raw: any, fi: number, k: number) => `${raw.floors[fi].id}.voids[${k}]`;

function target(doc: HouseDocument, v: unknown, aliases: Aliases): { fi: number; k: number } {
  if (typeof v !== 'string' || !v) throw new OpError('void is its id, "upper.voids[0]" or an alias', 'void');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'void') throw new OpError(`${v} is not a void alias from this batch`, 'void');
    return { fi: t.fi as number, k: t.k as number };
  }
  const raw = doc.raw(), m = REF.exec(v);
  if (m) {
    const fi = floorIndex(raw, m[1]), k = Number(m[2]);
    if (!isObj(raw.floors[fi].voids?.[k])) throw new OpError(`there is no void ${v}`, 'void');
    return { fi, k };
  }
  const floors: any[] = Array.isArray(raw.floors) ? raw.floors : [];
  for (let fi = 0; fi < floors.length; fi++) {
    const k = (Array.isArray(floors[fi]?.voids) ? floors[fi].voids : []).findIndex((x: any) => isObj(x) && x.id === v);
    if (k >= 0) return { fi, k };
  }
  throw new OpError(`there is no void ${v}`, 'void');
}

/** What the void does once the file is normalized: its rects, balustrade length and the rooms' areas (whole, open, left). */
function report(doc: HouseDocument, fi: number, k: number) {
  let h;
  try { h = normalize(doc.raw()); } catch (e) { throw new OpError((e as Error).message); }
  const f = h.floors[fi], s = `${f.id}.voids[${k}]`, w = f.wells?.find((x) => x.src === s);
  const rail = w ? r3(w.rail.reduce((a, [x0, y0, x1, y1]) => a + Math.hypot(x1 - x0, y1 - y0), 0)) : 0;
  const rooms = f.rooms.map((r) => ({ room: r.key, ...roomFloorArea(f, r) })).filter((r) => r.open > 1e-4);
  return { rects: w?.rects ?? [], rail, rooms };
}

export function voidCommand(doc: HouseDocument, c: VoidCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: VoidTarget } {
  const given: Record<string, unknown> = {};
  for (const k of VOID_KEYS) if (c[k] !== undefined) given[k] = c[k];
  if (given.rect != null) {
    if (!Array.isArray(given.rect) || given.rect.length !== 4) throw new OpError('rect is [x0, y0, x1, y1] in metres', 'rect');
    const [a, b, d, e] = given.rect.map((v) => r3(len(v, 'rect', true)));
    given.rect = [Math.min(a, d), Math.min(b, e), Math.max(a, d), Math.max(b, e)];
  }
  if (given.points != null) {
    if (!Array.isArray(given.points) || given.points.length < 4 || !given.points.every((p) => Array.isArray(p) && p.length === 2)) throw new OpError('points is a list of at least four [x, y], each edge along x or y', 'points');
    given.points = (given.points as unknown[][]).map((p) => p.map((v) => r3(len(v, 'points', true))));
  }
  if (given.kind != null && given.kind !== 'void' && given.kind !== 'hatch') throw new OpError('kind is void or hatch', 'kind');
  if (given.guard != null && typeof given.guard !== 'boolean') throw new OpError('guard is true or false (null: the default, a void yes, a hatch no)', 'guard');
  for (const f of ['id', 'name']) if (given[f] != null && (typeof given[f] !== 'string' || !(given[f] as string).trim())) throw new OpError(`${f} must be a non-empty string`, f);
  const raw = doc.raw();
  if (given.id != null && (raw.floors ?? []).some((f: any) => (f?.voids ?? []).some((v: any) => v?.id === given.id)) && c.op === 'void.add') throw new OpError(`there is a void ${given.id} already`, 'id');
  if (c.op === 'void.add') {
    if (typeof c.floor !== 'string' || !c.floor) throw new OpError('floor must be a floor id', 'floor');
    if ((given.rect == null) === (given.points == null)) throw new OpError('give rect or points (one of them)', 'rect');
    const fi = floorIndex(raw, c.floor), ordered: Record<string, unknown> = {};
    for (const k of VOID_KEYS) if (given[k] != null && !(k === 'kind' && given[k] === 'void')) ordered[k] = given[k];
    const list = raw.floors[fi].voids, k = Array.isArray(list) ? list.length : 0;
    doc.insert(['floors', fi, 'voids'], k, ordered);
    return { change: { id: src(raw, fi, k), kind: ordered.kind ?? 'void', ...report(doc, fi, k) }, target: { kind: 'void', fi, k } };
  }
  const t = target(doc, c.void, aliases);
  const path: Path = ['floors', t.fi, 'voids', t.k];
  const id = src(raw, t.fi, t.k);
  if (c.op === 'void.delete') {
    if (raw.floors[t.fi].voids.length > 1) doc.remove(path); else doc.remove(['floors', t.fi, 'voids']);
    for (const [a, v] of aliases) {
      if (v.kind !== 'void' || v.fi !== t.fi) continue;
      if (v.k === t.k) aliases.delete(a); else if ((v.k as number) > t.k) aliases.set(a, { ...v, k: (v.k as number) - 1 });
    }
    try { normalize(doc.raw()); } catch (e) { throw new OpError((e as Error).message); }
    return { change: { id, removed: true } };
  }
  const fields = Object.keys(given);
  if (!fields.length) throw new OpError(`give a field to set: ${VOID_KEYS.join(', ')}`, 'void');
  const cur = raw.floors[t.fi].voids[t.k];
  for (const f of ['rect', 'points']) if (given[f] === null) throw new OpError(`a void keeps its outline: give the other of rect and points instead of removing ${f}`, f);
  if (given.rect != null && cur.points !== undefined && given.points == null) doc.remove([...path, 'points']);
  if (given.points != null && cur.rect !== undefined && given.rect == null) doc.remove([...path, 'rect']);
  for (const [f, v] of Object.entries(given)) {
    if (v === null || (f === 'kind' && v === 'void')) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
  return { change: { id, fields, ...report(doc, t.fi, t.k) }, target: { kind: 'void', ...t } };
}

export const VOID_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'void.add', fields: ['floor', ...VOID_KEYS], summary: 'open a floor without a stair: kind void (double-height space, gallery; default) or hatch (loft hatch); rect [x0, y0, x1, y1] or points (edges along x or y). Cuts the floor\'s slab and room floors (the room below sees up); guard (default: void true, hatch false) a balustrade along its open edges, not along walls. Reports rects, rail length and the rooms\' area, open and net. Alias names it', example: '{"op":"void.add","floor":"upper","rect":[1,1,4,3.5],"as":"gallery"}' },
  { op: 'void.set', fields: ['void', ...VOID_KEYS], summary: 'change a void (its id, "upper.voids[0]" or alias); null removes an optional key (guard: back to the default)', example: '{"op":"void.set","void":"upper.voids[0]","guard":false}' },
  { op: 'void.delete', fields: ['void'], summary: 'delete a void: the floor is closed again', example: '{"op":"void.delete","void":"upper.voids[0]"}' },
];
