// Mirroring whole rooms with their walls (#210), and the two ops select.mirror plans for it: `structure.mirror`
// (walls with their doors and windows, and rooms) and `item.mirror-shape` (src/core/mirror-shapes.ts). The walls
// a selection takes are the ones picked, the ones along (or inside) a picked room, and for walls picked alone the
// rooms they close. Nothing outside the selection may share them: then the mirror is refused, naming the wall.
// A wall keeps its `from` and `to` roles, so offsets along it stay; what the reflection turns over (which side of
// the wall is which) is written anew: a door's swing, faces' finishes, electrical points' sides, a curve's bulge.
// A copy gets new ids and no Home Assistant entity or area, and no certainty marks.
import type { HouseDocument, Path } from '../document.ts';
import { uidKey, uids } from '../normalize.ts';
import type { Unlock } from '../certainty.ts';
import { from, inside, movePaths, pathRuns, rect, rings, segment, type Seg } from './hidden-carry.ts';
import { roomGeometry } from '../../geom/room-geometry.ts';
import type { P2 } from '../spec.ts';
import { ensureStableId, stableIds } from '../stable-ids.ts';
import { OpError } from '../edit-ops.ts';
import { freshName, groupTarget, unbound, type Skipped } from './group.ts';
import { mirrorShape } from '../mirror-shapes.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export type RefusalKind = 'shared' | 'joined' | 'stands' | 'occupied' | 'outline' | 'floors';
/** Why walls and rooms cannot be mirrored, with what the editor needs to say it in the person's words. */
export class MirrorRefusal extends OpError {
  constructor(readonly kind: RefusalKind, message: string, readonly vars: { wall?: string; line?: [P2, P2]; length?: number; room?: string; what?: string } = {}) { super(message, 'ids'); }
}

/** Reflection across the line through `p0` at `theta` degrees. */
export function mirrorFrame(p0: P2, theta: number) {
  const t = (theta * Math.PI) / 180, u: P2 = [Math.cos(t), Math.sin(t)];
  // lines along the grid and at 45 degrees keep millimetres; any other angle keeps a tenth, so lengths stay
  const k = Math.abs(theta / 45 - Math.round(theta / 45)) < 1e-9 ? 1000 : 10000;
  const r = (v: number) => Math.round(v * k) / k + 0;
  const dir = (v: P2): P2 => { const s = v[0] * u[0] + v[1] * u[1]; return [2 * s * u[0] - v[0], 2 * s * u[1] - v[1]]; };
  const point = (p: P2): P2 => { const d = dir([p[0] - p0[0], p[1] - p0[1]]); return [r(p0[0] + d[0]), r(p0[1] + d[1])]; };
  return { point, dir, theta, axes: k === 1000 };
}
type Frame = ReturnType<typeof mirrorFrame>;

export function lineFrame(line: [P2, P2]): Frame {
  return mirrorFrame(line[0], (Math.atan2(line[1][1] - line[0][1], line[1][0] - line[0][0]) * 180) / Math.PI);
}

// --- what the selection takes ----------------------------------------------------------------------

/** Whether a room's outline runs along this wall: parallel, on it or on its face, and for more than a corner. */
function along(s: Seg, room: any): boolean {
  return rings(room).some((ring) => ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6 || Math.abs((b[0] - a[0]) * s.u[1] - (b[1] - a[1]) * s.u[0]) / len > 0.03) return false;
    if (Math.abs((a[0] - s.a[0]) * s.u[1] - (a[1] - s.a[1]) * s.u[0]) > s.t / 2 + 0.03) return false;
    const [p, q] = [a, b].map((v) => (v[0] - s.a[0]) * s.u[0] + (v[1] - s.a[1]) * s.u[1]).sort((x, y) => x! - y!);
    return Math.min(q!, s.length) - Math.max(p!, 0) > Math.min(s.t / 2 + 0.05, s.length / 2);
  }));
}
const middle = (s: Seg): P2 => [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];

