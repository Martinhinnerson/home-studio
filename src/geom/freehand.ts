// Freehand outlines (#92): the pointer's samples of a sketched outline, simplified to a clean polygon.
// Ramer–Douglas–Peucker keeps the points that stray more than `tol` metres from the straight line
// between kept points; the editor ties `tol` to the zoom (a few screen pixels), so a sketch drawn
// zoomed in keeps its detail and one drawn zoomed out does not get hundreds of corners. Pure.

export type XY = [number, number];

const hyp = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The distance from p to the segment a-b. */
export function segDist(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  if (L < 1e-18) return hyp(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
}

/** Ramer–Douglas–Peucker on an open polyline: the first and last points stay. Iterative (long sketches). */
export function simplifyLine(pts: XY[], tol: number): XY[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let best = -1, bd = tol;
    for (let k = i + 1; k < j; k++) { const d = segDist(pts[k], pts[i], pts[j]); if (d > bd) { bd = d; best = k; } }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}

/** Drop samples closer than `min` to the last one kept (a slow hand makes runs of near-duplicates). */
export function thin(pts: XY[], min: number): XY[] {
  const out: XY[] = [];
  for (const p of pts) if (!out.length || hyp(out[out.length - 1], p) >= min) out.push(p);
  return out;
}

/** Twice the signed area of a ring. */
export function ringArea2(r: XY[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a;
}

/**
 * A sketched closed outline as a polygon: thinned, the closing overlap dropped, then RDP on the ring
 * (split at the sample farthest from the first, so both halves are open lines), points rounded to mm.
 * Returns [] when what is left is not an area (fewer than 3 corners or next to no area).
 */
export function freehandOutline(samples: XY[], tol: number): XY[] {
  let pts = thin(samples, tol / 4);
  // the hand often runs on past the start: end the stroke at its last quarter's sample nearest the start
  if (pts.length > 8) {
    let m = pts.length - 1, md = Infinity;
    for (let k = Math.floor(pts.length * 0.75); k < pts.length; k++) { const d = hyp(pts[k], pts[0]); if (d < md) { md = d; m = k; } }
    pts = pts.slice(0, m + 1);
  }
  // and the end of the stroke that is within reach of the start closes the ring rather than adding corners
  while (pts.length > 3 && hyp(pts[pts.length - 1], pts[0]) < tol * 2) pts.pop();
  if (pts.length < 3) return [];
  let far = 0, fd = -1;
  pts.forEach((p, k) => { const d = hyp(p, pts[0]); if (d > fd) { fd = d; far = k; } });
  const a = simplifyLine(pts.slice(0, far + 1), tol);
  const b = simplifyLine([...pts.slice(far), pts[0]], tol);
  let ring = [...a, ...b.slice(1, -1)];
  // a kept corner can still sit on the line between its neighbours where the halves meet
  ring = ring.filter((p, k) => ring.length <= 3 || segDist(p, ring[(k + ring.length - 1) % ring.length], ring[(k + 1) % ring.length]) > tol * 0.25);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  ring = ring.map(([x, y]) => [r3(x), r3(y)] as XY).filter((p, k, all) => k === 0 || hyp(p, all[k - 1]) > 1e-6);
  if (ring.length < 3 || Math.abs(ringArea2(ring)) / 2 < tol * tol) return [];
  return ring;
}

/**
 * A sketched open line (a path, fence or hedge) as a polyline: thinned, then RDP, rounded to mm. The first
 * and last sample stay. Returns [] when the stroke is shorter than 3 tolerances (a tap or a scribble).
 */
export function freehandLine(samples: XY[], tol: number): XY[] {
  const pts = thin(samples, tol / 4);
  if (pts.length < 2) return [];
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const line = simplifyLine(pts, tol).map(([x, y]) => [r3(x), r3(y)] as XY).filter((p, k, all) => k === 0 || hyp(p, all[k - 1]) > 1e-6);
  let len = 0;
  for (let k = 1; k < line.length; k++) len += hyp(line[k], line[k - 1]);
  return line.length < 2 || len < tol * 3 ? [] : line;
}

/** True when two segments of the ring cross (a figure-eight sketch): the file would refuse it. */
export function selfCrossing(r: XY[]): boolean {
  const n = r.length;
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = r[i], b = r[(i + 1) % n], c = r[j], d = r[(j + 1) % n];
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
  }
  return false;
}

/** A closed ring simplified at `tol` (#196, the Simplify chip): split at the corner farthest from the first, RDP on both halves. */
export function simplifyRing(ring: XY[], tol: number): XY[] {
  if (ring.length <= 3) return ring.slice();
  let far = 0, fd = -1;
  ring.forEach((p, k) => { const d = hyp(p, ring[0]); if (d > fd) { fd = d; far = k; } });
  const a = simplifyLine(ring.slice(0, far + 1), tol);
  const b = simplifyLine([...ring.slice(far), ring[0]], tol);
  return [...a, ...b.slice(1, -1)];
}
