// Home Assistant placement guide (#367): which HA devices are not yet in the house, one at a time, room by room.
// Pure: the raw house document and a K1 snapshot (src/ha/snapshot.ts) in, a queue out. No I/O, no DOM; the editor,
// the CLI (`home-studio place-guide`) and the MCP tool share it. The skip list is kept by the caller
// (src/io/placement-state.ts); placing goes through ordinary edit commands (src/core/ops/place-guide.ts).
//
// A queue entry is an HA *device* (its entities grouped), or a loose entity with no device. Non-physical things are
// left out: disabled, hidden, config/diagnostic entities, helpers and integration services (automation, input_*,
// template, sun, weather, backup, `entry_type: service` devices ...). A device counts as placed as soon as the house
// binds any one of its entities.
import { isOwnEntity } from './own-entities.ts';
import type { HaSnapshotV1, SnapDevice, SnapEntity } from '../ha/snapshot.ts';
import { usedEntities } from '../ha/match.ts';
import { nameSimilarity, norm } from './commission.ts';

/** What a queued device becomes in the house. */
export type GuideKind = 'lamp' | 'screen' | 'speaker' | 'camera' | 'heat' | 'running' | 'mower' | 'water' | 'lift' | 'meter'
  | 'motion' | 'leak' | 'power' | 'contact' | 'room-climate';

export interface GuideSuggestion {
  floor: string; room: string; roomName: string;
  /** area: the room has this HA area; area-name: the room is named like the area; name: the device is named like the room. */
  by: 'area' | 'area-name' | 'name';
}

export interface GuideEntry {
  /** The HA device id, or `entity:<entity_id>` for an entity without a device. */
  id: string;
  name: string;
  manufacturer: string | null; model: string | null;
  area: { id: string; name: string } | null;
  suggest: GuideSuggestion | null;
  kind: GuideKind;
  /** Plain words for the kind: "lamp", "motion sensor", ... */
  label: string;
  /** The entity the placed thing is bound to. */
  entity: string;
  /** room-climate: its humidity entity (the same as `entity` when it reads no temperature). */
  humidity?: string;
  /** The bound entity's device class and, when it differs from the device's name, its own name: what it looks
   *  like is suggested from them (core/device-looks.ts). */
  deviceClass?: string;
  entityName?: string;
  /** Every physical entity of the device (the bound one first). */
  entities: string[];
  /** All of them unavailable right now. */
  unavailable: boolean;
}

export interface PlacedEntry { id: string; name: string; entity: string; where: string }

export interface Guide {
  /** Not placed and not skipped, room by room (in house order), then by name. With `only`: just those. */
  queue: GuideEntry[];
  skipped: GuideEntry[];
  placed: PlacedEntry[];
  /** placed + queue + skipped (before `only`): "12 of 40 placed". */
  total: number;
  warnings: string[];
}

export interface GuideOptions {
  /** Entry ids the owner skipped (kept per project, src/io/placement-state.ts). */
  skipped?: Iterable<string>;
  /** Only these entry ids, in queue order (the owner picked them from the list). */
  only?: Iterable<string>;
}

const NOISE_DOMAINS = new Set(['automation', 'script', 'scene', 'update', 'person', 'zone', 'sun', 'weather', 'tts', 'stt', 'conversation', 'event',
  'tag', 'todo', 'calendar', 'counter', 'timer', 'schedule', 'group', 'device_tracker', 'number', 'select', 'button', 'text', 'image', 'notify',
  'date', 'time', 'datetime', 'wake_word', 'assist_satellite', 'ai_task', 'remote']);
const HELPER_PLATFORMS = new Set(['template', 'group', 'utility_meter', 'derivative', 'integration', 'min_max', 'statistics', 'threshold', 'trend',
  'filter', 'history_stats', 'sun', 'met', 'hassio', 'backup', 'version', 'uptime', 'systemmonitor', 'mobile_app', 'shopping_list', 'local_calendar',
  'time_date', 'workday', 'speedtestdotnet', 'forecast_solar', 'cert_expiry', 'home_studio', 'season', 'moon', 'radio_browser', 'google_translate']);
/** Domains of things that stand somewhere. A device without one of them is not queued. */
const PHYSICAL = new Set(['light', 'switch', 'fan', 'cover', 'climate', 'water_heater', 'humidifier', 'media_player', 'camera', 'lock', 'vacuum',
  'lawn_mower', 'valve', 'siren', 'alarm_control_panel', 'binary_sensor', 'sensor']);

const LABELS: Record<GuideKind, string> = {
  lamp: 'lamp', screen: 'screen', speaker: 'speaker', camera: 'camera', heat: 'heater', running: 'appliance', mower: 'mower', water: 'water tap',
  lift: 'garage door', meter: 'device', motion: 'motion sensor', leak: 'leak sensor', power: 'power sensor', contact: 'door contact',
  'room-climate': 'room temperature sensor',
};

