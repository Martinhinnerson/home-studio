// Room commissioning (P2, #311): the devices one room needs, listed by the caller, placed by rules: switches by the
// door on the handle side, sockets spread along the walls clear of doors and windows, the smoke alarm on the ceiling
// away from walls. An entity id is written only when the caller gives it; what stays unbound is listed, and the
// existing commissioning check (core/commission.ts) says what it can match in the room.
import type { Door, Floor, Item, P2 } from '../spec.ts';
import { facesInRoom } from '../../geom/spatial.ts';
import { openingSpan, wallFrame } from '../../geom/openings.ts';
import { wallSegment } from '../../geom/wall-graph.ts';
import { commission } from '../commission.ts';
import { modelFromHouse } from '../home-graph-model.ts';
import { loadHouse } from '../index.ts';
import { isEntityId, usedEntities } from '../../ha/match.ts';
import type { HaSnapshotV1 } from '../../ha/snapshot.ts';
import { fail, findRoom, r3, readHouse, roomsOf, wallName, wallPoint, type Ctx, type Recipe, type RecipePlan, type RoomRef, type Values } from './common.ts';

export const DEVICE_WANTS = ['lamp', 'switch', 'socket', 'thermostat', 'smoke', 'motion', 'leak'] as const;
type Want = typeof DEVICE_WANTS[number];
/** Entity domains that make sense per kind; a switch point or socket takes any. */
const DOMAINS: Partial<Record<Want, string[]>> = {
  lamp: ['light', 'switch'], motion: ['binary_sensor'], leak: ['binary_sensor'], smoke: ['binary_sensor', 'sensor'], thermostat: ['climate', 'sensor'],
};
const WET = ['washer', 'washbasin', 'bathtub', 'shower', 'toilet', 'dishwasher'];
const SMOKE = { size: [0.11, 0.11, 0.04], wall: 0.5, lamp: 0.3 };

interface Ask { kind: Want; count: number; entities: string[] }

function parseAsks(list: string[], raw: unknown): Ask[] {
  const used = usedEntities(raw), mine = new Set<string>();
  const out: Ask[] = [];
  for (const s of list) {
    const m = /^([a-z]+)(?::(\d+))?(?:=(.+))?$/.exec(s);
    if (!m) fail('invalid_input', `--devices '${s}' is not kind, kind:count or kind=entity_id (e.g. socket:3, lamp=light.kitchen)`);
    const kind = m![1] as Want;
    if (!DEVICE_WANTS.includes(kind)) fail('invalid_input', `--devices does not know '${m![1]}'; choices: ${DEVICE_WANTS.join(', ')}`, DEVICE_WANTS.map(c => ({ devices: c })));
    const entities = m![3] ? m![3].split('+').map(x => x.trim()) : [];
    const count = m![2] ? Number(m![2]) : Math.max(1, entities.length);
    if (count < 1 || count > 12) fail('invalid_input', `--devices ${kind}: the count is 1 to 12, not ${count}`);
    if (entities.length > count) fail('invalid_input', `--devices ${kind}: ${entities.length} entity ids for ${count} device(s)`);
    for (const e of entities) {
      if (!isEntityId(e)) fail('invalid_input', `--devices ${kind}: '${e}' is not an entity id like ${(DOMAINS[kind] ?? ['switch'])[0]}.name`);
      const domain = e.slice(0, e.indexOf('.'));
      if (DOMAINS[kind] && !DOMAINS[kind]!.includes(domain)) fail('invalid_input', `--devices ${kind} takes a ${DOMAINS[kind]!.join(' or ')} entity, not ${e}`);
      if (used.has(e)) fail('invalid_input', `${e} is already bound in this house`);
      if (mine.has(e)) fail('invalid_input', `${e} is given twice`);
      mine.add(e);
    }
    if (out.some(a => a.kind === kind)) fail('invalid_input', `--devices names ${kind} twice: give it once, with a count`);
    out.push({ kind, count, entities });
  }
  if (!out.length) fail('invalid_input', `--devices is empty: list what the room needs (${DEVICE_WANTS.join(', ')})`);
  return out;
}

interface Face { wi: number; side: 'left' | 'right'; wall: string; /** metres along the wall where a point fits */ ok: number[] }

