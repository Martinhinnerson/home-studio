// The services that only answer, asked from a page inside Home Assistant (#983): the dashboard card, and Studio's panel (panel-reads.ts). The same list, the
// same checks and the same poller as the dev server; here the message goes out with `hass.callWS`, under the rights of
// whoever is signed in. Which things may be asked for is what the published house names (its robots' `track`), and the
// price sensor of its `energy:` or of Home Assistant's own Energy settings. No DOM.
// What a home does not have is never asked: a service Home Assistant does not list, a price sensor of another
// integration, or, until the page is loaded again, a thing the user has no right to.

import { priceReads } from '../core/price-strip.ts';
import { readKey, responseMessage, responseService, robotReads, type PriceEntry, type ReadRequest } from '../core/response-services.ts';
import type { HassHome } from './host-house.ts';
import { createResponsePoller, type Kept, type ReadResult } from './response-poll.ts';

export interface HostHass extends HassHome {
  callWS(msg: Record<string, unknown>): Promise<any>;
  services?: Record<string, Record<string, unknown> | undefined>;
  connected?: boolean;
}
export interface HostReadsOptions {
  hass(): HostHass | null | undefined;
  /** the published house (houseOfTwin) */
  house(): any;
  /** a new answer, or what an earlier page got */
  heard(key: string, r: { at: string; response: unknown }): void;
  /** the browser's storage: when a mower in its dock was last asked, and its map */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?: () => number;
  later?: (f: () => void, ms: number) => unknown;
  cancel?: (t: any) => void;
}
export interface HostWants {
  robots: boolean;
  /** Only services that do not wake the robot (a dry run). */
  quiet?: boolean;
  /** the price sensor to look ahead for */
  price?: string | null; timeZone?: string | undefined;
}

/** The key of what is kept, by service and entity. */
export const KEPT = 'home-studio:read:';
const MAX_KEPT = 300_000;

export function browserMemory(storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined) {
  return {
    get(key: string): Kept | null {
      try { const v = JSON.parse(storage?.getItem(KEPT + key) ?? 'null'); return v && typeof v.asked === 'number' ? v : null; } catch { return null; }
    },
    set(key: string, v: Kept): void {
      const put = (x: Kept) => { const t = JSON.stringify(x); if (t.length > MAX_KEPT) throw new Error('too long'); storage?.setItem(KEPT + key, t); };
      try { put(v); } catch { try { put({ asked: v.asked }); } catch { /* no storage: this page alone remembers */ } }
    },
  };
}

/** Does Home Assistant have this service? */
export const hasService = (hass: HostHass | null | undefined, name: string) => { const [d, s] = name.split('.') as [string, string], of = hass?.services?.[d]; return !!of && Object.hasOwn(of, s); };

interface HassPollerOptions extends Pick<HostReadsOptions, 'hass' | 'storage' | 'now' | 'later' | 'cancel'> {
  house(): unknown;
  /** may anything be asked at all, besides the connection being up? */
  may?(): boolean;
  /** Home Assistant refused this service to the user */
  unauthorized(service: string): void;
}
/** The dev server's poller, asking with `hass.callWS`. What a docked robot was asked is kept in the browser's storage, one
 *  record for the dashboard card and Studio's panel (#988): what one of them asked, the other does not ask again. */
export function createHassPoller(o: HassPollerOptions) {
  return createResponsePoller({
    now: o.now ?? Date.now, ...(o.later ? { later: o.later } : {}), ...(o.cancel ? { cancel: o.cancel } : {}),
    memory: browserMemory(o.storage),
    house: () => o.house(),
    live: () => { const h = o.hass(); return !!h && h.connected !== false && (o.may?.() ?? true); },
    state: (id) => o.hass()?.states?.[id]?.state,
    async entry(id): Promise<PriceEntry | null> {
      const r = await o.hass()!.callWS({ type: 'config/entity_registry/get', entity_id: id });
      return r && typeof r === 'object' ? { platform: r.platform, config_entry_id: r.config_entry_id } : null;
    },
    async send(domain, service, data) {
      const m = responseMessage(domain, service, data), h = o.hass();
      if ('refused' in m) throw new Error(m.refused);
      if (!h) throw new Error('not connected');
      try { return (await h.callWS({ ...m }))?.response ?? null; } catch (e: any) {
        if (e?.code === 'unauthorized') o.unauthorized(`${domain}.${service}`);
        throw e;
      }
    },
  });
}

/** The house with this as its price sensor: the poller and planRead look the price up there, also when it is the Energy
 *  settings' own. */
export const withPrice = (h: any, price: string | null): any => (price && h ? { ...h, energy: { ...h.energy, grid: { ...h.energy?.grid, price } } } : h);

export function createHostReads(o: HostReadsOptions) {
  const now = o.now ?? Date.now, refused = new Set<string>();
  let price: string | null = null, off: (() => void) | null = null, sig = '';
  const poller = createHassPoller({ ...o, house: () => withPrice(o.house(), price), unauthorized: (s) => { refused.add(s); queueMicrotask(again); } });
  let wants: HostWants | null = null;

  const reads = (w: HostWants): ReadRequest[] => {
    const h = o.hass(), out: ReadRequest[] = [];
    if (w.robots) out.push(...robotReads(o.house()).filter((r) => !w.quiet || !responseService(r.service)!.wakes));
    const platform = w.price ? h?.entities?.[w.price]?.platform : undefined;
    if (w.price && platform) out.push(...priceReads(w.price, now(), w.timeZone).filter((r) => r.service.startsWith(platform + '.')));
    return out.filter((r) => hasService(h, r.service) && !refused.has(r.service));
  };
  function again(): void { if (wants) want(wants); }
  /** What the page shows now; null: nothing is looked at. Asks for nothing that is not due. */
  function want(w: HostWants | null): void {
    wants = w;
    price = w?.price ?? null;
    const list = w ? reads(w) : [], s = list.map(readKey).join('\n');
    if (s === sig) return;
    const old = off;
    sig = s;
    // the new list first, so that what both have goes on
    off = list.length ? poller.add('', list, (r) => { if (r.response !== undefined) o.heard(r.key, { at: r.at, response: r.response }); }) : null;
    old?.();
  }
  return {
    want,
    /** The states changed: a robot may have started. */
    poke(): void { if (off) poller.poke(); },
    close(): void { wants = null; off?.(); off = null; sig = ''; poller.close(); },
    /** For tests. */
    get active() { return poller.active; },
  };
}
