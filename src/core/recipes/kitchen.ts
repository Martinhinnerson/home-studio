// The kitchen-run recipe: one fitted `kitchen` run (and a fridge) with its back to a room's wall, clear of
// doors, windows lower than what stands there, and things. Heights decide: a window blocks the base units when
// its sill is under the worktop, the wall units when its sill is under their top, the fridge under its height.
// The run is one item, so its sink is at its middle and its hob at one end (geom/furniture-built-in.ts).
import type { Floor, P2 } from '../spec.ts';
import { freeWallSpans, facesInRoom, type WallFaceSpans } from '../../geom/spatial.ts';
import { penetration, rotatedRect, TOL, type Poly } from '../../geom/clearance.ts';
import { openingSpan, wallFrame } from '../../geom/openings.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { OpError, parseWallRef } from '../edit-ops.ts';
import { unknownMaterials, unknownMaterialText } from '../ops/material.ts';
import { catalogueSize, fail, findRoom, inward, r3, roomsOf, wallName, wallPoint, readHouse, type Ctx, type Recipe, type RoomRef, type Values } from './common.ts';

/** The worktop's top: what a window sill must clear behind the base units. */
export const WORKTOP = 0.91;
/** With a sink (middle, 0.5 m) and a hob (0.6 m, 0.15 m from the end), a run shorter than this overlaps them. */
const SINK_AND_HOB = 2.0;
const STEP = 0.01;

export interface Face { room: RoomRef; wi: number; side: 'left' | 'right'; wall: string; base: WallFaceSpans['spans']; tall: WallFaceSpans['spans']; upper: WallFaceSpans['spans']; blockers: WallFaceSpans['blockers'] }

export const inSpan = (spans: { from: number; to: number }[], a: number, b: number) => spans.some(s => a >= s.from - 1e-3 && b <= s.to + 1e-3);

/** The strip `depth` off the face between u = a and b. */
export function strip(f: Floor, face: Face, a: number, b: number, depth: number): Poly {
  const t = wallSegment(f.walls[face.wi], face.wi).thickness;
  const mid = wallPoint(f, face.wi, face.side, (a + b) / 2, t / 2 + depth / 2), N = inward(f, face.wi, face.side);
  return rotatedRect(mid, b - a, depth, Math.atan2(-N[0], N[1]) * 180 / Math.PI);
}
/** What stands in the working space `clear` deep in front of the run. */
function inFront(ctx: Ctx, face: Face, a: number, b: number, depth: number, clear: number): string[] {
  const f = face.room.floor, scene = ctx.scene(f);
  const zone = strip(f, face, a, b, depth + clear);
  const front = strip(f, face, a, b, depth);
  const hit: string[] = [];
  for (const body of scene.bodies) if (!body.covering && body.z0 < WORKTOP && (penetration(zone, body.shape) ?? 0) > TOL && !((penetration(front, body.shape) ?? 0) > TOL)) hit.push(body.id);
  for (const p of scene.pieces) if (p.wall.index !== face.wi && (penetration(zone, p.body) ?? 0) > TOL) hit.push(p.wall.id);
  // a point just inside the far edge of the zone at both ends and the middle must be in the room
  const t = wallSegment(f.walls[face.wi], face.wi).thickness;
  if (![a + 0.02, (a + b) / 2, b - 0.02].every(u => face.room.geom.contains(wallPoint(f, face.wi, face.side, u, t / 2 + depth + clear - 0.02)))) hit.push('the room ends');
  return [...new Set(hit)];
}
export const onStairs = (f: Floor, poly: Poly): string[] => [...f.stairs.map(s => ({ id: s.src, rects: [s.rect] })), ...(f.wells ?? []).map(w => ({ id: w.src, rects: w.rects }))]
  .filter(s => s.rects.some(r => (penetration(poly, [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]]) ?? 0) > TOL)).map(s => s.id);

/** Why a stretch is not free, in words: the openings with the heights that decide, and the things. */
export function why(face: Face, blockers: WallFaceSpans['blockers']): string {
  const f = face.room.floor, w = f.walls[face.wi], frame = wallFrame(w, face.wi);
  const words = blockers.filter(b => b.kind !== 'wall').map(b => {
    if (b.kind === 'item') return b.id;
    const o = w.ops.find(op => Math.abs(openingSpan(frame, op).from - b.from) < 0.002);
    if (b.kind === 'opening' && o?.kind === 'window') return `the window at ${r3(b.from)}-${r3(b.to)} m (sill ${r3(o.sill ?? 0.9)} m)`;
    if (b.kind === 'opening') return `the ${o?.kind ?? 'opening'} at ${r3(b.from)}-${r3(b.to)} m`;
    return `the ${b.kind.replace('-', ' ')} of ${b.id}`;
  });
  return [...new Set(words)].slice(0, 5).join(', ');
}

