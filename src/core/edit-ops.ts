// Validated wall, opening and room edits on a HouseDocument (W02, W04, W05, R03, C05). The command
// layer (src/app/commands.ts) parses and dispatches; these functions change the file through the
// document (comments and order stay) and throw OpError, leaving the caller to drop the staged text.
//
// Identity: a wall is "<floor>.walls[i]", an opening "<floor>.walls[i].openings[j]" with j its YAML
// index (openings are appended, never re-sorted), a room its key. Opening checks rebuild the wall's
// ops in YAML order, so geom/openings.ts' `ignore` and indexes are YAML indexes here.
import { radarListProblem } from './radar.ts';
import { cornerBoardsRaw } from './corner-boards.ts';
import { unbound } from './ops/unbound.ts';
import { dropRuns, fitRuns, runsIn, splitRuns } from './wall-runs.ts';
import { ROLES } from './audio.ts';
import { lampPairs } from './ops/rest.ts';
import { arcLocal, arcOf, arcPoint } from '../geom/arc.ts';
import { lightingProblem } from '../geom/photometry.ts';
import type { HouseDocument, Path } from './document.ts';
import { DEFAULTS, HouseError, defaultOpeningWidth, uidKey, uids } from './normalize.ts';
import type { House, Opening, P2, Wall, WallArc } from './spec.ts';
import { analyzeWalls, runOf } from '../geom/wall-graph.ts';
import { faceSegmentAt, type FaceSide } from '../geom/face-segment.ts';
import { paintFace, type FaceValue } from '../geom/face-paint.ts';
import { Apart } from './part-states.ts';
import { openingSpan, placeOpening, resolveOpening, solidSpans, validateOpening, wallFrame, type FloorHeights, type OpeningIssue, type Solid } from '../geom/openings.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';
import { findEnclosure } from '../geom/enclosure.ts';
import { blockWalls, inBlock } from '../geom/block.ts';
import { RoomGeometryError, roomOutline } from '../geom/room-geometry.ts';
import { markValue, marksOf } from './certainty-format.ts';
import { backsEdge, followRooms, roomRing, signedArea, type WallMove } from './ops/room-follow.ts';
import { generatedDoorName, referenceImpact, type RefImpact } from './references.ts';
import { ensureStableId, findStable, floorIdProblem, newStableId, type StableHit, type StableKind } from './stable-ids.ts';
import { roomAt } from '../ha/match.ts';
import { HOUSE_MODEL } from './model-spec.ts';
import { houseModel } from './ops/model.ts';
import { roofLevelIndex } from './roof-level.ts';
import { componentProblem, resolveComponents } from './components.ts';
import { len, wallRef, wallSpan, openingRef, roomLabel, floorLabel } from './human.ts';
import { deviceRadioProblem } from './radio-spec.ts';
import { trackProblem } from './robot-track.ts';
import { detectProblem } from './camera-view.ts';
import modelIndex from '../../library/models/index.json';
import { LEAST_WALL_HEIGHT } from './wall-top.ts';

/** A refusal. `message` is plain language for people (toasts); `detail` has the exact refs and coordinates for agents. */
export class OpError extends Error {
  constructor(message: string, readonly field?: string, readonly detail?: string) { super(message); }
}

export interface WallT { fi: number; wi: number }
export interface OpeningT extends WallT { j: number }
export interface RoomT { fi: number; ri: number; key: string }

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const rp = (p: P2): P2 => [r3(p[0]), r3(p[1])];
const dist = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const fmt = (p: P2) => `[${r3(p[0])}, ${r3(p[1])}]`;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- targets ------------------------------------------------------------------------------------

export function floorIndex(raw: any, id: unknown): number {
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const i = floors.findIndex((f) => String(f?.id) === String(id));
  if (i < 0) throw new OpError(`there is no floor '${id}'${floors.length ? `; floors are ${floors.map((f) => f?.id).join(', ')}` : ''}`, 'floor');
  return i;
}
const fid = (raw: any, fi: number) => String(raw.floors[fi].id);
export const wallSrc = (raw: any, t: WallT) => `${fid(raw, t.fi)}.walls[${t.wi}]`;
export const openingSrc = (raw: any, t: OpeningT) => `${wallSrc(raw, t)}.openings[${t.j}]`;
const wallPath = (t: WallT): Path => ['floors', t.fi, 'walls', t.wi];

/** The wall, opening or room whose durable id is `s` (D5); null when none. Two with it: an OpError. */
function stableHit(raw: any, s: string, kind: StableKind, field: string): StableHit | null {
  try { return findStable(raw, s, kind); } catch (e) { throw new OpError((e as Error).message, field); }
}

/** A wall by its stable `id` (#128): a wall mapping with `id: name`. Null when `s` is no wall's id. */
export function wallById(raw: any, s: string): WallT | null {
  if (!/^[A-Za-z][\w-]{0,40}$/.test(s)) return null;
  const hits: WallT[] = [];
  (raw?.floors ?? []).forEach((f: any, fi: number) => (f?.walls ?? []).forEach((w: any, wi: number) => { if (w && !Array.isArray(w) && String(w.id) === s) hits.push({ fi, wi }); }));
  if (hits.length > 1) throw new OpError(`wall id '${s}' is on more than one wall: ids are unique`, 'wall');
  return hits[0] ?? null;
}

/** A wall id is a short name no other wall has, and no `floor.walls[n]` lookalike. */
export function checkWallId(raw: any, v: unknown, except?: WallT) {
  if (typeof v !== 'string' || !/^[A-Za-z][\w-]{0,40}$/.test(v)) throw new OpError('a wall id is a short name: a letter, then letters, digits, _ or -', 'id');
  const other = wallById(raw, v);
  if (other && !(except && other.fi === except.fi && other.wi === except.wi)) throw new OpError(`Another wall already uses the name '${v}' (${wallRef(raw, other.fi, other.wi)}).`, 'id', `wall id '${v}' is taken by ${wallSrc(raw, other)}`);
  if ((raw?.floors ?? []).some((f: any) => String(f?.id) === v)) throw new OpError(`'${v}' is a floor id: give the wall another id`, 'id');
}

export function parseWallRef(raw: any, s: string, field = 'wall'): WallT {
  const byId = wallById(raw, s);
  if (byId) return byId;
  const m = /^([^.\s]+)\.walls\[(\d+)\]$/.exec(s);
  if (!m) throw new OpError(`expected a wall like "main.walls[0]" (inspect --kind wall), not '${s}'`, field);
  const fi = floorIndex(raw, m[1]), wi = Number(m[2]);
  if (raw.floors[fi].walls?.[wi] === undefined) throw new OpError(`there is no wall ${s}`, field);
  return { fi, wi };
}
export function parseOpeningRef(raw: any, s: string, field = 'opening'): OpeningT {
  const own = stableHit(raw, s, 'opening', field);   // an opening's own durable id (D5)
  if (own) return { fi: own.fi, wi: own.wi!, j: own.j! };
  const m = /^([^.\s]+\.walls\[\d+\]|[A-Za-z][\w-]{0,40})\.openings\[(\d+)\]$/.exec(s);
  if (!m) throw new OpError(`expected an opening like "main.walls[0].openings[1]" (or "<wall id>.openings[1]", or the opening's id), not '${s}'`, field);
  const w = parseWallRef(raw, m[1], field), j = Number(m[2]);
  const ops = rawOpenings(raw, w);
  if (ops[j] === undefined) throw new OpError(`there is no opening ${s}`, field);
  return { ...w, j };
}
export function findRoom(raw: any, key: string, floor?: string): RoomT {
  const floors: any[] = raw?.floors ?? [];
  const hits: RoomT[] = [];
  const own = stableHit(raw, key, 'room', 'room');   // a room's own durable id (D5); a key that is also another room's id is ambiguous
  if (own && (floor === undefined || fid(raw, own.fi) === floor)) {
    const byKey = floors.some((f, fi) => (floor === undefined || String(f?.id) === floor) && (f?.rooms ?? []).some((r: any, ri: number) => String(r?.key) === key && !(fi === own.fi && ri === own.ri)));
    if (byKey) throw new OpError(`'${key}' is the id of ${fid(raw, own.fi)}.rooms[${own.ri}] and the key of another room: ambiguous; give the room's floor and key`, 'room');
    return { fi: own.fi, ri: own.ri!, key: String(floors[own.fi].rooms[own.ri!].key) };
  }
  floors.forEach((f, fi) => {
    if (floor !== undefined && String(f?.id) !== floor) return;
    (f?.rooms ?? []).forEach((r: any, ri: number) => { if (String(r?.key) === key) hits.push({ fi, ri, key }); });
  });
  if (floor !== undefined) floorIndex(raw, floor);
  if (!hits.length) throw new OpError(`There is no room '${key}'${floor ? ` on floor ${floor}` : ''}.`, 'room');
  if (hits.length > 1) throw new OpError(`room '${key}' is on floors ${hits.map((h) => fid(raw, h.fi)).join(', ')}: give floor`, 'floor');
  return hits[0];
}

// ---- reading -----------------------------------------------------------------------------------

