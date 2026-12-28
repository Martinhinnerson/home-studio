// K5 (#282) · Bounded questions about the home graph, for the CLI, MCP and later chat. Pure and read-only.
// Every row answers 'present', 'absent' or 'unknown': 'absent' needs a fresh and complete Home Assistant snapshot
// that shows nothing; whenever something was not read, the answer is 'unknown'. Entity states are never returned.
import { ancestors, descendants, entityContext, findWindows, modelId, type EdgeType, type GraphEdge, type HomeGraph } from './home-graph.ts';

export const TOPICS = ['windows', 'batteries', 'links', 'entities'] as const;
export const RELATIONS: EdgeType[] = ['contains', 'binds', 'room_area', 'in_area', 'of_device', 'by_integration', 'used_by'];
export const ANSWERS = ['present', 'absent', 'unknown'] as const;
export const FRESHNESS = ['fresh', 'stale'] as const;
export interface Question {
  topic: string; entity?: string; room?: string; floor?: string; rel?: string; answer?: string; fresh?: string;
  fields?: string; limit?: number; cursor?: string;
}
type Answer = typeof ANSWERS[number];
type Row = Record<string, unknown>;

export class KnowledgeError extends Error {
  constructor(message: string, readonly status = 2) { super(message); }
}
const bad = (message: string): never => { throw new KnowledgeError(message); };

export const FIELDS: Record<string, string[]> = {
  windows: ['id', 'name', 'room', 'floor', 'answer', 'status', 'reason', 'entities', 'candidates', 'stale', 'evidence'],
  batteries: ['id', 'name', 'type', 'room', 'floor', 'answer', 'reason', 'device', 'battery', 'stale', 'evidence'],
  entities: ['id', 'name', 'type', 'class', 'answer', 'reason', 'room', 'floor', 'available', 'reported', 'device', 'siblings', 'area', 'integration', 'bound_by', 'used_by', 'stale', 'evidence'],
  links: ['from', 'rel', 'to', 'kind', 'source', 'stale', 'ambiguous', 'unresolved'],
};
const DEFAULT_LIMIT = 20, MAX_LIMIT = 100;
/** Characters of rows one page holds, whatever the limit says. */
const MAX_ROWS_TEXT = 10_000;
const BATTERY_ID = /_battery(_level)?$/;

const short = (id: string) => id.replace(/^model:/, '').replace(/^ha:/, '');
const cut = (s: unknown) => (typeof s === 'string' && s.length > 80 ? s.slice(0, 80) + '…' : s);
const step = (e: GraphEdge) => `${short(e.from)} -${e.type}(${e.kind}${e.freshness.stale ? ',stale' : ''}${e.ambiguity ? ',ambiguous' : ''}${e.unresolved ? ',unknown-id' : ''})-> ${short(e.to)}`;

/** The model nodes a question is about: one room, one floor, or everything. */
function scope(g: HomeGraph, q: Question): string[] {
  const all = [...g.nodes.values()].filter((n) => n.side === 'model');
  const pick = (kind: 'floor' | 'room', want: string, within: typeof all) => {
    const w = want.toLowerCase(), of = within.filter((n) => n.kind === kind);
    const exact = of.filter((n) => n.id === modelId(want));
    const hits = exact.length ? exact : of.filter((n) => short(n.id).split('/').pop()!.replace(/^floor:/, '').toLowerCase() === w || n.name?.toLowerCase() === w);
    if (hits.length === 1) return hits[0].id;
    const list = (hits.length ? hits : of).slice(0, 20).map((n) => short(n.id).replace(/^floor:/, '')).join(', ');
    throw new KnowledgeError(hits.length ? `${kind} '${want.slice(0, 60)}' matches several: ${list}` : `no ${kind} '${want.slice(0, 60)}'. There are: ${list || 'none'}`, hits.length ? 2 : 4);
  };
  let ids = all.map((n) => n.id);
  if (q.floor !== undefined) { const f = pick('floor', q.floor, all); ids = [f, ...descendants(g, f)]; }
  if (q.room !== undefined) { const r = pick('room', q.room, all.filter((n) => ids.includes(n.id))); ids = [r, ...descendants(g, r)]; }
  return ids.sort();
}

const where = (g: HomeGraph, id: string) => {
  const room = ancestors(g, id, 'room')[0], floor = ancestors(g, id, 'floor')[0];
  return { ...(room ? { room: short(room) } : {}), ...(floor ? { floor: floor.replace('model:floor:', '') } : {}) };
};

