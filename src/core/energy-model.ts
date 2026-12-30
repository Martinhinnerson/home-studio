// The home's energy things, from Home Assistant's Energy settings and the house file (#959): the grid, each group of solar
// panels, each battery and the measured consumers, and what they read now. Pure: no DOM, no Home Assistant, so the card can
// take it as it is.
//
//   energySettings(raw)            the house file's own `energy:`
//   energySources(prefs, raw)      which entities are what: the file first, Home Assistant's settings for what it leaves out
//   energyNow(sources, states)     watts now
//
// Signs, everywhere here: the grid is plus when power comes in and minus when it goes out; panels are plus when they make
// power; a battery is plus while it charges and minus while it gives. Home Assistant's own battery sign is the other way
// round (plus while it gives), which is turned here and nowhere else.
// A value that is missing is `null`, unknown, never 0; a sum with an unknown part is unknown. Power is never worked out from
// energy (kWh).
//
// Home Assistant's `energy/get_prefs` (home-assistant/core, components/energy/data.py and websocket_api.py, read 2026-12-29):
//   newest   sources: [{resource: electricity, type: meter|production|storage|home, stat_rate, rate_config, ...}], devices
//   older    energy_sources: [{type: grid|solar|battery, stat_rate, power_config, ...}], device_consumption
//   oldest   a grid with flow_from: [...], flow_to: [...], power: [...]
// `stat_rate` of a source with a rate_config is Home Assistant's own sensor, already turned the right way: turning it once
// more by `stat_rate_inverted` would be wrong. The configured sensors are read themselves only when that one has no value.

import { rawRoofs, roofSrcPrefix } from './roof-level.ts';

// ---- the house file -------------------------------------------------------------------------------

export interface EnergySolarSpec { entity: string; roof?: string; name?: string }
export interface EnergyBatterySpec { power?: string; soc?: string; device?: string; name?: string; inverted?: boolean }
export interface EnergyGridSpec { power?: string; export?: string; price?: string; inverted?: boolean }
/** `energy:` in the house file, for a home without the Energy dashboard or to say it otherwise. */
export interface EnergySettings { grid?: EnergyGridSpec; solar?: EnergySolarSpec[]; battery?: EnergyBatterySpec[] }

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const KEYS = { grid: ['power', 'export', 'price', 'inverted'], solar: ['entity', 'roof', 'name'], battery: ['power', 'soc', 'device', 'name', 'inverted'] } as const;
const ENTITY_KEYS = ['power', 'export', 'price', 'entity', 'soc'];

/** `energy:` checked; `fail` gets what is wrong and where. */
export function energySettingsOf(v: unknown, fail: (m: string) => never): EnergySettings {
  if (!isObj(v)) return fail('energy: a mapping of grid, solar and battery');
  const other = Object.keys(v).find((k) => !Object.hasOwn(KEYS, k));
  if (other) fail(`energy has no key '${other}'; use grid, solar and battery`);
  const one = (x: unknown, kind: keyof typeof KEYS, where: string): any => {
    if (!isObj(x)) return fail(`${where}: {${KEYS[kind].join(', ')}}`);
    const out: Record<string, unknown> = {};
    for (const [k, y] of Object.entries(x)) {
      if (y === null || y === undefined) continue;
      if (!(KEYS[kind] as readonly string[]).includes(k)) fail(`${where} has no key '${k}'; use ${KEYS[kind].join(', ')}`);
      if (ENTITY_KEYS.includes(k)) { if (typeof y !== 'string' || !ENTITY.test(y)) fail(`${where}.${k} is a Home Assistant entity id like sensor.solar_power`); }
      else if (k === 'inverted') { if (typeof y !== 'boolean') fail(`${where}.inverted is true or false`); }
      else if (typeof y !== 'string' || !y.trim()) fail(`${where}.${k} is a text`);
      out[k] = y;
    }
    if (kind === 'solar' && !out.entity) fail(`${where}: needs entity (what the panels make now)`);
    if (kind === 'solar' && out.roof !== undefined && !/^.+\.solar\[\d+\]$/.test(out.roof as string)) fail(`${where}.roof is a group of solar panels, like Roof.solar[0]`);
    if (kind === 'grid' && !out.power && (out.export || out.inverted !== undefined)) fail(`${where}: export and inverted go with power`);
    if (kind === 'battery' && !out.power && !out.soc) fail(`${where}: needs power or soc`);
    return out;
  };
  const list = (k: 'solar' | 'battery') => {
    const l = v[k];
    if (l === undefined || l === null) return undefined;
    if (!Array.isArray(l)) return fail(`energy.${k}: a list`);
    return l.map((x, i) => one(x, k, `energy.${k}[${i}]`));
  };
  const out: EnergySettings = {}, solar = list('solar'), battery = list('battery');
  if (v.grid !== undefined && v.grid !== null) out.grid = one(v.grid, 'grid', 'energy.grid');
  if (solar) out.solar = solar;
  if (battery) out.battery = battery;
  return out;
}

