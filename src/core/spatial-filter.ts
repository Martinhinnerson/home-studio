// O6 (#321) · Spatial language as structured queries. One filter shape for the CLI (`find`), MCP (`knowledge` ask
// "find") and the editor: what kind of thing, on which floor, in which rooms, facing which way, in which Home
// Assistant state, near what, inside or outside, with or without something in it, by name.
// Pure and read-only, no LLM: parseQuery() reads English and Swedish phrases with fixed word lists and lists every
// term it matched, what it assumed (a default distance) and what it cannot decide (which bedroom?) BEFORE anything
// runs; runFilter() returns the matching elements, each with why it matched. Ids are the home graph's (K5).
import { lenRaw } from './display-units.ts';
import type { Floor, House, Item, P2, Rect, Wall } from './spec.ts';
import { modelFromHouse } from './home-graph-model.ts';
import { fromHaSnapshotV1, type HaGraphSnapshot } from './home-graph.ts';
import { wallFrame } from './sun-study.ts';
import { toOwn, toSite, type SiteFrame } from './frame.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';

export const DIRECTIONS = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 } as const;
export type Direction = keyof typeof DIRECTIONS;
export const STATES = ['open', 'closed', 'on', 'off', 'unavailable', 'available'] as const;
export const PLACES = ['inside', 'outside', 'facade'] as const;

/** The shared filter. Every key narrows; a list means "any of". */
export interface Filter {
  kind?: string[];                         // window, door, opening, lamp, sensor, temperature, motion, room, device, furniture, outdoor, or an item type (sofa, tv)
  floor?: string[];                        // floor ids ('site' is the garden)
  room?: string[];                         // room ids, "<floor>/<key>"
  facing?: { dir: Direction; tolerance?: number };   // compass, from the wall's outward normal and site.geo north; tolerance ± degrees (45 for N/E/S/W, 22.5 otherwise)
  state?: (typeof STATES)[number][];       // from a Home Assistant snapshot
  near?: { target: string; distance?: number };      // 'entrance' or an element id; distance in metres (2)
  place?: (typeof PLACES)[number];         // inside the house, outside in the garden, on the façade (exterior openings)
  name?: string[];                         // parts of the name or id, any case
  ids?: string[];                          // exactly these element ids, decorations included
  decorative?: boolean;                    // true: only decorations; false: none. Unset: lights leave decorations out (string lights, `decoration: true`)
  with?: Filter;                           // rooms holding something that matches
  without?: Filter;                        // rooms holding nothing that matches
}

/** One thing a filter can match. `at` is the centre in plan, `z` its floor's level. */
export interface Element {
  id: string; kind: string; kinds: string[]; name: string; floor: string; room?: string;
  at: P2; z: number; frame?: SiteFrame; facing?: number;     // frame: at is in a turned building's own coordinates (#603)
  outside: boolean; entities: string[]; src?: string; decorative?: boolean;
  bounds?: Rect;                           // a room's box: "near a room" measures from it
}
export interface Term { text: string; means: string }
export interface Question { term: string; message: string; options: string[] }
export interface Parsed { text: string; filter: Filter; terms: Term[]; assumptions: string[]; questions: Question[]; unknown: string[] }
export interface Match { id: string; kind: string; name: string; floor: string; room?: string; at: P2; src?: string; why: string[] }
export interface FindResult { total: number; rows: Match[]; notes: string[] }

export class FilterError extends Error {
  constructor(message: string, readonly status = 2, readonly options?: string[]) { super(message); }
}

const DEFAULT_NEAR = 2;
const r2 = (v: number) => Math.round(v * 100) / 100;
const compass = (b: number) => (Object.keys(DIRECTIONS) as Direction[])[Math.round((((b % 360) + 360) % 360) / 45) % 8];
const angleGap = (a: number, b: number) => { const d = Math.abs((((a - b) % 360) + 360) % 360); return Math.min(d, 360 - d); };

// ---- the house as elements -----------------------------------------------------------------------------------

const SENSOR_TYPES: [RegExp, string][] = [
  [/temp|thermo|termo/, 'temperature'], [/humid|fukt/, 'humidity'], [/motion|occupancy|presence|pir|rörelse|närvaro/, 'motion'],
  [/leak|water_?leak|läck|vattenlarm/, 'leak'], [/contact|magnet|kontakt/, 'contact'], [/smoke|rök|brand/, 'smoke'],
  [/co2|carbon|koldioxid/, 'co2'], [/power|energy|watt|effekt/, 'power'],
];
/** Lamp kinds that stand outside; `outdoor: true|false` on a lamp overrides. */
export const OUTDOOR_LAMPS = ['lantern', 'bollard', 'string', 'spot'];
/** Lamp kinds that are decorations (festoon lights); `decoration: true|false` on a lamp overrides. Decorations never count as "the lights" unless asked for. */
export const DECORATIVE_LAMPS = ['string'];
const sensorKinds = (text: string) => SENSOR_TYPES.filter(([re]) => re.test(text)).map(([, k]) => k);

