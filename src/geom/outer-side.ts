// Which side of a wall is outside (#870): the one place that decides it, for the façade, the outside finish and
// casings, sun, soil, elevations, dimensions, coverings and the cut walls. In this order: the wall's own `out`;
// the rooms (the side without one); the outer walls' outline (the side the outside reaches without crossing a
// wall); and only then the side away from the middle of the outer walls' box. Pure.
import type { Floor, P2, Side, Wall } from '../core/spec.ts';
import { facesOut, outsideOf, type Outside, type PlanWall } from '../core/outer-walls.ts';
import { arcFrame, arcPieces } from './arc.ts';
import { wallSegment } from './wall-graph.ts';

export type Sided = Pick<Floor, 'walls'> & Partial<Pick<Floor, 'rooms'>>;

export const COMPASS: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

interface Around {
  box: [number, number, number, number];   // the outer walls' (all walls when none is outer)
  reach?: Outside;                         // the outside as the outer walls close it off
  through?: Outside | null;                // the same without the walls that face it: a courtyard's ring
}
const cache = new WeakMap<Wall[], Around>();

function around(walls: Wall[]): Around {
  let hit = cache.get(walls);
  if (!hit) {
    let outer = walls.filter((w) => w.outer);
    if (!outer.length) outer = walls;
    const rects = outer.map((w) => w.rect);
    cache.set(walls, (hit = { box: [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])),
      Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))] }));
  }
  return hit;
}

/** A wall's centre line as straight pieces (a curved one's chords). */
function lines(w: Wall): PlanWall[] {
  return (w.arc ? arcPieces(w) : [w]).map((p) => { const s = wallSegment(p, 0); return { a: s.a, b: s.b, t: s.thickness }; })
    .filter((l) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) > 1e-3);
}

function inRoom(rooms: NonNullable<Sided['rooms']>, [x, y]: P2): boolean {
  return rooms.some((r) => {
    if (r.floor === null) return false;                       // an outdoor area is not inside
    if (!r.points) return r.rects.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
    let inside = false;
    for (let i = 0, j = r.points.length - 1; i < r.points.length; j = i++) {
      const [xi, yi] = r.points[i]!, [xj, yj] = r.points[j]!;
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}

/** 1: outside is to the left of the wall (seen from `from` towards `to`, at its middle), -1: to the right. */
export function outerLeft(floor: Sided, w: Wall): 1 | -1 {
  const s = wallSegment(w, 0);
  const at = (k: number): { p: P2; left: P2 } => w.arc ? arcFrame(w.arc, k * w.arc.length)
    : { p: [s.a[0] + (s.b[0] - s.a[0]) * k, s.a[1] + (s.b[1] - s.a[1]) * k], left: [-s.dir[1], s.dir[0]] };
  const mid = at(0.5);
  if (w.out) return mid.left[0] * COMPASS[w.out][0] + mid.left[1] * COMPASS[w.out][1] >= 0 ? 1 : -1;

  // the rooms: the side that has them is inside (nine places along the wall, at least two more on one side)
  const rooms = floor.rooms ?? [];
  if (rooms.length) {
    let vote = 0;
    for (let i = 0; i < 9; i++) {
      const { p, left } = at((i + 0.5) / 9), d = s.thickness / 2 + 0.12;
      vote += Number(inRoom(rooms, [p[0] - left[0] * d, p[1] - left[1] * d])) - Number(inRoom(rooms, [p[0] + left[0] * d, p[1] + left[1] * d]));
    }
    if (Math.abs(vote) >= 2) return vote > 0 ? 1 : -1;
  }

  const near = around(floor.walls);
  // the outline of the outer walls
  const outline = (out: Outside): number => {
    let vote = 0;
    for (const k of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const { p, left } = at(k), d = s.thickness / 2 + out.cell * 2.5;
      vote += Number(out.at([p[0] + left[0] * d, p[1] + left[1] * d])) - Number(out.at([p[0] - left[0] * d, p[1] - left[1] * d]));
    }
    return vote;
  };
  const outer = floor.walls.filter((x) => x.outer).flatMap(lines);
  if (outer.length) {
    near.reach ??= outsideOf(outer);
    if (near.reach.closed) {
      const vote = outline(near.reach);
      if (Math.abs(vote) >= 2) return vote > 0 ? 1 : -1;
      // closed in on both sides: a courtyard's wall. Without the walls that face the outside, the flood comes
      // in from the house's side, so the other side is the courtyard
      if (near.through === undefined) {
        const rest = outer.filter((l) => !facesOut(near.reach!, l));
        near.through = rest.length && rest.length < outer.length ? outsideOf(rest) : null;
      }
      const behind = near.through ? outline(near.through) : 0;
      if (Math.abs(behind) >= 2) return behind > 0 ? -1 : 1;
    }
  }

  const [x0, y0, x1, y1] = near.box;
  return (mid.p[0] - (x0 + x1) / 2) * mid.left[0] + (mid.p[1] - (y0 + y1) / 2) * mid.left[1] >= 0 ? 1 : -1;
}

/** The unit normal of the wall (at its middle) that points outside. */
export function outwardNormal(floor: Sided, w: Wall): P2 {
  const k = outerLeft(floor, w), s = wallSegment(w, 0), left = w.arc ? arcFrame(w.arc, w.arc.length / 2).left : [-s.dir[1], s.dir[0]];
  return [left[0]! * k + 0, left[1]! * k + 0];
}

/** The compass side of a wall's outside: its `out`, else the side its normal points most towards. */
export function outerSide(floor: Sided, w: Wall): Side {
  if (w.out) return w.out;
  const [x, y] = outwardNormal(floor, w);
  return w.horiz && !w.arc && w.angle == null ? (y > 0 ? 'n' : 's') : Math.abs(x) > Math.abs(y) ? (x > 0 ? 'e' : 'w') : (y > 0 ? 'n' : 's');
}
