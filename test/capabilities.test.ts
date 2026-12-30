import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { allowedActions, CAPABILITIES, DEVICE_KINDS, kindOf, normalise, unclaimedActions } from '../src/core/capabilities.ts';
import { CONTROL_SERVICES } from '../src/ha/client.ts';

const s = (state: string, attributes: Record<string, any> = {}, last_updated?: string) => ({ state, attributes, last_updated });

describe('kindOf', () => {
  test('domains and device classes', () => {
    expect(kindOf('light.a')).toBe('light');
    expect(kindOf('cover.a')).toBe('cover');
    expect(kindOf('climate.a')).toBe('climate');
    for (const c of ['door', 'window', 'opening']) expect(kindOf('binary_sensor.a', { device_class: c })).toBe('contact');
    expect(kindOf('binary_sensor.a', { device_class: 'motion' })).toBe('presence');
    expect(kindOf('binary_sensor.a', { device_class: 'moisture' })).toBe('leak');
    expect(kindOf('sensor.a', { device_class: 'carbon_dioxide' })).toBe('air');
    expect(kindOf('sensor.a', { device_class: 'humidity' })).toBeNull();
    expect(kindOf('binary_sensor.a')).toBeNull();
    expect(kindOf('lock.a')).toBe('lock');
  });
});

describe('normalise', () => {
  test('light', () => {
    expect(normalise('light', s('on'))).toMatchObject({ visual: 'on', level: 1, freshness: 'ok' });
    expect(normalise('light', s('on', { brightness: 1 })).level).toBe(0.12);
    expect(normalise('light', s('on', { brightness: 255, rgb_color: [255, 0, 51] })).color).toEqual([1, 0, 0.2]);
    expect(normalise('light', s('on', { color_temp_kelvin: 2700 })).color!.length).toBe(3);
    expect(normalise('light', s('off', { brightness: 200 }))).toMatchObject({ visual: 'off', level: 0 });
  });
  test('unavailable, unknown and missing', () => {
    for (const k of DEVICE_KINDS) {
      expect(normalise(k, s('unavailable'))).toMatchObject({ visual: 'unknown', level: 0, freshness: 'unavailable' });
      expect(normalise(k, s('unknown'))).toMatchObject({ visual: 'unknown', freshness: 'unknown' });
      expect(normalise(k, undefined)).toMatchObject({ visual: 'unknown', freshness: 'unknown' });
      expect(normalise(k, s(''))).toMatchObject({ freshness: 'unknown' });
    }
  });
  test('stale: connection or old last_updated keeps the visual and marks it', () => {
    expect(normalise('light', s('on'), { connectionStale: true })).toMatchObject({ visual: 'on', freshness: 'stale' });
    const t = '2026-01-01T00:00:00Z', now = Date.parse(t) + 3600_000;
    expect(normalise('contact', s('on', {}, t), { now, staleAfterMs: 60_000 })).toMatchObject({ visual: 'open', freshness: 'stale' });
    expect(normalise('contact', s('on', {}, t), { now, staleAfterMs: 2 * 3600_000 }).freshness).toBe('ok');
    expect(normalise('contact', s('on', {}, t), { now }).freshness).toBe('ok');          // staleness off by default
    expect(normalise('contact', s('on', {}, 'garbage'), { now, staleAfterMs: 1 }).freshness).toBe('ok');
  });
  test('contact', () => {
    expect(normalise('contact', s('on'))).toMatchObject({ visual: 'open', level: 1 });
    expect(normalise('contact', s('off'))).toMatchObject({ visual: 'closed', level: 0 });
  });
  test('what is only shown (#970): lock, leak, presence, air, with no action of its own', () => {
    expect(['locked', 'unlocked', 'open', 'locking', 'jammed', 'banana'].map((x) => normalise('lock', s(x)).visual)).toEqual(['locked', 'unlocked', 'unlocked', 'moving', 'jammed', 'unknown']);
    expect([normalise('leak', s('on')).visual, normalise('presence', s('off')).visual]).toEqual(['wet', 'clear']);
    const co2 = (v: string, unit?: string) => normalise('air', s(v, { device_class: 'carbon_dioxide', unit_of_measurement: unit })).visual;
    expect([co2('700', 'ppm'), co2('1500', 'ppm'), co2('2600', 'ppm'), co2('700')]).toEqual(['good', 'raised', 'poor', 'unrated']);
    for (const k of ['lock', 'leak', 'presence', 'air'] as const) expect(allowedActions(k)).toEqual([]);
  });
  test('cover', () => {
    expect(normalise('cover', s('closed', { current_position: 0 }))).toMatchObject({ visual: 'closed', level: 0 });
    expect(normalise('cover', s('open', { current_position: 40 }))).toMatchObject({ visual: 'open', level: 0.4 });
    expect(normalise('cover', s('open'))).toMatchObject({ visual: 'open', level: 1 });
    expect(normalise('cover', s('opening', { current_position: 10 }))).toMatchObject({ visual: 'opening', level: 0.1 });
    expect(normalise('cover', s('closing'))).toMatchObject({ visual: 'closing' });
    expect(normalise('cover', s('open', { current_position: 250 })).level).toBe(1);
    expect(normalise('cover', s('banana'))).toMatchObject({ visual: 'unknown', level: 0 });
  });
  test('climate', () => {
    expect(normalise('climate', s('heat', { hvac_action: 'heating', current_temperature: '21.5' }))).toMatchObject({ visual: 'heating', level: 1, temperature: 21.5 });
    expect(normalise('climate', s('cool', { hvac_action: 'cooling' }))).toMatchObject({ visual: 'cooling', level: 0 });
    expect(normalise('climate', s('heat', { hvac_action: 'idle' }))).toMatchObject({ visual: 'idle' });
    expect(normalise('climate', s('heat'))).toMatchObject({ visual: 'idle', temperature: undefined });
    expect(normalise('climate', s('off', { hvac_action: 'heating' }))).toMatchObject({ visual: 'off', level: 0 });
    expect(normalise('climate', s('heat', { current_temperature: 'n/a' })).temperature).toBeUndefined();
  });
});

