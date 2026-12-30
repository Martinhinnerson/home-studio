// Home batteries, inverters, meters and chargers (#961), found among made-up Home Assistant devices and placed.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { suggestLooks, LOOKS } from '../src/core/device-looks.ts';
import { HouseDocument } from '../src/core/document.ts';
import { buildGuide, type GuideEntry } from '../src/core/placement-guide.ts';
import { placeCommands } from '../src/core/ops/place-guide.ts';
import { stageCommands } from '../src/app/commands.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { Materials } from '../src/geom/materials.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport } from '../src/ha/snapshot.ts';
import { usedEntities } from '../src/ha/match.ts';

const HOUSE = `house: Utility fixture
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [4, 0]}
      - {from: [4, 0], to: [4, 3]}
      - {from: [4, 3], to: [0, 3]}
      - {from: [0, 3], to: [0, 0]}
    rooms:
      - {key: utility, name: Utility room, rects: [[0, 0, 4, 3]]}
`;
const raw = () => HouseDocument.parse(HOUSE).raw();
const T0 = '2026-01-01T12:00:00Z';
const meta = {
  instance: { id: 'ha:test', url: 'http://fake', haVersion: null, name: null, timeZone: null }, revision: 1, fetchedAt: T0, updatedAt: T0,
  connection: { status: 'connected' as const, since: T0, reason: null },
  capabilities: Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport,
};
const sensor = (device_id: string, id: string, device_class: string | null, unit?: string) =>
  ({ entity_id: `sensor.${id}`, device_id, ...(device_class ? { device_class } : {}), ...(unit ? { unit } : {}) });
const guide = (devices: [string, string][], entities: ReturnType<typeof sensor>[]) => {
  const snap = buildSnapshot({
    devices: devices.map(([id, name]) => ({ id, name })),
    entities,
    states: entities.map((e) => ({ entity_id: e.entity_id, state: '1', attributes: { ...(e.unit ? { unit_of_measurement: e.unit } : {}), ...(e.device_class ? { device_class: e.device_class } : {}) } })),
  }, meta);
  return buildGuide(raw(), snap).queue;
};
const one = (queue: GuideEntry[], id: string) => queue.find((e) => e.id === id)!;

describe('the guide knows them', () => {
  const queue = guide(
    [['a', 'Home battery'], ['b', 'Stora lagret'], ['c', 'Växelriktaren'], ['d', 'Elmätare'], ['e', 'Phone'], ['f', 'Car']],
    [
      sensor('a', 'a_soc', 'battery', '%'), sensor('a', 'a_power', 'power', 'W'),
      sensor('b', 'b_soc', 'battery', '%'), sensor('b', 'b_power', 'power', 'W'), sensor('b', 'b_capacity', 'energy_storage', 'kWh'),
      sensor('c', 'c_power', 'power', 'W'), sensor('c', 'c_status', null),
      sensor('d', 'd_power', 'power', 'W'), sensor('d', 'd_energy', 'energy', 'kWh'),
      sensor('e', 'e_soc', 'battery', '%'),
      sensor('f', 'f_soc', 'battery', '%'), sensor('f', 'f_power', 'power', 'W'), sensor('f', 'f_capacity', 'energy_storage', 'kWh'),
    ]);
  test('by their words, and a battery by its capacity', () => {
    expect(one(queue, 'a')).toMatchObject({ kind: 'meter', entity: 'sensor.a_soc', keys: { soc: 'sensor.a_soc', power: 'sensor.a_power' }, hint: 'device:home-battery' });
    expect(suggestLooks(one(queue, 'b'))[0]!.id).toBe('device:home-battery');
    expect(suggestLooks(one(queue, 'c'))[0]!.id).toBe('device:inverter');
    expect(one(queue, 'c').entity).toBe('sensor.c_status');
    expect(suggestLooks(one(queue, 'd'))[0]!.id).toBe('device:power-meter');
    expect(one(queue, 'e').hint).toBeUndefined();      // a sensor with a battery of its own is no home battery
    expect(one(queue, 'f').hint).toBeUndefined();      // and a car is none
  });
  test('placed with their keys, so that they count as placed', () => {
    const p = placeCommands(raw(), one(queue, 'a'), { at: [1, 0.2], reach: 1 });
    expect(p.commands[0]).toMatchObject({ op: 'device.add', kind: 'battery', model: 'lib:home-battery', size: [0.75, 0.15, 1.1], z: 0.3, soc: 'sensor.a_soc', power: 'sensor.a_power' });
    const doc = stageCommands(HOUSE, p.commands as any).document;
    expect([...usedEntities(doc.raw()).keys()]).toEqual(['sensor.a_soc', 'sensor.a_power']);
    const inverter = placeCommands(raw(), one(queue, 'c'), { at: [2, 0.2], reach: 1 });
    expect(inverter.commands[0]).toMatchObject({ kind: 'inverter', power: 'sensor.c_power', status: 'sensor.c_status' });
    stageCommands(HOUSE, inverter.commands as any);
  });
});

