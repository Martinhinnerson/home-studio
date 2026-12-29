// K2 · The home knowledge graph: the house model (buildings, floors, rooms, openings, things) joined to Home
// Assistant (areas, devices, entities, integrations, automations). Pure: it takes plain snapshots and returns a
// plain graph; no network, no files, no clock unless `now` is passed. The same inputs always give the same graph
// (nodes and edges sorted, no random ids), and nothing here writes the house file.
//
// Edge kinds say who vouches for a link:
//   model     the house file says so (a room's `area`, a lamp's `entity`, containment)
//   ha        a Home Assistant registry says so (entity -> device -> area, integration, automation)
//   confirmed a person confirmed a link by hand (kept outside the house file, passed in as `links`)
//   inferred  guessed here (a room named like an area, a contact sensor in the room's area); always shown as such
// Every edge names its source and its freshness; an edge that fits several targets lists them as `ambiguity`.
import { isOwnEntity } from './own-entities.ts';


export type ModelKind = 'building' | 'floor' | 'room' | 'opening' | 'item';

/** One thing of the house model. `id` is the durable reference (an item's uid, a room's "floor/key"). */
export interface ModelNode {
  id: string;
  kind: ModelKind;
  name?: string;
  parent?: string;               // id of the containing node
  type?: string;                 // 'window' | 'door' | 'lamp' | 'device' | 'furniture' | 'motion' | ...
  area?: string;                 // a room's HA area id
  entities?: { entity: string; instance?: string; role?: string }[];   // what the house file binds
  src?: string;                  // where it is in the house file
  uninstrumented?: boolean;      // `ha: none` in the house file: known to have no HA entity or area (O3, core/completeness.ts)
  wall?: string;                 // an opening's wall (its src without the opening index)
  rooms?: string[];              // an opening's rooms on both sides of its wall (model ids)
  adjacent?: { room: string; wall: string; via: string[] }[];   // a room's neighbours over a shared wall, and the openings in it
}
export interface GraphModel {
  revision: string; nodes: ModelNode[];
  /** entities bound on things that are no node: switches, sockets and other wall points */
  bound?: { target: string; entity: string }[];
}

/** The slice of an HA snapshot the graph reads (K1's snapshot satisfies it structurally). */
export interface HaGraphSnapshot {
  instance: string;
  revision?: string | number;
  fetchedAt: string;             // ISO time of the read
  connected?: boolean;           // false: the link was down, what follows is the last known
  areas?: { area_id: string; name: string }[];
  devices?: { id: string; name?: string; name_by_user?: string | null; area_id?: string | null; manufacturer?: string | null; model?: string | null; integration?: string | null }[];
  entities?: { entity_id: string; name?: string; device_id?: string | null; area_id?: string | null; platform?: string | null; integration?: string | null;
    device_class?: string | null; state?: string | null; disabled_by?: string | null; hidden_by?: string | null; own?: boolean; unique_id?: string | null;
    /** When its state was last reported, where the snapshot says so. */
    reported_at?: string | null }[];
  automations?: { id: string; name?: string; entities?: string[] }[];
  /** Parts HA could not or did not give ('entities', 'devices', 'areas'): empty then means unknown, never "none". */
  unread?: string[];
}

/** Adapts K1's versioned snapshot (src/ha/snapshot.ts, schema home-studio/ha-snapshot) to the graph's input.
 *  Typed loosely on purpose, so a later snapshot version with more fields still fits. */
