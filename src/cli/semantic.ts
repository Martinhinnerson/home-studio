// Semantic architectural commands (D1, #233): intent in, ordinary edit ops out. Each planner reads the house,
// works out the geometry with the D2 spatial helpers and returns a batch of plain `edit` operations
// (opening.move, move/turn, terrain.line.set ...), so the existing staging, undo, inspect --since and
// revision machinery all apply. Nothing here writes: src/cli/do.ts stages and, with --write, commits.
//
// Never a guess: when the intent fits more than one target the planner throws `ambiguous` with candidates
// (ids included); when it cannot be done it throws `impossible` with the reason.
import { lenRaw } from '../core/display-units.ts';
import type { Floor, House, P2 } from '../core/spec.ts';
import { HouseDocument } from '../core/document.ts';
import { OpError, parseOpeningRef, parseWallRef, wallSrc } from '../core/edit-ops.ts';
import type { EditCommand } from '../app/commands.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { floorScene, penetration, rotatedRect, TOL, type Body, type FloorScene, type Poly } from '../geom/clearance.ts';
import { facesInRoom, freeWallSpans } from '../geom/spatial.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { wallFrame, toOffset } from '../geom/openings.ts';
import { wallSegment } from '../geom/wall-graph.ts';
import { baseFloorOf, floorBox, stackFloors } from '../geom/settle.ts';

export type SemanticCode = 'invalid_input' | 'not_found' | 'ambiguous' | 'impossible';
/** Exit status per error code (2 and 4 as `edit` and `query`; 5 and 6 are new). */
export const SEMANTIC_EXIT: Record<SemanticCode, number> = { invalid_input: 2, not_found: 4, ambiguous: 5, impossible: 6 };

export class SemanticError extends Error {
  constructor(readonly code: SemanticCode, message: string, readonly candidates?: Record<string, unknown>[]) { super(message); }
}

export interface SemanticPlan {
  command: string;
  ops: EditCommand[];
  /** what was decided and why, compact: the wall, face, centre, rotation, riders ... */
  notes: Record<string, unknown>;
}

export const SEMANTIC_COMMANDS = ['centre-window', 'against', 'match-pad'];

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const norm180 = (d: number) => { let x = ((d % 360) + 360) % 360; if (x > 180) x -= 360; return r3(x); };
const fail = (code: SemanticCode, message: string, candidates?: Record<string, unknown>[]): never => { throw new SemanticError(code, message, candidates); };

function num(opts: Record<string, string>, k: string, def: number | undefined, min = -Infinity): number | undefined {
  if (opts[k] === undefined) return def;
  const v = Number(opts[k]);
  if (opts[k] === '' || !Number.isFinite(v) || v < min) fail('invalid_input', `--${k} must be a number${min > -Infinity ? ` >= ${min}` : ''} (metres)`);
  return v;
}

function pip(p: P2, poly: Poly): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

interface Ctx { doc: HouseDocument; raw: any; house: House; scenes: Map<string, FloorScene> }
function context(text: string): Ctx {
  const doc = HouseDocument.parse(text);
  let house: House;
  try { house = doc.house(); } catch (e) { return fail('invalid_input', `the house does not load: ${(e as Error).message}`); }
  return { doc, raw: doc.raw(), house, scenes: new Map() };
}
const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;
function sceneOf(ctx: Ctx, f: Floor): FloorScene {
  if (!ctx.scenes.has(f.id)) ctx.scenes.set(f.id, floorScene(f, { nominal }));
  return ctx.scenes.get(f.id)!;
}

