// building.move, building.copy and building.turn (#601): a detached building as one rigid thing. All its floors go
// with everything on them (src/core/building-shift.ts), with its roofs on the roof level, the relationships
// (constraints) inside it and the fuse box when it stands in it. Its floors' z follows the ground unless keep_z.
//
// Walls, openings, rooms and items keep their ids in a move and a turn, so what names them (views, sheets,
// collections, sensors, circuits) still finds them; camera positions, section cuts and the garden stay where they
// are, and the result says which of them that touches. A copy gets new ids and names and nothing that binds it to
// Home Assistant; it is not added to circuits, collections, views or sheets. Saved proposals (<house>.alts) are
// files of their own and are not changed.
//
// Confirmed measurements keep their mark: the move is handed to the certainty guard, which expects them moved along.
import type { HouseDocument, Path } from '../document.ts';
import { floorBox, baseFloorOf, highestGround, stackFloors } from '../../geom/settle.ts';
import { normalize, slug, uids } from '../normalize.ts';
import { shiftFloor, shiftRoof } from '../building-shift.ts';
import { about, axis, odd, side, type Frame } from '../rigid.ts';
import { boxOnSite, toSite, type SiteFrame } from '../frame.ts';
import { markedElements, type Unlock } from '../certainty.ts';
import { rawRoofs, roofLevelIndex, roofsPath } from '../roof-level.ts';
import { OpError, parseOpeningRef } from '../edit-ops.ts';
import { unbound } from './group.ts';
import type { House, P2, Rect } from '../spec.ts';

export type Len = (v: unknown, field: string, signed?: boolean) => number;
export type ShiftResult = { change: Record<string, unknown>; frames: Unlock[]; building: string; fi: number };
type Command = { op: string; [k: string]: unknown };

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const clone = <T,>(v: T): T => structuredClone(v);

export const SHIFT_COMMANDS = [
  { op: 'building.move', fields: ['building', 'by', 'to', 'keep_z'],
    summary: 'move a detached building with everything in it and its roofs: by [dx, dy], or to [x, y] (where the south-west corner of its base floor\'s outer walls goes). Its floors\' z follows the ground under it (keep_z: true keeps them). Reports what stays (garden things beside it, views, sections) and refuses when a relationship to something outside would break',
    example: '{"op":"building.move","building":"Garage","by":[-3,0]}' },
  { op: 'building.copy', fields: ['building', 'name', 'by', 'to', 'keep_z'],
    summary: 'copy a detached building as `name`, moved by or to as in building.move: new ids and names, no Home Assistant entities or areas, no certainty marks (`dropped`)',
    example: '{"op":"building.copy","building":"Cottage","name":"Guest cottage","by":[12,0]}' },
  { op: 'building.turn', fields: ['building', 'deg', 'keep_z'],
    summary: 'turn a detached building about the middle of its footprint by deg degrees (+ is counter-clockwise). By 90, 180 or -90 its coordinates are written anew; any other angle gives it a place of its own (buildings: {name, at, rot}) and leaves them as they are',
    example: '{"op":"building.turn","building":"Garage","deg":90}' },
  { op: 'building.place', fields: ['building', 'at', 'rot', 'keep_z'],
    summary: 'say where a detached building stands: rot is its angle on the site (0 to 360, counter-clockwise), at where its own [0, 0] is. rot alone turns it about the middle of its footprint. Its floors stay written straight, in its own metres. Its z follows the ground unless keep_z',
    example: '{"op":"building.place","building":"Cottage","rot":336}' },
];

