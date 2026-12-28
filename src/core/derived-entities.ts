// K8 (#285): model-derived Home Assistant entities, Studio side. Pure: house + optional K1 snapshot + the deployed
// manifest in, entity descriptors and a versioned payload out. The calculation lives here; Publish ships the payload
// as derived-entities.json and ha-home-studio makes a sensor of each entry from the published version (its
// derived_entities.py; the bridge's derived_entities says which exist, docs/ha-connection.md). Opt-in: a house without
// `ha_entities:` exposes nothing; `except_rooms` leaves rooms out of the room sensors.
// unique_ids come from the house's durable keys (floor id, room key) and the quantity, never from names, so a rename or a
// moved wall keeps the entity; a removed room's id simply stops being listed.
import { floorTitle } from './outbuild.ts';
import type { House } from './spec.ts';
import { HouseError } from './normalize.ts';
import { modelFromHouse } from './home-graph-model.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomInside } from '../geom/room-inside.ts';
import { floorCeiling, roomVolume, type RoomVolume } from '../geom/room-volume.ts';
import { buildId } from '../export/twin.ts';
import type { HaSnapshotV1 } from '../ha/snapshot.ts';
import { resolveSensor, evaluateSensor, statesOf } from './spatial-sensors.ts';

export const DERIVED_SCHEMA = 'home-studio/derived-entities';
export const DERIVED_VERSION = 1;
export const DERIVED_FILE = 'derived-entities.json';

export const QUANTITIES = {
  room: ['area', 'volume', 'ceiling_height', 'open_windows'],
  floor: ['area', 'open_windows'],
  house: ['floor_area', 'open_windows', 'model_freshness'],
} as const;
export type Scope = keyof typeof QUANTITIES;
/** `sun:` (K10, #287) lists the windows and terraces that get a sun sensor: `windows`, `terraces` (every one), or an
 *  element: an opening reference (its id, or `floor.walls[i].openings[j]`) or a terrace's id or name. See sun-table.ts. */
export type HaEntitiesSpec = { [S in Scope]?: string[] } & { sun?: string[]; except_rooms?: string[] };

/** Read and check `ha_entities:` (default: none). Lists are de-duplicated and sorted so the result is stable. */
export function haEntitiesOf(v: unknown): HaEntitiesSpec | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw new HouseError('ha_entities must be a mapping of room/floor/house to a list of quantities');
  const out: HaEntitiesSpec = {};
  for (const [scope, list] of Object.entries(v as Record<string, unknown>)) {
    if (scope === 'except_rooms') {
      if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !x.trim())) throw new HouseError('ha_entities.except_rooms must be a list of rooms: <floor>/<room key>, a room key or a room name');
      const uniq = [...new Set((list as string[]).map((x) => x.trim()))].sort();
      if (uniq.length) out.except_rooms = uniq;
      continue;
    }
    if (scope === 'sun') {
      if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !x.trim())) throw new HouseError('ha_entities.sun must be a list of windows, terraces or element references');
      const uniq = [...new Set((list as string[]).map((x) => x.trim()))].sort();
      if (uniq.length) out.sun = uniq;
      continue;
    }
    if (!(scope in QUANTITIES)) throw new HouseError(`ha_entities.${scope}: unknown scope (room, floor, house, sun, except_rooms)`);
    const allowed = QUANTITIES[scope as Scope] as readonly string[];
    if (!Array.isArray(list)) throw new HouseError(`ha_entities.${scope} must be a list of: ${allowed.join(', ')}`);
    for (const q of list) if (typeof q !== 'string' || !allowed.includes(q)) throw new HouseError(`ha_entities.${scope}: unknown quantity ${JSON.stringify(q)} (${allowed.join(', ')})`);
    const uniq = [...new Set(list as string[])].sort();
    if (uniq.length) out[scope as Scope] = uniq;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Does an `except_rooms` entry name this room: `<floor>/<room key>`, a room key (on any floor) or its name (any case)? */
const names = (entry: string, floor: string, r: { key: string; name?: string }) =>
  entry === `${floor}/${r.key}` || entry === r.key || (!!r.name && entry.toLowerCase() === r.name.toLowerCase());

