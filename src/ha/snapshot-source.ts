// The full Home Assistant snapshot on the dev server (task #278, K1). One read-only socket per configured instance:
// it reads the config, states, area/floor/label/device/entity registries and services, probes history and
// statistics, then follows state changes and registry updates, and pings. When the socket drops it keeps the last
// snapshot (marked stale) and reconnects with back-off; a refused token is not retried until the settings change
// or a refresh asks for it. It starts with the first request and stops after `idleMs` without one.
// It never sends a service call: device writes go through src/ha/control.ts only. The token never leaves here.

import { createHash } from 'node:crypto';
import { HaConnection, HaError } from './client.ts';
import { historyFrom } from './panel-live.ts';
import { placesFrom, placesMessage } from './places.ts';
import type { HaConfig } from './config.ts';
import {
  buildSnapshot, emptyCapabilities, type Capability, type CapabilityName, type CapabilityReport, type ConnectionStatus,
  type HaSnapshotV1, type RawHaData, type SnapInstance,
} from './snapshot.ts';

export interface SnapshotSourceOptions {
  config(): HaConfig | null;
  timeoutMs?: number;
  heartbeatMs?: number;          // ping interval (default 10 s)
  staleMs?: number;              // silence before 'stale' (default 2.5 × heartbeat)
  deadMs?: number;               // silence before the socket is given up (default 2 × stale)
  reconnectMs?: number[];        // back-off steps
  idleMs?: number;               // no request for this long: close the socket (default 10 min)
  registryDebounceMs?: number;   // registry events within this window cause one re-read (default 250 ms)
  connection?: (c: HaConfig) => HaConnection;
}

export class SnapshotError extends Error {
  constructor(message: string, readonly code: 'not-configured' | 'auth' | 'connect' | 'timeout' | 'protocol') { super(message); }
}

export const instanceId = (url: string) => 'ha:' + createHash('sha256').update(url).digest('hex').slice(0, 12);

const REGISTRY_EVENTS = ['area_registry_updated', 'device_registry_updated', 'entity_registry_updated', 'floor_registry_updated', 'label_registry_updated'];
export const MAX_HISTORY_ENTITIES = 24;
export const MAX_HISTORY_DAYS = 7;
export const MAX_STATISTICS_DAYS = 31;

/** Why a read failed, in words for the person (never containing the token). */
export function explain(what: string, via: string, e: unknown): Capability {
  if (e instanceof HaError) {
    if (e.haCode === 'unauthorized') return { status: 'denied', via, reason: `the token's user may not read ${what} (${via} was refused as unauthorized): use a token of an administrator, or grant the access` };
    if (e.haCode === 'unknown_command' || e.haCode === 'not_found') return { status: 'unsupported', via, reason: `this Home Assistant does not offer ${what} (${via} is unknown): it is older, or the integration that provides it is not loaded` };
    if (e.code === 'timeout') return { status: 'unavailable', via, reason: `Home Assistant did not answer ${via} in time` };
    if (e.code === 'connect') return { status: 'unavailable', via, reason: `the connection closed while reading ${what}` };
    return { status: 'unavailable', via, reason: `Home Assistant could not answer ${via}${e.haCode ? ` (${e.haCode})` : ''}` };
  }
  return { status: 'unavailable', via, reason: `reading ${what} failed` };
}

