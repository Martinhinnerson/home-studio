// When the services that answer are asked (#951): seldom, and only while someone looks. Pure but for its timer.
// - A page names what it shows (`add`); without a page nothing is asked. What a page may name is what its house names
//   (planRead), checked again with the house as it is now before every single call.
// - A robot is asked only while it works or is on its way home; docked, paused or unknown: nothing. One exception: a service
//   with `dockedMs` (a mower's map) is asked of a docked robot once when a page that shows it opens, and not again within
//   that time after it was last asked, by whatever page, also when that failed: asking is what wakes the robot.
// - Per thing at most once per `everyMs` of its service, however many pages look and also when a page is reopened: the last
//   answer is kept in memory and given to the next page. One call at a time.
// - After an error the thing waits 60 s, then 5 min each time, and never less than its own interval.
// An answer reaches the pages that asked for it as {key, at, response}; an error as {key, at, error}.

import { parseRead, planRead, readKey, readRefusal, responseService, robotBusy, type PriceEntry, type ReadRequest } from '../core/response-services.ts';

export const BACKOFF_MS = [60_000, 300_000] as const;
export const MAX_READS = 12;
/** A longer answer than this is not passed on to the page. */
export const MAX_ANSWER = 4 * 1024 * 1024;

export interface ReadResult { key: string; at: string; response?: unknown; error?: string; /** why it was refused, when the panel says so (panel-reads.ts) */ code?: string }
export interface PollerOptions {
  /** The house file as it is now; null: no such house. */
  house(name: string): unknown | null | Promise<unknown | null>;
  /** Is the live connection for this house up, and to the configured Home Assistant? */
  live(name: string): boolean;
  state(entity: string): string | undefined;
  /** The registry row of a price sensor. */
  entry(entity: string): Promise<PriceEntry | null>;
  send(domain: string, service: string, data: Record<string, string>): Promise<unknown>;
  now?: () => number;
  /** What outlives this poller, for the services with `dockedMs` (#983): a dashboard is loaded many times a day, in several
   *  tabs, and the robot must not be woken for each. */
  memory?: { get(key: string): Kept | null; set(key: string, v: Kept): void };
  later?: (f: () => void, ms: number) => unknown;
  cancel?: (t: any) => void;
}
export interface Kept { /** when it was last asked, ms */ asked: number; last?: ReadResult }
/** `opened`: what this page may still ask once of a docked robot. */
interface Page { house: string; reads: Map<string, ReadRequest>; opened: Set<string>; send(r: ReadResult): void }
interface Seen { next: number; failures: number; last?: ReadResult; /** when it was last sent */ asked?: number }

/** Reads the `reads` value of a live request against the house. Throws a message for the page. */
export function parseReads(raw: string | null, house: unknown): ReadRequest[] {
  const keys = [...new Set((raw ?? '').split(',').filter(Boolean))];
  if (keys.length > MAX_READS) throw new Error(`too many things to read (at most ${MAX_READS})`);
  return keys.map((k) => {
    const r = parseRead(k);
    if (!r) throw new Error(`'${k.slice(0, 80)}' is not one of the things that may be read`);
    const no = readRefusal(house, r);
    if (no) throw new Error(no);
    return r;
  });
}