/** The rooms `ha_entities.except_rooms` leaves out (as `<floor>/<room key>`), and the entries that name no room. */
export function exceptRooms(house: House): { rooms: Set<string>; unmatched: string[] } {
  const list = house.ha_entities?.except_rooms ?? [], rooms = new Set<string>(), hit = new Set<string>();
  for (const f of house.floors) for (const r of f.rooms) for (const e of list) if (names(e, f.id, r)) { rooms.add(`${f.id}/${r.key}`); hit.add(e); }
  return { rooms, unmatched: list.filter((e) => !hit.has(e)) };
}

export interface Published { version: string; buildId: string; at: string }
export interface Availability { available: boolean; reason?: string }
export interface Provenance { revision: string; build_id: string; published_at: string | null; computed_at: string | null }
export interface DerivedEntity {
  unique_id: string;
  name: string;
  domain: 'sensor';
  device_class: string | null;
  unit_of_measurement: string | null;
  state_class: 'measurement' | null;
  state: number | string | null;
  availability: Availability;
  attributes: { provenance: Provenance; [k: string]: unknown };
}
export interface DerivedPayload { schema: typeof DERIVED_SCHEMA; version: typeof DERIVED_VERSION; revision: string; entities: DerivedEntity[] }

export interface DeriveOptions {
  /** A K1 snapshot (GET /api/ha/snapshot): the states of the bound contact entities. */
  snapshot?: HaSnapshotV1 | null;
  /** The deployed manifest (E7 `status().manifest`); null/undefined: unpublished. */
  published?: Published | null;
  now?: string;
  /** A snapshot older than this is stale and gives no open-window count (default 10 min). */
  maxSnapshotAgeMs?: number;
  /** Draft mode, for the publish draft: the revision is the build id, no clock, and live values (open windows, freshness)
   *  are left for the consumer: their state is null and `inputs` names the entities to read. */
  draft?: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100, r3 = (n: number) => Math.round(n * 1000) / 1000;
const OPEN = new Set(['on', 'open', 'opening']), CLOSED = new Set(['off', 'closed', 'closing']);

interface Win { entity: string; floor: string; room: string | null }

export function deriveEntities(house: House, raw: any, opts: DeriveOptions = {}): DerivedEntity[] {
  const spec: HaEntitiesSpec = house.ha_entities ?? {}, shipped = (house.ha_sensors ?? []).filter((d) => d.publish);
  if (!house.ha_entities && !shipped.length) return [];
  const draft = !!opts.draft, now = opts.now ?? new Date().toISOString(), cur = buildId(house);
  const pub = opts.published ?? null;
  const prov: Provenance = {
    revision: draft ? cur : pub?.version ?? 'unpublished', build_id: cur, published_at: draft ? null : pub?.at ?? null, computed_at: draft ? null : now,
  };
  const model = modelFromHouse(house, raw, 'derived');
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const wins: Win[] = [];
  for (const n of model.nodes) {
    if (n.kind !== 'opening' || n.type !== 'window' || !n.entities?.[0]) continue;
    const p = n.parent ? byId.get(n.parent) : undefined;
    const floor = p?.kind === 'room' ? p.parent!.slice(6) : p?.kind === 'floor' ? p.id.slice(6) : '';
    wins.push({ entity: n.entities[0].entity, floor, room: p?.kind === 'room' ? p.id : null });
  }
  const main = new Set(house.floors.filter((f) => !f.building).map((f) => f.id));
  const skip = exceptRooms(house).rooms;
  const out: DerivedEntity[] = [];
  const ok: Availability = { available: true };
  const mk = (uid: string, name: string, q: Omit<DerivedEntity, 'unique_id' | 'name' | 'domain' | 'attributes'>, attributes: Record<string, unknown> = {}) =>
    out.push({ unique_id: `home_studio:${uid}`, name, domain: 'sensor', ...q, attributes: { provenance: prov, ...attributes } });

  // open windows: only bound contact entities count, each entity once; any unreadable one makes the count unavailable
  const snap = opts.snapshot ?? null;
  const live = (list: Win[]) => {
    const inputs = [...new Set(list.map((w) => w.entity))].sort();
    const base = { inputs, bound_windows: inputs.length };
    if (!inputs.length) return { state: null, availability: { available: false, reason: 'no window here is bound to a contact entity' }, attrs: base };
    if (draft) return { state: null, availability: { available: false, reason: 'live value: read from the bound entities by the consumer' }, attrs: base };
    if (!snap) return { state: null, availability: { available: false, reason: 'no snapshot of the bound entities' }, attrs: base };
    const age = Date.parse(now) - Date.parse(snap.updatedAt ?? snap.fetchedAt);
    if (snap.stale || snap.connection?.status !== 'connected') return { state: null, availability: { available: false, reason: `snapshot is stale (connection ${snap.connection?.status ?? 'unknown'})` }, attrs: base };
    if (!(age <= (opts.maxSnapshotAgeMs ?? 600_000))) return { state: null, availability: { available: false, reason: 'snapshot is too old' }, attrs: base };
    const st = new Map(snap.states.map((s) => [s.entity_id, s.state]));
    let open = 0; const unknown: string[] = [];
    for (const e of inputs) { const s = st.get(e); if (s !== undefined && OPEN.has(s)) open++; else if (s === undefined || !CLOSED.has(s)) unknown.push(e); }
    if (unknown.length) return { state: null, availability: { available: false, reason: `${unknown.length} bound entit${unknown.length === 1 ? 'y has' : 'ies have'} no usable state` }, attrs: { ...base, unreadable: unknown } };
    return { state: open, availability: ok, attrs: base };
  };
  const windows = (uid: string, name: string, list: Win[], extra: Record<string, unknown>) => {
    const l = live(list);
    mk(uid, name, { device_class: null, unit_of_measurement: 'windows', state_class: 'measurement', state: l.state, availability: l.availability }, { ...extra, ...l.attrs });
  };

  let houseArea = 0;
  const areas = new Map<string, { area: number; bad: boolean; floors: string[] }>();      // per detached building (#604)
  for (const f of house.floors) {
    let floorArea = 0, geomFail = false;
    const rq = spec.room ?? [];
    const ceiling = rq.includes('volume') || rq.includes('ceiling_height') ? floorCeiling(f, house) : null;
    for (const r of f.rooms) {
      const id = `${f.id}/${r.key}`;
      let area: number | null = null;
      try { area = roomInside(f, r).area; } catch { geomFail = true; }
      if (area !== null) floorArea += area;
      if (skip.has(id)) continue;          // left out of the room sensors; still counted in the floor and the house
      const why: Availability = { available: false, reason: 'the room outline is invalid' };
      const where = { floor: f.id, room: r.key };
      // under a sloping ceiling (the floor's `ceiling:` or its roof) the volume follows the slope (geom/room-volume.ts)
      let air: RoomVolume | null = null;
      if (area !== null && ceiling && (rq.includes('volume') || rq.includes('ceiling_height'))) { try { air = roomVolume(f, r, house, ceiling); } catch { air = null; } }
      const slope = air?.sloped ? { ceiling: 'sloped', mean_ceiling_height: r3(air.meanHeight), min_ceiling_height: r3(air.minHeight) } : {};
      if (rq.includes('area')) mk(`room:${id}:area`, `${r.name} area`, { device_class: 'area', unit_of_measurement: 'm²', state_class: 'measurement', state: area === null ? null : r2(area), availability: area === null ? why : ok }, where);
      if (rq.includes('volume')) mk(`room:${id}:volume`, `${r.name} volume`, { device_class: 'volume', unit_of_measurement: 'm³', state_class: null, state: area === null ? null : r2(air ? air.volume : area * f.height), availability: area === null ? why : ok }, { ...where, ceiling_height: f.height, ...slope });
      if (rq.includes('ceiling_height')) mk(`room:${id}:ceiling_height`, `${r.name} ceiling height`, { device_class: 'distance', unit_of_measurement: 'm', state_class: 'measurement', state: r3(f.height), availability: ok }, { ...where, ...slope });
      if (rq.includes('open_windows')) windows(`room:${id}:open_windows`, `${r.name} open windows`, wins.filter((w) => w.room === id), where);
    }
    if (!f.building) houseArea += floorArea;
    else { const b = areas.get(f.building) ?? { area: 0, bad: false, floors: [] }; b.area += floorArea; b.bad ||= geomFail; b.floors.push(f.id); areas.set(f.building, b); }
    const q = spec.floor ?? [];
    const bad: Availability = { available: false, reason: 'a room outline is invalid' };
    if (q.includes('area')) mk(`floor:${f.id}:area`, `${floorTitle(f)} floor area`, { device_class: 'area', unit_of_measurement: 'm²', state_class: 'measurement', state: geomFail ? null : r2(floorArea), availability: geomFail ? bad : ok }, { floor: f.id, rooms: f.rooms.length });
    if (q.includes('open_windows')) windows(`floor:${f.id}:open_windows`, `${floorTitle(f)} open windows`, wins.filter((w) => w.floor === f.id), { floor: f.id });
  }
  const hq = spec.house ?? [];
  if (hq.includes('floor_area')) {
    const bad = house.floors.some((f) => !f.building && f.rooms.some((r) => { try { roomGeometry(r); return false; } catch { return true; } }));
    mk('house:floor_area', 'House floor area', { device_class: 'area', unit_of_measurement: 'm²', state_class: 'measurement', state: bad ? null : r2(houseArea), availability: bad ? { available: false, reason: 'a room outline is invalid' } : ok }, { floors: [...main] });
    for (const [name, b] of areas) mk(`building:${name}:floor_area`, `${name} floor area`, { device_class: 'area', unit_of_measurement: 'm²', state_class: 'measurement', state: b.bad ? null : r2(b.area), availability: b.bad ? { available: false, reason: 'a room outline is invalid' } : ok }, { building: name, floors: b.floors });
  }
  if (hq.includes('open_windows')) windows('house:open_windows', 'House open windows', wins.filter((w) => main.has(w.floor)), {});
  if (hq.includes('model_freshness')) {
    const have = !draft && pub;
    mk('house:model_freshness', 'Model published', { device_class: 'timestamp', unit_of_measurement: null, state_class: null, state: have ? pub.at : null,
      availability: have ? ok : { available: false, reason: draft ? 'known only once published' : 'the model is unpublished' } },
      { current_build_id: cur, ...(have ? { published_build_id: pub.buildId, in_sync: pub.buildId === cur } : {}) });
  }
  // O5 (#320): spatial sensors with `publish: true`; the draft carries the inputs for the consumer to evaluate
  const snapOk = !!snap && !snap.stale && snap.connection?.status === 'connected';
  for (const def of shipped) {
    const rs = resolveSensor(house, raw, def);
    const v = draft || !snapOk ? null : evaluateSensor(rs, statesOf(snap), now);
    const why = draft ? 'live value: read from the inputs by the consumer' : !snap ? 'no snapshot of the bound entities' : !snapOk ? 'snapshot is stale' : v!.reason ?? 'unavailable';
    const bin = def.kind === 'over_time' && def.any;
    mk(`sensor:${def.id}`, def.name, { device_class: def.device_class ?? null, unit_of_measurement: def.unit ?? null, state_class: def.kind === 'count' || def.kind === 'average' || def.kind === 'min' || def.kind === 'max' || def.kind === 'sum' ? 'measurement' : null,
      state: v?.available ? v.state : null, availability: v?.available ? ok : { available: false, reason: why } },
      { spatial: { kind: def.kind, formula: rs.formula, binary: bin, when: def.when ?? null, minutes: def.minutes ?? null, inputs: rs.inputs.map((i) => i.entity), input_rooms: Object.fromEntries(rs.inputs.map((i) => [i.entity, i.room])), filter: def.filter ?? null,
        filter_inputs: rs.filterInputs, unbound: rs.unbound, unbound_rooms: rs.unboundRooms }, ...(v ? { used: v.used, missing: v.missing } : {}) });
  }
  return out.sort((a, b) => (a.unique_id < b.unique_id ? -1 : a.unique_id > b.unique_id ? 1 : 0));
}

export function derivedPayload(house: House, raw: any, opts: DeriveOptions = {}): DerivedPayload {
  const entities = deriveEntities(house, raw, opts);
  return { schema: DERIVED_SCHEMA, version: DERIVED_VERSION, revision: entities[0]?.attributes.provenance.revision ?? (opts.draft ? buildId(house) : opts.published?.version ?? 'unpublished'), entities };
}
