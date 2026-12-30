// The Zigbee mesh as the radios themselves report it (#968): read from a map the person saved, placed in the house, and
// what it says about weak ways in and routers that others hang on. Pure: no files, no network, no clock (`now` is given).
// Nothing here starts a scan or asks Zigbee2MQTT or ZHA for anything.
//
// The two formats, read from their sources (2026-12-29):
//  * Zigbee2MQTT, `networkmap` of type raw: lib/extension/networkMap.ts (networkScan) and lib/types/api.ts
//    (Zigbee2MQTTNetworkMap) in Koenkk/zigbee2mqtt. {nodes: [{ieeeAddr, friendlyName, type, networkAddress, lastSeen,
//    failed}], links: [{source, target, lqi, relationship, depth, routes}]}, sent as {data: {type, routes, value}, status}.
//    A link is one row of the *target's* neighbour table: the target heard the source with this lqi. relationship is the
//    source's to the target: 0 parent, 1 child, 2 sibling, 3 none (zigbee-herdsman, zspec/zdo/definition/tstypes.ts).
//  * ZHA, the answer of the websocket command `zha/devices`: homeassistant/components/zha/websocket_api.py and
//    helpers.py (zha_device_info) in home-assistant/core. A list of {ieee, nwk, name, user_given_name, device_type,
//    active_coordinator, last_seen, entities: [{entity_id}], neighbors, routes}; a neighbour is {ieee, relationship:
//    Parent|Child|Sibling|NoneOfTheAbove|PreviousChild, lqi and depth as text}, again a row of that device's own table.
//
// So a link has a direction, and a pair of routers is reported twice, often with different numbers. Both are kept; the
// pair is as good as the weaker of the two (what is said must also be answered), as in the estimate (core/radio.ts).
// Only the coordinator and routers are asked: a battery device is known from its parent's table alone.
import type { House, P2 } from './spec.ts';
import { modelFromHouse } from './home-graph-model.ts';
import { WEAK_LQI } from './troubleshoot-causes.ts';

export type MeshRole = 'coordinator' | 'router' | 'end_device' | 'unknown';
export type MeshRelation = 'parent' | 'child' | 'sibling' | 'none';
export interface MeshNode {
  /** 16 hex digits, lower case. */
  ieee: string;
  name: string;
  role: MeshRole;
  /** It was asked for its neighbours and did not answer. */
  failed?: true;
  /** Home Assistant's entities of this very device, found by its address. */
  entities?: string[];
}
/** `to` heard `from` with this quality (0 to 255); `relation`: what `from` is to `to`. */
export interface MeshReading { from: string; to: string; lqi: number; relation: MeshRelation }
/** A map as it is kept beside the house, <house>.mesh.json. */
export interface MeshMap {
  version: 1;
  source: 'zigbee2mqtt' | 'zha';
  /** When the map was made, as well as the file tells, and what tells it: the last time a device in it was heard, the
   *  file's own date, or only when it was brought in. */
  taken: string;
  taken_from: 'devices' | 'file' | 'import';
  imported: string;
  nodes: MeshNode[];
  readings: MeshReading[];
  /** Where each device sends what is for the coordinator, from the devices' own route tables (when the map has them). */
  next?: Record<string, string>;
  /** Where a person said a device is: address to the thing's id in the house. */
  places?: Record<string, string>;
  /** Rows that were left out: broken ones, and links to a device that is not in the list. */
  dropped?: { nodes: number; links: number };
}

export const MESH_LIMITS = { bytes: 16 << 20, nodes: 1000, readings: 40_000, name: 80, entities: 200 } as const;
export type MeshFileProblem = 'size' | 'json' | 'picture' | 'format' | 'empty' | 'many' | 'no-links' | 'failed';
export class MeshFileError extends Error {
  constructor(readonly code: MeshFileProblem, message: string) { super(message); this.name = 'MeshFileError'; }
}

// ---- reading a file ----------------------------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** 0x00124b0012345678, 00:12:4b:00:12:34:56:78 or the bare digits as one spelling; null for anything else, and for the
 *  addresses that mean "not known". */
