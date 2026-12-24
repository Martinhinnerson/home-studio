// O5 (#320): user-defined spatial aggregate sensors, `ha_sensors:` in the house file. Pure: house in, definitions →
// resolved inputs (entity ids + formula) → evaluate against a states map. Builds on the model-derived entities (K8, #285):
// a definition with `publish: true` ships in the derived file; the consumer evaluates it live from `inputs`.
// An input that is unbound or has no usable state is listed, never counted as 0; no usable input → unavailable.
import type { House } from './spec.ts';
import { HouseError } from './normalize.ts';
import { modelFromHouse } from './home-graph-model.ts';

export const SENSOR_KINDS = ['count', 'average', 'min', 'max', 'sum', 'over_time'] as const;
export type SensorKind = typeof SENSOR_KINDS[number];
export const ELEMENTS = ['window', 'door', 'lamp', 'device', 'furniture', 'motion', 'leak', 'power', 'outdoor', 'any'] as const;
export type Element = typeof ELEMENTS[number];

export interface SensorSelect {
  floor?: string[];    // floor ids
  room?: string[];     // `<floor>/<key>`, or a bare room key
  outside?: boolean;   // things on the site (garden), outside every floor
  element: Element;    // what kind of thing is read
  domain?: string[];   // only entities of these HA domains (sensor, light, binary_sensor ...)
  role?: string;       // only bindings with this role (default: the item's main entity)
}
export interface SensorDef {
  id: string;
  name: string;
  kind: SensorKind;
  select: SensorSelect;
  filter?: 'occupied'; // keep only things in rooms whose bound motion/presence entity is on
  when?: string[];     // states that count as "active" (count, over_time); default on/open/opening
  minutes?: number;    // over_time: active at least this long
  any?: boolean;       // over_time: the result is on/off (any input over the limit) instead of a count
  unit?: string | null;
  device_class?: string | null;
  publish?: boolean;
}

const DEFAULT_WHEN = ['on', 'open', 'opening'];
const BAD = new Set(['unavailable', 'unknown', 'none', '']);
const arr = (v: unknown): string[] | undefined => (v === undefined || v === null ? undefined : (Array.isArray(v) ? v : [v]).map((x) => String(x)));

