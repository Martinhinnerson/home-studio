// Asking a robot vacuum or mower to do something (#958). Pure: which services, what they may carry, which robots and
// areas the house names, what must be asked first, and why something is not sent. Every way to Home Assistant uses it:
// control.ts (the server and Studio's panel), HaConnection.callRobot, and the panel and card by house-live.js.
//
// Robots are on purpose not in CONTROL_SERVICES (client.ts): what may switch a lamp (a tap in the viewer, `perform`,
// callService, the panel's serviceAllowed) can not start a machine. They have their own switch, off until a person
// turns it on, and each start its own yes (`confirmed`), refused below the page too.
//
// Names, data and feature bits as Home Assistant has them, read 2026-12-30:
//   https://www.home-assistant.io/actions/vacuum.clean_area/  (since 2026.3; needs the entity's segments mapped to areas)
//   home-assistant/core dev: components/vacuum/{services.yaml,services.py,const.py}, components/lawn_mower/{services.yaml,const.py}
// clean_area sends the robot to the areas that are mapped and THEN answers an error for the others (_async_clean_area),
// so an unmapped area is refused here, and an error never means for certain that nothing moves. The mapping is
// `options.vacuum.area_mapping` of the entity's registry row (config/entity_registry/list). Home Assistant passes over
// an unavailable entity without an error, so nothing is started on one.

import { boundEntity } from '../core/installs.ts';

/** The services, and the data each takes besides entity_id. A mower has no choice of areas: that differs by brand. */
export const ROBOT_SERVICES: Record<string, Record<string, readonly string[]>> = {
  vacuum: { start: [], pause: [], stop: [], return_to_base: [], clean_area: ['cleaning_area_id'] },
  lawn_mower: { start_mowing: [], pause: [], dock: [] },
};
/** VacuumEntityFeature and LawnMowerEntityFeature: the bit of supported_features each service needs. */
const FEATURE: Record<string, Record<string, number>> = {
  vacuum: { start: 8192, pause: 4, stop: 8, return_to_base: 16, clean_area: 16384 },
  lawn_mower: { start_mowing: 1, pause: 2, dock: 4 },
};
export const MAX_CLEAN_AREAS = 20;
/** A state older than this says little of what the machine does now. */
export const ROBOT_OLD_MS = 10 * 60_000;

export interface RobotData { entity_id: string; cleaning_area_id?: string[] }
export interface RobotAsk { domain: string; service: string; data: RobotData; /** a person has just said yes to this one start */ confirmed?: boolean }
/** What a house names: its vacuums and mowers, and the areas of its rooms. */
export interface RobotHouse { entities: string[]; areas: string[] }
export interface RobotState { state?: unknown; attributes?: Record<string, unknown> | null; last_updated?: string | null }
/** What only cleaning rooms needs to know: does this Home Assistant have the service, and which areas each vacuum's rooms
 *  are mapped to. null: not mapped at all. Not named: not known, then Home Assistant decides. */
export interface RobotFacts { cleanArea: boolean; mapped: Record<string, string[] | null> }

/** Why something is not sent. */
export type RobotNo = 'service' | 'unbound' | 'data' | 'area' | 'unreachable' | 'feature' | 'confirm' | 'missing' | 'unmapped';
export const ROBOT_NO: Record<RobotNo, string> = {
  service: 'this is not something a robot is asked from here',
  unbound: 'the house names no such vacuum or mower',
  data: `clean_area takes 1 to ${MAX_CLEAN_AREAS} areas, and nothing else takes any data`,
  area: 'no room of this house is in that area',
  unreachable: 'Home Assistant cannot reach the machine now, so nothing is started',
  feature: 'this machine cannot do that from Home Assistant',
  confirm: 'a machine is not started without a yes for this start',
  missing: 'this Home Assistant cannot send a vacuum to chosen rooms (that came with version 2026.3)',
  unmapped: 'the rooms of this vacuum are not matched to these areas in Home Assistant',
};

