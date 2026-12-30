// Render (#79): the simulated state source. Made-up states for everything the draft's twin binds
// (lamps, doors and windows, motion, temperatures, leaks) plus sun.sun and a weather entity, in Home
// Assistant's state shape, behind the viewer contract's StateSource. It never contacts Home
// Assistant: every state comes from the controls in the Render panel. Status is always 'simulated'.

import { FakeStateSource } from '../viewer/fakes.ts';
import type { EntityState, Twin } from '../viewer/contract.ts';
import { sunPosition, zonedTime } from '../core/solar.ts';
import { simName } from './sim-things.ts';
import { SUN, type Weather } from './sim-weather.ts';


export const WEATHER = 'weather.forecast_home';

/** What the twin binds, by kind (the panel lists these; the source holds a state for each). */
export interface SimEntities {
  lamps: { entity: string; label: string; floor: string }[];
  openings: { entity: string; label: string; kind: 'door' | 'window' | 'slide'; floor: string }[];
  motion: { entity: string; label: string; floor: string }[];
  temperatures: { entity: string; label: string; floor: string }[];
  leaks: { entity: string; label: string; floor: string }[];
  /** window coverings on cover entities (#479) */
  covers: { entity: string; label: string; floor: string }[];
  /** what cameras see (#969), and the cameras themselves */
  sees: { entity: string; label: string; text: string; floor: string }[];
  cameras: { entity: string; label: string; floor: string }[];
  /** TVs, speakers, machines and the like (#836): switched by a tap */
  devices: { entity: string; label: string; floor: string; kind: string; progress?: string; remaining?: string }[];
}

