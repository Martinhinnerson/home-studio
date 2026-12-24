// Saved associative dimensions as commands (B3, #227): dimension.add, dimension.set and dimension.remove on a
// floor's `dimensions.linked` (src/core/linked-dims.ts). A reference may name a wall or an opening by its place
// ("ground.walls[0]", "ground.walls[0].openings[1]"), an alias or its id; the op gives it a durable id and saves
// that, so the dimension follows it through splits and reorders. A room is saved by its key. The dimension's
// id is unique in the house.
import type { HouseDocument } from '../document.ts';
import { normalize } from '../normalize.ts';
import { OpError, findRoom, type OpeningT, type WallT } from '../edit-ops.ts';
import { ensureStableId } from '../stable-ids.ts';
import { DIM_ID_RE, dimRefRaw, resolveLinked, type DimRef, type LinkedDimDef } from '../linked-dims.ts';
import { DEFAULTS } from '../normalize.ts';

export const DIMENSION_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'dimension.add', fields: ['id', 'a', 'b', 'offset', 'text'], summary: 'saved dimension; a, b: {wall,end|face} {opening,edge} {room,side}', example: '{"op":"dimension.add","a":{"wall":"w1","end":"start"},"b":{"opening":"o1","edge":"start"}}' },
  { op: 'dimension.set', fields: ['id', 'a', 'b', 'offset', 'text'], summary: 'change one', example: '{"op":"dimension.set","id":"d1","offset":0.8}' },
  { op: 'dimension.remove', fields: ['id'], summary: 'remove one', example: '{"op":"dimension.remove","id":"d1"}' },
];
export const DIMENSION_OPS = new Set(DIMENSION_COMMANDS.map((c) => c.op));

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
type Helpers = { wall(v: unknown, field?: string): WallT; opening(v: unknown, field?: string): OpeningT; len(v: unknown, field: string, signed?: boolean): number };

/** Every saved dimension in the house: its floor index and place in the list. */
function all(raw: any): { fi: number; k: number; d: any }[] {
  const out: { fi: number; k: number; d: any }[] = [];
  (raw?.floors ?? []).forEach((f: any, fi: number) => {
    const l = f?.dimensions?.linked;
    if (Array.isArray(l)) l.forEach((d: any, k: number) => out.push({ fi, k, d }));
  });
  return out;
}

/** A reference from a command, saved with durable ids; returns it and its floor. */
function ref(doc: HouseDocument, v: unknown, field: string, h: Helpers): { r: DimRef; fi: number } {
  if (!isObj(v)) throw new OpError(`${field} is {wall, end|face}, {opening, edge} or {room, side}`, field);
  const fail = (m: string): never => { throw new OpError(m, field); };
  if ('wall' in v) {
    const t = h.wall(v.wall, field);
    const id = ensureStableId(doc, 'wall', ['floors', t.fi, 'walls', t.wi], true) ?? fail(`${field}: the wall cannot take an id`);
    return { r: dimRefRaw({ ...v, wall: id }, field, fail), fi: t.fi };
  }
  if ('opening' in v) {
    const t = h.opening(v.opening, field);
    const id = ensureStableId(doc, 'opening', ['floors', t.fi, 'walls', t.wi, 'openings', t.j], true) ?? fail(`${field}: the opening cannot take an id`);
    return { r: dimRefRaw({ ...v, opening: id }, field, fail), fi: t.fi };
  }
  if ('room' in v) {
    if (typeof v.room !== 'string') fail(`${field}.room is a room key`);
    const t = findRoom(doc.raw(), v.room);
    return { r: dimRefRaw({ ...v, room: t.key }, field, fail), fi: t.fi };
  }
  return fail(`${field} is {wall, end|face}, {opening, edge} or {room, side}`);
}

