// K7 · Investigate historical states and automation activity (task #284), first slice. Pure and read-only: it takes the house
// model, the K2 home graph, recorded state changes (with HA's `context`) and recorded automation traces, and answers
// "why did X change at T?" and "what happened in room R between T1 and T2?". Nothing here reads HA or replays a service call.
//
// Every causal link carries its kind. Never mixed:
//   recorded  HA's own context chain proves it: the state change's context.id is the automation run's context id, or its
//             parent_id leads (through runs and state changes) back to a trigger; a user_id marks a manual change.
//   inferred  a guess from timing (a change within a short window before, in the same room) or from a trace that has no
//             context to compare. It carries a confidence below 1 and the evidence, and is never shown as a cause.
// A chain that cannot be followed (an expired trace, a recorder gap) ends in an explicit `unknown`, never a guess.

import { ancestors, walk, type HomeGraph } from './home-graph.ts';
import { readTraces, fromTrace } from './automation-trace.ts';
import type { Gap, History } from './playback.ts';

export interface Ctx { id?: string; parent_id?: string | null; user_id?: string | null }
export interface HistoryEvent { entity: string; state: string; old?: string; at: string; ms: number; ctx: Ctx; logged?: LoggedCause }
/** What HA's logbook names as the direct cause of a change when its context id is not known (the logbook leaves the id out). */
export interface LoggedCause { kind: 'run' | 'state' | 'service' | 'other'; entity?: string; label: string }
export interface HistoryInput { history: Record<string, readonly { state: string; at: string; context?: Ctx | string | null; logged?: LoggedCause }[]>; gaps?: Gap[] }
/** A run the logbook recorded. It outlives the trace: HA keeps only an automation's last few traces. */
export interface LoggedRun { entity: string; name: string; at: string; context: Ctx; source?: string }

export interface NodeRef { id: string; type: 'state' | 'automation' | 'user' | 'entity' | 'service' | 'other'; label: string; at?: string; entity?: string; automation?: string }
export type LinkVia = 'context-id' | 'parent-id' | 'user' | 'trace-trigger' | 'proximity' | 'trace-action' | 'logbook';
export interface Link {
  kind: 'recorded' | 'inferred';
  from: NodeRef; to: NodeRef; via: LinkVia;
  /** Inferred links only: 0..1. Recorded links have no confidence, they are proven. */
  confidence?: number;
  evidence: string[];
}
export interface Place { thing?: string; room?: string; roomName?: string; via?: 'thing' | 'area' }
export interface Run { id: string; automation: string; name: string; at: string; ms: number; ctx: Ctx; trigger?: string; actions: string[]; triggers: string[]; state?: string; error?: string; /** known from the logbook only: the trace is gone */ logged?: true }
export interface Entry {
  id: string; at: string; type: 'state' | 'automation'; entity?: string; from?: string; to?: string; automation?: string; label: string;
  place: Place; recorded: Link[]; inferred: Link[]; unknown: string[];
  /** How the recorded chain of a state change ends. */
  end?: ChainEnd;
}
/** user: a person. trigger: what started a run is recorded. no-cause: HA recorded none. trace-gone: a run without its trace,
 *  so its steps are not known. parent-gone: a parent context that nothing recorded matches. */
export type ChainEnd = 'user' | 'trigger' | 'no-cause' | 'trace-gone' | 'parent-gone';
export interface ObjectTimeline { id: string; kind: 'thing' | 'room' | 'unplaced'; name?: string; room?: string; entries: string[] }
export interface Investigation {
  window: { from?: string; to?: string; windowMs: number };
  entries: Entry[]; objects: ObjectTimeline[]; gaps: { start: string; end: string }[]; warnings: string[];
}
export interface WhyResult {
  entity: string; at?: string; found: boolean; change?: Entry;
  /** Recorded causes back to a trigger, nearest first. */
  recorded: Link[];
  /** How the recorded chain ends: a user, an automation trigger, no recorded parent, or unknown (see `unknown`). */
  origin: 'manual' | 'trigger' | 'no-recorded-cause' | 'unknown';
  /** Guesses, kept apart from `recorded`. */
  inferred: Link[];
  unknown: string[];
  end?: ChainEnd;
  /** The gap in the recording this change lies in, or came right after. */
  gap?: { start: string; end: string };
}
export interface RoomResult { room: string; name?: string; from: string; to: string; entries: Entry[]; unknown: string[] }
export interface InvestigateInput {
  model: { nodes: { id: string; name?: string; kind: string }[] };
  graph: HomeGraph;
  history: HistoryInput;
  /** HA trace objects as automation-trace.ts reads them (list, {traces}, or map by automation id). Optional. */
  traces?: unknown;
  /** Runs from the logbook; one whose trace is also given is ignored here. */
  runs?: readonly LoggedRun[];
  from?: string; to?: string;
  /** Proximity window for inferred links (default 2000 ms). */
  windowMs?: number;
}