export interface Structure {
  fi: number;
  walls: number[];
  rooms: number[];
  /** the things standing in them, as refs select.mirror takes */
  things: string[];
  /** corners of everything mirrored, for the middle to mirror about */
  points: P2[];
  skipped: Skipped[];
}

const roomName = (r: any) => String(r?.name ?? r?.key ?? 'a room');

/** What mirroring these walls and rooms takes with it. With a line, also whether it may be done. */
export function structureOf(raw: any, refs: string[]): Structure & { segs: Seg[] } {
  const picked = refs.map((r) => groupTarget(raw, r));
  const fi = picked[0]!.path[1] as number;
  if (picked.some((t) => t.path[0] !== 'floors' || t.path[1] !== fi)) throw new MirrorRefusal('floors', 'cannot mirror: the walls and rooms are on several floors');
  const floor = raw.floors[fi], allRooms: any[] = floor.rooms ?? [];
  const segs: Seg[] = (floor.walls ?? []).map((w: any) => segment(raw, floor, w));
  const walls = new Set<number>(), rooms = new Set<number>();
  for (const t of picked) (t.list === 'walls' ? walls : rooms).add(t.path[3] as number);
  const within = (i: number) => segs.forEach((s, w) => { if (inside(middle(s), allRooms[i]) && !allRooms.some((r, j) => j !== i && along(s, r))) walls.add(w); });
  for (const i of rooms) { segs.forEach((s, w) => { if (along(s, allRooms[i])) walls.add(w); }); within(i); }
  // walls picked alone: the rooms they close come with them
  allRooms.forEach((r, i) => {
    const bounds = segs.flatMap((s, w) => (along(s, r) ? [w] : []));
    if (!rooms.has(i) && bounds.length && bounds.every((w) => walls.has(w))) { rooms.add(i); within(i); }
  });
  const things: string[] = [], sec = String(floor.id), ids = uids(raw);
  const taken = [...rooms].map((i) => allRooms[i]), others = allRooms.filter((_, i) => !rooms.has(i));
  for (const list of ['furniture', 'devices', 'lamps', 'motion', 'leaks', 'power']) (floor[list] ?? []).forEach((e: any, i: number) => {
    const p = centre(e);
    if (!p) return;
    const onWall = [...walls].some((w) => from(segs[w]!, p) <= segs[w]!.t / 2 + 0.05);
    if (!taken.some((r) => inside(p, r)) && !(onWall && !others.some((r) => inside(p, r)))) return;
    const ref = ['motion', 'leaks', 'power'].includes(list) ? `${sec}.${list}[${i}]` : ids.get(uidKey(sec, list, i));
    if (ref) things.push(ref);
  });
  const points: P2[] = [...[...walls].flatMap((w) => [segs[w]!.a, segs[w]!.b]), ...taken.flatMap((r) => rings(r).flat())];
  return { fi, walls: [...walls].sort((a, b) => a - b), rooms: [...rooms].sort((a, b) => a - b), things, points, skipped: [], segs };
}
function centre(e: any): P2 | null {
  if (Array.isArray(e?.at)) return [+e.at[0], +e.at[1]];
  if (Array.isArray(e?.rect)) return [(+e.rect[0] + +e.rect[2]) / 2, (+e.rect[1] + +e.rect[3]) / 2];
  if (Array.isArray(e?.points) && e.points.length) return [0, 1].map((k) => e.points.reduce((s: number, p: any) => s + +p[k], 0) / e.points.length) as P2;
  return null;
}

