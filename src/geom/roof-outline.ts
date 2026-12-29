// Roofs that follow their walls (#546): the outline of a floor's outer walls (curved ones along their arc), or
// of one curved wall (a bay, a round end), and the slopes over it. Every edge of the outline has a slope of its
// own, so a hip roof over a half circle is half a cone and over a round end the ridge runs out in one.
// Pure: plan geometry only.
import type { P2, RoofOutline, Wall } from '../core/spec.ts';
import { ARC_TOL, arcPoint, arcPolyline, arcStations, wallEnds } from './arc.ts';
import { signedArea, type V2 } from './mesh.ts';
import { clipHalf, type Face, type Plane } from './roof-faces.ts';

/** Ends this near are one corner. */
const NEAR = 0.2;
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The outline moved out by `by(edge)`; an edge runs from its point to the next. Counter-clockwise points. */
export function growOutline(points: P2[], by: (edge: number) => number): P2[] {
  const n = points.length;
  const edges = points.map((p, i) => {
    const q = points[(i + 1) % n], l = dist(p, q) || 1, d = by(i);
    const u: P2 = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    return { u, p: [p[0] + u[1] * d, p[1] - u[0] * d] as P2 };
  });
  return edges.map((b, i) => {
    const a = edges[(i + n - 1) % n], cross = a.u[0] * b.u[1] - a.u[1] * b.u[0];
    if (Math.abs(cross) < 1e-4) return b.p;
    const s = ((b.p[0] - a.p[0]) * b.u[1] - (b.p[1] - a.p[1]) * b.u[0]) / cross;
    return [a.p[0] + a.u[0] * s, a.p[1] + a.u[1] * s];
  });
}

/** Bends inwards nowhere, so that a hip roof can lie on it. */
const convex = (pts: P2[]): boolean => pts.every((p, i) => {
  const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
  return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) > -1e-6 * dist(a, p) * dist(p, b);
});

/** A curved wall's line at the very bends floor.ts gives it (`reach`: how far outside the wall's face it reckons them,
 *  0.05 with a facade, else 0.01), for what goes on up from it (a parapet, #881). */
export const bendsAt = (facade: unknown): number => (facade ? 0.05 : 0.01);
const bends = (w: Wall, reach: number, v = 0): P2[] => arcStations(w.arc!, ARC_TOL, (w.thickness ?? 0.3) / 2 + reach,
  [...w.ops.flatMap((o) => [o.a, o.b]), ...Object.values(w.bands ?? {}).flatMap((l) => l!.flatMap((b) => [b.a, b.b])).filter((u): u is number => u != null)]).map((u) => arcPoint(w.arc!, u, v));

/** A rectangle along x and y. */
export const isBox = (o: RoofOutline): boolean => o.points.length === 4 && o.points.every((p, i) => { const q = o.points[(i + 1) % 4]!; return Math.abs(p[0] - q[0]) < 1e-4 || Math.abs(p[1] - q[1]) < 1e-4; });

/** The outer faces of the outer walls, when they make one closed ring; else null. `exact` (bendsAt): a curved wall bends where the wall itself does. */
export function wallsOutline(walls: Wall[], exact?: number): RoofOutline | null {
  const left = walls.filter((w) => w.outer).map((w) => {
    const [[a], [b]] = w.line ? [[w.line[0]], [w.line[1]]] : wallEnds(w);
    return { pts: w.arc ? (exact ? bends(w, exact) : arcPolyline(w.arc, 0, w.arc.length)) : [a, b], half: (w.line?.[2] ?? w.thickness ?? 0.3) / 2 };
  });
  const first = left.shift();
  if (!first) return null;
  let points: P2[] = first.pts.slice(0, -1), out: number[] = points.map(() => first.half), end = first.pts.at(-1)!;
  while (left.length) {
    const k = left.findIndex((w) => dist(w.pts[0], end) < NEAR || dist(w.pts.at(-1)!, end) < NEAR);
    if (k < 0) return null;
    const [w] = left.splice(k, 1), pts = dist(w.pts[0], end) < NEAR ? w.pts : [...w.pts].reverse();
    points.push(...pts.slice(0, -1));
    out.push(...pts.slice(1).map(() => w.half));
    end = pts.at(-1)!;
  }
  if (points.length < 3 || dist(end, points[0]) > NEAR) return null;
  if (signedArea(points) < 0) { points = [points[0], ...points.slice(1).reverse()]; out = out.reverse(); }
  // a corner in the middle of a straight run is none
  for (let i = points.length - 1; i >= 0 && points.length > 3; i--) {
    const n = points.length, a = points[(i + n - 1) % n], p = points[i], b = points[(i + 1) % n];
    const off = Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) / (dist(a, p) * dist(p, b) || 1);
    if (off < 1e-4 && Math.abs(out[(i + n - 1) % n] - out[i]) < 1e-6) { points.splice(i, 1); out.splice(i, 1); }
  }
  return { points: growOutline(points, (i) => out[i]) };
}