const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const iso = (ms: number) => new Date(ms).toISOString();
const ctxOf = (c: unknown): Ctx => (typeof c === 'string' ? { id: c } : c && typeof c === 'object' ? { id: (c as Ctx).id ?? undefined, parent_id: (c as Ctx).parent_id ?? null, user_id: (c as Ctx).user_id ?? null } : {});
export const DEFAULT_WINDOW_MS = 2000;
/** After a gap things report again: a change this soon after one may really have happened inside it. */
export const AFTER_GAP_MS = 5 * 60_000;
const SENSOR = new Set(['binary_sensor', 'sensor', 'person', 'device_tracker', 'button', 'event']);
const ACTUATOR = new Set(['light', 'switch', 'cover', 'climate', 'fan', 'lock', 'media_player', 'scene', 'script', 'vacuum', 'input_boolean', 'siren', 'humidifier']);
const domain = (e: string) => e.slice(0, e.indexOf('.'));

/** History events: every recorded point after the first of each entity (the first has no known predecessor, so it is not a change). */
export function historyEvents(h: HistoryInput): HistoryEvent[] {
  const out: HistoryEvent[] = [];
  for (const [entity, pts] of Object.entries(h.history ?? {})) {
    const sorted = pts.map((p) => ({ p, ms: Date.parse(p.at) })).filter((x) => Number.isFinite(x.ms)).sort((a, b) => a.ms - b.ms);
    sorted.forEach(({ p, ms }, i) => {
      if (i > 0 && sorted[i - 1].p.state === p.state) return;
      out.push({ entity, state: p.state, old: i > 0 ? sorted[i - 1].p.state : undefined, at: iso(ms), ms, ctx: ctxOf(p.context), ...(p.logged ? { logged: p.logged } : {}) });
    });
  }
  return out.sort((a, b) => a.ms - b.ms || byStr(a.entity, b.entity));
}

function runsFrom(traces: unknown): Run[] {
  if (traces === undefined || traces === null) return [];
  return readTraces(traces).flatMap((t: any, i: number): Run[] => {
    const start = Date.parse(t?.timestamp?.start);
    if (!Number.isFinite(start)) return [];
    const r = fromTrace(t), automation = String(t.item_id ?? t.automation_id ?? t.config?.id ?? t.entity_id ?? `trace${i}`);
    const ctx = ctxOf(t.context);
    const trig = t?.trace?.['trigger/0']?.[0]?.changed_variables?.trigger?.to_state?.context?.id;
    if (ctx.parent_id === null && typeof trig === 'string') ctx.parent_id = trig;
    return [{ id: `run:${automation}@${iso(start)}`, automation, name: String(t.config?.alias ?? t.item_id ?? automation), at: iso(start), ms: start, ctx, trigger: r.trigger,
      actions: r.actions, triggers: r.triggers, state: r.state, error: r.error }];
  });
}

const stateNode = (e: HistoryEvent): NodeRef => ({ id: `state:${e.entity}@${e.at}`, type: 'state', label: `${e.entity} ${e.old ?? '?'} -> ${e.state}`, at: e.at, entity: e.entity });
const runNode = (r: Run): NodeRef => ({ id: r.id, type: 'automation', label: `automation ${r.name}`, at: r.at, automation: r.automation });
const userNode = (u: string): NodeRef => ({ id: `user:${u}`, type: 'user', label: `user ${u}` });

interface Chain { links: Link[]; origin: WhyResult['origin']; unknown: string[]; end: ChainEnd }