/** An entity that is a physical thing's, not a helper's or the integration's own. */
export function physicalEntity(e: SnapEntity): boolean {
  if (e.disabled || e.hidden || e.entity_category) return false;
  if (NOISE_DOMAINS.has(e.domain) || e.domain.startsWith('input_')) return false;
  if (e.platform && HELPER_PLATFORMS.has(e.platform)) return false;
  if (isOwnEntity(e)) return false;
  return true;
}

const dc = (e: SnapEntity) => e.device_class ?? '';
/** The kind a device is placed as, and its main entity, from the entities it has (the most telling first). */
function classify(es: SnapEntity[]): { kind: GuideKind; entity: SnapEntity; humidity?: SnapEntity } | null {
  const of = (f: (e: SnapEntity) => boolean) => es.find(f);
  const by = (domain: string, classes?: string[]) => of((e) => e.domain === domain && (!classes || classes.includes(dc(e))));
  let e: SnapEntity | undefined;
  if ((e = by('camera'))) return { kind: 'camera', entity: e };
  if ((e = by('media_player'))) return { kind: dc(e) === 'tv' || /\b(tv|television|teve)\b/i.test(e.name) ? 'screen' : 'speaker', entity: e };
  if ((e = by('light'))) return { kind: 'lamp', entity: e };
  if ((e = by('climate') ?? by('water_heater'))) return { kind: 'heat', entity: e };
  if ((e = by('lawn_mower'))) return { kind: 'mower', entity: e };
  if ((e = by('cover', ['garage']) ?? by('binary_sensor', ['garage_door']))) return { kind: 'lift', entity: e };
  if ((e = by('binary_sensor', ['motion', 'occupancy', 'presence']))) return { kind: 'motion', entity: e };
  if ((e = by('binary_sensor', ['moisture']))) return { kind: 'leak', entity: e };
  if ((e = by('binary_sensor', ['door', 'window', 'opening']))) return { kind: 'contact', entity: e };
  if ((e = by('valve'))) return { kind: 'water', entity: e };
  if ((e = by('switch') ?? by('fan') ?? by('vacuum') ?? by('humidifier'))) return { kind: 'running', entity: e };
  if ((e = by('sensor', ['power']) ?? by('sensor', ['energy']))) return { kind: 'power', entity: e };
  const t = by('sensor', ['temperature']), h = by('sensor', ['humidity']);
  if (t || h) return { kind: 'room-climate', entity: (t ?? h)!, ...(h ? { humidity: h } : {}) };
  // the rest (locks, covers, sirens, plain sensors with a class): a device to tap for details
  if ((e = of((x) => x.domain !== 'sensor' || !!x.device_class))) return { kind: 'meter', entity: e };
  return null;   // only class-less sensors: an integration's numbers (prices, forecasts), no thing in the house
}

interface RoomRef { floor: string; key: string; name: string; area: string | null; order: number }
function roomsOf(raw: any): RoomRef[] {
  const out: RoomRef[] = [];
  for (const f of raw?.floors ?? []) for (const r of f?.rooms ?? []) {
    if (!r || typeof r.key !== 'string' && typeof r.key !== 'number') continue;
    out.push({ floor: String(f.id), key: String(r.key), name: String(r.name ?? r.key), area: typeof r.area === 'string' && r.area ? r.area : null, order: out.length });
  }
  return out;
}

function suggestRoom(rooms: RoomRef[], area: { id: string; name: string; aliases: string[] } | null, name: string): (GuideSuggestion & { order: number }) | null {
  const pick = (r: RoomRef, by: GuideSuggestion['by']) => ({ floor: r.floor, room: r.key, roomName: r.name, by, order: r.order });
  if (area) {
    const own = rooms.find((r) => r.area === area.id);
    if (own) return pick(own, 'area');
    const names = [area.name, area.id.replace(/_/g, ' '), ...area.aliases].map(norm);
    const named = rooms.find((r) => !r.area && (names.includes(norm(r.name)) || names.includes(norm(r.key.replace(/_/g, ' ')))));
    if (named) return pick(named, 'area-name');
    let best: RoomRef | null = null, score = 0.6;
    for (const r of rooms) { const s = Math.max(nameSimilarity(r.name, area.name), nameSimilarity(r.key.replace(/_/g, ' '), area.name)); if (s >= score) { best = r; score = s; } }
    if (best) return pick(best, 'area-name');
  }
  // no area (or none of the house's rooms is like it): a device named after a room, "Kitchen spots"
  let best: RoomRef | null = null, score = 0.8;
  for (const r of rooms) { const s = nameSimilarity(name, r.name); if (s >= score) { best = r; score = s; } }
  return best ? pick(best, 'name') : null;
}

