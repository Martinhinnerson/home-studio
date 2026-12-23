// E6 · Spatial automation explorer (task #244), first slice: sensor -> automation -> affected entities -> model things
// and rooms. Pure and read-only: it takes the house model, the K2 graph, the K1 snapshot and optional files (automation
// configs, recorded traces) and returns a plain result. Nothing here reads HA or writes anything.
//
// Every link carries its provenance, strongest first:
//   trace     a recorded execution trace (HA's trace format) shows it happened
//   config    an automation config supplied as a file declares it (not that it ever ran)
//   inferred  guessed from names, areas or the snapshot's unordered entity list. Never recorded execution.
// The snapshot (K1) carries automation metadata from states only; configs need an admin token and are never read here.
// An automation with a config or a trace gets no inferred links: recorded data replaces guessing.

import type { HaSnapshotV1, SnapEntity } from '../ha/snapshot.ts';
import { kindOf } from './capabilities.ts';
import { ancestors, walk, type EdgeKind, type HomeGraph } from './home-graph.ts';

export type Provenance = 'trace' | 'config' | 'inferred';
export type Role = 'trigger' | 'condition' | 'action';
export interface PlacedRoom { room: string; name?: string; via: 'thing' | 'area'; kind: EdgeKind; thing?: string }
export interface AutoLink {
  entity: string; name?: string; role: Role; provenance: Provenance; sources: Provenance[];
  /** Why this link exists, one line per source. */
  evidence: string[];
  /** The entity is in the snapshot. False: the automation names something HA does not have. */
  exists: boolean;
  /** Device kind from the E3 capability catalogue, when known. */
  kind?: string;
  /** Number of recorded runs that show it (trace only). */
  runs?: number;
  /** A trace shows it but the supplied config does not mention it. */
  conflict?: boolean;
  rooms: PlacedRoom[];
}
export type Basis = 'trace' | 'config' | 'config+trace' | 'inferred';
export interface TracedAutomation {
  id: string | null; entity_id: string | null; name: string; state: string | null; lastTriggered: string | null; area_id: string | null;
  inSnapshot: boolean; basis: Basis;
  triggers: AutoLink[]; conditions: AutoLink[]; affects: AutoLink[];
  /** Triggers with no entity (time, sun, event ...), from the config. */
  otherTriggers: string[];
  runs: { count: number; failed: number; last?: { start?: string; state?: string; trigger?: string; error?: string; stoppedAt?: string } };
  conflicts: string[];
  missing: string[];
  notes: string[];
}
export interface RoomSensor {
  entity: string; name?: string; placement: PlacedRoom;
  automations: { id: string | null; entity_id: string | null; name: string; basis: Basis; provenance: Provenance; affects: { entity: string; name?: string; provenance: Provenance; rooms: string[] }[] }[];
}
export interface RoomView { room: string; name?: string; sensors: RoomSensor[]; affectedHere: { entity: string; name?: string; provenance: Provenance; automation: string; from: string[] }[] }
export interface AutomationTrace {
  automations: TracedAutomation[];
  rooms: RoomView[];
  /** Linked entities with no room: no bound thing and no area that a room is tied to. */
  unplaced: { entity: string; automations: string[] }[];
  summary: { automations: number; config: number; trace: number; inferredOnly: number; links: Record<Provenance, number>; conflicts: number; missing: number };
  warnings: string[];
}
export interface TraceFilter { room?: string; entity?: string }

// ---- inputs -----------------------------------------------------------------------------------------------------

type Json = any;
const arr = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const isEntityId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(v);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Automation configs as a file gives them: a list, `{automations|configs: [...]}` or a map by id. */
export function readConfigs(x: Json): Json[] {
  if (Array.isArray(x)) return x.filter((c) => c && typeof c === 'object');
  const list = x?.automations ?? x?.configs;
  if (Array.isArray(list)) return list.filter((c: Json) => c && typeof c === 'object');
  if (x && typeof x === 'object') return Object.entries(x).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([k, v]: [string, any]) => ({ id: k, ...v }));
  return [];
}
/** Traces as a file gives them: a list of HA trace objects, `{traces: [...]}` or a map of lists by automation id. */
export function readTraces(x: Json): Json[] {
  if (Array.isArray(x)) return x.filter((t) => t && typeof t === 'object');
  if (Array.isArray(x?.traces)) return x.traces.filter((t: Json) => t && typeof t === 'object');
  if (x && typeof x === 'object') return Object.entries(x).flatMap(([k, v]) => (Array.isArray(v) ? v.filter((t) => t && typeof t === 'object').map((t) => ({ item_id: k, ...t })) : []));
  return [];
}