export function investigate(inp: InvestigateInput): Investigation {
  const windowMs = inp.windowMs ?? DEFAULT_WINDOW_MS;
  const all = historyEvents(inp.history);
  const runs = runsFrom(inp.traces);
  const traced = new Set(runs.map((r) => r.ctx.id).filter(Boolean));
  for (const l of inp.runs ?? []) {
    const ms = Date.parse(l.at);
    if (!Number.isFinite(ms) || (l.context.id && traced.has(l.context.id))) continue;
    const trig = /^(?:numeric )?state of ([a-z0-9_]+\.[a-z0-9_]+)$/.exec(l.source ?? '')?.[1];
    runs.push({ id: `run:${l.entity}@${iso(ms)}`, automation: l.entity, name: l.name, at: iso(ms), ms, ctx: ctxOf(l.context), trigger: l.source, actions: [], triggers: trig ? [trig] : [], logged: true });
  }
  const from = inp.from ? Date.parse(inp.from) : -Infinity, to = inp.to ? Date.parse(inp.to) : Infinity;
  const warnings: string[] = [];
  const g = inp.graph;
  const roomName = new Map(inp.model.nodes.filter((n) => n.kind === 'room').map((n) => [n.id, n.name]));
  const thingName = new Map(inp.model.nodes.map((n) => [n.id, n.name]));

  const entityNodes = new Map<string, string[]>();
  for (const id of g.nodes.keys()) { const m = /^ha:[^:]*:entity:(.+)$/.exec(id); if (m && !g.nodes.get(id)!.unknown) entityNodes.set(m[1], [...(entityNodes.get(m[1]) ?? []), id]); }
  const placeCache = new Map<string, Place>();
  const placeOf = (entity: string): Place => {
    const hit = placeCache.get(entity); if (hit) return hit;
    let place: Place = {};
    for (const nid of entityNodes.get(entity) ?? []) {
      for (const h of walk(g, nid, [{ type: 'binds', dir: 'in' }])) {
        const node = g.nodes.get(h.id);
        const room = node?.kind === 'room' ? h.id : ancestors(g, h.id, 'room')[0];
        place = { thing: node?.kind === 'room' ? undefined : h.id.replace(/^model:/, ''), room: room?.replace(/^model:/, ''), via: 'thing' };
        break;
      }
      if (place.via) break;
    }
    if (!place.via) for (const nid of entityNodes.get(entity) ?? []) {
      const r = walk(g, nid, [{ type: 'in_area' }]).flatMap((ar) => walk(g, ar.id, [{ type: 'room_area', dir: 'in' }]))[0];
      if (r) { place = { room: r.id.replace(/^model:/, ''), via: 'area' }; break; }
    }
    if (place.room) place.roomName = roomName.get(place.room);
    placeCache.set(entity, place);
    return place;
  };

  const runsByCtx = new Map<string, Run[]>(), eventsByCtx = new Map<string, HistoryEvent[]>();
  for (const r of runs) if (r.ctx.id) runsByCtx.set(r.ctx.id, [...(runsByCtx.get(r.ctx.id) ?? []), r]);
  for (const e of all) if (e.ctx.id) eventsByCtx.set(e.ctx.id, [...(eventsByCtx.get(e.ctx.id) ?? []), e]);

  /** Follow the recorded context chain from a state change back to a trigger. */
  const chainOf = (ev: HistoryEvent): Chain => {
    const links: Link[] = [], unknown: string[] = [];
    let node: NodeRef = stateNode(ev), ctx = ev.ctx, ms = ev.ms, isEvent = true;
    const seen = new Set<string>();
    for (let guard = 0; guard < 32; guard++) {
      if (ctx.user_id) {
        links.push({ kind: 'recorded', from: userNode(ctx.user_id), to: node, via: 'user', evidence: [`context.user_id = ${ctx.user_id}${ctx.id ? ` (context ${ctx.id})` : ''}: a person acted, not an automation`] });
        return { links, origin: 'manual', unknown, end: 'user' };
      }
      if (ctx.id) {
        const same = isEvent ? (runsByCtx.get(ctx.id) ?? []).filter((r) => r.ms <= ms + 1).sort((a, b) => b.ms - a.ms)[0] : undefined;
        if (same && !seen.has(same.id)) {
          seen.add(same.id);
          links.push({ kind: 'recorded', from: runNode(same), to: node, via: 'context-id', evidence: [`state change context.id ${ctx.id} = context of the recorded run of ${same.name} at ${same.at}`] });
          node = runNode(same); ctx = same.ctx; ms = same.ms; isEvent = false; continue;
        }
      }
      const pid = ctx.parent_id;
      if (isEvent && node.type === 'state' && !links.length && ev.logged && !(pid && (runsByCtx.has(pid) || eventsByCtx.has(pid)))) {
        const l = ev.logged;
        links.push({ kind: 'recorded', from: { id: `logged:${l.entity ?? l.label}`, type: l.kind === 'run' ? 'automation' : l.kind === 'state' ? 'entity' : l.kind, label: l.label, entity: l.entity }, to: node, via: 'logbook',
          evidence: [`Home Assistant's logbook names ${l.label} as what caused this change`] });
        return { links, origin: 'trigger', unknown: l.kind === 'run' ? [`no trace of ${l.label} for this change: what started it is not known`] : [], end: l.kind === 'run' ? 'trace-gone' : 'trigger' };
      }
      const run0 = node.type === 'automation' ? runs.find((r) => r.id === node.id) : undefined;
      if (run0?.logged && !pid) {
        const trig = run0.triggers[0];
        if (trig) links.push({ kind: 'recorded', from: { id: `entity:${trig}`, type: 'entity', label: `trigger ${trig} (named by the logbook)`, entity: trig }, to: node, via: 'logbook', evidence: [`the logbook entry of ${run0.name} at ${run0.at} says it was triggered by ${run0.trigger}`] });
        return { links, origin: 'trigger', unknown: [`no trace of the run of ${run0.name} at ${run0.at}: it is no longer kept, so its steps are not known`], end: 'trace-gone' };
      }
      if (!pid) {
        if (isEvent && node.type === 'state' && !links.length) return { links, origin: 'no-recorded-cause', end: 'no-cause', unknown: [`no user_id and no parent context: the change was made outside HA's context chain (a physical control, a device or an integration), or by HA itself`] };
        if (node.type === 'automation') {
          const run = runs.find((r) => r.id === node.id)!;
          const trig = run.triggers[0];
          if (trig) { links.push({ kind: 'recorded', from: { id: `entity:${trig}`, type: 'entity', label: `trigger ${trig} (named by the trace)`, entity: trig }, to: node, via: 'trace-trigger', evidence: [`the trace of ${run.name} at ${run.at} names ${trig} as its trigger`] }); return { links, origin: 'trigger', unknown, end: 'trigger' }; }
          return { links, origin: 'trigger', end: 'trigger', unknown: [`the run of ${run.name} at ${run.at} has no parent context and its trace names no trigger entity`] };
        }
        return { links, origin: 'no-recorded-cause', unknown, end: links.length ? 'trigger' : 'no-cause' };
      }
      const pr = (runsByCtx.get(pid) ?? []).filter((r) => r.ms <= ms + 1).sort((a, b) => b.ms - a.ms)[0];
      if (pr && !seen.has(pr.id)) {
        seen.add(pr.id);
        links.push({ kind: 'recorded', from: runNode(pr), to: node, via: 'parent-id', evidence: [`parent_id ${pid} = context of the recorded run of ${pr.name} at ${pr.at}`] });
        node = runNode(pr); ctx = pr.ctx; ms = pr.ms; isEvent = false; continue;
      }
      const pe = (eventsByCtx.get(pid) ?? []).filter((e) => e.ms <= ms + 1 && !seen.has(stateNode(e).id)).sort((a, b) => b.ms - a.ms)[0];
      if (pe) {
        seen.add(stateNode(pe).id);
        links.push({ kind: 'recorded', from: stateNode(pe), to: node, via: 'parent-id', evidence: [`parent_id ${pid} = context of the recorded change of ${pe.entity} at ${pe.at}`] });
        node = stateNode(pe); ctx = pe.ctx; ms = pe.ms; isEvent = true; continue;
      }
      // parent not found: the trace expired, the change is outside the history, or the recorder had a gap
      if (node.type === 'automation') {
        const run = runs.find((r) => r.id === node.id)!;
        const trig = run.triggers[0];
        if (trig) links.push({ kind: 'recorded', from: { id: `entity:${trig}`, type: 'entity', label: `trigger ${trig} (named by the trace)`, entity: trig }, to: node, via: 'trace-trigger', evidence: [`the trace of ${run.name} at ${run.at} names ${trig} as its trigger; the state change itself is not in the history`] });
      }
      unknown.push(`parent context ${pid} has no recorded state change or run: its trace may have expired, or the change lies outside the history or in a recorder gap`);
      return { links, origin: 'unknown', unknown, end: 'parent-gone' };
    }
    return { links, origin: 'unknown', end: 'parent-gone', unknown: [...unknown, 'context chain too long or cyclic; stopped'] };
  };

  const inChain = (links: Link[]) => new Set(links.flatMap((l) => [l.from.id, l.to.id]));

  const inferredFor = (ev: HistoryEvent, rec: Chain, self: Place): Link[] => {
    const out: Link[] = [], skip = inChain(rec.links);
    const suppressed = rec.origin === 'manual' ? 0.4 : rec.links.length ? 0.5 : 1;
    const target = stateNode(ev);
    for (const c of all) {
      if (c === ev || c.entity === ev.entity || c.ms > ev.ms || ev.ms - c.ms > windowMs) continue;
      if (skip.has(stateNode(c).id)) continue;
      if (c.ctx.id && c.ctx.id === ev.ctx.id) continue; // siblings of one call, not cause and effect
      const cp = placeOf(c.entity);
      if (!cp.room || !self.room || cp.room !== self.room) continue;
      const dt = ev.ms - c.ms, sensor = SENSOR.has(domain(c.entity)) && ACTUATOR.has(domain(ev.entity));
      let conf = 0.25 + 0.35 * (1 - dt / windowMs) + (sensor ? 0.2 : 0) + (cp.via === 'thing' && self.via === 'thing' ? 0.1 : 0);
      conf = Math.round(Math.min(0.9, conf) * suppressed * 100) / 100;
      out.push({ kind: 'inferred', from: stateNode(c), to: target, via: 'proximity', confidence: conf, evidence: [
        `${c.entity} changed ${dt} ms before in the same room (${self.roomName ?? self.room})`, 'no shared context: this is timing only, not a recorded cause',
        ...(rec.links.length ? ['the recorded chain already explains this change differently, so the confidence is lowered'] : [])] });
    }
    // a trace without a context that lists this entity among its actions, started shortly before
    for (const r of runs) {
      if (r.ctx.id || !r.actions.includes(ev.entity) || skip.has(r.id)) continue;
      const dt = ev.ms - r.ms;
      if (dt < 0 || dt > Math.max(windowMs * 5, 10_000)) continue;
      out.push({ kind: 'inferred', from: runNode(r), to: target, via: 'trace-action', confidence: Math.round(Math.min(0.85, 0.5 + 0.3 * (1 - dt / Math.max(windowMs * 5, 10_000))) * suppressed * 100) / 100,
        evidence: [`the trace of ${r.name} at ${r.at} lists ${ev.entity} as an action target and started ${dt} ms before`, 'the trace has no context id, so it cannot be tied to the state change: timing only'] });
    }
    return out.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0) || byStr(a.from.id, b.from.id));
  };

  const entries: Entry[] = [];
  for (const ev of all) {
    if (ev.ms < from || ev.ms > to) continue;
    const place = placeOf(ev.entity), rec = chainOf(ev);
    entries.push({ id: stateNode(ev).id, at: ev.at, type: 'state', entity: ev.entity, from: ev.old, to: ev.state, label: stateNode(ev).label, place,
      recorded: rec.links, inferred: inferredFor(ev, rec, place), unknown: rec.unknown, end: rec.end });
  }
  for (const r of runs) {
    if (r.ms < from || r.ms > to) continue;
    const places = r.actions.map(placeOf).filter((p) => p.room);
    const place: Place = places[0] ?? (r.triggers.map(placeOf).find((p) => p.room) ?? {});
    const recorded: Link[] = r.triggers.length ? [{ kind: 'recorded', from: { id: `entity:${r.triggers[0]}`, type: 'entity', label: `trigger ${r.triggers[0]}`, entity: r.triggers[0] }, to: runNode(r), via: 'trace-trigger', evidence: [`recorded trace names ${r.triggers[0]} as its trigger`] }] : [];
    entries.push({ id: r.id, at: r.at, type: 'automation', automation: r.automation, label: `${r.name} ran${r.error ? ` (error: ${r.error})` : ''}${r.actions.length ? `, acted on ${r.actions.join(', ')}` : ''}`, place, recorded, inferred: [], unknown: [] });
  }
  entries.sort((a, b) => byStr(a.at, b.at) || byStr(a.id, b.id));

  const objects = new Map<string, ObjectTimeline>();
  for (const e of entries) {
    const key = e.place.thing ? `thing:${e.place.thing}` : e.place.room ? `room:${e.place.room}` : 'unplaced';
    const o = objects.get(key) ?? { id: key, kind: e.place.thing ? 'thing' : e.place.room ? 'room' : 'unplaced', name: e.place.thing ? thingName.get(e.place.thing) : e.place.roomName, room: e.place.room, entries: [] } as ObjectTimeline;
    o.entries.push(e.id); objects.set(key, o);
  }
  const gaps = (inp.history.gaps ?? []).map((x) => ({ start: iso(Date.parse(String(x.start))), end: iso(Date.parse(String(x.end))) }));
  if (g.instances.some((i) => i.stale)) warnings.push('the home graph snapshot is stale: placement may be out of date');
  if (!runs.length) warnings.push('no automation traces supplied: only user and parent-context links can be proven');
  return { window: { from: inp.from, to: inp.to, windowMs }, entries, objects: [...objects.values()].sort((a, b) => byStr(a.id, b.id)), gaps, warnings };
}

