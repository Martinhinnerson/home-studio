// The kitchen-corner recipe: an L of two `kitchen` runs meeting at an inside corner of a room. The hob's leg
// takes the corner square (the hob is drawn at its far end); the sink's leg starts beside it. Same rules as
// kitchen-run: heights decide against windows, doors and things, and working space in front is kept free.
import type { Floor, P2 } from '../spec.ts';
import { freeWallSpans, facesInRoom, type WallFaceSpans } from '../../geom/spatial.ts';
import { penetration, rotatedRect, TOL, type Poly } from '../../geom/clearance.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { unknownMaterials, unknownMaterialText } from '../ops/material.ts';
import { OpError, parseWallRef } from '../edit-ops.ts';
import { onStairs, why, WORKTOP } from './kitchen.ts';
import { catalogueSize, fail, findRoom, inward, r3, roomsOf, wallName, wallPoint, readHouse, type Ctx, type Recipe, type RoomRef, type Values } from './common.ts';

interface Face { wi: number; side: 'left' | 'right'; wall: string; n: P2; t: number; base: WallFaceSpans; upper: WallFaceSpans; tall: WallFaceSpans }
interface Corner { room: RoomRef; hob: Face; sink: Face; c: P2 }

const add = (p: P2, a: P2, x: number, b: P2 = [0, 0], y = 0): P2 => [p[0] + a[0] * x + b[0] * y, p[1] + a[1] * x + b[1] * y];
const hits = (a: Poly, b: Poly) => (penetration(a, b) ?? 0) > TOL;
const rotOf = (n: P2) => r3(((Math.atan2(-n[0], n[1]) * 180) / Math.PI + 360) % 360);

/** The stretch of `dir` from `c`, `from` to `to` metres, as u along the face's wall. */
function uRange(f: Floor, face: Face, c: P2, dir: P2, from: number, to: number): [number, number] {
  const g = wallSegment(f.walls[face.wi], face.wi);
  const u = (x: number) => { const p = add(c, dir, x); return (p[0] - g.a[0]) * g.dir[0] + (p[1] - g.a[1]) * g.dir[1]; };
  const a = u(from), b = u(to);
  return [Math.min(a, b), Math.max(a, b)];
}
const free = (s: WallFaceSpans, [a, b]: [number, number]) => s.spans.some(x => a >= x.from - 0.005 && b <= x.to + 0.005);

/** Inside corners of a room, each with the face whose +x runs away from the corner as the hob's. */
function corners(ctx: Ctx, v: Values, room: RoomRef, depth: number, fridge: number[]): Corner[] {
  const f = room.floor, scene = ctx.scene(f);
  const faces: Face[] = facesInRoom(f, room.geom).map(fc => {
    const at = (h: number, d: number) => freeWallSpans(f, scene, fc.wall, { depth: d, height: h, within: room.geom }).find(s => s.side === fc.side)!;
    return { wi: fc.wall, side: fc.side, wall: wallName(ctx, f, fc.wall), n: inward(f, fc.wall, fc.side), t: wallSegment(f.walls[fc.wall], fc.wall).thickness,
      base: at(WORKTOP, depth), upper: at(v.height, depth), tall: at(fridge[2], fridge[1]) };
  });
  const out: Corner[] = [];
  for (const h of faces) for (const s of faces) {
    if (Math.abs(h.n[0] * s.n[0] + h.n[1] * s.n[1]) > 1e-6) continue;
    const x: P2 = [h.n[1], -h.n[0]];                                   // the hob item's +x
    if (Math.abs(x[0] - s.n[0]) > 1e-6 || Math.abs(x[1] - s.n[1]) > 1e-6) continue;
    // where the two face lines cross
    const p = wallPoint(f, h.wi, h.side, 0, h.t / 2), q = wallPoint(f, s.wi, s.side, 0, s.t / 2);
    const k = (q[0] - p[0]) * s.n[0] + (q[1] - p[1]) * s.n[1];
    const c = add(p, s.n, k);
    if (!room.geom.contains(add(c, h.n, 0.1, s.n, 0.1))) continue;
    if (!free(h.base, uRange(f, h, c, s.n, 0.02, 0.3)) || !free(s.base, uRange(f, s, c, h.n, 0.02, 0.3))) continue;
    out.push({ room, hob: h, sink: s, c });
  }
  return out;
}

