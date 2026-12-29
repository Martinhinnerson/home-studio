// Focused spatial queries (A09): what is in a room, what is near a point or an item, what clears what, what is wrong.
// Compact text by default, `--json` for machines. The geometry is src/geom/clearance.ts.
import { areaRaw, showArea, showLength } from '../core/display-units.ts';
import { certaintyField, LEGEND, MARK_SIGN, markedElements, type Mark, type MarkedElement } from '../core/certainty.ts';
import { readFile } from 'node:fs/promises';
import { defaultLinksFile } from '../io/project.ts';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { loadHouse, HouseError } from '../core/index.ts';
import { CliFailure } from './failure.ts';
import { floorViolations } from '../geom/violations.ts';
import { standing } from '../geom/outdoor-level.ts';
import { graphQuery, GRAPH_SUBS } from './graph-query.ts';
import { automationQuery } from './automation-query.ts';
import { spatialQuery, spatialHelp, SPATIAL_SUBS, SPATIAL_FLAGS } from './spatial-query.ts';
import { definitionUses } from '../core/ops/component.ts';
import type { Floor, House, Item, P2, Site, Terrain } from '../core/spec.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { pointAt, wallFrame } from '../geom/openings.ts';
import {
  bodyClearance, floorScene, gap, outdoorScene, polySegDistance, rotatedRect, wallDistances,
  type Body, type FloorScene, type PairResult,
} from '../geom/clearance.ts';
import { statesOf } from '../core/part-states.ts';

export const queryHelp = `home-studio query <house.yaml> <command> [args] [--json]
  contents <room key|floor/key>   items, devices, lamps and openings in a room
  near <id|uid|x,y> [--floor ID] [--radius m] [--limit n]
                                  nearest walls and items (default radius 2 m, 5 of each)
  clearance <id|uid> [--radius m] wall distances, overlaps, neighbours and doors for one item
  uses <component or style id>    what uses one of the house's components or door/window styles (or a built-in style):
                                  each thing or opening, the ref the ops take, the keys it overrides, and the definitions like it
  violations [--floor ID] [--limit n] [--fail]
                                  overlaps, blocked doors, items outside rooms, items in walls, wall diagnostics
                                  --fail: exit 1 when any of those is found (stacked, touching and info do not count)
  ground <x,y> [x,y ...]          the solved ground at points: z (world), above_grade (z - site.grade), outside, control
                                  Outside the plot: z is the ground at the nearest plot edge. Flat plot: z = grade.
  graph summary|room <floor/key>|windows|entity <id>|thing <id>|duplicates|problems [--snapshot ha.json]... [--links links.json] [--now ISO]
                                  the house joined to Home Assistant: rooms, things, entities, devices, integrations, areas; edges are
                                  model, ha, confirmed or inferred, with source, freshness and ambiguity. Reads snapshot files (fixtures
                                  or K1 exports), never a live HA. --snapshot repeats for several instances.
  graph find windows|batteries|links|entities [--entity E] [--floor ID] [--room R] [--answer present|absent|unknown] [--fresh fresh|stale]
        [--rel TYPE] [--fields a,b] [--limit n] [--cursor C] [--snapshot ha.json]... [--links f.json] [--now ISO]
                                  bounded answers with evidence: window contacts, battery devices, relationships. absent is only
                                  said of fresh, complete snapshots; otherwise unknown. JSON with --json.
  --hide-ha (graph find): Home Assistant's ids and names as numbers, for an answer somebody else reads
  automations --snapshot ha.json [--configs f.json] [--traces f.json] [--room R] [--entity E]
                                  per room: sensors -> the automations they trigger -> what those affect. Every link says where it comes
                                  from: trace (recorded execution), config (declared in a supplied config) or inferred (names/areas only,
                                  never recorded execution). Reads files only; never contacts or writes HA.
${spatialHelp}
Metres and degrees. --floor site is the garden. A key or id that matches on several floors, and an item on
the boundary of two rooms, return every match. A trailing ~ or "approx" lists what was only nominal
(size-nominal, depth-assumed, height-nominal, model-bounds, ...).
Contact (within 5 mm) is not a collision; a thing standing on or in another is "stacked".
JSON: {version,revision,units,result} or {version,error:{code,message}}.
Exit codes: 0 ok, 1 read failure (or violations found with violations --fail), 2 invalid input, 4 nothing matches.
Before a building.add or a pad, read the ground under its footprint: query house.yaml ground 3,4 10,-2 --json`;

class QueryError extends Error {
  constructor(message: string, readonly status = 2) { super(message); }
}

