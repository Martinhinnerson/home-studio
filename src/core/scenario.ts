// Q5 · Isolated scenario simulator (#327). A scenario is a timeline of synthetic state changes (someone arrives, a door
// is left open, a leak, a power outage, a lost device) and the events expected to follow (a service call, a state, a
// notification). The house's automation drafts, and exported Home Assistant automations, run against it together in a
// rule evaluator for the subset automation-sim covers (state, numeric_state, time and sun triggers; state,
// numeric_state, sun, time, and/or/not conditions; service calls, delays and inline conditions). A rule using anything
// else is reported unsupported and does not run: nothing is guessed. Calls are simulated: they change the simulated
// states and may trigger other rules, but nothing is sent anywhere.
//
// Pure: no clock, no files, no network. This module and what it imports never touch src/ha (test/scenario.test.ts
// checks the imports and runs every built-in with the network globals made to throw).
import { clock, seconds, spoken, type ModelIndex, type Thing } from './automation-draft.ts';
import { checkCondition, fmt, list, SimError, sunClock, tod } from './automation-sim.ts';
import type { SunDay } from './sun-day.ts';

export class ScenarioError extends Error {}

export interface ScenarioChange { at: string; set: Record<string, string>; note?: string }
export interface Expectation {
  /** Latest time it may happen (default: the scenario's end). */
  by?: string;
  /** Earliest time it counts (default: the scenario's start). */
  after?: string;
  /** A service call: "light.turn_on", "light.*" or "*", optionally on these targets. */
  service?: string; target?: string | string[];
  /** States at `by`. */
  state?: Record<string, string>;
  /** A notification (notify.* or persistent_notification.create); a string must appear in its message, title or service. */
  notify?: string | true;
  /** The opposite: it must not happen. */
  not?: boolean;
  note?: string;
}
export interface Scenario {
  name: string; title: string; description?: string;
  date?: string; start: string; until: string;
  sun?: { sunrise: string; sunset: string };
  states: Record<string, string>;
  timeline: ScenarioChange[];
  expect: Expectation[];
  /** A built-in that cannot be made for this house, and why. */
  skipped?: string;
  notes?: string[];
  source?: 'built-in' | 'file';
}

export interface Rule { id: string; title: string; source: string; config: Record<string, any> }

export type StepKind = 'set' | 'fire' | 'blocked' | 'ignored' | 'restart' | 'call' | 'notify' | 'lost' | 'wait' | 'stop' | 'done';
export interface Step { at: string; kind: StepKind; text: string; rule?: string; entities?: string[] }
export interface Call { at: string; rule: string; service: string; targets: string[]; data?: Record<string, any>; lost?: string[] }
export interface ExpectResult { text: string; pass: boolean; actual: string }
export interface RuleStatus { id: string; title: string; source: string; supported: boolean; unsupported?: string[]; fired: number }
export interface ScenarioReport {
  name: string; title: string; date: string; start: string; until: string;
  sun: { sunrise: string; sunset: string; from: string };
  rules: RuleStatus[]; steps: Step[]; calls: Call[]; expectations: ExpectResult[];
  pass: boolean; skipped?: string; notes: string[]; final: Record<string, string>;
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const domain = (e: string) => e.slice(0, e.indexOf('.'));
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
/** YAML true/false (an unquoted on/off in YAML 1.1) as Home Assistant's on/off. */
const onOff = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : String(v));
/** `{state, attributes}` is the state: only a picture of the card (card-states.ts) uses the attributes. */
const stateText = (v: unknown) => onOff(isObj(v) && 'state' in v ? v.state : v);
const hm = (sec: number) => fmt(sec).slice(11, 16);

// ---- reading a scenario ------------------------------------------------------------------------------

