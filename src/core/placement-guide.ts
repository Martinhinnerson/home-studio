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
import { segmentLights } from './strip-segments.ts';
import { nameSimilarity, norm } from './commission.ts';
import { panelsToPlace, sourceOf } from './energy-places.ts';

/** What a queued device becomes in the house. */
export type GuideKind = 'lamp' | 'screen' | 'speaker' | 'camera' | 'heat' | 'running' | 'mower' | 'water' | 'lift' | 'meter'
  | 'motion' | 'leak' | 'power' | 'contact' | 'room-climate' | 'panels';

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
  /** Which of its entities is which (#961): `soc`, `power`, `status` ..., for the looks that show them. */
  keys?: Record<string, string>;
  /** A look the entities speak for (core/device-looks.ts). */
  hint?: string;
  /** Sensors to show over it (`tags`): a temperature, a load. */
  tags?: { entity: string; label?: string }[];
  /** Home Assistant's Energy settings say this device is the home's battery, or what the solar panels are read from (#959). */
  energy?: 'battery' | 'inverter';
  /** A strip whose parts are lights of their own: those, from its first end (#966). `entity` is the whole strip's. */
  segments?: string[];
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
  'room-climate': 'room temperature sensor', panels: 'solar panels',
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
/** Lower case without diacritics, words apart. */
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ');
const textOf = (e: SnapEntity) => plain(`${e.name} ${e.entity_id.slice(e.domain.length + 1)}`);

/** A device's sensors by what they say, for the keys a look shows. */
function roles(es: SnapEntity[]): Record<string, SnapEntity> {
  const sensors = es.filter((e) => e.domain === 'sensor');
  const out: Record<string, SnapEntity | undefined> = {
    power: sensors.find((e) => dc(e) === 'power'),
    soc: sensors.find((e) => dc(e) === 'battery' && e.unit === '%'),
    status: sensors.find((e) => !e.unit && /\b(status|state|mode|lage)\b/.test(textOf(e))),
    progress: sensors.find((e) => e.unit === '%' && /\b(progress|forlopp|completion)\b/.test(textOf(e))),
    remaining: sensors.find((e) => dc(e) === 'duration' || /\b(remaining|time left|aterstaende|kvar)\b/.test(textOf(e))),
  };
  return Object.fromEntries(Object.entries(out).filter(([, e]) => e)) as Record<string, SnapEntity>;
}

/** A home battery, an inverter or an electricity meter: by the device's words, or a battery by having a capacity in kWh. */
function energyThing(name: string, es: SnapEntity[]): Classified | null {
  // a car or a robot has a battery and a capacity too: what drives, locks or heats is none of these
  if (es.some((e) => ['lock', 'climate', 'cover', 'vacuum', 'lawn_mower', 'media_player', 'camera', 'light'].includes(e.domain))) return null;
  const words = plain([name, ...es.map((e) => e.name)].join(' '));
  if (/\b(car|bil|bilen|vehicle)\b/.test(words)) return null;
  const r = roles(es);
  const energy = es.find((e) => e.domain === 'sensor' && ['power', 'energy', 'energy_storage'].includes(dc(e)));
  const capacity = es.find((e) => e.domain === 'sensor' && e.unit === 'kWh' && (dc(e) === 'energy_storage' || /capacit|kapacit/.test(textOf(e))));
  const made = (hint: string, main: SnapEntity) => ({ kind: 'meter' as const, entity: main, keys: r, hint });
  if (/\b\w*(inverter|vaxelriktar)\w*/.test(words)) return r.power || energy ? made('device:inverter', r.status ?? r.power ?? energy!) : null;
  if (r.soc && ((capacity && r.power) || (/\b(home ?batter\w*|powerwall|hembatteri\w*|batter(y|i|iet))\b/.test(words) && (r.power || capacity)))) return made('device:home-battery', r.soc);
  if (/\b(\w*elmatare\w*|electricity meter|smart meter|grid meter|p1 meter)\b/.test(words) && energy) return made('device:power-meter', r.power ?? energy);
  return null;
}

interface Classified { kind: GuideKind; entity: SnapEntity; humidity?: SnapEntity; keys?: Record<string, SnapEntity>; hint?: string; tags?: SnapEntity[] }

/** A 3D printer, a UPS, a NAS, a rack or a network switch (#971): by the device's words and what it reads. */
function labThing(name: string, es: SnapEntity[]): Classified | null {
  if (es.some((e) => ['media_player', 'light', 'climate', 'lock', 'vacuum', 'lawn_mower', 'cover'].includes(e.domain))) return null;
  const words = plain([name, ...es.map((e) => e.name)].join(' '));
  const r = roles(es), of = (domain: string) => es.find((e) => e.domain === domain);
  // a paper printer has ink levels, no progress
  if (/\b(3d ?(printer|skrivare)\w*|\w*printer|\w*skrivare|octoprint|bambu|prusa)\b/.test(words)) return r.progress ? { kind: 'running', entity: of('binary_sensor') ?? r.status ?? r.progress, keys: r, hint: 'device:3d-printer' } : null;
  const tags = [es.find((e) => e.domain === 'sensor' && dc(e) === 'temperature'), es.find((e) => e.domain === 'sensor' && e.unit === '%' && /\b(load|cpu|belastning)\b/.test(textOf(e)))].filter((e): e is SnapEntity => !!e);
  if (/\b(ups|avbrottsfri\w*)\b/.test(words) && r.soc) { const { power: _draw, ...keys } = r; return { kind: 'meter', entity: r.soc, keys, tags, hint: 'device:ups' }; }
  const hint = /\bnas\b/.test(words) ? 'device:nas' : /\b(network switch|natverksswitch|poe switch|ethernet switch)\b/.test(words) ? 'device:network-switch' : /\b(server|rack|serverrack|serverskap)\b/.test(words) ? 'device:server-rack' : null;
  const main = of('binary_sensor') ?? of('switch') ?? tags[0];
  return hint && main ? { kind: 'running', entity: main, tags, hint } : null;
}

