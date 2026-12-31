// Live, Simulated (#960, #963): a made-up day for the home's energy sensors, by the simulated sun, clock and weather. The
// battery takes what the panels leave over, gives it back in the evening, and the grid does the rest, so everything adds up.
// It never contacts Home Assistant. Only for a house whose file names energy sensors or a fuse box.
import { energySources, solarGroups, type EnergySources } from '../core/energy-model.ts';
import { withHouseConsumers } from '../core/energy-picture.ts';
import type { PricePoint } from '../core/price-strip.ts';
import { rawRoofs } from '../core/roof-level.ts';
import { SOLAR_PANEL } from '../core/solar-panels.ts';
import { sunPosition } from '../core/solar.ts';
import type { SimulatedStates } from './render-sim.ts';

export interface SimEnergyNow { grid: number; solar: number; battery: number; soc: number; home: number; consumers: number[]; price: number }

const HOUR = 3_600_000;
const bump = (h: number, at: number, wide: number) => Math.exp(-(((h - at) / wide) ** 2));
/** A price for the time of day, per kWh: dear in the morning and the evening, cheap at night and at noon. */
export const simPrice = (hour: number): number => Math.round((0.6 + 0.9 * bump(hour, 8, 1.8) + 1.3 * bump(hour, 18.5, 2) - 0.35 * bump(hour, 13, 2.2) - 0.25 * bump(hour, 3, 2.5)) * 1000) / 1000;

/** The rated watts of each of the house's groups of panels, by the group's place (200 W a square metre when it does not say). */
function ratedPanels(raw: any): Map<string, number> {
  const each = rawRoofs(raw).flatMap((r) => (Array.isArray(r?.solar) ? r.solar : [])), n = (v: unknown, d: number) => (typeof v === 'number' && v > 0 ? v : d);
  return new Map(solarGroups(raw).map((g, i) => {
    const s = each[i] ?? {}, [w, l] = Array.isArray(s.panel) ? s.panel : SOLAR_PANEL;
    return [g.id, n(s.rows, 2) * n(s.columns, 4) * n(s.peak_w, n(w, SOLAR_PANEL[0]) * n(l, SOLAR_PANEL[1]) * 200)];
  }));
}

/** The day at one moment. `sun`: its height in degrees; `clear`: 0 overcast to 1; `most`: what the panels give with the
 *  sun overhead. Watts, signs as energy-model.ts has them. */
export function simEnergyAt(o: { hour: number; sun: number; clear: number; solar: boolean; battery: boolean; consumers: number; most?: number }): SimEnergyNow {
  const w = (n: number) => Math.round(n / 10) * 10;
  const solar = o.solar && o.sun > 0 ? w((o.most ?? 5200) * Math.sin((o.sun * Math.PI) / 180) ** 1.15 * (0.2 + 0.8 * o.clear)) : 0;
  const consumers = Array.from({ length: o.consumers }, (_, i) => w(120 + 900 * bump(o.hour, [18, 7.5, 12, 20][i % 4]!, 1.6 + (i % 3) * 0.5)));
  const home = consumers.reduce((a, b) => a + b, 0) + w(280 + 500 * bump(o.hour, 18.5, 2.5) + 250 * bump(o.hour, 7, 1.5));
  const over = solar - home;
  // full towards the evening, down to a fifth in the small hours
  const soc = !o.battery ? 0 : Math.round(o.hour < 6 ? 25 : o.hour < 16 ? 25 + 65 * ((o.hour - 6) / 10) : Math.max(20, 90 - 9 * (o.hour - 16)));
  const battery = !o.battery ? 0 : over > 0 ? w(Math.min(over * 0.45, 2500)) : o.hour >= 16 && o.hour < 23.5 ? -w(Math.min(-over, 2000)) : 0;
  return { solar, home, battery, soc, consumers, grid: home + battery - solar, price: simPrice(o.hour) };
}

/** Keeps the energy sensors of `raw` in the simulated states: call again when the clock, the weather or the house changes. */
export function simEnergy(sim: SimulatedStates, raw: any): EnergySources | null {
  const s = withHouseConsumers(energySources(null, raw), raw);
  if (!s.grid.length && !s.solar.length && !s.battery.length) return null;
  const at = sim.now(), sun = sunPosition(at, sim.place.latitude, sim.place.longitude).elevation;
  // panels drawn on the roofs give what their number can; any that are not drawn share alike, of a made-up 5.2 kW
  const rated = ratedPanels(raw), watts = s.solar.map((x) => (x.roof && rated.get(x.roof)) || 0), all = watts.every((x) => x > 0), sum = watts.reduce((a, b) => a + b, 0);
  const e = simEnergyAt({ ...(all && sum && { most: 0.85 * sum }), hour: sim.settings.minutes / 60, sun, clear: { clear: 1, cloudy: 0.25, rain: 0.1, snow: 0.1 }[sim.settings.weather], solar: !!s.solar.length, battery: !!s.battery.length, consumers: s.consumers.length });
  const put = (id: string, value: number, unit: string, device_class: string) => sim.set(id, value, { friendly_name: sim.state(id)?.attributes.friendly_name ?? id.replace(/^\w+\./, '').replace(/_/g, ' '), unit_of_measurement: unit, device_class });
  const power = (way: { entity: string; sign: 1 | -1 }[] | undefined, w: number) => way?.forEach((p) => put(p.entity, way.length === 1 ? p.sign * w : Math.max(0, p.sign * w), 'W', 'power'));
  power(s.grid[0]?.power[0], e.grid);
  const shares = watts.map((x) => Math.floor(e.solar * (all ? x / sum : 1 / watts.length)));
  if (shares.length) shares[0]! += e.solar - shares.reduce((a, b) => a + b, 0);
  s.solar.forEach((x, i) => power(x.power[0], shares[i]!));
  s.battery.forEach((x, i) => { power(x.power[0], i ? 0 : e.battery); if (x.soc) put(x.soc, e.soc, '%', 'battery'); });
  s.consumers.forEach((x, i) => power(x.power[0], e.consumers[i]!));
  if (s.grid[0]?.price) put(s.grid[0].price, e.price, 'EUR/kWh', 'monetary');
  return s;
}

/** The made-up prices of the simulated day and the next. `midnight`: when the day began. */
export const simPrices = (midnight: number): PricePoint[] => Array.from({ length: 48 }, (_, i) => ({ start: midnight + i * HOUR, end: midnight + (i + 1) * HOUR, price: simPrice((i % 24) + 0.001) }));
