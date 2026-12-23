// The bathroom recipe: toilet, washbasin, shower or bathtub and washer against the walls of one room, each with
// free floor in front, clear of doors, windows lower than the fixture, stairs and things that are there. A shower
// stands in a corner. The layout is searched; nothing that is in the file already is moved.
import type { P2 } from '../spec.ts';
import { freeWallSpans, facesInRoom } from '../../geom/spatial.ts';
import { penetration, rotatedRect, TOL, type Poly } from '../../geom/clearance.ts';
import { openingSpan, wallFrame } from '../../geom/openings.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { unknownMaterials, unknownMaterialText } from '../ops/material.ts';
import { onStairs, strip } from './kitchen.ts';
import { catalogueSize, fail, findRoom, inward, r3, roomsOf, wallName, wallPoint, readHouse, type Ctx, type Recipe, type RoomRef, type Values } from './common.ts';

const TYPES = ['bathtub', 'shower', 'toilet', 'washer', 'washbasin'] as const;   // the order they are placed in
type Type = typeof TYPES[number];
const MAX_NODES = 40000;
const STEP = 0.1;

interface Spot { type: Type; wi: number; wall: string; size: number[]; at: P2; rot: number; reserved: Poly; body: Poly; zone: Poly; score: number }

const hits = (a: Poly, b: Poly) => (penetration(a, b) ?? 0) > TOL;
const compatible = (a: Spot, b: Spot) => !hits(a.reserved, b.body) && !hits(a.body, b.reserved) && !hits(a.zone, b.body) && !hits(a.body, b.zone);

/** Every place `type` can stand in the room on its own. */
function spotsFor(ctx: Ctx, room: RoomRef, type: Type, v: Values): Spot[] {
  const f = room.floor, scene = ctx.scene(f);
  const size = type === 'shower' ? [v['shower-size'], v['shower-size'], 2] : [...catalogueSize(type)];
  const [w, d, h] = size, side = type === 'toilet' ? v.side : 0;
  const doors = f.walls.flatMap((wall, i) => wall.ops.filter(o => o.kind !== 'window').map(o => {
    const sp = openingSpan(wallFrame(wall, i), o);
    return wallPoint(f, i, 'left', (sp.from + sp.to) / 2, 0);
  }));
  const out: Spot[] = [];
  for (const fc of facesInRoom(f, room.geom)) {
    const g = wallSegment(f.walls[fc.wall], fc.wall), t = g.thickness, N = inward(f, fc.wall, fc.side);
    const rot = r3(((Math.atan2(-N[0], N[1]) * 180) / Math.PI + 360) % 360);
    const along = Math.sign(Math.cos(rot * Math.PI / 180) * g.dir[0] + Math.sin(rot * Math.PI / 180) * g.dir[1]);   // the item's +x along the wall
    const face = { room, wi: fc.wall, side: fc.side, wall: wallName(ctx, f, fc.wall), base: [], tall: [], upper: [], blockers: [] };
    const free = freeWallSpans(f, scene, fc.wall, { depth: d, height: h, within: room.geom }).find(s => s.side === fc.side)!;
    for (const span of free.spans) {
      const lo = span.from + side, hi = span.to - side - w;
      if (hi < lo - 1e-3) continue;
      const starts: number[] = [];
      for (let u = lo; u < hi - 1e-3; u += STEP) starts.push(u);
      starts.push(Math.max(lo, hi));
      for (const u of starts) {
        // a corner: another wall stands just past that end
        const cornerAt = (end: number, out: number) => {
          const probe = rotatedRect(wallPoint(f, fc.wall, fc.side, end + out * 0.03, t / 2 + d / 2), 0.02, 0.02, rot);
          return scene.pieces.some(p => p.wall.index !== fc.wall && hits(probe, p.body));
        };
        const startCorner = cornerAt(u, -1), endCorner = cornerAt(u + w, 1);
        if (type === 'shower' && !(along > 0 ? startCorner : endCorner)) continue;   // its open sides are +x and the front
        const body = strip(f, face, u, u + w, d);
        const zone = rotatedRect(wallPoint(f, fc.wall, fc.side, u + w / 2, t / 2 + d + v.clear / 2), w, v.clear, rot);
        if (onStairs(f, strip(f, face, u, u + w, d + v.clear)).length) continue;
        if (v.clear > 0) {
          if (![0.02, w / 2, w - 0.02].every(x => room.geom.contains(wallPoint(f, fc.wall, fc.side, u + x, t / 2 + d + v.clear - 0.02)))) continue;
          if (scene.bodies.some(b => !b.covering && b.z0 < 1 && hits(zone, b.shape))) continue;
          if (scene.pieces.some(p => p.wall.index !== fc.wall && hits(zone, p.body))) continue;
        }
        const at = wallPoint(f, fc.wall, fc.side, u + w / 2, t / 2 + d / 2).map(r3) as P2;
        const door = doors.length ? Math.min(...doors.map(p => Math.hypot(p[0] - at[0], p[1] - at[1]))) : 0;
        const tucked = startCorner || endCorner || u - lo < 0.01 || hi - u < 0.01;
        // the washbasin by the door, the rest away from it; all of them up against a corner or what stands there
        out.push({ type, wi: fc.wall, wall: face.wall, size, at, rot, body, reserved: strip(f, face, u - side, u + w + side, d), zone,
          score: (tucked ? 0 : 10) + (type === 'washbasin' ? door : -door) });
      }
    }
  }
  return out.sort((a, b) => a.score - b.score || a.wi - b.wi || a.at[0] - b.at[0] || a.at[1] - b.at[1]);
}

