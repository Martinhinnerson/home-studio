// The home's energy things (#959): which entities are what, the signs, the sums, and that a missing value stays unknown.
import { describe, expect, test } from 'bun:test';
import { energyEntities, energyNow, energySettingsOf, energySources, sourcesFromPrefs, type EnergyState } from '../src/core/energy-model.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { stageCommands } from '../src/app/commands.ts';
import { FULL, GRID_ONLY, OLD } from './fixtures/energy/prefs.ts';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const st = (state: string | number, unit = 'W', ageMin = 1): EnergyState => ({ state: String(state), attributes: { unit_of_measurement: unit }, last_updated: new Date(NOW - ageMin * 60_000).toISOString() });
/** A sunny noon: 1 kW goes out, 3 + 0.5 kW are made, 0.7 kW goes into the battery (Home Assistant says -700), 1.8 kW are used. */
const NOON = {
  'sensor.meter_power': st(-1000), 'sensor.south_power': st(3, 'kW'), 'sensor.west_power': st(500), 'sensor.battery_power': st(-700), 'sensor.battery_level': st(64, '%'),
  'sensor.kitchen_power': st(1200), 'sensor.oven_power': st(900), 'sensor.pump_power': st(400), 'sensor.price': st(1.25, 'SEK/kWh', 50),
};
const now = (prefs: unknown, states: Record<string, EnergyState>, raw?: unknown, o = {}) => energyNow(energySources(prefs, raw), states, { now: NOW, ...o });
const without = (id: string) => Object.fromEntries(Object.entries(NOON).filter(([k]) => k !== id));

describe('signs and sums', () => {
  test('the grid alone', () => {
    const n = now(GRID_ONLY, { 'sensor.meter_power': st(2.4, 'kW'), 'sensor.price': st(1.25, 'SEK/kWh', 50) });
    expect(n.grid).toMatchObject({ w: 2400, price: { value: 1.25, unit: 'SEK/kWh' }, freshness: { state: 'ok' } });
    expect([n.solar, n.battery, n.consumers]).toEqual([[], [], []]);
    expect(n.home.w).toBe(2400);
    expect(n.unaccounted).toMatchObject({ w: 2400, missing: [] });
  });

  test('out is minus, made is plus, charging is plus; a consumer inside another counts once', () => {
    const n = now(FULL, NOON);
    expect(n.grid!.w).toBe(-1000);
    expect(n.solar.map((s) => [s.name, s.w])).toEqual([['South roof', 3000], ['sensor.west_energy', 500]]);
    expect(n.battery[0]).toMatchObject({ w: 700, soc: 64 });
    expect(n.home.w).toBe(1800);
    expect(n.unaccounted).toMatchObject({ w: 200, atMost: 200, missing: [] });
    // in the evening the battery gives and the grid helps
    const e = now(FULL, { ...NOON, 'sensor.meter_power': st(300), 'sensor.south_power': st(0, 'kW', 300), 'sensor.west_power': st(0, 'W', 300), 'sensor.battery_power': st(1.5, 'kW') });
    expect(e.battery[0]!.w).toBe(-1500);
    expect(e.home).toMatchObject({ w: 1800, freshness: { state: 'ok' } });
  });

  test('the newest and the older keys of the same answer say the same', () => {
    const { sources: _, devices: __, ...older } = FULL;
    expect(sourcesFromPrefs(older)).toEqual(sourcesFromPrefs(FULL));
  });

  test('an inverted sensor is turned once: not again when Home Assistant already gives the turned one', () => {
    const one = (type: string, rate_config: object, stat_rate?: string) => ({ sources: [{ resource: 'electricity', type, stat_energy_from: 'sensor.e', rate_config, ...(stat_rate ? { stat_rate } : {}) }] });
    const own = { stat_rate_inverted: 'sensor.raw' }, raw = { 'sensor.raw': st(800) }, both = { ...raw, 'sensor.raw_inverted': st(-800) };
    expect(now(one('meter', own), raw).grid!.w).toBe(-800);
    expect(now(one('meter', own, 'sensor.raw_inverted'), both).grid!.w).toBe(-800);
    expect(now(one('meter', own, 'sensor.raw_inverted'), raw).grid!.w).toBe(-800);      // their sensor is gone: read the raw one
    expect(now(one('storage', own), raw).battery[0]!.w).toBe(800);
    expect(now(one('storage', own, 'sensor.raw_inverted'), both).battery[0]!.w).toBe(800);
    const pair = { stat_rate_from: 'sensor.from', stat_rate_to: 'sensor.to' }, states = { 'sensor.from': st(0, 'W', 600), 'sensor.to': st(500) };
    expect(now(one('meter', pair), states).grid).toMatchObject({ w: -500, freshness: { state: 'ok' } });
    expect(now(one('storage', pair), states).battery[0]!.w).toBe(500);
    expect(now(one('meter', pair), { 'sensor.from': st(0) }).grid!.w).toBeNull();
    const flows = { stat_rate_from_solar: 'sensor.sun_in', stat_rate_to_home: 'sensor.home_out' };
    expect(now(one('storage', flows), { 'sensor.sun_in': st(900), 'sensor.home_out': st(200) }).battery[0]!.w).toBe(700);
    expect(now(one('storage', flows), { 'sensor.sun_in': st(900) }).battery[0]!.w).toBeNull();
  });
});