export function fromHaSnapshotV1(s: any): HaGraphSnapshot {
  const states = new Map<string, string>((s.states ?? []).map((x: any) => [String(x.entity_id), String(x.state)]));
  const reported = new Map<string, string>((s.states ?? []).filter((x: any) => x.last_updated).map((x: any) => [String(x.entity_id), String(x.last_updated)]));
  const caps = s.capabilities ?? {};
  const unread = ['areas', 'devices', 'entities'].filter(c => caps[c] && caps[c].status !== 'available');
  return {
    instance: String(s.instance?.id ?? 'ha').replace(/^ha:/, '') || 'ha', revision: s.revision, fetchedAt: String(s.updatedAt ?? s.fetchedAt),
    connected: s.connection ? s.connection.status === 'connected' : s.stale !== true,
    areas: (s.areas ?? []).map((a: any) => ({ area_id: a.area_id, name: a.name })),
    devices: (s.devices ?? []).map((d: any) => ({ id: d.id, name: d.name, name_by_user: d.name_by_user, area_id: d.area_id, manufacturer: d.manufacturer, model: d.model })),
    entities: (s.entities ?? []).map((e: any) => ({ entity_id: e.entity_id, name: e.name, device_id: e.device_id, area_id: e.area_source === 'entity' ? e.area_id : null,
      platform: e.platform, ...(e.own ? { own: true } : {}), device_class: e.device_class, state: states.get(e.entity_id) ?? (e.has_state === false ? 'unavailable' : null), disabled_by: e.disabled ? 'integration' : null, hidden_by: e.hidden ? 'user' : null,
      ...(reported.has(e.entity_id) ? { reported_at: reported.get(e.entity_id) } : {}) })),
    automations: (s.automations ?? []).map((a: any) => ({ id: a.id ?? a.entity_id, name: a.name, entities: a.entities })),
    ...(unread.length ? { unread } : {}),
  };
}

/** A link a person confirmed. Lives beside the project, never in the house file. */
export interface ConfirmedLink { from: string; entity: string; instance?: string; by?: string; at?: string }

export type EdgeKind = 'model' | 'ha' | 'confirmed' | 'inferred';
export type EdgeType = 'contains' | 'binds' | 'room_area' | 'in_area' | 'of_device' | 'by_integration' | 'used_by';

export interface Freshness { source: 'model' | 'snapshot' | 'link'; at?: string; ageSec?: number; stale: boolean }
export interface GraphEdge {
  from: string; to: string; type: EdgeType; kind: EdgeKind;
  source: string;                // e.g. "house:ground.lamps[0].entity", "ha:main:entity_registry", "link:alice"
  freshness: Freshness;
  ambiguity?: { candidates: string[]; reason: string };
  unresolved?: boolean;          // the target is not in any snapshot
}
export type HaKindName = 'area' | 'device' | 'entity' | 'integration' | 'automation';
export interface GraphNode {
  id: string; side: 'model' | 'ha'; kind: ModelKind | HaKindName; name?: string;
  type?: string; instance?: string; unknown?: boolean;
  availability?: 'ok' | 'unavailable' | 'disabled'; deviceClass?: string; src?: string;
  own?: boolean;            // one of Home Studio's own sensors (own-entities.ts): no candidate
  wall?: string; rooms?: string[]; adjacent?: { room: string; wall: string; via: string[] }[];
  reportedAt?: string;           // an entity: when its state was last reported
}
export interface HomeGraph {
  revision: string;
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
  out: Map<string, GraphEdge[]>;
  in: Map<string, GraphEdge[]>;
  instances: { instance: string; fetchedAt: string; stale: boolean; connected: boolean; revision?: string; unread: string[] }[];
  warnings: string[];
}
export interface GraphOptions { now?: string; staleMs?: number; links?: ConfirmedLink[] }

const DEFAULT_STALE_MS = 5 * 60_000;
const CONTACT_CLASSES = new Set(['window', 'opening', 'door', 'garage_door']);

export const haId = (instance: string, kind: HaKindName, id: string) => `ha:${instance}:${kind}:${id}`;
export const unknownEntityId = (entity: string) => `ha:?:entity:${entity}`;
export const modelId = (id: string) => `model:${id}`;
const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ---- build --------------------------------------------------------------------------------------------------

