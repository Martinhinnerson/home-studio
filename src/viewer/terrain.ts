// The ground's height in the viewer (#159): twin.json `site.terrain` is the solved terrain sampled at a 1 m grid
// as integer centimetres, plus the outward slope at each edge node (docs/viewer-contract.md). The card never
// solves the terrain: it reads this grid. Without one the ground is flat at `grade`.
//
// Outside the plot the land carries the edge's slope on and levels out (the surroundings, `_surround`):
//   h = h_edge + s * d * exp(-d / 40 m), the slope s capped at 30 %,
// with d the distance past the edge, on each axis the point lies beyond (a corner gets both).
// Coordinates are house metres (x east, y north); the viewer's three.js z is -y.

/** twin.json site.terrain. `h[j * nx + i]` is the height (cm, the same datum as grade) at (x0 + i*step, y0 + j*step).
 *  `slope` gives the ground's rise per metre going outward at each edge node: w and e per row (ny), s and n per
 *  column (nx). */
export interface TwinTerrain {
  x0: number; y0: number; step: number; nx: number; ny: number; h: number[];
  slope: { w: number[]; e: number[]; s: number[]; n: number[] };
}

/** The land past the plot rises (or falls) at most this much per metre. */
export const SURROUND_MAX_SLOPE = 0.3;
/** How quickly the land past the plot levels out (m). */
export const SURROUND_DECAY = 40;

/** The rise d metres past an edge whose outward slope is s. */
export function surroundRise(s: number, d: number): number {
  if (!(d > 0)) return 0;
  const c = Math.max(-SURROUND_MAX_SLOPE, Math.min(SURROUND_MAX_SLOPE, s || 0));
  return c * d * Math.exp(-d / SURROUND_DECAY);
}

/** Whether `t` looks like a usable site.terrain. */
export function isTwinTerrain(t: unknown): t is TwinTerrain {
  const g = t as TwinTerrain;
  return !!g && typeof g === 'object' && g.nx >= 2 && g.ny >= 2 && g.step > 0 && Array.isArray(g.h) && g.h.length === g.nx * g.ny;
}

/** The ground's height (m) at house (x, y): bilinear on the grid inside it, the surround formula outside;
 *  `grade` everywhere when there is no terrain. */
export function groundFn(terrain: unknown, grade: number): (x: number, y: number) => number {
  if (!isTwinTerrain(terrain)) return () => grade;
  const { x0, y0, step, nx, ny } = terrain;
  const h = Float64Array.from(terrain.h, (v) => v / 100);
  const sl = terrain.slope || ({} as TwinTerrain['slope']);
  const at = (arr: number[] | undefined, k: number) => (arr && Number.isFinite(arr[k]) ? arr[k] : 0);
  const x1 = x0 + (nx - 1) * step, y1 = y0 + (ny - 1) * step;
  return (x, y) => {
    const fx = Math.min(Math.max((x - x0) / step, 0), nx - 1), fy = Math.min(Math.max((y - y0) / step, 0), ny - 1);
    const i = Math.min(Math.floor(fx), nx - 2), j = Math.min(Math.floor(fy), ny - 2);
    const u = fx - i, v = fy - j;
    const a = h[j * nx + i], b = h[j * nx + i + 1], c = h[(j + 1) * nx + i], d = h[(j + 1) * nx + i + 1];
    let z = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    const ri = Math.round(fy), ci = Math.round(fx);   // the edge node nearest the point's row or column
    if (x < x0) z += surroundRise(at(sl.w, ri), x0 - x);
    else if (x > x1) z += surroundRise(at(sl.e, ri), x - x1);
    if (y < y0) z += surroundRise(at(sl.s, ci), y0 - y);
    else if (y > y1) z += surroundRise(at(sl.n, ci), y - y1);
    return z;
  };
}
