// Made-up Home Assistant states for pictures of the card (#396): `preview --states FILE`. The file is a scenario file
// (core/scenario.ts: states, date, start; its timeline and expectations are left alone and reported), where a state may also
// be {state, attributes} and `weather` is one of Render's four. The states go into Render's own simulated source
// (app/render-sim.ts), so what the file leaves out is as Render starts: lamps off, doors closed, blinds up, 21 °C.
// Pure: no files, no clock, no network, and never Home Assistant.
import { SimulatedStates } from '../app/render-sim.ts';
import { SUN, WEATHERS, type Weather } from '../app/sim-weather.ts';
import type { Twin } from '../viewer/contract.ts';
import { clock } from '../core/automation-draft.ts';
import { readScenario } from '../core/scenario.ts';

/** What `preview --shot` takes (card-shots.ts parseShot). */
export const SHOT_KINDS = 'all | outdoor | floor:ID | room:KEY (or FLOOR/KEY) | item:ID | view:ID | camera:FLOOR:x,y,z,tx,ty,tz[,FOV]';

export interface CardStates {
  states: Record<string, { state: string; attributes?: Record<string, unknown> }>;
  date?: string; minutes?: number; weather?: Weather;
  /** Parts of the file a still picture does not use. */
  ignored: string[];
}
export interface BadState { entity: string; why: string }
export class CardStatesError extends Error {
  constructor(message: string, readonly bad: BadState[] = []) { super(message); this.name = 'CardStatesError'; }
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const domain = (e: string) => e.slice(0, e.indexOf('.'));

/** A states file as parsed YAML or JSON. Throws CardStatesError; every unusable state is named at once. */
export function readCardStates(v: unknown, name: string): CardStates {
  if (!isObj(v)) throw new CardStatesError(`${name}: a states file is a mapping with states: {entity: state}`);
  const odd = Object.keys(v).filter((k) => !['title', 'description', 'date', 'start', 'until', 'sun', 'states', 'weather', 'timeline', 'expect'].includes(k));
  if (odd.length) throw new CardStatesError(`${name}: unknown key ${odd.join(', ')} (states, date, start, weather)${odd.some((k) => ENTITY.test(k)) ? '; entities go under states:' : ''}`);
  let s;
  try { s = readScenario(v, name); } catch (e) { throw new CardStatesError((e as Error).message); }
  const out: CardStates = { states: {}, ignored: ['until', 'sun', 'timeline', 'expect'].filter((k) => v[k] !== undefined) };
  if (s.date) out.date = s.date;
  if (v.start !== undefined) {
    const [day, time] = s.start.includes('T') ? s.start.split('T') as [string, string] : [undefined, s.start];
    const minutes = Math.floor(clock(time) / 60);
    if (!(minutes >= 0 && minutes < 1440)) throw new CardStatesError(`${name}: start '${s.start}' is not a time of day`);
    out.minutes = minutes;
    if (day) out.date = day;
  }
  if (out.date && new Date(out.date + 'T00:00Z').toJSON()?.slice(0, 10) !== out.date) throw new CardStatesError(`${name}: there is no date ${out.date}`);
  if (v.weather !== undefined) {
    if (!WEATHERS.includes(v.weather)) throw new CardStatesError(`${name}: weather is ${WEATHERS.join(', ')}, not '${String(v.weather).slice(0, 40)}'`);
    out.weather = v.weather;
  }
  const bad: BadState[] = [];
  for (const [entity, x] of Object.entries(v.states ?? {})) {
    const state = isObj(x) ? x.state : x;
    if (!ENTITY.test(entity)) bad.push({ entity, why: 'not an entity id (domain.name, small letters)' });
    else if (state === null || state === undefined || typeof state === 'object' || String(state).trim() === '') bad.push({ entity, why: 'has no state' });
    else if (isObj(x) && x.attributes !== undefined && !isObj(x.attributes)) bad.push({ entity, why: 'attributes is a mapping' });
    else if (isObj(x) && Object.keys(x).some((k) => k !== 'state' && k !== 'attributes')) bad.push({ entity, why: `takes state and attributes, not ${Object.keys(x).filter((k) => k !== 'state' && k !== 'attributes').join(', ')}` });
    else out.states[entity] = { state: s.states[entity]!, ...(isObj(x) && x.attributes ? { attributes: x.attributes } : {}) };
  }
  refuse(name, bad);
  return out;
}

function refuse(name: string, bad: BadState[]): void {
  if (bad.length) throw new CardStatesError(`${name}: ${bad.map((b) => `${b.entity} ${b.why}`).join('; ')}`, bad);
}

const ON_OFF = ['on', 'off'], COVER = ['open', 'closed', 'opening', 'closing'];
/** The states a domain has in Home Assistant, where the viewer draws them; other domains take any. */
const WORDS: Record<string, readonly string[]> = {
  light: ON_OFF, switch: ON_OFF, fan: ON_OFF, input_boolean: ON_OFF, binary_sensor: ON_OFF, cover: COVER, valve: COVER,
  media_player: ['off', 'on', 'idle', 'playing', 'paused', 'standby', 'buffering'],
  lock: ['locked', 'unlocked', 'locking', 'unlocking', 'open', 'opening', 'jammed'],
  sun: ['above_horizon', 'below_horizon'],
  weather: ['clear-night', 'cloudy', 'exceptional', 'fog', 'hail', 'lightning', 'lightning-rainy', 'partlycloudy', 'pouring', 'rainy', 'snowy', 'snowy-rainy', 'sunny', 'windy', 'windy-variant'],
};
/** Attributes the viewer reads as numbers, with their range. */
const NUMBERS: Record<string, Record<string, [number, number]>> = {
  cover: { current_position: [0, 100], current_tilt_position: [0, 100] },
  light: { brightness: [0, 255], color_temp_kelvin: [1000, 20000], min_color_temp_kelvin: [1000, 20000], max_color_temp_kelvin: [1000, 20000] },
  sun: { elevation: [-90, 90], azimuth: [0, 360] },
  weather: { cloud_coverage: [0, 100], temperature: [-90, 60], wind_speed: [0, 400], wind_bearing: [0, 360] },
};
const MEASURED = ['temperature', 'humidity', 'power', 'energy', 'battery', 'illuminance'];

/** Sensors the viewer reads a number from. */
function numeric(twin: Twin): Set<string> {
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : []);
  return new Set([...rows(twin.rooms).flatMap((r) => [r.temperature, r.humidity]), ...rows(twin.power).map((p) => p.sensor), (twin.grid as any)?.sensor]
    .filter((e): e is string => typeof e === 'string'));
}

