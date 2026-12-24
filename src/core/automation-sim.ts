// K9 · Simulate a resolved automation (#286) against a list of state changes, synthetic or recorded, and report
// what it would do when. It runs the generated Home Assistant rule itself (the subset drafts produce: state, sun and
// time triggers; state, numeric_state, sun, time, and/or conditions; service calls and delays; restart and single
// modes), so the preview is the rule that would be installed. Pure: no clock, no files, no Home Assistant.
//
// Times are local wall-clock "YYYY-MM-DDTHH:MM[:SS]" without a zone. Sunrise and sunset are the input's (the same
// each day), else 06:00 and 18:00, which the report says. Calls change the simulated states but do not trigger
// the automation again. checkCondition is shared with the scenario simulator (core/scenario.ts, #327).
import { clock, hhmmss, seconds, spoken } from './automation-draft.ts';

export interface SimEvent { at: string; entity_id?: string; thing?: string; state: string | number }
export interface SimInput {
  start?: string; until?: string;
  sun?: { sunrise?: string; sunset?: string };
  /** States before the first event. */
  states?: Record<string, string | number>;
  events?: SimEvent[];
  /** A recorded history, as GET /api/ha/history answers: {entity: [{state, at}]}. */
  history?: Record<string, { state: string | number; at?: string; last_changed?: string }[]>;
}
export type StepKind = 'event' | 'trigger' | 'blocked' | 'call' | 'wait' | 'restart' | 'ignored' | 'done';
export interface SimStep { at: string; kind: StepKind; text: string; entities?: string[] }
export interface SimReport { steps: SimStep[]; runs: number; blocked: number; calls: number; notes: string[]; final: Record<string, string> }

export class SimError extends Error {}

