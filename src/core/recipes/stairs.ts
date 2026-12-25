// The stairs recipe: a straight or U stair along a wall from one floor to the next, with room to step on and
// off, and the opening it leaves in the floor above (automatic, geom/stairwell.ts) checked against what stands
// up there. The ops are one stair.add (and a stairwell.set only to take the balustrade away).
import type { Floor, House, P2, Stair } from '../spec.ts';
import { floorAbove } from '../ops/stair.ts';
import { OpError, parseWallRef } from '../edit-ops.ts';
import { stairChecks, stairLayout, type Rect4 } from '../../geom/stair-layout.ts';
import { merge } from '../../geom/stairwell.ts';
import { openPassages, facesInRoom } from '../../geom/spatial.ts';
import { penetration, TOL, type Poly } from '../../geom/clearance.ts';
import { openingSpan, wallFrame } from '../../geom/openings.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { fail, findRoom, inward, r3, roomsOf, wallName, wallPoint, readHouse, type Ctx, type Recipe, type RoomRef, type Values } from './common.ts';

type Up = 'n' | 's' | 'e' | 'w';
const UP: Record<Up, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const poly = (r: Rect4): Poly => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
const hits = (a: Poly, b: Poly) => (penetration(a, b) ?? 0) > TOL;
/** The corners and middle of a rect, just inside it. */
const probes = (r: Rect4): P2[] => {
  const e = 0.02, xs = [r[0] + e, (r[0] + r[2]) / 2, r[2] - e], ys = [r[1] + e, (r[1] + r[3]) / 2, r[3] - e];
  return xs.flatMap(x => ys.map(y => [x, y] as P2));
};

/** Steps, going and the length along the wall of each shape. */
function sizes(gap: number, v: Values) {
  const lo = Math.ceil(gap / 0.2 - 1e-6), hi = Math.floor(gap / 0.14 + 1e-6);
  let n = Math.min(hi, Math.max(lo, Math.round(gap / v.riser)));
  if (v.shape === 'u' && n % 2 === 0) n = n + 1 <= hi && (n - 1 < lo || gap / v.riser > n) ? n + 1 : n - 1;   // two flights and a landing: an odd count shares them evenly
  if (n < 3 || n < lo || n > hi) fail('impossible', `no step count climbs ${r3(gap)} m with risers of 0.14 to 0.2 m${v.shape === 'u' ? ' in two equal flights' : ''}: try --shape straight`);
  const flight = v.shape === 'u' ? (n - 1) / 2 : n;
  return { steps: n, riser: gap / n, flight, length: r3(flight * v.going + (v.shape === 'u' ? v.width : 0)), depth: r3(v.shape === 'u' ? 2 * v.width : v.width) };
}

interface Face { room: RoomRef; wi: number; side: 'left' | 'right'; wall: string }
interface Spot { up: Up; along: number; rect: Rect4; turn?: 'left' | 'right'; open: 'left' | 'right' }