function faces(ctx: Ctx, v: Values, depth: number, fridgeSize: number[], height: number): Face[] {
  const wallRef = (floor?: string) => {
    let wt;
    try { wt = parseWallRef(ctx.raw, v.wall); } catch (e) { if (e instanceof OpError) return fail('not_found', e.message); throw e; }
    const f = ctx.house.floors[wt.fi];
    if (floor && f.id !== floor) fail('impossible', `wall ${v.wall} is on floor ${f.id}, not ${floor}`);
    return { floor: f, wi: wt.wi };
  };
  let rooms: RoomRef[];
  const wall = v.wall !== undefined ? wallRef() : undefined;
  if (v.room !== undefined) {
    rooms = [findRoom(ctx.house, v.room, wall?.floor.id)];
    if (wall && rooms[0].floor !== wall.floor) fail('impossible', `room ${v.room} is on floor ${rooms[0].floor.id}, wall ${v.wall} on ${wall.floor.id}`);
  } else rooms = roomsOf(ctx.house, wall?.floor.id);
  if (!rooms.length) fail('impossible', 'missing: a room. The run needs a room to face into: add one with room.add, then run again');
  const out: Face[] = [];
  for (const room of rooms) {
    const f = room.floor, scene = ctx.scene(f);
    for (const fc of facesInRoom(f, room.geom)) {
      if (wall && fc.wall !== wall.wi) continue;
      const at = (h: number, d: number) => freeWallSpans(f, scene, fc.wall, { depth: d, height: h, within: room.geom }).find(s => s.side === fc.side)!;
      const base = at(WORKTOP, depth);
      out.push({ room, wi: fc.wall, side: fc.side, wall: wallName(ctx, f, fc.wall), base: base.spans, blockers: base.blockers,
        tall: at(fridgeSize[2], fridgeSize[1]).spans, upper: at(height, depth).spans });
    }
  }
  if (!out.length) fail('impossible', `${v.wall ?? 'the room'} is not a wall face of ${v.room ?? 'any room'}. Give a wall of the room (inspect --kind wall)`);
  return out;
}

interface Spot { start: number; upper: boolean; span: { from: number; to: number } }
/** Every place along the face where a run of `length` (and the fridge beside it) fits. */
function spots(ctx: Ctx, face: Face, v: Values, length: number, fridge: number[] | undefined): { spots: Spot[]; blockedFront: string[] } {
  const total = length + (fridge?.[0] ?? 0), out: Spot[] = [], blockedFront = new Set<string>();
  for (const span of face.base) {
    if (span.width < total - 1e-3) continue;
    const n = Math.floor((span.to - total - span.from) / STEP + 1e-6);
    const starts = Array.from({ length: Math.max(0, n) + 1 }, (_, i) => span.from + i * STEP);
    if (span.to - total - starts[starts.length - 1] > 1e-6) starts.push(span.to - total);
    for (const start of starts) {
      const runFrom = fridge && v.fridge === 'start' ? start + fridge[0] : start, runTo = runFrom + length;
      if (fridge) {
        const a = v.fridge === 'start' ? start : runTo;
        if (!inSpan(face.tall, a, a + fridge[0])) continue;
      }
      const whole = strip(face.room.floor, face, start, start + total, v.depth);
      const stairs = onStairs(face.room.floor, whole);
      if (stairs.length) { stairs.forEach(s => blockedFront.add(s)); continue; }
      if (v.clear > 0) {
        const hit = inFront(ctx, face, start, start + total, Math.max(v.depth, fridge?.[1] ?? 0), v.clear);
        if (hit.length) { hit.forEach(h => blockedFront.add(h)); continue; }
      }
      const upper = v.upper !== 'no' && face.room.floor.height >= v.height - 1e-6 && inSpan(face.upper, runFrom, runTo);
      if (v.upper === 'yes' && !upper) continue;
      out.push({ start, upper, span });
    }
  }
  return { spots: out, blockedFront: [...blockedFront] };
}

