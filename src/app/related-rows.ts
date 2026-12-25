// The Related list of a selected thing (#316), without DOM: what core/related.ts knows about it, plus what the home
// graph does not hold (the walls, the switches and circuits of the electrical layer, rules and collections), grouped
// for reading. Tested in test/related-rows.test.ts.
import type { House, P2 } from '../core/spec.ts';
import { buildGraph, fromHaSnapshotV1, type GraphModel } from '../core/home-graph.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { related } from '../core/related.ts';
import { readConstraints, type Constraint } from '../core/constraints.ts';
import { roomAt, stairOf, wallOf } from '../core/constraints-links.ts';
import { parseOpeningRef } from '../core/edit-ops.ts';
import { findLamp } from '../core/electrical.ts';
import { houseElements, type Element } from '../core/spatial-filter.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { collectionsOf } from '../core/collections.ts';
import { membership } from './collection-data.ts';
import { thingWord } from './twin-words.ts';
import { msg, t } from './i18n.ts';

export type Target =
  | { to: 'element'; id: string }          // a home-graph / spatial-filter element id
  | { to: 'ref'; src: string }             // a wall or an electrical point, by its place in the house
  | { to: 'many'; ids: string[] };         // a collection's members
export interface Row { name: string; where?: string; target?: Target }
export const GROUPS = {
  room: msg('Room'), rooms: msg('Rooms beside it'), wall: msg('Wall'), openings: msg('Doors and windows'), inside: msg('In this room'),
  switchedBy: msg('Switched by'), switches: msg('Switches these lamps'), circuit: msg('Circuit'), rules: msg('Rules'), collections: msg('Collections'),
  ha: msg('Home Assistant'), automations: msg('Automations'),
} as const;
export type GroupKey = keyof typeof GROUPS;
export interface Group { key: GroupKey; rows: Row[] }

export interface Subject {
  kind: string;                      // the editor's selection kind
  uid?: string;
  src?: string;                      // a wall's or room's place; an opening's wall
  index?: number;                    // an opening's index on its wall
  path: (string | number)[];
}

/** The home-graph id of the selection, or null (walls and electrical points are not in the graph). */
export function graphId(model: GraphModel, s: Subject): string | null {
  if (s.uid) return model.nodes.some((n) => n.id === s.uid) ? s.uid : null;
  const src = s.kind === 'opening' ? `${s.src}.openings[${s.index}]` : s.src;
  return model.nodes.find((n) => n.src === src)?.id ?? null;
}

const wallSrc = (floor: string, i: number) => `${floor}.walls[${i}]`;
const ends = (w: any): [P2, P2] | null => Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : Array.isArray(w?.from) && Array.isArray(w?.to) ? [w.from, w.to] : null;

/** The rooms on either side of a wall, as graph ids. */
function roomsBeside(house: House, floorId: string, wall: unknown): string[] {
  const e = ends(wall), f = house.floors.find((x) => x.id === floorId);
  if (!e || !f) return [];
  const [a, b] = e, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const geoms = f.rooms.flatMap((r) => { try { return [{ id: `${floorId}/${r.key}`, g: roomGeometry(r) }]; } catch { return []; } });
  const out = new Set<string>();
  for (const k of [0.1, 0.25, 0.5, 0.75, 0.9]) for (const side of [0.25, -0.25]) {
    const p: P2 = [a[0] + d[0]! * len * k - d[1]! * side, a[1] + d[1]! * len * k + d[0]! * side];
    const hit = geoms.find((r) => r.g.contains(p));
    if (hit) out.add(hit.id);
  }
  return [...out];
}

export interface Inputs { house: House; raw: any; snapshot?: any | null; states?: Map<string, string>; ruleWords: (c: Constraint) => string }

interface Known {
  snapshot: unknown; model: GraphModel; nodes: Map<string, GraphModel['nodes'][number]>;
  elements: Element[]; there: Map<string, Element>; graph: () => ReturnType<typeof buildGraph>;
}
/** What does not depend on the selection, kept while the house (one object per version of the file, docHouse) and the
 *  snapshot are the same: the list is drawn at every selection. */
