// Which room a lamp of the realistic view lights and which windows look into it (realistic.ts, #415). Pure.
// Rooms that run into each other with no wall between (an open plan) count as one.

import type { Floor, Opening, Room, Wall } from '../core/spec.ts';
import { openingSpan, pointAt, positionAlong, toOffset, wallFrame, type WallFrame } from '../geom/openings.ts';
import { houseRects } from '../viewer/site.ts';
import { inside } from '../core/room-repair.ts';

type P2 = [number, number];
/** x0, y0, x1, y1 in the floor's own metres. */
export type Box = [number, number, number, number];
/** The rectangles of the most a light is bounded by. */
export const MAX_RECTS = 4;
/** A rectangle with its heights: x0, y0, x1, y1, low, high. */
export type ZBox = [number, number, number, number, number, number];
/** A light's bound: the boxes it shines in (`out`: everywhere but in them), and how a point of the view turns
 *  into the floor's metres (cos, sin, x, y). */
export interface Bound { boxes: ZBox[]; to: [number, number, number, number]; out?: boolean }
/** The most boxes of one house's inside that a light outdoors is kept out of (realistic-shader.ts has room
 *  for twice as many in all). */
export const MAX_INSIDE = 16;

/** How far past a room's edge its light still falls: the face of the wall itself. */
const EDGE = 0.05;
/** The same for a light kept out: under an outer wall's outer face, which it goes on lighting. */
const HUG = 0.045;

export interface Area { room: Room; rects: Box[]; group: number }

function roomRects(r: Room): Box[] {
  const ring = r.points;
  if (!ring?.length) return r.rects.map((x) => [...x] as Box);
  const [x0, y0, x1, y1] = r.rects[0]!;
  // the viewer's cut of an outline into rectangles (viewer/site.ts, whose z is -y)
  return (houseRects({ inside: (x: number, y: number) => inside([x, y], ring) }, { x0, x1, z0: -y1, z1: -y0 }) as Box[])
    .map(([a, b, c, d]) => [a, -d, c, -b]);
}

const covered = (walls: WallFrame[], p: P2, open: Opening[][]) => walls.some((f, i) => {
  const at = positionAlong(f, p);
  if (!at.inside || at.distance > f.seg.thickness / 2 + 0.2) return false;
  return !open[i]!.some((o) => { const s = openingSpan(f, o); return at.offset > s.from && at.offset < s.to; });
});

/** Whether two rectangles share an edge with at least 0.9 m of no wall along it. */
function joined(a: Box, b: Box, walls: WallFrame[], open: Opening[][]): boolean {
  for (const k of [0, 1] as const) {
    const o = 1 - k;
    for (const [p, q] of [[a[k + 2]!, b[k]!], [b[k + 2]!, a[k]!]] as const) {
      if (Math.abs(p - q) > 0.35) continue;
      const lo = Math.max(a[o]!, b[o]!), hi = Math.min(a[o + 2]!, b[o + 2]!);
      let bare = 0;
      for (let v = lo + 0.05; v < hi; v += 0.1) {
        const at: P2 = k === 0 ? [(p + q) / 2, v] : [v, (p + q) / 2];
        if (!covered(walls, at, open) && (bare += 0.1) >= 0.9) return true;
      }
    }
  }
  return false;
}

const frames = (walls: Wall[]) => walls.map((w, i) => wallFrame(w, i));

/** The floor's rooms as rectangles, open-plan neighbours in the same group. */
export function areas(floor: Pick<Floor, 'rooms' | 'walls'>): Area[] {
  const out: Area[] = floor.rooms.map((room, i) => ({ room, rects: roomRects(room), group: i }));
  const walls = frames(floor.walls), open = floor.walls.map((w) => w.ops.filter((o) => o.kind === 'open'));
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i]!, b = out[j]!;
    if (a.group === b.group || !a.rects.some((x) => b.rects.some((y) => joined(x, y, walls, open)))) continue;
    const from = b.group, to = a.group;
    for (const x of out) if (x.group === from) x.group = to;
  }
  return out;
}