interface Raw { entity: string; role: Role; why: string; runs?: number }
interface FromConfig { refs: Raw[]; otherTriggers: string[]; dynamic: string[]; noEntity: string[] }

function entitiesIn(v: Json): string[] {
  if (typeof v === 'string') return v.split(',').map((s) => s.trim()).filter(Boolean);
  return arr(v).flatMap((x: Json) => (typeof x === 'string' ? [x] : []));
}

/** What a config declares: trigger/condition/action entities. Walks choose, if, repeat, sequence and parallel. */
export function fromConfig(cfg: Json, snap: HaSnapshotV1 | null): FromConfig {
  const refs: Raw[] = [], other: string[] = [], dynamic: string[] = [], noEntity: string[] = [];
  const add = (entity: string, role: Role, why: string) => {
    if (entity.includes('{{') || entity.includes('{%')) { dynamic.push(`${role}: ${entity}`); return; }
    if (isEntityId(entity) || entity === 'all') { if (entity !== 'all') refs.push({ entity, role, why }); }
    else dynamic.push(`${role}: ${entity}`);
  };
  const devEntities = (deviceId: string) => (snap?.entities ?? []).filter((e) => e.device_id === deviceId && !e.disabled).map((e) => e.entity_id);
  const areaEntities = (areaId: string, domain: string | null) => (snap?.entities ?? []).filter((e) => e.area_id === areaId && !e.disabled && (!domain || e.domain === domain)).map((e) => e.entity_id);

  for (const [i, t] of arr(cfg.triggers ?? cfg.trigger).entries()) {
    const kind = String(t?.trigger ?? t?.platform ?? 'unknown');
    const ents = entitiesIn(t?.entity_id);
    if (ents.length) for (const e of ents) add(e, 'trigger', `config trigger ${i} (${kind})`);
    else if (t?.device_id && kind === 'device') for (const e of devEntities(String(t.device_id))) add(e, 'trigger', `config trigger ${i}: device ${t.device_id}`);
    else other.push(kind);
  }
  for (const [i, c] of arr(cfg.conditions ?? cfg.condition).entries()) {
    const walkCond = (cc: Json) => {
      for (const e of entitiesIn(cc?.entity_id)) add(e, 'condition', `config condition ${i} (${cc?.condition ?? 'state'})`);
      for (const sub of arr(cc?.conditions)) walkCond(sub);
    };
    walkCond(c);
  }
  const walkAction = (a: Json, path: string) => {
    if (!a || typeof a !== 'object') return;
    const svc = typeof a.action === 'string' ? a.action : typeof a.service === 'string' ? a.service : null;
    if (svc && svc.includes('.')) {
      const dom = svc.slice(0, svc.indexOf('.'));
      const tgt = a.target ?? {}, data = a.data ?? a.service_data ?? {};
      const list = [...entitiesIn(tgt.entity_id), ...entitiesIn(data.entity_id), ...entitiesIn(a.entity_id)];
      for (const e of list) add(e, 'action', `config ${path}: ${svc}`);
      for (const d of [...entitiesIn(tgt.device_id), ...entitiesIn(data.device_id)]) for (const e of devEntities(d).filter((x) => x.startsWith(dom + '.') || dom === 'homeassistant')) add(e, 'action', `config ${path}: ${svc} on device ${d}`);
      for (const ar of [...entitiesIn(tgt.area_id), ...entitiesIn(data.area_id)]) for (const e of areaEntities(ar, dom === 'homeassistant' ? null : dom)) add(e, 'action', `config ${path}: ${svc} on area ${ar}`);
      if (!list.length && !tgt.device_id && !tgt.area_id && !data.area_id) noEntity.push(`${path}: ${svc}`);
    }
    if (a.device_id && a.domain && a.type && isEntityId(a.entity_id)) add(a.entity_id, 'action', `config ${path}: device action ${a.type}`);
    if (a.scene && isEntityId(a.scene)) add(a.scene, 'action', `config ${path}: scene`);
    for (const c of arr(a.choose)) { for (const cc of arr(c?.conditions)) for (const e of entitiesIn(cc?.entity_id)) add(e, 'condition', `config ${path} choose condition`); for (const s of arr(c?.sequence)) walkAction(s, path + '/choose'); }
    if (a.if) for (const cc of arr(a.if)) for (const e of entitiesIn(cc?.entity_id)) add(e, 'condition', `config ${path} if condition`);
    if (a.repeat) for (const s of arr(a.repeat.sequence)) walkAction(s, path + '/repeat');
    for (const k of ['sequence', 'then', 'else', 'default', 'parallel']) if (Array.isArray(a[k])) for (const s of a[k]) walkAction(s, path + '/' + k);
  };
  for (const [i, a] of arr(cfg.actions ?? cfg.action).entries()) walkAction(a, `action ${i}`);
  return { refs, otherTriggers: [...new Set(other)].sort(), dynamic, noEntity };
}

