// The versioned Home Assistant snapshot (task #278, K1): one instance's registries, states, services and
// capability report as the dev server serves it (GET /api/ha/snapshot). K2's graph (task #279) consumes it.
// Pure: types, the builder from HA's raw answers and a validator. No network, no DOM, never a token.
//
// Contract (version 1):
// - `instance.id` is stable per Home Assistant address ("ha:" + a short hash of the URL), so two instances never collide.
// - `revision` grows with every change this server sees (state, registry, reconnect); compare to skip unchanged data.
// - Registry ids (`area_id`, `floor_id`, `label_id`, device `id`, entity `entity_id` and its registry `id`) are HA's own.
//   An entity's registry `id` survives a rename of its entity_id; `entity_id` does not.
// - `connection.status` other than 'connected' means the data is the last known one: `stale` is true.
// - A capability that is not 'available' says why in `reason`; its lists are then empty, which is unknown, never "none".
// - States carry only allow-listed attributes (src/ha/live.ts). History and statistics are read on demand
//   (GET /api/ha/history, /api/ha/statistics), not stored here.
// - `writes` lists the registered device actions (CONTROL_SERVICES): sent only through the explicit opt-in
//   control session (src/ha/control.ts), never by reading the snapshot.

import { sourcesFromPrefs, type EnergySources } from '../core/energy-model.ts';
import { isOwnEntity } from '../core/own-entities.ts';
import { CONTROL_SERVICES } from './client.ts';
import { compactState, type LiveState } from './live.ts';

export const SNAPSHOT_SCHEMA = 'home-studio/ha-snapshot';
export const SNAPSHOT_VERSION = 1;

export const CAPABILITIES = ['states', 'live', 'areas', 'floors', 'labels', 'devices', 'entities', 'integrations', 'services',
  'history', 'statistics', 'automations', 'cameras', 'energy'] as const;
export type CapabilityName = typeof CAPABILITIES[number];

/** available: read. denied: the token's user may not read it. unsupported: this HA does not offer it (version or
 *  integration off). unavailable: it failed or timed out this time. not-read: depends on something that was missing. */
export type CapabilityStatus = 'available' | 'denied' | 'unsupported' | 'unavailable' | 'not-read';
export interface Capability { status: CapabilityStatus; reason?: string; via?: string; count?: number }
export type CapabilityReport = Record<CapabilityName, Capability>;

export type ConnectionStatus = 'connected' | 'stale' | 'disconnected' | 'auth-failed';

export interface SnapInstance { id: string; url: string; haVersion: string | null; name: string | null; timeZone: string | null }
export interface SnapFloor { floor_id: string; name: string; level: number | null; aliases: string[] }
export interface SnapArea { area_id: string; name: string; floor_id: string | null; labels: string[]; aliases: string[] }
export interface SnapLabel { label_id: string; name: string; color: string | null; icon: string | null }
export interface SnapDevice {
  id: string; name: string; name_by_user: string | null; manufacturer: string | null; model: string | null;
  area_id: string | null; labels: string[]; via_device_id: string | null; disabled: boolean;
  /** HA's `entry_type`, only when set: 'service' marks a device that is no physical thing (an integration's own). */
  entry_type?: string;
}
export interface SnapEntity {
  entity_id: string;
  /** The entity registry's own id (survives an entity_id rename); null for entities without a registry entry. */
  id: string | null;
  unique_id: string | null;
  name: string;
  domain: string;
  /** The integration that provides it (registry `platform`); null without a registry entry. */
  platform: string | null;
  device_id: string | null;
  /** The effective area: the entity's own, else its device's. */
  area_id: string | null;
  /** Where the area comes from. */
  area_source: 'entity' | 'device' | null;
  labels: string[];
  device_class: string | null;
  unit: string | null;
  entity_category: string | null;
  hidden: boolean;
  disabled: boolean;
  /** Has a state right now (false for disabled or removed entities). */
  has_state: boolean;
  /** One of Home Studio's own sensors (own-entities.ts), only when so: never offered or matched. */
  own?: boolean;
}
export interface SnapService { domain: string; services: string[] }
export interface SnapAutomation {
  entity_id: string; id: string | null; name: string; state: string; mode: string | null; last_triggered: string | null;
  area_id: string | null; labels: string[];
}
export interface SnapCamera { entity_id: string; name: string; state: string; available: boolean; area_id: string | null }
export interface SnapAction { kind: string; domain: string; service: string; data: string[] }

