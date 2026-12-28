// The railings standing `on` a deck or terrace go along when its outline changes: with the whole of it, or with the
// corner or edge they stand on. Pure: the outline before and after (the same corners in the same order) in, points out.
type P2 = [number, number];
type Pts = readonly (readonly number[])[];
/** A railing point this near a corner or an edge stands on it. */
export const ON_EDGE = 0.02;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const same = (a: readonly number[], b: readonly number[], d = 0.0015) => Math.abs(a[0]! - b[0]!) <= d && Math.abs(a[1]! - b[1]!) <= d;

function on(p: readonly number[], a: readonly number[], b: readonly number[]): { t: number; d: number; off: P2 } {
  const x = b[0]! - a[0]!, y = b[1]! - a[1]!, L2 = x * x + y * y || 1;
  const t = Math.max(0, Math.min(1, ((p[0]! - a[0]!) * x + (p[1]! - a[1]!) * y) / L2)), off: P2 = [p[0]! - a[0]! - t * x, p[1]! - a[1]! - t * y];
  return { t, d: Math.hypot(...off), off };
}

/** Is `next` the outline `was` with corners moved, not another outline? As many corners, and one of them where it was or
 *  every edge in its direction. */
function sameOutline(was: Pts, next: Pts): boolean {
  const n = was.length;
  if (n !== next.length) return false;
  if (was.some((p, k) => same(p, next[k]!))) return true;
  return was.every((p, k) => {
    const q = was[(k + 1) % n]!, a = next[k]!, b = next[(k + 1) % n]!, u = [q[0]! - p[0]!, q[1]! - p[1]!], v = [b[0]! - a[0]!, b[1]! - a[1]!];
    return u[0]! * v[0]! + u[1]! * v[1]! > 0.9998 * Math.hypot(u[0]!, u[1]!) * Math.hypot(v[0]!, v[1]!);
  });
}

/** The railings' points after the outline went from `was` to `next`; null for a railing that stays as it is. */
export function followOutline(was: Pts, next: Pts, railings: Pts[]): (P2[] | null)[] {
  const n = was.length, stay = railings.map(() => null);
  if (!sameOutline(was, next)) return stay;
  const by = was.map((p, k): P2 => [r3(next[k]![0]! - p[0]!), r3(next[k]![1]! - p[1]!)]);
  if (by.every((d) => same(d, [0, 0], 0.0005))) return stay;
  const plus = (p: readonly number[], d: P2): P2 => [r3(p[0]! + d[0]), r3(p[1]! + d[1])];
  if (by.every((d) => same(d, by[0]!))) return railings.map((pts) => pts.map((p) => plus(p, by[0]!)));
  // where each point stands: on a corner, else on the nearest edge, else nowhere on the outline
  const place = railings.map((pts) => pts.map((p) => {
    const corners = was.map((c, k) => ({ k, d: Math.hypot(p[0]! - c[0]!, p[1]! - c[1]!) })).sort((a, b) => a.d - b.d);
    if (corners[0]!.d <= ON_EDGE) return { corner: corners[0]!.k };
    const edges = was.map((a, k) => ({ k, ...on(p, a, was[(k + 1) % n]!) })).sort((a, b) => a.d - b.d);
    return edges[0]!.d <= ON_EDGE ? { edge: edges[0]! } : {};
  }));
  // an edge that only got longer or shorter keeps what still stands on it, all or none, so that nothing changes order
  const keeps = was.map((_, k) => place.every((ps, r) => ps.every((s, i) => s.edge?.k !== k || on(railings[r]![i]!, next[k]!, next[(k + 1) % n]!).d <= ON_EDGE)));
  return railings.map((pts, r) => {
    const out = pts.map((p, i): P2 => {
      const { corner, edge } = place[r]![i]!;
      if (corner !== undefined) return plus(p, by[corner]!);
      if (!edge || keeps[edge.k]) return [p[0]!, p[1]!];
      const a = next[edge.k]!, b = next[(edge.k + 1) % n]!;
      return [r3(a[0]! + (b[0]! - a[0]!) * edge.t + edge.off[0]), r3(a[1]! + (b[1]! - a[1]!) * edge.t + edge.off[1])];
    });
    return out.every((p, i) => p[0] === pts[i]![0] && p[1] === pts[i]![1]) ? null : out;
  });
}