export function line(w: any): [P2, P2] {
  if (Array.isArray(w)) return [[+w[0], +w[1]], [+w[2], +w[3]]];
  return [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
}
function rawOpenings(raw: any, t: WallT): any[] {
  const w = raw.floors[t.fi].walls[t.wi];
  return Array.isArray(w) ? [] : Array.isArray(w?.openings) ? w.openings : [];
}
function house(doc: HouseDocument): House {
  try { return doc.house(); } catch (e) {
    const m = (e as Error).message;
    if (/does not fit under the wall's top/.test(m)) throw new OpError("A door or window would go up past the wall's top. Make it lower, or the wall higher.", undefined, m);   // #888
    throw /does not fit/.test(m) ? new OpError('A door or window would no longer fit in its wall.', undefined, m) : new OpError(m);
  }
}
function heights(h: House, fi: number): FloorHeights {
  const f = h.floors[fi];
  return { height: f.height, sill: f.sill, head: f.head, door_height: f.door_height };
}
export function widthOf(raw: any, fi: number, o: any): number {
  if (Array.isArray(o?.points)) return Math.max(...o.points.map((p: any) => +p[0]));   // a polygon's width is its points' reach
  return typeof o?.width === 'number' ? o.width : defaultOpeningWidth(raw, raw.floors?.[fi], o?.type ?? 'window');
}
/** The normalized wall with its ops in YAML order. */
function yamlWall(h: House, raw: any, t: WallT) {
  const w = h.floors[t.fi].walls[t.wi];
  const frame = wallFrame(w, t.wi);
  const ops: Opening[] = rawOpenings(raw, t).map((o) => {
    const kind = (o?.type ?? 'window') as Opening['kind'];
    const op = placeOpening(frame, { kind, width: widthOf(raw, t.fi, o), at: { fromStart: +o.offset } });
    if (kind === 'window') { if (typeof o.sill === 'number') op.sill = o.sill; if (typeof o.head === 'number') op.head = o.head; }
    return op;
  });
  return { wall: { ...w, ops } as Wall, frame, ops };
}

/** What an opening at `me` (its index; undefined: one being made) is judged without: the openings and walls that are
 *  never in the house together with it (#935). */
function apartFrom(raw: any, h: House, t: WallT, me: number | undefined, solids: Solid[], apart = Apart.of(raw)): { solids: Solid[]; apart?: Set<number> } {
  if (!apart) return { solids };
  const src = (wi: number) => h.floors[t.fi].walls[wi]!.src, own = me === undefined ? null : `${src(t.wi)}.openings[${me}]`;
  return { solids: solids.filter((s) => s.by.index === undefined || apart.blocks(own, src(s.by.index))),
    apart: new Set(rawOpenings(raw, t).flatMap((_, j) => (j === me || apart.blocks(own, `${src(t.wi)}.openings[${j}]`) ? [] : [j]))) };
}

export type Issues = Map<string, Map<string, string>>;
const STRAND = ['outside-host', 'blocked', 'overlap'];
export function floorIssues(h: House, raw: any, fi: number): Issues {
  const out: Issues = new Map();
  const walls = h.floors[fi].walls;
  if (!walls.some((_, wi) => rawOpenings(raw, { fi, wi }).length)) return out;
  const g = analyzeWalls(walls);
  const floor = heights(h, fi), apart = Apart.of(raw);
  walls.forEach((_, wi) => {
    const y = yamlWall(h, raw, { fi, wi });
    if (!y.ops.length) return;
    const solids = solidSpans(walls, wi, g);
    y.ops.forEach((op, j) => {
      const v = validateOpening(y.wall, op, { floor, ignore: j, ...apartFrom(raw, h, { fi, wi }, j, solids, apart) }, wi);
      out.set(`${wi}:${j}`, new Map(v.issues.filter((i) => i.severity === 'error').map((i) => [i.code, i.message])));
    });
  });
  return out;
}
/** Throws when the change added an outside-host, blocked or overlap error to an opening on floor fi. A free document
 *  (#914) takes the change: the house check names the opening (rules opening-host and opening-overlap). */
export function guard(doc: HouseDocument, before: Issues, fi: number) {
  if (doc.free) return;
  const raw = doc.raw();
  const after = floorIssues(house(doc), raw, fi);
  for (const [k, codes] of after) {
    const old = before.get(k);
    for (const [code, msg] of codes) {
      if (!STRAND.includes(code) || old?.has(code)) continue;
      const [wi, j] = k.split(':').map(Number);
      const o = rawOpenings(raw, { fi, wi })[j];
      const what = openingRef(raw, fi, wi, j);
      const human = code === 'outside-host' ? `That would push ${what} off the end of its wall.`
        : code === 'blocked' ? `That would put ${what} inside another wall.`
        : `That would make ${what} overlap another door or window.`;
      throw new OpError(human, undefined, `this would strand the ${o?.type ?? 'window'} ${openingSrc(raw, { fi, wi, j })}: ${msg}`);
    }
  }
}

// ---- walls --------------------------------------------------------------------------------------

function endsAt(raw: any, fi: number, p: P2, except: Set<number>): { wi: number; end: 'from' | 'to' }[] {
  const out: { wi: number; end: 'from' | 'to' }[] = [];
  (raw.floors[fi].walls ?? []).forEach((w: any, wi: number) => {
    if (except.has(wi)) return;
    const [a, b] = line(w);
    if (dist(a, p) < 0.005) out.push({ wi, end: 'from' });
    if (dist(b, p) < 0.005) out.push({ wi, end: 'to' });
  });
  return out;
}

export type EndMove = { from?: P2; to?: P2; keep?: boolean; slid?: number };
/** Moves wall ends; when `from` slides along its own line, openings keep their place in the plan. */
export function applyEnds(doc: HouseDocument, fi: number, moves: Map<number, EndMove>) {
  for (const [wi, m] of moves) {
    const raw = doc.raw();
    const t = { fi, wi }, src = wallSrc(raw, t);
    const w = raw.floors[fi].walls[wi];
    const [a, b] = line(w);
    const na = rp(m.from ?? a), nb = rp(m.to ?? b);
    if (dist(na, nb) < 0.01) throw new OpError(`That would leave ${wallRef(raw, fi, wi)} with no length.`, undefined, `${src} would have zero length`);
    const ops = rawOpenings(raw, t);
    let slid = m.slid ?? 0;                    // how far `from` slid along the wall, for the runs in it (#654)
    if (m.from && !m.keep) {
      const L = dist(a, b), dir: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const nl = dist(na, nb), nd: P2 = [(nb[0] - na[0]) / nl, (nb[1] - na[1]) / nl];
      const off: P2 = [na[0] - a[0], na[1] - a[1]];
      const onLine = Math.abs(dir[0] * off[1] - dir[1] * off[0]) < 1e-6;
      const parallel = Math.abs(dir[0] * nd[1] - dir[1] * nd[0]) < 1e-6 && dir[0] * nd[0] + dir[1] * nd[1] > 0;
      const s = off[0] * dir[0] + off[1] * dir[1];
      if (onLine && parallel && Math.abs(s) > 1e-9) {
        slid = s;
        ops.forEach((o, j) => doc.set([...wallPath(t), 'openings', j, 'offset'], r3(+o.offset - s)));
      }
    }
    fitRuns(doc, fi, wi, { a, b, na, nb, slid });
    doc.setWallLine(src, na, nb);
  }
}

export interface WallAddOptions { thickness?: number; outer?: boolean; material?: string; finish?: Record<string, string>; closed?: boolean }

export function addWalls(doc: HouseDocument, fi: number, points: P2[], opts: WallAddOptions = {}) {
  const raw = doc.raw();
  const f = raw.floors[fi], id = fid(raw, fi);
  const existing: [P2, P2][] = (f.walls ?? []).map(line);
  const segs: [P2, P2][] = [];
  const pts = points.map(rp);
  for (let k = 0; k + 1 < pts.length; k++) segs.push([pts[k], pts[k + 1]]);
  if (opts.closed && pts.length > 2) segs.push([pts.at(-1)!, pts[0]]);
  const same = (p: [P2, P2], q: [P2, P2]) => (dist(p[0], q[0]) < 0.001 && dist(p[1], q[1]) < 0.001) || (dist(p[0], q[1]) < 0.001 && dist(p[1], q[0]) < 0.001);
  segs.forEach((s, k) => {
    if (dist(s[0], s[1]) < 0.01) throw new OpError('A wall needs two different points: this one would have no length.', 'points', `segment ${k + 1} has zero length`);
    const dup = existing.findIndex((e) => same(e, s));
    if (dup >= 0) throw new OpError(`A wall is already there, ${wallSpan(raw, fi, dup)}.`, 'points', `segment ${k + 1} ${fmt(s[0])}-${fmt(s[1])} is a duplicate of ${id}.walls[${dup}]`);
    const own = segs.slice(0, k).findIndex((e) => same(e, s));
    if (own >= 0) throw new OpError('Two of the walls you are drawing are the same wall.', 'points', `segment ${k + 1} is a duplicate of segment ${own + 1}`);
  });
  const before: Issues = existing.length ? floorIssues(house(doc), raw, fi) : new Map();
  const n0 = existing.length;
  segs.forEach((s, k) => {
    const entry: Record<string, unknown> = { from: s[0], to: s[1] };
    if (opts.outer) entry.outer = true;
    if (opts.thickness !== undefined) entry.thickness = opts.thickness;
    if (opts.material !== undefined) entry.material = opts.material;
    if (opts.finish !== undefined) {
      // a chain turns corners: a side that does not apply to this segment (n/s on a north-south run) is skipped
      const horiz = Math.abs(s[0][1] - s[1][1]) < 1e-6, vert = Math.abs(s[0][0] - s[1][0]) < 1e-6;
      const fin: Record<string, unknown> = {};
      for (const [side, m] of Object.entries(opts.finish)) {
        if ((side === 'n' || side === 's') && vert) continue;
        if ((side === 'e' || side === 'w') && horiz) continue;
        fin[side] = m;
      }
      if (Object.keys(fin).length) entry.finish = fin;
    }
    doc.insert(['floors', fi, 'walls'], n0 + k, entry);
  });
  guard(doc, before, fi);
  const h = house(doc);
  const g = analyzeWalls(h.floors[fi].walls);
  return segs.map((s, k) => {
    const wi = n0 + k;
    const joins = new Set<string>();
    for (const e of g.ends[wi]) for (const r of [...e.joins, ...e.hosts]) joins.add(r.id);
    for (const t of g.tJunctions) if (t.host.index === wi) joins.add(t.stem.id);
    for (const c of g.crossings) if (c.walls.some((r) => r.index === wi)) for (const r of c.walls) if (r.index !== wi) joins.add(r.id);
    const warnings = g.diagnostics.filter((d) => ['overlap', 'near-miss', 'crossing'].includes(d.code) && d.walls.some((r) => r.index === wi)).map((d) => d.message);
    return { id: `${id}.walls[${wi}]`, from: s[0], to: s[1], length: r3(dist(s[0], s[1])), joins: [...joins].sort(), ...(warnings.length ? { warnings } : {}) };
  });
}

// ---- rooms follow walls (#214) ------------------------------------------------------------------

type Segment = { line: [P2, P2]; thickness: number };
/** Every wall of the floor as it is now: take this before moving walls, for followWalls. */
export function wallSegments(doc: HouseDocument, fi: number): Segment[] {
  const walls = house(doc).floors[fi].walls;
  return (doc.raw().floors[fi].walls ?? []).map((w: any, wi: number) => ({ line: line(w), thickness: walls[wi].line?.[2] ?? walls[wi].thickness ?? DEFAULTS.wall }));
}
const wallMoves = (doc: HouseDocument, fi: number, before: Segment[]): WallMove[] =>
  (doc.raw().floors[fi].walls ?? []).map((w: any, wi: number) => ({ old: before[wi].line, next: line(w), thickness: before[wi].thickness }));

/** Writes the new shapes of the rooms in `moves`' way; only rooms that change are touched. */
function writeRooms(doc: HouseDocument, fi: number, moves: WallMove[], skip?: Set<number>, only?: number): { rooms?: string[]; rooms_left?: string[] } {
  const rooms: any[] = doc.raw().floors[fi].rooms ?? [];
  const r = followRooms(rooms, moves, { skip: only === undefined ? skip : new Set(rooms.map((_, i) => i).filter((i) => i !== only)), free: doc.free });
  for (const { index, shape } of r.changed) {
    const path: Path = ['floors', fi, 'rooms', index];
    if ('rects' in shape) doc.set([...path, 'rects'], shape.rects);
    else {
      doc.set([...path, 'points'], shape.points);
      if (rooms[index].rects !== undefined) doc.remove([...path, 'rects']);
    }
  }
  if (r.changed.length) house(doc);
  const keys = (list: number[]) => list.map((i) => String(rooms[i].key));
  return { ...(r.changed.length ? { rooms: keys(r.changed.map((c) => c.index)) } : {}), ...(r.left.length ? { rooms_left: keys(r.left) } : {}) };
}
/** After walls of a floor moved (from `before`), the rooms drawn along them follow, except those in `skip`. */
export function followWalls(doc: HouseDocument, fi: number, before: Segment[], skip?: Set<number>) {
  return writeRooms(doc, fi, wallMoves(doc, fi, before), skip);
}

export function moveWallEnd(doc: HouseDocument, t: WallT, end: 'from' | 'to', at: P2, detach = false, keepRooms = false) {
  const raw = doc.raw();
  const segments = detach || keepRooms ? null : wallSegments(doc, t.fi);
  const [a, b] = line(raw.floors[t.fi].walls[t.wi]);
  const old = end === 'from' ? a : b;
  const before = floorIssues(house(doc), raw, t.fi);
  const moves = new Map<number, EndMove>([[t.wi, { [end]: at }]]);
  if (!detach) for (const e of endsAt(raw, t.fi, old, new Set([t.wi]))) moves.set(e.wi, { ...moves.get(e.wi), [e.end]: at });
  applyEnds(doc, t.fi, moves);
  guard(doc, before, t.fi);
  return { moved: [...moves.keys()].map((wi) => wallSrc(raw, { fi: t.fi, wi })), ...(segments ? followWalls(doc, t.fi, segments) : {}) };
}

export function moveWall(doc: HouseDocument, t: WallT, by: P2, detach = false, keepRooms = false) {
  const raw = doc.raw();
  const segments = detach || keepRooms ? null : wallSegments(doc, t.fi);
  let moved = [t.wi];
  if (!detach) moved = moveWalls(doc, t.fi, [t.wi], acrossIfJoined(raw.floors[t.fi].walls ?? [], t.wi, by), [], true);
  else {
    const [a, b] = line(raw.floors[t.fi].walls[t.wi]);
    const before = floorIssues(house(doc), raw, t.fi);
    applyEnds(doc, t.fi, new Map([[t.wi, { from: [a[0] + by[0], a[1] + by[1]], to: [b[0] + by[0], b[1] + by[1]], keep: true }]]));
    guard(doc, before, t.fi);
  }
  return { moved: moved.map((wi) => wallSrc(raw, { fi: t.fi, wi })), ...(segments ? followWalls(doc, t.fi, segments) : {}) };
}

/** Where the point lies along the line a-b (metres from a), how far off it, and the line's length. */
function onLine(p: P2, a: P2, b: P2): { u: number; d: number; L: number } {
  const L = dist(a, b) || 1, x = (b[0] - a[0]) / L, y = (b[1] - a[1]) / L;
  return { u: (p[0] - a[0]) * x + (p[1] - a[1]) * y, d: Math.abs((p[0] - a[0]) * y - (p[1] - a[1]) * x), L };
}
const collinear = (a: [P2, P2], b: [P2, P2]) => b.every((p) => onLine(p, a[0], a[1]).d < 0.005);
/** Whether the wall runs in the direction of the move. */
function runsAlong(l: [P2, P2], by: P2): boolean {
  const L = dist(l[0], l[1]) || 1;
  return Math.abs((l[1][0] - l[0][0]) * by[1] - (l[1][1] - l[0][1]) * by[0]) / L / Math.hypot(by[0], by[1]) < 0.01;
}
const touches = (l: [P2, P2], at: P2) => { const h = onLine(at, l[0], l[1]); return h.d < 0.005 && h.u > -0.005 && h.u < h.L + 0.005; };

/** Keeps a straight line of walls straight when part of it moves across it (#363). `own` are the walls
 *  moving. Where a collinear neighbour is joined at an end of one and a wall running along the move ends
 *  there or passes through, the neighbour can stay: that joint is returned, to be stretched. Without such
 *  a wall the neighbour is added to `own`, and so on along the line. */
function heldJoints(walls: [P2, P2][], own: Set<number>, by: P2, fixed: Set<number>): P2[] {
  const held: P2[] = [];
  if (Math.hypot(by[0], by[1]) < 1e-9) return held;
  for (const wi of own) {                                  // a Set also visits what is added meanwhile
    if (runsAlong(walls[wi], by)) continue;                // it slides along its own line: its neighbours stretch
    for (const at of walls[wi]) {
      const next = walls.flatMap((l, k) => (!own.has(k) && !fixed.has(k) && l.some((p) => dist(p, at) < 0.005) && collinear(walls[wi], l) ? [k] : []));
      if (!next.length) continue;
      const crossing = walls.some((l, k) => !own.has(k) && runsAlong(l, by) && !collinear(walls[wi], l) && touches(l, at));
      if (crossing) held.push(at);
      else for (const k of next) own.add(k);
    }
  }
  return held;
}

/** The walls of a held joint that run along the move: together they reach both the joint and the moved
 *  end. One from behind the move is pulled along; one that already reaches ahead stays, unless it must be
 *  lengthened or one behind has taken over the joint. */
function stretchJoint(walls: [P2, P2][], at: P2, by: P2, skip: Set<number>, moves: Map<number, EndMove>, src: (k: number) => string, free = false) {
  const step = Math.hypot(by[0], by[1]), to: P2 = [at[0] + by[0], at[1] + by[1]];
  const reach = (p: P2) => ((p[0] - at[0]) * by[0] + (p[1] - at[1]) * by[1]) / step;   // how far ahead of the joint
  const hits = walls.flatMap((l, k) => (!skip.has(k) && touches(l, at) && runsAlong(l, by)
    ? [{ k, l, end: dist(l[0], at) < 0.005 ? 0 : dist(l[1], at) < 0.005 ? 1 : -1 }] : []));
  const behind = hits.some((h) => h.end < 0 || reach(h.l[1 - h.end]) < 0);
  const set = (k: number, end: number) => moves.set(k, { ...moves.get(k), [end ? 'to' : 'from']: to });
  const extend = (k: number, l: [P2, P2], end: number) => {
    // free (#914): it is lengthened all the same, and the walls joined at its end now end on it
    if (!free && walls.some((o, i) => i !== k && !skip.has(i) && o.some((p) => dist(p, l[end]) < 0.005))) throw new OpError(`The wall cannot move that far: it would run past the end of ${src(k)}, where other walls join.`, undefined, `the wall would move past the end of ${src(k)}, where other walls are joined`);
    set(k, end);
  };
  for (const { k, l, end } of hits) {
    if (end < 0) {                                         // passes through: only lengthened when it ends short
      const far = reach(l[1]) > reach(l[0]) ? 1 : 0;
      if (reach(l[far]) < step - 0.005) extend(k, l, far);
    } else if (behind) set(k, end);
    else if (reach(l[1 - end]) < step - 0.005) extend(k, l, 1 - end);
  }
}

/** Translate several walls of a floor together (#209). Joints between them stay closed; the ends of other
 *  walls joined to them follow, and stems on them follow across. Walls in `fixed` never change (a locked
 *  wall): their joints open. A straight line of walls stays straight (heldJoints). With `slide` (#397)
 *  the walls keep the line they move to, and a neighbour keeps its direction: a joint slides along the
 *  neighbour's line (or a host's) and a stem's end slides along the stem, so a diagonal wall slants
 *  nothing. Without it everything joined is translated by `by` (group.move). */
export function moveWalls(doc: HouseDocument, fi: number, wis: number[], by: P2, fixed: Iterable<number> = [], slide = false) {
  const raw = doc.raw();
  const walls: any[] = raw.floors[fi].walls ?? [];
  const before = floorIssues(house(doc), raw, fi);
  const lines: [P2, P2][] = walls.map(line);
  const own = new Set(wis), locked = new Set(fixed);
  const held = heldJoints(lines, own, by, locked), stay = new Set([...own, ...locked]);
  const moves = new Map<number, EndMove>();
  const add = (p: P2, d: P2): P2 => [p[0] + d[0], p[1] + d[1]];
  for (const wi of own) { const [a, b] = line(walls[wi]); moves.set(wi, { from: add(a, by), to: add(b, by), keep: true }); }
  // with slide: where each moved end goes when it slides along the neighbours' line instead
  const slid = new Map<string, P2>();
  if (slide) for (const wi of own) {
    const [a, b] = lines[wi];
    for (const [end, e] of [['from', a], ['to', b]] as const) {
      const at = slideJoint(lines, own, wi, e, by, held);
      if (at) { slid.set(String(e), at); moves.set(wi, { ...moves.get(wi), [end]: at }); }
    }
  }
  const stems = new Map<string, () => void>();
  for (const wi of own) {
    const [a, b] = line(walls[wi]);
    const L = dist(a, b), dir: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const across = by[0] * -dir[1] + by[1] * dir[0], shift: P2 = [-dir[1] * across, dir[0] * across];
    const moved: [P2, P2] = [add(a, by), add(b, by)], arc = arcOfWall(walls[wi]);
    walls.forEach((w, k) => {
      if (stay.has(k)) return;
      const [p, q] = line(w);
      for (const [end, e] of [['from', p], ['to', q]] as const) {
        const set = (d: P2) => moves.set(k, { ...moves.get(k), [end]: add(e, d) });
        const to = (at: P2) => moves.set(k, { ...moves.get(k), [end]: at });
        if (dist(e, a) < 0.005 || dist(e, b) < 0.005) {
          const s = slid.get(String(dist(e, a) < 0.005 ? a : b));
          if (s) to(s); else if (!held.some((h) => dist(h, e) < 0.005)) set(by);
          stems.delete(`${k}:${end}`);
          continue;
        }
        if (arc) {                                     // a wall ending on a curved one goes along with it
          const at = arcLocal(arc, e);
          if (Math.abs(at.v) < 0.005 && at.u > 0 && at.u < arc.length && !moves.get(k)?.[end]) stems.set(`${k}:${end}`, () => set(by));
          continue;
        }
        const u = (e[0] - a[0]) * dir[0] + (e[1] - a[1]) * dir[1], d = Math.abs((e[0] - a[0]) * dir[1] - (e[1] - a[1]) * dir[0]);
        if (d < 0.005 && u > 0.005 && u < L - 0.005 && !moves.get(k)?.[end]) {
          // a stem keeps its direction: its end goes along it to the wall's new line
          const along = slide ? meet(e, unitOf([p, q]), moved[0], dir) : null;
          stems.set(`${k}:${end}`, () => (along ? to(along) : set(shift)));
        }
      }
    });
  }
  for (const stem of stems.values()) stem();
  for (const at of held) stretchJoint(lines, at, by, stay, moves, (k) => wallSrc(raw, { fi, wi: k }), doc.free);
  // a wall carried along at both ends takes its openings with it
  for (const [k, m] of moves) if (!own.has(k) && m.from && m.to) {
    const [p, q] = line(walls[k]);
    if (dist([m.from[0] - p[0], m.from[1] - p[1]], [m.to[0] - q[0], m.to[1] - q[1]]) < 1e-6) m.keep = true;
  }
  if (slide) for (const [k, m] of moves) {               // a neighbour that slid past its other end would turn round
    if (own.has(k) || !(m.from && m.to ? false : m.from || m.to)) continue;
    const [p, q] = lines[k], np = m.from ?? p, nq = m.to ?? q;
    const along = ((nq[0] - np[0]) * (q[0] - p[0]) + (nq[1] - np[1]) * (q[1] - p[1])) / (dist(p, q) || 1);
    // free (#914): the neighbour stays as it is and the joint opens; the house check names it (rule wall-joint)
    if (doc.free && along < 0.01) { moves.delete(k); continue; }
    if (along < 0) throw new OpError(`The wall cannot move that far: it would pass the far end of ${wallRef(raw, fi, k)}.`, undefined, `the wall would move past the far end of ${wallSrc(raw, { fi, wi: k })}`);
  }
  applyEnds(doc, fi, moves);
  guard(doc, before, fi);
  return [...moves.keys()];
}

const unitOf = (l: [P2, P2]): P2 => { const L = dist(l[0], l[1]) || 1; return [(l[1][0] - l[0][0]) / L, (l[1][1] - l[0][1]) / L]; };
const crossOf = (u: P2, v: P2) => u[0] * v[1] - u[1] * v[0];
/** Where the line through p along d meets the line through q along e (unit directions); null when they
 *  are near parallel (under about 6 degrees). */
function meet(p: P2, d: P2, q: P2, e: P2): P2 | null {
  const s = crossOf(d, e);
  if (Math.abs(s) < 0.1) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / s;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}

/** Where end `at` of moving wall `wi` goes so its neighbours keep their direction (#397): on the wall's
 *  new line where it meets the line of the walls joined there (or the wall it stands on). Null (translate
 *  by `by`) when it slides along itself, the joint is held, another moving wall turns there, or the
 *  neighbours there do not lie on one line. */
function slideJoint(lines: [P2, P2][], own: Set<number>, wi: number, at: P2, by: P2, held: P2[]): P2 | null {
  if (runsAlong(lines[wi], by) || held.some((h) => dist(h, at) < 0.005)) return null;
  const d0 = unitOf(lines[wi]);
  if ([...own].some((k) => k !== wi && lines[k].some((p) => dist(p, at) < 0.005) && Math.abs(crossOf(d0, unitOf(lines[k]))) > 0.01)) return null;
  const dirs = lines.flatMap((l, k) => (!own.has(k) && (l.some((p) => dist(p, at) < 0.005) || touches(l, at)) ? [unitOf(l)] : []));
  if (!dirs.length || dirs.some((d) => Math.abs(crossOf(d, dirs[0])) > 0.01)) return null;
  return meet([at[0] + by[0], at[1] + by[1]], d0, at, dirs[0]);
}

/** A wall dragged by `by` that is joined to others moves only across itself (#397): the part along it
 *  would pull its neighbours askew. A free wall moves as dragged. */
function acrossIfJoined(walls: any[], wi: number, by: P2): P2 {
  const lines: [P2, P2][] = walls.map(line), l = lines[wi];
  if (runsAlong(l, by)) return by;
  const joined = lines.some((o, k) => k !== wi && (l.some((p) => touches(o, p)) || o.some((p) => touches(l, p))));
  if (!joined) return by;
  const d = unitOf(l), n: P2 = [-d[1], d[0]], s = by[0] * n[0] + by[1] * n[1];
  return [n[0] * s, n[1] * s];
}


/** How thick a wall may be (metres): wall.add, wall.set and the editor's fields. */
export const WALL_THICKNESS = { min: 0.01, max: 2, message: 'thickness must be 0.01 to 2 m' } as const;

export const WALL_FIELDS = ['thickness', 'outer', 'material', 'facade', 'plinth', 'corner_boards', 'top', 'height', 'out', 'extend', 'finish', 'id', 'bulge', 'through'] as const;

/** A curved wall's bulge (#476) from a point it passes through: the arc from a to b through p, as the signed
 *  distance of its middle off the chord (+ to the left of a -> b). 0 when p is on the chord's line. */
export function bulgeThrough(a: P2, b: P2, p: P2): number {
  const c = dist(a, b), n: P2 = [-(b[1] - a[1]) / c, (b[0] - a[0]) / c];
  const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const h = (p[0] - m[0]) * n[0] + (p[1] - m[1]) * n[1];            // p's distance off the chord, to the left
  if (Math.abs(h) < 1e-6) return 0;
  const x = (p[0] - m[0]) * (b[0] - a[0]) / c + (p[1] - m[1]) * (b[1] - a[1]) / c;   // along the chord from its middle
  // the centre on the chord's perpendicular through m, at d to the left: |C - a| = |C - p|
  const d = (x * x + h * h - c * c / 4) / (2 * h);
  const R = Math.hypot(c / 2, d);
  return r3(d + Math.sign(h) * R);
}

export function setWall(doc: HouseDocument, t: WallT, fields: Record<string, unknown>) {
  const raw = doc.raw();
  const path = wallPath(t);
  let w = raw.floors[t.fi].walls[t.wi];
  const before = floorIssues(house(doc), raw, t.fi);
  if (Array.isArray(w)) { const [a, b] = line(w); doc.set(path, { from: a, to: b }); w = { from: a, to: b }; }
  const out: Record<string, unknown> = {};
  if (fields.through !== undefined) {                // a curved wall through a point (#476): written as its bulge
    const p = fields.through;
    if (p === null) fields = { ...fields, bulge: null };
    else {
      if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) throw new OpError('through is a point [x, y] the curved wall passes through', 'through');
      const [a, b] = line(w);
      fields = { ...fields, bulge: bulgeThrough(a, b, p as P2) };
    }
    const { through: _t, ...rest } = fields;
    fields = rest;
  }
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'bulge' && v !== null && !(typeof v === 'number' && Number.isFinite(v))) throw new OpError('bulge is metres (the arc\'s middle off the straight line from `from` to `to`, + to the left), 0 or null for straight', k);
    if (k === 'thickness' && v !== null && !(typeof v === 'number' && v >= WALL_THICKNESS.min && v <= WALL_THICKNESS.max)) throw new OpError(WALL_THICKNESS.message, k);
    if ((k === 'outer' || k === 'extend') && v !== null && typeof v !== 'boolean') throw new OpError(`${k} is true or false`, k);
    if (k === 'id' && v !== null) checkWallId(raw, v, t);
    if (k === 'top' && v !== null && typeof v !== 'number') throw new OpError('top is a height in metres or null', k);
    if (k === 'height' && v !== null) {              // #888: an inner wall that stops below the ceiling
      if (typeof v !== 'number' || !Number.isFinite(v) || v < LEAST_WALL_HEIGHT) throw new OpError(`height is metres above the floor, at least ${LEAST_WALL_HEIGHT}, or null for a wall up to the ceiling`, k);
      if (fields.outer ?? w.outer) throw new OpError('An outer wall goes up to the ceiling. Draw a low wall as an inner wall.', k, 'height is for inner walls (outer: false); an outer wall\'s façade has top');
    }
    if (k === 'outer' && v === true && w.height !== undefined && fields.height !== null) throw new OpError('An outer wall goes up to the ceiling. Take the wall\'s height away first.', k, 'an outer wall takes no height: give height: null too');
    if (['material', 'facade', 'plinth', 'out'].includes(k) && v !== null && (typeof v !== 'string' || !v)) throw new OpError(`${k} is a name or null`, k);
    const full = k === 'height' && typeof v === 'number' && v >= house(doc).floors[t.fi]!.height - 1e-6;   // up to the ceiling: no height of its own
    let next = (k === 'bulge' && v === 0) || full ? null : k === 'corner_boards' ? cornerBoardsRaw(v, (m) => { throw new OpError(m, k); }) : v;  // a straight wall has no bulge
    if (k === 'finish' && v !== null) {
      if (!isObj(v)) throw new OpError('finish is a mapping of side to material (null removes a side)', k);
      const merged: Record<string, unknown> = { ...(isObj(w.finish) ? w.finish : {}) };
      for (const [side, m] of Object.entries(v)) {
        if (!['n', 's', 'e', 'w', 'left', 'right'].includes(side)) throw new OpError(`finish side '${side}': use n, s, e, w, left or right`, k);
        if (m === null) delete merged[side];
        else if (typeof m === 'string' && m) merged[side] = m;
        else if (Array.isArray(m) && m.length && m.every((b) => (typeof b === 'string' && b) || (isObj(b) && typeof b.material === 'string' && b.material))) {
          for (const b of m.filter(isObj)) for (const bk of Object.keys(b)) {
            if (!['material', 'z', 'offset', 'width'].includes(bk)) throw new OpError(`finish ${side}: a band has material, z [from, to], offset and width, not ${bk}`, k);
          }
          merged[side] = m;                                // bands: checked with the house below
        } else throw new OpError(`finish ${side} is a material, a list of bands {material, z, offset, width}, or null`, k);
      }
      next = Object.keys(merged).length ? merged : null;
    }
    if (next === null) { if (w[k] !== undefined) doc.remove([...path, k]); }
    else doc.set([...path, k], next);
    out[k] = next;
  }
  try { house(doc); } catch (e) { throw new OpError((e as Error).message, Object.keys(fields)[0]); }
  guard(doc, before, t.fi);
  return { fields: out };
}

