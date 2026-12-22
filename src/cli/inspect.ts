import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadHouse, HouseError, type Loaded } from '../core/index.ts';
import { editorTargets } from '../core/references.ts';
import type { Rect } from '../core/spec.ts';
import { loadSnapshot, saveSnapshot, type Snapshot, type RowSig } from './revision-store.ts';

const fields = ['id','kind','floor','type','name','at','size','z','rot','bounds','approx','ref','material','offset','width'];
const kinds = ['furniture','devices','lamps','outdoor','room','wall','opening','stair'];
const flags = ['floor','kind','id','fields','bounds','limit','cursor','since'];
export const inspectHelp = `home-studio inspect <house.yaml> [--floor ID] [--kind KIND] [--id ID]
  [--fields LIST] [--bounds xmin,ymin,xmax,ymax] [--limit 1..100] [--cursor TOKEN]
  home-studio inspect <house.yaml> --since REV [--limit 1..100]
Summary by default (an empty seed file gives its revision and no floors). Any filter requests rows. Coordinates are metres, rot is degrees.
Kinds: ${kinds.join(', ')}
Fields: ${fields.join(', ')}
Repeat the same filters with --cursor. Bounds use XY intersections. Approximate
items use declared dimensions or anchors. Opening bounds use the host wall.
--since REV returns a bounded delta from a revision this machine has seen (inspect, edit): added, changed
and removed references (changed and added carry current refs; each list holds at most --limit, default 20),
affected rooms and new warnings. For an expired, unknown or foreign revision (or one not seen for this file)
it returns {mode:"full",reason,...} with the normal summary: refresh from it. Undo is a delta back to the earlier state.
Past summaries are kept in $HOME_STUDIO_CACHE or <tmp>/home-studio-revisions (24 newest, outside the repo).
Use --fields ref for edit targets. Derived IDs depend on the source revision.
Examples:
  home-studio inspect house.yaml --floor main --kind furniture --fields id,type,at,z
  home-studio inspect house.yaml --id cabinet --fields ref,bounds,approx
JSON v1: {version,revision,units,result,next?} or {version,error:{code,message}}.
Exit codes: 0 success, 1 read failure, 2 invalid input, 3 stale or mismatched cursor.`;

class QueryError extends Error {
  constructor(message: string, readonly status = 2) { super(message); }
}
function digest(data: string | Buffer) {
  return createHash('sha256').update(data).digest('base64url');
}

function parse(args: string[]) {
  const pos: string[] = [];
  const opts: Record<string, string> = Object.create(null);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('-')) { pos.push(arg); continue; }
    const key = arg.slice(2);
    if (!arg.startsWith('--') || !flags.includes(key) || key in opts) throw new QueryError('unknown or duplicate flag ' + arg);
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new QueryError('missing value for ' + arg);
    opts[key] = value;
  }
  if (pos.length !== 1) throw new QueryError('expected one house file. See inspect --help');
  if (opts.since && Object.keys(opts).some(k => k !== 'since' && k !== 'limit')) throw new QueryError('--since only combines with --limit');
  if (opts.kind && !kinds.includes(opts.kind)) throw new QueryError('unknown kind ' + opts.kind);
  const select = opts.fields?.split(',') ?? ['id','kind','floor','type','at','bounds','approx'];
  if (select.some(k => !fields.includes(k))) throw new QueryError('unknown field. See inspect --help');
  const limit = Number(opts.limit ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new QueryError('limit must be 1..100');
  const bounds = opts.bounds?.split(',').map(x => x.trim() ? Number(x) : NaN);
  if (bounds && (bounds.length !== 4 || !bounds.every(Number.isFinite) || bounds[0] > bounds[2] || bounds[1] > bounds[3])) {
    throw new QueryError('expected ordered bounds xmin,ymin,xmax,ymax');
  }
  return { file: pos[0], opts, select, limit, bounds };
}

function union(rs: Rect[]): Rect | undefined {
  return rs.reduce<Rect | undefined>((a,b) => a ? [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])] : b, undefined);
}
function itemBox(item: any): Rect | undefined {
  if (item.rect) return item.rect;
  if (!item.at) return union((item.points ?? []).map(([x,y]: number[]) => [x,y,x,y]));
  const [x,y] = item.at;
  const [w,d] = item.size ?? [];
  const radians = (item.rot ?? 0) * Math.PI / 180;
  const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians));
  const dx = item.r ?? (w && d ? (w*c+d*s)/2 : 0);
  const dy = item.r ?? (w && d ? (w*s+d*c)/2 : 0);
  return [x-dx,y-dy,x+dx,y+dy].map(n => Math.round(n * 1e6) / 1e6) as Rect;
}