/** Absence can only be claimed when every snapshot given is connected, recent and complete. */
const complete = (g: HomeGraph) => g.instances.length > 0 && g.instances.every((i) => i.connected && !i.stale && !i.unread.length);

function windows(g: HomeGraph, ids: Set<string>): Row[] {
  return findWindows(g).filter((w) => ids.has(w.id)).map((w) => {
    let answer: Answer = w.status === 'monitored' || w.status === 'offline' ? 'present' : w.status === 'unmonitored' ? 'absent' : 'unknown';
    let reason = w.reason;
    if (answer === 'absent' && !complete(g)) { answer = 'unknown'; reason = 'not every snapshot is fresh and complete, so absence is not confirmed'; }
    const binds = (g.out.get(w.id) ?? []).filter((e) => e.type === 'binds');
    const areas = w.room ? (g.out.get(w.room) ?? []).filter((e) => e.type === 'room_area') : [];
    const candidates = w.candidates.flatMap((c) => (g.out.get(c) ?? []).filter((e) => e.type === 'in_area'));
    return { id: short(w.id), name: cut(w.name), ...where(g, w.id), answer, status: w.status, reason,
      entities: w.entities.map((e) => short(e.id)).slice(0, 4), candidates: w.candidates.map(short).slice(0, 4),
      stale: binds.some((e) => e.freshness.stale) || g.instances.some((i) => i.stale),
      evidence: [...binds, ...(binds.length ? [] : [...areas, ...candidates])].slice(0, 6).map(step) };
  });
}

/** What runs on a battery: a modelled thing whose Home Assistant device has a battery entity, and devices in the
 *  scoped rooms' areas that do but are bound to nothing in the model. */
function batteries(g: HomeGraph, ids: Set<string>): Row[] {
  const isBattery = (id: string) => {
    const n = g.nodes.get(id);
    return !!n && !n.unknown && (n.type === 'sensor' || n.type === 'binary_sensor') && (n.deviceClass === 'battery' || BATTERY_ID.test(id));
  };
  const out = (id: string, type: EdgeType) => (g.out.get(id) ?? []).filter((e) => e.type === type);
  const into = (id: string, type: EdgeType) => (g.in.get(id) ?? []).filter((e) => e.type === type);
  const staleInstance = (id: string) => g.instances.some((i) => i.instance === g.nodes.get(id)?.instance && i.stale);
  const reached = new Set<string>(), rows: Row[] = [];
  for (const id of ids) {
    const n = g.nodes.get(id)!;
    const binds = out(id, 'binds');
    if (n.kind === 'room' || n.kind === 'floor' || n.kind === 'building') continue;
    if (!binds.length && !['device', 'motion', 'leak', 'power'].includes(n.type ?? '')) continue;
    let answer: Answer = 'unknown', reason = 'nothing in the house file binds it to Home Assistant';
    let device: string | undefined, battery: string | undefined, evidence: GraphEdge[] = binds.slice(0, 2), stale = false;
    const real = binds.filter((e) => !e.unresolved);
    if (binds.length && !real.length) reason = g.instances.length ? 'bound entity is not in any snapshot' : 'no Home Assistant snapshot was given';
    for (const b of real) {
      const dev = out(b.to, 'of_device')[0];
      if (dev) { device = short(dev.to); reached.add(dev.to); }
      const own = isBattery(b.to) ? b.to : dev ? into(dev.to, 'of_device').find((e) => isBattery(e.from))?.from : undefined;
      stale ||= b.freshness.stale;
      if (own) {
        answer = 'present'; battery = short(own); reason = 'its device reports a battery entity';
        evidence = [b, ...(dev ? [dev, ...into(dev.to, 'of_device').filter((e) => e.from === own && own !== b.to)] : [])];
        stale = b.freshness.stale;
        break;
      }
      evidence = dev ? [b, dev] : [b];
      reason = !dev ? 'its entity belongs to no device in the snapshot' : 'its device has no battery entity in the snapshot';
    }
    // absent only if every bound entity resolved to a device in complete data and none has a battery
    if (answer !== 'present' && real.length && real.length === binds.length && real.every((b) => !b.ambiguity && out(b.to, 'of_device').length)) {
      if (complete(g)) answer = 'absent';
      else reason = 'not every snapshot is fresh and complete, so absence is not confirmed';
    }
    rows.push({ id: short(id), name: cut(n.name), type: n.type, ...where(g, id), answer, reason, ...(device ? { device } : {}), ...(battery ? { battery } : {}), stale, evidence: evidence.map(step) });
  }
  const seen = new Set<string>();
  for (const room of ids) {
    if (g.nodes.get(room)!.kind !== 'room') continue;
    for (const link of out(room, 'room_area')) for (const at of into(link.to, 'in_area')) {
      // a device in the area itself, or the device of an entity placed there
      const own = g.nodes.get(at.from)?.kind === 'device' ? undefined : out(at.from, 'of_device')[0];
      const dev = own ? own.to : at.from;
      if (g.nodes.get(dev)?.kind !== 'device' || reached.has(dev) || seen.has(dev)) continue;
      // the entity's own area wins over its device's
      const found = into(dev, 'of_device').find((e) => isBattery(e.from) && out(e.from, 'in_area').some((a) => a.to === link.to));
      if (!found) continue;
      seen.add(dev);
      rows.push({ id: short(dev), name: cut(g.nodes.get(dev)!.name), type: 'ha_device', ...where(g, room), room: short(room), answer: 'present',
        reason: `a battery device in the room's area that nothing here binds${link.ambiguity || link.kind === 'inferred' ? ' (the room-area link is not certain)' : ''}`,
        device: short(dev), battery: short(found.from), stale: staleInstance(dev), evidence: [step(link), step(at), step(found)] });
    }
  }
  return rows.sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
}