const away = (r: Box, [x, y]: P2) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - y, 0, y - r[3]));

/** The room at `p`, or the nearest within `slack`. */
export function areaAt(list: Area[], p: P2, slack = 0): Area | null {
  let best: Area | null = null, d = slack + 1e-9;
  for (const a of list) for (const r of a.rects) {
    const n = away(r, p);
    if (n < d || (n === 0 && !best)) { best = a; d = n; }
  }
  return best;
}

/** The rectangles light in `home` falls within: its own first, then the open plan's largest. */
export function litRects(list: Area[], home: Area): Box[] {
  const size = (r: Box) => (r[2] - r[0]) * (r[3] - r[1]);
  const rest = list.filter((a) => a !== home && a.group === home.group).flatMap((a) => a.rects).sort((a, b) => size(b) - size(a));
  return [...home.rects, ...rest].slice(0, MAX_RECTS).map((r) => [r[0] - EDGE, r[1] - EDGE, r[2] + EDGE, r[3] + EDGE]);
}

/** The union of rectangles as few larger ones, exactly: cut at every edge, then grown row by row. */
function union(list: Box[]): Box[] {
  const edges = (k: 0 | 1) => [...new Set(list.flatMap((r) => [r[k], r[k + 2]!]))].sort((a, b) => a - b);
  const xs = edges(0), ys = edges(1), nx = xs.length - 1, ny = ys.length - 1;
  if (nx < 1 || ny < 1) return [];
  const free = Array.from({ length: nx * ny }, (_, c) => {
    const x = (xs[c % nx]! + xs[c % nx + 1]!) / 2, y = (ys[Math.floor(c / nx)]! + ys[Math.floor(c / nx) + 1]!) / 2;
    return list.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
  });
  const out: Box[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!free[j * nx + i]) continue;
    let w = 1, h = 1;
    while (i + w < nx && free[j * nx + i + w]) w++;
    while (j + h < ny && Array.from({ length: w }, (_, k) => free[(j + h) * nx + i + k]).every(Boolean)) h++;
    for (let b = j; b < j + h; b++) for (let a = i; a < i + w; a++) free[b * nx + a] = false;
    out.push([xs[i]!, ys[j]!, xs[i + w]!, ys[j + h]!]);
  }
  return out;
}

/** The inside of floors that share a frame: their rooms and the walls between them, floor by floor, for the
 *  lights outdoors to be kept out of. Outer walls are left out, so their outer faces are still lit. */
export function insideBoxes(floors: { floor: Pick<Floor, 'z' | 'height' | 'walls'>; list: Area[] }[]): ZBox[] {
  const each = floors.filter((f) => f.list.length).map(({ floor, list }) => {
    const rooms = list.flatMap((a) => a.rects).map((r): Box => [r[0] - HUG, r[1] - HUG, r[2] + HUG, r[3] + HUG]);
    // (no further than the rooms reach: an inner wall runs on into the outer one)
    const lo = [0, 1].map((k) => Math.min(...rooms.map((r) => r[k]!))), hi = [0, 1].map((k) => Math.max(...rooms.map((r) => r[k + 2]!)));
    const between = floor.walls.filter((w) => !w.outer && w.angle == null)
      .map((w): Box => [Math.max(w.rect[0], lo[0]!), Math.max(w.rect[1], lo[1]!), Math.min(w.rect[2], hi[0]!), Math.min(w.rect[3], hi[1]!)])
      .filter((r) => r[2] > r[0] && r[3] > r[1]);
    return { rects: union([...rooms, ...between]), z: [floor.z - 0.05, floor.z + floor.height + 0.1] };
  });
  // floors with the same outline, one over the other, are one box
  const boxes: ZBox[] = [];
  for (const { rects, z } of each.sort((a, b) => a.z[0]! - b.z[0]!)) for (const r of rects) {
    const under = boxes.find((b) => r.every((v, i) => Math.abs(v - b[i]!) < 0.02) && z[0]! - b[5] < 0.6);
    if (under) under[5] = Math.max(under[5], z[1]!);
    else boxes.push([...r, z[0]!, z[1]!]);
  }
  if (boxes.length <= MAX_INSIDE) return boxes;
  // a very broken-up house: one outline for all floors, its largest parts
  const low = Math.min(...boxes.map((b) => b[4])), high = Math.max(...boxes.map((b) => b[5])), size = (r: Box) => (r[2] - r[0]) * (r[3] - r[1]);
  return union(boxes.map((b) => b.slice(0, 4) as Box)).sort((a, b) => size(b) - size(a)).slice(0, MAX_INSIDE).map((r) => [...r, low, high]);
}

