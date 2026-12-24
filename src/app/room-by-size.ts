// "Add room by dimensions" (#402): where a room of a given inside size goes and the commands that build it.
// Pure (no DOM): the dialog (room-dialog.ts) previews with it on a copy and commits it as one edit.
//
// Sizes are inside sizes, wall face to wall face. Rooms and walls are stored on wall centre lines, so the
// outline is half a wall bigger on each side. Without walls the sizes are the outline itself.
// Beside a room the two share one wall: what the existing wall covers is not drawn again, the rest is,
// walls are split where the new ones meet them, and the shared part becomes an inner wall of the same
// thickness (so nothing moves).
import type { HouseDocument } from '../core/document.ts';
import { DEFAULTS } from '../core/normalize.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { floorId, floorWalls } from './edits.ts';
import { roomShape, shapeRings } from './tool-logic.ts';
import type { WallLine } from './snap.ts';
import { t } from './i18n.ts';

export type Side = 'east' | 'south' | 'west' | 'north';
export const SIDES: Side[] = ['east', 'south', 'west', 'north'];
export type Pt = [number, number];
/** [x0, y0, x1, y1] on wall centre lines. */
export type Rect = [number, number, number, number];

export interface RoomRequest {
  floor: number;
  name: string;
  /** Inside sizes: width along x (east), depth along y (north). */
  width: number;
  depth: number;
  walls: boolean;
  /** Index of the room on this floor to go beside. */
  beside?: { room: number; side: Side };
  /** Else: the free place nearest to this point. */
  near?: Pt;
  material?: string;
  /** Ceiling height of the floor (the format has none per room). */
  height?: number;
}

export interface RoomPlan {
  rect: Rect;
  /** The wall pieces to draw: what existing walls do not already cover. */
  segments: { from: Pt; to: Pt; thickness: number; outer: boolean }[];
  /** The stretches shared with rooms beside: `axis` 0 is a wall along y at x = line, 1 along x at y = line. */
  shared?: { axis: 0 | 1; line: number; from: number; to: number }[];
}
type Shared = NonNullable<RoomPlan['shared']>[number];
export type Planned = { ok: true; plan: RoomPlan } | { ok: false; message: string };

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const ON = 0.005;

function setting(raw: any, fi: number, key: 'wall' | 'outer_wall'): number {
  return Number(raw?.floors?.[fi]?.[key] ?? raw?.defaults?.[key] ?? DEFAULTS[key]);
}

/** A wall parallel to an axis: `axis` 0 runs along y (constant x), 1 along x. */
interface Run { axis: 0 | 1; line: number; a: number; b: number; wall: WallLine }
function runs(walls: WallLine[]): Run[] {
  return walls.flatMap((w) => {
    for (const axis of [0, 1] as const) {
      if (Math.abs(w.from[axis] - w.to[axis]) > ON) continue;
      const o = 1 - axis;
      return [{ axis, line: w.from[axis], a: Math.min(w.from[o]!, w.to[o]!), b: Math.max(w.from[o]!, w.to[o]!), wall: w }];
    }
    return [];
  });
}

/** The wall a room edge at `c` belongs to: on its line, or half a wall away (an outline drawn at the faces). */
function wallAtEdge(all: Run[], axis: 0 | 1, c: number, a: number, b: number): Run | null {
  return all.filter((r) => r.axis === axis && Math.abs(r.line - c) <= r.wall.thickness / 2 + 0.05 && Math.min(r.b, b) - Math.max(r.a, a) > 0.1)
    .sort((x, y) => Math.abs(x.line - c) - Math.abs(y.line - c))[0] ?? null;
}

const rings = (room: any): Pt[][] => { const s = roomShape(room); return s ? shapeRings(s) as Pt[][] : []; };

/** The area of a polygon inside a rectangle (clipped side by side). */
export function overlapArea(poly: Pt[], [x0, y0, x1, y1]: Rect): number {
  let pts = poly;
  for (const [axis, limit, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const) {
    const inside = (p: Pt) => (p[axis] - limit) * sign >= 0;
    const next: Pt[] = [];
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      if (inside(p)) next.push(p);
      if (inside(p) !== inside(q)) {
        const t = (limit - p[axis]) / (q[axis] - p[axis]);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    });
    pts = next;
    if (!pts.length) return 0;
  }
  return Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
}

