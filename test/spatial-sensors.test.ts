import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { evaluateSensor, resolveSensor, statesOf } from '../src/core/spatial-sensors.ts';
import { deriveEntities } from '../src/core/derived-entities.ts';
import { runSensors } from '../src/cli/sensors.ts';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOUSE = `house: Sensors fixture
defaults: {height: 2.5}
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2, entity: binary_sensor.w_hall}]}
      - {from: [8, 0], to: [8, 5], openings: [{type: window, offset: 1, width: 1.2, entity: binary_sensor.w_kitchen}]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [4, 0], to: [4, 5]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 4, 5]]}
      - {key: kitchen, name: Kitchen, rects: [[4, 0, 8, 5]]}
    motion:
      - {entity: binary_sensor.m_hall, room: hall}
      - {entity: binary_sensor.m_kitchen, room: kitchen}
    devices:
      - {type: thermostat, id: t_hall, at: [1, 1], entity: sensor.t_hall}
      - {type: thermostat, id: t_kitchen, at: [6, 1], entity: sensor.t_kitchen}
  - id: upper
    z: 2.4
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2, entity: binary_sensor.w_up1}, {type: window, offset: 4, width: 1.2, entity: binary_sensor.w_up2}, {type: window, offset: 6, width: 1, entity: binary_sensor.w_up3}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
    rooms:
      - {key: bed, name: Bed, rects: [[0, 0, 8, 5]]}
ha_sensors:
  - {id: open_up, name: Open upstairs, kind: count, select: {floor: upper, element: window}, publish: true}
  - {id: temp_occ, name: Occupied temp, kind: average, select: {floor: ground, element: device, domain: sensor}, filter: occupied, unit: °C, device_class: temperature}
  - {id: long_open, name: Open too long, kind: over_time, minutes: 15, any: true, select: {floor: upper, element: window}}
`;
const l = loadHouse(HOUSE, { dir: '.', lenient: true });
const raw = l.document.raw();
const st = (o: Record<string, string>, last = '2026-12-24T10:00:00Z') => statesOf({ states: Object.entries(o).map(([entity_id, state]) => ({ entity_id, state, last_changed: last })) });
const ev = (id: string, s: ReturnType<typeof st>, now?: string) => evaluateSensor(resolveSensor(l.house, raw, l.house.ha_sensors!.find((d) => d.id === id)!), s, now);

test('definitions parse; open windows per floor counts only that floor', () => {
  expect(l.problems).toEqual([]);
  expect(l.house.ha_sensors).toHaveLength(3);
  const r = resolveSensor(l.house, raw, l.house.ha_sensors![0]);
  expect(r.inputs.map((i) => i.entity)).toEqual(['binary_sensor.w_up1', 'binary_sensor.w_up2', 'binary_sensor.w_up3']);
  const v = ev('open_up', st({ 'binary_sensor.w_up1': 'on', 'binary_sensor.w_up2': 'off', 'binary_sensor.w_up3': 'on', 'binary_sensor.w_hall': 'on' }));
  expect(v).toMatchObject({ state: 2, available: true, missing: [] });
});

test('one unavailable input is listed, not counted; all unavailable → unavailable, not 0', () => {
  const some = ev('open_up', st({ 'binary_sensor.w_up1': 'on', 'binary_sensor.w_up2': 'unavailable', 'binary_sensor.w_up3': 'off' }));
  expect(some).toMatchObject({ state: 1, available: true, missing: ['binary_sensor.w_up2'] });
  const none = ev('open_up', st({ 'binary_sensor.w_up1': 'unavailable', 'binary_sensor.w_up2': 'unknown' }));
  expect(none).toMatchObject({ state: null, available: false });
  expect(none.missing).toContain('binary_sensor.w_up3');
});

test('average of occupied rooms uses only rooms whose motion is on', () => {
  const s = st({ 'binary_sensor.m_hall': 'on', 'binary_sensor.m_kitchen': 'off', 'sensor.t_hall': '20', 'sensor.t_kitchen': '30' });
  expect(ev('temp_occ', s)).toMatchObject({ state: 20, available: true, unit: '°C' });
  expect(ev('temp_occ', st({ 'binary_sensor.m_hall': 'on', 'binary_sensor.m_kitchen': 'on', 'sensor.t_hall': '20', 'sensor.t_kitchen': '30' })).state).toBe(25);
  expect(ev('temp_occ', st({ 'binary_sensor.m_hall': 'off', 'binary_sensor.m_kitchen': 'off' }))).toMatchObject({ available: false, reason: 'no occupied rooms' });
});

test('time threshold: only windows open for at least the limit', () => {
  const now = '2026-12-24T10:20:00Z';
  const s = statesOf({ states: [
    { entity_id: 'binary_sensor.w_up1', state: 'on', last_changed: '2026-12-24T10:10:00Z' },
    { entity_id: 'binary_sensor.w_up2', state: 'off', last_changed: '2026-12-24T09:00:00Z' },
    { entity_id: 'binary_sensor.w_up3', state: 'off', last_changed: '2026-12-24T09:00:00Z' }] });
  expect(ev('long_open', s, now).state).toBe('off');
  s.set('binary_sensor.w_up2', { state: 'on', last_changed: '2026-12-24T10:00:00Z' });
  expect(ev('long_open', s, now).state).toBe('on');
});

test('publish: true ships in the derived draft with its inputs; others do not', () => {
  const list = deriveEntities(l.house, raw, { draft: true });
  expect(list.map((e) => e.unique_id)).toEqual(['home_studio:sensor:open_up']);
  expect((list[0].attributes.spatial as any).inputs).toHaveLength(3);
  expect(list[0].availability.available).toBe(false);
});

test('cli list and preview', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hs-sens-')), f = join(d, 'h.yaml'), sn = join(d, 's.json');
  writeFileSync(f, HOUSE); writeFileSync(sn, JSON.stringify({ states: [{ entity_id: 'binary_sensor.w_up1', state: 'on', last_changed: 'x' }] }));
  const out: string[] = [];
  expect(await runSensors([f, 'list'], (s: string) => out.push(s))).toBe(0);
  expect(out.join('\n')).toContain('open_up');
  out.length = 0;
  expect(await runSensors([f, 'preview', '--snapshot', sn], (s: string) => out.push(s))).toBe(0);
  expect(out.join('\n')).toMatch(/open_up {2}1 items/);
});