/** What is wrong with a stair here: an empty list when it can be built. */
function problems(ctx: Ctx, lower: Floor, upper: Floor, face: Face, v: Values, gap: number, z: ReturnType<typeof sizes>, up: Up, along: number) {
  const g = wallSegment(lower.walls[face.wi], face.wi), N = inward(lower, face.wi, face.side), U = UP[up], t = g.thickness;
  const forward = U[0] * g.dir[0] + U[1] * g.dir[1] > 0;
  // a box by distance `s` along the walk from the foot and `a..b` off the wall face
  const box = (s0: number, s1: number, a: number, b: number): Rect4 => {
    const u = (s: number) => (forward ? along + s : along + z.length - s);
    const p = wallPoint(lower, face.wi, face.side, u(s0), t / 2 + a), q = wallPoint(lower, face.wi, face.side, u(s1), t / 2 + b);
    return [r3(Math.min(p[0], q[0])), r3(Math.min(p[1], q[1])), r3(Math.max(p[0], q[0])), r3(Math.max(p[1], q[1]))];
  };
  const rect = box(0, z.length, 0, z.depth);
  // the way the walker's right hand points, and so which side the wall is on
  const right: P2 = [U[1], -U[0]];
  const wallRight = right[0] * N[0] + right[1] * N[1] < 0;
  const open: 'left' | 'right' = wallRight ? 'left' : 'right';
  const u = v.shape === 'u';
  const spot: Spot = { up, along, rect, open, ...(u ? { turn: open } : {}) };   // a u's first flight runs along the wall
  const stair = { src: 'new', rect, up, shape: v.shape, turn: spot.turn, width: u ? v.width : undefined, landing: undefined, z: 0, rise: gap, steps: u ? undefined : z.steps, ...(u ? { flights: [z.flight + 1, z.flight] } : {}) } as unknown as Stair;
  const L = stairLayout(stair, lower.height);
  const out: string[] = [];
  const c = v.clear;
  const foot = box(-c, 0, 0, u ? v.width : z.depth);
  const top = u ? box(-c, 0, v.width, z.depth) : box(z.length, z.length + c, 0, z.depth);
  const wellRects = merge(L.parts.flatMap(p => p.treads).filter(tr => tr.z < gap - 0.02).map(tr => tr.rect));

  const clash = (f: Floor, r: Rect4, what: string, doors: boolean, rooms: RoomRef[]) => {
    const scene = ctx.scene(f), shape = poly(r);
    for (const b of scene.bodies) if (!b.covering && hits(shape, b.shape)) out.push(`${what}: ${b.id}`);
    for (const p of scene.pieces) if (hits(shape, p.body)) out.push(`${what}: wall ${wallName(ctx, f, p.wall.index)} on ${f.id}`);
    if (doors) {
      for (const id of new Set(scene.doors.filter(d => hits(shape, d.swing) || hits(shape, d.passage)).map(d => d.id))) out.push(`${what}: the door ${id}`);
      for (const o of openPassages(f)) if (hits(shape, o.poly)) out.push(`${what}: the opening ${o.id}`);
    }
    for (const s of f.stairs) if (hits(shape, poly(s.rect as Rect4))) out.push(`${what}: ${s.src}`);
    for (const w of f.wells ?? []) if (w.rects.some(x => hits(shape, poly(x)))) out.push(`${what}: the stairwell of ${w.src}`);
    if (!probes(r).every(p => rooms.some(room => room.geom.contains(p)))) out.push(`${what}: outside ${rooms.length === 1 ? 'room ' + rooms[0].key : 'the rooms of floor ' + f.id}`);
  };
  clash(lower, rect, 'the stair', true, [face.room]);
  clash(lower, foot, `the ${c} m to step on at the foot`, false, roomsOf(ctx.house, lower.id));
  const upRooms = roomsOf(ctx.house, upper.id);
  clash(upper, top, `the ${c} m to step off on ${upper.id}`, false, upRooms);
  for (const r of wellRects) clash(upper, r, `the opening in ${upper.id}`, false, upRooms);
  // a window the stair climbs past: the treads in front of it must stay under its sill
  const w = lower.walls[face.wi], frame = wallFrame(w, face.wi);
  for (const o of w.ops) {
    if (o.kind !== 'window') continue;
    const sp = openingSpan(frame, o);
    const a = wallPoint(lower, face.wi, face.side, sp.from, t / 2 + 0.05), b = wallPoint(lower, face.wi, face.side, sp.to, t / 2 + 0.05);
    const front: Rect4 = [Math.min(a[0], b[0]) - 0.001, Math.min(a[1], b[1]) - 0.001, Math.max(a[0], b[0]) + 0.001, Math.max(a[1], b[1]) + 0.001];
    const high = Math.max(0, ...L.parts.flatMap(p => p.treads).filter(tr => hits(poly(tr.rect), poly(front))).map(tr => tr.z));
    if (high > (o.sill ?? 0.9) + 1e-6) out.push(`the stair: the window at ${r3(sp.from)}-${r3(sp.to)} m (sill ${r3(o.sill ?? 0.9)} m, the treads reach ${r3(high)} m)`);
  }
  return { spot, layout: L, wells: wellRects, stair, out: [...new Set(out)] };
}

function floorsOf(house: House, v: Values) {
  const id = (s: string, k: string) => house.floors.findIndex(f => f.id === s) >= 0 ? house.floors.findIndex(f => f.id === s)
    : fail('not_found', `there is no floor '${s}' (--${k}). Floors: ${house.floors.map(f => f.id).join(', ')}`, house.floors.map(f => ({ [k]: f.id })));
  let fi: number;
  if (v.floor !== undefined) fi = id(v.floor, 'floor');
  else {
    const from = house.floors.map((_, i) => i).filter(i => floorAbove(house, i));
    if (!from.length) fail('impossible', 'missing: a floor above to climb to. Add one with floor.add (and its walls and a room), then run again');
    if (from.length > 1) fail('ambiguous', 'more than one floor has a floor above: give --floor', from.map(i => ({ floor: house.floors[i].id, to: floorAbove(house, i)!.id })));
    fi = from[0];
  }
  if (v.to !== undefined) id(v.to, 'to');
  let above;
  try { above = floorAbove(house, fi, v.to); } catch (e) { if (e instanceof OpError) return fail('impossible', e.message); throw e; }
  if (!above) return fail('impossible', `missing: a floor above ${house.floors[fi].id}. Add one with floor.add (and its walls and a room), then run again`);
  return { fi, lower: house.floors[fi], upper: house.floors.find(f => f.id === above.id)!, gap: above.gap };
}

