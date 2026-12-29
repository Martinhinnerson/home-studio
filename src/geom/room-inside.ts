// A room's floor inside the walls (#712): its outline less what the walls and solid blocks cover of it. A house file
// draws a room on the walls' centre lines, on their inner faces, or both, so the outline is never moved in by half a
// wall: the walls' real footprints (straight, slanted, curved, any thickness) are cut out of it. What a person reads as
// a room's area or boundary length comes from here; the stored outline is not changed. Rules in docs/format.md.
import type { Floor, P2, Rect, Room } from '../core/spec.ts';
import { arcBand } from './arc.ts';
import { wallSpan } from './plan-walls.ts';
import { roomGeometry, tidyOutline } from './room-geometry.ts';
import { slabsMinus } from './site-shape.ts';

export interface RoomInside {
  /** m² of floor inside the walls; voids and hatches still counted (see `net`). */
  area: number;
  /** `area` less the floor's voids and hatches (#475); stairwells stay in. */
  net: number;
  open: number;
  /** m round the inside: the walls' faces and what stands in the room; a doorway runs on at the wall's face. */
  perimeter: number;
  /** The inside's bounding box. */
  bounds: Rect;
  /** Whether a point is on the floor inside the walls. */
  contains(p: P2): boolean;
}

/** A piece narrower than this on average is a drawing's slip (an outline a few mm past a wall), not floor. */
const SLIVER = 0.015;
const JOIN = 1e-7;

type Walled = Pick<Floor, 'walls'> & Partial<Pick<Floor, 'blocks' | 'wells' | 'facade' | 'rooms'>>;
type Shape = Partial<Pick<Room, 'points' | 'rects'>>;

const boxPoly = ([x0, y0, x1, y1]: number[]): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Every wall's and solid block's footprint in plan, with its bounding box. */
export function solids(floor: Walled): { poly: P2[]; box: Rect }[] {
  const polys: P2[][] = [];
  for (const w of floor.walls ?? []) {
    if (w.angle == null) { polys.push(boxPoly(w.rect)); continue; }
    const s = wallSpan(w, floor as Floor);
    if (w.arc) { polys.push(arcBand(w.arc, s.start, s.end, -s.half, s.half, 0.002)); continue; }
    const c = Math.cos(s.theta), n = Math.sin(s.theta);
    polys.push(([[s.start, -s.half], [s.end, -s.half], [s.end, s.half], [s.start, s.half]] as P2[])
      .map(([u, v]): P2 => [s.ox + u * c - v * n, s.oy + u * n + v * c]));
  }
  for (const b of floor.blocks ?? []) polys.push(b.points);
  return polys.map((poly) => ({ poly, box: boxOf(poly) }));
}

