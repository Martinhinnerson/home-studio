import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { loadHouse, HouseError, type Loaded } from '../core/index.ts';
import { editorTargets } from '../core/references.ts';
import { stableIdAt } from '../core/stable-ids.ts';
import { certaintyField, compactDims, markedElements, type MarkedElement } from '../core/certainty.ts';
import type { Rect, Wall } from '../core/spec.ts';
import { openingSpan, wallFrame } from '../geom/openings.ts';
import { arcPolyline } from '../geom/arc.ts';
import { chimneyRect } from '../core/chimneys.ts';
import { didYouMean } from '../core/unrecognized.ts';
import { CliFailure } from './failure.ts';
import { loadSnapshot, saveSnapshot, type Lookup, type Snapshot, type RowSig } from './revision-store.ts';

/** Which plant a garden thing is (#1014); a bed's list is `plants`. */
const PLANT_FIELDS = ['plant','cultivar','planted','plants'];
const fields = ['id','kind','floor','type','name','at','size','z','rot','bounds','approx','ref','material','offset','width','src','certainty','dims','covering','window_well','outer','ceiling',...PLANT_FIELDS];
const kinds = ['furniture','devices','lamps','outdoor','room','wall','opening','stair','chimney','feature','planting'];
const flags = ['floor','kind','id','fields','bounds','limit','cursor','since'];
export const inspectHelp = `home-studio inspect <house.yaml> [--floor ID] [--kind KIND] [--id ID]
  [--fields LIST] [--bounds xmin,ymin,xmax,ymax] [--limit 1..100] [--cursor TOKEN]
  home-studio inspect <house.yaml> --since REV [--limit 1..100]
Summary by default (an empty seed file gives its revision and no floors). Any filter requests rows. Coordinates are metres, rot is degrees.
Kinds: ${kinds.join(', ')} (comma list; plurals ok)
Fields: ${fields.join(', ')}
feature (site.features: paths, hedges, beds ...) and planting (site.plantings) rows come only when asked for by --kind or --id,
and --since does not follow them. plant, cultivar, planted: which plant a garden thing is; plants: what a bed holds.
A wall or opening with a durable id (D5: edits give one to what they change) is listed by it; src is
its position ("main.walls[3]"), and --id takes either. Repeat the same filters with --cursor. Bounds use XY intersections. Approximate
items use declared dimensions or anchors. Opening bounds are the opening's own stretch of its wall. outer is true on outer walls.
certainty (shown by default when there is any): {quantity: confirmed|guessed} for the marked quantities (#362);
confirmed is the truth a person measured: never change it without the owner's say-so (edit --unlock). dims: the
main sizes in short, marked: "len 4.2✓ h 2.5~ t 0.3" (✓ confirmed, ~ guessed, nothing: unmarked).
--since REV returns a bounded delta from a revision this machine has seen (inspect, edit): added, changed,
removed and renamed references (renamed: the same content under a new reference, a renumbered position
or a newly given id; changed and added carry current refs; each list holds at most --limit, default 20),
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

/** `--kind` takes a comma list; a singular or plural is understood (walls, device). Returns the canonical comma list. */
export function normalizeKinds(text: string): string {
  const out: string[] = [];
  for (const raw of text.split(',').map(k => k.trim().toLowerCase()).filter(Boolean)) {
    const k = kinds.find(x => x === raw || x === raw + 's' || x + 's' === raw || (raw.endsWith('es') && x === raw.slice(0, -2)));
    if (!k) throw new QueryError(`unknown kind ${raw}${didYouMean(raw, kinds) || '; kinds: ' + kinds.join(', ')}`);
    if (!out.includes(k)) out.push(k);
  }
  if (!out.length) throw new QueryError('--kind needs a kind. Kinds: ' + kinds.join(', '));
  return out.join(',');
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
  if (opts.kind) opts.kind = normalizeKinds(opts.kind);
  const select = opts.fields?.split(',') ?? ['id','kind','floor','type','name','at','bounds','approx','certainty','covering','window_well',...PLANT_FIELDS];
  const odd = select.find(k => !fields.includes(k));
  if (odd !== undefined) throw new QueryError(`unknown field '${odd.slice(0, 32)}'${didYouMean(odd, fields)}; fields: ${fields.join(', ')}`);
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

/** An opening's own stretch of its wall, through the wall's thickness; the wall's bounds when it cannot be told. */
function openingBox(wall: Wall, offset: unknown): number[] {
  const frame = wallFrame(wall);
  let span;
  for (const op of wall.ops) { const s = openingSpan(frame, op); if (Math.abs(s.from - Number(offset)) < 1e-3) span = { op, ...s }; }
  if (!span) return wall.rect;
  let corners: number[][];
  const t = (wall.thickness ?? 0) / 2;
  if (wall.arc) corners = [-t, t].flatMap((v) => arcPolyline(wall.arc!, span.from, span.to, v, 0.002));
  else if (wall.angle !== undefined && wall.origin) {
    const [ox, oy] = wall.origin, a = wall.angle * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
    corners = [span.from, span.to].flatMap((u) => [-t, t].map((v) => [ox + ux * u - uy * v, oy + uy * u + ux * v]));
  } else {
    const [x0, y0, x1, y1] = wall.rect, { a, b } = span.op;
    corners = wall.horiz ? [[a, y0], [b, y1]] : [[x0, a], [x1, b]];
  }
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((n) => Math.round(n * 1e4) / 1e4 + 0);
}

// Read only approved properties. The normalized opening list is sorted, so
// opening identity and offsets must come from the original YAML index.
function* rows({ house, document }: Loaded, revision: string) {
  const raw = document.raw();
  const marked = new Map<string, MarkedElement>();
  try { for (const el of markedElements(raw)) marked.set(el.path.join('/'), el); } catch { /* bad marks: normalize reports them */ }
  const mark = (path: (string | number)[]) => {
    const el = marked.get(path.join('/'));
    if (!el) return {};
    let dims: string | undefined;
    try { dims = compactDims(raw, house, el) || undefined; } catch { dims = undefined; }
    return { certainty: certaintyField(el), dims };
  };
  for (const { ref, path } of editorTargets(document, revision)) {
    const f = path[0] === 'floors' ? house.floors[Number(path[1])] : undefined;
    const floor = f?.id ?? 'site';
    const value = path.reduce<any>((v,k) => v[k], raw);
    if (ref.kind === 'item') {
      yield { ref, floor, id: ref.id, kind: String(path.at(-2)), type: value.type ?? (path.at(-2) === 'lamps' ? 'lamp' : 'box'),
        name: value.name, at: value.at, size: value.size, z: value.z, rot: value.rot,
        material: value.material, bounds: itemBox(value), approx: !value.rect, ...(floor === 'site' ? plantOf(value) : {}), ...mark(path) };
    } else if (ref.kind === 'room') {
      const room = f!.rooms[Number(path.at(-1))];
      yield { ref, floor, kind: ref.kind, id: ref.key, name: room.name, bounds: union(room.rects), material: room.floor, ...(room.ceiling ? { ceiling: room.ceiling } : {}), ...mark(path) };
    } else if (ref.kind === 'wall') {
      const wall = f!.walls[ref.index];
      yield { ref, floor, kind: ref.kind, id: ref.id ?? wall.src, src: wall.src, bounds: wall.rect, material: wall.material, ...(value.outer ? { outer: true } : {}), ...mark(path) };
    } else {
      // durable first (D5): the opening's own id, else its index on a wall with an id, else its position
      const wall = f!.walls[ref.wall], src = wall.src + '.openings[' + ref.index + ']';
      const wid = stableIdAt(raw, path.slice(0, -2));
      yield { ref, floor, kind: ref.kind, id: ref.id ?? (wid ? `${wid}.openings[${ref.index}]` : src), src, type: value.type,
        offset: value.offset, width: value.width, ...(value.covering ? { covering: value.covering } : {}), ...(value.window_well ? { window_well: value.window_well } : {}), bounds: openingBox(wall, value.offset), ...mark(path) };
    }
  }
  // stairs (#120): "<floor>.stairs[k]", for stair.set and stair.delete
  for (const f of house.floors) for (const st of f.stairs) {
    yield { ref: { kind: 'stair' as const, src: st.src }, floor: f.id, kind: 'stair', id: st.src, type: st.shape ?? 'straight', z: st.z, bounds: st.rect, material: st.material };
  }
  // chimneys through the floors (#859): one row each, on the floor it starts on; type says what it goes through
  for (const f of house.floors) for (const c of f.chimneys ?? []) {
    const fires = c.openings.map((o, i) => `opening ${i}: ${o.floor} ${o.side} ${o.size[0]}x${o.size[1]}x${o.depth}`);
    yield { ref: { kind: 'chimney' as const, src: c.src }, floor: f.id, kind: 'chimney', id: c.src, type: [...c.floors, ...(c.through ? ['roof'] : [])].join(' > '), ...(c.name ? { name: c.name } : {}),
      at: c.at, size: c.size, bounds: chimneyRect(c), material: c.material, ...(fires.length ? { dims: fires.join(', ') } : {}) };
  }
}

const plantOf = (v: any) => Object.fromEntries(PLANT_FIELDS.filter((k) => v[k] !== undefined && v[k] !== null).map((k) => [k, v[k]]));

/** The drawn garden and the plantings (#1014), for --kind feature|planting or --id. */
function* gardenRows({ house, document }: Loaded) {
  const site = document.raw()?.site ?? {};
  for (const [i, f] of (house.site.features ?? []).entries()) {
    yield { ref: { kind: 'feature' as const, id: f.uid }, floor: 'site', kind: 'feature', id: f.uid, src: f.src, type: f.type, name: f.name, z: f.z, material: f.material,
      bounds: union(f.points.map(([x, y]) => [x, y, x, y])), ...plantOf(site.features[i]) };
  }
  for (const [i, p] of (house.site.plantings ?? []).entries()) {
    const w = (p.stroke?.width ?? 0) / 2;
    yield { ref: { kind: 'planting' as const, id: p.id }, floor: 'site', kind: 'planting', id: p.id, src: p.src, type: p.mix.map((m) => m.species).join(', '), ...(p.name ? { name: p.name } : {}),
      bounds: union((p.area ?? p.stroke!.points).map(([x, y]) => [x - w, y - w, x + w, y + w])), ...plantOf(site.plantings[i]) };
  }
}

// the content only: a row's reference is its key, so a renumbered or newly named row hashes the same
const rowHash = (row: object) => createHash('sha256').update(JSON.stringify(row, (k, v) => k === 'ref' || k === 'id' || k === 'src' ? undefined : v)).digest('base64url').slice(0, 10);
export const SNAPSHOT_FORMAT = 5;   // 2: content-only row hashes and durable keys (D5); 3: an opening's bounds are its own; 4: outer walls say so; 5: which plant a garden thing is

/** Compact summary of one revision: a content hash and bounds per row, room bounds and warnings. */
export function snapshotOf(loaded: Loaded, revision: string, file: string): Snapshot {
  const rowsOut: Record<string, RowSig> = {}, rooms: Snapshot['rooms'] = {};
  for (const row of rows(loaded, revision)) {
    const key = row.kind + '|' + row.floor + '|' + row.id;
    rowsOut[key] = { h: rowHash(row), b: row.bounds ?? null, f: row.floor };
    if (row.kind === 'room') rooms[key] = row.bounds ?? null;
  }
  return { v: SNAPSHOT_FORMAT, revision, file, rows: rowsOut, rooms, warnings: loaded.warnings.slice(0, 50).map(w => String(w).slice(0, 200)) };
}
/** Remember a revision's summary for --since. Best effort: never fails the caller. */
export function recordRevision(file: string, text: string, revision: string) {
  try { saveSnapshot(snapshotOf(loadHouse(text, { dir: dirname(file) }), revision, file)); } catch { /* not a loadable house */ }
}
const touches = (a?: number[] | null, b?: number[] | null) => !!a && !!b && a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];

function delta(base: Snapshot, now: Snapshot, loaded: Loaded, revision: string, limit: number) {
  const cur = new Map<string, any>();
  for (const row of rows(loaded, revision)) cur.set(row.kind + '|' + row.floor + '|' + row.id, row);
  const added: any[] = [], changed: any[] = [], removed: any[] = [], renamed: any[] = [];
  const touched: { floor: string; b?: number[] | null }[] = [];
  const brief = (row: any, extra: object = {}) => ({ ref: row.ref, id: row.id, kind: row.kind, floor: row.floor, bounds: row.bounds ?? null, ...extra });
  // A wall or opening whose reference changed but whose content did not (a renumbered position after a
  // delete or reorder, or a newly given id) is renamed, not removed and added: pair them by kind, floor
  // and content, in file order (D5).
  const kindOf = (k: string) => k.split('|')[0];
  const loose = (rows: Record<string, RowSig>, other: Record<string, RowSig>) => Object.entries(rows).filter(([k, sig]) => (kindOf(k) === 'wall' || kindOf(k) === 'opening') && other[k]?.h !== sig.h);
  const pairs = new Map<string, string>(), taken = new Set<string>();
  const fresh = loose(now.rows, base.rows);
  for (const [bk, bs] of loose(base.rows, now.rows)) {
    const hit = fresh.find(([nk, ns]) => !taken.has(nk) && kindOf(nk) === kindOf(bk) && ns.f === bs.f && ns.h === bs.h);
    if (hit) { taken.add(hit[0]); pairs.set(bk, hit[0]); }
  }
  const was = new Set(pairs.keys());
  for (const [bk, nk] of pairs) renamed.push(brief(cur.get(nk), { from: bk.split('|').slice(2).join('|') }));
  for (const [key, sig] of Object.entries(now.rows)) {
    if (taken.has(key)) continue;
    const old = was.has(key) ? undefined : base.rows[key];
    if (!old) { added.push(brief(cur.get(key))); if (!key.startsWith('room|')) touched.push({ floor: sig.f, b: sig.b }); }
    else if (old.h !== sig.h) { changed.push(brief(cur.get(key), { was: old.b ?? null })); if (!key.startsWith('room|')) touched.push({ floor: sig.f, b: sig.b }, { floor: sig.f, b: old.b }); }
  }
  for (const [key, old] of Object.entries(base.rows)) {
    if (was.has(key) || (now.rows[key] && !taken.has(key))) continue;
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
  return { mode: 'delta', base: base.revision, counts: { added: added.length, changed: changed.length, removed: removed.length, renamed: renamed.length },
    added: cap(added), changed: cap(changed), removed: cap(removed), renamed: cap(renamed), rooms: [...new Set(affected)].slice(0, limit),
    warnings: { total: loaded.warnings.length, new: cap(newWarnings) },
    truncated: [added, changed, removed, renamed].some(a => a.length > limit) || affected.length > limit };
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
  let lookup: Lookup | undefined = opts.since ? (opts.since === revision ? { found: now } : loadSnapshot(file, opts.since)) : undefined;
  if (lookup && 'found' in lookup && lookup.found.v !== SNAPSHOT_FORMAT) lookup = { missing: 'expired' };   // kept by an older format
  saveSnapshot(now);
  if (lookup && 'found' in lookup) return { ...envelope, since: opts.since, result: delta(lookup.found, now, loaded, revision, limit) };
  if (!Object.keys(opts).length || lookup) {
    const terrain = house.site.terrain;
    // the growing conditions (#1015): the plot's, and the beds that say otherwise
    const climate = house.site.climate ? { climate: house.site.climate } : {};
    const own = (house.site.features ?? []).filter((f) => f.soil || f.moisture).map((f) => ({ id: f.uid, ...(f.soil ? { soil: f.soil } : {}), ...(f.moisture ? { moisture: f.moisture } : {}) }));
    const grows = { ...climate, ...(own.length ? { beds: own } : {}) };
    const site = terrain ? { site: { ...grows, grade: house.site.grade, plot: house.site.plot, terrain: {
      corners: terrain.corners, step: terrain.step, tension: terrain.tension,
      points: terrain.points.length, contours: terrain.lines.filter(line => !line.flat).length,
      pads: terrain.lines.filter(line => line.flat).length,
    } } } : Object.keys(grows).length ? { site: grows } : {};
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
  const garden = opts.id || opts.kind?.split(',').some(k => k === 'feature' || k === 'planting');
  const all: Iterable<any> = garden ? (function* () { yield* rows(loaded, revision); yield* gardenRows(loaded); })() : rows(loaded, revision);
  for (const row of all) {
    if (opts.floor && row.floor !== opts.floor || opts.kind && !opts.kind.split(',').includes(row.kind) || opts.id && row.id !== opts.id && (row as { src?: string }).src !== opts.id) continue;
    const b = row.bounds;
    if (bounds && (!b || b[2] < bounds[0] || b[3] < bounds[1] || b[0] > bounds[2] || b[1] > bounds[3])) continue;
    if (seen++ < start) continue;
    if (result.length === limit) return { ...envelope, result, next: signature + '.' + (start + limit) };
    result.push(Object.fromEntries(select.map(key => [key, row[key as keyof typeof row]])));
  }
  return { ...envelope, result };
}

export function inspectFailure(e: unknown): CliFailure {
  const status = e instanceof QueryError ? e.status : e instanceof HouseError ? 2 : 1;
  const code = status === 3 ? 'stale_cursor' : status === 2 ? 'invalid_input' : 'read_failed';
  return new CliFailure(status, { code, message: String(e instanceof Error ? e.message : e).slice(0, 320) });
}

export async function runInspect(args: string[]) {
  if (args.length === 1 && args[0] === '--help') return console.log(inspectHelp);
  try {
    console.log(JSON.stringify(await inspect(args)));
  } catch (e) {
    const f = inspectFailure(e);
    console.log(JSON.stringify(f.body));
    process.exitCode = f.status;
  }
}
