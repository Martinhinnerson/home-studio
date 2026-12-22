// Reads the house model into the plain GraphModel that home-graph.ts joins to Home Assistant.
// Read-only: it takes the normalized house and the raw document and writes nothing.
import type { House, Item, P2 } from './spec.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import type { GraphModel, ModelNode } from './home-graph.ts';

const BIND_KEYS = ['entity', 'entity_down', 'remaining', 'status', 'presence', 'lock'] as const;
const isEntityId = (v: unknown): v is string => typeof v === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(v);

function itemBindings(it: Item) {
  const out: { entity: string; role?: string }[] = [];
  for (const k of BIND_KEYS) if (isEntityId(it[k])) out.push({ entity: it[k] as string, ...(k === 'entity' ? {} : { role: k }) });
  const alert = it.alert;
  if (isEntityId(alert)) out.push({ entity: alert, role: 'alert' });
  else if (alert && typeof alert === 'object') for (const k of Object.keys(alert).sort()) if (isEntityId(k)) out.push({ entity: k, role: 'alert' });
  return out;
}
const centre = (it: Item): P2 | null =>
  Array.isArray(it.at) ? [it.at[0], it.at[1]] : Array.isArray(it.rect) ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2]
  : Array.isArray((it as any).points) && (it as any).points[0] ? [(it as any).points[0][0], (it as any).points[0][1]] : null;

/** The model of a house: buildings (the house and each detached building), floors, rooms, openings and things.
 *  Ids are the durable ones: an item's uid, a room's `<floor>/<key>`, an opening's `<floor>.<its id>` (D5), else
 *  `<floor>.<wall id>.openings[j]`, else its position `<floor>.walls[i].openings[j]` (its src either way). */
export function modelFromHouse(house: House, raw: any, revision: string): GraphModel {
  const nodes: ModelNode[] = [];
  const buildings = new Set<string>();
  const rooms = new Map<string, { id: string; key: string; geom: RoomGeometry | null }[]>();
  for (const f of house.floors) {
    const b = f.building || 'main';
    if (!buildings.has(b)) { buildings.add(b); nodes.push({ id: 'building:' + b, kind: 'building', name: b === 'main' ? house.name : b }); }
    nodes.push({ id: 'floor:' + f.id, kind: 'floor', name: f.name, parent: 'building:' + b });
    rooms.set(f.id, f.rooms.map(r => {
      let geom: RoomGeometry | null = null;
      try { geom = roomGeometry(r); } catch { /* an invalid outline has no membership */ }
      const id = `${f.id}/${r.key}`;
      nodes.push({ id, kind: 'room', name: r.name, parent: 'floor:' + f.id, ...(r.area ? { area: r.area } : {}), src: r.src });
      return { id, key: r.key, geom };
    }));
  }
  const roomAt = (floor: string, p: P2 | null) => (p ? rooms.get(floor)?.find(r => r.geom?.contains(p))?.id : undefined);
  const things = (floor: string, list: Item[], type: string) => {
    for (const it of list) {
      const c = centre(it);
      nodes.push({ id: it.uid, kind: 'item', name: it.name ?? it.uid, type: it.type === 'lamp' || type === 'lamp' ? 'lamp' : type, parent: roomAt(floor, c) ?? (floor === 'site' ? undefined : 'floor:' + floor),
        entities: itemBindings(it), src: it.src });
    }
  };
  for (const f of house.floors) {
    things(f.id, f.furniture, 'furniture'); things(f.id, f.devices, 'device'); things(f.id, f.lamps, 'lamp');
    f.motion.forEach((m, i) => nodes.push({ id: `${f.id}:motion:${i}`, kind: 'item', type: 'motion', name: m.entity ?? `motion ${i + 1}`, parent: `${f.id}/${m.room}`, entities: isEntityId(m.entity) ? [{ entity: m.entity }] : [], src: `${f.id}.motion[${i}]` }));
    f.leaks.forEach((m, i) => nodes.push({ id: `${f.id}:leak:${i}`, kind: 'item', type: 'leak', name: m.entity ?? `leak ${i + 1}`, parent: roomAt(f.id, m.at as P2) ?? 'floor:' + f.id, entities: isEntityId(m.entity) ? [{ entity: m.entity }] : [], src: `${f.id}.leaks[${i}]` }));
    f.power.forEach((m, i) => nodes.push({ id: `${f.id}:power:${i}`, kind: 'item', type: 'power', name: m.label ?? m.sensor ?? `power ${i + 1}`, parent: roomAt(f.id, m.at as P2) ?? 'floor:' + f.id, entities: isEntityId(m.sensor) ? [{ entity: m.sensor }] : [], src: `${f.id}.power[${i}]` }));
  }
  things('site', house.site.outdoor, 'outdoor');

  // openings come from the raw file (the normalized wall drops their order and binding)
  for (const rf of raw?.floors ?? []) {
    const rr = rooms.get(rf.id) ?? [];
    (rf.walls ?? []).forEach((w: any, wi: number) => (Array.isArray(w?.openings) ? w.openings : []).forEach((o: any, j: number) => {
      const type = String(o?.type ?? 'window');
      const ent = [o?.entity, o?.sensor, o?.door?.entity].find(isEntityId);
      // durable first (D5): `<floor>.<opening id>`, else `<floor>.<wall id>.openings[j]`, else the position
      const src = `${rf.id}.walls[${wi}].openings[${j}]`;
      const own = typeof o?.id === 'string' && o.id ? o.id : null, wid = w && !Array.isArray(w) && typeof w.id === 'string' && w.id ? w.id : null;
      const id = own ? `${rf.id}.${own}` : wid ? `${rf.id}.${wid}.openings[${j}]` : src;
      let parent: string | undefined;
      if (Array.isArray(w.from) && Array.isArray(w.to)) {
        const [x0, y0] = w.from as number[], [x1, y1] = w.to as number[], len = Math.hypot(x1 - x0, y1 - y0) || 1;
        const d = [(x1 - x0) / len, (y1 - y0) / len], width = +(o?.width ?? (type === 'door' ? 0.9 : 1.2)), mid = +(o?.offset ?? 0) + width / 2;
        const m: P2 = [x0 + d[0] * mid, y0 + d[1] * mid], n = [-d[1] * 0.2, d[0] * 0.2];
        const probes: P2[] = [m, [m[0] + n[0], m[1] + n[1]], [m[0] - n[0], m[1] - n[1]]];
        // an interior opening belongs to the rooms on both sides; the first is the parent
        parent = rr.find(r => probes.some(p => r.geom?.contains(p)))?.id;
      }
      nodes.push({ id, kind: 'opening', type, name: o?.door?.name ?? o?.name ?? src, parent: parent ?? 'floor:' + rf.id, entities: ent ? [{ entity: ent }] : [], src });
    }));
  }
  return { revision, nodes: nodes.filter(n => n.id).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) };
}
