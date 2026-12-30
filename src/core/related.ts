// O1 · What is connected to this? Given a node of the home graph (a room, a lamp, an HA entity, a device, an
// area, an automation ...), the neighbours grouped as physical (where it is, what touches it), logical (what it is
// bound to in HA) and automations, each with the relationship named. Pure: reads the graph only, writes nothing.
// Not modelled yet, so never listed: circuits/fuses and attached documents. Automations come from the HA snapshot's
// `used_by` edges, plus the project's automation drafts (#286) when the caller passes them (optional, read-only).
import type { Draft } from './automation-draft.ts';
import { draftRefs } from './automation-refs.ts';
import { ancestors, modelId, walk, type EdgeKind, type EdgeType, type GraphEdge, type GraphNode, type HomeGraph } from './home-graph.ts';

export type RelatedGroup = 'physical' | 'logical' | 'automations';
export interface Related {
  relation: string;               // 'adjacent room', 'opening to', 'HA entity', 'HA device', 'HA area', 'used by automation', ...
  id: string;                     // a graph node id: pass it back to related() to follow it
  name: string;
  kind: string;                   // room | floor | opening | item | entity | device | area | automation | integration ...
  via?: string;                   // what links them: "door ground.walls[4].openings[0]", "wall ground.walls[4]"
  edge?: EdgeKind;                // who vouches for the link (model | ha | confirmed | inferred)
  flags?: string[];               // AMBIGUOUS, UNKNOWN-ID, stale, offline
}
export interface RelatedResult { id: string; name: string; kind: string; type?: string; groups: Record<RelatedGroup, Related[]> }

export class RelatedError extends Error {}

const byStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const shortId = (id: string) => id.replace(/^model:/, '').replace(/^ha:/, '');
const nameOf = (n: GraphNode) => n.name ?? shortId(n.id);

/** Finds a node by exact id, model id without `model:`, HA entity id, or a unique name (case-insensitive). */
export function resolveNode(g: HomeGraph, ref: string): string {
  if (g.nodes.has(ref)) return ref;
  if (g.nodes.has(modelId(ref))) return modelId(ref);
  const all = [...g.nodes.values()];
  const ent = all.filter(n => n.kind === 'entity' && !n.unknown && n.id.endsWith(':entity:' + ref));
  if (ent.length === 1) return ent[0].id;
  if (ent.length > 1) throw new RelatedError(`${ref} is in several HA instances: ${ent.map(n => n.id).join(', ')}`);
  const low = ref.toLowerCase();
  const named = all.filter(n => n.name !== undefined && n.name.toLowerCase() === low);
  if (named.length === 1) return named[0].id;
  if (named.length > 1) throw new RelatedError(`"${ref}" names several things; use an id: ${named.map(n => shortId(n.id)).join(', ')}`);
  throw new RelatedError(`nothing called ${ref} in the house or the snapshots`);
}

const LABEL: Record<EdgeType, { out: string; in: string; group: RelatedGroup }> = {
  contains: { out: 'contains', in: 'inside', group: 'physical' },
  binds: { out: 'HA entity', in: 'bound by', group: 'logical' },
  room_area: { out: 'HA area', in: 'room', group: 'logical' },
  in_area: { out: 'HA area', in: 'in this area', group: 'logical' },
  of_device: { out: 'HA device', in: 'entity of this device', group: 'logical' },
  by_integration: { out: 'integration', in: 'served by this integration', group: 'logical' },
  used_by: { out: 'used by automation', in: 'uses entity', group: 'automations' },
};

function flagsOf(g: HomeGraph, e: GraphEdge, other: GraphNode): string[] {
  const f: string[] = [];
  if (e.ambiguity) f.push('AMBIGUOUS');
  if (e.unresolved || other.unknown) f.push('UNKNOWN-ID');
  if (e.freshness.stale) f.push('stale');
  if (other.availability === 'unavailable') f.push('offline');
  return f;
}

/** The graph ids a draft touches: each model thing it names, the room above it and the entities bound to it. */
function draftTouches(g: HomeGraph, d: Draft): Map<string, string> {
  const out = new Map<string, string>();   // graph id -> where in the draft
  const named = [...g.nodes.values()].filter(n => n.side === 'model' && n.name !== undefined);
  for (const r of draftRefs(d)) {
    let nid: string | undefined = g.nodes.has(modelId(r.ref)) ? modelId(r.ref) : undefined;
    if (!nid) { const hit = named.filter(n => n.name!.toLowerCase() === r.ref.toLowerCase()); if (hit.length === 1) nid = hit[0].id; }
    if (!nid) continue;
    const ids = [nid, ...ancestors(g, nid, 'room'), ...walk(g, nid, [{ type: 'binds' }]).map(h => h.id)];
    for (const x of ids) if (!out.has(x)) out.set(x, r.at);
  }
  return out;
}