// Read only approved properties. The normalized opening list is sorted, so
// opening identity and offsets must come from the original YAML index.
function* rows({ house, document }: Loaded, revision: string) {
  const raw = document.raw();
  for (const { ref, path } of editorTargets(document, revision)) {
    const f = path[0] === 'floors' ? house.floors[Number(path[1])] : undefined;
    const floor = f?.id ?? 'site';
    const value = path.reduce<any>((v,k) => v[k], raw);
    if (ref.kind === 'item') {
      yield { ref, floor, id: ref.id, kind: String(path.at(-2)), type: value.type ?? (path.at(-2) === 'lamps' ? 'lamp' : 'box'),
        name: value.name, at: value.at, size: value.size, z: value.z, rot: value.rot,
        material: value.material, bounds: itemBox(value), approx: !value.rect };
    } else if (ref.kind === 'room') {
      const room = f!.rooms[Number(path.at(-1))];
      yield { ref, floor, kind: ref.kind, id: ref.key, name: room.name, bounds: union(room.rects), material: room.floor };
    } else if (ref.kind === 'wall') {
      const wall = f!.walls[ref.index];
      yield { ref, floor, kind: ref.kind, id: wall.src, bounds: wall.rect, material: wall.material };
    } else {
      const wall = f!.walls[ref.wall];
      yield { ref, floor, kind: ref.kind, id: wall.src + '.openings[' + ref.index + ']', type: value.type,
        offset: value.offset, width: value.width, bounds: wall.rect, approx: true };
    }
  }
  // stairs (#120): "<floor>.stairs[k]", for stair.set and stair.delete
  for (const f of house.floors) for (const st of f.stairs) {
    yield { ref: { kind: 'stair' as const, src: st.src }, floor: f.id, kind: 'stair', id: st.src, type: st.shape ?? 'straight', z: st.z, bounds: st.rect, material: st.material };
  }
}

const rowHash = (row: object) => createHash('sha256').update(JSON.stringify(row, (k, v) => k === 'ref' ? undefined : v)).digest('base64url').slice(0, 10);

/** Compact summary of one revision: a content hash and bounds per row, room bounds and warnings. */
export function snapshotOf(loaded: Loaded, revision: string, file: string): Snapshot {
  const rowsOut: Record<string, RowSig> = {}, rooms: Snapshot['rooms'] = {};
  for (const row of rows(loaded, revision)) {
    const key = row.kind + '|' + row.floor + '|' + row.id;
    rowsOut[key] = { h: rowHash(row), b: row.bounds ?? null, f: row.floor };
    if (row.kind === 'room') rooms[key] = row.bounds ?? null;
  }
  return { revision, file, rows: rowsOut, rooms, warnings: loaded.warnings.slice(0, 50).map(w => String(w).slice(0, 200)) };
}
/** Remember a revision's summary for --since. Best effort: never fails the caller. */
export function recordRevision(file: string, text: string, revision: string) {
  try { saveSnapshot(snapshotOf(loadHouse(text, { dir: dirname(file) }), revision, file)); } catch { /* not a loadable house */ }
}
const touches = (a?: number[] | null, b?: number[] | null) => !!a && !!b && a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];

function delta(base: Snapshot, now: Snapshot, loaded: Loaded, revision: string, limit: number) {
  const cur = new Map<string, any>();
  for (const row of rows(loaded, revision)) cur.set(row.kind + '|' + row.floor + '|' + row.id, row);
  const added: any[] = [], changed: any[] = [], removed: any[] = [];
  const touched: { floor: string; b?: number[] | null }[] = [];
  const brief = (row: any, extra: object = {}) => ({ ref: row.ref, id: row.id, kind: row.kind, floor: row.floor, bounds: row.bounds ?? null, ...extra });
  for (const [key, sig] of Object.entries(now.rows)) {
    const old = base.rows[key];
    if (!old) { added.push(brief(cur.get(key))); if (!key.startsWith('room|')) touched.push({ floor: sig.f, b: sig.b }); }
    else if (old.h !== sig.h) { changed.push(brief(cur.get(key), { was: old.b ?? null })); if (!key.startsWith('room|')) touched.push({ floor: sig.f, b: sig.b }, { floor: sig.f, b: old.b }); }
  }
  for (const [key, old] of Object.entries(base.rows)) {
    if (now.rows[key]) continue;
    const [kind, floor, ...id] = key.split('|');
    removed.push({ id: id.join('|'), kind, floor, was: old.b ?? null });
    if (kind !== 'room') touched.push({ floor, b: old.b });
  }
  const affected = [...new Set([...Object.keys(base.rooms), ...Object.keys(now.rooms)])].filter(k => {
    const floor = k.split('|')[1], same = base.rows[k]?.h === now.rows[k]?.h;
    return !same || touched.some(t => t.floor === floor && [now.rooms[k], base.rooms[k]].some(r => touches(r, t.b)));
  }).map(k => k.split('|').slice(2).join('|'));
  const newWarnings = now.warnings.filter(w => !base.warnings.includes(w));
  const cap = <T,>(a: T[]) => a.slice(0, limit);
  return { mode: 'delta', base: base.revision, counts: { added: added.length, changed: changed.length, removed: removed.length },
    added: cap(added), changed: cap(changed), removed: cap(removed), rooms: [...new Set(affected)].slice(0, limit),
    warnings: { total: loaded.warnings.length, new: cap(newWarnings) },
    truncated: [added, changed, removed].some(a => a.length > limit) || affected.length > limit };
}

