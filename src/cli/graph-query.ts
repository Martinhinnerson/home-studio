// `query <house> graph ...`: the K2 home knowledge graph from the command line. Reads snapshot and link files
// (fixtures or K1 exports); it never opens a connection to Home Assistant and never writes.
import { readFile } from 'node:fs/promises';
import type { House } from '../core/spec.ts';
import {
  buildGraph, entityContext, fromHaSnapshotV1, findDuplicateNames, findProblems, findWindows, graphDigest, graphStats, hideHa, modelId, roomChains, type ConfirmedLink, type GraphEdge,
  type HaGraphSnapshot, type HomeGraph,
} from '../core/home-graph.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { askGraph, KnowledgeError, type Question } from '../core/home-knowledge.ts';

export const GRAPH_SUBS = ['summary', 'room', 'windows', 'entity', 'thing', 'duplicates', 'problems', 'find'];
export interface GraphArgs { sub: string; arg?: string; snapshots: string[]; links?: string; now?: string; ask?: Omit<Question, 'topic'>; hideHa?: boolean }

class GraphArgError extends Error { status = 2; }
const readJson = async (path: string, what: string) => {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw Object.assign(new Error(`cannot read ${what} ${path}: ${(e as Error).message}`), { status: 1 }); }
};
const short = (id: string) => id.replace(/^model:/, '').replace(/^ha:/, '');
const mark = (e: GraphEdge) => `${e.kind}${e.ambiguity ? ' AMBIGUOUS' : ''}${e.unresolved ? ' UNKNOWN-ID' : ''}${e.freshness.stale ? ' stale' : ''}`;

/** The graph of a house with the snapshot and link files given (shared by graph and related). Never opens a connection. */
export async function buildHouseGraph(house: House, raw: any, revision: string, a: { snapshots: string[]; links?: string; now?: string }): Promise<HomeGraph> {
  const snaps: HaGraphSnapshot[] = [];
  for (const f of a.snapshots) {
    const s = await readJson(f, 'snapshot');
    if (!s || (s.schema !== 'home-studio/ha-snapshot' && (typeof s.instance !== 'string' || typeof s.fetchedAt !== 'string'))) throw new GraphArgError(`${f}: a snapshot needs instance and fetchedAt (or K1's home-studio/ha-snapshot)`);
    snaps.push(s.schema === 'home-studio/ha-snapshot' ? fromHaSnapshotV1(s) : s);
  }
  let links: ConfirmedLink[] = [];
  if (a.links) { const l = await readJson(a.links, 'links'); links = Array.isArray(l) ? l : l?.links ?? []; }
  return buildGraph(modelFromHouse(house, raw, revision), snaps, { now: a.now, links });
}