function plan(text: string, v: Values) {
  const ctx = readHouse(text);
  const { lower, upper, gap } = floorsOf(ctx.house, v);
  if (!lower.walls.length) fail('impossible', `missing: walls on floor ${lower.id}. Add them with wall.add, and a room with room.add`);
  if (!roomsOf(ctx.house, lower.id).length) fail('impossible', `missing: a room on floor ${lower.id}. Add one with room.add, then run again`);
  if (!roomsOf(ctx.house, upper.id).length) fail('impossible', `missing: a room on floor ${upper.id} for the stair to arrive in. Add its walls (wall.add) and a room (room.add), then run again`);
  const z = sizes(gap, v);
  if (z.riser > 0.2 + 1e-9 || z.riser < 0.14 - 1e-9) fail('impossible', `the floors are ${r3(gap)} m apart: ${z.steps} steps of ${r3(z.riser)} m is outside 0.14 to 0.2 m`);

  let wall: number | undefined;
  if (v.wall !== undefined) {
    let wt;
    try { wt = parseWallRef(ctx.raw, v.wall); } catch (e) { if (e instanceof OpError) return fail('not_found', e.message); throw e; }
    if (ctx.house.floors[wt.fi] !== lower) fail('impossible', `wall ${v.wall} is not on floor ${lower.id}`);
    wall = wt.wi;
  }
  const rooms = v.room !== undefined ? [findRoom(ctx.house, v.room, lower.id)] : roomsOf(ctx.house, lower.id);
  if (rooms[0].floor !== lower) fail('impossible', `room ${v.room} is not on floor ${lower.id}`);
  const faces: Face[] = rooms.flatMap(room => facesInRoom(lower, room.geom).filter(fc => wall === undefined || fc.wall === wall)
    .map(fc => ({ room, wi: fc.wall, side: fc.side, wall: wallName(ctx, lower, fc.wall) })));
  if (!faces.length) fail('impossible', `wall ${v.wall} is not a wall of room ${v.room ?? '(any)'}`);
  const straight = faces.filter(f => { const d = wallSegment(lower.walls[f.wi], f.wi).dir; return Math.abs(d[0]) < 1e-6 || Math.abs(d[1]) < 1e-6; });
  if (!straight.length) fail('impossible', `a stair's rect runs east-west or north-south: ${v.wall} is at an angle. Choose another wall`);

  // every face and walking direction, every position along it (2 cm apart, and both ends)
  const tried = straight.flatMap(face => {
    const g = wallSegment(lower.walls[face.wi], face.wi);
    const ups = (Math.abs(g.dir[0]) > 0.5 ? ['e', 'w'] : ['n', 's']) as Up[];
    const lo = -g.ext[0], hi = g.length + g.ext[1] - z.length;
    return ups.filter(up => v.up === undefined || up === v.up).map(up => {
      const at: number[] = [];
      for (let a = lo; a < hi - 1e-9; a += 0.02) at.push(r3(a));
      if (hi >= lo) at.push(r3(hi));
      const all = at.map(a => problems(ctx, lower, upper, face, v, gap, z, up, a));
      return { face, up, all, ok: all.filter(x => !x.out.length) };
    });
  });
  if (!tried.length) fail('invalid_input', `--up ${v.up} does not run along ${v.wall ?? 'those walls'}: give e or w on an east-west wall, n or s on a north-south one`);
  const fits = tried.filter(t => t.ok.length);
  const describe = (t: typeof tried[number]) => ({ room: lower.id + '/' + t.face.room.key, wall: t.face.wall, up: t.up });
  if (!fits.length) {
    // the closest miss: the position with the fewest problems
    const best = tried.flatMap(t => t.all.map(x => ({ t, x }))).sort((a, b) => a.x.out.length - b.x.out.length)[0];
    const need = r3(z.length + (v.shape === 'u' ? 1 : 2) * v.clear);
    const longest = r3(Math.max(...straight.map(f => wallSegment(lower.walls[f.wi], f.wi).length)));
    const other = v.shape === 'straight' ? '; try --shape u (shorter, twice as deep)' : '; try --shape straight';
    fail('impossible', `no place for a ${v.shape} stair of ${z.steps} steps (${z.length} x ${z.depth} m, ${need} m along the wall with room to step on and off)` +
      (best ? `. Closest: ${best.t.face.wall} up ${best.t.up}: ${best.x.out.slice(0, 4).join('; ')}` : `: the longest wall is ${longest} m`) + other);
  }
  if (fits.length > 1) {
    const list = fits.map(describe);
    const differ = (['wall', 'up', 'room'] as const).filter(k => new Set(list.map(c => c[k])).size > 1).map(k => '--' + k);
    fail('ambiguous', `the stair fits ${fits.length} ways: give ${differ.join(' and ')}`, list);
  }
  const { face, up, ok } = fits[0];
  // `position` is along the walk: start keeps the foot as early as it fits
  const forward = ((d: P2) => UP[up][0] * d[0] + UP[up][1] * d[1] > 0)(wallSegment(lower.walls[face.wi], face.wi).dir);
  const byWalk = forward ? ok : [...ok].reverse();
  const pick = v.position === 'start' ? byWalk[0] : v.position === 'end' ? byWalk[byWalk.length - 1] : byWalk[Math.floor((byWalk.length - 1) / 2)];
  const { spot, layout, wells, stair } = pick;
  // a u's flights each have an open side of their own, so auto rails both
  const rail = v.railing === 'auto' ? (v.shape === 'u' ? 'both' : spot.open) : v.railing;
  const op: Record<string, unknown> = { op: 'stair.add', floor: lower.id, to: upper.id, rect: spot.rect, up,
    ...(v.shape === 'u' ? { shape: 'u', turn: spot.turn, width: v.width, flights: [z.flight + 1, z.flight] } : { steps: z.steps }),
    ...(rail !== 'none' ? { railing: rail } : {}), as: 'stair' };
  const ops: Record<string, unknown>[] = [op];
  if (v.balustrade === 'no') ops.push({ op: 'stairwell.set', stair: '@stair', rail: false });
  const goings = layout.parts.filter(p => p.flight).map(p => r3(p.going!));
  const opening = wells.map(r => r.map(r3));
  const warnings = stairChecks(stair, lower.height, { id: upper.id, gap });
  return {
    recipe: 'stairs', ops: ops as any,
    creates: [`a ${v.shape} stair from ${lower.id} to ${upper.id}: ${z.steps} steps of ${r3(z.riser)} m, treads ${r3(goings[0])} m, ${v.width} m wide, along ${face.wall} in ${face.room.key}`,
      `an opening in ${upper.id} over the treads (${opening.map(r => `${r3(r[2] - r[0])} x ${r3(r[3] - r[1])} m`).join(' + ')})${v.balustrade === 'no' ? ' without a balustrade' : ' with a balustrade'}`],
    notes: { room: lower.id + '/' + face.room.key, wall: face.wall, up, rect: spot.rect, rise: r3(gap), steps: z.steps, riser: r3(z.riser), going: goings[0], opening, clear: v.clear, ...(warnings.length ? { warnings } : {}) },
  };
}

