// The power flow's numbers (#960): what the viewer is told, the list, the simulated day, the twin.
import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { energySources, sourcesFromPrefs, sourcesInHouse, type EnergyState } from '../src/core/energy-model.ts';
import { energyPicture, withHouseConsumers } from '../src/core/energy-picture.ts';
import { rowsOf } from '../src/viewer/energy-flow.ts';
import { SimulatedStates } from '../src/app/render-sim.ts';
import { simEnergy, simEnergyAt } from '../src/app/sim-energy.ts';
import { EnergyFeed, showsEnergy, type EnergyShow } from '../src/app/render-energy.ts';
import { readKey } from '../src/core/response-services.ts';
import { FakeStateSource } from '../src/viewer/fakes.ts';
import { FULL, GRID_ONLY } from './fixtures/energy/prefs.ts';
import { villa } from './fixtures/energy/villa.ts';

const NOW = Date.parse('2026-06-20T10:00:00Z');
const st = (v: string | number, unit = 'W'): EnergyState => ({ state: String(v), attributes: { unit_of_measurement: unit }, last_updated: new Date(NOW - 1000).toISOString() });
const RAW = parse(villa), SOURCES = withHouseConsumers(energySources(null, RAW), RAW);
const NOON = { 'sensor.meter_power': st(-1200), 'sensor.south_power': st(3.4, 'kW'), 'sensor.north_power': st(600), 'sensor.battery_power': st(900), 'sensor.battery_level': st(64, '%'), 'sensor.oven_power': st(1100), 'sensor.washer_power': st(300) };
const NIGHT = { ...NOON, 'sensor.meter_power': st(200), 'sensor.south_power': st(0), 'sensor.north_power': st(0), 'sensor.battery_power': st(-1500) };
const pic = (s: Record<string, EnergyState>, sources = SOURCES) => energyPicture(sources, s, { now: NOW });
const list = (s: Record<string, EnergyState>) => rowsOf(pic(s)).map((r) => `${r.label}: ${r.value}`);

describe('the list says it in words and adds up', () => {
  test('noon: made, sold, into the battery, used', () => {
    expect(list(NOON)).toEqual(['Made by the solar panels: 4 kW', 'South roof: 3.4 kW', 'North roof: 600 W', 'Sold to the grid: 1.2 kW', 'Into the battery: 900 W · 64 %', 'Used in the home: 1.9 kW', 'Oven: 1.1 kW', 'Washer: 300 W', 'Not measured on its own: 500 W']);
    const p = pic(NOON);
    expect(p.made!.w! - p.grid!.w!).toBeCloseTo(4000 + 1200);
    expect(p.made!.w! + p.grid!.w!).toBe(p.used.w! + p.stored!.w!);
  });
  test('night: from the battery, bought', () => {
    expect(list(NIGHT).slice(0, 5)).toEqual(['Made by the solar panels: 0 W', 'South roof: 0 W', 'North roof: 0 W', 'Bought from the grid: 200 W', 'From the battery: 1.5 kW · 64 %']);
    expect(pic(NIGHT).used.w).toBe(1700);
  });
  test('an unknown value is "?", and so are its sums; an old one has a clock', () => {
    expect(list({ ...NOON, 'sensor.south_power': st('unavailable') })).toEqual(['Made by the solar panels: ?', 'South roof: ?', 'North roof: 600 W', 'Sold to the grid: 1.2 kW', 'Into the battery: 900 W · 64 %', 'Used in the home: ?', 'Oven: 1.1 kW', 'Washer: 300 W', 'Not measured on its own: ?']);
    expect(list({ ...NOON, 'sensor.oven_power': st('unknown') }).slice(-3)).toEqual(['Washer: 300 W', 'Oven: ?', 'Not measured on its own: at most 1.6 kW']);
    expect(list({ ...NOON, 'sensor.battery_level': st('unknown') })).toContain('Into the battery: 900 W · ? %');
    expect(list({ ...NOON, 'sensor.meter_power': st('') })).toContain('The grid: ?');
    expect(rowsOf(energyPicture(SOURCES, NOON, { now: NOW, live: false }))[0]!.value).toBe('◷ 4 kW');
  });
  test('sensors that contradict each other: a little is 0, much is not known', () => {
    expect(pic({ ...NOON, 'sensor.washer_power': st(830) }).other.w).toBe(0);
    expect(pic({ ...NOON, 'sensor.washer_power': st(2000) }).other.w).toBeNull();
    const p = pic({ ...NOON, 'sensor.meter_power': st(-6000) });
    expect([p.used.w, p.other.w]).toEqual([null, null]);
  });
  test('the settings\' consumers go before the house\'s own; one inside another is not listed', () => {
    const p = energyPicture(withHouseConsumers(energySources(FULL, {}), RAW), { 'sensor.kitchen_power': st(500), 'sensor.pump_power': st(100) }, { now: NOW });
    expect(p.consumers.map((c) => c.id)).toEqual(['sensor.kitchen_energy', 'sensor.pump_energy']);
    expect(withHouseConsumers(energySources(GRID_ONLY, {}), RAW).consumers.map((c) => c.name)).toEqual(['Oven', 'Washer']);
  });
  test('settings already read give the same, and are left as they are', () => {
    const read = sourcesFromPrefs(FULL), before = JSON.stringify(read);
    expect(sourcesInHouse(read, RAW)).toEqual(energySources(FULL, RAW));
    expect(JSON.stringify(read)).toBe(before);
  });
});

