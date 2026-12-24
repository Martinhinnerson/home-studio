// K3 (task #280): reconcile Home Assistant changes into the home graph. Read-only: nothing here sends a command to HA
// or writes the house file. Three layers:
//   reconcile(prev, next, model?)  pure: what was renamed (matched by registry id, else platform+unique_id), moved
//                                  (area or device), removed, added, and which states changed; plus *proposed* binding
//                                  changes for the house file in E2's shape (ops + undo, see core/commission.ts).
//   applyEvent(snapshot, event)    pure: folds one HA websocket event into a working snapshot where the event carries
//                                  enough; otherwise it says a refresh is needed.
//   RegistrySync                   the driver: coalesces events, and falls back to a full snapshot refresh at most once
//                                  per `minRefreshMs` (default 60 s) when events are unavailable or a gap is detected.
//                                  Clock and transport are injected; the transport can only subscribe and fetch.
import type { HaSnapshotV1, SnapEntity } from './snapshot.ts';
import type { GraphModel, ModelNode } from '../core/home-graph.ts';
import { buildGraph, findProblems, fromHaSnapshotV1, graphDigest, type HomeGraph } from '../core/home-graph.ts';
import { commission } from '../core/commission.ts';
import { replacementFor } from '../core/installs.ts';

export interface RenamedEntity { from: string; to: string; by: 'registry-id' | 'unique-id'; registryId: string | null; uniqueId: string | null }
export interface MovedEntity { entity: string; area: { from: string | null; to: string | null }; device: { from: string | null; to: string | null } }
export interface MovedDevice { device: string; name: string; area: { from: string | null; to: string | null } }
export interface StateChange { entity: string; from: string | null; to: string | null }
/** replace (#319): a removed binding and a new entity of the same kind in the same area: perhaps the device was replaced.
 *  Its `ops` hold the install command (`install.replace`, then `install.confirm` once checked); never applied here. */
export type ProposalKind = 'rebind' | 'flag-removed' | 'review-area' | 'replace';
export interface Proposal {
  id: string; kind: ProposalKind; target: string; entity: string; to?: string; reason: string;
  /** E2 edit commands (never applied here). Empty when the format cannot write this binding yet (`note` says why). */
  ops: Record<string, unknown>[]; undo: Record<string, unknown>[]; note?: string;
}
export interface Reconciliation {
  instance: string; from: number | null; to: number | null;
  renamed: RenamedEntity[]; moved: MovedEntity[]; movedDevices: MovedDevice[];
  removed: string[]; added: string[]; stateChanges: StateChange[];
  /** New entities no house thing binds, as E2 would show them (best candidate target when a model is given). */
  discovery: { entity: string; name: string; area_id: string | null; suggestedFor?: string }[];
  proposals: Proposal[];
  /** The graph rebuilt from the new snapshot (digest + problem count), when a model was given. */
  graph?: { digest: string; problems: number };
  warnings: string[];
  changed: boolean;
}

const NOISE = new Set(['automation', 'script', 'scene', 'update', 'person', 'zone', 'sun', 'weather', 'tts', 'stt', 'conversation', 'event', 'tag', 'todo', 'calendar']);

function writeOps(node: ModelNode | undefined, from: string, to: string): { ops: Record<string, unknown>[]; undo: Record<string, unknown>[]; note?: string } {
  if (!node) return { ops: [], undo: [] };
  const back = from;
  if (node.kind === 'item' && node.type === 'lamp') return { ops: [{ op: 'lamp.set', id: node.id, entity: to }], undo: [{ op: 'lamp.set', id: node.id, entity: back }] };
  if (node.kind === 'item' && node.type === 'device') return { ops: [{ op: 'device.set', id: node.id, entity: to }], undo: [{ op: 'device.set', id: node.id, entity: back }] };
  if (node.kind === 'opening' && node.type === 'door' && node.src) return { ops: [{ op: 'opening.set', opening: node.src, door: { entity: to } }], undo: [{ op: 'opening.set', opening: node.src, door: { entity: back } }] };
  return { ops: [], undo: [], note: 'no edit command writes this binding yet: change it in the YAML by hand' };
}