const STEP = 0.01;
/** Distance from p to a wall's body (0 inside it). */
function wallDistance(f: Floor, wi: number, p: P2): number {
  const g = wallSegment(f.walls[wi], wi);
  const u = Math.max(0, Math.min(g.length, (p[0] - g.a[0]) * g.dir[0] + (p[1] - g.a[1]) * g.dir[1]));
  return Math.max(0, Math.hypot(p[0] - g.a[0] - g.dir[0] * u, p[1] - g.a[1] - g.dir[1] * u) - g.thickness / 2);
}
const nearWalls = (f: Floor, p: P2, except = -1) => Math.min(Infinity, ...f.walls.map((_, i) => (i === except ? Infinity : wallDistance(f, i, p))));

/** The openings of a wall as stretches along it. */
const spans = (f: Floor, wi: number) => f.walls[wi].ops.map(o => ({ o, ...openingSpan(wallFrame(f.walls[wi], wi), o) }));

/** The wall faces of the room with every place (1 cm steps) a wall point fits: in the room, `corner` from the other
 *  walls, `gap` from every door and window, and clear of the points that are there. */
function faces(ctx: Ctx, room: RoomRef, gap: number, corner: number): Face[] {
  const f = room.floor;
  return facesInRoom(f, room.geom).map(fc => {
    const g = wallSegment(f.walls[fc.wall], fc.wall);
    const taken = f.electrical?.filter(p => p.wall === f.walls[fc.wall].src && p.side === fc.side) ?? [];
    const holes = spans(f, fc.wall), ok: number[] = [];
    for (let i = 0; i <= Math.round(g.length / STEP); i++) {
      const u = i * STEP;
      if (holes.some(s => u > s.from - gap + 1e-6 && u < s.to + gap - 1e-6)) continue;
      if (taken.some(p => Math.abs(p.offset - u) < 0.2)) continue;
      const p = wallPoint(f, fc.wall, fc.side, u, g.thickness / 2 + 0.02);
      if (!room.geom.contains(p) || nearWalls(f, p, fc.wall) < corner) continue;
      ok.push(u);
    }
    return { wi: fc.wall, side: fc.side, wall: wallName(ctx, f, fc.wall), ok };
  }).filter(x => x.ok.length);
}

interface Way { wi: number; side: 'left' | 'right'; from: number; to: number; kind: 'door' | 'open'; src: string; name: string; /** the latch (handle) end and which way is away from the hinge */ latch?: { u: number; out: 1 | -1 } }

/** The doors and open passages of the room. */
function ways(ctx: Ctx, room: RoomRef): Way[] {
  const f = room.floor;
  const out: Way[] = [];
  for (const fc of facesInRoom(f, room.geom)) {
    const g = wallSegment(f.walls[fc.wall], fc.wall);
    const along = (p: P2) => (p[0] - g.a[0]) * g.dir[0] + (p[1] - g.a[1]) * g.dir[1];
    const off = (p: P2) => Math.abs((p[0] - g.a[0]) * -g.dir[1] + (p[1] - g.a[1]) * g.dir[0]);
    for (const s of spans(f, fc.wall)) {
      if (s.o.kind === 'window') continue;
      const mid = (s.from + s.to) / 2;
      if (!room.geom.contains(wallPoint(f, fc.wall, fc.side, mid, g.thickness / 2 + 0.05))) continue;
      const door: Door | undefined = s.o.kind === 'door' ? f.doors.find(d => off(d.hinge) <= g.thickness / 2 + 0.01 && off(d.free) <= g.thickness / 2 + 0.01
        && Math.abs((along(d.hinge) + along(d.free)) / 2 - mid) < (s.o.side_lights ? (s.to - s.from) / 2 : 0.1)) : undefined;   // (a side light puts the leaf off the middle, #883)
      const latch = door ? (along(door.free) > along(door.hinge) ? { u: s.to, out: 1 as const } : { u: s.from, out: -1 as const }) : undefined;
      const wall = wallName(ctx, f, fc.wall);
      out.push({ wi: fc.wall, side: fc.side, from: s.from, to: s.to, kind: s.o.kind as 'door' | 'open', src: `${wall}@${r3(s.from)}`, name: door?.name ?? `${s.o.kind} on ${wall}`, latch });
    }
  }
  return out.sort((a, b) => Number(b.kind === 'door') - Number(a.kind === 'door') || a.wi - b.wi || a.from - b.from);
}