describe('what is missing is unknown, never 0', () => {
  test('energy alone gives no power', () => {
    const n = now(OLD, { 'sensor.meter_in': st(1234, 'kWh'), 'sensor.south_energy': st(9, 'kWh'), 'sensor.pump_energy': st(3, 'kWh') });
    expect([n.grid!.w, n.solar[0]!.w, n.battery[0]!.w, n.consumers[0]!.w, n.home.w, n.unaccounted.w]).toEqual([null, null, null, null, null, null]);
    expect(n.battery[0]).not.toHaveProperty('soc');
    expect(n.grid!.price).toEqual({ value: 1.5, unit: null, freshness: { state: 'ok', at: null } });
  });
  test('a sensor without a value makes its sums unknown', () => {
    for (const bad of ['unavailable', 'unknown', '', ' ', 'None', 'NaN', 'Infinity', '0x10']) expect(now(FULL, { ...NOON, 'sensor.south_power': st(bad) }).solar[0]).toMatchObject({ w: null, freshness: { state: 'unknown' } });
    for (const id of ['sensor.meter_power', 'sensor.west_power', 'sensor.battery_power']) {
      const n = now(FULL, without(id));
      expect([n.home.w, n.unaccounted.w, n.unaccounted.atMost]).toEqual([null, null, null]);
      expect(n.unaccounted.missing.length).toBe(1);
    }
    const n = now(FULL, without('sensor.pump_power'));
    expect(n.home.w).toBe(1800);
    expect(n.unaccounted).toMatchObject({ w: null, atMost: 600, missing: ['sensor.pump_energy'] });
    expect(now(FULL, without('sensor.battery_level')).battery[0]).toMatchObject({ soc: null, w: 700 });
    expect(now(FULL, without('sensor.price')).grid!.price).toMatchObject({ value: null, freshness: { state: 'unknown' } });
    expect(now(FULL, { ...NOON, 'sensor.meter_power': st(5, 'kWh') }).grid!.w).toBeNull();       // energy where power should be
    expect(now(null, {})).toMatchObject({ grid: null, home: { w: null }, unaccounted: { w: null } });
  });
  test('old values are kept and said to be old; panels at 0 all night are not', () => {
    expect(now(FULL, { ...NOON, 'sensor.pump_power': st(400, 'W', 40) }).consumers[2]).toMatchObject({ w: 400, freshness: { state: 'stale' } });
    expect(now(FULL, { ...NOON, 'sensor.south_power': st(0, 'W', 600) }).solar[0]!.freshness.state).toBe('ok');
    expect(now(FULL, NOON, undefined, { live: false }).home).toMatchObject({ w: 1800, freshness: { state: 'stale' } });
  });
  test('odd settings are left out, not guessed at', () => {
    for (const p of [undefined, 7, [], {}, { energy_sources: 'x' }, { sources: [null, 3, { resource: 'electricity' }, { resource: 'electricity', type: 'production' }] }]) expect(sourcesFromPrefs(p)).toEqual({ grid: [], solar: [], battery: [], consumers: [] });
  });
});

