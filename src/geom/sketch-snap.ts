// Snapping for sketched site features (#195, part of #92): a freehand sketch's first and last point and
// each simplified corner snap to nearby feature points, the plot and the house footprint (their corners,
// then their edges); a rectangle's corner aligns to the house axes (the footprint's and plot's edges, and
// the axis-aligned edges of existing features) and snaps onto other existing edges. Pure; the tool turns
// Shift into "no snapping" by not calling these.

export type XY = [number, number];
export interface SnapTargets { points: XY[]; segs: [XY, XY][]; xs: number[]; ys: number[] }
export interface Snap { p: XY; kind: 'point' | 'edge' | 'axis' | 'grid' }

const hyp = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The targets of a site: every feature's points and edges, the plot's and the footprint's corners and edges. */
export function siteTargets(site: { plot: number[]; footprint: number[]; features?: { points: number[][]; closed?: boolean }[] } | undefined, skip?: (f: any) => boolean): SnapTargets {
  const t: SnapTargets = { points: [], segs: [], xs: [], ys: [] };
  const ring = (pts: XY[], closed: boolean) => {
    for (const p of pts) t.points.push(p);
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      t.segs.push([a, b]);
      if (Math.abs(a[0] - b[0]) < 1e-6) t.xs.push(a[0]);
      if (Math.abs(a[1] - b[1]) < 1e-6) t.ys.push(a[1]);
    }
  };
  if (!site) return t;
  for (const f of site.features ?? []) if (!skip?.(f)) ring(f.points.map((q) => [q[0], q[1]] as XY), f.closed === true && f.points.length > 2);
  for (const r of [site.plot, site.footprint]) if (r) ring([[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]], true);
  return t;
}

/** The nearest target point within tol, else the foot of the nearest edge within tol, else null. */
export function snapCorner(p: XY, t: SnapTargets, tol: number): Snap | null {
  let best: XY | null = null, bd = tol;
  for (const q of t.points) { const d = hyp(p, q); if (d < bd) { bd = d; best = q; } }
  if (best) return { p: [best[0], best[1]], kind: 'point' };
  let foot: XY | null = null;
  bd = tol;
  for (const [a, b] of t.segs) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    if (L < 1e-12) continue;
    const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
    const f: XY = [a[0] + dx * u, a[1] + dy * u], d = hyp(p, f);
    if (d < bd) { bd = d; foot = f; }
  }
  return foot ? { p: [r3(foot[0]), r3(foot[1])], kind: 'edge' } : null;
}

/** A rectangle corner: a target point, else each axis snapped to an axis-aligned edge within tol (the other
 *  axis on the grid), else the foot on a slanted edge, else the grid. */
export function snapRectCorner(raw: XY, t: SnapTargets, tol: number, grid: (p: XY) => XY): Snap {
  const pt = snapCorner(raw, { ...t, segs: [] }, tol);
  if (pt) return pt;
  const near = (v: number, list: number[]) => { let b: number | null = null, bd = tol; for (const c of list) { const d = Math.abs(v - c); if (d < bd) { bd = d; b = c; } } return b; };
  const sx = near(raw[0], t.xs), sy = near(raw[1], t.ys);
  if (sx !== null || sy !== null) {
    const g = grid(raw);
    return { p: [r3(sx ?? g[0]), r3(sy ?? g[1])], kind: 'axis' };
  }
  return snapCorner(raw, { ...t, points: [] }, tol) ?? { p: grid(raw), kind: 'grid' };
}

/** Snap a simplified sketch's corners to the targets within tol. Consecutive duplicates that result are merged. */
export function snapSketch(pts: XY[], t: SnapTargets, tol: number, closed: boolean): XY[] {
  const out: XY[] = [];
  for (const p of pts) {
    const s = snapCorner(p, t, tol);
    const q = s ? s.p : p;
    if (!out.length || hyp(out[out.length - 1], q) > 1e-6) out.push(q);
  }
  if (closed && out.length > 1 && hyp(out[0], out[out.length - 1]) < 1e-6) out.pop();
  return out;
}
