// The problems layer's facts and words (#395, src/viewer/problems.ts), from made-up Home Assistant states.
import { describe, expect, test } from 'bun:test';
import { layerList, TWIN_LAYERS, DEFAULT_LAYERS } from '../src/viewer/layers.ts';
import { causeText, clockText, findProblems, incidentText, problemLines, type HassLike, type Tr } from '../src/viewer/problems.ts';
import { words } from '../src/app/lang/sv.ts';

const NOW = Date.parse('2026-03-10T15:00:00');
const at = (min: number) => new Date(NOW - min * 60e3).toISOString();
const st = (state: string, min = 1, attributes: Record<string, unknown> = {}) => ({ state, attributes, last_changed: at(min), last_updated: at(min) });
const t: Tr = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => String(v?.[k] ?? m));
const sv: Tr = (s, v) => t(words[s] ?? s, v);
const opts = (placed: (e: string) => number = () => 2) => ({ now: NOW, staleAfterMs: 6 * 3600e3, placed });
const month = (i: number) => ['Jan', 'Feb', 'Mar'][i]!;
const time = (ms: number) => clockText(ms, NOW, month);

/** A hub with four lamps behind it, all gone 40 minutes ago; one lamp beside them still fine. */
function hubHouse(): HassLike {
  const ids = [1, 2, 3, 4];
  return {
    states: Object.fromEntries([['binary_sensor.hub', st('unavailable', 40, { friendly_name: 'Hub link' })],
      ...ids.map((i) => [`light.l${i}`, st('unavailable', 40 - i / 10, { friendly_name: `Lamp ${i}` })]), ['light.ok', st('on')]]),
    entities: Object.fromEntries([['binary_sensor.hub', { device_id: 'hub', platform: 'zha' }],
      ...ids.map((i) => [`light.l${i}`, { device_id: `d${i}`, platform: 'zha' }]), ['light.ok', { device_id: 'ok', platform: 'hue' }]]),
    devices: Object.fromEntries([['hub', { name: 'Hallway hub' }], ...ids.map((i) => [`d${i}`, { name: `Lamp ${i}`, via_device_id: 'hub' }]), ['ok', { name: 'Ok' }]]),
  };
}