/** The kind a device is placed as, and its main entity, from the entities it has (the most telling first). */
function classify(es: SnapEntity[], name: string): Classified | null {
  const thing = labThing(name, es) ?? energyThing(name, es);
  if (thing) return thing;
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
  if ((e = by('switch') ?? by('fan') ?? by('vacuum') ?? by('humidifier'))) return { kind: 'running', entity: e, keys: roles(es) };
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
    // what is named on a roof's panels or in the file's own `energy:` says what is read, not where the device stands
    const placeOf = (e: SnapEntity) => used.get(e.entity_id)?.find((p) => p[0] !== 'energy' && !p.includes('solar'));
    const bound = all.find(placeOf);
    if (bound) {
      const p = placeOf(bound)!;
      placed.push({ id, name, entity: bound.entity_id, where: p.map((k, i) => (typeof k === 'number' ? `[${k}]` : i ? `.${k}` : k)).join('') });
      continue;
    }
    // Home Assistant's Energy settings know best what is a battery or an inverter; its other sensors are found by their words
    const energy = sourceOf(snap.energy, es);
    const c: Classified | null = energy ? { ...energy, keys: { ...roles(es), ...(energy.energy === 'battery' && dc(energy.entity) === 'battery' ? { soc: energy.entity } : {}) }, hint: energy.energy === 'battery' ? 'device:home-battery' : 'device:inverter' } : classify(es, name);
    if (!c) continue;
    // a gradient strip's segments are hidden in Home Assistant until asked for, so all the device's lights are read
    const parts = c.kind === 'lamp' && d ? segmentLights((snap.entities ?? []).filter((e) => e.device_id === d.id && e.domain === 'light' && !e.disabled && !e.entity_category)) : null;
    const whole = parts?.main ? es.find((e) => e.entity_id === parts.main) : undefined;
    if (whole) c.entity = whole;
    const areaId = d?.area_id ?? c.entity.area_id ?? es.find((e) => e.area_id)?.area_id ?? null;
    const a = areaId ? areas.get(areaId) : undefined;
    const area = areaId ? { id: areaId, name: a?.name ?? areaId } : null;
    const s = suggestRoom(rooms, area && { ...area, aliases: a?.aliases ?? [] }, name);
    const ordered = [...new Set([c.entity, ...(c.humidity ? [c.humidity] : [])]), ...es.filter((e) => e !== c.entity && e !== c.humidity).sort((x, y) => (x.entity_id < y.entity_id ? -1 : 1))];
    const { order = Infinity, ...suggest } = s ?? {};
    open.push({
      id, name, manufacturer: d?.manufacturer ?? null, model: d?.model ?? null, area, suggest: s ? suggest as GuideSuggestion : null,
      kind: c.kind, label: energy ? (energy.energy === 'battery' ? 'home battery' : 'solar inverter') : LABELS[c.kind], ...(energy ? { energy: energy.energy } : {}), entity: c.entity.entity_id,
      ...(c.keys && Object.keys(c.keys).length ? { keys: Object.fromEntries(Object.entries(c.keys).map(([k, e]) => [k, e.entity_id])) } : {}),
      ...(c.hint ? { hint: c.hint } : {}),
      // a tag is named by what the sensor is called without the device's name
      ...(c.tags?.length ? { tags: c.tags.map((e) => { const label = e.name.replace(name, '').trim(); return { entity: e.entity_id, ...(label && label !== e.name ? { label } : {}) }; }) } : {}), ...(c.humidity ? { humidity: c.humidity.entity_id } : {}),
      entities: ordered.map((e) => e.entity_id),
      ...(whole ? { segments: parts!.segments } : {}),
      ...(c.entity.device_class ? { deviceClass: c.entity.device_class } : {}),
      ...(c.entity.name && c.entity.name !== name ? { entityName: c.entity.name } : {}),
      unavailable: es.every((e) => !e.has_state || stateOf.get(e.entity_id) === 'unavailable'),
      order,
    });
  }
  for (const p of panelsToPlace(raw, snap)) {
    if (p.where) placed.push({ id: p.id, name: p.name, entity: p.entity, where: p.where });
    else open.push({ id: p.id, name: p.name, manufacturer: null, model: null, area: null, suggest: null, kind: 'panels', label: LABELS.panels, entity: p.entity, entities: [p.entity], unavailable: p.unavailable, order: Infinity });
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