interface Run { start?: string; state?: string; trigger?: string; error?: string; stoppedAt?: string; triggers: string[]; actions: string[]; conditions: string[] }
/** What one recorded trace shows: which entity fired it, which conditions were read, which services ran on which entities. */
export function fromTrace(t: Json): Run {
  const steps: Record<string, Json[]> = t?.trace && typeof t.trace === 'object' ? t.trace : {};
  const run: Run = { start: t?.timestamp?.start, state: t?.state, triggers: [], actions: [], conditions: [] };
  const desc = typeof t?.trigger === 'string' ? t.trigger : undefined;
  run.trigger = desc;
  for (const [path, list] of Object.entries(steps)) {
    for (const s of arr(list)) {
      if (s?.error) run.error = String(s.error);
      if (path.startsWith('trigger/')) {
        const v = s?.changed_variables?.trigger;
        for (const e of [...entitiesIn(v?.entity_id), ...(v?.entity_id === undefined && desc?.includes(' of ') ? entitiesIn(desc.split(' of ').pop()!.trim()) : [])]) if (isEntityId(e)) run.triggers.push(e);
      } else if (path.startsWith('condition/')) {
        const cond = steps[path]?.[0]?.result;
        if (cond?.entity_id && isEntityId(cond.entity_id)) run.conditions.push(cond.entity_id);
        if (s?.result?.result === false) run.stoppedAt = path;
      } else if (path.startsWith('action/')) {
        const p = s?.result?.params;
        if (!p) continue;
        for (const e of [...entitiesIn(p.service_data?.entity_id), ...entitiesIn(p.target?.entity_id), ...entitiesIn(p.entity_id)]) if (isEntityId(e)) run.actions.push(e);
      }
    }
  }
  if (!run.triggers.length && desc) { const m = /^state of (\S+)/.exec(desc) ?? /^numeric state of (\S+)/.exec(desc); if (m && isEntityId(m[1])) run.triggers.push(m[1]); }
  run.triggers = [...new Set(run.triggers)]; run.actions = [...new Set(run.actions)]; run.conditions = [...new Set(run.conditions)];
  return run;
}

// ---- inference --------------------------------------------------------------------------------------------------

const TRIGGER_DOMAINS = new Set(['binary_sensor', 'sensor', 'person', 'device_tracker', 'button', 'event']);
const SENSE_CLASSES = new Set(['motion', 'occupancy', 'presence', 'door', 'window', 'opening', 'garage_door', 'smoke', 'moisture']);
const ACTION_DOMAINS = new Set(['light', 'switch', 'cover', 'climate', 'fan', 'lock', 'media_player', 'scene', 'script', 'vacuum', 'input_boolean', 'siren', 'humidifier']);