/** Compare two snapshots of the same instance. `model` (optional) turns the changes into binding proposals. */
export function reconcile(prev: HaSnapshotV1, next: HaSnapshotV1, model?: GraphModel): Reconciliation {
  const warnings: string[] = [];
  if (prev.instance?.id !== next.instance?.id) warnings.push(`different instances (${prev.instance?.id} vs ${next.instance?.id}): everything looks changed`);
  if (next.stale) warnings.push(`the new snapshot is stale (${next.connection?.status}): absences may be a lost connection, not removals`);
  const nextCaps = next.capabilities?.entities?.status;
  const entitiesRead = !next.stale && (nextCaps === undefined || nextCaps === 'available');
  if (!entitiesRead) warnings.push('the new snapshot has no readable entity registry: removals and renames are not judged');

  const P = new Map(prev.entities.map(e => [e.entity_id, e])), N = new Map(next.entities.map(e => [e.entity_id, e]));
  const gone = entitiesRead ? prev.entities.filter(e => !N.has(e.entity_id)) : [];
  const fresh = entitiesRead ? next.entities.filter(e => !P.has(e.entity_id)) : [];

  const renamed: RenamedEntity[] = [], taken = new Set<string>();
  const byReg = new Map(fresh.filter(e => e.id).map(e => [e.id!, e]));
  const byUnique = new Map<string, SnapEntity[]>();
  for (const e of fresh) if (e.unique_id) byUnique.set(`${e.platform}|${e.unique_id}`, [...(byUnique.get(`${e.platform}|${e.unique_id}`) ?? []), e]);
  for (const g of gone) {
    let hit = g.id ? byReg.get(g.id) : undefined, by: RenamedEntity['by'] = 'registry-id';
    if (!hit && g.unique_id) { const c = byUnique.get(`${g.platform}|${g.unique_id}`) ?? []; if (c.length === 1) { hit = c[0]; by = 'unique-id'; } }
    if (!hit || taken.has(hit.entity_id)) continue;
    taken.add(hit.entity_id);
    renamed.push({ from: g.entity_id, to: hit.entity_id, by, registryId: hit.id, uniqueId: hit.unique_id });
  }
  const renamedFrom = new Set(renamed.map(r => r.from));
  const removed = gone.filter(g => !renamedFrom.has(g.entity_id)).map(g => g.entity_id).sort();
  const added = fresh.filter(e => !taken.has(e.entity_id)).map(e => e.entity_id).sort();

  // moves, judged on the entity as it is now (renamed ones compare under their new id)
  const was = new Map<string, SnapEntity>(); for (const e of prev.entities) was.set(N.has(e.entity_id) ? e.entity_id : (renamed.find(r => r.from === e.entity_id)?.to ?? e.entity_id), e);
  const moved: MovedEntity[] = [];
  for (const e of next.entities) {
    const o = was.get(e.entity_id);
    if (!o) continue;
    if ((o.area_id ?? null) !== (e.area_id ?? null) || (o.device_id ?? null) !== (e.device_id ?? null))
      moved.push({ entity: e.entity_id, area: { from: o.area_id ?? null, to: e.area_id ?? null }, device: { from: o.device_id ?? null, to: e.device_id ?? null } });
  }
  moved.sort((a, b) => a.entity.localeCompare(b.entity));
  const pd = new Map(prev.devices.map(d => [d.id, d]));
  const movedDevices: MovedDevice[] = next.devices.filter(d => pd.has(d.id) && (pd.get(d.id)!.area_id ?? null) !== (d.area_id ?? null))
    .map(d => ({ device: d.id, name: d.name, area: { from: pd.get(d.id)!.area_id ?? null, to: d.area_id ?? null } })).sort((a, b) => a.device.localeCompare(b.device));

  const ps = new Map(prev.states.map(s => [s.entity_id, s.state])), ns = new Map(next.states.map(s => [s.entity_id, s.state]));
  const stateChanges: StateChange[] = [];
  for (const [id, to] of ns) { const from = ps.get(id) ?? (renamed.find(r => r.to === id) ? ps.get(renamed.find(r => r.to === id)!.from) : undefined); if (from !== to) stateChanges.push({ entity: id, from: from ?? null, to }); }
  for (const [id, from] of ps) if (!ns.has(id) && !renamedFrom.has(id) && (!entitiesRead || !N.has(id))) stateChanges.push({ entity: id, from, to: null });
  stateChanges.sort((a, b) => a.entity.localeCompare(b.entity));

  // proposals and discovery
  const proposals: Proposal[] = [];
  const nodes = new Map((model?.nodes ?? []).map(n => [n.id, n]));
  const suggested = new Set<string>(), boundNow = new Set((model?.nodes ?? []).flatMap(n => (n.entities ?? []).map(b => b.entity)));
  const roomAreaOf = (n: ModelNode) => { let p = n.parent ? nodes.get(n.parent) : undefined; while (p && p.kind !== 'room') p = p.parent ? nodes.get(p.parent) : undefined; return p?.area; };
  for (const n of model?.nodes ?? []) for (const b of n.entities ?? []) {
    const r = renamed.find(x => x.from === b.entity);
    if (r) {
      const w = writeOps(n, b.entity, r.to);
      proposals.push({ id: `${n.id}=${r.to}`, kind: 'rebind', target: n.id, entity: b.entity, to: r.to, ...w, reason: `${b.entity} was renamed to ${r.to} (same ${r.by === 'registry-id' ? 'registry id' : 'unique_id'})` });
      continue;
    }
    if (removed.includes(b.entity)) {
      proposals.push({ id: `${n.id}!${b.entity}`, kind: 'flag-removed', target: n.id, entity: b.entity, ops: [], undo: [], reason: `${b.entity} no longer exists in Home Assistant: rebind or unbind it` });
      const old = P.get(b.entity);
      const r = replacementFor({ entity: b.entity, area: old?.area_id ?? roomAreaOf(n) ?? null, device_class: old?.device_class ?? null },
        fresh.filter(e => added.includes(e.entity_id) && !suggested.has(e.entity_id) && !boundNow.has(e.entity_id)));
      if (r) {
        suggested.add(r.entity);
        proposals.push({ id: `${n.id}~${r.entity}`, kind: 'replace', target: n.id, entity: b.entity, to: r.entity, reason: `possibly replaced: ${r.reason}`,
          ops: [{ op: 'install.replace', id: n.id, entity: r.entity }], undo: [], note: `a suggestion: \`home-studio replace <house> ${n.id} --entity ${r.entity}\`, then \`confirm\` once checked` });
      }
      continue;
    }
    const m = moved.find(x => x.entity === b.entity), area = roomAreaOf(n);
    if (m && area && m.area.to !== area) proposals.push({ id: `${n.id}?${b.entity}`, kind: 'review-area', target: n.id, entity: b.entity, ops: [], undo: [], reason: `${b.entity} moved to area ${m.area.to ?? '(none)'}, but ${n.id} is in a room of area ${area}` });
  }
  const tray = model ? new Map(commission(model, next).tray.map(t => [t.entity_id, t])) : null;
  const discovery = added.filter(id => !NOISE.has(id.slice(0, id.indexOf('.')))).map(id => N.get(id)!)
    .filter(e => !e.disabled && !e.hidden && !e.entity_category && (!tray || tray.has(e.entity_id) || !model!.nodes.some(n => n.entities?.some(b => b.entity === e.entity_id))))
    .map(e => ({ entity: e.entity_id, name: e.name, area_id: e.area_id, ...(tray?.get(e.entity_id)?.suggestedFor ? { suggestedFor: tray.get(e.entity_id)!.suggestedFor } : {}) }));

  let graph: Reconciliation['graph'];
  if (model) { const g: HomeGraph = buildGraph(model, [fromHaSnapshotV1(next)]), p = findProblems(g); graph = { digest: graphDigest(g), problems: p.ambiguous.length + p.unresolved.length + p.stale.length }; }
  const changed = !!(renamed.length || moved.length || movedDevices.length || removed.length || added.length || stateChanges.length);
  return { instance: next.instance?.id ?? '', from: prev.revision ?? null, to: next.revision ?? null, renamed, moved, movedDevices, removed, added, stateChanges, discovery, proposals, ...(graph ? { graph } : {}), warnings, changed };
}