/** The detached buildings of a raw house, and a message for what is not one. */
function members(raw: any, v: unknown): { b: string; fis: number[] } {
  const floors = list(raw?.floors);
  const names = [...new Set(floors.map((f) => f?.building).filter((x) => typeof x === 'string' && x))] as string[];
  const b = typeof v === 'string' ? v.trim() : '';
  const fis = floors.flatMap((f, i) => (isObj(f) && b && f.building === b ? [i] : []));
  if (fis.length) return { b, fis };
  const own = floors.filter((f) => isObj(f) && !f.building && f.kind !== 'roof').map((f) => String(f.id));
  if (!b || b.toLowerCase() === 'house' || own.includes(b)) {
    return fail(`only a detached building can be moved, copied or turned. The house itself is not one: its floors (${own.join(', ')}) have no \`building:\`, and the plot, foundation and garden are laid out round them${names.length ? `. The detached buildings are ${names.join(', ')}` : ''}`, 'building');
  }
  return fail(`there is no detached building '${b}'${names.length ? `; the buildings are ${names.join(', ')}` : ''}`, 'building');
}

interface Building {
  raw: any; house: House; b: string; fis: number[]; ids: string[];
  box: Rect;                                   // the base floor's outer walls (in its own coordinates when it has a frame)
  frame?: SiteFrame;                           // where it stands, when the file says so (#603)
  site: Rect;                                  // the upright box round it on the site
  roofs: { path: Path; value: any; covers: Rect | null }[];
}

function read(doc: HouseDocument, v: unknown): Building {
  const raw = doc.raw();
  const { b, fis } = members(raw, v);
  let house: House;
  try { house = normalize(raw); } catch (e) { return fail((e as Error).message, 'building'); }
  const base = baseFloorOf(stackFloors(house.floors, b), b);
  const box = floorBox(base) ?? fail(`floor ${base.id} has no walls: draw the building's walls first`, 'building')!;
  const ids = fis.map((fi) => String(raw.floors[fi].id));
  const wallIds = new Set(fis.flatMap((fi) => list(raw.floors[fi].walls).flatMap((w, i) => [`${raw.floors[fi].id}.walls[${i}]`, ...(isObj(w) && w.id ? [String(w.id)] : [])])));
  const mine = (r: any) => isObj(r) && (ids.includes(String(r.floor)) || (typeof r.wall === 'string' && wallIds.has(r.wall)));
  const at: [Path, any][] = roofLevelIndex(raw) < 0 && isObj(raw.site?.roof) ? [[['site', 'roof'], raw.site.roof]]
    : rawRoofs(raw).map((r, i) => [[...roofsPath(raw), i], r]);
  const roofs = at.filter(([, r]) => mine(r)).map(([path, value]) => {
    const f = house.floors.find((x) => x.id === String(value.floor));
    return { path, value, covers: f ? floorBox(f) : null };
  });
  return { raw, house, b, fis, ids, box, roofs, ...(base.frame ? { frame: base.frame } : {}), site: boxOnSite(base.frame, box) };
}

/** How far up the floors go with the move: the ground's change under the footprint. */
function rise(s: Building, to: Rect, c: Command, frame?: SiteFrame): number {
  if (c.keep_z !== undefined && typeof c.keep_z !== 'boolean') fail('keep_z is true or false', 'keep_z');
  if (c.keep_z === true || !s.house.site.terrain) return 0;
  return r3(highestGround(s.house.site, to, frame) - highestGround(s.house.site, s.box, s.frame));
}

const boxAfter = (f: Frame, r: Rect): Rect => {
  const q = [[r[0], r[1]], [r[2], r[3]]].map(([x, y]) => {
    const [u, v] = f.q === 0 ? [x!, y!] : f.q === 1 ? [-y!, x!] : f.q === 2 ? [-x!, -y!] : [y!, -x!];
    return [r3(u + f.k[0]), r3(v + f.k[1])];
  });
  return [Math.min(q[0]![0]!, q[1]![0]!), Math.min(q[0]![1]!, q[1]![1]!), Math.max(q[0]![0]!, q[1]![0]!), Math.max(q[0]![1]!, q[1]![1]!)];
};

