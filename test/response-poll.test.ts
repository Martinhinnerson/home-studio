// When the services that answer are asked (#951): the interval, the robot's state, the page, errors. A fake clock, then
// the whole way through the dev server against the fake Home Assistant.
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { HaConnection } from '../src/ha/client.ts';
import { createResponsePoller, parseReads, type ReadResult } from '../src/ha/response-poll.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const track = (source: string) => ({ source });
const house = () => ({ floors: [{ id: 'ground', devices: [{ kind: 'running', entity: 'vacuum.hall', track: track('roborock') }] }],
  site: { outdoor: [{ kind: 'mower', entity: 'lawn_mower.meadow', track: track('mammotion') }] } }) as any;
const PROGRESS = 'mammotion.get_mow_progress_geojson@lawn_mower.meadow', MAP = 'mammotion.get_geojson@lawn_mower.meadow';
const turns = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function bench() {
  let t = 1_000_000, n = 0, raw: any = house(), live = true;
  const timers = new Map<number, { at: number; f: () => void }>(), sent: { what: string; at: number }[] = [], got: ReadResult[] = [];
  const states: Record<string, string> = { 'lawn_mower.meadow': 'docked', 'vacuum.hall': 'docked' };
  let answer: (what: string) => Promise<unknown> = async (what) => ({ what });
  const p = createResponsePoller({
    house: () => raw, live: () => live, state: (e) => states[e], entry: async () => null, now: () => t,
    send: (d, s) => { sent.push({ what: `${d}.${s}`, at: t }); return answer(`${d}.${s}`); },
    later: (f, ms) => { timers.set(++n, { at: t + ms, f }); return n; }, cancel: (id) => { timers.delete(id); },
  });
  return {
    p, sent, got, timers,
    page: (...keys: string[]) => p.add('villa', parseReads(keys.join(','), raw), (r) => { got.push(r); }),
    state(e: string, s: string) { states[e] = s; p.poke(e); },
    set raw(v: any) { raw = v; }, set live(v: boolean) { live = v; p.poke(); }, set answer(f: typeof answer) { answer = f; },
    /** lets time pass, running what comes due */
    async pass(ms: number) {
      const end = t + ms;
      await turns();
      for (;;) {
        const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]); t = Math.max(t, next[1].at); next[1].f(); await turns();
      }
      t = end;
    },
  };
}