function boxOf(p: P2[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

/** One piece of the sweep: between the levels y0 and y1, from the left side (a to d) to the right (b to c). */
interface Slab { y0: number; y1: number; a: number; b: number; c: number; d: number; part: number }

/** `keep` less `cut` as connected parts, slivers left out: the area, boundary length and pieces. `theirs`: whether a
 *  point is another room's; a part other than the largest that is, is left to that room (a store walled off inside
 *  another room's outline). */
function parts(keep: P2[][], cut: P2[][], theirs: (p: P2) => boolean) {
  const raw: Slab[] = slabsMinus(keep, cut).map((q) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const [, y] of q) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const low = q.filter((p) => p[1] - y0 < JOIN).map((p) => p[0]), high = q.filter((p) => y1 - p[1] < JOIN).map((p) => p[0]);
    return { y0, y1, a: Math.min(...low), b: Math.max(...low), c: Math.max(...high), d: Math.min(...high), part: 0 };
  }).sort((p, q) => p.y0 - q.y0 || p.a + p.d - q.a - q.d);
  // pieces of one level that touch (two rects of a room side by side) are one
  const slabs: Slab[] = [];
  for (const s of raw) {
    const last = slabs.at(-1);
    if (last && last.y0 === s.y0 && last.y1 === s.y1 && s.a - last.b < JOIN && s.d - last.c < JOIN) { last.b = Math.max(last.b, s.b); last.c = Math.max(last.c, s.c); }
    else slabs.push({ ...s });
  }
  const up = slabs.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  const below = new Map<number, number[]>(), above = new Map<number, number[]>();
  slabs.forEach((s, i) => { (above.get(s.y0) ?? above.set(s.y0, []).get(s.y0)!).push(i); (below.get(s.y1) ?? below.set(s.y1, []).get(s.y1)!).push(i); });
  const levels = new Set([...above.keys(), ...below.keys()]);
  // along each level: the edge is where one side has floor and the other none
  const edge: number[] = slabs.map(() => 0);
  for (const y of levels) {
    const lo = below.get(y) ?? [], hi = above.get(y) ?? [];
    const lowLeft = lo.map((i) => slabs[i].c - slabs[i].d), highLeft = hi.map((i) => slabs[i].b - slabs[i].a);
    lo.forEach((i, k) => hi.forEach((j, l) => {
      const over = Math.min(slabs[i].c, slabs[j].b) - Math.max(slabs[i].d, slabs[j].a);
      if (over <= JOIN) return;
      lowLeft[k] -= over; highLeft[l] -= over;
      up[find(i)] = find(j);
    }));
    lo.forEach((i, k) => { edge[i] += Math.max(0, lowLeft[k]); });
    hi.forEach((j, l) => { edge[j] += Math.max(0, highLeft[l]); });
  }
  const sum = new Map<number, { area: number; perimeter: number }>();
  slabs.forEach((s, i) => {
    s.part = find(i);
    const t = sum.get(s.part) ?? sum.set(s.part, { area: 0, perimeter: 0 }).get(s.part)!, h = s.y1 - s.y0;
    t.area += ((s.b - s.a) + (s.c - s.d)) / 2 * h;
    t.perimeter += edge[i] + Math.hypot(s.d - s.a, h) + Math.hypot(s.c - s.b, h);
  });
  const floor = [...sum].filter(([, t]) => 2 * t.area > SLIVER * t.perimeter).sort((p, q) => q[1].area - p[1].area);
  const kept = new Set<number>();
  let area = 0, perimeter = 0;
  floor.forEach(([part, t], k) => {
    if (k > 0) {
      const s = slabs.filter((x) => x.part === part).sort((p, q) => (q.y1 - q.y0) - (p.y1 - p.y0))[0]!;
      if (theirs([(s.a + s.b + s.c + s.d) / 4, (s.y0 + s.y1) / 2])) return;
    }
    kept.add(part);
    area += t.area; perimeter += t.perimeter;
  });
  return { area, perimeter, slabs: slabs.filter((s) => kept.has(s.part)) };
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Whether a point lies in the outline of a room of the floor smaller than `area` other than `room`. */
function another(floor: Walled, room: Shape, area: number): (p: P2) => boolean {
  const rooms = (floor.rooms ?? []).filter((r) => r !== room && (r.points !== room.points || r.rects !== room.rects)).flatMap((r) => {
    try { const g = roomGeometry(r); return g.area < area - 1e-6 ? [g] : []; } catch { return []; }
  });
  return (p) => rooms.some((g) => g.contains(p));
}

function measure(floor: Walled, room: Shape, walls: { poly: P2[]; box: Rect }[]): RoomInside {
  const g = roomGeometry(room);
  const keep = room.points ? [tidyOutline(room.points)] : room.rects!.map(boxPoly);
  const [x0, y0, x1, y1] = g.bounds;
  const near = (b: Rect) => b[2] > x0 && b[0] < x1 && b[3] > y0 && b[1] < y1;
  const cut = walls.filter((w) => near(w.box)).map((w) => w.poly);
  const theirs = another(floor, room, g.area);
  const inside = parts(keep, cut, theirs);
  const wells = (floor.wells ?? []).filter((w) => w.kind).flatMap((w) => w.polys ?? w.rects.map((r) => boxPoly(r as Rect))).filter((p) => near(boxOf(p)));
  const net = wells.length ? parts(keep, [...cut, ...wells], theirs).area : inside.area;
  const slabs = inside.slabs;
  const box = slabs.length ? boxOf(slabs.flatMap((s): P2[] => [[s.a, s.y0], [s.b, s.y0], [s.c, s.y1], [s.d, s.y1]])) : g.bounds;
  return {
    area: r4(inside.area), net: r4(net), open: r4(inside.area - net), perimeter: r4(inside.perimeter),
    bounds: box.map(r4) as Rect,
    contains: ([x, y]) => slabs.some((s) => {
      if (y < s.y0 - JOIN || y > s.y1 + JOIN) return false;
      const t = (y - s.y0) / (s.y1 - s.y0);
      return x >= s.a + (s.d - s.a) * t - JOIN && x <= s.b + (s.c - s.b) * t + JOIN;
    }),
  };
}

// The footprints and each room's answer are kept while the floor's walls, blocks and openings and the room's shape are
// the same objects: a built house is never changed in place, and every edit builds new ones.
const footprints = new WeakMap<object, { key: unknown[]; solids: { poly: P2[]; box: Rect }[] }>();
const answers = new WeakMap<object, { key: unknown[]; inside: RoomInside }>();
const same = (a: unknown[], b: unknown[]) => a.every((v, i) => v === b[i]);

/** The floor of `room` inside the walls of `floor`. Throws as roomGeometry does for an unusable outline. */
export function roomInside(floor: Walled, room: Shape): RoomInside {
  const walls = floor.walls ?? [];
  const wallKey = [walls, walls.length, floor.blocks, floor.blocks?.length];
  const key = [...wallKey, floor.wells, floor.wells?.length, floor.rooms, floor.rooms?.length, room.points, room.rects];
  const had = answers.get(room);
  if (had && same(had.key, key)) return had.inside;
  let feet = footprints.get(floor);
  if (!feet || !same(feet.key, wallKey)) footprints.set(floor, feet = { key: wallKey, solids: solids(floor) });
  const inside = measure(floor, room, feet.solids);
  answers.set(room, { key, inside });
  return inside;
}

/** roomInside, or null for an unusable outline. */
export function insideOrNull(floor: Walled, room: Shape): RoomInside | null {
  try { return roomInside(floor, room); } catch { return null; }
}

/** The inside length of the outline edge a → b of a room, wall face to wall face: its length less how far the walls
 *  reach in from the two edges that meet it at its ends. */
export function insideSide(floor: Walled, ring: P2[], i: number): number {
  const n = ring.length, a = ring[i]!, b = ring[(i + 1) % n]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const inside = insideOrNull(floor, { points: ring });
  if (!inside || L <= 0) return L;
  const turn = Math.sign(ring.reduce((s, p, k) => { const q = ring[(k + 1) % n]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) || 1;
  // how far in from the edge p → q the floor starts, the median of three places along it
  const depth = (p: P2, q: P2) => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = -turn * (q[1] - p[1]) / l, ny = turn * (q[0] - p[0]) / l;
    const found = [0.3, 0.5, 0.7].map((k) => {
      const at = (d: number): P2 => [p[0] + (q[0] - p[0]) * k + nx * d, p[1] + (q[1] - p[1]) * k + ny * d];
      let lo = 0, hi = 1e-4;
      while (!inside.contains(at(hi))) { lo = hi; hi += 0.02; if (hi > 1) return 0; }
      for (let s = 0; s < 20 && hi - lo > 1e-6; s++) { const m = (lo + hi) / 2; if (inside.contains(at(m))) hi = m; else lo = m; }
      return hi < 1.5e-4 ? 0 : hi;
    }).sort((x, y) => x - y);
    return found[1]!;
  };
  return Math.max(0, r4(L - depth(ring[(i + n - 1) % n]!, a) - depth(b, ring[(i + 2) % n]!)));
}