interface RoomRef { floor: Floor; fi: number; key: string; geom: RoomGeometry }
function roomsOf(ctx: Ctx, floorId?: string): RoomRef[] {
  const out: RoomRef[] = [];
  ctx.house.floors.forEach((f, fi) => {
    if (floorId && f.id !== floorId) return;
    for (const r of f.rooms) { try { out.push({ floor: f, fi, key: r.key, geom: roomGeometry(r) }); } catch { /* invalid outline */ } }
  });
  return out;
}
/** A room by key, `floor/key`, or (with floorId) on that floor. Two floors with the key: ambiguous. */
function findRoom(ctx: Ctx, s: string, floorId?: string): RoomRef {
  let key = s, fl = floorId;
  if (s.includes('/')) [fl, key] = s.split('/');
  const hits = roomsOf(ctx, fl).filter(r => r.key === key);
  if (!hits.length) fail('not_found', `no room ${s}. Rooms: ${roomsOf(ctx, floorId).map(r => r.floor.id + '/' + r.key).join(', ') || 'none'}`);
  if (hits.length > 1) fail('ambiguous', `room ${s} is on more than one floor: name it floor/key`, hits.map(r => ({ room: r.floor.id + '/' + r.key, floor: r.floor.id })));
  return hits[0];
}

interface ItemRef { floor: Floor; fi: number; body: Body }
function findItem(ctx: Ctx, s: string, field = 'item'): ItemRef {
  const hits: ItemRef[] = [];
  ctx.house.floors.forEach((f, fi) => { for (const b of sceneOf(ctx, f).bodies) if (b.id === s || b.uid === s) hits.push({ floor: f, fi, body: b }); });
  if (!hits.length) fail('not_found', `no ${field} ${s} with a measurable footprint (inspect --kind furniture,device,lamp --fields id)`);
  if (hits.length > 1) fail('ambiguous', `${s} names more than one item`, hits.map(h => ({ id: h.body.uid, floor: h.floor.id, at: h.body.at })));
  return hits[0];
}

const side = (k: 'left' | 'right') => (k === 'left' ? 1 : -1);
/** The point `off` metres off wall `wi`'s centre line on `s`, `u` metres along it from its `from` end. */
function wallPoint(f: Floor, wi: number, s: 'left' | 'right', u: number, off: number): P2 {
  const g = wallSegment(f.walls[wi], wi), n: P2 = [-g.dir[1], g.dir[0]], k = side(s);
  return [g.a[0] + g.dir[0] * u + n[0] * k * off, g.a[1] + g.dir[1] * u + n[1] * k * off];
}
function inward(f: Floor, wi: number, s: 'left' | 'right'): P2 {
  const g = wallSegment(f.walls[wi], wi), k = side(s);
  return [-g.dir[1] * k, g.dir[0] * k];
}

/** The stretches of a wall face, metres from its `from` end, that look into `room` (any room when null) and are not
 *  covered by another wall: what a person standing in the room sees of that wall. Sampled every 1 cm. */
function faceRuns(f: Floor, scene: FloorScene, wi: number, s: 'left' | 'right', room: RoomGeometry | null): [number, number][] {
  const g = wallSegment(f.walls[wi], wi), lo = -g.ext[0], hi = g.length + g.ext[1], t = g.thickness;
  const others = scene.pieces.filter(p => p.wall.index !== wi).map(p => p.body);
  const step = 0.01, n = Math.max(1, Math.ceil((hi - lo) / step)), dq = (hi - lo) / n;
  const runs: [number, number][] = [];
  let from: number | null = null;
  for (let q = 0; q < n; q++) {
    const u = lo + (q + 0.5) * dq;
    const probe = wallPoint(f, wi, s, u, t / 2 + 0.02);
    const ok = (!room || room.contains(wallPoint(f, wi, s, u, t / 2 + 0.05))) && !others.some(b => pip(probe, b));
    if (ok && from === null) from = lo + q * dq;
    if (!ok && from !== null) { runs.push([from, lo + q * dq]); from = null; }
  }
  if (from !== null) runs.push([from, hi]);
  return runs.filter(r => r[1] - r[0] > 0.02).map(r => [r3(r[0]), r3(r[1])] as [number, number]);
}
const pickRun = (runs: [number, number][], u: number) => runs.find(r => u >= r[0] - 1e-6 && u <= r[1] + 1e-6) ?? [...runs].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0];