/** Paint a wall face (#47): with `at` (metres along the wall from its `from`), only the segment of
 *  the face holding it, bounded by wall junctions and full-height openings, as a full-height finish band; without
 *  it the whole face. The finish stays a property of the wall (geom/face-paint.ts). */
export function paintWall(doc: HouseDocument, t: WallT, side: string, material: string, at: number | null) {
  if (!['n', 's', 'e', 'w', 'left', 'right'].includes(side)) throw new OpError(`side '${side}': use n, s, e, w, left or right`, 'side');
  if (!material) throw new OpError('material is a material id or "#rrggbb"', 'material');
  const raw = doc.raw();
  const path = wallPath(t);
  let w = raw.floors[t.fi].walls[t.wi];
  const h = house(doc);
  const src = wallSrc(raw, t);
  const floor = h.floors[t.fi];
  const { walls } = floor;
  const index = walls.findIndex((x) => x.src === src);
  if (index < 0) throw new OpError(`there is no wall ${src}`, 'wall');
  const graph = analyzeWalls(walls);
  const len = runOf(graph.segments[index]);
  const seg = at === null ? { a: 0, b: len, length: len, whole: true } : faceSegmentAt(walls, index, side as FaceSide, at, floor, graph);
  if (!seg) throw new OpError("There is no wall face at this offset", "at");
  if (Array.isArray(w)) { const [a, b] = line(w); doc.set(path, { from: a, to: b }); w = { from: a, to: b }; }
  const finish: Record<string, unknown> = { ...(isObj(w.finish) ? w.finish : {}) };
  const next = paintFace(finish[side] as FaceValue, seg, material, at !== null);
  if (next === undefined) delete finish[side]; else finish[side] = next;
  if (Object.keys(finish).length) doc.set([...path, 'finish'], finish); else if (w.finish !== undefined) doc.remove([...path, 'finish']);
  try { house(doc); } catch (e) { throw new OpError((e as Error).message, 'side'); }
  return { side, a: r3(seg.a), b: r3(seg.b), whole: !!seg.whole, finish: next ?? null };
}

export interface Pin { op: 'door.pin'; id: string; name: string }

/** Write the old generated names of doors that carry an HA contact and moved down one index. */
function pinDoors(doc: HouseDocument, fi: number, impact: RefImpact[], remap: (wi: number, j: number) => [number, number]): Pin[] {
  const pins: Pin[] = [];
  const raw = doc.raw();
  const names = new Set<string>();
  for (const f of raw.floors ?? []) for (const w of f?.walls ?? []) for (const o of Array.isArray(w) ? [] : w?.openings ?? []) if (o?.door?.name) names.add(String(o.door.name));
  for (const r of impact) {
    if (r.kind !== 'identity' || !r.entity) continue;
    const m = /walls\[(\d+)\]\.openings\[(\d+)\]$/.exec(r.at)!;
    const [wi, j] = remap(Number(m[1]), Number(m[2]));
    if (names.has(r.ref)) throw new OpError(`cannot keep the door name '${r.ref}' for ${r.entity}: another door already has it (ambiguous remap). Name the door first`);
    doc.set(['floors', fi, 'walls', wi, 'openings', j, 'door', 'name'], r.ref);
    names.add(r.ref);
    pins.push({ op: 'door.pin', id: `${fid(raw, fi)}.walls[${wi}].openings[${j}]`, name: r.ref });
  }
  return pins;
}

function refuse(refs: RefImpact[], what: string) {
  const b = refs.filter((r) => r.blocking);
  if (b.length) throw new OpError(`${what} would drop ${b.map((r) => `${r.ref} (${r.at})`).join(', ')}; pass drop_refs: true to drop them`, 'drop_refs');
}

/** A wall's finish on one side of a cut `at` metres from its `from` (0: before it, 1: after): colours stay,
 *  bands keep their place on the wall. */
export function cutFinish(finish: Record<string, unknown>, at: number, half: 0 | 1): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [side, v] of Object.entries(finish)) {
    if (!Array.isArray(v)) { out[side] = v; continue; }
    const list = v.flatMap((band) => {
      if (!isObj(band) || (band.offset === undefined && band.width === undefined)) return [band];
      const lo = +(band.offset ?? 0), hi = band.width === undefined ? Infinity : lo + +band.width;
      const { offset, width, ...rest } = band;
      if (half === 0) return lo < at - 1e-6 ? [{ ...rest, ...(offset === undefined ? {} : { offset }), ...(hi < at - 1e-6 ? { width } : {}) }] : [];
      if (hi <= at + 1e-6) return [];
      return [{ ...rest, ...(lo > at + 1e-6 ? { offset: r3(lo - at) } : {}), ...(hi < Infinity ? { width: r3(hi - Math.max(lo, at)) } : {}) }];
    });
    if (list.length) out[side] = list;
  }
  return out;
}

