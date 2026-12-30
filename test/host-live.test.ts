// What the dashboard card and Studio's panel take from house-live.js (#983): the scenes a page may run by the published
// house's areas, and the services that only answer, asked from a page. Made-up names and answers only.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import * as live from '../src/ha/host-live.ts';
import { browserMemory, createHostReads, KEPT, type HostHass } from '../src/ha/host-reads.ts';

const TWIN = {
  rooms: [{ key: 'kitchen', label: 'Kitchen', floor: 'ground', area: 'kitchen' }, { key: 'hall', label: 'Hall', floor: 'ground', area: null }],
  power: [{ sensor: 'sensor.oven_power', label: 'Oven', floor: 'ground' }],
  robots: [{ id: 'mower-1', kind: 'mower', floor: 'site', entity: 'lawn_mower.example', track: { source: 'mammotion' } }],
};
const HASS = {
  states: Object.fromEntries(['scene.dinner', 'scene.by_device', 'scene.other', 'scene.no_area', 'scene.hidden', 'scene.off'].map((id) => [id, { state: 'unknown', attributes: { friendly_name: id } }])),
  entities: {
    'scene.dinner': { area_id: 'kitchen' }, 'scene.by_device': { area_id: null, device_id: 'd1' }, 'scene.other': { area_id: 'garage' }, 'scene.no_area': {},
    'scene.hidden': { area_id: 'kitchen', hidden: true }, 'scene.off': { area_id: 'kitchen', disabled_by: 'user' }, 'scene.gone': { area_id: 'kitchen' },
  },
  devices: { d1: { area_id: 'kitchen' } },
};

describe('scenes by the published house', () => {
  const house = live.houseOfTwin(TWIN), no = (id: unknown, h: any = house, hass: any = HASS) => live.sceneRefusal(h, hass, id);
  test('in a room\'s area, by its own or its device\'s', () => {
    expect([no('scene.dinner'), no('scene.by_device')]).toEqual([null, null]);
    expect(live.hassScenes(house, HASS).map((s) => s.entity)).toEqual(['scene.by_device', 'scene.dinner']);
    expect(live.hassScenes(house, HASS, 'garage')).toEqual([]);
    expect(live.hassScenes(house, HASS, null)).toEqual([]);
  });
  test('another area, none, hidden, switched off, missing, or no scene at all: refused', () => {
    for (const id of ['scene.other', 'scene.no_area', 'scene.hidden', 'scene.off', 'scene.gone', 'scene.never', 'light.x', '__proto__', '', null, ['scene.dinner']]) expect(no(id)).toBeString();
    // an area of its own wins over its device's
    expect(no('scene.dinner', house, { ...HASS, entities: { 'scene.dinner': { area_id: 'garage', device_id: 'd1' } } })).toBeString();
  });
  test('no house, or the example: nothing', () => {
    for (const t of [null, {}, { ...TWIN, example: true }, { rooms: 'x' }]) expect(no('scene.dinner', live.houseOfTwin(t))).toBeString();
  });
});

/** A page: time goes by hand, and every message is kept. */
function page(o: { state?: string; services?: any; storage?: Map<string, string>; answer?: (m: any) => any; twin?: any; platform?: string } = {}) {
  const sent: any[] = [], heard: [string, any][] = [], timers = new Map<number, { f: () => void; at: number }>();
  let t = Date.parse('2026-12-30T10:00:00Z'), n = 0;
  const hass: HostHass = {
    states: { 'lawn_mower.example': { state: o.state ?? 'mowing' }, 'sensor.price': { state: '1.2' } },
    entities: { 'sensor.price': { platform: o.platform ?? 'nordpool' } },
    services: o.services ?? { mammotion: { get_geojson: {}, get_mow_path_geojson: {}, get_mow_progress_geojson: {}, start_mow: {} }, nordpool: { get_prices_for_date: {} }, tibber: { get_prices: {} } },
    callWS: async (m) => { sent.push(m); if (o.answer) return o.answer(m); return m.type === 'config/entity_registry/get' ? { platform: o.platform ?? 'nordpool', config_entry_id: 'abcdefgh1234' } : { response: { ok: m.service } }; },
  };
  const reads = createHostReads({
    hass: () => hass, house: () => live.houseOfTwin(o.twin ?? TWIN), heard: (k, r) => heard.push([k, r.response]), now: () => t,
    storage: o.storage ? { getItem: (k) => o.storage!.get(k) ?? null, setItem: (k, v) => { o.storage!.set(k, v); } } : null,
    later: (f, ms) => { timers.set(++n, { f, at: t + ms }); return n; }, cancel: (i) => timers.delete(i),
  });
  const go = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      const next = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]); t = Math.max(t, next[1].at); next[1].f();
      for (let i = 0; i < 12; i++) await Promise.resolve();
    }
    t = end;
  };
  return { reads, hass, sent, heard, go, timers, services: () => sent.filter((m) => m.type === 'call_service').map((m) => m.service) };
}

