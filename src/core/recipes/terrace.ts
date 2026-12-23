// The terrace recipe: a terrace or deck against the outside of an outer wall, centred on the door there, level
// with the floor inside, with steps down and a railing when it stands high enough to need them.
import type { Floor, P2, Side } from '../spec.ts';
import { openingSpan, wallFrame } from '../../geom/openings.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { mainFloors } from '../outbuild.ts';
import { OpError, parseWallRef } from '../edit-ops.ts';
import { unknownMaterials, unknownMaterialText } from '../ops/material.ts';
import { obstacles, type Box } from './outdoor.ts';
import { fail, r3, roomsOf, wallName, wallPoint, readHouse, type Recipe, type Values } from './common.ts';

/** Above this a fall needs a railing. */
const RAIL_FROM = 0.5;
/** A higher floor than this is a balcony, not a terrace. */
const MAX_HEIGHT = 1.5;
const STEPS_FROM = 0.2;
const COMPASS: [Side, P2][] = [['n', [0, 1]], ['s', [0, -1]], ['e', [1, 0]], ['w', [-1, 0]]];

interface Face { wi: number; side: 'left' | 'right'; wall: string; out: Side; n: P2; range: [number, number]; doors: [number, number][] }

/** The faces of the floor's outer walls that look away from every room. */
function outside(ctx: ReturnType<typeof readHouse>, f: Floor): Face[] {
  const rooms = roomsOf(ctx.house, f.id), out: Face[] = [];
  const inRoom = (p: P2) => rooms.some(r => r.geom.contains(p));
  f.walls.forEach((w, i) => {
    if (!w.outer) return;
    const g = wallSegment(w, i);
    for (const side of ['left', 'right'] as const) {
      const at = (q: number, off: number) => wallPoint(f, i, side, g.length * q, off);
      if ([0.25, 0.5, 0.75].some(q => inRoom(at(q, g.thickness / 2 + 0.05)))) continue;
      const k = side === 'left' ? 1 : -1, n: P2 = [-g.dir[1] * k + 0, g.dir[0] * k + 0];
      const compass = COMPASS.find(([, d]) => Math.abs(d[0] - n[0]) < 1e-6 && Math.abs(d[1] - n[1]) < 1e-6);
      if (!compass) continue;
      const frame = wallFrame(w, i);
      const doors = w.ops.filter(o => o.kind === 'door').map(o => { const sp = openingSpan(frame, o); return [sp.from, sp.to] as [number, number]; });
      out.push({ wi: i, side, wall: wallName(ctx, f, i), out: compass[0], n, range: [-g.ext[0], g.length + g.ext[1]], doors });
    }
  });
  return out;
}