export function rawWallEnds(w: any): [P2, P2] | null {
  if (Array.isArray(w) && w.length >= 4) return [[+w[0], +w[1]], [+w[2], +w[3]]];
  if (w && Array.isArray(w.from) && Array.isArray(w.to)) return [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
  return null;
}

/** Every room, opening and thing of the house with its place, its outward bearing (exterior openings) and bindings. */
export function houseElements(house: House, raw: any): Element[] {
  const north = house.site.geo?.north ?? 0;
  const model = modelFromHouse(house, raw, '');
  const floors = new Map(house.floors.map((f) => [f.id, f] as const));
  const geoms = new Map<string, RoomGeometry | null>();
  for (const f of house.floors) for (const r of f.rooms) { let g: RoomGeometry | null = null; try { g = roomGeometry(r); } catch { /* invalid outline */ } geoms.set(`${f.id}/${r.key}`, g); }
  const roomOf = (floor: string, p: P2) => [...geoms].find(([id, g]) => id.startsWith(floor + '/') && g?.contains(p))?.[0];
  const items = new Map<string, { it: Item; floor: string; list: string }>();
  for (const f of house.floors) for (const list of ['furniture', 'devices', 'lamps'] as const) for (const it of f[list]) items.set(it.uid, { it, floor: f.id, list });
  for (const it of house.site.outdoor) items.set(it.uid, { it, floor: 'site', list: 'outdoor' });
  const centre = (it: Item): P2 | null => Array.isArray(it.at) ? [it.at[0], it.at[1]] : Array.isArray(it.rect) ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2]
    : Array.isArray((it as any).points?.[0]) ? [(it as any).points[0][0], (it as any).points[0][1]] : null;
  const zOf = (floor: string) => floors.get(floor)?.z ?? house.site.grade;
  const out: Element[] = [];

  for (const n of model.nodes) {
    if (n.kind === 'room') {
      const [floor] = n.id.split('/'), g = geoms.get(n.id);
      const room = floors.get(floor)?.rooms.find((r) => `${floor}/${r.key}` === n.id);
      const at: P2 = g ? g.label : [0, 0];
      out.push({ id: n.id, kind: 'room', kinds: ['room'], name: n.name ?? n.id, floor, room: n.id, at, z: zOf(floor), outside: false, entities: [], src: n.src, ...(g ? { bounds: g.bounds } : {}) });
      // a room's own temperature and humidity bindings are sensors in it
      for (const k of ['temperature', 'humidity', 'co2', 'pm25', 'voc'] as const) if (room?.[k]) out.push({ id: `${n.id}:${k}`, kind: 'sensor', kinds: ['sensor', k], name: `${n.name} ${k}`, floor, room: n.id, at, z: zOf(floor), outside: false, entities: [room[k]!], src: `${room.src}.${k}` });
      continue;
    }
    if (n.kind === 'item') {
      const ents = (n.entities ?? []).map((e) => e.entity);
      const found = items.get(n.id);
      if (found) {
        const { it, floor, list } = found, at = centre(it) ?? [0, 0];
        const lampKind = String(it.kind ?? it.type);
        const kind = list === 'lamps' || it.type === 'lamp' ? 'lamp' : list === 'devices' ? 'device' : list === 'outdoor' ? 'outdoor' : 'furniture';
        const text = [it.type, it.kind, it.name, ...ents].filter((s) => typeof s === 'string').join(' ').toLowerCase();
        const sensors = kind === 'device' || ents.some((e) => /^(binary_)?sensor\./.test(e)) ? sensorKinds(text) : [];
        const isSensor = sensors.length > 0 || /sensor|givare/.test(text);
        out.push({ id: n.id, kind, kinds: [...new Set([kind, it.type, ...(isSensor ? ['sensor', ...sensors] : [])])], name: n.name ?? n.id, floor,
          room: floor === 'site' ? undefined : roomOf(floor, at), at, z: zOf(floor),
          outside: floor === 'site' || it.outdoor === true || (kind === 'lamp' && it.outdoor !== false && OUTDOOR_LAMPS.includes(lampKind)),
          ...(kind === 'lamp' ? { decorative: typeof it.decoration === 'boolean' ? it.decoration : DECORATIVE_LAMPS.includes(lampKind) } : {}), entities: ents, src: it.src });
        continue;
      }
      // motion, leak and power entries: `<floor>:<type>:<i>`
      const m = /^(.+):(motion|leak|power):(\d+)$/.exec(n.id);
      if (!m) continue;
      const f = floors.get(m[1]), entry = (f as any)?.[m[2] === 'leak' ? 'leaks' : m[2]]?.[+m[3]];
      const room = n.parent && n.parent.includes('/') ? n.parent : undefined;
      const at: P2 = Array.isArray(entry?.at) ? [entry.at[0], entry.at[1]] : room && geoms.get(room) ? geoms.get(room)!.label : [0, 0];
      out.push({ id: n.id, kind: 'sensor', kinds: ['sensor', m[2]], name: n.name ?? n.id, floor: m[1], room, at, z: zOf(m[1]), outside: false, entities: ents, src: n.src });
      continue;
    }
    if (n.kind !== 'opening') continue;
    // `<floor>.walls[i].openings[j]`: the raw wall gives the centre, the normalized wall whether it faces out
    const s = /^(.+)\.walls\[(\d+)\]\.openings\[(\d+)\]$/.exec(n.src ?? '');
    if (!s) continue;
    const f = floors.get(s[1]);
    const rw = (raw?.floors ?? []).find((x: any) => x?.id === s[1])?.walls?.[+s[2]];
    const ends = rawWallEnds(rw), o = (Array.isArray(rw) ? [] : rw?.openings ?? [])[+s[3]];
    if (!f || !ends) continue;
    const [a, b] = ends, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const type = String(o?.type ?? 'window'), width = +(o?.width ?? (type === 'door' ? 0.9 : 1.2)), mid = +(o?.offset ?? 0) + width / 2;
    const at: P2 = [a[0] + d[0] * mid, a[1] + d[1] * mid];
    const normal = outward(f, f.walls.find((w) => w.src === `${s[1]}.walls[${s[2]}]`), at, [-d[1], d[0]], geoms);
    const facing = normal ? Math.round(((Math.atan2(normal[0], normal[1]) * 180 / Math.PI + north - (f.frame?.rot ?? 0)) % 360 + 360) % 360) : undefined;
    const kind = type === 'door' ? 'door' : type === 'open' ? 'opening' : 'window';
    const room = n.parent && n.parent.includes('/') ? n.parent : undefined;
    out.push({ id: n.id, kind, kinds: [kind, 'opening'], name: n.name && n.name !== n.src ? n.name : n.id, floor: s[1], room, at, z: zOf(s[1]),
      ...(facing === undefined ? {} : { facing }), outside: false, entities: (n.entities ?? []).map((e) => e.entity), src: n.src });
  }
  for (const e of out) { const frame = floors.get(e.floor)?.frame; if (frame) e.frame = frame; }
  return out;
}