interface Fit { hobLength: number; sinkLength: number; fridgeAt?: P2; upperHob: boolean; upperSink: boolean }

function tryFit(ctx: Ctx, v: Values, k: Corner, L: number, S: number, fridge: number[] | undefined): Fit | string {
  const f = k.room.floor, D = v.depth, { c, hob, sink } = k;
  const along = sink.n, up = hob.n;                                     // away from the corner along the hob wall, and along the sink wall
  const fw = fridge?.[0] ?? 0, fridgeOnHob = v.fridge === 'hob';
  const hobRange = uRange(f, hob, c, along, 0, L), sinkRange = uRange(f, sink, c, up, 0, S);
  if (!free(hob.base, hobRange)) return `${hob.wall}: ${why({ room: k.room, wi: hob.wi, side: hob.side } as any, hob.base.blockers) || 'not long enough'}`;
  if (!free(sink.base, sinkRange)) return `${sink.wall}: ${why({ room: k.room, wi: sink.wi, side: sink.side } as any, sink.base.blockers) || 'not long enough'}`;
  if (fridge) {
    const face = fridgeOnHob ? hob : sink, dir = fridgeOnHob ? along : up, end = fridgeOnHob ? L : S;
    if (!free(face.tall, uRange(f, face, c, dir, end, end + fw))) return `${face.wall}: no room for the ${fw} m fridge at the end`;
  }
  const hobEnd = L + (fridgeOnHob ? fw : 0), sinkEnd = S + (fridge && !fridgeOnHob ? fw : 0);
  const rect = (from: P2, dx: P2, x: number, dy: P2, y: number): Poly => [from, add(from, dx, x), add(from, dx, x, dy, y), add(from, dy, y)];
  const fd = Math.max(D, fridge?.[1] ?? 0);
  // the working space in front of each leg, beyond the other leg
  const zones = [rect(add(c, along, D, up, D), along, Math.max(0, hobEnd - D), up, v.clear), rect(add(c, up, D, along, D), up, Math.max(0, sinkEnd - D), along, v.clear)];
  const bodies = [rect(c, along, hobEnd, up, D), rect(add(c, up, D), up, Math.max(0, sinkEnd - D), along, D)];
  for (const r of [...zones, ...bodies]) {
    const st = onStairs(f, r);
    if (st.length) return `stairs: ${st.join(', ')}`;
  }
  const scene = ctx.scene(f);
  if (v.clear > 0) {
    const inBody = (s: Poly) => bodies.some(r => hits(r, s));
    for (const z of zones) {
      const b = scene.bodies.find(x => !x.covering && x.z0 < WORKTOP && hits(z, x.shape) && !inBody(x.shape));
      if (b) return `not ${v.clear} m free in front: ${b.id}`;
      const p = scene.pieces.find(x => x.wall.index !== hob.wi && x.wall.index !== sink.wi && hits(z, x.body));
      if (p) return `not ${v.clear} m free in front: wall ${p.wall.id}`;
    }
    const probes = [add(c, along, hobEnd - 0.02, up, fd + v.clear - 0.02), add(c, up, sinkEnd - 0.02, along, fd + v.clear - 0.02), add(c, along, D + v.clear - 0.02, up, D + v.clear - 0.02)];
    if (!probes.every(p => k.room.geom.contains(p))) return `not ${v.clear} m free in front: the room ends`;
  }
  const tall = v.upper !== 'no' && f.height >= v.height - 1e-6;
  const upperHob = tall && free(hob.upper, hobRange), upperSink = tall && free(sink.upper, uRange(f, sink, c, up, D, S));
  if (v.upper === 'yes' && !(upperHob && upperSink)) return 'wall units do not clear a window or thing up to --height (use --upper auto)';
  return { hobLength: L, sinkLength: S, upperHob, upperSink };
}

