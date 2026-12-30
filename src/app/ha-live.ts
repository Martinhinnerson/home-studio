// The browser side of live Home Assistant states (task #80): a state source for the viewer,
// { snapshot(), subscribe(cb), status }, fed by the dev server's GET /api/ha/live (Server-Sent Events,
// read only, scoped to the entities of the open house). The page never sees the token or HA's address.
// It reads the stream with fetch rather than EventSource: the same code runs under Bun's tests, and an
// error answer (not configured, bad request) is readable instead of a bare "error".

import type { EntityState, SourceStatus, StateEvent, StateSource } from '../viewer/contract.ts';
import { usedEntities } from '../ha/match.ts';
import { readKey, type ReadRequest } from '../core/response-services.ts';
import type { ReadResult } from '../ha/response-poll.ts';

export type LiveStatus = 'connecting' | 'connected' | 'stale' | 'disconnected' | 'auth-failed' | 'resynced';

/** Home Assistant's state shape (attributes trimmed by the server's allow-list). */
export type HaState = EntityState;

/** The viewer contract's source status for the connection's: connected and resynced are live; a refused
 *  token, a lost stream and "not connected yet" are disconnected. Nothing here ever becomes simulated. */
export function sourceStatus(s: LiveStatus): SourceStatus {
  return s === 'connected' || s === 'resynced' ? 'live' : s === 'stale' ? 'stale' : 'disconnected';
}

export interface HaLive extends StateSource {
  /** the connection's own status (auth-failed and resynced are told apart here) */
  readonly connection: LiveStatus;
  readonly reason: string | null;
  /** entity ids the scope asked for that Home Assistant did not know at the last snapshot */
  readonly missing: string[];
  /** Follow another house or another binding set. Same scope: nothing happens. Otherwise the old stream is dropped first. */
  setScope(house: string, entities: Iterable<string>, reads?: ReadRequest[]): void;
  /** What the services that answer said (#951), for the `reads` of the scope: name them only while the page shows them
   *  (`robotReads(raw)`, src/core/response-services.ts). `at` says how old an answer is. */
  onData(cb: (r: ReadResult) => void): () => void;
  close(): void;
}

export interface HaLiveOptions {
  base?: string;                         // default: same origin
  fetch?: typeof fetch;
  /** entities every house follows: the sun, and whichever weather entity the dashboard shows */
  always?: string[];
  silenceMs?: number;                    // no byte for this long: the stream is dropped and reopened (server keep-alive is 15 s)
  retryMs?: number;
}

export const DASHBOARD_ENTITIES = ['sun.sun', 'weather.*'];

/** Reads SSE frames from a body: calls `frame(event, data)` for each; resolves when the stream ends. */
export async function readSse(body: ReadableStream<Uint8Array>, frame: (event: string, data: string) => void, onBytes?: () => void): Promise<void> {
  const reader = body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    onBytes?.();
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) frame(event, data.join('\n'));
    }
  }
}