/** A scenario from parsed YAML or JSON. Throws ScenarioError naming what is wrong. */
export function readScenario(v: unknown, name: string): Scenario {
  if (!isObj(v)) throw new ScenarioError(`${name}: a scenario is a mapping with timeline and expect`);
  const time = (x: unknown, at: string) => {
    const s = String(x ?? '');
    if (!Number.isFinite(clock(s)) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) throw new ScenarioError(`${name}: ${at} '${s.slice(0, 30)}' is not HH:MM or YYYY-MM-DDTHH:MM`);
    return s;
  };
  const states: Record<string, string> = {};
  if (v.states !== undefined && !isObj(v.states)) throw new ScenarioError(`${name}: states is a mapping entity: state`);
  for (const [k, x] of Object.entries(v.states ?? {})) states[k] = stateText(x);
  const timeline = list(v.timeline).map((c: any, i: number): ScenarioChange => {
    if (!isObj(c) || !isObj(c.set)) throw new ScenarioError(`${name}: timeline[${i}] needs at and set: {entity: state}`);
    return { at: time(c.at, `timeline[${i}].at`), set: Object.fromEntries(Object.entries(c.set).map(([k, x]) => [k, stateText(x)])), ...(c.note ? { note: String(c.note) } : {}) };
  });
  const expect = list(v.expect).map((e: any, i: number): Expectation => {
    if (!isObj(e) || (e.service === undefined && e.state === undefined && e.notify === undefined)) throw new ScenarioError(`${name}: expect[${i}] needs service, state or notify`);
    if (e.state !== undefined && !isObj(e.state)) throw new ScenarioError(`${name}: expect[${i}].state is a mapping entity: state`);
    return {
      ...(e.by !== undefined ? { by: time(e.by, `expect[${i}].by`) } : {}), ...(e.after !== undefined ? { after: time(e.after, `expect[${i}].after`) } : {}),
      ...(e.service !== undefined ? { service: String(e.service) } : {}), ...(e.target !== undefined ? { target: Array.isArray(e.target) ? e.target.map(String) : String(e.target) } : {}),
      ...(e.state !== undefined ? { state: Object.fromEntries(Object.entries(e.state).map(([k, x]) => [k, stateText(x)])) } : {}),
      ...(e.notify !== undefined ? { notify: e.notify === true ? true : String(e.notify) } : {}),
      ...(e.not ? { not: true } : {}), ...(e.note ? { note: String(e.note) } : {}),
    };
  });
  const first = timeline[0]?.at;
  const start = v.start !== undefined ? time(v.start, 'start') : first ?? '00:00';
  const until = v.until !== undefined ? time(v.until, 'until') : timeline.at(-1)?.at ?? start;
  let sun: Scenario['sun'];
  if (v.sun !== undefined) {
    const ok = (x: unknown) => x === 'none' || Number.isFinite(clock(x));
    if (!isObj(v.sun) || !ok(v.sun.sunrise) || !ok(v.sun.sunset)) throw new ScenarioError(`${name}: sun is {sunrise: HH:MM, sunset: HH:MM}, or "none" for a day without it`);
    sun = { sunrise: v.sun.sunrise, sunset: v.sun.sunset };
  }
  if (v.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(v.date))) throw new ScenarioError(`${name}: date is YYYY-MM-DD`);
  return {
    name, title: String(v.title ?? name), ...(v.description ? { description: String(v.description) } : {}),
    ...(v.date !== undefined ? { date: String(v.date) } : {}), start, until, ...(sun ? { sun } : {}),
    states, timeline, expect, source: 'file',
  };
}

/** Rules from an exported automations.yaml: a list, {automation: [...]} or one automation. */
export function readAutomations(v: unknown, source: string): Rule[] {
  const items = Array.isArray(v) ? v : isObj(v) && Array.isArray(v.automation) ? v.automation : isObj(v) ? [v] : [];
  return items.filter(isObj).map((a, i) => ({ id: String(a.id ?? `${source}#${i + 1}`), title: String(a.alias ?? a.id ?? `automation ${i + 1}`), source, config: a }));
}

// ---- what the evaluator covers -----------------------------------------------------------------------

const TRIGGER_KEYS: Record<string, string[]> = {
  state: ['entity_id', 'from', 'to', 'not_from', 'not_to', 'for'],
  numeric_state: ['entity_id', 'above', 'below', 'for'],
  time: ['at'], sun: ['event', 'offset'],
};
const COND_KEYS: Record<string, string[]> = {
  state: ['entity_id', 'state'], numeric_state: ['entity_id', 'above', 'below'], sun: ['after', 'before', 'after_offset', 'before_offset'],
  time: ['after', 'before', 'weekday'], and: ['conditions'], or: ['conditions'], not: ['conditions'],
};
const COMMON = new Set(['id', 'alias', 'enabled', 'trigger', 'platform', 'condition', 'variables']);

/** Why a rule cannot be evaluated faithfully; empty when it can. */
export function unsupportedParts(config: Record<string, any>): string[] {
  const out: string[] = [];
  const triggers = list(config.triggers ?? config.trigger), conditions = list(config.conditions ?? config.condition), actions = list(config.actions ?? config.action);
  if (JSON.stringify([triggers, conditions]).includes('{{')) out.push('templates in triggers or conditions');
  if (config.mode && !['single', 'restart', 'parallel'].includes(config.mode)) out.push(`mode ${config.mode}`);
  if (!triggers.length) out.push('no trigger');
  triggers.forEach((tr, i) => {
    const kind = tr?.trigger ?? tr?.platform;
    const keys = TRIGGER_KEYS[kind];
    if (!keys) { out.push(`trigger ${i + 1}: ${kind ?? '?'} triggers`); return; }
    const extra = Object.keys(tr).filter((k) => !keys.includes(k) && !COMMON.has(k));
    if (extra.length) out.push(`trigger ${i + 1}: ${kind} with ${extra.join(', ')}`);
    if (kind === 'time' && list(tr.at).some((a) => !Number.isFinite(clock(a)))) out.push(`trigger ${i + 1}: time at an entity`);
    if ((kind === 'state' || kind === 'numeric_state') && !list(tr.entity_id).length) out.push(`trigger ${i + 1}: ${kind} without entity_id`);
    if (tr.for !== undefined && !Number.isFinite(seconds(tr.for))) out.push(`trigger ${i + 1}: for that is not a duration`);
    if (kind === 'sun' && tr.event !== 'sunrise' && tr.event !== 'sunset') out.push(`trigger ${i + 1}: sun event ${tr.event}`);
  });
  const cond = (c: any, at: string) => {
    if (typeof c === 'string') { out.push(`${at}: shorthand template condition`); return; }
    const kind = c?.condition, keys = COND_KEYS[kind];
    if (!keys) { out.push(`${at}: ${kind ?? '?'} conditions`); return; }
    const extra = Object.keys(c).filter((k) => !keys.includes(k) && !COMMON.has(k));
    if (extra.length) out.push(`${at}: ${kind} with ${extra.join(', ')}`);
    if (kind === 'and' || kind === 'or' || kind === 'not') list(c.conditions).forEach((x, j) => cond(x, `${at}.${j + 1}`));
  };
  conditions.forEach((c, i) => cond(c, `condition ${i + 1}`));
  actions.forEach((a, i) => {
    const at = `action ${i + 1}`;
    if (!isObj(a)) { out.push(`${at}: not a mapping`); return; }
    if (a.delay !== undefined) { if (!Number.isFinite(seconds(a.delay))) out.push(`${at}: delay that is not a duration`); return; }
    if (a.condition !== undefined) { cond(a, at); return; }
    if (a.stop !== undefined) return;
    const svc = a.action ?? a.service;
    if (typeof svc !== 'string' || !/^[a-z_]+\.[a-z0-9_]+$/.test(svc)) { out.push(`${at}: ${Object.keys(a).filter((k) => !COMMON.has(k))[0] ?? '?'} actions`); return; }
    const t = a.target ?? {};
    if (t.area_id !== undefined || t.device_id !== undefined || t.floor_id !== undefined || t.label_id !== undefined) out.push(`${at}: targets by area, device, floor or label`);
    if (JSON.stringify([t, a.entity_id ?? null]).includes('{{')) out.push(`${at}: a templated target`);
  });
  return out;
}

