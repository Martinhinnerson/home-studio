// Task #38: lamps, devices, motion and leak sensors through the command layer.
import { expect, test, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands, COMMANDS } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const raw = (r: { document: { raw(): any } }) => r.document.raw();
const fails = (cmds: unknown[], re: RegExp, text = source) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
  return err;
};

describe('lamps', () => {
  test('lamp.add puts a lamp on a floor and returns its uid; the house still loads', () => {
    const r = stage([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [3, 2], entity: 'light.studio', as: 'l' }]);
    expect(raw(r).floors[0].lamps).toEqual([{ entity: 'light.studio', kind: 'ceiling', at: [3, 2] }]);
    expect(r.changes[0]).toMatchObject({ op: 'lamp.add', id: 'main:lamp:studio' });
    expect(() => loadHouse(r.document.toString())).not.toThrow();
  });

  test('a lamp needs no entity yet (bound later with the HA picker) and still builds', () => {
    const r = stage([{ op: 'lamp.add', floor: 'main', kind: 'pendant', at: [1, 1], z: 1.6 }]);
    expect(raw(r).floors[0].lamps[0]).toEqual({ kind: 'pendant', at: [1, 1], z: 1.6 });
    expect(() => loadHouse(r.document.toString())).not.toThrow();
  });

  test('spots, bollards and strings take points; wall lamps face a side', () => {
    const r = stage([
      { op: 'lamp.add', floor: 'main', kind: 'spots', points: [[1, 1], [2, 1]] },
      { op: 'lamp.add', floor: 'main', kind: 'wall', at: [0.06, 2], out: 'e' },
    ]);
    expect(raw(r).floors[0].lamps).toEqual([{ kind: 'spots', points: [[1, 1], [2, 1]] }, { kind: 'wall', at: [0.06, 2], out: 'e' }]);
    fails([{ op: 'lamp.add', floor: 'main', kind: 'spots', at: [1, 1] }], /points/);
    fails([{ op: 'lamp.add', floor: 'main', kind: 'ceiling' }], /at/);
    fails([{ op: 'lamp.add', floor: 'main', kind: 'disco', at: [1, 1] }], /kind/);
    fails([{ op: 'lamp.add', floor: 'main', kind: 'wall', at: [1, 1], out: 'up' }], /out/);
    fails([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [1, 1], entity: 'Not An Entity' }], /entity/);
  });

  test('lamp.set changes kind, height, entity and name; at <-> points follow the kind', () => {
    const base = stage([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [3, 2], entity: 'light.studio' }]).document.toString();
    const r = stage([{ op: 'lamp.set', id: 'main:lamp:studio', kind: 'pendant', z: 1.7, name: 'Over the table' }], base);
    expect(raw(r).floors[0].lamps[0]).toEqual({ entity: 'light.studio', kind: 'pendant', at: [3, 2], z: 1.7, name: 'Over the table' });
    const s = stage([{ op: 'lamp.set', id: 'main:lamp:studio', kind: 'spots' }], base);
    expect(raw(s).floors[0].lamps[0]).toEqual({ entity: 'light.studio', kind: 'spots', points: [[3, 2]] });
    const n = stage([{ op: 'lamp.set', id: 'main:lamp:over-the-table', z: null, entity: 'light.desk' }], r.document.toString());
    expect(raw(n).floors[0].lamps[0].z).toBeUndefined();
    expect(n.changes[0].id).toBe('main:lamp:over-the-table');
  });

  test('removing a lamp\'s entity or deleting the lamp needs drop_refs (referenceImpact)', () => {
    const base = stage([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [3, 2], entity: 'light.studio' }]).document.toString();
    fails([{ op: 'lamp.delete', id: 'main:lamp:studio' }], /light\.studio.*drop_refs/, base);
    fails([{ op: 'lamp.set', id: 'main:lamp:studio', entity: null }], /light\.studio.*drop_refs/, base);
    const d = stage([{ op: 'lamp.delete', id: 'main:lamp:studio', drop_refs: true }], base);
    expect(raw(d).floors[0].lamps ?? []).toEqual([]);
    expect((d.changes[0] as any).refs[0]).toMatchObject({ ref: 'light.studio', effect: 'dropped' });
    fails([{ op: 'lamp.delete', id: 'cabinet' }], /not a lamp/);
  });

  test('move takes a lamp too', () => {
    const base = stage([{ op: 'lamp.add', floor: 'main', kind: 'floor', at: [1, 1], entity: 'light.corner' }]).document.toString();
    const r = stage([{ op: 'move', id: 'main:lamp:corner', at: [2, 3] }], base);
    expect(raw(r).floors[0].lamps[0].at).toEqual([2, 3]);
  });
});