describe('the poller', () => {
  test('asks nothing of a docked robot; asks when it works, keeps the interval, and stops when it docks', async () => {
    const b = bench();
    b.page(PROGRESS);
    await b.pass(600_000);
    expect(b.sent).toEqual([]);
    b.state('lawn_mower.meadow', 'mowing');
    await b.pass(150_000);
    expect(b.sent.map((x) => x.at - b.sent[0].at)).toEqual([0, 60_000, 120_000]);
    expect(b.got.length).toBe(3);
    b.state('lawn_mower.meadow', 'returning');
    await b.pass(60_000);
    expect(b.sent.length).toBe(4);
    for (const s of ['docked', 'paused', 'error', 'unavailable']) { b.state('lawn_mower.meadow', s); await b.pass(600_000); }
    expect(b.sent.length).toBe(4);
    expect(b.timers.size).toBe(0);
  });

  test('stops when the page closes; a page opened again gets the last answer and does not make it ask sooner', async () => {
    const b = bench();
    b.state('lawn_mower.meadow', 'mowing');
    const close = b.page(MAP), other = b.page(MAP);
    await b.pass(1000);
    expect(b.sent.length).toBe(1);                       // two pages, one call
    expect(b.got.length).toBe(2);
    close(); other();
    expect(b.p.active).toBe(false);
    await b.pass(100_000);
    b.page(MAP);
    expect(b.got.length).toBe(3);
    await b.pass(168_000);
    expect(b.sent.length).toBe(1);
    await b.pass(1000);
    expect(b.sent.length).toBe(2);                       // 4.5 min after the first
  });

  const HOUR = 3600_000;
  test('a docked mower: its map once when a page opens, no more within 12 hours, whatever opens; nothing else', async () => {
    const b = bench();
    const close = b.page(MAP, PROGRESS, 'mammotion.get_mow_path_geojson@lawn_mower.meadow');
    await b.pass(HOUR);
    expect(b.sent.map((x) => x.what)).toEqual(['mammotion.get_geojson']);
    close(); b.page(MAP); b.page(MAP);                   // a reload, another page: the answer from before
    await b.pass(10 * HOUR);
    expect(b.sent.length).toBe(1);
    expect(b.got.length).toBe(3);
    await b.pass(20 * HOUR);
    expect(b.sent.length).toBe(1);                       // a page left open does not ask again by itself
    b.page(MAP);
    await b.pass(1000);
    expect(b.sent.length).toBe(2);                       // opened after 12 hours: once more
  });
  test('asked while it mowed counts too; then it works again, and its map is asked at the usual pace', async () => {
    const b = bench();
    b.state('lawn_mower.meadow', 'mowing');
    b.page(MAP);
    await b.pass(1000);
    b.state('lawn_mower.meadow', 'docked');
    b.page(MAP);
    await b.pass(5 * HOUR);
    expect(b.sent.length).toBe(1);
    b.state('lawn_mower.meadow', 'mowing');
    await b.pass(280_000);
    expect(b.sent.length).toBe(3);
  });
  test('a failed ask of a docked mower is not tried again; paused, in trouble or away it is not asked at all', async () => {
    const b = bench();
    b.answer = async () => { throw new Error('no'); };
    b.page(MAP);
    await b.pass(HOUR);
    b.page(MAP);
    await b.pass(HOUR);
    expect(b.sent.length).toBe(1);
    for (const s of ['paused', 'error', 'unavailable', 'unknown']) { const c = bench(); c.state('lawn_mower.meadow', s); c.page(MAP); await c.pass(HOUR); expect([s, c.sent.length]).toEqual([s, 0]); }
  });
  test('opened before the state is known: asked when it turns out to be docked', async () => {
    const b = bench();
    b.live = false;
    b.page(MAP);
    await b.pass(5000);
    expect(b.sent.length).toBe(0);
    b.live = true;
    await b.pass(10);
    expect(b.sent.length).toBe(1);
  });

  test('one call at a time', async () => {
    const b = bench();
    let open = 0, most = 0; const done: (() => void)[] = [];
    b.answer = () => { most = Math.max(most, ++open); return new Promise((ok) => done.push(() => { open--; ok({}); })); };
    b.state('lawn_mower.meadow', 'mowing');
    b.page(MAP, PROGRESS);
    await b.pass(10);
    b.state('lawn_mower.meadow', 'returning');
    await b.pass(10);
    expect(b.sent.length).toBe(1);
    done.shift()!(); await b.pass(10);
    expect(b.sent.length).toBe(2);
    expect(most).toBe(1);
  });

  test('after an error it waits 60 s, then 5 min, and says so', async () => {
    const b = bench();
    b.answer = async () => { throw new Error('no'); };
    b.state('vacuum.hall', 'cleaning');
    b.page('roborock.get_vacuum_current_position@vacuum.hall');
    await b.pass(700_000);
    expect(b.sent.map((x) => x.at - b.sent[0].at)).toEqual([0, 60_000, 360_000, 660_000]);
    expect(b.got[0].error).toBe('no');
    expect(b.got[0].response).toBeUndefined();
  });

  test('the house is read again before each call: a robot taken out is not asked; nor is one without a connection', async () => {
    const b = bench();
    b.state('lawn_mower.meadow', 'mowing');
    b.page(PROGRESS);
    await b.pass(10);
    b.raw = {};
    await b.pass(600_000);
    expect(b.sent.length).toBe(1);
    b.raw = house(); b.live = false;
    await b.pass(600_000);
    expect(b.sent.length).toBe(1);
  });

  test('a page may not name anything else', () => {
    for (const k of ['mammotion.plan_route@lawn_mower.meadow', 'mammotion.get_geojson@lawn_mower.neighbour', 'mammotion.get_geojson@all', 'ecovacs.raw_get_positions@vacuum.hall',
      Array.from({ length: 13 }, (_, i) => 'mammotion.get_geojson@lawn_mower.a' + i).join(',')]) expect(() => parseReads(k, house())).toThrow();
    expect(parseReads(null, house())).toEqual([]);
  });
});