test('the simulated day adds up at every hour and follows the sun', () => {
  const sim = new SimulatedStates({ floors: {}, devices: [], rooms: [], lamps: [] } as any, { latitude: 59.3, longitude: 18.1, timeZone: 'Europe/Stockholm' });
  sim.update({ date: '2026-06-20' });
  for (let h = 0; h < 24; h++) {
    sim.update({ minutes: h * 60 });
    const s = simEnergy(sim, RAW)!, p = energyPicture(s, sim.snapshot() as any, { now: sim.now().getTime() });
    expect(p.made!.w! + p.grid!.w!).toBeCloseTo(p.used.w! + p.stored!.w!, 3);
    expect(p.other.w).toBeGreaterThan(0);
    if (h === 12) { expect(p.grid!.w).toBeLessThan(-200); expect(p.stored!.w).toBeGreaterThan(200); }
    if (h === 0) expect([p.made!.w, p.stored!.w]).toEqual([0, 0]);
    if (h === 22) expect(p.stored!.w).toBeLessThan(-100);
  }
  expect(simEnergyAt({ hour: 12, sun: 50, clear: 0, solar: true, battery: true, consumers: 2 }).solar).toBeLessThan(1200);
  expect(simEnergy(sim, { floors: [] })).toBeNull();
});

test('the twin carries the house\'s energy settings with the roof as the model names it, and only then', async () => {
  const one = async (text: string) => build(loadHouse(text).house, { readFile: () => { throw new Error('no files'); } } as any);
  const b = await one(villa), names = (b.twin.energy as any).solar.map((s: any) => s.roof);
  expect(names).toEqual(['roof.roofs[0].solar[0]', 'roof.roofs[0].solar[1]']);
  const nodes: any[] = [], walk = (l: any[]) => l.forEach((n) => { nodes.push(n); walk(n.children ?? []); });
  walk(b.nodes);
  for (const n of names) expect(nodes.some((x) => x.extras?.part === 'solar' && x.extras.src === n)).toBe(true);
  expect(energySources(null, b.twin).solar[0]!.roof).toBe(names[0]);         // as the card reads it
  expect((await one(villa.replace(/energy:\n[\s\S]*?floors:/, 'floors:'))).twin).not.toHaveProperty('energy');
});