function shiftBy(s: Building, c: Command, len: Len): P2 {
  if ((c.by === undefined) === (c.to === undefined)) fail('give by ([dx, dy]) or to ([x, y] of the south-west corner of its outer walls), one of them', c.by === undefined ? 'by' : 'to');
  const key = c.by !== undefined ? 'by' : 'to', v = c[key];
  if (!Array.isArray(v) || v.length !== 2) fail(`${key} is [x, y]`, key);
  const [x, y] = (v as unknown[]).map((n) => len(n, key, true)) as P2;
  return key === 'by' ? [r3(x), r3(y)] : [r3(x - s.site[0]), r3(y - s.site[1])];
}

/** Writes what differs between `was` and `now` into the file, leaf by leaf, so the rest keeps its text. */
function write(doc: HouseDocument, path: Path, was: any, now: any): void {
  if (JSON.stringify(was) === JSON.stringify(now)) return;
  if (isObj(was) && isObj(now)) {
    const gone = Object.keys(was).filter((k) => !(k in now)), added = Object.keys(now).filter((k) => !(k in was));
    if (gone.length && added.length) { doc.set(path, now); return; }          // renamed keys (finish n -> w)
    for (const k of gone) doc.remove([...path, k]);
    for (const k of Object.keys(now)) { if (k in was) write(doc, [...path, k], was[k], now[k]); else doc.set([...path, k], now[k]); }
  } else if (Array.isArray(was) && Array.isArray(now) && was.length === now.length && now.some((v) => v && typeof v === 'object')) {
    now.forEach((v, i) => write(doc, [...path, i], was[i], v));
  } else doc.set(path, now);
}

/** Which of the building's and the others' things a relationship names. */
function sides(s: Building, c: any): { inside: boolean[] } | null {
  const sectionOf = new Map<string, string>();
  for (const [key, uid] of uids(s.raw)) sectionOf.set(uid, key.split('|')[0]!);
  if (c.kind === 'gap') return { inside: [c.a, c.b].map((u) => s.ids.includes(sectionOf.get(String(u)) ?? '')) };
  if (c.kind === 'centre') {
    try { return { inside: [s.fis.includes(parseOpeningRef(s.raw, String(c.opening)).fi)] }; } catch { return null; }
  }
  if (c.kind === 'offset') return { inside: [s.ids.includes(String(c.floor))] };
  return null;
}

/** Garden things, views and section cuts at the old place that do not come along. */
function leftBehind(s: Building): string[] {
  const [x0, y0, x1, y1] = [s.site[0] - 1, s.site[1] - 1, s.site[2] + 1, s.site[3] + 1];
  const near = (p: any) => Array.isArray(p) && p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
  const site = isObj(s.raw.site) ? s.raw.site : {};
  const out: string[] = [];
  const things: [any[], string][] = [[list(site.outdoor), 'garden thing'], [list(site.features), 'garden feature'], [list(site.ramps), 'ramp'], [list(site.terrain?.lines), 'ground line']];
  for (const [all, what] of things) for (const e of all) {
    if (isObj(e) && (near(e.at) || list(e.points).some(near) || (Array.isArray(e.rect) && (near([e.rect[0], e.rect[1]]) || near([e.rect[2], e.rect[3]]))))) out.push(`${what} ${e.name ?? e.id ?? e.type ?? ''}`.trim());
  }
  const onIt = (v: any) => s.ids.includes(String(v?.floor));
  for (const v of list(s.raw.views)) if (onIt(v)) out.push(`saved view ${v.name ?? v.id}`);
  for (const p of list(s.raw.paths)) if (list(p?.keyframes).some(onIt)) out.push(`walkthrough ${p.name ?? p.id}`);
  for (const c of list(s.raw.sections)) if (near(c?.from) || near(c?.to)) out.push(`section cut ${c.name ?? c.id}`);
  return out;
}