export function createResponsePoller(o: PollerOptions) {
  const now = o.now ?? Date.now, later = o.later ?? ((f, ms) => setTimeout(f, ms)), cancel = o.cancel ?? ((t) => clearTimeout(t));
  const pages = new Set<Page>(), seen = new Map<string, Seen>();
  let timer: unknown = null, busy = false, run = 0;

  /** May this be asked right now, apart from its interval? */
  const wanted = (page: Page, key: string, r: ReadRequest) => {
    const spec = responseService(r.service);
    if (!spec || !o.live(page.house)) return false;
    const state = spec.of === 'price' ? null : o.state(r.entity);
    return state === null || robotBusy(state) || (state === 'docked' && page.opened.has(key) && rested(key, spec.dockedMs));
  };
  const kept = (key: string, ms: number | undefined) => (ms === undefined ? null : o.memory?.get(key) ?? null);
  const rested = (key: string, ms: number | undefined) => ms !== undefined && Math.max(seen.get(key)?.asked ?? -Infinity, kept(key, ms)?.asked ?? -Infinity) + ms <= now();
  function due(): { page: Page; key: string; r: ReadRequest; at: number } | null {
    let best: { page: Page; key: string; r: ReadRequest; at: number } | null = null;
    for (const page of pages) for (const [key, r] of page.reads) {
      if (!wanted(page, key, r)) continue;
      const at = seen.get(key)?.next ?? 0;
      if (!best || at < best.at) best = { page, key, r, at };
    }
    return best;
  }
  function plan(): void {
    if (timer !== null) { cancel(timer); timer = null; }
    if (busy) return;
    const d = due();
    if (d) timer = later(() => { timer = null; void ask(); }, Math.max(0, d.at - now()));
  }
  async function ask(): Promise<void> {
    const d = due();
    if (busy || !d || d.at > now()) return plan();
    const me = run, spec = responseService(d.r.service)!, s: Seen = seen.get(d.key) ?? { next: 0, failures: 0 };
    busy = true;
    let result: ReadResult;
    try {
      const entry = spec.of === 'price' ? await o.entry(d.r.entity) : null;
      let house: unknown = null;
      try { const h = o.house(d.page.house); house = h instanceof Promise ? await h : h; } catch { /* unreadable: names nothing */ }
      if (me !== run) return;
      // everything is looked at again here, after the wait: the page may have gone, the robot docked, the house changed
      if (!pages.has(d.page) || !wanted(d.page, d.key, d.r)) return;
      const m = planRead(house, d.r, entry);
      if ('refused' in m) throw new Error(m.refused);
      s.asked = now();
      if (spec.dockedMs !== undefined) o.memory?.set(d.key, { asked: s.asked, ...(s.last ? { last: s.last } : {}) });
      for (const p of pages) p.opened.delete(d.key);
      s.next = now() + spec.everyMs; seen.set(d.key, s);          // counted from the asking, whatever comes of it
      const response = await o.send(m.domain, m.service, m.service_data);
      if (me !== run) return;
      if ((JSON.stringify(response) ?? '').length > MAX_ANSWER) throw new Error('the answer is too long');
      s.failures = 0;
      result = s.last = { key: d.key, at: new Date(now()).toISOString(), response };
      if (spec.dockedMs !== undefined) o.memory?.set(d.key, { asked: s.asked, last: result });
    } catch (e) {
      if (me !== run) return;
      const wait = BACKOFF_MS[Math.min(s.failures++, BACKOFF_MS.length - 1)];
      s.next = now() + Math.max(wait, spec.everyMs); seen.set(d.key, s);
      result = { key: d.key, at: new Date(now()).toISOString(), error: e instanceof Error ? e.message.slice(0, 200) : 'failed' };
    } finally { if (me === run) { busy = false; plan(); } }
    for (const p of pages) if (p.reads.has(d.key)) p.send(result);
  }

  return {
    /** A page that shows these things. Gets the last answers at once. Returns remove(). */
    add(house: string, reads: ReadRequest[], send: (r: ReadResult) => void): () => void {
      const page: Page = { house, reads: new Map(reads.map((r) => [readKey(r), r])), opened: new Set(), send };
      for (const [k, r] of page.reads) if (rested(k, responseService(r.service)?.dockedMs)) page.opened.add(k);
      pages.add(page);
      if (seen.size > 200) for (const [k, s] of seen) if (s.next < now() - 86_400_000) seen.delete(k);      // days of prices gone by
      for (const [k, r] of page.reads) {
        const ms = responseService(r.service)?.dockedMs, was = seen.get(k), old = was?.last ? null : kept(k, ms);
        // asked by an earlier page: counted as if this one had
        if (old && old.asked <= now()) seen.set(k, { ...(was ?? { failures: 0 }), next: Math.max(was?.next ?? 0, old.asked + responseService(r.service)!.everyMs), asked: Math.max(was?.asked ?? 0, old.asked), ...(old.last ? { last: old.last } : {}) });
        const last = seen.get(k)?.last;
        if (last) send(last);
      }
      plan();
      return () => { pages.delete(page); plan(); };
    },
    /** Something changed (a robot's state, the connection): look again at what is due. */
    poke(entity?: string): void {
      if (entity !== undefined && ![...pages].some((p) => [...p.reads.values()].some((r) => r.entity === entity))) return;
      plan();
    },
    /** Another Home Assistant: what was read belongs to the earlier one. */
    reset(): void { run++; busy = false; seen.clear(); plan(); },
    /** For tests: is a call or a wait under way? */
    get active() { return busy || timer !== null; },
    close(): void { run++; busy = false; pages.clear(); seen.clear(); plan(); },
  };
}