/** The outward normal of a façade wall at a point, or undefined for an inside wall: rooms on one side and none on the
 *  other say which way is out; an `outer` wall with rooms on both sides (or none) is decided as the façade is (geom/outer-side.ts). */
function outward(f: Floor, w: Wall | undefined, at: P2, n: P2, geoms: Map<string, RoomGeometry | null>): P2 | undefined {
  const half = w ? Math.min(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]) / 2 : 0.1;
  const inside = (s: number) => [...geoms].some(([id, g]) => id.startsWith(f.id + '/') && g?.contains([at[0] + n[0] * s * (half + 0.15), at[1] + n[1] * s * (half + 0.15)]));
  const plus = inside(1), minus = inside(-1);
  if (plus && !minus) return [-n[0], -n[1]];
  if (minus && !plus) return n;
  if (w?.outer) return wallFrame(w, f).n;
  return undefined;
}

// ---- Home Assistant states -------------------------------------------------------------------------------------

/** entity id -> state from snapshot files (the graph's shape or K1's home-studio/ha-snapshot). Never contacts HA. */
export function snapshotStates(snaps: unknown[]): Map<string, string> {
  const states = new Map<string, string>();
  for (const s0 of snaps) {
    const s: HaGraphSnapshot = (s0 as any)?.schema === 'home-studio/ha-snapshot' ? fromHaSnapshotV1(s0) : s0 as HaGraphSnapshot;
    for (const e of s?.entities ?? []) if (e?.entity_id && e.state != null) states.set(e.entity_id, String(e.state));
  }
  return states;
}

const STATE_TEST: Record<(typeof STATES)[number], (entity: string, s: string) => boolean> = {
  open: (e, s) => s === 'open' || s === 'opening' || (s === 'on' && /^binary_sensor\./.test(e)) || s === 'unlocked',
  closed: (e, s) => s === 'closed' || s === 'closing' || (s === 'off' && /^binary_sensor\./.test(e)) || s === 'locked',
  on: (_, s) => s === 'on' || s === 'playing' || s === 'heat' || s === 'cool',
  off: (_, s) => s === 'off' || s === 'idle' || s === 'standby',
  unavailable: (_, s) => s === 'unavailable' || s === 'unknown',
  available: (_, s) => s !== 'unavailable' && s !== 'unknown',
};

// ---- running a filter --------------------------------------------------------------------------------------------

const FILTER_KEYS = ['kind', 'floor', 'room', 'facing', 'state', 'near', 'place', 'name', 'ids', 'with', 'without', 'decorative'];

/** Checks a filter that came from outside (JSON); returns it typed. */
export function checkFilter(f: unknown, where = 'filter'): Filter {
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw new FilterError(`${where} must be an object with: ${FILTER_KEYS.join(', ')}`);
  const o = f as Record<string, any>;
  for (const k of Object.keys(o)) if (!FILTER_KEYS.includes(k)) throw new FilterError(`${where}.${k.slice(0, 40)}: unknown. Keys: ${FILTER_KEYS.join(', ')}`);
  for (const k of ['kind', 'floor', 'room', 'state', 'name', 'ids']) if (o[k] !== undefined && (!Array.isArray(o[k]) || o[k].some((v: unknown) => typeof v !== 'string'))) throw new FilterError(`${where}.${k} must be a list of strings`);
  if (o.decorative !== undefined && typeof o.decorative !== 'boolean') throw new FilterError(`${where}.decorative must be true or false`);
  const bad = o.state?.find((s: string) => !(STATES as readonly string[]).includes(s));
  if (bad) throw new FilterError(`${where}.state '${bad.slice(0, 30)}': one of ${STATES.join(', ')}`);
  if (o.facing !== undefined && (!(o.facing?.dir in DIRECTIONS) || (o.facing.tolerance !== undefined && !(o.facing.tolerance > 0 && o.facing.tolerance <= 180)))) throw new FilterError(`${where}.facing is {dir: ${Object.keys(DIRECTIONS).join('|')}, tolerance?: degrees 1..180}`);
  if (o.near !== undefined && (typeof o.near?.target !== 'string' || (o.near.distance !== undefined && !(o.near.distance >= 0 && o.near.distance <= 1000)))) throw new FilterError(`${where}.near is {target: 'entrance' or an element id, distance?: metres}`);
  if (o.place !== undefined && !(PLACES as readonly string[]).includes(o.place)) throw new FilterError(`${where}.place: one of ${PLACES.join(', ')}`);
  if (o.with !== undefined) checkFilter(o.with, where + '.with');
  if (o.without !== undefined) checkFilter(o.without, where + '.without');
  return o as Filter;
}

const ENTRANCE_NAME = /front|main|entr|ytter|huvud|fram|ingång/i;