export interface HaSnapshotV1 {
  schema: typeof SNAPSHOT_SCHEMA;
  version: typeof SNAPSHOT_VERSION;
  instance: SnapInstance;
  revision: number;
  /** When the registries were last read in full. */
  fetchedAt: string;
  /** When the last change was applied. */
  updatedAt: string;
  connection: { status: ConnectionStatus; since: string; reason: string | null };
  stale: boolean;
  capabilities: CapabilityReport;
  floors: SnapFloor[];
  areas: SnapArea[];
  labels: SnapLabel[];
  devices: SnapDevice[];
  entities: SnapEntity[];
  states: LiveState[];
  services: SnapService[];
  automations: SnapAutomation[];
  cameras: SnapCamera[];
  /** What the Energy settings say is the grid, the panels, the batteries and the consumers (#959); absent: not read, see
   *  `capabilities.energy`. Snapshots from before it have neither. */
  energy?: EnergySources;
  writes: { path: 'opt-in-session'; actions: SnapAction[] };
}

/** HA's raw answers. A part left out (undefined) was not read; see the capability report. */
export interface RawHaData {
  config?: any; states?: any[]; areas?: any[]; floors?: any[]; labels?: any[]; devices?: any[]; entities?: any[]; services?: any;
  /** energy/get_prefs */ energy?: any;
}

export interface SnapshotMeta {
  instance: SnapInstance; revision: number; fetchedAt: string; updatedAt: string;
  connection: { status: ConnectionStatus; since: string; reason: string | null };
  capabilities: CapabilityReport;
}

const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).sort() : []);
const byKey = <T>(k: keyof T) => (a: T, b: T) => String(a[k]).localeCompare(String(b[k]));

/** The registered device actions, shared with the control session and E3's catalogue. */
export const snapshotActions = (): SnapAction[] => Object.entries(CONTROL_SERVICES).flatMap(([domain, s]) =>
  Object.entries(s).map(([service, data]) => ({ kind: `${domain}.${service}`, domain, service, data: [...data] })));

/** What is playing is personal and nothing that reads the snapshot needs it (Render's live stream has its own). */
const PLAYING_WHAT = ['media_title', 'media_artist', 'app_name', 'entity_picture'];

/** A compact state; a camera's picture URL is left out (it carries the camera's access token), and what a player plays. */
function snapState(s: any): LiveState {
  const c = compactState(s);
  if (c.entity_id.startsWith('camera.')) delete c.attributes.entity_picture;
  if (c.entity_id.startsWith('media_player.')) for (const k of PLAYING_WHAT) delete c.attributes[k];
  return c;
}

/** A capability report where everything is unknown; the source fills it in. */
export function emptyCapabilities(reason = 'not read yet'): CapabilityReport {
  return Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'not-read', reason }])) as CapabilityReport;
}

