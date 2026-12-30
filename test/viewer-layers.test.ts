// Twin layers (#242): the layer data mapping in src/viewer/layers.ts. Values are only a sensor's own reading in its
// own room, with unit and time; rooms without a sensor get nothing; unavailable, unknown and stale are kept apart.
import { describe, expect, test } from 'bun:test';
import { age, availabilityMarks, DEFAULT_LAYERS, groupByIncident, problemMarks, freshness, lampReading, layerList, oneTint, PLANNED_LAYERS, roomTemperatures,
  STALE_AFTER_MS, TWIN_LAYERS, updatedAt } from '../src/viewer/layers.ts';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60e3).toISOString();
const st = (state: string, attributes: Record<string, unknown> = {}, min = 5) => ({ state, attributes, last_changed: ago(min + 1), last_updated: ago(min) });

describe('layer ids', () => {
  test('known ids only, once each, in menu order', () => {
    expect(layerList(['availability', 'lighting', 'bogus', 'lighting'])).toEqual(['lighting', 'availability']);
    expect(layerList('temperature')).toEqual([]);
    expect(layerList(undefined)).toEqual([]);
    expect(TWIN_LAYERS).toEqual(['lighting', 'temperature', 'availability', 'problems', 'energy', 'robots', 'network', 'people', 'air_quality', 'security', 'water', 'occupancy']);
    expect(DEFAULT_LAYERS).toEqual(['lighting', 'robots', 'people']);
  });
  test('the planned layers are tracked, none switchable yet', () => {
    expect([...PLANNED_LAYERS]).toEqual(['maintenance']);
    expect(layerList([...PLANNED_LAYERS])).toEqual([]);
  });
});

describe('one layer colours the floors at a time', () => {
  test('the newest asked for stays; asked for together, the last in the menu; the others are left alone', () => {
    expect(oneTint(['lighting', 'temperature', 'availability', 'air_quality'], ['lighting', 'temperature', 'availability'])).toEqual(['lighting', 'availability', 'air_quality']);
    expect(oneTint(['temperature', 'air_quality'], ['air_quality'])).toEqual(['temperature']);
    expect(oneTint(['temperature', 'energy'], ['energy'])).toEqual(['temperature']);
    expect(oneTint(['temperature', 'energy'])).toEqual(['energy']);
    expect(oneTint(['lighting', 'problems'])).toEqual(['lighting', 'problems']);
  });
});

describe('freshness and time', () => {
  test('missing, empty and unknown are unknown; unavailable is its own', () => {
    expect(freshness(undefined)).toBe('unknown');
    expect(freshness(st(''))).toBe('unknown');
    expect(freshness(st('unknown'))).toBe('unknown');
    expect(freshness(st('unavailable'))).toBe('unavailable');
    expect(freshness(st('21.5'), { now: NOW })).toBe('ok');
  });
  test('stale: the connection, or not heard of for too long', () => {
    expect(freshness(st('21.5'), { connectionStale: true })).toBe('stale');
    expect(freshness(st('21.5', {}, 7 * 60), { now: NOW })).toBe('stale');            // older than the 6 h default
    expect(freshness(st('21.5', {}, 7 * 60), { now: NOW, staleAfterMs: 0 })).toBe('ok');
    expect(freshness(st('21.5', {}, 20), { now: NOW, staleAfterMs: 10 * 60e3 })).toBe('stale');
    expect(STALE_AFTER_MS).toBe(6 * 3600e3);
    // unavailable wins over a stale connection: it is what HA said
    expect(freshness(st('unavailable'), { connectionStale: true })).toBe('unavailable');
  });
  test('updated: last_reported, else last_updated, else last_changed', () => {
    expect(updatedAt({ state: '1', last_changed: ago(9) })).toBe(ago(9));
    expect(updatedAt({ state: '1', last_changed: ago(9), last_updated: ago(4) })).toBe(ago(4));
    expect(updatedAt({ state: '1', last_updated: ago(4), last_reported: ago(1) })).toBe(ago(1));
    expect(updatedAt({ state: '1', last_updated: 'not a time' })).toBeNull();
    expect(updatedAt(null)).toBeNull();
  });
  test('age in its largest unit', () => {
    expect(age(ago(0.5), NOW)).toEqual({ n: 30, unit: 's' });
    expect(age(ago(5), NOW)).toEqual({ n: 5, unit: 'min' });
    expect(age(ago(150), NOW)).toEqual({ n: 2, unit: 'h' });
    expect(age(ago(3 * 1440 + 5), NOW)).toEqual({ n: 3, unit: 'd' });
    expect(age(null, NOW)).toBeNull();
    expect(age(ago(-5), NOW)).toBeNull();                                               // a clock ahead: no age at all
  });
});