/** "The entrance": the exterior door named like a front or main door on the floor at ground level, or the only one. */
export function entrances(els: Element[], house: House): { pick?: Element; options: Element[]; how: string } {
  const doors = els.filter((e) => e.kind === 'door' && e.facing !== undefined);
  const level = Math.min(...doors.map((d) => Math.abs(d.z - house.site.grade)));
  const ground = doors.filter((d) => Math.abs(d.z - house.site.grade) <= level + 1e-6);
  const named = ground.filter((d) => ENTRANCE_NAME.test(d.name));
  if (named.length === 1) return { pick: named[0], options: named, how: `the door named '${named[0].name}'` };
  if (!named.length && ground.length === 1) return { pick: ground[0], options: ground, how: 'the only exterior door at ground level' };
  return { options: named.length ? named : ground, how: named.length ? 'several doors are named like an entrance' : ground.length ? 'several exterior doors, none named like an entrance' : 'no exterior door' };
}

function nearTarget(els: Element[], house: House, target: string): Element {
  if (target === 'entrance') {
    const e = entrances(els, house);
    if (!e.pick) throw new FilterError(`which entrance? ${e.how}${e.options.length ? ': ' + e.options.map((d) => d.id).join(', ') : ''}. Give near.target as one of them`, 2, e.options.map((d) => d.id));
    return e.pick;
  }
  const hit = els.find((e) => e.id === target) ?? els.find((e) => e.name.toLowerCase() === target.toLowerCase());
  if (!hit) throw new FilterError(`near: no element '${target.slice(0, 60)}'`, 4);
  return hit;
}

/** Why `e` matches `f`, or null when it does not. */
function test(e: Element, f: Filter, ctx: { els: Element[]; states?: Map<string, string>; near?: { at: Element; distance: number } }): string[] | null {
  const why: string[] = [];
  if (f.kind?.length) {
    const k = f.kind.find((k) => e.kinds.includes(k.toLowerCase()));
    if (!k) return null;
    why.push(k === e.kind ? e.kind : `${k} (${e.kind})`);
  }
  if (f.ids) { if (!f.ids.includes(e.id)) return null; why.push('listed'); }
  if (e.decorative !== undefined && !(f.ids && f.decorative === undefined) && (f.decorative ?? false) !== e.decorative) return null;
  if (f.decorative && e.decorative) why.push('decoration');
  if (f.floor?.length) { if (!f.floor.includes(e.floor)) return null; why.push(`on ${e.floor}`); }
  if (f.room?.length) { if (!e.room || !f.room.includes(e.room)) return null; if (e.kind !== 'room') why.push(`in ${e.room}`); }
  if (f.place) {
    const ok = f.place === 'outside' ? e.outside : f.place === 'inside' ? !e.outside : e.facing !== undefined;
    if (!ok) return null;
    why.push(f.place === 'facade' ? 'on the façade' : f.place);
  }
  if (f.facing) {
    if (e.facing === undefined) return null;
    const want = DIRECTIONS[f.facing.dir], tol = f.facing.tolerance ?? (f.facing.dir.length === 1 ? 45 : 22.5);
    const gap = angleGap(e.facing, want);
    if (f.facing.dir.length === 1 && f.facing.tolerance === undefined ? gap >= tol : gap > tol) return null;
    why.push(`faces ${compass(e.facing)} (${e.facing}°)`);
  }
  if (f.state?.length) {
    if (!ctx.states) return null;
    let hit: string | undefined;
    for (const ent of e.entities) {
      const s = ctx.states.get(ent);
      const st = s === undefined ? undefined : f.state.find((k) => STATE_TEST[k](ent, s));
      if (st) { hit = `${st} (${ent} = ${s})`; break; }
    }
    if (!hit) return null;
    why.push(hit);
  }
  if (f.name?.length) {
    const n = f.name.find((x) => e.name.toLowerCase().includes(x.toLowerCase()) || e.id.toLowerCase().includes(x.toLowerCase()));
    if (!n) return null;
    why.push(`named '${e.name}'`);
  }
  if (ctx.near) {
    const t = ctx.near.at;
    if (t.id === e.id) return null;
    // from a room's box (0 inside it), else centre to centre; floors apart count their difference in level
    const at = e.frame === t.frame ? e.at : toOwn(t.frame, toSite(e.frame, e.at));
    const b = t.bounds, dx = b ? Math.max(b[0] - at[0], 0, at[0] - b[2]) : at[0] - t.at[0], dy = b ? Math.max(b[1] - at[1], 0, at[1] - b[3]) : at[1] - t.at[1];
    const dist = Math.hypot(dx, dy, e.z - t.z);
    if (dist > ctx.near.distance + 1e-9) return null;
    why.push(`${r2(dist)} m from ${t.id}`);
  }
  for (const [key, want] of [['with', true], ['without', false]] as const) {
    const sub = f[key];
    if (!sub) continue;
    if (e.kind !== 'room') return null;
    const inside = ctx.els.filter((x) => x.room === e.id && x.id !== e.id && test(x, sub, { els: ctx.els, states: ctx.states }));
    if (!!inside.length !== want) return null;
    why.push(want ? `has ${inside.slice(0, 3).map((x) => x.id).join(', ')}` : `no ${describe(sub)} in it`);
  }
  return why;
}

/** A filter in a few words, for reasons and summaries. */
export function describe(f: Filter): string {
  const parts = [f.state?.join('/'), f.facing ? `${f.facing.dir}-facing` : undefined, f.kind?.join('/') ?? 'thing',
    f.floor ? `on ${f.floor.join('/')}` : undefined, f.room ? `in ${f.room.join('/')}` : undefined, f.place, f.name ? `named ${f.name.join('/')}` : undefined, f.ids ? `listed (${f.ids.length})` : undefined, f.decorative === undefined ? undefined : f.decorative ? 'decorative' : 'not decorative',
    f.near ? `within ${f.near.distance ?? DEFAULT_NEAR} m of ${f.near.target}` : undefined,
    f.with ? `with ${describe(f.with)}` : undefined, f.without ? `without ${describe(f.without)}` : undefined];
  return parts.filter(Boolean).join(' ');
}