const ISO = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)$/;
const toSec = (s: string, day?: string): number => {
  const v = String(s).trim().replace(' ', 'T');
  const m = ISO.exec(v.replace(/\.\d+$/, ''));
  if (m) return Date.parse(`${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}Z`) / 1000;
  if (day && Number.isFinite(clock(v))) return Date.parse(`${day}T00:00:00Z`) / 1000 + clock(v);
  throw new SimError(`'${String(s).slice(0, 40)}' is not a local time YYYY-MM-DDTHH:MM[:SS] (no zone)${day ? ' or HH:MM' : ''}`);
};
export const fmt = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19);
export const tod = (sec: number) => ((sec % 86400) + 86400) % 86400;
export const list = (v: unknown): any[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** What a condition reads: the time, the states, the day's sunrise and sunset (seconds after midnight) and names. */
export interface CondContext { t: number; states: Map<string, string>; sunrise: number; sunset: number; nm?: (e: string) => string }
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** Whether a Home Assistant condition holds, and if not, why (in words). The subset: state, numeric_state, sun, time
 *  (with weekday), and, or, not. Throws SimError for any other kind. */
export function checkCondition(c: any, x: CondContext): { ok: boolean; why?: string } {
  const { t, states, sunrise, sunset } = x;
  const nm = x.nm ?? ((e: string) => e);
  const kind = c?.condition;
  const edge = (w: string) => (w === 'sunrise' ? sunrise : sunset);
  if (kind === 'and' || kind === 'or') {
    const rs = list(c.conditions).map((y) => checkCondition(y, x));
    const ok = kind === 'and' ? rs.every((r) => r.ok) : rs.some((r) => r.ok);
    return ok ? { ok } : { ok, why: rs.filter((r) => !r.ok).map((r) => r.why).join(kind === 'and' ? '; ' : ' and ') };
  }
  if (kind === 'not') {
    const rs = list(c.conditions).map((y) => checkCondition(y, x));
    return rs.some((r) => r.ok) ? { ok: false, why: 'a negated condition holds' } : { ok: true };
  }
  if (kind === 'sun') {
    const d = tod(t);
    const ok = (c.after === undefined || d >= edge(c.after) + (c.after_offset ? seconds(c.after_offset) : 0))
      && (c.before === undefined || d < edge(c.before) + (c.before_offset ? seconds(c.before_offset) : 0));
    return ok ? { ok: true } : { ok: false, why: `it is ${fmt(t).slice(11, 16)}, not ${[c.after && `after ${c.after}`, c.before && `before ${c.before}`].filter(Boolean).join(' and ')}` };
  }
  if (kind === 'time') {
    const d = tod(t), a = c.after === undefined ? undefined : clock(c.after), b = c.before === undefined ? undefined : clock(c.before);
    const day = WEEKDAYS[new Date(t * 1000).getUTCDay()];
    if (c.weekday !== undefined && !list(c.weekday).includes(day)) return { ok: false, why: `it is a ${day}, not ${list(c.weekday).join(' or ')}` };
    const ok = a !== undefined && b !== undefined ? (a <= b ? d >= a && d < b : d >= a || d < b) : (a === undefined || d >= a) && (b === undefined || d < b);
    return ok ? { ok: true } : { ok: false, why: `it is ${fmt(t).slice(11, 16)}, not ${[c.after && `after ${c.after.slice(0, 5)}`, c.before && `before ${c.before.slice(0, 5)}`].filter(Boolean).join(' and ')}` };
  }
  if (kind === 'state') {
    const want = list(c.state).map(String);
    for (const e of list(c.entity_id)) if (!want.includes(states.get(e) ?? 'unknown')) return { ok: false, why: `${nm(e)} is ${states.get(e) ?? 'unknown'}, not ${want.join(' or ')}` };
    return { ok: true };
  }
  if (kind === 'numeric_state') {
    for (const e of list(c.entity_id)) {
      const v = Number(states.get(e));
      const label = e === 'zone.home' ? 'people home' : nm(e);
      if (!states.has(e) || !Number.isFinite(v)) return { ok: false, why: `${label} is ${states.get(e) ?? 'unknown'} (no number)` };
      if (c.above !== undefined && !(v > c.above)) return { ok: false, why: `${label} is ${v}, not above ${c.above}` };
      if (c.below !== undefined && !(v < c.below)) return { ok: false, why: `${label} is ${v}, not below ${c.below}` };
    }
    return { ok: true };
  }
  throw new SimError(`the simulation does not cover ${kind} conditions`);
}

/** Run `automation` (a Home Assistant config as resolveDraft makes it) over `input`. `things` maps a model id to its
 *  entity, for events that name a thing instead of an entity; `names` names entities in the report. */
export function simulate(automation: Record<string, any>, input: SimInput, opts: { names?: Record<string, string>; things?: Record<string, string> } = {}): SimReport {
  const names = opts.names ?? {};
  const nm = (e: string) => names[e] ?? e;
  const notes: string[] = [];
  const raw: SimEvent[] = [...(input.events ?? [])];
  for (const [entity, rows] of Object.entries(input.history ?? {})) for (const r of rows ?? []) raw.push({ at: String(r.at ?? r.last_changed ?? ''), entity_id: entity, state: r.state });
  const firstDay = (input.start ?? raw.find((e) => ISO.test(String(e.at)))?.at ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDay)) throw new SimError('give start (YYYY-MM-DDTHH:MM) or events with full dates');
  const events = raw.map((e, i) => {
    const entity = e.entity_id ?? (e.thing !== undefined ? opts.things?.[e.thing] : undefined);
    if (!entity) throw new SimError(`event ${i + 1}: ${e.thing !== undefined ? `thing '${String(e.thing).slice(0, 60)}' has no entity in the model` : 'needs entity_id or thing'}`);
    if (e.state === undefined || e.state === null) throw new SimError(`event ${i + 1}: needs a state`);
    return { t: toSec(e.at, firstDay), entity, state: String(e.state), i };
  }).sort((a, b) => a.t - b.t || a.i - b.i);
  if (events.length > 20_000) throw new SimError('at most 20 000 events');
  const start = input.start ? toSec(input.start, firstDay) : events.length ? events[0].t : toSec(firstDay + 'T00:00');
  const until = input.until ? toSec(input.until, firstDay) : events.length ? Math.max(events.at(-1)!.t, start) : start + 86400;
  const sunrise = clock(input.sun?.sunrise ?? '06:00'), sunset = clock(input.sun?.sunset ?? '18:00');
  if (!Number.isFinite(sunrise) || !Number.isFinite(sunset)) throw new SimError('sun.sunrise and sun.sunset are HH:MM');
  if (!input.sun?.sunrise || !input.sun?.sunset) notes.push(`assumed sunrise ${hhmmss(sunrise).slice(0, 5)} and sunset ${hhmmss(sunset).slice(0, 5)}; give sun: {sunrise, sunset} for real ones`);

  const states = new Map<string, string>(Object.entries(input.states ?? {}).map(([k, v]) => [k, String(v)]));
  const steps: SimStep[] = [];
  const log = (t: number, kind: StepKind, text: string, entities?: string[]) => steps.push({ at: fmt(t), kind, text, ...(entities ? { entities } : {}) });
  const triggers: any[] = list(automation.triggers ?? automation.trigger);
  const conditions: any[] = list(automation.conditions ?? automation.condition);
  const actions: any[] = list(automation.actions ?? automation.action);
  const mode = automation.mode ?? 'single';
  for (const tr of triggers) if (!['state', 'sun', 'time'].includes(tr.trigger ?? tr.platform)) throw new SimError(`the simulation does not cover ${tr.trigger ?? tr.platform} triggers`);

  // timers: delayed `for` checks, run continuations and clock/sun triggers
  type Timer = { t: number; seq: number; run?: number; check?: { tr: number; entity: string; state: string }; fire?: number };
  const timers: Timer[] = [];
  let seq = 0;
  for (const [n, tr] of triggers.entries()) {
    const kind = tr.trigger ?? tr.platform;
    if (kind === 'state') continue;
    const at = kind === 'time' ? clock(tr.at) : (tr.event === 'sunrise' ? sunrise : sunset) + (tr.offset ? seconds(tr.offset) : 0);
    for (let day = start - tod(start); day <= until; day += 86400) if (day + at >= start && day + at <= until) timers.push({ t: day + at, seq: seq++, fire: n });
  }

  const holds = (t: number, c: any) => checkCondition(c, { t, states, sunrise, sunset, nm });

  let run = 0, runs = 0, blocked = 0, calls = 0;
  let active = null as { id: number; step: number } | null;
  const effect = (service: string, e: string) => {
    const now = states.get(e);
    states.set(e, service === 'turn_on' ? 'on' : service === 'turn_off' ? 'off' : now === 'on' ? 'off' : 'on');
  };
  const continueRun = (t: number) => {
    while (active && active.step < actions.length) {
      const a = actions[active.step++];
      if (a.delay !== undefined) {
        const sec = seconds(a.delay);
        log(t, 'wait', `wait ${spoken(sec)} (until ${fmt(t + sec).slice(11)})`);
        timers.push({ t: t + sec, seq: seq++, run: active.id });
        return;
      }
      const svc = String(a.action ?? a.service ?? '');
      const [dom, service] = svc.split('.');
      if (!['turn_on', 'turn_off', 'toggle'].includes(service)) throw new SimError(`the simulation does not cover ${svc}`);
      const ents = list(a.target?.entity_id ?? a.entity_id).map(String);
      ents.forEach((e) => effect(service, e));
      calls++;
      const extra = a.data?.brightness_pct !== undefined ? ` at ${a.data.brightness_pct}%` : '';
      log(t, 'call', `${service.replace('_', ' ')} ${ents.map(nm).join(', ')}${extra} (${dom}.${service})`, ents);
    }
    if (active) { log(t, 'done', 'run finished'); active = null; }
  };
  const fire = (t: number, n: number, why: string) => {
    for (const c of conditions) {
      const r = holds(t, c);
      if (!r.ok) { blocked++; log(t, 'blocked', `${why}, but ${r.why}`); return; }
    }
    if (active) {
      if (mode === 'restart') log(t, 'restart', `${why}: the running wait starts again`);
      else { log(t, 'ignored', `${why}: already running (mode ${mode}), ignored`); return; }
    } else log(t, 'trigger', `${why}${conditions.length ? ': conditions hold' : ''}`);
    runs++;
    active = { id: ++run, step: 0 };
    continueRun(t);
    void n;
  };
  const describe = (tr: any, e?: string, state?: string) => {
    const kind = tr.trigger ?? tr.platform;
    if (kind === 'time') return `it is ${String(tr.at).slice(0, 5)}`;
    if (kind === 'sun') return `${tr.event}${tr.offset ? ` ${tr.offset}` : ''}`;
    return `${nm(e!)} → ${state}${tr.for ? ` for ${spoken(seconds(tr.for))}` : ''}`;
  };

  let ei = 0, guard = 0;
  while (ei < events.length || timers.length) {
    if (++guard > 200_000) throw new SimError('the simulation did not settle');
    timers.sort((a, b) => a.t - b.t || a.seq - b.seq);
    const next = timers[0];
    if (ei < events.length && (!next || events[ei].t <= next.t)) {
      const ev = events[ei++];
      const old = states.get(ev.entity);
      states.set(ev.entity, ev.state);
      if (old === ev.state) continue;
      const hit = triggers.map((tr, n) => ({ tr, n })).filter(({ tr }) => (tr.trigger ?? tr.platform) === 'state' && list(tr.entity_id).includes(ev.entity));
      log(ev.t, 'event', `${nm(ev.entity)}: ${old ?? 'unknown'} → ${ev.state}`, [ev.entity]);
      // a pending `for` ends when the state leaves what it waits for
      for (let k = timers.length - 1; k >= 0; k--) if (timers[k].check?.entity === ev.entity && timers[k].check!.state !== ev.state) timers.splice(k, 1);
      for (const { tr, n } of hit) {
        if (tr.to !== undefined && String(tr.to) !== ev.state) continue;
        if (tr.from !== undefined && String(tr.from) !== old) continue;
        if (tr.not_to !== undefined && list(tr.not_to).includes(ev.state)) continue;
        if (tr.for) timers.push({ t: ev.t + seconds(tr.for), seq: seq++, check: { tr: n, entity: ev.entity, state: ev.state } });
        else fire(ev.t, n, describe(tr, ev.entity, ev.state));
      }
      continue;
    }
    timers.shift();
    if (next.run !== undefined) { if (active?.id === next.run) continueRun(next.t); continue; }
    if (next.check) { fire(next.t, next.check.tr, describe(triggers[next.check.tr], next.check.entity, next.check.state)); continue; }
    if (next.fire !== undefined) fire(next.t, next.fire, describe(triggers[next.fire]));
  }
  return { steps, runs, blocked, calls, notes, final: Object.fromEntries([...states].sort(([a], [b]) => (a < b ? -1 : 1))) };
}

/** The report as lines: time, then what happened. */
export function simText(r: SimReport, opts: { events?: boolean } = {}): string {
  const rows = r.steps.filter((s) => opts.events !== false || s.kind !== 'event');
  const out = rows.map((s) => `${s.at.replace('T', ' ')}  ${s.kind === 'event' ? '·' : s.kind === 'blocked' || s.kind === 'ignored' ? '✗' : s.kind === 'call' ? '→' : ' '} ${s.text}`);
  out.push(`${r.runs} run(s), ${r.calls} call(s), ${r.blocked} blocked by conditions.`);
  for (const n of r.notes) out.push(`note: ${n}`);
  return out.join('\n');
}
