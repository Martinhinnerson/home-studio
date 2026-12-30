// A Home Assistant WebSocket client for the dev server. It authenticates, reads the states and the area,
// device and entity registries, and follows state_changed: `send` refuses every message type outside
// READ_ONLY. The one exception is `callService`, a separate explicit path that sends only the registered
// services of CONTROL_SERVICES (lights, task #82; window coverings, #479); src/ha/control.ts decides when it may be used.
// Robots have a path of their own, `callRobot` (#958, robot-control.ts): callService refuses them.
// The other is `readService` (#951): the services that only answer, RESPONSE_SERVICES in src/core/response-services.ts;
// src/ha/response-poll.ts decides when.

import { isOwnEntity } from '../core/own-entities.ts';
import { responseMessage } from '../core/response-services.ts';
import { checkedData, LIGHT_DATA, type ServiceData } from './light-control.ts';
import { robotData, robotStops, type RobotAsk, type RobotHouse } from './robot-control.ts';
import { isEntityId, type HaArea, type HaEntity, type HaSnapshot } from './match.ts';

/** The only messages this client ever sends. */
export const READ_ONLY = new Set(['auth', 'get_states', 'config/area_registry/list', 'config/device_registry/list',
  'config/entity_registry/list', 'subscribe_events', 'ping',
  // the full snapshot (task #278, src/ha/snapshot-source.ts): stock commands, no App or custom integration
  'get_config', 'get_services', 'config/floor_registry/list', 'config/label_registry/list',
  'history/history_during_period', 'recorder/statistics_during_period', 'recorder/list_statistic_ids',
  'energy/get_prefs',        // which statistics and sensors the Energy dashboard is made of (#959): grid, solar, batteries, consumers
  // "why did this change?" (task #284, src/ha/why.ts). All three only read what is already recorded:
  'logbook/get_events',      // logbook entries of a period: each change with the person, run or service named as its cause
  'trace/contexts',          // which automation and script runs still have a trace: {context id: {domain, item_id, run_id}}
  'trace/get']);             // one kept trace: when it ran, what triggered it and its context. Never runs anything

/** The only events this client ever subscribes to: state changes and registry updates. */
export const READ_EVENTS = new Set(['state_changed', 'area_registry_updated', 'device_registry_updated', 'entity_registry_updated',
  'floor_registry_updated', 'label_registry_updated']);

/** The registered control actions: the only services the explicit control path ever sends. Per entity domain,
 *  the service names and the data each may carry (besides entity_id). Everything else is refused. */
export const CONTROL_SERVICES: Record<string, Record<string, readonly string[]>> = {
  light: { toggle: [], turn_on: LIGHT_DATA, turn_off: [] },          // colour, warmth and effect: #965, light-control.ts
  cover: { open_cover: [], close_cover: [], stop_cover: [] },   // window coverings only (control.ts)
  // on and off only (#836), never with data of their own
  switch: { toggle: [], turn_on: [], turn_off: [] },
  fan: { toggle: [], turn_on: [], turn_off: [] },
  media_player: { toggle: [], turn_on: [], turn_off: [] },
  input_boolean: { toggle: [], turn_on: [], turn_off: [] },
  scene: { turn_on: [] },                                       // of the house's rooms only (#965, control.ts), no data
};
export const CONTROL_TIMEOUT_MS = 5000;
/** A read that goes on to a robot or a cloud service takes its time. */
export const RESPONSE_TIMEOUT_MS = 30_000;

/** The Home Studio integration's publish commands (#409, ha-home-studio studio.py), sent only by `studioRequest` for
 *  `home-studio publish --target ha` (#378). `activate` switches the published house; nothing else here writes. */
export const STUDIO_COMMANDS = new Set(['home_studio/studio/versions', 'home_studio/studio/activate', 'home_studio/studio/draft',
  'home_studio/studio/save',     // save: the draft only (`ha draft push`, #288), never a publish
  'home_studio/studio/context', 'home_studio/studio/context/save',     // the draft's neighbours' file (site.context, #761)
  'home_studio/studio/info', 'home_studio/studio/files/have']);        // what this integration can do, and which files it lacks (#813)

export class HaError extends Error {
  /** `haCode`: Home Assistant's own error code when it refused a request, e.g. 'unauthorized' or 'unknown_command'. */
  constructor(message: string, readonly code: 'auth' | 'connect' | 'timeout' | 'protocol', readonly haCode?: string) { super(message); }
}