const flags = ['floor', 'radius', 'limit', 'json', 'fail', 'snapshot', 'links', 'now', 'configs', 'traces', 'room', 'entity', 'rel', 'answer', 'fresh', 'cursor', 'hide-ha', ...SPATIAL_FLAGS];
const COMMANDS = ['contents', 'near', 'clearance', 'violations', 'ground', 'graph', 'automations', 'uses', ...SPATIAL_SUBS];
/** A ground point lies on a spot height within this distance (m). */
const SPOT_TOLERANCE = 0.05;
const r3 = (v: number) => Math.round(v * 1e3) / 1e3;
const f2 = (v: number) => String(+v.toFixed(2));
const fm = (v: number) => showLength(v, () => `${f2(v)} m`), fa = (v: number) => showArea(v, () => `${f2(v)} m²`);
const pt = (p: number[]) => f2(p[0]) + ',' + f2(p[1]);

function parse(args: string[]) {
  const pos: string[] = [], opts: Record<string, string> = Object.create(null), snapshots: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) { pos.push(arg); continue; }
    const key = arg.slice(2);
    if (!flags.includes(key) || (key in opts && key !== 'snapshot')) throw new QueryError('unknown or duplicate flag ' + arg);
    if (key === 'json' || key === 'fail' || key === 'hide-ha') { opts[key] = '1'; continue; }
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) throw new QueryError('missing value for ' + arg);
    if (key === 'snapshot') { snapshots.push(value); continue; }
    opts[key] = value;
  }
  const [file, command, target, ...extra] = pos;
  if (!file) throw new QueryError('expected a house file. See query --help');
  if (!command || !COMMANDS.includes(command)) throw new QueryError('expected one of: ' + COMMANDS.join(', '));
  if (command === 'automations') {
    if (target || extra.length) throw new QueryError('automations takes no target; use --room or --entity');
    if (snapshots.length !== 1) throw new QueryError('automations needs exactly one --snapshot ha.json');
    return { file, command, target: undefined, points: [] as P2[], floor: undefined, radius: undefined, limit: 0, json: 'json' in opts, fail: false,
      automations: { snapshot: snapshots[0], configs: opts.configs, traces: opts.traces, room: opts.room, entity: opts.entity, now: opts.now } };
  }
  const finds = ['entity', 'hide-ha', 'floor', 'room', 'rel', 'answer', 'fresh', 'fields', 'limit', 'cursor'];
  const asking = command === 'graph' && target === 'find';
  if (!asking && ['rel', 'answer', 'fresh', 'cursor', 'hide-ha'].some((k) => k in opts)) throw new QueryError('--rel, --answer, --fresh, --cursor and --hide-ha are for graph find only');
  if (opts.configs || opts.traces || ((opts.room || opts.entity) && !asking)) throw new QueryError('--configs, --traces, --room and --entity are for automations only');
  if (command === 'graph') {
    if (!target || !GRAPH_SUBS.includes(target)) throw new QueryError('graph needs one of: ' + GRAPH_SUBS.join(', '));
    if (extra.length > 1) throw new QueryError('too many arguments');
    const stray = Object.keys(opts).find((k) => !['json', 'links', 'now', ...(asking ? finds : ['floor', 'limit'])].includes(k));
    if (stray) throw new QueryError(`graph ${target} does not take --${stray}`);
    return { file, command, target, points: [] as P2[], floor: undefined, radius: undefined, limit: 0, json: 'json' in opts, fail: false,
      graph: { sub: target, arg: extra[0], snapshots, links: opts.links ?? defaultLinksFile(file), now: opts.now,
        ...('hide-ha' in opts ? { hideHa: true } : {}),
        ...(asking ? { ask: { entity: opts.entity, floor: opts.floor, room: opts.room, rel: opts.rel, answer: opts.answer, fresh: opts.fresh, fields: opts.fields, cursor: opts.cursor,
          limit: opts.limit === undefined ? undefined : Number(opts.limit) } } : {}) } };
  }
  if (SPATIAL_SUBS.includes(command)) {
    if (extra.length) throw new QueryError('too many arguments');
    if (snapshots.length || opts.links || opts.now || opts.radius !== undefined || 'fail' in opts) throw new QueryError(`${command} does not take --snapshot, --links, --now, --radius or --fail`);
    return { file, command, target, points: [] as P2[], floor: undefined, radius: undefined, limit: 0, json: 'json' in opts, fail: false,
      spatial: { sub: command, target, floor: opts.floor, opts } };
  }
  if (snapshots.length || opts.links || opts.now) throw new QueryError('--snapshot, --links and --now are for graph only');
  if (command === 'uses') {   // #222
    if (!target) throw new QueryError('uses needs a component or style id');
    if (extra.length) throw new QueryError('too many arguments');
    const stray = Object.keys(opts).find((k) => k !== 'json');
    if (stray) throw new QueryError(`uses takes only an id and --json, not --${stray}`);
    return { file, command, target, points: [] as P2[], floor: undefined, radius: undefined, limit: 0, json: 'json' in opts, fail: false };
  }
  if (command === 'ground') {
    const points = pos.slice(2);
    if (!points.length) throw new QueryError('ground needs one or more x,y points, e.g. ground 3,4 10,-2');
    const bad = points.find(pt => !POINT.test(pt));
    if (bad) throw new QueryError('not an x,y point: ' + bad);
    if (opts.floor !== undefined || opts.radius !== undefined || opts.limit !== undefined || 'fail' in opts) throw new QueryError('ground takes only points and --json');
    return { file, command, target: undefined, points: points.map(pt => pt.split(',').map(Number) as P2), floor: undefined, radius: undefined, limit: 0, json: 'json' in opts, fail: false };
  }
  if (extra.length) throw new QueryError('too many arguments');
  const needsTarget = command !== 'violations';
  if (needsTarget && !target) throw new QueryError(`${command} needs ${command === 'contents' ? 'a room key' : command === 'near' ? 'an id, uid or x,y' : 'an item id or uid'}`);
  if (!needsTarget && target) throw new QueryError('violations takes no target');
  const radius = opts.radius === undefined ? undefined : Number(opts.radius);
  if (radius !== undefined && !(radius >= 0 && Number.isFinite(radius))) throw new QueryError('radius must be a number of metres >= 0');
  const limit = Number(opts.limit ?? (command === 'violations' ? 25 : 5));
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new QueryError('limit must be 1..500');
  if (command === 'contents' && (opts.radius || opts.limit)) throw new QueryError('contents takes only --floor');
  if ('fail' in opts && command !== 'violations') throw new QueryError('--fail is for violations only');
  return { file, command, target, points: [] as P2[], floor: opts.floor, radius, limit, json: 'json' in opts, fail: 'fail' in opts };
}