export async function inspect(args: string[]) {
  const { file, opts, select, limit, bounds } = parse(args);
  const bytes = await readFile(file);
  const revision = digest(bytes);
  const envelope = { version: 1, revision, units: 'm' };
  // a seed (empty, or without house and floors) has a revision to give edit --expect, and no floors yet (#128)
  const seed = (() => { try { const r = parseYaml(bytes.toString('utf8')); return r === null || r === undefined || (typeof r === 'object' && !Array.isArray(r) && r.house === undefined && r.floors === undefined); } catch { return false; } })();
  if (seed) return { ...envelope, result: { floors: [], outdoor: 0, warnings: 0, empty: true } };
  const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file) });
  const { house } = loaded;
  // every inspect remembers this revision's summary, so a later --since can name it
  const now = snapshotOf(loaded, revision, file);
  const lookup = opts.since ? (opts.since === revision ? { found: now } : loadSnapshot(file, opts.since)) : undefined;
  saveSnapshot(now);
  if (lookup && 'found' in lookup) return { ...envelope, since: opts.since, result: delta(lookup.found, now, loaded, revision, limit) };
  if (!Object.keys(opts).length || lookup) {
    const terrain = house.site.terrain;
    const site = terrain ? { site: { grade: house.site.grade, plot: house.site.plot, terrain: {
      corners: terrain.corners, step: terrain.step, tension: terrain.tension,
      points: terrain.points.length, contours: terrain.lines.filter(line => !line.flat).length,
      pads: terrain.lines.filter(line => line.flat).length,
    } } } : {};
    const full = (r: object) => lookup && 'missing' in lookup ? { mode: 'full', reason: lookup.missing, base: opts.since, ...r } : r;
    return { ...envelope, result: full({ floors: house.floors.map(f => ({
      id: f.id, z: f.z, bounds: union([...f.walls.map(w => w.rect), ...f.rooms.flatMap(r => r.rects)]) ?? null,
      walls: f.walls.length, rooms: f.rooms.length, furniture: f.furniture.length, devices: f.devices.length, lamps: f.lamps.length,
    })), outdoor: house.site.outdoor.length, ...site, warnings: loaded.warnings.length }) };
  }
  const signature = digest(JSON.stringify([revision,opts.floor,opts.kind,opts.id,bounds,select])).slice(0,20);
  const start = opts.cursor ? Number(opts.cursor.split('.')[1]) : 0;
  if (opts.cursor && (!Number.isSafeInteger(start) || start < 0 || opts.cursor !== signature + '.' + start)) {
    throw new QueryError('cursor expired or query changed. Restart without --cursor', 3);
  }
  const result = [];
  let seen = 0;
  for (const row of rows(loaded, revision)) {
    if (opts.floor && row.floor !== opts.floor || opts.kind && row.kind !== opts.kind || opts.id && row.id !== opts.id) continue;
    const b = row.bounds;
    if (bounds && (!b || b[2] < bounds[0] || b[3] < bounds[1] || b[0] > bounds[2] || b[1] > bounds[3])) continue;
    if (seen++ < start) continue;
    if (result.length === limit) return { ...envelope, result, next: signature + '.' + (start + limit) };
    result.push(Object.fromEntries(select.map(key => [key, row[key as keyof typeof row]])));
  }
  return { ...envelope, result };
}

export async function runInspect(args: string[]) {
  if (args.length === 1 && args[0] === '--help') return console.log(inspectHelp);
  try {
    console.log(JSON.stringify(await inspect(args)));
  } catch (e) {
    const status = e instanceof QueryError ? e.status : e instanceof HouseError ? 2 : 1;
    const code = status === 3 ? 'stale_cursor' : status === 2 ? 'invalid_input' : 'read_failed';
    console.log(JSON.stringify({version: 1, error: { code, message: String(e instanceof Error ? e.message : e).slice(0,320) }}));
    process.exitCode = status;
  }
}
