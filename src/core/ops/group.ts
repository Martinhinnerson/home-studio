// group.move, group.copy and group.delete (#209): one command for a whole selection, so the editor's
// multiple selection and `home-studio edit` share them and an edit is one undo step however many things it
// holds. A ref names a thing by its id, its uid, or its place ("ground.walls[2]", "ground.rooms[0]").
// What a command cannot take (a window without its wall, a roof) is left alone and reported in `skipped`,
// never silently. A copy gets new ids and no Home Assistant binding of any kind.
import { takenIds } from './building-rename.ts';
import { followMovedWalls } from './hidden-carry.ts';
import type { HouseDocument, Path } from '../document.ts';
import { uidKey, uids } from '../normalize.ts';
import type { P2 } from '../spec.ts';
import { ensureStableId, stableIds } from '../stable-ids.ts';
import { DOMAINS, ENTITY_ID } from '../../ha/match.ts';
import { roomGeometry } from '../../geom/room-geometry.ts';
import { roomAt } from '../../ha/match.ts';
import { railingsOn } from './garden.ts';
import { lampPairs } from './rest.ts';
import * as ops from '../edit-ops.ts';

const { OpError } = ops;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface GroupTarget {
  ref: string;
  /** the list it is in: "walls", "furniture", "openings" ... */
  list: string;
  path: Path;
  /** named by its place or a derived uid: valid only for this revision */
  derived: boolean;
}
export interface Skipped { ref: string; why: string }

const FLOOR_LISTS = ['walls', 'rooms', 'stairs', 'voids', 'blocks', 'balconies', 'furniture', 'devices', 'lamps', 'motion', 'leaks', 'power'];
const SITE_LISTS = ['outdoor', 'features', 'ramps'];
const ITEMS = ['furniture', 'devices', 'lamps', 'outdoor'];
const SENSORS = ['motion', 'leaks', 'power'];

/** What a ref names. An id carried by two things is an error, never a guess. */
export function groupTarget(raw: any, ref: unknown): GroupTarget {
  if (typeof ref !== 'string' || !ref) throw new OpError('refs are ids or places like "ground.walls[2]"', 'refs');
  const place = /^([^.\s]+)\.(\w+)\[(\d+)\](?:\.openings\[(\d+)\])?$/.exec(ref);
  if (place) {
    const [, head, list, i, j] = place;
    const holder: Path = head === 'site' ? ['site'] : ['floors', ops.floorIndex(raw, head)];
    const path: Path = [...holder, list, Number(i), ...(j === undefined ? [] : ['openings', Number(j)])];
    if (path.reduce<any>((o, k) => o?.[k], raw) == null || (j !== undefined && list !== 'walls')) throw new OpError(`there is no ${ref}`, 'refs');
    return { ref, list: j === undefined ? list : 'openings', path, derived: true };
  }
  const hits: GroupTarget[] = [];
  for (const [key, uid] of uids(raw)) {
    if (uid !== ref) continue;
    const [sec, list, i] = key.split('|');
    const path: Path = [...(sec === 'site' ? ['site'] : ['floors', ops.floorIndex(raw, sec)]), list, Number(i)];
    hits.push({ ref, list, path, derived: String(path.reduce<any>((o, k) => o?.[k], raw)?.id ?? '') !== ref });
  }
  for (const h of stableIds(raw).get(ref) ?? []) hits.push({ ref, list: h.kind + 's', path: h.path, derived: false });
  if (!hits.length) throw new OpError(`there is no '${ref}'. Inspect the current revision for ids`, 'refs');
  if (hits.length > 1) throw new OpError(`'${ref}' names ${hits.length} things: ambiguous`, 'refs');
  return hits[0];
}

function targets(raw: any, refs: unknown, field = 'refs'): GroupTarget[] {
  if (!Array.isArray(refs) || !refs.length && field === 'refs') throw new OpError(`${field} is a list of ids`, field);
  const seen = new Set<string>(), out: GroupTarget[] = [];
  for (const r of refs) {
    const t = groupTarget(raw, r), key = t.path.join('/');
    if (!seen.has(key)) { seen.add(key); out.push(t); }
  }
  // a lamp drawn as a model is two entries: its light goes along (#545)
  const pairs = out.some((t) => t.list === 'furniture') ? lampPairs(raw) : null;
  if (pairs?.size) for (const t of [...out]) {
    const pair = t.list === 'furniture' && t.path[0] === 'floors' ? pairs.get(uids(raw).get(uidKey(String(raw.floors[t.path[1] as number].id), 'furniture', t.path[3] as number))!) : undefined;
    const light = pair && groupTarget(raw, pair.lampId), key = light?.path.join('/') ?? '';
    if (light && !seen.has(key)) { seen.add(key); out.push(light); }
  }
  return out;
}
const floorOf = (t: GroupTarget) => (t.path[0] === 'floors' ? t.path[1] as number : -1);
const wallKey = (p: Path) => p.slice(0, 4).join('/');