export const stairsRecipe: Recipe = {
  name: 'stairs',
  summary: 'a straight or U stair along a wall up to the floor above, with the opening it leaves in that floor',
  params: [
    { name: 'floor', type: 'text', help: 'the floor the stair starts on; needed when more than one floor has a floor above' },
    { name: 'to', type: 'text', help: 'the floor it climbs to; left out: the next one up' },
    { name: 'room', type: 'text', help: 'room key on the lower floor' },
    { name: 'wall', type: 'text', help: 'wall id or floor.walls[n] on the lower floor; needed when more than one wall fits' },
    { name: 'up', type: 'choice', choices: ['n', 's', 'e', 'w'], help: 'the way you walk going up the first flight; needed when both ways fit' },
    { name: 'shape', type: 'choice', choices: ['straight', 'u'], default: 'straight', help: 'straight, or u: two flights and a landing, shorter and twice as deep' },
    { name: 'width', type: 'length', unit: 'm', min: 0.7, max: 1.5, default: 0.9, help: 'width of a flight' },
    { name: 'riser', type: 'length', unit: 'm', min: 0.14, max: 0.2, default: 0.18, help: 'riser aimed for; the step count rounds it' },
    { name: 'going', type: 'length', unit: 'm', min: 0.22, max: 0.32, default: 0.26, help: 'depth of a tread' },
    { name: 'clear', type: 'length', unit: 'm', min: 0.6, max: 2, default: 0.9, help: 'free floor required to step on and off' },
    { name: 'position', type: 'choice', choices: ['start', 'centre', 'end'], default: 'start', help: 'along the walk: the foot as early as it fits, the middle, or as late' },
    { name: 'railing', type: 'choice', choices: ['auto', 'left', 'right', 'both', 'none'], default: 'auto', help: 'railing as you walk up; auto: the side away from the wall (both for a u)' },
    { name: 'balustrade', type: 'choice', choices: ['yes', 'no'], default: 'yes', help: 'balustrade round the opening on the floor above' },
  ],
  prerequisites: ['a floor above, with a room over the stair', 'walls and a room on the lower floor', 'a free east-west or north-south wall long enough for the flights and a step-on space, nothing where the floor above is opened'],
  creates: ['one stair (stair.add) with the next floor up as its top', 'the opening in the floor above and its balustrade (derived from the stair; stairwell.set only to remove the balustrade)'],
  plan,
};