/** What a Home Assistant entity belongs to: its device, area and integration, the modelled things bound to it, the
 *  automations that use it, and when it last reported. One entity, or those of the scope: bound there, or in its rooms' areas. */
function entities(g: HomeGraph, ids: Set<string>, q: Question): Row[] {
  const isEntity = (id: string) => g.nodes.get(id)?.kind === 'entity';
  let want = [...g.nodes.keys()].filter(isEntity);
  if (q.entity !== undefined) {
    const e = q.entity.replace(/^ha:/, '');
    want = want.filter((id) => short(id) === e || id.endsWith(':entity:' + e));
    if (!want.length) return [{ id: cut(e), answer: complete(g) ? 'absent' : 'unknown', reason: complete(g) ? 'no snapshot given has it' : 'not every snapshot is fresh and complete, so absence is not confirmed', stale: g.instances.some((i) => i.stale), evidence: [] }];
  } else if (q.floor !== undefined || q.room !== undefined) {
    const near = new Set<string>();
    for (const id of ids) for (const e of g.out.get(id) ?? []) {
      if (e.type === 'binds') near.add(e.to);
      if (e.type === 'room_area') for (const a of g.in.get(e.to) ?? []) if (a.type === 'in_area') near.add(a.from);
    }
    want = want.filter((id) => near.has(id));
  }
  return want.map((id) => {
    const n = g.nodes.get(id)!, c = entityContext(g, id), of = (type: EdgeType) => (g.out.get(id) ?? []).find((e) => e.type === type);
    const thing = c.things[0]?.id, room = thing ?? (c.areas[0] ? (g.in.get(c.areas[0]) ?? []).find((e) => e.type === 'room_area')?.from : undefined);
    const at = room === undefined ? {} : g.nodes.get(room)?.kind === 'room' ? { ...where(g, room), room: short(room) } : where(g, room);
    const known = !n.unknown;
    return { id: short(id), name: cut(n.name), type: n.type, ...(n.deviceClass ? { class: n.deviceClass } : {}),
      answer: known ? 'present' : complete(g) ? 'absent' : 'unknown',
      reason: known ? 'it is in the snapshot' : complete(g) ? 'the house file names it and no snapshot given has it' : g.instances.length ? 'not every snapshot is fresh and complete, so absence is not confirmed' : 'no Home Assistant snapshot was given',
      ...at, ...(known ? { available: n.availability } : {}), ...(n.reportedAt ? { reported: n.reportedAt } : {}),
      ...(c.devices[0] ? { device: short(c.devices[0]), siblings: c.siblings.length } : {}), ...(c.areas[0] ? { area: short(c.areas[0]) } : {}),
      ...(of('by_integration') ? { integration: short(of('by_integration')!.to) } : {}),
      bound_by: c.things.map((t) => short(t.id)).slice(0, 6), used_by: c.automations.map(short).slice(0, 6),
      stale: known ? g.instances.some((i) => i.instance === n.instance && i.stale) : g.instances.some((i) => i.stale),
      evidence: [...(g.in.get(id) ?? []).filter((e) => e.type === 'binds'), ...(g.out.get(id) ?? []).filter((e) => e.type === 'of_device' || e.type === 'in_area')].slice(0, 6).map(step) };
  }).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The relationships reachable from the scope, one row each, with who says so. */
function links(g: HomeGraph, ids: Set<string>): Row[] {
  const found = new Set<GraphEdge>(), seen = new Set(ids), todo = [...ids];
  while (todo.length) {
    const id = todo.pop()!;
    for (const e of g.out.get(id) ?? []) {
      if (e.type === 'contains' && !seen.has(e.to)) continue;   // stay inside the scope
      found.add(e);
      if (!seen.has(e.to)) { seen.add(e.to); todo.push(e.to); }
    }
  }
  return g.edges.filter((e) => found.has(e)).map((e) => ({ from: short(e.from), rel: e.type, to: short(e.to), kind: e.kind, source: cut(e.source), stale: e.freshness.stale,
    ...(e.ambiguity ? { ambiguous: true } : {}), ...(e.unresolved ? { unresolved: true } : {}) }));
}

const fingerprint = (text: string) => {
  let a = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
  return (a >>> 0).toString(36);
};

export function askGraph(g: HomeGraph, q: Question) {
  if (!(TOPICS as readonly string[]).includes(q.topic)) bad(`unsupported question '${q.topic.slice(0, 40)}'. It answers: ${TOPICS.join(', ')}`);
  const oneOf = (name: string, value: string | undefined, list: readonly string[]) => {
    if (value !== undefined && !list.includes(value)) bad(`${name} is one of: ${list.join(', ')}`);
  };
  oneOf('rel', q.rel, RELATIONS); oneOf('answer', q.answer, ANSWERS); oneOf('fresh', q.fresh, FRESHNESS);
  if (q.rel !== undefined && q.topic !== 'links') bad('rel filters links only');
  if (q.answer !== undefined && q.topic === 'links') bad('answer filters windows, batteries and entities only');
  if (q.entity !== undefined && (q.topic !== 'entities' || q.room !== undefined || q.floor !== undefined)) bad('entity goes with the question entities, without room or floor');
  const fields = q.fields === undefined ? undefined : q.fields.split(',').map((f) => f.trim()).filter(Boolean);
  const unknown = fields?.filter((f) => !FIELDS[q.topic].includes(f));
  if (unknown?.length) bad(`${q.topic} has no field '${unknown[0].slice(0, 40)}'. Fields: ${FIELDS[q.topic].join(', ')}`);
  const limit = q.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) bad(`limit must be 1..${MAX_LIMIT}`);

  const ids = new Set(scope(g, q));
  const all = (q.topic === 'windows' ? windows : q.topic === 'batteries' ? batteries : q.topic === 'entities' ? entities : links)(g, ids, q);
  const counts: Record<string, number> = {};
  for (const r of all) { const k = String(q.topic === 'links' ? r.rel : r.answer); counts[k] = (counts[k] ?? 0) + 1; }
  const matched = all.filter((r) => (q.rel === undefined || r.rel === q.rel) && (q.answer === undefined || r.answer === q.answer)
    && (q.fresh === undefined || r.stale === (q.fresh === 'stale')));

  const digest = fingerprint(JSON.stringify([g.revision, q.topic, matched]));
  let from = 0;
  if (q.cursor !== undefined) {
    const m = /^(\d{1,7})\.(\w{1,8})$/.exec(q.cursor) ?? bad('that is not a cursor from this query');
    if (m[2] !== digest) bad('the cursor is from another query or the data changed. Start again without it');
    from = Number(m[1]);
  }
  const rows: Row[] = [];
  let size = 0;
  for (let i = from; i < matched.length && rows.length < limit; i++) {
    const row = fields ? Object.fromEntries(fields.filter((f) => f in matched[i]).map((f) => [f, matched[i][f]])) : matched[i];
    size += JSON.stringify(row).length;
    if (rows.length && size > MAX_ROWS_TEXT) break;
    rows.push(row);
  }
  const next = from + rows.length;
  return {
    topic: q.topic, total: matched.length, counts,
    snapshots: g.instances.map((i) => ({ instance: i.instance, fetchedAt: i.fetchedAt, stale: i.stale, connected: i.connected, ...(i.unread.length ? { unread: i.unread } : {}) })),
    rows, ...(next < matched.length ? { next: `${next}.${digest}` } : {}),
    ...(g.instances.length ? {} : { note: 'No Home Assistant snapshot was given, so nothing can be confirmed absent.' }),
  };
}