export function ieeeOf(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 32) return null;
  const s = v.trim().toLowerCase().replace(/^0x/, '').replace(/[:-]/g, '');
  return /^[0-9a-f]{16}$/.test(s) && !/^(0{16}|f{16})$/.test(s) ? s : null;
}
/** An address as people see it in Zigbee2MQTT. */
export const ieeeText = (ieee: string) => `0x${ieee}`;

/** A name from the file: one line, no control or direction characters, not endless. Shown as text, never as markup. */
function nameOf(v: unknown, ieee: string): string {
  // eslint-disable-next-line no-control-regex
  const s = typeof v === 'string' ? v.slice(0, 1000).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return s ? [...s].slice(0, MESH_LIMITS.name).join('') : ieeeText(ieee);
}
const lqiOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
};
const ROLES: Record<string, MeshRole> = { coordinator: 'coordinator', router: 'router', enddevice: 'end_device', end_device: 'end_device' };
const roleOf = (v: unknown): MeshRole => (typeof v === 'string' && Object.hasOwn(ROLES, v.toLowerCase()) ? ROLES[v.toLowerCase()]! : 'unknown');
const RELATIONS: readonly MeshRelation[] = ['parent', 'child', 'sibling', 'none'];
const ZHA_RELATIONS: Record<string, MeshRelation | null> = { Parent: 'parent', Child: 'child', Sibling: 'sibling', NoneOfTheAbove: 'none', PreviousChild: null };
const isEntity = (v: unknown): v is string => typeof v === 'string' && v.length <= 255 && /^[a-z_]+\.[a-z0-9_]+$/.test(v);
/** Network addresses are numbers in one format and hex text in the other. */
const nwkOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^(0x)?[0-9a-f]{1,4}$/i.test(v) ? parseInt(v.replace(/^0x/i, ''), 16) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 0xffff ? n : null;
};

/** Collects nodes and readings, whatever they come from. */
class Gather {
  nodes = new Map<string, MeshNode>();
  private rows: MeshReading[] = [];
  private seen = new Set<string>();
  private nwk = new Map<number, string>();
  private hops = new Map<string, number>();
  private bad = { nodes: 0, links: 0 };
  heard = 0;
  constructor(private now: number) {}

  node(address: unknown, name: unknown, role: MeshRole, o: { nwk?: unknown; seen?: number; failed?: boolean; entities?: string[] } = {}): string | null {
    const ieee = ieeeOf(address);
    if (!ieee || this.nodes.has(ieee)) { this.bad.nodes++; return null; }
    if (this.nodes.size >= MESH_LIMITS.nodes) throw new MeshFileError('many', `more than ${MESH_LIMITS.nodes} devices`);
    const nwk = nwkOf(o.nwk);
    if (nwk !== null) this.nwk.set(nwk, ieee);
    if (o.seen !== undefined && Number.isFinite(o.seen) && o.seen > 0 && o.seen <= this.now + 60_000) this.heard = Math.max(this.heard, o.seen);
    this.nodes.set(ieee, { ieee, name: nameOf(name, ieee), role, ...(o.failed ? { failed: true as const } : {}), ...(o.entities?.length ? { entities: o.entities } : {}) });
    return ieee;
  }
  reading(from: unknown, to: unknown, lqi: unknown, relation: MeshRelation | null | undefined): void {
    const a = ieeeOf(from), b = ieeeOf(to), q = lqiOf(lqi);
    if (!a || !b || a === b || q === null || !relation || this.seen.has(a + b)) { this.bad.links++; return; }
    if (this.rows.length >= MESH_LIMITS.readings) throw new MeshFileError('many', `more than ${MESH_LIMITS.readings} links`);
    this.seen.add(a + b);
    this.rows.push({ from: a, to: b, lqi: q, relation });
  }
  /** `ieee` sends what is for the coordinator (network address 0) by way of this neighbour. */
  hop(ieee: string, destination: unknown, next: unknown): void {
    const n = nwkOf(next);
    if (nwkOf(destination) === 0 && n !== null) this.hops.set(ieee, n);
  }
  done(source: MeshMap['source'], fileTime: number | undefined): MeshMap {
    if (!this.nodes.size) throw new MeshFileError('empty', 'no devices in the file');
    const readings = this.rows.filter((r) => this.nodes.has(r.from) && this.nodes.has(r.to));
    this.bad.links += this.rows.length - readings.length;
    if (!readings.length) throw new MeshFileError('no-links', 'the file lists devices but no links between them');
    const next: Record<string, string> = {};
    for (const [ieee, nwk] of this.hops) { const to = this.nwk.get(nwk); if (to && to !== ieee) next[ieee] = to; }
    const file = fileTime !== undefined && fileTime > 0 && fileTime <= this.now + 60_000 ? fileTime : 0;
    return {
      version: 1, source, taken: new Date(this.heard || file || this.now).toISOString(), taken_from: this.heard ? 'devices' : file ? 'file' : 'import',
      imported: new Date(this.now).toISOString(), nodes: [...this.nodes.values()], readings,
      ...(Object.keys(next).length ? { next } : {}), ...(this.bad.nodes || this.bad.links ? { dropped: this.bad } : {}),
    };
  }
}

