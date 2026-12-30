// Render · Live inside Home Assistant's panel (#658). There is no dev server there: the panel holds `hass` and answers
// over the panel protocol (src/ha/panel-channel.ts; its side: src/ha/panel-live.ts and ha-home-studio's
// home-studio-panel.js). This file gives Live the same two objects the dev server's endpoints give elsewhere:
//
// - createPanelLive: a state source like ha-live.ts's ({snapshot, subscribe, status} and the connection), fed by a
//   watch of the house's entities: the snapshot, then the changes the panel pushes.
// - createPanelActions: the control opt-in like ha-actions.ts's, with the dev server's rules run in this page
//   (src/ha/control.ts: only registered actions on entities the open house binds, nothing while the states are not
//   live, never a garage door or a gate, nothing queued or retried), the service sent with hass.callService by the
//   panel. Only Home Assistant administrators may enable it; anyone else observes.
//
// - panelEnergy: what the energy layer asks (#988): the Energy settings once, and a watch of its own beside Live's.
// What a robot or a price service answers (#951, #988) comes through the panel's `reads`: this page names the keys, the
// panel decides (src/ha/panel-reads.ts). Only a panel that lists 'reads' among its features is asked.
//
// No token ever reaches this page: the panel's session does everything.

import { trimEntities } from '../ha/client.ts';
import { actionOf } from '../ha/light-control.ts';
import { houseScenes, type RoomScene } from '../ha/scenes.ts';
import { placesFrom, placesMessage, type Places } from '../ha/places.ts';
import type { ActionResult, ActionSpec, StateEvent } from '../viewer/contract.ts';
import { followedState } from '../ha/live.ts';
import type { ReadResult } from '../ha/response-poll.ts';
import { readKey } from '../core/response-services.ts';
import type { PanelReadsAnswer } from '../ha/panel-reads.ts';
import { sourcesFromPrefs, type EnergySources } from '../core/energy-model.ts';
import { controllableEntities, createControl } from '../ha/control.ts';
import { historyFrom, type HassState } from '../ha/panel-live.ts';
import { HostError, type HostOp } from '../ha/panel-channel.ts';
import { DASHBOARD_ENTITIES, sourceStatus, type HaLive, type HaState, type LiveStatus } from './ha-live.ts';
import { NO_ROBOTS, robotAction, type ControlInfo, type EnableResult, type HaActions, type RobotResult } from './ha-actions.ts';
import { robotFacts, robotHouse, type RobotFacts } from '../ha/robot-control.ts';
import { t } from './i18n.ts';

export type Request = <T = any>(op: HostOp, body?: Record<string, unknown>, timeoutMs?: number) => Promise<T>;
export type OnPush = (cb: (m: any) => void) => () => void;

export interface PanelLiveOptions { request: Request; onPush: OnPush; always?: string[]; retryMs?: number; timeoutMs?: number;
  /** the energy layer's own watch, beside Live's: only for a panel that lists 'reads' (an older one has one watch) */
  part?: 'energy';
  /** does the panel take `reads`? */
  reads?: () => Promise<boolean> }