// ---- running -----------------------------------------------------------------------------------------

/** Domains whose turn_on/turn_off/toggle, open/close and lock/unlock change a simulated state. */
function effect(service: string, now: string | undefined): string | undefined {
  const [dom, s] = service.split('.');
  if (s === 'turn_on' && dom !== 'scene' && dom !== 'script') return 'on';
  if (s === 'turn_off') return 'off';
  if (s === 'toggle') return now === 'on' ? 'off' : 'on';
  if (s === 'open_cover' || s === 'open_valve') return 'open';
  if (s === 'close_cover' || s === 'close_valve') return 'closed';
  if (s === 'lock') return 'locked';
  if (s === 'unlock') return 'unlocked';
  return undefined;
}
const isNotify = (service: string) => domain(service) === 'notify' || service === 'persistent_notification.create';

export interface RunOptions {
  /** YYYY-MM-DD when the scenario gives none. */
  date: string;
  /** Sunrise and sunset HH:MM for the scenario's day (the scenario's own `sun` wins), and where they came from. */
  sun?: { sunrise: string; sunset: string; from: string };
  /** The house's sunrise and sunset for any date the run passes into (not used when the scenario gives `sun`). */
  sunFor?: (date: string) => SunDay;
  /** Entity → name, for the report. */
  names?: Record<string, string>;
  /** Model id → its first entity, so a scenario may set a thing by id. */
  things?: Record<string, string>;
}

