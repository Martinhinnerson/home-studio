import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { createHaLive, houseEntities, readSse } from '../src/app/ha-live.ts';
import { serveEditor } from '../src/app/server.ts';
import { READ_ONLY } from '../src/ha/client.ts';
import { attributeAllowList, parseScope } from '../src/ha/live.ts';
import type { StateEvent } from '../src/viewer/contract.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const BASE = 'http://localhost:5173';
const get = (path: string, headers: Record<string, string> = {}) => new Request(BASE + path, { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin', ...headers } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 4000, what = 'condition') {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(10); }
}

let ha: FakeHa;
let apis: ReturnType<typeof createHaApi>[] = [];
const FAST = { heartbeatMs: 40, staleMs: 100, deadMs: 220, reconnectMs: [30, 60] };
const api = (url: string, token = FAKE_TOKEN, live: object = FAST) => {
  const a = createHaApi({ dir: mkdtempSync(join(tmpdir(), 'ha-live-')), env: { HA_URL: url, HA_TOKEN: token }, timeoutMs: 2000, live });
  apis.push(a);
  return a;
};
beforeEach(() => { ha = startFakeHa(FAKE_TOKEN, { live: true }); });
afterEach(async () => { for (const a of apis) a.close(); apis = []; await sleep(30); ha.stop(); });

interface Page { events: { event: string; data: any }[]; text: string; status(): string | undefined; states(): any[]; close(): void; res: Response }
/** Opens the stream on the api and collects what the browser would receive. */
async function page(a: ReturnType<typeof createHaApi>, q: string): Promise<Page> {
  const ctl = new AbortController();
  const res = await a.handle(new Request(BASE + '/api/ha/live?' + q, { headers: { host: 'localhost:5173', 'sec-fetch-site': 'same-origin' }, signal: ctl.signal }));
  const p: Page = {
    events: [], text: '', res,
    status: () => [...p.events].reverse().find((e) => e.event === 'status')?.data.status,
    states: () => p.events.filter((e) => e.event === 'state').map((e) => e.data),
    close: () => ctl.abort(),
  };
  if (res.status !== 200) { p.text = await res.text(); return p; }
  const dec = new TextDecoder();
  void (async () => {
    // keep the raw text for token checks, and parse frames from a tee
    const [a1, a2] = res.body!.tee();
    void readSse(a1, (event, data) => p.events.push({ event, data: JSON.parse(data) })).catch(() => {});
    const r = a2.getReader();
    try { for (;;) { const { done, value } = await r.read(); if (done) break; p.text += dec.decode(value); } } catch { /* aborted */ }
  })();
  return p;
}
const snapshot = (p: Page) => p.events.filter((e) => e.event === 'snapshot').at(-1)?.data;

describe('live stream: scope and shape', () => {
  test('initial snapshot has HA-shaped states for the scope only; attributes are allow-listed', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=light.living_room_ceiling,sun.sun,weather.*,sensor.nope_missing');
    await until(() => !!snapshot(p), 4000, 'snapshot');
    const snap = snapshot(p);
    expect(snap.entities.map((e: any) => e.entity_id)).toEqual(['light.living_room_ceiling', 'sun.sun', 'weather.home']);
    expect(snap.missing).toEqual(['sensor.nope_missing']);
    const sun = snap.entities.find((e: any) => e.entity_id === 'sun.sun');
    expect(Object.keys(sun).sort()).toEqual(['attributes', 'entity_id', 'last_changed', 'last_updated', 'state']);
    expect(sun.attributes.elevation).toBe(21.4);
    expect(sun.attributes.secret_note).toBeUndefined();
    expect(snap.entities.find((e: any) => e.entity_id === 'weather.home').attributes.forecast).toBeUndefined();
    expect(p.status()).toBe('connected');
    expect(attributeAllowList('light')).toContain('brightness');
    p.close();
  });

  test('only scoped entities are ever sent, in updates too', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=light.living_room_ceiling');
    await until(() => !!snapshot(p));
    ha.push('light.kitchen_spots', 'on');
    ha.push('switch.kitchen_fan', 'on');
    ha.push('light.living_room_ceiling', 'off', { brightness: 10, internal_thing: 1 });
    await until(() => p.states().length >= 1);
    await sleep(50);
    expect(p.states().map((s) => s.entity_id)).toEqual(['light.living_room_ceiling']);
    expect(p.states()[0]).toMatchObject({ state: 'off', attributes: { brightness: 10 } });
    expect(p.states()[0].attributes.internal_thing).toBeUndefined();
    expect(p.text).not.toContain('kitchen_spots');
    expect(p.text).not.toContain('kitchen_fan');
    expect(p.text).not.toContain('media_player');
    p.close();
  });

  test('unknown and unavailable states pass through as HA reports them; a removed entity is announced', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=sensor.garage_door_battery,sensor.shed_temperature,light.hall');
    await until(() => !!snapshot(p));
    const by = Object.fromEntries(snapshot(p).entities.map((e: any) => [e.entity_id, e.state]));
    expect(by).toMatchObject({ 'sensor.garage_door_battery': 'unavailable', 'sensor.shed_temperature': 'unknown', 'light.hall': 'off' });
    ha.push('sensor.shed_temperature', '3.5');
    ha.remove('light.hall');
    await until(() => p.events.some((e) => e.data.removed));
    expect(p.events.find((e) => e.data.removed)!.data).toEqual({ entity_id: 'light.hall', removed: true });
    p.close();
  });

  test('bad scopes are refused with a message; none is not a stream', async () => {
    const a = api(ha.url);
    for (const q of ['house=x', 'entities=', 'entities=notanentity', 'entities=light.*', 'entities=' + Array.from({ length: 700 }, (_, i) => `light.l${i}`).join(',')]) {
      const r = await a.handle(get('/api/ha/live?' + q));
      expect(r.status).toBe(400);
      expect(await r.text()).not.toContain(FAKE_TOKEN);
    }
    expect(() => parseScope('weather.*,sun.sun')).not.toThrow();
    expect(ha.sockets).toBe(0);                      // refused requests never touch HA
  });

  test('same rules as the HA API: localhost, same origin, not configured, GET only', async () => {
    const a = api(ha.url);
    expect((await a.handle(get('/api/ha/live?entities=sun.sun', { host: 'evil.example' }))).status).toBe(403);
    expect((await a.handle(get('/api/ha/live?entities=sun.sun', { origin: 'http://evil.example' }))).status).toBe(403);
    expect((await a.handle(get('/api/ha/live?entities=sun.sun', { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await a.handle(new Request(BASE + '/api/ha/live?entities=sun.sun', { method: 'POST', body: '{}', headers: { host: 'localhost:5173', origin: BASE, 'content-type': 'application/json' } }))).status).toBe(405);
    const none = createHaApi({ dir: mkdtempSync(join(tmpdir(), 'ha-live-')), env: { HOME: '/nonexistent' } });
    const r = await none.handle(get('/api/ha/live?entities=sun.sun'));
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe('not-configured');
    expect(ha.sockets).toBe(0);
  });
});

describe('live stream: connection life', () => {
  test('auth failure: auth-failed status, no token anywhere, no retry loop', async () => {
    const a = api(ha.url, 'wrong-token-zzz');
    const p = await page(a, 'house=villa&entities=sun.sun');
    await until(() => p.status() === 'auth-failed');
    await sleep(300);
    expect(ha.sockets).toBe(1);                      // not retried
    expect(snapshot(p)).toBeUndefined();
    expect(p.text).not.toContain('wrong-token-zzz');
    expect(p.text).not.toContain(FAKE_TOKEN);
    p.close();
    await until(() => !a.hub.active);
  });

  test('reconnect: status disconnected, then resynced with a fresh snapshot of what changed meanwhile', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=light.kitchen_spots,sun.sun');
    await until(() => p.status() === 'connected');
    ha.set('light.kitchen_spots', 'on');             // changes while the socket is down: no event for it
    ha.dropClients();
    await until(() => p.events.some((e) => e.event === 'status' && e.data.status === 'disconnected'));
    await until(() => p.status() === 'resynced');
    const snaps = p.events.filter((e) => e.event === 'snapshot');
    expect(snaps.length).toBe(2);
    expect(snaps[1].data.entities.find((e: any) => e.entity_id === 'light.kitchen_spots').state).toBe('on');
    ha.push('light.kitchen_spots', 'off');           // and the new subscription works
    await until(() => p.states().some((s) => s.state === 'off'));
    expect(ha.subscriptions).toBe(1);                // the old one is gone, not leaked
    p.close();
  });

  test('a silent HA: stale first, then disconnected; recovery marks resynced', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=sun.sun');
    await until(() => p.status() === 'connected');
    ha.mute();
    await until(() => p.status() === 'stale');
    await until(() => p.status() === 'disconnected');
    const seq = p.events.filter((e) => e.event === 'status').map((e) => e.data.status);
    expect(seq.indexOf('stale')).toBeGreaterThan(-1);
    expect(seq.indexOf('stale')).toBeLessThan(seq.lastIndexOf('disconnected'));
    ha.mute(false);
    await until(() => p.status() === 'resynced');
    p.close();
  });

  test('page gone: HA socket and timers are released; two pages share one socket', async () => {
    const a = api(ha.url);
    const p1 = await page(a, 'house=villa&entities=sun.sun');
    const p2 = await page(a, 'house=villa&entities=light.hall');
    await until(() => !!snapshot(p1) && !!snapshot(p2));
    expect(ha.sockets).toBe(1);
    expect(ha.subscriptions).toBe(1);
    expect(snapshot(p2).entities.map((e: any) => e.entity_id)).toEqual(['light.hall']);
    p1.close();
    await until(() => a.hub.clients === 1);
    expect(ha.subscriptions).toBe(1);                // one page is left
    p2.close();
    await until(() => a.hub.clients === 0);
    await until(() => ha.subscriptions === 0 && ha.openSockets === 0, 3000, 'HA subscription dropped');
    expect(a.hub.active).toBe(false);
    ha.push('sun.sun', 'below_horizon');             // nothing is listening
    await sleep(100);
    expect(a.hub.active).toBe(false);
  });

  test('closing the api while connecting or reconnecting leaves nothing behind', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=sun.sun');
    await until(() => p.status() === 'connected');
    ha.dropClients();
    a.close();
    await sleep(150);
    expect(a.hub.active).toBe(false);
    expect(ha.openSockets).toBe(0);
    expect(ha.subscriptions).toBe(0);
  });

  test('read only: every message sent to HA is on the allow-list, and no service is ever called', async () => {
    const a = api(ha.url);
    const p = await page(a, 'house=villa&entities=light.hall');
    await until(() => p.status() === 'connected');
    await sleep(120);                                // some pings
    p.close();
    const types = new Set(ha.received.map((m) => m.type));
    for (const t of types) expect(READ_ONLY.has(t)).toBe(true);
    expect(types.has('call_service')).toBe(false);
    expect(types.has('ping')).toBe(true);
    for (const m of ha.received.filter((m) => m.type === 'subscribe_events')) expect(m.event_type).toBe('state_changed');
  });
});