// ---- the house as scenes ---------------------------------------------------------------------------------

interface Ctx {
  house: House;
  raw: any;
  nominal: (type: string) => number[] | undefined;
  scenes: Map<string, FloorScene>;
  floors: Map<string, Floor | null>;
  rooms: Map<string, { key: string; name: string; geom: RoomGeometry | null; area: number | null; bounds: number[] | null }[]>;
  items: Map<string, { item: Item; kind: 'furniture' | 'device' | 'lamp' | 'outdoor'; floor: string }[]>;
  marks: Map<string, MarkedElement>;   // by every ref (uid, id, position): how sure each measurement is (#362)
}

function context(house: House, raw: any): Ctx {
  const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;
  const ctx: Ctx = { house, raw, nominal, scenes: new Map(), floors: new Map(), rooms: new Map(), items: new Map(), marks: new Map() };
  try { for (const el of markedElements(raw)) if (el.confirmed.size || el.guessed.size) for (const r of el.refs) ctx.marks.set(r, el); } catch { /* bad marks: check reports them */ }
  for (const f of house.floors) {
    ctx.floors.set(f.id, f);
    ctx.scenes.set(f.id, floorScene(f, { nominal }));
    ctx.items.set(f.id, [...f.furniture.map(item => ({ item, kind: 'furniture' as const, floor: f.id })),
      ...f.devices.map(item => ({ item, kind: 'device' as const, floor: f.id })), ...f.lamps.map(item => ({ item, kind: 'lamp' as const, floor: f.id }))]);
    ctx.rooms.set(f.id, f.rooms.map(r => {
      let geom: RoomGeometry | null = null;
      try { geom = roomGeometry(r); } catch { /* an invalid outline: no membership */ }
      return { key: r.key, name: r.name, geom, area: geom ? r3(insideOrNull(f, r)?.area ?? geom.area) : null, bounds: geom ? geom.bounds.map(r3) : null };
    }));
  }
  ctx.floors.set('site', null);
  ctx.scenes.set('site', outdoorScene(house.site.outdoor.map(it => standing(house, it)), { nominal }));
  ctx.items.set('site', house.site.outdoor.map(item => ({ item, kind: 'outdoor' as const, floor: 'site' })));
  ctx.rooms.set('site', []);
  return ctx;
}

/** The floors to search: with no --floor, the house's floors, plus the garden when `all`. */
function floorIds(ctx: Ctx, floor?: string, all = true): string[] {
  if (!floor) return [...ctx.scenes.keys()].filter(f => f !== 'site' || all);
  if (!ctx.scenes.has(floor)) throw new QueryError(`unknown floor ${floor}. Floors: ${[...ctx.scenes.keys()].join(', ')}`);
  return [floor];
}