/** The settings of a house file, or none when it has none or they cannot be read. */
export function energySettings(raw: any): EnergySettings {
  if (!isObj(raw?.energy)) return {};
  try { return energySettingsOf(raw.energy, (m) => { throw new Error(m); }); } catch { return {}; }
}

/** The groups of solar panels on the roofs: by place ("roof.roofs[0].solar[1]"), by name ("Main.solar[1]") and by entity. */
export function solarGroups(raw: any): { id: string; name?: string; entity?: string }[] {
  const out: { id: string; name?: string; entity?: string }[] = [];
  rawRoofs(raw).forEach((r, i) => (Array.isArray(r?.solar) ? r.solar : []).forEach((s: any, k: number) => out.push({
    id: `${roofSrcPrefix(raw)}[${i}].solar[${k}]`, ...(typeof r.name === 'string' ? { name: `${r.name}.solar[${k}]` } : {}), ...(typeof s?.entity === 'string' ? { entity: s.entity } : {}) })));
  return out;
}

// ---- which entities are what ----------------------------------------------------------------------

/** Power as a sum of sensors, each counted with its sign. All of them are needed. */
export type PowerSum = { entity: string; sign: 1 | -1 }[];
interface Source {
  id: string; name?: string;
  /** Ways to read the power, best first; the first with all its values counts. Empty: no power sensor, so unknown. */
  power: PowerSum[];
  /** Its meters (kWh): what it is known by, never read for power. */
  energy: string[];
}
export interface GridSource extends Source { price?: string; fixedPrice?: number; exportPrice?: string }
export interface SolarSource extends Source { /** The group of panels on the roof. */ roof?: string }
export interface BatterySource extends Source { soc?: string; /** kWh. */ capacity?: number; device?: string }
export interface ConsumerSource extends Source { /** The id of the consumer whose reading already has this one in it. */ inside?: string }
export interface EnergySources { grid: GridSource[]; solar: SolarSource[]; battery: BatterySource[]; consumers: ConsumerSource[] }

const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const texts = (...v: unknown[]): string[] => [...new Set(v.map(text).filter((x): x is string => !!x))];
const objects = (v: unknown): Record<string, any>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const number = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** The ways to read a grid's or a battery's power. `out`: the sign of what Home Assistant counts as plus. */
function powerOf(s: Record<string, any>, out: 1 | -1): PowerSum[] {
  const back = -out as 1 | -1, c = isObj(s.rate_config) ? s.rate_config : isObj(s.power_config) ? s.power_config : {};
  const from = text(c.stat_rate_from), to = text(c.stat_rate_to), inverted = text(c.stat_rate_inverted), rate = text(s.stat_rate);
  const ways: PowerSum[] = [];
  if (rate && rate !== inverted) ways.push([{ entity: rate, sign: out }]);
  const plain = text(c.stat_rate);
  if (plain && plain !== rate) ways.push([{ entity: plain, sign: out }]);
  if (inverted) ways.push([{ entity: inverted, sign: back }]);
  if (from && to) ways.push([{ entity: from, sign: out }, { entity: to, sign: back }]);
  // a battery by direction: what is not named is none, as Home Assistant has it; what is named and has no value is unknown
  const flows: PowerSum = [];
  for (const [k, sign] of [['stat_rate_from_grid', back], ['stat_rate_from_solar', back], ['stat_rate_to_home', out], ['stat_rate_to_grid', out]] as const) {
    const entity = text(c[k]);
    if (entity) flows.push({ entity, sign });
  }
  if (flows.some((f) => f.sign === out) && flows.some((f) => f.sign === back)) ways.push(flows);
  return ways;
}