describe('devices', () => {
  test('device.add: a kind, the furniture type it is drawn as (by default from the kind), at and entity', () => {
    const r = stage([
      { op: 'device.add', floor: 'main', kind: 'screen', at: [3, 0.2], entity: 'media_player.tv', as: 'tv' },
      { op: 'device.add', floor: 'main', kind: 'running', type: 'washer', at: [5, 3], rot: 90 },
    ]);
    const d = raw(r).floors[0].devices;
    expect(d[0]).toEqual({ type: 'tv', kind: 'screen', entity: 'media_player.tv', at: [3, 0.2] });
    expect(d[1]).toEqual({ type: 'washer', kind: 'running', at: [5, 3], rot: 90 });
    expect(r.changes[0].id).toBe('main:tv:tv');
    expect(() => loadHouse(r.document.toString())).not.toThrow();
    fails([{ op: 'device.add', floor: 'main', kind: 'toaster', at: [1, 1] }], /kind/);
  });

  test('device.add/set take a model: lib:<id> or a .glb; an unknown library id is refused; the entity stays', () => {
    const r = stage([{ op: 'device.add', floor: 'main', kind: 'fridge', model: 'lib:cabinet-blue', at: [2, 1], entity: 'sensor.fridge' }]);
    expect(raw(r).floors[0].devices[0]).toMatchObject({ model: 'lib:cabinet-blue', entity: 'sensor.fridge', kind: 'fridge' });
    expect(() => loadHouse(r.document.toString())).not.toThrow();
    const base = r.document.toString();
    const set = stage([{ op: 'device.set', id: 'main:fridge:fridge', model: 'models/mine.glb' }], base);
    expect(raw(set).floors[0].devices[0].model).toBe('models/mine.glb');
    expect(raw(stage([{ op: 'device.set', id: 'main:fridge:fridge', model: null }], set.document.toString())).floors[0].devices[0].model).toBeUndefined();
    fails([{ op: 'device.add', floor: 'main', kind: 'fridge', model: 'lib:nope', at: [1, 1] }], /no library model 'lib:nope'/);
    fails([{ op: 'device.set', id: 'main:fridge:fridge', model: 'lib:nope' }], /no library model/, base);
  });

  test("device.add/set pass the viewer's keys and paint (alert, remaining, steam, slide ...); null removes one; they match the builder's DEVICE_KEYS", async () => {
    const r = stage([
      { op: 'device.add', floor: 'main', kind: 'running', type: 'box', at: [1, 1], entity: 'binary_sensor.dishwasher', remaining: 'sensor.dishwasher_left',
        alert: { 'binary_sensor.dishwasher_salt': 'Salt' }, steam: true, material: '#ffffff' },
      { op: 'device.add', floor: 'main', kind: 'slide', type: 'box', at: [3, 1], size: [0.97, 0.03, 2.3], entity: 'binary_sensor.wardrobe', slide: -0.9 },
    ]);
    expect(raw(r).floors[0].devices[0]).toMatchObject({ remaining: 'sensor.dishwasher_left', alert: { 'binary_sensor.dishwasher_salt': 'Salt' }, steam: true, material: '#ffffff' });
    expect(raw(r).floors[0].devices[1]).toMatchObject({ kind: 'slide', slide: -0.9 });
    expect(() => loadHouse(r.document.toString())).not.toThrow();
    const set = stage([{ op: 'device.set', id: 'main:box:box', steam: null, status: 'sensor.dishwasher_state' }], r.document.toString());
    expect(raw(set).floors[0].devices[0].steam).toBeUndefined();
    expect(raw(set).floors[0].devices[0].status).toBe('sensor.dishwasher_state');
    fails([{ op: 'device.add', floor: 'main', kind: 'running', at: [1, 1], remaining: 'not an entity' }], /remaining is an HA entity id/);
    fails([{ op: 'device.add', floor: 'main', kind: 'slide', at: [1, 1], slide: 'far' }], /slide is how far it moves/);
    const { DEVICE_KEYS } = await import('../src/geom/furniture.ts');
    const { DEVICE_EXTRA_KEYS } = await import('../src/core/edit-ops.ts');
    for (const k of DEVICE_KEYS) expect(DEVICE_EXTRA_KEYS).toContain(k as any);
  });

  test('device.set and device.delete; the entity is guarded', () => {
    const base = stage([{ op: 'device.add', floor: 'main', kind: 'speaker', at: [1, 1], entity: 'media_player.kitchen' }]).document.toString();
    const r = stage([{ op: 'device.set', id: 'main:speaker:speaker', name: 'Kitchen', z: 0.9 }], base);
    expect(raw(r).floors[0].devices[0]).toMatchObject({ name: 'Kitchen', z: 0.9 });
    fails([{ op: 'device.delete', id: 'main:speaker:speaker' }], /media_player\.kitchen.*drop_refs/, base);
    fails([{ op: 'device.delete', id: 'cabinet' }], /not a device/, base);
    expect(raw(stage([{ op: 'device.delete', id: 'main:speaker:speaker', drop_refs: true }], base)).floors[0].devices ?? []).toEqual([]);
  });
});

