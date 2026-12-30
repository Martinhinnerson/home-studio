// What a page inside Home Assistant (the dashboard card, Studio's panel) knows of the house (#983): the published
// twin.json, read as the parts of a house file that the shared checks ask for. Pure. And the scenes such a page may run:
// scenes.ts decides, here with Home Assistant's own registries (`hass.entities`, `hass.devices`).
import { houseScenes, type RoomScene, type SceneEntity } from './scenes.ts';

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The rooms with their areas, the measured consumers, the robots and the energy settings of a twin.json, where
 *  usedAreas, readSources and withHouseConsumers look for them. The example house names nothing of this home. */
export function houseOfTwin(twin: any): { floors: any[]; site: { outdoor: any[] }; energy?: any } {
  if (!twin || typeof twin !== 'object' || twin.example) return { floors: [], site: { outdoor: [] } };
  const floors = new Map<string, { id: string; rooms: any[]; power: any[] }>();
  const at = (k: unknown) => { const id = String(k ?? ''); return floors.get(id) ?? floors.set(id, { id, rooms: [], power: [] }).get(id)!; };
  for (const r of list(twin.rooms)) if (r && typeof r === 'object') at(r.floor).rooms.push({ key: r.key, name: r.label ?? r.key, area: r.area });
  for (const p of list(twin.power)) if (p && typeof p === 'object') at(p.floor).power.push(p);
  return { floors: [...floors.values()], site: { outdoor: list(twin.robots).filter((r) => r && typeof r === 'object') }, ...(twin.energy && typeof twin.energy === 'object' ? { energy: twin.energy } : {}) };
}

/** Home Assistant's registries and states as a page has them. An entity that is switched off is not in `entities`. */
export interface HassHome {
  states?: Record<string, { state?: string; attributes?: Record<string, unknown> } | undefined>;
  entities?: Record<string, { area_id?: string | null; device_id?: string | null; hidden?: boolean; hidden_by?: unknown; disabled_by?: unknown; name?: string | null; platform?: string } | undefined>;
  devices?: Record<string, { area_id?: string | null } | undefined>;
}

const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** A scene as houseScenes takes it, or null: Home Assistant does not have it. */
function sceneOf(hass: HassHome, id: string): SceneEntity | null {
  const s = own(hass.states, id), r = own(hass.entities, id);
  if (!s || !r) return null;
  const device = r.device_id ? own(hass.devices, r.device_id) : undefined;
  return { entity_id: id, name: String(s.attributes?.friendly_name ?? r.name ?? id), area_id: r.area_id || device?.area_id || null, hidden: !!(r.hidden || r.hidden_by), disabled: !!r.disabled_by, has_state: s.state !== 'unavailable' };
}

/** The scenes in the areas of the house's rooms, or of one room (`area`). */
export function hassScenes(house: unknown, hass: HassHome, area?: string | null): RoomScene[] {
  if (area === null || area === '') return [];
  const all = Object.keys(hass.entities ?? {}).filter((id) => id.startsWith('scene.')).flatMap((id) => sceneOf(hass, id) ?? []);
  return houseScenes(house, all).filter((s) => area === undefined || s.area === area);
}

/** Why this scene may not be run, or null: it is there, shown, switched on, and its own area (else its device's) is one a
 *  room of the house is bound to. */
export function sceneRefusal(house: unknown, hass: HassHome, id: unknown): string | null {
  const s = typeof id === 'string' ? sceneOf(hass, id) : null;
  if (!s) return 'Home Assistant has no such scene';
  return houseScenes(house, [s]).length ? null : 'this scene is not in the Home Assistant area of a room of the published house';
}

/** Message types that make Home Assistant do something. The panel's plain passage to `hass.callWS` refuses them, so that
 *  its own check of services is the only way to a device. Not a list of all that writes: the panel is for administrators. */
export const ACTING_MESSAGES: ReadonlySet<string> = new Set(['call_service', 'execute_script', 'fire_event', 'intent/handle', 'assist_pipeline/run', 'conversation/process']);