describe('temperature', () => {
  const rooms = [
    { key: 'living', floor: 'ground', label: 'Living room', temperature: 'sensor.living_t' },
    { key: 'hall', floor: 'ground', label: 'Hall' },                                      // no sensor, no area
    { key: 'bed', floor: 'upper', name: 'Bedroom', area: 'bedroom' },                     // its area's sensor
    { key: 'bath', floor: 'upper', label: 'Bath', temperature: 'sensor.bath_t' },
    { key: 'office', floor: 'upper', label: 'Office', temperature: 'sensor.office_t' },
    { key: 'attic', floor: 'upper', label: 'Attic', temperature: 'sensor.attic_t' },
    { key: 'shed', floor: 'ground', label: 'Shed', area: 'shed' },                        // an area without a sensor
  ];
  const states = {
    'sensor.living_t': st('21.46', { unit_of_measurement: '°C' }, 3),
    'sensor.bed_area_t': st('18', { unit_of_measurement: '°C' }, 400),                   // stale by age
    'sensor.bath_t': st('unavailable', { unit_of_measurement: '°C' }, 40),
    'sensor.office_t': st('n/a', { unit_of_measurement: '°F' }),                          // not a number: unknown
    // sensor.attic_t is missing altogether
  };
  const areas = { bedroom: { temperature_entity_id: 'sensor.bed_area_t' }, shed: { temperature_entity_id: null } };
  const r = roomTemperatures(rooms, states, areas, { now: NOW });
  const by = Object.fromEntries(r.map((x) => [x.room, x]));

  test('rooms without a sensor get nothing, never a value from their neighbours', () => {
    expect(r.map((x) => x.room)).toEqual(['living', 'bed', 'bath', 'office', 'attic']);
    expect(by.hall).toBeUndefined();
    expect(by.shed).toBeUndefined();
  });
  test('a reading carries its unit and time', () => {
    expect(by.living).toEqual({ room: 'living', floor: 'ground', label: 'Living room', entity: 'sensor.living_t', value: 21.46,
      unit: '°C', updated: ago(3), freshness: 'ok' });
  });
  test('a room reads its area sensor; old readings are kept and marked stale', () => {
    expect(by.bed).toMatchObject({ entity: 'sensor.bed_area_t', label: 'Bedroom', value: 18, freshness: 'stale', updated: ago(400) });
  });
  test('unavailable, unknown and missing sensors have no value', () => {
    expect(by.bath).toMatchObject({ value: null, freshness: 'unavailable', unit: '°C', updated: ago(40) });
    expect(by.office).toMatchObject({ value: null, freshness: 'unknown', unit: '°F' });
    expect(by.attic).toMatchObject({ value: null, freshness: 'unknown', unit: '°', updated: null });
  });
  test('the house unit stands in when a sensor has none', () => {
    const x = roomTemperatures([{ key: 'a', floor: 'g', temperature: 'sensor.a' }], { 'sensor.a': st('70') }, {}, { unit: '°F' });
    expect(x[0]).toMatchObject({ value: 70, unit: '°F', label: 'a' });
  });
  test('a lost connection marks every reading stale but keeps it', () => {
    const x = roomTemperatures(rooms.slice(0, 1), states, {}, { connectionStale: true });
    expect(x[0]).toMatchObject({ value: 21.46, freshness: 'stale' });
  });
});