describe('browser adapter over the real dev server', () => {
  let server: ReturnType<typeof serveEditor>;
  beforeEach(() => {
    process.env.HA_URL = ha.url; process.env.HA_TOKEN = FAKE_TOKEN;
    server = serveEditor(() => new Map(), 0, true, undefined, false);
  });
  afterEach(() => { server.stop(true); delete process.env.HA_URL; delete process.env.HA_TOKEN; });

  const live = () => {
    const l = createHaLive({ base: `http://localhost:${server.port}`, retryMs: 50, silenceMs: 5000 });
    return l;
  };

  test('snapshot, subscribe, status; house switch and a changed binding set re-scope and drop the old stream', async () => {
    const l = live();
    const seen: StateEvent[] = [];
    l.subscribe((e) => seen.push(e));
    l.setScope('villa', ['light.living_room_ceiling']);
    await until(() => l.status === 'live' && !!l.snapshot()['sun.sun']);
    expect(Object.keys(l.snapshot()).sort()).toEqual(['light.living_room_ceiling', 'sun.sun', 'weather.home']);
    ha.push('light.living_room_ceiling', 'off');
    await until(() => l.snapshot()['light.living_room_ceiling']?.state === 'off');
    expect(seen.some((e) => e.changed['light.living_room_ceiling']?.state === 'off' && e.status === 'live')).toBe(true);

    l.setScope('villa', ['light.living_room_ceiling']);          // same scope: nothing happens
    expect(l.status).toBe('live');

    l.setScope('villa', ['light.living_room_ceiling', 'light.kitchen_spots']);   // a binding was added
    await until(() => !!l.snapshot()['light.kitchen_spots']);
    expect(ha.openSockets).toBe(1);                               // one HA socket open (the old stream's is gone)

    l.setScope('bungalow', ['binary_sensor.front_door']);         // another house
    expect(l.snapshot()).toEqual({});                             // nothing of the old house is shown
    await until(() => !!l.snapshot()['binary_sensor.front_door']);
    expect(l.snapshot()['light.living_room_ceiling']).toBeUndefined();
    ha.push('light.living_room_ceiling', 'on');
    await sleep(80);
    expect(l.snapshot()['light.living_room_ceiling']).toBeUndefined();
    await until(() => (server as any).pendingRequests <= 1, 2000, 'old stream closed');

    l.close();
    await until(() => ha.subscriptions === 0 && ha.openSockets === 0, 3000, 'everything released');
  });

  test('server-side status reaches the adapter: stale, disconnected, resynced; unknown states are kept', async () => {
    const l = live();
    l.setScope('villa', ['sensor.shed_temperature']);
    await until(() => l.status === 'live');
    expect(l.snapshot()['sensor.shed_temperature'].state).toBe('unknown');
    const statuses: string[] = [];
    l.subscribe((e) => statuses.push(e.status));
    ha.set('sensor.shed_temperature', '7');
    ha.dropClients();
    await until(() => l.connection === 'resynced', 6000);
    expect(statuses).toContain('disconnected');
    expect(l.status).toBe('live');
    expect(l.snapshot()['sensor.shed_temperature'].state).toBe('7');
    l.close();
  });

  test('a stream the server cannot serve is reported, not simulated', async () => {
    delete process.env.HA_URL; delete process.env.HA_TOKEN;
    const dir = mkdtempSync(join(tmpdir(), 'ha-none-'));
    const s2 = serveEditor(() => new Map(), 0, false);          // production: 404
    const l = createHaLive({ base: `http://localhost:${s2.port}`, retryMs: 50 });
    l.setScope('villa', ['light.hall']);
    await until(() => l.status === 'disconnected' && l.reason !== null);
    expect(l.snapshot()).toEqual({});
    l.close(); s2.stop(true);
    void dir;
  });

  test('houseEntities lists what a house binds', () => {
    expect(houseEntities({ floors: [{ lamps: [{ entity: 'light.hall' }, { entity: 'light.hall' }], rooms: [{ temperature: 'sensor.a_b' }] }] })).toEqual(['light.hall', 'sensor.a_b']);
  });

  test('no response of the endpoint ever contains the token', async () => {
    const r = await fetch(`http://localhost:${server.port}/api/ha/live?house=h&entities=sun.sun,weather.*,light.hall`);
    const reader = r.body!.getReader();
    let text = '';
    const dec = new TextDecoder();
    // read until the snapshot is there, then 400 ms more; a read still waiting is kept, so no chunk is lost
    let end = Date.now() + 15_000, seen = false, next = reader.read();
    while (Date.now() < end) {
      const got = await Promise.race([next, sleep(100).then(() => null)]);
      if (got?.done) break;
      if (got) { text += dec.decode(got.value, { stream: true }); next = reader.read(); }
      if (!seen && text.includes('event: snapshot')) { seen = true; end = Date.now() + 400; }
    }
    await reader.cancel();
    expect(text).toContain('event: snapshot');
    expect(text).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify([...r.headers])).not.toContain(FAKE_TOKEN);
  });
});