function whyBad(entity: string, state: string, a: Record<string, unknown>, numbers: Set<string>): string | null {
  const d = domain(entity);
  for (const [k, [lo, hi]] of Object.entries(NUMBERS[d] ?? {})) {
    if (a[k] !== undefined && !(typeof a[k] === 'number' && (a[k] as number) >= lo && (a[k] as number) <= hi)) return `${k} is a number from ${lo} to ${hi}, not '${String(a[k])}'`;
  }
  const rgb = a.rgb_color;
  if (d === 'light' && rgb !== undefined && !(Array.isArray(rgb) && rgb.length === 3 && rgb.every((x) => typeof x === 'number' && x >= 0 && x <= 255))) return 'rgb_color is three numbers from 0 to 255';
  for (const [k, n] of [['rgbw_color', 4], ['rgbww_color', 5]] as const) {
    const c = a[k];
    if (d === 'light' && c !== undefined && !(Array.isArray(c) && c.length === n && c.every((x) => typeof x === 'number' && x >= 0 && x <= 255))) return `${k} is ${n === 4 ? 'four' : 'five'} numbers from 0 to 255`;
  }
  if (state === 'unavailable' || state === 'unknown') return null;
  const words = WORDS[d];
  if (words && !words.includes(state)) return `cannot be '${state}' (${words.join(', ')})${d === 'cover' && Number.isFinite(Number(state)) ? `; half open is {state: open, attributes: {current_position: 50}}` : ''}`;
  if (d === 'cover' && a.current_position !== undefined && (state === 'open' || state === 'closed') && (state === 'closed') !== (a.current_position === 0)) return `is ${state} at current_position ${String(a.current_position)} (0 is closed)`;
  if (d === 'sensor' && (numbers.has(entity) || a.unit_of_measurement !== undefined || MEASURED.includes(String(a.device_class))) && !Number.isFinite(Number(state))) return `is measured, so its state is a number, not '${state}'`;
  return null;
}

export interface CardPlace { latitude: number; longitude: number; timeZone?: string }

/** Render's simulated source with the file's states in it. `bound`: the entities the house names. `unknown`: entities
 *  in the file the house does not use, which change nothing in the picture. Throws CardStatesError for states the
 *  viewer could not show as written. */
export function cardSource(twin: Twin, bound: Iterable<string>, place: CardPlace, file: CardStates | null, name = 'states', today = new Date()): { sim: SimulatedStates; unknown: string[]; ignored: string[] } {
  const sim = new SimulatedStates(twin, place, today), known = new Set(bound), numbers = numeric(twin), ignored = [...file?.ignored ?? []];
  sim.update({ ...(file?.date ? { date: file.date } : {}), ...(file?.minutes !== undefined ? { minutes: file.minutes } : {}), ...(file?.weather ? { weather: file.weather } : {}) });
  // stamped again at the file's date and time, or the layers would call them old
  for (const [id, s] of Object.entries(sim.snapshot())) if (id !== SUN && domain(id) !== 'weather') sim.set(id, s.state, s.attributes);
  // what Render has no control for is off, not missing
  for (const id of known) if (!sim.state(id) && ['light', 'switch', 'fan', 'input_boolean', 'binary_sensor', 'media_player'].includes(domain(id))) sim.set(id, 'off', {});
  const bad: BadState[] = [], unknown: string[] = [];
  for (const [entity, x] of Object.entries(file?.states ?? {})) {
    const d = domain(entity), given = { ...x.attributes };
    const why = whyBad(entity, x.state, given, numbers);
    if (why) { bad.push({ entity, why }); continue; }
    if (d !== 'weather' && entity !== SUN && !known.has(entity)) { unknown.push(entity); continue; }
    if (given.entity_picture !== undefined) { delete given.entity_picture; ignored.push(`${entity} entity_picture`); }   // a picture made here fetches nothing
    const base = { ...sim.state(entity)?.attributes };
    if (d === 'cover') {
      delete base.current_position; delete base.current_tilt_position;
      const p = given.current_position ?? (x.state === 'open' ? 100 : x.state === 'closed' ? 0 : undefined);
      if (p !== undefined) Object.assign(base, { current_position: p, current_tilt_position: p });
    }
    // the viewer takes the first weather entity: the file's own replaces the simulated one
    if (d === 'weather') for (const id of Object.keys(sim.snapshot())) if (domain(id) === 'weather' && id !== entity && !file!.states[id]) { Object.assign(base, sim.state(id)!.attributes); sim.remove(id); }
    sim.set(entity, x.state, { ...base, ...given });
  }
  refuse(name, bad);
  return { sim, unknown, ignored };
}
