// What the Energy settings add to Place devices (#959), and how they are read from Home Assistant.
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHaApi } from '../src/app/ha-api.ts';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { planHouse } from './fixtures/energy/house.ts';
import { placeCommands } from '../src/core/ops/place-guide.ts';
import { buildGuide } from '../src/core/placement-guide.ts';
import { buildSnapshot, CAPABILITIES, validateSnapshot, type CapabilityReport, type HaSnapshotV1 } from '../src/ha/snapshot.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';
import { FULL } from './fixtures/energy/prefs.ts';

const T0 = '2026-12-29T12:00:00Z';
const meta = { instance: { id: 'ha:test', url: 'http://fake', haVersion: null, name: null, timeZone: null }, revision: 1, fetchedAt: T0, updatedAt: T0, connection: { status: 'connected' as const, since: T0, reason: null },
  capabilities: Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport };
const ids = { inverter: ['sensor.south_power', 'sensor.south_energy', 'sensor.west_power', 'sensor.west_energy'], cell: ['sensor.battery_power', 'sensor.battery_level'], plug: ['sensor.pump_power'] };
const RAW = {
  devices: [{ id: 'inverter', name: 'Sunbox' }, { id: 'cell', name: 'Cell one' }, { id: 'plug', name: 'Pump plug' }],
  entities: Object.entries(ids).flatMap(([device_id, es]) => es.map((entity_id) => ({ entity_id, device_id, device_class: entity_id.endsWith('level') ? 'battery' : entity_id.endsWith('energy') ? 'energy' : 'power' }))),
  states: Object.values(ids).flat().map((entity_id) => ({ entity_id, state: '1', attributes: {} })),
};
const snap = (energy?: unknown) => buildSnapshot({ ...RAW, ...(energy ? { energy } : {}) }, meta);
const entries = (raw: any, s: HaSnapshotV1) => buildGuide(raw, s).queue.map((e) => [e.id, e.kind, e.entity, e.label]);

test('the battery, the inverter and each group of panels wait to be placed; without the settings all is as before', () => {
  const raw = HouseDocument.parse(planHouse).raw();
  expect(entries(raw, snap()).map((e) => [e[0], e[1]])).toEqual([['cell', 'power'], ['plug', 'power'], ['inverter', 'power']]);
  expect(entries(raw, snap(FULL)).sort()).toEqual([
    ['cell', 'meter', 'sensor.battery_level', 'home battery'], ['energy:sensor.south_energy', 'panels', 'sensor.south_power', 'solar panels'], ['energy:sensor.west_energy', 'panels', 'sensor.west_power', 'solar panels'],
    ['inverter', 'meter', 'sensor.south_power', 'solar inverter'], ['plug', 'power', 'sensor.pump_power', 'power sensor']]);
  // and they get the look and the sensors of a battery and an inverter (#961), whatever they are called
  const by = new Map(buildGuide(raw, snap(FULL)).queue.map((e) => [e.id, e]));
  expect([by.get('cell')!.hint, by.get('cell')!.keys]).toEqual(['device:home-battery', { power: 'sensor.battery_power', soc: 'sensor.battery_level' }]);
  expect([by.get('inverter')!.hint, by.get('inverter')!.keys]).toEqual(['device:inverter', { power: 'sensor.south_power' }]);
  expect(by.get('plug')!.hint).toBeUndefined();
});

test('panels go on the roof, first on a group drawn without an entity; the inverter still waits, and is a thing of its own', () => {
  const s = snap(FULL);
  const place = (text: string, id: string) => {
    const raw = HouseDocument.parse(text).raw(), e = buildGuide(raw, s).queue.find((x) => x.id === id)!;
    const p = placeCommands(raw, e, { at: [4, 2.5] });
    return { commands: p.commands, text: stageCommands(text, p.commands as any).document.toString() };
  };
  const one = place(planHouse, 'energy:sensor.south_energy');
  expect(one.commands).toEqual([{ op: 'solar.set', solar: 'roof.roofs[0].solar[0]', entity: 'sensor.south_power' }]);
  const two = place(one.text, 'energy:sensor.west_energy');
  expect(two.commands[0]).toMatchObject({ op: 'solar.add', entity: 'sensor.west_power' });
  const g = buildGuide(HouseDocument.parse(two.text).raw(), s);
  expect(g.placed.map((x) => x.where).sort()).toEqual(['roof.roofs[0].solar[0]', 'roof.roofs[0].solar[1]']);
  expect(g.queue.map((e) => e.id).sort()).toEqual(['cell', 'inverter', 'plug']);
  const cell = place(two.text, 'cell');
  expect(cell.commands[0]).toMatchObject({ op: 'device.add', entity: 'sensor.battery_level' });
  // named in the file's own energy: is not placed
  const named = HouseDocument.parse(planHouse).raw();
  expect(buildGuide({ ...named, energy: { battery: [{ soc: 'sensor.battery_level' }] } }, s).queue.some((e) => e.id === 'cell')).toBe(true);
  const flat = { ...named, floors: named.floors.filter((f: any) => !f.roofs) };
  expect(() => placeCommands(flat, buildGuide(flat, s).queue.find((e) => e.kind === 'panels')!, { at: [4, 2.5] })).toThrow('no sloping roof');
});

let ha: FakeHa | null = null, api: ReturnType<typeof createHaApi> | null = null;
afterEach(() => { api?.close(); ha?.stop(); api = ha = null; });
test('the snapshot carries what the settings say; not set up, refused and too old are told apart, and nothing else fails', async () => {
  const read = async (energy: unknown, deny: string[] = []) => {
    ha = startFakeHa(FAKE_TOKEN, { full: true, energy, deny });
    api = createHaApi({ dir: mkdtempSync(join(tmpdir(), 'ha-energy-')), env: { HA_URL: ha.url, HA_TOKEN: FAKE_TOKEN } });
    const s = await (await api.handle(new Request('http://localhost:5173/api/ha/snapshot', { headers: { host: 'localhost:5173' } }))).json() as HaSnapshotV1;
    api.close(); ha.stop();
    expect(validateSnapshot(s)).toEqual([]);
    expect(s.capabilities.states.status).toBe('available');
    return s;
  };
  const s = await read(FULL);
  expect(s.energy!.solar.map((x) => x.id)).toEqual(['sensor.south_energy', 'sensor.west_energy']);
  expect(s.capabilities.energy.status).toBe('available');
  for (const [energy, deny, status] of [[null, [], 'not-read'], ['old', [], 'unsupported'], [FULL, ['energy/get_prefs'], 'denied']] as [unknown, string[], string][]) {
    const x = await read(energy, deny);
    expect(x.capabilities.energy.status).toBe(status as any);
    expect(x.energy).toBeUndefined();
  }
  const { energy: _, ...caps } = s.capabilities;                    // a snapshot saved before this
  expect(validateSnapshot({ ...s, energy: undefined, capabilities: caps })).toEqual([]);
});