describe('actions', () => {
  test('linked to CONTROL_SERVICES, not duplicated', () => {
    expect(allowedActions('light').sort()).toEqual(['light.toggle', 'light.turn_off', 'light.turn_on']);
    for (const k of ['contact', 'climate'] as const) expect(allowedActions(k)).toEqual([]);   // wanted, not registered
    // #479: a tap on a window covering; setting a position is wanted but not registered
    expect(allowedActions('cover').sort()).toEqual(['cover.close_cover', 'cover.open_cover', 'cover.stop_cover']);
    expect(allowedActions('cover', { cover: { open_cover: [] } })).toEqual(['cover.open_cover']);
    // every registered service has a kind, but on/off of these (#836): the catalogue has no kind for them yet (#241)
    const noKind = ['switch', 'fan', 'media_player', 'input_boolean'].flatMap((d) => ['toggle', 'turn_on', 'turn_off'].map((s) => `${d}.${s}`)).concat('scene.turn_on');      // scenes go by their room (#965)
    expect(unclaimedActions()).toEqual(noKind);
    expect(unclaimedActions({ ...CONTROL_SERVICES, lock: { unlock: [] } })).toEqual([...noKind, 'lock.unlock']);
  });
  test('every kind has a fallback', () => {
    for (const c of Object.values(CAPABILITIES)) expect(c.fallback.icon).toMatch(/^mdi:/);
  });
});

// Parity with src/viewer/core.ts _applyStates (read from the source so the table notices drift).
// viewer: what the viewer draws for this state today. gap: the viewer does not read it yet.
describe('parity with the viewer', () => {
  const src = readFileSync(new URL('../src/viewer/core.ts', import.meta.url), 'utf8');
  const viewerLevel = {
    light: (st: any) => { const on = st && st.state === 'on'; const a = (st && st.attributes) || {}; return on ? (a.brightness != null ? Math.max(0.12, a.brightness / 255) : 1) : 0; },
    contact: (st: any) => (st && st.state === 'on' ? 1 : 0),
    climate: (st: any) => (st && st.attributes.hvac_action === 'heating' ? 1 : 0),
  };
  test('viewer source still reads states the way the table assumes', () => {
    // lamps: the viewer draws them through the catalogue itself since #242 (layers.ts lampReading -> normalise('light'))
    for (const needle of ['lampReading(eid, hass.states[eid]',
      "hass.states[e].state === 'on'", "st.attributes.hvac_action === 'heating'"]) expect(src).toContain(needle);
    expect(readFileSync(new URL('../src/viewer/layers.ts', import.meta.url), 'utf8')).toContain("normalise('light'");
  });
  const rows: [string, 'light' | 'contact' | 'climate', any][] = [
    ['light on', 'light', s('on')], ['light dim', 'light', s('on', { brightness: 1 })], ['light 50%', 'light', s('on', { brightness: 128 })],
    ['light off', 'light', s('off')], ['light unavailable', 'light', s('unavailable')], ['light unknown', 'light', s('unknown')], ['light missing', 'light', undefined],
    ['door open', 'contact', s('on')], ['door closed', 'contact', s('off')], ['door unavailable', 'contact', s('unavailable')], ['door unknown', 'contact', s('unknown')],
    ['climate heating', 'climate', s('heat', { hvac_action: 'heating' })], ['climate idle', 'climate', s('heat', { hvac_action: 'idle' })],
    ['climate cooling', 'climate', s('cool', { hvac_action: 'cooling' })], ['climate off', 'climate', s('off', { hvac_action: 'off' })], ['climate unavailable', 'climate', s('unavailable', {})],
  ];
  for (const [name, kind, st] of rows) {
    test(name, () => {
      const v = normalise(kind, st);
      expect(v.level).toBeCloseTo(viewerLevel[kind](st ? { ...st, attributes: st.attributes ?? {} } : st), 10);
    });
  }
  test('known gaps (viewer does not read these; see task #241 log)', () => {
    // cover: no viewer support for cover entities at all (no position, opening/closing).
    expect(src).not.toMatch(/current_position/);
    // climate: the viewer never reads current_temperature; room temperature comes from sensors via _applyTemps.
    expect(src).not.toContain('current_temperature');
    // contact: 'unavailable' draws closed in the viewer; the catalogue reports freshness 'unavailable' so a host can mark it.
    expect(normalise('contact', s('unavailable')).freshness).toBe('unavailable');
  });
});
