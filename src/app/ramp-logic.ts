// A ramp's centre line edited by hand (#771): the points and their levels move together. A point added on a
// segment takes the level there (linear between its neighbours), a removed one takes its level with it, a
// moved one keeps every level. The editor turns each result into one ramp.set: one undo step. Pure.

type P = [number, number];
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** A point added after point `after` (on the segment to the next one): its level is the line's there. */
export function insertRampPoint(points: P[], levels: number[], after: number, p: P): { points: P[]; levels: number[] } {
  const a = points[after]!, b = points[after + 1] ?? a;
  const la = levels[after] ?? 0, lb = levels[after + 1] ?? la;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const u = L > 1e-9 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L))) : 0;
  const pts = points.map((q) => [q[0], q[1]] as P), lv = [...levels];
  pts.splice(after + 1, 0, [r3(p[0]), r3(p[1])]);
  lv.splice(after + 1, 0, r3(la + (lb - la) * u));
  return { points: pts, levels: lv };
}

/** Point i taken out with its level; null when only two are left (a ramp keeps two). */
export function removeRampPoint(points: P[], levels: number[], i: number): { points: P[]; levels: number[] } | null {
  if (points.length <= 2) return null;
  return { points: points.filter((_, k) => k !== i).map((q) => [q[0], q[1]] as P), levels: levels.filter((_, k) => k !== i) };
}

/** Point i moved to p; the levels stay as they are. */
export function moveRampPoint(points: P[], i: number, p: P): P[] {
  return points.map((q, k) => (k === i ? [r3(p[0]), r3(p[1])] : [q[0], q[1]]) as P);
}

/** The slope of each segment in percent (down along the line positive), for the Properties list. */
export function segmentSlopes(points: P[], levels: number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < points.length; k++) {
    const L = Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
    out.push(L > 1e-9 ? Math.round(((levels[k - 1] - levels[k]) / L) * 1000) / 10 : 0);
  }
  return out;
}
