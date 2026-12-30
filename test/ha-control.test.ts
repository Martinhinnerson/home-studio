import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { createHaActions } from '../src/app/ha-actions.ts';
import { HaConnection, READ_ONLY } from '../src/ha/client.ts';
import { controllableEntities } from '../src/ha/control.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const BASE = 'http://localhost:5173';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000, what = 'condition') {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(10); }
}

// a made-up house: two bound lights (a lamp and a device), a bound TV, a sensor; light.hall is NOT in it
const HOUSE = {
  floors: [{ id: 'ground', lamps: [{ entity: 'light.living_room_ceiling', kind: 'ceiling' }, { entity: 'light.kitchen_spots', kind: 'spots' }],
    devices: [{ type: 'tv', entity: 'media_player.living_room_tv', kind: 'screen' }],
    furniture: [{ type: 'sofa', entity: 'light.hall' }], motion: [{ entity: 'binary_sensor.hall_motion' }] }],
};
const URL_HOUSES: Record<string, unknown> = { villa: HOUSE, other: { floors: [{ lamps: [{ entity: 'light.hall' }] }] },
  // made-up covers, all tied to windows: one of them is really a garage door
  blinds: { floors: [{ walls: [{ from: [0, 0], to: [5, 0], openings: ['blind', 'garage', 'gone'].map((n, i) => ({ type: 'window', offset: i, covering: { type: 'roller', entity: `cover.${n}` } })) }] }] } };

