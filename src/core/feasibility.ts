// Renovation feasibility assistant (H7, #266), first slice. Combines D2 spatial queries (free area, clearances, wall
// graph) with D1 edit ops: each check answers "does it fit?" with evidence (measured distances, element ids) and, when
// it does, the edit ops that would do it. Nothing here writes: the ops are PROPOSED, in the same plain op form the
// edit system runs, so a caller can stage them or later wrap them as an alternative.
//
// Checks: `checkIsland` (a free-standing island with working clearance) and `checkWidenDoor` (a wider opening).
// The layout checks (door swings, seating, appliances, windows) are in feasibility-checks.ts, layouts that reuse a
// room's furniture in layout-suggest.ts. Not yet: structure/load-bearing (see docs/agent-guide.md, "Renovation feasibility").
import type { Floor, House, P2 } from './spec.ts';
import { loadHouse, problemText } from './index.ts';
import { parseOpeningRef } from './edit-ops.ts';
import { stageCommands } from '../app/commands.ts';
import type { EditCommand } from '../app/commands.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { floorScene, footprint, penetration, polyDistance, rotatedRect, TOL, type Poly } from '../geom/clearance.ts';
import { openPassages } from '../geom/spatial.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { DEFAULT_LIMITS, openingSpan, resolveOpening, solidSpans, wallFrame } from '../geom/openings.ts';
import { wallSegment, wallId } from '../geom/wall-graph.ts';
import { doorConflicts, type DoorConflict } from './feasibility-checks.ts';
import { openingOrder } from './file-places.ts';
import { plannedHouse, statesOf } from './part-states.ts';

export type FeasibilityCode = 'invalid_input' | 'not_found' | 'ambiguous';
export class FeasibilityError extends Error {
  constructor(readonly code: FeasibilityCode, message: string, readonly candidates?: string[]) { super(message); }
}
const fail = (code: FeasibilityCode, message: string, candidates?: string[]): never => { throw new FeasibilityError(code, message, candidates); };
/** Exit status per error code (as `semantic`: 2 invalid, 4 not found, 5 ambiguous); an infeasible answer is exit 6. */
export const FEASIBILITY_EXIT: Record<FeasibilityCode, number> = { invalid_input: 2, not_found: 4, ambiguous: 5 };
export const INFEASIBLE_EXIT = 6;

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;

function load(source: string): { house: House; raw: any } {
  const loaded = loadHouse(source, { lenient: true });
  if (loaded.problems.length) fail('invalid_input', `the house does not load: ${problemText(loaded.problems)}`);
  return { house: loaded.house, raw: loaded.document.raw() };
}

// ---- island ---------------------------------------------------------------------------------------------------------

export interface IslandOptions {
  /** room key, `floor/key`, or name */
  room: string;
  floor?: string;
  /** island width (x at rot 0) and depth, metres */
  size: [number, number];
  /** clear space along the island's two long sides (working aisles), metres. Default 1.1. */
  clearance?: number;
  /** clear space past its two ends, metres. Default: the same as `clearance` (all round). */
  endClearance?: number;
  /** candidate spacing, metres. Default 0.05 (0.1 for a very large room) */
  grid?: number;
  /** placements returned. Default 5 */
  limit?: number;
  /** island height for the proposed item. Default 0.91 */
  height?: number;
}

export interface Neighbour { id: string; kind: string; gap: number }
export interface IslandPlacement {
  at: P2; rot: number;
  /** slack beyond the required clearances: how much more clearance (every side) it would still keep, metres */
  margin: number;
  /** nearest obstacles with the measured gap from the island's footprint */
  nearest: Neighbour[];
}
export interface IslandAxis { axis: 'x' | 'y'; required: number; free: number; short: number; limitedBy: Neighbour[] }
export interface IslandResult {
  check: 'island';
  feasible: boolean;
  room: { floor: string; key: string; name: string; area: number };
  island: { size: [number, number]; clearance: number; endClearance: number };
  summary: string;
  count: number;
  byRot: { rot: number; count: number; min?: P2; max?: P2 }[];
  /** ranked by margin, best first (feasible only) */
  placements: IslandPlacement[];
  evidence: {
    /** the free floor's extent (room less walls, furniture and door swing zones): metres */
    free: { width: number; depth: number; min: P2; max: P2 };
    /** per orientation: needed span vs free span on each axis (infeasible: where it falls short) */
    orientations: { rot: number; axes: IslandAxis[] }[];
    /** infeasible: the largest long-side clearance an island of this size would still get, and what limits it */
    bestAchievable?: { clearance: number; endClearance: number; at: P2; rot: number; limitedBy: Neighbour[] };
  };
  /** proposed, not applied: item.add of the best placement */
  ops: EditCommand[];
  assumptions: string[];
}