/** Splits a wall `at` metres from its `from` (D5). The wall keeps its place, its id and every opening
 *  before the cut; a new wall with the rest is appended to the floor's walls (no other wall moves) and
 *  takes the openings after the cut. Ids are stamped first on the wall and all its openings, so every
 *  durable reference keeps its target; a door with a generated name and an HA contact keeps its name.
 *  Finish bands are cut with it; the new wall's length and position are not confirmed. An opening across
 *  the cut is refused. */
export function splitWall(doc: HouseDocument, t: WallT, at: number, /** the corner it is cut at, when another wall is cut or ends there */ corner?: P2) {
  let raw = doc.raw();
  const path = wallPath(t);
  const [a, b] = line(raw.floors[t.fi].walls[t.wi]);
  // a curved wall (#476): cut along its arc into two arcs on the same circle, each with its own bulge
  const bulge0 = Number((raw.floors[t.fi].walls[t.wi] as any)?.bulge ?? 0);
  const arc = Number.isFinite(bulge0) && Math.abs(bulge0) > 1e-6 ? arcOf(a, b, bulge0) : null;
  const L = arc ? arc.length : dist(a, b);
  if (L <= 0.1) throw new OpError(`The wall is too short to cut (it is ${len(L)} long).`, 'at', `the wall is ${r3(L)} m long; a cut needs 5 cm on each side`);
  if (!(at > 0.05 && at < L - 0.05)) throw new OpError(`Cut the wall at least 5 cm from either end (it is ${len(L)} long).`, 'at', `at must be between 0.05 and ${r3(L - 0.05)} m from the wall's from`);
  const ops0 = rawOpenings(raw, t);
  const side = ops0.map((o, j) => {
    const lo = +o.offset, hi = lo + widthOf(raw, t.fi, o);
    if (hi <= at + 1e-6) return 0;
    if (lo >= at - 1e-6) return 1;
    throw new OpError(`Cannot cut here: ${openingRef(raw, t.fi, t.wi, j)} is in the way. Move it or cut elsewhere.`, 'at', `${openingSrc(raw, { ...t, j })} is across the cut at ${r3(at)} m`);
  });
  const floor = fid(raw, t.fi);
  const inWall = runsIn(raw, t.fi, t.wi);
  const doors = ops0.map((o, j) => ({ name: generatedDoorName(o, floor, t.wi, j), entity: o?.door?.entity ?? o?.entity }));
  const before = floorIssues(house(doc), raw, t.fi);
  const id = ensureStableId(doc, 'wall', path, true);
  ops0.forEach((_, j) => ensureStableId(doc, 'opening', [...path, 'openings', j], true));
  raw = doc.raw();
  const w = raw.floors[t.fi].walls[t.wi];
  const own: P2 = arc ? arcPoint(arc, at) as P2 : [a[0] + (b[0] - a[0]) * at / L, a[1] + (b[1] - a[1]) * at / L];
  // `at` is in whole millimetres along the wall, so two slanted walls would each round to a corner of its own (#986)
  const p = rp(corner && dist(corner, own) <= 0.002 ? corner : own);
  const sagitta = (s: number) => r3(Math.sign(bulge0) * arc!.radius * (1 - Math.cos(s / arc!.radius / 2)));
  const ni = raw.floors[t.fi].walls.length;
  const { id: _id, from: _f, to: _t, openings: _o, electrical: _e, ...keys } = w;
  // electrical points (sockets, switches, data points) go by their offset like openings: each to the piece it is on
  const pts: any[] = Array.isArray(w.electrical) ? w.electrical : [];
  const pside = pts.map((q) => (isObj(q) && +q.offset > at ? 1 : 0));
  const movedPts = pts.filter((_, j) => pside[j] === 1).map((q) => ({ ...q, offset: Math.max(0, r3(+q.offset - at)) }));
  const moved = (w.openings ?? []).filter((_: unknown, j: number) => side[j] === 1).map((o: any) => ({ ...o, offset: r3(+o.offset - at) }));
  // the openings past the cut go over as they are written, with the comments on and above them (#943): a list of one
  // entry to take its place is written here and removed below
  const second: Record<string, unknown> = { from: p, to: rp(b), ...keys, ...(moved.length ? { openings: [{ moving: true }] } : {}), ...(movedPts.length ? { electrical: [{ type: 'outlet', offset: 0 }] } : {}) };
  // the new wall's length and place were never measured (#362)
  const sure = marksOf(w, 'wall', wallSrc(raw, t)).confirmed;
  if (sure.has('length') || sure.has('position')) {
    const rest = markValue('wall', [...sure].filter((q) => q !== 'length' && q !== 'position'));
    if (rest) second.confirmed = rest; else delete second.confirmed;
  }
  const banded = isObj(w.finish) && Object.values(w.finish).some(Array.isArray);
  const rest = banded ? cutFinish(w.finish, r3(at), 1) : null;
  if (rest) { if (Object.keys(rest).length) second.finish = rest; else delete second.finish; }
  if (arc) second.bulge = sagitta(L - at);
  second.id = newStableId(raw, 'wall', doc.seedText() + '|split|' + path.join('/'));
  doc.insert(['floors', t.fi, 'walls'], ni, second);
  const there: Path = ['floors', t.fi, 'walls', ni, 'openings'];
  let gone = 0;
  side.forEach((sd, j) => {
    if (sd !== 1) return;
    const k = doc.transfer([...path, 'openings', j - gone++], there);      // a list left empty goes with its last entry
    doc.set([...there, k, 'offset'], moved[gone - 1].offset);
  });
  if (gone) doc.remove([...there, 0]);
  doc.set([...path, 'to'], p);
  if (arc) doc.set([...path, 'bulge'], sagitta(at));
  if (movedPts.length) {                       // the points past the cut, the same way
    const to: Path = ['floors', t.fi, 'walls', ni, 'electrical'];
    let n = 0;
    pside.forEach((sd, j) => {
      if (sd !== 1) return;
      const k = doc.transfer([...path, 'electrical', j - n++], to);
      doc.set([...to, k, 'offset'], movedPts[n - 1].offset);
    });
    doc.remove([...to, 0]);
  }
  if (banded) {
    const first = cutFinish(w.finish, r3(at), 0);
    if (Object.keys(first).length) doc.set([...path, 'finish'], first); else doc.remove([...path, 'finish']);
  }
  // a door that moved to another place and has a generated name keeps it (its HA binding goes by name)
  const pins: Pin[] = [];
  const kept = side.map((s, j) => side.slice(0, j).filter((x) => x === s).length);
  const known = new Map(before);        // what was already wrong with an opening goes with it
  side.forEach((s, j) => { const issues = before.get(`${t.wi}:${j}`); if (issues) known.set(`${s ? ni : t.wi}:${kept[j]}`, issues); });
  doors.forEach((d, j) => {
    const nw = side[j] === 1 ? ni : t.wi, nj = kept[j];
    if (!d.name || !d.entity || (nw === t.wi && nj === j)) return;
    doc.set(['floors', t.fi, 'walls', nw, 'openings', nj, 'door', 'name'], d.name);
    pins.push({ op: 'door.pin', id: `${floor}.walls[${nw}].openings[${nj}]`, name: d.name });
  });
  const runs = splitRuns(doc, t.fi, inWall, at, String(second.id));
  guard(doc, known, t.fi);
  house(doc);
  raw = doc.raw();
  return { change: { ...(runs.length ? { runs } : {}), id: wallSrc(raw, t), stable: id, at: p, new: wallSrc(raw, { fi: t.fi, wi: ni }), new_stable: String(second.id),
    ...(moved.length ? { moved: moved.map((o: any) => String(o.id)) } : {}) }, pins, wi: ni };
}

export function deleteWall(doc: HouseDocument, t: WallT, dropRefs = false) {
  const raw = doc.raw();
  const id = wallSrc(raw, t);
  const refs = referenceImpact(raw, { kind: 'wall', floor: fid(raw, t.fi), index: t.wi }, 'delete');
  if (!dropRefs) refuse(refs, `deleting ${id}`);
  const openings = rawOpenings(raw, t).length;
  const runs = dropRuns(doc, t.fi, t.wi);
  doc.remove(wallPath(t));
  const pins = pinDoors(doc, t.fi, refs, (wi, j) => [wi - 1, j]);
  house(doc);
  return { change: { id, openings, ...(runs.length ? { runs_removed: runs } : {}), ...(refs.length ? { refs: refs.map(compactRef) } : {}) }, pins };
}
const compactRef = (r: RefImpact) => ({ kind: r.kind, ref: r.ref, effect: r.effect, ...(r.to ? { to: r.to } : {}) });

// ---- openings -----------------------------------------------------------------------------------

export type At = { centre: number } | { fromStart: number } | { fromEnd: number };
export interface OpeningFields { kind?: Opening['kind']; width?: number; sill?: number | null; head?: number | null; frame?: boolean | null; door?: Record<string, unknown> | null;
  shape?: 'rect' | 'round' | 'hex' | 'arch' | 'polygon' | null; rise?: number | null; points?: unknown;
  /** a window's blind, curtain or shutter (#479): keys given are changed (null removes one); null removes it all */
  covering?: Record<string, unknown> | null }

/** A window's or hole's shape from a command (rect or null: a plain rectangle); a door has none, rise is an arch's. */
function checkShape(kind: Opening['kind'], shape: OpeningFields['shape'], rise: number | null | undefined) {
  if (shape !== undefined && shape !== null && !['rect', 'round', 'hex', 'arch', 'polygon'].includes(shape)) throw new OpError('shape is rect, round, hex, arch or polygon', 'shape');
  const shaped = shape !== undefined && shape !== null && shape !== 'rect';
  if (shaped && kind === 'door') throw new OpError('a door has no shape; use kind window or open', 'shape');
  if (rise !== undefined && rise !== null && rise <= 0) throw new OpError('rise must be more than 0', 'rise');
  return shaped;
}

/** An opening problem's text for people: the geometry's sentences speak in metres already; only a wall's `floor.walls[n]` ref is
 *  swapped for words. The unedited text goes in the detail. */
const humanIssue = (i: OpeningIssue): string => {
  const t = i.message.replace(/\b[\w-]+\.walls\[\d+\](\.openings\[\d+\])?/g, 'another wall');
  return t[0].toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.');
};
function issueError(issues: OpeningIssue[]) {
  const errs = issues.filter((i) => i.severity === 'error');
  if (errs.length) throw new OpError(errs.map(humanIssue).join(' '), errs[0].field === 'position' ? 'at' : errs[0].field, errs.map((i) => i.message).join('; '));
  return issues.filter((i) => i.severity === 'warning').map((i) => i.message);
}
/** What a free document lets a door or window be placed with. */
const FREE_OPENING: OpeningIssue['code'][] = ['blocked', 'overlap', 'end-clearance', 'neighbour-clearance'];
const spanOut = (s: { from: number; to: number; width: number }) => ({ from: r3(s.from), to: r3(s.to), width: r3(s.width) });

function uniqueDoorName(raw: any): string {
  const names = new Set<string>();
  for (const f of raw?.floors ?? []) for (const w of f?.walls ?? []) for (const o of Array.isArray(w) ? [] : w?.openings ?? []) if (o?.door?.name) names.add(String(o.door.name));
  for (let i = 1; ; i++) if (!names.has(`Door ${i}`)) return `Door ${i}`;
}

/** A polygon's points ([along, height] from the opening's offset and above the floor), checked inside its box
 *  (width along the wall, sill to head) and not self-crossing. The file keeps these points, not the box. */
function polygonPoints(raw: unknown, box: { width: number; sill: number; head: number }): P2[] {
  if (!Array.isArray(raw) || raw.length < 3) throw new OpError('a polygon needs points: at least three [along, height]', 'points');
  const pts = raw.map((p, k): P2 => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((c) => typeof c === 'number' && Number.isFinite(c))) throw new OpError(`point ${k + 1} must be two numbers [along, height]`, 'points');
    const [a, z] = p as P2;
    if (a < -1e-9 || a > box.width + 1e-9) throw new OpError(`point ${k + 1}: along ${r3(a)} m is outside the opening's width (0 to ${r3(box.width)} m)`, 'points');
    if (z < box.sill - 1e-9 || z > box.head + 1e-9) throw new OpError(`point ${k + 1}: height ${r3(z)} m is outside the opening's height (${r3(box.sill)} to ${r3(box.head)} m)`, 'points');
    return [a, z];
  });
  if (selfCrossing(pts)) throw new OpError("the points' outline crosses itself", 'points');
  return pts;
}

/** Check a candidate opening (offset from `from`, width) on its host; ignore = YAML index of itself.
 *  A polygon (poly) checks its points in the box its width, sill and head give; its points come back. */
function check(doc: HouseDocument, t: WallT, cand: { kind: Opening['kind']; offset: number; width: number; sill?: number; head?: number; poly?: boolean; points?: unknown }, ignore?: number, was?: { offset: number; width: number }) {
  const raw = doc.raw();
  const h = house(doc);
  const y = yamlWall(h, raw, t);
  const op = placeOpening(y.frame, { kind: cand.kind, width: cand.width, at: { fromStart: cand.offset }, sill: cand.sill, head: cand.head });
  const walls = h.floors[t.fi].walls;
  const fh = heights(h, t.fi);
  const there = apartFrom(raw, h, t, ignore, solidSpans(walls, t.wi));
  const v = validateOpening(y.wall, op, { floor: fh, ...there, ignore }, t.wi);
  // An opening that stays within the stretch of wall it had (left alone, or narrowed) is no worse off than before:
  // what is already tight there (a door drawn right up to a crossing wall) must not stop the change (#778). Only the
  // findings it had already: a new conflict is still refused, and so is narrowing below the least width.
  let issues = v.issues;
  if (was && cand.offset >= was.offset - 1e-3 && cand.offset + cand.width <= was.offset + was.width + 1e-3) {
    const old = placeOpening(y.frame, { kind: cand.kind, width: was.width, at: { fromStart: was.offset }, sill: cand.sill, head: cand.head });
    const what = (i: OpeningIssue) => (i.other === undefined ? i.field : typeof i.other === 'number' ? `opening ${i.other}` : `wall ${i.other.id}`);
    const had = new Set(validateOpening(y.wall, old, { floor: fh, ...there, ignore }, t.wi).issues.filter((i) => i.severity === 'error').map(what));
    issues = issues.map((i) => ((i.field === 'position' || i.field === 'width') && had.has(what(i)) && !(i.code === 'min-width' && cand.width < was.width - 1e-3) ? { ...i, severity: 'warning' as const } : i));
  }
  // free (#914): a door or window inside another wall, over another opening or with too little wall beside it (#938) is
  // placed all the same; the house check names it (opening-host, opening-overlap, opening-clearance). One placed off its
  // wall's ends is a request that cannot be: refused.
  if (doc.free) issues = issues.map((i) => (FREE_OPENING.includes(i.code) ? { ...i, severity: 'warning' as const } : i));
  const warnings = issueError(issues);
  let points: P2[] | undefined;
  if (cand.poly) {
    const r = resolveOpening({ a: 0, b: cand.width, kind: cand.kind, sill: cand.sill, head: cand.head }, fh);
    points = polygonPoints(cand.points, { width: cand.width, sill: r.sill, head: r.head });
  }
  return { warnings, spans: { before: spanOut(v.sides.before), after: spanOut(v.sides.after) }, length: y.frame.length, points };
}

function offsetFor(at: At, width: number, length: number): number {
  return r3('centre' in at ? at.centre - width / 2 : 'fromStart' in at ? at.fromStart : length - at.fromEnd - width);
}
/** A wall's arc as the file has it (#476), or null for a straight one. */
export function arcOfWall(w: any): WallArc | null {
  const bulge = isObj(w) ? Number(w.bulge ?? 0) : 0;
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-6) return null;
  const [a, b] = line(w);
  return dist(a, b) > 1e-6 ? arcOf(a, b, bulge) : null;
}
/** How long a wall is along its centre line. */
export function wallLength(doc: HouseDocument, t: WallT) {
  const w = doc.raw().floors[t.fi].walls[t.wi], [a, b] = line(w);
  return arcOfWall(w)?.length ?? dist(a, b);
}