let ha: FakeHa;
let apis: ReturnType<typeof createHaApi>[] = [];
let closers: (() => void)[] = [];
let clock = 1_000_000;
const FAST = { heartbeatMs: 40, staleMs: 100, deadMs: 220, reconnectMs: [30, 60] };
const make = (o: { live?: object; control?: object; dir?: string; token?: string } = {}) => {
  const a = createHaApi({
    dir: o.dir ?? mkdtempSync(join(tmpdir(), 'ha-control-')), env: { HA_URL: ha.url, HA_TOKEN: o.token ?? FAKE_TOKEN }, timeoutMs: 2000,
    live: o.live ?? FAST, houseRaw: (h) => URL_HOUSES[h] ?? null, control: { now: () => clock, timeoutMs: 300, ...o.control },
  });
  apis.push(a);
  return a;
};
const req = (path: string, body?: unknown, headers: Record<string, string> = {}) => new Request(BASE + path, body === undefined ? { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin', ...headers } } : {
  method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:5173', origin: BASE, 'content-type': 'application/json', ...headers },
});
/** Opens the live stream the way a page does, and drains it. */
async function openStream(a: ReturnType<typeof createHaApi>, house = 'villa') {
  const ctl = new AbortController();
  const res = await a.handle(new Request(`${BASE}/api/ha/live?house=${house}&entities=light.*`.replace('light.*', 'light.living_room_ceiling,light.kitchen_spots'), { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' }, signal: ctl.signal }));
  const r = res.body!.getReader();
  void (async () => { try { for (;;) { if ((await r.read()).done) break; } } catch { /* aborted */ } })();
  closers.push(() => ctl.abort());
  await until(() => a.hub.liveFor(house), 4000, 'live stream');
}
const enable = async (a: ReturnType<typeof createHaApi>, house = 'villa') => {
  const r = await a.handle(req('/api/ha/control/enable', { house, confirm: ha.url }));
  const text = await r.text();
  expect(text).not.toContain(FAKE_TOKEN);
  return { status: r.status, ...JSON.parse(text) };
};
const perform = async (a: ReturnType<typeof createHaApi>, grant: unknown, action: unknown, id = `t${Math.random().toString(36).slice(2)}`) => {
  const r = await a.handle(req('/api/ha/control/perform', { grant, action, id }));
  const text = await r.text();
  expect(text).not.toContain(FAKE_TOKEN);
  return JSON.parse(text);
};
const toggle = (entity_id: string) => ({ kind: 'light.toggle', entity_id });

beforeEach(() => { ha = startFakeHa(FAKE_TOKEN, { live: true }); clock = 1_000_000; });
afterEach(async () => { for (const c of closers) c(); closers = []; for (const a of apis) a.close(); apis = []; await sleep(30); ha.stop(); });

describe('control: session opt-in', () => {
  test('enable needs the instance address; the grant is not the HA token; status shows instance and actions', async () => {
    const a = make();
    const wrong = await a.handle(req('/api/ha/control/enable', { house: 'villa', confirm: 'http://example.invalid:8123' }));
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).code).toBe('confirm');
    expect((await a.handle(req('/api/ha/control/enable', { house: 'villa' }))).status).toBe(400);
    expect((await a.handle(req('/api/ha/control/enable', { house: 'nowhere', confirm: ha.url }))).status).toBe(404);
    const s = await enable(a);
    expect(s.status).toBe(200);
    expect(s.grant).toMatch(/^[0-9a-f]{48}$/);
    expect(s.instance).toBe(ha.url);
    expect(s.allowed.map((x: any) => `${x.domain}.${x.service}`)).toEqual(['light.toggle', 'light.turn_on', 'light.turn_off', 'media_player.toggle', 'media_player.turn_on', 'media_player.turn_off']);
    expect(s.allowed[0].entities).toEqual(['light.kitchen_spots', 'light.living_room_ceiling']);
    const st = await (await a.handle(req('/api/ha/control?house=villa', undefined, { 'x-control-grant': s.grant }))).json();
    expect(st).toMatchObject({ available: true, instance: ha.url, enabled: true, house: 'villa', connected: false });
    expect(st.allowed).toHaveLength(6);
    const off = await (await a.handle(req('/api/ha/control?house=villa'))).json();
    expect(off).toMatchObject({ enabled: false, allowed: [] });
    expect((await a.handle(req('/api/ha/control?house=other', undefined, { 'x-control-grant': s.grant }))).status).toBe(200);
    expect((await (await a.handle(req('/api/ha/control?house=other', undefined, { 'x-control-grant': s.grant }))).json()).enabled).toBe(false);
    expect(ha.received).toHaveLength(0);                 // opting in sends nothing to HA
  });

  test('only bound lamps and devices of a controllable domain count', () => {
    expect(controllableEntities(HOUSE)).toEqual(['light.kitchen_spots', 'light.living_room_ceiling', 'media_player.living_room_tv']);
  });

  test('disable ends the session', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    expect((await (await a.handle(req('/api/ha/control/disable', { grant }))).json()).ended).toBe(true);
    expect(await perform(a, grant, toggle('light.kitchen_spots'))).toMatchObject({ outcome: 'denied' });
    expect(ha.calls).toHaveLength(0);
  });

  test('a restart drops the grant', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ha-control-'));
    const a = make({ dir });
    await openStream(a);
    const { grant } = await enable(a);
    expect(await perform(a, grant, toggle('light.kitchen_spots'))).toMatchObject({ outcome: 'done' });
    const b = make({ dir });                              // a new server process: new memory
    await openStream(b);
    expect(await perform(b, grant, toggle('light.kitchen_spots'))).toMatchObject({ outcome: 'denied' });
    expect(ha.calls).toHaveLength(1);
  });

  test('a grant expires after 30 minutes idle; use extends it', async () => {
    const a = make({ control: { now: () => clock, timeoutMs: 300 } });
    await openStream(a);
    const { grant } = await enable(a);
    clock += 29 * 60_000;
    expect((await perform(a, grant, toggle('light.kitchen_spots'))).outcome).toBe('done');
    clock += 29 * 60_000;
    expect((await perform(a, grant, toggle('light.kitchen_spots'))).outcome).toBe('done');
    clock += 30 * 60_000;
    const r = await perform(a, grant, toggle('light.kitchen_spots'));
    expect(r.outcome).toBe('denied');
    expect(ha.calls).toHaveLength(2);
  });
});