export function buildGraph(model: GraphModel, snapshots: HaGraphSnapshot[] = [], opts: GraphOptions = {}): HomeGraph {
  const nowMs = opts.now ? Date.parse(opts.now) : null;
  const staleMs = opts.staleMs ?? DEFAULT_STALE_MS;
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const warnings: string[] = [];
  const snaps = [...snapshots].sort((a, b) => byStr(a.instance, b.instance));
  const seenInst = new Set<string>();
  for (const s of snaps) { if (seenInst.has(s.instance)) warnings.push(`two snapshots for instance ${s.instance}: the later one is ignored`); seenInst.add(s.instance); }
  const uniq = snaps.filter((s, i) => snaps.findIndex(t => t.instance === s.instance) === i);

  const snapFresh = (s: HaGraphSnapshot): Freshness => {
    const t = Date.parse(s.fetchedAt);
    const age = nowMs !== null && Number.isFinite(t) ? Math.max(0, Math.round((nowMs - t) / 1000)) : undefined;
    const stale = s.connected === false || (age !== undefined && age * 1000 > staleMs) || !Number.isFinite(t);
    return { source: 'snapshot', at: s.fetchedAt, ...(age !== undefined ? { ageSec: age } : {}), stale };
  };
  const modelFresh: Freshness = { source: 'model', at: undefined, stale: false };
  const fresh = new Map(uniq.map(s => [s.instance, snapFresh(s)] as const));
  const addEdge = (e: GraphEdge) => edges.push(e);

  // model nodes
  const known = new Set(model.nodes.map(n => n.id));
  for (const n of model.nodes) {
    nodes.set(modelId(n.id), { id: modelId(n.id), side: 'model', kind: n.kind, name: n.name, type: n.type, src: n.src,
      ...(n.wall ? { wall: n.wall } : {}), ...(n.rooms ? { rooms: n.rooms } : {}), ...(n.adjacent ? { adjacent: n.adjacent } : {}) });
    if (n.parent) {
      if (known.has(n.parent)) addEdge({ from: modelId(n.parent), to: modelId(n.id), type: 'contains', kind: 'model', source: 'house:' + (n.src ?? n.id), freshness: modelFresh });
      else warnings.push(`${n.id}: parent ${n.parent} is not in the model`);
    }
  }

  // HA nodes and registry edges, per instance
  const entityBy = new Map<string, string[]>();          // entity_id -> instances that have it
  const areaBy = new Map<string, string[]>();            // area_id -> instances
  for (const s of uniq) {
    const f = fresh.get(s.instance)!;
    const src = (what: string) => `ha:${s.instance}:${what}`;
    const areas = new Set((s.areas ?? []).map(a => a.area_id));
    for (const a of s.areas ?? []) {
      nodes.set(haId(s.instance, 'area', a.area_id), { id: haId(s.instance, 'area', a.area_id), side: 'ha', kind: 'area', name: a.name, instance: s.instance });
      areaBy.set(a.area_id, [...(areaBy.get(a.area_id) ?? []), s.instance]);
    }
    const devices = new Map((s.devices ?? []).map(d => [d.id, d] as const));
    const integ = (name: string) => {
      const id = haId(s.instance, 'integration', name);
      if (!nodes.has(id)) nodes.set(id, { id, side: 'ha', kind: 'integration', name, instance: s.instance });
      return id;
    };
    for (const d of s.devices ?? []) {
      const id = haId(s.instance, 'device', d.id);
      nodes.set(id, { id, side: 'ha', kind: 'device', name: d.name_by_user || d.name || d.id, instance: s.instance, type: [d.manufacturer, d.model].filter(Boolean).join(' ') || undefined });
      if (d.area_id && areas.has(d.area_id)) addEdge({ from: id, to: haId(s.instance, 'area', d.area_id), type: 'in_area', kind: 'ha', source: src('device_registry'), freshness: f });
      if (d.integration) addEdge({ from: id, to: integ(d.integration), type: 'by_integration', kind: 'ha', source: src('device_registry'), freshness: f });
    }
    for (const e of s.entities ?? []) {
      const id = haId(s.instance, 'entity', e.entity_id);
      const state = e.state ?? undefined;
      const availability = e.disabled_by ? 'disabled' : state === 'unavailable' || state === 'unknown' || f.stale ? 'unavailable' : 'ok';
      nodes.set(id, { id, side: 'ha', kind: 'entity', name: e.name || e.entity_id, instance: s.instance, type: e.entity_id.slice(0, e.entity_id.indexOf('.')),
        availability, deviceClass: e.device_class ?? undefined, ...(isOwnEntity(e) ? { own: true } : {}), ...(e.reported_at ? { reportedAt: e.reported_at } : {}) });
      entityBy.set(e.entity_id, [...(entityBy.get(e.entity_id) ?? []), s.instance]);
      const dev = e.device_id ? devices.get(e.device_id) : undefined;
      if (e.device_id && dev) addEdge({ from: id, to: haId(s.instance, 'device', e.device_id), type: 'of_device', kind: 'ha', source: src('entity_registry'), freshness: f });
      else if (e.device_id) warnings.push(`${s.instance}: ${e.entity_id} names device ${e.device_id}, which the snapshot lacks`);
      // the entity's own area wins over its device's
      const areaId = e.area_id || dev?.area_id;
      if (areaId && areas.has(areaId)) addEdge({ from: id, to: haId(s.instance, 'area', areaId), type: 'in_area', kind: 'ha', source: src(e.area_id ? 'entity_registry' : 'device_registry'), freshness: f });
      const integName = e.integration || e.platform || dev?.integration;
      if (integName) addEdge({ from: id, to: integ(integName), type: 'by_integration', kind: 'ha', source: src('entity_registry'), freshness: f });
    }
    for (const a of s.automations ?? []) {
      const id = haId(s.instance, 'automation', a.id);
      nodes.set(id, { id, side: 'ha', kind: 'automation', name: a.name || a.id, instance: s.instance });
      for (const ent of [...new Set(a.entities ?? [])]) {
        const target = (s.entities ?? []).some(e => e.entity_id === ent) ? haId(s.instance, 'entity', ent) : null;
        if (target) addEdge({ from: target, to: id, type: 'used_by', kind: 'ha', source: src('automation_config'), freshness: f });
        else warnings.push(`${s.instance}: automation ${a.id} uses unknown entity ${ent}`);
      }
    }
  }

  // entity resolution: an explicit instance picks one; otherwise every instance that has the id is a candidate
  const resolveEntity = (entity: string, instance?: string): { targets: string[]; ambiguous: boolean; unresolved: boolean } => {
    const have = entityBy.get(entity) ?? [];
    if (instance) {
      if (have.includes(instance)) return { targets: [haId(instance, 'entity', entity)], ambiguous: false, unresolved: false };
      return { targets: [], ambiguous: false, unresolved: true };
    }
    if (have.length === 1) return { targets: [haId(have[0], 'entity', entity)], ambiguous: false, unresolved: false };
    if (have.length > 1) return { targets: have.map(i => haId(i, 'entity', entity)), ambiguous: true, unresolved: false };
    return { targets: [], ambiguous: false, unresolved: true };
  };
  const unknownNode = (entity: string) => {
    const id = unknownEntityId(entity);
    if (!nodes.has(id)) nodes.set(id, { id, side: 'ha', kind: 'entity', name: entity, unknown: true, type: entity.slice(0, entity.indexOf('.')) });
    return id;
  };
  const freshOf = (target: string): Freshness => fresh.get(nodes.get(target)?.instance ?? '') ?? { source: 'snapshot', stale: true };
  const bindEdges = (from: string, entity: string, instance: string | undefined, kind: EdgeKind, source: string, role?: string) => {
    const r = resolveEntity(entity, instance);
    if (r.unresolved) {
      addEdge({ from, to: unknownNode(entity), type: 'binds', kind, source, freshness: kind === 'confirmed' ? { source: 'link', stale: false } : modelFresh, unresolved: true });
      return;
    }
    for (const t of r.targets) {
      addEdge({ from, to: t, type: 'binds', kind, source: role ? `${source}#${role}` : source, freshness: freshOf(t),
        ...(r.ambiguous ? { ambiguity: { candidates: r.targets.slice(), reason: `entity ${entity} exists on ${r.targets.length} HA instances` } } : {}) });
    }
  };

  // model bindings, then confirmed links (a confirmed link with an instance replaces an ambiguous model binding)
  const confirmedKey = new Set<string>();
  // a link written against a position ("ground.walls[2].openings[0]") whose opening now has a durable id is
  // not moved onto it (the position may hold another opening by now): it is reported, never retargeted (D5)
  const durableAt = new Map(model.nodes.filter(n => n.src && n.src !== n.id && n.kind === 'opening').map(n => [n.src!, n.id]));
  for (const l of opts.links ?? []) {
    if (known.has(l.from)) confirmedKey.add(`${l.from}|${l.entity}`);
    else if (durableAt.has(l.from)) warnings.push(`link from ${l.from} not applied: that position is now ${durableAt.get(l.from)} (a durable id); confirm the link again from it`);
    else warnings.push(`link from unknown model id ${l.from}`);
  }
  for (const n of model.nodes) {
    for (const b of n.entities ?? []) {
      const dup = confirmedKey.has(`${n.id}|${b.entity}`) && (opts.links ?? []).some(l => l.from === n.id && l.entity === b.entity && l.instance);
      if (dup) continue;
      bindEdges(modelId(n.id), b.entity, b.instance, 'model', `house:${n.src ?? n.id}.${b.role ?? 'entity'}`);
    }
  }
  for (const l of [...(opts.links ?? [])].filter(l => known.has(l.from)).sort((a, b) => byStr(a.from + a.entity, b.from + b.entity))) {
    bindEdges(modelId(l.from), l.entity, l.instance, 'confirmed', `link:${l.by ?? 'user'}`);
  }

  // room -> area: the house's `area`, else a room named like exactly one area (inferred)
  for (const n of model.nodes.filter(n => n.kind === 'room')) {
    if (n.area) {
      const have = areaBy.get(n.area) ?? [];
      if (!have.length) { addEdge({ from: modelId(n.id), to: unknownAreaNode(nodes, n.area), type: 'room_area', kind: 'model', source: `house:${n.src ?? n.id}.area`, freshness: modelFresh, unresolved: true }); continue; }
      for (const i of have) addEdge({ from: modelId(n.id), to: haId(i, 'area', n.area), type: 'room_area', kind: 'model', source: `house:${n.src ?? n.id}.area`, freshness: fresh.get(i)!,
        ...(have.length > 1 ? { ambiguity: { candidates: have.map(x => haId(x, 'area', n.area!)), reason: `area ${n.area} exists on ${have.length} HA instances` } } : {}) });
    } else if (n.name) {
      const hits = [...nodes.values()].filter(a => a.side === 'ha' && a.kind === 'area' && a.name && norm(a.name) === norm(n.name!)).sort((a, b) => byStr(a.id, b.id));
      for (const a of hits) addEdge({ from: modelId(n.id), to: a.id, type: 'room_area', kind: 'inferred', source: 'name-match', freshness: freshOf(a.id),
        ...(hits.length > 1 ? { ambiguity: { candidates: hits.map(h => h.id), reason: `${hits.length} areas are named "${a.name}"` } } : {}) });
    }
  }

  edges.sort((a, b) => byStr(a.from, b.from) || byStr(a.to, b.to) || byStr(a.type, b.type) || byStr(a.kind, b.kind) || byStr(a.source, b.source));
  const out = new Map<string, GraphEdge[]>(), inn = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e);
    (inn.get(e.to) ?? inn.set(e.to, []).get(e.to)!).push(e);
  }
  const sortedNodes = new Map([...nodes].sort(([a], [b]) => byStr(a, b)));
  return {
    revision: model.revision, nodes: sortedNodes, edges, out, in: inn, warnings,
    instances: uniq.map(s => ({ instance: s.instance, fetchedAt: s.fetchedAt, stale: fresh.get(s.instance)!.stale, connected: s.connected !== false, revision: s.revision === undefined ? undefined : String(s.revision), unread: [...(s.unread ?? [])].sort() })),
  };
}

