// Commissioning (roadmap E2, task #240): match a house model to the entities, areas and devices of a Home Assistant
// snapshot. Pure: no I/O, never writes. `commission(model, snapshot)` ranks, per model target (a room without an
// HA area, a lamp, device or door/window without an entity), the candidate entities by area match, kind (E3's
// `kindOf`) and name similarity, with a score and the reasons. HA entities nothing in the model uses form the tray.
// `bindingOps` turns chosen bindings into ordinary edit commands (never overwriting an existing binding).
import { isOwnEntity } from './own-entities.ts';
import type { GraphModel, ModelNode } from './home-graph.ts';
import type { HaSnapshotV1, SnapEntity } from '../ha/snapshot.ts';
import { kindOf, type DeviceKind } from './capabilities.ts';

export type TargetKind = 'room' | 'lamp' | 'device' | 'door' | 'window';
export interface Reason { part: 'area' | 'kind' | 'name' | 'state' | 'note'; points: number; text: string }
export interface Candidate {
  /** An entity id, or for a room an HA area id. */
  id: string; name: string; score: number; reasons: Reason[];
  /** Why it should not be applied unattended: 'ambiguous', 'unavailable', 'tied-name'. */
  flags: string[];
}
export interface Target {
  id: string; kind: TargetKind; name: string; src?: string; room?: string; floor?: string;
  /** The HA area the target is expected in (the room's own, or inferred from its name), when known. */
  area?: { id: string; source: 'room' | 'name' };
  /** false: the format has no way to write this binding through an edit command. */
  applicable: boolean; note?: string;
  candidates: Candidate[];
}
export interface TrayEntry { entity_id: string; name: string; area_id: string | null; kind: DeviceKind | null; available: boolean; suggestedFor?: string }
export interface Rename { target: string; from: string; to: string; registryId: string }
export interface CommissionResult {
  instance: string;
  targets: Target[];
  tray: TrayEntry[];
  /** Bound in the house, but the snapshot has no such entity (renamed, removed or never existed). */
  deadBindings: { target: string; entity: string }[];
  /** A dead binding whose registry id lives on in the snapshot under a new entity_id (needs `previous`). */
  renames: Rename[];
  warnings: string[];
  /** Entities and registries the snapshot could not read; with no entities there is nothing to rank. */
  usable: boolean;
}
export interface CommissionOptions { previous?: HaSnapshotV1 | null; minScore?: number; perTarget?: number }

const W = { area: 0.4, kind: 0.3, name: 0.3 };
const NO_AREA_CEILING = 0.75;
const NOISE = new Set(['automation', 'script', 'scene', 'update', 'person', 'zone', 'sun', 'weather', 'tts', 'stt', 'conversation', 'event', 'tag', 'todo', 'calendar']);
const GENERIC = new Set(['the', 'a', 'light', 'lamp', 'sensor', 'binary', 'switch', 'contact', 'state', 'room']);

export const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stem = (t: string) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);
const tokens = (s: string) => new Set(norm(s).split(' ').filter(Boolean).map(stem));
const specific = (t: Set<string>) => { const r = new Set([...t].filter(x => !GENERIC.has(x))); return r.size ? r : t; };