const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);
export const robotDomain = (domain: unknown): domain is 'vacuum' | 'lawn_mower' => domain === 'vacuum' || domain === 'lawn_mower';
const fieldsOf = (domain: unknown, service: unknown) => (typeof domain === 'string' && typeof service === 'string' ? own(own(ROBOT_SERVICES, domain), service) : undefined);
/** Pause and Stop: never asked about, never held back by what is known of the machine. */
export const robotStops = (service: string): boolean => service === 'pause' || service === 'stop';
const goesHome = (service: string) => service === 'return_to_base' || service === 'dock';

/** Is it moving, by a state that is new enough to be believed? */
export function robotMoves(s: RobotState | undefined, now: number): boolean {
  const age = Math.abs(now - Date.parse(String(s?.last_updated ?? '')));
  return ['cleaning', 'mowing', 'returning'].includes(String(s?.state)) && age <= ROBOT_OLD_MS;
}
/** Must a person say yes first? Every start, and Go home unless it is certain that the machine moves already. */
export const robotAsks = (service: string, s: RobotState | undefined, now: number): boolean => !robotStops(service) && !(goesHome(service) && robotMoves(s, now));

const AREA = /^[a-z0-9_]{1,255}$/, ENTITY = /^(vacuum|lawn_mower)\.[a-z0-9_]+$/;
/** The data of a call built anew from checked values; null: not one that may be sent. */
export function robotData(domain: unknown, service: unknown, given: unknown): RobotData | null {
  const fields = fieldsOf(domain, service);
  if (!fields || !given || typeof given !== 'object' || Array.isArray(given)) return null;
  const { entity_id, ...rest } = given as Record<string, unknown>;
  if (typeof entity_id !== 'string' || !ENTITY.test(entity_id) || !entity_id.startsWith(`${domain}.`) || Object.keys(rest).some((k) => !fields.includes(k))) return null;
  if (!fields.length) return { entity_id };
  const areas = rest.cleaning_area_id;
  if (!Array.isArray(areas) || !areas.length || areas.length > MAX_CLEAN_AREAS || !areas.every((a) => typeof a === 'string' && AREA.test(a)) || new Set(areas).size !== areas.length) return null;
  return { entity_id, cleaning_area_id: [...areas] };
}

/** Can the machine do this, by its own supported_features? undefined: it does not say. */
export function robotCan(service: string, entity: string, s: RobotState | undefined): boolean | undefined {
  const has = s?.attributes?.supported_features, bit = own(own(FEATURE, entity.slice(0, entity.indexOf('.'))), service);
  return typeof has === 'number' && bit ? (has & bit) !== 0 : undefined;
}

/** Why a request is not sent; null: it may be. `facts` is needed for clean_area only (left out: not looked at yet). */
export function robotRefusal(a: RobotAsk, house: RobotHouse, s: RobotState | undefined, now: number, facts?: RobotFacts): RobotNo | null {
  if (!a || !fieldsOf(a.domain, a.service)) return 'service';
  const d = robotData(a.domain, a.service, a.data);
  if (!d) return 'data';
  if (!house.entities.includes(d.entity_id)) return 'unbound';
  if (robotStops(a.service)) return null;
  if (d.cleaning_area_id?.some((x) => !house.areas.includes(x))) return 'area';
  if (!s || s.state === 'unavailable' || s.state === undefined || s.state === null || s.state === '') return 'unreachable';
  if (!robotCan(a.service, d.entity_id, s)) return 'feature';
  if (robotAsks(a.service, s, now) && a.confirmed !== true) return 'confirm';
  return d.cleaning_area_id && facts ? cleanRefusal(d.entity_id, d.cleaning_area_id, facts) : null;
}
/** Why this vacuum is not sent to these areas, as far as Home Assistant's services and its room settings say. */
export function cleanRefusal(entity: string, areas: readonly string[], f: RobotFacts): 'missing' | 'unmapped' | null {
  if (!f.cleanArea) return 'missing';
  const mapped = own(f.mapped, entity);
  return mapped === undefined ? null : mapped && areas.every((x) => mapped.includes(x)) ? null : 'unmapped';
}

