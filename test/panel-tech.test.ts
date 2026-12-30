// The fields of the technical things in Properties, the kind a linked piece gets, the size of the status light
// and the simulated print (#981). What is seen in the app: test/browser/place-looks.ts.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pieceKind, techFields } from '../src/core/device-looks.ts';
import { SimulatedStates } from '../src/app/render-sim.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { Materials } from '../src/geom/materials.ts';
import { lightScale, techState } from '../src/viewer/tech.ts';

const ctx = (): ThingContext => ({ house: { site: { grade: 0 }, models: {}, defaults: {} } as any, floor: { id: 'ground', z: 0, height: 2.5, head: 2.1 } as any, z: 0, zBase: 0, ground: false, mats: new Materials(), readFile: async (p: string) => new Uint8Array(readFileSync(p.replace(/^library:/, join(import.meta.dir, '../library') + '/'))) });
const kindOf = async (item: Record<string, unknown>) => (await buildThing({ type: 'box', at: [0, 0], size: [0.2, 0.2, 0.2], src: 'x', ...item } as any, ctx())).nodes[0]!.extras!.kind;

describe('a linked piece', () => {
  test('a Tech piece has its own kind', async () => {
    expect(await kindOf({ model: 'lib:home-battery', entity: 'sensor.a' })).toBe('battery');
    expect(await kindOf({ model: 'lib:ups', entity: 'sensor.a' })).toBe('battery');
    expect(await kindOf({ model: 'lib:solar-inverter', entity: 'sensor.a' })).toBe('inverter');
    expect(await kindOf({ model: 'lib:electricity-meter', entity: 'sensor.a' })).toBe('meter');
  });

  test('a kind in the file wins, and what was there before stays as it was', async () => {
    expect(await kindOf({ model: 'lib:home-battery', entity: 'sensor.a', kind: 'running' })).toBe('running');
    expect(await kindOf({ model: 'lib:ev-charger', entity: 'sensor.a' })).toBe('running');
    expect(await kindOf({ entity: 'switch.a' })).toBe('running');
    expect(pieceKind('lib:ev-charger')).toBe('charger');
    expect(pieceKind(undefined)).toBeUndefined();
  });
});

describe('the fields in Properties', () => {
  test('by the look, else by the kind', () => {
    expect(techFields({ model: 'lib:printer-3d', kind: 'running' })).toEqual({ keys: ['progress', 'remaining', 'status'], tags: true });
    expect(techFields({ model: 'lib:ups', kind: 'battery' })).toEqual({ keys: ['soc', 'status'], tags: true });
    expect(techFields({ model: 'lib:server-rack' })).toEqual({ keys: [], tags: true });
    expect(techFields({ kind: 'charger' })).toEqual({ keys: ['soc', 'power'], tags: true });
    expect(techFields({ model: 'lib:ups', power: 'sensor.p' }).keys).toEqual(['soc', 'power', 'status']);
  });

  test('a thing that is not technical looks as before', () => {
    for (const thing of [{ kind: 'running' }, { kind: 'running', remaining: 'sensor.a', status: 'sensor.b' }, { kind: 'screen' }, { kind: 'car', soc: 'sensor.c' }, { model: 'lib:dishwasher-front' }]) {
      expect(techFields(thing)).toEqual({ keys: [], tags: false });
    }
  });
});

test('the status light: smaller over small things, unchanged over the big ones', () => {
  const k = (x: number, y = x, z = x) => lightScale({ x, y, z });
  expect([k(0.6, 0.85, 0.6), k(0.5), k(2.2, 1.55, 4.7)]).toEqual([1, 1, 1]);
  expect(k(0.3)).toBeCloseTo(0.6, 3);
  expect(0.07 * k(0.05)).toBeCloseTo(0.03, 3);
});

describe('a printer in the simulated Live view', () => {
  const twin = (device: Record<string, unknown>) => ({ devices: [{ kind: 'running', floor: 'g', object: 'Printer', ...device }] }) as any;
  const place = { latitude: 59, longitude: 18, timeZone: 'UTC' };

  test('prints and gets further as the clock goes on', () => {
    const sim = new SimulatedStates(twin({ entity: 'binary_sensor.printing', progress: 'sensor.done', remaining: 'sensor.left' }), place);
    expect([sim.state('binary_sensor.printing')!.state, sim.state('sensor.done')!.state, sim.state('sensor.left')!.state]).toEqual(['on', '33', '120']);
    sim.update({ minutes: 15 * 60 + 30 });
    expect(sim.state('sensor.done')!.state).toBe('83');
    sim.turn('binary_sensor.printing', false);
    expect(sim.state('sensor.done')!.state).toBe('0');
  });

  test('a printer linked to the progress itself shows it too', () => {
    const sim = new SimulatedStates(twin({ entity: 'sensor.done', progress: 'sensor.done' }), place);
    expect(sim.state('sensor.done')!.state).toBe('33');
    const shown = techState('running', { entity_id: 'sensor.done', progress: 'sensor.done' }, { 'sensor.done': sim.state('sensor.done') as any });
    expect([shown.busy, shown.lines[0]]).toEqual([true, '<b>33 %</b>']);
  });
});
