// Where the editor plan's room tags stand (#571): the free spot in the tag's own room nearest its usual place,
// clear of furniture, device symbols, door swings, stairs, walls and the other labels. A smaller tag, then one
// without the area, comes before an overlap. Pure: sizes are in house metres, the caller measures them.
import type { Floor, P2, Rect } from '../core/spec.ts';
import { itemFootprint } from '../app/plan-items.ts';
import { wallPoly } from '../export/section.ts';
import { flatWalls } from './arc.ts';
import { deviceSymbols, DEVICE_SYMBOL_RADIUS } from './plan-devices.ts';
import { labelObstacles, placePowerLabel, powerLabelBox, swingPoly } from './plan-labels.ts';
import { hasSwing, swingLeaves } from './door-forms.ts';

/** A convex outline in the plan and how bad it is to cover, per m², when there is no free spot. */
export interface Obstacle { pts: P2[]; cost: number }

export const boxObstacle = ([x0, y0, x1, y1]: Rect, cost: number): Obstacle => ({ pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], cost });

/** Which of the plan's layers are shown. */
export interface Shown { items?: boolean; devices?: boolean; openings?: boolean; stairs?: boolean; electrical?: P2[] }

/** Everything on a floor a tag keeps clear of. */
export function floorObstacles(f: Floor, shown: Shown = {}): Obstacle[] {
  const out: Obstacle[] = flatWalls(f.walls ?? []).map((w) => ({ pts: wallPoly(w), cost: 4 }));
  for (const b of f.blocks ?? []) {
    const xs = b.points.map((p) => p[0]), ys = b.points.map((p) => p[1]);
    out.push(boxObstacle([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], 4));
  }
  for (const w of f.wells ?? []) for (const r of w.rects) out.push(boxObstacle(r as Rect, 2));
  if (shown.stairs !== false) for (const s of f.stairs ?? []) out.push(boxObstacle(s.rect as Rect, 2));
  if (shown.openings !== false) for (const d of (f.doors ?? []).filter(hasSwing).flatMap(swingLeaves)) out.push({ pts: swingPoly(d), cost: 1 });
  for (const it of [...(shown.items === false ? [] : f.furniture ?? []), ...(shown.devices === false ? [] : f.devices ?? [])]) {
    if (it.type === 'rug') continue;
    const fp = itemFootprint(it);
    if (!fp) continue;
    const a = fp.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    out.push({ pts: ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => [fp.x + i * fp.w / 2 * c - j * fp.d / 2 * s, fp.y + i * fp.w / 2 * s + j * fp.d / 2 * c] as P2), cost: 1 });
  }
  if (shown.devices !== false) {
    const r = DEVICE_SYMBOL_RADIUS, words = labelObstacles(f);
    for (const s of deviceSymbols(f)) for (const [x, y] of s.points) {
      out.push(boxObstacle([x - r, y - r, x + r, y + r], 10));
      if (s.label) out.push(boxObstacle(powerLabelBox(s.label, x, y, placePowerLabel(f, s.label, x, y, words)), 10));
    }
  }
  for (const [x, y] of shown.electrical ?? []) out.push(boxObstacle([x - .12, y - .12, x + .12, y + .12], 10));
  return out;
}

/** The tag's ink, margin included: one size per way of writing it, best first. */
export interface TagSize { w: number; h: number }

export interface TagWant {
  id: string;
  prefer: P2;                              // where it stands when nothing is in the way
  bounds: Rect;                            // the room's
  contains: (p: P2) => boolean;
  sizes: TagSize[];
  fixed?: P2;                              // placed by hand: never moved, only made smaller
}

/** `tight`: the smallest size's width and height when no spot was free, so as not to look again at a zoom further out. */
export interface TagSpot { x: number; y: number; size: number; free: boolean; tight?: TagSize }

