// Session opt-in and registered actions for controlling bound Home Assistant devices (task #82).
// A grant is a random token the browser gets from `enable`; it lives only in this process's memory (so a
// server restart drops it), is bound to one house, and expires after 30 minutes without use. `perform`
// refuses anything that is not a registered action on an entity the house binds, and everything while the
// live stream is down. Nothing is queued or retried; a repeated id is answered, never sent twice.
// Robots (#958, robot-control.ts) are switched on for themselves within a grant (`allowRobots`) and asked by a call of
// their own (`robot`): `perform`, which every tap uses, refuses them.

import { ENTRY_COVERS } from '../core/capabilities.ts';
import { CONTROL_SERVICES } from './client.ts';
import { checkedData, LIGHT_DATA, lightRefusal, type ServiceData } from './light-control.ts';
import { isEntityId, usedEntities } from './match.ts';
import { ROBOT_NO, robotData, robotMoves, robotRefusal, robotStops, type RobotAsk, type RobotFacts, type RobotHouse, type RobotNo, type RobotState } from './robot-control.ts';

export type Outcome = 'done' | 'denied' | 'timeout';
export interface ActionRequest extends ServiceData { kind: string }
/** `code`, of a robot's: why nothing was sent, or 'error': it was sent and Home Assistant answered with an error. */
export interface Answer { outcome: Outcome; reason?: string; id?: string; code?: RobotNo | 'off' | 'offline' | 'ended' | 'error' | 'refused' | 'facts' }
/** Robots in a session: switched on or not, and what of the house may then be asked. */
export interface RobotGrant extends RobotHouse { on: boolean }
export interface ControlSpec { domain: string; service: string; entities: string[]; /** what it may carry besides entity_id, when anything */ data?: string[] }

export const GRANT_IDLE_MS = 30 * 60_000;
const MAX_IDS = 200;