/** `at`, `rect`, `rects` and `points` translated; null when the entry has no place of its own. */
function translated(e: any, by: P2): Record<string, unknown> | null {
  const pt = (p: any) => [r3(p[0] + by[0]), r3(p[1] + by[1]), ...p.slice(2)];
  const rect = (r: any) => [r3(r[0] + by[0]), r3(r[1] + by[1]), r3(r[2] + by[0]), r3(r[3] + by[1])];
  const okP = (p: any) => Array.isArray(p) && num(p[0]) && num(p[1]), okR = (r: any) => Array.isArray(r) && r.length === 4 && r.every(num);
  const out: Record<string, unknown> = {};
  if (okP(e?.at)) out.at = pt(e.at);
  if (okR(e?.rect)) out.rect = rect(e.rect);
  if (Array.isArray(e?.rects) && e.rects.length && e.rects.every(okR)) out.rects = e.rects.map(rect);
  if (Array.isArray(e?.points) && e.points.length && e.points.every(okP)) out.points = e.points.map(pt);
  return Object.keys(out).length ? out : null;
}

export function moveGroup(doc: HouseDocument, refs: unknown, by: P2, fixed: unknown = []) {
  const raw = doc.raw();
  const all = targets(raw, refs), stay = targets(raw, fixed, 'fixed');
  const stayKeys = new Set(stay.map((t) => t.path.join('/')));
  const skipped: Skipped[] = [], moved: string[] = [];
  const list = all.filter((t) => { const s = stayKeys.has(t.path.join('/')); if (s) skipped.push({ ref: t.ref, why: 'fixed' }); return !s; });
  const walls = list.filter((t) => t.list === 'walls'), moving = new Set(walls.map((t) => wallKey(t.path)));
  const rooms: string[] = [], left: string[] = [];
  for (const fi of new Set(walls.map(floorOf))) {
    const own = walls.filter((t) => floorOf(t) === fi);
    const segments = ops.wallSegments(doc, fi);
    ops.moveWalls(doc, fi, own.map((t) => t.path[3] as number), by, stay.filter((t) => t.list === 'walls' && floorOf(t) === fi).map((t) => t.path[3] as number));
    moved.push(...own.map((t) => t.ref));
    // rooms along the moved walls follow (#214); the selected ones are translated below, fixed ones stay
    const skip = new Set([...list, ...stay].filter((t) => t.list === 'rooms' && floorOf(t) === fi).map((t) => t.path[3] as number));
    const followed = ops.followWalls(doc, fi, segments, skip);
    rooms.push(...followed.rooms ?? []);
    left.push(...followed.rooms_left ?? []);
  }
  const rest = list.filter((t) => t.list !== 'walls');
  // sensors last: a motion sensor takes the room it ends up in
  rest.sort((a, b) => Number(SENSORS.includes(a.list)) - Number(SENSORS.includes(b.list)));
  // the railings standing on a deck or terrace go along (once: not those named themselves, and not the fixed ones)
  const railings: string[] = [], named = new Set([...list, ...stay].map((t) => t.path.join('/')));
  if (rest.some((t) => t.list === 'features') && raw.site.features.some((f: any) => f?.type === 'railing' && f.on)) {
    const fs = houseOf(doc).site.features!;
    for (const t of [...rest]) for (const k of t.list === 'features' ? railingsOn(fs, t.path[2] as number) : []) {
      const path: Path = ['site', 'features', k];
      if (named.has(path.join('/'))) continue;
      const next = translated({ points: raw.site.features[k].points }, by) ?? translated({ points: fs[k]!.points }, by)!;
      doc.set([...path, 'points'], next.points);
      railings.push(fs[k]!.uid);
    }
  }
  for (const t of rest) {
    if (t.list === 'openings') { if (moving.has(wallKey(t.path))) moved.push(t.ref); else skipped.push({ ref: t.ref, why: 'moves only with its wall' }); continue; }
    if (!FLOOR_LISTS.includes(t.list) && !SITE_LISTS.includes(t.list)) { skipped.push({ ref: t.ref, why: 'cannot move with a group' }); continue; }
    const next = translated(doc.get(t.path), by);
    if (!next) { skipped.push({ ref: t.ref, why: t.list === 'motion' ? 'stands in its room' : 'has no position of its own' }); continue; }
    if (t.list === 'motion') ops.moveSensor(doc, { fi: floorOf(t), list: 'motion', k: t.path[3] as number }, next.at as P2);
    else for (const [k, v] of Object.entries(next)) doc.set([...t.path, k], v);
    moved.push(t.ref);
  }
  for (const t of list) if (['walls', 'rooms'].includes(t.list)) ensureStableId(doc, t.list === 'walls' ? 'wall' : 'room', t.path);
  const runs = followMovedWalls(doc, raw, by);      // wires and pipes on the plan (#654)
  if (moved.length) check(doc);
  return { ...runs, moved, by: [r3(by[0]), r3(by[1])], ...(railings.length ? { railings } : {}), ...(rooms.length ? { rooms } : {}), ...(left.length ? { rooms_left: left } : {}), ...(skipped.length ? { skipped } : {}) };
}