interface Guess { entity: string; role: Role; why: string }
function infer(a: { id: string | null; entity_id: string | null; name: string; area_id: string | null }, snap: HaSnapshotV1, graph: HomeGraph, graphAuto: string | undefined): Guess[] {
  const out = new Map<string, Guess>();
  const put = (e: SnapEntity, why: string) => {
    const role: Role | null = TRIGGER_DOMAINS.has(e.domain) ? 'trigger' : ACTION_DOMAINS.has(e.domain) ? 'action' : null;
    if (!role || e.disabled || out.has(role + e.entity_id)) return;
    out.set(role + e.entity_id, { entity: e.entity_id, role, why });
  };
  const nm = norm(a.name), obj = norm((a.entity_id ?? '').replace(/^automation\./, '').replace(/_/g, ' '));
  const entities = new Map(snap.entities.map((e) => [e.entity_id, e]));
  const live = snap.entities.filter((e) => e.domain !== 'automation');
  for (const e of live) {
    const en = norm(e.name);
    if (en.length >= 4 && (` ${nm} `.includes(` ${en} `))) put(e, `name: the automation's name contains "${e.name}"`);
    else {
      const eo = norm(e.entity_id.slice(e.entity_id.indexOf('.') + 1).replace(/_/g, ' '));
      if (eo.length >= 4 && obj && ` ${obj} `.includes(` ${eo} `)) put(e, `name: the automation's id contains "${eo}"`);
    }
  }
  // area hint: the automation's own area, or an area its name mentions; presence-like sensors trigger, devices in it are affected
  const hints = new Map<string, string>();
  if (a.area_id) hints.set(a.area_id, `area: the automation is assigned to area ${a.area_id}`);
  for (const ar of snap.areas) if (norm(ar.name).length >= 3 && ` ${nm} `.includes(` ${norm(ar.name)} `) && !hints.has(ar.area_id)) hints.set(ar.area_id, `area: the automation's name mentions area "${ar.name}"`);
  for (const [areaId, why] of hints) for (const e of live) {
    if (e.area_id !== areaId) continue;
    if (e.domain === 'binary_sensor' && e.device_class && !SENSE_CLASSES.has(e.device_class)) continue;
    if (e.domain === 'sensor' || e.domain === 'person') continue;
    put(e, why);
  }
  // the snapshot's own unordered "used by" edges (no direction, so the role comes from the domain)
  if (graphAuto) for (const e of graph.in.get(graphAuto) ?? []) if (e.type === 'used_by') {
    const ent = entities.get(/^ha:[^:]*:entity:(.+)$/.exec(e.from)?.[1] ?? '');
    if (ent) put(ent, 'snapshot: listed against the automation, direction unknown');
  }
  return [...out.values()];
}

// ---- assembly ---------------------------------------------------------------------------------------------------

const STRENGTH: Record<Provenance, number> = { trace: 0, config: 1, inferred: 2 };