/** 24 random bytes as hex (Web Crypto: this module also runs in the editor inside Home Assistant's panel, #658). */
const randomHex = (): string => [...globalThis.crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The registry as action kinds: `light.toggle`, `light.turn_on`, `light.turn_off`. */
export const actionKinds = (): string[] => Object.entries(CONTROL_SERVICES).flatMap(([d, s]) => Object.keys(s).map((x) => `${d}.${x}`));

/** The entities of a house file that the dashboard may control: bound by a lamp or a device (`entity`), and
 *  covers only as a window's covering (`covering.entity`): never a garage door or a gate. A switch, fan, player or
 *  helper that also works a door (bound under an opening, #836) is not one: the way in is never moved from here. */
export function controllableEntities(raw: unknown): string[] {
  const out = new Set<string>();
  for (const [id, paths] of usedEntities(raw)) {
    const domain = id.slice(0, id.indexOf('.'));
    if (!CONTROL_SERVICES[domain] || domain === 'scene') continue;       // a scene goes by its area (scenes.ts), whatever names it
    const bound = (p: (string | number)[]) => p.length >= 3 && (p[p.length - 1] === 'entity' || (domain === 'light' && p[p.length - 2] === 'segments'))     // a strip's parts (#966)
      && (domain === 'cover' ? p[p.length - 2] === 'covering' && p.includes('openings') : p.includes('lamps') || p.includes('devices'));
    if (domain !== 'cover' && domain !== 'light' && paths.some((p) => p.includes('openings'))) continue;
    if (paths.some(bound)) out.add(id);
  }
  return [...out].sort();
}

export function specsFor(entities: string[]): ControlSpec[] {
  const specs: ControlSpec[] = [];
  for (const [domain, services] of Object.entries(CONTROL_SERVICES)) {
    const own = entities.filter((e) => e.startsWith(domain + '.'));
    if (own.length) for (const [service, data] of Object.entries(services)) specs.push({ domain, service, entities: own, ...(data.length ? { data: [...data] } : {}) });
  }
  return specs;
}

export interface ControlOptions {
  /** The bound, controllable entities of a house file as it is now; null when there is no such house. */
  houseEntities(house: string): string[] | null;
  /** Is the live stream for this house connected right now? */
  live(house: string): boolean;
  /** The configured instance's address now. A session ends when it is no longer the one it was started on. */
  instance?(): string | null;
  /** The device class Home Assistant gives an entity ('' without one); undefined when it has no state now. */
  deviceClass(entity: string): string | undefined;
  /** A lamp's state now; undefined without one. A colour, warmth or effect is checked against it (#965). */
  lamp?(entity: string): { state?: unknown; attributes?: Record<string, unknown> } | undefined;
  /** The scenes of the rooms of a house, read now (scenes.ts). Absent: no scene is run. */
  scenes?(house: string): Promise<string[]>;
  send(domain: string, service: string, data: ServiceData, timeoutMs: number): Promise<void>;
  /** Robots; absent: none is ever asked for anything. */
  robots?: {
    /** The vacuums, mowers and rooms' areas of a house file as it is now. */
    house(house: string): RobotHouse | null;
    state(entity: string): RobotState | undefined;
    /** Is there a connection at all? Enough for Pause and Stop, also when nothing was heard lately. */
    connected(house: string): boolean;
    facts(): Promise<RobotFacts>;
    /** The call, once. `moving`: a Go home that needed no yes. */
    send(a: RobotAsk, house: RobotHouse, o: { moving: boolean; timeoutMs: number }): Promise<void>;
  };
  now?: () => number;
  idleMs?: number;
  timeoutMs?: number;
}

interface Grant { house: string; instance: string | null; lastUsed: number; ids: Map<string, Promise<Answer>>; robots: boolean }

export function createControl(o: ControlOptions) {
  const now = o.now ?? Date.now, idleMs = o.idleMs ?? GRANT_IDLE_MS, timeoutMs = o.timeoutMs ?? 5000;
  const grants = new Map<string, Grant>();

  const instanceNow = () => o.instance?.() ?? null;
  function sweep() { for (const [k, g] of grants) if (now() - g.lastUsed >= idleMs || g.instance !== instanceNow()) grants.delete(k); }
  /** The live grant for a token (refreshing its idle time), or null. */
  function lookup(token: unknown, touch = true): Grant | null {
    sweep();
    if (typeof token !== 'string' || !token) return null;
    const g = grants.get(token) ?? null;
    if (g && touch) g.lastUsed = now();
    return g;
  }
  const denied = (reason: string, id?: string): Answer => ({ outcome: 'denied', reason, ...(id ? { id } : {}) });

  function parse(a: any): { kind: string; domain: string; service: string; data: ServiceData } | string {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return 'the action must be an object';
    const { kind, entity_id, ...rest } = a as Record<string, unknown>, odd = Object.keys(rest).find((k) => !LIGHT_DATA.includes(k));
    if (odd !== undefined) return `unknown action field '${odd.slice(0, 40)}'`;
    if (typeof kind !== 'string' || !actionKinds().includes(kind)) return 'this action is not registered';
    if (!isEntityId(entity_id)) return 'not an entity id';
    const [domain, service] = kind.split('.');
    if (!entity_id.startsWith(domain + '.')) return `${kind} does not apply to ${entity_id.slice(0, entity_id.indexOf('.'))} entities`;
    const data = checkedData(kind, CONTROL_SERVICES[domain][service], rest);
    return typeof data === 'string' ? data : { kind, domain, service, data: { entity_id, ...data } };
  }

  /** Why this scene is not run, asked just before it would be; null: it is one of the house's rooms'. */
  async function sceneRefusal(token: string, g: Grant, entity: string): Promise<string | null> {
    if (!o.scenes) return 'scenes are not run from here';
    let list: string[], timer: ReturnType<typeof setTimeout> | undefined;
    // not longer than half the time to answer: the page must never have given up on something that is then sent
    try { list = await Promise.race([o.scenes(g.house), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timeout')), timeoutMs / 2); })]); }
    catch { return 'the scenes could not be read from Home Assistant, so nothing is sent'; }
    finally { clearTimeout(timer); }
    if (!list.includes(entity)) return 'this scene is not in the area of a room in this house';
    if (lookup(token, false) !== g) return 'controls are not enabled any more, so nothing is sent';      // turned off meanwhile
    return o.live(g.house) ? null : 'not connected to Home Assistant: live state is down, so nothing is sent';
  }

  return {
    /** Starts a session for a house. The caller has checked the instance confirmation. null: no such house. */
    enable(house: string): { grant: string; house: string; expiresInMs: number; allowed: ControlSpec[] } | null {
      const entities = o.houseEntities(house);
      if (!entities) return null;
      for (const [k, g] of grants) if (g.house === house) grants.delete(k);     // one session per house
      const grant = randomHex();
      grants.set(grant, { house, instance: instanceNow(), lastUsed: now(), ids: new Map(), robots: false });
      return { grant, house, expiresInMs: idleMs, allowed: specsFor(entities) };
    },
    disable(token: unknown): boolean { const g = lookup(token, false); if (!g) return false; grants.delete(token as string); return true; },
    /** The session a token belongs to (does not extend it unless `touch`). */
    session(token: unknown, touch = false): { house: string; expiresAt: number } | null {
      const g = lookup(token, touch);
      return g ? { house: g.house, expiresAt: g.lastUsed + idleMs } : null;
    },
    get sessions() { sweep(); return grants.size; },

    /** The person's own switch for robots in this session; off at first, and gone with it. false: there is no session, or
     *  no robot in the house. */
    allowRobots(token: unknown, on: unknown): boolean {
      const g = lookup(token);
      if (!g || typeof on !== 'boolean' || (on && !o.robots?.house(g.house)?.entities.length)) return false;
      g.robots = on;
      return true;
    },
    robots(token: unknown): RobotGrant | null {
      const g = lookup(token, false), h = g && o.robots?.house(g.house);
      return h ? { on: g!.robots, entities: h.entities, areas: h.areas } : null;
    },

    /** Asks a robot for something: {kind: 'vacuum.start', entity_id, cleaning_area_id?, confirmed?}. A start needs its own
     *  `confirmed: true` each time; nothing remembers one. */
    async robot(token: unknown, action: unknown, id: unknown): Promise<Answer> {
      if (typeof id !== 'string' || !/^[\w.:-]{1,64}$/.test(id)) return denied('send an id of 1 to 64 letters, digits or - _ . :');
      const no = (code: NonNullable<Answer['code']>, reason = ROBOT_NO[code as RobotNo]): Answer => ({ ...denied(reason, id), code });
      const g = lookup(token), r = o.robots;
      if (!g || !r) return no('ended', 'controls are not enabled for this session (or the session expired)');
      if (!g.robots) return no('off', 'robots are not switched on in this session');
      const dup = g.ids.get(id);
      if (dup) return { ...(await dup), id };                                    // a double send: answered, not sent again
      if (!action || typeof action !== 'object' || Array.isArray(action)) return no('data', 'the action must be an object');
      const { kind, confirmed, ...given } = action as Record<string, unknown>, [domain = '', service = '', more] = String(kind).split('.');
      if (more !== undefined || (confirmed !== undefined && typeof confirmed !== 'boolean')) return no('service');
      const house = r.house(g.house), data = robotData(domain, service, given);
      if (!house) return no('unbound');
      const ask: RobotAsk = { domain, service, data: (data ?? given) as RobotAsk['data'], ...(confirmed ? { confirmed: true } : {}) };
      const check = (f?: RobotFacts) => robotRefusal(ask, house, data ? r.state(data.entity_id) : undefined, now(), f), first = check();
      if (first) return no(first);
      const online = () => (robotStops(service) ? r.connected(g.house) : o.live(g.house)), OFF = 'not connected to Home Assistant, so nothing is sent';
      if (!online()) return no('offline', OFF);
      const run = (async (): Promise<Answer> => {
        if (service === 'clean_area') {
          let facts: RobotFacts, timer: ReturnType<typeof setTimeout> | undefined;
          // not longer than half the time to answer, as for a scene: a page that has given up must not see it start
          try { facts = await Promise.race([r.facts(), new Promise<never>((_, x) => { timer = setTimeout(() => x(new Error('timeout')), timeoutMs / 2); })]); }
          catch { return no('facts', 'which rooms the vacuum can be sent to could not be read from Home Assistant, so nothing is sent'); }
          finally { clearTimeout(timer); }
          // meanwhile the session, the switch, the house file, the machine or the connection may have changed
          if (lookup(token, false) !== g) return no('ended', 'controls are not enabled any more, so nothing is sent');
          if (!g.robots) return no('off', 'robots are not switched on in this session');
          const h = r.house(g.house), why = h ? robotRefusal(ask, h, r.state(data!.entity_id), now(), facts) : 'unbound';
          if (why) return no(why);
          if (!online()) return no('offline', OFF);
        }
        try { await r.send(ask, house, { moving: robotMoves(r.state(data!.entity_id), now()), timeoutMs }); return { outcome: 'done', id }; }
        catch (e) {
          const code = (e as any)?.code;
          return code === 'timeout' ? { outcome: 'timeout', reason: 'Home Assistant did not answer in time: the machine may have started', id }
            : code === 'refused' ? no('refused', String((e as Error).message)) : no('error', 'Home Assistant answered with an error');
        }
      })();
      g.ids.set(id, run);
      if (g.ids.size > MAX_IDS) g.ids.delete(g.ids.keys().next().value!);
      return run;
    },

    async perform(token: unknown, action: unknown, id: unknown): Promise<Answer> {
      if (typeof id !== 'string' || !/^[\w.:-]{1,64}$/.test(id)) return denied('send an id of 1 to 64 letters, digits or - _ . :');
      const g = lookup(token);
      if (!g) return denied('controls are not enabled for this session (or the session expired)', id);
      const p = parse(action);
      if (typeof p === 'string') return denied(p, id);
      const entities = o.houseEntities(g.house);
      if (!entities) return denied('the house is not open on the server', id);
      if (p.domain !== 'scene' && !entities.includes(p.data.entity_id)) return denied(`${p.data.entity_id} is not bound in house '${g.house.slice(0, 40)}'`, id);
      const dup = g.ids.get(id);
      if (dup) return { ...(await dup), id };                                    // a double send: answered, not sent again
      if (!o.live(g.house)) return denied('not connected to Home Assistant: live state is down, so nothing is sent', id);
      if (p.domain === 'cover') {
        // whatever the house file says: a way into the home is never moved from here (#479)
        const cls = o.deviceClass(p.data.entity_id);
        if (cls === undefined) return denied('Home Assistant has no state for this cover, so nothing is sent', id);
        if (ENTRY_COVERS.includes(cls)) return denied(`this cover is a ${cls}: it is not moved from here`, id);
      }
      if (p.domain === 'light') { const why = lightRefusal(p.data, o.lamp?.(p.data.entity_id)); if (why) return denied(why, id); }
      const run = (async (): Promise<Answer> => {
        if (p.domain === 'scene') { const why = await sceneRefusal(token as string, g, p.data.entity_id); if (why) return denied(why, id); }
        try { await o.send(p.domain, p.service, p.data, timeoutMs); return { outcome: 'done', id }; }
        catch (e) { return (e as any)?.code === 'timeout' ? { outcome: 'timeout', reason: 'Home Assistant did not answer in time', id } : denied('Home Assistant refused or could not run the command', id); }
      })();
      g.ids.set(id, run);
      if (g.ids.size > MAX_IDS) g.ids.delete(g.ids.keys().next().value!);
      return run;
    },
  };
}