/** Why did `entity` change at `at` (default: its latest change)? Recorded causes first, guesses apart, unknowns explicit. */
export function why(inv: Investigation, entity: string, at?: string): WhyResult {
  const ms = at ? Date.parse(at) : Infinity;
  const cand = inv.entries.filter((e) => e.type === 'state' && e.entity === entity && Date.parse(e.at) <= ms).pop();
  if (!cand) return { entity, at, found: false, recorded: [], origin: 'unknown', inferred: [], unknown: [`no recorded change of ${entity}${at ? ` at or before ${at}` : ''} in the history window`] };
  const unknown = [...cand.unknown];
  const cms = Date.parse(cand.at);
  const inside = inv.gaps.find((x) => Date.parse(x.start) <= cms && cms <= Date.parse(x.end));
  const after = inside ? undefined : inv.gaps.find((x) => Date.parse(x.end) < cms && cms - Date.parse(x.end) <= AFTER_GAP_MS);
  if (inside) unknown.push(`the change lies inside a recorder gap (${inside.start} to ${inside.end}): causes may be missing`);
  if (after) unknown.push(`the change came right after a recorder gap (${after.start} to ${after.end}): it may have happened inside it`);
  const gap = inside ?? after;
  const last = cand.recorded[cand.recorded.length - 1];
  const origin: WhyResult['origin'] = cand.unknown.some((u) => u.startsWith('parent context')) ? 'unknown'
    : last?.via === 'user' ? 'manual' : last ? 'trigger' : 'no-recorded-cause';
  return { entity, at, found: true, change: cand, recorded: cand.recorded, origin, inferred: cand.inferred, unknown, ...(cand.end ? { end: cand.end } : {}), ...(gap ? { gap } : {}) };
}

/** What happened in a room (id `floor/key`, key or name) between from and to, in order, each with its links. */
export function roomEvents(inv: Investigation, room: string, from: string, to: string): RoomResult {
  const f = Date.parse(from), t = Date.parse(to), q = room.toLowerCase();
  const match = (e: Entry) => !!e.place.room && (e.place.room.toLowerCase() === q || e.place.room.toLowerCase().endsWith('/' + q) || e.place.roomName?.toLowerCase() === q);
  const entries = inv.entries.filter((e) => match(e) && Date.parse(e.at) >= f && Date.parse(e.at) <= t);
  const unknown = inv.gaps.filter((g) => Date.parse(g.end) >= f && Date.parse(g.start) <= t).map((g) => `recorder gap ${g.start} to ${g.end}: events here may be missing`);
  if (!entries.length) unknown.push(`no recorded events placed in ${room} between ${from} and ${to}`);
  return { room, name: entries[0]?.place.roomName, from, to, entries, unknown };
}

/** The history in playback's shape (E5): context stripped, nothing added. */
export function toPlaybackHistory(h: HistoryInput): History {
  return Object.fromEntries(Object.entries(h.history).map(([k, pts]) => [k, pts.map((p) => ({ state: p.state, at: p.at }))]));
}