/** A grid in the oldest form as the newer ones have it: entries of its lists belong together by their place. */
function gridsOf(s: Record<string, any>): Record<string, any>[] {
  if (!Array.isArray(s.flow_from) && !Array.isArray(s.flow_to) && !Array.isArray(s.power)) return [s];
  const from = objects(s.flow_from), to = objects(s.flow_to), power = objects(s.power);
  return Array.from({ length: Math.max(from.length, to.length, power.length) }, (_, i) => ({
    ...from[i], stat_energy_to: to[i]?.stat_energy_to, entity_energy_price_export: to[i]?.entity_energy_price,
    stat_rate: power[i]?.stat_rate, power_config: power[i]?.power_config }));
}

/** What Home Assistant's Energy settings say. Anything not understood is left out. */
export function sourcesFromPrefs(prefs: unknown): EnergySources {
  const out: EnergySources = { grid: [], solar: [], battery: [], consumers: [] };
  if (!isObj(prefs)) return out;
  const TYPES: Record<string, string> = { meter: 'grid', production: 'solar', storage: 'battery' };
  const list = Array.isArray(prefs.sources)
    ? objects(prefs.sources).filter((s) => s.resource === 'electricity').map((s) => ({ ...s, type: TYPES[s.type] } as Record<string, any>))
    : objects(prefs.energy_sources);
  for (const s of list) {
    const name = text(s.name), named = name ? { name } : {};
    const add = <T extends Source>(to: T[], x: Omit<T, 'id'>) => {
      const id = x.energy[0] ?? x.power[0]?.[0]?.entity;
      if (id) to.push({ id, ...x } as T);
    };
    if (s.type === 'grid') for (const g of gridsOf(s)) {
      const price = text(g.entity_energy_price), fixedPrice = number(g.number_energy_price), exportPrice = text(g.entity_energy_price_export);
      add(out.grid, { ...named, power: powerOf(g, 1), energy: texts(g.stat_energy_from, g.stat_energy_to), ...(price ? { price } : fixedPrice !== undefined ? { fixedPrice } : {}), ...(exportPrice ? { exportPrice } : {}) });
    } else if (s.type === 'solar') {
      const rate = text(s.stat_rate);
      add(out.solar, { ...named, power: rate ? [[{ entity: rate, sign: 1 }]] : [], energy: texts(s.stat_energy_from) });
    } else if (s.type === 'battery') {
      const soc = text(s.stat_soc), capacity = number(s.capacity);
      add(out.battery, { ...named, power: powerOf(s, -1), energy: texts(s.stat_energy_from, s.stat_energy_to, s.stat_energy_from_grid, s.stat_energy_from_solar, s.stat_energy_to_home, s.stat_energy_to_grid),
        ...(soc ? { soc } : {}), ...(capacity !== undefined ? { capacity } : {}) });
    }
  }
  const devices = Array.isArray(prefs.devices) ? objects(prefs.devices).filter((d) => d.resource === 'electricity') : objects(prefs.device_consumption);
  for (const d of devices) {
    const id = text(d.stat_consumption), rate = text(d.stat_rate), inside = text(d.included_in_stat), name = text(d.name);
    if (id) out.consumers.push({ id, ...(name ? { name } : {}), power: rate ? [[{ entity: rate, sign: 1 }]] : [], energy: [id], ...(inside ? { inside } : {}) });
  }
  return out;
}