/** Runs a filter over the house. `states` from snapshotStates(); without them a state filter matches nothing and says so. */
export function runFilter(filter: Filter, house: House, raw: any, states?: Map<string, string>, els = houseElements(house, raw)): FindResult {
  checkFilter(filter);
  const notes: string[] = [];
  const floors = new Set([...house.floors.map((f) => f.id), 'site']);
  const badFloor = filter.floor?.find((f) => !floors.has(f));
  if (badFloor) throw new FilterError(`no floor '${badFloor.slice(0, 40)}'. Floors: ${[...floors].join(', ')}`, 4);
  const rooms = new Set(els.filter((e) => e.kind === 'room').map((e) => e.id));
  const badRoom = filter.room?.find((r) => !rooms.has(r));
  if (badRoom) throw new FilterError(`no room '${badRoom.slice(0, 40)}' (rooms are <floor>/<key>)`, 4);
  let near: { at: Element; distance: number } | undefined;
  if (filter.near) near = { at: nearTarget(els, house, filter.near.target), distance: filter.near.distance ?? DEFAULT_NEAR };
  if (filter.state?.length && !states) notes.push('no Home Assistant snapshot was given, so nothing can match a state');
  const rows: Match[] = [];
  for (const e of els) {
    const why = test(e, filter, { els, states, near });
    if (why) rows.push({ id: e.id, kind: e.kind, name: e.name, floor: e.floor, ...(e.room && e.kind !== 'room' ? { room: e.room } : {}), at: [r2(e.at[0]), r2(e.at[1])], ...(e.src ? { src: e.src } : {}), why });
  }
  if (filter.state?.length && states) {
    // what could have matched but has no state to read
    const unread = els.filter((e) => test(e, { ...filter, state: undefined }, { els, states, near }) && !e.entities.some((x) => states.has(x)));
    if (unread.length) notes.push(`${unread.length} more match everything but the state, which is unknown (not bound, or not in the snapshot): ${unread.slice(0, 6).map((e) => e.id).join(', ')}${unread.length > 6 ? ', …' : ''}`);
  }
  if (filter.facing) {
    const none = els.filter((e) => e.facing === undefined && test(e, { ...filter, facing: undefined }, { els, states, near }));
    if (none.length && filter.kind?.some((k) => ['window', 'door', 'opening'].includes(k))) notes.push(`${none.length} on inside walls face no compass direction`);
  }
  const decor = els.filter((e) => e.decorative && filter.decorative === undefined && !filter.ids && test({ ...e, decorative: undefined }, filter, { els, states, near }));
  if (decor.length) notes.push(`${decor.length} decorative light${decor.length > 1 ? 's' : ''} left out (${decor.slice(0, 4).map((e) => e.id).join(', ')}${decor.length > 4 ? ', …' : ''}); decorative: true includes them`);
  if (near) notes.push(`near: ${near.at.id} (${near.at.name}), within ${lenRaw(near.distance)} ${near.at.bounds ? 'of its outline (box)' : 'centre to centre'}`);
  return { total: rows.length, rows, notes };
}

// ---- parsing English and Swedish -------------------------------------------------------------------------------

type Act = { kind?: string[]; dir?: Direction; state?: (typeof STATES)[number]; place?: (typeof PLACES)[number]; floor?: 'upper' | 'ground' | 'basement' | 'first';
  near?: true; entrance?: true; with?: boolean; stop?: true; within?: true };
const words: [string, Act][] = [];
const add = (act: Act, ...phrases: string[]) => { for (const p of phrases) words.push([p, act]); };