describe('control: perform', () => {
  test('no grant or a made-up grant is denied', async () => {
    const a = make();
    await openStream(a);
    expect(await perform(a, undefined, toggle('light.kitchen_spots'))).toMatchObject({ outcome: 'denied' });
    expect(await perform(a, 'deadbeef', toggle('light.kitchen_spots'))).toMatchObject({ outcome: 'denied' });
    expect(ha.calls).toHaveLength(0);
    expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
  });

  test('unbound entities, other domains and arbitrary services are denied and never reach HA', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    const bad: unknown[] = [
      toggle('light.hall'),                                              // exists in HA, not bound in the house
      toggle('light.not_there'),
      { kind: 'light.toggle', entity_id: 'media_player.living_room_tv' },   // bound, but another domain than the kind
      { kind: 'media_player.media_play', entity_id: 'media_player.living_room_tv' },
      { kind: 'switch.toggle', entity_id: 'switch.kitchen_fan' },
      { kind: 'homeassistant.restart', entity_id: 'light.kitchen_spots' },
      { kind: 'light.toggle', entity_id: 'light.kitchen_spots', service: 'homeassistant.restart' },
      { kind: 'light.toggle', entity_id: 'light.kitchen_spots', brightness: 10 },   // toggle takes no brightness
      { kind: 'light.turn_on', entity_id: 'light.kitchen_spots', brightness: 256 },
      { kind: 'light.turn_on', entity_id: 'light.kitchen_spots', brightness: -1 },
      { kind: 'light.turn_on', entity_id: 'light.kitchen_spots', brightness: 1.5 },
      { kind: 'light.turn_on', entity_id: 'light.kitchen_spots', brightness: '100' },
      { kind: 'light.turn_on', entity_id: 'light.kitchen_spots', rgb_color: [1, 2, 3] },
      { kind: 'light.turn_on', entity_id: ['light.kitchen_spots', 'light.hall'] },
      { kind: 'light.turn_on', entity_id: 'all' },
      { domain: 'light', service: 'toggle', data: { entity_id: 'light.kitchen_spots' } },
      'light.toggle', null, [],
    ];
    for (const action of bad) {
      const r = await perform(a, grant, action);
      expect({ action, outcome: r.outcome }).toEqual({ action, outcome: 'denied' });
      expect(typeof r.reason).toBe('string');
    }
    expect(await perform(a, grant, toggle('light.kitchen_spots'), '')).toMatchObject({ outcome: 'denied' });   // no id
    expect(ha.calls).toHaveLength(0);
    expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
    // a house bound entity of another house is not allowed here either
    expect(await perform(a, grant, toggle('light.hall'))).toMatchObject({ outcome: 'denied' });
  });

  test('a toggle is done, and the state changes', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    expect(ha.state('light.kitchen_spots').state).toBe('off');
    expect(await perform(a, grant, toggle('light.kitchen_spots'))).toMatchObject({ outcome: 'done' });
    expect(ha.state('light.kitchen_spots').state).toBe('on');
    expect(ha.calls).toEqual([{ domain: 'light', service: 'toggle', data: { entity_id: 'light.kitchen_spots' } }]);
    expect(await perform(a, grant, { kind: 'light.turn_off', entity_id: 'light.kitchen_spots' })).toMatchObject({ outcome: 'done' });
    expect(ha.state('light.kitchen_spots').state).toBe('off');
    expect(ha.calls.map((c) => c.service)).toEqual(['toggle', 'turn_off']);
    // the only control message HA saw is call_service for these
    expect(ha.received.filter((m) => m.type === 'call_service').map((m) => m.domain + '.' + m.service)).toEqual(['light.toggle', 'light.turn_off']);
  });

  test('a window covering moves; a garage door tied to a window, or a cover without a state, does not (#479)', async () => {
    ha.push('cover.blind', 'closed', { device_class: 'blind', current_position: 0 });
    ha.push('cover.garage', 'closed', { device_class: 'garage' });
    const a = make();
    await openStream(a, 'blinds');
    const { grant } = await enable(a, 'blinds');
    for (const service of ['open_cover', 'close_cover', 'stop_cover']) {
      expect(await perform(a, grant, { kind: `cover.${service}`, entity_id: 'cover.garage' })).toMatchObject({ outcome: 'denied', reason: expect.stringContaining('garage') });
      expect(await perform(a, grant, { kind: `cover.${service}`, entity_id: 'cover.gone' })).toMatchObject({ outcome: 'denied', reason: expect.stringContaining('no state') });
    }
    expect(ha.calls).toEqual([]);
    expect(await perform(a, grant, { kind: 'cover.open_cover', entity_id: 'cover.blind' })).toMatchObject({ outcome: 'done' });
    expect(ha.calls.map((c) => `${c.domain}.${c.service} ${c.data.entity_id}`)).toEqual(['cover.open_cover cover.blind']);
  });
  test('brightness is passed through, 0 to 255', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    for (const brightness of [128, 255, 0]) {
      expect((await perform(a, grant, { kind: 'light.turn_on', entity_id: 'light.living_room_ceiling', brightness })).outcome).toBe('done');
    }
    expect(ha.calls.map((c) => c.data)).toEqual([
      { entity_id: 'light.living_room_ceiling', brightness: 128 }, { entity_id: 'light.living_room_ceiling', brightness: 255 }, { entity_id: 'light.living_room_ceiling', brightness: 0 },
    ]);
    expect((await perform(a, grant, { kind: 'light.turn_on', entity_id: 'light.kitchen_spots' })).outcome).toBe('done');
    expect(ha.calls.at(-1)!.data).toEqual({ entity_id: 'light.kitchen_spots' });
    expect(ha.state('light.kitchen_spots').state).toBe('on');
  });

  test('HA refusing the command is denied', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    ha.controlMode('fail');
    const r = await perform(a, grant, toggle('light.kitchen_spots'));
    expect(r.outcome).toBe('denied');
    expect(ha.calls).toHaveLength(0);
  });

  test('no reply is a timeout, and it is not retried', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    ha.controlMode('silent');
    const t0 = Date.now();
    expect((await perform(a, grant, toggle('light.kitchen_spots'), 'one')).outcome).toBe('timeout');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(280);
    expect(ha.received.filter((m) => m.type === 'call_service')).toHaveLength(1);
    await sleep(400);
    expect(ha.received.filter((m) => m.type === 'call_service')).toHaveLength(1);        // nothing replayed
    expect((await perform(a, grant, toggle('light.kitchen_spots'), 'one')).outcome).toBe('timeout');   // same id: same answer
    expect(ha.received.filter((m) => m.type === 'call_service')).toHaveLength(1);
  });

  test('the default wait is 5 seconds', async () => {
    const { CONTROL_TIMEOUT_MS } = await import('../src/ha/client.ts');
    expect(CONTROL_TIMEOUT_MS).toBe(5000);
  });

  test('a disconnected live stream is denied, and nothing is queued for later', async () => {
    const a = make({ live: { ...FAST, reconnectMs: [400] } });
    await openStream(a);
    const { grant } = await enable(a);
    ha.dropClients();
    await until(() => !a.hub.liveFor('villa'), 2000, 'disconnect');
    const r = await perform(a, grant, toggle('light.kitchen_spots'));
    expect(r).toMatchObject({ outcome: 'denied' });
    expect(r.reason).toContain('not connected');
    await until(() => a.hub.liveFor('villa'), 4000, 'reconnect');
    await sleep(100);
    expect(ha.calls).toHaveLength(0);                    // the refused command did not come back with the connection
    expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
  });

  test('no stream at all (page reloaded or closed) is denied', async () => {
    const a = make();
    const { grant } = await enable(a);
    expect((await perform(a, grant, toggle('light.kitchen_spots'))).outcome).toBe('denied');
    await openStream(a, 'other');                         // a stream of another house does not count
    expect((await perform(a, grant, toggle('light.kitchen_spots'))).outcome).toBe('denied');
    expect(ha.calls).toHaveLength(0);
  });

  test('a double id is sent once', async () => {
    const a = make();
    await openStream(a);
    const { grant } = await enable(a);
    const [r1, r2] = await Promise.all([perform(a, grant, toggle('light.kitchen_spots'), 'same'), perform(a, grant, toggle('light.kitchen_spots'), 'same')]);
    expect([r1.outcome, r2.outcome]).toEqual(['done', 'done']);
    expect(await perform(a, grant, toggle('light.kitchen_spots'), 'same')).toMatchObject({ outcome: 'done' });
    expect(ha.calls).toHaveLength(1);
    expect(ha.state('light.kitchen_spots').state).toBe('on');
    expect((await perform(a, grant, toggle('light.kitchen_spots'), 'another')).outcome).toBe('done');
    expect(ha.state('light.kitchen_spots').state).toBe('off');
  });

  test('cross-origin and non-JSON posts are refused', async () => {
    const a = make();
    const r = await a.handle(new Request(BASE + '/api/ha/control/enable', { method: 'POST', body: '{}', headers: { host: 'localhost:5173', origin: 'http://evil.example', 'content-type': 'application/json' } }));
    expect(r.status).toBe(403);
    expect((await a.handle(req('/api/ha/control/other', {}))).status).toBe(404);
  });
});

