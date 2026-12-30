// The energy picture with its price, from the states a page has (#960, #963): the one way Studio's Live and the Home
// Assistant card make it. Pure.
import type { EnergySources, EnergyState } from './energy-model.ts';
import { energyPicture, type EnergyPicture } from './energy-picture.ts';
import { joinPrices, priceStrip, pricesFrom, type PricePicture, type PricePoint } from './price-strip.ts';
import { parseRead } from './response-services.ts';

type PriceNow = { value: number | null; unit: string | null; stale?: boolean } | null;
/** The price part: now from the sensor, ahead from the answers. */
export function pricePicture(now: PriceNow, points: PricePoint[], at: number, timeZone?: string): PricePicture | undefined {
  if (!now) return undefined;                                                   // a fixed price or none: nothing to choose by
  const strip = points.length ? priceStrip(points, at, { ...(timeZone ? { timeZone } : {}) }) : null;
  return { now: now.value, unit: now.unit, ...(now.stale ? { stale: true } : {}), ...(strip ?? {}), ...(timeZone ? { timeZone } : {}) };
}

/** The price sensor of these sources, if they have one. */
export const priceSensor = (sources: EnergySources): string | null => sources.grid.find((g) => g.price !== undefined || g.fixedPrice !== undefined)?.price ?? null;

/** The prices in these answers (by readKey) as one list, for a price sensor that says `value` in `unit`. */
export const pricesOf = (answers: Iterable<readonly [string, unknown]>, now: number, value: number | null, unit: string | null): PricePoint[] =>
  joinPrices([...answers].flatMap(([key, a]) => { const r = parseRead(key); return r ? [pricesFrom(r.service, a, unit)] : []; }), now, value);

export interface ShownOptions {
  now: number; timeZone?: string | undefined;
  /** the connection is up and current */
  live: boolean;
  staleMs?: number;
  /** the prices ahead, for what the sensor says now */
  ahead(value: number | null, unit: string | null): PricePoint[];
}
export function shownEnergy(sources: EnergySources, states: Readonly<Record<string, EnergyState | undefined>>, o: ShownOptions): EnergyPicture {
  const p = energyPicture(sources, states, { now: o.now, live: o.live, ...(o.staleMs !== undefined ? { staleMs: o.staleMs } : {}) }), sensor = priceSensor(sources);
  if (sensor) {
    const x = Object.hasOwn(states, sensor) ? states[sensor] : undefined, u = x?.attributes?.unit_of_measurement, unit = typeof u === 'string' && u ? u : null;
    const n = x && /^\s*[-+]?[\d.]+(e[-+]?\d+)?\s*$/i.test(x.state) ? Number(x.state) : NaN, value = Number.isFinite(n) ? n : null;
    const price = pricePicture({ value, unit, stale: !o.live }, o.ahead(value, unit), o.now, o.timeZone);
    if (price) p.price = price;
  }
  return p;
}