const idOf = (it: Item) => (it as { id?: string }).id || it.uid;
const centre = (it: Item): P2 | null =>
  Array.isArray(it.at) ? [it.at[0], it.at[1]] : Array.isArray(it.rect) ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : null;
const roomsAt = (ctx: Ctx, floor: string, p: P2) => ctx.rooms.get(floor)!.filter(r => r.geom?.contains(p));
const flagsOf = (flags: string[]) => (flags.length ? flags : undefined);

function findItems(ctx: Ctx, target: string, floor?: string) {
  const out = [];
  for (const id of floorIds(ctx, floor)) for (const e of ctx.items.get(id)!) if (idOf(e.item) === target || e.item.uid === target) out.push(e);
  return out;
}

// ---- contents ----------------------------------------------------------------------------------------------------

function contents(ctx: Ctx, target: string, floor?: string) {
  let want = target;
  if (target.includes('/')) { const [f, k] = target.split('/'); floor = floor ?? f; want = k; }
  const matches = [];
  for (const fid of floorIds(ctx, floor)) {
    const f = ctx.floors.get(fid);
    const room = ctx.rooms.get(fid)!.find(r => r.key === want);
    if (!f || !room || !room.geom) continue;
    const items = [];
    for (const e of ctx.items.get(fid)!) {
      const c = centre(e.item);
      if (!c || !room.geom.contains(c)) continue;
      const also = roomsAt(ctx, fid, c).filter(r => r.key !== room.key).map(r => r.key);
      const body = ctx.scenes.get(fid)!.bodies.find(b => b.uid === e.item.uid);
      items.push({ id: idOf(e.item), kind: e.kind, type: e.item.type, at: c.map(r3), rot: e.item.rot || undefined, size: body ? body.size.map(r3) : undefined,
        z: e.item.z || undefined, boundary: also.length ? also : undefined, approx: flagsOf(body?.flags ?? []), certainty: certaintyField(ctx.marks.get(e.item.uid)) });
    }
    const openings: any[] = [];
    f.walls.forEach((w, wi) => {
      const frame = wallFrame(w, wi);
      rawOpenings(ctx, fid, wi).forEach((o, k) => {
        const mid = pointAt(frame, o.offset + o.width / 2);
        const n: P2 = [-frame.seg.dir[1], frame.seg.dir[0]], reach = frame.seg.thickness / 2 + 0.05;
        const probes: P2[] = [mid, [mid[0] + n[0] * reach, mid[1] + n[1] * reach], [mid[0] - n[0] * reach, mid[1] - n[1] * reach]];
        if (!probes.some(p => room.geom!.contains(p))) return;
        const also = ctx.rooms.get(fid)!.filter(r => r.key !== room.key && probes.some(p => r.geom?.contains(p))).map(r => r.key);
        const src = `${w.src}.openings[${k}]`;
        openings.push({ id: src, type: o.type, offset: r3(o.offset), width: r3(o.width), also: also.length ? also : undefined, certainty: certaintyField(ctx.marks.get(src)) });
      });
    });
    // `area` is inside the walls (#712); a floor with a void or hatch in this room also says what is left (#475)
    const own = f.rooms.find(r => r.key === want), cut = own && insideOrNull(f, own);
    matches.push({ floor: fid, room: room.key, name: room.name, area: room.area, ...(cut && cut.open > 0.005 ? { open: r3(cut.open), net: r3(cut.net) } : {}), bounds: room.bounds, items, openings });
  }
  if (!matches.length) throw new QueryError(`no room ${target}. Rooms: ${[...ctx.rooms].flatMap(([f, rs]) => rs.map(r => f + '/' + r.key)).join(', ')}`, 4);
  return { matches };
}

function rawOpenings(ctx: Ctx, floor: string, wall: number): { type: string; offset: number; width: number }[] {
  const list = ctx.raw?.floors?.find((f: any) => f.id === floor)?.walls?.[wall]?.openings ?? [];
  return list.map((o: any) => ({ type: o.type ?? 'window', offset: +o.offset, width: +(o.width ?? 0) })).filter((o: any) => Number.isFinite(o.offset) && Number.isFinite(o.width));
}

// ---- near ----------------------------------------------------------------------------------------------------------

const POINT = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;