function houseOf(doc: HouseDocument) { try { return doc.house(); } catch (e) { throw new OpError((e as Error).message); } }
function check(doc: HouseDocument) { houseOf(doc); }

/** The entry without anything that names a Home Assistant entity (at any depth) or area; what went is in `dropped`. */
export function unbound(value: any, dropped: string[]): any {
  const entity = (v: unknown) => typeof v === 'string' && ENTITY_ID.test(v) && DOMAINS.has(v.split('.')[0]);
  const walk = (v: any): any => {
    if (entity(v)) { dropped.push(v); return undefined; }
    if (Array.isArray(v)) { const n = dropped.length, out = v.map(walk).filter((x) => x !== undefined); return out.length || n === dropped.length ? out : undefined; }
    if (!isObj(v)) return v;
    const n = dropped.length, out: Record<string, any> = {};
    for (const [k, x] of Object.entries(v)) { const y = walk(x); if (y !== undefined) out[k] = y; }
    return Object.keys(out).length || n === dropped.length ? out : undefined;
  };
  return walk(value) ?? {};
}

export function freshName(base: string, taken: Set<string>, sep = '_'): string {
  const b = base.replace(/_\d+$/, '');
  for (let n = 2; ; n++) if (!taken.has(`${b}${sep}${n}`)) return `${b}${sep}${n}`;
}