/** A point beside a door: on the handle side first, then the other. */
function beside(all: Face[], way: Way, dist: number, taken: { wi: number; side: string; u: number }[]) {
  const face = all.find(x => x.wi === way.wi && x.side === way.side);
  const handle = way.latch ?? { u: way.to, out: 1 as const };
  const other = handle.out > 0 ? { u: way.from, out: -1 as const } : { u: way.to, out: 1 as const };
  for (const [end, latch] of [[handle, !!way.latch], [other, false]] as const) {
    for (let d = dist; d <= dist + 0.35 + 1e-9; d += 0.05) {
      const u = end.u + end.out * d;
      const hit = face?.ok.find(x => Math.abs(x - u) <= STEP / 2 + 1e-9);
      if (hit === undefined || taken.some(t => t.wi === way.wi && t.side === way.side && Math.abs(t.u - u) < 0.15)) continue;
      return { wi: way.wi, side: way.side, wall: face!.wall, u: r3(u), handle: latch };
    }
  }
  return undefined;
}

function insidePoints(room: RoomRef, step = 0.05): P2[] {
  const [x0, y0, x1, y1] = room.geom.bounds;
  const out: P2[] = [];
  for (let i = 1; i < Math.ceil((x1 - x0) / step); i++) for (let j = 1; j < Math.ceil((y1 - y0) / step); j++) {
    const p: P2 = [r3(x0 + i * step), r3(y0 + j * step)];
    if (room.geom.contains(p)) out.push(p);
  }
  return out;
}
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const best = (pts: P2[], score: (p: P2) => number) => pts.reduce<{ p?: P2; s: number }>((m, p) => { const s = score(p); return s < m.s - 1e-9 ? { p, s } : m; }, { s: Infinity }).p;
const centreOf = (it: Item): P2 | undefined => (it.at ? [it.at[0], it.at[1]] : it.rect ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : undefined);

