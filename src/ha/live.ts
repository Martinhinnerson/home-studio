// Live Home Assistant states for the browser, scoped to the entities a house uses (task #80).
// One read-only HA socket serves every open page: it reads get_states, follows state_changed and pings.
// Each page gets only the entities it asked for, with a short attribute allow-list per domain.
// The socket opens with the first page and closes with the last. The token never leaves this module.

import { HaConnection, HaError } from './client.ts';
import type { HaConfig } from './config.ts';
import type { ServiceData } from './light-control.ts';
import { robotFacts, type RobotAsk, type RobotFacts, type RobotHouse } from './robot-control.ts';
import { isEntityId } from './match.ts';
import { mapAttributes } from '../core/robot-adapters/vacuum-map.ts';

export type LiveStatus = 'connected' | 'stale' | 'disconnected' | 'auth-failed' | 'resynced';
export interface LiveState { entity_id: string; state: string; attributes: Record<string, unknown>; last_changed: string; last_updated: string }
/** `data`: what a service answered (#951, src/ha/response-poll.ts). */
export interface LiveEvent { event: 'status' | 'snapshot' | 'state' | 'data'; data: any }

/** Entity domains that may be asked for as `<domain>.*` (the card picks the weather by itself). */
export const WILDCARD_DOMAINS = new Set(['weather', 'person', 'sun']);
export const MAX_SCOPE = 600;

const COMMON = ['friendly_name', 'device_class', 'unit_of_measurement', 'icon', 'entity_picture', 'supported_features'];
const BY_DOMAIN: Record<string, string[]> = {
  light: ['brightness', 'rgb_color', 'color_temp_kelvin', 'color_mode', 'xy_color', 'hs_color',
    'rgbw_color', 'rgbww_color', 'effect', 'effect_list', 'supported_color_modes', 'min_color_temp_kelvin', 'max_color_temp_kelvin'],
  cover: ['current_position', 'position', 'current_tilt_position'],
  climate: ['hvac_action', 'temperature', 'current_temperature', 'hvac_modes', 'preset_mode'],
  media_player: ['media_title', 'media_artist', 'app_name', 'volume_level', 'source', 'is_volume_muted', 'group_members'],
  weather: ['temperature', 'temperature_unit', 'humidity', 'pressure', 'wind_speed', 'wind_bearing', 'wind_gust_speed',
    'cloud_coverage', 'visibility', 'precipitation_unit', 'wind_speed_unit', 'apparent_temperature', 'dew_point', 'uv_index', 'ozone'],
  sun: ['elevation', 'azimuth', 'rising', 'next_dawn', 'next_dusk', 'next_midnight', 'next_noon', 'next_rising', 'next_setting'],
  device_tracker: ['source_type', 'latitude', 'longitude', 'gps_accuracy', 'direction'],   // a mower on the plot (#950)
  person: ['source', 'latitude', 'longitude', 'gps_accuracy', 'user_id'],
  sensor: ['state_class', 'last_reset'],
  binary_sensor: [],
  lock: [], switch: [], fan: ['percentage', 'preset_mode'], vacuum: ['battery_level', 'status'],
  alarm_control_panel: ['code_arm_required'], todo: [], input_boolean: [], input_number: [], input_select: [], event: ['event_type'],
};
/** Allowed attributes of a domain (unknown domains: the common ones only). Exported for tests. */
export const attributeAllowList = (domain: string): string[] => [...COMMON, ...(BY_DOMAIN[domain] ?? [])];

export function compactState(s: any): LiveState {
  const id = String(s?.entity_id ?? '');
  const allowed = new Set(attributeAllowList(id.slice(0, id.indexOf('.'))));
  const attributes: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s?.attributes ?? {})) if (allowed.has(k)) attributes[k] = v;
  const now = new Date().toISOString();
  return { entity_id: id, state: String(s?.state ?? ''), attributes, last_changed: String(s?.last_changed ?? now), last_updated: String(s?.last_updated ?? s?.last_changed ?? now) };
}

