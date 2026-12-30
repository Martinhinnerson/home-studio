// The Home Assistant services Home Studio may ask for an answer (#951): a robot's map, route and place, and electricity
// prices. Pure, and shared by the dev server and the Home Assistant card. This is a list of its own, next to READ_ONLY
// and CONTROL_SERVICES in src/ha/client.ts: a service is here only when it does nothing but answer. Nothing that starts,
// moves, plans or changes anything may ever be added (`plan_route`, `fetch_mow_path`, `start_*`, `set_*`, ...).
//
// Two checks, and a refusal at either sends nothing:
//   planRead(house, request)       the house file names this entity as the source of this kind of data
//   responseMessage(...)           the service, its fields and their values are on the list; the message is built anew from
//                                  checked text, so nothing else of what the caller gave can reach Home Assistant
//
// Each of these services is registered with SupportsResponse.ONLY (read in the sources 2026-12-29), and Home Assistant
// itself refuses `return_response` for a service that gives no answer.

import { boundEntity } from './installs.ts';

type Field = 'entity' | 'date' | 'datetime' | 'config-entry';
export interface ResponseService {
  /** The fields it is sent with: all of them, and no others. */
  fields: Readonly<Record<string, Field>>;
  /** robot: about the entity itself, named by a device's `track`. price: of the integration behind `energy.grid.price`. */
  of: 'robot' | 'price';
  /** The domain the house's entity has. */
  entity: 'lawn_mower' | 'vacuum' | 'sensor';
  /** Does asking make the robot do some work (report, answer over the network)? It never moves for it. */
  wakes: boolean;
  /** At most this often, however many pages look. */
  everyMs: number;
  /** May also be asked of a robot in its dock: once when a page that shows it opens, and not again within this time (#952). */
  dockedMs?: number;
}

const MIN = 60_000;
/** Everything that may be asked. Sources: Mammotion-HA services.py; home-assistant/core roborock, ecovacs, nordpool, tibber. */
export const RESPONSE_SERVICES: Readonly<Record<string, ResponseService>> = {
  // areas, obstacles, dock. An online mower also reports its place for the next 5 minutes, so not more often than that needs,
  // and in its dock, where the map is all there is to see, twice a day at most
  'mammotion.get_geojson': { fields: { entity_id: 'entity' }, of: 'robot', entity: 'lawn_mower', wakes: true, everyMs: 4.5 * MIN, dockedMs: 12 * 60 * MIN },
  // the planned route, as the integration already holds it
  'mammotion.get_mow_path_geojson': { fields: { entity_id: 'entity' }, of: 'robot', entity: 'lawn_mower', wakes: false, everyMs: 5 * MIN },
  // what is left of the planned route, or on some models the way driven; it also asks the mower for newer numbers
  'mammotion.get_mow_progress_geojson': { fields: { entity_id: 'entity' }, of: 'robot', entity: 'lawn_mower', wakes: true, everyMs: MIN },
  // map and room names, as the integration already holds them
  'roborock.get_maps': { fields: { entity_id: 'entity' }, of: 'robot', entity: 'vacuum', wakes: false, everyMs: 30 * MIN },
  // {x, y}: fetches the map anew each time
  'roborock.get_vacuum_current_position': { fields: { entity_id: 'entity' }, of: 'robot', entity: 'vacuum', wakes: true, everyMs: MIN / 2 },
  // sends the robot its "where are you" command (the shape of the answer is the robot's own and not confirmed)
  'ecovacs.raw_get_positions': { fields: { entity_id: 'entity' }, of: 'robot', entity: 'vacuum', wakes: true, everyMs: MIN / 2 },
  // {area: [{start, end, price}]} for one day
  'nordpool.get_prices_for_date': { fields: { config_entry: 'config-entry', date: 'date' }, of: 'price', entity: 'sensor', wakes: false, everyMs: 60 * MIN },
  // {prices: {home: [{start_time, price}]}} for one day
  'tibber.get_prices': { fields: { start: 'datetime', end: 'datetime' }, of: 'price', entity: 'sensor', wakes: false, everyMs: 60 * MIN },
};

/** The listed service of a name, or null: own keys only, so 'constructor' and the like are no service. */
export const responseService = (name: unknown): ResponseService | null =>
  (typeof name === 'string' && Object.hasOwn(RESPONSE_SERVICES, name) ? RESPONSE_SERVICES[name] : null);

const ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (s: string) => { const t = Date.parse(`${s}T00:00:00Z`); return DAY.test(s) && Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; };
/** One value, as plain text. A list, 'all', a comma list, a template or an object is none of these. */
const fits: Record<Field, (v: string, s: ResponseService) => boolean> = {
  entity: (v, s) => v.length <= 255 && ENTITY.test(v) && v.startsWith(s.entity + '.'),
  date: (v) => realDay(v),
  datetime: (v) => / 00:00:00$/.test(v) && realDay(v.slice(0, -9)),
  'config-entry': (v) => /^[A-Za-z0-9]{8,64}$/.test(v),
};

export interface ResponseMessage { type: 'call_service'; domain: string; service: string; service_data: Record<string, string>; return_response: true }

