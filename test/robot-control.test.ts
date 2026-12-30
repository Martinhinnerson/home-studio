// Asking a robot for something (#958), against the fake Home Assistant only: what is refused with nothing sent, that a
// start is sent once after its own yes, that Pause and Stop go at once, and that nothing remembers a yes or the switch.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { createHaApi } from '../src/app/ha-api.ts';
import { createHaActions } from '../src/app/ha-actions.ts';
import { createPanelActions, createPanelLive } from '../src/app/ha-panel-live.ts';
import { askRound, SimRound, simRobots } from '../src/app/sim-robots.ts';
import { roomElementAt } from '../src/app/render-room-tap.ts';
import { tools } from '../src/cli/mcp/tools.ts';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { allowedActions, kindOf, normalise } from '../src/core/capabilities.ts';
import { CONTROL_SERVICES, HaConnection } from '../src/ha/client.ts';
import { actionKinds, controllableEntities } from '../src/ha/control.ts';
import * as shared from '../src/ha/host-live.ts';
import { HostError } from '../src/ha/panel-channel.ts';
import { serviceAllowed, watchScope } from '../src/ha/panel-live.ts';
import { robotFacts, robotHouse, robotHouseOfTwin, robotRefusal, ROBOT_OLD_MS, type RobotAsk } from '../src/ha/robot-control.ts';
import { robotWay } from '../src/geom/robot-cover.ts';
import { snapshotActions } from '../src/ha/snapshot.ts';
import { memoryReader, packArchive, unpackArchive } from '../src/io/archive.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const BASE = 'http://localhost:5173', VAC = 'vacuum.example', MOW = 'lawn_mower.example', ALL = 8192 + 4 + 8 + 16 + 16384;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, what: string) { const end = Date.now() + 8000; while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(10); } }

const rooms = ['kitchen', 'hall', ...Array.from({ length: 20 }, (_, i) => `area_${i}`)];
const house = () => ({
  site: { outdoor: [{ type: 'box', kind: 'mower', entity: MOW }] },
  floors: [{ id: 'ground', name: 'Ground', rooms: [...rooms.map((a) => ({ key: a, name: a, area: a })), { key: 'attic', name: 'Attic', area: 'attic' }, { key: 'cellar', name: 'Cellar' }],
    lamps: [{ entity: 'light.living_room_ceiling' }],
    devices: [{ kind: 'vacuum', entity: VAC }, { kind: 'vacuum', entity: 'vacuum.plain' }, { kind: 'meter', entity: 'vacuum.as_a_meter' }] }],
});
let houses: Record<string, any>, ha: FakeHa, apis: ReturnType<typeof createHaApi>[], closers: (() => void)[], clock: number;
const mapped = Object.fromEntries(rooms.map((r) => [r, [r + '_segment']]));
const start = (services: unknown = { vacuum: { start: {}, clean_area: {} }, lawn_mower: { start_mowing: {} } }) => startFakeHa(FAKE_TOKEN, { live: true, services,
  registry: [{ entity_id: VAC, options: { vacuum: { area_mapping: mapped } } }, { entity_id: 'vacuum.elsewhere', options: {} }],
  states: [VAC, 'vacuum.plain', 'vacuum.elsewhere', 'vacuum.as_a_meter'].map((id) => ({ entity_id: id, state: 'docked', attributes: { supported_features: id === 'vacuum.plain' ? ALL - 16384 : ALL } })).concat({ entity_id: MOW, state: 'docked', attributes: { supported_features: 7 } }) });
beforeEach(() => { houses = { home: house() }; ha = start(); apis = []; closers = []; clock = Date.now(); });
afterEach(async () => { for (const c of closers) c(); for (const a of apis) a.close(); await sleep(20); ha.stop(); });

