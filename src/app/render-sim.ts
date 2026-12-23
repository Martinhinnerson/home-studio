// Render (#79): the simulated state source. Made-up states for everything the draft's twin binds
// (lamps, doors and windows, motion, temperatures, leaks) plus sun.sun and a weather entity, in Home
// Assistant's state shape, behind the viewer contract's StateSource. It never contacts Home
// Assistant: every state comes from the controls in the Render panel. Status is always 'simulated'.

import { FakeStateSource } from '../viewer/fakes.ts';
import type { EntityState, Twin } from '../viewer/contract.ts';

export type Weather = 'clear' | 'cloudy' | 'rain' | 'snow';
export const WEATHERS: Weather[] = ['clear', 'cloudy', 'rain', 'snow'];

export const SUN = 'sun.sun';
export const WEATHER = 'weather.forecast_home';

/** What the twin binds, by kind (the panel lists these; the source holds a state for each). */
export interface SimEntities {
  lamps: { entity: string; label: string; floor: string }[];
  openings: { entity: string; label: string; kind: 'door' | 'window' | 'slide'; floor: string }[];
  motion: { entity: string; label: string; floor: string }[];
  temperatures: { entity: string; label: string; floor: string }[];
  leaks: { entity: string; label: string; floor: string }[];
}

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === 'object') : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nice = (entity: string) => entity.replace(/^[a-z_]+\./, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function simEntities(twin: Twin): SimEntities {
  const seen = new Set<string>();
  const once = <T extends { entity: string }>(list: T[]): T[] => list.filter((x) => x.entity && !seen.has(x.entity) && seen.add(x.entity));
  const rooms = new Map(rows(twin.rooms).map((r) => [str(r.key), str(r.label) || str(r.key)]));
  return {
    lamps: once(rows(twin.lamps).map((l) => ({ entity: str(l.entity), label: nice(str(l.entity)), floor: str(l.floor) }))),
    openings: once(rows(twin.devices).filter((d) => d.kind === 'door' || d.kind === 'window' || d.kind === 'slide')
      .map((d) => ({ entity: str(d.entity), label: str(d.object).replace(/^(Door|Window) /, '').replace(d.kind === 'slide' ? / door \d+$/ : /$^/, '') || nice(str(d.entity)), kind: d.kind as 'door' | 'window' | 'slide', floor: str(d.floor) }))),
    motion: once(rows(twin.motion).map((m) => ({ entity: str(m.entity), label: rooms.get(str(m.room)) || nice(str(m.entity)), floor: str(m.floor) }))),
    temperatures: once(rows(twin.rooms).filter((r) => typeof r.temperature === 'string')
      .map((r) => ({ entity: str(r.temperature), label: str(r.label) || str(r.key), floor: str(r.floor) }))),
    leaks: once(rows(twin.leaks).map((l) => ({ entity: str(l.entity), label: nice(str(l.entity)), floor: str(l.floor) }))),
  };
}

/** Where the sun is (degrees): elevation above the horizon, azimuth clockwise from north (NOAA's
 *  approximation; good to a fraction of a degree, plenty for a preview). */
export function sunPosition(at: Date, latitude: number, longitude: number): { elevation: number; azimuth: number } {
  const rad = Math.PI / 180;
  const jd = at.getTime() / 86400000 + 2440587.5, t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m * rad) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * m * rad) * (0.019993 - 0.000101 * t) + Math.sin(3 * m * rad) * 0.000289;
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * rad);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos((125.04 - 1934.136 * t) * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad));
  const y = Math.tan((eps / 2) * rad) ** 2;
  const eqt = 4 / rad * (y * Math.sin(2 * l0 * rad) - 2 * e * Math.sin(m * rad) + 4 * e * y * Math.sin(m * rad) * Math.cos(2 * l0 * rad)
    - 0.5 * y * y * Math.sin(4 * l0 * rad) - 1.25 * e * e * Math.sin(2 * m * rad));
  const minutes = at.getUTCHours() * 60 + at.getUTCMinutes() + at.getUTCSeconds() / 60;
  const ha = ((minutes + eqt + 4 * longitude) / 4 - 180) * rad;
  const lat = latitude * rad;
  const cosZ = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const zen = Math.acos(Math.max(-1, Math.min(1, cosZ)));
  let az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) / rad + 180;
  az = ((az % 360) + 360) % 360;
  return { elevation: 90 - zen / rad, azimuth: az };
}