function fromZigbee2Mqtt(v: Record<string, any>, now: number, fileTime?: number): MeshMap {
  const g = new Gather(now);
  for (const n of list(v.nodes)) if (isObj(n)) g.node(n.ieeeAddr, n.friendlyName, roleOf(n.type), { nwk: n.networkAddress, seen: typeof n.lastSeen === 'number' ? n.lastSeen : undefined, failed: list(n.failed).includes('lqi') });
  for (const l of list(v.links)) {
    if (!isObj(l)) continue;
    // before 2.0 only the flat names were there; they are still sent beside the others
    const to = l.target?.ieeeAddr ?? l.targetIeeeAddr;
    g.reading(l.source?.ieeeAddr ?? l.sourceIeeeAddr, to, l.lqi ?? l.linkquality, RELATIONS[l.relationship as number]);
    const at = ieeeOf(to);
    if (at) for (const r of list(l.routes)) if (isObj(r) && (r.status === undefined || r.status === 0 || r.status === 'ACTIVE')) g.hop(at, r.destinationAddress, r.nextHopAddress);
  }
  return g.done('zigbee2mqtt', fileTime);
}

function fromZha(v: unknown[], now: number, fileTime?: number): MeshMap {
  const g = new Gather(now);
  for (const d of v) {
    if (!isObj(d)) continue;
    const entities = list(d.entities).map((e) => (isObj(e) ? e.entity_id : null)).filter(isEntity).slice(0, MESH_LIMITS.entities);
    const role = roleOf(d.device_type);
    // a second stick is listed as a coordinator too: only the one in use is this network's
    const ieee = g.node(d.ieee, d.user_given_name || d.name, role === 'coordinator' && d.active_coordinator === false ? 'router' : role,
      { nwk: d.nwk, seen: typeof d.last_seen === 'string' ? Date.parse(d.last_seen) : undefined, entities });
    if (!ieee) continue;
    for (const n of list(d.neighbors)) if (isObj(n)) g.reading(n.ieee, ieee, n.lqi, typeof n.relationship === 'string' && Object.hasOwn(ZHA_RELATIONS, n.relationship) ? ZHA_RELATIONS[n.relationship] : null);
    for (const r of list(d.routes)) if (isObj(r) && r.route_status === 'Active') g.hop(ieee, r.dest_nwk, r.next_hop);
  }
  return g.done('zha', fileTime);
}