function plan(text: string, v: Values): RecipePlan {
  const ctx = readHouse(text);
  const asks = parseAsks(v.devices as string[], ctx.raw);
  const all = roomsOf(ctx.house);
  if (!all.length) fail('impossible', 'missing: a room. Add its walls (wall.add) and a room (room.add), or run measured-floor, then run again');
  if (v.room === undefined && all.length > 1) fail('ambiguous', 'give --room', all.map(r => ({ room: r.floor.id + '/' + r.key })));
  const room = v.room === undefined ? all[0] : findRoom(ctx.house, v.room);
  const f = room.floor, fid = f.id, name = `${fid}/${room.key}`;
  const [x0, y0, x1, y1] = room.geom.bounds, mid: P2 = [(x0 + x1) / 2, (y0 + y1) / 2];
  const inside = insidePoints(room);
  const doorways = ways(ctx, room);
  const ops: Record<string, unknown>[] = [], creates: string[] = [], placed: Record<string, unknown>[] = [], unbound: Record<string, unknown>[] = [];
  const takenWall: { wi: number; side: string; u: number }[] = [];
  const lamps: P2[] = f.lamps.map(centreOf).filter((p): p is P2 => !!p);
  let n = 0;
  const add = (kind: Want, op: Record<string, unknown>, where: Record<string, unknown>, words: string, entity?: string, mark = false) => {
    const as = mark ? `d${n++}` : undefined;
    ops.push({ ...op, ...(entity ? { entity } : {}), ...(as ? { as } : {}) });
    if (as) ops.push({ op: 'guess', id: '@' + as, quantities: ['position'] });
    creates.push(words);
    placed.push({ kind, ...where, ...(entity ? { entity } : {}) });
    if (!entity) unbound.push({ kind, ...where });
  };
  const needsDoor = (what: string) => {
    if (!doorways.length) fail('impossible', `missing: a door or open passage in ${room.key}, the ${what} goes beside it. Add one (opening.add), or leave ${what} out of --devices`);
    if (v.door === undefined) return doorways;
    const hit = doorways.filter(d => d.src === v.door || d.name === v.door);
    if (hit.length !== 1) fail('not_found', `--door '${v.door}' is not one door of ${room.key}`, doorways.map(d => ({ door: d.src, name: d.name })));
    return hit;
  };

  // the order places what has the fewest places first: switches and thermostat, then sockets, then the ceiling
  for (const a of [...asks].sort((p, q) => ['switch', 'thermostat', 'socket', 'lamp', 'smoke', 'motion', 'leak'].indexOf(p.kind) - ['switch', 'thermostat', 'socket', 'lamp', 'smoke', 'motion', 'leak'].indexOf(q.kind))) {
    const entity = (i: number) => a.entities[i];
    if (a.kind === 'switch' || a.kind === 'thermostat') {
      const doors = needsDoor(a.kind);
      if (a.kind === 'thermostat' && a.count > 1) fail('invalid_input', 'one thermostat per run');
      if (a.kind === 'switch' && a.count > doors.length) fail('impossible', `${a.count} switches for ${doors.length} door(s) in ${room.key}: one goes by each door`);
      if (a.kind === 'switch' && a.count < doors.filter(d => d.kind === 'door').length) fail('ambiguous', `${room.key} has ${doors.length} ways in: give --door, or switch:${doors.length}`, doors.map(d => ({ door: d.src, name: d.name })));
      const tight = faces(ctx, room, 0.05, 0.05);
      for (let i = 0; i < a.count; i++) {
        const way = doors[i], at = beside(tight, way, a.kind === 'switch' ? 0.15 : 0.35, takenWall);
        if (!at) fail('impossible', `no wall beside ${way.name} (${r3(way.from)} to ${r3(way.to)} m along the wall) for the ${a.kind}`);
        takenWall.push(at!);
        add(a.kind, { op: 'electrical.add', wall: at!.wall, type: a.kind, offset: at!.u, side: at!.side },
          { wall: at!.wall, offset: at!.u, side: at!.side, door: way.src, beside: at!.handle ? 'handle' : way.latch ? 'hinge (no room on the handle side)' : 'passage' },
          `a ${a.kind} on ${at!.wall} at ${at!.u} m by ${way.name}`, entity(i));
      }
    } else if (a.kind === 'socket') {
      const stretches: { x: Face; u: number }[] = faces(ctx, room, 0.1, 0.15).flatMap(x => x.ok.filter(u => !takenWall.some(t => t.wi === x.wi && t.side === x.side && Math.abs(t.u - u) < 0.2)).map(u => ({ x, u })));
      const total = stretches.length * STEP;
      if (total < a.count * 0.3) fail('impossible', `${a.count} sockets need ${r3(a.count * 0.3)} m of wall clear of doors and windows; ${room.key} has ${r3(total)} m`);
      for (let i = 0; i < a.count; i++) {
        const s = stretches[Math.min(stretches.length - 1, Math.floor(((i + 0.5) * stretches.length) / a.count))], u = r3(s.u);
        add('socket', { op: 'electrical.add', wall: s.x.wall, type: 'outlet', offset: u, side: s.x.side }, { wall: s.x.wall, offset: u, side: s.x.side }, `a socket on ${s.x.wall} at ${u} m`, entity(i));
      }
    } else if (a.kind === 'lamp') {
      const long = x1 - x0 >= y1 - y0 ? 0 : 1;
      for (let i = 0; i < a.count; i++) {
        const want: P2 = [mid[0], mid[1]];
        want[long] = (long ? y0 : x0) + ((i + 0.5) * (long ? y1 - y0 : x1 - x0)) / a.count;
        const at = room.geom.contains(want) ? (want.map(r3) as P2) : best(inside.filter(p => nearWalls(f, p) >= 0.3), p => dist(p, want));
        if (!at) fail('impossible', `no ceiling place for a lamp in ${room.key}`);
        lamps.push(at!);
        add('lamp', { op: 'lamp.add', floor: fid, kind: 'ceiling', at }, { at }, `a ceiling lamp at ${at!.join(', ')}`, entity(i), true);
      }
    } else if (a.kind === 'smoke') {
      const alarms: P2[] = [];
      const height = r3(f.height - SMOKE.size[2]);
      for (let i = 0; i < a.count; i++) {
        const free = inside.filter(p => nearWalls(f, p) >= SMOKE.wall - 1e-6 && [...lamps, ...alarms].every(q => dist(p, q) >= SMOKE.lamp - 1e-6));
        const at = best(free, p => (alarms.length ? -Math.min(...alarms.map(q => dist(p, q))) : dist(p, mid)));
        if (!at) fail('impossible', `no ceiling place for a smoke alarm in ${room.key}: it must be ${SMOKE.wall} m from every wall and ${SMOKE.lamp} m from a lamp (the room is ${r3(x1 - x0)} x ${r3(y1 - y0)} m between wall centres)`);
        alarms.push(at!);
        add('smoke', { op: 'item.add', floor: fid, type: 'box', id: freeItemId(ctx.raw, `smoke_${room.key}`, alarms.length), name: 'Smoke alarm', at, z: height, size: SMOKE.size, material: '#f2f2f0' },
          { at, z: height }, `a smoke alarm on the ceiling at ${at!.join(', ')}`, entity(i), true);
      }
    } else if (a.kind === 'motion') {
      if (a.count > 1) fail('invalid_input', 'one motion sensor per run');
      const far = doorways[0];
      const from = far ? wallPoint(f, far.wi, far.side, (far.from + far.to) / 2, 0) : mid;
      const corners = inside.filter(p => { const d = nearWalls(f, p); return d >= 0.1 && d <= 0.2; });
      const at = best(corners, p => -dist(p, from));
      if (!at) fail('impossible', `no corner for a motion sensor in ${room.key}`);
      const z = r3(Math.min(2.2, f.height - 0.1)), facing = Math.round((Math.atan2(mid[1] - at![1], mid[0] - at![0]) * 180) / Math.PI + 360) % 360;
      add('motion', { op: 'sensor.add', floor: fid, kind: 'motion', room: room.key, at, z, facing }, { at, z, facing }, `a motion sensor in the corner at ${at!.join(', ')}`, entity(0));
    } else {
      const wet = f.furniture.filter(it => (WET.includes(it.type) || (it.type === 'kitchen' && (it as any).sink)) && centreOf(it) && room.geom.contains(centreOf(it)!));
      if (a.count > wet.length) fail('impossible', `${a.count} leak sensor(s) but ${wet.length} washer, washbasin, shower, bathtub, toilet or sink in ${room.key}: add the fixtures first (recipe run bathroom), or use sensor.add with the place`);
      for (let i = 0; i < a.count; i++) {
        const at = centreOf(wet[i])!.map(r3) as P2;
        add('leak', { op: 'sensor.add', floor: fid, kind: 'leak', at }, { at, by: wet[i].uid }, `a leak sensor by ${wet[i].uid}`, entity(i));
      }
    }
  }
  return {
    recipe: 'room-devices', ops: ops as any, creates,
    notes: { room: name, placed, unbound,
      rules: 'switch and thermostat by the door on the handle side; sockets spread over the wall 0.1 m clear of doors and windows and 0.15 m from corners; smoke alarm on the ceiling 0.5 m from walls; lamps along the longer axis; motion sensor in the corner farthest from the door; leak sensor at a wet fixture. Positions are rules of thumb, not an installation design' },
  };
}