function plan(text: string, v: Values) {
  const ctx = readHouse(text);
  const appliances: string[] = v.appliances, has = (a: string) => appliances.includes(a);
  for (const key of ['worktop', 'fronts']) {
    const bad = v[key] !== undefined && unknownMaterials({ materials: ctx.raw.materials, x: { material: v[key] } })[0];
    if (bad) fail('invalid_input', `--${key}: ${unknownMaterialText(bad).replace(/^x\.material: /, '')}`);
  }
  const fridge = has('fridge') ? catalogueSize('fridge') : undefined;
  const minHob = has('hob') ? v.depth + 0.8 : v.depth + 0.6, minSink = v.depth + 0.6;
  for (const [key, min] of [['hob-length', minHob], ['sink-length', minSink]] as const)
    if (v[key] !== undefined && v[key] < min - 1e-9) fail('impossible', `--${key} must be at least ${r3(min)} m (the corner and one unit)`);
  let walls: number[] | undefined, floorId: string | undefined;
  if (v.walls !== undefined) {
    if (v.walls.length !== 2) fail('invalid_input', '--walls is the two walls of the corner: a,b');
    const refs = (v.walls as string[]).map(w => { try { return parseWallRef(ctx.raw, w); } catch (e) { if (e instanceof OpError) return fail('not_found', e.message); throw e; } });
    if (refs[0].fi !== refs[1].fi) fail('impossible', '--walls are on different floors');
    walls = refs.map(r => r.wi); floorId = ctx.house.floors[refs[0].fi].id;
  }
  const rooms = v.room !== undefined ? [findRoom(ctx.house, v.room, floorId)] : roomsOf(ctx.house, floorId);
  if (!rooms.length) fail('impossible', 'missing: a room. The run needs a room to face into: add one with room.add');
  const all = rooms.flatMap(room => corners(ctx, v, room, v.depth, fridge ?? catalogueSize('fridge')))
    .filter(k => !walls || (walls.includes(k.hob.wi) && walls.includes(k.sink.wi) && k.hob.wi !== k.sink.wi));
  if (!all.length) fail('impossible', walls ? `${v.walls.join(' and ')} do not form a free inside corner of a room` : 'no free inside corner between two walls of a room');

  // lengths: given, else the longest up to the default that fits (hob leg first)
  const down = (from: number, to: number) => { const out: number[] = []; for (let x = from; x > to + 1e-9; x -= 0.1) out.push(r3(x)); out.push(r3(to)); return out; };
  const tried = all.map(k => {
    let why_ = '';
    for (const L of v['hob-length'] !== undefined ? [v['hob-length']] : down(2.4, minHob))
      for (const S of v['sink-length'] !== undefined ? [v['sink-length']] : down(1.8, minSink)) {
        const r = tryFit(ctx, v, k, L, S, fridge);
        if (typeof r !== 'string') return { k, fit: r, why: '' };
        why_ = r;
      }
    return { k, fit: undefined, why: why_ };
  });
  const ok = tried.filter(t => t.fit);
  const describe = (t: typeof tried[number]) => ({ room: t.k.room.floor.id + '/' + t.k.room.key, walls: `${t.k.hob.wall},${t.k.sink.wall}`, hob_wall: t.k.hob.wall, sink_wall: t.k.sink.wall,
    ...(t.fit ? { hob_length: t.fit.hobLength, sink_length: t.fit.sinkLength } : {}) });
  if (!ok.length) fail('impossible', `no corner takes an L kitchen: ${[...new Set(tried.map(t => t.why))].slice(0, 4).join('; ')}`, tried.map(describe));
  if (ok.length > 1) fail('ambiguous', `an L kitchen fits ${ok.length} corners: give --walls`, ok.map(describe));

  const { k, fit } = ok[0], { hob, sink, c } = k, { hobLength: L, sinkLength: S, upperHob, upperSink } = fit!;
  const f = k.room.floor, D = v.depth;
  const run = (at: P2, rot: number, length: number, extra: Record<string, unknown>) => {
    const op: Record<string, unknown> = { op: 'item.add', floor: f.id, type: 'kitchen', at: at.map(r3), rot, size: [r3(length), D, v.height], units: Math.max(1, Math.round(length / 0.6)), handle: 'bar', ...extra };
    if (v.fronts !== undefined) op.material = v.fronts;
    if (v.worktop !== undefined) op.worktop = v.worktop;
    return op;
  };
  const ops: Record<string, unknown>[] = [
    run(add(c, sink.n, L / 2, hob.n, D / 2), rotOf(hob.n), L, { sink: false, hob: has('hob'), upper: upperHob }),
    run(add(c, hob.n, (D + S) / 2, sink.n, D / 2), rotOf(sink.n), S - D, { sink: has('sink'), hob: false, upper: upperSink }),
  ];
  const creates = [`a ${r3(L)} m kitchen run from the corner on ${hob.wall}${has('hob') ? ' with the hob at its far end' : ''}`,
    `a ${r3(S - D)} m run on ${sink.wall}${has('sink') ? ' with the sink' : ''} (the leg is ${r3(S)} m from the corner)`];
  if (fridge) {
    const onHob = v.fridge === 'hob', end = onHob ? L : S;
    const at = add(c, onHob ? sink.n : hob.n, end + fridge[0] / 2, onHob ? hob.n : sink.n, fridge[1] / 2);
    ops.push({ op: 'item.add', floor: f.id, type: 'fridge', at: at.map(r3), rot: rotOf(onHob ? hob.n : sink.n), size: [...fridge] });
    creates.push(`a fridge at the end of the ${v.fridge} leg`);
  }
  return { recipe: 'kitchen-corner', ops: ops as any, creates,
    notes: { room: f.id + '/' + k.room.key, corner: c.map(r3), hob_wall: hob.wall, sink_wall: sink.wall, hob_length: r3(L), sink_length: r3(S), wall_units: { hob: upperHob, sink: upperSink } } };
}

