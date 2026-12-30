// The services that only answer, for the editor in Home Assistant's panel (#988): the panel's side of {op: 'reads'}, built
// into house-live.js and run by ha-home-studio's home-studio-panel.js. The editor only names things; whether one is asked,
// when and with which message is decided here, outside its frame.
//
//   editor -> panel  {hs: 'req', id, op: 'reads', watch, reads: ['<service>@<entity>', '<service>@<entity>@<day>']}
//                    -> {taken: [key…], refused: [{key, why, code?}…]}   replaces what this watch asked for; [] ends it, and so does
//                    the end of the watch. Administrators only.
//   panel -> editor  {hs: 'read', watch, key, at, response}       the answer, or the last one there is; {…, error}: none came
//
// - A key is one of RESPONSE_SERVICES on an entity that the PUBLISHED house names as a source (readRefusal, and planRead
//   again before every call with the house read anew). The house as it is open in the editor opens nothing: a robot added
//   in a draft is asked once the house is published.
// - A price sensor may also be the one of Home Assistant's own Energy settings, when the published house names none. They
//   are what Home Assistant answered this panel (`prefs`), never what the editor says is in them.
// - How often is the poller's: per thing, however many windows look, and a docked robot twice a day at most, counted
//   together with the dashboard card in this browser.

import { priceSensor } from '../core/energy-shown.ts';
import { sourcesFromPrefs, sourcesInHouse } from '../core/energy-model.ts';
import { parseRead, readKey, readRefusal, type ReadRequest } from '../core/response-services.ts';
import { houseOfTwin } from './host-house.ts';
import { createHassPoller, hasService, withPrice, type HostHass } from './host-reads.ts';
import { MAX_READS } from './response-poll.ts';

export interface PanelHass extends HostHass { user?: { is_admin?: boolean } }
export interface PanelReadsOptions {
  hass(): PanelHass | null | undefined;
  /** the published twin.json, read now; null or a throw: there is none to be had */
  twin(): Promise<unknown>;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?: () => number;
  later?: (f: () => void, ms: number) => unknown;
  cancel?: (t: any) => void;
}
export interface PanelReadsAnswer { taken: string[]; refused: { key: string; why: string; /** 'not_published': the published house does not name it */ code?: string }[] }

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

export function createPanelReads(o: PanelReadsOptions) {
  const pages = new Map<string, () => void>(), turns = new Map<string, number>(), denied = new Set<string>();
  let prefs: unknown = null, turnNo = 0;
  const admin = () => o.hass()?.user?.is_admin === true;
  const house = async () => {
    const h = houseOfTwin(await o.twin().catch(() => null));
    return typeof h.energy?.grid?.price === 'string' ? h : withPrice(h, priceSensor(sourcesInHouse(sourcesFromPrefs(prefs), h)));
  };
  const poller = createHassPoller({ ...o, house, may: admin, unauthorized: (s) => denied.add(s) });

  const refusal = (h: unknown, r: ReadRequest | null): string | null => {
    if (!r) return 'this is not one of the things that may be read';
    const hass = o.hass(), domain = r.service.slice(0, r.service.indexOf('.')), platform = hass?.entities?.[r.entity]?.platform;
    if (!hasService(hass, r.service)) return 'Home Assistant does not have this service';
    if (denied.has(r.service)) return 'Home Assistant does not let you read this';
    return r.day && platform && platform !== domain ? `${r.entity} does not come from ${domain}` : null;
  };
  const drop = (watch: string) => { turns.delete(watch); pages.get(watch)?.(); pages.delete(watch); };

  return {
    /** What this watch asks for from now on. `current`: is it still the panel's (after the house was read)? */
    async set(watch: string, keys: unknown, post: (m: unknown) => void, current: () => boolean): Promise<PanelReadsAnswer> {
      if (!admin()) throw fail('not_admin', 'only administrators can read this from Home Studio');
      if (!Array.isArray(keys)) throw fail('invalid', 'reads must be a list');
      if (keys.length > MAX_READS) throw fail('invalid', `too many things to read (at most ${MAX_READS})`);
      const turn = ++turnNo;
      turns.set(watch, turn);
      const h = keys.length ? await house() : null;
      if (turns.get(watch) !== turn || !current()) throw fail('stopped', 'something else was asked for meanwhile');
      if (!admin()) throw fail('not_admin', 'only administrators can read this from Home Studio');
      const taken = new Map<string, ReadRequest>(), refused: PanelReadsAnswer['refused'] = [];
      for (const k of keys) {
        const r = parseRead(k), no = r && readRefusal(h, r), why = no || refusal(h, r);
        if (r && !why) taken.set(readKey(r), r); else refused.push({ key: String(k).slice(0, 400), why: why!, ...(no ? { code: 'not_published' } : {}) });
      }
      const old = pages.get(watch);
      // the new list first, so that what both have goes on
      if (taken.size) pages.set(watch, poller.add('', [...taken.values()], (r) => { if (current()) post({ hs: 'read', watch, ...r }); })); else pages.delete(watch);
      old?.();
      return { taken: [...taken.keys()], refused };
    },
    drop,
    /** Home Assistant's answer to energy/get_prefs, as it came to the panel. */
    prefs(p: unknown): void { prefs = p; },
    /** `hass` is new: a robot may have started, or the connection is back. */
    poke(): void { if (pages.size) poller.poke(); },
    close(): void { for (const w of [...pages.keys()]) drop(w); poller.close(); },
    /** For tests. */
    get active() { return poller.active; },
  };
}