const uses = (s: Source, entity: string | undefined) => !!entity && (s.energy.includes(entity) || s.power.some((w) => w.some((p) => p.entity === entity)));

/** Which entities are what in this home. A part the house file gives (grid, solar or battery) is as the file says, so that
 *  nothing is counted twice; what it leaves out comes from Home Assistant's settings, also the price or the charge of what
 *  is plainly the same thing. Without either, panels with an entity of their own and the fuse box's sensor count. */
export const energySources = (prefs: unknown, raw: any = {}): EnergySources => sourcesInHouse(sourcesFromPrefs(prefs), raw);

/** The same for settings already read (the snapshot's `energy`), which are left as they are. */
export function sourcesInHouse(prefs: EnergySources | null | undefined, raw: any = {}): EnergySources {
  const out: EnergySources = { grid: [...prefs?.grid ?? []], solar: (prefs?.solar ?? []).map((s) => ({ ...s })), battery: [...prefs?.battery ?? []], consumers: [...prefs?.consumers ?? []] }, file = energySettings(raw), groups = solarGroups(raw);
  const box = text(raw?.grid?.sensor);
  if (file.grid) {
    const g = file.grid, sign = g.inverted ? -1 : 1, was = out.grid[0];
    const power: PowerSum[] = g.power ? [[{ entity: g.power, sign }, ...(g.export ? [{ entity: g.export, sign: -1 as const }] : [])]] : was?.power ?? [];
    const price = g.price ? { price: g.price } : was?.price ? { price: was.price } : was?.fixedPrice !== undefined ? { fixedPrice: was.fixedPrice } : {};
    const only: GridSource = { id: g.power ?? was?.id ?? 'grid', power, energy: was?.energy ?? [], ...(was?.name ? { name: was.name } : {}), ...price, ...(was?.exportPrice ? { exportPrice: was.exportPrice } : {}) };
    // without a power sensor of its own the file only adds to what the settings have, however many connections those are
    out.grid = g.power || !was ? [only] : [only, ...out.grid.slice(1)];
  } else if (box && !out.grid.some((g) => g.power.length)) {
    if (out.grid.length) { if (out.grid.length === 1) out.grid[0] = { ...out.grid[0]!, power: [[{ entity: box, sign: 1 }]] }; }
    else out.grid = [{ id: box, power: [[{ entity: box, sign: 1 }]], energy: [] }];
  }
  if (file.solar) {
    out.solar = file.solar.map((s) => ({ id: s.entity, ...(s.name ? { name: s.name } : {}), power: [[{ entity: s.entity, sign: 1 as const }]], energy: [], ...(s.roof ? { roof: groups.find((g) => g.name === s.roof)?.id ?? s.roof } : {}) }));
  } else if (!out.solar.length) {
    out.solar = [...new Set(groups.map((g) => g.entity).filter((x): x is string => !!x))].map((entity) => ({ id: entity, power: [[{ entity, sign: 1 as const }]], energy: [] }));
  }
  for (const s of out.solar) { const g = s.roof ? undefined : groups.find((x) => uses(s, x.entity)); if (g) s.roof = g.id; }
  if (file.battery) {
    const was = out.battery;
    out.battery = file.battery.map((b) => {
      const same = was.find((x) => uses(x, b.power) || (!!b.soc && x.soc === b.soc)), soc = b.soc ?? same?.soc, name = b.name ?? same?.name;
      return { id: b.power ?? b.soc!, ...(name ? { name } : {}), power: b.power ? [[{ entity: b.power, sign: b.inverted ? -1 as const : 1 as const }]] : same?.power ?? [], energy: same?.energy ?? [],
        ...(soc ? { soc } : {}), ...(same?.capacity !== undefined ? { capacity: same.capacity } : {}), ...(b.device ? { device: b.device } : {}) };
    });
  }
  return out;
}