const LIVE = { heartbeatMs: 40, staleMs: 60_000, deadMs: 120_000, reconnectMs: [30, 60] };
const make = (live: object = LIVE) => { const a = createHaApi({ dir: mkdtempSync(join(tmpdir(), 'robot-')), env: { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN }, timeoutMs: 2000, live, houseRaw: (h) => houses[h] ?? null, control: { now: () => clock, timeoutMs: 1000 } }); apis.push(a); return a; };
type Api = ReturnType<typeof make>;
const post = async (a: Api, path: string, body: unknown, headers: Record<string, string> = {}) => {
  const r = await a.handle(new Request(`${BASE}/api/ha/control/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:5173', origin: BASE, 'content-type': 'application/json', ...headers } }));
  return { status: r.status, ...await r.json() as any };
};
async function open(a: Api, name = 'home') {
  const ctl = new AbortController(), r = (await a.handle(new Request(`${BASE}/api/ha/live?house=${name}&entities=${VAC},${MOW}`, { headers: { host: 'localhost:5173' }, signal: ctl.signal }))).body!.getReader();
  void (async () => { try { while (!(await r.read()).done); } catch { /* aborted */ } })();
  closers.push(() => ctl.abort());
  await until(() => a.hub.liveFor(name), 'the live stream');
}
let n = 0;
/** Control on, robots on. */
async function ready(on = true) {
  const a = make();
  await open(a);
  const { grant, robots } = await post(a, 'enable', { house: 'home', confirm: ha.url });
  expect(robots.on).toBe(false);
  if (on) expect((await post(a, 'robots', { grant, on: true })).ok).toBe(true);
  return { a, grant, ask: (kind: string, entity_id: string, more: object = {}, id = `r${n++}`) => post(a, 'robot', { grant, id, action: { kind, entity_id, ...more } }) };
}
const YES = { confirmed: true }, clean = (...ids: unknown[]) => ({ cleaning_area_id: ids, ...YES });
const services = () => ha.received.filter((m) => m.type === 'call_service');

describe('refused, and nothing sent', () => {
  test('without a grant; with one that is for lamps only; and after robots are switched off again', async () => {
    const { a, grant, ask } = await ready(false);
    for (const g of [undefined, null, '', 'deadbeef']) expect(await post(a, 'robot', { grant: g, id: 'x', action: { kind: 'vacuum.start', entity_id: VAC, ...YES } })).toMatchObject({ outcome: 'denied', code: 'ended' });
    for (const [k, e] of [['vacuum.start', VAC], ['vacuum.pause', VAC], ['lawn_mower.start_mowing', MOW]] as const) expect(await ask(k, e, YES)).toMatchObject({ outcome: 'denied', code: 'off' });
    for (const g of ['deadbeef', undefined]) expect((await post(a, 'robots', { grant: g, on: true })).ok).toBe(false);
    for (const on of ['true', 1, null]) expect((await post(a, 'robots', { grant, on })).ok).toBe(false);
    expect((await ask('vacuum.start', VAC, YES)).code).toBe('off');
    await post(a, 'robots', { grant, on: true });
    await post(a, 'robots', { grant, on: false });
    expect((await ask('vacuum.start', VAC, YES)).code).toBe('off');
    expect(services()).toEqual([]);
    // the lamps the session was asked for go on as before
    expect(await post(a, 'perform', { grant, id: 'l', action: { kind: 'light.turn_off', entity_id: 'light.living_room_ceiling' } })).toMatchObject({ outcome: 'done' });
  });
  test('guests: another origin, another machine, a page with no session', async () => {
    const { a, grant } = await ready();
    const action = { kind: 'vacuum.start', entity_id: VAC, ...YES };
    expect((await post(a, 'robot', { grant, id: 'a', action }, { origin: 'http://elsewhere.example' })).status).toBe(403);
    expect((await post(a, 'robot', { grant, id: 'b', action }, { host: '192.0.2.7:5173', origin: 'http://192.0.2.7:5173' })).status).toBe(403);
    expect((await post(a, 'robot', { id: 'c', action })).outcome).toBe('denied');
    expect(services()).toEqual([]);
  });
  test('a robot the house does not bind as one, a wrong area, extra keys, 0 and 21 areas, and what no robot is asked', async () => {
    const { ask, grant, a } = await ready();
    const bad: [string, string, object, string][] = [
      ['vacuum.start', 'vacuum.elsewhere', YES, 'unbound'], ['vacuum.start', 'vacuum.as_a_meter', YES, 'unbound'], ['vacuum.pause', 'vacuum.elsewhere', {}, 'unbound'],
      ['vacuum.clean_area', VAC, clean('garage'), 'area'], ['vacuum.clean_area', VAC, clean('kitchen', 'garage'), 'area'],
      ['vacuum.clean_area', VAC, clean(), 'data'], ['vacuum.clean_area', VAC, clean(...rooms.slice(0, 21)), 'data'], ['vacuum.clean_area', VAC, clean('kitchen', 'kitchen'), 'data'],
      ['vacuum.clean_area', VAC, YES, 'data'], ['vacuum.clean_area', VAC, { cleaning_area_id: 'kitchen', ...YES }, 'data'], ['vacuum.clean_area', VAC, clean({ a: 1 }), 'data'], ['vacuum.clean_area', VAC, clean('{{ x }}'), 'data'],
      ['vacuum.clean_area', VAC, { ...clean('kitchen'), area_id: 'garage' }, 'data'], ['vacuum.start', VAC, { ...YES, fan_speed: 'max' }, 'data'], ['vacuum.start', VAC, clean('kitchen'), 'data'], ['vacuum.pause', VAC, { device_id: 'x' }, 'data'],
      ['vacuum.start', MOW, YES, 'data'], ['lawn_mower.start_mowing', VAC, YES, 'data'], ['vacuum.start', 'vacuum.example,vacuum.elsewhere', YES, 'data'], ['vacuum.start', 'all', YES, 'data'],
      ['vacuum.start', VAC, { confirmed: 'yes' }, 'service'],
      ['lawn_mower.start_mow', MOW, { areas: ['a'], ...YES }, 'data'], ['mammotion.start_mow', MOW, YES, 'data'], ['vacuum.send_command', VAC, YES, 'data'], ['vacuum.start.x', VAC, YES, 'service'], ['light.toggle', 'light.living_room_ceiling', YES, 'data'], ['constructor.name', VAC, YES, 'data'],
    ];
    for (const [k, e, more, code] of bad) expect([k, e, JSON.stringify(more), (await ask(k, e, more)).outcome]).toEqual([k, e, JSON.stringify(more), 'denied']);
    for (const [k, e, more, code] of bad.filter((x) => ['unbound', 'area'].includes(x[3]))) expect([k, e, (await ask(k, e, more)).code]).toEqual([k, e, code]);
    for (const action of [null, 'vacuum.start', [], {}]) expect((await post(a, 'robot', { grant, id: `r${n++}`, action })).outcome).toBe('denied');
    expect(services()).toEqual([]);
    expect((await ask('vacuum.clean_area', VAC, clean(...rooms.slice(0, 20)))).outcome).toBe('done');      // 20 is the most
  });
  test('Home Assistant lacks the service, the vacuum lacks the feature, its rooms are not matched, or it is out of reach', async () => {
    const { ask } = await ready();
    expect((await ask('vacuum.clean_area', 'vacuum.plain', clean('kitchen'))).code).toBe('feature');
    expect((await ask('vacuum.clean_area', VAC, clean('kitchen', 'attic'))).code).toBe('unmapped');
    ha.push(VAC, 'unavailable', { supported_features: ALL });
    await sleep(80);
    expect((await ask('vacuum.start', VAC, YES)).code).toBe('unreachable');
    expect(services()).toEqual([]);
    for (const c of closers) c();
    ha.stop();
    ha = start({ vacuum: { start: {} } });
    const old = await ready();
    expect((await old.ask('vacuum.clean_area', VAC, clean('kitchen'))).code).toBe('missing');
    ha.deny(['get_services']);
    expect((await old.ask('vacuum.clean_area', VAC, clean('kitchen'))).code).toBe('facts');
    expect(services()).toEqual([]);
  });
  test('switched off, or the room taken out of the house, while the vacuum\'s rooms are read', async () => {
    const { a, grant, ask } = await ready();
    const real = a.hub.robotFacts;
    a.hub.robotFacts = async (ms) => { await post(a, 'robots', { grant, on: false }); return real(ms); };
    expect((await ask('vacuum.clean_area', VAC, clean('kitchen'))).code).toBe('off');
    await post(a, 'robots', { grant, on: true });
    a.hub.robotFacts = async (ms) => { houses.home.floors[0].rooms = []; return real(ms); };
    expect((await ask('vacuum.clean_area', VAC, clean('kitchen'))).code).toBe('area');
    a.hub.robotFacts = async (ms) => { await post(a, 'disable', { grant }); return real(ms); };
    houses.home = house();
    expect((await ask('vacuum.clean_area', VAC, clean('kitchen'))).code).toBe('ended');
    expect(services()).toEqual([]);
  });
});

describe('sent', () => {
  test('each start once, only with its own yes: never remembered, also for the same machine again', async () => {
    const { ask } = await ready();
    const starts: [string, string, object][] = [['vacuum.start', VAC, {}], ['vacuum.clean_area', VAC, { cleaning_area_id: ['kitchen', 'hall'] }], ['lawn_mower.start_mowing', MOW, {}]];
    for (const [k, e, data] of starts) for (let i = 0; i < 2; i++) {
      const before = ha.calls.length;
      expect((await ask(k, e, data)).code).toBe('confirm');
      expect((await ask(k, e, { ...data, confirmed: false })).code).toBe('confirm');
      expect(ha.calls.length).toBe(before);
      const id = `same${n++}`;
      expect((await ask(k, e, { ...data, ...YES }, id)).outcome).toBe('done');
      expect((await ask(k, e, { ...data, ...YES }, id)).outcome).toBe('done');                 // a double send of the same one
      expect(ha.calls.slice(before)).toEqual([{ domain: k.split('.')[0]!, service: k.split('.')[1]!, data: { entity_id: e, ...data } }]);
    }
  });
  test('Pause and Stop go at once, with no yes: also when the machine was last heard long ago, is unknown or is out of reach', async () => {
    const { ask } = await ready();
    for (const s of ['cleaning', 'unknown', 'unavailable']) {
      ha.push(VAC, s, {});
      await sleep(60);
      expect([s, (await ask('vacuum.pause', VAC)).outcome, (await ask('vacuum.stop', VAC)).outcome]).toEqual([s, 'done', 'done']);
    }
    clock += 20 * 60_000;                                            // 20 minutes later, and nothing new was heard
    expect((await ask('lawn_mower.pause', MOW)).outcome).toBe('done');
    expect(ha.calls.length).toBe(7);
  });
  test('Pause goes out over a connection that has gone quiet; a start does not', async () => {
    const a = make({ ...LIVE, staleMs: 120, deadMs: 60_000 });
    await open(a);
    const { grant } = await post(a, 'enable', { house: 'home', confirm: ha.url });
    await post(a, 'robots', { grant, on: true });
    ha.mute(true);
    await until(() => !a.hub.liveFor('home') && a.hub.openFor('home'), 'the quiet connection');
    expect((await post(a, 'robot', { grant, id: 's', action: { kind: 'vacuum.start', entity_id: VAC, ...YES } })).code).toBe('offline');
    expect((await post(a, 'robot', { grant, id: 'p', action: { kind: 'vacuum.pause', entity_id: VAC } })).outcome).toBe('timeout');      // sent; this one never answers
    expect(services().map((m) => m.service)).toEqual(['pause']);
  });
  test('Go home asks when the machine stands still, or its state is old or unknown; not while it certainly moves', async () => {
    const { ask } = await ready();
    const home = async (state: string) => { ha.push(MOW, state, { supported_features: 7 }); await sleep(60); return ask('lawn_mower.dock', MOW); };
    for (const s of ['paused', 'idle', 'error', 'unknown']) expect([s, (await home(s)).code]).toEqual([s, 'confirm']);
    expect(ha.calls).toEqual([]);
    expect((await home('mowing')).outcome).toBe('done');
    ha.push(MOW, 'mowing', { supported_features: 7 });
    await sleep(60);
    clock += ROBOT_OLD_MS + 60_000;
    expect((await ask('lawn_mower.dock', MOW)).code).toBe('confirm');
    expect((await ask('lawn_mower.dock', MOW, YES)).outcome).toBe('done');
    expect(ha.calls.length).toBe(2);
  });
  test('an error and no answer are told apart, and nothing is sent again or later', async () => {
    const { ask } = await ready();
    ha.controlMode('fail');
    expect(await ask('vacuum.start', VAC, YES)).toMatchObject({ outcome: 'denied', code: 'error' });
    ha.controlMode('silent');
    expect((await ask('vacuum.start', VAC, YES)).outcome).toBe('timeout');
    ha.controlMode('ok');
    await sleep(300);
    expect(services().length).toBe(2);
    expect(ha.calls).toEqual([]);
  });
});

describe('off by default, always', () => {
  test('a new session, the same house from an archive or by somebody else, and a file that says otherwise', async () => {
    const first = await ready(), text = JSON.stringify(houses.home);
    expect((await first.ask('vacuum.start', VAC, YES)).outcome).toBe('done');
    expect(JSON.stringify(houses.home)).toBe(text);                                            // the switch is not in the house
    const { bytes } = await packArchive({ house: 'house.yaml', files: new Map([['house.yaml', new TextEncoder().encode(stringify(houses.home))]]) });
    const back = new TextDecoder().decode(await memoryReader((await unpackArchive(bytes)).files)('house.yaml'));
    expect(back).not.toMatch(/confirmed|allow|grant/);
    houses.opened = parse(back);
    houses.sly = { ...house(), robots: { on: true }, control: { robots: true, enabled: true }, settings: { robots: true } };
    for (const name of ['home', 'opened', 'sly']) {
      await open(first.a, name);
      const { grant, robots } = await post(first.a, 'enable', { house: name, confirm: ha.url });
      expect([name, robots.on, robots.entities]).toEqual([name, false, [VAC, 'vacuum.plain', MOW]]);
      expect((await post(first.a, 'robot', { grant, id: 'x' + name, action: { kind: 'vacuum.start', entity_id: VAC, ...YES } })).code).toBe('off');
    }
    expect(services().length).toBe(1);
  });
  test('the page: off after every enable, a reload and a turning off; and nothing is sent without it', async () => {
    const { a } = await ready();
    const page = () => createHaActions({ base: BASE, fetch: (async (u: string, i: RequestInit) => a.handle(new Request(u, { ...i, headers: { host: 'localhost:5173', origin: BASE, ...(i?.headers as object) } }))) as any });
    const x = page(), go: RobotAsk = { domain: 'vacuum', service: 'start', data: { entity_id: VAC }, ...YES };
    expect(await x.robot(go)).toEqual({ outcome: 'denied', code: 'ended' });
    await x.enable('home', ha.url);
    expect([x.robots.on, await x.robot(go)]).toEqual([false, { outcome: 'denied', code: 'off' }]);
    expect(await x.allowRobots(true)).toBe(true);
    expect(await x.robot(go)).toEqual({ outcome: 'done' });
    expect(await x.robot({ ...go, confirmed: undefined })).toEqual({ outcome: 'denied', code: 'confirm' });
    await x.disable();
    await x.enable('home', ha.url);
    expect([x.robots.on, page().robots.on]).toEqual([false, false]);
    expect(services().length).toBe(1);
  });
});

describe('no other way to a robot', () => {
  test('what a tap, a scene, the lists for agents and the panel\'s own check use refuse robots', async () => {
    const { a, grant } = await ready();
    for (const [k, e] of [['vacuum.start', VAC], ['vacuum.clean_area', VAC], ['vacuum.pause', VAC], ['lawn_mower.start_mowing', MOW]] as const) {
      expect((await post(a, 'perform', { grant, id: `p${n++}`, action: { kind: k, entity_id: e } })).outcome).toBe('denied');
      expect((await post(a, 'perform', { grant, id: `p${n++}`, action: { kind: k, entity_id: e, ...YES } })).outcome).toBe('denied');
      const [d, s] = k.split('.') as [string, string];
      expect(serviceAllowed(watchScope([VAC, MOW]), d, s, { entity_id: e })).toMatch(/not a service/);
      await expect(a.hub.callService(d, s, { entity_id: e })).rejects.toThrow(/not a registered/);
    }
    for (const list of [actionKinds(), snapshotActions().map((x) => x.kind), Object.keys(CONTROL_SERVICES), controllableEntities(houses.home)]) expect(list.join()).not.toMatch(/vacuum|lawn_mower/);
    expect(services()).toEqual([]);
  });
  test('the connection itself: only the house\'s robots and areas, and a start only with a yes', async () => {
    const c = new HaConnection(ha.url, FAKE_TOKEN), h = robotHouse(house());
    await c.connect();
    const bad: RobotAsk[] = [{ domain: 'vacuum', service: 'start', data: { entity_id: VAC } }, { domain: 'vacuum', service: 'start', data: { entity_id: 'vacuum.elsewhere' }, ...YES }, { domain: 'vacuum', service: 'return_to_base', data: { entity_id: VAC } },
      { domain: 'vacuum', service: 'clean_area', data: { entity_id: VAC, cleaning_area_id: ['garage'] }, ...YES }, { domain: 'light', service: 'toggle', data: { entity_id: 'light.hall' }, ...YES }];
    for (const x of bad) await expect(c.callRobot(x, h)).rejects.toThrow(/refused/);
    await expect(c.callRobot(bad[0]!, h, { moving: true })).rejects.toThrow(/refused/);        // moving is about Go home only
    expect(services()).toEqual([]);
    await c.callRobot({ ...bad[0]!, ...YES }, h);
    expect(services().length).toBe(1);
    c.close();
  });
  test('agents, the MCP tools, the command line, automations and shortcuts have no part of it', () => {
    const root = join(import.meta.dir, '../src'), files = (d: string): string[] => readdirSync(join(root, d), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => join(d, f));
    const uses = files('.').filter((f) => /callRobot|allowRobots|hostRobotRefusal|control\/robot|\.robot\(\{|askRobot/.test(readFileSync(join(root, f), 'utf8'))).map((f) => f.replace(/^\.\//, '')).sort();
    expect(uses).toEqual(['app/ha-actions.ts', 'app/ha-api.ts', 'app/ha-panel-live.ts', 'app/render-live-robot.ts', 'app/render-live.ts', 'ha/client.ts', 'ha/control.ts', 'ha/host-live.ts', 'ha/live.ts', 'ha/panel-live.ts', 'ha/robot-control.ts'].filter((f) => uses.includes(f)));
    expect(uses.length).toBeGreaterThan(5);
    expect(JSON.stringify(tools(true))).not.toMatch(/start_mowing|clean_area|return_to_base|call_service/);
  });
});

describe('inside Home Assistant', () => {
  const twin = { rooms: [{ key: 'kitchen', area: 'kitchen' }], devices: [{ entity: VAC, kind: 'vacuum' }], robots: [{ entity: MOW, kind: 'mower' }] };
  /** The panel as ha-home-studio's is to be: administrators only, by the published house, hass.callService. */
  function panel(o: { admin?: boolean; published?: unknown; older?: boolean; services?: unknown } = {}) {
    const at = new Date().toISOString(), calls: string[] = [];
    const states: any = Object.fromEntries([[VAC, ALL], ['vacuum.draft', ALL], [MOW, 7]].map(([id, f]) => [id, { entity_id: id, state: 'docked', attributes: { supported_features: f }, last_changed: at, last_updated: at }]));
    const registry = [{ entity_id: VAC, options: { vacuum: { area_mapping: { kitchen: ['1'], hall: ['2'] } } } }], hass = { states, services: o.services ?? { vacuum: { clean_area: {} } } };
    const request = (async (op: string, b: any = {}) => {
      if (op === 'watch') return { entities: Object.values(states), missing: [] };
      if (op === 'user') return { is_admin: o.admin ?? true };
      if (op === 'ws') return b.msg.type === 'get_services' ? hass.services : b.msg.type === 'config/entity_registry/list' ? registry : [];
      if (op !== 'service') return null;
      const why = o.older || !b.robots ? serviceAllowed(watchScope(Object.keys(states)), b.domain, b.service, b.data, states)
        : shared.hostRobotRefusal({ ask: b, twin: o.published ?? twin, hass, registry, may: o.admin ?? true, on: b.robots });
      if (why) throw new HostError('refused', why);
      calls.push(`${b.domain}.${b.service} ${JSON.stringify(b.data)}`);
      return null;
    }) as any;
    return { request, calls, hass, registry };
  }
  const draft = () => { const h = house(); h.floors[0]!.devices.push({ kind: 'vacuum', entity: 'vacuum.draft' }); return h; };
  async function actions(p: ReturnType<typeof panel>) {
    const states = createPanelLive({ request: p.request, onPush: () => () => {} });
    states.setScope('h', [VAC, 'vacuum.draft', MOW]);
    await until(() => states.status === 'live', 'the watch');
    closers.push(() => states.close());
    return createPanelActions({ request: p.request, states, raw: draft, instance: 'http://ha.example' });
  }
  const go = (entity_id: string, more: object = {}): RobotAsk => ({ domain: 'vacuum', service: 'start', data: { entity_id }, ...YES, ...more });

  test('the published house decides: a robot or a room that is only in the draft is not asked', async () => {
    const p = panel(), a = await actions(p);
    await a.enable('h', 'http://ha.example');
    expect([a.robots.on, (await a.robot(go(VAC))).code]).toEqual([false, 'off']);
    expect(await a.allowRobots(true)).toBe(true);
    expect(await a.robot(go('vacuum.draft'))).toEqual({ outcome: 'denied', code: 'refused' });
    const room = (area: string) => go(VAC, { service: 'clean_area', data: { entity_id: VAC, cleaning_area_id: [area] } });
    expect(await a.robot(room('hall'))).toEqual({ outcome: 'denied', code: 'refused' });
    expect((await a.robot({ ...go(VAC), confirmed: undefined })).code).toBe('confirm');
    expect(p.calls).toEqual([]);
    expect([await a.robot(go(VAC)), await a.robot(room('kitchen'))]).toEqual([{ outcome: 'done' }, { outcome: 'done' }]);
    expect(p.calls).toEqual([`vacuum.start {"entity_id":"${VAC}"}`, `vacuum.clean_area {"entity_id":"${VAC}","cleaning_area_id":["kitchen"]}`]);
  });
  test('nothing published, an integration from before this, and somebody who is no administrator: nothing', async () => {
    for (const o of [{ published: {} }, { published: { ...twin, example: true } }, { older: true }]) {
      const p = panel(o), a = await actions(p);
      await a.enable('h', 'http://ha.example'); await a.allowRobots(true);
      expect(await a.robot(go(VAC))).toEqual({ outcome: 'denied', code: 'refused' });
      expect(p.calls).toEqual([]);
    }
    const p = panel({ admin: false }), a = await actions(p);
    expect((await a.enable('h', 'http://ha.example')).ok).toBe(false);
    expect([await a.allowRobots(true), (await a.robot(go(VAC))).outcome, p.calls.length]).toEqual([false, 'denied', 0]);
  });
  test('the shared check for the card: a guest or a view-only page, robots not on, and no yes', () => {
    const { hass, registry } = panel(), base = { ask: go(VAC), twin, hass, registry, may: true, on: true };
    expect(shared.hostRobotRefusal(base)).toBeNull();
    for (const o of [{ may: false }, { on: false }, { ask: go(VAC, { confirmed: false }) }, { ask: go('vacuum.draft') }, { twin: null }, { may: 'yes' as any }, { ask: null as any }]) expect(shared.hostRobotRefusal({ ...base, ...o })).toBeString();
    expect(shared.hostRobotRefusal({ ...base, ask: { domain: 'vacuum', service: 'pause', data: { entity_id: VAC } } })).toBeNull();
    expect(Object.keys(shared.CONTROL_SERVICES).join()).not.toMatch(/vacuum|lawn/);
    expect(robotHouseOfTwin(twin)).toEqual({ entities: [MOW, VAC], areas: ['kitchen'] });
  });
});

test('the published twin of a house names its vacuum, its mower and the areas of its rooms', async () => {
  const raw = parse(readFileSync(join(import.meta.dir, 'fixtures/robot-ask/house.yaml'), 'utf8'));
  for (const f of raw.floors) delete f.furniture;
  for (const x of raw.site.outdoor) delete x.model;
  const { twin } = await build(loadHouse(stringify(raw), { dir: '.', lenient: true }).house!, { readFile: async () => { throw new Error('no files'); } }) as any;
  const named = robotHouseOfTwin(JSON.parse(JSON.stringify(twin)));
  expect({ ...named, entities: [...named.entities].sort() }).toEqual({ ...robotHouse(raw), entities: ['lawn_mower.mower', 'vacuum.robot'] });
  expect(named.areas).toEqual(['living_room', 'hall']);
});

test('Home Assistant\'s answers: the service, and the areas a vacuum\'s rooms are matched to', () => {
  expect(robotFacts({ vacuum: { clean_area: {} } }, [{ entity_id: VAC, options: { vacuum: { area_mapping: { kitchen: ['1'], hall: [] } } } }, { entity_id: 'vacuum.b', options: {} }, { entity_id: 'vacuum.c' }, { entity_id: 'light.a', options: {} }]))
    .toEqual({ cleanArea: true, mapped: { [VAC]: ['kitchen'], 'vacuum.b': null } });
  expect(robotFacts(null, null)).toEqual({ cleanArea: false, mapped: {} });
  // an old Home Assistant that does not say how rooms are matched is asked, and answers itself
  const a = { domain: 'vacuum', service: 'clean_area', data: { entity_id: VAC, cleaning_area_id: ['kitchen'] }, ...YES }, s = { state: 'docked', attributes: { supported_features: ALL } };
  expect(robotRefusal(a, robotHouse(house()), s, 0, { cleanArea: true, mapped: {} })).toBeNull();
});

test('the catalogue: what a vacuum and a mower show, and what they may be asked', () => {
  expect([kindOf(VAC), kindOf(MOW)]).toEqual(['vacuum', 'mower']);
  expect(['cleaning', 'returning', 'docked', 'paused', 'idle', 'error', 'mowing'].map((s) => normalise('vacuum', { state: s }).visual)).toEqual(['cleaning', 'returning', 'docked', 'paused', 'idle', 'error', 'unknown']);
  expect(normalise('mower', { state: 'mowing' })).toMatchObject({ visual: 'mowing', level: 1 });
  expect([allowedActions('vacuum').length, allowedActions('mower')]).toEqual([5, ['lawn_mower.start_mowing', 'lawn_mower.pause', 'lawn_mower.dock']]);
});

test('simulated: the made-up vacuum goes to the rooms it is sent to, home and no further; pausing and going home', () => {
  const { house: h } = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/robots/house.yaml'), 'utf8'), { dir: '.', lenient: true });
  const rounds = simRobots(h!).map((r) => new SimRound(r, robotWay(h!, r))), v = rounds.find((r) => r.robot.kind === 'vacuum')!, m = rounds.find((r) => r.robot.kind === 'mower')!;
  const ask = (r: SimRound, service: string, rooms?: string[]) => askRound(h!, r, service, rooms);
  expect(ask(v, 'clean_area', ['bedroom'])).toBe(true);
  let inRoom = 0, other = 0;
  for (let i = 0; i < 4000 && v.now.activity !== 'docked'; i++) { v.step(0.5); const [x, y] = v.now.at; if (x > 6 && y > 4.4) inRoom++; else if (x > 6) other++; }
  expect([v.now.activity, inRoom > 30, inRoom > other]).toEqual(['docked', true, true]);
  for (let i = 0; i < 100; i++) v.step(1);
  expect(v.now.activity).toBe('docked');                                                       // it does not set off again by itself
  expect(ask(v, 'start')).toBe(true);
  for (let i = 0; i < 40; i++) v.step(1);
  ask(v, 'pause');
  const at = v.now.at;
  v.step(30);
  expect([v.now.activity, v.now.at]).toEqual(['paused', at]);
  ask(v, 'return_to_base');
  expect(v.now.activity).toBe('returning');
  for (let i = 0; i < 400 && v.now.activity !== 'docked'; i++) v.step(1);
  expect(v.now.activity).toBe('docked');
  expect([ask(m, 'dock'), m.now.activity]).toEqual([true, 'returning']);
  expect([ask(v, 'clean_area', ['nowhere']), ask(v, 'clean_area'), ask(v, 'locate')]).toEqual([false, false, false]);
});

test('a tap on a floor names the room there, by its outline', () => {
  const { house: h } = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/robot-ask/house.yaml'), 'utf8'), { dir: '.', lenient: true });
  expect([roomElementAt(h!, 'ground', [8, 2]), roomElementAt(h!, 'ground', [3, 5]), roomElementAt(h!, 'ground', [12, 2]), roomElementAt(h!, 'outdoor', [3, 5])]).toEqual(['floor:ground:hall', 'floor:ground:living', null, null]);
});