describe('the home lab (#971)', () => {
  const queue = guide(
    [['p', '3D printer'], ['q', 'Office printer'], ['u', 'UPS'], ['n', 'NAS']],
    [
      sensor('p', 'p_progress', null, '%'), sensor('p', 'p_time_left', 'duration', 'min'), sensor('p', 'p_status', null),
      sensor('q', 'q_ink', null, '%'),
      sensor('u', 'u_charge', 'battery', '%'), sensor('u', 'u_load', null, '%'), sensor('u', 'u_status', null), sensor('u', 'u_power', 'power', 'W'),
      sensor('n', 'n_temperature', 'temperature', '°C'),
    ]);
  test('found by words and readings, placed with their keys and tags', () => {
    const at = (id: string) => placeCommands(raw(), one(queue, id), { at: [2, 2] }).commands[0]!;
    expect(at('p')).toMatchObject({ kind: 'running', model: 'lib:printer-3d', progress: 'sensor.p_progress', remaining: 'sensor.p_time_left', status: 'sensor.p_status' });
    expect(at('u')).toMatchObject({ kind: 'battery', model: 'lib:ups', soc: 'sensor.u_charge', status: 'sensor.u_status', tags: [{ entity: 'sensor.u_load' }] });
    expect(at('u').power).toBeUndefined();       // the load is what it feeds, not what goes into its battery
    expect(at('n')).toMatchObject({ kind: 'running', model: 'lib:nas', tags: [{ entity: 'sensor.n_temperature' }] });
    expect(one(queue, 'q')?.hint).toBeUndefined();   // a paper printer
    for (const id of ['p', 'u', 'n']) stageCommands(HOUSE, placeCommands(raw(), one(queue, id), { at: [2, 2] }).commands as any);
  });
  test('by name too', () => {
    const first = (name: string, kind: 'running' | 'meter' = 'running') => suggestLooks({ kind, name, entity: 'switch.x' })[0]!.id;
    expect([first('Skrivaren'), first('NAS'), first('Server rack'), first('Nätverksswitch'), first('UPS', 'meter')]).toEqual(['device:3d-printer', 'device:nas', 'device:server-rack', 'device:network-switch', 'device:ups']);
  });
});

describe('each look builds', () => {
  const ctx = (): ThingContext => ({
    house: { site: { grade: 0 }, models: {}, defaults: {} } as any, floor: { id: 'ground', z: 0, height: 2.5, head: 2.1 } as any, z: 0, zBase: 0, ground: false,
    mats: new Materials(), readFile: async (p: string) => new Uint8Array(readFileSync(p.replace(/^library:/, join(import.meta.dir, '../library') + '/'))),
  });
  test('the battery keeps the part that shows its charge, and its keys reach the viewer', async () => {
    const look = LOOKS['device:home-battery']!;
    const built = await buildThing({ type: look.type, model: look.model, at: [0, 0], kind: 'battery', entity: 'sensor.soc', soc: 'sensor.soc', power: 'sensor.p', src: 'x' } as any, ctx());
    expect(built.nodes[0]!.extras).toMatchObject({ entity_id: 'sensor.soc', kind: 'battery', soc: 'sensor.soc', power: 'sensor.p' });
    expect([...built.nodes[0]!.mesh!.groups.values()].map((g) => g.material.name)).toContain('Gauge');
  });
  test('every technical look, from its library piece', async () => {
    for (const id of ['inverter', 'power-meter', '3d-printer', 'server-rack', 'nas', 'network-switch', 'ups', 'ev-charger']) {
      const look = LOOKS[`device:${id}`]!;
      const built = await buildThing({ type: look.type, model: look.model, size: look.size, at: [0, 0], kind: look.kind, entity: 'sensor.a', src: 'x' } as any, ctx());
      expect(built.nodes[0]!.mesh!.triangles(), id).toBeGreaterThan(10);
    }
  });
  test('tags: up to three {entity, label}', () => {
    const add = (tags: unknown) => () => stageCommands(HOUSE, [{ op: 'device.add', floor: 'ground', kind: 'meter', at: [1, 1], entity: 'sensor.a', tags }] as any);
    expect(add([{ entity: 'sensor.t', label: 'Temp' }])).not.toThrow();
    expect(add([{ entity: 'nonsense' }])).toThrow();
    expect(add([1, 2, 3, 4].map((i) => ({ entity: `sensor.t${i}` })))).toThrow(/at most 3/);
  });
});