interface Obstacle { id: string; kind: string; poly: Poly }

export function findRoomRef(house: House, name: string, floorId?: string): { floor: Floor; key: string; roomName: string; geom: RoomGeometry } {
  let key = name, fl = floorId;
  if (name.includes('/')) [fl, key] = name.split('/');
  const hits: { floor: Floor; key: string; roomName: string; geom: RoomGeometry }[] = [];
  const all: string[] = [];
  for (const f of house.floors) for (const r of f.rooms) {
    all.push(`${f.id}/${r.key}`);
    if (fl && f.id !== fl) continue;
    if (r.key === key || r.name.toLowerCase() === key.toLowerCase()) {
      try { hits.push({ floor: f, key: r.key, roomName: r.name, geom: roomGeometry(r) }); } catch { /* invalid outline */ }
    }
  }
  if (!hits.length) fail('not_found', `no room ${name}. Rooms: ${all.join(', ') || 'none'}`, all);
  if (hits.length > 1) fail('ambiguous', `${name} matches ${hits.length} rooms: give floor/key`, hits.map(h => `${h.floor.id}/${h.key}`));
  return hits[0];
}

export function checkIsland(source: string, o: IslandOptions): IslandResult {
  const house = plannedHouse(load(source).house);      // as planned (#935)
  const [w, d] = o.size;
  if (!(w > 0 && d > 0) || !Number.isFinite(w + d)) fail('invalid_input', 'size must be two positive numbers, metres (e.g. 2.0x0.9)');
  const c = o.clearance ?? 1.1;
  const ce = o.endClearance ?? c;
  if (!(c >= 0) || !(ce >= 0) || !Number.isFinite(c + ce)) fail('invalid_input', 'clearances must be >= 0');
  const ref = findRoomRef(house, o.room, o.floor);
  const sc = floorScene(ref.floor, { nominal, models: house.models });
  const room = ref.geom;

  const obstacles: Obstacle[] = [];
  sc.pieces.forEach(p => obstacles.push({ id: p.wall.id, kind: 'wall', poly: p.body }));
  for (const b of sc.bodies) if (!b.covering && b.z0 < 0.9) for (const poly of footprint(b)) obstacles.push({ id: b.id, kind: b.kind, poly });   // a U-shaped sofa's pieces
  for (const z of sc.doors) { obstacles.push({ id: `${z.id}:swing`, kind: 'door-swing', poly: z.swing }); obstacles.push({ id: `${z.id}:passage`, kind: 'door-passage', poly: z.passage }); }
  for (const p of openPassages(ref.floor)) obstacles.push({ id: p.id, kind: 'open-passage', poly: p.poly });

  const hit = (test: Poly) => obstacles.some(ob => { const e = penetration(test, ob.poly); return e != null && e > TOL; });
  const inRoom = (fp: Poly) => fp.every(p => room.contains(p)) && fp.every((v, i) => {
    const u = fp[(i + 1) % fp.length], n = Math.max(1, Math.ceil(Math.hypot(u[0] - v[0], u[1] - v[1]) / 0.1));
    for (let j = 1; j < n; j++) if (!room.contains([v[0] + (u[0] - v[0]) * j / n, v[1] + (u[1] - v[1]) * j / n])) return false;
    return true;
  });
  const neighbours = (fp: Poly, max = 3): Neighbour[] => {
    const near = new Map<string, Neighbour>();                     // one per obstacle id: its nearest piece
    for (const ob of obstacles) { const gap = r3(polyDistance(fp, ob.poly)); if (!((near.get(ob.id)?.gap ?? Infinity) <= gap)) near.set(ob.id, { id: ob.id, kind: ob.kind, gap }); }
    return [...near.values()].sort((p, q) => p.gap - q.gap || (p.id < q.id ? -1 : 1)).slice(0, max);
  };

  const [x0, y0, x1, y1] = room.bounds;
  const rots = Math.abs(w - d) < 1e-9 && Math.abs(c - ce) < 1e-9 ? [0] : [0, 90];
  let grid = o.grid ?? 0.05;
  if (!(grid >= 0.01)) fail('invalid_input', 'grid must be >= 0.01 m');
  while (((x1 - x0) / grid + 1) * ((y1 - y0) / grid + 1) * rots.length > 150_000) grid *= 2;
  const nx = Math.floor((x1 - x0) / grid) + 1, ny = Math.floor((y1 - y0) / grid) + 1;

  const testAt = (at: P2, rot: number, ec: number, lc: number) => rotatedRect(at, w + 2 * ec, d + 2 * lc, rot);
  const search = (ec: number, lc: number) => {
    const found: { at: P2; rot: number }[] = [];
    for (const rot of rots) for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
      const at: P2 = [x0 + ix * grid, y0 + iy * grid];
      if (!room.contains(at) || !inRoom(rotatedRect(at, w, d, rot))) continue;
      if (!hit(testAt(at, rot, ec, lc))) found.push({ at, rot });
    }
    return found;
  };

  const valid = search(ce, c);
  // slack: how much extra clearance on every side the placement still keeps (5 bisection steps up to 0.5 m)
  const slack = (p: { at: P2; rot: number }) => {
    let lo = 0, hi = 0.5;
    if (!hit(testAt(p.at, p.rot, ce + hi, c + hi))) return hi;
    for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (hit(testAt(p.at, p.rot, ce + m, c + m))) hi = m; else lo = m; }
    return lo;
  };
  const byRot = rots.map(rot => {
    const mine = valid.filter(p => p.rot === rot);
    return { rot, count: mine.length, min: mine.length ? [r3(Math.min(...mine.map(p => p.at[0]))), r3(Math.min(...mine.map(p => p.at[1])))] as P2 : undefined,
      max: mine.length ? [r3(Math.max(...mine.map(p => p.at[0]))), r3(Math.max(...mine.map(p => p.at[1])))] as P2 : undefined };
  });

  // the free floor's extent: centres of a point-sized probe that touch nothing
  const probe = 0.05;
  const freePts: P2[] = [];
  const step = Math.max(grid, 0.05);
  for (let x = x0; x <= x1 + 1e-9; x += step) for (let y = y0; y <= y1 + 1e-9; y += step) {
    const at: P2 = [x, y], fp = rotatedRect(at, probe, probe, 0);
    if (room.contains(at) && inRoom(fp) && !hit(fp)) freePts.push(at);
  }
  const fx = freePts.map(p => p[0]), fy = freePts.map(p => p[1]);
  const fmin: P2 = freePts.length ? [Math.min(...fx), Math.min(...fy)] : [0, 0], fmax: P2 = freePts.length ? [Math.max(...fx), Math.max(...fy)] : [0, 0];
  const free = { width: r3(freePts.length ? fmax[0] - fmin[0] + probe : 0), depth: r3(freePts.length ? fmax[1] - fmin[1] + probe : 0), min: [r3(fmin[0]), r3(fmin[1])] as P2, max: [r3(fmax[0]), r3(fmax[1])] as P2 };
  const edgeNeighbour = (at: P2): Neighbour[] => neighbours(rotatedRect(at, probe, probe, 0), 1);
  const orientations = rots.map(rot => {
    const reqX = rot === 0 ? w + 2 * ce : d + 2 * c, reqY = rot === 0 ? d + 2 * c : w + 2 * ce;
    const axes: IslandAxis[] = [
      { axis: 'x', required: r3(reqX), free: free.width, short: r3(Math.max(0, reqX - free.width)), limitedBy: freePts.length ? [...edgeNeighbour([fmin[0], (fmin[1] + fmax[1]) / 2]), ...edgeNeighbour([fmax[0], (fmin[1] + fmax[1]) / 2])] : [] },
      { axis: 'y', required: r3(reqY), free: free.depth, short: r3(Math.max(0, reqY - free.depth)), limitedBy: freePts.length ? [...edgeNeighbour([(fmin[0] + fmax[0]) / 2, fmin[1]]), ...edgeNeighbour([(fmin[0] + fmax[0]) / 2, fmax[1]])] : [] },
    ];
    return { rot, axes };
  });

  const area = r3(ref.geom.area);
  const roomInfo = { floor: ref.floor.id, key: ref.key, name: ref.roomName, area };
  const island = { size: [w, d] as [number, number], clearance: c, endClearance: ce };
  const assumptions = [
    `clearance ${c} m applies along the island's two long sides, ${ce} m past its ends (--end-clearance; pass the same value for all-round clearance)`,
    'obstacles: wall bodies, floor-standing items (those starting below 0.9 m), door swing and passage zones, open passages; wall-hung items and rugs do not count',
    '2D plan check on a grid; no heights, services or appliance door swings',
  ];

  if (valid.length) {
    // ties in margin (a free run along the island): the position nearest the middle of the free floor, then x, y
    const mx = (fmin[0] + fmax[0]) / 2, my = (fmin[1] + fmax[1]) / 2, off = (p: { at: P2 }) => Math.hypot(p.at[0] - mx, p.at[1] - my);
    const ranked = valid.map(p => ({ ...p, margin: Math.round(slack(p) * 100) / 100 })).sort((p, q) => q.margin - p.margin || off(p) - off(q) || p.at[0] - q.at[0] || p.at[1] - q.at[1] || p.rot - q.rot);
    const limit = o.limit ?? 5;
    const placements: IslandPlacement[] = ranked.slice(0, limit).map(p => ({ at: [r3(p.at[0]), r3(p.at[1])], rot: p.rot, margin: r3(p.margin), nearest: neighbours(rotatedRect(p.at, w, d, p.rot)) }));
    const best = placements[0];
    return { check: 'island', feasible: true, room: roomInfo, island, count: valid.length, byRot, placements, evidence: { free, orientations },
      summary: `a ${w}x${d} m island fits in ${ref.floor.id}/${ref.key} with ${c} m aisles: ${valid.length} positions, best at ${best.at.join(',')} rot ${best.rot} with ${best.margin} m to spare`,
      ops: [{ op: 'item.add', floor: ref.floor.id, type: 'island', at: best.at, rot: best.rot, size: [w, d, o.height ?? 0.91] }], assumptions };
  }

  // infeasible: how much clearance would still work, and what limits it
  let best: IslandResult['evidence']['bestAchievable'];
  for (let cut = 0.05; cut <= Math.max(c, ce) + 1e-9; cut += 0.05) {
    const lc = Math.max(0, c - cut), ec = Math.max(0, ce - cut);
    const hits = search(ec, lc);
    if (hits.length) {
      const p = hits.map(h => ({ ...h, s: (() => { let lo = 0; for (let m = 0.025; m <= 0.5; m += 0.025) { if (hit(testAt(h.at, h.rot, ec + m, lc + m))) break; lo = m; } return lo; })() })).sort((a, b) => b.s - a.s)[0];
      const fp = rotatedRect(p.at, w, d, p.rot);
      best = { clearance: r3(lc + p.s), endClearance: r3(ec + p.s), at: [r3(p.at[0]), r3(p.at[1])], rot: p.rot, limitedBy: neighbours(fp, 4) };
      break;
    }
    if (lc === 0 && ec === 0) break;
  }
  const worst = orientations.map(o2 => ({ rot: o2.rot, short: Math.max(...o2.axes.map(a => a.short)), axis: o2.axes.sort((p, q) => q.short - p.short)[0] })).sort((p, q) => p.short - q.short)[0];
  const lim = worst.axis;
  const why = lim.short > 0
    ? `the free ${lim.axis === 'x' ? 'width' : 'depth'} is ${lim.free} m but it needs ${lim.required} m (${lim.short} m short)${lim.limitedBy.length ? `; limited by ${lim.limitedBy.map(n => `${n.id} (${n.kind})`).filter((v, i, a) => a.indexOf(v) === i).join(' and ')}` : ''}`
    : 'the floor is cut up by furniture or door swings so no single position keeps every clearance';
  return { check: 'island', feasible: false, room: roomInfo, island, count: 0, byRot, placements: [],
    evidence: { free, orientations, bestAchievable: best },
    summary: `a ${w}x${d} m island does not fit in ${ref.floor.id}/${ref.key} with ${c} m aisles: ${why}${best ? `; best possible is ${best.clearance} m on the long sides` : '; it does not fit at all'}`,
    ops: [], assumptions };
}