export function traceAutomations(
  model: { nodes: { id: string; name?: string; kind: string }[] }, graph: HomeGraph, snapshot: HaSnapshotV1, configs?: Json[], traces?: Json[],
): AutomationTrace {
  const warnings: string[] = [];
  const entities = new Map(snapshot.entities.map((e) => [e.entity_id, e]));
  const roomName = new Map(model.nodes.filter((n) => n.kind === 'room').map((n) => [n.id, n.name]));
  if (snapshot.stale) warnings.push(`snapshot is stale (${snapshot.connection.status}): states and placement may be out of date`);
  if (snapshot.capabilities.automations.status !== 'available') warnings.push(`automations were not read from HA (${snapshot.capabilities.automations.status}): ${snapshot.capabilities.automations.reason ?? ''}`.trim());

  // where an entity stands: bound things (model/confirmed/inferred) and the rooms tied to its area
  const entityNodes = new Map<string, string[]>();
  for (const id of graph.nodes.keys()) { const m = /^ha:[^:]*:entity:(.+)$/.exec(id); if (m && !graph.nodes.get(id)!.unknown) entityNodes.set(m[1], [...(entityNodes.get(m[1]) ?? []), id]); }
  const placeOf = (entity: string): PlacedRoom[] => {
    const rows = new Map<string, PlacedRoom>();
    for (const nid of entityNodes.get(entity) ?? []) {
      for (const h of walk(graph, nid, [{ type: 'binds', dir: 'in' }])) {
        const thing = h.id, node = graph.nodes.get(thing);
        const rooms = node?.kind === 'room' ? [thing] : ancestors(graph, thing, 'room').slice(0, 1);
        for (const r of rooms) rows.set(`${r}|thing`, rows.get(`${r}|thing`) ?? { room: r.replace(/^model:/, ''), name: roomName.get(r.replace(/^model:/, '')), via: 'thing', kind: h.via[0].kind, thing: thing.replace(/^model:/, '') });
      }
      for (const ar of walk(graph, nid, [{ type: 'in_area' }])) for (const rr of walk(graph, ar.id, [{ type: 'room_area', dir: 'in' }])) {
        const r = rr.id, k = rr.via[0].kind;
        if (!rows.has(`${r}|area`)) rows.set(`${r}|area`, { room: r.replace(/^model:/, ''), name: roomName.get(r.replace(/^model:/, '')), via: 'area', kind: k });
      }
    }
    return [...rows.values()].sort((a, b) => byStr(a.room, b.room) || byStr(a.via, b.via));
  };

  // automations: the snapshot's, plus any config or trace for one the snapshot lacks
  const snapAutos = snapshot.automations;
  const cfgs = configs ?? [], trs = traces ?? [];
  const cfgFor = (id: string | null, ent: string | null, name: string) => cfgs.filter((c) => (id && String(c.id) === id) || (!id && c.alias === name) || (ent && c.alias && norm(String(c.alias)) === norm(name) && c.id === undefined));
  const trFor = (id: string | null, ent: string | null) => trs.filter((t) => t?.domain === undefined || t.domain === 'automation').filter((t) => {
    const k = t.item_id ?? t.automation_id ?? t.config?.id;
    return (id !== null && k !== undefined && String(k) === id) || (ent !== null && t.entity_id === ent);
  });
  const base = snapAutos.map((a) => ({ id: a.id, entity_id: a.entity_id as string | null, name: a.name, state: a.state as string | null, lastTriggered: a.last_triggered, area_id: a.area_id, inSnapshot: true }));
  const claimedCfg = new Set<Json>(), claimedTr = new Set<Json>();
  for (const b of base) { cfgFor(b.id, b.entity_id, b.name).forEach((c) => claimedCfg.add(c)); trFor(b.id, b.entity_id).forEach((t) => claimedTr.add(t)); }
  for (const c of cfgs) if (!claimedCfg.has(c)) {
    base.push({ id: c.id === undefined ? null : String(c.id), entity_id: null, name: String(c.alias ?? c.id ?? 'automation'), state: null, lastTriggered: null, area_id: null, inSnapshot: false });
    warnings.push(`config ${c.id ?? c.alias ?? '?'} has no automation in the snapshot`);
  }
  const seenTrIds = new Set(base.map((b) => b.id));
  for (const t of trs) if (!claimedTr.has(t)) {
    const k = t.item_id ?? t.automation_id ?? t.config?.id; const id = k === undefined ? null : String(k);
    if (id !== null && seenTrIds.has(id)) continue;
    if (id !== null) seenTrIds.add(id);
    base.push({ id, entity_id: null, name: String(t.config?.alias ?? id ?? 'automation'), state: null, lastTriggered: null, area_id: null, inSnapshot: false });
    warnings.push(`trace for ${id ?? 'an automation'} has no automation in the snapshot`);
  }

  const autos: TracedAutomation[] = base.map((b) => {
    const cs = cfgFor(b.id, b.entity_id, b.name), ts = trFor(b.id, b.entity_id);
    const links = new Map<string, AutoLink>();
    const missing = new Set<string>(), notes: string[] = [], conflicts: string[] = [];
    const other = new Set<string>();
    const touch = (entity: string, role: Role, prov: Provenance, why: string, runs?: number) => {
      const key = role + '|' + entity;
      const e = entities.get(entity);
      const l = links.get(key) ?? { entity, name: e?.name, role, provenance: prov, sources: [], evidence: [], exists: !!e, kind: kindOf(entity) ?? undefined, rooms: [] } as AutoLink;
      if (!l.sources.includes(prov)) l.sources.push(prov);
      if (STRENGTH[prov] < STRENGTH[l.provenance]) l.provenance = prov;
      l.evidence.push(why);
      if (runs) l.runs = (l.runs ?? 0) + runs;
      links.set(key, l);
    };
    const cfgKeys = new Set<string>();
    for (const c of cs) {
      const r = fromConfig(c, snapshot);
      for (const x of r.refs) { touch(x.entity, x.role, 'config', x.why); cfgKeys.add(x.role + '|' + x.entity); }
      r.otherTriggers.forEach((o) => other.add(o));
      for (const d of r.dynamic) notes.push(`config uses a template, not followed: ${d}`);
    }
    const runs: Run[] = ts.map(fromTrace);
    for (const [i, r] of runs.entries()) {
      const tag = `trace${ts[i].run_id ? ' ' + ts[i].run_id : ''}${r.start ? ' @' + r.start : ''}`;
      for (const e of r.triggers) touch(e, 'trigger', 'trace', `${tag}: fired by ${e}`, 1);
      for (const e of r.conditions) touch(e, 'condition', 'trace', `${tag}: condition read ${e}`, 1);
      for (const e of r.actions) touch(e, 'action', 'trace', `${tag}: action ran on ${e}`, 1);
    }
    if (cs.length && runs.length) {
      for (const l of links.values()) if (l.sources.includes('trace') && !cfgKeys.has(l.role + '|' + l.entity)) {
        l.conflict = true;
        conflicts.push(`${l.role} ${l.entity} was recorded in a trace but the supplied config does not mention it (the config may have changed since)`);
      }
    }
    let basis: Basis = cs.length && runs.length ? 'config+trace' : cs.length ? 'config' : runs.length ? 'trace' : 'inferred';
    if (basis === 'inferred') {
      const gAuto = [...graph.nodes.keys()].find((k) => k.endsWith(`:automation:${b.id ?? b.entity_id}`));
      for (const g of infer({ id: b.id, entity_id: b.entity_id, name: b.name, area_id: b.area_id }, snapshot, graph, gAuto)) touch(g.entity, g.role, 'inferred', g.why);
      if (!links.size) notes.push('nothing inferable: no config, no trace, and the name and area match no entity');
    }
    for (const l of links.values()) {
      l.rooms = l.exists ? placeOf(l.entity) : [];
      if (!l.exists) missing.add(l.entity);
      l.sources.sort((x, y) => STRENGTH[x] - STRENGTH[y]);
    }
    if (b.state === 'off') notes.push('the automation is disabled (state off)');
    if (!b.inSnapshot) notes.push('not in the snapshot: state and area unknown');
    const all = [...links.values()].sort((x, y) => byStr(x.entity, y.entity));
    const withRole = (r: Role) => all.filter((l) => l.role === r);
    const last = runs.length ? runs.reduce((p, c) => (String(c.start ?? '') >= String(p.start ?? '') ? c : p)) : undefined;
    return {
      id: b.id, entity_id: b.entity_id, name: b.name, state: b.state, lastTriggered: b.lastTriggered, area_id: b.area_id, inSnapshot: b.inSnapshot, basis,
      triggers: withRole('trigger'), conditions: withRole('condition'), affects: withRole('action'), otherTriggers: [...other].sort(),
      runs: { count: runs.length, failed: runs.filter((r) => r.error || (r.state && r.state !== 'stopped')).length, ...(last ? { last: { start: last.start, state: last.state, trigger: last.trigger, error: last.error, stoppedAt: last.stoppedAt } } : {}) },
      conflicts, missing: [...missing].sort(), notes,
    };
  }).sort((a, b) => byStr(a.entity_id ?? a.id ?? a.name, b.entity_id ?? b.id ?? b.name));

  // by room: the sensors in it, the automations they trigger and what those affect
  const roomMap = new Map<string, RoomView>();
  for (const n of model.nodes) if (n.kind === 'room') roomMap.set(n.id, { room: n.id, name: n.name, sensors: [], affectedHere: [] });
  const un = new Map<string, Set<string>>();
  const label = (a: TracedAutomation) => a.entity_id ?? a.id ?? a.name;
  const unplace = (entity: string, a: TracedAutomation) => { (un.get(entity) ?? un.set(entity, new Set()).get(entity)!).add(label(a)); };
  for (const a of autos) {
    for (const t of a.triggers) {
      const aff = a.affects.map((l) => ({ entity: l.entity, name: l.name, provenance: l.provenance, rooms: [...new Set(l.rooms.map((r) => r.room))] }));
      const entry = { id: a.id, entity_id: a.entity_id, name: a.name, basis: a.basis, provenance: t.provenance, affects: aff };
      if (!t.rooms.length) { unplace(t.entity, a); continue; }
      for (const p of t.rooms) {
        const rv = roomMap.get(p.room); if (!rv) continue;
        let s = rv.sensors.find((x) => x.entity === t.entity && x.placement.via === p.via);
        if (!s) { s = { entity: t.entity, name: t.name, placement: p, automations: [] }; rv.sensors.push(s); }
        s.automations.push(entry);
      }
    }
    for (const l of a.affects) {
      if (!l.rooms.length) { if (l.exists) unplace(l.entity, a); continue; }
      for (const p of l.rooms) roomMap.get(p.room)?.affectedHere.push({ entity: l.entity, name: l.name, provenance: l.provenance, automation: label(a), from: a.triggers.map((t) => t.entity) });
    }
  }
  const rooms = [...roomMap.values()].filter((r) => r.sensors.length || r.affectedHere.length).sort((a, b) => byStr(a.room, b.room));
  for (const r of rooms) { r.sensors.sort((a, b) => byStr(a.entity, b.entity)); r.affectedHere.sort((a, b) => byStr(a.entity, b.entity) || byStr(a.automation, b.automation)); }

  const links: Record<Provenance, number> = { trace: 0, config: 0, inferred: 0 };
  for (const a of autos) for (const l of [...a.triggers, ...a.conditions, ...a.affects]) links[l.provenance]++;
  return {
    automations: autos, rooms,
    unplaced: [...un].map(([entity, a]) => ({ entity, automations: [...a].sort() })).sort((a, b) => byStr(a.entity, b.entity)),
    summary: { automations: autos.length, config: autos.filter((a) => a.basis.startsWith('config')).length, trace: autos.filter((a) => a.basis.endsWith('trace')).length,
      inferredOnly: autos.filter((a) => a.basis === 'inferred').length, links, conflicts: autos.reduce((n, a) => n + a.conflicts.length, 0), missing: autos.reduce((n, a) => n + a.missing.length, 0) },
    warnings,
  };
}