function layout(all: Spot[][]): { found?: Spot[]; cut: boolean } {
  let nodes = 0;
  const chosen: Spot[] = [];
  const search = (i: number): boolean => {
    if (i === all.length) return true;
    for (const s of all[i]) {
      if (++nodes > MAX_NODES) return false;
      if (!chosen.every(c => compatible(c, s))) continue;
      chosen.push(s);
      if (search(i + 1)) return true;
      chosen.pop();
    }
    return false;
  };
  return search(0) ? { found: [...chosen], cut: false } : { cut: nodes > MAX_NODES };
}

function plan(text: string, v: Values) {
  const ctx = readHouse(text);
  const fixtures = TYPES.filter(t => (v.fixtures as string[]).includes(t));
  if (!fixtures.length) fail('invalid_input', '--fixtures is empty: give at least one of toilet, washbasin, shower, bathtub, washer');
  if (v['floor-material'] !== undefined) {
    const bad = unknownMaterials({ materials: ctx.raw.materials, x: { material: v['floor-material'] } })[0];
    if (bad) fail('invalid_input', `--floor-material: ${unknownMaterialText(bad).replace(/^x\.material: /, '')}`);
  }
  const rooms = v.room !== undefined ? [findRoom(ctx.house, v.room)] : roomsOf(ctx.house);
  if (!rooms.length) fail('impossible', 'missing: a room. Add its walls (wall.add) and a room (room.add), then run again');
  const tried = rooms.map(room => {
    const all = fixtures.map(t => spotsFor(ctx, room, t, v));
    return { room, all, ...(all.every(a => a.length) ? layout(all) : { found: undefined, cut: false }) };
  });
  const ok = tried.filter(t => t.found);
  const name = (t: typeof tried[number]) => t.room.floor.id + '/' + t.room.key;
  if (!ok.length) {
    const why = tried.map(t => {
      const none = fixtures.filter((_, i) => !t.all[i].length);
      return none.length ? `${name(t)}: no wall for the ${none.join(', ')} with ${v.clear} m free in front${none.includes('shower') ? ' (a shower needs a corner)' : ''}`
        : `${name(t)}: each fixture fits alone but not all of them together${t.cut ? ' (search stopped early)' : ''}`;
    });
    fail('impossible', `no layout for ${fixtures.join(', ')}. ${why.slice(0, 4).join('; ')}. Try fewer --fixtures, a smaller --clear or --shower-size`,
      tried.map(t => ({ room: name(t), no_wall_for: fixtures.filter((_, i) => !t.all[i].length) })));
  }
  if (ok.length > 1) fail('ambiguous', `the fixtures fit in ${ok.length} rooms: give --room`, ok.map(t => ({ room: name(t) })));
  const { room, found } = ok[0];
  const ops: Record<string, unknown>[] = found!.map(s => ({ op: 'item.add', floor: room.floor.id, type: s.type, at: s.at, rot: s.rot, size: s.size }));
  if (v['floor-material'] !== undefined) ops.push({ op: 'room.set', floor: room.floor.id, room: room.key, material: v['floor-material'] });
  return {
    recipe: 'bathroom', ops: ops as any,
    creates: [...found!.map(s => `a ${s.type} (${s.size[0]} x ${s.size[1]} m) on ${s.wall} in ${room.key}`), ...(v['floor-material'] !== undefined ? [`${v['floor-material']} on the floor of ${room.key}`] : [])],
    notes: { room: name(ok[0]), clear: v.clear, fixtures: found!.map(s => ({ type: s.type, wall: s.wall, at: s.at, rot: s.rot })),
      choice: 'one layout of several possible: washbasin near the door, the rest away from it, in corners. Move items if another suits better' },
  };
}

export const bathroom: Recipe = {
  name: 'bathroom',
  summary: 'toilet, washbasin and shower (or bathtub, washer) on the walls of a room, with free floor in front of each',
  params: [
    { name: 'room', type: 'text', help: 'room key or floor/key; needed when the fixtures fit in more than one room' },
    { name: 'fixtures', type: 'list', choices: ['toilet', 'washbasin', 'shower', 'bathtub', 'washer'], default: ['toilet', 'washbasin', 'shower'], help: 'what the bathroom has' },
    { name: 'clear', type: 'length', unit: 'm', min: 0.3, max: 1.2, default: 0.6, help: 'free floor required in front of each fixture' },
    { name: 'side', type: 'length', unit: 'm', min: 0, max: 0.6, default: 0.2, help: 'free space each side of the toilet' },
    { name: 'shower-size', type: 'length', unit: 'm', min: 0.7, max: 1.4, default: 0.9, help: 'side of the square shower' },
    { name: 'floor-material', type: 'text', help: "floor material id or #rrggbb for the room (changes the room's floor); left out: unchanged" },
  ],
  prerequisites: ['a room with walls on its floor', 'free wall for each fixture: no door or door swing, no window lower than the fixture, a corner for a shower'],
  creates: ['one item per fixture (item.add)', 'the floor material (room.set) when --floor-material is given'],
  plan,
};