const r2 = (v: number) => (((Math.round(v * 100) / 100) % 360) + 360) % 360;
/** Writes a building's place in `buildings:` (its other entries keep their text). */
export function setFrame(doc: HouseDocument, b: string, f: SiteFrame): void {
  const raw = doc.raw(), i = list(raw.buildings).findIndex((e) => isObj(e) && e.name === b);
  const entry = { name: b, at: [r3(f.at[0]), r3(f.at[1])], rot: r2(f.rot) };
  if (i < 0) { if (Array.isArray(raw.buildings) && raw.buildings.length) doc.insert(['buildings'], raw.buildings.length, entry); else doc.set(['buildings'], [entry]); return; }
  for (const k of ['at', 'rot'] as const) if (JSON.stringify(raw.buildings[i][k]) !== JSON.stringify(entry[k])) doc.set(['buildings', i, k], entry[k]);
}

/** The building turned to `rot` about the middle of its footprint. */
function turnedTo(s: Building, rot: number): SiteFrame {
  const mid: P2 = [(s.box[0] + s.box[2]) / 2, (s.box[1] + s.box[3]) / 2], [X, Y] = toSite(s.frame, mid), r = r2(rot);
  const [u, v] = toSite({ at: [0, 0], rot: r }, mid);
  return { at: [r3(X - u), r3(Y - v)], rot: r };
}

/** building.move and building.turn: the same ids, everything written where it now is. With `to` (a building with a
 *  frame, #603) nothing on its floors changes: only its place does, and its floors' z. */
function rigid(doc: HouseDocument, s: Building, f: Frame, c: Command, to?: SiteFrame): ShiftResult {
  const dz = to ? rise(s, s.box, c, to) : rise(s, boxAfter(f, s.box), c);
  // relationships with the outside first: nothing is written when one would break
  const moves = !!to || f.q !== 0 || Math.hypot(f.k[0], f.k[1]) > 1e-9;
  const constraints = list(s.raw.constraints);
  for (const k of constraints) {
    if (!isObj(k) || k.kind !== 'gap' || !moves) continue;
    const at = sides(s, k)!.inside;
    if (at[0] !== at[1]) fail(`constraint ${k.id} keeps a gap between ${k.a} and ${k.b}, and only one of them is in ${s.b}: release it first (constraint.remove {"id":"${k.id}"})`, 'building');
  }
  const names = new Set(s.roofs.map((r) => String(r.value.name ?? '')).filter(Boolean));
  for (const r of rawRoofs(s.raw)) {
    if (!isObj(r) || !r.joins) continue;
    const a = names.has(String(r.name ?? '')), b = names.has(String(r.joins));
    if (a !== b) fail(`roof ${r.name} runs into roof ${r.joins}, and only one of them is ${s.b}'s: set joins to null first (roof.set)`, 'building');
  }
  const stays = leftBehind(s);
  const frames: Unlock[] = markedElements(s.raw).filter((e) => e.confirmed.size && s.ids.includes(e.floor))
    .map((e) => ({ id: e.id, quantity: '', reconfirm: true, frame: f }));
  for (const fi of s.fis) {
    const was = s.raw.floors[fi], now = clone(was);
    for (const src of shiftFloor(now, f, dz)) stays.push(`${was.id}.${src} (a model drawn at its file's own coordinates)`);
    write(doc, ['floors', fi], was, now);
  }
  for (const r of s.roofs) {
    const now = clone(r.value);
    shiftRoof(now, f, r.covers);
    write(doc, r.path, r.value, now);
  }
  const follow: string[] = [];
  constraints.forEach((k, i) => {
    if (!isObj(k)) return;
    const at = sides(s, k)?.inside;
    if (!at?.[0]) return;
    if (k.kind === 'gap' && odd(f)) doc.set(['constraints', i, 'axis'], axis(f, k.axis));
    if (k.kind === 'centre' && k.on === 'room-side' && f.q) doc.set(['constraints', i, 'side'], side(f, k.side));
    if (k.kind === 'offset' && dz) follow.push(`${k.terrace} follows floor ${k.floor} up or down (constraint ${k.id}) and stays where it is in plan`);
  });
  const grid = s.raw.grid;
  if (to) setFrame(doc, s.b, to);
  if (isObj(grid) && s.ids.includes(String(grid.floor))) {
    const now = clone(grid);
    for (const key of ['at', 'entry']) if (Array.isArray(now[key])) { const [x, y] = boxAfter(f, [now[key][0], now[key][1], now[key][0], now[key][1]]); now[key] = [x, y, ...(now[key].length > 2 ? [r3(now[key][2] + dz)] : [])]; }
    write(doc, ['grid'], grid, now);
  }
  try { normalize(doc.raw()); } catch (e) { fail((e as Error).message, 'building'); }
  return {
    change: { building: s.b, floors: s.ids, ...(s.roofs.length ? { roofs: s.roofs.length } : {}), ...(dz ? { raised: dz } : {}), ...(stays.length ? { stays } : {}), ...(follow.length ? { follows: follow } : {}) },
    frames, building: s.b, fi: s.fis[0]!,
  };
}

