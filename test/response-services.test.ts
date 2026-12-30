// The services Home Studio may ask for an answer (#951): what is on the list, and above all what is refused.
import { describe, expect, test } from 'bun:test';
import { parseRead, planRead, readKey, readRefusal, RESPONSE_SERVICES, responseMessage, robotBusy, robotReads } from '../src/core/response-services.ts';
import { CONTROL_SERVICES, READ_ONLY } from '../src/ha/client.ts';

export const HOUSE = {
  floors: [{ id: 'ground', devices: [
    { kind: 'running', entity: 'vacuum.hall', track: { source: 'roborock' } },
    { kind: 'running', entity: 'vacuum.other' },
    { kind: 'lamp', entity: 'light.hall' }] }],
  site: { outdoor: [{ kind: 'mower', entity: 'lawn_mower.meadow', track: { source: 'mammotion' } }, null, { kind: 'mower', track: { source: 'mammotion', entity: ['lawn_mower.a'] } }] },
  energy: { grid: { price: 'sensor.price' } },
};
const mower = { entity_id: 'lawn_mower.meadow' };
const refused = (m: unknown) => { expect(m).toHaveProperty('refused'); };

describe('the list', () => {
  test('is exactly this: a new service is a decision, and nothing on it moves or changes anything', () => {
    expect(Object.fromEntries(Object.entries(RESPONSE_SERVICES).map(([k, s]) => [k, Object.keys(s.fields)]))).toEqual({
      'mammotion.get_geojson': ['entity_id'], 'mammotion.get_mow_path_geojson': ['entity_id'], 'mammotion.get_mow_progress_geojson': ['entity_id'],
      'roborock.get_maps': ['entity_id'], 'roborock.get_vacuum_current_position': ['entity_id'], 'ecovacs.raw_get_positions': ['entity_id'],
      'nordpool.get_prices_for_date': ['config_entry', 'date'], 'tibber.get_prices': ['start', 'end'],
    });
    for (const [k, s] of Object.entries(RESPONSE_SERVICES)) {
      const [domain, name] = k.split('.');
      expect(name).toMatch(/^(raw_)?get_/);
      expect(CONTROL_SERVICES[domain]).toBeUndefined();
      expect(s.everyMs).toBeGreaterThanOrEqual(30_000);
    }
    expect(READ_ONLY.has('call_service')).toBe(false);
  });
});

describe('the message', () => {
  test('an allowed one is whole, asks for the answer and has no target', () => {
    expect(responseMessage('mammotion', 'get_geojson', mower)).toEqual({ type: 'call_service', domain: 'mammotion', service: 'get_geojson', service_data: mower, return_response: true });
  });
  test('any other service is refused: what moves a robot, what is spelled oddly, what every object has', () => {
    for (const [d, s] of [['mammotion', 'plan_route'], ['mammotion', 'fetch_mow_path'], ['mammotion', 'start_mow'], ['mammotion', 'start_task'], ['roborock', 'set_vacuum_goto_position'],
      ['vacuum', 'start'], ['lawn_mower', 'start_mowing'], ['light', 'toggle'], ['homeassistant', 'restart'], ['Mammotion', 'get_geojson'], ['mammotion', 'get_geojson '], ['', 'mammotion.get_geojson'],
      ['mammotion.get_geojson', ''], ['__proto__', 'x'], ['constructor', ''], [['mammotion'], 'get_geojson'], ['mammotion', ['get_geojson']], [null, null], [{ toString: () => 'mammotion' }, 'get_geojson']] as [any, any][]) refused(responseMessage(d, s, mower));
  });
  test('odd data is refused: lists, templates, all, other targets, extra keys', () => {
    for (const data of [undefined, null, 'lawn_mower.meadow', [], ['lawn_mower.meadow'], {}, { entity_id: ['lawn_mower.meadow'] }, { entity_id: 'all' }, { entity_id: 'none' }, { entity_id: '' },
      { entity_id: 'lawn_mower.*' }, { entity_id: 'lawn_mower.a,lawn_mower.b' }, { entity_id: 'lawn_mower.a\n' }, { entity_id: ' lawn_mower.a' }, { entity_id: 'LAWN_MOWER.A' }, { entity_id: 'vacuum.hall' }, { entity_id: 'light.hall' },
      { entity_id: "{{ states('sensor.x') }}" }, { entity_id: 'lawn_mower.{{ x }}' }, { entity_id: { toString: () => 'lawn_mower.meadow' } }, { entity_id: 7 }, { entity_id: 'lawn_mower.' + 'a'.repeat(400) },
      { device_id: 'abc' }, { area_id: 'garden' }, { ...mower, device_id: 'abc' }, { ...mower, area_id: 'garden' }, { ...mower, floor_id: 'x' }, { ...mower, label_id: 'x' }, { ...mower, target: { entity_id: 'all' } },
      { ...mower, start: true }, { ...mower, return_response: false }, { ...mower, [Symbol('x')]: 1 }, JSON.parse('{"entity_id":"lawn_mower.meadow","__proto__":{"a":1}}')]) refused(responseMessage('mammotion', 'get_geojson', data));
  });
  test('it is built anew: a value that changes after the check is not what is sent', () => {
    let n = 0;
    const m: any = responseMessage('mammotion', 'get_geojson', { get entity_id() { return n++ ? 'all' : 'lawn_mower.meadow'; } });
    expect(JSON.parse(JSON.stringify(m)).service_data).toEqual(mower);
  });
  test('prices: a real day and an entry id only', () => {
    const entry = 'abcdef0123456789';
    expect(responseMessage('nordpool', 'get_prices_for_date', { config_entry: entry, date: '2026-12-29' })).toHaveProperty('service_data');
    for (const d of [{ config_entry: entry }, { date: '2026-12-29' }, { config_entry: entry, date: '2026-02-30' }, { config_entry: entry, date: '{{ now() }}' }, { config_entry: 'a b', date: '2026-12-29' },
      { config_entry: entry, date: '2026-12-29', areas: ['SE1'] }, { config_entry: entry, date: '2026-12-29', entity_id: 'sensor.price' }]) refused(responseMessage('nordpool', 'get_prices_for_date', d));
    refused(responseMessage('tibber', 'get_prices', { start: '2026-12-29', end: '2026-12-30 00:00:00' }));
  });
});