// ---- widen a door ---------------------------------------------------------------------------------------------------

export interface WidenOptions {
  /** the opening's id or `floor.walls[i].openings[j]` */
  opening: string;
  /** target clear width, metres */
  width: number;
  /** least wall left at each side (jamb), metres. Default 0.1 */
  jamb?: number;
}

export interface Limiter { side: 'start' | 'end'; kind: 'wall-end' | 'corner' | 't-junction' | 'crossing' | 'opening'; id: string; /** metres from the wall's `from` end */ at: number; /** wall left between it and the opening now */ gap: number }
export interface WidenResult {
  check: 'widen-door';
  feasible: boolean;
  opening: string;
  wall: string;
  kind: string;
  summary: string;
  width: { current: number; target: number; /** widest the wall allows */ max: number };
  evidence: {
    wallLength: number;
    thickness: number;
    /** the opening's near/far edge, metres from the wall's `from` end */
    span: [number, number];
    /** the window the new opening may use, jambs included */
    allowed: [number, number];
    limiters: [Limiter, Limiter];
    jamb: number;
  };
  /** feasible only */
  move?: { by: number; from: number; newSpan: [number, number] };
  quantities?: {
    /** wall taken out (new opening not covered by the old one), metres along the wall */
    removeLength: number;
    removeArea: number;
    removeVolume: number;
    /** old opening no longer used, to be built up */
    infillLength: number;
    infillArea: number;
    /** clear span of the new lintel, and a length with 0.2 m bearing each side */
    lintelSpan: number;
    lintelLength: number;
    height: number;
  };
  /** proposed, not applied; staged against the source to check they apply */
  ops: EditCommand[];
  verified?: boolean;
  /** a door's leaf and passage re-checked at the new width (staged ops): what it would hit that it does not hit now */
  swing?: { checked: boolean; clear: boolean; conflicts: DoorConflict[]; before: number };
  notes: string[];
}