export function addOpening(doc: HouseDocument, t: WallT, kind: Opening['kind'], at: At, f: OpeningFields = {}) {
  const raw = doc.raw();
  const width = f.width ?? widthOf(raw, t.fi, { type: kind });
  const offset = offsetFor(at, width, wallLength(doc, t));
  const shaped = checkShape(kind, f.shape, f.rise);
  const poly = f.shape === 'polygon';
  if (!poly && f.points !== undefined && f.points !== null) throw new OpError('points are for shape polygon', 'points');
  const res = check(doc, t, { kind, offset, width, sill: f.sill ?? undefined, head: f.head ?? undefined, poly, points: f.points });
  const entry: Record<string, unknown> = poly ? { type: kind, offset } : { type: kind, offset, width: r3(width) };
  if (kind === 'window' && !poly) { if (typeof f.sill === 'number') entry.sill = f.sill; if (typeof f.head === 'number') entry.head = f.head; }
  else if (kind === 'open' && !poly && !shaped && typeof f.head === 'number') entry.head = f.head;   // a rectangular passage's head (#541, #557)
  if (f.frame === false) entry.frame = false;
  if (f.covering) entry.covering = Object.fromEntries(Object.entries(f.covering).filter(([, v]) => v !== null && v !== undefined));
  if (shaped) entry.shape = f.shape;
  // a shaped passage starts on the floor as a plain one does, not at the windows' sill (#884)
  if (shaped && !poly && kind === 'open') { entry.sill = f.sill ?? 0; if (typeof f.head === 'number') entry.head = f.head; }
  if (typeof f.rise === 'number') { if (entry.shape !== 'arch') throw new OpError('rise is the height of an arch (shape arch)', 'rise'); entry.rise = f.rise; }
  if (poly) entry.points = res.points;
  if (kind === 'door') {
    const d: Record<string, unknown> = {};
    const given = f.door ?? {};
    for (const [k, v] of Object.entries(given)) if (v !== null && v !== undefined) d[k] = v;
    if (!('name' in given)) d.name = uniqueDoorName(raw);
    if (Object.keys(d).length) entry.door = d;
  }
  let w = raw.floors[t.fi].walls[t.wi];
  if (Array.isArray(w)) { const [a, b] = line(w); doc.set(wallPath(t), { from: a, to: b }); w = {}; }
  const j = rawOpenings(raw, t).length;
  doc.insert([...wallPath(t), 'openings'], j, entry);
  house(doc);
  return { id: openingSrc(raw, { ...t, j }), j, offset, width: r3(width), spans: res.spans, ...(res.warnings.length ? { warnings: res.warnings } : {}) };
}

export function moveOpening(doc: HouseDocument, t: OpeningT, at: At | { by: number }) {
  const raw = doc.raw();
  const o = rawOpenings(raw, t)[t.j];
  const width = widthOf(raw, t.fi, o);
  const offset = 'by' in at ? r3(+o.offset + at.by) : offsetFor(at, width, wallLength(doc, t));
  const res = check(doc, t, { kind: o.type ?? 'window', offset, width, sill: o.sill, head: o.head }, t.j);
  doc.set([...wallPath(t), 'openings', t.j, 'offset'], offset);
  house(doc);
  return { id: openingSrc(raw, t), offset, width: r3(width), spans: res.spans, ...(res.warnings.length ? { warnings: res.warnings } : {}) };
}

const OPPOSITE: Record<string, string> = { n: 's', s: 'n', e: 'w', w: 'e', left: 'right', right: 'left' };

export function setOpening(doc: HouseDocument, t: OpeningT, f: OpeningFields & { anchor?: 'start' | 'centre' | 'end'; flip?: ('hinge' | 'swing')[]; dropRefs?: boolean }) {
  const raw = doc.raw();
  const path = [...wallPath(t), 'openings', t.j];
  const o = { ...rawOpenings(raw, t)[t.j] };
  const oldKind = o.type ?? 'window', kind = f.kind ?? oldKind;
  const oldW = widthOf(raw, t.fi, o), width = f.width ?? oldW;
  if (f.flip?.length && kind !== 'door') throw new OpError('only a door has a hinge and a swing to flip', 'flip');
  if (oldKind === 'door' && kind !== 'door') {
    const refs = referenceImpact(raw, { kind: 'opening', floor: fid(raw, t.fi), wall: t.wi, index: t.j }, 'delete').filter((r) => r.kind === 'door');
    if (!f.dropRefs) refuse(refs, `changing ${openingSrc(raw, t)} to a ${kind}`);
  }
  const anchor = f.anchor ?? 'centre';
  const offset = r3(anchor === 'start' ? +o.offset : anchor === 'end' ? +o.offset + oldW - width : +o.offset + (oldW - width) / 2);
  const sill = f.sill === null ? undefined : f.sill ?? o.sill, head = f.head === null ? undefined : f.head ?? o.head;
  if (f.shape !== undefined) checkShape(kind, f.shape, f.rise);
  // a door has no shape: becoming one drops it
  const shapeNow = kind === 'door' ? null : f.shape === undefined ? (o.shape ?? null) : f.shape === 'rect' ? null : f.shape;
  const poly = shapeNow === 'polygon', plainNow = !o.shape || o.shape === 'rect';
  if (shapeNow && plainNow && kind === 'window') {   // said here, in words, before the house is read (#884)
    if (o.style != null) throw new OpError(`a window's look fits only a rectangular window: take its style off first (style: null)`, 'shape');
    if (o.covering != null && f.covering !== null) throw new OpError('a blind, curtain or shutter fits only a rectangular window: take the covering off first (covering: null)', 'shape');
  }
  if (!poly && f.points !== undefined && f.points !== null) throw new OpError('points are for shape polygon', 'points');
  const res = check(doc, t, { kind, offset, width, sill: kind === 'window' ? sill : undefined, head: kind === 'window' ? head : undefined, poly, points: poly ? (f.points ?? (o.shape === 'polygon' ? o.points : undefined)) : undefined }, t.j,
  kind === oldKind ? { offset: r3(+o.offset), width: oldW } : undefined);
  const set = (k: string, v: unknown) => { if (v === null || v === undefined) { if (o[k] !== undefined) doc.remove([...path, k]); } else doc.set([...path, k], v); };
  if (kind !== oldKind) set('type', kind);
  if (offset !== +o.offset) set('offset', offset);
  // a polygon's size is its points': its width, sill and head are the box they are checked in, not written
  if (!poly) {
    // leaving a polygon: the box its points span becomes the opening's size
    if (o.shape === 'polygon' && Array.isArray(o.points)) {
      set('width', r3(width));
      if (kind === 'window') { set('sill', Math.min(...o.points.map((p: P2) => +p[1]))); set('head', Math.max(...o.points.map((p: P2) => +p[1]))); }
    }
    if (f.width !== undefined) set('width', r3(width));
    if (f.sill !== undefined) set('sill', f.sill);
    if (f.head !== undefined) set('head', f.head);
  } else for (const k of ['width', 'sill', 'head']) if (o[k] !== undefined) doc.remove([...path, k]);
  if (f.frame !== undefined) set('frame', f.frame === false ? false : null);
  // a covering is a window's: a door or hole drops it
  if (kind === 'open' && o.window_well !== undefined) doc.remove([...path, 'window_well']);   // a window's or a door's (#890)
  if (kind !== 'window') { if (o.covering !== undefined) doc.remove([...path, 'covering']); }
  else if (f.covering === null) set('covering', null);
  else if (f.covering !== undefined) {
    if (!isObj(o.covering)) doc.set([...path, 'covering'], Object.fromEntries(Object.entries(f.covering).filter(([, v]) => v !== null && v !== undefined)));
    else for (const [k, v] of Object.entries(f.covering)) {
      if (v === null) { if (o.covering[k] !== undefined) doc.remove([...path, 'covering', k]); }
      else if (v !== undefined && v !== o.covering[k]) doc.set([...path, 'covering', k], v);
    }
  }
  if (shapeNow !== (o.shape ?? null)) set('shape', shapeNow);
  // a passage keeps standing on the floor when it gets a shape, and has no sill without one (#884)
  if (kind === 'open' && !poly && shapeNow && plainNow && o.sill === undefined && f.sill === undefined) set('sill', 0);
  else if (kind === 'open' && !shapeNow && !plainNow && o.sill === 0 && f.sill === undefined) set('sill', null);
  if (poly) { if (f.points !== undefined && f.points !== null) doc.set([...path, 'points'], res.points); else if (o.shape !== 'polygon') doc.set([...path, 'points'], res.points); }
  else if (o.points !== undefined) doc.remove([...path, 'points']);
  if (f.rise !== undefined && f.rise !== null) {
    if (shapeNow !== 'arch') throw new OpError('rise is the height of an arch (shape arch)', 'rise');
    if (f.rise <= 0) throw new OpError('rise must be more than 0', 'rise');
    set('rise', f.rise);
  } else if (f.rise === null || (o.rise !== undefined && shapeNow !== 'arch')) set('rise', null);
  if (kind !== 'door') { if (o.door !== undefined) doc.remove([...path, 'door']); }
  else {
    const d: Record<string, unknown> = isObj(o.door) ? { ...o.door } : {};
    if (f.door === null) for (const k of Object.keys(d)) delete d[k];
    else for (const [k, v] of Object.entries(f.door ?? {})) { if (v === null) delete d[k]; else d[k] = v; }
    if (oldKind !== 'door' && d.name === undefined) d.name = uniqueDoorName(raw);
    if (f.flip?.includes('hinge')) d.hinge = (d.hinge ?? 'start') === 'start' ? 'end' : 'start';
    if (f.flip?.includes('swing')) {
      const w = house(doc).floors[t.fi].walls[t.wi];
      const cur = String(d.opens ?? (w.angle != null ? 'left' : w.horiz ? 'n' : 'e'));
      d.opens = OPPOSITE[cur] ?? cur;
    }
    if (JSON.stringify(d) !== JSON.stringify(o.door ?? {})) {
      if (Object.keys(d).length) doc.set([...path, 'door'], d); else if (o.door !== undefined) doc.remove([...path, 'door']);
    }
  }
  house(doc);
  return { id: openingSrc(raw, t), offset, width: r3(width), spans: res.spans, ...(res.warnings.length ? { warnings: res.warnings } : {}) };
}

export function deleteOpening(doc: HouseDocument, t: OpeningT, dropRefs = false) {
  const raw = doc.raw();
  const id = openingSrc(raw, t);
  const refs = referenceImpact(raw, { kind: 'opening', floor: fid(raw, t.fi), wall: t.wi, index: t.j }, 'delete');
  if (!dropRefs) refuse(refs, `deleting ${id}`);
  const n = rawOpenings(raw, t).length;
  if (n === 1) doc.remove([...wallPath(t), 'openings']);
  else doc.remove([...wallPath(t), 'openings', t.j]);
  const pins = pinDoors(doc, t.fi, refs, (wi, j) => [wi, j - 1]);
  house(doc);
  return { change: { id, ...(refs.length ? { refs: refs.map(compactRef) } : {}) }, pins };
}

// ---- rooms --------------------------------------------------------------------------------------

export type Shape = { rects: [number, number, number, number][] } | { points: P2[] } | { click: P2 };

function rectOfPolygon(p: P2[]): [number, number, number, number] | null {
  if (p.length !== 4) return null;
  const xs = [...new Set(p.map((q) => q[0]))], ys = [...new Set(p.map((q) => q[1]))];
  if (xs.length !== 2 || ys.length !== 2) return null;
  for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4]; if (a[0] !== b[0] && a[1] !== b[1]) return null; }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function rectPoints(r: number[]): P2[] { return [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]]; }

/** The shape as {rects} or {points}, checked. A click finds the walls round it (centre lines). */
function resolveShape(doc: HouseDocument, fi: number, shape: Shape): { rects: number[][] } | { points: P2[]; rect: number[] | null } {
  if ('click' in shape) {
    const fl = house(doc).floors[fi], walls = [...fl.walls, ...blockWalls(fl.blocks, fl.walls)];   // a solid block is a boundary (#87)
    if (inBlock(fl.blocks, shape.click)) throw new OpError('There is no room here: this spot is inside a solid block.', 'from_click', `no room at ${fmt(shape.click)}: the point is inside a solid block`);
    const e = findEnclosure(walls, shape.click, { ignoreIslands: true });
    if (e.status === 'leak') {
      const l = e.leaks ?? [];
      throw new OpError(`The walls round this spot are not closed: ${l.length ? `there is a gap of ${len(l[0].width)}` : 'there is a gap'}. Close it with a wall first.`, 'from_click', `the walls round ${fmt(shape.click)} leak: ${l.slice(0, 3).map((k) => `gap ${r3(k.width)} m at ${fmt(k.at)} (from ${fmt(k.from)} to ${fmt(k.to)})`).join('; ') || 'no gap found'}. Close it with wall.add`);
    }
    if (e.status !== 'enclosed' || !e.boundary) {
      const why = e.status === 'on-wall' ? 'the point is inside a wall' : e.status === 'exterior' ? 'the point is outside every closed ring of walls' : e.issues.map((i) => i.message).join('; ');
      const human = e.status === 'on-wall' ? 'There is no room here: this spot is on a wall.' : e.status === 'exterior' ? 'There is no room here: this spot is outside every closed ring of walls.' : 'There is no room here: the walls round this spot do not form a closed room.';
      throw new OpError(human, 'from_click', `no room at ${fmt(shape.click)}: ${why}`);
    }
    const pts: P2[] = [];
    // edges under 1 cm (a chimney block touching a wall) are not rooms' edges: the points merge
    for (const b of e.boundary) { const p = rp(b.centreFrom); if (!pts.length || dist(pts.at(-1)!, p) > 0.01) pts.push(p); }
    while (pts.length > 1 && dist(pts[0], pts.at(-1)!) < 0.01) pts.pop();
    // drop straight-through points
    const clean = pts.filter((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
      return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-9;
    });
    return resolveShape(doc, fi, { points: clean });
  }
  if ('rects' in shape) {
    if (!shape.rects.length) throw new OpError('give at least one rect', 'rects');
    const rects = shape.rects.map((r, k) => {
      if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) throw new OpError(`rect ${k + 1} is [x0, y0, x1, y1] in metres`, 'rects');
      const q = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])].map(r3);
      if (q[2] - q[0] < 0.05 || q[3] - q[1] < 0.05) throw new OpError('That room is too small: each side must be at least 5 cm.', 'rects', `rect ${k + 1} is too small (under 5 cm a side)`);
      return q;
    });
    return { rects };
  }
  try {
    const { points } = roomOutline(shape.points.map(rp));
    return { points, rect: rectOfPolygon(points) };
  } catch (e) {
    if (e instanceof RoomGeometryError) throw new OpError(e.message, 'points');
    throw e;
  }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface RoomFields { key?: string; name?: string; material?: string | null; ceiling?: string; area?: string; temperature?: string; humidity?: string; co2?: string; pm25?: string; voc?: string }

