// What the viewer's power flow is told (#960): plain numbers, names and entity ids, made from energyNow. Pure, so the
// Home Assistant card can make the same picture. `null` is unknown everywhere here and is shown as unknown, never as 0.
import { energyNow, type ConsumerSource, type EnergySources, type EnergyState, type Freshness, type NowOptions } from './energy-model.ts';
import type { PricePicture } from './price-strip.ts';

/** Watts; null: unknown. `stale`: the last known value, not one from now. */
export interface PictureReading { w: number | null; stale?: boolean }
export interface PictureThing extends PictureReading {
  id: string; name: string;
  /** The sensors behind it: a tap on its line opens the first; the thing in the house bound to one of them is it. */
  entities: string[];
}
export interface EnergyPicture {
  /** Plus: bought. Minus: sold. null: the home names no grid connection. */
  grid: (PictureReading & { entities: string[] }) | null;
  /** What they make. `roof`: the group of panels on the roof (its `src` in the model). `peak`: the most they can make, W. */
  solar: (PictureThing & { roof?: string; peak?: number })[];
  /** Plus: charging. Minus: giving. `soc`: percent. `device`: the battery's id in the house. */
  battery: (PictureThing & { soc?: number | null; device?: string })[];
  /** What the panels make and what goes into the batteries, all together. null when the home has none. */
  made: PictureReading | null;
  stored: PictureReading | null;
  /** made + bought = used + stored + sold. */
  used: PictureReading;
  /** Those not inside another one, and what none of them measures; `atMost`: with one of them unknown, all that is left. */
  consumers: PictureThing[];
  other: PictureReading & { atMost?: number | null };
  /** The electricity price now and ahead (#963). */
  price?: PricePicture;
}

/** The home's own consumers (`power:` on a floor), for a home whose Energy settings name none with a power sensor. */
export function withHouseConsumers(sources: EnergySources, raw: any): EnergySources {
  if (sources.consumers.some((c) => c.power.length)) return sources;
  const own: ConsumerSource[] = [], seen = new Set<string>();
  for (const f of Array.isArray(raw?.floors) ? raw.floors : []) for (const p of Array.isArray(f?.power) ? f.power : []) {
    if (typeof p?.sensor !== 'string' || seen.has(p.sensor)) continue;
    seen.add(p.sensor);
    own.push({ id: p.sensor, ...(typeof p.label === 'string' ? { name: p.label } : {}), power: [[{ entity: p.sensor, sign: 1 }]], energy: [] });
  }
  return own.length ? { ...sources, consumers: own } : sources;
}

/** Sensors do not all speak at the same moment, so a sum may be a little below 0. More than this, and it is not known. */
const SLACK = 50;
const reading = (r: { w: number | null; freshness: Freshness }): PictureReading => ({ w: r.w, ...(r.w !== null && r.freshness.state === 'stale' ? { stale: true } : {}) });
/** A sum that cannot be below 0. */
const atLeast0 = (r: PictureReading): PictureReading => (r.w === null || r.w >= 0 ? r : r.w >= -SLACK ? { ...r, w: 0 } : { w: null });
const sum = (list: PictureReading[]): PictureReading | null => (!list.length ? null
  : list.some((x) => x.w === null) ? { w: null } : { w: Math.round(list.reduce((n, x) => n + x.w!, 0) * 1000) / 1000, ...(list.some((x) => x.stale) ? { stale: true } : {}) });

export function energyPicture(sources: EnergySources, states: Readonly<Record<string, EnergyState | undefined>>, o: NowOptions = {}): EnergyPicture {
  const now = energyNow(sources, states, o);
  const entities = (s: { power: { entity: string }[][] }, ...more: (string | undefined)[]) => [...new Set([...s.power.flat().map((p) => p.entity), ...more.filter((x): x is string => !!x)])];
  const thing = (r: { id: string; name: string; w: number | null; freshness: Freshness }, s: { power: { entity: string }[][] }, ...more: (string | undefined)[]): PictureThing =>
    ({ id: r.id, name: r.name, ...reading(r), entities: entities(s, ...more) });
  const solar = now.solar.map((r, i) => ({ ...thing(r, sources.solar[i]!), ...(r.roof ? { roof: r.roof } : {}) }));
  const battery = now.battery.map((r, i) => ({ ...thing(r, sources.battery[i]!, sources.battery[i]!.soc), ...(r.soc !== undefined ? { soc: r.soc } : {}), ...(r.device ? { device: r.device } : {}) }));
  const ids = new Set(now.consumers.map((c) => c.id));
  const consumers = now.consumers.flatMap((r, i) => (r.inside && ids.has(r.inside) ? [] : [thing(r, sources.consumers[i]!)]));
  const used = atLeast0(reading(now.home)), u = now.unaccounted;
  const other = used.w === null ? { w: null } : atLeast0(reading(u)), atMost = used.w === null ? null : atLeast0({ w: u.atMost }).w;
  return {
    grid: now.grid ? { ...reading(now.grid), entities: [...new Set(sources.grid.flatMap((g) => entities(g)))] } : null,
    solar, battery, made: sum(solar), stored: sum(battery), used, consumers,
    other: { ...other, ...(other.w === null && atMost !== null ? { atMost } : {}) },
  };
}