const limiterKind = (k: string): Limiter['kind'] => (k === 'end-from' || k === 'end-to' ? 'corner' : k === 'stem' ? 't-junction' : 'crossing');

export function checkWidenDoor(source: string, o: WidenOptions): WidenResult {
  const { house: whole, raw } = load(source);
  const W = o.width, jamb = o.jamb ?? DEFAULT_LIMITS.jamb;
  if (!(W > 0) || !Number.isFinite(W)) fail('invalid_input', 'width must be a positive number, metres');
  let t;
  try { t = parseOpeningRef(raw, o.opening); } catch (e) { return fail('not_found', (e as Error).message); }
  // among what is in the house with it: as planned, or today's house for one that a part replaces (#935)
  const place = `${raw.floors[t.fi].id}.walls[${t.wi}]`, at = (h: House) => h.floors[t.fi]?.walls.findIndex((w) => w.src === place) ?? -1;
  const has = (h: House) => { const w = h.floors[t.fi]?.walls[at(h)]; return !!w && w.ops.every((o) => o.src) ? w.ops.some((o) => o.src === `${place}.openings[${t.j}]`) : !!w; };
  const house = statesOf(whole).find(has) ?? whole, wi = at(house);
  const floor = house.floors[t.fi], wall = floor?.walls[wi];
  if (!floor || !wall) return fail('not_found', `no opening ${o.opening}`);
  const frame = wallFrame(wall, wi);
  const rawOps: any[] = raw.floors[t.fi].walls[t.wi]?.openings ?? [];
  // wall.ops is sorted by position; the file's order is the opening's id. Non-overlapping openings: the file's offsets give the same order.
  const order = openingOrder(wall, rawOps, frame.sign);
  const k = order.indexOf(t.j);
  const op = wall.ops[k];
  if (!op) return fail('not_found', `no opening ${o.opening}`);
  const wid = (m: number) => `${floor.id}.walls[${t.wi}].openings[${order[m]}]`;
  const me = openingSpan(frame, op);
  const mid = (me.from + me.to) / 2;
  const seg = wallSegment(wall, wi);

  type Bound = { limit: number; lim: Limiter };
  let left: Bound = { limit: 0, lim: { side: 'start', kind: 'wall-end', id: wallId(wall), at: 0, gap: me.from } };
  let right: Bound = { limit: frame.length, lim: { side: 'end', kind: 'wall-end', id: wallId(wall), at: frame.length, gap: frame.length - me.to } };
  for (const s of solidSpans(floor.walls, wi)) {
    const m = (s.from + s.to) / 2, kind = limiterKind(s.kind);
    if (m < mid) { if (s.to >= left.limit) left = { limit: s.to, lim: { side: 'start', kind, id: s.by.id, at: r3(m), gap: r3(me.from - s.to) } }; }
    else if (s.from <= right.limit) right = { limit: s.from, lim: { side: 'end', kind, id: s.by.id, at: r3(m), gap: r3(s.from - me.to) } };
  }
  wall.ops.forEach((other, m) => {
    if (m === k) return;
    const s = openingSpan(frame, other);
    if ((s.from + s.to) / 2 < mid) { if (s.to >= left.limit) left = { limit: s.to, lim: { side: 'start', kind: 'opening', id: wid(m), at: r3(s.to), gap: r3(me.from - s.to) } }; }
    else if (s.from <= right.limit) right = { limit: s.from, lim: { side: 'end', kind: 'opening', id: wid(m), at: r3(s.from), gap: r3(s.from - me.to) } };
  });
  const L = left.limit + jamb, R = right.limit - jamb;
  const allowed: [number, number] = [r3(L), r3(R)], max = r3(Math.max(0, R - L));
  const evidence = { wallLength: r3(frame.length), thickness: r3(seg.thickness), span: [r3(me.from), r3(me.to)] as [number, number], allowed, limiters: [left.lim, right.lim] as [Limiter, Limiter], jamb };
  const base = { check: 'widen-door' as const, opening: o.opening, wall: wallId(wall), kind: op.kind, width: { current: r3(me.to - me.from), target: W, max }, evidence };
  const name = (l: Limiter) => `${l.kind === 'wall-end' ? 'the wall end' : l.id} (${l.kind})`;

  if (W > R - L + 1e-9) {
    return { ...base, feasible: false, ops: [], notes: [`a ${op.kind} at most ${max} m wide fits between ${name(left.lim)} and ${name(right.lim)} with ${jamb} m of wall left at each side`],
      summary: `${o.opening} cannot be ${W} m wide: only ${max} m fits between ${name(left.lim)} at ${r3(left.limit)} m and ${name(right.lim)} at ${r3(right.limit)} m (${r3(W - max)} m short)` };
  }

  const w0 = me.to - me.from;
  const nf = Math.min(Math.max(me.from - (W - w0) / 2, L), R - W), nt = nf + W;
  const centreShift = r3((nf + nt) / 2 - mid);
  const overlap = Math.max(0, Math.min(nt, me.to) - Math.max(nf, me.from));
  const height = resolveOpening(op, floor).height;
  const q = (v: number) => r3(v);
  const quantities = {
    removeLength: q(W - overlap), removeArea: q((W - overlap) * height), removeVolume: q((W - overlap) * height * seg.thickness),
    infillLength: q(w0 - overlap), infillArea: q((w0 - overlap) * height),
    lintelSpan: q(W), lintelLength: q(W + 0.4), height: q(height),
  };

  // ops: widen first on the anchor that stays valid, then slide to the final place; staged against the source to be sure
  const move: EditCommand = { op: 'opening.move', opening: o.opening, from_start: r3(nf) };
  const widenOnly = Math.abs(centreShift) < 1e-6;
  let ops: EditCommand[] = [], verified = false, why = '', staged = '';
  for (const anchor of ['centre', 'start', 'end'] as const) {
    const cand: EditCommand[] = [{ op: 'opening.set', opening: o.opening, width: W, anchor }, ...(widenOnly && anchor === 'centre' ? [] : [move])];
    try { staged = stageCommands(source, cand).document.toString(); ops = cand; verified = true; break; } catch (e) { why = (e as Error).message; if (!ops.length) ops = cand; }
  }
  // the wider leaf: its swing and passage against furniture, walls and other doors' swings, before and after
  const src = `${floor.id}.walls[${t.wi}].openings[${t.j}]`, key = (c: DoorConflict) => `${c.zone}|${c.by.id}`;
  let swing: WidenResult['swing'];
  if (op.kind === 'door') {
    const before = doorConflicts(floor, undefined, new Set([src]));
    const after = verified ? (() => { try { const now = loadHouse(staged, { lenient: true }).house, h = statesOf(now).find(has) ?? now; return doorConflicts(h.floors[t.fi], undefined, new Set([src])); } catch { return null; } })() : null;
    const fresh = after ? after.filter(c => !before.some(b => key(b) === key(c))) : [];
    swing = { checked: !!after, clear: !!after && !fresh.length, conflicts: fresh, before: before.length };
  }
  const notes = [
    `${op.kind === 'door' ? 'door' : op.kind} ${r3(w0)} -> ${W} m: ${widenOnly ? 'stays centred' : `shift ${centreShift > 0 ? '+' : ''}${centreShift} m along the wall (away from ${centreShift > 0 ? name(right.lim) : name(left.lim)})`}`,
    ...(wall.outer ? ['outer wall: check the structure, a wider hole needs a lintel and may need an engineer'] : []),
    'a load-bearing wall is not detected; lintel length assumes 0.2 m bearing each side',
    ...(swing && !swing.checked ? ['the wider leaf\'s swing was not re-checked (the ops did not stage)'] : []),
    ...(swing?.conflicts.length ? [`the wider leaf hits: ${swing.conflicts.map(c => `${c.by.id} (${c.by.kind}, ${c.zone} ${c.by.depth} m)`).join(', ')}; move it or choose the other hinge side`] : []),
    ...(verified ? [] : [`the proposed ops did not stage: ${why}`]),
  ];
  return { ...base, feasible: true, move: { by: centreShift, from: r3(nf), newSpan: [r3(nf), r3(nt)] }, quantities, ops, verified, ...(swing ? { swing } : {}), notes,
    summary: `${o.opening} can be ${W} m wide${widenOnly ? ' in place' : `, shifted ${centreShift > 0 ? '+' : ''}${centreShift} m`}: remove ${quantities.removeLength} m of wall (${quantities.removeArea} m2)${quantities.infillLength > 0 ? `, fill ${quantities.infillLength} m` : ''}, lintel ${quantities.lintelLength} m${swing?.conflicts.length ? `; the wider leaf would hit ${[...new Set(swing.conflicts.map(c => c.by.id))].join(', ')}` : ''}` };
}

