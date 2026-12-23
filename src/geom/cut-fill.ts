// Cut and fill estimates (#250, roadmap F5): the earth moved between two ground surfaces inside a boundary.
// Pure: a surface is a height function (x, y) -> metres. The boundary is clipped exactly against each grid cell
// (Sutherland-Hodgman of the boundary against the cell rectangle, valid for concave boundaries), and each cell's
// clipped area is weighted by the height change at the clipped piece's centroid. Cut is where `from` lies above `to`
// (ground removed), fill where `to` lies above `from` (ground added).
import type { P2, Site } from '../core/spec.ts';
import { groundAt, solveTerrain } from './terrain.ts';

export type Surface = (x: number, y: number) => number;

export interface CutFill {
  unit: 'm';
  cut: number;           // m³ excavated
  fill: number;          // m³ added
  net: number;           // fill - cut, m³ (positive: the site gains material)
  area: number;          // m², the boundary's area
  resolution: number;    // m, the grid cell size used
  cells: number;         // cells that touch the boundary
  /** Estimate of the numeric error (m³): |V(step) - V(2 step)| for the larger of cut and fill. Zero for prisms. */
  errorEstimate: number;
  note: string;
}

const centroid = (p: P2[]): P2 => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length], c = u[0] * v[1] - v[0] * u[1]; a += c; cx += (u[0] + v[0]) * c; cy += (u[1] + v[1]) * c; }
  return a === 0 ? p[0] : [cx / (3 * a), cy / (3 * a)];
};
const area = (p: P2[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };

/** The polygon clipped to one half-plane: keep points with s * (coord - at) >= 0 on the given axis. */
function clipHalf(p: P2[], axis: 0 | 1, at: number, s: 1 | -1): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const da = s * (a[axis] - at), db = s * (b[axis] - at);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

function integrate(from: Surface, to: Surface, boundary: P2[], step: number): { cut: number; fill: number; cells: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of boundary) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const nx = Math.max(1, Math.ceil((x1 - x0) / step - 1e-9)), ny = Math.max(1, Math.ceil((y1 - y0) / step - 1e-9));
  let cut = 0, fill = 0, cells = 0;
  for (let j = 0; j < ny; j++) {
    const ya = y0 + j * step, yb = ya + step;
    const row = clipHalf(clipHalf(boundary, 1, ya, 1), 1, yb, -1);
    if (row.length < 3) continue;
    for (let i = 0; i < nx; i++) {
      const xa = x0 + i * step, xb = xa + step;
      const piece = clipHalf(clipHalf(row, 0, xa, 1), 0, xb, -1);
      if (piece.length < 3) continue;
      const a = Math.abs(area(piece));
      if (a < 1e-12) continue;
      cells++;
      const [cx, cy] = centroid(piece);   // the clipped piece's centroid: exact for a planar height change
      const d = to(cx, cy) - from(cx, cy);
      if (d > 0) fill += d * a; else cut -= d * a;
    }
  }
  return { cut, fill, cells };
}

/** Cut and fill between two surfaces inside a boundary polygon (at least 3 points, simple, either winding). */
export function cutFill(from: Surface, to: Surface, boundary: P2[], step = 0.25): CutFill {
  if (boundary.length < 3) throw new Error('the boundary needs at least 3 points');
  if (!(step > 0)) throw new Error('the resolution must be positive');
  const fine = integrate(from, to, boundary, step), coarse = integrate(from, to, boundary, step * 2);
  const err = Math.max(Math.abs(fine.cut - coarse.cut), Math.abs(fine.fill - coarse.fill));
  return {
    unit: 'm', cut: fine.cut, fill: fine.fill, net: fine.fill - fine.cut, area: Math.abs(area(boundary)), resolution: step, cells: fine.cells,
    errorEstimate: err,
    note: `centroid rule on a ${step} m grid, boundary clipped exactly per cell; error estimated from a ${step * 2} m grid. Exact for constant or planar height changes away from the zero line.`,
  };
}

/** A site's ground as a height function: the solved terrain, or flat at grade. */
export function siteSurface(site: Site): Surface {
  const grid = solveTerrain(site);
  return grid ? (x, y) => groundAt(grid, x, y) : () => site.grade;
}