/** How much of the segment a-b lies inside the rectangle, in metres. */
function lengthInside(a: Pt, b: Pt, [x0, y0, x1, y1]: Rect): number {
  let t0 = 0, t1 = 1;
  const d = [b[0] - a[0], b[1] - a[1]];
  for (const [p, q] of [[-d[0]!, a[0] - x0], [d[0]!, x1 - a[0]], [-d[1]!, a[1] - y0], [d[1]!, y1 - a[1]]] as const) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return 0; continue; }
    if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
  }
  return t1 > t0 ? (t1 - t0) * Math.hypot(d[0]!, d[1]!) : 0;
}

const grow = ([x0, y0, x1, y1]: Rect, m: number): Rect => [x0 - m, y0 - m, x1 + m, y1 + m];
/** The rectangle's sides as runs: west, east (axis 0), south, north (axis 1). */
const edges = ([x0, y0, x1, y1]: Rect) => [
  { axis: 0 as const, line: x0, a: y0, b: y1, out: -1 }, { axis: 0 as const, line: x1, a: y0, b: y1, out: 1 },
  { axis: 1 as const, line: y0, a: x0, b: x1, out: -1 }, { axis: 1 as const, line: y1, a: x0, b: x1, out: 1 },
];
const at = (axis: 0 | 1, line: number, u: number): Pt => axis === 0 ? [r3(line), r3(u)] : [r3(u), r3(line)];

/** Why `rect` cannot be there, or null. */
function blocked(raw: any, fi: number, all: Run[], walls: WallLine[], rect: Rect, thick: number): string | null {
  const floor = raw.floors[fi];
  for (const r of floor.rooms ?? []) {
    if (rings(r).some((ring) => overlapArea(ring, rect) > 0.02)) return t('That would overlap {name}. Choose another side or a smaller size.', { name: r.name || r.key });
  }
  for (const b of floor.blocks ?? []) {
    if (rings({ ...b, rects: b.rect ? [b.rect] : b.rects }).some((ring) => overlapArea(ring, rect) > 0.02)) return t('That would overlap {name}.', { name: b.name || t('a solid block') });
  }
  const inner = grow(rect, -0.01);
  if (walls.some((w) => lengthInside(w.from as Pt, w.to as Pt, inner) > 0.02)) return t('A wall runs through that space. Choose another side or a smaller size.');
  if (!thick) return null;
  for (const e of edges(rect)) {
    for (const r of all) {
      const gap = (r.line - e.line) * e.out;
      if (r.axis === e.axis && gap > ON && gap < (thick + r.wall.thickness) / 2 && Math.min(r.b, e.b) - Math.max(r.a, e.a) > 0.05) {
        return t('That is too close to another wall: the two would run into each other.');
      }
    }
  }
  return null;
}

/** The parts of a-b no interval covers. */
function uncovered(a: number, b: number, covered: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let u = a;
  for (const [c, d] of [...covered].sort((x, y) => x[0] - y[0])) {
    if (c - u > 0.01 && u < b) out.push([u, Math.min(c, b)]);
    u = Math.max(u, d);
  }
  if (b - u > 0.01) out.push([u, b]);
  return out;
}