export function addRoom(doc: HouseDocument, fi: number, shape: Shape, f: RoomFields = {}) {
  const raw = doc.raw();
  const keys = new Set((raw.floors[fi].rooms ?? []).map((r: any) => String(r?.key)));
  let key = f.key;
  if (key !== undefined) {
    if (!/^[A-Za-z][\w-]{0,40}$/.test(key)) throw new OpError('a room key is a short id: a letter, then letters, digits, _ or -', 'key');
    if (keys.has(key)) throw new OpError(`There is already a room called '${key}' on ${floorLabel(raw, fi)}.`, 'key', `room '${key}' already exists on floor ${fid(raw, fi)}`);
  } else {
    const base = (f.name ?? 'room').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'room';
    const b = /^[a-z]/.test(base) ? base : 'room_' + base;
    key = b;
    for (let i = 2; keys.has(key); i++) key = `${b}_${i}`;
  }
  const s = resolveShape(doc, fi, shape);
  const entry: Record<string, unknown> = { key, name: f.name ?? cap(key.replace(/_/g, ' ')) };
  if ('rects' in s) entry.rects = s.rects; else if (s.rect && 'click' in shape) entry.rects = [s.rect]; else entry.points = s.points;
  if (f.material !== undefined) entry.floor = f.material;
  for (const k of ['ceiling', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc'] as const) if (f[k] !== undefined) entry[k] = f[k];
  const n = (raw.floors[fi].rooms ?? []).length;
  doc.insert(['floors', fi, 'rooms'], n, entry);
  house(doc);
  return { id: key, floor: fid(raw, fi), area: r3(area(s)) };
}
function area(s: { rects: number[][] } | { points: P2[] }): number {
  if ('rects' in s) return s.rects.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0);
  let t = 0; s.points.forEach((p, i) => { const q = s.points[(i + 1) % s.points.length]; t += p[0] * q[1] - q[0] * p[1]; });
  return Math.abs(t) / 2;
}

export function reshapeRoom(doc: HouseDocument, t: RoomT, shape: Shape) {
  const raw = doc.raw();
  const path: Path = ['floors', t.fi, 'rooms', t.ri];
  const room = raw.floors[t.fi].rooms[t.ri];
  const s = resolveShape(doc, t.fi, shape);
  const usesPoints = Array.isArray(room.points) && room.points.length > 0;
  let rects: number[][] | null = null, points: P2[] | null = null;
  if ('rects' in s) { if (usesPoints && s.rects.length === 1) points = rectPoints(s.rects[0]); else rects = s.rects; }
  else if (!usesPoints && s.rect) rects = [s.rect];
  else points = s.points;
  if (rects) { doc.set([...path, 'rects'], rects); if (room.points !== undefined) doc.remove([...path, 'points']); }
  else { doc.set([...path, 'points'], points); if (room.rects !== undefined) doc.remove([...path, 'rects']); }
  house(doc);
  return { id: t.key, area: r3(area(rects ? { rects } : { points: points! })) };
}

export interface SideMove { side: string | number; by: number }
const FACING: Record<string, P2> = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] };

/** Move one or two sides of a room, positive outward (#214): the walls along a side move with it (unless
 *  keepWalls; their straight line as moveWalls keeps it) and the rooms follow; a side without a wall moves
 *  as a line, with the rooms that share it. Both sides are found in the outline as it was. */
export function moveRoomSide(doc: HouseDocument, t: RoomT, sides: SideMove[], keepWalls = false) {
  const raw = doc.raw();
  const room = raw.floors[t.fi].rooms[t.ri];
  const ring = roomRing(room);
  if (!ring) throw new OpError(`${roomLabel(raw.floors[t.fi].rooms?.[t.ri])} is made of pieces that do not form one outline: reshape it first.`, 'room', `room '${t.key}' has rects that make no single outline`);
  const turn = signedArea(ring) < 0 ? -1 : 1;
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length], L = dist(a, b) || 1;
    return { a, b, out: [turn * (b[1] - a[1]) / L, -turn * (b[0] - a[0]) / L] as P2 };
  });
  const taken = new Set<number>();
  const chosen = sides.map(({ side, by }) => {
    let i: number;
    if (typeof side === 'number') {
      if (!Number.isInteger(side) || side < 0 || side >= edges.length) throw new OpError(`side ${side}: room '${t.key}' has edges 0 to ${edges.length - 1}`, 'side');
      i = side;
    } else {
      const f = Object.hasOwn(FACING, side) ? FACING[side] : null;
      if (!f) throw new OpError('side is n, e, s, w or an edge index', 'side');
      const hits = edges.map((e, k) => (e.out[0] * f[0] + e.out[1] * f[1] > 0.999 ? k : -1)).filter((k) => k >= 0);
      if (hits.length !== 1) throw new OpError(`${hits.length ? 'more than one edge' : 'no edge'} of room '${t.key}' faces ${side}: give the edge index`, 'side');
      i = hits[0];
    }
    if (taken.has(i)) throw new OpError('Pick two different sides of the room.', 'sides', 'the two sides are the same edge');
    taken.add(i);
    return { ...edges[i], by: [edges[i].out[0] * by, edges[i].out[1] * by] as P2 };
  });
  const segments = wallSegments(doc, t.fi);
  const open: WallMove[] = [];
  const steps = chosen.map((e) => {
    const wis = keepWalls ? [] : segments.flatMap((w, wi) => (backsEdge({ old: w.line, thickness: w.thickness }, e.a, e.b) ? [wi] : []));
    const add = (p: P2): P2 => [p[0] + e.by[0], p[1] + e.by[1]];
    if (!wis.length) open.push({ old: [e.a, e.b], next: [add(e.a), add(e.b)], thickness: 0 });
    return { wis, by: e.by };
  });
  const moved = new Set<number>();
  for (const s of steps) if (s.wis.length) for (const wi of moveWalls(doc, t.fi, s.wis, s.by, [], true)) moved.add(wi);
  // keepWalls: this room's own lines only. Otherwise the moved walls, and the open sides as lines.
  const changed = keepWalls ? writeRooms(doc, t.fi, open, undefined, t.ri) : writeRooms(doc, t.fi, [...wallMoves(doc, t.fi, segments), ...open]);
  return { id: t.key, walls: [...moved].sort((a, b) => a - b).map((wi) => wallSrc(raw, { fi: t.fi, wi })), rooms: [], ...changed };
}

export function renameRoom(doc: HouseDocument, t: RoomT, name: string) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw new OpError('a name is 1 to 80 characters', 'name');
  doc.set(['floors', t.fi, 'rooms', t.ri, 'name'], name.trim());
  return { id: t.key, name: name.trim() };
}

export function deleteRoom(doc: HouseDocument, t: RoomT, dropRefs = false) {
  const raw = doc.raw();
  const refs = referenceImpact(raw, { kind: 'room', floor: fid(raw, t.fi), key: t.key }, 'delete');
  if (!dropRefs) refuse(refs, `deleting room '${t.key}'`);
  const motion: any[] = raw.floors[t.fi].motion ?? [];
  const drop = motion.map((m, k) => (String(m?.room) === t.key ? k : -1)).filter((k) => k >= 0);
  if (drop.length === motion.length && drop.length) doc.remove(['floors', t.fi, 'motion']);
  else for (const k of drop.reverse()) doc.remove(['floors', t.fi, 'motion', k]);
  doc.remove(['floors', t.fi, 'rooms', t.ri]);
  house(doc);
  return { id: t.key, ...(refs.length ? { refs: refs.map(compactRef) } : {}) };
}

// ---- items (F07) --------------------------------------------------------------------------------
// Furniture, devices, lamps and garden things, named by their uid. A copy is appended to its list, so
// no other item's derived uid changes; deleting one can renumber later derived uids of the same name.

function itemAt(doc: HouseDocument, uid: string): { path: Path; item: any } {
  const hit = doc.findItem(uid);
  if (!hit) throw new OpError('unknown item. Inspect the current revision for IDs', 'id');
  return hit;
}

/** Copy an item to `to` (its centre). An HA entity or sensor is never copied silently: refused unless
 *  dropRefs, which leaves them off the copy. Returns the copy's uid. */
export function copyItem(doc: HouseDocument, uid: string, to: { at: P2 } | { by: P2 }, dropRefs = false, name?: string) {
  const { path, item } = itemAt(doc, uid);
  const refs = referenceImpact(doc.raw(), { kind: 'item', id: uid }, 'copy');
  const blocking = refs.filter((r) => r.blocking);
  if (blocking.length && !dropRefs) {
    throw new OpError(`copying '${uid}' would duplicate ${blocking.map((r) => `${r.ref} (${r.at})`).join(', ')}; pass drop_refs: true to leave them off the copy`, 'drop_refs');
  }
  const lamp = lampPairs(doc.raw()).get(uid)?.lamp;       // a lamp drawn as a model: its light comes too (#545)
  // with dropRefs no binding goes along at any depth (a gate's sensor, entity_down), nor the install history
  const copy: Record<string, any> = dropRefs ? unbound(item, []) : structuredClone(item);
  delete copy.installs;
  if (name !== undefined) copy.name = name;
  for (const r of blocking) delete copy[r.at.slice(r.at.lastIndexOf('.') + 1)];
  if (lamp?.entity && copy.lamp === lamp.entity) delete copy.lamp;      // another lamp is another light
  delete copy.confirmed; delete copy.guessed; delete copy.provenance;   // a copy is a new thing nobody has measured (#362): unmarked
  if (copy.id !== undefined && copy.id !== null && copy.id !== '') {
    const taken = new Set(uids(doc.raw()).values());
    const base = String(copy.id).replace(/_\d+$/, '');
    let n = 2;
    while (taken.has(`${base}_${n}`)) n++;
    copy.id = `${base}_${n}`;
  }
  const list = path.slice(0, -1);
  const n = (doc.get(list) as any[]).length;
  doc.insert(list, n, copy);
  const sec = path[0] === 'site' ? 'site' : String(doc.raw().floors[path[1] as number].id);
  const id = uids(doc.raw()).get(uidKey(sec, String(list[list.length - 1]), n))!;
  const place = Array.isArray(item.at) ? [+item.at[0], +item.at[1]] as P2
    : Array.isArray(item.rect) ? [(item.rect[0] + item.rect[2]) / 2, (item.rect[1] + item.rect[3]) / 2] as P2
    : Array.isArray(item.points) && item.points.length ? [0, 1].map((k) => item.points.reduce((s: number, p: number[]) => s + +p[k], 0) / item.points.length) as P2 : null;
  if (!place) throw new OpError('this item has no position to copy to', 'id');
  const at: P2 = 'at' in to ? to.at : [place[0] + to.by[0], place[1] + to.by[1]];
  doc.moveItem(id, rp(at));
  moveStations(doc, list.concat(n), [at[0] - place[0]!, at[1] - place[1]!]);
  const light = lamp && path[2] === 'furniture' ? copyLight(doc, path[1] as number, lamp, rp(at)) : undefined;
  return { id, from: uid, ...(light ? { light } : {}), ...(blocking.length ? { refs: blocking.map((r) => ({ ...compactRef(r), effect: 'dropped' })) } : {}) };
}

/** A path's stations and widths given as points on the plan (not `at` along the line) move with the copy. */
function moveStations(doc: HouseDocument, path: Path, by: P2) {
  const item = doc.get(path) as Record<string, any>;
  for (const [keys, list] of [[['profile', 'stations'], item.profile?.stations], [['widths'], item.widths]] as const) {
    (Array.isArray(list) ? list : []).forEach((s: any, i: number) => {
      if (Array.isArray(s?.point)) doc.set([...path, ...keys, i, 'point'], rp([s.point[0] + by[0], s.point[1] + by[1]]));
    });
  }
}

/** A light like `lamp` in a copy of the model it is drawn with: no entity, no id of its own. */
function copyLight(doc: HouseDocument, fi: number, lamp: Record<string, any>, at: P2): string {
  const { id: _id, entity: _entity, confirmed: _c, guessed: _g, provenance: _p, ...light } = structuredClone(lamp);
  const n = (doc.raw().floors[fi].lamps ?? []).length;
  doc.insert(['floors', fi, 'lamps'], n, { ...light, points: [[...at, ...lamp.points[0].slice(2)]] });
  return uids(doc.raw()).get(uidKey(String(doc.raw().floors[fi].id), 'lamps', n))!;
}

/** Delete an item; one with an HA entity or sensor needs dropRefs. */
export function deleteItem(doc: HouseDocument, uid: string, dropRefs = false) {
  const { path } = itemAt(doc, uid);
  const refs = referenceImpact(doc.raw(), { kind: 'item', id: uid }, 'delete');
  if (!dropRefs) refuse(refs, `deleting '${uid}'`);
  doc.remove(path);
  return { id: uid, ...(refs.length ? { refs: refs.map(compactRef) } : {}) };
}

// ---- lamps, devices and sensors (#38) -----------------------------------------------------------
// Lamps and devices are items (named by uid, see above); motion and leak sensors are plain entries
// named "<floor>.motion[k]" / "<floor>.leaks[k]". An HA entity may be left out (bound later with the
// HA picker); removing one, or deleting a bound thing, needs dropRefs (referenceImpact for items).

export const LAMP_KINDS = ['ceiling', 'spots', 'pendant', 'chandelier', 'crystal', 'floor', 'table', 'mushroom', 'ball', 'window', 'candles', 'wall', 'lantern', 'bollard', 'string', 'spot', 'strip'] as const;
/** Lamp kinds drawn at `points` (the others stand at `at`). */
export const POINT_LAMPS = ['spots', 'bollard', 'string', 'strip'];
/** Point lamps that are a line: at least two points. */
export const LINE_LAMPS = ['string', 'strip'];
/** Lighting design keys of a lamp (#257; lightingProblem in geom/photometry.ts). `dir` is a strip's. */
export const LAMP_LIGHT_KEYS = ['lumens', 'lm_m', 'kelvin', 'beam', 'profile', 'dir'] as const;
/** Lamp kinds that face a side (`out`). */
export const FACING_LAMPS = ['wall', 'lantern', 'candles'];
/** Lamp kinds that can hold a second, lower light (`entity_down`). */
export const TWO_LIGHT_LAMPS = ['wall', 'lantern'];
export const LAMP_EXTRA_KEYS = ['color', 'sag', 'mesh', 'light', 'entity_down', 'aim', 'h', ...LAMP_LIGHT_KEYS, 'component'] as const;
/** Does a lamp of this kind face a side? A strip does (`dir: out`). */
const faces = (kind: string) => FACING_LAMPS.includes(kind) || kind === 'strip';
export const LIGHT_TYPES = ['POINT', 'SPOT', 'AREA', 'SUN'];
export const DEVICE_KINDS = ['screen', 'speaker', 'running', 'heat', 'fridge', 'meter', 'turntable', 'water', 'charger', 'car', 'lift', 'heatpump', 'mower', 'vacuum', 'slide', 'camera', 'listening', 'access_point', 'router', 'coordinator', 'border_router', 'battery', 'inverter'] as const;
/** The viewer's extra keys of a device (DEVICE_KEYS in geom/furniture.ts) and its paint, which device.add and device.set pass on. */
export const DEVICE_EXTRA_KEYS = ['presence', 'lock', 'navigate', 'tap', 'boost', 'hot_water', 'supply', 'label', 'activity', 'location', 'tilt',
  'alert', 'alert_text', 'steam', 'remaining', 'status', 'lift', 'slide', 'dir', 'charging', 'fov', 'range', 'material', 'facing', 'frame', 'soft', 'metal', 'dark', 'glass', 'component', 'radio', 'height', 'pair', 'role', 'soc', 'power', 'progress', 'tags', 'track', 'detect'] as const;