export function createHaLive(o: HaLiveOptions = {}): HaLive {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const always = o.always ?? DASHBOARD_ENTITIES, silenceMs = o.silenceMs ?? 45_000, retryMs = o.retryMs ?? 3000;
  const listeners = new Set<(e: StateEvent) => void>(), dataListeners = new Set<(r: ReadResult) => void>();
  let states: Record<string, HaState> = {}, missing: string[] = [], answers: Record<string, { at: string; response?: unknown }> = {};
  let status: LiveStatus = 'connecting', reason: string | null = null;
  let key = '', house = '', ids: string[] = [], asked: string[] = [], gen = 0, abort: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null, watchdog: ReturnType<typeof setTimeout> | null = null, closed = false;

  const emit = (e: StateEvent) => { for (const cb of [...listeners]) { try { cb(e); } catch { /* a listener's error is its own */ } } };
  const setStatus = (s: LiveStatus, why?: string) => {
    if (s === status && (why ?? null) === reason) return;
    status = s; reason = why ?? null;
    emit({ changed: {}, removed: [], status: sourceStatus(s) });
  };
  const clearTimers = () => { if (retry) clearTimeout(retry); if (watchdog) clearTimeout(watchdog); retry = watchdog = null; };
  const stop = () => { gen++; clearTimers(); abort?.abort(); abort = null; };

  async function open(): Promise<void> {
    const me = ++gen;
    const ctl = abort = new AbortController();
    const arm = () => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(() => { if (me === gen) { setStatus('stale', 'no-data'); ctl.abort(); } }, silenceMs);
    };
    const again = (why: string, to = retryMs) => {
      if (me !== gen || closed) return;
      if (watchdog) clearTimeout(watchdog);
      watchdog = null;
      if (status !== 'stale') setStatus('disconnected', why);
      retry = setTimeout(() => { retry = null; if (me === gen && !closed) void open(); }, to);
    };
    try {
      const q = new URLSearchParams({ house, entities: ids.join(','), ...(asked.length ? { reads: asked.join(',') } : {}) });
      const res = await doFetch(`${o.base ?? ''}/api/ha/live?${q}`, { signal: ctl.signal, headers: { accept: 'text/event-stream' }, cache: 'no-store' });
      if (me !== gen) return;
      if (!res.ok || !res.body) {
        let code = `http-${res.status}`;
        try { code = (await res.json())?.code ?? code; } catch { /* no JSON body */ }
        // the saved house does not name this robot (yet): follow the states all the same, without its map
        if (res.status === 400 && asked.length) { asked = []; void open(); return; }
        if (res.status === 503 || res.status === 400) { setStatus('disconnected', code); return; }   // not configured or a bad request: retrying will not help
        again(code, 10_000);
        return;
      }
      arm();
      await readSse(res.body, (event, data) => {
        if (me !== gen) return;
        let d: any;
        try { d = JSON.parse(data); } catch { return; }
        if (event === 'status') {
          if (d.status === 'resynced' || d.status === 'connected' || d.status === 'stale' || d.status === 'disconnected' || d.status === 'auth-failed') setStatus(d.status, d.reason);
        } else if (event === 'snapshot') {
          const gone = Object.keys(states);
          states = {};
          for (const s of d.entities ?? []) states[s.entity_id] = s;
          missing = d.missing ?? [];
          emit({ changed: { ...states }, removed: gone.filter((id) => !states[id]), status: sourceStatus(status) });
        } else if (event === 'data') {
          if (typeof d?.key === 'string' && d.response !== undefined) { answers = { ...answers, [d.key]: { at: String(d.at), response: d.response } }; emit({ changed: {}, removed: [], status: sourceStatus(status) }); }     // an error leaves the last answer, with its age
          for (const cb of [...dataListeners]) { try { cb(d); } catch { /* a listener's error is its own */ } }
        } else if (event === 'state') {
          if (d.removed) { delete states[d.entity_id]; emit({ changed: {}, removed: [d.entity_id], status: sourceStatus(status) }); }
          else { states[d.entity_id] = d; emit({ changed: { [d.entity_id]: d }, removed: [], status: sourceStatus(status) }); }
        }
      }, arm);
      again('closed');
    } catch (e) {
      if (me !== gen || closed) return;       // our own abort: a new scope or close()
      again(status === 'stale' ? 'no-data' : 'network');
    }
  }

  return {
    snapshot: () => ({ ...states }),
    answers: () => answers,
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    onData(cb) { dataListeners.add(cb); return () => { dataListeners.delete(cb); }; },
    get status() { return sourceStatus(status); },
    get connection() { return status; },
    get reason() { return reason; },
    get missing() { return [...missing]; },
    setScope(h, entities, reads = []) {
      if (closed) return;
      const next = [...new Set([...always, ...entities])].sort();
      const wanted = [...new Set(reads.map(readKey))].sort();
      const k = `${h}\n${next.join(',')}\n${wanted.join(',')}`;
      if (k === key) return;
      const houseChanged = h !== house, sameStates = !houseChanged && next.join() === ids.join();
      if (houseChanged) answers = {};
      else answers = Object.fromEntries(Object.entries(answers).filter(([k]) => wanted.includes(k)));
      key = k; house = h; ids = next; asked = wanted;
      stop();
      if (sameStates) return void open();                 // only what is asked changed: the states stay on screen
      if (houseChanged || Object.keys(states).length) {
        // never show the old house's or an old binding's states under the new scope
        const gone = Object.keys(states);
        states = {}; missing = [];
        emit({ changed: {}, removed: gone, status: 'disconnected' });
      }
      status = 'connecting'; reason = null;
      emit({ changed: {}, removed: [], status: 'disconnected' });
      void open();
    },
    close() { closed = true; stop(); states = {}; missing = []; status = 'disconnected'; reason = 'closed'; listeners.clear(); dataListeners.clear(); },
  };
}

/** The entity ids a house file binds (what to follow): usedEntities over the raw document. */
export const houseEntities = (raw: unknown): string[] => [...usedEntities(raw).keys()].sort();
