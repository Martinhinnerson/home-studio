// How a reading of the measuring session knows its wall, opening, room or floor again (#616). A wall or opening with an
// id is named by it. One without goes by its place in a list, which changes when another is added or removed, so a log
// entry also keeps where the thing was: a wall its two ends, an opening its wall, kind and offset. Rooms and floors go by
// key and id, but the editor gives the name of a removed one to the next one it makes, so a room also keeps its durable
// id and outline and a floor some of its walls. A thing found at another place in the list is followed; one that is not
// where it was, or one of several alike, is reported and never guessed. Marks, ids, thickness and size do not count: what
// is compared is where the thing is. Pure.
import { line, parseOpeningRef, parseWallRef } from './edit-ops.ts';
import { roomBox } from './measure-spans.ts';
import { stableIds } from './stable-ids.ts';

/** Where an element is in the file, by index. Our own edit ops keep it. */
export interface At { fi: number; wi?: number; j?: number; ri?: number }
export const atKey = (a: At) => `${a.fi}.${a.wi ?? ''}.${a.j ?? ''}.${a.ri ?? ''}`;

export interface Place {
  floor: string;
  /** a durable id: the wall's, opening's or room's own */ id?: string;
  /** a wall without an id: x0, y0, x1, y1 and the bulge of a curved one */ line?: number[];
  /** an opening's wall, when that has an id */ wall?: string;
  /** an opening's kind and offset: "window@2" */ on?: string;
  key?: string;
  box?: number[];
  /** a floor: some of its walls and rooms, by id ("#w-1") or line */ has?: string[];
}
export type StrayWhy = /** not where it was, or gone */ 'changed' | /** several fit */ 'alike' | /** the name is not in the house */ 'gone';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: unknown) => Math.round(Number(v) * 1000) / 1000 + 0;
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const idOf = (v: any): string | undefined => (isObj(v) && typeof v.id === 'string' && v.id ? v.id : undefined);
const lineOf = (w: any): number[] => { const [a, b] = line(w), bulge = isObj(w) ? r3(w.bulge ?? 0) : 0; return [...a, ...b].map(r3).concat(bulge ? [bulge] : []); };
/** A name that is a place in a list. */
export const positional = (name: string) => /\.(walls|openings)\[\d+\]/.test(name);

/** A room's name as a target: its key, with the floor when another floor has a room of that key. */
export function roomName(raw: any, fi: number, key: string): string {
  const many = list(raw.floors).filter((f) => list(f?.rooms).some((r) => String(r?.key) === key)).length > 1;
  return many ? `${raw.floors[fi].id}/${key}` : key;
}

export function placeOf(raw: any, at: At): Place {
  const f = raw.floors[at.fi], floor = String(f.id);
  if (at.wi !== undefined) {
    const w = f.walls[at.wi], o = at.j === undefined ? undefined : w.openings[at.j], id = idOf(o ?? w);
    if (id) return { floor, id };
    const host: Place = o && idOf(w) ? { floor, wall: idOf(w)! } : { floor, line: lineOf(w) };
    return o ? { ...host, on: `${o.type ?? 'window'}@${r3(o.offset ?? 0)}` } : host;
  }
  if (at.ri !== undefined) { const r = f.rooms[at.ri], id = idOf(r); return { floor, key: String(r.key), ...(id ? { id } : {}), box: roomBox(r)!.map(r3) }; }
  return { floor, has: marksOf(f).slice(0, 6) };
}
const marksOf = (f: any): string[] => [...list(f.walls).map((w) => (idOf(w) ? `#${idOf(w)}` : lineOf(w).join(','))), ...list(f.rooms).flatMap((r) => (idOf(r) ? [`#${idOf(r)}`] : []))];

/** The two outlines share more than half of the smaller one. */
function overlap(a: number[], b: number[]): boolean {
  const w = Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!), d = Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!);
  const area = (r: number[]) => (r[2]! - r[0]!) * (r[3]! - r[1]!);
  return w > 0 && d > 0 && w * d > Math.min(area(a), area(b)) / 2;
}

/** Finds logged things in the house as it is. `places`: each place the thing is known to have been at; empty for an older
 *  entry, which is taken by its name as before. */