/** An id for the alarm that no item has. */
function freeItemId(raw: any, base: string, n: number): string {
  const text = JSON.stringify(raw);
  let id = n > 1 ? `${base}_${n}` : base;
  for (let i = n + 1; text.includes(`"id":"${id}"`); i++) id = `${base}_${i}`;
  return id;
}

/** What the commissioning check still finds unbound in the room after the ops (no snapshot: no candidates). */
function report(after: string, p: RecipePlan): Record<string, unknown> {
  const loaded = loadHouse(after, { lenient: true });
  const empty = { instance: {}, capabilities: {}, areas: [], devices: [], entities: [], states: [] } as unknown as HaSnapshotV1;
  const r = commission(modelFromHouse(loaded.house, loaded.document.raw(), 'recipe'), empty);
  const room = p.notes.room as string;
  return {
    commissioning: {
      unbound: r.targets.filter(t => t.room === room || t.id === room).map(t => ({ target: t.id, kind: t.kind, name: t.name, writable: t.applicable })),
      next: 'home-studio commission <house.yaml> --snapshot <snapshot.json> ranks candidates for these. It does not match switches, sockets, sensors or the smoke alarm yet: see unbound',
    },
  };
}

export const roomDevices: Recipe = {
  name: 'room-devices',
  summary: 'commission a room: lamps, switches, sockets, thermostat, smoke alarm, motion and leak sensors placed by rules',
  params: [
    { name: 'room', type: 'text', help: 'room key or floor/key; needed when the house has more than one room' },
    { name: 'devices', type: 'list', required: true, help: `what the room needs: ${DEVICE_WANTS.join(', ')}, each as kind, kind:count, kind=entity_id or kind:2=id+id. Only the entity ids you give are written` },
    { name: 'door', type: 'text', help: 'which door the switch goes by when the room has several (a candidate from the error)' },
  ],
  prerequisites: ['a room with walls', 'a door or open passage for a switch or thermostat', 'wet fixtures for a leak sensor', 'entity ids, when given, are not bound elsewhere'],
  creates: ['lamps (lamp.add), wall points (electrical.add), sensors (sensor.add), the smoke alarm as a small box on the ceiling (item.add)'],
  plan,
  report,
};
