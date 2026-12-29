// The house's links to Home Assistant, checked for the editor's House tab (#289): which linked entities were renamed, are
// gone, are switched off or have been unavailable for long. core/drift.ts judges each link against the snapshot; this
// feeds it every entity the house file names (a room's thermometer and a door contact too) and the identities seen
// before, and keeps back whatever a restart or a short outage could explain. Pure: no files, network or clock.
import { isOwnEntity } from '../core/own-entities.ts';
import { drift } from '../core/drift.ts';
import type { GraphModel } from '../core/home-graph.ts';
import { usedEntities, type Path } from './match.ts';
import type { HaSnapshotV1 } from './snapshot.ts';

/** Who an entity was when it was last seen in Home Assistant. `seen`: only for one without a registry entry. */
export interface KnownEntity { id: string | null; unique_id: string | null; platform: string | null; name: string; seen?: string }
export type Known = Record<string, KnownEntity>;

export const UNAVAILABLE_FOR_MS = 24 * 3600e3;
/** An entity without a registry entry exists only while its integration runs: it counts as gone after this long. */
export const MISSING_FOR_MS = 6 * 3600e3;
const SEEN_EVERY_MS = 3600e3;

const live = (s: HaSnapshotV1) => !s.stale && s.connection.status === 'connected';

/** The identities with those of the house's entities that are in Home Assistant now brought up to date. One that is
 *  missing keeps what was known. The same object when nothing changed. */
export function remember(known: Known, snapshot: HaSnapshotV1, bound: Iterable<string>, now: number): Known {
  if (!live(snapshot) || snapshot.capabilities.entities.status !== 'available') return known;
  const cur = new Map(snapshot.entities.map((e) => [e.entity_id, e])), names = new Set(bound), next: Known = {};
  if (!names.size) return known;
  for (const id of names) {
    const e = cur.get(id), old = Object.hasOwn(known, id) ? known[id] : undefined;
    if (!e) { if (old) next[id] = old; continue; }
    const registered = !!(e.id || e.unique_id);
    const seen = registered ? undefined : old?.seen && now - Date.parse(old.seen) < SEEN_EVERY_MS ? old.seen : new Date(now).toISOString();
    next[id] = { id: e.id, unique_id: e.unique_id, platform: e.platform, name: e.name, ...(seen ? { seen } : {}) };
  }
  // a name the house no longer uses is kept while the same entity is linked under another: a repair can be undone
  const same = new Set(Object.values(next).flatMap((k) => [k.id && `id:${k.id}`, k.unique_id && `${k.platform}:${k.unique_id}`]).filter(Boolean));
  for (const [id, k] of Object.entries(known)) if (!names.has(id) && (same.has(`id:${k.id}`) || same.has(`${k.platform}:${k.unique_id}`))) next[id] = k;
  const text = (k: Known) => JSON.stringify(Object.entries(k).sort(([a], [b]) => (a < b ? -1 : 1)));
  return text(next) === text(known) ? known : next;
}

export interface LinkRow {
  entity: string;
  /** own: it is one of Home Studio's own sensors (own-entities.ts): the house is linked to its own output. */
  problem: 'renamed' | 'gone' | 'off' | 'unavailable' | 'own';
  /** What Home Assistant called it. */
  name: string | null;
  /** renamed: what it is called now. */
  to?: string;
  /** gone: it had an entry in the entity registry, which is no longer there (else it only stopped appearing). */
  registered?: boolean;
  /** unavailable: since when. */
  since?: string;
  /** Every place in the house file that names it. */
  paths: Path[];
}
export interface HouseLinks {
  /** offline: no connection now, nothing is judged. elsewhere: this Home Assistant knows none of the links.
   *  partial: the entity registry could not be read, so only what is unavailable is judged. */
  state: 'checked' | 'partial' | 'offline' | 'elsewhere';
  linked: number;
  rows: LinkRow[];
}

const ORDER: LinkRow['problem'][] = ['own', 'renamed', 'gone', 'off', 'unavailable'];

export function houseLinks(raw: unknown, snapshot: HaSnapshotV1 | null, known: Known, now: number): HouseLinks {
  const used = usedEntities(raw), linked = used.size;
  if (!snapshot || !live(snapshot)) return { state: 'offline', linked, rows: [] };
  const model: GraphModel = { revision: '', nodes: [...used.keys()].map((e) => ({ id: e, kind: 'item', name: e, entities: [{ entity: e }] })) };
  const previous = { entities: Object.entries(known).map(([entity_id, k]) => ({ entity_id, ...k })) };
  const report = drift({ model, snapshot, previous, now, staleAfterMs: UNAVAILABLE_FOR_MS });
  const cur = new Map(snapshot.entities.map((e) => [e.entity_id, e])), states = new Map(snapshot.states.map((s) => [s.entity_id, s]));
  // every state starts afresh when Home Assistant does, so the oldest one tells how long it has been running at least
  const started = snapshot.states.reduce((t, s) => { const at = Date.parse(s.last_changed); return at < t ? at : t; }, now);
  const rows: LinkRow[] = [];
  for (const [entity, paths] of used) {
    const e = cur.get(entity);
    if (e && isOwnEntity(e)) rows.push({ entity, name: e.name, paths, problem: 'own' });
  }
  const own = new Set(rows.map((r) => r.entity));      // said once: that it is one is the thing to put right
  for (const f of report.findings) {
    if (!f.subject || own.has(f.entity)) continue;
    const e = cur.get(f.entity), was = Object.hasOwn(known, f.entity) ? known[f.entity] : undefined;
    const row = { entity: f.entity, name: e?.name ?? was?.name ?? null, paths: used.get(f.entity)! };
    if (f.category === 'renamed') rows.push({ ...row, problem: 'renamed', to: f.to! });
    else if (f.category === 'removed' && e) rows.push({ ...row, problem: 'off' });
    else if (f.category === 'removed') {
      const registered = !!(was?.id || was?.unique_id);
      // without a registry entry it is also missing while Home Assistant starts, or while its integration cannot
      if (!registered && (now - started < MISSING_FOR_MS || (was?.seen && now - Date.parse(was.seen) < MISSING_FOR_MS))) continue;
      rows.push({ ...row, problem: 'gone', registered });
    } else if (f.category === 'stale') {
      const s = states.get(f.entity), since = Date.parse(s?.last_changed ?? '');
      if (s?.state === 'unavailable' && now - since > UNAVAILABLE_FOR_MS) rows.push({ ...row, problem: 'unavailable', since: s.last_changed });
    }
  }
  const read = snapshot.capabilities.entities.status === 'available';
  if (read && linked >= 3 && ![...used.keys()].some((e) => cur.has(e)) && !rows.some((r) => r.problem === 'renamed')) return { state: 'elsewhere', linked, rows: [] };
  rows.sort((a, b) => ORDER.indexOf(a.problem) - ORDER.indexOf(b.problem) || (a.entity < b.entity ? -1 : 1));
  return { state: read ? 'checked' : 'partial', linked, rows };
}