describe('the feed', () => {
  const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));
  function rig(raw: any, o: { settings?: any; kind?: EnergyShow['kind']; house?: string | null } = {}) {
    const given: any[] = [], states = new FakeStateSource(Object.entries(NOON).map(([entity_id, s]) => ({ entity_id, last_changed: s.last_updated!, ...s })) as any, { status: 'live' });
    let on = true, asked = 0;
    const scopes: any[] = [], own: any = { connection: 'connecting', reason: null, status: 'live', snapshot: () => ({}), subscribe: (f: any) => { own.changed = f; return () => {}; }, onData: (f: any) => { own.data = f; return () => {}; }, setScope: (...a: any[]) => scopes.push(a), close: () => scopes.push('closed') };
    const viewer: any = { setEnergy: (p: any) => given.push(p) };
    const show = { raw, viewer, states, kind: o.kind ?? 'live', house: o.house === undefined ? 'villa' : o.house, now: NOW, timeZone: 'Europe/Stockholm' };
    const feed = new EnergyFeed(() => show, () => on, () => {}, { live: () => own, settings: async () => { asked++; return o.settings ?? null; } });
    return { feed, given, states, scopes, own, show, off: () => { on = false; feed.update(); }, get asked() { return asked; } };
  }
  test('a house without energy settings, here or there, keeps the plain power flow', async () => {
    const { energy: _, ...plain } = RAW, r = rig(plain);
    r.feed.update(); await tick();
    expect(r.given).toEqual([null]);
    expect(r.scopes).toEqual([]);
    expect([showsEnergy(plain), showsEnergy({ floors: [] })]).toEqual([true, false]);
    r.off();
  });
  test('off: it asks for nothing; on: the settings once, its own stream only for what the house does not follow', async () => {
    const r = rig({ floors: [] }, { settings: sourcesFromPrefs(FULL) });
    r.off(); await tick();
    expect([r.asked, r.scopes.length, r.given.length]).toEqual([0, 0, 0]);
    const s = rig({ floors: [] }, { settings: sourcesFromPrefs(FULL) });
    s.feed.update(); s.feed.update(); await tick();
    expect(s.asked).toBe(1);
    expect(s.scopes.at(-1)).toEqual(['villa', ['sensor.kitchen_power', 'sensor.oven_power', 'sensor.price', 'sensor.pump_power', 'sensor.west_power'].filter((x) => x !== 'sensor.oven_power'), []]);
    expect(s.given.at(-1).grid.w).toBe(-1200);
    s.off();
    expect(s.scopes.at(-1)).toBe('closed');
  });
  test('the price of the house\'s own sensor is asked for by the day; without a house name nothing is', async () => {
    const r = rig(RAW);
    r.feed.update(); await tick();
    expect(r.scopes.at(-1)[2].map((x: any) => `${x.service}@${x.entity}@${x.day}`)).toEqual(['nordpool.get_prices_for_date@sensor.price@2026-06-20', 'tibber.get_prices@sensor.price@2026-06-20']);
    r.off();
    const p = rig(RAW, { house: null });
    p.feed.update(); await tick();
    expect([p.asked, p.scopes.length]).toEqual([0, 0]);
    expect(p.given.at(-1).made.w).toBe(4000);
    p.off();
  });
  test('inside Home Assistant: nothing before the settings are read, then their price sensor too; no stream to be had is no error', async () => {
    for (const none of [false, true]) {
      const r = rig({ floors: [] }), feed = new EnergyFeed(() => r.show, () => true, () => {}, { homePrice: true, live: () => (none ? null : r.own), settings: async () => { await tick(20); return sourcesFromPrefs(FULL); } });
      feed.update();
      expect(r.scopes).toEqual([]);
      await tick(80);
      if (none) expect(r.scopes).toEqual([]);
      else expect(r.scopes.at(-1)[2].map((x: any) => x.entity)).toEqual(['sensor.price', 'sensor.price']);
      expect(r.given.at(-1).grid.w).toBe(-1200);
      feed.stop();
    }
  });
  test('an answer gives the hours ahead; none, or a refusal, leaves the price now', async () => {
    const r = rig(RAW), price = () => r.given.at(-1).price;
    r.states.set('sensor.price', '1.3', { unit_of_measurement: 'SEK/kWh' }, new Date(NOW).toISOString());
    r.feed.update(); await tick();
    expect(price()).toEqual({ now: 1.3, unit: 'SEK/kWh', timeZone: 'Europe/Stockholm' });
    const read = r.scopes.at(-1)[2][0], from = Date.parse('2026-06-20T00:00:00+02:00');
    r.own.data({ key: readKey(read), error: 'no answer' }); await tick();
    expect(price().cells).toBeUndefined();
    r.own.data({ key: readKey(read), response: { SE3: Array.from({ length: 24 }, (_, i) => ({ start: new Date(from + i * 3_600_000).toISOString(), end: new Date(from + (i + 1) * 3_600_000).toISOString(), price: i === 12 ? 1300 : 300 + i })) } });
    await tick();
    expect(price()).toMatchObject({ now: 1.3, level: 'dear' });
    expect(price().cells).toHaveLength(12);
    r.states.set('sensor.price', 'unavailable'); await tick();
    expect(price().now).toBeNull();
    // the saved house does not name the price: the sensors go on without it
    r.own.connection = 'disconnected'; r.own.reason = 'invalid'; r.own.changed(); await tick();
    expect(r.scopes.at(-1)).toBe('closed');
    r.off();
  });
  test('a burst of states is one picture, and the same picture is not given twice', async () => {
    const r = rig(RAW, { house: null });
    r.feed.update();
    for (let i = 0; i < 20; i++) r.states.set('sensor.oven_power', 1100 + i, { unit_of_measurement: 'W' }, new Date(NOW).toISOString());
    await tick();
    expect(r.given.length).toBe(2);
    r.states.set('light.hall', 'on');
    await tick();
    expect(r.given.length).toBe(2);
    r.off();
  });
});