/** The twin's device kinds a tap may switch in the simulation (not the car or the mower). */
const TAPPABLE = new Set(['screen', 'speaker', 'turntable', 'running', 'charger', 'water', 'heat', 'heatpump']);

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === 'object') : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nice = (entity: string) => simName(entity) ?? entity.replace(/^[a-z_]+\./, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function simEntities(twin: Twin): SimEntities {
  const seen = new Set<string>();
  const once = <T extends { entity: string }>(list: T[]): T[] => list.filter((x) => x.entity && !seen.has(x.entity) && seen.add(x.entity));
  const rooms = new Map(rows(twin.rooms).map((r) => [str(r.key), str(r.label) || str(r.key)]));
  return {
    lamps: once(rows(twin.lamps).flatMap((l) => (l.main ? [l.main, l.entity] : [l.entity]).map((e) => ({ entity: str(e), label: nice(str(e)), floor: str(l.floor) })))),
    openings: once(rows(twin.devices).filter((d) => d.kind === 'door' || d.kind === 'window' || d.kind === 'slide')
      .map((d) => ({ entity: str(d.entity), label: str(d.object).replace(/^(Door|Window) /, '').replace(d.kind === 'slide' ? / door \d+$/ : /$^/, '') || nice(str(d.entity)), kind: d.kind as 'door' | 'window' | 'slide', floor: str(d.floor) }))
      .concat(rows(twin.contacts).map((c) => ({ entity: str(c.entity), label: nice(str(c.entity)), kind: 'window' as const, floor: str(c.floor) })))),
    motion: once(rows(twin.motion).map((m) => ({ entity: str(m.entity), label: rooms.get(str(m.room)) || nice(str(m.entity)), floor: str(m.floor) }))),
    temperatures: once(rows(twin.rooms).filter((r) => typeof r.temperature === 'string')
      .map((r) => ({ entity: str(r.temperature), label: str(r.label) || str(r.key), floor: str(r.floor) }))),
    leaks: once(rows(twin.leaks).map((l) => ({ entity: str(l.entity), label: nice(str(l.entity)), floor: str(l.floor) }))),
    covers: once(rows(twin.devices).filter((d) => d.kind === 'covering').map((d) => ({ entity: str(d.entity), label: nice(str(d.entity)), floor: str(d.floor) }))),
    sees: once(rows(twin.cameras).flatMap((c) => (Array.isArray(c.detect) ? c.detect as [string, string][] : [])
      .map(([entity, text]) => ({ entity, label: str(c.name) || nice(str(c.entity) || entity), text, floor: str(c.floor) })))),
    cameras: once(rows(twin.cameras).map((c) => ({ entity: str(c.entity), label: str(c.name) || nice(str(c.entity)), floor: str(c.floor) }))),
    devices: once(rows(twin.devices).filter((d) => TAPPABLE.has(str(d.kind))).map((d) => ({ entity: str(d.entity), label: nice(str(d.entity)), floor: str(d.floor), kind: str(d.kind),
      ...(str(d.progress) ? { progress: str(d.progress) } : {}), ...(str(d.remaining) ? { remaining: str(d.remaining) } : {}) }))),
  };
}

/** What a made-up lamp shows (#964): its own light, a white, or a colour; and an effect. */
export interface SimLight { light: 'own' | 'white' | 'colour'; kelvin: number; rgb: [number, number, number]; effect: string }
export const SIM_EFFECTS = ['', 'colorloop', 'candle', 'breathe'] as const;

export interface SimSettings {
  /** Minutes after local midnight on `date`. */
  minutes: number;
  date: string;                 // YYYY-MM-DD, local
  weather: Weather;
  wind: number;                 // m/s
  bearing: number;              // where the wind comes from, degrees clockwise from north
}

/** A simulated print: three hours long, and one after another from 13:00 on the simulated clock (#981). */
const PRINT = { from: 13 * 60, minutes: 180 };

const WX: Record<Weather, { cloud: number; temp: number }> = {
  clear: { cloud: 5, temp: 18 }, cloudy: { cloud: 90, temp: 12 }, rain: { cloud: 100, temp: 9 }, snow: { cloud: 100, temp: -3 },
};

/** The simulated StateSource the Render panel drives. */
export class SimulatedStates extends FakeStateSource {
  readonly entities: SimEntities;
  settings: SimSettings;

  constructor(twin: Twin, readonly place: { latitude: number; longitude: number; timeZone?: string }, start = new Date()) {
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
    for (const c of e.covers) this.setCover(c.entity, 100, c.label);
    for (const c of e.sees) this.set(c.entity, 'off', { friendly_name: c.label, device_class: 'motion' });
    for (const c of e.cameras) this.set(c.entity, 'idle', { friendly_name: c.label });
    for (const d of e.devices) this.set(d.entity, d.kind === 'charger' ? 'disconnected' : d.kind === 'battery' ? 64 : d.kind === 'inverter' ? 'on' : 'off', { friendly_name: d.label });
    for (const d of e.devices) if (d.progress) this.set(d.entity, 'on', { friendly_name: d.label });   // a printer prints
    this.print();
    this.applySky();
  }

  /** The simulated clock: the chosen date and time of day (the viewer's `now`). */
  now = (): Date => new Date(zonedTime(this.settings.date, this.settings.minutes,
    this.place.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone));

  /** A made-up state is made at the simulated clock's time, so the twin layers' ages and staleness (#242) read sensibly. */
  override set(entity_id: string, state: string | number, attributes?: Record<string, unknown>, at?: string): EntityState {
    return super.set(entity_id, state, attributes, at ?? (this.settings ? this.now().toISOString() : undefined));
  }

  /** Change the sky settings and send sun.sun and the weather again. */
  update(s: Partial<SimSettings>): void {
    this.settings = { ...this.settings, ...s };
    this.print();
    this.applySky();
  }

  /** How far each printer that is on has got, by the simulated clock. */
  private print(): void {
    const done = (((this.settings.minutes - PRINT.from) % PRINT.minutes) + PRINT.minutes) % PRINT.minutes;
    for (const d of this.entities.devices) {
      if (!d.progress) continue;
      // linked to the progress itself: the number is the state, and there is nothing else to switch
      const on = d.progress === d.entity || this.isOn(d.entity);
      this.set(d.progress, on ? Math.round((done / PRINT.minutes) * 100) : 0, { friendly_name: d.label, unit_of_measurement: '%' });
      if (d.remaining) this.set(d.remaining, on ? PRINT.minutes - done : 0, { friendly_name: d.label, unit_of_measurement: 'min' });
    }
  }
  /** Called after the clock or the weather changed: what else follows the made-up day (the home's energy, #960). */
  onSky: (() => void) | null = null;

  private applySky(): void {
    const at = this.now(), sun = sunPosition(at, this.place.latitude, this.place.longitude);
    const iso = at.toISOString();
    const elevation = Math.round(sun.elevation * 100) / 100, azimuth = Math.round(sun.azimuth * 100) / 100;
    this.set(SUN, elevation > 0 ? 'above_horizon' : 'below_horizon', { elevation, azimuth, rising: sun.azimuth < 180, friendly_name: 'Sun' }, iso);
    const w = this.settings.weather, wx = WX[w];
    const cond = w === 'clear' ? (elevation > -2 ? 'sunny' : 'clear-night') : w === 'rain' ? 'rainy' : w === 'snow' ? 'snowy' : 'cloudy';
    this.set(WEATHER, cond, { cloud_coverage: wx.cloud, temperature: wx.temp, temperature_unit: '°C', wind_speed: this.settings.wind,
      wind_speed_unit: 'm/s', wind_bearing: this.settings.bearing, friendly_name: 'Simulated weather' }, iso);
    this.onSky?.();
  }

  /** Move a window covering: `position` 0 closed .. 100 open; its slats close and open with it. */
  setCover(entity: string, position: number, name = this.snapshot()[entity]?.attributes?.friendly_name): void {
    this.set(entity, position > 0 ? 'open' : 'closed', { friendly_name: name, current_position: position, current_tilt_position: position });
  }

  /** Turn one entity (a lamp, door, window, motion or leak sensor) on or off. */
  toggle(entity: string, on: boolean): void {
    const cur = this.snapshot()[entity];
    if (!cur || cur.state === (on ? 'on' : 'off')) return;
    this.set(entity, on ? 'on' : 'off', cur.attributes);
    this.print();
  }

  /** The light of one lamp, as Home Assistant would say it (light/const.py); choosing it lights the lamp. */
  setLight(entity: string, l: SimLight): void {
    const cur = this.state(entity);
    if (!cur) return;
    const { color_mode: _m, color_temp_kelvin: _k, rgb_color: _c, effect: _e, ...rest } = cur.attributes as Record<string, unknown>;
    const own = l.light === 'white' ? { color_mode: 'color_temp', color_temp_kelvin: l.kelvin } : l.light === 'colour' ? { color_mode: 'rgb', rgb_color: [...l.rgb] } : {};
    this.set(entity, 'on', { ...rest, ...own, ...(l.effect ? { effect: l.effect } : {}) });
  }

  light(entity: string): SimLight {
    const a = this.state(entity)?.attributes as Record<string, any> ?? {};
    return { light: a.color_mode === 'color_temp' ? 'white' : a.color_mode === 'rgb' ? 'colour' : 'own', kelvin: a.color_temp_kelvin ?? 2700,
      rgb: a.rgb_color ?? [255, 0, 0], effect: SIM_EFFECTS.includes(a.effect) ? a.effect : '' };
  }

  /** May a tap switch it? */
  tappable(entity: string): boolean {
    const e = this.entities;
    return !!this.state(entity) && [e.lamps, e.openings, e.covers, e.devices].some((l) => l.some((x) => x.entity === entity));
  }

  isOn(entity: string): boolean {
    return !['off', 'disconnected', 'closed', 'unavailable', undefined].includes(this.state(entity)?.state);
  }

  /** On or off, in the words of the thing's kind: a TV or speaker plays, a radiator heats, a car charges. */
  turn(entity: string, on: boolean): void {
    const cur = this.state(entity), kind = this.entities.devices.find((d) => d.entity === entity)?.kind;
    if (!cur) return;
    const playing = kind === 'screen' || kind === 'speaker' || kind === 'turntable';
    const state = kind === 'charger' ? (on ? 'connected_charging' : 'disconnected') : playing && entity.startsWith('media_player.') ? (on ? 'playing' : 'off') : on ? 'on' : 'off';
    const extra = kind === 'heat' ? { hvac_action: on ? 'heating' : 'off' } : {};
    this.set(entity, state, { ...cur.attributes, ...extra });
    this.print();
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