/** The one message that may be sent for a listed service, or why not. The card sends it with `hass.callWS`. A user who is
 *  not an administrator needs the right to the entity, as for its state. */
export function responseMessage(domain: unknown, service: unknown, data: unknown): ResponseMessage | { refused: string } {
  const spec = typeof domain === 'string' && typeof service === 'string' ? responseService(`${domain}.${service}`) : null;
  if (!spec) return { refused: 'this service is not one that may be read' };
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { refused: 'the data must be an object' };
  const given = Reflect.ownKeys(data), wanted = Object.keys(spec.fields);
  if (given.length !== wanted.length || given.some((k) => typeof k !== 'string' || !Object.hasOwn(spec.fields, k))) return { refused: `it takes ${wanted.join(' and ')} and nothing else` };
  const service_data: Record<string, string> = {};
  for (const k of wanted) {
    const v = (data as Record<string, unknown>)[k];
    if (typeof v !== 'string' || !fits[spec.fields[k]](v, spec)) return { refused: `${k} is not one that may be sent` };
    service_data[k] = v;
  }
  return { type: 'call_service', domain: domain as string, service: service as string, service_data, return_response: true };
}

/** One thing to read, as a page asks for it: `<service>@<entity>`, for a price `<service>@<entity>@<day>`. */
export interface ReadRequest { service: string; entity: string; day?: string }
export const readKey = (r: ReadRequest): string => [r.service, r.entity, ...(r.day ? [r.day] : [])].join('@');
export function parseRead(key: unknown): ReadRequest | null {
  if (typeof key !== 'string' || key.length > 400) return null;
  const [service, entity, day, ...more] = key.split('@');
  const spec = responseService(service);
  if (!spec || more.length || !fits.entity(entity ?? '', spec)) return null;
  if (spec.of === 'price' ? day === undefined || !realDay(day) : day !== undefined) return null;
  return { service, entity, ...(day ? { day } : {}) };
}

/** What the house file itself names as sources: a device with `track: {source, entity?}` (#948) by its entity, and the
 *  price sensor of `energy.grid.price` (#959). Nothing else in the house opens a read. */
export function readSources(raw: any): { of: 'robot' | 'price'; source: string | null; entity: string }[] {
  const out: { of: 'robot' | 'price'; source: string | null; entity: string }[] = [];
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  for (const d of [...list(raw?.floors).flatMap((f) => list(f?.devices)), ...list(raw?.site?.outdoor)]) {
    const source = d?.track?.source, entity = d?.track?.entity ?? boundEntity(d);
    if (typeof source === 'string' && typeof entity === 'string') out.push({ of: 'robot', source, entity });
  }
  const price = raw?.energy?.grid?.price;
  if (typeof price === 'string') out.push({ of: 'price', source: null, entity: price });
  return out;
}

/** May this house ask for this? For a robot its `track.source` must also be the service's own integration. null: yes. */
export function readRefusal(raw: unknown, r: ReadRequest): string | null {
  const spec = responseService(r.service);
  if (!spec || !fits.entity(r.entity, spec)) return 'this is not one of the things that may be read';
  const domain = r.service.slice(0, r.service.indexOf('.'));
  return readSources(raw).some((s) => s.of === spec.of && s.entity === r.entity && (s.of === 'price' || s.source === domain))
    ? null : `the house does not name ${r.entity} as a source for ${domain}`;
}

/** Everything this house may ask for about its robots. Prices also need a day: `readKey({service, entity, day})`. */
export const robotReads = (raw: unknown): ReadRequest[] => readSources(raw).filter((s) => s.of === 'robot').flatMap((s) =>
  Object.keys(RESPONSE_SERVICES).filter((k) => k.startsWith(s.source + '.')).map((service) => ({ service, entity: s.entity }))
    .filter((r) => readRefusal(raw, r) === null));

/** The registry's row of the price sensor, as far as a price read needs it. */
export interface PriceEntry { platform?: unknown; config_entry_id?: unknown }
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The message for a request of this house, or why not. For a price the sensor must belong to that integration, by Home
 *  Assistant's own registry (`entry`), and it is there that the settings entry comes from, never from the page. */
export function planRead(raw: unknown, r: ReadRequest, entry?: PriceEntry | null): ResponseMessage | { refused: string } {
  const no = readRefusal(raw, r);
  if (no) return { refused: no };
  const spec = responseService(r.service)!, dot = r.service.indexOf('.'), domain = r.service.slice(0, dot);
  if (spec.of === 'price' && entry?.platform !== domain) return { refused: `${r.entity} does not come from ${domain}` };
  if (spec.of === 'price' && !realDay(r.day ?? '')) return { refused: 'name one day' };
  const data: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(spec.fields)) {
    data[k] = f === 'entity' ? r.entity : f === 'config-entry' ? entry?.config_entry_id : f === 'date' ? r.day : `${k === 'end' ? nextDay(r.day!) : r.day} 00:00:00`;
  }
  return responseMessage(domain, r.service.slice(dot + 1), data);
}

/** Is the robot out working? Only then is it asked. lawn_mower: mowing, returning; vacuum: cleaning, returning. */
export const robotBusy = (state: unknown): boolean => state === 'mowing' || state === 'cleaning' || state === 'returning';