describe('through the dev server', () => {
  let ha: FakeHa, stop: (() => void)[] = [];
  afterEach(() => { for (const f of stop) f(); stop = []; ha?.stop(); });
  const until = async (f: () => boolean) => { const end = Date.now() + 5000; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(5); } };
  const st = (entity_id: string, state: string) => ({ entity_id, state, attributes: {} });
  const MAP_ANSWER = { type: 'FeatureCollection', features: [] };
  const start = () => {
    ha = startFakeHa(FAKE_TOKEN, { states: [st('lawn_mower.meadow', 'docked'), st('lawn_mower.neighbour', 'mowing'), st('sensor.price', '1.2')],
      registry: [{ entity_id: 'sensor.price', platform: 'nordpool', config_entry_id: 'abcdef0123456789' }],
      answers: { 'mammotion.get_geojson': () => MAP_ANSWER, 'mammotion.plan_route': () => ({}), 'nordpool.get_prices_for_date': (d) => ({ SE1: [{ start: `${d.date}T00:00:00+01:00`, price: 100 }] }) } });
    const raw = { ...house(), energy: { grid: { price: 'sensor.price' } } };
    const a = createHaApi({ dir: mkdtempSync(join(tmpdir(), 'ha-reads-')), env: { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN }, houseRaw: (h) => (h === 'villa' ? raw : null) });
    stop.push(() => a.close());
    return a;
  };
  const open = async (a: ReturnType<typeof createHaApi>, reads: string, name = 'villa') => {
    const ctl = new AbortController();
    const q = new URLSearchParams({ house: name, entities: 'lawn_mower.meadow', reads });
    const r = await a.handle(new Request('http://localhost:5173/api/ha/live?' + q, { signal: ctl.signal, headers: { host: 'localhost:5173' } }));
    const page = { status: r.status, text: '', close: () => ctl.abort() };
    stop.push(page.close);
    if (r.ok) void (async () => { const dec = new TextDecoder(); try { for await (const c of r.body as any) page.text += dec.decode(c); } catch { /* closed */ } })();
    else page.text = await r.text();
    return page;
  };
  const calls = () => ha.received.filter((m) => m.type === 'call_service');

  test('a docked mower is asked for its map once, also when the page is loaded again', async () => {
    const a = start(), p = await open(a, MAP);
    await until(() => p.text.includes('event: data'));
    p.close();
    const again = await open(a, MAP);
    await until(() => again.text.includes('event: data'));
    expect(calls().length).toBe(1);
  });

  test('an allowed read is sent once the robot works, whole and exact, and its answer reaches the page', async () => {
    const a = start();
    ha.push('lawn_mower.meadow', 'paused');
    const p = await open(a, MAP);
    await until(() => p.text.includes('event: snapshot'));
    expect(calls()).toEqual([]);
    ha.push('lawn_mower.meadow', 'mowing');
    await until(() => p.text.includes('event: data'));
    expect(calls().map(({ id, ...m }) => m)).toEqual([{ type: 'call_service', domain: 'mammotion', service: 'get_geojson', service_data: { entity_id: 'lawn_mower.meadow' }, return_response: true }]);
    expect(p.text).toContain('"type":"FeatureCollection"');
    expect(p.text).not.toContain(FAKE_TOKEN);
    p.close();
    await until(() => ha.openSockets === 0);
  });

  test('a price is asked with the entry the registry gives', async () => {
    const a = start(), p = await open(a, 'nordpool.get_prices_for_date@sensor.price@2026-12-30');
    await until(() => p.text.includes('"price":100'));
    expect(calls().map((m) => m.service_data)).toEqual([{ config_entry: 'abcdef0123456789', date: '2026-12-30' }]);
  });

  test('anything else is refused and nothing at all is sent', async () => {
    const a = start();
    for (const k of ['mammotion.plan_route@lawn_mower.meadow', 'mammotion.get_geojson@lawn_mower.neighbour', 'lawn_mower.start_mowing@lawn_mower.meadow', 'mammotion.get_geojson@all']) expect((await open(a, k)).status).toBe(400);
    expect((await open(a, MAP, 'another-house')).status).toBe(400);
    expect(ha.sockets).toBe(0);
  });

  test('the connection itself refuses too: other services, other data, and call_service as a plain message', async () => {
    start();
    const c = new HaConnection(ha.url, FAKE_TOKEN);
    stop.push(() => c.close());
    await c.connect();
    const before = ha.received.length;
    for (const [d, s, data] of [['mammotion', 'plan_route', { entity_id: 'lawn_mower.meadow' }], ['light', 'toggle', { entity_id: 'light.hall' }], ['mammotion', 'get_geojson', { entity_id: ['lawn_mower.meadow'] }],
      ['mammotion', 'get_geojson', { entity_id: 'lawn_mower.meadow', area_id: 'garden' }], ['mammotion', 'get_geojson', { device_id: 'x' }]] as [string, string, any][]) await expect(c.readService(d, s, data)).rejects.toThrow('refused');
    await expect(c.request('call_service', { domain: 'mammotion', service: 'get_geojson', return_response: true })).rejects.toThrow('read-only');
    await expect(c.callService('mammotion', 'get_geojson', { entity_id: 'lawn_mower.meadow' })).rejects.toThrow('refused');
    expect(ha.received.length).toBe(before);
    expect(await c.readService('mammotion', 'get_geojson', { entity_id: 'lawn_mower.meadow' })).toEqual(MAP_ANSWER);
  });
});