export function copyGroup(doc: HouseDocument, refs: unknown, floor: unknown, by: P2 = [0, 0]) {
  const raw = doc.raw();
  const to = ops.floorIndex(raw, floor);
  const all = targets(raw, refs);
  const skipped: Skipped[] = [], dropped: string[] = [], copies: { from: string; id: string }[] = [];
  const order = ['walls', 'rooms', 'stairs', 'voids', 'blocks', 'furniture', 'devices', 'lamps', ...SENSORS];
  const walls = new Set(all.filter((t) => t.list === 'walls').map((t) => wallKey(t.path)));
  const list = all.filter((t) => {
    if (t.list === 'openings') { if (!walls.has(wallKey(t.path))) skipped.push({ ref: t.ref, why: 'copies only with its wall' }); return false; }
    if (order.includes(t.list)) return true;
    skipped.push({ ref: t.ref, why: 'cannot be copied to a floor' });
    return false;
  }).sort((a, b) => order.indexOf(a.list) - order.indexOf(b.list));
  const fid = String(raw.floors[to].id);
  for (const t of list) {
    const src: any = doc.get(t.path);
    if (t.list === 'walls') { copyWall(t, src); continue; }
    const e: Record<string, any> = { ...unbound(src, dropped) };
    delete e.confirmed; delete e.guessed; delete e.provenance;   // a copy is unmarked (#362)
    const moved = translated(e, by);
    if (!moved) { skipped.push({ ref: t.ref, why: t.list === 'motion' ? 'stands in its room, without a place of its own' : 'has no position to copy' }); continue; }
    Object.assign(e, moved);
    const now = doc.raw();
    if (t.list === 'rooms') {
      if (typeof e.area === 'string') { dropped.push(e.area); delete e.area; }
      if (roomThere(now, e)) { skipped.push({ ref: t.ref, why: `floor ${fid} already has a room there` }); continue; }
      const keys = new Set<string>([...stableIds(now).keys(), ...now.floors.flatMap((f: any) => (f.rooms ?? []).map((r: any) => String(r?.key)))]);
      if (keys.has(String(e.key))) e.key = freshName(String(e.key), keys);
      delete e.id;
    } else if (SENSORS.includes(t.list)) {
      if (t.list === 'motion') {
        const room = roomAt({ rooms: doc.house().floors[to].rooms }, e.at);
        if (!room) { skipped.push({ ref: t.ref, why: `floor ${fid} has no room there` }); continue; }
        e.room = String(room.key);
      }
    } else if (t.list === 'voids') {
      const taken = new Set<string>(now.floors.flatMap((f: any) => (f.voids ?? []).map((v: any) => String(v?.id))));
      if (e.id !== undefined && e.id !== null) e.id = freshName(String(e.id), taken);
    } else if (t.list === 'stairs') {
      if (e.id !== undefined && e.id !== null) e.id = freshName(String(e.id), takenIds(now));   // a rule may name the original
    } else if (e.id !== undefined && e.id !== null && e.id !== '') e.id = freshName(String(e.id), new Set(uids(now).values()));
    const n = (now.floors[to][t.list] ?? []).length;
    doc.insert(['floors', to, t.list], n, e);
    if (t.list === 'rooms') ensureStableId(doc, 'room', ['floors', to, 'rooms', n]);
    copies.push({ from: t.ref, id: (ITEMS.includes(t.list) && uids(doc.raw()).get(uidKey(fid, t.list, n))) || `${fid}.${t.list}[${n}]` });
  }
  if (!copies.length) throw new OpError(`nothing to copy to floor ${fid}: ${skipped.map((s) => `${s.ref} ${s.why}`).slice(0, 3).join('; ')}`, 'refs');
  check(doc);
  return { floor: fid, copies, ...(dropped.length ? { dropped: [...new Set(dropped)] } : {}), ...(skipped.length ? { skipped } : {}) };

  function copyWall(t: GroupTarget, src: any) {
    const ends = (w: any): number[] => (Array.isArray(w) ? w.slice(0, 4) : [...w.from, ...w.to]).map(Number);
    const [x0, y0, x1, y1] = ends(src).map((v, i) => r3(v + by[i % 2]));
    const now = doc.raw();
    const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 0.005);
    if ((now.floors[to].walls ?? []).some((w: any) => { const q = ends(w); return near(q, [x0, y0, x1, y1]) || near(q, [x1, y1, x0, y0]); })) {
      skipped.push({ ref: t.ref, why: `floor ${fid} already has a wall there` });
      return;
    }
    const n = (now.floors[to].walls ?? []).length, path: Path = ['floors', to, 'walls', n];
    if (Array.isArray(src)) doc.insert(['floors', to, 'walls'], n, [x0, y0, x1, y1]);
    else {
      const { id: _id, ...rest } = src;
      const e = unbound(rest, dropped);
      e.from = [x0, y0]; e.to = [x1, y1];
      delete e.confirmed; delete e.guessed; delete e.provenance;   // a copy is unmarked (#362)
      const names = new Set<string>(now.floors.flatMap((f: any) => (f.walls ?? []).flatMap((w: any) => (Array.isArray(w) ? [] : w?.openings ?? []).flatMap((o: any) => [o?.door?.name, o?.name].filter(Boolean).map(String)))));
      for (const o of e.openings ?? []) {
        if (!isObj(o)) continue;
        delete o.id; delete o.confirmed; delete o.guessed; delete o.provenance;
        for (const h of [o, o.door]) if (isObj(h) && typeof h.name === 'string') { if (names.has(h.name)) h.name = freshName(h.name.replace(/ \d+$/, ''), names, ' '); names.add(h.name); }
      }
      doc.insert(['floors', to, 'walls'], n, e);
      ensureStableId(doc, 'wall', path);
      (e.openings ?? []).forEach((_: unknown, j: number) => ensureStableId(doc, 'opening', [...path, 'openings', j]));
    }
    copies.push({ from: t.ref, id: `${fid}.walls[${n}]` });
  }
  function roomThere(now: any, e: any): boolean {
    try {
      const { label } = roomGeometry({ rects: e.rects ?? [], ...(e.points ? { points: e.points } : {}) } as any);
      return (now.floors[to].rooms ?? []).length > 0 && !!roomAt({ rooms: doc.house().floors[to].rooms }, label as P2);
    } catch { return false; }
  }
}