function unknownAreaNode(nodes: Map<string, GraphNode>, area: string) {
  const id = `ha:?:area:${area}`;
  if (!nodes.has(id)) nodes.set(id, { id, side: 'ha', kind: 'area', name: area, unknown: true });
  return id;
}

/** The same graph with Home Assistant's ids and names as numbers ("1:entity:light.4", "1:device:2"), for an answer that
 *  goes to somebody who should not read them (#282). The kinds, the relationships, the device classes and the house's own
 *  names stay. The numbers follow the sorted ids, so they hold for one set of snapshots. */
export function hideHa(g: HomeGraph): HomeGraph {
  const instances = new Map(g.instances.map((i, k) => [i.instance, String(k + 1)] as const)), count = new Map<string, number>(), to = new Map<string, string>();
  for (const n of [...g.nodes.values()].filter((x) => x.side === 'ha')) {
    const domain = n.kind === 'entity' ? n.type || 'entity' : '', of = `ha:${n.instance === undefined ? '?' : instances.get(n.instance) ?? '?'}:${n.kind}:${domain && domain + '.'}`;
    count.set(of, (count.get(of) ?? 0) + 1);
    to.set(n.id, of + count.get(of));
  }
  const at = (id: string) => to.get(id) ?? id, isEntity = (name?: string) => !!name && /^[a-z_]+\.[a-z0-9_]+$/.test(name);
  const nodes = new Map([...g.nodes.values()].map((n): [string, GraphNode] => {
    if (n.side === 'model') return [n.id, isEntity(n.name) ? { ...n, name: undefined } : n];
    // a battery is known by its id where the class is missing: say so before the id goes
    const battery = n.kind === 'entity' && !n.deviceClass && /_battery(_level)?$/.test(n.id) ? 'battery' : n.deviceClass;
    return [at(n.id), { id: at(n.id), side: 'ha', kind: n.kind, ...(n.kind === 'entity' && n.type ? { type: n.type } : {}), ...(n.instance === undefined ? {} : { instance: instances.get(n.instance) }),
      ...(n.unknown ? { unknown: true } : {}), ...(n.availability ? { availability: n.availability } : {}), ...(battery ? { deviceClass: battery } : {}), ...(n.reportedAt ? { reportedAt: n.reportedAt } : {}) }];
  }));
  const source = (e: GraphEdge) => (e.source.startsWith('link:') ? 'link' : e.source.startsWith('ha:') ? 'ha:' + e.source.split(':').pop() : e.source);
  const edges = g.edges.map((e): GraphEdge => ({ ...e, from: at(e.from), to: at(e.to), source: source(e), ...(e.ambiguity ? { ambiguity: { candidates: e.ambiguity.candidates.map(at), reason: 'several match' } } : {}) }));
  const out = new Map<string, GraphEdge[]>(), inn = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e);
    (inn.get(e.to) ?? inn.set(e.to, []).get(e.to)!).push(e);
  }
  return { revision: g.revision, nodes, edges, out, in: inn, warnings: [], instances: g.instances.map((i) => ({ ...i, instance: instances.get(i.instance)! })) };
}

