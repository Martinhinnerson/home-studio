// H8 · Spatial HA troubleshooting (#267), first slice. Pure: a house and an HA snapshot go in, the problem devices
// come out with WHERE they are, what was OBSERVED (facts straight from the snapshot) and the LIKELY CAUSES (a
// judgement, each with its evidence and a confidence word). A common outage (one integration, one hub) is one
// incident, not N separate problems. Nothing here reads files, the network or the clock (`now` is an input).
import type { House, P2 } from './spec.ts';
import { modelFromHouse } from './home-graph-model.ts';
import { ago, analyse, LOW_BATTERY, meshParents, WEAK_LQI, WEAK_RSSI, type Cause, type Incident, type Observation, type TDevice, type TEntity, type TroubleInput, type TroubleOptions } from './troubleshoot-causes.ts';

export * from './troubleshoot-causes.ts';

const s = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/** Reads K1's versioned snapshot (home-studio/ha-snapshot) or the flat fixture format (devices/entities with inline state). */
export function troubleInput(snap: any, now?: number): TroubleInput {
  const stateOf = new Map<string, any>((snap?.states ?? []).map((x: any) => [String(x.entity_id), x]));
  const devices: TDevice[] = (snap?.devices ?? []).map((d: any) => ({
    id: String(d.id), name: String(d.name_by_user ?? d.name ?? d.id), area_id: s(d.area_id), integration: s(d.integration),
    config_entry: s(d.config_entry_id ?? d.config_entry), via_device_id: s(d.via_device_id ?? d.via_device), disabled: !!(d.disabled ?? d.disabled_by),
  }));
  const devInt = new Map(devices.map((d) => [d.id, d]));
  const entities: TEntity[] = (snap?.entities ?? []).map((e: any) => {
    const st = stateOf.get(String(e.entity_id)) ?? {}, dev = e.device_id ? devInt.get(String(e.device_id)) : undefined;
    const attrs = { ...(e.attributes ?? {}), ...(st.attributes ?? {}) };
    const id = String(e.entity_id);
    return {
      entity_id: id, name: String(attrs.friendly_name ?? e.name ?? id), domain: id.slice(0, id.indexOf('.')), device_id: s(e.device_id),
      integration: s(e.platform ?? e.integration) ?? dev?.integration ?? null, config_entry: s(e.config_entry_id ?? e.config_entry) ?? dev?.config_entry ?? null,
      area_id: s(e.area_id) ?? dev?.area_id ?? null, device_class: s(e.device_class ?? attrs.device_class),
      state: String(st.state ?? e.state ?? (e.has_state === false ? 'unavailable' : '')),
      attributes: attrs, last_changed: s(st.last_changed ?? e.last_changed), last_updated: s(st.last_updated ?? e.last_updated), last_reported: s(st.last_reported ?? e.last_reported),
      disabled: !!(e.disabled ?? e.disabled_by),
    };
  });
  meshParents(devices, entities, snap?.devices ?? []);
  const t = Date.parse(String(snap?.updatedAt ?? snap?.fetchedAt ?? ''));
  return { now: now ?? (Number.isFinite(t) ? t : Date.now()), areas: (snap?.areas ?? []).map((a: any) => ({ area_id: String(a.area_id), name: String(a.name ?? a.area_id) })), devices, entities };
}

export interface Place { floor: string | null; floorName: string | null; room: string | null; roomName: string | null; position: P2 | null; source: 'house' | 'ha-area' | 'unknown'; area?: string }
export interface DeviceFinding { device: string; name: string; integration: string | null; place: Place; observations: Observation[]; causes: Cause[] }
export interface Group { scope: 'room' | 'floor'; id: string; name: string; problem: number; total: number; text: string }
export interface TroubleReport { version: 1; now: string; counts: { devices: number; problems: number; incidents: number }; incidents: Incident[]; devices: DeviceFinding[]; groups: Group[]; assumptions: string[] }

/** The house's entity bindings: where each bound entity is (floor, room, position). */
function bindings(house: House, raw: any) {
  const model = modelFromHouse(house, raw, 'troubleshoot'), byId = new Map(model.nodes.map((x) => [x.id, x]));
  const pos = new Map<string, P2>();
  for (const f of house.floors) {
    for (const it of [...f.furniture, ...f.devices, ...f.lamps]) if (Array.isArray(it.at)) pos.set(it.uid, [it.at[0], it.at[1]]);
    f.motion.forEach((m, i) => { if (Array.isArray(m.at)) pos.set(`${f.id}:motion:${i}`, [m.at[0], m.at[1]]); });
    f.leaks.forEach((m, i) => { if (Array.isArray(m.at)) pos.set(`${f.id}:leak:${i}`, [m.at[0], m.at[1]]); });
    f.power.forEach((m, i) => { if (Array.isArray(m.at)) pos.set(`${f.id}:power:${i}`, [m.at[0], m.at[1]]); });
  }
  const placeOf = new Map<string, Place>();
  for (const nd of model.nodes) for (const b of nd.entities ?? []) {
    if (placeOf.has(b.entity)) continue;
    let room: string | null = null, floor: string | null = null, p = nd.parent ? byId.get(nd.parent) : undefined;
    for (; p; p = p.parent ? byId.get(p.parent) : undefined) { if (p.kind === 'room') room = p.id; if (p.kind === 'floor') floor = p.id.replace(/^floor:/, ''); }
    const fl = floor ? house.floors.find((f) => f.id === floor) : undefined;
    placeOf.set(b.entity, { floor, floorName: fl?.name ?? floor, room: room ? room.split('/')[1] ?? room : null, roomName: room ? byId.get(room)?.name ?? null : null, position: pos.get(nd.id) ?? null, source: 'house' });
  }
  const roomsByArea = new Map<string, Place>();
  for (const nd of model.nodes) if (nd.kind === 'room' && nd.area && !roomsByArea.has(nd.area)) {
    const floor = (nd.parent ?? '').replace(/^floor:/, ''), fl = house.floors.find((f) => f.id === floor);
    roomsByArea.set(nd.area, { floor, floorName: fl?.name ?? floor, room: nd.id.split('/')[1] ?? nd.id, roomName: nd.name ?? null, position: null, source: 'house' });
  }
  return { placeOf, roomsByArea };
}