// kinds (compound sensor names first: longer phrases win anyway)
add({ kind: ['temperature'] }, 'temperature sensor', 'temperature sensors', 'temperature', 'thermometer', 'thermometers', 'temperaturgivare', 'temperaturgivaren', 'temperatursensor', 'temperatursensorer', 'termometer', 'termometrar', 'temperatur');
add({ kind: ['humidity'] }, 'humidity sensor', 'humidity sensors', 'humidity', 'fuktgivare', 'fuktsensor', 'fuktsensorer', 'luftfuktighet', 'fukt');
add({ kind: ['motion'] }, 'motion sensor', 'motion sensors', 'motion detector', 'motion detectors', 'presence sensor', 'rörelsesensor', 'rörelsesensorer', 'rörelsedetektor', 'rörelsedetektorer', 'rörelsegivare', 'närvarosensor');
add({ kind: ['leak'] }, 'leak sensor', 'leak sensors', 'water leak sensor', 'läckagesensor', 'läckagesensorer', 'vattenlarm', 'läckagelarm');
add({ kind: ['smoke'] }, 'smoke detector', 'smoke detectors', 'smoke alarm', 'brandvarnare', 'rökdetektor', 'rökdetektorer');
add({ kind: ['window'] }, 'window', 'windows', 'fönster', 'fönstret', 'fönstren', 'fönstrena');
add({ kind: ['door'] }, 'door', 'doors', 'dörr', 'dörrar', 'dörren', 'dörrarna');
add({ kind: ['door'], place: 'facade' }, 'exterior door', 'exterior doors', 'outside door', 'outside doors', 'outer door', 'outer doors', 'ytterdörrar', 'ytterdörrarna');
add({ kind: ['opening'] }, 'opening', 'openings', 'öppning', 'öppningar', 'öppningarna');
add({ kind: ['lamp'] }, 'lamp', 'lamps', 'light', 'lights', 'lighting', 'lampa', 'lampan', 'lampor', 'lamporna', 'belysning', 'belysningen', 'ljus');
add({ kind: ['sensor'] }, 'sensor', 'sensors', 'detector', 'detectors', 'givare', 'givaren', 'givarna', 'sensorn', 'sensorer', 'sensorerna');
add({ kind: ['room'] }, 'room', 'rooms', 'rum', 'rummet', 'rummen');
add({ kind: ['device'] }, 'device', 'devices', 'enhet', 'enheter', 'enheten', 'enheterna', 'apparat', 'apparater');
add({ kind: ['furniture'] }, 'furniture', 'möbel', 'möbler', 'möblerna', 'möblemang');
add({ kind: ['outdoor'] }, 'outdoor thing', 'outdoor things');
// directions
add({ dir: 'N' }, 'north', 'northern', 'northward', 'norr', 'nord', 'norra', 'norrut', 'n');
add({ dir: 'NE' }, 'northeast', 'north east', 'north eastern', 'northeastern', 'nordost', 'nordöst', 'nordöstra', 'nordostlig', 'ne');
add({ dir: 'E' }, 'east', 'eastern', 'eastward', 'öster', 'öst', 'östra', 'österut', 'e');
add({ dir: 'SE' }, 'southeast', 'south east', 'southeastern', 'sydost', 'sydöst', 'sydöstra', 'se');
add({ dir: 'S' }, 'south', 'southern', 'southward', 'söder', 'syd', 'södra', 'söderut', 's');
add({ dir: 'SW' }, 'southwest', 'south west', 'southwestern', 'sydväst', 'sydvästra', 'sw');
add({ dir: 'W' }, 'west', 'western', 'westward', 'väster', 'väst', 'västra', 'västerut', 'w');
add({ dir: 'NW' }, 'northwest', 'north west', 'northwestern', 'nordväst', 'nordvästra', 'nw');
// states
add({ state: 'open' }, 'open', 'opened', 'öppen', 'öppna', 'öppet', 'öppnade', 'öppnat');
add({ state: 'closed' }, 'closed', 'shut', 'stängd', 'stängda', 'stängt');
add({ state: 'on' }, 'on', 'switched on', 'turned on', 'lit', 'tänd', 'tända', 'tänt', 'påslagen', 'påslagna', 'på');
add({ state: 'off' }, 'off', 'switched off', 'turned off', 'släckt', 'släckta', 'avstängd', 'avstängda', 'avslagen', 'avslagna');
add({ state: 'unavailable' }, 'unavailable', 'offline', 'not available', 'otillgänglig', 'otillgängliga', 'ej tillgänglig', 'ej tillgängliga');
// floors
add({ floor: 'upper' }, 'upstairs', 'upper floor', 'top floor', 'upper level', 'övervåning', 'övervåningen', 'ovanvåningen', 'uppe', 'övre plan', 'övre planet');
add({ floor: 'ground' }, 'downstairs', 'ground floor', 'ground level', 'bottom floor', 'bottenvåning', 'bottenvåningen', 'bottenplan', 'bottenplanet', 'nedervåningen', 'entréplan', 'entréplanet', 'markplan', 'nere');
add({ floor: 'basement' }, 'basement', 'cellar', 'källare', 'källaren', 'källarplan');
add({ floor: 'first' }, 'first floor', 'första våningen', 'second floor', 'andra våningen');
// places
add({ place: 'outside' }, 'outside', 'outdoors', 'outdoor', 'in the garden', 'garden', 'yard', 'utomhus', 'ute', 'utanför', 'trädgården', 'trädgård', 'på tomten', 'tomten');
add({ place: 'inside' }, 'inside', 'indoors', 'indoor', 'inomhus', 'inne', 'inuti');
add({ place: 'facade' }, 'exterior', 'external', 'outer', 'on the facade', 'façade', 'facade', 'fasaden', 'yttre');
// near and the entrance
add({ near: true }, 'near', 'nearby', 'close to', 'next to', 'by', 'beside', 'around', 'near to', 'nära', 'vid', 'intill', 'bredvid', 'invid', 'i närheten av', 'nära till');
add({ within: true }, 'within', 'inom', 'less than', 'mindre än');
add({ entrance: true }, 'entrance', 'the entrance', 'main entrance', 'front entrance', 'front door', 'main door', 'entry', 'entré', 'entrén', 'ingång', 'ingången', 'huvudentré', 'huvudentrén', 'ytterdörr', 'ytterdörren', 'framdörr', 'framdörren');
// with / without (what rooms hold)
add({ with: false }, 'without', 'without any', 'with no', 'lacking', 'missing', 'that lack', 'that have no', 'that has no', 'utan', 'som saknar', 'saknar', 'utan någon', 'utan något');
add({ with: true }, 'with', 'with a', 'that have', 'that has', 'having', 'med', 'som har', 'har');
// words that say nothing here
add({ stop: true }, 'the', 'a', 'an', 'all', 'any', 'every', 'which', 'what', 'where', 'show', 'show me', 'find', 'list', 'me', 'my', 'are', 'is', 'that', 'there',
  'in', 'at', 'of', 'to', 'from', 'towards', 'toward', 'facing', 'face', 'faces', 'pointing', 'oriented', 'side', 'on the', 'and', 'or', 'please', 'house', 'home',
  'den', 'det', 'de', 'alla', 'vilka', 'vilken', 'vilket', 'visa', 'hitta', 'lista', 'som', 'är', 'och', 'eller', 'en', 'ett', 'i', 'mot', 'åt', 'sidan', 'huset',
  'någon', 'något', 'några', 'från', 'till', 'av', 'vända', 'vänd', 'vänt', 'riktade', 'riktad', 'facing the', 'of the', 'm', 'meter', 'meters', 'metres', 'metre');
