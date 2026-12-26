// A build without what comes from Home Assistant (#722), for the GLB and IFC that go to other programs and people:
// entity ids and rooms' areas are left out, also where they are part of a name (a lamp with no name of its own, its
// uid, the glow material of a light). Names the person gave stay. The build itself is not changed: the card's own
// house.glb needs the ids. Geometry is shared with it, only nodes, names, materials and extras are copied.

import type { House } from '../core/spec.ts';
import { DEVICE_KEYS } from '../geom/furniture.ts';
import type { Material } from '../geom/materials.ts';
import { Mesh } from '../geom/mesh.ts';
import type { BimFloor, BuildResult, SceneNode } from '../geom/scene.ts';
import { ENTITY_ID, usedEntities } from '../ha/match.ts';

/** What a node's extras tell the card about a linked thing. Left out of every node, so that a linked door or cover
 *  cannot be told from another one by what it still says. */
const CARD_KEYS = new Set(['entity_id', 'entity', 'area_id', 'device_id', 'kind', 'swing', ...DEVICE_KEYS]);
const MODEL_FILE = /\.(glb|gltf)$/;
const capitalize = (s: string) => s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Every entity id of the house and of what was built from it (a model file can carry its own). */
function entityIds(house: House, nodes: SceneNode[]): string[] {
  const ids = new Set([...usedEntities({ floors: house.floors, site: house.site }).keys()].filter((id) => !MODEL_FILE.test(id)));
  const take = (v: unknown) => { if (typeof v === 'string' && ENTITY_ID.test(v) && !MODEL_FILE.test(v)) ids.add(v); };
  for (const i of house.installs ?? []) for (const v of Object.values(i)) if (usedEntities([v]).size) take(v);
  const walk = (n: SceneNode) => {
    take(n.extras?.entity_id); take(n.extras?.entity);
    for (const m of n.mesh?.groups.keys() ?? []) take(m.extras?.entity_id);
    n.children?.forEach(walk);
  };
  nodes.forEach(walk);
  return [...ids].sort((a, b) => b.length - a.length || a.localeCompare(b));
}

export function withoutHa<R extends Pick<BuildResult, 'nodes' | 'building'>>(house: House, built: R): R {
  const ids = entityIds(house, built.nodes);
  const found = ids.length ? new RegExp(`(?<![a-z0-9_])(?:${ids.map((id) => id.replaceAll('.', '\\.')).join('|')})(?![a-z0-9_])`, 'g') : null;
  const clean = (s: string) => {
    if (!found) return s;
    const out = s.replace(found, '');
    return out === s ? s : out.replace(/\s{2,}/g, ' ').trim();
  };

  // a lamp with no name is named after its entity, and so is its uid: it gets what an unlinked lamp gets
  const lamps = new Map<string, { name: string; uid: string }>();
  const taken = new Set([...house.floors.flatMap((f) => [...f.furniture, ...f.devices, ...f.lamps]), ...house.site.outdoor ?? [], ...house.site.features ?? []].map((i) => i.uid));
  const free = (base: string) => {
    let uid = base;
    for (let n = 2; taken.has(uid); n++) uid = `${base}-${n}`;
    taken.add(uid);
    return uid;
  };
  for (const f of house.floors) for (const l of f.lamps) {
    const entity = String(l.entity ?? '');
    if (l.name || !entity) continue;
    const derived = new RegExp(`^${f.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:lamp:${slug(entity.slice(entity.indexOf('.') + 1))}(-\\d+)?$`).test(l.uid);
    lamps.set(l.uid, { name: 'Lamp ' + capitalize(`${l.kind ?? 'ceiling'} lamp`), uid: derived ? free(`${f.id}:lamp:lamp`) : l.uid });
  }

  const value = (v: unknown): unknown => typeof v === 'string' ? clean(v) : Array.isArray(v) ? v.map(value)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, value(x)])) : v;
  const extrasOf = (x: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      if (ids.length && CARD_KEYS.has(k)) continue;
      const c = value(v);
      if (c !== '') out[k] = c;
    }
    return out;
  };

  // one plain material per light: "Glow", "Glow 2" ... in the order the build has them
  const materials = new Map<Material, Material>(), glows = new Map<string, number>();
  const material = (m: Material): Material => {
    let out = materials.get(m);
    if (out) return out;
    const id = m.extras?.entity_id;
    let name = m.name;
    if (typeof id === 'string' && name.includes(id)) {
      let n = glows.get(id);
      if (!n) glows.set(id, (n = glows.size + 1));
      name = name.replace(id, n > 1 ? String(n) : '');
    }
    name = clean(name).replace(/\s{2,}/g, ' ').trim() || 'Material';
    out = name === m.name && !m.extras?.entity_id ? m : { ...m, key: name + ' ' + materials.size, name, extras: extrasOf(m.extras ?? {}) as Material['extras'] };
    materials.set(m, out);
    return out;
  };
  const meshOf = (mesh: Mesh): Mesh => {
    const out = new Mesh();
    for (const [m, g] of mesh.groups) { const to = material(m); out.groups.set(to, { ...g, material: to }); }
    return out;
  };

  const uids = new Map<string, string>();
  const node = (n: SceneNode): SceneNode => {
    const uid = typeof n.extras?.uid === 'string' ? n.extras.uid : '';
    const lamp = lamps.get(uid);
    const extras = n.extras && extrasOf(n.extras);
    if (extras && uid) {
      let to = uids.get(uid);
      if (to === undefined) uids.set(uid, (to = lamp ? lamp.uid : clean(uid) === uid ? uid : free(clean(uid) || 'item')));
      extras.uid = to;
    }
    return {
      ...n, name: lamp ? lamp.name : clean(n.name) || 'Part',
      ...(n.mesh ? { mesh: meshOf(n.mesh) } : {}), ...(extras ? { extras } : {}), ...(n.children ? { children: n.children.map(node) } : {}),
    };
  };

  const building = built.building as { floors: Record<string, BimFloor> };
  const floors = Object.fromEntries(Object.entries(building.floors).map(([key, fl]) => [key, {
    ...fl,
    rooms: fl.rooms.map(({ area: _area, ...r }) => ({ ...r, label: clean(r.label) || 'Room' })),
    doors: fl.doors.map(({ entity: _entity, ...d }) => ({ ...d, name: clean(d.name) || 'Door' })),
  }]));
  return { ...built, nodes: built.nodes.map(node), building: { ...built.building, floors } };
}