export function createSnapshotSource(o: SnapshotSourceOptions) {
  const timeoutMs = o.timeoutMs ?? 10_000, heartbeatMs = o.heartbeatMs ?? 10_000, staleMs = o.staleMs ?? heartbeatMs * 2.5;
  const deadMs = o.deadMs ?? staleMs * 2, backoff = o.reconnectMs ?? [1000, 2000, 5000, 15000], idleMs = o.idleMs ?? 10 * 60_000;
  const debounceMs = o.registryDebounceMs ?? 250;

  let conn: HaConnection | null = null, key = '', running = 0, attempt = 0;
  let raw: RawHaData | null = null, states = new Map<string, any>(), caps: CapabilityReport = emptyCapabilities();
  let instance: SnapInstance | null = null, revision = 0, fetchedAt = '', updatedAt = '';
  let status: ConnectionStatus = 'disconnected', since = new Date().toISOString(), reason: string | null = 'not started';
  let lastActivity = 0, lastRequest = 0, stale = false, authFailed = false;
  let hb: ReturnType<typeof setInterval> | null = null, retry: ReturnType<typeof setTimeout> | null = null;
  let regTimer: ReturnType<typeof setTimeout> | null = null;
  let ready: Promise<void> | null = null;     // the connection attempt in progress
  let lastError: SnapshotError | null = null;

  const now = () => new Date().toISOString();
  const bump = () => { revision++; updatedAt = now(); };
  const setStatus = (s: ConnectionStatus, why: string | null) => { if (s !== status || why !== reason) { status = s; reason = why; since = now(); if (raw) bump(); } };

  function stopTimers() {
    if (hb) clearInterval(hb); hb = null;
    if (retry) clearTimeout(retry); retry = null;
    if (regTimer) clearTimeout(regTimer); regTimer = null;
  }
  /** Closes the socket. `forget` also drops the data (another instance or the idle stop). */
  function teardown(forget: boolean) {
    running++;
    stopTimers();
    conn?.close(); conn = null; ready = null; stale = false; attempt = 0;
    if (forget) { raw = null; states = new Map(); caps = emptyCapabilities(); instance = null; fetchedAt = ''; lastError = null; status = 'disconnected'; reason = 'not started'; }
  }

  function lost(run: number, why: string, auth = false) {
    if (run !== running) return;
    conn?.close(); conn = null;
    if (hb) clearInterval(hb); hb = null;
    stale = false;
    setStatus(auth ? 'auth-failed' : 'disconnected', why);
    caps = { ...caps, live: { status: 'unavailable', via: 'subscribe_events', reason: auth ? 'the token was refused' : 'not connected: showing the last known data' } };
    if (auth) { authFailed = true; return; }
    if (Date.now() - lastRequest >= idleMs) return;              // nobody is asking: reconnect on the next request
    const wait = backoff[Math.min(attempt++, backoff.length - 1)];
    retry = setTimeout(() => { retry = null; void connect(); }, wait);
  }

  /** Reads one optional part; on failure records why and leaves the part out. */
  async function part<T>(c: HaConnection, cap: CapabilityName, what: string, via: string, extra: Record<string, any> = {}): Promise<T | undefined> {
    try { const v = await c.request(via, extra, timeoutMs); caps[cap] = { status: 'available', via }; return v as T; }
    catch (e) { if (e instanceof HaError && e.code === 'connect') throw e; caps[cap] = explain(what, via, e); return undefined; }
  }

  async function readRegistries(c: HaConnection): Promise<Pick<RawHaData, 'areas' | 'floors' | 'labels' | 'devices' | 'entities'>> {
    const [areas, floors, labels, devices, entities] = await Promise.all([
      part<any[]>(c, 'areas', 'areas', 'config/area_registry/list'),
      part<any[]>(c, 'floors', 'floors', 'config/floor_registry/list'),
      part<any[]>(c, 'labels', 'labels', 'config/label_registry/list'),
      part<any[]>(c, 'devices', 'devices', 'config/device_registry/list'),
      part<any[]>(c, 'entities', 'the entity registry', 'config/entity_registry/list'),
    ]);
    caps.integrations = entities ? { status: 'available', via: 'config/entity_registry/list' }
      : { status: 'not-read', reason: `integrations come from the entity registry: ${caps.entities.reason ?? 'not read'}` };
    return { areas, floors, labels, devices, entities };
  }

  /** The Energy settings (#959). Home Assistant answers not_found when nobody has set the Energy dashboard up. */
  async function readEnergy(c: HaConnection): Promise<any> {
    const via = 'energy/get_prefs';
    try { const v = await c.request(via, {}, timeoutMs); caps.energy = { status: 'available', via }; return v; }
    catch (e) {
      if (e instanceof HaError && e.code === 'connect') throw e;
      caps.energy = e instanceof HaError && e.haCode === 'not_found' ? { status: 'not-read', via, reason: 'the Energy dashboard is not set up in Home Assistant' } : explain('the Energy settings', via, e);
      return undefined;
    }
  }

  async function readAll(c: HaConnection): Promise<RawHaData> {
    const config = c.request('get_config', {}, timeoutMs).catch((e) => { if (e instanceof HaError && e.code === 'connect') throw e; return undefined; });
    const [cfg, list, services, regs] = await Promise.all([
      config, c.request('get_states', {}, timeoutMs) as Promise<any[]>, part<any>(c, 'services', 'services', 'get_services'), readRegistries(c),
    ]);
    caps.states = caps.automations = caps.cameras = { status: 'available', via: 'get_states' };
    // history and statistics are read on demand; probe that they answer, with a tiny window
    const first = (list ?? []).map((s) => String(s?.entity_id ?? '')).find((x) => x.includes('.'));
    const end = new Date(), start = new Date(end.getTime() - 60_000);
    if (first) await part(c, 'history', 'history', 'history/history_during_period', { start_time: start.toISOString(), end_time: end.toISOString(), entity_ids: [first], minimal_response: true, no_attributes: true });
    else caps.history = { status: 'not-read', reason: 'no entities to ask about' };
    await part(c, 'statistics', 'statistics', 'recorder/list_statistic_ids', { statistic_type: 'mean' });
    const energy = await readEnergy(c);
    return { config: cfg, states: list ?? [], services, ...regs, energy };
  }

  async function subscribe(c: HaConnection, run: number) {
    try {
      await c.subscribeEvents('state_changed', (ev) => {
        if (run !== running || ev?.event_type !== 'state_changed') return;
        const id = String(ev.data?.entity_id ?? ''), s = ev.data?.new_state ?? null;
        if (!id.includes('.')) return;
        if (s) states.set(id, s); else states.delete(id);
        bump();
      }, timeoutMs);
      caps.live = { status: 'available', via: 'subscribe_events' };
    } catch (e) {
      if (e instanceof HaError && e.code === 'connect') throw e;
      const x = explain('live state changes', 'subscribe_events', e);
      caps.live = { ...x, reason: `${x.reason}; refresh to see changes` };
    }
    const missed: string[] = [];
    for (const t of REGISTRY_EVENTS) {
      try {
        await c.subscribeEvents(t, () => {
          if (run !== running) return;
          if (regTimer) clearTimeout(regTimer);
          regTimer = setTimeout(() => { regTimer = null; void rereadRegistries(c, run); }, debounceMs);
        }, timeoutMs);
      } catch (e) { if (e instanceof HaError && e.code === 'connect') throw e; missed.push(t); }
    }
    if (missed.length && caps.live.status === 'available') caps.live = { status: 'available', via: 'subscribe_events', reason: `registry changes are not followed (${missed.join(', ')} refused): refresh to see renames` };
  }

  async function rereadRegistries(c: HaConnection, run: number) {
    try {
      const regs = await readRegistries(c);
      if (run !== running || !raw) return;
      raw = { ...raw, ...regs };
      fetchedAt = now();
      bump();
    } catch { /* the close handler reconnects */ }
  }

  function connect(): Promise<void> {
    if (ready) return ready;
    const run = ++running;
    let cfg: HaConfig | null;
    try { cfg = o.config(); } catch { cfg = null; }
    if (!cfg) { lastError = new SnapshotError('Home Assistant is not configured', 'not-configured'); return Promise.resolve(); }
    const c = o.connection ? o.connection(cfg) : new HaConnection(cfg.url, cfg.token);
    conn = c;
    const url = cfg.url, token = cfg.token;
    let opened = false;
    let p: Promise<void> | null = null;
    p = (async () => {
      try {
        await c.connect({ timeoutMs, onActivity: () => { if (run !== running) return; lastActivity = Date.now(); if (stale) { stale = false; setStatus('connected', 'heartbeat'); } },
          onClose: () => { if (opened && conn === c) lost(run, 'the connection closed'); } });
        const data = await readAll(c);
        if (run !== running) { c.close(); return; }
        const again = !!raw;
        raw = data; states = new Map((data.states ?? []).map((s) => [String(s.entity_id), s]));
        instance = { id: instanceId(url), url, haVersion: c.haVersion || data.config?.version || null, name: data.config?.location_name ?? null, timeZone: data.config?.time_zone ?? null };
        await subscribe(c, run);                          // after the states are in place, so no change is lost
        if (run !== running) { c.close(); return; }
        fetchedAt = now(); opened = true; attempt = 0; authFailed = false; lastError = null; lastActivity = Date.now(); stale = false;
        status = 'connected'; reason = again ? 'resynced' : null; since = now(); bump();
        hb = setInterval(() => {
          if (run !== running) return;
          if (Date.now() - lastRequest >= idleMs) { teardown(true); return; }
          const quiet = Date.now() - lastActivity;
          if (quiet >= deadMs) { lost(run, 'no answer to the heartbeat'); return; }
          if (quiet >= staleMs && !stale) { stale = true; setStatus('stale', 'no answer to the heartbeat'); }
          c.ping();
        }, heartbeatMs);
      } catch (e) {
        if (run !== running) { c.close(); return; }
        const auth = e instanceof HaError && e.code === 'auth';
        const msg = auth ? 'Home Assistant refused the token: it may have expired or been revoked. Save a new long-lived access token in the Home Assistant settings'
          : e instanceof HaError ? e.message.split(token).join('***') : 'Home Assistant request failed';
        lastError = new SnapshotError(msg, auth ? 'auth' : e instanceof HaError ? e.code : 'protocol');
        lost(run, msg, auth);
      } finally { if (ready === p) ready = null; }
    })();
    ready = p;
    return p;
  }

  function view(): HaSnapshotV1 | null {
    if (!raw || !instance) return null;
    return buildSnapshot({ ...raw, states: [...states.values()] }, {
      instance, revision, fetchedAt, updatedAt, connection: { status, since, reason }, capabilities: { ...caps },
    });
  }

  /** The configuration changed (another URL or token): start over. */
  function checkConfig(): HaConfig | null {
    let cfg: HaConfig | null;
    try { cfg = o.config(); } catch { cfg = null; }
    const k = cfg ? `${cfg.url}\n${cfg.token}` : '';
    if (k !== key) {
      const sameInstance = !!cfg && !!instance && instance.id === instanceId(cfg.url);
      teardown(!sameInstance); key = k; authFailed = false;
    }
    return cfg;
  }

  return {
    /** The current snapshot, connecting first if needed. `refresh` re-reads everything (and retries a refused token). */
    async get(refresh = false): Promise<HaSnapshotV1> {
      lastRequest = Date.now();
      const cfg = checkConfig();
      if (!cfg) throw new SnapshotError('Home Assistant is not configured', 'not-configured');
      if (refresh) { authFailed = false; if (conn?.open) { teardown(false); } }
      if (!conn && !retry && !authFailed) await connect();
      else if (ready) await ready;
      const v = view();
      if (v) return v;
      throw lastError ?? new SnapshotError('Home Assistant is not connected', 'connect');
    },
    /** The open socket for on-demand reads (history, statistics); connects when needed. */
    async socket(): Promise<HaConnection> {
      lastRequest = Date.now();
      if (!checkConfig()) throw new SnapshotError('Home Assistant is not configured', 'not-configured');
      if (!conn && !retry && !authFailed) await connect(); else if (ready) await ready;
      if (!conn?.open) throw lastError ?? new SnapshotError('Home Assistant is not connected', 'connect');
      return conn;
    },
    capabilities(): CapabilityReport { return { ...caps }; },
    get revision() { return revision; },
    get status() { return { status, since, reason }; },
    /** Settings were saved: start over (also lifts a refused token). */
    reset(): void { teardown(false); key = ''; authFailed = false; },
    /** For tests: is anything still running? */
    get active() { return !!(conn || hb || retry || regTimer); },
    close(): void { teardown(true); },
  };
}