export const kitchenCorner: Recipe = {
  name: 'kitchen-corner',
  summary: 'an L-shaped kitchen (two fitted runs and a fridge) in a corner of a room, clear of doors and windows by height',
  params: [
    { name: 'room', type: 'text', help: 'room key or floor/key' },
    { name: 'walls', type: 'list', help: 'the two walls of the corner (ids or floor.walls[n]); needed when more than one corner fits' },
    { name: 'hob-length', type: 'length', unit: 'm', min: 1, max: 6, help: 'the leg with the hob, from the corner; left out: up to 2.4' },
    { name: 'sink-length', type: 'length', unit: 'm', min: 1, max: 6, help: 'the leg with the sink, from the corner; left out: up to 1.8' },
    { name: 'appliances', type: 'list', choices: ['sink', 'hob', 'fridge'], default: ['sink', 'hob'], help: 'what the kitchen has' },
    { name: 'fridge', type: 'choice', choices: ['hob', 'sink'], default: 'sink', help: "which leg's far end the fridge stands at" },
    { name: 'depth', type: 'length', unit: 'm', min: 0.4, max: 0.9, default: 0.62, help: 'depth of both runs' },
    { name: 'height', type: 'length', unit: 'm', min: 1.7, max: 3, default: 2.2, help: 'top of the wall units' },
    { name: 'upper', type: 'choice', choices: ['auto', 'yes', 'no'], default: 'auto', help: 'wall units; auto: per leg, where the wall is clear up to --height' },
    { name: 'clear', type: 'length', unit: 'm', min: 0, max: 2, default: 0.9, help: 'free working space required in front; 0: not checked' },
    { name: 'worktop', type: 'text', help: 'worktop material id or #rrggbb' },
    { name: 'fronts', type: 'text', help: 'front material id or #rrggbb' },
  ],
  prerequisites: ['a room with two perpendicular walls meeting in an inside corner', 'free stretches from the corner: no door or door swing, no window under the worktop, no thing or stair in the way'],
  creates: ['two `kitchen` items (item.add)', 'one `fridge` item when asked for'],
  plan,
};