/** Extra keys whose value is an HA entity id. */
const DEVICE_ENTITY_KEYS = ['presence', 'lock', 'tap', 'boost', 'hot_water', 'supply', 'remaining', 'status', 'soc', 'power', 'progress'];
/** The furniture type a device kind is drawn as, unless it names one. */
export const DEVICE_TYPE: Record<string, string> = { screen: 'tv', speaker: 'speaker', running: 'washer', heat: 'radiator', fridge: 'fridge', car: 'car' };
/** The most sensors shown over one device (`tags`). */
export const MAX_TAGS = 3;
export const SENSOR_KINDS = { motion: 'motion', leak: 'leaks', power: 'power' } as const;
export type SensorKind = keyof typeof SENSOR_KINDS;
export interface SensorT { fi: number; list: 'motion' | 'leaks' | 'power'; k: number }

const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const SIDES4 = ['n', 's', 'e', 'w'];

function entityOf(v: unknown, field = 'entity'): string {
  if (typeof v !== 'string' || !ENTITY.test(v)) throw new OpError(`${field} is an HA entity id like light.kitchen, not ${JSON.stringify(v)}`, field);
  return v;
}
function itemIn(doc: HouseDocument, uid: string, list: 'lamps' | 'devices'): { path: Path; item: any } {
  const hit = itemAt(doc, uid);
  // a device may stand in the garden: site.outdoor with a kind (#126)
  if (list === 'devices' && hit.path[0] === 'site' && hit.path[1] === 'outdoor' && typeof hit.item?.kind === 'string') return hit;
  if (hit.path[0] !== 'floors' || hit.path[2] !== list) throw new OpError(`'${uid}' is not a ${list === 'lamps' ? 'lamp' : 'device'}`, 'id');
  return hit;
}
/** Set or remove (null) keys of an entry, in place. */
function setKeys(doc: HouseDocument, path: Path, item: any, f: Record<string, unknown>) {
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined) continue;
    if (v === null) { if (item[k] !== undefined) doc.remove([...path, k]); }
    else if (JSON.stringify(v) !== JSON.stringify(item[k])) doc.set([...path, k], v);
  }
}
/** An entity being removed from a bound thing needs dropRefs. */
function guardEntity(old: unknown, next: unknown, where: string, dropRefs?: boolean) {
  if (next === null && typeof old === 'string' && old && !dropRefs) {
    throw new OpError(`removing the entity of ${where} would drop ${old} (${where}.entity); pass drop_refs: true to drop it`, 'drop_refs');
  }
}
const uidAt = (doc: HouseDocument, fi: number, list: string, i: number) => uids(doc.raw()).get(uidKey(fid(doc.raw(), fi), list, i))!;

export interface LampFields { kind?: string; at?: P2 | null; points?: number[][] | null; entity?: string | null; z?: number | null; out?: string | null; name?: string | null; watts?: number | null;
  color?: number[] | null; sag?: number | null; mesh?: false | null; light?: string | null; entity_down?: string | null; aim?: number[] | null; h?: number | null;
  lumens?: number | null; lm_m?: number | null; kelvin?: number | null; beam?: number | null; profile?: string | [number, number][] | null; dir?: string | null;
  component?: string | null }

const r3a = (p: number[]) => p.map(r3);

function lampChecks(f: LampFields) {
  for (const k of LAMP_LIGHT_KEYS) {
    const why = lightingProblem({ [k]: f[k] });
    if (why) throw new OpError(why, k);
  }
  if (f.kind !== undefined && !(LAMP_KINDS as readonly string[]).includes(f.kind)) throw new OpError(`kind is one of ${LAMP_KINDS.join(', ')}`, 'kind');
  if (f.entity !== undefined && f.entity !== null) entityOf(f.entity);
  if (f.entity_down !== undefined && f.entity_down !== null) entityOf(f.entity_down, 'entity_down');
  if (f.color !== undefined && f.color !== null && !(Array.isArray(f.color) && f.color.length === 3 && f.color.every((v) => typeof v === 'number' && v >= 0 && v <= 1))) throw new OpError('color is [r, g, b], each 0 to 1', 'color');
  if (f.aim !== undefined && f.aim !== null && !(Array.isArray(f.aim) && f.aim.length === 3 && f.aim.every((v) => typeof v === 'number' && Number.isFinite(v)) && f.aim.some((v) => v !== 0))) throw new OpError('aim is the direction it shines, [x, y, z] (z up), not all zero', 'aim');
  if (f.sag !== undefined && f.sag !== null && !(typeof f.sag === 'number' && f.sag >= 0 && f.sag <= 3)) throw new OpError('sag is how far a string hangs between its points, 0 to 3 m', 'sag');
  if (f.h !== undefined && f.h !== null && !(typeof f.h === 'number' && f.h > 0 && f.h <= 5)) throw new OpError('h is a height in metres', 'h');
  if (f.mesh !== undefined && f.mesh !== null && f.mesh !== false) throw new OpError('mesh is false (only the light, no fitting) or null', 'mesh');
  if (f.light !== undefined && f.light !== null && !LIGHT_TYPES.includes(f.light)) throw new OpError(`light is one of ${LIGHT_TYPES.join(', ')}`, 'light');
  if (f.points) for (const p of f.points) if (!Array.isArray(p) || ![2, 3].includes(p.length) || !p.every(Number.isFinite)) throw new OpError('points are [x, y] or [x, y, z] in metres', 'points');
  if (f.out !== undefined && f.out !== null && !SIDES4.includes(f.out)) throw new OpError('out is the side it faces: n, s, e or w', 'out');
  if (f.name !== undefined && f.name !== null && (typeof f.name !== 'string' || !f.name.trim())) throw new OpError('name must be a non-empty string', 'name');
}

/** A lamp's or device's `component` (#222): a lamp component for a lamp, one for its type (or none) for a device. */
function itemComponent(doc: HouseDocument, comp: unknown, type: string) {
  if (comp === undefined || comp === null) return;
  const why = componentProblem(doc.raw(), comp, type);
  if (why) throw new OpError(why, 'component');
}
/** The keys a lamp or device takes from its component (#222), {} without one. */
const componentKeys = (doc: HouseDocument, comp: unknown): Record<string, any> => (typeof comp === 'string' ? resolveComponents(doc.raw().components).defs[comp] ?? {} : {});

export function addLamp(doc: HouseDocument, fi: number, f: LampFields & { kind?: string }) {
  lampChecks(f);
  itemComponent(doc, f.component, 'lamp');
  const lightOnly = f.mesh === false;
  const kind = f.kind ?? (lightOnly ? undefined : componentKeys(doc, f.component).kind ?? '');
  if (!lightOnly && !kind) throw new OpError('give a kind', 'kind');
  const pts = lightOnly || POINT_LAMPS.includes(kind!);
  if (pts && (!f.points || !f.points.length)) throw new OpError(lightOnly ? 'a light-only lamp takes points: [[x, y, z], ...]' : `a ${kind} lamp takes points: [[x, y], ...]`, 'points');
  if (!pts && !f.at) throw new OpError(`a ${kind} lamp takes at: [x, y]`, 'at');
  if (kind === 'string' && f.points!.length < 2) throw new OpError('a string of lights hangs between two or more points', 'points');
  if (kind === 'strip' && f.points!.length < 2) throw new OpError('a strip runs along two or more points', 'points');
  if (f.dir && kind !== 'strip') throw new OpError('only a strip has a dir', 'dir');
  if (f.entity_down && !lightOnly && !TWO_LIGHT_LAMPS.includes(kind!)) throw new OpError(`only ${TWO_LIGHT_LAMPS.join(' and ')} lamps hold two lights (entity_down)`, 'entity_down');
  if (f.entity_down && lightOnly) throw new OpError('a light-only lamp is one light: add a second lamp', 'entity_down');
  if (f.sag !== undefined && f.sag !== null && kind !== 'string') throw new OpError('only a string of lights has a sag', 'sag');
  const e: Record<string, unknown> = {};
  if (f.entity) e.entity = f.entity;
  if (f.entity_down) e.entity_down = f.entity_down;
  if (f.component) e.component = f.component;
  if (kind && kind !== componentKeys(doc, f.component).kind) e.kind = kind;
  if (lightOnly) e.mesh = false;
  if (pts) e.points = f.points!.map(r3a); else e.at = rp(f.at!);
  if (f.z !== undefined && f.z !== null) e.z = r3(f.z);
  if (f.out && kind && faces(kind)) e.out = f.out;
  if (f.name) e.name = f.name;
  if (f.watts !== undefined && f.watts !== null) e.watts = f.watts;
  if (f.color) e.color = r3a(f.color);
  if (f.sag !== undefined && f.sag !== null) e.sag = r3(f.sag);
  if (f.light) e.light = f.light;
  if (f.aim) e.aim = r3a(f.aim);
  if (f.h !== undefined && f.h !== null) e.h = r3(f.h);
  for (const k of LAMP_LIGHT_KEYS) if (f[k] !== undefined && f[k] !== null) e[k] = f[k];
  const n = ((doc.raw().floors[fi].lamps ?? []) as unknown[]).length;
  doc.insert(['floors', fi, 'lamps'], n, e);
  return { id: uidAt(doc, fi, 'lamps', n) };
}

export function setLamp(doc: HouseDocument, uid: string, f: LampFields & { dropRefs?: boolean }) {
  lampChecks(f);
  const { path, item } = itemIn(doc, uid, 'lamps');
  guardEntity(item.entity, f.entity, uid, f.dropRefs);
  itemComponent(doc, f.component, 'lamp');
  const kind = f.kind ?? item.kind ?? componentKeys(doc, f.component === undefined ? item.component : f.component).kind ?? 'ceiling';
  const next: Record<string, unknown> = { kind: f.kind, entity: f.entity, z: f.z === null ? null : f.z === undefined ? undefined : r3(f.z), out: f.out, name: f.name, watts: f.watts,
    entity_down: f.entity_down, color: f.color ? r3a(f.color) : f.color, sag: f.sag === null || f.sag === undefined ? f.sag : r3(f.sag), light: f.light, aim: f.aim ? r3a(f.aim) : f.aim,
    h: f.h === null || f.h === undefined ? f.h : r3(f.h), mesh: f.mesh, component: f.component };
  for (const k of LAMP_LIGHT_KEYS) next[k] = f[k];
  if (f.dir && kind !== 'strip') throw new OpError('only a strip has a dir', 'dir');
  if (kind !== 'strip' && item.dir !== undefined) next.dir = null;
  const wasPts = Array.isArray(item.points) && !Array.isArray(item.at);
  const lightOnly = f.mesh === undefined ? item.mesh === false : f.mesh === false;
  if (f.entity_down && !lightOnly && !TWO_LIGHT_LAMPS.includes(kind)) throw new OpError(`only ${TWO_LIGHT_LAMPS.join(' and ')} lamps hold two lights (entity_down)`, 'entity_down');
  if (f.sag !== undefined && f.sag !== null && kind !== 'string') throw new OpError('only a string of lights has a sag', 'sag');
  if (lightOnly) {
    if (f.points) next.points = f.points.map(r3a);
    else if (f.mesh === false && !Array.isArray(item.points)) {
      if (!Array.isArray(item.at)) throw new OpError('a light-only lamp takes points: [[x, y, z], ...]', 'points');
      next.points = [[...item.at, ...(item.z !== undefined ? [Number(item.z)] : [])]];
    }
    if (f.mesh === false) { next.kind = null; next.at = null; next.out = null; }
  } else if (f.mesh === null && item.mesh === false && !f.kind) throw new OpError('give the kind of fitting it gets back', 'kind');
  else if (POINT_LAMPS.includes(kind)) {
    if (f.points) next.points = f.points.map(r3a);
    else if (f.at) next.points = [rp(f.at)];
    else if (!wasPts && Array.isArray(item.at)) next.points = [rp(item.at)];
    const points = next.points ?? item.points;
    if (!Array.isArray(points) || points.length < (LINE_LAMPS.includes(kind) ? 2 : 1)) throw new OpError(kind === 'string' ? 'a string of lights needs at least two points' : kind === 'strip' ? 'a strip needs at least two points' : 'a lamp needs at least one point', 'points');
    if (next.points) next.at = null;
  } else {
    if (f.at) next.at = rp(f.at);
    else if (wasPts && item.points.length) next.at = rp(item.points[0]);
    if (next.at) next.points = null;
  }
  if (!faces(kind) && f.out === undefined && item.out !== undefined) next.out = null;
  // keys in a readable order: the new ones go after the old
  setKeys(doc, path, item, next);
  const i = path[3] as number;
  return { id: uidAt(doc, path[1] as number, 'lamps', i), from: uid };
}

export function deleteLamp(doc: HouseDocument, uid: string, dropRefs = false) {
  itemIn(doc, uid, 'lamps');
  return deleteItem(doc, uid, dropRefs);
}

export interface DeviceFields { kind?: string; type?: string; model?: string | null; at?: P2; rot?: number | null; entity?: string | null; z?: number | null; name?: string | null; size?: number[] | null;
  extra?: Record<string, unknown> }

function deviceChecks(f: DeviceFields) {
  if (f.kind !== undefined && !(DEVICE_KINDS as readonly string[]).includes(f.kind)) throw new OpError(`kind is one of ${DEVICE_KINDS.join(', ')}`, 'kind');
  if (f.type !== undefined && (typeof f.type !== 'string' || !/^[a-z_]+$/.test(f.type))) throw new OpError('type is a furniture type like tv, speaker or washer', 'type');
  if (f.model !== undefined && f.model !== null) {
    if (typeof f.model !== 'string' || !f.model.trim()) throw new OpError('model is lib:<id> or a .glb path relative to the house file', 'model');
    if (f.model.startsWith('lib:') && !(modelIndex.models as { model: string }[]).some((m) => m.model === f.model)) throw new OpError(`there is no library model '${f.model}' (see \`library list\`)`, 'model');
  }
  if (f.entity !== undefined && f.entity !== null) entityOf(f.entity);
  if (f.size !== undefined && f.size !== null && (!Array.isArray(f.size) || f.size.length !== 3 || !f.size.every((v) => Number.isFinite(v) && v > 0))) throw new OpError('size is [width, depth, height] in metres', 'size');
  for (const [k, v] of Object.entries(f.extra ?? {})) {
    if (!(DEVICE_EXTRA_KEYS as readonly string[]).includes(k)) throw new OpError(`a device has no key ${k}`, k);
    if (v === null || v === undefined) continue;
    if (DEVICE_ENTITY_KEYS.includes(k)) entityOf(v, k);
    if (k === 'alert') {
      if (typeof v === 'string') entityOf(v, k);
      else if (isObj(v)) for (const e of Object.keys(v)) entityOf(e, k);
      else throw new OpError('alert is an entity id or {entity: text, ...}', k);
    }
    if (k === 'detect') { const p = detectProblem(v); if (p) throw new OpError(p, k); }   // #969
    if (['slide', 'lift'].includes(k) && typeof v !== 'number') throw new OpError(`${k} is how far it moves, in metres`, k);
    if (k === 'tags') {
      if (!Array.isArray(v) || v.length > MAX_TAGS || !v.every((x) => isObj(x) && Object.keys(x).every((n) => n === 'entity' || n === 'label') && (x.label === undefined || typeof x.label === 'string'))) throw new OpError(`tags is a list of at most ${MAX_TAGS} {entity, label}`, k);
      for (const x of v) entityOf((x as { entity?: unknown }).entity, k);
    }
    if (k === 'radio') { const rp = deviceRadioProblem(v); if (rp) throw new OpError(rp, k); }   // #589
    if (k === 'track') { const tp = trackProblem(v, f.kind); if (tp) throw new OpError(tp, k); }   // #948
  }
}