/** Builds the snapshot from HA's raw answers. Deterministic: lists are sorted by id. */
export function buildSnapshot(raw: RawHaData, meta: SnapshotMeta): HaSnapshotV1 {
  const states = (raw.states ?? []).filter((s) => String(s?.entity_id ?? '').includes('.'));
  const stateOf = new Map<string, any>(states.map((s) => [String(s.entity_id), s]));
  const devices: SnapDevice[] = (raw.devices ?? []).map((d) => ({
    id: String(d.id), name: String(d.name_by_user ?? d.name ?? d.id), name_by_user: str(d.name_by_user),
    manufacturer: str(d.manufacturer), model: str(d.model), area_id: str(d.area_id), labels: strs(d.labels),
    via_device_id: str(d.via_device_id), disabled: !!d.disabled_by, ...(str(d.entry_type) ? { entry_type: String(d.entry_type) } : {}),
  })).sort(byKey('id'));
  const devArea = new Map(devices.map((d) => [d.id, d.area_id]));
  const reg = new Map<string, any>((raw.entities ?? []).map((r) => [String(r.entity_id), r]));

  const entities: SnapEntity[] = [];
  for (const id of new Set([...reg.keys(), ...stateOf.keys()])) {
    if (!id.includes('.')) continue;
    const r = reg.get(id), s = stateOf.get(id), attrs = s?.attributes ?? {};
    const own = str(r?.area_id), viaDevice = r?.device_id ? devArea.get(String(r.device_id)) ?? null : null;
    entities.push({
      entity_id: id, id: str(r?.id), unique_id: str(r?.unique_id),
      name: String(attrs.friendly_name ?? r?.name ?? r?.original_name ?? id),
      domain: id.slice(0, id.indexOf('.')), platform: str(r?.platform), device_id: str(r?.device_id),
      area_id: own ?? viaDevice, area_source: own ? 'entity' : viaDevice ? 'device' : null,
      labels: strs(r?.labels), device_class: str(attrs.device_class ?? r?.device_class ?? r?.original_device_class),
      unit: str(attrs.unit_of_measurement ?? r?.unit_of_measurement), entity_category: str(r?.entity_category),
      hidden: !!r?.hidden_by, disabled: !!r?.disabled_by, has_state: !!s,
      ...(isOwnEntity({ platform: str(r?.platform), unique_id: str(r?.unique_id), attributes: attrs }) ? { own: true } : {}),
    });
  }
  entities.sort(byKey('entity_id'));
  const entityOf = new Map(entities.map((e) => [e.entity_id, e]));

  const services: SnapService[] = raw.services && typeof raw.services === 'object'
    ? Object.entries(raw.services as Record<string, any>).map(([domain, s]) => ({ domain, services: Object.keys(s ?? {}).sort() })).sort(byKey('domain'))
    : [];
  const automations: SnapAutomation[] = states.filter((s) => String(s.entity_id).startsWith('automation.')).map((s) => {
    const e = entityOf.get(String(s.entity_id));
    return {
      entity_id: String(s.entity_id), id: str(s.attributes?.id), name: e?.name ?? String(s.entity_id), state: String(s.state ?? ''),
      mode: str(s.attributes?.mode), last_triggered: str(s.attributes?.last_triggered), area_id: e?.area_id ?? null, labels: e?.labels ?? [],
    };
  }).sort(byKey('entity_id'));
  const cameras: SnapCamera[] = states.filter((s) => String(s.entity_id).startsWith('camera.')).map((s) => {
    const e = entityOf.get(String(s.entity_id));
    const state = String(s.state ?? '');
    return { entity_id: String(s.entity_id), name: e?.name ?? String(s.entity_id), state, available: state !== 'unavailable' && state !== 'unknown', area_id: e?.area_id ?? null };
  }).sort(byKey('entity_id'));

  const counted = { ...meta.capabilities };
  const count = (c: CapabilityName, n: number) => { if (counted[c].status === 'available') counted[c] = { ...counted[c], count: n }; };
  count('states', states.length); count('entities', entities.length); count('devices', devices.length);
  count('areas', (raw.areas ?? []).length); count('floors', (raw.floors ?? []).length); count('labels', (raw.labels ?? []).length);
  count('services', services.length); count('automations', automations.length); count('cameras', cameras.length);
  count('integrations', new Set(entities.map((e) => e.platform).filter(Boolean)).size);

  return {
    schema: SNAPSHOT_SCHEMA, version: SNAPSHOT_VERSION,
    instance: meta.instance, revision: meta.revision, fetchedAt: meta.fetchedAt, updatedAt: meta.updatedAt,
    connection: meta.connection, stale: meta.connection.status !== 'connected', capabilities: counted,
    floors: (raw.floors ?? []).map((f) => ({ floor_id: String(f.floor_id), name: String(f.name ?? f.floor_id), level: typeof f.level === 'number' ? f.level : null, aliases: strs(f.aliases) })).sort(byKey('floor_id')),
    areas: (raw.areas ?? []).map((a) => ({ area_id: String(a.area_id), name: String(a.name ?? a.area_id), floor_id: str(a.floor_id), labels: strs(a.labels), aliases: strs(a.aliases) })).sort(byKey('area_id')),
    labels: (raw.labels ?? []).map((l) => ({ label_id: String(l.label_id), name: String(l.name ?? l.label_id), color: str(l.color), icon: str(l.icon) })).sort(byKey('label_id')),
    devices, entities,
    states: states.map(snapState).sort(byKey('entity_id')),
    services, automations, cameras,
    ...(raw.energy ? { energy: sourcesFromPrefs(raw.energy) } : {}),
    writes: { path: 'opt-in-session', actions: snapshotActions() },
  };
}