export function planRoom(raw: any, req: RoomRequest): Planned {
  const fi = req.floor, floor = raw?.floors?.[fi];
  if (!floor) return { ok: false, message: t('There is no floor to put the room on.') };
  if (!(req.width >= 0.5 && req.depth >= 0.5)) return { ok: false, message: t('A room is at least 0.5 m each way.') };
  const walls = floorWalls(raw, fi), all = runs(walls);
  const outer = setting(raw, fi, 'outer_wall'), thick = req.walls ? outer : 0;
  const size = [req.width + thick, req.depth + thick] as const;
  let rect: Rect;
  let shared: Shared | undefined, sharedWall: { thickness: number; outer: boolean } | null = null;

  if (req.beside) {
    const room = floor.rooms?.[req.beside.room];
    const list = room ? rings(room) : [];
    if (!list.length) return { ok: false, message: t('The room beside has no outline to build against.') };
    const axis: 0 | 1 = req.beside.side === 'east' || req.beside.side === 'west' ? 0 : 1, o = (1 - axis) as 0 | 1;
    const dir = req.beside.side === 'east' || req.beside.side === 'north' ? 1 : -1;
    const extreme = dir * Math.max(...list.flat().map((p) => dir * p[axis]));
    // the longest edge on that side, else the side's whole extent
    const on = list.flatMap((ring) => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as const))
      .filter(([p, q]) => Math.abs(p[axis] - extreme) < ON && Math.abs(q[axis] - extreme) < ON)
      .map(([p, q]) => [Math.min(p[o], q[o]), Math.max(p[o], q[o])] as const)
      .sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0];
    if (!on) return { ok: false, message: t('That side of the room is not straight. Choose another side.') };
    const [a, b] = on;
    const wall = wallAtEdge(all, axis, extreme, a, b);
    const line = wall?.line ?? extreme;
    const ts = wall ? wall.wall.thickness : req.walls ? setting(raw, fi, 'wall') : 0;
    sharedWall = wall ? { thickness: ts, outer: wall.wall.outer ?? false } : { thickness: ts, outer: false };
    // across: from the shared wall's centre to the new far wall's centre
    const inside = axis === 0 ? req.width : req.depth;
    const far = line + dir * (ts / 2 + inside + thick / 2);
    // along: flush with the top (beside) or the left (above, below) of the room
    const end = o === 1 ? b : a;
    const flush = wallAtEdge(all, o, end, Math.min(line, extreme) - 0.3, Math.max(line, extreme) + 0.3)?.line ?? end;
    const along = o === 1 ? [flush - size[1], flush] : [flush, flush + size[0]];
    const across = [Math.min(line, far), Math.max(line, far)];
    const [x, y] = axis === 0 ? [across, along] : [along, across];
    rect = [r3(x[0]!), r3(y[0]!), r3(x[1]!), r3(y[1]!)];
    shared = { axis, line: r3(line), from: r3(Math.max(a - ts, along[0]!)), to: r3(Math.min(b + ts, along[1]!)) };
  } else {
    const near = req.near ?? [0, 0];
    const snap = (v: number) => r3(Math.round(v * 20) / 20);
    const make = (cx: number, cy: number): Rect => { const x = snap(cx - size[0] / 2), y = snap(cy - size[1] / 2); return [x, y, r3(x + size[0]), r3(y + size[1])]; };
    const free = (r: Rect) => !blocked(raw, fi, all, walls, grow(r, thick / 2 + 0.3), 0);
    let found: Rect | null = null;
    const steps: Pt[] = [];
    for (let i = -60; i <= 60; i++) for (let j = -60; j <= 60; j++) steps.push([i * 0.5, j * 0.5]);
    steps.sort((p, q) => Math.hypot(...p) - Math.hypot(...q) || q[0] - p[0]);
    for (const [dx, dy] of steps) { const r = make(near[0] + dx, near[1] + dy); if (free(r)) { found = r; break; } }
    if (!found) return { ok: false, message: t('There is no free space near the view for a room this size.') };
    rect = found;
  }

  const why = blocked(raw, fi, all, walls, rect, thick);
  if (why) return { ok: false, message: why };
  const segments: RoomPlan['segments'] = [];
  if (req.walls) {
    for (const e of edges(rect)) {
      const cover = all.filter((r) => r.axis === e.axis && Math.abs(r.line - e.line) < ON).map((r) => [r.a, r.b] as [number, number]);
      const isShared = !!shared && shared.axis === e.axis && Math.abs(shared.line - e.line) < ON;
      for (const [a, b] of uncovered(e.a, e.b, cover)) {
        segments.push({ from: at(e.axis, e.line, a), to: at(e.axis, e.line, b), thickness: isShared ? sharedWall!.thickness : outer, outer: isShared ? sharedWall!.outer : true });
      }
    }
  }
  return { ok: true, plan: { rect, segments, ...(shared ? { shared: [shared] } : {}) } };
}

/** A room drawn as a rectangle on wall centre lines (the Rooms tool), with the walls it still needs. A side drawn
 *  on or beside an existing wall takes that wall's line. */