describe('control: switches, fans, players and helpers (#836)', () => {
  const HOME = { floors: [{ id: 'ground',
    lamps: [{ entity: 'switch.plug_lamp', kind: 'floor' }],
    devices: [{ type: 'tv', entity: 'media_player.tv', kind: 'screen' }, { type: 'washer', entity: 'switch.washer_plug', kind: 'running' },
      { type: 'box', entity: 'fan.bathroom', kind: 'running' }, { type: 'box', entity: 'input_boolean.guests', kind: 'running' },
      { type: 'box', entity: 'switch.gate_relay', kind: 'running' }, { type: 'box', entity: 'lock.front', kind: 'running' },
      { type: 'box', entity: 'alarm_control_panel.home', kind: 'running' }, { type: 'box', entity: 'script.leave', kind: 'running' },
      { type: 'box', entity: 'scene.evening', kind: 'running' }, { type: 'box', entity: 'automation.night', kind: 'running' }],
    furniture: [{ type: 'sofa', entity: 'switch.sofa' }],
    walls: [{ openings: [{ type: 'door', door: { entity: 'switch.gate_relay' } }, { type: 'window', covering: { entity: 'switch.blind_motor' } }] }],
  }], grid: { sensor: 'switch.elsewhere' } };

  test('only what a lamp or a device binds; never a lock, an alarm or a way in', () => {
    expect(controllableEntities(HOME)).toEqual(['fan.bathroom', 'input_boolean.guests', 'media_player.tv', 'switch.plug_lamp', 'switch.washer_plug']);
  });

  test('sent with entity_id alone; unbound entities and extra data are refused', async () => {
    URL_HOUSES.home = HOME;
    for (const id of ['switch.plug_lamp', 'switch.washer_plug', 'fan.bathroom', 'input_boolean.guests', 'media_player.tv']) ha.push(id, 'off');
    const a = make();
    await openStream(a, 'home');
    expect((await perform(a, 'nothing', { kind: 'media_player.turn_on', entity_id: 'media_player.tv' })).outcome).toBe('denied');   // off until enabled
    const { grant } = await enable(a, 'home');
    for (const [domain, id] of [['switch', 'switch.washer_plug'], ['fan', 'fan.bathroom'], ['media_player', 'media_player.tv'], ['input_boolean', 'input_boolean.guests']]) {
      for (const service of ['turn_on', 'turn_off', 'toggle']) {
        expect((await perform(a, grant, { kind: `${domain}.${service}`, entity_id: id })).outcome).toBe('done');
        expect(ha.calls.at(-1)).toMatchObject({ domain, service, data: { entity_id: id } });
        expect(Object.keys(ha.calls.at(-1)!.data)).toEqual(['entity_id']);
      }
    }
    const sent = ha.calls.length;
    for (const bad of [{ kind: 'switch.turn_on', entity_id: 'switch.sofa' }, { kind: 'switch.turn_on', entity_id: 'switch.elsewhere' },
      { kind: 'switch.turn_on', entity_id: 'switch.gate_relay' }, { kind: 'switch.turn_on', entity_id: 'switch.blind_motor' },
      { kind: 'media_player.turn_on', entity_id: 'media_player.other' }, { kind: 'media_player.turn_on', entity_id: 'media_player.tv', brightness: 1 },
      { kind: 'media_player.turn_on', entity_id: 'media_player.tv', volume_level: 1 }, { kind: 'media_player.volume_set', entity_id: 'media_player.tv' },
      { kind: 'lock.unlock', entity_id: 'lock.front' }, { kind: 'alarm_control_panel.alarm_disarm', entity_id: 'alarm_control_panel.home' },
      { kind: 'switch.turn_on', entity_id: 'fan.bathroom' }, { kind: 'lock.lock', entity_id: 'lock.front' },
      { kind: 'script.turn_on', entity_id: 'script.leave' }, { kind: 'scene.turn_on', entity_id: 'scene.evening' },
      { kind: 'automation.toggle', entity_id: 'automation.night' }, { kind: 'homeassistant.turn_on', entity_id: 'switch.washer_plug' },
      { kind: 'switch.turn_on', entity_id: 'switch.not_in_house' }]) {
      expect((await perform(a, grant, bad)).outcome).toBe('denied');
    }
    expect(ha.calls).toHaveLength(sent);
    delete URL_HOUSES.home;
  });
});

