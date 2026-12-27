// Balconies as commands (#123): balcony.add, balcony.set and balcony.delete on floors[i].balconies.
// A balcony is a slab level with the floor, outside an outer wall, with a railing (true: glass; or {style, height, material} like a deck's: bars, panel, ...) on its other three sides. balcony.add takes the wall it hangs on ("ground.walls[3]"), the
// offset along it, width and depth, and writes the slab's rect and the side that lies on the wall.
// The doors to it are ordinary openings in that wall (opening.add, type door). A balcony is
// "<floor>.balconies[k]" or an alias.
import type { HouseDocument, Path } from '../document.ts';
import type { House, Rect } from '../spec.ts';
import { OpError, floorIndex, parseWallRef } from '../edit-ops.ts';
import { balconyRailing } from '../site-features.ts';
import { railingComponentProblem } from '../components.ts';
import { outerBox } from '../../geom/site.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const SIDES = ['n', 's', 'e', 'w'];
export const BALCONY_KEYS = ['name', 'rect', 'against', 'railing', 'thickness', 'material'] as const;
export const BALCONY_ADD_FIELDS = ['floor', 'wall', 'offset', 'width', 'depth', 'side', ...BALCONY_KEYS];
export const BALCONY_SET_FIELDS = ['balcony', ...BALCONY_KEYS];
export type BalconyCommand = { op: string; [k: string]: unknown };
export type BalconyTarget = { kind: 'balcony'; fi: number; k: number };
type Aliases = Map<string, { kind: string; [k: string]: unknown }>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const REF = /^([^.\s]+)\.balconies\[(\d+)\]$/;
const src = (raw: any, fi: number, k: number) => `${raw.floors[fi].id}.balconies[${k}]`;
const house = (doc: HouseDocument): House => { try { return doc.house(); } catch (e) { throw new OpError((e as Error).message); } };

function target(doc: HouseDocument, v: unknown, aliases: Aliases): { fi: number; k: number } {
  if (typeof v !== 'string' || !v) throw new OpError('balcony is "ground.balconies[0]" or an alias', 'balcony');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'balcony') throw new OpError(`${v} is not a balcony alias from this batch`, 'balcony');
    return { fi: t.fi as number, k: t.k as number };
  }
  const m = REF.exec(v);
  if (!m) throw new OpError(`expected a balcony like "ground.balconies[0]", not '${v}'`, 'balcony');
  const raw = doc.raw(), fi = floorIndex(raw, m[1]), k = Number(m[2]);
  if (!isObj(raw.floors[fi].balconies?.[k])) throw new OpError(`there is no balcony ${v}`, 'balcony');
  return { fi, k };
}

function check(f: Record<string, unknown>, raw: any): void {
  const bad = (field: string, m: string): never => { throw new OpError(m, field); };
  if (f.rect !== undefined) {
    const r = f.rect as number[];
    if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite) || !(r[2] > r[0] && r[3] > r[1])) bad('rect', 'rect is [x0, y0, x1, y1] in metres with x1 > x0 and y1 > y0');
  }
  if (f.against != null && !SIDES.includes(f.against as string)) bad('against', 'against is n, s, e or w: the side of the rect on the house\'s wall');
  const rc = railingComponentProblem(raw, f.railing);   // railing: {component: <railing component>, ...} (#222)
  if (rc) bad('railing', rc);
  if (f.railing != null && rc === undefined) balconyRailing(f.railing, (m) => bad('railing', m));
  for (const k of ['thickness']) if (f[k] != null && !((f[k] as number) > 0)) bad(k, `${k} must be more than 0`);
  for (const k of ['material']) if (f[k] != null && (typeof f[k] !== 'string' || !/^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/.test(f[k] as string))) bad(k, `${k} is a material id or "#rrggbb"`);
  if (f.name != null && (typeof f.name !== 'string' || !f.name.trim())) bad('name', 'name must be a non-empty string');
}

/** The rect and `against` of a balcony hung on an outer wall: out of the wall's outside face, `offset` from its start, `width` along it.
 *  The editor's porch roof (#797) hangs the same way. */
export function hangOnWall(h: House, fi: number, wi: number, offset: number, width: number | undefined, depth: number, side?: string): { rect: Rect; against: string } {
  const fl = h.floors[fi], w = fl.walls[wi], [x0, y0, x1, y1] = w.rect;
  if (!w.outer) throw new OpError(`${fl.id}.walls[${wi}] is not an outer wall: a balcony hangs on an outer wall`, 'wall');
  const box = outerBox(fl) ?? [x0, y0, x1, y1];
  const horiz = x1 - x0 >= y1 - y0;
  const out = side ?? (horiz ? ((y0 + y1) / 2 <= (box[1] + box[3]) / 2 ? 's' : 'n') : ((x0 + x1) / 2 <= (box[0] + box[2]) / 2 ? 'w' : 'e'));
  if (horiz ? out !== 's' && out !== 'n' : out !== 'w' && out !== 'e') throw new OpError(`side ${out} does not face out of this ${horiz ? 'east-west' : 'north-south'} wall`, 'side');
  const [a0, a1] = horiz ? [x0, x1] : [y0, y1];
  const wd = width ?? Math.min(2, a1 - a0 - offset);
  if (!(wd > 0.3)) throw new OpError(`the balcony would be ${r3(wd)} m wide: give a width of more than 0.3 m inside the wall (${r3(a1 - a0)} m long from offset ${offset})`, 'width');
  if (offset < 0 || offset + wd > a1 - a0 + 1e-6) throw new OpError(`offset ${offset} + width ${r3(wd)} runs past the wall's ${r3(a1 - a0)} m`, 'offset');
  const [u0, u1] = [a0 + offset, a0 + offset + wd];
  const rect: Rect = out === 's' ? [u0, y0 - depth, u1, y0] : out === 'n' ? [u0, y1, u1, y1 + depth] : out === 'w' ? [x0 - depth, u0, x0, u1] : [x1, u0, x1 + depth, u1];
  return { rect: rect.map(r3) as Rect, against: ({ s: 'n', n: 's', w: 'e', e: 'w' } as Record<string, string>)[out] };
}