/** `fi` is a floor index, or 'site': a garden device (site.outdoor, #126). */
export function addDevice(doc: HouseDocument, fi: number | 'site', f: DeviceFields & { kind: string; at: P2 }) {
  deviceChecks(f);
  if (f.model?.startsWith(HOUSE_MODEL)) houseModel(doc.raw(), f.model);
  const extra = cameraExtra(f.extra, f.kind);
  const e: Record<string, unknown> = { type: f.type ?? componentKeys(doc, f.extra?.component).type ?? DEVICE_TYPE[f.kind] ?? 'box', kind: f.kind };
  itemComponent(doc, f.extra?.component, e.type as string);
  if (f.model) e.model = f.model;
  if (f.entity) e.entity = f.entity;
  if (f.name) e.name = f.name;
  e.at = rp(f.at);
  if (f.rot) e.rot = f.rot;
  if (f.size) e.size = f.size.map(r3);
  if (f.z !== undefined && f.z !== null) e.z = r3(f.z);
  for (const [k, v] of Object.entries(extra ?? {})) if (v !== null && v !== undefined) e[k] = v;
  if (fi === 'site') {
    if (!isObj(doc.raw().site)) doc.set(['site'], {});
    if (!Array.isArray(doc.raw().site.outdoor)) doc.set(['site', 'outdoor'], []);
    const n = doc.raw().site.outdoor.length;
    doc.insert(['site', 'outdoor'], n, e);
    return { id: uids(doc.raw()).get(uidKey('site', 'outdoor', n))! };
  }
  const n = ((doc.raw().floors[fi].devices ?? []) as unknown[]).length;
  doc.insert(['floors', fi, 'devices'], n, e);
  return { id: uidAt(doc, fi, 'devices', n) };
}

export function setDevice(doc: HouseDocument, uid: string, f: DeviceFields & { dropRefs?: boolean }) {
  deviceChecks(f);
  if (f.model?.startsWith(HOUSE_MODEL)) houseModel(doc.raw(), f.model);
  const { path, item } = itemIn(doc, uid, 'devices');
  guardEntity(item.entity, f.entity, uid, f.dropRefs);
  itemComponent(doc, f.extra?.component, f.type ?? item.type ?? 'box');
  const extra = cameraExtra(f.extra, f.kind ?? item.kind);
  if (extra?.track) { const tp = trackProblem(extra.track, f.kind ?? item.kind ?? null); if (tp) throw new OpError(tp, 'track'); }   // #948
  setKeys(doc, path, item, { type: f.type, model: f.model, kind: f.kind, entity: f.entity, name: f.name, at: f.at ? rp(f.at) : undefined, rot: f.rot, size: f.size, z: f.z === null || f.z === undefined ? f.z : r3(f.z), ...extra });
  if (path[0] === 'site') return { id: uids(doc.raw()).get(uidKey('site', 'outdoor', path[2] as number))!, from: uid };
  return { id: uidAt(doc, path[1] as number, 'devices', path[3] as number), from: uid };
}

export function deleteDevice(doc: HouseDocument, uid: string, dropRefs = false) {
  itemIn(doc, uid, 'devices');
  return deleteItem(doc, uid, dropRefs);
}

export const sensorSrc = (raw: any, t: SensorT) => `${fid(raw, t.fi)}.${t.list}[${t.k}]`;
export const SENSOR_REF = /^([^.\s]+)\.(motion|leaks|power)\[(\d+)\]$/;

export function parseSensorRef(raw: any, s: string, field = 'sensor'): SensorT {
  const m = SENSOR_REF.exec(s);
  if (!m) throw new OpError(`expected a sensor like "main.motion[0]", "main.leaks[0]" or "main.power[0]", not '${s}'`, field);
  const fi = floorIndex(raw, m[1]), list = m[2] as SensorT['list'], k = Number(m[3]);
  if (!isObj(raw.floors[fi][list]?.[k])) throw new OpError(`there is no sensor ${s}`, field);
  return { fi, list, k };
}

/** The room key under a floor point, or null. */
function roomKeyAt(doc: HouseDocument, fi: number, at: P2): string | null {
  const f = house(doc).floors[fi];
  const r = roomAt({ rooms: f.rooms }, at);
  return r ? String(r.key) : null;
}

export const POWER_KINDS = ['heat', 'water', 'car', 'appliance', 'cold'];
export interface SensorFields { label?: string | null; kind?: string | null; entity?: string | null; at?: P2 | null; room?: string; z?: number | null; fov?: number | null; range?: number | null; facing?: number | null; targets?: unknown; zones?: unknown }
/** Motion sensor technologies (the coverage planner's defaults differ, core/coverage.ts). */
export const MOTION_KINDS = ['pir', 'mmwave', 'presence'];
const VIEW_KEYS = ['fov', 'range', 'facing'] as const;
/** A sensor's or camera's field of view (degrees), range (metres) and direction (degrees ccw from east), checked; null and undefined pass. */
function viewValue(key: (typeof VIEW_KEYS)[number], v: unknown): number | null | undefined {
  if (v === undefined || v === null) return v;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new OpError(`${key} is a number`, key);
  if (key === 'fov' && !(v > 0 && v <= 360)) throw new OpError('fov is the field of view, over 0 to 360 degrees', key);
  if (key === 'range' && !(v > 0 && v <= 100)) throw new OpError('range is how far it sees, over 0 to 100 m', key);
  return r3(key === 'facing' ? ((v % 360) + 360) % 360 : v);
}
/** The view keys of a motion entry; refused on a leak or power sensor. */
function viewFields(list: SensorT['list'], f: SensorFields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of VIEW_KEYS) {
    if (f[k] === undefined) continue;
    if (list !== 'motion') throw new OpError(`only a motion sensor or a camera has ${k}`, k);
    out[k] = viewValue(k, f[k]);
  }
  for (const k of ['targets', 'zones'] as const) {       // a radar's (#967); null or an empty list removes
    const v = f[k];
    if (v === undefined) continue;
    if (list !== 'motion') throw new OpError(`only a motion sensor has ${k}`, k);
    const why = v === null ? null : radarListProblem(k, v);
    if (why) throw new OpError(why, k);
    out[k] = v === null || !(v as unknown[]).length ? null : v;
  }
  return out;
}
/** The audio planner's keys (core/audio.ts): where the sound is above the floor, a stereo pair's id and the side. */
const AUDIO_KEYS: Record<string, (v: unknown) => boolean> = {
  height: (v) => typeof v === 'number' && v >= 0 && v <= 10,
  pair: (v) => typeof v === 'string' && !!v.trim(),
  role: (v) => (ROLES as readonly unknown[]).includes(v),
};
/** fov and range belong to a camera, a numeric facing also to a speaker or a listening position; n/s/e/w turns a model. */
function cameraExtra(extra: Record<string, unknown> | undefined, kind: unknown): Record<string, unknown> | undefined {
  if (!extra) return extra;
  const out = { ...extra };
  if (out.detect != null && kind !== 'camera') throw new OpError('only a camera takes detect', 'detect');
  for (const [k, ok] of Object.entries(AUDIO_KEYS)) {
    const v = out[k];
    if (v === undefined || v === null) continue;
    if (kind !== 'speaker' && (kind !== 'listening' || k !== 'height')) throw new OpError(`only a speaker${k === 'height' ? ' or a listening position' : ''} takes ${k}`, k);
    if (!ok(v)) throw new OpError(k === 'height' ? 'height is metres above the floor, 0 to 10' : k === 'role' ? `role is one of ${ROLES.join(', ')}` : 'pair is a name both speakers share', k);
  }
  for (const k of VIEW_KEYS) {
    const v = out[k];
    if (v === undefined || v === null) continue;
    if (k === 'facing' && typeof v === 'string') {
      if (!SIDES4.includes(v)) throw new OpError('facing is n, s, e or w, or for a camera degrees from east', k);
      continue;
    }
    if (kind !== 'camera' && !(k === 'facing' && (kind === 'speaker' || kind === 'listening'))) throw new OpError(`only a camera or a motion sensor takes ${k} in numbers`, k);
    out[k] = viewValue(k, v);
  }
  return out;
}

export function addSensor(doc: HouseDocument, fi: number, kind: SensorKind, f: SensorFields) {
  if (!Object.hasOwn(SENSOR_KINDS, kind)) throw new OpError('kind is motion, leak or power', 'kind');
  if (f.entity !== undefined && f.entity !== null) entityOf(f.entity);
  const list = SENSOR_KINDS[kind];
  const e: Record<string, unknown> = {};
  if (f.entity) e[kind === 'power' ? 'sensor' : 'entity'] = f.entity;
  const view = viewFields(list, f);
  if (kind === 'motion') {
    const room = f.room ?? (f.at ? roomKeyAt(doc, fi, f.at) : null);
    if (!room) throw new OpError(f.at ? `no room at ${fmt(f.at)}: a motion sensor belongs to a room (draw the room first, or give room)` : 'give at or room', f.at ? 'at' : 'room');
    if (!(doc.raw().floors[fi].rooms ?? []).some((r: any) => String(r?.key) === room)) throw new OpError(`there is no room '${room}' on floor ${fid(doc.raw(), fi)}`, 'room');
    e.room = room;
    if (f.at) e.at = rp(f.at);
    if (f.z !== undefined && f.z !== null) e.z = r3(f.z);
    for (const [k, v] of Object.entries(view)) if (v !== null) e[k] = v;
  } else {
    if (!f.at) throw new OpError('give at: [x, y]', 'at');
    e.at = rp(f.at);
    if (kind === 'power' && f.z != null) e.at = [...rp(f.at), r3(f.z)];
    if (kind === 'power' && f.label) e.label = f.label;
    else if (f.label) throw new OpError('only a power sensor has a label', 'label');
  }
  const k = ((doc.raw().floors[fi][list] ?? []) as unknown[]).length;
  doc.insert(['floors', fi, list], k, e);
  const t: SensorT = { fi, list, k };
  return { t, change: { id: sensorSrc(doc.raw(), t), ...(e.room ? { room: e.room } : {}) } };
}

export function setSensor(doc: HouseDocument, t: SensorT, f: SensorFields & { dropRefs?: boolean }) {
  const path: Path = ['floors', t.fi, t.list, t.k];
  const item: any = doc.get(path);
  const src = sensorSrc(doc.raw(), t);
  if (f.entity !== undefined && f.entity !== null) entityOf(f.entity);
  const key = t.list === 'power' ? 'sensor' : 'entity';
  guardEntity(item[key], f.entity, src, f.dropRefs);
  if (t.list === 'leaks' && f.at === null) throw new OpError('a leak sensor needs at', 'at');
  if (t.list === 'leaks' && (f.room !== undefined || f.z !== undefined)) throw new OpError('a leak sensor lies on the floor: it takes entity and at', f.room !== undefined ? 'room' : 'z');
  const next: Record<string, unknown> = { [key]: f.entity, at: f.at ? rp(f.at) : f.at, ...viewFields(t.list, f) };
  if (t.list === 'motion') {
    // moved into another room: the room follows (an explicit room wins)
    let room = f.room;
    if (room === undefined && f.at) room = roomKeyAt(doc, t.fi, f.at) ?? undefined;
    if (room !== undefined && !(doc.raw().floors[t.fi].rooms ?? []).some((r: any) => String(r?.key) === room)) throw new OpError(`there is no room '${room}' on floor ${fid(doc.raw(), t.fi)}`, 'room');
    next.room = room;
    next.z = f.z === null || f.z === undefined ? f.z : r3(f.z);
    if (f.kind !== undefined && f.kind !== null && !MOTION_KINDS.includes(f.kind)) throw new OpError(`a motion sensor's kind is ${MOTION_KINDS.join(', ')}`, 'kind');
    next.kind = f.kind;
  }
  if (t.list !== 'power' && f.label !== undefined) throw new OpError('only a power sensor has a label', 'label');
  if (t.list === 'power') {
    if (f.kind !== undefined && !POWER_KINDS.includes(f.kind!)) throw new OpError('unknown power sensor kind', 'kind');
    next.kind = f.kind;
    next.label = f.label;
    if (f.at || f.z !== undefined) {
      const xy = f.at ? rp(f.at) : item.at.slice(0, 2);
      const z = f.z === undefined ? item.at?.[2] : f.z;
      next.at = z == null ? xy : [...xy, r3(z)];
    }
  }
  setKeys(doc, path, item, next);
  return { id: src, ...(next.room ? { room: next.room } : {}) };
}

export function deleteSensor(doc: HouseDocument, t: SensorT, dropRefs = false) {
  const path: Path = ['floors', t.fi, t.list, t.k];
  const item: any = doc.get(path);
  const src = sensorSrc(doc.raw(), t);
  const key = t.list === 'power' ? 'sensor' : 'entity';
  const refs: RefImpact[] = typeof item?.[key] === 'string' && item[key]
    ? [{ kind: 'sensor', ref: item[key], at: `${src}.${key}`, effect: 'dropped', blocking: true }] : [];
  if (!dropRefs) refuse(refs, `deleting ${src}`);
  doc.remove(path);
  return { id: src, ...(refs.length ? { refs: refs.map(compactRef) } : {}) };
}

/** `move` for a sensor: to `at` (a motion sensor's room follows). */
export function moveSensor(doc: HouseDocument, t: SensorT, at: P2) {
  return setSensor(doc, t, { at });
}

// ---- house and floors ---------------------------------------------------------------------------

export function initHouse(doc: HouseDocument, name: string) {
  const raw = doc.raw();
  if (raw.house !== undefined || raw.floors !== undefined) throw new OpError('house.init is for an empty file; this one already has a house', 'op');
  if (typeof name !== 'string' || !name.trim()) throw new OpError('give the house a name', 'name');
  doc.set(['format'], 1);
  doc.set(['house'], name.trim());
  return { id: 'house', name: name.trim() };
}

export function addFloor(doc: HouseDocument, f: { id: string; z?: number; height?: number; name?: string; facade?: string | false }) {
  const raw = doc.raw();
  const floors: any[] = Array.isArray(raw.floors) ? raw.floors : [];
  const reserved = typeof f.id === 'string' ? floorIdProblem(f.id) : null;
  if (reserved) throw new OpError(reserved, 'id');
  if (typeof f.id !== 'string' || !/^[A-Za-z][\w-]{0,40}$/.test(f.id)) throw new OpError('a floor id is a short id: a letter, then letters, digits, _ or -', 'id');
  if (floors.some((x) => String(x?.id) === f.id)) throw new OpError(`There is already a floor called '${f.id}'.`, 'id');
  const lk = roofLevelIndex(raw), at = lk >= 0 ? lk : floors.length;   // under the roof level, which stays last (#368)
  let z = f.z;
  if (z === undefined) {
    const last = floors[at - 1];
    z = last ? r3((+last.z || 0) + (+(last.height ?? raw.defaults?.height ?? DEFAULTS.height))) : 0;
  }
  const entry: Record<string, unknown> = { id: f.id };
  if (f.name !== undefined) entry.name = f.name;
  entry.z = z;
  if (f.height !== undefined) entry.height = f.height;
  // the outer walls look like those of the house's floor under it (#600), else the one over it
  const own = floors.filter((x, i) => i !== lk && x && !x.building).sort((a, b) => (+a.z || 0) - (+b.z || 0));
  const next = [...own].reverse().find((x) => (+x.z || 0) < z!) ?? own[0];
  const facade = f.facade !== undefined ? f.facade : next?.facade;
  if (facade !== undefined && facade !== null) entry.facade = facade;
  if (f.facade === undefined && next?.corner_boards != null) entry.corner_boards = structuredClone(next.corner_boards);   // #885
  // inserted with a list so it is written as a block map; the list goes again
  doc.insert(['floors'], at, { ...entry, walls: [{ x: 0 }] });
  doc.remove(['floors', at, 'walls']);
  return { id: f.id, z };
}

export { HouseError };