// ---- events ---------------------------------------------------------------------------------------------------

export type HaEvent =
  | { type: 'state_changed'; entity_id: string; new_state: { state: string; attributes?: Record<string, unknown> } | null; seq?: number }
  | { type: 'entity_registry_updated'; action: 'create' | 'update' | 'remove'; entity_id: string; old_entity_id?: string; changes?: Record<string, unknown>; seq?: number }
  | { type: 'device_registry_updated'; action: 'create' | 'update' | 'remove'; device_id: string; changes?: Record<string, unknown>; seq?: number }
  | { type: 'area_registry_updated'; action: 'create' | 'update' | 'remove'; area_id: string; seq?: number }
  | { type: 'reconnect'; seq?: number };

const clone = <T>(x: T): T => structuredClone(x);

/** Folds one event into `snap` (a copy). `needsRefresh` is true when the event cannot be fully applied from what it carries. */
export function applyEvent(snap: HaSnapshotV1, ev: HaEvent): { snapshot: HaSnapshotV1; needsRefresh: boolean } {
  const s = clone(snap);
  const now = new Date().toISOString();
  if (ev.type === 'state_changed') {
    const i = s.states.findIndex(x => x.entity_id === ev.entity_id);
    if (!ev.new_state) { if (i >= 0) s.states.splice(i, 1); }
    else if (i >= 0) s.states[i] = { ...s.states[i], state: String(ev.new_state.state), attributes: { ...s.states[i].attributes, ...(ev.new_state.attributes ?? {}) }, last_updated: now };
    else s.states.push({ entity_id: ev.entity_id, state: String(ev.new_state.state), attributes: ev.new_state.attributes ?? {}, last_changed: now, last_updated: now });
    return { snapshot: s, needsRefresh: false };
  }
  if (ev.type === 'entity_registry_updated') {
    const idx = s.entities.findIndex(e => e.entity_id === (ev.old_entity_id ?? ev.entity_id));
    if (ev.action === 'remove') { if (idx >= 0) s.entities.splice(idx, 1); return { snapshot: s, needsRefresh: false }; }
    if (ev.action === 'update' && idx >= 0) {
      const e = s.entities[idx];
      if (ev.old_entity_id) { e.entity_id = ev.entity_id; e.domain = ev.entity_id.slice(0, ev.entity_id.indexOf('.')); const st = s.states.find(x => x.entity_id === ev.old_entity_id); if (st) st.entity_id = ev.entity_id; }
      const ch = ev.changes ?? {}; let unknown = false;
      for (const k of Object.keys(ch)) {
        if (k === 'area_id') { e.area_id = (ch.area_id as string | null) ?? null; e.area_source = e.area_id ? 'entity' : null; }
        else if (k === 'device_id') e.device_id = (ch.device_id as string | null) ?? null;
        else if (k === 'entity_id') continue;
        else unknown = true;   // name, labels, disabled_by...: the event holds the old value, not the new one
      }
      return { snapshot: s, needsRefresh: unknown };
    }
    return { snapshot: s, needsRefresh: true };   // create, or an update of an entity we do not know: details need a read
  }
  if (ev.type === 'device_registry_updated') {
    const d = s.devices.find(x => x.id === ev.device_id);
    if (ev.action === 'remove') { if (d) s.devices.splice(s.devices.indexOf(d), 1); return { snapshot: s, needsRefresh: false }; }
    if (ev.action === 'update' && d && ev.changes && Object.keys(ev.changes).every(k => k === 'area_id')) {
      d.area_id = (ev.changes.area_id as string | null) ?? null;
      // the device's entities without an area of their own follow it: HA reports no per-entity events for that
      for (const e of s.entities) if (e.device_id === d.id && e.area_source !== 'entity') { e.area_id = d.area_id; e.area_source = d.area_id ? 'device' : null; }
      return { snapshot: s, needsRefresh: false };
    }
    return { snapshot: s, needsRefresh: true };
  }
  return { snapshot: s, needsRefresh: true };   // area registry changes (names, floors) and reconnects
}