// ---- traversal ---------------------------------------------------------------------------------------------

export interface Step { type: EdgeType | EdgeType[]; dir?: 'out' | 'in'; kinds?: EdgeKind[] }
export interface Hit { id: string; via: GraphEdge[] }

const edgesOf = (g: HomeGraph, id: string, dir: 'out' | 'in') => (dir === 'out' ? g.out : g.in).get(id) ?? [];

/** Follows a chain of steps from `start`; every path is kept (many entities per device give many hits). */
export function walk(g: HomeGraph, start: string, steps: Step[]): Hit[] {
  let frontier: Hit[] = [{ id: start, via: [] }];
  for (const s of steps) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    const next: Hit[] = [];
    for (const h of frontier) for (const e of edgesOf(g, h.id, s.dir ?? 'out')) {
      if (!types.includes(e.type) || (s.kinds && !s.kinds.includes(e.kind))) continue;
      const id = (s.dir ?? 'out') === 'out' ? e.to : e.from;
      if (!h.via.includes(e)) next.push({ id, via: [...h.via, e] });
    }
    frontier = next;
  }
  return frontier.sort((a, b) => byStr(a.id, b.id));
}

/** Every model node at or below `id` (a building, floor or room), by containment. */
export function descendants(g: HomeGraph, id: string): string[] {
  const out: string[] = [], todo = [id], seen = new Set([id]);
  while (todo.length) for (const e of edgesOf(g, todo.pop()!, 'out')) if (e.type === 'contains' && !seen.has(e.to)) { seen.add(e.to); out.push(e.to); todo.push(e.to); }
  return out.sort(byStr);
}

