// The outline of a path, driveway or road whose width varies along it (`widths`, #380). One source for everything that
// needs the ground it covers: the plan, footprints (lawn cuts, DXF, keep-off), picking, areas, the zones cut and fill
// and rain figures are split into, and the edges retaining walls are suggested beside. The points are those the 3D
// model sweeps. A feature with one width gives null: each caller keeps its own, older, one-width code.
import type { SiteFeature } from '../core/spec.ts';
import { centreLine, widthAt } from './path-profile.ts';
import { ccw, fillet, mitres, type P } from './site-shape.ts';

/** The line with a point at least every half metre, and how much further out each side lies there than at the feature's own width. */
export function widened(f: SiteFeature, line: P[]): { line: P[]; du: number[] } {
  const ring = f.closed ? [...line, line[0]] : line, pts: P[] = [], cum: number[] = [];
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.max(1, Math.ceil(l / 0.5));
    for (let j = 0; j < k; j++) { pts.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]); cum.push(s + (l * j) / k); }
    s += l;
  }
  if (!f.closed) { pts.push(ring[ring.length - 1]); cum.push(s); }
  const cl = centreLine(f);
  return { line: pts, du: cum.map((c) => (widthAt(f, cl, c) - (f.width ?? 0)) / 2) };
}

/** The two edges (left and right, looking along the line). `closed` features give two rings. Null with one width. */
export function widthSides(f: SiteFeature): { left: P[]; right: P[] } | null {
  if (!f.widths?.length) return null;
  const { line, du } = widened(f, fillet(f.points as P[], f.radius, f.closed)), mit = mitres(line, f.closed), half = (f.width ?? 0) / 2;
  const side = (k: 1 | -1): P[] => line.map((p, i) => [p[0] + mit[i][0] * k * (half + du[i]), p[1] + mit[i][1] * k * (half + du[i])]);
  return { left: side(1), right: side(-1) };
}

/** The ground it covers as counter-clockwise quads, one per piece of the line. Null with one width. */
export function widthQuads(f: SiteFeature): P[][] | null {
  const sides = widthSides(f);
  if (!sides) return null;
  const { left, right } = sides, n = left.length, out: P[][] = [];
  for (let i = 0; i < (f.closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    out.push(ccw([right[i], right[j], left[j], left[i]]));
  }
  return out;
}