describe('the problems layer', () => {
  test('is a layer of its own, off unless asked for', () => {
    expect(TWIN_LAYERS).toContain('problems');
    expect(DEFAULT_LAYERS).not.toContain('problems');
    expect(layerList(['problems', 'x'])).toEqual(['problems']);
  });

  test('nothing wrong, no states, no source: nothing', () => {
    const none = { devices: [], incidents: [] };
    expect(findProblems(null, opts())).toEqual(none);
    expect(findProblems({ states: {} }, opts())).toEqual(none);
    expect(findProblems({ states: { 'light.a': st('off'), 'sensor.t': st('21') } }, opts())).toEqual(none);
  });

  test('devices behind one hub are one incident with one short text', () => {
    const p = findProblems(hubHouse(), opts());
    expect(p.devices.map((d) => d.kind)).toEqual(Array(5).fill('unavailable'));
    expect(p.incidents).toHaveLength(1);
    const i = p.incidents[0]!;
    expect(i).toMatchObject({ n: 1, count: 5, subject: 'Hallway hub', cause: 'hub/router down', confidence: 'high' });
    expect(i.keys.sort()).toEqual(['d1', 'd2', 'd3', 'd4', 'hub']);
    expect(p.devices.every((d) => d.incident === i.id)).toBe(true);
    expect(incidentText(i, t, time)).toBe('5 devices lost since 14:20: Hallway hub');
    expect(incidentText(i, sv, time)).toBe('5 enheter borta sedan 14:20: Hallway hub');
    expect(incidentText({ ...i, since: null }, t, time)).toBe('5 devices lost: Hallway hub');
    const lamp = p.devices.find((d) => d.key === 'd1')!;
    expect(problemLines(lamp, t, time)).toEqual(['Unavailable since 14:20']);
    expect(lamp.causes.map((c) => causeText(c, t))).toEqual(['Likely cause: hub or router down (high confidence)']);
    expect(causeText(lamp.causes[0]!, sv)).toBe('Trolig orsak: hubb eller router ligger nere (hög säkerhet)');
  });

  test('without registries there is no shared cause to claim', () => {
    const p = findProblems({ states: hubHouse().states }, opts());
    expect(p.devices).toHaveLength(5);
    expect(p.incidents).toEqual([]);
    expect(p.devices.every((d) => d.incident === null)).toBe(true);
  });

  test('a device the house does not place is not marked; one mark a device, at its own thing before its area', () => {
    const hass: HassLike = {
      states: { 'sensor.a_power': st('unavailable'), 'light.a': st('unavailable'), 'light.elsewhere': st('unavailable') },
      entities: { 'sensor.a_power': { device_id: 'a' }, 'light.a': { device_id: 'a' } },
      devices: { a: { name_by_user: 'Lamp A', name: 'x' } },
    };
    const p = findProblems(hass, opts((e) => (e === 'light.a' ? 2 : e === 'sensor.a_power' ? 1 : 0)));
    expect(p.devices.map((d) => [d.name, d.entity])).toEqual([['Lamp A', 'light.a']]);
    expect(findProblems(hass, opts(() => 0)).devices).toEqual([]);
  });

  test('a low battery is marked with its level; weak signal alone is not', () => {
    const p = findProblems({ states: { 'sensor.door_battery': st('6', 1, { device_class: 'battery' }), 'sensor.x_linkquality': st('5') } }, opts());
    expect(p.devices.map((d) => [d.kind, d.battery])).toEqual([['battery', 6]]);
    expect(problemLines(p.devices[0]!, t, time)).toEqual(['Battery low: 6 %']);
  });

  test('a battery level, a door contact or a power of 0 that has not changed for days is no problem', () => {
    const day3 = 3 * 24 * 60;
    const states = {
      'binary_sensor.door': st('off', day3, { friendly_name: 'Door', device_class: 'door' }),
      'sensor.door_battery': st('80', day3, { friendly_name: 'Door battery', device_class: 'battery' }),
      'sensor.plug': st('0', day3, { friendly_name: 'Plug', device_class: 'power' }),
    };
    expect(findProblems({ states }, opts()).devices).toEqual([]);
    // when Home Assistant does say that it last heard from it days ago, it is
    const told = { 'sensor.door_battery': { ...states['sensor.door_battery'], last_reported: at(day3) } };
    expect(findProblems({ states: told }, opts()).devices.map((d) => d.kind)).toEqual(['stale']);
  });

  test('silent: only a device nothing has been heard from, and never when age is off', () => {
    const states = { 'sensor.t': st('21', 7 * 60, { device_class: 'temperature' }), 'sensor.h': st('40', 7 * 60), 'sensor.m_temp': st('20', 8 * 60, { device_class: 'temperature' }), 'sensor.m_power': st('3', 2) };
    const entities = { 'sensor.t': { device_id: 'quiet' }, 'sensor.h': { device_id: 'quiet' }, 'sensor.m_temp': { device_id: 'busy' }, 'sensor.m_power': { device_id: 'busy' } };
    const hass = { states, entities, devices: { quiet: { name: 'Quiet' }, busy: { name: 'Busy' } } };
    const p = findProblems(hass, opts());
    expect(p.devices.map((d) => [d.name, d.kind])).toEqual([['Quiet', 'stale']]);
    expect(problemLines(p.devices[0]!, t, time)).toEqual(['No news since 08:00']);
    expect(findProblems(hass, { ...opts(), staleAfterMs: Infinity }).devices).toEqual([]);
    expect(findProblems(hass, { ...opts(), staleAfterMs: 0 }).devices).toEqual([]);
  });

  test('a restart resets the time: it is then said as at least that', () => {
    const hass = hubHouse();
    // unrelated things of several kinds, all last changed at the same moment as the lost ones
    const restarted = Object.fromEntries(['sensor.a', 'switch.b', 'update.c', 'binary_sensor.d', 'light.e'].map((e) => [e, st('1', 40)]));
    const p = findProblems({ ...hass, states: { ...hass.states, ...restarted } }, opts());
    expect(p.incidents[0]!.sinceAtLeast).toBe(true);
    expect(incidentText(p.incidents[0]!, t, time)).toBe('5 devices lost since at least 14:20: Hallway hub');
    expect(incidentText(p.incidents[0]!, sv, time)).toBe('5 enheter borta sedan minst 14:20: Hallway hub');
    const lamp = p.devices.find((d) => d.key === 'd1')!;
    expect(problemLines(lamp, t, time)).toEqual(['Unavailable since at least 14:20']);
    expect(problemLines(lamp, sv, time)).toEqual(['Inte tillgänglig sedan minst 14:20']);
  });

  test('the lost devices themselves, a few others or one kind of thing are no sign of a restart', () => {
    expect(findProblems(hubHouse(), opts()).devices.some((d) => d.sinceAtLeast)).toBe(false);
    const hass = hubHouse();
    for (const others of [['sensor.a', 'switch.b', 'light.c', 'light.d'], ['sensor.a', 'sensor.b', 'sensor.c', 'sensor.d', 'sensor.e', 'sensor.f']]) {
      const states = { ...hass.states, ...Object.fromEntries(others.map((e) => [e, st('1', 40)])) };
      expect(findProblems({ ...hass, states }, opts()).incidents[0]!.sinceAtLeast).toBe(false);
    }
    const later = { ...hass.states, ...Object.fromEntries(['sensor.a', 'switch.b', 'update.c', 'binary_sensor.d', 'light.e'].map((e) => [e, st('1', 20)])) };
    expect(findProblems({ ...hass, states: later }, opts()).incidents[0]!.sinceAtLeast).toBe(false);
  });

  test('a time on another day carries its date', () => {
    expect(time(NOW - 30 * 3600e3)).toBe('9 Mar 09:00');
  });
});