export interface SimSettings {
  /** Minutes after local midnight on `date`. */
  minutes: number;
  date: string;                 // YYYY-MM-DD, local
  weather: Weather;
  wind: number;                 // m/s
  bearing: number;              // where the wind comes from, degrees clockwise from north
}

const WX: Record<Weather, { cloud: number; temp: number }> = {
  clear: { cloud: 5, temp: 18 }, cloudy: { cloud: 90, temp: 12 }, rain: { cloud: 100, temp: 9 }, snow: { cloud: 100, temp: -3 },
};

/** The simulated StateSource the Render panel drives. */
export class SimulatedStates extends FakeStateSource {
  readonly entities: SimEntities;
  settings: SimSettings;

  constructor(twin: Twin, readonly place: { latitude: number; longitude: number }, start = new Date()) {
    super({}, { status: 'simulated' });
    this.entities = simEntities(twin);
    const d = start;
    this.settings = {
      minutes: 14 * 60,
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      weather: 'clear', wind: 3, bearing: 225,
    };
    const e = this.entities;
    for (const l of e.lamps) this.set(l.entity, 'off', { friendly_name: l.label });
    for (const o of e.openings) this.set(o.entity, 'off', { friendly_name: o.label, device_class: o.kind === 'window' ? 'window' : 'door' });
    for (const m of e.motion) this.set(m.entity, 'off', { friendly_name: m.label, device_class: 'motion' });
    for (const t of e.temperatures) this.set(t.entity, 21, { friendly_name: t.label, unit_of_measurement: '°C', device_class: 'temperature' });
    for (const l of e.leaks) this.set(l.entity, 'off', { friendly_name: l.label, device_class: 'moisture' });
    this.applySky();
  }

  /** The simulated clock: the chosen date and time of day (the viewer's `now`). */
  now = (): Date => {
    const [y, m, d] = this.settings.date.split('-').map(Number);
    const t = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0);
    t.setMinutes(this.settings.minutes);
    return t;
  };

  /** A made-up state is made at the simulated clock's time, so the twin layers' ages and staleness (#242) read sensibly. */
  override set(entity_id: string, state: string | number, attributes?: Record<string, unknown>, at?: string): EntityState {
    return super.set(entity_id, state, attributes, at ?? (this.settings ? this.now().toISOString() : undefined));
  }

  /** Change the sky settings and send sun.sun and the weather again. */
  update(s: Partial<SimSettings>): void {
    this.settings = { ...this.settings, ...s };
    this.applySky();
  }

  private applySky(): void {
    const at = this.now(), sun = sunPosition(at, this.place.latitude, this.place.longitude);
    const iso = at.toISOString();
    const elevation = Math.round(sun.elevation * 100) / 100, azimuth = Math.round(sun.azimuth * 100) / 100;
    this.set(SUN, elevation > 0 ? 'above_horizon' : 'below_horizon', { elevation, azimuth, rising: sun.azimuth < 180, friendly_name: 'Sun' }, iso);
    const w = this.settings.weather, wx = WX[w];
    const cond = w === 'clear' ? (elevation > -2 ? 'sunny' : 'clear-night') : w === 'rain' ? 'rainy' : w === 'snow' ? 'snowy' : 'cloudy';
    this.set(WEATHER, cond, { cloud_coverage: wx.cloud, temperature: wx.temp, temperature_unit: '°C', wind_speed: this.settings.wind,
      wind_speed_unit: 'm/s', wind_bearing: this.settings.bearing, friendly_name: 'Simulated weather' }, iso);
  }

  /** Turn one entity (a lamp, door, window, motion or leak sensor) on or off. */
  toggle(entity: string, on: boolean): void {
    const cur = this.snapshot()[entity];
    if (!cur || cur.state === (on ? 'on' : 'off')) return;
    this.set(entity, on ? 'on' : 'off', cur.attributes);
  }

  setAll(list: { entity: string }[], on: boolean): void {
    for (const x of list) this.toggle(x.entity, on);
  }

  setNumber(entity: string, value: number): void {
    const cur = this.snapshot()[entity];
    if (cur) this.set(entity, value, cur.attributes);
  }

  state(entity: string): EntityState | undefined {
    return this.snapshot()[entity];
  }
}
