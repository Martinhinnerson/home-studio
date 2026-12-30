// Reads what Home Assistant recorded around one moment for one entity and answers "why did this change?" (K7, #284) with
// src/core/investigate.ts: on the dev server, and in the page inside Home Assistant's panel (#988). It sends nothing but reads (READ_ONLY in client.ts): the state history, the
// logbook and the automation traces. It never calls a service and keeps nothing: names of people and automations go into
// the one answer and are not stored, cached or logged. Reads are bounded in time and number.
//
// Where a change's context comes from: neither the history nor the logbook gives a state change's context id. The logbook
// names the person or the run directly behind a change, and gives each run's context id; asking the logbook for that
// context then lists the changes made in it, which proves which run it was. The trace, when it is still kept, says what
// started the run.

import { normalize } from '../core/normalize.ts';
import { buildGraph, fromHaSnapshotV1, type GraphModel } from '../core/home-graph.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { DEFAULT_WINDOW_MS, historyEvents, investigate, type Ctx, type HistoryEvent, type LoggedCause, type LoggedRun } from '../core/investigate.ts';
import { answerChange, type AnswerNames, type SourceState, type WhyAnswer, type WhyChange } from '../core/why-answer.ts';
import { HaError } from './client.ts';
import type { HaSnapshotV1 } from './snapshot.ts';
import { MAX_HISTORY_ENTITIES, readHistory, type HaReader } from './history-read.ts';

const HOUR = 3600_000, DAY = 24 * HOUR;
/** The changes explained in one answer. */
export const MAX_WHY_CHANGES = 5;
/** How far back is looked: a day, and a week when that holds no change. */
export const WHY_WINDOWS_MS = [DAY, 7 * DAY] as const;
/** Of one answer from Home Assistant; more is cut off, newest kept. */
const MAX_ROWS = 5000;
const MAX_RUNS = 12, MAX_RUN_ENTITIES = 6, MAX_RESTARTS = 4, MAX_DEPTH = 4;
const NOT_A_CHANGE = new Set(['unavailable', 'unknown']);

/** What a person or an automation can switch: only for these is something nearby a sensible guess. */
const SWITCHED = new Set(['light', 'switch', 'cover', 'fan', 'lock', 'climate', 'media_player', 'humidifier', 'siren', 'valve', 'vacuum']);
/** What can set something off: a sensor someone trips, or a control someone presses. */
const TRIPPED = new Set(['motion', 'occupancy', 'presence', 'door', 'window', 'opening', 'garage_door', 'vibration', 'sound', 'moving']);
const PRESSED = new Set(['button', 'input_button', 'event', 'switch', 'input_boolean']);