/** The guide: what is placed, what is left (the queue) and what was skipped. */
export function buildGuide(raw: any, snap: HaSnapshotV1, opts: GuideOptions = {}): Guide {
  const warnings: string[] = [];
  if (snap.stale) warnings.push(`the snapshot is stale (${snap.connection?.status}): devices are as last known`);
  const cap = snap.capabilities?.devices?.status;
  if (cap && cap !== 'available') warnings.push(`the snapshot has no device registry (${snap.capabilities.devices.reason ?? cap}): each entity is listed on its own`);

  const used = usedEntities(raw);
  const rooms = roomsOf(raw);
  const areas = new Map((snap.areas ?? []).map((a) => [a.area_id, a]));
  const devices = new Map<string, SnapDevice>((snap.devices ?? []).map((d) => [d.id, d]));
  const stateOf = new Map((snap.states ?? []).map((s) => [s.entity_id, String(s.state)]));

  // group the physical entities by device; an entity without one (or with an unknown one) stands alone
  const groups = new Map<string, SnapEntity[]>();
  for (const e of snap.entities ?? []) {
    if (!physicalEntity(e)) continue;
    const d = e.device_id ? devices.get(e.device_id) : undefined;
    if (d && (d.disabled || d.entry_type === 'service')) continue;
    const key = d ? d.id : `entity:${e.entity_id}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }

  const skipped = new Set(opts.skipped ?? []);
  const placed: PlacedEntry[] = [], open: (GuideEntry & { order: number })[] = [];
  for (const [id, all] of groups) {
    const es = all.filter((e) => PHYSICAL.has(e.domain));
    if (!es.length) continue;
    const d = id.startsWith('entity:') ? undefined : devices.get(id);
    const name = d?.name ?? es[0].name;
    const bound = all.find((e) => used.has(e.entity_id));
    if (bound) {
      const p = used.get(bound.entity_id)![0];
      placed.push({ id, name, entity: bound.entity_id, where: p.map((k, i) => (typeof k === 'number' ? `[${k}]` : i ? `.${k}` : k)).join('') });
      continue;
    }
    const c = classify(es);
    if (!c) continue;
    const areaId = d?.area_id ?? c.entity.area_id ?? es.find((e) => e.area_id)?.area_id ?? null;
    const a = areaId ? areas.get(areaId) : undefined;
    const area = areaId ? { id: areaId, name: a?.name ?? areaId } : null;
    const s = suggestRoom(rooms, area && { ...area, aliases: a?.aliases ?? [] }, name);
    const ordered = [...new Set([c.entity, ...(c.humidity ? [c.humidity] : [])]), ...es.filter((e) => e !== c.entity && e !== c.humidity).sort((x, y) => (x.entity_id < y.entity_id ? -1 : 1))];
    const { order = Infinity, ...suggest } = s ?? {};
    open.push({
      id, name, manufacturer: d?.manufacturer ?? null, model: d?.model ?? null, area, suggest: s ? suggest as GuideSuggestion : null,
      kind: c.kind, label: LABELS[c.kind], entity: c.entity.entity_id, ...(c.humidity ? { humidity: c.humidity.entity_id } : {}),
      entities: ordered.map((e) => e.entity_id),
      ...(c.entity.device_class ? { deviceClass: c.entity.device_class } : {}),
      ...(c.entity.name && c.entity.name !== name ? { entityName: c.entity.name } : {}),
      unavailable: es.every((e) => !e.has_state || stateOf.get(e.entity_id) === 'unavailable'),
      order,
    });
  }
  open.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name) || (x.id < y.id ? -1 : 1));
  const strip = ({ order: _o, ...e }: GuideEntry & { order: number }): GuideEntry => e;
  const total = placed.length + open.length;
  let queue = open.filter((e) => !skipped.has(e.id)).map(strip);
  if (opts.only) {
    const only = new Set(opts.only);
    const known = new Set(open.map((e) => e.id));
    for (const id of only) if (!known.has(id)) warnings.push(`${id} is not waiting to be placed (unknown, placed already, or not a physical device)`);
    queue = open.filter((e) => only.has(e.id)).map(strip);   // a picked device is placed even when skipped before
  }
  placed.sort((x, y) => x.name.localeCompare(y.name));
  return { queue, skipped: open.filter((e) => skipped.has(e.id)).map(strip), placed, total, warnings };
}

/** "12 of 40 placed". */
export const guideProgress = (g: Guide) => `${g.placed.length} of ${g.total} placed`;

/** One entry by id among the queue and the skipped ones. */
export const guideEntry = (g: Guide, id: string): GuideEntry | undefined => g.queue.find((e) => e.id === id) ?? g.skipped.find((e) => e.id === id);