/** structureOf, refused when something outside the selection shares a wall, would be left behind or is in the way. */
export function planStructure(raw: any, refs: string[], line: [P2, P2], copy: boolean): Structure {
  const s = structureOf(raw, refs), floor = raw.floors[s.fi], f = lineFrame(line);
  const allRooms: any[] = floor.rooms ?? [], walls = new Set(s.walls), rooms = new Set(s.rooms);
  const fid = String(floor.id);
  const wallSaid = (w: number) => {
    const e = floor.walls[w], seg = s.segs[w]!;
    return { wall: String((!Array.isArray(e) && e.id) || `${fid}.walls[${w}]`), line: [seg.a, seg.b] as [P2, P2], length: seg.length };
  };
  for (const w of s.walls) {
    const other = allRooms.findIndex((r, i) => !rooms.has(i) && along(s.segs[w]!, r));
    if (other >= 0) {
      const room = roomName(allRooms[other]);
      throw new MirrorRefusal('shared', `cannot mirror: wall ${wallSaid(w).wall} is also ${room}'s, which is not selected`, { ...wallSaid(w), room });
    }
  }
  const moved: Seg[] = s.walls.map((w) => { const g = s.segs[w]!, a = f.point(g.a), b = f.point(g.b); return { ...g, a, b, u: [(b[0] - a[0]) / g.length, (b[1] - a[1]) / g.length] }; });
  if (!copy) {
    // a wall left where it is that meets one that moves: the joint must still be there afterwards
    s.segs.forEach((x, w) => {
      if (walls.has(w)) return;
      const joints = s.walls.flatMap((v) => {
        const g = s.segs[v]!, reach = Math.max(g.t, x.t) / 2 + 0.02;
        return [...[x.a, x.b].filter((p) => from(g, p) <= reach), ...[g.a, g.b].filter((p) => from(x, p) <= reach)];
      });
      if (joints.some((p) => !moved.some((g) => from(g, p) <= Math.max(g.t, x.t) / 2 + 0.02))) {
        throw new MirrorRefusal('joined', `cannot mirror in place: wall ${wallSaid(w).wall} joins the selection and would be left behind`, wallSaid(w));
      }
    });
  }
  const taken = [...rooms].map((i) => allRooms[i]);
  for (const list of ['stairs', 'voids', 'blocks', 'chimneys', 'balconies']) for (const [i, e] of (floor[list] ?? []).entries()) {
    const p = centre(e) ?? (Array.isArray(e?.rects) ? centre({ rect: e.rects[0] }) : null);
    const room = p && taken.find((r) => inside(p, r));
    if (!room) continue;
    const what = list === 'stairs' ? 'a stair' : list === 'voids' ? 'a floor opening' : list === 'blocks' ? 'a solid block' : list === 'chimneys' ? 'a chimney' : 'a balcony';
    if (!copy) throw new MirrorRefusal('stands', `cannot mirror: ${what} stands in ${roomName(room)}, and it is not mirrored yet`, { room: roomName(room), what: list });
    s.skipped.push({ ref: `${fid}.${list}[${i}]`, why: `${what} is not mirrored yet` });
  }
  const others = allRooms.filter((_, i) => copy || !rooms.has(i));
  for (const r of taken) {
    const shape = mirrorRoomShape(r, f);
    const label = (x: any) => roomGeometry({ rects: x.rects ?? [], ...(x.points ? { points: x.points } : {}) } as any).label as P2;
    const there = others.find((o) => inside(label(shape), o) || inside(label(o), shape));
    if (there) throw new MirrorRefusal('occupied', `cannot mirror there: ${roomName(there)} already has that place`, { room: roomName(there) });
  }
  return s;
}

// --- the mirrored entries --------------------------------------------------------------------------

function mirrorRoomShape(r: any, f: Frame): { rects?: number[][]; points?: P2[] } {
  if (Array.isArray(r.points)) return { points: r.points.map((p: any) => f.point([+p[0], +p[1]])) };
  const rects: number[][] = r.rects ?? [];
  if (Math.abs(f.theta / 45 - Math.round(f.theta / 45)) < 1e-9) {
    return {
      rects: rects.map((x) => {
        const a = f.point([+x[0]!, +x[1]!]), b = f.point([+x[2]!, +x[3]!]);
        return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      }),
    };
  }
  if (rects.length !== 1) throw new MirrorRefusal('outline', `cannot mirror: ${roomName(r)} is made of several rectangles, which can only be mirrored across a horizontal, vertical or 45° line`, { room: roomName(r) });
  return { points: rect(rects[0]!.map(Number)).map((p) => f.point(p)) };
}