function near(ctx: Ctx, target: string, floor: string | undefined, radius: number, limit: number) {
  const matches = [];
  const subjects: { floor: string; id?: string; at: P2; body?: Body }[] = [];
  if (POINT.test(target)) {
    const at = target.split(',').map(Number) as P2;
    for (const fid of floorIds(ctx, floor)) subjects.push({ floor: fid, at });
  } else {
    for (const e of findItems(ctx, target, floor)) {
      const body = ctx.scenes.get(e.floor)!.bodies.find(b => b.uid === e.item.uid);
      const c = centre(e.item);
      if (!c) continue;
      subjects.push({ floor: e.floor, id: idOf(e.item), at: c, body });
    }
    if (!subjects.length) throw new QueryError(`no item ${target}`, 4);
  }
  for (const s of subjects) {
    const scene = ctx.scenes.get(s.floor)!;
    const shape = s.body?.shape ?? rotatedRect(s.at, 1e-4, 1e-4, 0);
    const walls = wallDistances(shape, scene.pieces, radius);
    const items = scene.bodies.filter(b => b !== s.body).map(b => ({ b, d: s.body ? gap(s.body, b) : polySegDistance(b.shape, s.at, s.at) }))
      .filter(x => x.d <= radius).sort((a, b) => a.d - b.d || (a.b.id < b.b.id ? -1 : 1));
    if (!s.id && !walls.length && !items.length && floor === undefined && scene.bodies.length + scene.pieces.length === 0) continue;
    matches.push({
      floor: s.floor, from: s.id ? { id: s.id, at: s.at.map(r3), approx: flagsOf(s.body?.flags ?? []) } : { at: s.at.map(r3) },
      rooms: roomsAt(ctx, s.floor, s.at).map(r => r.key),
      walls: walls.slice(0, limit).map(w => ({ wall: w.wall.id, face: w.side, facing: w.facing, distance: r3(w.distance) })),
      items: items.slice(0, limit).map(x => ({ id: x.b.id, kind: x.b.kind, type: x.b.type, distance: r3(x.d), approx: flagsOf(x.b.flags) })),
      more: { walls: Math.max(0, walls.length - limit), items: Math.max(0, items.length - limit) },
      radius,
    });
  }
  return { matches };
}

// ---- clearance -----------------------------------------------------------------------------------------------------

const pairJson = (p: PairResult) => ({ with: p.b, kind: p.kind, depth: r3(p.depth), area: r3(p.area), vertical: r3(p.vertical), above: p.above, assumed: p.assumed || undefined,
  approx: flagsOf(p.approx) });

function clearance(ctx: Ctx, target: string, floor: string | undefined, radius: number) {
  const matches = [];
  const found = findItems(ctx, target, floor);
  if (!found.length) throw new QueryError(`no item ${target}`, 4);
  for (const e of found) {
    const scene = ctx.scenes.get(e.floor)!;
    const body = scene.bodies.find(b => b.uid === e.item.uid);
    if (!body) { matches.push({ floor: e.floor, id: idOf(e.item), unmeasured: `${e.item.type} has no measurable body (no position, or it hangs from the ceiling)` }); continue; }
    const c = bodyClearance(scene, body, radius);
    matches.push({
      floor: e.floor, id: body.id, kind: body.kind, type: body.type, at: body.at.map(r3), rot: body.rot, size: body.size.map(r3), z: [r3(body.z0), r3(body.z1)],
      rooms: roomsAt(ctx, e.floor, body.at).map(r => r.key), approx: flagsOf(body.flags), certainty: certaintyField(ctx.marks.get(e.item.uid)),
      walls: c.walls.map(w => ({ wall: w.wall.id, face: w.side, facing: w.facing, distance: r3(w.distance) })),
      inWalls: c.inWalls.map(w => ({ wall: w.wall.id, depth: r3(w.depth) })),
      overlaps: c.pairs.filter(p => p.kind !== 'contact').map(pairJson), contacts: c.pairs.filter(p => p.kind === 'contact').map(p => p.b),
      neighbours: c.neighbours.slice(0, 5).map(n => ({ id: n.id, gap: r3(n.gap) })),
      doors: c.doors.map(d => ({ door: d.door, name: d.name, zone: d.zone, depth: r3(d.depth) })),
      radius,
    });
  }
  return { matches };
}

// ---- violations ----------------------------------------------------------------------------------------------------

function violations(ctx: Ctx, floor: string | undefined, limit: number) {
  const matches = [];
  for (const fid of floorIds(ctx, floor, false)) {
    const scene = ctx.scenes.get(fid)!;
    const { counts, overlaps, doors, outside, inWalls, walls } = floorViolations(scene, ctx.floors.get(fid), ctx.items.get(fid)!, ctx.rooms.get(fid)!, ctx.house);
    matches.push({
      floor: fid, counts,
      unmeasured: scene.unmeasured.length ? scene.unmeasured : undefined,
      overlaps: overlaps.slice(0, limit), doors: doors.slice(0, limit), outside: outside.slice(0, limit), inWalls: inWalls.slice(0, limit), walls: walls.slice(0, limit),
      truncated: [overlaps, doors, outside, inWalls, walls].some(l => l.length > limit) || undefined,
    });
  }
  return { matches };
}