// ---- centre-window ---------------------------------------------------------------------------------------------

function wallRefOf(raw: any, t: { fi: number; wi: number }): string {
  const w = raw.floors[t.fi].walls[t.wi];
  return w && !Array.isArray(w) && typeof w.id === 'string' ? w.id : wallSrc(raw, t);
}
function openingRefOf(raw: any, t: { fi: number; wi: number; j: number }): string {
  const o = raw.floors[t.fi].walls[t.wi].openings[t.j];
  return typeof o?.id === 'string' ? o.id : `${wallRefOf(raw, t)}.openings[${t.j}]`;
}

/** Centre a window (or any opening) on its wall, or within one room's face of the wall. With --add, add a new window
 *  centred there instead. */
function centreWindow(ctx: Ctx, target: string | undefined, opts: Record<string, string>): SemanticPlan {
  if (!target) fail('invalid_input', 'centre-window needs an opening (main.walls[0].openings[1] or its id) or, with --add or a single window, a wall');
  const { raw, house } = ctx;
  const add = opts.add !== undefined;
  let wt: { fi: number; wi: number }, j: number | undefined;
  const asWall = () => { try { return parseWallRef(raw, target!); } catch (e) { return fail('not_found', (e as Error).message); } };
  if (add) wt = asWall();
  else {
    let ot: { fi: number; wi: number; j: number } | null = null;
    try { ot = parseOpeningRef(raw, target!); } catch (e) { if (!(e instanceof OpError)) throw e; }
    if (ot) { wt = { fi: ot.fi, wi: ot.wi }; j = ot.j; }
    else {
      wt = asWall();
      const list: any[] = Array.isArray(raw.floors[wt.fi].walls[wt.wi]?.openings) ? raw.floors[wt.fi].walls[wt.wi].openings : [];
      const wins = list.map((o, k) => ({ o, k })).filter(x => (x.o?.type ?? 'window') === 'window');
      if (!wins.length) fail('not_found', `wall ${target} has no window: give --add to add one centred, or name the opening`);
      if (wins.length > 1) fail('ambiguous', `wall ${target} has ${wins.length} windows: name one`, wins.map(x => ({ opening: openingRefOf(raw, { ...wt, j: x.k }), offset: x.o.offset, width: x.o.width })));
      j = wins[0].k;
    }
  }
  const floor = house.floors[wt.fi], wall = floor.walls[wt.wi], frame = wallFrame(wall, wt.wi), scene = sceneOf(ctx, floor);
  // the opening's current centre and width, from the normalized wall (defaults applied)
  let width: number | undefined, current: number | undefined;
  if (j !== undefined) {
    const o = raw.floors[wt.fi].walls[wt.wi].openings[j];
    const hit = wall.ops.find(op => Math.abs(Math.min(toOffset(frame, op.a), toOffset(frame, op.b)) - +o.offset) < 1e-3);
    if (hit) { width = Math.abs(hit.b - hit.a); current = +o.offset + width / 2; }
  } else if (opts.width !== undefined) width = num(opts, 'width', undefined, 0.01);
  const probeU = current ?? frame.length / 2;
  const wref = wallRefOf(raw, wt);

  interface Cand { room?: string; side: 'left' | 'right'; face: [number, number]; centre: number }
  const cands: Cand[] = [];
  const rooms = opts.room !== undefined ? [findRoom(ctx, opts.room, floor.id)] : roomsOf(ctx, floor.id);
  for (const r of rooms) {
    for (const fc of facesInRoom(floor, r.geom)) {
      if (fc.wall !== wt.wi) continue;
      const runs = faceRuns(floor, scene, wt.wi, fc.side, r.geom);
      if (!runs.length) continue;
      const run = pickRun(runs, probeU);
      cands.push({ room: r.floor.id + '/' + r.key, side: fc.side, face: run, centre: r3((run[0] + run[1]) / 2) });
    }
  }
  if (opts.room !== undefined && !cands.length) {
    const r = rooms[0];
    fail('impossible', `room ${opts.room} has no face on wall ${wref}. Its walls: ${facesInRoom(r.floor, r.geom).map(x => wallRefOf(raw, { fi: r.fi, wi: x.wall })).join(', ')}`);
  }
  // without --room, the room faces the opening already sits in decide; only when it sits in none do all count
  if (opts.room === undefined && current !== undefined) {
    const holding = cands.filter(c => current! >= c.face[0] - 1e-6 && current! <= c.face[1] + 1e-6);
    if (holding.length) cands.splice(0, cands.length, ...holding);
  }
  let chosen: Cand;
  const distinct = cands.filter((c, i) => cands.findIndex(d => Math.abs(d.centre - c.centre) < 0.005) === i);
  if (!cands.length) chosen = { side: 'left', face: [0, r3(frame.length)], centre: r3(frame.length / 2) };   // no room sees it: its centre line
  else if (distinct.length > 1) return fail('ambiguous', `wall ${wref} faces ${cands.length} room faces with different centres: give --room`, cands.map(c => ({ room: c.room, side: c.side, face: c.face, centre: c.centre })));
  else chosen = cands[0];
  if (width !== undefined && width > chosen.face[1] - chosen.face[0] + 1e-6)
    fail('impossible', `the ${r3(width)} m opening is wider than the ${r3(chosen.face[1] - chosen.face[0])} m face of ${wref}${chosen.room ? ' in ' + chosen.room : ''}`);
  const notes: Record<string, unknown> = { wall: wref, room: chosen.room, side: cands.length ? chosen.side : undefined, face: chosen.face, centre: chosen.centre };
  if (add) {
    const op: Record<string, unknown> = { op: 'opening.add', wall: wref, kind: 'window', centre: chosen.centre };
    for (const k of ['width', 'sill', 'head']) if (opts[k] !== undefined) op[k] = num(opts, k, undefined, 0);
    return { command: 'centre-window', ops: [op as EditCommand], notes };
  }
  const oref = openingRefOf(raw, { ...wt, j: j! });
  notes.opening = oref;
  notes.was = current !== undefined ? r3(current) : undefined;
  if (current !== undefined && Math.abs(current - chosen.centre) < 5e-4) return { command: 'centre-window', ops: [], notes: { ...notes, already: true } };
  return { command: 'centre-window', ops: [{ op: 'opening.move', opening: oref, centre: chosen.centre }], notes };
}