export type SnapshotSource = ReturnType<typeof createSnapshotSource>;

/** Parses and bounds a history or statistics query. Throws a message for the browser on bad input. */
export function parseRange(q: URLSearchParams, maxDays: number): { start: string; end: string } {
  const end = q.get('end') ? new Date(q.get('end')!) : new Date();
  const start = q.get('start') ? new Date(q.get('start')!) : new Date(end.getTime() - 24 * 3600_000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new Error('start and end must be ISO times');
  if (start >= end) throw new Error('start must be before end');
  if (end.getTime() - start.getTime() > maxDays * 24 * 3600_000) throw new Error(`at most ${maxDays} days at a time`);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** History of a few entities, from HA's compressed answer to {entity_id: [{state, at}]}. */
export async function readHistory(c: HaConnection, ids: string[], start: string, end: string, timeoutMs = 10_000) {
  const r = await c.request('history/history_during_period', { start_time: start, end_time: end, entity_ids: ids, minimal_response: true, no_attributes: true }, timeoutMs);
  return historyFrom(r, ids);
}

/** Where trackers have been: history with the attributes that say a place (#950). */
export async function readPlaces(c: HaConnection, ids: string[], start: string, end: string, timeoutMs = 10_000) {
  const { type, ...rest } = placesMessage(ids, start, end);
  return placesFrom(await c.request(type, rest, timeoutMs), ids);
}

/** Long-term statistics (mean, min, max, sum) of a few statistic ids. */
export async function readStatistics(c: HaConnection, ids: string[], start: string, end: string, period: string, timeoutMs = 10_000) {
  const r = await c.request('recorder/statistics_during_period', { start_time: start, end_time: end, statistic_ids: ids, period, types: ['mean', 'min', 'max', 'sum', 'state'] }, timeoutMs);
  const out: Record<string, { start: string; mean?: number; min?: number; max?: number; sum?: number; state?: number }[]> = {};
  for (const id of ids) {
    out[id] = (Array.isArray(r?.[id]) ? r[id] : []).map((x: any) => {
      const row: any = { start: typeof x.start === 'number' ? new Date(x.start).toISOString() : String(x.start) };
      for (const k of ['mean', 'min', 'max', 'sum', 'state']) if (typeof x[k] === 'number') row[k] = x[k];
      return row;
    });
  }
  return out;
}