export function troubleshoot(house: House, raw: any, input: TroubleInput, o: TroubleOptions = {}): TroubleReport {
  const { now } = input;
  const { byDev, findings: found, incidents, outKeys, problemKeys, staleMs } = analyse(input, o);
  const { placeOf, roomsByArea } = bindings(house, raw);
  const areaName = new Map(input.areas.map((a) => [a.area_id, a.name]));
  const placeOfDevice = (key_: string, list: TEntity[]): Place => {
    for (const e of list) { const p = placeOf.get(e.entity_id); if (p) return p; }
    const area = list.map((e) => e.area_id).find(Boolean) ?? null;
    if (area && roomsByArea.has(area)) return { ...roomsByArea.get(area)!, source: 'ha-area', area: areaName.get(area) ?? area };
    if (area) return { floor: null, floorName: null, room: null, roomName: null, position: null, source: 'ha-area', area: areaName.get(area) ?? area };
    return { floor: null, floorName: null, room: null, roomName: null, position: null, source: 'unknown' };
  };
  const findings: DeviceFinding[] = found.map((f) => ({ device: f.device, name: f.name, integration: f.integration, place: placeOfDevice(f.device, byDev.get(f.device)!), observations: f.observations, causes: f.causes }));

  // grouping by room and floor: every device in the room (house bindings, HA area) against the problem ones
  const roomDevs = new Map<string, { name: string; floor: string | null; devs: Set<string> }>(), floorDevs = new Map<string, { name: string; devs: Set<string> }>();
  for (const [k, l] of byDev) {
    const p = placeOfDevice(k, l);
    if (p.floor) (floorDevs.get(p.floor) ?? floorDevs.set(p.floor, { name: p.floorName ?? p.floor, devs: new Set() }).get(p.floor)!).devs.add(k);
    if (p.floor && p.room) { const id = `${p.floor}/${p.room}`; (roomDevs.get(id) ?? roomDevs.set(id, { name: p.roomName ?? p.room, floor: p.floor, devs: new Set() }).get(id)!).devs.add(k); }
  }
  const gr: Group[] = [];
  for (const [id, r] of [...roomDevs].sort()) {
    const bad = [...r.devs].filter((k) => problemKeys.has(k)).length; if (!bad) continue;
    const un = [...r.devs].filter((k) => outKeys.has(k)).length;
    gr.push({ scope: 'room', id, name: r.name, problem: bad, total: r.devs.size, text: `${un === bad ? bad : `${bad} (${un} unavailable)`} of ${r.devs.size} devices in ${r.name} ${un === bad ? 'unavailable' : 'have problems'}` });
  }
  for (const [id, f] of [...floorDevs].sort()) {
    const bad = [...f.devs].filter((k) => problemKeys.has(k)).length; if (!bad) continue;
    gr.push({ scope: 'floor', id, name: f.name, problem: bad, total: f.devs.size, text: `${bad} of ${f.devs.size} devices on ${f.name} have problems` });
  }

  return {
    version: 1, now: new Date(now).toISOString(), counts: { devices: byDev.size, problems: findings.length, incidents: incidents.length },
    incidents, devices: findings, groups: gr,
    assumptions: [`stale = a sensor not heard from for over ${ago(staleMs / 1000)} (last_reported, else last_updated); a sensor that never changes can look stale`,
      'outage = at least 2 devices of one integration/config entry (60% or more) unavailable within 10 minutes of each other',
      `low battery = ${LOW_BATTERY}% or less; weak signal = rssi ${WEAK_RSSI} dBm or lower, linkquality ${WEAK_LQI} or lower`,
      'causes are judgements from the snapshot, not observations; observations are the facts listed under each device'],
  };
}

/** Plain text of a report: incidents, then the devices (observations apart from causes), then the room/floor groups. */
export function troubleText(r: TroubleReport): string {
  if (!r.devices.length) return `no problems found among ${r.counts.devices} device(s)`;
  const out: string[] = [`${r.counts.problems} problem device(s) of ${r.counts.devices}, ${r.counts.incidents} shared incident(s)`];
  for (const i of r.incidents) out.push('', `INCIDENT ${i.cause} [${i.confidence}]: ${i.summary}`, ...i.evidence.map((e) => `  - ${e}`));
  const where = (p: Place) => p.source === 'unknown' ? 'location unknown' : `${[p.floorName, p.roomName ?? (p.area ? `area ${p.area}` : null)].filter(Boolean).join(' / ')}${p.position ? ` at ${p.position.join(', ')}` : ''}${p.source === 'ha-area' ? ' (from the HA area, not bound in the house)' : ''}`;
  for (const d of r.devices) {
    out.push('', `${d.name}${d.integration ? ` (${d.integration})` : ''}: ${where(d.place)}`, '  observed:', ...d.observations.map((o) => `    ${o.text}`));
    out.push('  likely causes:', ...d.causes.map((c) => `    ${c.cause} [${c.confidence}]${c.incident ? ` (incident ${c.incident})` : ''}: ${c.evidence.join('; ')}`));
    if (!d.causes.length) out.push('    none known');
  }
  if (r.groups.length) out.push('', 'by place:', ...r.groups.map((g) => `  ${g.text}`));
  return out.join('\n');
}