const PHRASES = new Map(words.map(([p, a]) => [p, a] as const));
const LONGEST = Math.max(...words.map(([p]) => p.split(' ').length));
const FLOORISH = new Set(['the', 'floor', 'upper', 'top', 'ground', 'first', 'second', 'level', 'upstairs', 'downstairs', 'wall', 'side', 'facade']);

function tokens(text: string): string[] {
  return text.toLowerCase().replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)(m|meter|meters|metres)\b/g, '$1 $2')
    .replace(/[-_/]/g, ' ').replace(/facing/g, ' facing ').replace(/[^\p{L}\p{N}.\s]/gu, ' ').replace(/\.(?!\d)/g, ' ').split(/\s+/).filter(Boolean);
}

/** A Swedish or English inflection of `base`: kök ~ köket, bedroom ~ bedrooms. */
const inflects = (word: string, base: string) => word === base || (word.startsWith(base) && ['s', 'es', 'en', 'et', 'n', 't', 'a', 'na', 'arna', 'erna', 'orna', 'ar', 'er'].includes(word.slice(base.length)));

/** Reads a phrase into a filter. Nothing runs here; questions and unknown terms must be settled first. */
export function parseQuery(text: string, house: House, raw: any, els = houseElements(house, raw)): Parsed {
  const t = tokens(text);
  const top: Filter = {}, terms: Term[] = [], assumptions: string[] = [], questions: Question[] = [], unknown: string[] = [];
  let cur = top, sub: Filter | undefined, nearPending = false, distance: number | undefined;
  const push = <K extends 'kind' | 'state' | 'floor' | 'room' | 'name'>(f: Filter, k: K, v: string) => { const l = (f[k] ?? []) as string[]; if (!l.includes(v)) l.push(v); (f as any)[k] = l; };
  const rooms = els.filter((e) => e.kind === 'room');
  const types = new Set(els.flatMap((e) => e.kinds));
  const main = house.floors.filter((f) => !f.building || f.building === 'main');
  const sortedFloors = [...main].sort((a, b) => a.z - b.z);
  const groundFloor = [...main].sort((a, b) => Math.abs(a.z - house.site.grade) - Math.abs(b.z - house.site.grade) || b.z - a.z)[0];

  const floorFor = (which: string, said: string): string | undefined => {
    if (!sortedFloors.length) { questions.push({ term: said, message: 'the house has no floors', options: [] }); return; }
    if (which === 'upper') {
      const above = sortedFloors.filter((f) => f.z > groundFloor.z + 0.5);
      if (!above.length) { questions.push({ term: said, message: 'nothing is above the ground floor', options: sortedFloors.map((f) => f.id) }); return; }
      if (above.length > 1) assumptions.push(`'${said}' read as the floor right above the ground floor (${above[0].id}); others: ${above.slice(1).map((f) => f.id).join(', ')}`);
      return above[0].id;
    }
    if (which === 'ground') return groundFloor.id;
    if (which === 'basement') {
      const below = sortedFloors.filter((f) => f.z < groundFloor.z - 0.5);
      if (!below.length) { questions.push({ term: said, message: 'the house has no floor below the ground floor', options: sortedFloors.map((f) => f.id) }); return; }
      return below[below.length - 1].id;
    }
    questions.push({ term: said, message: `'${said}' means the ground floor in some countries and the one above it in others: which floor?`, options: sortedFloors.map((f) => f.id) });
  };

  let i = 0;
  while (i < t.length) {
    // a distance: "3 m", "2.5 metres", "within 3 m"
    const num = Number(t[i]);
    if (Number.isFinite(num) && /^\d/.test(t[i])) {
      const unit = t[i + 1];
      if (unit && ['m', 'meter', 'meters', 'metres', 'metre'].includes(unit)) { distance = num; nearPending = true; terms.push({ text: `${t[i]} ${unit}`, means: `within ${lenRaw(num)}` }); i += 2; continue; }
      if (unit && ['cm'].includes(unit)) { distance = num / 100; nearPending = true; terms.push({ text: `${t[i]} cm`, means: `within ${num / 100} m` }); i += 2; continue; }
      unknown.push(t[i]); i++; continue;
    }
    // the longest phrase of the word lists, then room names, then element names
    let done = false;
    for (let n = Math.min(LONGEST, t.length - i); n >= 1 && !done; n--) {
      const said = t.slice(i, i + n).join(' ');
      let act = PHRASES.get(said);
      if (!act && n === 1 && said.length > 3 && /s$/.test(said)) act = PHRASES.get(said.slice(0, -1));
      if (!act) continue;
      // "on" as a preposition: lamps on the upper floor
      // "on"/"på" as a preposition: lamps on the upper floor, fönster på övervåningen; "på" is a state only at the end
      const next = t[i + 1] ?? '';
      if ((said === 'on' && (FLOORISH.has(next) || /våning|plan/.test(next))) || (said === 'på' && next && !['och', 'eller'].includes(next))) { i++; done = true; break; }
      if (act.stop) { i += n; done = true; break; }
      if (act.kind) {
        // "rooms without a temperature sensor": what follows `without` describes what is in the room
        for (const k of act.kind) push(sub ?? cur, 'kind', k);
        if (act.place && !sub) cur.place = act.place;
        terms.push({ text: said, means: `${sub ? (sub === top.with ? 'holding ' : 'not holding ') : ''}${act.kind.map((k) => (SENSOR_TYPES.some(([, x]) => x === k) ? k + ' sensor' : k)).join('/')}${act.place ? ' on the façade' : ''}` });
      } else if (act.dir) {
        if (cur.facing && cur.facing.dir !== act.dir) questions.push({ term: said, message: `two directions: ${cur.facing.dir} and ${act.dir}`, options: [cur.facing.dir, act.dir] });
        cur.facing = { dir: act.dir };
        terms.push({ text: said, means: `facing ${act.dir} (±${act.dir.length === 1 ? 45 : 22.5}°, from the wall's outward side and site north)` });
      } else if (act.state) {
        push(sub ?? cur, 'state', act.state);
        terms.push({ text: said, means: `state ${act.state} (from the Home Assistant snapshot)` });
      } else if (act.floor) {
        const f = floorFor(act.floor, said);
        if (f) { push(cur, 'floor', f); terms.push({ text: said, means: `floor ${f}` }); }
      } else if (act.place) {
        cur.place = act.place;
        terms.push({ text: said, means: act.place === 'facade' ? 'on the façade (exterior walls)' : act.place === 'outside' ? 'outside, in the garden' : 'inside the house' });
      } else if (act.near) {
        nearPending = true; terms.push({ text: said, means: 'near' });
      } else if (act.within) {
        nearPending = true; terms.push({ text: said, means: 'within' });
      } else if (act.entrance) {
        const e = entrances(els, house);
        if (e.pick) { cur.near = { target: 'entrance', distance }; terms.push({ text: said, means: `the entrance: ${e.pick.id} (${e.how})` }); }
        else questions.push({ term: said, message: `which entrance? ${e.how}`, options: e.options.map((d) => d.id) });
        if (!nearPending) assumptions.push(`'${said}' read as near the entrance`);
        nearPending = false;
      } else if (act.with !== undefined) {
        sub = {}; if (act.with) top.with = sub; else top.without = sub;
        terms.push({ text: said, means: act.with ? 'rooms holding' : 'rooms not holding' });
      }
      i += n; done = true;
    }
    if (done) continue;
    // a room: by key or name, "the kitchen", "köket", "bedrooms"
    for (let n = Math.min(4, t.length - i); n >= 1 && !done; n--) {
      const said = t.slice(i, i + n).join(' ');
      const plural = n === 1 && /s$/.test(said) && !rooms.some((r) => r.name.toLowerCase() === said);
      const exact = rooms.filter((r) => r.name.toLowerCase() === said || r.id.split('/')[1].toLowerCase() === said.replace(/ /g, '_') || (n === 1 && inflects(said, r.name.toLowerCase())));
      const partial = exact.length ? exact : rooms.filter((r) => { const w = r.name.toLowerCase().split(/[\s\-_]+/); return n === 1 ? w.some((x) => inflects(said, x) && x.length > 2) : r.name.toLowerCase().includes(said); });
      if (!partial.length) continue;
      if (nearPending && partial.length === 1) { cur.near = { target: partial[0].id, distance }; nearPending = false; terms.push({ text: said, means: `near room ${partial[0].id}` }); }
      else if (partial.length === 1 || plural) {
        for (const r of partial) push(sub ?? cur, 'room', r.id);
        terms.push({ text: said, means: `room ${partial.map((r) => r.id).join(', ')}` });
        if (partial.length > 1) assumptions.push(`'${said}' read as every one of: ${partial.map((r) => r.id).join(', ')}`);
      } else questions.push({ term: said, message: `'${said}' fits ${partial.length} rooms: which one?`, options: partial.map((r) => r.id) });
      i += n; done = true;
    }
    if (done) continue;
    // an item type (sofa, tv) or an element's name or id
    for (let n = Math.min(4, t.length - i); n >= 1 && !done; n--) {
      const said = t.slice(i, i + n).join(' ');
      const type = [said, said.replace(/s$/, ''), said.replace(/ /g, '_')].find((x) => types.has(x));
      if (type && !nearPending) { push(sub ?? cur, 'kind', type); terms.push({ text: said, means: `kind ${type}` }); i += n; done = true; break; }
      const named = els.filter((e) => e.kind !== 'room' && (e.id.toLowerCase() === said.replace(/ /g, '_') || e.id.toLowerCase() === said || e.name.toLowerCase() === said));
      if (!named.length) continue;
      if (nearPending) {
        if (named.length === 1) { cur.near = { target: named[0].id, distance }; nearPending = false; terms.push({ text: said, means: `near ${named[0].id}` }); }
        else questions.push({ term: said, message: `'${said}' names ${named.length} things: near which?`, options: named.map((e) => e.id) });
      } else { push(sub ?? cur, 'name', said); terms.push({ text: said, means: `named '${said}'` }); }
      i += n; done = true;
    }
    if (!done) { unknown.push(t[i]); i++; }
  }
  if (nearPending && !cur.near) questions.push({ term: 'near', message: 'near what? Name the entrance, a room or a thing', options: ['entrance'] });
  if (cur.near && distance !== undefined) cur.near.distance = distance;
  if (cur.near && cur.near.distance === undefined) { cur.near.distance = DEFAULT_NEAR; assumptions.push(`'near' with no distance: within ${lenRaw(DEFAULT_NEAR)}`); }
  if ((top.with || top.without) && !top.kind?.includes('room')) {
    if (!top.kind) { top.kind = ['room']; assumptions.push("'with'/'without' asks about rooms: looking at rooms"); }
    else questions.push({ term: top.with ? 'with' : 'without', message: "'with'/'without' needs rooms (what they hold)", options: ['rooms'] });
  }
  for (const k of ['with', 'without'] as const) if (top[k] && !Object.keys(top[k]!).length) questions.push({ term: k, message: `${k} what?`, options: [] });
  if (top.state?.length || top.with?.state || top.without?.state) assumptions.push('states are read from the Home Assistant snapshot given; things not bound or not in it never match a state');
  if (!Object.keys(top).length && !questions.length) questions.push({ term: text.slice(0, 60), message: 'nothing in that is a kind, place, direction, state, floor or room', options: [] });
  return { text, filter: top, terms, assumptions, questions, unknown };
}