/** The state of an entity the open house names, for its page: as compactState, and with a vacuum's own map when it has one
 *  (#954). Such a camera's picture address is left out: it carries an access token. Only here, not in the snapshot of all
 *  entities: maps are large, and nobody asked for the others'. */
export function followedState(s: any): LiveState {
  const out = compactState(s), map = mapAttributes(out.entity_id, s?.attributes);
  if (map) { if (out.entity_id.startsWith('camera.')) delete out.attributes.entity_picture; Object.assign(out.attributes, map); }
  return out;
}

export interface Scope { exact: Set<string>; domains: Set<string> }

/** Parses the `entities` query value ("a.b,c.d,weather.*"). Throws a message for the browser on bad input. */
export function parseScope(raw: string | null): Scope {
  const exact = new Set<string>(), domains = new Set<string>();
  for (const part of (raw ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z_]+)\.\*$/.exec(part);
    if (m) { if (!WILDCARD_DOMAINS.has(m[1])) throw new Error(`'${part}' is not allowed: only ${[...WILDCARD_DOMAINS].map((d) => d + '.*').join(', ')}`); domains.add(m[1]); }
    else if (isEntityId(part as unknown)) exact.add(part);
    else throw new Error(`'${String(part).slice(0, 60)}' is not an entity id`);
    if (exact.size + domains.size > MAX_SCOPE) throw new Error(`too many entities (at most ${MAX_SCOPE})`);
  }
  if (!exact.size && !domains.size) throw new Error('name the entities to follow: ?entities=light.a,sun.sun');
  return { exact, domains };
}
const inScope = (sc: Scope, id: string) => sc.exact.has(id) || sc.domains.has(id.slice(0, id.indexOf('.')));

export interface LiveClient { id: number; scope: Scope; house: string; send(e: LiveEvent): void }
export interface LiveOptions {
  config(): HaConfig | null;
  heartbeatMs?: number;       // ping interval (default 10 s)
  staleMs?: number;           // silence before 'stale' (default 2.5 × heartbeat)
  deadMs?: number;            // silence before the socket is given up and reconnected (default 2 × stale)
  reconnectMs?: number[];     // back-off steps
  timeoutMs?: number;
  connection?: (c: HaConfig) => HaConnection;
  /** Called after an entity's state changed (its id), and after the connection or the pages did (no id). */
  onChange?: (entity?: string) => void;
}