const iso = (ms: number) => new Date(ms).toISOString();
const domain = (id: string) => id.slice(0, id.indexOf('.'));
const text = (v: unknown, max = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const isRun = (id: unknown): id is string => typeof id === 'string' && /^(automation|script)\.[a-z0-9_]+$/.test(id);

interface LogRow { ms: number; entity?: string; state?: string; domain?: string; name?: string; message?: string; source?: string; contextId?: string;
  user?: string; causeEntity?: string; causeEvent?: string; causeDomain?: string; causeService?: string; causeName?: string; causeMessage?: string }
const row = (x: any): LogRow => ({
  ms: typeof x?.when === 'number' ? Math.round(x.when * 1000) : Date.parse(String(x?.when)), entity: text(x?.entity_id), state: typeof x?.state === 'string' ? x.state : undefined,
  domain: text(x?.domain), name: text(x?.name), message: text(x?.message), source: text(x?.source), contextId: text(x?.context_id), user: text(x?.context_user_id),
  causeEntity: text(x?.context_entity_id), causeEvent: text(x?.context_event_type), causeDomain: text(x?.context_domain), causeService: text(x?.context_service),
  causeName: text(x?.context_name), causeMessage: text(x?.context_message ?? x?.context_source),
});

export interface WhyInput { entity: string; at: number; snapshot: HaSnapshotV1; house: unknown | null; timeoutMs?: number }

export async function readWhy(c: HaReader, o: WhyInput): Promise<WhyAnswer> {
  const { entity, at, snapshot, timeoutMs } = o;
  const sources: WhyAnswer['sources'] = { history: 'read', logbook: 'not-read', traces: 'not-read', rooms: 'not-read' };
  /** One read; a refusal is noted for its source and gives undefined. A lost connection ends the whole answer. */
  const ask = async <T>(source: 'history' | 'logbook' | 'traces', read: () => Promise<T>): Promise<T | undefined> => {
    try { const v = await read(); if (sources[source] === 'not-read') sources[source] = 'read'; return v; }
    catch (e) {
      if (!(e instanceof HaError) || e.code === 'connect' || e.code === 'auth') throw e;
      sources[source] = e.haCode === 'unauthorized' ? 'denied' : e.haCode === 'unknown_command' ? 'unsupported' : 'unavailable';
      return undefined;
    }
  };
  const logbook = async (from: number, to: number, which: { entity_ids?: string[]; context_id?: string }): Promise<LogRow[]> => {
    if (sources.logbook !== 'not-read' && sources.logbook !== 'read') return [];
    const r = await ask('logbook', () => c.request('logbook/get_events', { start_time: iso(from), end_time: iso(to), ...which }, timeoutMs));
    return (Array.isArray(r) ? r.slice(-MAX_ROWS) : []).map(row).filter((x) => Number.isFinite(x.ms)).sort((a, b) => a.ms - b.ms);
  };

  const states: any[] = (await c.request('get_states', {}, timeoutMs)) ?? [];
  const stateOf = new Map<string, any>(states.map((s) => [String(s?.entity_id), s]));
  const nameOf = (id: string) => text(stateOf.get(id)?.attributes?.friendly_name) ?? id.slice(id.indexOf('.') + 1).replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
  const classOf = (id: string) => text(stateOf.get(id)?.attributes?.device_class);

  // the entity's own changes
  let from = at - WHY_WINDOWS_MS[0], points: { state: string; at: string; context?: Ctx; logged?: LoggedCause }[] = [], events: HistoryEvent[] = [];
  for (const span of WHY_WINDOWS_MS) {
    from = at - span;
    const h = await ask('history', () => readHistory(c, [entity], iso(from), iso(at), timeoutMs));
    points = (h?.[entity] ?? []).slice(-MAX_ROWS);
    events = historyEvents({ history: { [entity]: points } }).filter((e) => e.old !== undefined && e.ms <= at);
    if (events.length || !h) break;
  }
  const shown = events.slice(-MAX_WHY_CHANGES);
  const base = { entity, name: nameOf(entity), ...(classOf(entity) ? { deviceClass: classOf(entity) } : {}), ...(text(stateOf.get(entity)?.attributes?.unit_of_measurement, 20) ? { unit: text(stateOf.get(entity).attributes.unit_of_measurement, 20) } : {}),
    timeZone: snapshot.instance.timeZone ?? 'UTC', from: iso(from), to: iso(at), more: events.length > shown.length,
    steady: shown.length ? null : points.at(-1)?.state ?? null };

  const contexts = new Map<HistoryEvent, Ctx>(), logged = new Map<HistoryEvent, LoggedCause>();
  const runs = new Map<string, LoggedRun>(), traces: any[] = [], extra: Record<string, { state: string; at: string; context?: Ctx }[]> = {};
  if (shown.length) {
    const start = shown[0].ms - 60_000, end = at + 2000;
    // the latest change's own context, as Home Assistant still has it
    const now = stateOf.get(entity), latest = shown.at(-1)!;
    if (now?.context?.id && now.state === latest.state && Math.abs(Date.parse(now.last_changed) - latest.ms) <= 20) {
      contexts.set(latest, { id: now.context.id, parent_id: now.context.parent_id ?? null, user_id: now.context.user_id ?? null });
    }
    const rows = await logbook(start, end, { entity_ids: [entity] });
    const byRun = new Map<string, HistoryEvent[]>();
    for (const e of shown) {
      const r = rows.find((x) => x.entity === entity && x.state === e.state && Math.abs(x.ms - e.ms) <= 20);
      if (!r) continue;
      if (r.user && !contexts.get(e)?.user_id) contexts.set(e, { ...contexts.get(e), user_id: r.user });
      if (r.causeEntity && isRun(r.causeEntity)) {
        byRun.set(r.causeEntity, [...(byRun.get(r.causeEntity) ?? []), e]);
        logged.set(e, { kind: 'run', entity: r.causeEntity, label: nameOf(r.causeEntity) });
      } else if (r.causeEntity && r.causeEntity !== entity) logged.set(e, { kind: 'state', entity: r.causeEntity, label: r.causeEntity });
      else if (r.causeDomain && r.causeService) logged.set(e, { kind: 'service', label: `${r.causeDomain}.${r.causeService}` });
      else if (r.causeEvent) logged.set(e, { kind: 'other', label: [r.causeName ?? r.causeDomain, r.causeMessage].filter(Boolean).join(': ') });
    }

    // which run it was: the changes recorded in that run's context
    const runEntities = [...byRun.keys()].slice(0, MAX_RUN_ENTITIES);
    if (runEntities.length) {
      const runRows = (await logbook(start - 5 * 60_000, end, { entity_ids: runEntities })).filter((x) => x.contextId && isRun(x.entity));
      const noteRun = (x: LogRow) => runs.set(x.contextId!, { entity: x.entity!, name: nameOf(x.entity!), at: iso(x.ms), context: { id: x.contextId }, source: x.source ?? (x.causeService ? `${x.causeDomain}.${x.causeService}` : undefined) });
      const tried = new Set<string>();
      for (const [run, list] of byRun) for (const e of [...list].reverse()) {
        const near = runRows.filter((x) => x.entity === run && x.ms <= e.ms + 1000).slice(-3).reverse();
        for (const x of near) {
          if (contexts.get(e)?.id) break;
          if (tried.has(x.contextId!)) continue;
          if (tried.size >= MAX_RUNS) break;
          tried.add(x.contextId!);
          const made = await logbook(x.ms - 1000, end, { context_id: x.contextId });
          for (const s of shown) if (made.some((m) => m.entity === entity && m.state === s.state && Math.abs(m.ms - s.ms) <= 20)) { contexts.set(s, { ...contexts.get(s), id: x.contextId }); noteRun(x); }
        }
        const id = contexts.get(e)?.id, x = id ? runRows.find((y) => y.contextId === id) : undefined;
        if (x) noteRun(x);
      }
    }

    // the traces Home Assistant still keeps, from the change back to what started the first run
    const wanted = new Map<string, string | undefined>();       // context id -> the run the logbook named
    for (const x of contexts.values()) for (const id of [x.id, x.parent_id]) if (id) wanted.set(id, runs.get(id)?.entity);
    if (wanted.size) {
      const kept = await ask('traces', () => c.request('trace/contexts', {}, timeoutMs));
      const seen = new Set<string>();
      for (let depth = 0; depth < MAX_DEPTH && kept && wanted.size; depth++) {
        const batch = [...wanted]; wanted.clear();
        for (const [id, run] of batch) {
          if (seen.has(id) || traces.length >= MAX_RUNS) continue;
          seen.add(id);
          let k = kept[id];
          const item = run ? text(stateOf.get(run)?.attributes?.id) ?? run.slice(run.indexOf('.') + 1) : undefined;
          // an automation and a script it calls share a context: ask for the one the logbook names
          if (run && k && k.domain !== domain(run)) k = (await ask('traces', () => c.request('trace/contexts', { domain: domain(run), item_id: item }, timeoutMs)))?.[id];
          if (!k?.run_id) continue;
          const t = await ask('traces', () => c.request('trace/get', { domain: k.domain, item_id: k.item_id, run_id: k.run_id }, timeoutMs));
          if (!t?.timestamp?.start) continue;
          const who = run ?? (k.domain === 'script' ? `script.${k.item_id}` : states.find((s) => String(s?.entity_id).startsWith('automation.') && String(s.attributes?.id) === String(k.item_id))?.entity_id) ?? `${k.domain}.${k.item_id}`;
          const trig = t.trace?.['trigger/0']?.[0]?.changed_variables?.trigger, to = trig?.to_state, was = trig?.from_state;
          // only what the answer needs: a trace's configuration may hold addresses and keys
          traces.push({ item_id: who, trigger: text(t.trigger), config: { alias: nameOf(who) }, timestamp: { start: t.timestamp.start }, context: t.context, trace: {
            ...(trig ? { 'trigger/0': [{ path: 'trigger/0', changed_variables: { trigger: { entity_id: trig.entity_id, ...(to?.context ? { to_state: { context: { id: to.context.id } } } : {}) } } }] } : {}) } });
          if (t.context?.parent_id) wanted.set(t.context.parent_id, undefined);
          if (text(to?.entity_id) && to.last_changed && to.entity_id !== entity) {
            const list = (extra[to.entity_id] ??= []);
            const toMs = Date.parse(to.last_changed), wasMs = Date.parse(was?.last_changed);
            if (was) list.push({ state: String(was.state), at: iso(Number.isFinite(wasMs) && wasMs < toMs ? wasMs : toMs - 1) });
            list.push({ state: String(to.state), at: iso(toMs), context: to.context });
            if (to.context?.id) wanted.set(to.context.id, undefined);
            if (to.context?.parent_id) wanted.set(to.context.parent_id, undefined);
          }
        }
      }
    }
  }

  // rooms, for guesses only
  let model: GraphModel = { revision: '', nodes: [] };
  if (o.house) try { model = modelFromHouse(normalize(o.house as any, { warnings: [] }), o.house, 'open'); sources.rooms = 'read'; } catch { sources.rooms = 'unavailable'; }
  const graph = buildGraph(model, [fromHaSnapshotV1(snapshot)]);
  const history: Record<string, { state: string; at: string; context?: Ctx; logged?: LoggedCause }[]> = { ...extra };
  const own = new Map(events.map((e) => [e.ms, e]));
  history[entity] = points.map((p) => { const e = own.get(Date.parse(p.at)); const cx = e && contexts.get(e), l = e && logged.get(e); return { ...p, ...(cx ? { context: cx } : {}), ...(l ? { logged: l } : {}) }; });

  const uncaused = shown.filter((e) => !contexts.get(e)?.user_id && !contexts.get(e)?.id && !logged.has(e) && !NOT_A_CHANGE.has(e.state) && !NOT_A_CHANGE.has(e.old!));
  if (sources.rooms === 'read' && SWITCHED.has(domain(entity)) && uncaused.length) {
    const place = investigate({ model, graph, history: { history: { [entity]: [{ state: 'a', at: iso(0) }, { state: 'b', at: iso(1) }] } } });
    const room = place.entries[0]?.place.room;
    const near = !room ? [] : candidates(states, entity, (ids) => {
      const inv = investigate({ model, graph, history: { history: Object.fromEntries(ids.map((id) => [id, [{ state: 'a', at: iso(0) }]])) } });
      return inv.entries.filter((e) => e.place.room === room).map((e) => e.entity!);
    });
    if (near.length) for (const e of uncaused) {
      const h = await ask('history', () => readHistory(c, near, iso(e.ms - DEFAULT_WINDOW_MS - 500), iso(e.ms), timeoutMs));
      for (const [id, list] of Object.entries(h ?? {})) {
        // a sensor going quiet or a device coming back sets nothing off
        const useful = list.filter((p, i) => i === 0 || !(NOT_A_CHANGE.has(p.state) || NOT_A_CHANGE.has(list[i - 1].state)));
        (history[id] ??= []).push(...useful);
      }
    }
  }

  const gaps = await readGaps(shown.length ? Math.min(shown[0].ms, at - DAY) : from);
  const inv = investigate({ model, graph, history: { history, gaps }, traces, runs: [...runs.values()] });
  const startedBy = [...runs.values()].map((r) => ({ entity: r.entity, ms: Date.parse(r.at), text: r.source }))
    .concat(traces.map((t) => ({ entity: t.item_id, ms: Date.parse(t.timestamp.start), text: t.trigger })));
  const names: AnswerNames = {
    name: nameOf, deviceClass: classOf,
    person: (user) => { const p = states.find((s) => String(s?.entity_id).startsWith('person.') && s.attributes?.user_id === user); return p ? nameOf(p.entity_id) : undefined; },
    startedBy: (run, when) => startedBy.find((x) => x.entity === run && x.text && Math.abs(x.ms - Date.parse(when)) <= 2000)?.text,
  };
  const changes = shown.map((e) => answerChange(inv, entity, e.at, names)).filter((x): x is WhyChange => !!x).reverse();
  return { ...base, changes, gaps: inv.gaps, sources };

  /** When Home Assistant was not running, so nothing was recorded. The sun's state is written anew at each start (an
   *  unchanged state with a new last_changed); the logbook confirms the start, and its silence before says since when. */
  async function readGaps(since: number): Promise<{ start: string; end: string }[]> {
    const r = await ask('history', () => c.request('history/history_during_period', { start_time: iso(since), end_time: iso(at), entity_ids: ['sun.sun'], minimal_response: false, no_attributes: true, include_start_time_state: true }, timeoutMs));
    const sun = (Array.isArray(r?.['sun.sun']) ? r['sun.sun'] : []).map((x: any) => ({ s: x.s ?? x.state, ms: (x.lc ?? x.lu ?? NaN) * 1000 })).filter((x: any) => Number.isFinite(x.ms));
    const restarts = sun.filter((x: any, i: number) => i > 0 && x.s === sun[i - 1].s && x.ms > sun[i - 1].ms).map((x: any) => Math.round(x.ms)).slice(-MAX_RESTARTS);
    const out: { start: string; end: string }[] = [];
    for (const ms of restarts) {
      const isHa = (x: LogRow, word: string) => !x.entity && (x.domain === 'homeassistant' || x.name === 'Home Assistant') && x.message === word;
      let rows = await logbook(ms - 10 * 60_000, ms + 5 * 60_000, {});
      const began = rows.find((x) => isHa(x, 'started') && x.ms >= ms - 2 * 60_000);
      if (!began) continue;
      // silent for longer than ten minutes: look further back, which is cheap because nothing was recorded there
      for (const back of [HOUR, 6 * HOUR, 2 * DAY]) { if (rows.some((x) => x.ms < ms - 60_000)) break; rows = [...(await logbook(ms - back, ms - 60_000, {})), ...rows]; }
      const before = rows.filter((x) => x.ms < Math.min(ms, began.ms)), stopped = before.filter((x) => isHa(x, 'stopped')).at(-1);
      const times = [...(stopped ? [stopped.ms] : before.length ? before.map((x) => x.ms) : [ms - 2 * DAY]), Math.min(ms, began.ms)];
      // stopped properly: from there. Otherwise the longest silence that ends with the start (its own rows come within a minute)
      let best = { start: times[0], end: stopped ? before.find((x) => x.ms > stopped.ms)?.ms ?? times.at(-1)! : times[1] };
      if (!stopped) for (let i = 1; i < times.length; i++) {
        const late = best.end < ms - 60_000;
        if (times[i] >= ms - 60_000 && (late || times[i] - times[i - 1] > best.end - best.start)) best = { start: times[i - 1], end: times[i] };
      }
      out.push({ start: iso(best.start), end: iso(best.end) });
    }
    return out;
  }
}

/** What stands in the entity's room and could have set it off, at most one history read. */
function candidates(states: any[], self: string, inRoom: (ids: string[]) => string[]): string[] {
  const ids = states.map((s) => String(s?.entity_id ?? '')).filter((id, i) => id !== self && (PRESSED.has(domain(id)) || (domain(id) === 'binary_sensor' && TRIPPED.has(String(states[i]?.attributes?.device_class ?? '')))));
  return inRoom(ids).slice(0, MAX_HISTORY_ENTITIES);
}