/** Measure it now; refuse one that does not resolve (a face the wall does not have, a room's side ...). */
function measure(doc: HouseDocument, fi: number, d: LinkedDimDef): number {
  const raw = doc.raw();
  let house;
  try { house = normalize(raw); } catch (e) { throw new OpError((e as Error).message); }
  const f = house.floors.find((x) => x.id === String(raw.floors[fi].id));
  if (!f) throw new OpError(`floor ${raw.floors[fi].id} has no plan`);
  const dd = { ...DEFAULTS, ...(raw.defaults ?? {}) } as any;
  const [m] = resolveLinked(raw, fi, f, [d], dd);
  if (m.value === null) throw new OpError(`dimension ${d.id}: ${m.broken}`, m.broken?.startsWith('b') ? 'b' : 'a');
  return m.value;
}

function clean(d: LinkedDimDef): Record<string, unknown> {
  return { id: d.id, a: d.a, b: d.b, offset: d.offset, ...(d.text !== undefined ? { text: d.text } : {}) };
}

export function dimensionCommand(doc: HouseDocument, c: Record<string, unknown>, h: Helpers): Record<string, unknown> {
  const raw = doc.raw(), have = all(raw);
  const op = String(c.op);
  if (op === 'dimension.remove' || op === 'dimension.set') {
    const hit = have.find((x) => x.d?.id === c.id);
    if (!hit) throw new OpError(`there is no saved dimension '${String(c.id)}' (dimensions <house> lists them)`, 'id');
    const path = ['floors', hit.fi, 'dimensions', 'linked'];
    if (op === 'dimension.remove') {
      if (raw.floors[hit.fi].dimensions.linked.length === 1) {
        if (Object.keys(raw.floors[hit.fi].dimensions).length === 1) doc.remove(['floors', hit.fi, 'dimensions']);
        else doc.remove(path);
      } else doc.remove([...path, hit.k]);
      return { op, id: c.id };
    }
    const next: LinkedDimDef = { ...hit.d, offset: typeof hit.d.offset === 'number' ? hit.d.offset : 0 };
    let fi = hit.fi;
    for (const k of ['a', 'b'] as const) if (c[k] !== undefined) {
      const r = ref(doc, c[k], k, h);
      if (r.fi !== hit.fi) throw new OpError(`${k} is on another floor than the dimension`, k);
      next[k] = r.r; fi = r.fi;
    }
    if (c.offset !== undefined) next.offset = h.len(c.offset, 'offset', true);
    if (c.text === null) delete next.text;
    else if (c.text !== undefined) { if (typeof c.text !== 'string') throw new OpError('text is text', 'text'); next.text = c.text; }
    const value = measure(doc, fi, next);
    doc.set([...path, hit.k], clean(next));
    return { op, id: next.id, value };
  }
  // dimension.add
  const a = ref(doc, c.a, 'a', h), b = ref(doc, c.b, 'b', h);
  if (a.fi !== b.fi) throw new OpError('a and b are on different floors', 'b');
  let id: string;
  if (c.id !== undefined) {
    if (typeof c.id !== 'string' || !DIM_ID_RE.test(c.id)) throw new OpError('id: a letter, then letters, digits, _ or -', 'id');
    if (have.some((x) => x.d?.id === c.id)) throw new OpError(`a saved dimension '${c.id}' exists`, 'id');
    id = c.id;
  } else {
    let n = 1;
    while (have.some((x) => x.d?.id === `d${n}`)) n++;
    id = `d${n}`;
  }
  const d: LinkedDimDef = { id, a: a.r, b: b.r, offset: c.offset === undefined ? 0.5 : h.len(c.offset, 'offset', true) };
  if (c.text !== undefined && c.text !== null) { if (typeof c.text !== 'string') throw new OpError('text is text', 'text'); d.text = c.text; }
  const value = measure(doc, a.fi, d);
  const list = doc.raw().floors[a.fi].dimensions?.linked;
  if (Array.isArray(list)) doc.insert(['floors', a.fi, 'dimensions', 'linked'], list.length, clean(d));
  else doc.set(['floors', a.fi, 'dimensions', 'linked'], [clean(d)]);
  return { op, id, value };
}