/** Delete everything named. Bindings are lost only with dropRefs; a window goes with its wall. */
export function deleteGroup(doc: HouseDocument, refs: unknown, dropRefs = false) {
  const all = targets(doc.raw(), refs);
  const walls = new Set(all.filter((t) => t.list === 'walls').map((t) => wallKey(t.path)));
  const list = all.filter((t) => t.list !== 'openings' || !walls.has(wallKey(t.path)));
  // rooms after their sensors, walls after other walls' openings; within a list from the end, so no place shifts before its turn
  const rank = (t: GroupTarget) => (t.list === 'walls' ? 2 : t.list === 'rooms' ? 1 : 0);
  const byPlace = (a: Path, b: Path) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] === undefined ? -1 : b[i] === undefined ? 1 : a[i] < b[i] ? -1 : 1; return 0; };
  list.sort((a, b) => rank(a) - rank(b) || byPlace(b.path, a.path));
  // every binding is named at once, not one refusal at a time
  if (!dropRefs) {
    const bound: string[] = [];
    for (const t of list) { unbound(doc.get(t.path), bound); if (t.list === 'rooms') { const a = (doc.get(t.path) as any)?.area; if (typeof a === 'string') bound.push(a); } }
    if (bound.length) throw new OpError(`deleting these would drop ${[...new Set(bound)].join(', ')}; pass drop_refs: true to drop them`, 'drop_refs');
  }
  const pins: ops.Pin[] = [];
  for (const t of list) {
    const p = t.path, fi = p[1] as number, k = p[3] as number;
    if (t.list === 'walls') pins.push(...ops.deleteWall(doc, { fi, wi: k }, dropRefs).pins);
    else if (t.list === 'openings') pins.push(...ops.deleteOpening(doc, { fi, wi: k, j: p[5] as number }, dropRefs).pins);
    else if (t.list === 'rooms') ops.deleteRoom(doc, { fi, ri: k, key: String((doc.get(p) as any).key) }, dropRefs);
    else {
      const holder = p.slice(0, -1), left = (doc.get(holder) as unknown[]).length;
      if (left === 1 && ![...ITEMS, 'walls', 'rooms'].includes(t.list)) doc.remove(holder); else doc.remove(p);
    }
  }
  check(doc);
  return { change: { deleted: list.map((t) => t.ref) }, pins };
}

export type GroupCommand =
  | { op: 'group.move'; refs: string[]; by: [number | string, number | string]; fixed?: string[] }
  | { op: 'group.copy'; refs: string[]; floor: string; by?: [number | string, number | string] }
  | { op: 'group.delete'; refs: string[]; drop_refs?: boolean };

export const GROUP_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'group.move', fields: ['refs', 'by', 'fixed'], summary: 'move several things together by [dx, dy]: walls (joints stay closed, other joined walls stretch, and rooms drawn along them follow), rooms, stairs, floor openings, blocks, items, sensors and garden features (a deck or terrace with the railings standing on it), named by id or place; `fixed` things never change (a wall there does not stretch). A door or window moves only with its wall: what stays is in `skipped`', example: '{"op":"group.move","refs":["cabinet","ground.walls[0]"],"by":[0.5,0]}' },
  { op: 'group.copy', fields: ['refs', 'floor', 'by'], summary: 'copy several things to another floor at the same coordinates (or moved `by`), with new ids and without any Home Assistant entity or area (`dropped`). A wall or room already there, or a window without its wall, is `skipped`', example: '{"op":"group.copy","refs":["cabinet","ground.rooms[0]"],"floor":"upper"}' },
  { op: 'group.delete', fields: ['refs', 'drop_refs'], summary: 'delete several things in one step (drop_refs to lose their Home Assistant bindings)', example: '{"op":"group.delete","refs":["cabinet","ground.walls[3]"]}' },
];