describe('the services that only answer, from a page', () => {
  test('a working robot is asked, with return_response and nothing else', async () => {
    const p = page();
    p.reads.want({ robots: true });
    await p.go(10);
    expect(p.services().sort()).toEqual(['get_geojson', 'get_mow_path_geojson', 'get_mow_progress_geojson']);
    expect(p.sent[0]).toEqual({ type: 'call_service', domain: 'mammotion', service: expect.any(String), service_data: { entity_id: 'lawn_mower.example' }, return_response: true });
    expect(p.heard.length).toBe(3);
    p.reads.want(null);
    await p.go(3_600_000);
    expect([p.services().length, p.timers.size]).toEqual([3, 0]);
  });
  test('a docked robot once in 12 hours, also over page loads, and its map comes back', async () => {
    const storage = new Map<string, string>(), key = 'mammotion.get_geojson@lawn_mower.example', a = page({ state: 'docked', storage });
    a.reads.want({ robots: true });
    await a.go(3_600_000);
    expect(a.services()).toEqual(['get_geojson']);
    const b = page({ state: 'docked', storage });                                // the dashboard is loaded again
    b.reads.want({ robots: true });
    await b.go(3_600_000);
    expect([b.services(), b.heard]).toEqual([[], [[key, { ok: 'get_geojson' }]]]);
    await b.go(12 * 3_600_000);
    b.reads.want(null); b.reads.want({ robots: true });
    await b.go(10);
    expect(b.services()).toEqual(['get_geojson']);
  });
  test('a dry run wakes no robot; a home without robots asks nothing and has no timer', async () => {
    const quiet = page();
    quiet.reads.want({ robots: true, quiet: true });
    await quiet.go(10);
    expect(quiet.services()).toEqual(['get_mow_path_geojson']);
    const none = page({ twin: { rooms: TWIN.rooms } });
    none.reads.want({ robots: true });
    await none.go(3_600_000);
    expect([none.sent.length, none.timers.size]).toEqual([0, 0]);
  });
  test('a service Home Assistant does not have, and one the user has no right to, are left out', async () => {
    const old = page({ services: {} });
    old.reads.want({ robots: true, price: 'sensor.price' });
    await old.go(3_600_000);
    expect(old.sent).toEqual([]);
    const plain = page({ answer: () => { throw Object.assign(new Error('Unauthorized'), { code: 'unauthorized' }); } });
    plain.reads.want({ robots: true });
    await plain.go(6 * 3_600_000);
    expect(plain.services().sort()).toEqual(['get_geojson', 'get_mow_path_geojson', 'get_mow_progress_geojson']);
    expect([plain.heard, plain.timers.size]).toEqual([[], 0]);
  });
  test('prices: only the integration the sensor is from, by the registry\'s settings entry', async () => {
    const p = page();
    p.reads.want({ robots: false, price: 'sensor.price', timeZone: 'Europe/Stockholm' });
    await p.go(10);
    expect(p.sent).toEqual([{ type: 'config/entity_registry/get', entity_id: 'sensor.price' },
      { type: 'call_service', domain: 'nordpool', service: 'get_prices_for_date', service_data: { config_entry: 'abcdefgh1234', date: '2026-12-30' }, return_response: true }]);
    const other = page({ platform: 'template' });
    other.reads.want({ robots: false, price: 'sensor.price' });
    await other.go(3_600_000);
    expect(other.sent).toEqual([]);
  });
});

test('the browser\'s memory: too long or no storage keeps the time, or nothing', () => {
  const m = new Map<string, string>(), s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }, b = browserMemory(s);
  b.set('k', { asked: 5, last: { key: 'k', at: 'x', response: 'y'.repeat(400_000) } });
  expect(b.get('k')).toEqual({ asked: 5 });
  m.set(KEPT + 'bad', '{');
  expect([b.get('bad'), b.get('none'), browserMemory(null).get('k')]).toEqual([null, null, null]);
});

test('the built module stands alone: no import, no three.js, and what the card and the panel use is in it', async () => {
  const out = await Bun.build({ entrypoints: [join(import.meta.dir, '../src/ha/host-live.ts')], format: 'esm', target: 'browser' });
  const text = await out.outputs[0]!.text();
  expect(text).not.toMatch(/^import |\bimport\(|WebGLRenderer/m);
  expect(text.length).toBeLessThan(120_000);
  for (const n of ['createStateWatch', 'serviceAllowed', 'sceneRefusal', 'hassScenes', 'houseOfTwin', 'lightOffers', 'checkedData', 'lightRefusal', 'mayFlash', 'shownEnergy', 'createHostReads', 'createPanelReads', 'placesFrom', 'ACTING_MESSAGES', 'CONTROL_SERVICES']) expect(live).toHaveProperty(n);
  expect(live.liveApi).toBe(1);
});