export function islandText(r: IslandResult): string {
  const lines = [r.summary];
  lines.push(`  free floor ${r.evidence.free.width} x ${r.evidence.free.depth} m (room ${r.room.area} m2)`);
  for (const o of r.evidence.orientations) lines.push(`  rot ${o.rot}: ` + o.axes.map(a => `${a.axis} needs ${a.required} has ${a.free}${a.short ? ` (${a.short} short${a.limitedBy.length ? ' by ' + [...new Set(a.limitedBy.map(n => n.id + ' ' + n.gap + ' m'))].join(', ') : ''})` : ''}`).join('; '));
  for (const p of r.placements) lines.push(`  @${p.at.join(',')} rot ${p.rot} margin ${p.margin} m; nearest ${p.nearest.map(n => `${n.id} ${n.gap} m`).join(', ')}`);
  if (r.evidence.bestAchievable) { const b = r.evidence.bestAchievable; lines.push(`  best possible: ${b.clearance} m long sides / ${b.endClearance} m ends at @${b.at.join(',')} rot ${b.rot}; limited by ${b.limitedBy.map(n => `${n.id} ${n.gap} m`).join(', ')}`); }
  if (r.ops.length) lines.push('  proposed op: ' + JSON.stringify(r.ops[0]));
  lines.push('  assumptions: ' + r.assumptions.join('; '));
  return lines.join('\n');
}