describe('what the house names', () => {
  test('only a robot whose track is of that integration, and the price sensor', () => {
    expect(readRefusal(HOUSE, { service: 'mammotion.get_geojson', entity: 'lawn_mower.meadow' })).toBeNull();
    expect(robotReads(HOUSE).map(readKey)).toEqual(['roborock.get_maps@vacuum.hall', 'roborock.get_vacuum_current_position@vacuum.hall',
      'mammotion.get_geojson@lawn_mower.meadow', 'mammotion.get_mow_path_geojson@lawn_mower.meadow', 'mammotion.get_mow_progress_geojson@lawn_mower.meadow']);
    for (const [service, entity] of [['mammotion.get_geojson', 'lawn_mower.neighbour'], ['roborock.get_maps', 'vacuum.other'], ['ecovacs.raw_get_positions', 'vacuum.hall'], ['mammotion.get_geojson', 'vacuum.hall'],
      ['tibber.get_prices', 'sensor.elsewhere']]) expect(readRefusal(HOUSE, { service, entity })).toBeString();
    for (const h of [null, undefined, 7, [], {}, { floors: 'x', site: { outdoor: { track: {} } } }, { floors: [null, { devices: [null, 3] }] }]) expect(robotReads(h)).toEqual([]);
  });
  test('a price is asked of the integration the sensor belongs to, with the entry from the registry', () => {
    const r = { service: 'nordpool.get_prices_for_date', entity: 'sensor.price', day: '2026-12-31' };
    expect(planRead(HOUSE, r, { platform: 'nordpool', config_entry_id: 'abcdef0123456789' })).toMatchObject({ service_data: { config_entry: 'abcdef0123456789', date: '2026-12-31' } });
    for (const e of [null, undefined, { platform: 'tibber', config_entry_id: 'abcdef0123456789' }, { platform: 'nordpool' }, { platform: 'nordpool', config_entry_id: ['x'] }]) refused(planRead(HOUSE, r, e));
    expect(planRead(HOUSE, { ...r, service: 'tibber.get_prices' }, { platform: 'tibber' })).toMatchObject({ service_data: { start: '2026-12-31 00:00:00', end: '2027-01-01 00:00:00' } });
  });
  test('a page\'s key is read strictly', () => {
    expect(parseRead('mammotion.get_geojson@lawn_mower.meadow')).toEqual({ service: 'mammotion.get_geojson', entity: 'lawn_mower.meadow' });
    for (const k of ['', 'mammotion.get_geojson', 'mammotion.get_geojson@all', 'mammotion.plan_route@lawn_mower.meadow', 'mammotion.get_geojson@lawn_mower.meadow@2026-12-29', 'mammotion.get_geojson@lawn_mower.meadow@',
      'tibber.get_prices@sensor.price', 'tibber.get_prices@sensor.price@today', 'tibber.get_prices@sensor.price@2026-12-29@x', 3, null, ['a']]) expect(parseRead(k)).toBeNull();
  });
  test('only a robot that works or goes home is asked', () => {
    expect(['mowing', 'cleaning', 'returning'].every(robotBusy)).toBe(true);
    expect(['docked', 'idle', 'paused', 'error', 'unavailable', 'unknown', undefined].some(robotBusy)).toBe(false);
  });
});