describe('control: the clients', () => {
  test('the read-only client still refuses call_service', async () => {
    expect(READ_ONLY.has('call_service')).toBe(false);
    const c = new HaConnection(ha.url, FAKE_TOKEN);
    await c.connect();
    expect(() => (c as any).send({ id: 9, type: 'call_service', domain: 'light', service: 'toggle', service_data: { entity_id: 'light.kitchen_spots' } })).toThrow('read-only');
    // the control path takes registered services only
    for (const [d, s, data] of [['light', 'reload', { entity_id: 'light.hall' }], ['lock', 'unlock', { entity_id: 'lock.front' }], ['switch', 'toggle', { entity_id: 'switch.kitchen_fan', brightness: 5 }], ['homeassistant', 'restart', { entity_id: 'light.hall' }],
      ['light', 'toggle', { entity_id: 'switch.kitchen_fan' }], ['light', 'toggle', { entity_id: 'light.hall', brightness: 5 }], ['light', 'turn_on', { entity_id: 'light.hall', transition: 50 }], ['light', 'turn_on', { entity_id: 'light.hall', rgb_color: '255,0,0' }],
      ['light', 'turn_on', { entity_id: 'light.hall, light.kitchen_spots' }], ['light', 'turn_on', { entity_id: 'light.hall', area_id: 'kitchen' }], ['scene', 'turn_on', { entity_id: 'scene.a', transition: 1 }]] as const) {
      await expect(c.callService(d, s, data as any)).rejects.toThrow('not a registered control action');
    }
    expect(ha.received.some((m) => m.type === 'call_service')).toBe(false);
    c.close();
  });

  test('the browser adapter: denied before opt-in, then allowed lists, done, and a timeout', async () => {
    const a = make();
    await openStream(a);
    const fetchApi = ((url: any, init: any = {}) => a.handle(new Request(BASE + url, { ...init, headers: { host: 'localhost:5173', origin: BASE, ...init.headers } }))) as typeof fetch;
    const actions = createHaActions({ fetch: fetchApi });
    const act = { domain: 'light', service: 'toggle', data: { entity_id: 'light.kitchen_spots' } };
    expect(actions.allowed).toEqual([]);
    expect(await actions.perform(act)).toBe('denied');
    expect(ha.calls).toHaveLength(0);
    const bad = await actions.enable('villa', 'http://wrong.example');
    expect(bad.ok).toBe(false);
    expect(await actions.perform(act)).toBe('denied');
    const ok = await actions.enable('villa', ha.url);
    expect(ok).toMatchObject({ ok: true, instance: ha.url });
    expect(actions.enabled).toBe(true);
    expect(actions.allowed.length).toBe(6);                 // the lamps and the TV (#836)
    expect(await actions.perform(act)).toBe('done');
    expect(ha.state('light.kitchen_spots').state).toBe('on');
    expect(await actions.perform({ domain: 'light', service: 'turn_on', data: { entity_id: 'light.kitchen_spots', brightness: 40 } })).toBe('done');
    expect(ha.state('light.kitchen_spots').attributes.brightness).toBe(40);
    expect(await actions.perform({ domain: 'switch', service: 'toggle', data: { entity_id: 'switch.kitchen_fan' } })).toBe('denied');
    ha.controlMode('silent');
    expect(await actions.perform(act)).toBe('timeout');
    await actions.disable();
    expect(actions.enabled).toBe(false);
    expect(actions.allowed).toEqual([]);
    ha.controlMode('ok');
    const before = ha.calls.length;
    expect(await actions.perform(act)).toBe('denied');
    expect(ha.calls.length).toBe(before);
  });
});