const STAY: Frame = { q: 0, k: [0, 0] };

export function moveBuilding(doc: HouseDocument, c: Command, len: Len): ShiftResult {
  const s = read(doc, c.building);
  const by = shiftBy(s, c, len);
  const r = s.frame ? rigid(doc, s, STAY, c, { at: [s.frame.at[0] + by[0], s.frame.at[1] + by[1]], rot: s.frame.rot }) : rigid(doc, s, { q: 0, k: by }, c);
  r.change.by = by;
  return r;
}

export function turnBuilding(doc: HouseDocument, c: Command): ShiftResult {
  const s = read(doc, c.building);
  const deg = Number(c.deg);
  if (c.deg === undefined || c.deg === null || !Number.isFinite(deg)) fail('deg is degrees, counter-clockwise: 90, 180, -24', 'deg');
  if (s.frame || Math.abs(deg % 90) > 1e-9) {
    const to = turnedTo(s, (s.frame?.rot ?? 0) + deg), r = rigid(doc, s, STAY, c, to);
    Object.assign(r.change, { deg, at: to.at, rot: to.rot });
    return r;
  }
  const q = ((((Math.round(deg / 90)) % 4) + 4) % 4) as Frame['q'];
  const mid: P2 = [r3((s.box[0] + s.box[2]) / 2), r3((s.box[1] + s.box[3]) / 2)];
  const r = rigid(doc, s, about(mid, q), c);
  r.change.deg = deg;
  return r;
}

/** building.place: the building's place on the site, written in `buildings:`. */
export function placeBuilding(doc: HouseDocument, c: Command, len: Len): ShiftResult {
  const s = read(doc, c.building);
  if (c.at === undefined && c.rot === undefined) fail('give rot (its angle on the site), at (where its own [0, 0] is), or both', 'rot');
  if (c.rot !== undefined && !(typeof c.rot === 'number' && Number.isFinite(c.rot))) fail('rot is degrees, counter-clockwise', 'rot');
  const rot = c.rot === undefined ? s.frame?.rot ?? 0 : c.rot as number;
  let to = turnedTo(s, rot);
  if (c.at !== undefined) {
    if (!Array.isArray(c.at) || c.at.length !== 2) fail('at is [x, y]: where the building\'s own [0, 0] is on the site', 'at');
    const [x, y] = (c.at as unknown[]).map((n) => len(n, 'at', true)) as P2;
    to = { at: [r3(x), r3(y)], rot: to.rot };
  }
  const r = rigid(doc, s, STAY, c, to);
  Object.assign(r.change, { at: to.at, rot: to.rot });
  return r;
}

// ---- building.copy ------------------------------------------------------------------------------------