export function widenText(r: WidenResult): string {
  const e = r.evidence;
  const lines = [r.summary, `  wall ${r.wall}: ${e.wallLength} m long, ${e.thickness} m thick; opening ${e.span[0]}..${e.span[1]} m; allowed ${e.allowed[0]}..${e.allowed[1]} m (jamb ${e.jamb} m)`,
    ...e.limiters.map(l => `  ${l.side}: ${l.kind} ${l.id} at ${l.at} m, ${l.gap} m of wall now`)];
  if (r.quantities) { const q = r.quantities; lines.push(`  quantities: remove ${q.removeLength} m x ${q.height} m = ${q.removeArea} m2 (${q.removeVolume} m3); infill ${q.infillLength} m (${q.infillArea} m2); lintel span ${q.lintelSpan} m, length ${q.lintelLength} m`); }
  if (r.swing?.checked) lines.push(`  wider leaf: ${r.swing.clear ? 'swing and passage clear' : `hits ${r.swing.conflicts.map(c => `${c.by.id} (${c.zone} ${c.by.depth} m)`).join(', ')}`}${r.swing.before ? ` (${r.swing.before} already now)` : ''}`);
  if (r.ops.length) lines.push('  proposed ops' + (r.verified ? ' (staged OK)' : ' (NOT verified)') + ': ' + JSON.stringify(r.ops));
  for (const n of r.notes) lines.push('  - ' + n);
  return lines.join('\n');
}
