// `home-studio find <house> "<text>"` (O6, #321): spatial language -> the shared filter (core/spatial-filter.ts) ->
// matching elements with why each matched. Terms it cannot settle (which bedroom? near what?) come back before
// anything runs. Reads snapshot files only; never contacts Home Assistant and never writes.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { loadHouse, HouseError } from '../core/index.ts';
import { checkFilter, describe, FilterError, houseElements, parseQuery, runFilter, snapshotStates, type Filter } from '../core/spatial-filter.ts';
import { CliFailure } from './failure.ts';
import { CommitConflict } from './commit.ts';

export const findHelp = `home-studio find <house.yaml> "<text>" [--snapshot ha.json]... [--limit n] [--json] [--parse] [--now ISO]
home-studio find <house.yaml> --filter '<json>' [--snapshot ha.json]... [--limit n] [--json]
  Finds windows, doors, lamps, sensors, rooms, devices and furniture from a phrase in English or Swedish:
    "west-facing open windows"   "lamps near the entrance"   "fönster mot väster på övervåningen"
    "rooms without a temperature sensor"   "unavailable lamps upstairs"   "doors within 3 m of the kitchen"
  Every matched term is listed with what it means, and what was assumed (near with no distance: 2 m).
  Ambiguous or unknown terms ("the bedroom" when there are three) are returned instead of results: exit 2.
  --parse      only read the phrase: the filter, terms, assumptions and questions
  --filter     the structured filter instead of text (a JSON object, or @file.json):
               {kind, floor, room, facing: {dir, tolerance}, state, near: {target, distance}, place, name, with, without}
  --snapshot   Home Assistant snapshot file(s) for states (open, closed, on, off, unavailable); never a live HA
  Facing is the outward side of the wall, turned by site.geo north. Distances are centre to centre, metres.
Exit codes: 0 ok, 1 read failure, 2 invalid input or questions to answer first, 4 nothing named that way.`;

const FLAGS = ['snapshot', 'limit', 'json', 'parse', 'filter', 'now'];
/** A snapshot older than this may show states that changed since (as K5). */
const STALE_MS = 5 * 60_000;

class FindError extends Error { constructor(message: string, readonly status = 2) { super(message); } }

function parseArgs(args: string[]) {
  const pos: string[] = [], opts: Record<string, string> = Object.create(null), snapshots: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = a.slice(2);
    if (!FLAGS.includes(k) || (k in opts)) throw new FindError('unknown or duplicate flag ' + a);
    if (k === 'json' || k === 'parse') { opts[k] = '1'; continue; }
    const v = args[++i];
    if (v === undefined || (v.startsWith('--'))) throw new FindError('missing value for ' + a);
    if (k === 'snapshot') snapshots.push(v); else opts[k] = v;
  }
  const [file, ...text] = pos;
  if (!file) throw new FindError('expected a house file. See find --help');
  if (!text.length && opts.filter === undefined) throw new FindError('expected what to find, e.g. find house.yaml "west-facing open windows"');
  if (text.length && opts.filter !== undefined) throw new FindError('give text or --filter, not both');
  if (snapshots.length > 4) throw new FindError('at most 4 snapshots');
  const limit = Number(opts.limit ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new FindError('limit must be 1..500');
  return { file, text: text.join(' '), filter: opts.filter, snapshots, limit, json: 'json' in opts, parseOnly: 'parse' in opts, now: opts.now };
}

const readJson = async (path: string, what: string) => {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { throw new FindError(`cannot read ${what} ${path}: ${(e as Error).message}`, 1); }
};

