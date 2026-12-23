// `query <house> automations ...`: the E6 spatial automation explorer (task #244) from the command line. Reads a snapshot
// and optional config and trace files; it never opens a connection to Home Assistant and never writes anything.
import { readFile } from 'node:fs/promises';
import type { House } from '../core/spec.ts';
import { buildGraph, fromHaSnapshotV1 } from '../core/home-graph.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { validateSnapshot, type HaSnapshotV1 } from '../ha/snapshot.ts';
import { filterTrace, readConfigs, readTraces, traceAutomations, type AutoLink, type AutomationTrace, type TracedAutomation } from '../core/automation-trace.ts';

export interface AutomationArgs { snapshot: string; configs?: string; traces?: string; room?: string; entity?: string; now?: string }

const readJson = async (path: string, what: string) => {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw Object.assign(new Error(`cannot read ${what} ${path}: ${(e as Error).message}`), { status: 1 }); }
};
const NOTE = 'inferred = guessed from names, areas or the snapshot; it is not recorded execution';

const tag = (l: AutoLink) => `${l.provenance.toUpperCase()}${l.sources.length > 1 ? '+' + l.sources.filter((s) => s !== l.provenance).join('+') : ''}${l.conflict ? ' CONFLICT' : ''}${l.exists ? '' : ' MISSING'}${l.runs ? ` x${l.runs}` : ''}`;
const where = (l: AutoLink) => (l.rooms.length ? ' in ' + [...new Set(l.rooms.map((r) => r.room))].join(',') : l.exists ? ' (no room)' : '');
const linkText = (l: AutoLink) => `${l.entity}${where(l)} [${tag(l)}]`;

export async function automationQuery(house: House, raw: any, revision: string, a: AutomationArgs): Promise<{ result: any; text: string }> {
  const snap = await readJson(a.snapshot, 'snapshot');
  const problems = validateSnapshot(snap);
  if (problems.length) throw Object.assign(new Error(`${a.snapshot} is not a home-studio/ha-snapshot: ${problems[0]}`), { status: 2 });
  const configs = a.configs ? readConfigs(await readJson(a.configs, 'configs')) : undefined;
  const traces = a.traces ? readTraces(await readJson(a.traces, 'traces')) : undefined;
  const model = modelFromHouse(house, raw, revision);
  const graph = buildGraph(model, [fromHaSnapshotV1(snap)], { now: a.now });
  const full = traceAutomations(model, graph, snap as HaSnapshotV1, configs, traces);
  const r = filterTrace(full, { room: a.room, entity: a.entity }, model);
  const sources = { configs: configs ? configs.length : null, traces: traces ? traces.length : null };
  return { result: { ...r, sources, note: NOTE }, text: render(r, sources) };
}

function autoText(x: TracedAutomation): string[] {
  const out = [`${x.entity_id ?? x.id ?? x.name} "${x.name}" [${x.basis === 'inferred' ? 'INFERRED ONLY: not recorded execution' : x.basis}]${x.state ? ' ' + x.state : ''}`];
  if (x.triggers.length) out.push('  triggers: ' + x.triggers.map(linkText).join('; '));
  if (x.otherTriggers.length) out.push('  other triggers (no entity): ' + x.otherTriggers.join(', '));
  if (x.conditions.length) out.push('  conditions: ' + x.conditions.map(linkText).join('; '));
  if (x.affects.length) out.push('  affects: ' + x.affects.map(linkText).join('; '));
  if (x.runs.count) out.push(`  runs: ${x.runs.count}${x.runs.failed ? `, ${x.runs.failed} failed` : ''}${x.runs.last?.error ? ', last error: ' + x.runs.last.error : ''}`);
  for (const c of x.conflicts) out.push('  CONFLICT: ' + c);
  for (const m of x.missing) out.push(`  MISSING entity: ${m} (the snapshot has no such entity)`);
  for (const n of x.notes) out.push('  note: ' + n);
  return out;
}

function render(r: AutomationTrace, src: { configs: number | null; traces: number | null }): string {
  const s = r.summary;
  const out = [`${s.automations} automations: ${s.config} with config, ${s.trace} with trace, ${s.inferredOnly} inferred only; links ${s.links.trace} trace, ${s.links.config} config, ${s.links.inferred} inferred`
    + (src.configs === null ? '; no --configs' : '') + (src.traces === null ? '; no --traces' : '')];
  if (s.inferredOnly) out.push(`  (${NOTE})`);
  for (const w of r.warnings) out.push('warning ' + w);
  for (const rv of r.rooms) {
    out.push('', `${rv.room}${rv.name ? ` (${rv.name})` : ''}`);
    for (const se of rv.sensors) {
      out.push(`  sensor ${se.entity}${se.placement.via === 'area' ? ' (by area)' : ''}`);
      for (const a of se.automations) out.push(`    -> ${a.entity_id ?? a.id ?? a.name} [${a.provenance === 'inferred' ? 'INFERRED, not recorded execution' : a.provenance}]`
        + (a.affects.length ? ': ' + a.affects.map((l) => `${l.entity}${l.rooms.length ? ' in ' + l.rooms.join(',') : ''} [${l.provenance}]`).join('; ') : ' (affects nothing known)'));
    }
    for (const h of rv.affectedHere.filter((x) => !rv.sensors.some((se) => se.automations.some((a) => (a.entity_id ?? a.id ?? a.name) === x.automation))))
      out.push(`  affected ${h.entity} by ${h.automation} [${h.provenance}]${h.from.length ? ' from ' + h.from.join(',') : ''}`);
  }
  if (r.unplaced.length) out.push('', 'no room: ' + r.unplaced.map((u) => `${u.entity} (${u.automations.join(',')})`).join('; '));
  out.push('', 'automations');
  for (const x of r.automations) out.push(...autoText(x));
  return out.join('\n');
}
