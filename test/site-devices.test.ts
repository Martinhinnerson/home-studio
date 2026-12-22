// Task #126: garden devices and the viewer data (grid, car, twin) through the command layer.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[]) => stageCommands(source, cmds as any);
const raw = (r: { document: { raw(): any } }) => r.document.raw();

test('device.add floor "site" puts a device in site.outdoor; device.set and delete find it', async () => {
  const r = stage([
    { op: 'device.add', floor: 'site', kind: 'mower', type: 'box', at: [4, 9], entity: 'lawn_mower.rover', activity: 'sensor.rover_activity', as: 'm' },
    { op: 'device.set', id: '@m', name: 'Rover', charging: true },
  ]);
  const o = raw(r).site.outdoor.at(-1);
  expect(o).toMatchObject({ kind: 'mower', entity: 'lawn_mower.rover', at: [4, 9], name: 'Rover', charging: true });
  expect(r.changes[0].id).toStartWith('site:');
  const house = loadHouse(r.document.toString()).house;
  expect(house.site.outdoor.some((i: any) => i.kind === 'mower')).toBe(true);
  const b = await build(house, { readFile: () => { throw new Error('no files'); } } as any);
  expect(JSON.stringify(b.twin.devices)).toContain('lawn_mower.rover');
  const d = stage([{ op: 'device.add', floor: 'site', kind: 'mower', type: 'box', at: [4, 9], as: 'm' }, { op: 'device.delete', id: '@m' }]);
  expect(raw(d).site.outdoor?.length ?? 0).toBe((loadHouse(source).document.raw().site?.outdoor?.length ?? 0));
});

test('grid.set, car.set and twin.set write the top-level viewer data; null removes', () => {
  const r = stage([
    { op: 'grid.set', sensor: 'sensor.grid_power', at: [2, 1, 1.4], floor: 'main' },
    { op: 'car.set', name: 'Car', presence: 'device_tracker.car', cable: [[1, 2, 1], [3, 2, 0.5]] },
    { op: 'twin.set', path: 'mower.zones', value: [1, 2] },
    { op: 'twin.set', path: 'mower.speed', value: 3 },
  ]);
  const h = raw(r);
  expect(h.grid).toEqual({ sensor: 'sensor.grid_power', at: [2, 1, 1.4], floor: 'main' });
  expect(h.car.cable.length).toBe(2);
  expect(h.twin).toEqual({ mower: { zones: [1, 2], speed: 3 } });
  const house = loadHouse(r.document.toString()).house;
  expect(house.grid).toBeTruthy();
  const r2 = stageCommands(r.document.toString(), [{ op: 'grid.set', sensor: null, at: null, floor: null }, { op: 'twin.set', path: 'mower.zones', value: null }] as any);
  expect(raw(r2).grid).toBeUndefined();
  expect(raw(r2).twin).toEqual({ mower: { speed: 3 } });
  expect(() => stage([{ op: 'grid.set', sensor: 'nope' }])).toThrow(/entity/);
  expect(() => stage([{ op: 'car.set', bogus: 1 }])).toThrow(/unknown field/);
});