describe('availability', () => {
  const states = {
    'light.a': st('on', { friendly_name: 'Ceiling' }),
    'light.b': st('unavailable', { friendly_name: 'Desk lamp' }, 90),
    'binary_sensor.door': st('unknown'),
    'sensor.old': st('12', { friendly_name: 'Old sensor' }, 600),
    'weather.home': st('unavailable'),
  };
  test('marks unavailable, unknown and stale devices, with names and times', () => {
    const m = availabilityMarks(['light.a', 'light.b', 'binary_sensor.door', 'sensor.old', 'sensor.gone', 'light.b', 'weather.home', 'sun.sun'], states, { now: NOW });
    expect(m).toEqual([
      { entity: 'light.b', name: 'Desk lamp', freshness: 'unavailable', updated: ago(90) },
      { entity: 'binary_sensor.door', name: 'binary_sensor.door', freshness: 'unknown', updated: ago(5) },
      { entity: 'sensor.old', name: 'Old sensor', freshness: 'stale', updated: ago(600) },
      { entity: 'sensor.gone', name: 'sensor.gone', freshness: 'unknown', updated: null },
    ]);
  });
  test('nothing to mark when all are fine', () => {
    expect(availabilityMarks(['light.a'], states, { now: NOW })).toEqual([]);
  });
});

describe('lighting', () => {
  test('a lamp as the E3 light kind draws it', () => {
    expect(lampReading('light.a', st('on', { brightness: 255 }), true, { now: NOW })).toMatchObject({ level: 1, freshness: 'ok' });
    expect(lampReading('light.a', st('on', { brightness: 10 }), true).level).toBe(0.12);
    expect(lampReading('light.a', st('on', { rgb_color: [255, 0, 0] }), true).color).toEqual([1, 0, 0]);
    expect(lampReading('light.a', st('off'), true).level).toBe(0);
  });
  test('unavailable and unknown lamps stay dark; a stale one keeps its last state', () => {
    expect(lampReading('light.a', st('unavailable'), true)).toMatchObject({ level: 0, freshness: 'unavailable' });
    expect(lampReading('light.a', undefined, true)).toMatchObject({ level: 0, freshness: 'unknown', updated: null });
    expect(lampReading('light.a', st('on'), true, { connectionStale: true })).toMatchObject({ level: 1, freshness: 'stale' });
  });
  test('the layer off: every lamp dark, its freshness still known', () => {
    const r = lampReading('light.a', st('on', { brightness: 255, rgb_color: [255, 0, 0] }), false);
    expect(r.level).toBe(0);
    expect(r.color).toBeUndefined();
    expect(r.freshness).toBe('ok');
  });
});

describe('problem marks (troubleshooting incidents, #395)', () => {
  const st = (state: string, extra: object = {}) => ({ state, last_updated: new Date(NOW - 60e3).toISOString(), attributes: extra });
  const states = { 'light.a': st('unavailable', { friendly_name: 'A' }), 'light.b': st('unavailable'), 'sensor.bat': st('20') } as any;
  test('entities keep their incident; fine ones with a problem are marked too; grouped by incident', () => {
    const m = problemMarks([
      { entities: ['light.a', 'light.b'], incident: 'integration:tuya', reason: 'integration outage' },
      { entities: ['sensor.bat', 'light.a'], reason: 'battery 8%' },
      { entities: ['sensor.gone'], reason: 'single device offline' },
    ], states, { now: NOW });
    expect(m.map((x) => [x.entity, x.freshness, x.incident])).toEqual([['light.a', 'unavailable', 'integration:tuya'], ['light.b', 'unavailable', 'integration:tuya'], ['sensor.bat', 'ok', null], ['sensor.gone', 'unknown', null]]);
    expect(m[0]!.name).toBe('A');
    const g = groupByIncident(m);
    expect(g.map((x) => [x.incident, x.marks.length])).toEqual([['integration:tuya', 2], [null, 2]]);
  });
});