export function related(g: HomeGraph, ref: string, drafts: Draft[] = []): RelatedResult {
  const id = resolveNode(g, ref), node = g.nodes.get(id)!;
  const groups: Record<RelatedGroup, Related[]> = { physical: [], logical: [], automations: [] };
  const seen = new Set<string>();
  const add = (group: RelatedGroup, r: Related) => {
    const key = `${group}|${r.relation}|${r.id}|${r.via ?? ''}`;
    if (seen.has(key) || r.id === id) return;
    seen.add(key);
    const n = g.nodes.get(r.id);
    groups[group].push({ ...r, name: r.name || (n ? nameOf(n) : shortId(r.id)), kind: r.kind || String(n?.kind ?? '') });
  };
  const row = (relation: string, nid: string, extra: Partial<Related> = {}): Related => {
    const n = g.nodes.get(nid);
    return { relation, id: nid, name: n ? nameOf(n) : shortId(nid), kind: String(n?.kind ?? ''), ...extra };
  };

  // direct edges, in both directions
  for (const [dir, list] of [['out', g.out.get(id) ?? []], ['in', g.in.get(id) ?? []]] as const) for (const e of list) {
    const other = g.nodes.get(dir === 'out' ? e.to : e.from);
    if (!other) continue;
    const l = LABEL[e.type];
    const relation = e.type === 'contains' && dir === 'in' ? `inside ${other.kind}` : e.type === 'contains' ? `contains ${other.kind === 'item' ? other.type ?? 'item' : other.kind}` : l[dir];
    const flags = flagsOf(g, e, other);
    add(l.group, row(relation, other.id, { edge: e.kind, ...(flags.length ? { flags } : {}) }));
  }

  // physical: a room's neighbours over shared walls and doors; an opening's wall and both rooms
  if (node.side === 'model') {
    const roomIds = new Set(g.nodes.keys());
    for (const a of node.adjacent ?? []) {
      const rid = modelId(a.room);
      if (!roomIds.has(rid)) continue;
      const doors = a.via.map(v => g.nodes.get(modelId(v))).filter((x): x is GraphNode => !!x);
      if (doors.length) for (const d of doors) add('physical', row(`adjacent room via ${d.type ?? 'opening'}`, rid, { via: `${d.type ?? 'opening'} ${shortId(d.id)}`, edge: 'model' }));
      else add('physical', row('adjacent room via wall', rid, { via: `wall ${a.wall}`, edge: 'model' }));
    }
    if (node.kind === 'opening') {
      for (const r of node.rooms ?? []) add('physical', row('opens to room', modelId(r), { via: node.wall ? `wall ${node.wall}` : undefined, edge: 'model' }));
    }
    if (node.kind === 'room') for (const o of g.nodes.values()) if (o.kind === 'opening' && o.rooms?.includes(id.replace(/^model:/, ''))) {
      add('physical', row(`${o.type ?? 'opening'} in wall`, o.id, { via: o.wall ? `wall ${o.wall}` : undefined, edge: 'model' }));
    }
    // a thing: the room it stands in is its container; show the floor too
    if (node.kind === 'item' || node.kind === 'opening') {
      for (const r of ancestors(g, id, 'floor')) add('physical', row('on floor', r, { edge: 'model' }));
    }
    // a room or thing: the entities bound inside it, with the device behind each
    if (node.kind === 'room') {
      for (const t of [...g.out.get(id) ?? []].filter(e => e.type === 'contains')) for (const b of walk(g, t.to, [{ type: 'binds' }]))
        add('logical', row(`HA entity of ${shortId(t.to)}`, b.id, { edge: b.via[0].kind }));
    }
  }

  // HA entity or device: the rooms of the model things bound to it
  if (node.side === 'ha' && (node.kind === 'entity' || node.kind === 'device')) {
    const entities = node.kind === 'entity' ? [id] : walk(g, id, [{ type: 'of_device', dir: 'in' }]).map(h => h.id);
    for (const e of entities) for (const t of walk(g, e, [{ type: 'binds', dir: 'in' }])) {
      add('physical', row('model thing', t.id, { edge: t.via[0].kind, via: `bound to ${shortId(e)}` }));
      for (const r of ancestors(g, t.id, 'room')) add('physical', row('stands in room', r, { via: shortId(t.id) }));
    }
  }
  // automation drafts (not graph nodes: their id is `draft:<name>`)
  for (const d of drafts) {
    const at = draftTouches(g, d).get(id);
    if (at) add('automations', { relation: 'draft automation', id: `draft:${d.name}`, name: d.title ?? d.name, kind: 'draft', via: at });
  }
  for (const k of Object.keys(groups) as RelatedGroup[]) groups[k].sort((a, b) => byStr(a.relation, b.relation) || byStr(a.id, b.id));
  return { id, name: nameOf(node), kind: String(node.kind), ...(node.type ? { type: node.type } : {}), groups };
}

export const relatedCount = (r: RelatedResult) => r.groups.physical.length + r.groups.logical.length + r.groups.automations.length;

export function relatedText(r: RelatedResult): string {
  const lines = [`${shortId(r.id)} (${r.type ?? r.kind}${r.name !== shortId(r.id) ? ', ' + r.name : ''})`];
  const titles: Record<RelatedGroup, string> = { physical: 'Physical', logical: 'Logical (Home Assistant)', automations: 'Automations' };
  for (const k of ['physical', 'logical', 'automations'] as RelatedGroup[]) {
    lines.push(`${titles[k]}:`);
    if (!r.groups[k].length) lines.push('  (none)');
    for (const x of r.groups[k]) lines.push(`  ${x.relation}: ${shortId(x.id)}${x.name !== shortId(x.id) ? ` "${x.name}"` : ''}${x.via ? ` via ${x.via}` : ''}${x.edge ? ` [${x.edge}${x.flags?.length ? ' ' + x.flags.join(' ') : ''}]` : ''}`);
  }
  return lines.join('\n');
}