/** A window with a room on one side only: where its light is seen from outside. */
export interface Pane {
  group: number;
  /** Triangles in the floor's own metres, x y z, each facing out. */
  triangles: number[];
}

/** How far out of the wall's middle the glow lies: just outside the glass, behind the frame's face. */
const OUT = 0.015;
const INSET = 0.04;

/** The floor's windows that look out of a room, up to `top` metres above the floor. */
export function panes(floor: Pick<Floor, 'walls' | 'z' | 'sill' | 'head'>, list: Area[], top = Infinity): Pane[] {
  const out: Pane[] = [];
  floor.walls.forEach((w, i) => {
    const f = wallFrame(w, i);
    for (const op of w.ops) {
      if (op.kind !== 'window' || op.frame === false) continue;
      const s = openingSpan(f, op);
      const at = (offset: number): { p: P2; n: P2 } => {
        const a = pointAt(f, Math.max(0, offset - 0.01)), b = pointAt(f, Math.min(f.length, offset + 0.01));
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return { p: pointAt(f, offset) as P2, n: [-(b[1] - a[1]) / d, (b[0] - a[0]) / d] };
      };
      const mid = at((s.from + s.to) / 2), probe = f.seg.thickness / 2 + 0.25;
      const room = (side: number) => areaAt(list, [mid.p[0] + side * probe * mid.n[0], mid.p[1] + side * probe * mid.n[1]]);
      const left = room(1), right = room(-1);
      if (!left === !right) continue;                        // between two rooms, or no room at all
      const side = left ? -1 : 1;                            // the way out
      const point = (offset: number, z: number): number[] => {
        const { p, n } = at(offset);
        return [p[0] + side * OUT * n[0], p[1] + side * OUT * n[1], floor.z + Math.min(z, top)];
      };
      const triangles: number[] = [];
      // counter-clockwise seen from outside
      const push = (a: number[], b: number[], c: number[]) => {
        const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
        const nx = u[1]! * v[2]! - u[2]! * v[1]!, ny = u[2]! * v[0]! - u[0]! * v[2]!;
        const facing = side * (nx * mid.n[0] + ny * mid.n[1]);
        if (Math.abs(nx) + Math.abs(ny) < 1e-9) return;
        triangles.push(...a, ...(facing > 0 ? b : c), ...(facing > 0 ? c : b));
      };
      if (op.shape && op.outline) {
        const ring = op.outline.map(([u, z]) => [toOffset(f, u), z] as P2);
        // a fan: the shapes are convex or nearly
        for (let k = 1; k + 1 < ring.length; k++) push(point(...ring[0]!), point(...ring[k]!), point(...ring[k + 1]!));
      } else {
        const z0 = (op.sill ?? floor.sill) + INSET, z1 = Math.min(op.head ?? floor.head, top) - INSET;
        if (z1 <= z0) continue;
        const steps = f.arc ? 6 : 1, from = s.from + INSET, len = s.width - 2 * INSET;
        for (let k = 0; k < steps; k++) {
          const a = from + len * k / steps, b = from + len * (k + 1) / steps;
          push(point(a, z0), point(b, z0), point(b, z1));
          push(point(a, z0), point(b, z1), point(a, z1));
        }
      }
      if (triangles.length) out.push({ group: (left ?? right)!.group, triangles });
    }
  });
  return out;
}
