// Turning an outline or a line about its middle (#850). The middle is the area's centroid, or a line's middle by length:
// unlike the middle of its box it stays where it is when the shape turns, so a turn there and back ends where it began.
type P2 = [number, number];
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The middle, on the millimetre (so quarter turns keep millimetre points exact). */
export function middleOf(pts: readonly (readonly number[])[], area: boolean, closed = area): P2 {
  const n = pts.length, count = closed ? n : n - 1;
  let w = 0, x = 0, y = 0;
  const o = pts[0] ?? [0, 0];
  for (let i = 0; i < count; i++) {
    const a = pts[i]!, b = pts[(i + 1) % n]!;
    const ax = a[0]! - o[0]!, ay = a[1]! - o[1]!, bx = b[0]! - o[0]!, by = b[1]! - o[1]!;
    if (area) { const k = ax * by - bx * ay; w += k; x += ((ax + bx) * k) / 3; y += ((ay + by) * k) / 3; }
    else { const k = Math.hypot(bx - ax, by - ay); w += k; x += ((ax + bx) * k) / 2; y += ((ay + by) * k) / 2; }
  }
  if (Math.abs(w) < 1e-9) return [r3(pts.reduce((s, p) => s + p[0]!, 0) / (n || 1)), r3(pts.reduce((s, p) => s + p[1]!, 0) / (n || 1))];
  return [r3(o[0]! + x / w), r3(o[1]! + y / w)];
}

/** Each point turned `deg` counter-clockwise about `c`, to the millimetre. */
export function turned(pts: readonly (readonly number[])[], c: readonly number[], deg: number): P2[] {
  const q = ((deg % 360) + 360) % 360, a = (q * Math.PI) / 180;
  // quarter turns exactly
  const s = q % 90 ? Math.sin(a) : [0, 1, 0, -1][q / 90]!, k = q % 90 ? Math.cos(a) : [1, 0, -1, 0][q / 90]!;
  return pts.map((p) => { const x = p[0]! - c[0]!, y = p[1]! - c[1]!; return [r3(c[0]! + x * k - y * s), r3(c[1]! + x * s + y * k)]; });
}

/** A rigid move on the site: `deg` counter-clockwise about `c`, then `by` (#857). */
export interface SiteMove { c: P2; deg: number; by: P2 }

export function movedPoint(m: SiteMove, p: readonly number[]): P2 {
  const [q] = turned([p], m.c, m.deg);
  return [r3(q![0] + m.by[0]), r3(q![1] + m.by[1])];
}