/** From Home Assistant's answers to get_services and config/entity_registry/list. */
export function robotFacts(services: unknown, registry: unknown): RobotFacts {
  const mapped: RobotFacts['mapped'] = {};
  for (const r of Array.isArray(registry) ? registry : []) {
    if (!ENTITY.test(String(r?.entity_id)) || !r.options || typeof r.options !== 'object') continue;
    const m = r.options.vacuum?.area_mapping;
    mapped[r.entity_id] = m && typeof m === 'object' ? Object.keys(m).filter((k) => Array.isArray(m[k]) && m[k].length) : null;
  }
  return { cleanArea: !!own((services as any)?.vacuum, 'clean_area'), mapped };
}

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
export interface PlanRobot { entity: string; name: string | null; floor: string; where: string | null }
export interface PlanRoom { floor: string; key: string; name: string; area: string | null }
export interface RobotPlan { robots: PlanRobot[]; rooms: PlanRoom[] }

/** The vacuums and mowers of a house file and its rooms. A thing of another kind that names such an entity is none. */
export function robotPlan(raw: any): RobotPlan {
  const robots: PlanRobot[] = [];
  const take = (d: any, floor: string, where: string | null) => {
    const entity = d && typeof d === 'object' ? boundEntity(d) : null;
    if (!entity || !ENTITY.test(entity) || (d.kind != null && d.kind !== (entity.startsWith('vacuum.') ? 'vacuum' : 'mower')) || robots.some((r) => r.entity === entity)) return;
    robots.push({ entity, name: typeof d.name === 'string' && d.name ? d.name : null, floor, where });
  };
  const floors = list(raw?.floors);
  for (const f of floors) for (const d of [...list(f?.devices), ...list(f?.furniture)]) take(d, String(f.id ?? ''), f.name ? String(f.name) : null);
  for (const d of list(raw?.site?.outdoor)) take(d, 'site', null);
  return { robots, rooms: floors.flatMap((f) => list(f?.rooms).filter((r) => r && typeof r === 'object').map((r): PlanRoom =>
    ({ floor: String(f.id ?? ''), key: String(r.key ?? ''), name: String(r.name ?? r.key ?? ''), area: typeof r.area === 'string' && AREA.test(r.area) ? r.area : null }))) };
}
export const robotHouse = (raw: unknown): RobotHouse => {
  const p = robotPlan(raw);
  return { entities: p.robots.map((r) => r.entity), areas: [...new Set(p.rooms.flatMap((r) => r.area ?? []))] };
};

/** The same of the published house (twin.json), for the panel and the card. The example house names nothing of this home. */
export function robotHouseOfTwin(twin: any): RobotHouse {
  if (!twin || typeof twin !== 'object' || twin.example) return { entities: [], areas: [] };
  const things = [...list(twin.robots), ...list(twin.devices)].map((d) => ({ entity: d?.entity, kind: d?.kind }));
  return robotHouse({ site: { outdoor: things }, floors: [{ rooms: list(twin.rooms).map((r) => ({ key: r?.key, area: r?.area })) }] });
}

/** What a page inside Home Assistant asks right before `hass.callService` (#958): the text of a refusal, or null.
 *  `may`: is this user one who may start machines on this page (an administrator in the panel; never a guest or a view-only
 *  dashboard)? `on`: has the person switched robots on in this session? `registry`: config/entity_registry/list. */
export function hostRobotRefusal(o: { ask: RobotAsk; twin: unknown; hass: { states?: Record<string, RobotState | undefined>; services?: unknown }; registry?: unknown; may: boolean; on: boolean; now?: number }): string | null {
  if (o.may !== true) return 'robots are not asked for anything from this page by this user';
  if (o.on !== true) return 'robots are not switched on';
  const clean = o.ask?.service === 'clean_area', id = o.ask?.data?.entity_id;
  const why = robotRefusal(o.ask, robotHouseOfTwin(o.twin), typeof id === 'string' ? own(o.hass.states, id) : undefined, o.now ?? Date.now(), clean ? robotFacts(o.hass.services, o.registry) : undefined);
  return why && ROBOT_NO[why];
}