export async function find(args: string[]) {
  const p = parseArgs(args);
  const bytes = await readFile(p.file).catch((e) => { throw new FindError(`cannot read ${p.file}: ${e.message}`, 1); });
  const revision = createHash('sha256').update(bytes).digest('base64url');
  const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(p.file), lenient: true });
  const raw = loaded.document.raw(), house = loaded.house, els = houseElements(house, raw);

  let parsed: ReturnType<typeof parseQuery> | undefined, filter: Filter;
  if (p.filter !== undefined) {
    const src = p.filter.startsWith('@') ? await readJson(p.filter.slice(1), 'filter') : (() => { try { return JSON.parse(p.filter!); } catch { throw new FindError('--filter is not JSON'); } })();
    filter = checkFilter(src);
  } else {
    parsed = parseQuery(p.text, house, raw, els);
    filter = parsed.filter;
  }
  const head = { ...(parsed ? { text: parsed.text, terms: parsed.terms, assumptions: parsed.assumptions } : {}), filter, means: describe(filter) };
  const blocked = parsed && (parsed.questions.length || parsed.unknown.length);
  if (blocked || p.parseOnly) {
    const result = { ...head, ran: false, ...(parsed ? { questions: parsed.questions, unknown: parsed.unknown } : {}) };
    return { json: p.json, status: blocked ? 2 : 0, envelope: { version: 1, revision, units: 'm', result }, text: text(result) };
  }

  const snaps = [];
  for (const f of p.snapshots) snaps.push(await readJson(f, 'snapshot'));
  const now = Date.parse(p.now ?? new Date().toISOString());
  const snapshots = snaps.map((s) => {
    const at = String(s?.updatedAt ?? s?.fetchedAt ?? '');
    return { fetchedAt: at, stale: !(Date.parse(at) >= now - STALE_MS) };
  });
  const r = runFilter(filter, house, raw, snaps.length ? snapshotStates(snaps) : undefined, els);
  const notes = [...r.notes, ...(snapshots.some((s) => s.stale) ? ['a snapshot is older than 5 minutes: states may have changed since'] : [])];
  const result = { ...head, ran: true, total: r.total, rows: r.rows.slice(0, p.limit), ...(r.total > p.limit ? { more: r.total - p.limit } : {}),
    ...(snapshots.length ? { snapshots } : {}), notes };
  return { json: p.json, status: 0, envelope: { version: 1, revision, units: 'm', result }, text: text(result) };
}

function text(r: any): string {
  const out: string[] = [`${r.text !== undefined ? `"${r.text}" -> ` : ''}${r.means}`];
  for (const t of r.terms ?? []) out.push(`  ${t.text}: ${t.means}`);
  for (const a of r.assumptions ?? []) out.push(`  assumed: ${a}`);
  for (const q of r.questions ?? []) out.push(`  QUESTION ${q.term}: ${q.message}${q.options.length ? ' [' + q.options.join(', ') + ']' : ''}`);
  if (r.unknown?.length) out.push(`  UNKNOWN: ${r.unknown.join(', ')}`);
  if (!r.ran) { out.push(r.questions?.length || r.unknown?.length ? 'not run: answer the questions or rephrase (or pass --filter)' : `filter: ${JSON.stringify(r.filter)}`); return out.join('\n'); }
  out.push(`${r.total} found${r.more ? ` (${r.more} more: --limit)` : ''}`);
  for (const m of r.rows) out.push(`  ${m.id}${m.name !== m.id ? ` "${m.name}"` : ''} ${m.kind} ${m.floor}${m.room ? ' ' + m.room : ''}: ${m.why.join(', ')}`);
  for (const n of r.notes) out.push(`  note: ${n}`);
  return out.join('\n');
}

export function findFailure(e: unknown): CliFailure {
  if (e instanceof CliFailure) return e;
  if (e instanceof CommitConflict) return new CliFailure(3, { code: 'stale_revision', message: e.message.slice(0, 400) });   // as edit
  const status = e instanceof FindError || e instanceof FilterError ? e.status : e instanceof HouseError ? 2 : 1;
  const options = e instanceof FilterError && e.options?.length ? { candidates: e.options } : {};
  const code = status === 4 ? 'not_found' : options.candidates ? 'ambiguous' : status === 2 ? 'invalid_input' : 'read_failed';
  return new CliFailure(status, { code, message: String(e instanceof Error ? e.message : e).slice(0, 400), ...options });
}

export async function runFind(args: string[]): Promise<number> {
  if (args.includes('--help') || !args.length) { console.log(findHelp); return args.length ? 0 : 2; }
  const wantJson = args.includes('--json');
  try {
    const r = await find(args);
    console.log(r.json ? JSON.stringify(r.envelope) : r.text);
    return r.status;
  } catch (e) {
    const f = findFailure(e);
    if (wantJson) console.log(JSON.stringify(f.body)); else console.error(f.message);
    return f.status;
  }
}