/** The text of a file somebody saved. Throws MeshFileError, whatever is in it. `fileTime`: the file's own date (ms). */
export function readMeshFile(text: string, o: { now: number; fileTime?: number }): MeshMap {
  if (text.length > MESH_LIMITS.bytes) throw new MeshFileError('size', 'the file is too large to be a radio map');
  let v: unknown;
  try { v = JSON.parse(text.replace(/^\ufeff/, '')); } catch {
    throw /^\s*(digraph|@startuml|')/.test(text) ? new MeshFileError('picture', 'a drawing of the map (graphviz or plantuml), not its data: ask for the type raw') : new MeshFileError('json', 'not JSON');
  }
  if (isObj(v) && v.status === 'error') throw new MeshFileError('failed', 'Zigbee2MQTT answered with an error instead of a map');
  // the MQTT answer, its data, or the map alone; the websocket answer or its list alone
  const inner = isObj(v) && isObj(v.data) ? v.data : v, value = isObj(inner) && 'value' in inner ? inner.value : inner;
  if (typeof value === 'string' && /^\s*(digraph|@startuml|')/.test(value)) throw new MeshFileError('picture', 'a drawing of the map (graphviz or plantuml), not its data: ask for the type raw');
  if (isObj(value) && Array.isArray(value.nodes) && Array.isArray(value.links)) return fromZigbee2Mqtt(value, o.now, o.fileTime);
  const devices = Array.isArray(value) ? value : isObj(value) ? value.result : null;
  if (Array.isArray(devices) && devices.some((d) => isObj(d) && 'ieee' in d && 'neighbors' in d)) return fromZha(devices, o.now, o.fileTime);
  throw new MeshFileError('format', 'neither a raw Zigbee2MQTT network map nor an answer of zha/devices');
}

/** A kept map read back: checked as strictly as a new file, since anyone may have written it. Null when it is none. */
export function keptMesh(v: unknown): MeshMap | null {
  const time = (x: unknown) => typeof x === 'string' && x.length < 40 && Number.isFinite(Date.parse(x));
  if (!isObj(v) || v.version !== 1 || (v.source !== 'zigbee2mqtt' && v.source !== 'zha') || !time(v.taken) || !time(v.imported) || !['devices', 'file', 'import'].includes(v.taken_from)) return null;
  const g = new Gather(0);
  try {
    for (const n of list(v.nodes)) if (isObj(n)) g.node(n.ieee, n.name, roleOf(n.role), { failed: n.failed === true, entities: list(n.entities).filter(isEntity).slice(0, MESH_LIMITS.entities) });
    for (const r of list(v.readings)) if (isObj(r)) g.reading(r.from, r.to, r.lqi, RELATIONS.includes(r.relation) ? r.relation : null);
    const m = g.done(v.source, undefined), next: Record<string, string> = {}, places: Record<string, string> = {};
    for (const [k, to] of Object.entries(isObj(v.next) ? v.next : {})) { const a = ieeeOf(k), b = ieeeOf(to); if (a && b && a !== b && g.nodes.has(a) && g.nodes.has(b)) next[a] = b; }
    for (const [k, id] of Object.entries(isObj(v.places) ? v.places : {})) { const a = ieeeOf(k); if (a && g.nodes.has(a) && typeof id === 'string' && id && id.length <= 300) places[a] = id; }
    const n = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) && x >= 0 ? x : 0), dropped = isObj(v.dropped) ? { nodes: n(v.dropped.nodes), links: n(v.dropped.links) } : null;
    return { version: 1, source: v.source, taken: new Date(v.taken).toISOString(), taken_from: v.taken_from, imported: new Date(v.imported).toISOString(), nodes: m.nodes, readings: m.readings,
      ...(Object.keys(next).length ? { next } : {}), ...(Object.keys(places).length ? { places } : {}), ...(dropped ? { dropped } : {}) };
  } catch { return null; }
}

// ---- what it says ------------------------------------------------------------------------------------------------------

export type MeshQuality = 'good' | 'fair' | 'poor';
/** Link quality has no unit and chip makers count it differently, so three steps are as much as it can carry. Poor is
 *  the line `troubleshoot` draws (WEAK_LQI). */
export const GOOD_LQI = 100;
export const qualityOf = (lqi: number): MeshQuality => (lqi <= WEAK_LQI ? 'poor' : lqi <= GOOD_LQI ? 'fair' : 'good');
/** What a hop costs when a way is worked out: Zigbee's own link costs run from 1 (best) to 7. */
const COST: Record<MeshQuality, number> = { good: 1, fair: 3, poor: 7 };

/** Two devices that hear each other. `lqi`: the weaker of what was reported; `at_a`: how well a heard b. */
export interface MeshLink { a: string; b: string; lqi: number; quality: MeshQuality; at_a?: number; at_b?: number }
export interface MeshWay {
  ieee: string;
  /** The device it talks through, and its link there; null: no way in is in the map (or it is the coordinator). */
  via: string | null;
  link: MeshLink | null;
  /** Links to the coordinator; 0 for itself, null without a way. */
  hops: number | null;
  /** From the device to the coordinator, both included. */
  path: string[];
  /** The poorest link on the way. */
  weakest: number | null;
  /** 'own': its own link in is poor; 'further': its own is not, a later one is. */
  weak?: 'own' | 'further';
  /** The way is the one the devices' route tables give, not worked out from the links. */
  told?: true;
}
/** A router whose loss leaves devices without a way that is in the map. */
export interface MeshCut {
  ieee: string;
  /** Routers with no other way: they are cut off. */
  routers: string[];
  /** Battery devices: they would have to find another router themselves. */
  devices: string[];
}
export interface MeshReport { coordinator: string | null; links: MeshLink[]; ways: MeshWay[]; cuts: MeshCut[] }

export function meshReport(map: MeshMap): MeshReport {
  const nodes = new Map(map.nodes.map((n) => [n.ieee, n])), pairs = new Map<string, MeshLink>();
  const key = (a: string, b: string) => (a < b ? a + b : b + a);
  const parents = new Map<string, Set<string>>(), asked = new Set(map.readings.map((r) => r.to));
  for (const r of map.readings) {
    const a = r.from < r.to ? r.from : r.to, b = r.from < r.to ? r.to : r.from, k = a + b;
    const l = pairs.get(k) ?? { a, b, lqi: 255, quality: 'good' as const };
    l[r.to === a ? 'at_a' : 'at_b'] = r.lqi;
    l.lqi = Math.min(l.at_a ?? 255, l.at_b ?? 255);
    l.quality = qualityOf(l.lqi);
    pairs.set(k, l);
    if (r.relation === 'child' || r.relation === 'parent') { const [kid, up] = r.relation === 'child' ? [r.from, r.to] : [r.to, r.from]; (parents.get(kid) ?? parents.set(kid, new Set()).get(kid)!).add(up); }
  }
  const links = [...pairs.values()];
  const relays = (ieee: string) => { const role = nodes.get(ieee)!.role; return role === 'coordinator' || role === 'router' || (role === 'unknown' && asked.has(ieee)); };
  /** For each relay, whom it can pass on for. A battery device hears many but talks to its parent only. */
  const near = new Map<string, { to: string; link: MeshLink }[]>(map.nodes.map((n) => [n.ieee, []]));
  for (const l of links) for (const [up, kid] of [[l.a, l.b], [l.b, l.a]] as const) {
    if (!relays(up)) continue;
    if (!relays(kid)) { const own = parents.get(kid); if (own && !own.has(up)) continue; }
    near.get(up)!.push({ to: kid, link: l });
  }
  const root = map.nodes.find((n) => n.role === 'coordinator')?.ieee ?? null;

  // the cheapest way from the coordinator out to everybody; equal ways: the one whose poorest link is better
  interface Best { cost: number; worst: number; via: string | null; link: MeshLink | null }
  const best = new Map<string, Best>(), open = new Set<string>();
  if (root) { best.set(root, { cost: 0, worst: 256, via: null, link: null }); open.add(root); }
  while (open.size) {
    let at = '';
    for (const x of open) if (!at || best.get(x)!.cost < best.get(at)!.cost) at = x;
    open.delete(at);
    if (!relays(at)) continue;
    const b = best.get(at)!;
    for (const { to, link } of near.get(at)!) {
      const cost = b.cost + COST[link.quality], worst = Math.min(b.worst, link.lqi), had = best.get(to);
      if (had && (had.cost < cost || (had.cost === cost && had.worst >= worst))) continue;
      if (to === root) continue;
      best.set(to, { cost, worst, via: at, link });
      if (!had || had.cost > cost) open.add(to);
    }
  }
  /** The next hops the devices told of, if they lead all the way over links that are in the map. */
  const told = (from: string): string[] | null => {
    const path = [from];
    for (let at = from; at !== root;) {
      const n = map.next?.[at] ?? (at === from && !relays(from) ? best.get(from)?.via : undefined);
      if (!n || path.includes(n) || !pairs.has(key(at, n)) || !relays(n)) return null;
      path.push(at = n);
    }
    return path;
  };
  const ways = map.nodes.map((n): MeshWay => {
    if (n.ieee === root) return { ieee: root, via: null, link: null, hops: 0, path: [root], weakest: null };
    const said = root && map.next ? told(n.ieee) : null;
    let path = said;
    if (!path && best.has(n.ieee)) { path = [n.ieee]; for (let at = best.get(n.ieee)!.via; at; at = best.get(at)!.via) path.push(at); }
    if (!path) return { ieee: n.ieee, via: null, link: null, hops: null, path: [], weakest: null };
    const way = path.slice(1).map((x, i) => pairs.get(key(path![i]!, x))!), own = way[0]!, weakest = Math.min(...way.map((l) => l.lqi));
    return { ieee: n.ieee, via: path[1]!, link: own, hops: way.length, path, weakest,
      ...(own.quality === 'poor' ? { weak: 'own' as const } : qualityOf(weakest) === 'poor' ? { weak: 'further' as const } : {}), ...(said ? { told: true as const } : {}) };
  });

  // who is left without a way when one router stops
  const reached = (without: string | null) => {
    const got = new Set<string>(), todo = root && root !== without ? [root] : [];
    if (root) got.add(root);
    while (todo.length) { const at = todo.pop()!; for (const { to } of near.get(at)!) if (to !== without && !got.has(to)) { got.add(to); if (relays(to)) todo.push(to); } }
    return got;
  };
  const whole = reached(null), cuts: MeshCut[] = [];
  for (const n of map.nodes) {
    if (n.ieee === root || !relays(n.ieee) || !whole.has(n.ieee)) continue;
    const rest = reached(n.ieee), lost = [...whole].filter((x) => x !== n.ieee && !rest.has(x));
    if (lost.length) cuts.push({ ieee: n.ieee, routers: lost.filter(relays), devices: lost.filter((x) => !relays(x)) });
  }
  cuts.sort((a, b) => b.routers.length + b.devices.length - a.routers.length - a.devices.length || (a.ieee < b.ieee ? -1 : 1));
  return { coordinator: root, links, ways, cuts };
}

// ---- where the devices are ---------------------------------------------------------------------------------------------

/** A thing of the house that has a place. `z`: metres in the model, as floors' levels are. */
export interface MeshPlace { id: string; name: string; floor: string; at: P2; z: number; entities: string[]; coordinator?: true }
export interface HousePlaces { things: MeshPlace[]; /** entities that only a room names: it says which room, not where in it */ rooms: Map<string, string> }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const point = (v: unknown): P2 | null => (Array.isArray(v) && num(v[0]) && num(v[1]) ? [v[0], v[1]] : null);

/** Everything in the house that a radio can be bound to: things, lamps, sensors, windows and doors, wall points. */
export function housePlaces(house: House, raw: any): HousePlaces {
  const model = modelFromHouse(house, raw ?? {}, 'mesh'), bound = new Map(model.nodes.map((n) => [n.id, n]));
  const entities = (id: string) => [...new Set((bound.get(id)?.entities ?? []).map((e) => e.entity))];
  const things: MeshPlace[] = [], rooms = new Map<string, string>();
  const add = (id: string, name: string, floor: string, at: P2 | null, z: number, own: string[], coordinator = false) => {
    if (at && (own.length || coordinator)) things.push({ id, name, floor, at, z, entities: own, ...(coordinator ? { coordinator: true as const } : {}) });
  };
  const isCoordinator = (it: any) => it.kind === 'coordinator' || (Array.isArray(it.radio) ? it.radio : [it.radio]).some((r: any) => r?.role === 'coordinator');
  const items = (all: readonly any[], floor: string, base: number, usual: number) => {
    for (const it of all) {
      const at = point(it.at) ?? (Array.isArray(it.rect) && it.rect.every(num) ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] as P2 : null);
      add(it.uid, it.name ?? it.uid, floor, at, base + (num(it.z) ? it.z : usual), entities(it.uid), isCoordinator(it));
    }
  };
  for (const f of house.floors) {
    items(f.devices, f.id, f.z, 0.8); items(f.furniture, f.id, f.z, 0.8); items(f.lamps, f.id, f.z, Math.max(1, f.height - 0.4));
    for (const [kind, all, z] of [['motion', f.motion, 2], ['leak', f.leaks, 0.05], ['power', f.power, 1]] as const)
      (all as any[]).forEach((m, i) => { const id = `${f.id}:${kind}:${i}`; add(id, bound.get(id)?.name ?? id, f.id, point(m.at), f.z + (num(m.z) ? m.z : z), entities(id)); });
    for (const p of f.electrical ?? []) add(p.id, p.name ?? p.id, f.id, [p.at[0], p.at[1]], f.z + p.at[2], isEntity(p.entity) ? [p.entity] : []);
    for (const r of f.rooms) for (const v of Object.values(r as object)) if (isEntity(v)) rooms.set(v, r.name || r.key);
    f.motion.forEach((m: any) => { if (isEntity(m.entity) && !point(m.at)) rooms.set(m.entity, f.rooms.find((r) => r.key === m.room)?.name || m.room); });
  }
  const ground = house.floors.find((f) => !f.building) ?? house.floors[0];
  items(house.site.outdoor ?? [], 'site', ground?.z ?? 0, 0.8);
  for (const n of model.nodes) if (n.kind === 'opening' && n.entities?.length) {
    const m = /^(.*)\.walls\[(\d+)\]\.openings\[(\d+)\]$/.exec(n.src ?? ''), floor = m && house.floors.find((f) => f.id === m[1]);
    const w = m && raw?.floors?.find((f: any) => f?.id === m[1])?.walls?.[Number(m[2])], o = w?.openings?.[Number(m![3])], a = point(w?.from), b = point(w?.to);
    if (!floor || !o || !a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, mid = Number(o.offset ?? 0) + Number(o.width ?? (o.type === 'door' ? 0.9 : 1.2)) / 2;
    if (Number.isFinite(mid)) add(n.id, n.name ?? n.id, floor.id, [a[0] + (b[0] - a[0]) * mid / len, a[1] + (b[1] - a[1]) * mid / len], floor.z + 1.5, entities(n.id));
  }
  return { things, rooms };
}

/** The part of a Home Assistant snapshot that says which entities a radio address has (src/ha/snapshot.ts). */
export interface MeshRegistry { entities?: readonly { entity_id: string; unique_id?: string | null; device_id?: string | null; platform?: string | null }[] }

/** The map with each device's entities, by its address. Home Assistant's entity registry carries the address in the
 *  unique ids both integrations make: Zigbee2MQTT "0x<ieee>_<what>_<topic>" (lib/extension/homeassistant.ts, platform
 *  mqtt), ZHA "<ieee>-<endpoint>..." (zha/zigbee/device.py). From there its device gives the device's other entities. */
export function withRegistry(map: MeshMap, ha: MeshRegistry | null | undefined): MeshMap {
  const all = Array.isArray(ha?.entities) ? ha.entities.filter((e) => isObj(e) && isEntity(e.entity_id)) : [];
  const known = new Set(map.nodes.map((n) => n.ieee)), device = new Map<string, string | null>(), own = new Map<string, Set<string>>();
  const put = (ieee: string, e: string) => (own.get(ieee) ?? own.set(ieee, new Set()).get(ieee)!).add(e);
  for (const e of all) {
    const id = typeof e.unique_id === 'string' ? e.unique_id : '';
    const m = e.platform === 'mqtt' ? /^(0x[0-9a-f]{16})_/i.exec(id) : e.platform === 'zha' ? /^((?:[0-9a-f]{2}:){7}[0-9a-f]{2})(?:-|$)/i.exec(id) : null;
    const ieee = ieeeOf(m?.[1]);
    if (!ieee || !known.has(ieee)) continue;
    put(ieee, e.entity_id);
    // a device that two addresses claim is no one's
    if (e.device_id) device.set(e.device_id, device.has(e.device_id) && device.get(e.device_id) !== ieee ? null : ieee);
  }
  for (const e of all) { const ieee = e.device_id ? device.get(e.device_id) : null; if (ieee) put(ieee, e.entity_id); }
  if (!own.size) return map;
  return { ...map, nodes: map.nodes.map((n) => (own.has(n.ieee) ? { ...n, entities: [...new Set([...n.entities ?? [], ...own.get(n.ieee)!])].sort().slice(0, MESH_LIMITS.entities) } : n)) };
}

export interface PlacedNode extends MeshPlace { by: 'entity' | 'hand' }
export interface Unplaced {
  ieee: string; name: string;
  /** unknown: Home Assistant's entities for its address are not known; unbound: they are, and nothing in the house has
   *  one; room: only a room names it; several: it is bound to things in different places. */
  why: 'unknown' | 'unbound' | 'room' | 'several';
  room?: string;
  /** Things it may be, for a person to choose from. Never used by itself. */
  offers: { id: string; name: string; because: 'name' | 'coordinator' | 'entity' }[];
}
export interface PlacedMesh { placed: Map<string, PlacedNode>; unplaced: Unplaced[] }

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Where each device of the map is: at the thing in the house that is bound to one of its own entities, or where a person
 *  said. A name that is the same, or being the only coordinator, is an offer and no more. */
export function placeMesh(map: MeshMap, where: HousePlaces): PlacedMesh {
  const placed = new Map<string, PlacedNode>(), unplaced: Unplaced[] = [], byId = new Map(where.things.map((x) => [x.id, x]));
  const byEntity = new Map<string, MeshPlace[]>();
  for (const x of where.things) for (const e of x.entities) (byEntity.get(e) ?? byEntity.set(e, []).get(e)!).push(x);
  const rest: { node: MeshNode; hits: MeshPlace[] }[] = [];
  for (const node of map.nodes) {
    const hand = map.places?.[node.ieee], own = hand ? byId.get(hand) : undefined;
    if (own) { placed.set(node.ieee, { ...own, by: 'hand' }); continue; }
    const hits = [...new Set((node.entities ?? []).flatMap((e) => byEntity.get(e) ?? []))], first = hits[0];
    if (first && hits.every((h) => h.floor === first.floor && Math.hypot(h.at[0] - first.at[0], h.at[1] - first.at[1]) < 0.3)) placed.set(node.ieee, { ...first, by: 'entity' });
    else rest.push({ node, hits });
  }
  const taken = new Set([...placed.values()].map((p) => p.id)), roots = where.things.filter((x) => x.coordinator);
  for (const { node, hits } of rest) {
    const offers: Unplaced['offers'] = hits.map((h) => ({ id: h.id, name: h.name, because: 'entity' as const }));
    if (!hits.length) {
      const name = plain(node.name), same = name && name !== plain(ieeeText(node.ieee)) ? where.things.filter((x) => !taken.has(x.id) && (plain(x.name) === name || x.entities.some((e) => plain(e.slice(e.indexOf('.') + 1)) === name))) : [];
      for (const x of same.slice(0, 5)) offers.push({ id: x.id, name: x.name, because: 'name' });
      if (node.role === 'coordinator') for (const x of roots) if (!taken.has(x.id) && !offers.some((o) => o.id === x.id)) offers.push({ id: x.id, name: x.name, because: 'coordinator' });
    }
    const room = (node.entities ?? []).map((e) => where.rooms.get(e)).find(Boolean);
    unplaced.push({ ieee: node.ieee, name: node.name, why: hits.length ? 'several' : room ? 'room' : node.entities?.length ? 'unbound' : 'unknown', ...(room && !hits.length ? { room } : {}), offers });
  }
  return { placed, unplaced };
}

/** Say (or with `id` null, take back) that a device is at a thing of the house. */
export function placeByHand(map: MeshMap, ieee: string, id: string | null): MeshMap {
  const places = { ...map.places };
  if (id === null) delete places[ieee]; else places[ieee] = id;
  const { places: _, ...rest } = map;
  return Object.keys(places).length ? { ...rest, places } : rest;
}

/** What a person said stays when a newer map comes in, for the devices that are still there. */
export function keepPlaces(map: MeshMap, before: MeshMap | null): MeshMap {
  const has = new Set(map.nodes.map((n) => n.ieee)), kept = Object.entries(before?.places ?? {}).filter(([k]) => has.has(k));
  return kept.length ? { ...map, places: { ...Object.fromEntries(kept), ...map.places } } : map;
}

/** Whole days, hours or minutes since the map was made. */
export function mapAge(map: MeshMap, now: number): { n: number; unit: 'day' | 'hour' | 'minute' } {
  const min = Math.max(0, Math.floor((now - Date.parse(map.taken)) / 60_000));
  return min < 60 ? { n: min, unit: 'minute' } : min < 48 * 60 ? { n: Math.floor(min / 60), unit: 'hour' } : { n: Math.floor(min / 1440), unit: 'day' };
}
/** A map older than this is said to be old: devices move, and sleep and wake up elsewhere. */
export const OLD_MAP_DAYS = 30;