function plan(text: string, v: Values) {
  const ctx = readHouse(text), house = ctx.house, grade = house.site.grade;
  const main = mainFloors(house.floors);
  let f: Floor | undefined;
  if (v.floor !== undefined) {
    f = house.floors.find(x => x.id === v.floor);
    if (!f) fail('not_found', `there is no floor '${v.floor}'`, house.floors.map(x => ({ floor: x.id })));
  } else f = [...main].sort((a, b) => a.z - b.z).find(x => x.z >= grade - 0.05) ?? [...main].sort((a, b) => b.z - a.z)[0];
  if (!f || !f.walls.some(w => w.outer)) fail('impossible', 'missing: an outer wall to build against. Draw the walls first (wall.add with outer: true)');
  const floor = f!;
  if (v.material !== undefined) {
    const bad = unknownMaterials({ materials: ctx.raw.materials, x: { material: v.material } })[0];
    if (bad) fail('invalid_input', `--material: ${unknownMaterialText(bad).replace(/^x\.material: /, '')}`);
  }
  let height: number = v.height;
  const notes: Record<string, unknown> = {};
  if (height === undefined) {
    if (house.site.terrain) fail('impossible', 'the ground is sloped (site.terrain): a terrace stands on the highest ground under it, so give --height (its top above that ground)');
    const flush = floor.z - grade;
    if (flush > MAX_HEIGHT) fail('impossible', `floor ${floor.id} is ${r3(flush)} m above the garden: too high for a terrace (a balcony: balcony.add), or give --height`);
    height = r3(Math.max(0.05, flush));
    if (flush < 0.05) notes.height = `the floor is ${r3(flush)} m above the garden: the terrace is ${height} m high`;
  }
  let faces = outside(ctx, floor);
  if (v.wall !== undefined) {
    let wt;
    try { wt = parseWallRef(ctx.raw, v.wall); } catch (e) { if (e instanceof OpError) return fail('not_found', e.message); throw e; }
    if (house.floors[wt.fi] !== floor) fail('impossible', `wall ${v.wall} is not on floor ${floor.id}: give --floor`);
    faces = faces.filter(x => x.wi === wt.wi);
  }
  if (!faces.length) fail('impossible', v.wall ? `wall ${v.wall} has no outside face that runs north-south or east-west (and it must be outer: true)` : `no outer wall on floor ${floor.id} with an outside face running north-south or east-west`);

  const blocked = obstacles(house, ctx.raw.site?.plot !== undefined);
  const rail = v.railing === 'yes' || (v.railing === 'auto' && height >= RAIL_FROM - 1e-9);
  const steps = v.steps === 'yes' || (v.steps === 'auto' && height > STEPS_FROM + 1e-9);
  const tried = faces.map(face => {
    const [lo, hi] = face.range;
    const width = v.width ?? r3(Math.min(6, hi - lo));
    let why: string[] = [];
    if (width > hi - lo + 1e-6) return { face, width, spot: undefined, why: [`the wall is ${r3(hi - lo)} m, under --width ${width}`] };
    const t = wallSegment(floor.walls[face.wi], face.wi).thickness;
    const box = (u0: number, u1: number, a: number, b: number): Box => {
      const p = wallPoint(floor, face.wi, face.side, u0, t / 2 + a), q = wallPoint(floor, face.wi, face.side, u1, t / 2 + b);
      return [r3(Math.min(p[0], q[0])), r3(Math.min(p[1], q[1])), r3(Math.max(p[0], q[0])), r3(Math.max(p[1], q[1]))];
    };
    const door = face.doors[0];
    const want = v.position === 'start' ? lo : v.position === 'end' ? hi - width : door ? (door[0] + door[1]) / 2 - width / 2 : (lo + hi - width) / 2;
    const starts = Array.from({ length: Math.floor((hi - width - lo) / 0.1 + 1e-6) + 1 }, (_, i) => lo + i * 0.1);
    starts.push(hi - width);
    // the doors first: a place that takes the whole door, then nearest to the wanted one
    const covers = (u: number) => !door || (u <= door[0] + 1e-3 && u + width >= door[1] - 1e-3);
    starts.sort((a, b) => Number(!covers(a)) - Number(!covers(b)) || Math.abs(a - want) - Math.abs(b - want));
    for (const u of starts) {
      const rect = box(u, u + width, 0, v.depth);
      const hit = blocked.in(rect);
      const stairs = steps ? blocked.in(box(u + width / 2 - 0.6, u + width / 2 + 0.6, v.depth, v.depth + 0.8), false) : [];
      if (!hit.length && !stairs.length) return { face, width, spot: { u, rect, door: door && covers(u) }, why: [] };
      why = hit.length ? hit : stairs.map(s => 'steps: ' + s);
    }
    return { face, width, spot: undefined, why };
  });
  const ok = tried.filter(x => x.spot);
  const describe = (x: typeof tried[number]) => ({ wall: x.face.wall, facing: x.face.out, door: x.face.doors.length > 0 });
  if (!ok.length) {
    fail('impossible', `no room for a ${v.depth} m deep terrace: ${tried.slice(0, 4).map(x => `${x.face.wall}: ${x.why.slice(0, 3).join(', ')}`).join('; ')}. Try a smaller --depth or --width`, tried.map(describe));
  }
  if (ok.length > 1) fail('ambiguous', `the terrace fits against ${ok.length} walls: give --wall`, ok.map(describe));
  const { face, width, spot } = ok[0], [x0, y0, x1, y1] = spot!.rect;
  const names = new Set((house.site.features ?? []).map(x => x.name));
  const base = v.type === 'deck' ? 'Deck' : 'Terrace';
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
  const op: Record<string, unknown> = { op: 'feature.add', type: v.type, name, points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], height,
    ...(v.material !== undefined ? { material: v.material } : {}), ...(rail ? { railing: true } : {}), ...(steps ? { steps: { side: face.out, width: r3(Math.min(1.2, width)) } } : {}) };
  Object.assign(notes, { floor: floor.id, wall: face.wall, facing: face.out, width: r3(width), depth: v.depth, height, door: !!spot!.door });
  if (face.doors.length && !spot!.door) notes.door_note = 'the door on this wall is not covered by the terrace';
  if (!face.doors.length) notes.door_note = 'no door on this wall: add one (opening.add) to walk out';
  return { recipe: 'terrace', ops: [op] as any,
    creates: [`a ${r3(width)} x ${v.depth} m ${v.type} against ${face.wall} (facing ${face.out}), top ${height} m above the garden${steps ? ', steps down' : ''}${rail ? ', railing' : ''}`], notes };
}

export const terrace: Recipe = {
  name: 'terrace',
  summary: 'a terrace or deck against an outer wall, at floor level, centred on the door, with steps and railing when it stands high',
  params: [
    { name: 'wall', type: 'text', help: 'outer wall id or floor.walls[n]; needed when more than one side of the house fits' },
    { name: 'floor', type: 'text', help: 'the floor to be level with; left out: the lowest house floor at or above the garden' },
    { name: 'depth', type: 'length', unit: 'm', min: 1, max: 8, default: 3, help: 'out from the wall' },
    { name: 'width', type: 'length', unit: 'm', min: 1.5, max: 20, help: 'along the wall; left out: the wall, at most 6' },
    { name: 'position', type: 'choice', choices: ['auto', 'start', 'end'], default: 'auto', help: "along the wall; auto: centred on the door, else on the wall" },
    { name: 'height', type: 'length', unit: 'm', min: 0.05, max: 2.5, help: 'top above the garden; left out: level with the floor (needed with sloped ground)' },
    { name: 'type', type: 'choice', choices: ['terrace', 'deck'], default: 'terrace', help: 'terrace (stone) or deck (timber)' },
    { name: 'material', type: 'text', help: 'top material id or #rrggbb' },
    { name: 'railing', type: 'choice', choices: ['auto', 'yes', 'no'], default: 'auto', help: `auto: from ${RAIL_FROM} m high` },
    { name: 'steps', type: 'choice', choices: ['auto', 'yes', 'no'], default: 'auto', help: `auto: above ${STEPS_FROM} m high` },
  ],
  prerequisites: ['an outer wall running north-south or east-west', 'clear ground there: no house, building, garden feature (lawn is fine) or thing, inside the plot when one is set'],
  creates: ['one terrace or deck feature (feature.add)'],
  plan,
};