// ---- driver ---------------------------------------------------------------------------------------------------

export interface SyncTransport {
  /** Starts the event stream; returns false when events are unavailable. Read-only: no way to send a command. */
  subscribe(onEvent: (e: HaEvent) => void): boolean | Promise<boolean>;
  fetchSnapshot(): Promise<HaSnapshotV1>;
}
export interface SyncOptions {
  transport: SyncTransport;
  onReconcile: (r: Reconciliation, snapshot: HaSnapshotV1) => void;
  model?: () => GraphModel | undefined;
  /** Minimum gap between two full refreshes (default 60 000 ms). */
  minRefreshMs?: number;
  now?: () => number;
}

/** Event-driven updater. Call `tick()` on a timer (the CLI/server does; tests call it by hand). Events are queued, and a
 *  tick folds them (state_changed coalesced to the last per entity) into one reconciliation. A full refresh happens when
 *  events are unavailable, a gap (`seq` jumped, or a `reconnect`) or an event it cannot apply was seen, but never twice
 *  within `minRefreshMs`; the need is kept until a refresh is allowed. */
export class RegistrySync {
  snapshot: HaSnapshotV1 | null = null;
  refreshes = 0;
  private queue: HaEvent[] = [];
  private lastSeq: number | null = null;
  private dirty = false;
  private lastRefresh = -Infinity;
  private busy = false;
  private eventsOk = false;
  private readonly min: number; private readonly now: () => number;
  constructor(private o: SyncOptions) { this.min = o.minRefreshMs ?? 60_000; this.now = o.now ?? Date.now; }

