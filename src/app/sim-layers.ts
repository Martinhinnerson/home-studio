// Made-up values for the live layers of #970 in Simulated, for what the house binds: every room's air, a little different
// from room to room so that each band is seen; its locks, its
// alarm, its main valve and water meter. Nothing here is a real reading.
import { liveHouse } from '../viewer/live-picture.ts';
import type { SimulatedStates } from './render-sim.ts';

const AIR = [{ co2: 640, pm25: 6, voc: 0.4, humidity: 44 }, { co2: 1240, pm25: 11, voc: 1.4, humidity: 63 }, { co2: 2150, pm25: 38, voc: 3.4, humidity: 27 }];
const UNIT = { co2: ['ppm', 'carbon_dioxide'], pm25: ['µg/m³', 'pm25'], voc: ['mg/m³', 'volatile_organic_compounds'], humidity: ['%', 'humidity'] } as const;

/** Somebody is in one room, when Occupancy is turned on and no sensor sees anybody: an empty layer explains nothing. */
export function simSomebody(sim: SimulatedStates, twin: Record<string, unknown>): void {
  const all = liveHouse(twin).motion;
  if (all.length && !all.some((m) => sim.isOn(m.entity))) sim.set(all[0]!.entity, 'on', { ...sim.state(all[0]!.entity)?.attributes, device_class: 'occupancy' }, new Date(sim.now().getTime() - 12 * 60e3).toISOString());
}

/** Keeps the made-up states; call again when the clock or the house changes (they are made at the simulated clock's time). */
export function simLayers(sim: SimulatedStates, twin: Record<string, unknown>): void {
  const house = liveHouse(twin);
  const keep = (e: string, state: string | number, attributes: Record<string, unknown>) => { if (!sim.state(e)) sim.set(e, state, attributes); };
  let n = 0;
  for (const r of house.rooms) {
    const air = AIR[n % AIR.length]!;
    let any = false;
    for (const q of ['co2', 'pm25', 'voc', 'humidity'] as const) {
      if (!r[q]) continue;
      any = true;
      sim.set(r[q]!, air[q], { friendly_name: r.label, unit_of_measurement: UNIT[q][0], device_class: UNIT[q][1] });
    }
    if (any) n++;
  }
  // the first lock is open and the others shut; the alarm is on at home. What was set by hand since stays
  house.openings.filter((o) => o.lock).forEach((o, k) => keep(o.lock!, k ? 'locked' : 'unlocked', { friendly_name: o.name }));
  if (house.alarm) keep(house.alarm, 'armed_home', {});
  if (house.water.valve) keep(house.water.valve, 'open', { device_class: 'water' });
  if (house.water.flow) sim.set(house.water.flow, 4.2, { unit_of_measurement: 'L/min', device_class: 'volume_flow_rate' });
}