const COMPASS: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const compass = (v: P2) => Object.entries(COMPASS).reduce((best, x) => (x[1][0] * v[0] + x[1][1] * v[1] > best[1][0] * v[0] + best[1][1] * v[1] ? x : best));

/** One wall entry as its mirror image. */
function mirrorWall(w: any, f: Frame): any {
  if (Array.isArray(w)) return [...f.point([+w[0], +w[1]]), ...f.point([+w[2], +w[3]]), ...w.slice(4)];
  const out = structuredClone(w);
  const a = f.point([+w.from[0], +w.from[1]]), b = f.point([+w.to[0], +w.to[1]]);
  out.from = a; out.to = b;
  const unit = (p: P2, q: P2): P2 => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
  const u0 = unit([+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]), u1 = unit(a, b);
  const curved = !!w.bulge, horiz = Math.abs(u1[1]) < 1e-6, straight = !curved && (horiz || Math.abs(u1[0]) < 1e-6);
  if (curved) out.bulge = -w.bulge;
  const leftOf = (u: P2): P2 => [-u[1], u[0]];
  /** A side of the old wall (left, right or a compass side) as the new wall writes it. */
  const side = (k: string): string => {
    if (k === 'left') return 'right';
    if (k === 'right') return 'left';
    if (!COMPASS[k]) return k;
    const v = f.dir(COMPASS[k]!), [name, c] = compass(v);
    if (straight || Math.abs(c[0] - v[0]) + Math.abs(c[1] - v[1]) < 1e-6) return name;
    const l = leftOf(u1);
    return v[0] * l[0] + v[1] * l[1] > 0 ? 'left' : 'right';
  };
  if (isObj(w.finish)) out.finish = Object.fromEntries(Object.entries(w.finish).map(([k, v]) => [side(k), v]));
  if (typeof w.out === 'string' && COMPASS[w.out]) out.out = compass(f.dir(COMPASS[w.out]!))[0];
  const oldStraight = !curved && (Math.abs(u0[0]) < 1e-6 || Math.abs(u0[1]) < 1e-6);
  const unsaid = (isStraight: boolean, u: P2) => (!isStraight ? 'left' : Math.abs(u[1]) < 1e-6 ? 'n' : 'e');
  for (const o of out.openings ?? []) {
    if (!isObj(o) || o.type !== 'door') continue;
    const was = String(o.door?.opens ?? unsaid(oldStraight, u0));
    const l0 = leftOf(u0), v0: P2 = was === 'left' ? l0 : was === 'right' ? [-l0[0], -l0[1]] : COMPASS[was]!;
    const v = f.dir(v0), l1 = leftOf(u1), [name, c] = compass(v);
    const lr = v[0] * l1[0] + v[1] * l1[1] > 0 ? 'left' : 'right';
    const now = straight ? name : (was === 'left' || was === 'right') || Math.abs(c[0] - v[0]) + Math.abs(c[1] - v[1]) > 1e-6 ? lr : name;
    if (o.door?.opens !== undefined || now !== unsaid(straight, u1)) o.door = { ...(o.door ?? {}), opens: now };
  }
  for (const p of out.electrical ?? []) {
    if (!isObj(p)) continue;
    if (p.side !== undefined && p.side !== null) p.side = side(String(p.side));
    else if (!w.out) p.side = 'right';          // the left face unless said, and left is right now
  }
  return out;
}

/** Write what differs, key by key, so comments and order stay. */
function write(doc: HouseDocument, path: Path, was: any, now: any) {
  if (JSON.stringify(was) === JSON.stringify(now)) return;
  if (Array.isArray(was) && Array.isArray(now) && was.length === now.length) return now.forEach((v, i) => write(doc, [...path, i], was[i], v));
  if (isObj(was) && isObj(now) && Object.keys(was).every((k) => k in now)) {
    for (const [k, v] of Object.entries(now)) if (k in was) write(doc, [...path, k], was[k], v); else doc.set([...path, k], v);
    return;
  }
  doc.set(path, now);
}

