// home-studio investigate <house.yaml> --history f.json [--traces f.json] [--snapshot f.json] why <entity> [--at ISO] | room <R> --from ISO --to ISO [--json]
// K7 (#284). Reads files only; it never contacts Home Assistant and never replays a service call. Logic: core/investigate.ts.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { buildGraph, fromHaSnapshotV1 } from '../core/home-graph.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { investigate, roomEvents, why, type Entry, type Link } from '../core/investigate.ts';
import { formatInstant } from '../core/playback.ts';

const HELP = `usage: home-studio investigate <house.yaml> --history f.json [--traces f.json] [--snapshot f.json] [--tz ZONE] [--window-ms N] [--json]
         why <entity> [--at ISO]            the chain of RECORDED causes back to a trigger, then INFERRED candidates apart
         room <room> --from ISO --to ISO    what happened in a room, in order, each event with its links
--history: {history: {entity: [{state, at, context?: {id, parent_id, user_id}}]}, gaps?: [{start, end}]} (GET /api/ha/history plus contexts).
--traces: HA automation traces (a list, {traces: [...]} or a map by automation id); a run's context ties it to the changes it made.
RECORDED = HA's context chain proves it (context id, parent_id, user_id = manual). INFERRED = timing in the same room (default
window 2000 ms) with a confidence; never a proven cause. A chain that cannot be followed (expired trace, recorder gap) says UNKNOWN.`;

const read = async (p: string, what: string) => { try { return JSON.parse(await readFile(resolve(p), 'utf8')); } catch (e) { throw new Error(`cannot read ${what} ${p}: ${(e as Error).message}`); } };

export async function runInvestigate(argv: string[], print: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { print(HELP); return 0; }
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  const [file, sub, target] = pos;
  const tz = o.tz ?? 'UTC';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { print(`investigate: unknown time zone ${tz}`); return 2; }
  const bad = (k: string) => o[k] !== undefined && !Number.isFinite(Date.parse(o[k]));
  if (!file || !o.history || (sub !== 'why' && sub !== 'room') || !target) { print(HELP); return 1; }
  if (bad('at') || bad('from') || bad('to') || (o['window-ms'] !== undefined && !(Number(o['window-ms']) > 0))) { print('investigate: --at/--from/--to are ISO times, --window-ms a positive number'); return 2; }
  if (sub === 'room' && (!o.from || !o.to)) { print('investigate: room needs --from and --to'); return 1; }
  try {
    const path = resolve(file), text = await readFile(path, 'utf8');
    const loaded = loadHouse(text, { dir: dirname(path), lenient: true });
    if (loaded.problems.length) { print(`${path}: ${problemText(loaded.problems)}`); return 2; }
    const model = modelFromHouse(loaded.house, loaded.document.raw(), createHash('sha256').update(text).digest('base64url'));
    const snap = o.snapshot ? await read(o.snapshot, 'snapshot') : null;
    const graph = buildGraph(model, snap ? [fromHaSnapshotV1(snap)] : [], { now: o.now });
    const history = await read(o.history, 'history');
    if (!history?.history || typeof history.history !== 'object') { print(`${o.history}: the file has no history`); return 2; }
    const traces = o.traces ? await read(o.traces, 'traces') : undefined;
    const inv = investigate({ model, graph, history, traces, windowMs: o['window-ms'] ? Number(o['window-ms']) : undefined });
    const f = (iso: string) => formatInstant(Date.parse(iso), tz);
    if (sub === 'why') {
      const r = why(inv, target, o.at);
      if (json) { print(JSON.stringify({ ...r, warnings: inv.warnings }, null, 2)); return 0; }
      print(whyText(r, f, inv.warnings)); return r.found ? 0 : 3;
    }
    const r = roomEvents(inv, target, o.from, o.to);
    if (json) { print(JSON.stringify({ ...r, warnings: inv.warnings }, null, 2)); return 0; }
    print([`${r.name ?? r.room}: ${f(r.from)} to ${f(r.to)} (${tz})`, ...r.entries.flatMap((e) => entryText(e, f)), ...r.unknown.map((u) => `UNKNOWN: ${u}`), ...inv.warnings.map((w) => 'warning: ' + w)].join('\n'));
    return 0;
  } catch (e) { print(e instanceof Error ? e.message : String(e)); return 1; }
}

const linkText = (l: Link) => `${l.kind === 'recorded' ? 'RECORDED' : `INFERRED ${Math.round((l.confidence ?? 0) * 100)}%`}  ${l.from.label} -> ${l.to.label}  [${l.via}] ${l.evidence.join('; ')}`;
function entryText(e: Entry, f: (s: string) => string): string[] {
  return [`${f(e.at)}  ${e.label}${e.place.roomName ? ` (${e.place.roomName})` : ''}`, ...e.recorded.map((l) => '    ' + linkText(l)), ...e.inferred.map((l) => '    ' + linkText(l)), ...e.unknown.map((u) => '    UNKNOWN: ' + u)];
}
function whyText(r: ReturnType<typeof why>, f: (s: string) => string, warnings: string[]): string {
  if (!r.found) return [`${r.entity}: no change found`, ...r.unknown.map((u) => `UNKNOWN: ${u}`)].join('\n');
  const out = [`${r.entity} ${r.change!.from ?? '?'} -> ${r.change!.to} at ${f(r.change!.at)}${r.change!.place.roomName ? ` (${r.change!.place.roomName})` : ''}`,
    r.recorded.length ? 'recorded causes (nearest first):' : 'no recorded cause chain.', ...r.recorded.map((l) => '  ' + linkText(l)), `origin: ${r.origin}`];
  if (r.inferred.length) out.push('inferred candidates (timing only, NOT recorded causes):', ...r.inferred.map((l) => '  ' + linkText(l)));
  out.push(...r.unknown.map((u) => `UNKNOWN: ${u}`), ...warnings.map((w) => 'warning: ' + w));
  return out.join('\n');
}