function plan(text: string, v: Values) {
  const ctx = readHouse(text);
  const appliances: string[] = v.appliances;
  const sink = appliances.includes('sink'), hob = appliances.includes('hob');
  const fridge = appliances.includes('fridge') ? catalogueSize('fridge') : undefined;
  const least = sink && hob ? SINK_AND_HOB : hob ? 0.9 : 0.6;
  if (v.length !== undefined && v.length < least - 1e-9) fail('impossible', `a run with ${appliances.filter(a => a !== 'fridge').join(' and ')} needs at least ${least} m, not ${r3(v.length)}: give --length ${least} or fewer --appliances`);
  for (const k of ['worktop', 'fronts']) {
    const bad = v[k] !== undefined && unknownMaterials({ materials: ctx.raw.materials, x: { material: v[k] } })[0];
    if (bad) fail('invalid_input', `--${k}: ${unknownMaterialText(bad).replace(/^x\.material: /, '')}`);
  }
  const all = faces(ctx, v, v.depth, fridge ?? catalogueSize('fridge'), v.height);
  const fw = fridge?.[0] ?? 0;

  // the length: the one given, else the longest that fits on the faces asked for (at most 6 m)
  const fit = all.map(face => {
    let length = v.length ?? Math.min(6, Math.floor((Math.max(0, ...face.base.map(s => s.width)) - fw) / 0.05 + 1e-6) * 0.05);
    let res = length >= least - 1e-9 ? spots(ctx, face, v, length, fridge) : { spots: [] as Spot[], blockedFront: [] as string[] };
    while (v.length === undefined && !res.spots.length && length - 0.05 >= least - 1e-9) { length -= 0.05; res = spots(ctx, face, v, length, fridge); }
    return { face, length: r3(length), ...res };
  });
  let ok = fit.filter(x => x.spots.length);
  const longest = (x: Face) => r3(Math.max(0, ...x.base.map(s => s.width)));
  const describe = (x: typeof fit[number]) => ({ room: x.face.room.floor.id + '/' + x.face.room.key, wall: x.face.wall, side: x.face.side, longest_free: longest(x.face) });
  if (!ok.length) {
    const want = r3((v.length ?? least) + fw);
    const best = [...fit].sort((a, b) => longest(b.face) - longest(a.face))[0];
    const blocked = why(best.face, best.face.blockers);
    const front = [...new Set(fit.flatMap(x => x.blockedFront))];
    const tail = v.upper === 'yes' && best.face.room.floor.height < v.height ? `. The floor is ${best.face.room.floor.height} m high, under --height ${v.height}: use --upper no`
      : v.upper === 'yes' ? '. --upper yes also needs the wall units clear to --height: try --upper auto' : '';
    fail('impossible', `no place for ${want} m${fw ? ` (the run and a ${fw} m fridge)` : ''}: the longest free wall is ${longest(best.face)} m on ${best.face.wall} in ${best.face.room.key}` +
      (blocked ? `; in the way: ${blocked}` : '') + (front.length ? `; not ${v.clear} m free in front: ${front.slice(0, 5).join(', ')}` : '') + tail, fit.map(describe));
  }
  if (ok.length > 1) fail('ambiguous', `the run fits on ${ok.length} wall faces: give --wall${v.room === undefined ? ' and/or --room' : ''}`, ok.map(x => ({ ...describe(x), length: x.length })));
  const { face, length, spots: found } = ok[0];

  let pick: Spot;
  const total = length + fw;
  if (v.along !== undefined) {
    const near = [...found].sort((a, b) => Math.abs(a.start - v.along) - Math.abs(b.start - v.along))[0];
    if (Math.abs(near.start - v.along) > STEP) fail('impossible', `--along ${r3(v.along)}: the run (${r3(total)} m) does not fit there; the nearest free start is ${r3(near.start)}`, [{ along: r3(near.start) }]);
    pick = near;
  } else {
    const stretches = [...new Set(found.map(s => s.span))];
    if (stretches.length > 1) fail('ambiguous', `the run fits in ${stretches.length} separate stretches of ${face.wall}: give --along`,
      stretches.map(s => ({ along: r3(found.find(x => x.span === s)!.start), free_from: s.from, free_to: s.to })));
    const upper = found.filter(s => s.upper);
    const use = v.upper === 'no' || !upper.length ? found : upper;
    const mid = (stretches[0].from + stretches[0].to - total) / 2;
    pick = v.position === 'start' ? use[0] : v.position === 'end' ? use[use.length - 1] : [...use].sort((a, b) => Math.abs(a.start - mid) - Math.abs(b.start - mid))[0];
  }

  const f = face.room.floor, t = wallSegment(f.walls[face.wi], face.wi).thickness, N = inward(f, face.wi, face.side);
  const rot = r3(((Math.atan2(-N[0], N[1]) * 180) / Math.PI + 360) % 360);
  const at = (u: number, depth: number) => wallPoint(f, face.wi, face.side, u, t / 2 + depth / 2).map(r3) as P2;
  const runFrom = fridge && v.fridge === 'start' ? pick.start + fw : pick.start;
  const run: Record<string, unknown> = { op: 'item.add', floor: f.id, type: 'kitchen', at: at(runFrom + length / 2, v.depth), rot,
    size: [r3(length), v.depth, v.height], units: Math.max(1, Math.round(length / 0.6)), handle: 'bar', sink, hob, upper: pick.upper };
  if (v.fronts !== undefined) run.material = v.fronts;
  if (v.worktop !== undefined) run.worktop = v.worktop;
  const ops: Record<string, unknown>[] = [run];
  const creates = [`a ${r3(length)} m kitchen run (${run.units} base units, worktop${sink ? ', sink' : ''}${hob ? ', hob' : ''}${pick.upper ? ', wall units' : ''}) on ${face.wall} in ${face.room.key}`];
  if (fridge) {
    const a = v.fridge === 'start' ? pick.start : runFrom + length;
    ops.push({ op: 'item.add', floor: f.id, type: 'fridge', at: at(a + fw / 2, fridge[1]), rot, size: [...fridge] });
    creates.push(`a fridge at the run's ${v.fridge} (${r3(a)}-${r3(a + fw)} m along the wall)`);
  }
  const notes: Record<string, unknown> = { room: f.id + '/' + face.room.key, wall: face.wall, side: face.side, along: r3(pick.start), length: r3(length), total: r3(total), rot };
  if (v.upper === 'auto' && !pick.upper) notes.upper = f.height < v.height ? `left out: the floor is ${f.height} m high` : 'left out: a window or thing on the wall is lower than --height';
  return { recipe: 'kitchen-run', ops: ops as any, creates, notes };
}