export function websocketUrl(url: string): string {
  const u = new URL(url);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = u.pathname.replace(/\/+$/, '') + '/api/websocket';
  return u.toString();
}

/** The trimmed list from HA's raw answers. Hidden and disabled registry entries are left out. */
export function trimEntities(states: any[], areas: any[], devices: any[], registry: any[]): HaSnapshot {
  const areaName = new Map<string, string>(areas.map((a) => [String(a.area_id), String(a.name ?? a.area_id)]));
  const dev = new Map<string, any>(devices.map((d) => [String(d.id), d]));
  const reg = new Map<string, any>(registry.map((r) => [String(r.entity_id), r]));
  const entities: HaEntity[] = [];
  for (const s of states) {
    const id = String(s?.entity_id ?? '');
    if (!id.includes('.')) continue;
    const r = reg.get(id), d = r?.device_id ? dev.get(r.device_id) : undefined;
    if (r?.hidden_by || r?.disabled_by) continue;
    const area_id: string | null = r?.area_id ?? d?.area_id ?? null;
    const attrs = s.attributes ?? {};
    entities.push({
      entity_id: id,
      name: String(attrs.friendly_name ?? r?.name ?? r?.original_name ?? id),
      domain: id.slice(0, id.indexOf('.')),
      device_class: attrs.device_class ?? r?.device_class ?? r?.original_device_class ?? null,
      area_id,
      area: area_id ? areaName.get(area_id) ?? area_id : null,
      device: d ? String(d.name_by_user ?? d.name ?? '') || null : null,
      state: String(s.state ?? ''),
      unit: attrs.unit_of_measurement ?? null,
      ...(isOwnEntity({ platform: r?.platform, unique_id: r?.unique_id, attributes: attrs }) ? { own: true } : {}),
    });
  }
  entities.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
  const areaList: HaArea[] = areas.map((a) => ({ area_id: String(a.area_id), name: String(a.name ?? a.area_id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { entities, areas: areaList, fetchedAt: new Date().toISOString() };
}

export interface FetchOptions { timeoutMs?: number; follow?: boolean; onState?: (id: string, state: any | null) => void; onClose?: () => void;
  /** Called for every message from HA (any message counts as a sign of life). */ onActivity?: () => void }

/** A connection to one instance. `fetch()` reads everything; with `follow` the socket stays open and
 *  `onState` gets each state change. */
export class HaConnection {
  private ws: WebSocket | null = null;
  private next = 1;
  private pending = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  private subscription = 0;
  private handlers = new Map<number, (event: any) => void>();
  haVersion = '';

  constructor(private url: string, private token: string) {}

  get open(): boolean { return this.ws?.readyState === WebSocket.OPEN; }

  private send(msg: Record<string, any>): void {
    if (!READ_ONLY.has(msg.type) || (msg.type === 'subscribe_events' && !READ_EVENTS.has(msg.event_type))) {
      throw new HaError(`refused to send '${msg.type}': this connection is read-only`, 'protocol');
    }
    this.ws!.send(JSON.stringify(msg));
  }

  /** The separate control path: sends `call_service` for a registered service of CONTROL_SERVICES and nothing
   *  else (`send` above still refuses it). Resolves when HA reports success; rejects on failure or after
   *  `timeoutMs` (code 'timeout': sent, no answer). Never retried. */
  callService(domain: string, service: string, data: ServiceData, timeoutMs = CONTROL_TIMEOUT_MS): Promise<void> {
    const extras = CONTROL_SERVICES[domain]?.[service];
    const { entity_id, ...given } = data, clean = extras ? checkedData(`${domain}.${service}`, extras, given) : '';
    if (typeof clean === 'string' || !this.open || !isEntityId(entity_id) || !entity_id.startsWith(domain + '.')) {
      return Promise.reject(new HaError(`refused to call ${domain}.${service}: not a registered control action`, 'protocol'));
    }
    return this.callOnce(domain, service, { entity_id, ...clean }, timeoutMs);
  }

  /** The checked call itself; only callService and callRobot come here. */
  private callOnce(domain: string, service: string, service_data: Record<string, unknown>, timeoutMs: number): Promise<void> {
    const id = this.next++;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { this.pending.delete(id); fail(new HaError('Home Assistant did not answer the command in time', 'timeout')); }, timeoutMs);
      this.pending.set(id, { ok: () => { clearTimeout(timer); ok(); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      try { this.ws!.send(JSON.stringify({ id, type: 'call_service', domain, service, service_data })); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); fail(e as Error); }
    });
  }

  /** Asks a robot of `house` for something (#958): only the services of ROBOT_SERVICES, on a vacuum or mower the house names
   *  and for areas of its rooms, and a start only with `confirmed` or `moving` (the caller has seen that it moves: Go home).
   *  Otherwise as callService: sent once, never retried. */
  callRobot(a: RobotAsk, house: RobotHouse, o: { moving?: boolean; timeoutMs?: number } = {}): Promise<void> {
    const data = robotData(a.domain, a.service, a.data), yes = robotStops(a.service) || a.confirmed === true || (o.moving === true && /^(return_to_base|dock)$/.test(a.service));
    if (!data || !yes || !this.open || !house.entities.includes(data.entity_id) || data.cleaning_area_id?.some((x) => !house.areas.includes(x))) {
      return Promise.reject(new HaError(`refused to call ${String(a.domain)}.${String(a.service)}: not something this house's robots are asked`, 'protocol'));
    }
    return this.callOnce(a.domain, a.service, { ...data }, o.timeoutMs ?? CONTROL_TIMEOUT_MS);
  }

  /** Asks one service of RESPONSE_SERVICES for its answer, and nothing else: responseMessage builds the whole message from
   *  checked text, so a refusal sends nothing. Resolves with the `response` part. Never retried. */
  readService(domain: string, service: string, data: Record<string, string>, timeoutMs = RESPONSE_TIMEOUT_MS): Promise<unknown> {
    const m = responseMessage(domain, service, data);
    if ('refused' in m) return Promise.reject(new HaError(`refused to read: ${m.refused}`, 'protocol'));
    if (!this.open) return Promise.reject(new HaError('not connected to Home Assistant', 'connect'));
    const id = this.next++;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { this.pending.delete(id); fail(new HaError('Home Assistant did not answer in time', 'timeout')); }, timeoutMs);
      this.pending.set(id, { ok: (v) => { clearTimeout(timer); ok(v?.response ?? null); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      try { this.ws!.send(JSON.stringify({ id, ...m })); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); fail(e as Error); }
    });
  }

  private call(type: string, extra: Record<string, any> = {}): Promise<any> {
    const id = this.next++;
    return new Promise((ok, fail) => {
      this.pending.set(id, { ok, fail });
      try { this.send({ id, type, ...extra }); } catch (e) { this.pending.delete(id); fail(e as Error); }
    });
  }

  /** Opens and authenticates. Rejects with HaError('auth') for a bad token. */
  connect(o: FetchOptions = {}): Promise<void> {
    const timeoutMs = o.timeoutMs ?? 10000;
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (e?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (e) { try { ws.close(); } catch { /* closed */ } reject(e); } else resolve();
      };
      const timer = setTimeout(() => done(new HaError(`Home Assistant did not answer within ${timeoutMs / 1000} s`, 'timeout')), timeoutMs);
      let ws: WebSocket;
      try { ws = new WebSocket(websocketUrl(this.url)); } catch (e) { done(new HaError(`cannot connect to ${this.url}: ${(e as Error).message}`, 'connect')); return; }
      this.ws = ws;
      ws.onerror = () => done(new HaError(`cannot connect to ${this.url}`, 'connect'));
      ws.onclose = () => {
        done(new HaError(`Home Assistant at ${this.url} closed the connection`, 'connect'));
        for (const p of this.pending.values()) p.fail(new HaError('connection closed', 'connect'));
        this.pending.clear();
        if (this.ws === ws) this.ws = null;
        o.onClose?.();
      };
      ws.onmessage = (ev) => {
        let m: any;
        try { m = JSON.parse(String(ev.data)); } catch { return; }
        o.onActivity?.();
        if (m.type === 'auth_required') { this.send({ type: 'auth', access_token: this.token }); return; }
        if (m.type === 'auth_invalid') { done(new HaError('Home Assistant refused the token (auth_invalid): check the long-lived access token', 'auth')); return; }
        if (m.type === 'auth_ok') { this.haVersion = String(m.ha_version ?? ''); done(); return; }
        if (m.type === 'result') {
          const p = this.pending.get(m.id);
          if (!p) return;
          this.pending.delete(m.id);
          if (m.success) p.ok(m.result); else p.fail(new HaError(`Home Assistant: ${m.error?.message ?? 'request failed'}`, 'protocol', m.error?.code ? String(m.error.code) : undefined));
          return;
        }
        if (m.type === 'event' && m.id === this.subscription && m.event?.event_type === 'state_changed') {
          const d = m.event.data ?? {};
          o.onState?.(String(d.entity_id), d.new_state ?? null);
        }
        if (m.type === 'event') this.handlers.get(m.id)?.(m.event ?? {});
      };
    });
  }

  /** Only the states, optionally with the state_changed subscription: what the live stream needs. */
  async states(o: FetchOptions = {}): Promise<any[]> {
    if (!this.open) await this.connect(o);
    const states = await this.call('get_states');
    if (o.follow && !this.subscription) {
      this.subscription = this.next;
      try { await this.call('subscribe_events', { event_type: 'state_changed' }); } catch (e) { this.subscription = 0; throw e; }
    }
    return states ?? [];
  }

  /** One command of STUDIO_COMMANDS (the publish path, #378) with a time limit; every other type is refused. */
  async studioRequest(type: string, extra: Record<string, any> = {}, timeoutMs = 30000): Promise<any> {
    if (!STUDIO_COMMANDS.has(type)) throw new HaError(`refused to send '${type}': not a Home Studio publish command`, 'protocol');
    if (!this.open) throw new HaError('not connected to Home Assistant', 'connect');
    const id = this.next++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<any>((ok, fail) => {
      this.pending.set(id, { ok, fail });
      this.ws!.send(JSON.stringify({ id, type, ...extra }));
    });
    const timeout = new Promise<never>((_, fail) => { timer = setTimeout(() => { this.pending.delete(id); fail(new HaError(`Home Assistant did not answer '${type}' in time`, 'timeout')); }, timeoutMs); });
    try { return await Promise.race([answer, timeout]); } finally { clearTimeout(timer); }
  }

  /** One read-only request (READ_ONLY) with a time limit. Rejects with HaError; a refusal by HA carries `haCode`. */
  async request(type: string, extra: Record<string, any> = {}, timeoutMs = 10000): Promise<any> {
    if (!this.open) throw new HaError('not connected to Home Assistant', 'connect');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new HaError(`Home Assistant did not answer '${type}' in time`, 'timeout')), timeoutMs); });
    try { return await Promise.race([this.call(type, extra), timeout]); } finally { clearTimeout(timer); }
  }

  /** Subscribes to one event type of READ_EVENTS; `handler` gets each event ({event_type, data, ...}). */
  async subscribeEvents(eventType: string, handler: (event: any) => void, timeoutMs = 10000): Promise<void> {
    if (!this.open) throw new HaError('not connected to Home Assistant', 'connect');
    const id = this.next;
    this.handlers.set(id, handler);
    try { await this.request('subscribe_events', { event_type: eventType }, timeoutMs); } catch (e) { this.handlers.delete(id); throw e; }
  }

  /** A heartbeat: HA answers with a pong (any answer counts as activity). Never throws. */
  ping(): void {
    if (!this.open) return;
    try { this.send({ id: this.next++, type: 'ping' }); } catch { /* closed */ }
  }

  /** Reads states and registries (connecting first when needed). */
  async fetch(o: FetchOptions = {}): Promise<HaSnapshot> {
    if (!this.open) await this.connect(o);
    const timeoutMs = o.timeoutMs ?? 10000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new HaError('Home Assistant took too long to answer', 'timeout')), timeoutMs); });
    try {
      const [states, areas, devices, registry] = await Promise.race([Promise.all([
        this.call('get_states'), this.call('config/area_registry/list'), this.call('config/device_registry/list'), this.call('config/entity_registry/list'),
      ]), timeout]);
      if (o.follow && !this.subscription) {
        this.subscription = this.next;
        try { await this.call('subscribe_events', { event_type: 'state_changed' }); } catch (e) { this.subscription = 0; throw e; }
      }
      return trimEntities(states ?? [], areas ?? [], devices ?? [], registry ?? []);
    } finally { clearTimeout(timer); }
  }

  close(): void { try { this.ws?.close(); } catch { /* closed */ } this.ws = null; this.subscription = 0; this.handlers.clear(); }
}