/** Every entity whose state energyNow reads: what a page has to follow besides the house's own. */
export const energyEntities = (s: EnergySources): string[] => texts(
  ...[...s.grid, ...s.solar, ...s.battery, ...s.consumers].flatMap((x) => x.power.flatMap((w) => w.map((p) => p.entity))),
  ...s.grid.flatMap((g) => [g.price, g.exportPrice]), ...s.battery.map((b) => b.soc)).filter((x) => ENTITY.test(x)).sort();

// ---- what they read now ---------------------------------------------------------------------------

export interface EnergyState { state: string; attributes?: Record<string, unknown>; last_updated?: string; last_reported?: string }
/** ok; stale: the last known value, but not from now; unknown: no value. `at`: when the newest part of it was set. */
export interface Freshness { state: 'ok' | 'stale' | 'unknown'; at: string | null }
export interface Reading { /** Watts; null: unknown. */ w: number | null; freshness: Freshness }
export interface Price { /** In `unit` (say SEK/kWh); null: unknown. */ value: number | null; unit: string | null; freshness: Freshness }
export interface EnergyNow {
  /** Plus in, minus out. null: this home names no grid connection. */
  grid: (Reading & { price?: Price }) | null;
  /** Plus: what they make. */
  solar: (Reading & { id: string; name: string; roof?: string })[];
  /** Plus while charging. `soc` in percent. */
  battery: (Reading & { id: string; name: string; soc?: number | null; device?: string })[];
  consumers: (Reading & { id: string; name: string; inside?: string })[];
  /** What the home uses: the grid and the panels, less what goes into the batteries. */
  home: Reading;
  /** What the home uses beyond the consumers that are not inside another. With a consumer unknown it is unknown too, and
   *  `atMost` is all that is left to share. `missing`: the ids whose power is not known. */
  unaccounted: Reading & { atMost: number | null; missing: string[] };
}
export interface NowOptions { now?: number; /** The connection is up and current; false: every value is an old one. */ live?: boolean; staleMs?: number }

/** A sensor that has said nothing else for this long is taken for silent, unless it says 0 (panels at night do). */
export const STALE_MS = 15 * 60_000;
const WATTS: Record<string, number> = { mW: 1e-3, W: 1, kW: 1e3, MW: 1e6, GW: 1e9 };
const NONE: Freshness = { state: 'unknown', at: null };

/** A state's number, or null: '', 'unknown', 'unavailable' and anything else that is no number are not 0. */
function numeric(s: EnergyState | undefined | null): number | null {
  if (!s || typeof s.state !== 'string' || !/^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(s.state)) return null;
  const n = Number(s.state);
  return Number.isFinite(n) ? n : null;
}
/** Adds without the dust of binary fractions. */
const tidy = (n: number) => Math.round(n * 1000) / 1000 + 0;