export interface Chain { thing: string; entity: string; device?: string; integration?: string; kinds: EdgeKind[]; ambiguous: boolean; unresolved: boolean; availability?: string; stale: boolean }

/** Room -> things in it -> bound entities -> devices -> integrations, one row per binding. */
export function roomChains(g: HomeGraph, room: string, filter?: (n: GraphNode) => boolean): Chain[] {
  const rows: Chain[] = [];
  for (const t of [room, ...descendants(g, room)]) {
    const n = g.nodes.get(t);
    if (!n || (filter && !filter(n))) continue;
    for (const b of walk(g, t, [{ type: 'binds' }])) {
      const e = b.via[0], ent = g.nodes.get(b.id)!;
      const dev = walk(g, b.id, [{ type: 'of_device' }])[0];
      const integ = walk(g, dev?.id ?? b.id, [{ type: 'by_integration' }])[0] ?? walk(g, b.id, [{ type: 'by_integration' }])[0];
      rows.push({ thing: t, entity: b.id, ...(dev ? { device: dev.id } : {}), ...(integ ? { integration: integ.id } : {}), kinds: [e.kind], ambiguous: !!e.ambiguity, unresolved: !!e.unresolved,
        availability: ent.availability, stale: e.freshness.stale });
    }
  }
  return rows.sort((a, b) => byStr(a.thing, b.thing) || byStr(a.entity, b.entity));
}

