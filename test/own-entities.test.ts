// Home Studio's own sensors in Home Assistant are outputs of the house (#285): never offered or matched as links, and a
// link already made to one is kept and said. Made-up entities only.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { healthOf } from '../src/cli/health.ts';
import { commission } from '../src/core/commission.ts';
import { completeness } from '../src/core/completeness.ts';
import { drift } from '../src/core/drift.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { replacementFor } from '../src/core/installs.ts';
import { loadHouse } from '../src/core/index.ts';
import { buildGuide } from '../src/core/placement-guide.ts';
import { listenTo, type WalkTarget } from '../src/core/walk-match.ts';
import { trimEntities } from '../src/ha/client.ts';
import { houseLinks } from '../src/ha/house-links.ts';
import { rankEntities, type HaKind } from '../src/ha/match.ts';
import { isOwnEntity } from '../src/core/own-entities.ts';
import { applyEvent } from '../src/ha/registry-sync.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport } from '../src/ha/snapshot.ts';

const at = '2026-12-25T12:00:00Z';
const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes, last_changed: at, last_updated: at });
const reg = (entity_id: string, unique_id: string, platform: string) => ({ entity_id, id: `r-${entity_id}`, unique_id, platform, area_id: 'hall' });
const AREAS = [{ area_id: 'hall', name: 'Hall' }];

// a real thermometer and motion sensor, and what Home Studio makes of the house: a value, a user's own average, a sun sensor
const REAL = ['sensor.hall_temperature', 'binary_sensor.hall_motion'];
const OWN = ['sensor.hall_area', 'sensor.hall_average_temperature', 'binary_sensor.hall_window_sun'];
const REGISTRY = [
  reg(REAL[0]!, 'abc', 'zha'), reg(REAL[1]!, 'def', 'zha'),
  reg(OWN[0]!, 'home_studio:room:ground/hall:area', 'home_studio'), reg(OWN[1]!, 'home_studio:sensor:average', 'home_studio'), reg(OWN[2]!, 'home_studio:sun:win', 'home_studio'),
];
const STATES = [
  st(REAL[0]!, '21', { device_class: 'temperature', unit_of_measurement: '°C' }), st(REAL[1]!, 'off', { device_class: 'motion' }),
  st(OWN[0]!, '12', { device_class: 'area' }), st(OWN[1]!, '20', { device_class: 'temperature', unit_of_measurement: '°C' }), st(OWN[2]!, 'on', { device_class: 'light' }),
];
const caps = () => Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport;
const snapshot = (registry: any[] = REGISTRY, states = STATES) => buildSnapshot({ areas: AREAS, devices: [], entities: registry, states }, {
  instance: { id: 'ha:x', url: '', haVersion: null, name: null, timeZone: null }, revision: 1, fetchedAt: at, updatedAt: at,
  connection: { status: 'connected', since: at, reason: null }, capabilities: caps() });

const HOUSE = `house: Own sensors
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [4, 0]}
      - {from: [4, 0], to: [4, 3]}
      - {from: [4, 3], to: [0, 3]}
      - {from: [0, 3], to: [0, 0]}
    rooms:
      - {key: hall, name: Hall, area: hall, rects: [[0, 0, 4, 3]]}
`;
const LINKED = HOUSE.replace('rects: [[0, 0, 4, 3]]}', 'rects: [[0, 0, 4, 3]], temperature: sensor.hall_average_temperature}');
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); return { ...l, raw: l.document.raw(), model: modelFromHouse(l.house, l.document.raw(), 'r') }; };

describe('how one is known', () => {
  test('by its registry entry, which a rename keeps; another integration is not one', () => {
    expect(isOwnEntity({ platform: 'home_studio', unique_id: 'home_studio:house:floor_area' })).toBe(true);
    expect(isOwnEntity({ platform: 'template', unique_id: 'home_studio:house:floor_area' })).toBe(false);
    expect(snapshot().entities.filter((e) => e.own).map((e) => e.entity_id)).toEqual([...OWN].sort());
    expect(trimEntities(STATES, AREAS, [], REGISTRY).entities.filter((e) => e.own).map((e) => e.entity_id)).toEqual([...OWN].sort());
  });
  test('without the registry, by the provenance on the state', () => {
    const states = [st('sensor.a', '1', { revision: 'b', published_version: 'v1', published_at: null }), st('sensor.b', '1', { revision: 'b', valid_until: at, obstructions: [] }),
      st('sensor.c', '1', { revision: 'b' })];
    expect(snapshot([], states).entities.filter((e) => e.own).map((e) => e.entity_id)).toEqual(['sensor.a', 'sensor.b']);
  });
});

describe('never offered or matched', () => {
  const trimmed = trimEntities(STATES, AREAS, [], REGISTRY).entities;
  test('no picker lists one, whatever the field takes', () => {
    for (const kind of ['any', 'sensor', 'temperature', 'light', 'binary', 'motion'] as HaKind[])
      for (const r of rankEntities(trimmed, '', { kind })) expect(OWN).not.toContain(r.entity.entity_id);
    expect(rankEntities(trimmed, 'average', { kind: 'any' })).toEqual([]);
    expect(rankEntities(trimmed, '', { kind: 'temperature' }).map((r) => r.entity.entity_id)).toEqual([REAL[0]!]);
  });
  test('walking round does not listen to one', () => {
    const target = { takes: 'any', kind: 'device' } as WalkTarget, sensor = { takes: 'sensor', kind: 'device' } as WalkTarget;
    for (const t of [target, sensor]) for (const id of listenTo(t, trimmed)) expect(OWN).not.toContain(id);
  });
  test('placing, matching, completeness and drift leave them out', () => {
    const h = load(HOUSE), snap = snapshot();
    const said = JSON.stringify([buildGuide(h.raw, snap), commission(h.model, snap), completeness(h.model, snap, h.raw), drift({ model: h.model, snapshot: snap })]);
    expect(said).toContain('sensor.hall_temperature');
    for (const id of OWN) expect(said).not.toContain(id);
  });
  test('one is not suggested as a replacement, and stays own after a state change', () => {
    const snap = snapshot();
    expect(replacementFor({ entity: 'sensor.gone', area: 'hall', device_class: 'area' }, snap.entities)).toBeNull();
    const next = applyEvent(snap, { type: 'state_changed', entity_id: OWN[0]!, new_state: { state: '13', attributes: {} } }).snapshot;
    expect(next.entities.find((e) => e.entity_id === OWN[0])!.own).toBe(true);
  });
});

describe('a link already made is kept and said', () => {
  test('the House tab lists it, once', () => {
    const l = houseLinks(load(LINKED).raw, snapshot(), {}, Date.parse(at));
    expect(l.rows.map((r) => `${r.problem}:${r.entity}`)).toEqual(['own:sensor.hall_average_temperature']);
    expect(houseLinks(load(HOUSE).raw, snapshot(), {}, Date.parse(at)).rows).toEqual([]);
  });
  test('health warns and leaves the file as it is', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'own-')), file = join(dir, 'house.yaml'), snap = join(dir, 'snap.json');
    try {
      writeFileSync(file, LINKED);
      writeFileSync(snap, JSON.stringify(snapshot()));
      const said = JSON.stringify(await healthOf({ file, snaps: [snap] }));
      expect(said).toContain('ha-own-output');
      expect(said).toContain('linked to its own output');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