/** What stands between a curved wall and the straight line between its ends; that line is against the house. */
export function bayOutline(w: Wall, exact?: number): RoofOutline | null {
  if (!w.arc) return null;
  const h = (w.thickness ?? 0.3) / 2, v = Math.sign(w.arc.bulge) * h, points = exact ? bends(w, exact, v) : arcPolyline(w.arc, 0, w.arc.length, v);
  if (signedArea(points) < 0) points.reverse();
  return { points, against: points.length - 1 };
}

export const canHip = (o: RoofOutline): boolean => convex(o.points);

/** The outline with the roof's overhang on it (none where it stands against the house). */
export const eavesOf = (o: RoofOutline, over: number): P2[] => growOutline(o.points, (i) => (i === o.against ? 0 : over));

/** How far the furthest point of the outline lies from the nearest eave: what the roof rises over. */
export function reachOf(o: RoofOutline): number {
  return Math.max(0, ...hipFaces(o.points, o.against, 0, 1).flatMap((f) => f.poly.map(([x, y]) => f.plane.a * x + f.plane.b * y + f.plane.c)));
}

/** The slopes over a convex outline, `lo` at its edges and rising by `slope`; edge: the outline edge each starts at. */
export function hipFaces(points: P2[], against: number | undefined, lo: number, slope: number): (Face & { edge: number })[] {
  const planes: (Plane | null)[] = points.map((p, i) => {
    if (i === against) return null;
    const q = points[(i + 1) % points.length], l = dist(p, q) || 1, nx = -(q[1] - p[1]) / l, ny = (q[0] - p[0]) / l;   // inwards
    return { a: nx * slope, b: ny * slope, c: lo - (nx * p[0] + ny * p[1]) * slope };
  });
  return planes.flatMap((plane, edge) => {
    if (!plane) return [];
    let poly: V2[] = points;
    planes.forEach((o, k) => { if (o && k !== edge && poly.length) poly = clipHalf(poly, ([x, y]) => (plane.a - o.a) * x + (plane.b - o.b) * y + plane.c - o.c); });
    return poly.length ? [{ poly, plane, edge }] : [];
  });
}

/** The ridge and the hips between slopes that face clearly different ways, as lines on their undersides. */
export function hipLines(faces: Face[]): [[number, number, number], [number, number, number]][] {
  const out: [[number, number, number], [number, number, number]][] = [];
  const z = (f: Face, p: V2) => f.plane.a * p[0] + f.plane.b * p[1] + f.plane.c;
  faces.forEach((f, i) => f.poly.forEach((p, k) => {
    const q = f.poly[(k + 1) % f.poly.length];
    const g = faces.find((o, j) => j > i && Math.abs(z(o, p) - z(f, p)) < 1e-6 && Math.abs(z(o, q) - z(f, q)) < 1e-6
      && [p, q].every((v) => o.poly.some((w) => dist(v, w) < 1e-6)));
    if (!g || dist(p, q) < 0.02) return;
    const turn = (f.plane.a * g.plane.a + f.plane.b * g.plane.b) / (Math.hypot(f.plane.a, f.plane.b) * Math.hypot(g.plane.a, g.plane.b) || 1);
    if (turn < Math.cos((25 * Math.PI) / 180)) out.push([[p[0], p[1], z(f, p)], [q[0], q[1], z(f, q)]]);
  }));
  return out;
}