export function energyNow(sources: EnergySources, states: Readonly<Record<string, EnergyState | undefined>>, o: NowOptions = {}): EnergyNow {
  const now = o.now ?? Date.now(), staleMs = o.staleMs ?? STALE_MS;
  const get = (id: string) => (Object.hasOwn(states, id) ? states[id] : undefined);
  const fresh = (s: EnergyState, value: number, ages: boolean): Freshness => {
    const at = s.last_reported ?? s.last_updated ?? null, t = at ? Date.parse(at) : NaN;
    return { state: o.live === false || (ages && value !== 0 && now - t > staleMs) ? 'stale' : 'ok', at };
  };
  /** One sensor in watts. Without a unit of power it is not known what it says. */
  const watts = (id: string): Reading => {
    const s = get(id), n = numeric(s), unit = String(s?.attributes?.unit_of_measurement ?? '');
    if (n === null || !Object.hasOwn(WATTS, unit)) return { w: null, freshness: NONE };
    return { w: n * WATTS[unit]!, freshness: fresh(s!, n, true) };
  };
  /** A sum of readings, each with its sign; unknown when any of them is. */
  const total = (parts: { r: Reading; sign: 1 | -1 }[]): Reading => {
    if (!parts.length || parts.some((p) => p.r.w === null)) return { w: null, freshness: NONE };
    const at = parts.map((p) => p.r.freshness.at).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
    return { w: tidy(parts.reduce((n, p) => n + p.sign * p.r.w!, 0)), freshness: { state: parts.some((p) => p.r.freshness.state === 'stale') ? 'stale' : 'ok', at } };
  };
  const read = (s: Source): Reading => {
    for (const way of s.power) { const r = total(way.map((p) => ({ r: watts(p.entity), sign: p.sign }))); if (r.w !== null) return r; }
    return { w: null, freshness: NONE };
  };
  const nameOf = (s: Source) => s.name ?? [...s.power.flat().map((p) => p.entity), ...s.energy].map((id) => text(get(id)?.attributes?.friendly_name)).find(Boolean) ?? s.id;
  const plus = (r: Reading) => ({ r, sign: 1 as const });

  let grid: EnergyNow['grid'] = null;
  if (sources.grid.length) {
    grid = total(sources.grid.map((g) => plus(read(g))));
    const priced = sources.grid.find((g) => g.price !== undefined || g.fixedPrice !== undefined);
    if (priced?.price) {
      const s = get(priced.price), value = numeric(s);
      grid.price = { value, unit: text(s?.attributes?.unit_of_measurement) ?? null, freshness: value === null ? NONE : fresh(s!, value, false) };
    } else if (priced) grid.price = { value: priced.fixedPrice!, unit: null, freshness: { state: 'ok', at: null } };
  }
  const solar = sources.solar.map((s) => ({ id: s.id, name: nameOf(s), ...read(s), ...(s.roof ? { roof: s.roof } : {}) }));
  const battery = sources.battery.map((b) => {
    const s = b.soc ? get(b.soc) : undefined, n = numeric(s), unit = s?.attributes?.unit_of_measurement;
    return { id: b.id, name: nameOf(b), ...read(b), ...(b.soc ? { soc: n !== null && unit === '%' && n >= 0 && n <= 100 ? n : null } : {}), ...(b.device ? { device: b.device } : {}) };
  });
  const consumers = sources.consumers.map((c) => ({ id: c.id, name: nameOf(c), ...read(c), ...(c.inside ? { inside: c.inside } : {}) }));

  const flows = [...(grid ? [plus(grid)] : []), ...solar.map(plus), ...battery.map((r) => ({ r, sign: -1 as const }))];
  const home: Reading = grid ? total(flows) : { w: null, freshness: NONE };          // no grid named: what comes in is not known
  // a consumer inside another is in the other's reading already; a parent that is not there, or a ring, leaves it on its own
  const parent = new Map(consumers.map((c) => [c.id, c.inside]));
  const onTop = (id: string) => {
    const seen = new Set([id]);
    for (let p = parent.get(id); p !== undefined && parent.has(p); p = parent.get(p)) { if (seen.has(p)) return true; seen.add(p); }
    const p = parent.get(id);
    return p === undefined || !parent.has(p);
  };
  const top = consumers.filter((c) => onTop(c.id)), known = top.filter((c) => c.w !== null);
  const missing = [...(grid && grid.w === null ? sources.grid.filter((g) => read(g).w === null).map((g) => g.id) : []), ...[...solar, ...battery, ...top].filter((x) => x.w === null).map((x) => x.id)];
  const rest = total([plus(home), ...known.map((r) => ({ r, sign: -1 as const }))]);
  const whole = known.length === top.length;
  return { grid, solar, battery, consumers, home, unaccounted: { ...(whole ? rest : { w: null, freshness: NONE }), atMost: rest.w, missing } };
}