/** Back from an entity: the device it belongs to, its sibling entities, the model things bound to it and the rooms they stand in. */
export function entityContext(g: HomeGraph, entity: string) {
  const devices = walk(g, entity, [{ type: 'of_device' }]).map(h => h.id);
  const siblings = devices.flatMap(d => walk(g, d, [{ type: 'of_device', dir: 'in' }]).map(h => h.id)).filter(id => id !== entity);
  const bound = walk(g, entity, [{ type: 'binds', dir: 'in' }]);
  const things = bound.map(h => ({ id: h.id, kind: h.via[0].kind, ambiguous: !!h.via[0].ambiguity, rooms: ancestors(g, h.id, 'room') }));
  const areas = walk(g, entity, [{ type: 'in_area' }]).map(h => h.id);
  const automations = walk(g, entity, [{ type: 'used_by' }]).map(h => h.id);
  return { entity, devices, siblings: [...new Set(siblings)].sort(byStr), things, areas, automations };
}

/** The ancestors of a model node (nearest first), optionally only of one kind. */
export function ancestors(g: HomeGraph, id: string, kind?: ModelKind): string[] {
  const out: string[] = [];
  let cur = id;
  for (let guard = 0; guard < 16; guard++) {
    const p = (g.in.get(cur) ?? []).find(e => e.type === 'contains');
    if (!p) break;
    cur = p.from;
    if (!kind || g.nodes.get(cur)?.kind === kind) out.push(cur);
  }
  return out;
}

// ---- queries -------------------------------------------------------------------------------------------------

export type WindowStatus = 'monitored' | 'offline' | 'unresolved' | 'possible' | 'unmonitored' | 'unknown';
export interface WindowReport {
  id: string; name?: string; room?: string; status: WindowStatus;
  entities: { id: string; kind: EdgeKind; availability?: string; ambiguous: boolean }[];
  candidates: string[];          // contact sensors in the room's area that nothing is bound to (inferred, not applied)
  reason: string;
}

const isContact = (n: GraphNode | undefined) => !!n && n.kind === 'entity' && !n.own && n.type === 'binary_sensor' && (!n.deviceClass || CONTACT_CLASSES.has(n.deviceClass));
const isContactStrict = (n: GraphNode | undefined) => isContact(n) && !!n!.deviceClass;

/** Windows and what watches them. `unmonitored` means HA was read (fresh) and nothing is bound or likely;
 *  `unknown` means HA was not read, so absence cannot be confirmed. */
export function findWindows(g: HomeGraph, only: (n: GraphNode) => boolean = (n) => n.type === 'window'): WindowReport[] {
  const haKnown = g.instances.some(i => i.connected && !i.stale && !i.unread.length);
  const boundElsewhere = new Set<string>();
  for (const e of g.edges) if (e.type === 'binds' && e.kind !== 'inferred') boundElsewhere.add(e.to);
  const rows: WindowReport[] = [];
  for (const [id, n] of g.nodes) {
    if (n.side !== 'model' || n.kind !== 'opening' || !only(n)) continue;
    const room = ancestors(g, id, 'room')[0];
    const bindings = walk(g, id, [{ type: 'binds' }]);
    const entities = bindings.map(b => ({ id: b.id, kind: b.via[0].kind, availability: g.nodes.get(b.id)?.availability, ambiguous: !!b.via[0].ambiguity }));
    const base = { id, name: n.name, room, entities };
    if (bindings.length) {
      const live = bindings.filter(b => !b.via[0].unresolved && !b.via[0].freshness.stale && g.nodes.get(b.id)?.availability === 'ok');
      const resolved = bindings.filter(b => !b.via[0].unresolved);
      if (!resolved.length) { rows.push({ ...base, status: 'unresolved', candidates: [], reason: 'bound entity is not in any HA snapshot' }); continue; }
      if (!live.length) { rows.push({ ...base, status: 'offline', candidates: [], reason: 'bound entity is unavailable or its snapshot is stale' }); continue; }
      rows.push({ ...base, status: 'monitored', candidates: [], reason: live.some(b => b.via[0].kind === 'confirmed') ? 'confirmed link' : 'bound in the house file' });
      continue;
    }
    // nothing bound: what could fit?
    const areaIds = room ? walk(g, room, [{ type: 'room_area' }]).map(h => h.id) : [];
    const cands = areaIds.flatMap(a => walk(g, a, [{ type: 'in_area', dir: 'in' }]).map(h => h.id)).filter(e => isContactStrict(g.nodes.get(e)) && !boundElsewhere.has(e));
    const candidates = [...new Set(cands)].sort(byStr);
    if (candidates.length) rows.push({ ...base, status: 'possible', candidates, reason: `${candidates.length} unbound contact sensor(s) in the room's area` });
    else if (!haKnown) rows.push({ ...base, status: 'unknown', candidates: [], reason: 'no fresh HA snapshot, so absence is not confirmed' });
    else if (!areaIds.length) rows.push({ ...base, status: 'unknown', candidates: [], reason: 'its room has no known HA area, so nothing could be matched' });
    else rows.push({ ...base, status: 'unmonitored', candidates: [], reason: 'nothing bound and no unbound contact sensor in its area' });
  }
  return rows.sort((a, b) => byStr(a.id, b.id));
}