export function mirrorStructure(doc: HouseDocument, refs: string[], line: [P2, P2], copy: boolean, expected: Unlock[] = []) {
  const raw = doc.raw(), s = planStructure(raw, refs, line, copy), f = lineFrame(line);
  const floor = raw.floors[s.fi], fid = String(floor.id), base: Path = ['floors', s.fi];
  const dropped: string[] = [], copies: string[] = [], skipped = [...s.skipped];
  let runs: string[] = [], left: string[] = [];
  if (!copy) {
    ({ runs, left } = mirrorRuns(doc, s, f, expected));   // first: it looks at the walls where they are now
    for (const w of s.walls) {
      write(doc, [...base, 'walls', w], floor.walls[w], mirrorWall(floor.walls[w], f));
      if (!Array.isArray(floor.walls[w])) ensureStableId(doc, 'wall', [...base, 'walls', w]);
    }
    for (const i of s.rooms) {
      const room = floor.rooms[i];
      write(doc, [...base, 'rooms', i], room, shaped(room, f));
      ensureStableId(doc, 'room', [...base, 'rooms', i]);
    }
  } else {
    const ends = (w: any): number[] => (Array.isArray(w) ? w.slice(0, 4) : [...w.from, ...w.to]).map(Number);
    const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 0.005);
    const names = new Set<string>(raw.floors.flatMap((x: any) => (x.walls ?? []).flatMap((w: any) => (Array.isArray(w) ? [] : w?.openings ?? []).flatMap((o: any) => [o?.door?.name, o?.name].filter(Boolean).map(String)))));
    for (const w of s.walls) {
      const e = mirrorWall(floor.walls[w], f), q = ends(e);
      const now = doc.raw().floors[s.fi].walls;
      // the wall on the mirror line is its own image
      if (now.some((x: any) => near(ends(x), q) || near(ends(x), [q[2]!, q[3]!, q[0]!, q[1]!]))) { skipped.push({ ref: `${fid}.walls[${w}]`, why: 'a wall is there already' }); continue; }
      const n = now.length, path: Path = [...base, 'walls', n];
      if (Array.isArray(e)) doc.insert([...base, 'walls'], n, e);
      else {
        const { id: _id, ...rest } = e;
        const clean: any = unbound(rest, dropped);
        unmark(clean);
        for (const o of clean.openings ?? []) {
          if (!isObj(o)) continue;
          delete o.id; unmark(o);
          for (const h of [o, o.door]) if (isObj(h) && typeof h.name === 'string') { if (names.has(h.name)) h.name = freshName(h.name.replace(/ \d+$/, ''), names, ' '); names.add(h.name); }
        }
        for (const p of clean.electrical ?? []) if (isObj(p)) delete p.id;
        doc.insert([...base, 'walls'], n, clean);
        ensureStableId(doc, 'wall', path);
        (clean.openings ?? []).forEach((_: unknown, j: number) => ensureStableId(doc, 'opening', [...path, 'openings', j]));
      }
      copies.push(`${fid}.walls[${n}]`);
    }
    for (const i of s.rooms) {
      const { id: _id, ...rest } = shaped(floor.rooms[i], f);
      const room: any = unbound(rest, dropped);
      unmark(room);
      if (typeof room.area === 'string') { dropped.push(room.area); delete room.area; }
      const now = doc.raw();
      const keys = new Set<string>([...stableIds(now).keys(), ...now.floors.flatMap((x: any) => (x.rooms ?? []).map((r: any) => String(r?.key)))]);
      if (keys.has(String(room.key))) room.key = freshName(String(room.key), keys);
      const n = now.floors[s.fi].rooms.length;
      doc.insert([...base, 'rooms'], n, room);
      ensureStableId(doc, 'room', [...base, 'rooms', n]);
      copies.push(`${fid}.rooms[${n}]`);
    }
  }
  try { doc.house(); } catch (e) { throw new OpError((e as Error).message, 'ids'); }
  return { floor: fid, walls: s.walls.length, rooms: s.rooms.length, ...(copy ? { copies } : {}), ...(runs.length ? { runs } : {}), ...(left.length ? { runs_left: left } : {}), ...(dropped.length ? { dropped: [...new Set(dropped)] } : {}), ...(skipped.length ? { skipped } : {}) };
}
/** The floor's hidden runs when its walls are mirrored in place (#654). A run in a mirrored wall keeps `along`, and its
 *  `side` is now the other one. A path goes along when all of it is where things are taken (above), else it stays. A copy
 *  gets no runs: nothing is installed in it. */