// ---- against ---------------------------------------------------------------------------------------------------

/** Things standing on an item (cushions on a sofa): centre inside its footprint, base above its own. */
function ridersOf(scene: FloorScene, b: Body): Body[] {
  return scene.bodies.filter(o => o !== b && !o.covering && o.z0 > b.z0 + 0.05 && o.z0 < b.z1 + 0.05 && pip(o.at, b.shape));
}

/** Put an item against one of a room's walls, its back to the wall and its front into the room; --facing picks the
 *  wall opposite another item and centres on it. --gap is the space behind, --clear the free depth required in front. */
function against(ctx: Ctx, target: string | undefined, opts: Record<string, string>): SemanticPlan {
  if (!target) fail('invalid_input', 'against needs an item id (inspect --kind furniture --fields id)');
  const it = findItem(ctx, target!);
  const { floor, body } = it;
  const gap = num(opts, 'gap', 0, 0)!, clear = num(opts, 'clear', 0, 0)!;
  const facing = opts.facing !== undefined ? findItem(ctx, opts.facing, 'item to face') : undefined;
  if (facing && facing.floor !== floor) fail('impossible', `${opts.facing} is on floor ${facing.floor.id}, ${target} on ${floor.id}`);
  if (facing && facing.body === body) fail('invalid_input', 'an item cannot face itself');
  let room: RoomRef;
  if (opts.room !== undefined) room = findRoom(ctx, opts.room, floor.id);
  else {
    const at = facing?.body.at ?? body.at;
    const hits = roomsOf(ctx, floor.id).filter(r => r.geom.contains(at));
    if (hits.length !== 1) fail(hits.length ? 'ambiguous' : 'invalid_input', `give --room: ${hits.length ? 'more than one room holds' : 'no room holds'} ${facing ? opts.facing : target}`, hits.map(r => ({ room: r.floor.id + '/' + r.key })));
    room = hits[0];
  }
  if (room.floor !== floor) fail('impossible', `room ${room.key} is on floor ${room.floor.id}, ${target} on ${floor.id}: moving between floors is not a placement`);
  const full = sceneOf(ctx, floor), riders = ridersOf(full, body);
  const scene: FloorScene = { ...full, bodies: full.bodies.filter(b => b !== body && !riders.includes(b)) };
  const [w, d] = body.size;
  const height = Math.max(0.05, body.z1);
  let faces = facesInRoom(floor, room.geom);
  if (opts.wall !== undefined) {
    let wt;
    try { wt = parseWallRef(ctx.raw, opts.wall); } catch (e) { return fail('not_found', (e as Error).message); }
    if (wt.fi !== it.fi) fail('impossible', `wall ${opts.wall} is not on floor ${floor.id}`);
    faces = faces.filter(f => f.wall === wt.wi);
    if (!faces.length) fail('impossible', `wall ${opts.wall} is not a wall of room ${room.key}. Its walls: ${facesInRoom(floor, room.geom).map(x => wallRefOf(ctx.raw, { fi: it.fi, wi: x.wall })).join(', ')}`);
  }
  if (!faces.length) fail('impossible', `room ${room.key} has no wall faces`);

  interface Face { wi: number; side: 'left' | 'right'; wall: string; spans: { from: number; to: number; width: number }[]; longest: number; blockers: string[] }
  const info: Face[] = faces.map(fc => {
    const s = freeWallSpans(floor, scene, fc.wall, { depth: gap + d, height, within: room.geom }).find(x => x.side === fc.side)!;
    return { wi: fc.wall, side: fc.side, wall: wallRefOf(ctx.raw, { fi: it.fi, wi: fc.wall }), spans: s.spans, longest: s.spans.length ? Math.max(...s.spans.map(x => x.width)) : 0, blockers: [...new Set(s.blockers.map(b => b.id))] };
  });

  // which face, and where along it
  let face: Face, want: number;
  const along = num(opts, 'along', undefined);
  if (facing) {
    // the wall the target looks at: its inward normal against the target's front, and the spot straight ahead of it
    const tgt = facing.body.at, tr = (facing.body.rot * Math.PI) / 180, F: P2 = [-Math.sin(tr), Math.cos(tr)];
    const scored = info.map(f => {
      const g = wallSegment(floor.walls[f.wi], f.wi), N = inward(floor, f.wi, f.side);
      const u = (tgt[0] - g.a[0]) * g.dir[0] + (tgt[1] - g.a[1]) * g.dir[1];
      const p = wallPoint(floor, f.wi, f.side, u, g.thickness / 2), dx = tgt[0] - p[0], dy = tgt[1] - p[1];
      const onFace = f.spans.length > 0 && u >= Math.min(...f.spans.map(s => s.from)) - w / 2 && u <= Math.max(...f.spans.map(s => s.to)) + w / 2;
      return { f, u, onFace, ahead: dx * N[0] + dy * N[1], score: -(N[0] * F[0] + N[1] * F[1]) };
    }).filter(x => x.onFace && x.ahead > gap + d && x.score > 0.5 && x.f.spans.some(s => s.width >= w - 1e-6)).sort((a, b) => b.score - a.score);
    if (!scored.length) fail('impossible', `no wall of ${room.key} lies in front of ${opts.facing} with a free stretch of ${r3(w)} m${opts.wall ? ' (--wall ' + opts.wall + ')' : ''}`);
    if (scored.length > 1 && scored[0].score - scored[1].score < 0.02)
      fail('ambiguous', `${opts.facing} looks at more than one wall: give --wall`, scored.slice(0, 4).map(x => ({ wall: x.f.wall, side: x.f.side, along: r3(x.u), score: r3(x.score) })));
    face = scored[0].f; want = along ?? scored[0].u;
  } else {
    if (info.length > 1) fail('ambiguous', `room ${room.key} has ${info.length} wall faces: give --wall or --facing`,
      info.filter(f => f.longest >= w - 1e-6).map(f => ({ wall: f.wall, side: f.side, longest: r3(f.longest) })));
    face = info[0];
    const best = [...face.spans].filter(s => s.width >= w - 1e-6).sort((a, b) => b.width - a.width)[0];
    want = along ?? (best ? (best.from + best.to) / 2 : 0);
  }
  // the nearest stretch that holds the width, shifting along the wall as little as possible
  const fits = face.spans.filter(s => s.width >= w - 1e-6).map(s => {
    const u = Math.min(Math.max(want, s.from + w / 2), s.to - w / 2);
    return { s, u, shift: Math.abs(u - want) };
  }).sort((a, b) => a.shift - b.shift);
  if (!fits.length) fail('impossible', `no free stretch of ${r3(w)} m on ${face.wall} (${face.side}) in ${room.key}: the longest is ${r3(face.longest)} m${face.blockers.length ? '; blocked by ' + face.blockers.slice(0, 6).join(', ') : ''}`);
  const u = fits[0].u;
  if (along !== undefined && fits[0].shift > 0.005) fail('impossible', `--along ${along}: ${target} (${r3(w)} m) does not fit there; the nearest free place is at ${r3(u)}`);

  const g = wallSegment(floor.walls[face.wi], face.wi), N = inward(floor, face.wi, face.side);
  const at = wallPoint(floor, face.wi, face.side, u, g.thickness / 2 + gap + d / 2).map(r3) as P2;
  const rot = norm180((Math.atan2(-N[0], N[1]) * 180) / Math.PI);
  const fp = rotatedRect(at, w, d, rot);
  const corners = fp.every(p => room.geom.contains(p));
  if (!corners) fail('impossible', `${target} would stick out of room ${room.key} at ${at.join(',')}: the room is too shallow there`);
  // the free zone in front
  if (clear > 0) {
    const zc: P2 = [at[0] + N[0] * (d / 2 + clear / 2), at[1] + N[1] * (d / 2 + clear / 2)];
    const zone = rotatedRect(zc, w, clear, rot);
    const hit: string[] = [];
    for (const b of scene.bodies) if (!b.covering && b.z0 < 0.9 && (penetration(zone, b.shape) ?? 0) > TOL) hit.push(b.id);
    for (const p of scene.pieces) if ((penetration(zone, p.body) ?? 0) > TOL) hit.push(p.wall.id);
    const outside = !zone.every(p => room.geom.contains(p));
    if (hit.length || outside) fail('impossible', `less than --clear ${lenRaw(clear)} free in front of ${target} at ${at.join(',')}: ${hit.length ? 'blocked by ' + [...new Set(hit)].slice(0, 6).join(', ') : 'the room ends'}`);
  }
  const turn = norm180(rot - body.rot);
  const ops: EditCommand[] = [];
  const moved = (b: Body, p: P2) => { ops.push({ op: 'move', id: b.id, at: p }); if (Math.abs(turn) > 1e-6) ops.push({ op: 'turn', id: b.id, deg: turn }); };
  if (Math.hypot(at[0] - body.at[0], at[1] - body.at[1]) > 5e-4 || Math.abs(turn) > 1e-6) moved(body, at);
  // riders keep their place on it
  const a = (turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  for (const rb of riders) {
    const ox = rb.at[0] - body.at[0], oy = rb.at[1] - body.at[1];
    if (ops.length) moved(rb, [r3(at[0] + ox * c - oy * s), r3(at[1] + ox * s + oy * c)]);
  }
  return { command: 'against', ops, notes: { item: body.id, room: room.floor.id + '/' + room.key, wall: face.wall, side: face.side, along: r3(u), at, rot, turn, facing: facing?.body.id, gap, clear: clear || undefined, riders: riders.length ? riders.map(r => r.id) : undefined, already: ops.length ? undefined : true } };
}

// ---- match-pad -------------------------------------------------------------------------------------------------

/** Fit a flat terrain pad to a floor: its outline the floor's outer-wall box plus --margin, its level the floor's. */
function matchPad(ctx: Ctx, target: string | undefined, opts: Record<string, string>): SemanticPlan {
  const { house } = ctx;
  const margin = num(opts, 'margin', 0, 0)!;
  let floor: Floor;
  if (opts.floor !== undefined) {
    const f = house.floors.find(x => x.id === opts.floor);
    if (!f) return fail('not_found', `no floor ${opts.floor}. Floors: ${house.floors.map(x => x.id).join(', ')}`);
    floor = f;
  } else {
    const stack = stackFloors(house.floors, null);
    if (!stack.length) fail('impossible', 'the house has no floors of its own: give --floor');
    floor = baseFloorOf(stack, null);
  }
  const box = floorBox(floor);
  if (!box) fail('impossible', `floor ${floor.id} has no walls: there is no footprint to match`);
  const [x0, y0, x1, y1] = box!.map((v, i) => r3(v + (i < 2 ? -margin : margin)));
  const points: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const h = r3(floor.z - house.site.grade);
  const lines = (house.site.terrain?.lines ?? []).filter(l => !l.derived);
  const pads = lines.filter(l => l.closed && l.flat);
  const bounds = (pts: P2[]) => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))].map(r3);
  const padCand = (l: typeof pads[number]) => ({ line: l.uid, name: l.name, src: l.src, bounds: bounds(l.points), h: l.h });
  let pad;
  if (target !== undefined) {
    pad = lines.find(l => l.uid === target || l.name === target || l.src === target);
    if (!pad) fail('not_found', `no terrain line ${target}. Pads: ${pads.map(p => p.uid).join(', ') || 'none'}`);
    if (!pad!.closed || !pad!.flat) fail('invalid_input', `${target} is a contour line, not a pad (closed and flat)`);
  } else if (pads.length === 1) pad = pads[0];
  else if (pads.length > 1) {
    const over = pads.filter(p => { const b = bounds(p.points); return b[0] < x1 && b[2] > x0 && b[1] < y1 && b[3] > y0; });
    if (over.length !== 1) fail('ambiguous', `${pads.length} pads${over.length ? `, ${over.length} under floor ${floor.id}` : ''}: name one`, (over.length ? over : pads).map(padCand));
    pad = over[0];
  }
  const notes: Record<string, unknown> = { floor: floor.id, footprint: points, h, margin: margin || undefined };
  if (!pad) {
    const name = `Pad ${floor.id}`;
    return { command: 'match-pad', ops: [{ op: 'terrain.line.add', name, points, closed: true, flat: true, h } as EditCommand], notes: { ...notes, created: name } };
  }
  notes.pad = pad.uid;
  notes.was = { bounds: bounds(pad.points), h: pad.h };
  const same = pad.points.length === 4 && Math.abs(pad.h - h) < 5e-4 && points.every(p => pad!.points.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 5e-4));
  if (same) return { command: 'match-pad', ops: [], notes: { ...notes, already: true } };
  return { command: 'match-pad', ops: [{ op: 'terrain.line.set', line: pad.uid, points, h } as EditCommand], notes };
}

/** Plan one semantic command against the house text: the ops it would apply, or a SemanticError. */
export function planSemantic(text: string, command: string, target: string | undefined, opts: Record<string, string>): SemanticPlan {
  const ctx = context(text);
  if (command === 'centre-window' || command === 'center-window') return centreWindow(ctx, target, opts);
  if (command === 'against') return against(ctx, target, opts);
  if (command === 'match-pad') return matchPad(ctx, target, opts);
  return fail('invalid_input', `unknown command ${command}. Commands: ${SEMANTIC_COMMANDS.join(', ')}`);
}