describe('the house file', () => {
  const FILE = { energy: { grid: { power: 'sensor.net', export: 'sensor.sold' }, battery: [{ power: 'sensor.battery_power', inverted: true, device: 'cell' }] } };
  test('says it first; the settings fill what it leaves out', () => {
    const n = now(FULL, { ...NOON, 'sensor.net': st(100), 'sensor.sold': st(1100) }, FILE);
    expect(n.grid).toMatchObject({ w: -1000, price: { value: 1.25 } });
    expect(n.battery).toHaveLength(1);
    expect(n.battery[0]).toMatchObject({ w: 700, soc: 64, device: 'cell' });
    expect(n.solar.map((s) => s.w)).toEqual([3000, 500]);
    expect(energySources(FULL, { energy: { grid: { price: 'sensor.other_price' } } }).grid[0]).toMatchObject({ price: 'sensor.other_price', id: 'sensor.meter_in', energy: ['sensor.meter_in', 'sensor.meter_out'] });
  });
  test('without settings: panels on a roof with an entity, and the fuse box', () => {
    const raw = { grid: { sensor: 'sensor.main' }, floors: [], site: { roofs: [{ name: 'Main', solar: [{ side: 's' }, { side: 's', entity: 'sensor.south_power' }] }] } };
    const n = now(null, { 'sensor.main': st(500), 'sensor.south_power': st(200) }, raw);
    expect([n.grid!.w, n.home.w]).toEqual([500, 700]);
    expect(n.solar).toMatchObject([{ w: 200, roof: 'site.roofs[0].solar[1]' }]);
    expect(energySources(FULL, raw).solar[0]!.roof).toBe('site.roofs[0].solar[1]');       // the same panels, found by their entity
  });
  test('which entities a page follows', () => {
    expect(energyEntities(energySources(FULL, FILE))).toEqual(['sensor.battery_level', 'sensor.battery_power', 'sensor.kitchen_power', 'sensor.net', 'sensor.oven_power', 'sensor.price', 'sensor.pump_power', 'sensor.sold', 'sensor.south_power', 'sensor.west_power']);
  });
  test('what is wrong is said, and a house without it is as before', () => {
    const problem = (v: unknown) => { let m = ''; try { energySettingsOf(v, (x) => { m = x; throw new Error(x); }); } catch { /* said */ } return m; };
    for (const v of [7, [], { gird: {} }, { grid: 'sensor.x' }, { grid: { power: 'x' } }, { grid: { power: ['sensor.x'] } }, { grid: { export: 'sensor.x' } }, { solar: {} }, { solar: [{}] }, { solar: [{ entity: 'sensor.x', roof: 'Roof' }] }, { battery: [{ name: 'x' }] }, { battery: [{ soc: 'sensor.x', inverted: 'yes' }] }]) expect(problem(v)).not.toBe('');
    const base = { house: 'x', floors: [{ id: 'g' }] };
    expect(normalize(base)).not.toHaveProperty('energy');
    expect(normalize({ ...base, ...FILE }).energy).toEqual(FILE.energy as any);
    expect(() => normalize({ ...base, energy: { solar: [{}] } })).toThrow('energy.solar[0]');
  });
});

describe('energy.set', () => {
  const TEXT = 'house: x\nenergy:\n  grid:\n    power: sensor.a   # the meter in the hall\n    price: sensor.p\nfloors:\n  - {id: g, z: 0, walls: [{from: [0, 0], to: [4, 0]}], rooms: [{key: a, name: A, rects: [[0, 0, 4, 4]]}]}\n';
  const run = (text: string, c: object) => stageCommands(text, [c] as any).document.toString();
  test('grid keys merge and keep their comments, lists are whole, null removes', () => {
    const s = run(TEXT, { op: 'energy.set', grid: { export: 'sensor.b', price: null }, battery: [{ soc: 'sensor.c' }] });
    expect(s).toContain('sensor.a   # the meter in the hall');
    expect(HouseDocument.parse(s).raw().energy).toEqual({ grid: { power: 'sensor.a', export: 'sensor.b' }, battery: [{ soc: 'sensor.c' }] });
    expect(HouseDocument.parse(run(TEXT, { op: 'energy.set', grid: null })).raw()).not.toHaveProperty('energy');
    expect(HouseDocument.parse(run('house: x\nfloors:\n  - {id: g, z: 0, walls: [{from: [0, 0], to: [4, 0]}], rooms: [{key: a, name: A, rects: [[0, 0, 4, 4]]}]}\n', { op: 'energy.set', solar: [{ entity: 'sensor.s' }] })).raw().energy).toEqual({ solar: [{ entity: 'sensor.s' }] });
  });
  test('refused: an unknown key, no entity, panels that are not there', () => {
    for (const c of [{}, { wind: [] }, { grid: { power: 'x' } }, { solar: [{ entity: 'sensor.s', roof: 'Main.solar[3]' }] }]) expect(() => run(TEXT, { op: 'energy.set', ...c })).toThrow();
  });
});
