// What the live layers of #970 need from the house file: written by the ops, read into twin.json, followed live, and
// not there at all for a house that has none.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { shareModel } from '../src/share/model.ts';
import { SimulatedStates } from '../src/app/render-sim.ts';
import { simLayers, simSomebody } from '../src/app/sim-layers.ts';
import { liveHouse } from '../src/viewer/live-picture.ts';
import { fit, haFieldFor, usedEntities } from '../src/ha/match.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any).document;
const twinOf = async (text: string): Promise<any> => (await build(loadHouse(text).house, { readFile: async (p) => { throw new Error(`no file ${p}`); }, now: new Date('2026-01-01T12:00:00Z') })).twin;
const plain = () => stage([{ op: 'house.set', name: 'Test' }]);
const used = (doc: { raw(): any }) => [...usedEntities(doc.raw()).keys()];

test('a room\'s air sensors: set, followed, in twin.json, taken off again', async () => {
  const key = plain().raw().floors[0].rooms[0].key;
  const doc = stage([{ op: 'room.set', room: key, co2: 'sensor.a_co2', pm25: 'sensor.a_pm', voc: 'sensor.a_voc' }]);
  expect(used(doc)).toEqual(expect.arrayContaining(['sensor.a_co2', 'sensor.a_pm', 'sensor.a_voc']));
  expect((await twinOf(doc.toString())).rooms.find((r: any) => r.key === key)).toMatchObject({ co2: 'sensor.a_co2', pm25: 'sensor.a_pm', voc: 'sensor.a_voc' });
  const off = stage([{ op: 'room.set', room: key, co2: null, pm25: null, voc: null }], doc.toString());
  expect(off.raw().floors[0].rooms[0].co2).toBeUndefined();
  const r = (await twinOf(source)).rooms[0];
  for (const k of ['co2', 'pm25', 'voc']) expect(k in r).toBe(false);
});

test('the picker offers each field the sensors of its kind first', () => {
  const doc = plain(), s = (device_class: string) => ({ domain: 'sensor', device_class });
  for (const [k, c] of [['co2', 'carbon_dioxide'], ['pm25', 'pm25'], ['voc', 'volatile_organic_compounds_parts']] as const) {
    expect(haFieldFor(doc.raw(), ['floors', 0, 'rooms', 0, k])?.kind).toBe(k);
    expect([fit(k, s(c)), fit(k, s('temperature')), fit(k, { domain: 'light', device_class: null })]).toEqual([0, 1, null]);
  }
});

test('a door\'s lock and the house\'s alarm: set, followed, in twin.json at the door, taken off; a shared house has neither', async () => {
  const doc = stage([{ op: 'opening.add', wall: 'main.walls[2]', kind: 'door', width: 0.9, centre: 3, door: { entity: 'binary_sensor.front', name: 'Front' } }, { op: 'twin.set', path: 'alarm', value: 'alarm_control_panel.home' }]);
  const j = doc.raw().floors[0].walls[2].openings.findIndex((o: any) => o.door?.name === 'Front'), opening = `main.walls[2].openings[${j}]`;
  const locked = stage([{ op: 'opening.set', opening, door: { lock: 'lock.front' } }], doc.toString());
  expect(used(locked)).toEqual(expect.arrayContaining(['binary_sensor.front', 'lock.front', 'alarm_control_panel.home']));
  const twin = await twinOf(locked.toString());
  expect(twin.locks).toEqual([{ entity: 'lock.front', name: 'Front', element: 'door:front', contact: 'binary_sensor.front', floor: 'main', point: [3, expect.any(Number), expect.any(Number)] }]);
  expect(twin.alarm).toBe('alarm_control_panel.home');
  expect(haFieldFor(locked.raw(), ['floors', 0, 'walls', 2, 'openings', j, 'door', 'lock'])?.kind).toBe('lock');
  const shared = await shareModel(loadHouse(locked.toString()).house, { readFile: async () => { throw new Error('no files'); } });
  expect(JSON.stringify(shared.twin)).not.toMatch(/lock\.front|alarm_control|"locks"/);
  expect(shared.security).toBe(1);
  const off = stage([{ op: 'opening.set', opening, door: { lock: null } }], locked.toString());
  expect(off.raw().floors[0].walls[2].openings[j].door.lock).toBeUndefined();
  expect('locks' in (await twinOf(source))).toBe(false);
});

test('made-up values in Simulated for all of it; what was set by hand stays', async () => {
  const twin = { floors: {}, rooms: [{ key: 'a', floor: 'g', label: 'A', co2: 'sensor.a' }, { key: 'b', floor: 'g', label: 'B', co2: 'sensor.b' }], motion: [{ entity: 'binary_sensor.m', room: 'a', floor: 'g' }], locks: [{ entity: 'lock.a' }], alarm: 'alarm_control_panel.h', water: { valve: 'valve.m', flow: 'sensor.f' } };
  const sim = new SimulatedStates(twin as any, { latitude: 55, longitude: 13, timeZone: 'Europe/Stockholm' }, new Date('2026-06-01T12:00:00Z'));
  simLayers(sim, twin);
  expect(['sensor.a', 'sensor.b', 'lock.a', 'alarm_control_panel.h', 'valve.m', 'sensor.f'].map((e) => sim.state(e)?.state)).toEqual(['640', '1240', 'unlocked', 'armed_home', 'open', '4.2']);
  sim.set('lock.a', 'locked');
  simLayers(sim, twin);
  expect(sim.state('lock.a')?.state).toBe('locked');
  simSomebody(sim, twin);
  expect([sim.state('binary_sensor.m')?.state, sim.now().getTime() - Date.parse(sim.state('binary_sensor.m')!.last_changed!)]).toEqual(['on', 12 * 60e3]);
});

test('a window\'s contact: at the window in twin.json, named after it, on a straight wall and one at an angle', async () => {
  const text = `house: T\nsite: {ground: false}\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 2, entity: binary_sensor.south}]}\n      - {from: [6, 0], to: [3, 4], openings: [{type: window, offset: 2, width: 1, head: 2, entity: binary_sensor.slant}]}\n      - {from: [3, 4], to: [0, 0]}\n    rooms: [{key: a, name: Den, points: [[0, 0], [6, 0], [3, 4]]}]\n`;
  const twin = await twinOf(text);
  expect(twin.contacts.map((c: any) => [c.entity, c.floor, c.point[0], c.point[1]])).toEqual([['binary_sensor.south', 'g', 2, 0], ['binary_sensor.slant', 'g', 4.5, 2]]);
  expect(liveHouse(twin).openings.map((o) => [o.key, o.kind])).toEqual([['binary_sensor.south', 'window'], ['binary_sensor.slant', 'window']]);
  expect(liveHouse(twin).openings[0]!.name).toMatch(/^Window Den/);
  expect('contacts' in (await twinOf(source))).toBe(false);
});