export function balconyCommand(doc: HouseDocument, c: BalconyCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: BalconyTarget } {
  const given: Record<string, unknown> = {};
  for (const k of BALCONY_KEYS) if (c[k] !== undefined) given[k] = c[k];
  for (const k of ['thickness']) if (given[k] != null) given[k] = len(given[k], k);
  if (given.rect != null) {
    if (!Array.isArray(given.rect) || given.rect.length !== 4) throw new OpError('rect is [x0, y0, x1, y1] in metres', 'rect');
    given.rect = given.rect.map((v) => r3(len(v, 'rect', true)));
  }
  const raw = doc.raw();
  check(given, raw);
  if (c.op === 'balcony.add') {
    if (typeof c.floor !== 'string' || !c.floor) throw new OpError('floor must be a floor id', 'floor');
    const fi = floorIndex(raw, c.floor);
    const e: Record<string, unknown> = {};
    if (c.wall !== undefined) {
      if (given.rect !== undefined) throw new OpError('give wall (with offset, width, depth) or rect, not both', 'rect');
      if (typeof c.wall !== 'string') throw new OpError('wall is a wall like "ground.walls[3]"', 'wall');
      const t = parseWallRef(raw, c.wall, 'wall');
      if (t.fi !== fi) throw new OpError(`that wall is on floor ${raw.floors[t.fi].id}, not ${c.floor}`, 'wall');
      const depth = c.depth === undefined ? 1.2 : len(c.depth, 'depth');
      if (!(depth > 0.2)) throw new OpError('depth must be more than 0.2 m', 'depth');
      const h = hangOnWall(house(doc), fi, t.wi, c.offset === undefined ? 0 : len(c.offset, 'offset'), c.width === undefined ? undefined : len(c.width, 'width'), depth, c.side as string | undefined);
      e.rect = h.rect; e.against = h.against;
    } else {
      if (given.rect === undefined || given.against === undefined) throw new OpError('give wall (with offset, width, depth), or rect and against', 'wall');
    }
    for (const k of BALCONY_KEYS) if (given[k] != null) e[k] = given[k];
    const ordered: Record<string, unknown> = {};
    for (const k of BALCONY_KEYS) if (e[k] !== undefined) ordered[k] = e[k];
    const list = raw.floors[fi].balconies;
    const k = Array.isArray(list) ? list.length : 0;
    doc.insert(['floors', fi, 'balconies'], k, ordered);
    house(doc);
    return { change: { id: src(raw, fi, k), rect: ordered.rect, against: ordered.against, railing: ordered.railing ?? true }, target: { kind: 'balcony', fi, k } };
  }
  const t = target(doc, c.balcony, aliases);
  const path: Path = ['floors', t.fi, 'balconies', t.k];
  const id = src(raw, t.fi, t.k);
  if (c.op === 'balcony.delete') {
    if (raw.floors[t.fi].balconies.length > 1) doc.remove(path); else doc.remove(['floors', t.fi, 'balconies']);
    for (const [a, v] of aliases) {
      if (v.kind !== 'balcony' || v.fi !== t.fi) continue;
      if (v.k === t.k) aliases.delete(a); else if ((v.k as number) > t.k) aliases.set(a, { ...v, k: (v.k as number) - 1 });
    }
    return { change: { id, removed: true } };
  }
  const fields = Object.keys(given);
  if (!fields.length) throw new OpError(`give a field to set: ${BALCONY_KEYS.join(', ')}`, 'balcony');
  for (const f of ['rect', 'against']) if (given[f] === null) throw new OpError(`a balcony keeps its ${f}`, f);
  const cur = raw.floors[t.fi].balconies[t.k];
  for (const [f, v] of Object.entries(given)) {
    if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
  house(doc);
  return { change: { id, fields }, target: { kind: 'balcony', ...t } };
}

export const BALCONY_OPS = ['balcony.add', 'balcony.set', 'balcony.delete'];
export const BALCONY_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'balcony.add', fields: BALCONY_ADD_FIELDS, summary: 'add a balcony on an outer wall of a floor: wall ("ground.walls[3]"), offset along it from its start, width (default 2 m), depth (1.2 m), railing true|false|{style picket|board|panel|mesh|glass|bars, height, material}|{component: <railing component>, ...overrides} (a 1 m glass railing on the three free sides; default true; style bars is metal bars, material defaults to steel), thickness (0.18, a slab level with the floor), material (concrete). Or rect and against (the side on the wall). Doors to it are ordinary openings: opening.add a door in that wall. Alias names it', example: '{"op":"balcony.add","floor":"upper","wall":"upper.walls[2]","offset":1.0,"width":3.0,"depth":1.4,"as":"bal"}' },
  { op: 'balcony.set', fields: BALCONY_SET_FIELDS, summary: 'change a balcony ("upper.balconies[0]" or alias); null removes an optional key', example: '{"op":"balcony.set","balcony":"upper.balconies[0]","railing":{"style":"bars","height":1.0,"material":"steel"}}' },
  { op: 'balcony.delete', fields: ['balcony'], summary: 'delete a balcony', example: '{"op":"balcony.delete","balcony":"upper.balconies[0]"}' },
];