/** The shared live connection. `add` registers a page; the returned function removes it. */
export function createLiveHub(o: LiveOptions) {
  const heartbeatMs = o.heartbeatMs ?? 10_000, staleMs = o.staleMs ?? heartbeatMs * 2.5, deadMs = o.deadMs ?? staleMs * 2;
  const backoff = o.reconnectMs ?? [1000, 2000, 5000, 15000];
  const clients = new Map<number, LiveClient>();
  let nextId = 1, conn: HaConnection | null = null, connUrl: string | null = null, running = 0;     // `running` numbers the current run; a stale run is ignored
  let states = new Map<string, any>(), status: LiveStatus | 'idle' = 'idle', lastActivity = 0, stale = false, resyncs = 0;
  let hb: ReturnType<typeof setInterval> | null = null, retry: ReturnType<typeof setTimeout> | null = null, attempt = 0;

  const emit = (c: LiveClient, e: LiveEvent) => { try { c.send(e); } catch { /* the page went away: its cleanup removes it */ } };
  const each = (f: (c: LiveClient) => void) => { for (const c of [...clients.values()]) f(c); };
  const setStatus = (s: LiveStatus, extra: Record<string, unknown> = {}) => {
    status = s;
    each((c) => emit(c, { event: 'status', data: { status: s, at: new Date().toISOString(), ...extra } }));
    o.onChange?.();
  };
  const snapshotFor = (c: LiveClient) => {
    const entities: LiveState[] = [], missing: string[] = [];
    for (const [id, s] of states) if (inScope(c.scope, id)) entities.push(followedState(s));
    for (const id of c.scope.exact) if (!states.has(id)) missing.push(id);
    entities.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
    return { entities, missing: missing.sort(), fetchedAt: new Date().toISOString() };
  };
  const sendSnapshot = (c: LiveClient) => emit(c, { event: 'snapshot', data: snapshotFor(c) });

  function stopTimers() {
    if (hb) clearInterval(hb); hb = null;
    if (retry) clearTimeout(retry); retry = null;
  }
  function teardown() {
    running++;                       // anything still pending from the old socket is ignored
    stopTimers();
    const c = conn; conn = null;
    c?.close();
    states = new Map(); stale = false; status = 'idle'; attempt = 0; resyncs = 0;
  }

  const lost = (run: number, status_: LiveStatus, reason: string, delay?: number) => {
    if (run !== running) return;
    conn?.close(); conn = null;
    if (hb) clearInterval(hb); hb = null;
    stale = false;
    setStatus(status_, { reason });
    if (status_ === 'auth-failed' || !clients.size) return;       // a refused token is not retried: change the settings
    const wait = delay ?? backoff[Math.min(attempt++, backoff.length - 1)];
    retry = setTimeout(() => { retry = null; if (clients.size) void start(); }, wait);
  };

  async function start(): Promise<void> {
    const run = ++running;
    let cfg: HaConfig | null;
    try { cfg = o.config(); } catch { cfg = null; }
    if (!cfg) { lost(run, 'disconnected', 'not-configured', 5000); return; }
    const c = o.connection ? o.connection(cfg) : new HaConnection(cfg.url, cfg.token);
    conn = c; connUrl = cfg.url;
    let ready = false;
    const opts = {
      timeoutMs: o.timeoutMs, follow: true,
      onActivity: () => { if (run !== running) return; lastActivity = Date.now(); if (stale) { stale = false; setStatus('connected', { reason: 'heartbeat' }); } },
      onClose: () => { if (ready && conn === c) lost(run, 'disconnected', 'closed'); },   // before ready the catch below decides
      onState: (id: string, s: any | null) => {
        if (run !== running) return;
        if (s) states.set(id, s); else states.delete(id);
        each((cl) => {
          if (!inScope(cl.scope, id)) return;
          emit(cl, { event: 'state', data: s ? followedState(s) : { entity_id: id, removed: true } });
        });
        o.onChange?.(id);
      },
    };
    try {
      const list = await c.states(opts);
      if (run !== running) { c.close(); return; }
      const fresh = new Map<string, any>();
      for (const s of list) if (s?.entity_id) fresh.set(String(s.entity_id), s);
      const again = resyncs > 0;
      ready = true;
      states = fresh; attempt = 0; lastActivity = Date.now(); stale = false;
      setStatus(again ? 'resynced' : 'connected');
      each(sendSnapshot);
      resyncs++;
      hb = setInterval(() => {
        if (run !== running) return;
        const quiet = Date.now() - lastActivity;
        if (quiet >= deadMs) { lost(run, 'disconnected', 'heartbeat-lost'); return; }
        if (quiet >= staleMs && !stale) { stale = true; setStatus('stale', { reason: 'no-heartbeat' }); }
        c.ping();
      }, heartbeatMs);
    } catch (e) {
      if (run !== running) { c.close(); return; }
      const auth = e instanceof HaError && e.code === 'auth';
      lost(run, auth ? 'auth-failed' : 'disconnected', auth ? 'auth' : e instanceof HaError ? e.code : 'error');
    }
  }

  return {
    /** Registers a page. Sends its current status and snapshot (or starts the connection). Returns remove(). */
    add(scope: Scope, house: string, send: (e: LiveEvent) => void): () => void {
      const c: LiveClient = { id: nextId++, scope, house, send };
      clients.set(c.id, c);
      if (!conn && !retry && status !== 'auth-failed') void start();
      else if (status === 'auth-failed') emit(c, { event: 'status', data: { status, at: new Date().toISOString(), reason: 'auth' } });
      else if (conn && status !== 'idle') {
        emit(c, { event: 'status', data: { status: stale ? 'stale' : 'connected', at: new Date().toISOString() } });
        if (states.size) sendSnapshot(c);
      } else if (!conn && retry) emit(c, { event: 'status', data: { status: 'disconnected', at: new Date().toISOString(), reason: 'reconnecting' } });
      // otherwise still connecting: the status and snapshot reach this page when they are ready
      return () => {
        clients.delete(c.id);
        if (!clients.size) teardown();
      };
    },
    /** A saved setting changed: drop the socket and start over (also lifts auth-failed). */
    reset(): void {
      const had = clients.size;
      if (had) setStatus('disconnected', { reason: 'settings-changed' });     // pages must see the break: control ends
      teardown(); if (had) void start();
    },
    get clients() { return clients.size; },
    /** The address the open socket was made for (it outlives a settings file changed by another process). */
    get instance(): string | null { return conn ? connUrl : null; },
    /** Is the stream live right now (connected, not stale) with a page open for `house`? Commands need it. */
    liveFor(house: string): boolean {
      return !!conn?.open && (status === 'connected' || status === 'resynced') && !stale && [...clients.values()].some((c) => c.house === house);
    },
    /** An entity's device class as reported now: '' without one, undefined when it has no state. */
    deviceClass(entity: string): string | undefined { const s = states.get(entity); return s ? String(s.attributes?.device_class ?? '') : undefined; },
    /** A lamp's state as reported now, with all its attributes (#965). */
    lamp(entity: string): { state?: unknown; attributes?: Record<string, unknown> } | undefined { return states.get(entity); },
    /** Sends one registered control command over the live socket; see HaConnection.callService. Never retried. */
    callService(domain: string, service: string, data: ServiceData, timeoutMs?: number): Promise<void> {
      if (!conn?.open) return Promise.reject(new HaError('not connected to Home Assistant', 'connect'));
      return conn.callService(domain, service, data, timeoutMs);
    },
    /** Is the socket open with a page on `house`, however long ago something was heard? Enough to stop a machine (#958). */
    openFor(house: string): boolean { return !!conn?.open && ['connected', 'resynced', 'stale'].includes(status) && [...clients.values()].some((c) => c.house === house); },
    /** Asks a robot for something, once; see HaConnection.callRobot. */
    callRobot(a: RobotAsk, house: RobotHouse, r: { moving?: boolean; timeoutMs?: number }): Promise<void> {
      return conn?.open ? conn.callRobot(a, house, r) : Promise.reject(new HaError('not connected to Home Assistant', 'connect'));
    },
    /** Can vacuums be sent to rooms here, and which areas are theirs, read now (#958). */
    async robotFacts(timeoutMs?: number): Promise<RobotFacts> {
      if (!conn?.open) throw new HaError('not connected to Home Assistant', 'connect');
      const c = conn, [services, rows] = await Promise.all([c.request('get_services', {}, timeoutMs), c.request('config/entity_registry/list', {}, timeoutMs)]);
      return robotFacts(services, rows);
    },
    /** An entity's state as reported now; undefined when it has none. */
    stateOf(entity: string): string | undefined { const s = states.get(entity); return s ? String(s.state ?? '') : undefined; },
    /** Asks one listed service for its answer over the live socket; see HaConnection.readService. Never retried. */
    readService(domain: string, service: string, data: Record<string, string>, timeoutMs?: number): Promise<unknown> {
      return conn?.open ? conn.readService(domain, service, data, timeoutMs) : Promise.reject(new HaError('not connected to Home Assistant', 'connect'));
    },
    /** An entity's registry row (which integration it is of); null when it has none. */
    async registryEntry(entity: string): Promise<any | null> {
      if (!conn?.open) throw new HaError('not connected to Home Assistant', 'connect');
      const rows = await conn.request('config/entity_registry/list');
      return (Array.isArray(rows) ? rows : []).find((r) => r?.entity_id === entity) ?? null;
    },
    /** For tests: is anything still running? */
    get active() { return !!(conn || hb || retry); },
    close(): void { clients.clear(); teardown(); },
  };
}