/** Read and check `ha_sensors:` (default: none). */
export function haSensorsOf(v: unknown): SensorDef[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new HouseError('ha_sensors must be a list of sensor definitions');
  const seen = new Set<string>(), out: SensorDef[] = [];
  v.forEach((raw, i) => {
    const w = `ha_sensors[${i}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HouseError(`${w} must be a mapping`);
    const d = raw as Record<string, any>;
    if (typeof d.id !== 'string' || !/^[a-z0-9_]+$/.test(d.id)) throw new HouseError(`${w}.id must be lowercase letters, digits and _`);
    if (seen.has(d.id)) throw new HouseError(`${w}: duplicate id ${d.id}`);
    seen.add(d.id);
    if (!SENSOR_KINDS.includes(d.kind)) throw new HouseError(`${w}.kind must be one of ${SENSOR_KINDS.join(', ')}`);
    const s = d.select;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new HouseError(`${w}.select must be a mapping (floor, room, outside, element)`);
    if (!ELEMENTS.includes(s.element)) throw new HouseError(`${w}.select.element must be one of ${ELEMENTS.join(', ')}`);
    for (const k of Object.keys(s)) if (!['floor', 'room', 'outside', 'element', 'domain', 'role'].includes(k)) throw new HouseError(`${w}.select: unknown key ${k}`);
    if (d.filter !== undefined && d.filter !== 'occupied') throw new HouseError(`${w}.filter must be "occupied"`);
    if (d.kind === 'over_time' && !(typeof d.minutes === 'number' && d.minutes > 0)) throw new HouseError(`${w}.minutes must be a positive number for over_time`);
    const select: SensorSelect = { element: s.element, ...(arr(s.floor) ? { floor: arr(s.floor) } : {}), ...(arr(s.room) ? { room: arr(s.room) } : {}),
      ...(s.outside === true ? { outside: true } : {}), ...(arr(s.domain) ? { domain: arr(s.domain) } : {}), ...(s.role ? { role: String(s.role) } : {}) };
    out.push({ id: d.id, name: typeof d.name === 'string' && d.name ? d.name : d.id, kind: d.kind, select,
      ...(d.filter ? { filter: 'occupied' as const } : {}), ...(arr(d.when) ? { when: arr(d.when) } : {}),
      ...(d.kind === 'over_time' ? { minutes: d.minutes, ...(d.any === true ? { any: true } : {}) } : {}),
      unit: d.unit ?? (d.kind === 'count' || d.kind === 'over_time' && !d.any ? 'items' : null), device_class: d.device_class ?? null, ...(d.publish === true ? { publish: true } : {}) });
  });
  return out.length ? out : undefined;
}

export interface SensorInput { entity: string; node: string; floor: string | null; room: string | null }
export interface ResolvedSensor {
  def: SensorDef;
  inputs: SensorInput[];            // the entities aggregated (unique per entity)
  unbound: string[];                // matching things with no entity bound: listed, never counted
  filterInputs: { room: string; entity: string }[];   // occupancy entities per room (filter only)
  unboundRooms: string[];           // rooms the filter needs but that have no motion/presence entity
  formula: string;
}
export interface SensorValue {
  id: string; state: number | 'on' | 'off' | null; available: boolean; reason?: string;
  used: string[]; missing: string[]; unbound: string[]; unit: string | null; device_class: string | null;
}
export type StateInfo = { state: string; last_changed?: string };
export type StateMap = Map<string, StateInfo>;

export function statesOf(snapshot: { states: { entity_id: string; state: string; last_changed?: string }[] } | null | undefined): StateMap {
  return new Map((snapshot?.states ?? []).map((s) => [s.entity_id, { state: s.state, last_changed: s.last_changed }]));
}

/** Which things a definition reads (pure: no states). */
export function resolveSensor(house: House, raw: any, def: SensorDef): ResolvedSensor {
  const model = modelFromHouse(house, raw, 'sensors');
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const floorOf = (n: any): string | null => { const p = n.parent ? byId.get(n.parent) : undefined; return !p ? null : p.kind === 'room' ? p.parent!.slice(6) : p.kind === 'floor' ? p.id.slice(6) : null; };
  const roomOf = (n: any): string | null => { const p = n.parent ? byId.get(n.parent) : undefined; return p?.kind === 'room' ? p.id : null; };
  const s = def.select, inputs = new Map<string, SensorInput>(), unbound: string[] = [];
  const roomOk = (room: string | null) => !s.room || (!!room && s.room.some((r) => r === room || room.endsWith('/' + r)));
  const spatial = !!(s.floor || s.room || s.outside);
  const wanted = (n: any): boolean => {
    if (s.element !== 'any') {
      if (s.element === 'window' || s.element === 'door') { if (n.kind !== 'opening' || n.type !== s.element) return false; }
      else if (n.kind !== 'item' || n.type !== s.element) return false;
    } else if (n.kind !== 'opening' && n.kind !== 'item') return false;
    return true;
  };
  const where = (n: any) => {
    const floor = floorOf(n), room = roomOf(n), outside = n.kind === 'item' && !n.parent;
    if (!spatial) return true;
    if (outside) return !!s.outside;
    return !!(s.floor || s.room) && (!s.floor || (!!floor && s.floor.includes(floor))) && (!s.room || roomOk(room));
  };
  // an occupancy filter keeps things inside rooms with a motion/presence binding
  const occ = new Map<string, string[]>();
  const unboundRooms: string[] = [];
  if (def.filter === 'occupied') {
    for (const n of model.nodes) {
      if (n.kind !== 'item' || n.type !== 'motion' || !n.parent) continue;
      for (const e of n.entities ?? []) occ.set(n.parent, [...(occ.get(n.parent) ?? []), e.entity]);
    }
    for (const n of model.nodes) for (const e of n.entities ?? []) if (e.role === 'presence' && n.parent?.includes('/')) occ.set(n.parent, [...(occ.get(n.parent) ?? []), e.entity]);
  }
  const rooms = new Set<string>();
  for (const n of model.nodes) {
    if (!wanted(n) || !where(n)) continue;
    const room = roomOf(n);
    if (def.filter === 'occupied') { if (!room) continue; rooms.add(room); }
    const ents = (n.entities ?? []).filter((e) => (s.role ? e.role === s.role : !e.role) && (!s.domain || s.domain.includes(e.entity.split('.')[0])));
    if (!ents.length) { unbound.push(n.id); continue; }
    for (const e of ents) if (!inputs.has(e.entity)) inputs.set(e.entity, { entity: e.entity, node: n.id, floor: floorOf(n), room });
  }
  const filterInputs: { room: string; entity: string }[] = [];
  for (const r of [...rooms].sort()) { const l = occ.get(r); if (!l?.length) unboundRooms.push(r); else for (const e of new Set(l)) filterInputs.push({ room: r, entity: e }); }
  const list = [...inputs.values()].sort((a, b) => (a.entity < b.entity ? -1 : 1));
  const when = (def.when ?? DEFAULT_WHEN).join('|');
  const formula = def.kind === 'count' ? `count(state in {${when}})` : def.kind === 'over_time' ? `${def.any ? 'any' : 'count'}(state in {${when}} for >= ${def.minutes} min)` : `${def.kind}(numeric states)`;
  return { def, inputs: list, unbound: unbound.sort(), filterInputs, unboundRooms, formula: def.filter ? `${formula} over occupied rooms` : formula };
}

/** The value of a resolved definition. `now` (ISO) is only needed for over_time. */
export function evaluateSensor(rs: ResolvedSensor, states: StateMap, now: string = new Date().toISOString()): SensorValue {
  const def = rs.def, unit = def.unit ?? null, dc = def.device_class ?? null;
  const out = (state: SensorValue['state'], available: boolean, used: string[], missing: string[], reason?: string): SensorValue =>
    ({ id: def.id, state: available ? state : null, available, ...(reason ? { reason } : {}), used, missing, unbound: rs.unbound, unit, device_class: dc });
  const usable = (e: string) => { const s = states.get(e); return s !== undefined && !BAD.has(s.state.toLowerCase()) ? s : null; };
  let list = rs.inputs;
  const missing: string[] = [];
  if (def.filter === 'occupied') {
    const occupied = new Set<string>(), unknownRooms = new Set<string>(), known = new Set<string>();
    for (const f of rs.filterInputs) {
      const s = usable(f.entity);
      if (!s) { missing.push(f.entity); continue; }
      known.add(f.room);
      if (s.state === 'on' || s.state === 'home' || s.state === 'detected') occupied.add(f.room);
    }
    for (const f of rs.filterInputs) if (!known.has(f.room)) unknownRooms.add(f.room);
    list = rs.inputs.filter((i) => i.room && occupied.has(i.room));
    for (const i of rs.inputs) if (i.room && unknownRooms.has(i.room)) missing.push(i.entity);
    if (!list.length && !missing.length && rs.filterInputs.length) {
      if (def.kind === 'count' || def.kind === 'sum') return out(0, true, [], [], 'no occupied rooms');
      if (def.kind === 'over_time') return out(def.any ? 'off' : 0, true, [], [], 'no occupied rooms');
      return out(null, false, [], [], 'no occupied rooms');
    }
  }
  if (!list.length && !missing.length) return out(null, false, [], [], rs.inputs.length || rs.filterInputs.length ? 'no input matches' : 'nothing selected is bound to an entity');
  const used: string[] = [], nums: number[] = [], active: string[] = [];
  const when = new Set((def.when ?? DEFAULT_WHEN).map((x) => x.toLowerCase()));
  for (const i of list) {
    const s = usable(i.entity);
    if (!s) { missing.push(i.entity); continue; }
    if (def.kind === 'count' || def.kind === 'over_time') {
      used.push(i.entity);
      if (!when.has(s.state.toLowerCase())) continue;
      if (def.kind === 'over_time') {
        const t = Date.parse(s.last_changed ?? '');
        if (!Number.isFinite(t)) { used.pop(); missing.push(i.entity); continue; }
        if (Date.parse(now) - t < def.minutes! * 60_000) continue;
      }
      active.push(i.entity);
    } else {
      const n = Number(s.state);
      if (!Number.isFinite(n)) { missing.push(i.entity); continue; }
      used.push(i.entity); nums.push(n);
    }
  }
  const miss = [...new Set(missing)].sort(), why = miss.length ? `${miss.length} input${miss.length === 1 ? '' : 's'} unavailable` : undefined;
  if (!used.length) return out(null, false, [], miss, 'all inputs unavailable');
  const r = (n: number) => Math.round(n * 1000) / 1000;
  switch (def.kind) {
    case 'count': return out(active.length, true, used, miss, why);
    case 'over_time': return out(def.any ? (active.length ? 'on' : 'off') : active.length, true, used, miss, why);
    case 'average': return out(r(nums.reduce((a, b) => a + b, 0) / nums.length), true, used, miss, why);
    case 'sum': return out(r(nums.reduce((a, b) => a + b, 0)), true, used, miss, why);
    case 'min': return out(Math.min(...nums), true, used, miss, why);
    case 'max': return out(Math.max(...nums), true, used, miss, why);
  }
}

export function resolveAll(house: House, raw: any): ResolvedSensor[] { return (house.ha_sensors ?? []).map((d) => resolveSensor(house, raw, d)); }