export function planRect(raw: any, fi: number, drawn: Rect): Planned {
  const walls = floorWalls(raw, fi), all = runs(walls), outer = setting(raw, fi, 'outer_wall');
  const rect = [...drawn] as Rect;
  for (const [i, axis] of [[0, 0], [2, 0], [1, 1], [3, 1]] as const) {
    const [a, b] = axis === 0 ? [drawn[1], drawn[3]] : [drawn[0], drawn[2]];
    rect[i] = r3(wallAtEdge(all, axis, drawn[i]!, a, b)?.line ?? drawn[i]!);
  }
  const least = 0.5 + outer;
  if (rect[2] - rect[0] < least || rect[3] - rect[1] < least) return { ok: false, message: t('A room is at least 0.5 m each way.') };
  const why = blocked(raw, fi, all, walls, rect, outer);
  if (why) return { ok: false, message: why };
  const segments: RoomPlan['segments'] = [], shared: Shared[] = [];
  const beside = (raw.floors[fi].rooms ?? []).flatMap(rings).flatMap((ring: Pt[]) => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as const));
  for (const e of edges(rect)) {
    const o = 1 - e.axis, cover = all.filter((r) => r.axis === e.axis && Math.abs(r.line - e.line) < ON);
    for (const [p, q] of beside) {
      if (Math.abs(p[e.axis]! - e.line) > ON || Math.abs(q[e.axis]! - e.line) > ON) continue;
      const from = Math.max(e.a, Math.min(p[o]!, q[o]!)), to = Math.min(e.b, Math.max(p[o]!, q[o]!));
      if (to - from > 0.05) shared.push({ axis: e.axis, line: r3(e.line), from: r3(from), to: r3(to) });
    }
    // a room beside without a wall there: the new wall between them is an inner one
    const inner = shared.filter((s) => s.axis === e.axis && Math.abs(s.line - e.line) < ON).map((s) => [s.from, s.to] as [number, number]);
    const missing = uncovered(e.a, e.b, cover.map((r) => [r.a, r.b]));
    for (const [a, b] of missing) {
      for (const [c, d] of uncovered(a, b, inner)) segments.push({ from: at(e.axis, e.line, c), to: at(e.axis, e.line, d), thickness: outer, outer: true });
      for (const [c, d] of inner) if (Math.min(b, d) - Math.max(a, c) > 0.01) segments.push({ from: at(e.axis, e.line, Math.max(a, c)), to: at(e.axis, e.line, Math.min(b, d)), thickness: setting(raw, fi, 'wall'), outer: false });
    }
  }
  return { ok: true, plan: { rect, segments, ...(shared.length ? { shared } : {}) } };
}

/** The room and its walls on `doc` (inside one edit, so one undo takes them all). Returns the room's key.
 *  Throws when a command refuses, such as a change to a confirmed measurement. */
export function addRoomBySize(doc: HouseDocument, req: Pick<RoomRequest, 'floor' | 'name' | 'walls' | 'height' | 'material'>, plan: RoomPlan): string {
  const fi = req.floor, floor = floorId(doc.raw(), fi);
  const cmds: EditCommand[] = [];
  if (req.height !== undefined) cmds.push({ op: 'floor.set', floor, height: req.height });
  for (const s of plan.segments) {
    cmds.push({ op: 'wall.add', floor, from: s.from, to: s.to, split: true, ...(s.outer ? { outer: true } : {}),
      // the floor's own thickness stays unwritten
      ...(s.thickness === setting(doc.raw(), fi, s.outer ? 'outer_wall' : 'wall') ? {} : { thickness: s.thickness }) });
  }
  cmds.push({ op: 'room.add', floor, name: req.name.trim() || 'Room', rect: plan.rect, material: req.material ?? 'wood_floor' });
  const changes = applyCommands(doc, cmds);
  const key = String(changes.find((c) => c.op === 'room.add')!.id);
  // the shared stretch now has a room on each side: an inner wall, as thick as it was
  if (req.walls) for (const s of plan.shared ?? []) {
    const inner: EditCommand[] = runs(floorWalls(doc.raw(), fi))
      .filter((r) => r.wall.outer && r.axis === s.axis && Math.abs(r.line - s.line) < ON && r.a >= s.from - ON && r.b <= s.to + ON)
      .map((r) => ({ op: 'wall.set', wall: r.wall.src, outer: null, thickness: r.wall.thickness }));
    if (inner.length) applyCommands(doc, inner);
  }
  return key;
}