describe('control: another instance (#239)', () => {
  test('a session ends when the configured address changes: no command reaches either instance', async () => {
    const env = { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN };
    const a = createHaApi({ env, timeoutMs: 2000, live: FAST, houseRaw: (h) => URL_HOUSES[h] ?? null });
    apis.push(a);
    await openStream(a);
    const s = await enable(a);
    const other = startFakeHa(FAKE_TOKEN, { live: true });
    try {
      env.HA_URL = other.url;
      const r = await perform(a, s.grant, toggle('light.living_room_ceiling'));
      expect(r.outcome).toBe('denied');
      expect(r.reason).toMatch(/session|enabled/);            // the page's adapter drops its grant on this
      env.HA_URL = ha.url;                                    // back again: the session stays ended
      expect((await perform(a, s.grant, toggle('light.living_room_ceiling'))).outcome).toBe('denied');
      expect(ha.calls).toEqual([]);
      expect(other.calls).toEqual([]);
    } finally { other.stop(); }
  });

  test('a socket still open to an earlier address carries no command confirmed for the new one', async () => {
    const env = { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN };
    const a = createHaApi({ env, timeoutMs: 2000, live: FAST, houseRaw: (h) => URL_HOUSES[h] ?? null });
    apis.push(a);
    await openStream(a);
    const other = startFakeHa(FAKE_TOKEN, { live: true });
    try {
      env.HA_URL = other.url;                                 // the settings file changed under a running server
      const r = await a.handle(req('/api/ha/control/enable', { house: 'villa', confirm: other.url }));
      const answer = await perform(a, (await r.json()).grant, toggle('light.living_room_ceiling'));
      expect(answer.outcome).toBe('denied');
      expect(ha.calls).toEqual([]);
      expect(other.calls).toEqual([]);
    } finally { other.stop(); }
  });

  test('saving settings tells open pages the connection broke before it comes back', async () => {
    const a = make();
    const statuses: string[] = [];
    const remove = a.hub.add({ exact: new Set(['light.kitchen_spots']), domains: new Set() }, 'villa', (e) => { if (e.event === 'status') statuses.push(String((e.data as any).status)); });
    await until(() => statuses.includes('connected'));
    a.hub.reset();
    await until(() => statuses.filter((s) => s === 'connected').length === 2, 4000, 'reconnect');
    expect(statuses).toEqual(['connected', 'disconnected', 'connected']);
    remove();
  });
});