describe('sensors', () => {
  test('sensor.add motion: the room is the one under `at`; leak: at the floor point', () => {
    const r = stage([
      { op: 'sensor.add', floor: 'main', kind: 'motion', at: [1, 1], entity: 'binary_sensor.studio_motion', as: 'm' },
      { op: 'sensor.add', floor: 'main', kind: 'leak', at: [5, 3.5] },
    ]);
    expect(raw(r).floors[0].motion).toEqual([{ entity: 'binary_sensor.studio_motion', room: 'studio', at: [1, 1] }]);
    expect(raw(r).floors[0].leaks).toEqual([{ at: [5, 3.5] }]);
    expect(r.changes.map((c: any) => c.id)).toEqual(['main.motion[0]', 'main.leaks[0]']);
    expect(() => loadHouse(r.document.toString())).not.toThrow();
    fails([{ op: 'sensor.add', floor: 'main', kind: 'motion', at: [9, 9] }], /room/);
    fails([{ op: 'sensor.add', floor: 'main', kind: 'smoke', at: [1, 1] }], /kind/);
  });

  test('move and sensor.set move a sensor; motion follows the room it lands in', () => {
    const base = stage([{ op: 'sensor.add', floor: 'main', kind: 'leak', at: [1, 1], entity: 'binary_sensor.leak' }]).document.toString();
    expect(raw(stage([{ op: 'move', id: 'main.leaks[0]', at: [2, 2] }], base)).floors[0].leaks[0].at).toEqual([2, 2]);
    expect(raw(stage([{ op: 'sensor.set', sensor: 'main.leaks[0]', at: [3, 1] }], base)).floors[0].leaks[0].at).toEqual([3, 1]);
    fails([{ op: 'turn', id: 'main.leaks[0]', deg: 90 }], /turn/, base);
  });

  test('sensor.delete needs drop_refs for a bound sensor and keeps aliases on later sensors', () => {
    const base = stage([
      { op: 'sensor.add', floor: 'main', kind: 'leak', at: [1, 1], entity: 'binary_sensor.leak_a' },
      { op: 'sensor.add', floor: 'main', kind: 'leak', at: [2, 2] },
    ]).document.toString();
    fails([{ op: 'sensor.delete', sensor: 'main.leaks[0]' }], /binary_sensor\.leak_a.*drop_refs/, base);
    const r = stage([{ op: 'sensor.delete', sensor: 'main.leaks[1]' }, { op: 'sensor.set', sensor: 'main.leaks[0]', entity: 'binary_sensor.leak_b' }], base);
    expect(raw(r).floors[0].leaks).toEqual([{ entity: 'binary_sensor.leak_b', at: [1, 1] }]);
    fails([{ op: 'sensor.delete', sensor: 'main.leaks[4]' }], /no sensor/, base);
  });
});

test('the catalogue lists the new commands', () => {
  const ops = COMMANDS.map((c) => c.op);
  for (const op of ['lamp.add', 'lamp.set', 'lamp.delete', 'device.add', 'device.set', 'device.delete', 'sensor.add', 'sensor.set', 'sensor.delete']) expect(ops).toContain(op);
});

test('power sensors can be placed before binding and moved without dropping height', () => {
  const r = stage([
    { op: 'sensor.add', floor: 'main', kind: 'power', at: [1, 1], z: 1.2, as: 'meter' },
    { op: 'sensor.set', sensor: '@meter', kind: 'heat', entity: 'sensor.heating_power' },
    { op: 'move', id: '@meter', at: [2, 1] },
  ]);
  expect(raw(r).floors[0].power).toEqual([{ at: [2, 1, 1.2], kind: 'heat', sensor: 'sensor.heating_power' }]);
  fails([{ op: 'sensor.delete', sensor: 'main.power[0]' }], /sensor.heating_power.*drop_refs/, r.document.toString());
});