/** Problems with a snapshot from elsewhere (empty: valid). Checks the shape and the cross references. */
export function validateSnapshot(x: unknown): string[] {
  const p: string[] = [];
  const s = x as Partial<HaSnapshotV1>;
  if (!s || typeof s !== 'object') return ['not an object'];
  if (s.schema !== SNAPSHOT_SCHEMA) p.push(`schema must be '${SNAPSHOT_SCHEMA}'`);
  if (s.version !== SNAPSHOT_VERSION) p.push(`version must be ${SNAPSHOT_VERSION}`);
  if (!s.instance || typeof s.instance.id !== 'string' || !s.instance.id) p.push('instance.id is missing');
  if (typeof s.revision !== 'number' || !Number.isInteger(s.revision) || s.revision < 0) p.push('revision must be a whole number');
  for (const k of ['fetchedAt', 'updatedAt'] as const) if (typeof s[k] !== 'string' || Number.isNaN(Date.parse(s[k]!))) p.push(`${k} must be a time`);
  if (!s.connection || !['connected', 'stale', 'disconnected', 'auth-failed'].includes(s.connection.status)) p.push('connection.status is invalid');
  for (const c of CAPABILITIES) {
    const v = s.capabilities?.[c];
    if (c === 'energy' && !v) continue;                    // a snapshot from before #959
    if (!v || !['available', 'denied', 'unsupported', 'unavailable', 'not-read'].includes(v.status)) p.push(`capabilities.${c} is invalid`);
    else if (v.status !== 'available' && !v.reason) p.push(`capabilities.${c} needs a reason`);
  }
  const lists = ['floors', 'areas', 'labels', 'devices', 'entities', 'states', 'services', 'automations', 'cameras'] as const;
  for (const k of lists) if (!Array.isArray(s[k])) p.push(`${k} must be a list`);
  if (p.length) return p;
  const dup = (name: string, ids: string[]) => { const seen = new Set<string>(); for (const i of ids) { if (seen.has(i)) p.push(`${name} '${i}' appears twice`); seen.add(i); } };
  dup('floor', s.floors!.map((f) => f.floor_id)); dup('area', s.areas!.map((a) => a.area_id)); dup('label', s.labels!.map((l) => l.label_id));
  dup('device', s.devices!.map((d) => d.id)); dup('entity', s.entities!.map((e) => e.entity_id));
  const floors = new Set(s.floors!.map((f) => f.floor_id)), areas = new Set(s.areas!.map((a) => a.area_id)), devices = new Set(s.devices!.map((d) => d.id));
  const labels = new Set(s.labels!.map((l) => l.label_id));
  const known = (c: CapabilityName) => s.capabilities![c].status === 'available';
  for (const a of s.areas!) {
    if (a.floor_id && known('floors') && !floors.has(a.floor_id)) p.push(`area '${a.area_id}' names unknown floor '${a.floor_id}'`);
    if (known('labels')) for (const l of a.labels) if (!labels.has(l)) p.push(`area '${a.area_id}' names unknown label '${l}'`);
  }
  for (const d of s.devices!) if (d.area_id && known('areas') && !areas.has(d.area_id)) p.push(`device '${d.id}' names unknown area '${d.area_id}'`);
  for (const e of s.entities!) {
    if (e.device_id && known('devices') && !devices.has(e.device_id)) p.push(`entity '${e.entity_id}' names unknown device '${e.device_id}'`);
    if (e.area_id && known('areas') && !areas.has(e.area_id)) p.push(`entity '${e.entity_id}' names unknown area '${e.area_id}'`);
  }
  return p;
}
