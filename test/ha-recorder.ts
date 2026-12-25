// A made-up recorder for the fake Home Assistant (test/ha-fake.ts, option `recorder`): state rows and events with their
// contexts, and the traces still kept. It answers history/history_during_period, logbook/get_events, trace/contexts and
// trace/get the way Home Assistant does, with its limits: the history has no contexts; a logbook entry of a state change
// names the person or the first thing of its context but not the context's id; only a run's entry carries that id;
// continuous sensors are not in the logbook; a context filter excludes entity ids. Made-up names only.

import type { FakeRecorder } from './ha-fake.ts';

export interface FakeContext { id: string; parent_id?: string | null; user_id?: string | null }
export interface StateRow { entity: string; state: string; at: string; ctx: FakeContext; /** default: `at` (a row of an attribute change has an earlier one) */ changed?: string }
export interface EventRow { event: 'automation_triggered' | 'script_started' | 'call_service' | 'homeassistant_start' | 'homeassistant_stop' | 'homekit_state_change';
  at: string; ctx: FakeContext; entity?: string; name?: string; source?: string; domain?: string; service?: string; message?: string }
export interface FakeTrace { domain: 'automation' | 'script'; item_id: string; run_id: string; [k: string]: unknown; context: FakeContext }
export interface RecorderData { states: StateRow[]; events: EventRow[]; traces: FakeTrace[]; timeZone?: string }

const s = (at: string) => Date.parse(at) / 1000;

export function fakeRecorder(d: RecorderData): FakeRecorder {
  const describe = (e: EventRow) => {
    if (e.event === 'automation_triggered') return { name: e.name, message: e.source ? `triggered by ${e.source}` : 'triggered', source: e.source, entity_id: e.entity, context_id: e.ctx.id, domain: 'automation' };
    if (e.event === 'script_started') return { name: e.name, message: 'started', entity_id: e.entity, context_id: e.ctx.id, domain: 'script' };
    if (e.event === 'homekit_state_change') return { name: 'HomeKit', message: e.message, entity_id: e.entity, domain: 'homekit' };
    if (e.event === 'homeassistant_start' || e.event === 'homeassistant_stop') return { name: 'Home Assistant', message: e.event.endsWith('start') ? 'started' : 'stopped', icon: 'mdi:home-assistant', domain: 'homeassistant' };
    return null;
  };
  type Row = { at: string; ctx: FakeContext; state?: StateRow; event?: EventRow };
  const rows = (): Row[] => [...d.events.map((event) => ({ at: event.at, ctx: event.ctx, event })), ...d.states.filter((x) => !x.changed || x.changed === x.at).map((state) => ({ at: state.at, ctx: state.ctx, state }))]
    .sort((a, b) => s(a.at) - s(b.at));

  function logbook(m: any): unknown {
    if (m.context_id && m.entity_ids) throw new Error("can't pass in both context_id and entity_ids");
    const from = s(m.start_time), to = s(m.end_time ?? new Date().toISOString()), all = rows().filter((r) => s(r.at) >= from && s(r.at) <= to);
    const first = new Map<string, Row>();
    for (const r of all) if (!first.has(r.ctx.id)) first.set(r.ctx.id, r);
    const out: any[] = [];
    let prev = new Map<string, string>();
    for (const r of all) {
      const id = r.state?.entity ?? r.event?.entity;
      const repeat = r.state && prev.get(r.state.entity) === r.state.state;
      if (r.state) prev = prev.set(r.state.entity, r.state.state);
      if (m.entity_ids && !(id && m.entity_ids.includes(id))) continue;
      if (m.context_id && r.ctx.id !== m.context_id) continue;
      if (r.event?.event === 'call_service' || (r.state && (repeat || /^sensor\..*(temperature|humidity|power)/.test(r.state.entity)))) continue;
      const entry: any = r.state ? { state: r.state.state, entity_id: r.state.entity } : describe(r.event!);
      if (!entry) continue;
      entry.when = s(r.at);
      if (r.ctx.user_id) entry.context_user_id = r.ctx.user_id;
      let c = first.get(r.ctx.id);
      if (c === r) c = r.ctx.parent_id ? first.get(r.ctx.parent_id) : undefined;
      if (c && c !== r) {
        if (c.state) Object.assign(entry, { context_state: c.state.state, context_entity_id: c.state.entity });
        else if (c.event!.event === 'call_service') Object.assign(entry, { context_domain: c.event!.domain, context_service: c.event!.service, context_event_type: 'call_service' });
        else { const x: any = describe(c.event!); Object.assign(entry, { context_event_type: c.event!.event, context_domain: x.domain, context_name: x.name, context_message: x.message, ...(x.source ? { context_source: x.source } : {}), ...(x.entity_id ? { context_entity_id: x.entity_id } : {}) }); }
      }
      out.push(entry);
    }
    return out;
  }

  function history(m: any): Record<string, unknown[]> {
    const from = s(m.start_time), to = s(m.end_time), out: Record<string, unknown[]> = {};
    for (const id of m.entity_ids ?? []) {
      const list = d.states.filter((x) => x.entity === id && (!x.changed || x.changed === x.at)).sort((a, b) => s(a.at) - s(b.at));
      const before = list.filter((x) => s(x.at) <= from).at(-1), within = list.filter((x) => s(x.at) > from && s(x.at) < to + 0.0005);
      const got: { s: string; lu: number }[] = before ? [{ s: before.state, lu: from }] : [];
      for (const x of within) if (!m.minimal_response || got.at(-1)?.s !== x.state) got.push({ s: x.state, lu: s(x.at) });
      if (got.length) out[id] = got;
    }
    return out;
  }

  return {
    config: { time_zone: d.timeZone ?? 'UTC' },
    answer(m) {
      switch (m.type) {
        case 'history/history_during_period': return { result: history(m) };
        case 'logbook/get_events': return { result: logbook(m) };
        case 'trace/contexts': return { result: Object.fromEntries(d.traces.filter((t) => !m.item_id || (t.domain === m.domain && t.item_id === m.item_id)).map((t) => [t.context.id, { domain: t.domain, item_id: t.item_id, run_id: t.run_id }])) };
        case 'trace/get': { const t = d.traces.find((x) => x.domain === m.domain && x.item_id === m.item_id && x.run_id === m.run_id); return t ? { result: t } : undefined; }
        default: return undefined;
      }
    },
  };
}