/** Drops what binds an entry to the house it was copied from: Home Assistant, histories and certainty marks. */
function strip(value: any, dropped: { entities: string[]; areas: string[]; marks: number; installs: number }): any {
  const walk = (v: any, room: boolean): void => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, room));
    if (!isObj(v)) return;
    if (v.confirmed !== undefined || v.guessed !== undefined) dropped.marks++;
    for (const k of ['confirmed', 'guessed', 'provenance', 'ha']) delete v[k];
    if (v.installs !== undefined) { dropped.installs++; delete v.installs; }
    if (room && typeof v.area === 'string') { dropped.areas.push(v.area); delete v.area; }
    for (const [k, x] of Object.entries(v)) walk(x, k === 'rooms');
  };
  const out = unbound(value, dropped.entities);
  walk(out, false);
  return out;
}

export function copyBuilding(doc: HouseDocument, c: Command, len: Len): ShiftResult {
  const s = read(doc, c.building);
  const raw = s.raw;
  if (typeof c.name !== 'string' || !c.name.trim()) fail('name is the new building\'s name', 'name');
  const name = (c.name as string).trim();
  if (list(raw.floors).some((f) => f?.building === name)) fail(`there is already a building '${name}'`, 'name');
  const by = shiftBy(s, c, len);
  if (Math.hypot(by[0], by[1]) < 0.01) fail('a copy goes somewhere else: give by or to away from the original', c.by !== undefined ? 'by' : 'to');
  const to: SiteFrame | undefined = s.frame && { at: [s.frame.at[0] + by[0], s.frame.at[1] + by[1]], rot: s.frame.rot };
  const f: Frame = to ? STAY : { q: 0, k: by };
  const dz = rise(s, boxAfter(f, s.box), c, to);
  if (s.roofs.some((r) => r.path[0] === 'site' && r.path[1] === 'roof')) fail('its roof is written the old way (site.roof): run home-studio migrate first', 'building');

  // every id and room key the file uses, so a new one clashes with none
  const taken = new Set<string>(uids(raw).values());
  const gather = (v: any) => {
    if (Array.isArray(v)) return v.forEach(gather);
    if (!isObj(v)) return;
    for (const k of ['id', 'key', 'pair'] as const) if (typeof v[k] === 'string') taken.add(v[k]);
    Object.values(v).forEach(gather);
  };
  gather(raw);
  const fresh = (base: string, sep = '_') => {
    const b = base.replace(/[ _]\d+$/, '') || base;
    let out = `${b}${sep}2`;
    for (let n = 3; taken.has(out); n++) out = `${b}${sep}${n}`;
    taken.add(out);
    return out;
  };
  const ids = new Map<string, string>();           // old id or key -> the copy's
  const renew = (e: any, key = 'id') => {
    if (!isObj(e) || typeof e[key] !== 'string' || !e[key]) return;
    e[key] = ids.get(e[key]) ?? ids.set(e[key], fresh(e[key])).get(e[key])!;
  };
  const stem = (slug(name).replace(/[^\w-]/g, '_') || 'building').replace(/^([^A-Za-z])/, 'b$1').slice(0, 36);
  const oldStem = slug(s.b).replace(/[^\w-]/g, '_');
  const floorIds = new Set(list(raw.floors).map((x) => String(x?.id)));
  const floorId = new Map<string, string>();
  for (const id of s.ids) {
    const want = id.startsWith(oldStem) ? stem + id.slice(oldStem.length) : s.ids.length === 1 ? stem : `${stem}_${id}`;
    let out = want;
    for (let n = 2; floorIds.has(out); n++) out = `${want}_${n}`;
    floorIds.add(out); floorId.set(id, out);
  }
  /** A reference written as an id, or as a place ("cottage.walls[2]", "cottage/hall"). */
  const ref = (v: unknown) => {
    if (typeof v !== 'string') return v;
    const m = /^([^./]+)([./])(.*)$/.exec(v);
    if (m && floorId.has(m[1]!)) return `${floorId.get(m[1]!)}${m[2]}${m[2] === '/' ? ids.get(m[3]!) ?? m[3] : m[3]}`;
    return ids.get(v) ?? v;
  };
  const renamed = (t: unknown) => (typeof t === 'string' ? t.split(s.b).join(name) : t);

  const dropped = { entities: [] as string[], areas: [] as string[], marks: 0, installs: 0 };
  const doorNames = new Set<string>();
  for (const fl of list(raw.floors)) for (const w of list(fl?.walls)) for (const o of list(w?.openings)) for (const h of [o, o?.door]) if (typeof h?.name === 'string') doorNames.add(h.name);
  const stays: string[] = [];
  const floors = s.fis.map((fi) => {
    const e = strip(clone(raw.floors[fi]), dropped);
    for (const src of shiftFloor(e, f, dz)) stays.push(`${raw.floors[fi].id}.${src} (a model drawn at its file's own coordinates)`);
    for (const w of list(e.walls)) {
      renew(w);
      for (const o of list(w?.openings)) {
        renew(o);
        for (const h of [o, o?.door]) if (isObj(h) && typeof h.name === 'string') {
          if (h.name.includes(s.b) && !doorNames.has(renamed(h.name) as string)) h.name = renamed(h.name);
          else if (doorNames.has(h.name)) { let n = 2; while (doorNames.has(`${h.name} ${n}`)) n++; h.name = `${h.name} ${n}`; }
          doorNames.add(h.name);
        }
      }
      for (const p of list(w?.electrical)) renew(p);
    }
    for (const r of list(e.rooms)) {
      renew(r, 'key'); renew(r, 'id');
      if (r.name !== undefined) r.name = renamed(r.name);
    }
    for (const k of ['furniture', 'devices', 'lamps', 'voids', 'hidden'] as const) for (const it of list(e[k])) { renew(it); renew(it, 'pair'); }
    for (const d of list(e.dimensions?.linked)) renew(d);
    for (const k of ['furniture', 'devices', 'motion'] as const) for (const it of list(e[k])) if (it?.room !== undefined) it.room = ref(it.room);
    for (const h of list(e.hidden)) if (h?.in_wall) h.in_wall.wall = ref(h.in_wall.wall);
    for (const d of list(e.dimensions?.linked)) for (const end of [d.a, d.b]) for (const k of ['wall', 'opening', 'room']) if (end?.[k] !== undefined) end[k] = ref(end[k]);
    const key = (k: string) => k.replace(/^(open:|room:)(.+?)(:[wd])?$/, (_, a, id, b) => `${a}${ids.get(id) ?? id}${b ?? ''}`);
    if (Array.isArray(e.dimensions?.hide)) e.dimensions.hide = e.dimensions.hide.map(key);
    if (isObj(e.dimensions?.adjust)) e.dimensions.adjust = Object.fromEntries(Object.entries(e.dimensions.adjust).map(([k, v]) => [key(k), v]));
    const oldName = e.name;
    e.id = floorId.get(String(raw.floors[fi].id));
    if (oldName !== undefined) e.name = renamed(oldName);
    e.building = name;
    return e;
  });
  // under the roof level, which stays last
  for (const e of floors) {
    const lk = roofLevelIndex(doc.raw()), at = lk >= 0 ? lk : doc.raw().floors.length;
    const { walls, ...head } = e;
    // inserted with a list so it is written as a block map, then the walls one line each, as the file writes them
    doc.insert(['floors'], at, { ...head, walls: [{ x: 0 }] });
    doc.set(['floors', at, 'walls'], walls ?? []);
    if (walls === undefined) doc.remove(['floors', at, 'walls']);
  }

  if (to) setFrame(doc, name, to);

  const roofNames = new Set(rawRoofs(raw).map((r) => String(r?.name ?? '')));
  const roofName = new Map<string, string>();
  for (const r of s.roofs) {
    const n = r.value.name;
    if (typeof n !== 'string' || !n) continue;
    let out = renamed(n) as string;
    for (let k = 2; roofNames.has(out); k++) out = `${n} ${k}`;
    roofNames.add(out); roofName.set(n, out);
  }
  for (const r of s.roofs) {
    const e = strip(clone(r.value), dropped);
    shiftRoof(e, f, r.covers);
    if (e.floor !== undefined) e.floor = ref(e.floor) === e.floor ? floorId.get(String(e.floor)) ?? e.floor : ref(e.floor);
    if (e.wall !== undefined) e.wall = ref(e.wall);
    if (e.name !== undefined) e.name = roofName.get(e.name) ?? e.name;
    if (e.joins !== undefined) { const to = roofName.get(String(e.joins)); if (to) e.joins = to; }
    const path = roofsPath(doc.raw());
    doc.insert(path, rawRoofs(doc.raw()).length, e);
  }

  // relationships wholly inside the building hold for the copy too
  let constraints = 0;
  const all = list(raw.constraints);
  const conIds = new Set(all.map((k) => String(k?.id)));
  for (const k of all) {
    if (!isObj(k) || !['gap', 'centre'].includes(k.kind) || !sides(s, k)?.inside.every(Boolean)) continue;
    const e: Record<string, any> = clone(k);
    let n = 1; while (conIds.has(`c${n}`)) n++;
    e.id = `c${n}`; conIds.add(e.id);
    for (const key of ['a', 'b', 'opening', 'room'] as const) if (e[key] !== undefined) e[key] = ref(e[key]);
    // an item named by its derived uid starts with its floor's id
    for (const key of ['a', 'b'] as const) if (typeof e[key] === 'string') { const m = /^([^:]+):(.*)$/.exec(e[key]); if (m && floorId.has(m[1]!)) e[key] = `${floorId.get(m[1]!)}:${m[2]}`; }
    doc.insert(['constraints'], doc.raw().constraints.length, e);
    constraints++;
  }
  try { normalize(doc.raw()); } catch (e) { fail((e as Error).message, 'building'); }

  const notCopied = [
    ...list(raw.circuits).some((k) => [...list(k?.points), ...list(k?.lamps)].some((x) => ids.has(String(x)))) ? ['circuits'] : [],
    ...list(raw.collections).length ? ['collections'] : [],
    ...list(raw.views).some((v) => s.ids.includes(String(v?.floor))) ? ['saved views'] : [],
    ...list(raw.sheets).some((sh) => list(sh?.views).some((v) => s.ids.includes(String(v?.floor)))) ? ['drawing sheets'] : [],
  ];
  const lost = {
    ...(dropped.entities.length ? { entities: [...new Set(dropped.entities)] } : {}), ...(dropped.areas.length ? { areas: [...new Set(dropped.areas)] } : {}),
    ...(dropped.marks ? { certainty_marks: dropped.marks } : {}), ...(dropped.installs ? { install_histories: dropped.installs } : {}), ...(notCopied.length ? { not_added_to: notCopied } : {}),
  };
  return {
    change: {
      building: name, from: s.b, floors: s.ids.map((x) => floorId.get(x)!), by, ...(s.roofs.length ? { roofs: s.roofs.length } : {}), ...(constraints ? { constraints } : {}),
      ...(dz ? { raised: dz } : {}), ...(Object.keys(lost).length ? { dropped: lost } : {}), ...(stays.length ? { stays } : {}),
    },
    frames: [], building: name, fi: list(doc.raw().floors).findIndex((x) => x?.building === name),
  };
}

export function shiftCommand(doc: HouseDocument, c: Command, len: Len): ShiftResult {
  return c.op === 'building.copy' ? copyBuilding(doc, c, len) : c.op === 'building.turn' ? turnBuilding(doc, c) : c.op === 'building.place' ? placeBuilding(doc, c, len) : moveBuilding(doc, c, len);
}