export const kitchenRun: Recipe = {
  name: 'kitchen-run',
  summary: 'a fitted kitchen run (worktop, sink, hob, wall units) and a fridge along a room wall, clear of doors and windows by height',
  params: [
    { name: 'room', type: 'text', help: 'room key or floor/key; needed when the wall or length fits more than one room' },
    { name: 'wall', type: 'text', help: 'wall id or floor.walls[n]; needed when more than one wall fits' },
    { name: 'length', type: 'length', unit: 'm', min: 0.6, max: 8, help: 'length of the run without the fridge; left out: the longest that fits, at most 6' },
    { name: 'appliances', type: 'list', choices: ['sink', 'hob', 'fridge'], default: ['sink', 'hob'], help: 'what the kitchen has; sink and hob need a 2 m run' },
    { name: 'depth', type: 'length', unit: 'm', min: 0.4, max: 0.9, default: 0.62, help: 'depth of the run' },
    { name: 'height', type: 'length', unit: 'm', min: 1.7, max: 3, default: 2.2, help: 'top of the wall units' },
    { name: 'upper', type: 'choice', choices: ['auto', 'yes', 'no'], default: 'auto', help: 'wall units; auto: where the wall is clear up to --height' },
    { name: 'clear', type: 'length', unit: 'm', min: 0, max: 2, default: 0.9, help: 'free working space required in front; 0: not checked' },
    { name: 'position', type: 'choice', choices: ['start', 'centre', 'end'], default: 'start', help: "where in the free stretch: by the wall's from end, centred, or by its to end" },
    { name: 'along', type: 'length', unit: 'm', min: -1, max: 1000, help: "start of the run (with its fridge), metres from the wall's from end" },
    { name: 'fridge', type: 'choice', choices: ['start', 'end'], default: 'end', help: "which end of the run the fridge stands at, by the wall's direction" },
    { name: 'worktop', type: 'text', help: 'worktop material id or #rrggbb' },
    { name: 'fronts', type: 'text', help: 'front material id or #rrggbb' },
  ],
  prerequisites: ['a room with walls on its floor', 'a free stretch of wall: no door or door swing, no window under the worktop (0.91 m), no thing or stair in the way', 'a floor at least --height high for wall units'],
  creates: ['one `kitchen` item (item.add)', 'one `fridge` item when asked for'],
  plan,
};
