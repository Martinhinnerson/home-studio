// Switchable digital twin layers (roadmap E4, task #242): what each layer shows, from the states alone. Pure data
// and functions (no three.js, no DOM), so tests run them directly and both hosts (the HA card and Home Studio's
// Render/Live view) share them through the viewer's setLayers().
//
// Rules every layer keeps: a value is only ever a sensor's own reading, placed where that sensor is (its room); nothing
// is interpolated between sensors and a room without a sensor shows nothing. Every value carries its unit and the time
// Home Assistant last heard of it, and unavailable, unknown and stale readings are said as such, never hidden or guessed.
//
// Layers so far: lighting, temperature, availability, problems (problems.ts, #395), energy (energy-flow.ts, #960), robots (robots.ts, #949), network (network-layer.ts, #968), people (people-layer.ts, #967),
// air quality, security, water and occupancy (air-quality.ts, security.ts, water.ts, occupancy.ts, #970). Still to come: maintenance.

import { normalise, type Freshness } from '../core/capabilities.ts';
import type { TwinLayer } from './contract.ts';

export type { TwinLayer };

/** Every layer the viewer can switch, in menu order. */
export const TWIN_LAYERS: readonly TwinLayer[] = ['lighting', 'temperature', 'availability', 'problems', 'energy', 'robots', 'network', 'people', 'air_quality', 'security', 'water', 'occupancy'];
/** Planned layers (not switchable yet). */
export const PLANNED_LAYERS = ['maintenance'] as const;
/** On unless a host says otherwise: the lamps glow as they are, and a robot that says where it is is shown there (a
 *  house without one has no such layer, #949); people likewise, but not in a guest's or shared view (#967); the other
 *  layers are opt-in. */
export const DEFAULT_LAYERS: readonly TwinLayer[] = ['lighting', 'robots', 'people'];
/** A reading not heard of for this long is stale (6 hours; a host may pass its own). */
export const STALE_AFTER_MS = 6 * 3600e3;

/** Layers that colour whole floors or the whole picture: two at once could not be told apart, so one is on at a time. */
export const TINT_LAYERS: readonly TwinLayer[] = ['temperature', 'energy', 'air_quality', 'occupancy'];
/** The wanted layers with at most one of TINT_LAYERS: the one asked for last (not in `was`), else the last in menu order. */
export function oneTint(want: readonly TwinLayer[], was: readonly TwinLayer[] = []): TwinLayer[] {
  const all = TINT_LAYERS.filter((l) => want.includes(l)), fresh = all.filter((l) => !was.includes(l)), keep = (fresh.length ? fresh : all).at(-1);
  return want.filter((l) => l === keep || !TINT_LAYERS.includes(l));
}

/** Known layer ids only, each once, in menu order. Anything else is dropped. */
export function layerList(ids: unknown): TwinLayer[] {
  const want = new Set(Array.isArray(ids) ? ids.map(String) : []);
  return TWIN_LAYERS.filter((l) => want.has(l));
}

export interface ReadState {
  state?: unknown;
  attributes?: Record<string, unknown> | null;
  last_changed?: string | null;
  last_updated?: string | null;
  last_reported?: string | null;
}
export type States = Readonly<Record<string, ReadState | undefined>>;

export interface FreshnessOptions {
  /** The connection is stale or disconnected: the last states are shown, marked as such. */
  connectionStale?: boolean;
  /** With `now`: a reading older than this is stale (default STALE_AFTER_MS). 0 or less: never by age. */
  staleAfterMs?: number;
  now?: number;
}

/** When Home Assistant last heard of the entity: last_reported, else last_updated, else last_changed (ISO), or null. */
export function updatedAt(raw: ReadState | null | undefined): string | null {
  if (!raw) return null;
  for (const t of [raw.last_reported, raw.last_updated, raw.last_changed]) if (typeof t === 'string' && Number.isFinite(Date.parse(t))) return t;
  return null;
}