/** The user ids the made-up people have; tests check that they never reach the page. */
export const ANNA = 'a11ce0a11ce0a11ce0a11ce0a11ce0a1', OTHER_USER = 'b0bb0bb0bb0bb0bb0bb0bb0bb0bb0bb0';
export const AUTOMATION = 'automation.evening_light', AUTOMATION_ID = '1700000000042';

/** One made-up evening in the live fixture's house (test/fixtures/live), ending at `end`. Minutes before `end`:
 *  120 the ceiling light by an automation whose trace is gone; 90 Home Assistant off for ten minutes, the light different
 *  after it; 60 by Anna; 45 at the wall switch; 30 at the wall just after movement; 10 by the automation, trace kept. */
export function evening(end: number, timeZone = 'Europe/Stockholm'): RecorderData & { at: Record<'expired' | 'gapStart' | 'gapEnd' | 'afterGap' | 'anna' | 'wall' | 'guess' | 'trace', string> } {
  const T = (min: number, ms = 0) => new Date(end - min * 60_000 + ms).toISOString();
  const light = 'light.living_room_ceiling', motion = 'binary_sensor.hall_motion';
  let n = 0;
  const own = (): FakeContext => ({ id: `own-${++n}`, parent_id: null, user_id: null });
  const states: StateRow[] = [
    { entity: light, state: 'off', at: T(600), ctx: own() }, { entity: motion, state: 'off', at: T(600), ctx: own() },
    { entity: 'sun.sun', state: 'below_horizon', at: T(600), ctx: own() },
    { entity: 'sun.sun', state: 'below_horizon', at: T(130), changed: T(600), ctx: own() },           // moved a little: no change
    { entity: 'binary_sensor.front_door', state: 'off', at: T(600), ctx: own() }, { entity: 'binary_sensor.front_door', state: 'on', at: T(50), ctx: own() },
    { entity: motion, state: 'on', at: T(120), ctx: { id: 'motion-120' } },
    { entity: light, state: 'on', at: T(120, 400), ctx: { id: 'run-120', parent_id: 'motion-120' } },
    { entity: motion, state: 'off', at: T(110), ctx: own() },
    { entity: 'sun.sun', state: 'below_horizon', at: T(80), ctx: own() },                             // written anew at the start
    { entity: light, state: 'off', at: T(80, 5000), ctx: own() },
    { entity: light, state: 'on', at: T(60), ctx: { id: 'call-60', user_id: ANNA } },
    { entity: light, state: 'off', at: T(45), ctx: own() },
    { entity: motion, state: 'on', at: T(30, -700), ctx: own() },
    { entity: light, state: 'on', at: T(30), ctx: own() },
    { entity: motion, state: 'off', at: T(25), ctx: own() },
    { entity: light, state: 'off', at: T(20), ctx: { id: 'call-20', user_id: OTHER_USER } },
    { entity: motion, state: 'on', at: T(10), ctx: { id: 'motion-10' } },
    { entity: light, state: 'on', at: T(10, 400), ctx: { id: 'run-10', parent_id: 'motion-10' } },
  ];
  const ran = (min: number): EventRow => ({ event: 'automation_triggered', at: T(min, 200), ctx: { id: `run-${min}`, parent_id: `motion-${min}` }, entity: AUTOMATION, name: 'Evening light', source: `state of ${motion}` });
  return {
    timeZone, states,
    events: [ran(120), ran(10),
      { event: 'homeassistant_stop', at: T(90), ctx: own() }, { event: 'homeassistant_start', at: T(80, 20_000), ctx: own() },
      { event: 'call_service', at: T(60, -50), ctx: { id: 'call-60', user_id: ANNA }, domain: 'light', service: 'turn_on' },
      { event: 'call_service', at: T(20, -50), ctx: { id: 'call-20', user_id: OTHER_USER }, domain: 'light', service: 'turn_off' }],
    traces: [{
      domain: 'automation', item_id: AUTOMATION_ID, run_id: 'r-10', state: 'stopped', trigger: `state of ${motion}`, timestamp: { start: T(10, 190), finish: T(10, 500) },
      context: { id: 'run-10', parent_id: 'motion-10', user_id: null },
      config: { alias: 'Evening light', actions: [{ action: 'rest_command.notify', data: { url: 'http://192.0.2.1/?key=trace-secret-should-not-leak' } }] },
      trace: {
        'trigger/0': [{ path: 'trigger/0', changed_variables: { trigger: { platform: 'state', entity_id: motion,
          from_state: { entity_id: motion, state: 'off', last_changed: T(25), context: { id: 'x' } }, to_state: { entity_id: motion, state: 'on', last_changed: T(10), context: { id: 'motion-10', parent_id: null, user_id: null } } } } }],
        'action/0': [{ path: 'action/0', result: { params: { domain: 'light', service: 'turn_on', service_data: {}, target: { entity_id: [light] } } } }],
      },
    }],
    at: { expired: T(120, 400), gapStart: T(90), gapEnd: T(80), afterGap: T(80, 5000), anna: T(60), wall: T(45), guess: T(30), trace: T(10, 400) },
  };
}