type Known = Obstacle & { box: Rect };
const known = (o: Obstacle): Known => {
  const xs = o.pts.map((p) => p[0]), ys = o.pts.map((p) => p[1]);
  return { ...o, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
};
const EPS = 1e-6;

/** Whether the rectangle meets the outline (separating axes). */
export function meets(b: Rect, o: Obstacle & { box?: Rect }): boolean {
  const q = o.box ?? known(o).box;
  if (b[2] <= q[0] + EPS || b[0] >= q[2] - EPS || b[3] <= q[1] + EPS || b[1] >= q[3] - EPS) return false;
  const corners: P2[] = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
  for (let i = 0; i < o.pts.length; i++) {
    const [ax, ay] = o.pts[i]!, [bx, by] = o.pts[(i + 1) % o.pts.length]!, nx = by - ay, ny = ax - bx;
    if (!nx && !ny) continue;
    let lo = Infinity, hi = -Infinity, from = Infinity, to = -Infinity;
    for (const [x, y] of o.pts) { const v = x * nx + y * ny; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (const [x, y] of corners) { const v = x * nx + y * ny; from = Math.min(from, v); to = Math.max(to, v); }
    if (to <= lo + EPS || from >= hi - EPS) return false;
  }
  return true;
}

export const tagBox = (x: number, y: number, s: TagSize): Rect => [x - s.w / 2, y - s.h / 2, x + s.w / 2, y + s.h / 2];
const within = (w: TagWant, [x0, y0, x1, y1]: Rect) => {
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  return ([[x0, y0], [x1, y0], [x0, y1], [x1, y1], [mx, y0], [mx, y1], [x0, my], [x1, my]] as P2[]).every(w.contains);
};

/** The points to try in a room, nearest the preferred one first. */
function candidates({ prefer: [px, py], bounds: [x0, y0, x1, y1] }: TagWant): P2[] {
  const step = Math.max(.12, Math.sqrt((x1 - x0) * (y1 - y0)) / 45), out: [number, number, number][] = [[px, py, 0]];
  for (let x = px + Math.ceil((x0 - px) / step) * step; x <= x1; x += step)
    for (let y = py + Math.ceil((y0 - py) / step) * step; y <= y1; y += step) out.push([x, y, (x - px) ** 2 + (y - py) ** 2]);
  return out.sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0]).map(([x, y]) => [x, y]);
}

/** One tag's spot. `prev` is kept while it is free, so that a zoom does not move it; `frozen` (something is being
 *  dragged) keeps it whatever it covers, as long as it is still in the room. */
export function findSpot(want: TagWant, obstacles: (Obstacle & { box?: Rect })[], prev?: TagSpot, frozen = false): TagSpot {
  // only what can be met from inside the room: the tag stays in it
  const [bx0, by0, bx1, by1] = want.bounds;
  const all = obstacles.map((o) => (o.box ? o as Known : known(o))).filter(({ box: q }) => q[0] < bx1 && q[2] > bx0 && q[1] < by1 && q[3] > by0);
  const free = (b: Rect) => !all.some((o) => meets(b, o));
  const freeAt = (x: number, y: number) => want.sizes.findIndex((s) => { const b = tagBox(x, y, s); return free(b) && within(want, b); });
  const smallest = want.sizes.length - 1, least = want.sizes[smallest]!;
  if (want.fixed) {
    const [x, y] = want.fixed, i = want.sizes.findIndex((s) => free(tagBox(x, y, s)));
    return { x, y, size: i < 0 ? smallest : i, free: i >= 0 };
  }
  if (prev && want.contains([prev.x, prev.y])) {
    const i = freeAt(prev.x, prev.y);
    if (i >= 0) return { x: prev.x, y: prev.y, size: i, free: true };
    if (frozen) return { ...prev, free: false };
    // nowhere was free for a smaller tag than this: nowhere is now
    if (prev.tight && least.w >= prev.tight.w && least.h >= prev.tight.h) return prev;
  }
  const near = candidates(want);
  for (let i = 0; i < want.sizes.length; i++) {
    const s = want.sizes[i]!;
    if (s.w > bx1 - bx0 || s.h > by1 - by0) continue;
    for (const [x, y] of near) {
      const b = tagBox(x, y, s);
      if (free(b) && within(want, b)) return { x, y, size: i, free: true };     // the cheap test first
    }
  }
  if (prev && !prev.free && want.contains([prev.x, prev.y])) return { ...prev, size: smallest, tight: least };   // nowhere is free: stay
  // nowhere is free: the smallest where it covers the least
  const [px, py] = want.prefer;
  let best: TagSpot = { x: px, y: py, size: smallest, free: false, tight: least }, score = Infinity;
  for (const [x, y] of near) {
    const b = tagBox(x, y, least), far = Math.hypot(x - px, y - py) * .002;
    if (far >= score || !within(want, b)) continue;
    let sum = far;
    for (const o of all) {
      if (!meets(b, o)) continue;
      sum += o.cost * (Math.min(b[2], o.box[2]) - Math.max(b[0], o.box[0])) * (Math.min(b[3], o.box[3]) - Math.max(b[1], o.box[1]));
      if (sum >= score) break;
    }
    if (sum < score) { score = sum; best = { x, y, size: smallest, free: false, tight: least }; }
  }
  return best;
}

/** Every room's tag in order, each keeping off the ones before it. */
export function placeTags(wants: TagWant[], obstacles: Obstacle[], prev: ReadonlyMap<string, TagSpot> = new Map(), frozen = false): Map<string, TagSpot> {
  const all: Known[] = obstacles.map(known), out = new Map<string, TagSpot>();
  // hand-placed ones first: the others give way to them
  for (const w of [...wants].sort((a, b) => Number(!!b.fixed) - Number(!!a.fixed))) {
    const spot = findSpot(w, all, prev.get(w.id), frozen);
    out.set(w.id, spot);
    all.push(known(boxObstacle(tagBox(spot.x, spot.y, w.sizes[spot.size]!), 10)));
  }
  return out;
}
