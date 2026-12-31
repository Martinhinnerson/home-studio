// The example bungalow shows a home with solar panels, a battery and a robot vacuum (#1050): what the file names is
// there, Live's made-up day fills it, and the robot is one that drives.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { energySources } from '../src/core/energy-model.ts';
import { loadHouse } from '../src/core/index.ts';
import { simEnergy } from '../src/app/sim-energy.ts';
import { SimulatedStates } from '../src/app/render-sim.ts';
import { simRobots } from '../src/app/sim-robots.ts';

test('the bungalow has panels, a battery and a vacuum, each linked to what is drawn', () => {
  const { house, document, problems } = loadHouse(readFileSync(join(import.meta.dir, '../examples/bungalow/house.yaml'), 'utf8'));
  expect(problems).toEqual([]);
  const raw: any = document.raw(), s = energySources(null, raw);
  expect([s.grid.length, s.solar.length, s.battery.length]).toEqual([1, 2, 1]);
  const panels = raw.floors.find((f: any) => f.id === 'roof').roofs[0].solar;
  expect(panels.map((p: any) => p.entity)).toEqual(raw.energy.solar.map((x: any) => x.entity));
  const cell = house.floors.flatMap((f) => f.devices).find((d: any) => d.id === raw.energy.battery[0].device);
  expect(cell?.kind).toBe('battery');
  expect(simRobots(house).map((r) => [r.kind, r.floor, r.followed])).toEqual([['vacuum', 'ground', true]]);
});

test('in the made-up day six panels make twice what three make, and no more than they can', () => {
  const raw: any = loadHouse(readFileSync(join(import.meta.dir, '../examples/bungalow/house.yaml'), 'utf8')).document.raw();
  const sim = new SimulatedStates({ floors: {}, devices: [], rooms: [], lamps: [] } as any, { latitude: 59.3, longitude: 18.1, timeZone: 'Europe/Stockholm' });
  sim.update({ date: '2026-06-20', minutes: 750 });
  simEnergy(sim, raw);
  const w = (id: string) => Number(sim.state(id)!.state), lower = w('sensor.solar_lower_power'), upper = w('sensor.solar_upper_power');
  expect(lower / upper).toBeCloseTo(2, 1);
  expect(lower + upper).toBeGreaterThan(1800);
  expect(lower + upper).toBeLessThan(9 * 1.134 * 1.722 * 200);
});