/** The `violations` matches of a loaded house (staged text included), for the health report. */
export const violationsOf = (loaded: { house: House; document: { raw(): any } }, limit = 500) => inStates(loaded.house, loaded.document.raw(), undefined, limit).matches;

/** `violations` of the house in each of its states, today's and the planned one (#935), put together floor by floor: what is found in both is said once. */
function inStates(house: House, raw: any, floor: string | undefined, limit: number): ReturnType<typeof violations> {
  const [first, ...rest] = statesOf(house).map((h) => violations(context(h, raw), floor, limit));
  for (const { matches } of rest) for (const m of matches) {
    const had = first!.matches.find((x) => x.floor === m.floor);
    if (!had) { first!.matches.push(m); continue; }
    for (const k of ['overlaps', 'doors', 'outside', 'inWalls', 'walls'] as const) {
      const list = had[k] as unknown[], seen = new Set(list.map((x) => JSON.stringify(x))), more = (m[k] as unknown[]).filter((x) => !seen.has(JSON.stringify(x)));
      list.push(...more);
      had.counts[k] += more.length;
    }
    had.unmeasured = m.unmeasured || had.unmeasured ? [...new Set([...(had.unmeasured ?? []), ...(m.unmeasured ?? [])])] : undefined;
    had.truncated ||= m.truncated;
  }
  return first!;
}

// ---- ground --------------------------------------------------------------------------------------------------------

/** The name of the spot height within SPOT_TOLERANCE of (x, y), else of the flat pad whose outline holds it. */
function controlAt(t: Terrain | undefined, x: number, y: number): string | undefined {
  if (!t) return undefined;
  const spot = t.points.find(p => Math.hypot(p.at[0] - x, p.at[1] - y) <= SPOT_TOLERANCE);
  if (spot) return spot.name || spot.uid;
  const pad = t.lines.find(l => l.closed && l.flat && inRing(l.points, x, y));
  return pad ? pad.name || pad.uid : undefined;
}