  async start(initial?: HaSnapshotV1): Promise<void> {
    this.eventsOk = await this.o.transport.subscribe(e => this.push(e));
    if (initial) this.snapshot = initial; else { this.snapshot = await this.o.transport.fetchSnapshot(); this.lastRefresh = this.now(); this.refreshes++; }
  }
  push(e: HaEvent): void {
    if (e.seq !== undefined) { if (this.lastSeq !== null && e.seq !== this.lastSeq + 1) this.dirty = true; this.lastSeq = e.seq; }
    if (e.type === 'reconnect') this.dirty = true;
    this.queue.push(e);
  }
  get pending(): number { return this.queue.length; }

  async tick(): Promise<Reconciliation | null> {
    if (this.busy || !this.snapshot) return null;
    this.busy = true;
    try {
      let work = this.snapshot;
      // coalesce: only the last state_changed per entity matters
      const lastState = new Map<string, HaEvent>();
      for (const e of this.queue) if (e.type === 'state_changed') lastState.set(e.entity_id, e);
      const events = this.queue.filter(e => e.type !== 'state_changed' || lastState.get(e.entity_id) === e);
      this.queue = [];
      for (const e of events) { const r = applyEvent(work, e); work = r.snapshot; if (r.needsRefresh) this.dirty = true; }
      const due = this.now() - this.lastRefresh >= this.min;
      if ((this.dirty || !this.eventsOk) && due) {
        this.lastRefresh = this.now(); this.dirty = false; this.refreshes++;
        try { work = await this.o.transport.fetchSnapshot(); } catch { this.dirty = true; }
      }
      if (work === this.snapshot) return null;
      const rec = reconcile(this.snapshot, work, this.o.model?.());
      this.snapshot = work;
      if (rec.changed) this.o.onReconcile(rec, work);
      return rec;
    } finally { this.busy = false; }
  }
}