/** 0..1 similarity of two names: set overlap on the words that carry meaning (generic words like "light" count little). */
export function nameSimilarity(a: string, b: string): number {
  const A = specific(tokens(a)), B = specific(tokens(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  if (!n) return 0;
  const jaccard = n / (A.size + B.size - n), contain = n / Math.min(A.size, B.size);
  return Math.max(jaccard, 0.85 * contain);
}

const objectName = (id: string) => id.slice(id.indexOf('.') + 1).replace(/_/g, ' ');

function targetsOf(model: GraphModel): { targets: Target[]; nodes: Map<string, ModelNode> } {
  const nodes = new Map(model.nodes.map(n => [n.id, n]));
  const out: Target[] = [];
  const roomOf = (n: ModelNode) => (n.parent && nodes.get(n.parent)?.kind === 'room' ? nodes.get(n.parent)! : undefined);
  const floorOf = (id: string) => id.split(/[/:.]/)[0];
  for (const n of model.nodes) {
    if (n.uninstrumented) continue;   // `ha: none`: known to have no entity, never proposed
    if (n.kind === 'room') {
      if (n.area) continue;
      out.push({ id: n.id, kind: 'room', name: n.name ?? n.id, src: n.src, floor: floorOf(n.id), applicable: true, candidates: [] });
      continue;
    }
    if (n.entities?.length) continue;
    const room = roomOf(n);
    const base = { id: n.id, src: n.src, room: room?.id, floor: floorOf(n.id), candidates: [] as Candidate[] };
    if (n.kind === 'item' && (n.type === 'lamp' || n.type === 'device')) {
      // a lamp or device without an entity: the uid is its default name, which says little
      out.push({ ...base, kind: n.type, name: n.name ?? n.id, applicable: true });
    } else if (n.kind === 'opening' && (n.type === 'door' || n.type === 'window')) {
      const name = n.name && n.name !== n.src ? n.name : `${room?.name ?? ''} ${n.type}`.trim();
      out.push({ ...base, kind: n.type, name, applicable: true });
    }
  }
  return { targets: out, nodes };
}

const wantedKind = (t: Target): DeviceKind[] | null => (t.kind === 'lamp' ? ['light'] : t.kind === 'door' || t.kind === 'window' ? ['contact'] : null);

export function commission(model: GraphModel, snap: HaSnapshotV1, opts: CommissionOptions = {}): CommissionResult {
  const warnings: string[] = [];
  const cap = (c: keyof HaSnapshotV1['capabilities']) => snap.capabilities?.[c]?.status === 'available';
  const haveEntities = cap('entities') || cap('states') || (snap.entities ?? []).length > 0;
  const haveAreas = cap('areas') && (snap.areas ?? []).length > 0;
  const unread = (['areas', 'devices', 'entities'] as const).filter(c => !cap(c));
  if (unread.length) warnings.push(`the snapshot has no ${unread.join(', ')} (${unread.map(c => snap.capabilities?.[c]?.reason ?? snap.capabilities?.[c]?.status ?? 'missing').join('; ')}): matching by ${haveAreas ? 'area' : 'kind and name'} only where it can`);
  if (snap.stale) warnings.push(`the snapshot is stale (${snap.connection?.status}): data is the last known`);

  const entities = (snap.entities ?? []).filter(e => !e.disabled && !e.hidden && !isOwnEntity(e));   // candidates and the tray
  const stateOf = new Map((snap.states ?? []).map(s => [s.entity_id, String(s.state)]));
  const byId = new Map((snap.entities ?? []).map(e => [e.entity_id, e]));
  const deviceName = new Map((snap.devices ?? []).map(d => [d.id, d.name]));
  const avail = (e: SnapEntity) => e.has_state && stateOf.get(e.entity_id) !== 'unavailable';

  const { targets, nodes } = targetsOf(model);
  const bound = new Map<string, string>();   // entity -> first model thing that binds it
  const dead: CommissionResult['deadBindings'] = [];
  for (const n of model.nodes) for (const b of n.entities ?? []) {
    if (!bound.has(b.entity)) bound.set(b.entity, n.id);
    if (haveEntities && !byId.has(b.entity)) dead.push({ target: n.id, entity: b.entity });
  }
  for (const b of model.bound ?? []) {
    if (!bound.has(b.entity)) bound.set(b.entity, b.target);
    if (haveEntities && !byId.has(b.entity)) dead.push({ target: b.target, entity: b.entity });
  }

  // areas by name (and alias) -> id, for rooms
  const areas = snap.areas ?? [];
  const areaByName = new Map<string, string[]>();
  for (const a of areas) for (const nm of [a.name, ...(a.aliases ?? [])]) areaByName.set(norm(nm), [...(areaByName.get(norm(nm)) ?? []), a.area_id]);
  const roomArea = (roomId?: string): Target['area'] => {
    const r = roomId ? nodes.get(roomId) : undefined;
    if (!r) return undefined;
    if (r.area) return { id: r.area, source: 'room' };
    const hit = [...new Set(areaByName.get(norm(r.name ?? '')) ?? [])];
    return hit.length === 1 ? { id: hit[0], source: 'name' } : undefined;
  };

  for (const t of targets) {
    const cands: Candidate[] = [];
    if (t.kind === 'room') {
      for (const a of areas) {
        const names = [a.name, ...(a.aliases ?? [])];
        const exact = names.some(n => norm(n) === norm(t.name));
        const sim = exact ? 1 : Math.max(...names.map(n => nameSimilarity(t.name, n)), nameSimilarity(t.name, a.area_id.replace(/_/g, ' ')));
        if (sim < 0.2) continue;
        cands.push({ id: a.area_id, name: a.name, score: round(sim), flags: [], reasons: [{ part: 'name', points: round(sim), text: exact ? `room name equals area "${a.name}"` : `name similar to area "${a.name}" (${pct(sim)})` }] });
      }
    } else if (haveEntities) {
      t.area = roomArea(t.room);
      const want = wantedKind(t);
      for (const e of entities) {
        if (bound.has(e.entity_id) || NOISE.has(e.domain) || e.entity_category) continue;
        const k = kindOf(e.entity_id, { device_class: e.device_class });
        const reasons: Reason[] = [];
        let kindPts = 0;
        if (want) {
          if (k && want.includes(k)) { kindPts = W.kind; reasons.push({ part: 'kind', points: kindPts, text: `${e.domain}${e.device_class ? '/' + e.device_class : ''} is a ${k}` }); }
          else if (t.kind === 'lamp' && e.domain === 'switch') { kindPts = W.kind / 2; reasons.push({ part: 'kind', points: kindPts, text: 'a switch can drive a lamp' }); }
          else continue;   // wrong kind is never a candidate
        } else { kindPts = k ? W.kind / 3 : W.kind / 6; reasons.push({ part: 'kind', points: round(kindPts), text: k ? `a ${k}` : `${e.domain}, not in the catalogue yet` }); }
        const label = [e.name, objectName(e.entity_id), e.device_id ? deviceName.get(e.device_id) ?? '' : ''];
        const roomName = t.room ? nodes.get(t.room)?.name ?? '' : '';
        const sim = Math.max(...label.map(l => Math.max(nameSimilarity(t.name, l), 0.9 * nameSimilarity(`${roomName} ${t.name}`, l))));
        const namePts = W.name * sim;
        if (sim > 0) reasons.push({ part: 'name', points: round(namePts), text: `name similar to "${e.name}" (${pct(sim)})` });
        let areaPts = 0;
        if (t.area && haveAreas) {
          if (e.area_id === t.area.id) { areaPts = W.area; reasons.push({ part: 'area', points: areaPts, text: `in area ${t.area.id}${t.area.source === 'name' ? ' (room named like it)' : ''}` }); }
          else if (e.area_id) reasons.push({ part: 'area', points: 0, text: `in another area (${e.area_id}, expected ${t.area.id})` });
          else reasons.push({ part: 'area', points: 0, text: 'entity has no area' });
        }
        const known = !!t.area && haveAreas;
        let score = known ? areaPts + kindPts + namePts : (kindPts + namePts) / (W.kind + W.name) * NO_AREA_CEILING;
        if (known && e.area_id && e.area_id !== t.area!.id) score *= 0.5;
        const other = t.kind === 'window' ? ['door', 'garage_door'] : t.kind === 'door' ? ['window'] : [];
        if (other.includes(e.device_class ?? '')) { score *= 0.5; reasons.push({ part: 'kind', points: 0, text: `Home Assistant says it is on a ${e.device_class!.replace('_', ' ')}` }); }
        const flags: string[] = [];
        if (!avail(e)) { flags.push('unavailable'); reasons.push({ part: 'state', points: -0.1, text: 'unavailable right now' }); score -= 0.1; }
        if (sim === 0 && areaPts === 0) continue;   // nothing but a matching kind: not evidence
        cands.push({ id: e.entity_id, name: e.name, score: round(Math.max(0, score)), reasons, flags });
      }
    }
    cands.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    const min = opts.minScore ?? 0.2;
    t.candidates = cands.filter(c => c.score >= min).slice(0, opts.perTarget ?? 5);
    const [first, second] = t.candidates;
    if (first && second && first.score - second.score < 0.1) {
      first.flags.push('ambiguous'); second.flags.push('ambiguous');
      if (first.name === second.name) { first.flags.push('tied-name'); second.flags.push('tied-name'); }
    }
  }

  // the same entity first for two targets: only the better one keeps it unflagged
  const claim = new Map<string, Target[]>();
  for (const t of targets) if (t.candidates[0] && t.kind !== 'room') claim.set(t.candidates[0].id, [...(claim.get(t.candidates[0].id) ?? []), t]);
  for (const [, ts] of claim) if (ts.length > 1) {
    ts.sort((a, b) => b.candidates[0].score - a.candidates[0].score);
    const tie = ts[0].candidates[0].score - ts[1].candidates[0].score < 0.1;
    for (const [i, t] of ts.entries()) if (i > 0 || tie) t.candidates[0].flags.push('contested');
  }

  // tray: entities nothing in the model uses
  const topFor = new Map<string, string>();
  for (const t of targets) for (const c of t.candidates.slice(0, 1)) if (t.kind !== 'room' && !topFor.has(c.id)) topFor.set(c.id, t.id);
  const tray: TrayEntry[] = entities.filter(e => !bound.has(e.entity_id) && !NOISE.has(e.domain) && !e.entity_category)
    .map(e => ({ entity_id: e.entity_id, name: e.name, area_id: e.area_id, kind: kindOf(e.entity_id, { device_class: e.device_class }), available: avail(e), ...(topFor.has(e.entity_id) ? { suggestedFor: topFor.get(e.entity_id) } : {}) }))
    .sort((a, b) => ((a.area_id ?? '~') + a.entity_id < (b.area_id ?? '~') + b.entity_id ? -1 : 1));

  // renames: a dead binding whose registry id the earlier snapshot knew and the current one has under another entity_id
  const renames: Rename[] = [];
  if (opts.previous) {
    const prevReg = new Map((opts.previous.entities ?? []).filter(e => e.id).map(e => [e.entity_id, e.id!]));
    const nowByReg = new Map((snap.entities ?? []).filter(e => e.id).map(e => [e.id!, e.entity_id]));
    for (const d of dead) {
      const reg = prevReg.get(d.entity), now = reg ? nowByReg.get(reg) : undefined;
      if (reg && now && now !== d.entity) renames.push({ target: d.target, from: d.entity, to: now, registryId: reg });
    }
  }
  if (!haveEntities) warnings.push('no entities to match: the snapshot has no entity registry or states');
  return { instance: snap.instance?.id ?? '', targets, tray, deadBindings: dead, renames, warnings, usable: haveEntities || areas.length > 0 };
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const pct = (n: number) => `${Math.round(n * 100)}%`;

// ---- choosing and applying -----------------------------------------------------------------------------------

export interface Binding { target: string; to: string; score: number }
export interface Selection { chosen: Binding[]; skipped: { target: string; why: string }[] }

/** What `--approve ids` / `--approve-all-above N` pick. An id is a target id (its best candidate) or `target=candidate`.
 *  Automatic picks (a threshold) skip ambiguous, contested and unavailable candidates, and a stale snapshot. */
export function select(r: CommissionResult, o: { ids?: string[]; above?: number; stale?: boolean }): Selection {
  const chosen: Binding[] = [], skipped: Selection['skipped'] = [];
  const byTarget = new Map(r.targets.map(t => [t.id, t]));
  const wanted: { target: string; to?: string }[] = [];
  for (const id of o.ids ?? []) { const i = id.lastIndexOf('='); wanted.push(i > 0 ? { target: id.slice(0, i), to: id.slice(i + 1) } : { target: id }); }
  if (o.above !== undefined) {
    if (o.stale) skipped.push({ target: '*', why: 'snapshot is stale: --approve-all-above is refused; approve explicitly' });
    else for (const t of r.targets) if (!wanted.some(w => w.target === t.id)) {
      const c = t.candidates[0];
      if (!c) continue;
      if (c.score < o.above) continue;
      const bad = c.flags.filter(f => f === 'ambiguous' || f === 'contested' || f === 'unavailable');
      if (bad.length) { skipped.push({ target: t.id, why: `${c.id} scores ${c.score} but is ${bad.join(', ')}` }); continue; }
      wanted.push({ target: t.id });
    }
  }
  const used = new Set<string>();
  for (const w of wanted) {
    const t = byTarget.get(w.target);
    if (!t) { skipped.push({ target: w.target, why: 'no such target (already bound, or not in the model)' }); continue; }
    if (!t.applicable) { skipped.push({ target: t.id, why: t.note ?? 'cannot be written' }); continue; }
    const c = w.to ? t.candidates.find(x => x.id === w.to) : t.candidates[0];
    if (!c) { skipped.push({ target: t.id, why: w.to ? `${w.to} is not a candidate` : 'no candidate' }); continue; }
    if (t.kind !== 'room' && used.has(c.id)) { skipped.push({ target: t.id, why: `${c.id} is already taken by another binding in this batch` }); continue; }
    used.add(c.id);
    chosen.push({ target: t.id, to: c.id, score: c.score });
  }
  return { chosen, skipped };
}

/** Edit commands for the bindings, and the commands that undo them. Only sets what is empty. */
export function bindingOps(r: CommissionResult, chosen: Binding[]): { ops: Record<string, unknown>[]; undo: Record<string, unknown>[] } {
  const ops: Record<string, unknown>[] = [], undo: Record<string, unknown>[] = [];
  const byTarget = new Map(r.targets.map(t => [t.id, t]));
  for (const b of chosen) {
    const t = byTarget.get(b.target)!;
    if (t.kind === 'room') {
      const key = t.id.slice(t.id.indexOf('/') + 1), floor = t.floor;
      ops.push({ op: 'room.set', room: key, floor, area: b.to });
      undo.push({ op: 'room.set', room: key, floor, area: null });
    } else if (t.kind === 'lamp') {
      ops.push({ op: 'lamp.set', id: t.id, entity: b.to });
      undo.push({ op: 'lamp.set', id: t.id, entity: null, drop_refs: true });
    } else if (t.kind === 'device') {
      ops.push({ op: 'device.set', id: t.id, entity: b.to });
      undo.push({ op: 'device.set', id: t.id, entity: null, drop_refs: true });
    } else if (t.kind === 'door' && t.src) {
      ops.push({ op: 'opening.set', opening: t.src, door: { entity: b.to } });
      undo.push({ op: 'opening.set', opening: t.src, door: { entity: null }, drop_refs: true });
    } else if (t.kind === 'window' && t.src) {
      ops.push({ op: 'opening.set', opening: t.src, entity: b.to });
      undo.push({ op: 'opening.set', opening: t.src, entity: null, drop_refs: true });
    }
  }
  return { ops, undo };
}