const kept = new WeakMap<House, Known>();
function known(house: House, raw: any, snapshot: any): Known {
  const old = kept.get(house);
  if (old?.snapshot === snapshot) return old!;
  const model = modelFromHouse(house, raw, ''), elements = houseElements(house, raw);
  let graph: ReturnType<typeof buildGraph> | undefined;
  const k: Known = { snapshot, model, nodes: new Map(model.nodes.map((n) => [n.id, n])), elements, there: new Map(elements.map((e) => [e.id, e])),
    graph: () => graph ??= buildGraph(model, snapshot ? [fromHaSnapshotV1(snapshot)] : []) };
  kept.set(house, k);
  return k;
}

export function relatedGroups(s: Subject, { house, raw, snapshot, states, ruleWords }: Inputs): Group[] {
  const { model, nodes, elements, there, graph } = known(house, raw, snapshot ?? null);
  const groups = new Map<GroupKey, Map<string, Row>>();
  const add = (key: GroupKey, row: Row, id = `${row.name}|${JSON.stringify(row.target)}`) => {
    const g = groups.get(key) ?? groups.set(key, new Map()).get(key)!;
    if (!g.has(id)) g.set(id, row);
  };
  const floorOf = (i: number) => String(raw?.floors?.[i]?.id ?? '');
  const fi = s.path[0] === 'floors' ? Number(s.path[1]) : -1;
  const roomName = (id: string | undefined) => (id ? nodes.get(id)?.name : undefined);
  /** A row for a thing of the house; `where` is the room it is in. */
  const thing = (key: GroupKey, id: string) => {
    const n = nodes.get(id);
    if (!n) return;
    const e = there.get(id), where = key !== 'inside' && e?.room && e.room !== id ? roomName(e.room) : undefined;
    add(key, { name: thingWord(house, raw, n), ...(where ? { where } : {}), ...(e ? { target: { to: 'element', id } as Target } : {}) }, id);
  };
  const wallRow = (src: string, wall: any) => add('wall', { name: wall?.outer ? t('Outer wall') : t('Inner wall'), target: { to: 'ref', src } }, src);

  const id = graphId(model, s);
  if (id) {
    const r = related(graph(), `model:${id}`);
    for (const x of [...r.groups.physical, ...r.groups.logical, ...r.groups.automations]) {
      const other = x.id.replace(/^model:/, '');
      if (x.relation.startsWith('adjacent room')) thing('rooms', other);
      else if (x.relation === 'inside room' || x.relation === 'stands in room' || x.relation === 'opens to room') thing(s.kind === 'opening' ? 'rooms' : 'room', other);
      else if (x.relation.endsWith(' in wall')) thing('openings', other);
      else if (x.relation.startsWith('contains')) thing('inside', other);
      else if (x.relation === 'used by automation' || x.relation === 'uses entity' || x.relation === 'draft automation') add('automations', { name: x.name });
      else if (/^(HA |integration|bound by)/.test(x.relation)) {
        const what = x.kind === 'area' ? t('Area') : x.kind === 'device' ? t('Device') : x.kind === 'integration' ? t('Integration') : t('Entity');
        add('ha', { name: x.name.replace(/^\?:entity:/, ''), where: what }, x.id);
      }
    }
  }

  if (s.kind === 'wall' && fi >= 0) {
    const floor = floorOf(fi), w = raw.floors[fi].walls?.[Number(s.path[3])];
    for (const room of roomsBeside(house, floor, w)) thing('rooms', room);
    for (const n of model.nodes) if (n.kind === 'opening' && n.wall === wallSrc(floor, Number(s.path[3]))) thing('openings', n.id);
  }
  if (s.kind === 'opening' && fi >= 0) wallRow(s.src!, raw.floors[fi].walls?.[Number(s.path[3])]);

  // the electrical layer (#232): the wall a point is on, its circuit, what a switch works and what works a lamp
  const lamp = (ref: string) => findLamp(house, ref)?.lamp;
  const pointAt = new Map((house.floors.flatMap((f) => f.electrical ?? [])).map((p) => [p.id, p]));
  const pointRow = (key: GroupKey, pid: string) => {
    const p = pointAt.get(pid);
    if (p) add(key, { name: p.name ?? (p.type === 'switch' ? t('Switch') : t('Electrical point')), target: { to: 'ref', src: p.src } }, pid);
  };
  const lampRow = (key: GroupKey, ref: string) => { const l = lamp(ref); if (l) thing(key, l.uid); };
  if (s.path[4] === 'electrical') {
    const floor = floorOf(fi), w = raw.floors[fi].walls?.[Number(s.path[3])];
    wallRow(wallSrc(floor, Number(s.path[3])), w);
    const point = [...pointAt.values()].find((p) => p.src === s.src);
    for (const c of point ? house.circuits ?? [] : []) {
      if (!c.points.includes(point!.id)) continue;
      add('circuit', { name: c.name }, c.id);
      for (const l of c.switches?.[point!.id] ?? []) lampRow('switches', l);
    }
  }
  if (s.uid) for (const c of house.circuits ?? []) {
    if (c.lamps?.some((ref) => lamp(ref)?.uid === s.uid)) add('circuit', { name: c.name }, c.id);
    for (const [sw, lamps] of Object.entries(c.switches ?? {})) if (lamps.some((ref) => lamp(ref)?.uid === s.uid)) pointRow('switchedBy', sw);
  }

  // rules (#213): the other side of each rule that names this thing
  const openingId = (ref: string) => { try { const p = parseOpeningRef(raw, ref); return model.nodes.find((n) => n.src === `${wallSrc(floorOf(p.fi), p.wi)}.openings[${p.j}]`)?.id; } catch { return undefined; } };
  const nodeAt = (src: string) => model.nodes.find((n) => n.src === src)?.id;
  const wallId = (ref: unknown) => { const w = wallOf(raw, null, ref); return w ? nodeAt(wallSrc(floorOf(w.fi), w.wi)) : undefined; };
  const stairId = (ref: unknown) => { const x = stairOf(raw, ref); return x ? nodeAt(`${raw.floors[x.fi].id}.stairs[${x.k}]`) : undefined; };
  const roomId = (ref: string) => { const r = roomAt(raw, ref); return r ? nodeAt(`${raw.floors[r.fi].id}.rooms[${r.ri}]`) : undefined; };
  const isRoom: boolean = !!id && nodes.get(id)!.kind === 'room';
  if (id) for (const c of readConstraints(raw)) {
    const named = c.kind === 'centre' ? [openingId(c.opening), c.on === 'room-side' ? model.nodes.find((n) => n.kind === 'room' && n.id.endsWith('/' + c.room))?.id : undefined]
      : c.kind === 'gap' ? [c.a, c.b] : c.kind === 'offset' ? [c.terrace, isRoom ? undefined : c.floor]
      : c.kind === 'parallel' ? [wallId(c.a), wallId(c.b)] : c.kind === 'stair' ? [stairId(c.stair), c.other !== undefined ? stairId(c.other) : wallId(c.wall)]
      : c.kind === 'area' ? [roomId(c.room)] : [];
    if (!named.includes(id)) continue;
    const other = named.find((x) => x !== id && x !== undefined && there.has(x));
    add('rules', { name: ruleWords(c), ...(other ? { target: { to: 'element', id: other } as Target } : {}) }, c.id);
  }
  if (id) {
    let collections: ReturnType<typeof collectionsOf> = [];
    try { collections = collectionsOf(raw); } catch { /* an invalid list is reported in House */ }
    for (const c of collections) {
      const m = membership(c, house, raw, states, elements);
      if (m.members.includes(id)) add('collections', { name: c.name ?? c.id, target: { to: 'many', ids: m.members } }, c.id);
    }
  }
  return (Object.keys(GROUPS) as GroupKey[]).filter((k) => groups.has(k)).map((key) => ({ key, rows: [...groups.get(key)!.values()] }));
}
