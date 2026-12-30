// Live states through Home Assistant's panel (#658): the panel's side of {op: 'watch'}, pure. The integration's panel
// (ha-home-studio frontend/home-studio-panel.js) holds `hass` and does the same in plain JavaScript: keep the two
// alike. The browser test's stand-in panel (test/browser/ha-live-panel.ts) runs this module itself.
//
//   editor -> panel  {hs: 'req', id, op: 'watch', watch, entities: ['light.a', 'sun.sun', 'weather.*']}
//                    -> {entities: [state…], missing: [id…]}: the snapshot; the watch replaces any earlier one
//   panel -> editor  {hs: 'states', watch, changed: [state…], removed: [id…]}   at most once per `throttleMs`
//   panel -> editor  {hs: 'states', watch, status: 'disconnected'}              Home Assistant's socket was lost
//   panel -> editor  {hs: 'states', watch, status: 'resynced', snapshot: {entities, missing}}   and is back
//   editor -> panel  {hs: 'req', id, op: 'unwatch', watch}                       stops it (so does leaving the panel)
//   editor -> panel  {hs: 'req', id, op: 'service', domain, service, data}       hass.callService, admins only, and only
//                    the registered services (CONTROL_SERVICES) on a watched entity
//   editor -> panel  {… op: 'service', robots: true, confirmed?, domain, service, data}   a vacuum or a mower (#958), only when
//                    `features` has 'robots': hostRobotRefusal (robot-control.ts) with the published house, not serviceAllowed
//
// A state is {entity_id, state, attributes, last_changed, last_updated}, as hass.states holds it. Changes are found by
// comparing hass.states as each `set hass` brings it (Home Assistant replaces the object of every state that changed),
// so no subscription of its own is opened and nothing is left behind when the panel goes.

import { CONTROL_SERVICES } from './client.ts';
import { checkedData, lightRefusal } from './light-control.ts';

export interface HassState { entity_id: string; state: string; attributes?: Record<string, unknown>; last_changed?: string; last_updated?: string }
export type HassStates = Record<string, HassState | undefined>;
export interface WatchScope { exact: Set<string>; domains: Set<string> }

/** Domains that may be watched whole (`weather.*`): what the dashboard picks by itself, as the dev server allows. */
export const WATCH_DOMAINS = new Set(['weather', 'person', 'sun']);
export const MAX_WATCH = 600;
export const THROTTLE_MS = 250;
const ENTITY_ID = /^[a-z_][a-z0-9_]*\.[a-z0-9_]+$/;

/** The entities a watch names. Throws a message on anything else. */
export function watchScope(list: unknown): WatchScope {
  if (!Array.isArray(list)) throw new Error('entities must be a list');
  if (list.length > MAX_WATCH) throw new Error(`too many entities (at most ${MAX_WATCH})`);
  const exact = new Set<string>(), domains = new Set<string>();
  for (const x of list) {
    const m = typeof x === 'string' ? /^([a-z_]+)\.\*$/.exec(x) : null;
    if (m && WATCH_DOMAINS.has(m[1]!)) domains.add(m[1]!);
    else if (typeof x === 'string' && ENTITY_ID.test(x)) exact.add(x);
    else throw new Error(`'${String(x).slice(0, 60)}' is not an entity id`);
  }
  return { exact, domains };
}

export const inScope = (s: WatchScope, id: string): boolean => s.exact.has(id) || s.domains.has(id.slice(0, id.indexOf('.')));

/** Only what the editor uses of a state (not its context). */
export const plain = (s: HassState): HassState =>
  ({ entity_id: s.entity_id, state: s.state, attributes: s.attributes ?? {}, last_changed: s.last_changed, last_updated: s.last_updated });

/** The watched states now, sorted, and the exact ids Home Assistant does not have. */
export function snapshotOf(scope: WatchScope, states: HassStates): { entities: HassState[]; missing: string[] } {
  const entities: HassState[] = [];
  for (const [id, s] of Object.entries(states)) if (s && inScope(scope, id)) entities.push(plain(s));
  entities.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
  return { entities, missing: [...scope.exact].filter((id) => !states[id]).sort() };
}

/** Which watched entities changed or went between two hass.states. A state object Home Assistant kept is the same
 *  state; a new object with the same state and last_updated (a copy) is too. */
export function diffStates(scope: WatchScope, before: HassStates, after: HassStates): { changed: string[]; removed: string[] } {
  const changed: string[] = [], removed: string[] = [];
  for (const [id, s] of Object.entries(after)) {
    if (!s || !inScope(scope, id)) continue;
    const was = before[id];
    if (was === s) continue;
    if (was && was.state === s.state && was.last_updated === s.last_updated && was.last_changed === s.last_changed) continue;
    changed.push(id);
  }
  for (const [id, s] of Object.entries(before)) if (s && !after[id] && inScope(scope, id)) removed.push(id);
  return { changed: changed.sort(), removed: removed.sort() };
}

