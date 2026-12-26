// Plan geometry in metres. Polygon points take precedence over the bounding rect
// supplied by normalization. Edges are indexed from their start vertex.
import type { P2, Rect } from '../core/spec.ts';

export class RoomGeometryError extends Error {
  constructor(message: string, readonly edges: number[] = []) {
    super(edges.length ? message + ' (edges ' + edges.map(i => i + 1).join(', ') + ')' : message);
  }
}

const EPS = 1e-10;
function cross(a: P2, b: P2, c: P2): number {
  return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
}
function onEdge(a: P2, b: P2, p: P2): boolean {
  return Math.abs(cross(a,b,p)) <= EPS &&
    p.every((v,k) => v >= Math.min(a[k],b[k])-EPS && v <= Math.max(a[k],b[k])+EPS);
}
function crosses(a: P2, b: P2, c: P2, d: P2): boolean {
  if (onEdge(a,b,c) || onEdge(a,b,d) || onEdge(c,d,a) || onEdge(c,d,b)) return true;
  return cross(a,b,c)*cross(a,b,d) < 0 && cross(c,d,a)*cross(c,d,b) < 0;
}

/** An outline less its harmless slips (#741): a corner within 1 mm of the one before (the last against the first
 *  too), and the tip of a spike that goes out and straight back (under 1 mm wide, so it covers no floor). Corners in
 *  the middle of a straight side stay. The kept points are the caller's own, in order; the file is not touched. */
export function tidyOutline(input: readonly P2[]): P2[] {
  const near = (a: P2, b: P2) => Math.hypot(a[0]-b[0], a[1]-b[1]) < 0.001-EPS;
  let out = input.slice();
  for (;;) {
    // against the last corner kept, so a run of tiny steps cannot walk the outline away
    out = out.reduce<P2[]>((kept, p) => { if (!kept.length || !near(p, kept.at(-1)!)) kept.push(p); return kept; }, []);
    while (out.length > 1 && near(out[0]!, out.at(-1)!)) out.pop();
    const n = out.length;
    const tip = n < 3 ? -1 : out.findIndex((b, i) => {
      const a = out[(i+n-1)%n]!, c = out[(i+1)%n]!;
      const ux = a[0]-b[0], uy = a[1]-b[1], vx = c[0]-b[0], vy = c[1]-b[1];
      return ux*vx + uy*vy > 0 && Math.abs(ux*vy - uy*vx) / Math.max(Math.hypot(ux,uy), Math.hypot(vx,vy)) < 0.001-EPS;
    });
    if (tip < 0) return out;
    out.splice(tip, 1);
  }
}

/** Preserve straight-through vertices and pass over repeated corners and zero-width spikes (tidyOutline). Reject
 *  touches and crossings. Error edges count the corners as given. */
export function roomOutline(input: P2[]): { points: P2[]; area: number } {
  input.forEach((p, i) => {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new RoomGeometryError('invalid room coordinate', [i]);
  });
  const points = tidyOutline(input);
  const n = points.length;
  if (n < 3) throw new RoomGeometryError(input.length < 3 ? 'a room outline needs three points' : 'zero room area');
  const at = (i: number) => input.indexOf(points[i]!);
  let twiceArea = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i+1)%n], c = points[(i+2)%n];
    if (onEdge(a,b,c) || onEdge(b,c,a)) throw new RoomGeometryError('overlapping room edges', [at(i),at((i+1)%n)]);
    for (let j = i+2; j < n; j++) {
      if (i === 0 && j === n-1) continue;
      if (crosses(a,b,points[j],points[(j+1)%n])) throw new RoomGeometryError('room edges intersect', [at(i),at(j)]);
    }
    twiceArea += cross(points[0],a,b);
  }
  if (Math.abs(twiceArea) <= EPS) throw new RoomGeometryError('zero room area');
  return { points: twiceArea < 0 ? points.reverse() : points, area: Math.abs(twiceArea)/2 };
}

export interface RoomGeometry {
  bounds: Rect;
  area: number;
  /** Geometric boundary length, including door spans. */
  perimeter: number;
  label: P2;
  /** Boundary points can belong to both adjacent rooms. */
  contains(p: P2): boolean;
}

const sorted = (values: number[]) => [...new Set(values)].sort((a,b) => a-b);

/** Place a polygon label in a wide interior interval between vertex rows. */
function polygonLabel(points: P2[], ys: number[]): P2 {
  let best = -1, label: P2 = points[0];
  for (let k = 1; k < ys.length; k++) {
    const y = (ys[k-1]+ys[k])/2;
    const xs: number[] = [];
    points.forEach(([ax,ay],i) => {
      const [bx,by] = points[(i+1)%points.length];
      if ((ay > y) !== (by > y)) xs.push(ax + (y-ay)*(bx-ax)/(by-ay));
    });
    xs.sort((a,b) => a-b);
    for (let i = 1; i < xs.length; i += 2) {
      const score = (xs[i]-xs[i-1])*(ys[k]-ys[k-1]);
      if (score > best) { best = score; label = [(xs[i]+xs[i-1])/2,y]; }
    }
  }
  return label;
}

export function roomGeometry(room: { points?: P2[]; rects?: Rect[] }): RoomGeometry {
  if (room.points) {
    const { points, area } = roomOutline(room.points);
    const xs = sorted(points.map(p => p[0])), ys = sorted(points.map(p => p[1]));
    return {
      perimeter: points.reduce((sum, p, i) => { const q = points[(i+1)%points.length]; return sum + Math.hypot(q[0]-p[0], q[1]-p[1]); }, 0),
      area, bounds: [xs[0],ys[0],xs.at(-1)!,ys.at(-1)!], label: polygonLabel(points,ys),
      contains(p) {
        let inside = false;
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i+1)%points.length];
          if (onEdge(a,b,p)) return true;
          if ((a[1] > p[1]) !== (b[1] > p[1]) && (cross(a,b,p) > 0) === (b[1] > a[1])) inside = !inside;
        }
        return inside;
      },
    };
  }
  const rects = room.rects;
  if (!rects?.length || rects.some(r => !r.every(Number.isFinite) || r[2] <= r[0] || r[3] <= r[1]))
    throw new RoomGeometryError('expected positive room rectangles');
  const xs = sorted(rects.flatMap(r => [r[0],r[2]])), ys = sorted(rects.flatMap(r => [r[1],r[3]]));
  // Sweep in both directions. Each merged interval contributes two exposed
  // edges across the slab. Touching or overlapping parts share no inside seam.
  let area = 0, perimeter = 0;
  for (const axis of [0, 1]) {
    const cross = 1 - axis, cuts = axis === 0 ? xs : ys;
    const ordered = rects.slice().sort((a, b) => a[cross] - b[cross]);
    for (let i = 1; i < cuts.length; i++) {
      const width = cuts[i] - cuts[i - 1];
      let top = -Infinity;
      for (const r of ordered) {
        if (r[axis] >= cuts[i] || r[axis + 2] <= cuts[i - 1]) continue;
        const lo = r[cross], hi = r[cross + 2];
        if (hi <= top) continue;
        if (lo > top) perimeter += 2 * width;
        if (axis === 0) area += width * (hi - Math.max(top, lo));
        top = hi;
      }
    }
  }
  const [a,b,c,d] = rects[0];
  return {
    perimeter, area, bounds: [xs[0],ys[0],xs.at(-1)!,ys.at(-1)!], label: [(a+c)/2,(b+d)/2],
    contains: ([x,y]) => rects.some(([x0,y0,x1,y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1),
  };
}