/** Run `rules` over `scenario`: the timeline, what fired and why, the simulated calls, and expected vs actual. */
export function runScenario(scenario: Scenario, rules: Rule[], opts: RunOptions): ScenarioReport {
  const date = scenario.date ?? opts.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ScenarioError('date is YYYY-MM-DD');
  const notes = [...(scenario.notes ?? [])];
  const sun = scenario.sun ? { ...scenario.sun, from: 'the scenario' } : opts.sun ?? { sunrise: '06:00', sunset: '18:00', from: 'assumed (no site location)' };
  const own = sunClock(sun, undefined), sunAt = scenario.sun || !opts.sunFor ? own : sunClock(undefined, opts.sunFor);
  const day0 = Date.parse(`${date}T00:00:00Z`) / 1000;
  const startTod = clock(scenario.start);
  /** HH:MM before the start's time of day is the next day; a full date is taken as is. */
  const at = (s: string) => {
    if (s.includes('T')) return Date.parse(`${s.length === 16 ? s + ':00' : s}Z`) / 1000;
    const c = clock(s);
    return day0 + c + (Number.isFinite(startTod) && c < startTod ? 86400 : 0);
  };
  const start = at(scenario.start), until = Math.max(at(scenario.until), start);
  const names = opts.names ?? {};
  const nm = (e: string) => names[e] ?? e;
  const entityOf = (k: string) => (ENTITY.test(k) ? k : opts.things?.[k] ?? k);

  const statuses: RuleStatus[] = rules.map((r) => {
    const bad = unsupportedParts(r.config);
    return { id: r.id, title: r.title, source: r.source, supported: !bad.length, ...(bad.length ? { unsupported: bad } : {}), fired: 0 };
  });
  const live = rules.map((r, i) => ({ r, st: statuses[i] })).filter((x) => x.st.supported).map(({ r, st }) => ({
    r, st,
    triggers: list(r.config.triggers ?? r.config.trigger), conditions: list(r.config.conditions ?? r.config.condition),
    actions: list(r.config.actions ?? r.config.action), mode: r.config.mode ?? 'single',
    runs: [] as { id: number; step: number }[],
  }));
  type Live = (typeof live)[number];

  const states = new Map<string, string>(Object.entries(scenario.states).map(([k, v]) => [entityOf(k), v]));
  const history = new Map<string, { t: number; state: string }[]>();
  for (const [e, s] of states) history.set(e, [{ t: start, state: s }]);
  const steps: Step[] = [], calls: Call[] = [];
  const log = (t: number, kind: StepKind, text: string, rule?: string, entities?: string[]) => steps.push({ at: fmt(t), kind, text, ...(rule ? { rule } : {}), ...(entities ? { entities } : {}) });

  // the queue: scenario changes, `for` checks, clock triggers and run continuations, in time order
  type Item = { t: number; seq: number; set?: { entity: string; state: string; note?: string }; check?: { L: Live; tr: number; entity: string; state: string }; clock?: { L: Live; tr: number }; resume?: { L: Live; run: number } };
  const queue: Item[] = [];
  let seq = 0;
  const push = (it: Omit<Item, 'seq'>) => queue.push({ ...it, seq: seq++ });
  for (const c of scenario.timeline) {
    const t = at(c.at);
    Object.entries(c.set).forEach(([k, s], i) => push({ t, set: { entity: entityOf(k), state: s, ...(i === 0 && c.note ? { note: c.note } : {}) } }));
  }
  for (const L of live) L.triggers.forEach((tr, n) => {
    const kind = tr.trigger ?? tr.platform;
    if (kind !== 'time' && kind !== 'sun') return;
    // the days around too: an offset can carry a sun trigger past midnight
    for (let d = start - tod(start) - 86400; d <= until + 86400; d += 86400) {
      const offs = kind === 'time' ? list(tr.at).map(clock) : [sunAt(d)[tr.event === 'sunrise' ? 'sunrise' : 'sunset'] + (tr.offset ? seconds(tr.offset) : 0)];
      for (const off of offs) if (d + off >= start && d + off <= until) push({ t: d + off, clock: { L, tr: n } });
    }
  });

  const num = (s: string | undefined) => (s === undefined || s === '' ? NaN : Number(s));
  const inRange = (tr: any, s: string | undefined) => {
    const v = num(s);
    return Number.isFinite(v) && (tr.above === undefined || v > tr.above) && (tr.below === undefined || v < tr.below);
  };
  const describe = (tr: any, e?: string, s?: string) => {
    const kind = tr.trigger ?? tr.platform;
    if (kind === 'time') return `it is ${hm(clock(list(tr.at)[0]))}`;
    if (kind === 'sun') return `${tr.event}${tr.offset ? ` ${tr.offset}` : ''}`;
    if (kind === 'numeric_state') return `${nm(e!)} is ${s}${tr.above !== undefined ? `, above ${tr.above}` : ''}${tr.below !== undefined ? `, below ${tr.below}` : ''}${tr.for ? ` for ${spoken(seconds(tr.for))}` : ''}`;
    return `${nm(e!)} → ${s}${tr.for ? ` for ${spoken(seconds(tr.for))}` : ''}`;
  };

  let runId = 0, depth = 0;
  const setState = (t: number, entity: string, state: string) => {
    const old = states.get(entity);
    states.set(entity, state);
    if (old === state) return false;
    history.set(entity, [...(history.get(entity) ?? []), { t, state }]);
    if (++depth > 500) throw new ScenarioError('the rules keep triggering each other (more than 500 changes in a row)');
    try { changed(t, entity, old, state); } finally { depth--; }
    return true;
  };
  const changed = (t: number, entity: string, old: string | undefined, state: string) => {
    // a pending `for` ends when the state leaves what it waits for
    for (let k = queue.length - 1; k >= 0; k--) {
      const c = queue[k].check;
      if (!c || c.entity !== entity) continue;
      const tr = c.L.triggers[c.tr];
      if ((tr.trigger ?? tr.platform) === 'numeric_state' ? !inRange(tr, state) : c.state !== state) queue.splice(k, 1);
    }
    for (const L of live) L.triggers.forEach((tr, n) => {
      const kind = tr.trigger ?? tr.platform;
      if ((kind !== 'state' && kind !== 'numeric_state') || !list(tr.entity_id).includes(entity)) return;
      if (kind === 'state') {
        if (tr.to !== undefined && !list(tr.to).map(stateText).includes(state)) return;
        if (tr.from !== undefined && !list(tr.from).map(stateText).includes(old ?? 'unknown')) return;
        if (tr.not_to !== undefined && list(tr.not_to).map(stateText).includes(state)) return;
        if (tr.not_from !== undefined && list(tr.not_from).map(stateText).includes(old ?? 'unknown')) return;
      } else if (!inRange(tr, state) || inRange(tr, old)) return;
      if (tr.for && seconds(tr.for) > 0) push({ t: t + seconds(tr.for), check: { L, tr: n, entity, state } });
      else fire(t, L, describe(tr, entity, state));
    });
  };

  const resume = (t: number, L: Live, run: { id: number; step: number }) => {
    const id = L.r.id;
    while (run.step < L.actions.length) {
      const a = L.actions[run.step++];
      if (a.delay !== undefined) {
        const sec = seconds(a.delay);
        log(t, 'wait', `wait ${spoken(sec)} (until ${hm(t + sec)})`, id);
        push({ t: t + sec, resume: { L, run: run.id } });
        return;
      }
      if (a.stop !== undefined) { log(t, 'stop', `stop: ${a.stop}`, id); break; }
      if (a.condition !== undefined) {
        const r = checkCondition(a, { t, states, ...sunAt(t), nm });
        if (!r.ok) { log(t, 'stop', `stops: ${r.why}`, id); break; }
        continue;
      }
      const service = String(a.action ?? a.service);
      const targets = list(a.target?.entity_id ?? a.entity_id ?? a.data?.entity_id).map(String);
      const data = a.data && Object.keys(a.data).length ? { ...a.data } : undefined;
      const lost = targets.filter((e) => states.get(e) === 'unavailable');
      calls.push({ at: fmt(t), rule: id, service, targets, ...(data ? { data } : {}), ...(lost.length ? { lost } : {}) });
      if (isNotify(service)) log(t, 'notify', `${service}: ${String(data?.title ? `${data.title}: ` : '')}${String(data?.message ?? '(no message)')}`, id);
      else log(t, 'call', `${service} ${targets.map(nm).join(', ') || '(no entity)'}${data?.brightness_pct !== undefined ? ` at ${data.brightness_pct}%` : ''}`, id, targets);
      if (lost.length) log(t, 'lost', `${lost.map(nm).join(', ')} ${lost.length === 1 ? 'is' : 'are'} unavailable: the call does nothing`, id, lost);
      const next = effect(service, undefined);
      if (next !== undefined) for (const e of targets) if (!lost.includes(e)) setState(t, e, effect(service, states.get(e))!);
    }
    L.runs = L.runs.filter((r) => r !== run);
    log(t, 'done', 'run finished', id);
  };
  const fire = (t: number, L: Live, why: string) => {
    const id = L.r.id;
    for (const c of L.conditions) {
      const r = checkCondition(c, { t, states, ...sunAt(t), nm });
      if (!r.ok) { log(t, 'blocked', `${why}, but ${r.why}`, id); return; }
    }
    if (L.runs.length && L.mode === 'single') { log(t, 'ignored', `${why}: already running (mode single), ignored`, id); return; }
    if (L.runs.length && L.mode === 'restart') {
      for (let k = queue.length - 1; k >= 0; k--) if (queue[k].resume?.L === L) queue.splice(k, 1);
      L.runs = [];
      log(t, 'restart', `${why}: the running one starts again`, id);
    } else log(t, 'fire', `${why}${L.conditions.length ? ': conditions hold' : ''}`, id);
    L.st.fired++;
    const run = { id: ++runId, step: 0 };
    L.runs.push(run);
    resume(t, L, run);
  };

  let guard = 0;
  try {
    while (queue.length) {
      if (++guard > 100_000) throw new ScenarioError('the scenario did not settle');
      queue.sort((a, b) => a.t - b.t || a.seq - b.seq);
      const it = queue.shift()!;
      if (it.t > until) break;
      if (it.set) {
        const old = states.get(it.set.entity);
        if (old === it.set.state) continue;
        log(it.t, 'set', `${it.set.note ? `${it.set.note}: ` : ''}${nm(it.set.entity)} ${old ?? 'unknown'} → ${it.set.state}`, undefined, [it.set.entity]);
        setState(it.t, it.set.entity, it.set.state);
      } else if (it.check) fire(it.t, it.check.L, describe(it.check.L.triggers[it.check.tr], it.check.entity, it.check.state));
      else if (it.clock) fire(it.t, it.clock.L, describe(it.clock.L.triggers[it.clock.tr]));
      else if (it.resume) { const run = it.resume.L.runs.find((r) => r.id === it.resume!.run); if (run) resume(it.t, it.resume.L, run); }
    }
  } catch (e) {
    if (e instanceof SimError) throw new ScenarioError(e.message);
    throw e;
  }

  // expected vs actual
  const stateAt = (e: string, t: number) => {
    let s: string | undefined;
    for (const h of history.get(e) ?? []) if (h.t <= t) s = h.state;
    return s ?? 'unknown';
  };
  const expectations = scenario.expect.map((x): ExpectResult => {
    const by = x.by ? at(x.by) : until, from = x.after ? at(x.after) : start;
    const window = calls.filter((c) => { const t = Date.parse(c.at + 'Z') / 1000; return t >= from && t <= by; });
    const when = `${x.after ? `between ${hm(from)} and ` : 'by '}${hm(by)}`;
    let text: string, hit: boolean, actual: string;
    if (x.state) {
      const want = Object.entries(x.state).map(([k, v]) => [entityOf(k), v] as const);
      text = `${want.map(([e, v]) => `${nm(e)} is ${v}`).join(', ')} at ${hm(by)}`;
      const wrong = want.filter(([e, v]) => stateAt(e, by) !== v);
      hit = !wrong.length;
      actual = wrong.length ? wrong.map(([e]) => `${nm(e)} is ${stateAt(e, by)}`).join(', ') : 'as expected';
    } else if (x.notify !== undefined) {
      const needle = x.notify === true ? '' : x.notify.toLowerCase();
      const found = window.filter((c) => isNotify(c.service) && `${c.service} ${c.data?.title ?? ''} ${c.data?.message ?? ''}`.toLowerCase().includes(needle));
      text = `a notification${needle ? ` about "${x.notify}"` : ''} ${when}`;
      hit = found.length > 0;
      actual = found.length ? `${found[0].service} at ${found[0].at.slice(11, 16)}: ${String(found[0].data?.message ?? '')}`.trim() : 'no notification';
    } else {
      const svc = x.service!, targets = list(x.target).map(String).map(entityOf);
      const match = (c: Call) => (svc === '*' || c.service === svc || (svc.endsWith('.*') && domain(c.service) === svc.slice(0, -2))) && targets.every((e) => c.targets.includes(e));
      const found = window.filter(match);
      text = `${svc}${targets.length ? ` on ${targets.map(nm).join(', ')}` : ''} ${when}`;
      hit = found.length > 0;
      const c = found[0];
      actual = c ? `${c.service} at ${c.at.slice(11, 16)} by ${c.rule}${c.lost ? ` (lost: ${c.lost.join(', ')} unavailable)` : ''}` : window.length ? `no such call (${window.length} other call(s))` : 'no call';
    }
    if (x.not) text = `no ${text}`;
    return { text: x.note ? `${text} (${x.note})` : text, pass: x.not ? !hit : hit, actual };
  });
  if (!rules.length) notes.push('no automations: add drafts (automation <house> new) or --automations f.yaml');
  const unsupported = statuses.filter((s) => !s.supported).length;
  if (unsupported) notes.push(`${unsupported} rule(s) not run: unsupported (see rules)`);
  return {
    name: scenario.name, title: scenario.title, date, start: fmt(start), until: fmt(until), sun,
    rules: statuses, steps, calls, expectations, pass: !scenario.skipped && expectations.every((e) => e.pass),
    ...(scenario.skipped ? { skipped: scenario.skipped } : {}), notes,
    final: Object.fromEntries([...states].sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

// ---- built-in scenarios, made from the house's bindings ----------------------------------------------

export const BUILTINS = ['arrival', 'bedtime', 'door-left-open', 'leak', 'outage', 'device-loss'] as const;
export const BUILTIN_TEXT: Record<(typeof BUILTINS)[number], string> = {
  arrival: 'someone comes home after dark through the entrance door; the entrance lights come on',
  bedtime: 'the evening winds down; lights outside the bedrooms are off by 23:30',
  'door-left-open': 'an outside door is left open; someone is told within 15 minutes',
  leak: 'a leak sensor goes wet at night; someone is told (and a water valve closes)',
  outage: 'mains-powered devices go unavailable for half an hour; motion works the lights again after',
  'device-loss': 'a sensor a rule depends on goes unavailable; someone is told within 15 minutes',
};
/** Domains whose devices run on mains (an outage makes them unavailable); sensors are taken to be on batteries. */
export const MAINS = ['light', 'switch', 'fan', 'media_player', 'climate', 'cover', 'water_heater', 'humidifier', 'vacuum', 'valve'];

const hhmm = (sec: number) => { const s = ((Math.round(sec / 60) * 60) % 86400 + 86400) % 86400; return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`; };

/** The six built-ins for this house: entities picked by kind and room. One the house cannot support says why. */
export function builtinScenarios(ix: ModelIndex, opts: { sun?: { sunrise: string; sunset: string }; rules?: Rule[] } = {}): Scenario[] {
  const things = [...ix.things.values()];
  const ents = (pick: (t: Thing) => boolean, dom?: RegExp) => [...new Set(things.filter(pick).flatMap((t) => t.entities).filter((e) => !dom || dom.test(e)))];
  const room = (t: Thing | undefined) => (t?.parent && ix.things.get(t.parent)?.kind === 'room' ? ix.things.get(t.parent) : undefined);
  const lampsIn = (r: Thing) => ix.inside(r.id).filter((t) => t.type === 'lamp').flatMap((t) => t.entities).filter((e) => e.startsWith('light.'));
  const motionIn = (r: Thing) => ix.inside(r.id).filter((t) => t.type === 'motion').flatMap((t) => t.entities).filter((e) => e.startsWith('binary_sensor.'));
  const luxIn = (r: Thing) => ix.inside(r.id).flatMap((t) => t.entities).filter((e) => /^sensor\..*(illuminance|lux|light_level)/.test(e));
  const allLights = ents((t) => t.kind === 'item', /^light\./);
  const allMotion = ents((t) => t.type === 'motion', /^binary_sensor\./);
  // the entrance: a door with a contact sensor, a front/entrance/main one first
  const doors = things.filter((t) => t.kind === 'opening' && t.type === 'door' && t.entities.some((e) => /^binary_sensor\./.test(e)));
  const door = doors.find((t) => /front|entr|main|outer|outside/i.test(`${t.name} ${t.id}`)) ?? doors.find((t) => /hall/i.test(room(t)?.name ?? '')) ?? doors[0];
  const doorE = door?.entities.find((e) => e.startsWith('binary_sensor.'));
  const entry = room(door) ?? things.find((t) => t.kind === 'room' && /hall|entr/i.test(t.name) && lampsIn(t).length);
  const entryLights = entry ? lampsIn(entry) : [];
  const entryMotion = entry ? motionIn(entry) : [];
  const light = entryLights[0] ?? allLights[0];
  const motion = entryMotion[0] ?? allMotion[0];
  const given = clock(opts.sun?.sunset ?? '18:00'), sunset = Number.isFinite(given) ? given : 18 * 3600;   // a day without one
  const skip = (name: (typeof BUILTINS)[number], why: string): Scenario => ({ name, title: BUILTIN_TEXT[name], start: '00:00', until: '00:00', states: {}, timeline: [], expect: [], skipped: why, source: 'built-in' });
  const dark = Object.fromEntries((entry ? luxIn(entry) : []).map((e) => [e, '5']));
  const off = (es: string[]) => Object.fromEntries(es.map((e) => [e, 'off']));
  const out: Scenario[] = [];

  // arrival: an hour after sunset (between 17:00 and 22:00)
  {
    const T = Math.min(Math.max(Math.ceil((sunset + 3600) / 300) * 300, 17 * 3600), 22 * 3600);
    if (!doorE && !motion) out.push(skip('arrival', 'no door contact or motion sensor is bound'));
    else {
      const timeline: ScenarioChange[] = [{ at: hhmm(T), set: { 'zone.home': '1' }, note: 'someone arrives home' }];
      if (doorE) timeline.push({ at: hhmm(T + 60), set: { [doorE]: 'on' }, note: `${door!.name} opens` }, { at: hhmm(T + 120), set: { [doorE]: 'off' }, note: `${door!.name} closes` });
      if (motion) timeline.push({ at: hhmm(T + 90), set: { [motion]: 'on' }, note: 'motion inside' }, { at: hhmm(T + 300), set: { [motion]: 'off' } });
      timeline.sort((a, b) => clock(a.at) - clock(b.at));
      out.push({
        name: 'arrival', title: BUILTIN_TEXT.arrival, start: hhmm(T - 300), until: hhmm(T + 1800), source: 'built-in',
        states: { 'zone.home': '0', ...(doorE ? { [doorE]: 'off' } : {}), ...(motion ? { [motion]: 'off' } : {}), ...off(entryLights.length ? entryLights : light ? [light] : []), ...dark },
        timeline,
        expect: light ? [{ by: hhmm(T + 180), service: 'light.turn_on', target: light, note: `${entry?.name ?? 'entrance'} light` }] : [],
        ...(light ? {} : { notes: ['no light is bound: nothing to expect'] }),
      });
    }
  }

  // bedtime: lights outside bedrooms on at 22:30, the TV goes off, motion stops; they are off by 23:30
  {
    const bedrooms = things.filter((t) => t.kind === 'room' && /bed|sov/i.test(`${t.name} ${t.id}`));
    const bedLights = new Set(bedrooms.flatMap(lampsIn));
    const others = allLights.filter((e) => !bedLights.has(e));
    if (!others.length) out.push(skip('bedtime', 'no light outside a bedroom is bound'));
    else {
      const media = ents((t) => t.kind === 'item', /^media_player\./);
      const bedMotion = bedrooms.flatMap(motionIn);
      const otherMotion = allMotion.filter((e) => !bedMotion.includes(e));
      const timeline: ScenarioChange[] = [];
      if (media.length) timeline.push({ at: '22:50', set: Object.fromEntries(media.map((e) => [e, 'off'])), note: 'the TV goes off' });
      if (otherMotion.length) timeline.push({ at: '22:55', set: off(otherMotion), note: 'nobody moves downstairs' });
      if (bedMotion.length) timeline.push({ at: '23:00', set: { [bedMotion[0]]: 'on' }, note: 'someone goes to bed' }, { at: '23:05', set: { [bedMotion[0]]: 'off' } });
      if (!timeline.length) timeline.push({ at: '23:00', set: { 'zone.home': '1' }, note: 'bedtime' });
      out.push({
        name: 'bedtime', title: BUILTIN_TEXT.bedtime, start: '22:30', until: '23:45', source: 'built-in',
        states: { 'zone.home': '1', ...Object.fromEntries(others.map((e) => [e, 'on'])), ...Object.fromEntries(media.map((e) => [e, 'on'])), ...Object.fromEntries(otherMotion.map((e) => [e, 'on'])), ...off(bedMotion) },
        timeline, expect: [{ by: '23:30', state: off(others), note: 'lights outside the bedrooms' }],
      });
    }
  }

  // door left open: open at 15:00 and not closed
  if (!doorE) out.push(skip('door-left-open', 'no door contact sensor is bound'));
  else out.push({
    name: 'door-left-open', title: BUILTIN_TEXT['door-left-open'], start: '14:55', until: '15:30', source: 'built-in',
    states: { 'zone.home': '1', [doorE]: 'off' },
    timeline: [{ at: '15:00', set: { [doorE]: 'on' }, note: `${door!.name} opens and stays open` }],
    expect: [{ by: '15:15', notify: true, note: `${door!.name} open` }],
  });

  // leak at 03:00
  {
    const leaks = ents((t) => t.type === 'leak', /^binary_sensor\./);
    const leakE = leaks[0] ?? things.flatMap((t) => t.entities).find((e) => /^binary_sensor\..*(leak|moisture|water)/.test(e));
    const valve = things.flatMap((t) => t.entities).find((e) => /^valve\./.test(e) || /^switch\..*(valve|water_main|main_water)/.test(e));
    if (!leakE) out.push(skip('leak', 'no leak sensor is bound (a floor\'s leaks: entry or a binary_sensor.*leak*)'));
    else out.push({
      name: 'leak', title: BUILTIN_TEXT.leak, start: '02:55', until: '03:30', source: 'built-in',
      states: { 'zone.home': '1', [leakE]: 'off', ...(valve ? { [valve]: valve.startsWith('valve.') ? 'open' : 'on' } : {}) },
      timeline: [{ at: '03:00', set: { [leakE]: 'on' }, note: 'water on the floor' }],
      expect: [{ by: '03:02', notify: true, note: 'leak' },
        ...(valve ? [{ by: '03:02', service: valve.startsWith('valve.') ? 'valve.close_valve' : 'switch.turn_off', target: valve, note: 'water shut off' }] : [])],
    });
  }

  // outage: mains devices unavailable 20:10-20:40; motion during it is lost; motion after it works again
  {
    const mains = [...new Set(things.flatMap((t) => t.entities).filter((e) => MAINS.includes(domain(e))))];
    const trigger = motion ?? doorE;
    if (!mains.length || !trigger) out.push(skip('outage', !mains.length ? 'no mains-powered device (light, switch, ...) is bound' : 'no motion or door sensor is bound'));
    else {
      const before = Object.fromEntries(mains.map((e) => [e, domain(e) === 'cover' ? 'closed' : domain(e) === 'valve' ? 'open' : 'off']));
      out.push({
        name: 'outage', title: BUILTIN_TEXT.outage, start: '20:00', until: '21:00', source: 'built-in',
        states: { 'zone.home': '1', [trigger]: 'off', ...before, ...dark },
        timeline: [
          { at: '20:10', set: Object.fromEntries(mains.map((e) => [e, 'unavailable'])), note: 'power out' },
          { at: '20:15', set: { [trigger]: 'on' }, note: 'motion in the dark (battery sensor)' }, { at: '20:16', set: { [trigger]: 'off' } },
          { at: '20:40', set: before, note: 'power back' },
          { at: '20:45', set: { [trigger]: 'on' }, note: 'motion again' }, { at: '20:46', set: { [trigger]: 'off' } },
        ],
        expect: light ? [{ after: '20:40', by: '20:47', service: 'light.turn_on', target: light, note: 'the light follows motion after the outage' }] : [{ by: '21:00', state: before, note: 'devices back' }],
        notes: [`mains: ${MAINS.join(', ')} entities (${mains.length}); sensors are taken to run on batteries`],
      });
    }
  }

  // device loss: the sensor the first rule listens to, else the entrance motion or door sensor
  {
    const used = (opts.rules ?? []).flatMap((r) => list(r.config.triggers ?? r.config.trigger)).flatMap((tr) => list(tr?.entity_id).map(String)).find((e) => /^(binary_sensor|sensor)\./.test(e));
    const dev = used ?? motion ?? doorE;
    if (!dev) out.push(skip('device-loss', 'no sensor is bound'));
    else out.push({
      name: 'device-loss', title: BUILTIN_TEXT['device-loss'], start: '18:55', until: '19:30', source: 'built-in',
      states: { 'zone.home': '1', [dev]: dev.startsWith('sensor.') ? '10' : 'off' },
      timeline: [{ at: '19:00', set: { [dev]: 'unavailable' }, note: 'the device drops off the network' }],
      expect: [{ by: '19:15', notify: true, note: `${ix.nameOf(dev) ?? dev} unavailable` }],
    });
  }
  return out;
}

// ---- the report as text ------------------------------------------------------------------------------

const MARK: Partial<Record<StepKind, string>> = { set: '·', fire: '▶', restart: '▶', blocked: '✗', ignored: '✗', call: '→', notify: '✉', lost: '!', stop: '■' };
export function scenarioText(r: ScenarioReport): string {
  const out = [`${r.name}: ${r.title}`];
  if (r.skipped) { out.push(`  skipped: ${r.skipped}`); return out.join('\n'); }
  out.push(`  ${r.date} ${r.start.slice(11, 16)}–${r.until.slice(11, 16)} · sunrise ${r.sun.sunrise}, sunset ${r.sun.sunset} (${r.sun.from}) · simulated, nothing is sent`);
  for (const s of r.rules) out.push(`  rule ${s.id} (${s.source}): ${s.supported ? `fired ${s.fired}×` : `unsupported: ${s.unsupported!.join('; ')}`}`);
  for (const s of r.steps) if (s.kind !== 'done' && s.kind !== 'wait') out.push(`  ${s.at.slice(11, 16)} ${MARK[s.kind] ?? ' '} ${s.rule ? `[${s.rule}] ` : ''}${s.text}`);
  for (const e of r.expectations) out.push(`  ${e.pass ? 'PASS' : 'FAIL'} ${e.text}${e.pass ? '' : ` — got: ${e.actual}`}`);
  if (!r.expectations.length) out.push('  (no expectations)');
  for (const n of r.notes) out.push(`  note: ${n}`);
  return out.join('\n');
}
