// "Why did this change?" (#284) through the dev server's API against the fake Home Assistant with a made-up recorder:
// a complete trace, an expired one, a recorder gap, a person, a wall switch, a guess, refusals, retention and summer time.
// Nothing but reads is ever sent, and no id of a person, token or trace content reaches the page.
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { createHaApi } from '../src/app/ha-api.ts';
import type { WhyAnswer } from '../src/core/why-answer.ts';
import { panelReader, panelWhy } from '../src/app/ha-panel-why.ts';
import { HostError } from '../src/ha/panel-channel.ts';
import { HaConnection, READ_ONLY } from '../src/ha/client.ts';
import { saveConfig } from '../src/ha/config.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';
import { ANNA, AUTOMATION, AUTOMATION_ID, OTHER_USER, evening, fakeRecorder, type FakeContext, type RecorderData } from './ha-recorder.ts';

const BASE = 'http://localhost:5173';
const HOUSE = parse(readFileSync(new URL('./fixtures/live/house.yaml', import.meta.url), 'utf8'));
const LIGHT = 'light.living_room_ceiling';
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

function setup(d: RecorderData | null, o: { house?: unknown; deny?: string[] } = {}) {
  const ha = startFakeHa(FAKE_TOKEN, { live: true, full: true, deny: o.deny, ...(d ? { recorder: fakeRecorder(d) } : {}) });
  ha.push('person.anna', 'home', { friendly_name: 'Anna', user_id: ANNA });
  ha.push(AUTOMATION, 'on', { friendly_name: 'Evening light', id: AUTOMATION_ID });
  const dir = mkdtempSync(join(tmpdir(), 'ha-why-')), env = { HOME_STUDIO_CONFIG: dir, HOME: '/nonexistent' };
  saveConfig({ url: ha.url, token: FAKE_TOKEN }, { env });
  const api = createHaApi({ env, timeoutMs: 3000, houseRaw: (n) => (n === 'live' ? (o.house === undefined ? HOUSE : o.house) : null) });
  cleanups.push(() => { api.close(); ha.stop(); });
  const raw = (q: Record<string, string>) => api.handle(new Request(`${BASE}/api/ha/why?${new URLSearchParams({ house: 'live', ...q })}`, { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' } }));
  const ask = async (entity: string, at?: string): Promise<WhyAnswer> => {
    const r = await raw({ entity, ...(at ? { at } : {}) }), text = await r.text();
    expect([r.status, r.status === 200 ? '' : text]).toEqual([200, '']);
    expect(r.headers.get('cache-control')).toBe('no-store');
    for (const secret of [FAKE_TOKEN, ANNA, OTHER_USER, 'trace-secret-should-not-leak', 'run-10', 'motion-10']) expect(text).not.toContain(secret);
    return JSON.parse(text);
  };
  return { ha, api, raw, ask, dir };
}
const onlyReads = (ha: FakeHa) => {
  expect([...new Set(ha.received.map((m) => m.type))].filter((t) => !READ_ONLY.has(t))).toEqual([]);
  expect(ha.received.some((m) => m.type === 'call_service' || m.service || m.service_data)).toBe(false);
  expect(ha.calls).toHaveLength(0);
};
const END = Date.parse('2026-12-20T20:00:00Z');

test('a complete trace: the automation, and the movement that started it', async () => {
  const e = evening(END), { ha, ask } = setup(e);
  const a = await ask(LIGHT, new Date(END).toISOString());
  expect(a).toMatchObject({ name: 'Living room ceiling', timeZone: 'Europe/Stockholm', more: true, sources: { history: 'read', logbook: 'read', traces: 'read', rooms: 'read' } });
  expect(a.changes.map((c) => c.at)).toEqual([e.at.trace, new Date(END - 20 * 60_000).toISOString(), e.at.guess, e.at.wall, e.at.anna]);
  expect(a.changes[0]).toEqual({ at: e.at.trace, from: 'off', to: 'on', kind: 'recorded', end: 'trigger', guesses: [], causes: [
    { what: 'automation', name: 'Evening light', at: new Date(END - 600_000 + 190).toISOString() },
    { what: 'change', entity: 'binary_sensor.hall_motion', name: 'Hall motion', deviceClass: 'motion', at: new Date(END - 600_000).toISOString(), from: 'off', to: 'on' },
  ] });
  onlyReads(ha);
});

test('inside Home Assistant\'s panel the page reads the same answer through `ws`', async () => {
  const e = evening(END), { ha, ask } = setup(e), c = new HaConnection(ha.url, FAKE_TOKEN), types: string[] = [];
  await c.connect();
  cleanups.push(() => c.close());
  // as the panel answers: hass.callWS, its refusals with Home Assistant's code
  const request = (async (op: string, { msg: { type, ...rest } }: any) => { expect(op).toBe('ws'); types.push(type); try { return await c.request(type, rest); } catch (x: any) { throw new HostError(x.haCode ?? 'error', x.message); } }) as any;
  globalThis.location ??= { origin: 'http://ha.example' } as any;
  for (const at of [new Date(END).toISOString(), e.at.expired]) expect(await panelWhy(request, HOUSE, LIGHT, Date.parse(at))).toEqual(await ask(LIGHT, at));
  expect(types.filter((x) => !READ_ONLY.has(x))).toEqual([]);
  await expect(panelReader(request).request('call_service', { domain: 'light', service: 'toggle' })).rejects.toThrow(/only reads/);
  onlyReads(ha);
});

test('a person: by name when Home Assistant links the account to one, else without a name', async () => {
  const e = evening(END), { ask } = setup(e);
  const a = await ask(LIGHT, new Date(END).toISOString());
  expect(a.changes.find((c) => c.at === e.at.anna)).toMatchObject({ kind: 'recorded', end: 'user', causes: [{ what: 'person', name: 'Anna' }], guesses: [] });
  expect(a.changes[1]).toMatchObject({ kind: 'recorded', causes: [{ what: 'person' }] });
  expect(a.changes[1].causes[0].name).toBeUndefined();
});

test('a wall switch is unknown, never a cause; movement just before is only a guess', async () => {
  const e = evening(END), { ask } = setup(e);
  const a = await ask(LIGHT, new Date(END).toISOString());
  expect(a.changes.find((c) => c.at === e.at.wall)).toEqual({ at: e.at.wall, from: 'on', to: 'off', kind: 'unknown', causes: [], guesses: [], end: 'no-cause' });
  const g = a.changes.find((c) => c.at === e.at.guess)!;
  expect(g).toMatchObject({ kind: 'probable', causes: [], end: 'no-cause', guesses: [{ entity: 'binary_sensor.hall_motion', name: 'Hall motion', to: 'on', before: 700, room: 'Living room' }] });
});

test('an expired trace: the run is still recorded, its trigger from the logbook, the rest said to be gone', async () => {
  const e = evening(END), { ha, ask } = setup(e);
  const a = await ask(LIGHT, e.at.expired);
  expect(a.changes[0]).toMatchObject({ at: e.at.expired, kind: 'recorded', end: 'trace-gone', causes: [{ what: 'automation', name: 'Evening light' }, { what: 'trigger', entity: 'binary_sensor.hall_motion', name: 'Hall motion' }] });
  onlyReads(ha);
});

test('a recorder gap: named with its times, and a change right after it has no cause', async () => {
  const e = evening(END), { ask } = setup(e);
  const a = await ask(LIGHT, new Date(END - 70 * 60_000).toISOString());
  expect(a.gaps).toEqual([{ start: e.at.gapStart, end: e.at.gapEnd }]);
  expect(a.changes[0]).toEqual({ at: e.at.afterGap, from: 'on', to: 'off', kind: 'unknown', causes: [], guesses: [], end: 'no-cause', gap: { start: e.at.gapStart, end: e.at.gapEnd } });
});

test('a crash leaves no stop entry: the gap is the silence before the start', async () => {
  const e = evening(END);
  e.events = e.events.filter((x) => x.event !== 'homeassistant_stop');
  const { ask } = setup(e);
  // the last thing recorded before the silence is the movement ending, 110 minutes before
  expect((await ask(LIGHT, new Date(END - 70 * 60_000).toISOString())).gaps).toEqual([{ start: new Date(END - 110 * 60_000).toISOString(), end: e.at.gapEnd }]);
});

test('over the change to summer time: exact instants, nothing shifted or repeated', async () => {
  // 02:00 becomes 03:00 in Stockholm at 01:00Z on 29 March 2026: the wall change is at 01:55 +01:00, the guess at 03:10 +02:00
  const end = Date.parse('2026-03-29T01:40:00Z'), e = evening(end), { ask } = setup(e);
  const a = await ask(LIGHT, new Date(end).toISOString());
  expect(a.changes.map((c) => c.at)).toEqual(['2026-03-29T01:30:00.400Z', '2026-03-29T01:20:00.000Z', '2026-03-29T01:10:00.000Z', '2026-03-29T00:55:00.000Z', '2026-03-29T00:40:00.000Z']);
  expect(a.changes[0].kind).toBe('recorded');
  expect(a.changes[2].guesses[0].before).toBe(700);
});

test('two automations in a row are followed back to the first', async () => {
  const e = evening(END), T = (ms: number) => new Date(END + ms).toISOString(), user: FakeContext = { id: 'call-x', user_id: ANNA };
  const helper = 'input_boolean.night';
  e.states = [...e.states.slice(0, 5), { entity: helper, state: 'off', at: T(-9e6), ctx: { id: 'h0' } }, { entity: helper, state: 'on', at: T(-5000), ctx: user }, { entity: LIGHT, state: 'on', at: T(-4000), ctx: { id: 'run-b', parent_id: 'call-x' } }];
  e.events = [{ event: 'call_service', at: T(-5010), ctx: user, domain: 'input_boolean', service: 'turn_on' }, { event: 'automation_triggered', at: T(-4100), ctx: { id: 'run-b', parent_id: 'call-x' }, entity: AUTOMATION, name: 'Evening light', source: `state of ${helper}` }];
  const st = (state: string, at: string, context: FakeContext) => ({ entity_id: helper, state, last_changed: at, context });
  e.traces = [{ domain: 'automation', item_id: AUTOMATION_ID, run_id: 'b', timestamp: { start: T(-4110) }, trigger: `state of ${helper}`, context: { id: 'run-b', parent_id: 'call-x', user_id: null },
    trace: { 'trigger/0': [{ changed_variables: { trigger: { entity_id: helper, from_state: st('off', T(-9e6), { id: 'h0' }), to_state: st('on', T(-5000), user) } } }] } }];
  const { ask } = setup(e);
  expect((await ask(LIGHT, T(0))).changes[0].causes.map((c) => [c.what, c.name])).toEqual([['automation', 'Evening light'], ['change', 'Night'], ['person', 'Anna']]);
});

test('a run started by the time, a service call without a person, another integration', async () => {
  const e = evening(END), T = (ms: number) => new Date(END + ms).toISOString();
  e.states = [{ entity: LIGHT, state: 'off', at: T(-9e6), ctx: { id: 'o' } }, { entity: LIGHT, state: 'on', at: T(-6e5), ctx: { id: 'r' } }, { entity: LIGHT, state: 'off', at: T(-5e5), ctx: { id: 'c' } }, { entity: LIGHT, state: 'on', at: T(-4e5), ctx: { id: 'k' } }];
  e.events = [{ event: 'automation_triggered', at: T(-6e5 - 100), ctx: { id: 'r' }, entity: AUTOMATION, name: 'Evening light', source: 'time' }, { event: 'call_service', at: T(-5e5 - 50), ctx: { id: 'c' }, domain: 'light', service: 'turn_off' },
    { event: 'homekit_state_change', at: T(-4e5 - 50), ctx: { id: 'k' }, message: 'send command turn_on for Ceiling' }];
  e.traces = [];
  const { ask } = setup(e), c = (await ask(LIGHT, T(0))).changes;
  expect(c.map((x) => [x.kind, x.causes.map((y) => [y.what, y.name])])).toEqual([
    ['recorded', [['other', 'HomeKit: send command turn_on for Ceiling']]], ['recorded', [['service', 'light.turn_off']]], ['recorded', [['automation', 'Evening light'], ['started', 'time']]]]);
});

test('what the token may not read is said, and never guessed as a fact', async () => {
  const e = evening(END), at = new Date(END).toISOString();
  const noTraces = await setup(e, { deny: ['trace/contexts', 'trace/get'] }).ask(LIGHT, at);
  expect(noTraces.sources.traces).toBe('denied');
  expect(noTraces.changes[0]).toMatchObject({ kind: 'recorded', end: 'trace-gone', causes: [{ what: 'automation' }, { what: 'trigger' }] });
  const noLogbook = await setup(e, { deny: ['logbook/get_events', 'trace/contexts'] }).ask(LIGHT, at);
  expect(noLogbook.sources.logbook).toBe('denied');
  expect(noLogbook.changes.map((c) => c.kind)).not.toContain('recorded');
  const none = await setup(e, { deny: ['history/history_during_period'] }).ask(LIGHT, at);
  expect(none).toMatchObject({ sources: { history: 'denied' }, changes: [], steady: null });
  const old = await setup(null).ask(LIGHT);                 // no logbook at all: an older or reduced Home Assistant
  expect(old.sources.logbook).toBe('unsupported');
});

test('nothing recorded any more, no change, a door that no one is named for', async () => {
  const e = evening(END), { ask } = setup(e);
  expect(await ask(LIGHT, '2026-11-01T00:00:00Z')).toMatchObject({ changes: [], steady: null });
  expect(await ask('light.kitchen_spots', new Date(END).toISOString())).toMatchObject({ changes: [], steady: null });
  expect(await ask(LIGHT, new Date(END - 300 * 60_000).toISOString())).toMatchObject({ changes: [], steady: 'off' });
  const door = await ask('binary_sensor.front_door', new Date(END).toISOString());
  expect(door).toMatchObject({ deviceClass: 'door', changes: [{ to: 'on', kind: 'unknown', causes: [], guesses: [] }] });
});

test('a house the server does not have open is answered without rooms, so without guesses', async () => {
  const e = evening(END), a = await setup(e, { house: null }).ask(LIGHT, new Date(END).toISOString());
  expect(a.sources.rooms).toBe('not-read');
  expect(a.changes.map((c) => c.kind)).toEqual(['recorded', 'recorded', 'unknown', 'unknown', 'recorded']);
});

test('bad questions are refused, a lost connection says so without the token, and nothing is written', async () => {
  const { ha, raw, ask, dir } = setup(evening(END));
  expect((await raw({ entity: 'light' })).status).toBe(400);
  expect((await raw({ entity: `${LIGHT},light.b` })).status).toBe(400);
  expect((await raw({ entity: LIGHT, at: 'yesterday' })).status).toBe(400);
  const before = readdirSync(dir);
  const logs: string[] = [], keep = { log: console.log, error: console.error, warn: console.warn };
  Object.assign(console, { log: (...x: unknown[]) => logs.push(x.join(' ')), error: (...x: unknown[]) => logs.push(x.join(' ')), warn: (...x: unknown[]) => logs.push(x.join(' ')) });
  try { await ask(LIGHT, new Date(END).toISOString()); } finally { Object.assign(console, keep); }
  expect(logs).toEqual([]);                                  // no name, no token, nothing
  expect(readdirSync(dir)).toEqual(before);
  onlyReads(ha);
  ha.stop();
  await Bun.sleep(50);
  const r = await raw({ entity: LIGHT });
  expect(r.status).toBe(502);
  expect(await r.text()).not.toContain(FAKE_TOKEN);
});

test('the read-only list holds these reads and nothing that acts', async () => {
  expect([...READ_ONLY].sort()).toEqual(['auth', 'config/area_registry/list', 'config/device_registry/list', 'config/entity_registry/list', 'config/floor_registry/list', 'config/label_registry/list',
    'energy/get_prefs', 'get_config', 'get_services', 'get_states', 'history/history_during_period', 'logbook/get_events', 'ping', 'recorder/list_statistic_ids', 'recorder/statistics_during_period', 'subscribe_events', 'trace/contexts', 'trace/get']);
  const ha = startFakeHa(), c = new HaConnection(ha.url, FAKE_TOKEN);
  cleanups.push(() => { c.close(); ha.stop(); });
  await c.connect();
  for (const type of ['call_service', 'fire_event', 'execute_script', 'trace/debug/breakpoint/set', 'trace/debug/continue', 'trace/debug/step', 'trace/debug/stop', 'recorder/clear_statistics', 'config/automation/config', 'logbook/event_stream', 'render_template']) {
    await expect(c.request(type, { domain: 'light', service: 'turn_on' })).rejects.toThrow(/read-only/);
  }
  expect(ha.received.map((m) => m.type)).toEqual(['auth']);
});