/** ok, unavailable, unknown (also: missing, empty) or stale (the connection, or not heard of for too long). */
export function freshness(raw: ReadState | null | undefined, o: FreshnessOptions = {}): Freshness {
  const state = raw && raw.state != null ? String(raw.state) : '';
  if (!raw || state === 'unknown' || state === '') return 'unknown';
  if (state === 'unavailable') return 'unavailable';
  if (o.connectionStale) return 'stale';
  const limit = o.staleAfterMs ?? STALE_AFTER_MS, at = updatedAt(raw);
  if (limit > 0 && o.now != null && at && o.now - Date.parse(at) > limit) return 'stale';
  return 'ok';
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------------------------------------- temperature

export interface TemperatureRoom { key: string; floor: string; label?: string; name?: string; temperature?: string | null; area?: string | null }
export type Areas = Readonly<Record<string, { temperature_entity_id?: string | null } | undefined>>;

export interface TemperatureReading {
  room: string;
  floor: string;
  label: string;
  /** The sensor read: the room's own, else its Home Assistant area's temperature sensor. */
  entity: string;
  /** The sensor's reading; kept while stale (the last one heard), null when unavailable, unknown or not a number. */
  value: number | null;
  /** The sensor's unit_of_measurement, else the house's unit, else '°'. */
  unit: string;
  updated: string | null;
  freshness: Freshness;
}

/** One reading per room that has a temperature sensor (its own or its area's). A room without one is left out:
 *  its value is never guessed from its neighbours. */
export function roomTemperatures(rooms: readonly TemperatureRoom[], states: States, areas: Areas = {}, o: FreshnessOptions & { unit?: string } = {}): TemperatureReading[] {
  const out: TemperatureReading[] = [];
  for (const r of rooms) {
    const entity = r.temperature || (r.area ? areas[r.area]?.temperature_entity_id : null);
    if (!entity) continue;
    const raw = states[entity];
    let f = freshness(raw, o);
    const v = f === 'ok' || f === 'stale' ? num(raw!.state) : null;
    if (v == null && (f === 'ok' || f === 'stale')) f = 'unknown';     // a state that is no number is no reading
    const u = raw?.attributes?.unit_of_measurement;
    out.push({ room: r.key, floor: r.floor, label: r.label || r.name || r.key, entity, value: v,
      unit: typeof u === 'string' && u ? u : o.unit || '°', updated: updatedAt(raw), freshness: f });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- availability

export interface AvailabilityMark { entity: string; name: string; freshness: Exclude<Freshness, 'ok'>; updated: string | null }

/** Domains that are no device (the sun, the weather): never marked. */
const NOT_DEVICES = new Set(['sun', 'weather', 'zone', 'person']);

/** The entities (those the house binds) that are unavailable, unknown or stale, in the order given. */
export function availabilityMarks(entities: Iterable<string>, states: States, o: FreshnessOptions = {}): AvailabilityMark[] {
  const out: AvailabilityMark[] = [], seen = new Set<string>();
  for (const e of entities) {
    if (!e || seen.has(e) || NOT_DEVICES.has(e.split('.')[0]!)) continue;
    seen.add(e);
    const raw = states[e], f = freshness(raw, o);
    if (f === 'ok') continue;
    const n = raw?.attributes?.friendly_name;
    out.push({ entity: e, name: typeof n === 'string' && n ? n : e, freshness: f, updated: updatedAt(raw) });
  }
  return out;
}

/** A problem found elsewhere (the spatial troubleshooter, #267): its entities, the shared incident they belong to, a short reason. */
export interface ProblemInput { entities: readonly string[]; incident?: string | null; reason?: string | null }
export interface ProblemMark { entity: string; name: string; freshness: Freshness; updated: string | null; incident: string | null; reason: string | null }

/** Marks for the entities a troubleshooting report names, each with its incident (so a viewer can draw one outage as one group).
 *  Unlike availabilityMarks it also marks entities that report fine (low battery, weak signal); their freshness stays `ok`.
 *  An entity named by several problems keeps the first; one that has an incident wins over one without. */
export function problemMarks(problems: readonly ProblemInput[], states: States, o: FreshnessOptions = {}): ProblemMark[] {
  const by = new Map<string, ProblemMark>();
  for (const p of problems) for (const e of p.entities) {
    if (!e) continue;
    const raw = states[e], n = raw?.attributes?.friendly_name;
    const m: ProblemMark = { entity: e, name: typeof n === 'string' && n ? n : e, freshness: freshness(raw, o), updated: updatedAt(raw), incident: p.incident ?? null, reason: p.reason ?? null };
    const had = by.get(e);
    if (!had || (!had.incident && m.incident)) by.set(e, m);
  }
  return [...by.values()];
}

/** The marks grouped by incident (key null: no shared incident), largest group first, then by key. */
export function groupByIncident(marks: readonly ProblemMark[]): { incident: string | null; marks: ProblemMark[] }[] {
  const g = new Map<string | null, ProblemMark[]>();
  for (const m of marks) (g.get(m.incident) ?? g.set(m.incident, []).get(m.incident)!).push(m);
  return [...g].map(([incident, ms]) => ({ incident, marks: ms })).sort((a, b) => b.marks.length - a.marks.length || String(a.incident).localeCompare(String(b.incident)));
}

// ---------------------------------------------------------------------------------------------- lighting

export interface LampReading {
  entity: string;
  /** 0..1, how bright the lamp is drawn (0 when off, unavailable or unknown; the last level while stale). */
  level: number;
  color?: [number, number, number];
  /** a white of this temperature, not a colour */
  kelvin?: number;
  effect?: string;
  freshness: Freshness;
  updated: string | null;
}

/** A lamp as the lighting layer draws it (the E3 catalogue's light kind), or dark when the layer is off. */
export function lampReading(entity: string, raw: ReadState | null | undefined, on: boolean, o: FreshnessOptions = {}): LampReading {
  const f = freshness(raw, o);
  const v = normalise('light', raw as never, { connectionStale: o.connectionStale });
  const lit = on && (f === 'ok' || f === 'stale') && v.visual === 'on';
  return { entity, level: lit ? v.level : 0, ...(lit && v.color && { color: v.color }), ...(lit && v.kelvin && { kelvin: v.kelvin }), ...(lit && v.effect && { effect: v.effect }), freshness: f, updated: updatedAt(raw) };
}

// ---------------------------------------------------------------------------------------------- time

export type Age = { n: number; unit: 's' | 'min' | 'h' | 'd' };

/** How long ago `iso` was, rounded down to its largest unit; null without a time (or one in the future by more than a minute). */
export function age(iso: string | null | undefined, now: number): Age | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t) || t - now > 60e3) return null;
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return { n: s, unit: 's' };
  if (s < 3600) return { n: Math.floor(s / 60), unit: 'min' };
  if (s < 86400) return { n: Math.floor(s / 3600), unit: 'h' };
  return { n: Math.floor(s / 86400), unit: 'd' };
}
