// The scenes a house may run (#965): those whose area in Home Assistant is one a room of the house is bound to. Pure.
// What a scene holds is not known here: Home Assistant does not say it in full, and it can be locks, covers or alarms.
import { usedAreas } from './match.ts';

export interface RoomScene { entity: string; name: string; area: string; rooms: { floor: string; key: string; name: string }[] }
/** An entity of the snapshot (snapshot.ts) or of the trimmed list (client.ts, which leaves the hidden ones out). */
export interface SceneEntity { entity_id: string; name: string; area_id: string | null; hidden?: boolean; disabled?: boolean; has_state?: boolean }

export function houseScenes(raw: any, entities: readonly SceneEntity[]): RoomScene[] {
  const areas = usedAreas(raw);
  return entities.flatMap((e) => {
    const paths = e.area_id ? areas.get(e.area_id) : undefined;
    if (!paths || !/^scene\.[a-z0-9_]+$/.test(e.entity_id) || e.hidden || e.disabled || e.has_state === false) return [];
    const rooms = paths.map((p) => { const f = raw.floors[p[1]!], r = f.rooms[p[3]!]; return { floor: String(f.id ?? ''), key: String(r.key ?? ''), name: String(r.name ?? r.key ?? '') }; });
    return [{ entity: e.entity_id, name: e.name, area: e.area_id!, rooms }];
  }).sort((a, b) => a.name.localeCompare(b.name) || a.entity.localeCompare(b.entity));
}