export interface Timers { set(f: () => void, ms: number): unknown; clear(h: unknown): void; now(): number }
const realTimers: Timers = { set: (f, ms) => setTimeout(f, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() };

export interface StateWatch {
  readonly watch: string;
  readonly scope: WatchScope;
  /** The answer to the watch request; remembers `states` as what the editor has. */
  start(states: HassStates): { entities: HassState[]; missing: string[] };
  /** Each `set hass`: queues what changed, sent at most once per throttle. `connected` false: the socket was lost. */
  update(states: HassStates, connected?: boolean): void;
  stop(): void;
}

/** One watch: a scope, the states last told, and a throttle that sends the latest of every changed entity. */
export function createStateWatch(o: { watch: string; entities: unknown; post(m: unknown): void; throttleMs?: number; timers?: Timers }): StateWatch {
  const scope = watchScope(o.entities), timers = o.timers ?? realTimers, throttleMs = o.throttleMs ?? THROTTLE_MS;
  let told: HassStates = {}, latest: HassStates = {}, connected = true, stopped = false, timer: unknown = null, lastSent = -Infinity;
  const changed = new Set<string>(), removed = new Set<string>();

  const flush = () => {
    timer = null;
    if (stopped || !connected || (!changed.size && !removed.size)) return;
    lastSent = timers.now();
    const c = [...changed].sort().flatMap((id) => (latest[id] ? [plain(latest[id]!)] : []));
    const r = [...removed].filter((id) => !latest[id]).sort();
    changed.clear(); removed.clear();
    told = latest;
    if (c.length || r.length) o.post({ hs: 'states', watch: o.watch, changed: c, removed: r });
  };
  const schedule = () => {
    if (timer !== null || stopped) return;
    timer = timers.set(flush, Math.max(0, lastSent + throttleMs - timers.now()));
  };

  return {
    watch: o.watch, scope,
    start(states) { told = latest = states; return snapshotOf(scope, states); },
    update(states, isConnected = true) {
      if (stopped) return;
      if (!isConnected) {
        latest = states;
        if (connected) { connected = false; changed.clear(); removed.clear(); o.post({ hs: 'states', watch: o.watch, status: 'disconnected' }); }
        return;
      }
      if (!connected) {
        // back: everything again, since anything may have changed meanwhile
        connected = true; told = latest = states; changed.clear(); removed.clear();
        if (timer !== null) { timers.clear(timer); timer = null; }
        o.post({ hs: 'states', watch: o.watch, status: 'resynced', snapshot: snapshotOf(scope, states) });
        return;
      }
      const d = diffStates(scope, told, states);
      latest = states;
      for (const id of d.changed) { changed.add(id); removed.delete(id); }
      for (const id of d.removed) { removed.add(id); changed.delete(id); }
      if (changed.size || removed.size) schedule();
    },
    stop() { stopped = true; if (timer !== null) timers.clear(timer); timer = null; changed.clear(); removed.clear(); },
  };
}

/** May the panel call this service? Only the registered ones, on one entity of the watch and of the service's own domain,
 *  with no data but what light-control.ts checks. `states` (hass.states): a lamp's colour, warmth or effect must be one it
 *  has now (#965), and a scene must exist; the editor has checked that it is in the area of one of the house's rooms. */
export function serviceAllowed(scope: WatchScope | null, domain: unknown, service: unknown, data: unknown, states: HassStates = {}): string | null {
  if (typeof domain !== 'string' || typeof service !== 'string') return 'name the domain and the service';
  const fields = CONTROL_SERVICES[domain]?.[service];
  if (!fields) return `${domain}.${service} is not a service Home Studio calls`;
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || typeof d.entity_id !== 'string' || !d.entity_id.startsWith(domain + '.')) return `${domain}.${service} needs one ${domain} entity`;
  const { entity_id, ...given } = d as { entity_id: string }, clean = checkedData(`${domain}.${service}`, fields, given);
  if (typeof clean === 'string') return clean;
  if (domain === 'scene') return ENTITY_ID.test(entity_id) && Object.hasOwn(states, entity_id) ? null : 'Home Assistant has no such scene';
  if (!scope || !inScope(scope, d.entity_id)) return `${d.entity_id} is not shown live`;
  return domain === 'light' ? lightRefusal(clean, states[d.entity_id]) : null;
}

/** HA's compressed history/history_during_period answer as {entity_id: [{state, at}]} (the dev server's GET
 *  /api/ha/history, and Live's playback through the panel). */
export function historyFrom(r: any, ids: string[]): Record<string, { state: string; at: string }[]> {
  const out: Record<string, { state: string; at: string }[]> = {};
  for (const id of ids) {
    out[id] = (Array.isArray(r?.[id]) ? r[id] : []).map((x: any) => {
      const t = x.lu ?? x.lc ?? x.last_updated ?? x.last_changed;
      return { state: String(x.s ?? x.state ?? ''), at: typeof t === 'number' ? new Date(t * 1000).toISOString() : String(t ?? '') };
    });
  }
  return out;
}