export function finder(raw: any): (target: string, what: string, places: Place[]) => At | StrayWhy {
  const floors = list(raw?.floors), ids = stableIds(raw);
  const walls = new Map<string, At[]>();
  const lineKey = (floor: string, l: number[]) => `${floor}|${l.join(',')}`;
  floors.forEach((f, fi) => list(f?.walls).forEach((w, wi) => { const k = lineKey(String(f.id), lineOf(w)); (walls.get(k) ?? walls.set(k, []).get(k)!).push({ fi, wi }); }));
  const one = (hits: At[]): At | StrayWhy => {
    const by = new Map(hits.map((h) => [atKey(h), h]));
    return by.size === 1 ? [...by.values()][0]! : by.size ? 'alike' : 'changed';
  };
  const byId = (places: Place[], kind: string): At[] => places.flatMap((p) => (p.id ? (ids.get(p.id) ?? []).filter((h) => h.kind === kind).map(({ fi, wi, j, ri }) => ({ fi, ...(wi === undefined ? {} : { wi }), ...(j === undefined ? {} : { j }), ...(ri === undefined ? {} : { ri }) })) : []));
  const hosts = (p: Place): At[] => (p.wall ? byId([{ floor: p.floor, id: p.wall }], 'wall') : p.line ? walls.get(lineKey(p.floor, p.line)) ?? [] : []);

  return (target, what, places) => {
    if (what === 'room.width') {
      const own = byId(places, 'room');
      if (own.length) return one(own);
      const named = floors.flatMap((f, fi) => list(f?.rooms).flatMap((r, ri) => (roomBox(r) && r.key ? [{ fi, ri, floor: String(f.id), key: String(r.key), r }] : [])));
      if (!places.length) { const hits = named.filter((x) => x.key === target || `${x.floor}/${x.key}` === target); return hits.length ? one(hits.map(({ fi, ri }) => ({ fi, ri }))) : 'gone'; }
      // a room that had an id when it was measured and is not found by it is another room
      if (places[0]!.id) return 'changed';
      return one(named.filter((x) => places.some((p) => p.floor === x.floor && p.key === x.key && p.box && overlap(p.box, roomBox(x.r)!))).map(({ fi, ri }) => ({ fi, ri })));
    }
    if (what === 'floor.ceiling') {
      const fi = floors.findIndex((f) => String(f?.id) === (places[0]?.floor ?? target));
      if (fi < 0) return places.length ? 'changed' : 'gone';
      const had = places.flatMap((p) => p.has ?? []), now = new Set(marksOf(floors[fi]));
      return !had.length || had.some((m) => now.has(m)) ? { fi } : 'changed';
    }
    const opening = what !== 'wall.length';
    if (!places.length) {
      try { if (opening) { const { fi, wi, j } = parseOpeningRef(raw, target); return { fi, wi, j }; } const { fi, wi } = parseWallRef(raw, target); return { fi, wi }; } catch { return 'gone'; }
    }
    const own = byId(places, opening ? 'opening' : 'wall');
    if (own.length) return one(own);
    if (!opening) return one(places.flatMap(hosts));
    return one(places.flatMap((p) => hosts(p).flatMap(({ fi, wi }) => list(floors[fi].walls[wi!]?.openings).flatMap((o, j) => (`${o?.type ?? 'window'}@${r3(o?.offset ?? 0)}` === p.on ? [{ fi, wi, j }] : [])))));
  };
}

/** A place as it may come from outside, rebuilt from its known keys; null when it is not one. */
export function cleanPlace(v: unknown): Place | null {
  if (!isObj(v)) return null;
  const str = (x: unknown, max = 300): x is string => typeof x === 'string' && x.length <= max;
  const nums = (x: unknown, lo: number, hi: number): x is number[] => Array.isArray(x) && x.length >= lo && x.length <= hi && x.every((n) => Number.isFinite(n));
  if (!str(v.floor)) return null;
  const out: Place = { floor: v.floor };
  for (const k of ['id', 'wall', 'on', 'key'] as const) if (v[k] !== undefined) { if (!str(v[k])) return null; out[k] = v[k]; }
  if (v.line !== undefined) { if (!nums(v.line, 4, 5)) return null; out.line = [...v.line]; }
  if (v.box !== undefined) { if (!nums(v.box, 4, 4)) return null; out.box = [...v.box]; }
  if (v.has !== undefined) { if (!Array.isArray(v.has) || v.has.length > 6 || !v.has.every((x) => str(x))) return null; out.has = [...v.has]; }
  return out;
}