/** Even-odd ray test: is (x, y) inside the closed ring? */
function inRing(ring: P2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The solved ground at each point, from the same sampler the builder uses. Outside the plot the height is the
 *  ground at the nearest point of the plot's edge; x and y are echoed back as given. */
function ground(site: Site, points: P2[]) {
  const grid = solveTerrain(site);
  const [x0, y0, x1, y1] = site.plot;
  const out = points.map(([x, y]) => {
    const outside = x < x0 || x > x1 || y < y0 || y > y1;
    const cx = Math.min(Math.max(x, x0), x1), cy = Math.min(Math.max(y, y0), y1);
    const z = grid ? groundAt(grid, cx, cy) : site.grade;
    const control = controlAt(site.terrain, x, y);
    return { x: r3(x), y: r3(y), z: r3(z), above_grade: r3(z - site.grade), outside, ...(control !== undefined ? { control } : {}) };
  });
  return { grade: r3(site.grade), points: out };
}

// ---- text --------------------------------------------------------------------------------------------------------

const tilde = (a: string[] | undefined) => (a?.length ? ' ~' + a.join(',') : '');

/** ✓ (confirmed) or ~ (guessed) after a printed quantity (#362); nothing when unmarked. */
const sg = (m: any, q: string) => { const v = m?.certainty?.[q]; if (v) marked = true; return v ? MARK_SIGN[v as Mark] : ''; };
let marked = false;
function text(command: string, r: any): string {
  marked = false;
  const body = textBody(command, r);
  return marked ? body + '\n' + LEGEND : body;
}
function textBody(command: string, r: any): string {
  if (command === 'ground') {
    const m3 = (v: number) => String(+v.toFixed(3));
    return r.points.map((p: any) => `${pt([p.x, p.y])} z ${m3(p.z)} above ${m3(p.above_grade)}${p.outside ? ' OUTSIDE' : ''}${p.control ? ' on ' + p.control : ''}`).join('\n');
  }
  const out: string[] = [];
  for (const m of r.matches) {
    if (command === 'contents') {
      out.push(`${m.floor}/${m.room} "${m.name}" ${m.area ?? '?'} m²${m.open ? ` (net ${areaRaw(m.net)}, less ${m.open} open)` : ''} [${m.bounds?.map(f2).join(',')}]`);
      for (const i of m.items) out.push(`  ${i.id} ${i.kind} ${i.type} @${pt(i.at)}${sg(i, 'position')}${i.rot ? ' rot' + i.rot + sg(i, 'rot') : ''}${i.size ? ' ' + f2(i.size[0]) + 'x' + f2(i.size[1]) + 'x' + f2(i.size[2]) + sg(i, 'size') : ''}${i.z ? ' z' + f2(i.z) : ''}${i.boundary ? ' also ' + i.boundary.join(',') : ''}${tilde(i.approx)}`);
      for (const o of m.openings) out.push(`  ${o.id} ${o.type} off ${f2(o.offset)}${sg(o, 'offset')} w ${f2(o.width)}${sg(o, 'width')}${o.also ? ' also ' + o.also.join(',') : ''}`);
      if (!m.items.length && !m.openings.length) out.push('  (empty)');
    } else if (command === 'near') {
      out.push(`${m.floor} ${m.from.id ? m.from.id + ' ' : ''}@${pt(m.from.at)}${m.rooms.length ? ' in ' + m.rooms.join(',') : ''} r=${fm(m.radius)}${tilde(m.from.approx)}`);
      for (const w of m.walls) out.push(`  wall ${w.wall} ${w.face}${w.facing ? ' ' + w.facing : ''} ${fm(w.distance)}`);
      for (const i of m.items) out.push(`  item ${i.id} ${i.type} ${fm(i.distance)}${tilde(i.approx)}`);
      if (m.more.walls || m.more.items) out.push(`  +${m.more.walls} walls, +${m.more.items} items beyond --limit`);
      if (!m.walls.length && !m.items.length) out.push('  nothing in range');
    } else if (command === 'clearance') {
      if (m.unmeasured) { out.push(`${m.floor} ${m.id}: ${m.unmeasured}`); continue; }
      out.push(`${m.floor} ${m.id} ${m.type} @${pt(m.at)}${sg(m, 'position')} rot${m.rot}${sg(m, 'rot')} ${f2(m.size[0])}x${f2(m.size[1])}x${f2(m.size[2])}${sg(m, 'size')} z${f2(m.z[0])}..${f2(m.z[1])}${m.rooms.length ? ' in ' + m.rooms.join(',') : ''}${tilde(m.approx)}`);
      for (const w of m.walls) out.push(`  wall ${w.wall} ${w.face}${w.facing ? ' ' + w.facing : ''} ${fm(w.distance)}`);
      for (const w of m.inWalls) out.push(`  IN WALL ${w.wall} ${fm(w.depth)} deep`);
      for (const o of m.overlaps) out.push(`  ${o.kind.toUpperCase()} ${o.with}${o.above ? ' (above: ' + o.above + (o.assumed ? ', assumed' : '') + ')' : ''} depth ${fm(o.depth)} area ${fa(o.area)} vert ${fm(o.vertical)}${tilde(o.approx)}`);
      if (m.contacts.length) out.push(`  touching ${m.contacts.join(',')}`);
      for (const n of m.neighbours) out.push(`  gap ${n.id} ${fm(n.gap)}`);
      for (const d of m.doors) out.push(`  BLOCKS ${d.zone} of ${d.name} (${d.door}) ${fm(d.depth)}`);
      if (!m.walls.length && !m.neighbours.length) out.push('  nothing within ' + fm(m.radius));
    } else {
      const c = m.counts;
      out.push(`${m.floor}: ${c.overlaps} overlap, ${c.doors} blocked door, ${c.outside} outside rooms, ${c.inWalls} in wall, ${c.walls} wall issue` +
        ` (${c.stacked} stacked, ${c.tucked} tucked, ${c.contacts} touching, ${c.info} info not shown)${m.truncated ? ' [truncated by --limit]' : ''}`);
      for (const o of m.overlaps) out.push(`  overlap ${o.a} x ${o.b} depth ${fm(o.depth)} area ${fa(o.area)} vert ${fm(o.vertical)}${tilde(o.approx)}`);
      for (const d of m.doors) out.push(`  door ${d.name} (${d.door}): ` + d.by.map((b: any) => `${b.id} in ${b.zone} ${fm(b.depth)}${tilde(b.approx)}`).join('; '));
      for (const o of m.outside) out.push(`  outside ${o.id} ${o.kind} @${pt(o.at)}`);
      for (const w of m.inWalls) out.push(`  in-wall ${w.id} ${w.wall} ${fm(w.depth)}${tilde(w.approx)}`);
      for (const w of m.walls) out.push(`  wall ${w.severity} ${w.code} ${w.walls.join(',')}${w.at ? ' @' + pt(w.at) : ''}: ${w.message}`);
      if (m.unmeasured) out.push(`  not measured: ${m.unmeasured.join(',')}`);
    }
  }
  return out.join('\n');
}

// ---- entry ---------------------------------------------------------------------------------------------------------

export async function query(args: string[]) {
  const p = parse(args);
  const bytes = await readFile(p.file).catch(e => { throw new QueryError(`cannot read ${p.file}: ${e.message}`, 1); });
  const revision = createHash('sha256').update(bytes).digest('base64url');
  const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(p.file), lenient: true });
  if (p.command === 'automations') {
    const g = await automationQuery(loaded.house, loaded.document.raw(), revision, (p as any).automations);
    return { json: p.json, fail: false, problems: 0, command: p.command, envelope: { version: 1, revision, units: 'm', result: g.result }, text: g.text };
  }
  if (p.command === 'graph') {
    const g = await graphQuery(loaded.house, loaded.document.raw(), revision, (p as any).graph);
    return { json: p.json, fail: false, problems: 0, command: p.command, envelope: { version: 1, revision, units: 'm', result: g.result }, text: g.text };
  }
  if (SPATIAL_SUBS.includes(p.command)) {
    const g = spatialQuery(loaded.house, (p as any).spatial);
    return { json: p.json, fail: false, problems: 0, command: p.command, envelope: { version: 1, revision, units: 'm', result: g.result }, text: g.text };
  }
  if (p.command === 'uses') {   // #222: the things and openings that follow a component or style
    const result = definitionUses(loaded.document.raw(), p.target!);
    if (!result) {
      const raw = loaded.document.raw() as any, have = [...Object.keys(raw?.components ?? {}), ...Object.keys(raw?.opening_styles ?? {})];
      throw new QueryError(`no component or style '${p.target}'${have.length ? ` (the house has ${have.join(', ')})` : ''}`, 4);
    }
    const lines = [`${result.kind} ${result.id}: ${result.uses.length} use${result.uses.length === 1 ? '' : 's'}${result.likes.length ? `; like it: ${result.likes.join(', ')}` : ''}`,
      ...result.uses.map((u) => `  ${u.ref} ${u.type}${u.name ? ` "${u.name}"` : ''}${u.ref !== u.path ? ` (${u.path})` : ''}${u.overrides.length ? ` overrides ${u.overrides.join(', ')}` : ''}`)];
    return { json: p.json, fail: false, problems: 0, command: p.command, envelope: { version: 1, revision, units: 'm', result }, text: lines.join('\n') };
  }
  if (p.command === 'ground') {
    const result = ground(loaded.house.site, p.points);
    return { json: p.json, fail: false, problems: 0, command: p.command, envelope: { version: 1, revision, units: 'm', result }, text: text(p.command, result) };
  }
  const ctx = context(loaded.house, loaded.document.raw());
  const radius = p.radius ?? (p.command === 'clearance' ? 1.5 : 2);
  const result = p.command === 'contents' ? contents(ctx, p.target!, p.floor)
    : p.command === 'near' ? near(ctx, p.target!, p.floor, radius, p.limit)
    : p.command === 'clearance' ? clearance(ctx, p.target!, p.floor, radius)
    : inStates(loaded.house, loaded.document.raw(), p.floor, p.limit);
  // Problems for --fail: overlaps, blocked doors, outside rooms, in walls and wall diagnostics; not stacked, touching or info.
  const problems = p.command === 'violations'
    ? (result as { matches: { counts: Record<string, number> }[] }).matches.reduce((n, m) =>
        n + m.counts.overlaps + m.counts.doors + m.counts.outside + m.counts.inWalls + m.counts.walls, 0)
    : 0;
  return { json: p.json, fail: p.fail, problems, command: p.command, envelope: { version: 1, revision, units: 'm', result }, text: text(p.command, result) };
}

export function queryFailure(e: unknown): CliFailure {
  const status = e instanceof QueryError ? e.status : e instanceof HouseError ? 2 : typeof (e as any)?.status === 'number' ? (e as any).status : 1;
  const code = status === 4 ? 'not_found' : status === 2 ? 'invalid_input' : 'read_failed';
  return new CliFailure(status, { code, message: String(e instanceof Error ? e.message : e).slice(0, 400) });
}

export async function runQuery(args: string[]) {
  if (args.includes('--help') && args.length === 1) return console.log(queryHelp);
  const wantJson = args.includes('--json');
  try {
    const r = await query(args);
    console.log(r.json ? JSON.stringify(r.envelope) : r.text);
    if (r.fail && r.problems > 0) process.exitCode = 1;
  } catch (e) {
    const f = queryFailure(e);
    if (wantJson) console.log(JSON.stringify(f.body)); else console.error(f.message);
    process.exitCode = f.status;
  }
}