/** Live states from the panel's watch. Same interface as createHaLive. */
export function createPanelLive(o: PanelLiveOptions): HaLive {
  const always = o.always ?? DASHBOARD_ENTITIES, retryMs = o.retryMs ?? 3000, timeoutMs = o.timeoutMs ?? 15_000;
  const listeners = new Set<(e: StateEvent) => void>();
  const tag = Math.random().toString(36).slice(2, 8);
  let states: Record<string, HaState> = {}, missing: string[] = [];
  let status: LiveStatus = 'connecting', reason: string | null = null;
  let key = '', ids: string[] = [], watch: string | null = null, n = 0, closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const part = o.part ? { part: o.part } : {}, dataListeners = new Set<(r: ReadResult) => void>();
  let house = '', asked: string[] = [], told = false, up = false, answers: Record<string, { at: string; response?: unknown }> = {};

  const emit = (e: StateEvent) => { for (const cb of [...listeners]) { try { cb(e); } catch { /* a listener's error is its own */ } } };
  const setStatus = (s: LiveStatus, why?: string) => {
    if (s === status && (why ?? null) === reason) return;
    status = s; reason = why ?? null;
    emit({ changed: {}, removed: [], status: sourceStatus(s) });
  };
  const replace = (snap: { entities?: HassState[]; missing?: string[] }) => {
    const gone = Object.keys(states);
    states = {};
    for (const s of snap.entities ?? []) states[s.entity_id] = followedState(s);
    missing = snap.missing ?? [];
    emit({ changed: { ...states }, removed: gone.filter((id) => !states[id]), status: sourceStatus(status) });
  };
  const unwatch = () => {
    if (retry) clearTimeout(retry);
    retry = null;
    if (watch) void o.request('unwatch', { watch, ...part }, 5000).catch(() => {});      // and what it asked for with it
    watch = null; up = told = false;
  };
  const heard = (r: ReadResult) => {
    if (r.response !== undefined) { answers = { ...answers, [r.key]: { at: r.at, response: r.response } }; emit({ changed: {}, removed: [], status: sourceStatus(status) }); }
    for (const cb of [...dataListeners]) { try { cb(r); } catch { /* a listener's error is its own */ } }
  };
  /** Tells the panel what this watch asks for now. A panel that does not take it is as before: no maps, no hours ahead. */
  async function ask(): Promise<void> {
    const me = watch, list = asked, still = () => me === watch && list === asked && up && !closed;
    if (!me || !up || (!list.length && !told) || !await o.reads?.().catch(() => false) || !still()) return;
    told = true;
    const r = await o.request<PanelReadsAnswer>('reads', { watch: me, reads: list }, timeoutMs).catch(() => null);
    if (still()) for (const x of r?.refused ?? []) heard({ key: x.key, at: new Date().toISOString(), error: x.why, ...(x.code ? { code: x.code } : {}) });
  }

  async function open(): Promise<void> {
    const me = watch = `${tag}-${++n}`;
    try {
      const snap = await o.request<{ entities: HassState[]; missing: string[] }>('watch', { watch: me, entities: ids, ...part }, timeoutMs);
      if (me !== watch || closed) return;
      status = 'connected'; reason = null;
      up = true;
      replace(snap);
      void ask();
    } catch (e) {
      if (me !== watch || closed) return;
      const code = (e as HostError).code;
      // a panel too old to watch: retrying will not help (the start card says to update the integration)
      if (code === 'unknown') { setStatus('disconnected', 'old-panel'); return; }
      setStatus('disconnected', code === 'not_ready' ? 'not-ready' : code === 'timeout' ? 'no-answer' : 'refused');
      retry = setTimeout(() => { retry = null; if (me === watch && !closed) void open(); }, retryMs);
    }
  }

  const offPush = o.onPush((m) => {
    if (m?.hs === 'read') {
      if (watch && m.watch === watch && !closed && asked.includes(m.key)) heard({ key: m.key, at: String(m.at), ...(m.error !== undefined ? { error: String(m.error) } : { response: m.response }) });
      return;
    }
    if (m?.hs !== 'states' || !watch || m.watch !== watch || closed) return;
    if (m.status === 'disconnected') { setStatus('disconnected', 'closed'); return; }
    if (m.status === 'resynced') { status = 'resynced'; reason = null; replace(m.snapshot ?? {}); return; }
    const changed: Record<string, HaState> = {};
    for (const s of Array.isArray(m.changed) ? m.changed : []) if (typeof s?.entity_id === 'string') changed[s.entity_id] = states[s.entity_id] = followedState(s);
    const removed: string[] = (Array.isArray(m.removed) ? m.removed : []).filter((id: unknown) => typeof id === 'string' && id in states);
    for (const id of removed) delete states[id];
    if (Object.keys(changed).length || removed.length) emit({ changed, removed, status: sourceStatus(status) });
  });

  return {
    snapshot: () => ({ ...states }),
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    answers: () => answers,
    onData(cb) { dataListeners.add(cb); return () => { dataListeners.delete(cb); }; },
    get status() { return sourceStatus(status); },
    get connection() { return status; },
    get reason() { return reason; },
    get missing() { return [...missing]; },
    setScope(h, entities, reads = []) {
      if (closed) return;
      const wanted = [...new Set(reads.map(readKey))].sort(), other = wanted.join() !== asked.join();
      if (h !== house) answers = {};
      else if (other) answers = Object.fromEntries(Object.entries(answers).filter(([k]) => wanted.includes(k)));
      if (other) asked = wanted;
      house = h;
      const next = [...new Set([...always, ...entities])].sort();
      const k = `${h}\n${next.join(',')}`;
      if (k === key) { if (other) void ask(); return; }      // only what is asked changed: the watch goes on
      key = k; ids = next;
      unwatch();
      if (Object.keys(states).length) {       // never the old house's or an old binding's states under the new scope
        const gone = Object.keys(states);
        states = {}; missing = [];
        emit({ changed: {}, removed: gone, status: 'disconnected' });
      }
      status = 'connecting'; reason = null;
      emit({ changed: {}, removed: [], status: 'disconnected' });
      void open();
    },
    close() { closed = true; unwatch(); offPush(); states = {}; missing = []; status = 'disconnected'; reason = 'closed'; listeners.clear(); dataListeners.clear(); },
  };
}