export interface DuplicateGroup { scope: string; name: string; ids: string[]; effect: string }

/** Names used twice where a name is meant to find one thing: rooms on a floor, areas and devices per instance,
 *  entity names per instance, and area/room names that match across instances. */
export function findDuplicateNames(g: HomeGraph): DuplicateGroup[] {
  const groups = new Map<string, { scope: string; name: string; ids: string[] }>();
  const add = (scope: string, name: string | undefined, id: string) => {
    if (!name) return;
    const k = scope + '|' + norm(name);
    const x = groups.get(k) ?? { scope, name, ids: [] };
    x.ids.push(id); groups.set(k, x);
  };
  for (const [id, n] of g.nodes) {
    if (n.unknown) continue;
    if (n.side === 'model') {
      if (n.kind === 'room') add(`model:${ancestors(g, id, 'floor')[0] ?? ''}:room`, n.name, id);
      else if (n.kind === 'floor' || n.kind === 'building') add('model:' + n.kind, n.name, id);
    } else if (n.kind === 'area' || n.kind === 'device' || n.kind === 'entity') add(`ha:${n.instance}:${n.kind}`, n.name, id);
  }
  const effect = (scope: string) => scope.startsWith('model:') ? 'a name lookup cannot tell the rooms apart; use the key or id'
    : scope.endsWith(':area') ? 'name matching cannot choose an area; use the area id'
    : 'a name search finds several; use the entity or device id';
  const rows: DuplicateGroup[] = [...groups.values()].filter(x => x.ids.length > 1).map(x => ({ scope: x.scope, name: x.name, ids: x.ids.sort(byStr), effect: effect(x.scope) }));
  // the same area name on several instances is not a clash, but an inferred room link then has several targets
  const ambiguous = g.edges.filter(e => e.ambiguity && e.kind === 'inferred' && e.type === 'room_area');
  for (const e of ambiguous) if (!rows.some(r => r.scope === 'link' && r.ids.join() === e.ambiguity!.candidates.join())) rows.push({ scope: 'link', name: g.nodes.get(e.from)?.name ?? e.from, ids: e.ambiguity!.candidates.slice().sort(byStr), effect: e.ambiguity!.reason });
  return rows.sort((a, b) => byStr(a.scope, b.scope) || byStr(a.name, b.name));
}

/** Everything that is not clean: ambiguous or unresolved edges, stale links, stale instances. */
export function findProblems(g: HomeGraph) {
  return {
    ambiguous: g.edges.filter(e => e.ambiguity),
    unresolved: g.edges.filter(e => e.unresolved),
    stale: g.instances.filter(i => i.stale).map(i => i.instance),
    warnings: g.warnings,
  };
}

/** A stable fingerprint of nodes and edges, to prove a rebuild gives the same graph. */
export function graphDigest(g: HomeGraph): string {
  // when an entity last reported is not part of what the graph says: it changes with every state
  const text = JSON.stringify([[...g.nodes.values()], g.edges, g.instances, g.warnings], (k, v) => (k === 'reportedAt' ? undefined : v));
  let a = 0x811c9dc5, b = 0x1000193;                 // two FNV-style lanes: no crypto needed for a fingerprint
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 0x01000193); b = Math.imul(b + text.charCodeAt(i), 0x85ebca6b) ^ (b >>> 13); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export function graphStats(g: HomeGraph) {
  const kinds: Record<string, number> = {};
  for (const e of g.edges) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
  return { nodes: g.nodes.size, edges: g.edges.length, byKind: kinds, instances: g.instances };
}