export async function graphQuery(house: House, raw: any, revision: string, a: GraphArgs): Promise<{ result: any; text: string }> {
  // a bounded question judges freshness against the clock: an old snapshot must not pass for a current one
  const now = a.now ?? (a.sub === 'find' ? new Date().toISOString() : undefined);
  const g = await buildHouseGraph(house, raw, revision, { snapshots: a.snapshots, links: a.links, now });
  const need = (what: string) => { if (!a.arg) throw new GraphArgError(`graph ${a.sub} needs ${what}`); return a.arg; };

  if (a.sub === 'find') {
    // a real id would look absent: it has a number here
    if (a.hideHa && a.ask?.entity !== undefined && !/^(\d+|\?):entity:[a-z_]+\.\d+$/.test(a.ask.entity)) throw new GraphArgError('ids are hidden: ask for an entity by the id an answer gave, such as 1:entity:light.2');
    const result = askGraph(a.hideHa ? hideHa(g) : g, { ...a.ask, topic: need('what to find: windows, batteries, links or entities') });
    return { result, text: [`${result.topic}: ${result.total} (${Object.entries(result.counts).map(([k, n]) => `${n} ${k}`).join(', ') || 'none'})`,
      ...result.rows.map((r) => '  ' + JSON.stringify(r)), ...(result.next ? [`more: --cursor ${result.next}`] : []), ...(result.note ? [result.note] : [])].join('\n') };
  }
  if (a.sub === 'summary') {
    const result = { ...graphStats(g), digest: graphDigest(g), warnings: g.warnings };
    return { result, text: `${result.nodes} nodes, ${result.edges} edges (${Object.entries(result.byKind).map(([k, n]) => `${n} ${k}`).join(', ')}) digest ${result.digest}\n` +
      (g.instances.length ? g.instances.map(i => `  ${i.instance} ${i.fetchedAt}${i.connected ? '' : ' OFFLINE'}${i.stale ? ' stale' : ''}`).join('\n') : '  no HA snapshot') };
  }
  if (a.sub === 'room') {
    const key = need('a room (floor/key)'), id = modelId(key);
    if (!g.nodes.has(id) || g.nodes.get(id)!.kind !== 'room') throw Object.assign(new GraphArgError(`no room ${key}`), { status: 4 });
    const rows = roomChains(g, id);
    const areas = (g.out.get(id) ?? []).filter(e => e.type === 'room_area');
    return { result: { room: key, areas: areas.map(e => ({ to: e.to, kind: e.kind, ambiguity: e.ambiguity, unresolved: e.unresolved })), chains: rows },
      text: [`${key} -> ${areas.length ? areas.map(e => `${short(e.to)} [${mark(e)}]`).join(', ') : 'no area'}`,
        ...rows.map(r => `  ${short(r.thing)} -> ${short(r.entity)}${r.device ? ' -> ' + short(r.device) : ''}${r.integration ? ' -> ' + short(r.integration) : ''} [${r.kinds[0]}${r.ambiguous ? ' AMBIGUOUS' : ''}${r.unresolved ? ' UNKNOWN-ID' : ''}${r.availability === 'unavailable' ? ' offline' : ''}${r.stale ? ' stale' : ''}]`),
        ...(rows.length ? [] : ['  (nothing bound)'])].join('\n') };
  }
  if (a.sub === 'windows') {
    const rows = findWindows(g);
    const by: Record<string, number> = {};
    for (const r of rows) by[r.status] = (by[r.status] ?? 0) + 1;
    return { result: { counts: by, windows: rows }, text: [Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ') || 'no windows',
      ...rows.map(r => `  ${r.status.toUpperCase()} ${short(r.id)}${r.room ? ' in ' + short(r.room) : ''}${r.entities.length ? ' <- ' + r.entities.map(e => short(e.id) + ' ' + e.kind).join(', ') : ''}${r.candidates.length ? ' ? ' + r.candidates.map(short).join(', ') : ''}`)].join('\n') };
  }
  if (a.sub === 'entity') {
    const want = need('an entity id');
    const ids = [...g.nodes.values()].filter(n => n.kind === 'entity' && n.name !== undefined && (n.id.endsWith(':entity:' + want))).map(n => n.id);
    if (!ids.length) throw Object.assign(new GraphArgError(`no entity ${want} in the snapshots or the house`), { status: 4 });
    const result = ids.map(i => entityContext(g, i));
    return { result, text: result.map(c => [`${short(c.entity)}${c.areas.length ? ' in ' + c.areas.map(short).join(',') : ''}`,
      ...c.devices.map(d => `  device ${short(d)} (+${c.siblings.length} sibling entities)`),
      ...c.things.map(t => `  bound by ${short(t.id)} [${t.kind}${t.ambiguous ? ' AMBIGUOUS' : ''}]${t.rooms.length ? ' in ' + short(t.rooms[0]) : ''}`),
      ...c.automations.map(x => `  used by ${short(x)}`)].join('\n')).join('\n') };
  }
  if (a.sub === 'thing') {
    const id = modelId(need('a model id'));
    if (!g.nodes.has(id)) throw Object.assign(new GraphArgError(`no model thing ${a.arg}`), { status: 4 });
    const rows = roomChains(g, id);
    return { result: { thing: a.arg, chains: rows }, text: rows.length ? rows.map(r => `${short(r.thing)} -> ${short(r.entity)}${r.device ? ' -> ' + short(r.device) : ''} [${r.kinds[0]}]`).join('\n') : `${a.arg}: nothing bound` };
  }
  if (a.sub === 'duplicates') {
    const rows = findDuplicateNames(g);
    return { result: { duplicates: rows }, text: rows.length ? rows.map(d => `${d.scope} "${d.name}": ${d.ids.map(short).join(', ')} (${d.effect})`).join('\n') : 'no duplicate names' };
  }
  const p = findProblems(g);
  const line = (e: GraphEdge) => `${short(e.from)} -${e.type}-> ${short(e.to)} [${mark(e)}] ${e.ambiguity?.reason ?? e.source}`;
  return { result: { ambiguous: p.ambiguous, unresolved: p.unresolved, stale: p.stale, warnings: p.warnings },
    text: [...p.ambiguous.map(e => 'ambiguous ' + line(e)), ...p.unresolved.map(e => 'unknown ' + line(e)), ...p.stale.map(i => `stale instance ${i}`), ...p.warnings.map(w => 'warning ' + w)].join('\n') || 'no problems' };
}

export type { HomeGraph };