/** The instance address as the person may type it (no trailing slash; any case of the host). */
function normalized(url: string): string {
  try { const u = new URL(url.trim()); return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`; } catch { return ''; }
}

export interface PanelActionsOptions {
  request: Request;
  /** the states the commands are checked against (control only while they are live) */
  states: HaLive;
  /** the house file as it is open in the editor now (its bindings decide what may be controlled) */
  raw: () => unknown;
  /** this Home Assistant's address (the page's own origin) */
  instance: string;
  waitMs?: number;
}

/** Control through the panel: hass.callService. Same interface as createHaActions. */
export function createPanelActions(o: PanelActionsOptions): HaActions {
  const listeners = new Set<() => void>();
  let grant: string | null = null, allowed: ActionSpec[] = [];
  let admin: boolean | null = null;
  const entities = (): string[] => { try { return controllableEntities(o.raw()); } catch { return []; } };
  const control = createControl({
    houseEntities: () => entities(),
    live: () => o.states.status === 'live',
    instance: () => o.instance,
    deviceClass: (id) => { const s = o.states.snapshot()[id]; return s ? String(s.attributes?.device_class ?? '') : undefined; },
    lamp: (id) => o.states.snapshot()[id],
    scenes: async () => (await panelScenes(o.request, o.raw())).map((s) => s.entity),
    async send(domain, service, data, timeoutMs) {
      try { await o.request('service', { domain, service, data }, timeoutMs + 1000); }
      catch (e) { throw (e as HostError).code === 'timeout' ? Object.assign(new Error('timeout'), { code: 'timeout' }) : e; }
    },
    robots: {
      house: () => { try { return robotHouse(o.raw()); } catch { return null; } },
      state: (id) => o.states.snapshot()[id],
      connected: () => o.states.status === 'live' || o.states.status === 'stale',
      facts: () => panelRobotFacts(o.request),
      // the panel asks again itself, by the published house (hostRobotRefusal); one that knows no robots refuses them all
      async send(a, _house, { timeoutMs }) {
        try { await o.request('service', { domain: a.domain, service: a.service, data: a.data, robots: true, ...(a.confirmed ? { confirmed: true } : {}) }, timeoutMs + 1000); }
        catch (e) { const code = (e as HostError).code; throw Object.assign(new Error((e as Error).message), { code: code === 'timeout' ? 'timeout' : code === 'refused' || code === 'not_admin' ? 'refused' : 'error' }); }
      },
    },
    timeoutMs: o.waitMs ?? 5000,
  });
  const hasRobots = () => { try { return robotHouse(o.raw()).entities.length > 0; } catch { return false; } };
  const changed = () => { for (const cb of [...listeners]) { try { cb(); } catch { /* the listener's own error */ } } };
  const reset = () => { if (grant || allowed.length) { if (grant) control.disable(grant); grant = null; allowed = []; changed(); } };
  const isAdmin = async (): Promise<boolean> => {
    if (admin !== null) return admin;
    try { admin = !!(await o.request<{ is_admin?: boolean }>('user', {}, 10_000))?.is_admin; } catch { return false; }
    return admin;
  };
  const NOT_ADMIN = t('Only Home Assistant administrators can control devices from Home Studio.');

  return {
    get allowed() { return allowed; },
    get enabled() { return !!grant; },
    get instance() { return o.instance; },
    get robots() { return (grant && control.robots(grant)) || NO_ROBOTS; },
    async allowRobots(on) {
      if (!grant || (on && !await isAdmin())) return false;
      const ok = control.allowRobots(grant, on);
      changed();
      return ok;
    },
    async robot(a): Promise<RobotResult> {
      if (!grant) return { outcome: 'denied', code: 'ended' };
      const r = await control.robot(grant, robotAction(a), globalThis.crypto.randomUUID());
      if (r.code === 'ended') reset();
      return { outcome: r.outcome, ...(r.code ? { code: r.code } : {}) };
    },
    async info(): Promise<ControlInfo> {
      if (!await isAdmin()) return { available: false, instance: o.instance, why: NOT_ADMIN };
      if (!entities().length && !hasRobots()) return { available: false, instance: o.instance, why: t('This house binds no lights or window coverings, so nothing here can be controlled.') };
      return { available: true, instance: o.instance };
    },
    async enable(house, confirm): Promise<EnableResult> {
      if (!await isAdmin()) return { ok: false, error: NOT_ADMIN };
      if (!normalized(confirm) || normalized(confirm) !== normalized(o.instance)) return { ok: false, error: t('type the instance address to confirm: {url}', { url: o.instance }) };
      const s = control.enable(house);
      if (!s) return { ok: false, error: t('nothing here can be controlled') };
      grant = s.grant; allowed = s.allowed;
      changed();
      return { ok: true, instance: o.instance, expiresInMs: s.expiresInMs };
    },
    async disable() { reset(); },
    async refresh() { if (grant && !control.session(grant)) reset(); },
    onChange(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async perform(a): Promise<ActionResult> {
      if (!grant) return 'denied';
      const r = await control.perform(grant, actionOf(a), globalThis.crypto.randomUUID());
      if (r.outcome === 'denied' && /session|enabled/.test(String(r.reason ?? ''))) reset();
      return r.outcome;
    },
  };
}

/** Does this panel do these? Asked once. */
export function panelFeatures(request: Request): (name: string) => Promise<boolean> {
  let p: Promise<string[]> | null = null;
  return async (name) => (await (p ??= request<{ features?: string[] }>('features', {}, 10_000).then((f) => f?.features ?? [], () => { p = null; return []; }))).includes(name);
}
export const panelAdmin = (request: Request): Promise<boolean> => request<{ is_admin?: boolean }>('user', {}, 10_000).then((u) => u?.is_admin === true, () => false);

/** The energy layer inside the panel (#988): Home Assistant's Energy settings, read once and only for an administrator, and
 *  a watch of its own for the sensors the house does not bind, with the prices of the day. `live` is null for a panel that
 *  has only one watch, and for anyone else: then the layer shows what the house file says, as before. */
export function panelEnergy(request: Request, onPush: OnPush): { settings(): Promise<EnergySources | null>; live(): HaLive | null; homePrice: true } {
  const has = panelFeatures(request);
  let beside = false;
  return {
    homePrice: true,
    async settings() {
      if (!await panelAdmin(request)) { beside = false; return null; }
      beside = await has('reads');
      // refused, or the Energy dashboard was never set up: the house file alone
      return request('ws', { msg: { type: 'energy/get_prefs' } }, 10_000).then(sourcesFromPrefs, () => null);
    },
    live: () => (beside ? createPanelLive({ request, onPush, always: [], part: 'energy', reads: () => has('reads') }) : null),
  };
}

/** Can vacuums be sent to rooms, and which areas are theirs (#958), read now. */
export async function panelRobotFacts(request: Request): Promise<RobotFacts> {
  const ask = (type: string) => request('ws', { msg: { type } }, 10_000), [services, rows] = await Promise.all([ask('get_services'), ask('config/entity_registry/list')]);
  return robotFacts(services, rows);
}

/** The scenes in the areas of the house's rooms (#965), read now. */
export async function panelScenes(request: Request, raw: unknown): Promise<RoomScene[]> {
  const ask = (type: string) => request<any[]>('ws', { msg: { type } }, 10_000);
  const [states, areas, devices, registry] = await Promise.all(['get_states', 'config/area_registry/list', 'config/device_registry/list', 'config/entity_registry/list'].map(ask));
  return houseScenes(raw, trimEntities((states ?? []).filter((s) => String(s?.entity_id).startsWith('scene.')), areas ?? [], devices ?? [], registry ?? []).entities);
}

/** Home Assistant's name and time zone, for Live's status. */
export async function panelInstance(request: Request, url: string): Promise<{ url: string; name: string | null; timeZone: string | null } | null> {
  try {
    const c = await request<{ location_name?: string; time_zone?: string }>('ws', { msg: { type: 'get_config' } }, 10_000);
    return { url, name: c?.location_name || null, timeZone: c?.time_zone || null };
  } catch { return { url, name: null, timeZone: null }; }
}

/** Where trackers have been, through the panel (#950). */
export async function panelPlaces(request: Request, ids: string[], start: string, end: string): Promise<Places> {
  return placesFrom(await request('ws', { msg: placesMessage(ids, start, end) }, 30_000), ids);
}

/** Recorded history through the panel (history/history_during_period), as GET /api/ha/history answers it. */
export async function panelHistory(request: Request, ids: string[], start: string, end: string): Promise<Record<string, { state: string; at: string }[]>> {
  const r = await request('ws', { msg: { type: 'history/history_during_period', start_time: start, end_time: end, entity_ids: ids, minimal_response: true, no_attributes: true } }, 30_000);
  return historyFrom(r, ids);
}