function mirrorRuns(doc: HouseDocument, s: Structure, f: Frame, expected: Unlock[]): { runs: string[]; left: string[] } {
  const raw = doc.raw(), floor = raw.floors[s.fi], fid = String(floor.id);
  const segs: Seg[] = (floor.walls ?? []).map((w: any) => segment(raw, floor, w));
  const walls = new Set(s.walls), allRooms: any[] = floor.rooms ?? [];
  const taken = s.rooms.map((i) => allRooms[i]), others = allRooms.filter((_, i) => !s.rooms.includes(i));
  (floor.hidden ?? []).forEach((r: any, i: number) => {
    const w = r?.in_wall, side = w?.side;
    if (!side || !s.walls.some((k) => w.wall === floor.walls[k]?.id || w.wall === `${fid}.walls[${k}]`)) return;
    doc.set(['floors', s.fi, 'hidden', i, 'in_wall', 'side'], side === 'left' ? 'right' : 'left');
    expected.push({ id: String(r.id), quantity: '', reconfirm: true, swapped: true });   // the same face, not a change
  });
  const found = pathRuns(floor, (p) => walls.size === segs.length || taken.some((r) => inside(p, r))
    || (s.walls.some((w) => from(segs[w]!, p) <= segs[w]!.t / 2 + 0.05) && !others.some((r) => inside(p, r))));
  return { runs: movePaths(doc, s.fi, found.whole, (p) => f.point(p)), left: found.partly };
}
function shaped(room: any, f: Frame): any {
  const { rects, points } = mirrorRoomShape(room, f);
  const out = structuredClone(room);
  if (points) { out.points = points; delete out.rects; } else out.rects = rects;
  return out;
}
function unmark(e: any) { delete e.confirmed; delete e.guessed; delete e.provenance; }

/** `item.mirror-shape`: what an item needs besides its place and turn (src/core/mirror-shapes.ts). */
export function mirrorItemShape(doc: HouseDocument, uid: string) {
  const hit = doc.findItem(uid);
  if (!hit) throw new OpError('unknown item. Inspect the current revision for IDs', 'id');
  const m = mirrorShape(doc.raw(), hit.item);
  if (m.model) {
    if (!doc.raw().models) doc.set(['models'], {});
    doc.set(['models', m.model.id], m.model.spec);
  }
  for (const [k, v] of Object.entries(m.set ?? {})) if (v === null) doc.remove([...hit.path, k]); else doc.set([...hit.path, k], v);
  return { id: uid, ...(m.set ? { set: Object.keys(m.set) } : {}), ...(m.note ? { note: m.note } : {}) };
}

export const MIRROR_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'structure.mirror', fields: ['refs', 'line', 'copy'], summary: 'mirror walls (with their doors, windows and faces) and rooms across line [[x,y],[x,y]], in place or as a copy (new ids, no Home Assistant entity or area). refs are walls and rooms of one floor: a room brings its walls, walls that close a room bring it. Refused, naming the wall or room, when something outside shares or would lose a wall. Things standing there are not moved by this op: use select.mirror, which plans it with them', example: '{"op":"structure.mirror","refs":["ground.rooms[0]"],"line":[[6,0],[6,4]],"copy":true}' },
  { op: 'item.mirror-shape', fields: ['id'], summary: 'make one item\'s shape its own mirror image where the file can say it (kitchen units and hob end, closet sensor doors, pergola side, parts, a house model, a corner sofa as width and depth swapped); its place and turn stay. select.mirror plans it', example: '{"op":"item.mirror-shape","id":"kitchen-run"}' },
];
