// Cutting one convex outline out of another (build-up zones, round floor openings).
import { signedArea, type V2 } from './mesh.ts';
import { clipHalf } from './roof-faces.ts';

/** A polygon without a convex one: up to one piece per edge of `by` (outside that edge, inside the ones before). */
export function minusConvex(poly: V2[], by: V2[]): V2[][] {
  const ccw = signedArea(by) > 0 ? by : [...by].reverse();
  const out: V2[][] = [];
  let rest = poly;
  for (let i = 0; i < ccw.length && rest.length; i++) {
    const a = ccw[i], b = ccw[(i + 1) % ccw.length];
    const left = (p: V2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const outside = clipHalf(rest, (p) => left(p));        // right of a -> b: outside the zone
    if (outside.length) out.push(outside);
    rest = clipHalf(rest, (p) => -left(p));
  }
  return out;
}