/** Narrows a result to a room (key, floor/key or name) and/or an entity. Throws when the room is unknown. */
export function filterTrace(r: AutomationTrace, f: TraceFilter, model: { nodes: { id: string; name?: string; kind: string }[] }): AutomationTrace {
  let out = r;
  if (f.room) {
    const q = norm(f.room);
    const hit = model.nodes.filter((n) => n.kind === 'room' && (n.id === f.room || n.id.split('/')[1] === f.room || (n.name && norm(n.name) === q))).map((n) => n.id);
    if (!hit.length) throw Object.assign(new Error(`no room ${f.room}`), { status: 4 });
    const keep = new Set(hit);
    const touches = (a: TracedAutomation) => [...a.triggers, ...a.affects].some((l) => l.rooms.some((p) => keep.has(p.room)));
    out = { ...out, rooms: out.rooms.filter((x) => keep.has(x.room)), automations: out.automations.filter(touches), unplaced: [] };
  }
  if (f.entity) {
    const has = (a: TracedAutomation) => [...a.triggers, ...a.conditions, ...a.affects].some((l) => l.entity === f.entity);
    const autos = out.automations.filter(has);
    const ids = new Set(autos.map((a) => a.entity_id ?? a.id ?? a.name));
    out = { ...out, automations: autos, unplaced: out.unplaced.filter((u) => u.entity === f.entity || u.automations.some((x) => ids.has(x))),
      rooms: out.rooms.map((rv) => ({ ...rv, sensors: rv.sensors.map((s) => ({ ...s, automations: s.automations.filter((a) => ids.has(a.entity_id ?? a.id ?? a.name)) })).filter((s) => s.automations.length),
        affectedHere: rv.affectedHere.filter((x) => ids.has(x.automation)) })).filter((rv) => rv.sensors.length || rv.affectedHere.length) };
  }
  return out;
}
