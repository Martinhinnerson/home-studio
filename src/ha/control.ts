// Session opt-in and registered actions for controlling bound Home Assistant devices (task #82).
// A grant is a random token the browser gets from `enable`; it lives only in this process's memory (so a
// server restart drops it), is bound to one house, and expires after 30 minutes without use. `perform`
// refuses anything that is not a registered action on an entity the house binds, and everything while the
// live stream is down. Nothing is queued or retried; a repeated id is answered, never sent twice.

import { ENTRY_COVERS } from '../core/capabilities.ts';
import { CONTROL_SERVICES } from './client.ts';
import { isEntityId, usedEntities } from './match.ts';

export type Outcome = 'done' | 'denied' | 'timeout';
export interface ActionRequest { kind: string; entity_id: string; brightness?: number }
export interface Answer { outcome: Outcome; reason?: string; id?: string }
export interface ControlSpec { domain: string; service: string; entities: string[] }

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
    if (!CONTROL_SERVICES[domain]) continue;
    const bound = (p: (string | number)[]) => p.length >= 3 && p[p.length - 1] === 'entity'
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
    if (own.length) for (const service of Object.keys(services)) specs.push({ domain, service, entities: own });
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
  send(domain: string, service: string, data: { entity_id: string; brightness?: number }, timeoutMs: number): Promise<void>;
  now?: () => number;
  idleMs?: number;
  timeoutMs?: number;
}

interface Grant { house: string; instance: string | null; lastUsed: number; ids: Map<string, Promise<Answer>> }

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

  function parse(a: any): { kind: string; domain: string; service: string; data: { entity_id: string; brightness?: number } } | string {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return 'the action must be an object';
    const { kind, entity_id, brightness, ...rest } = a as Record<string, unknown>;
    if (Object.keys(rest).length) return `unknown action field '${Object.keys(rest)[0].slice(0, 40)}'`;
    if (typeof kind !== 'string' || !actionKinds().includes(kind)) return 'this action is not registered';
    if (!isEntityId(entity_id)) return 'not an entity id';
    const [domain, service] = kind.split('.');
    if (!entity_id.startsWith(domain + '.')) return `${kind} does not apply to ${entity_id.slice(0, entity_id.indexOf('.'))} entities`;
    const data: { entity_id: string; brightness?: number } = { entity_id };
    if (brightness !== undefined) {
      if (!CONTROL_SERVICES[domain][service].includes('brightness')) return `${kind} takes no brightness`;
      if (typeof brightness !== 'number' || !Number.isInteger(brightness) || brightness < 0 || brightness > 255) return 'brightness must be a whole number from 0 to 255';
      data.brightness = brightness;
    }
    return { kind, domain, service, data };
  }

  return {
    /** Starts a session for a house. The caller has checked the instance confirmation. null: no such house. */
    enable(house: string): { grant: string; house: string; expiresInMs: number; allowed: ControlSpec[] } | null {
      const entities = o.houseEntities(house);
      if (!entities) return null;
      for (const [k, g] of grants) if (g.house === house) grants.delete(k);     // one session per house
      const grant = randomHex();
      grants.set(grant, { house, instance: instanceNow(), lastUsed: now(), ids: new Map() });
      return { grant, house, expiresInMs: idleMs, allowed: specsFor(entities) };
    },
    disable(token: unknown): boolean { const g = lookup(token, false); if (!g) return false; grants.delete(token as string); return true; },
    /** The session a token belongs to (does not extend it unless `touch`). */
    session(token: unknown, touch = false): { house: string; expiresAt: number } | null {
      const g = lookup(token, touch);
      return g ? { house: g.house, expiresAt: g.lastUsed + idleMs } : null;
    },
    get sessions() { sweep(); return grants.size; },

    async perform(token: unknown, action: unknown, id: unknown): Promise<Answer> {
      if (typeof id !== 'string' || !/^[\w.:-]{1,64}$/.test(id)) return denied('send an id of 1 to 64 letters, digits or - _ . :');
      const g = lookup(token);
      if (!g) return denied('controls are not enabled for this session (or the session expired)', id);
      const p = parse(action);
      if (typeof p === 'string') return denied(p, id);
      const entities = o.houseEntities(g.house);
      if (!entities) return denied('the house is not open on the server', id);
      if (!entities.includes(p.data.entity_id)) return denied(`${p.data.entity_id} is not bound in house '${g.house.slice(0, 40)}'`, id);
      const dup = g.ids.get(id);
      if (dup) return { ...(await dup), id };                                    // a double send: answered, not sent again
      if (!o.live(g.house)) return denied('not connected to Home Assistant: live state is down, so nothing is sent', id);
      if (p.domain === 'cover') {
        // whatever the house file says: a way into the home is never moved from here (#479)
        const cls = o.deviceClass(p.data.entity_id);
        if (cls === undefined) return denied('Home Assistant has no state for this cover, so nothing is sent', id);
        if (ENTRY_COVERS.includes(cls)) return denied(`this cover is a ${cls}: it is not moved from here`, id);
      }
      const run = (async (): Promise<Answer> => {
        try { await o.send(p.domain, p.service, p.data, timeoutMs); return { outcome: 'done', id }; }
        catch (e) { return (e as any)?.code === 'timeout' ? { outcome: 'timeout', reason: 'Home Assistant did not answer in time', id } : denied('Home Assistant refused or could not run the command', id); }
      })();
      g.ids.set(id, run);
      if (g.ids.size > MAX_IDS) g.ids.delete(g.ids.keys().next().value!);
      return run;
    },
  };
}
