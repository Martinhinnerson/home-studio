// Solid blocks (#87) as boundaries for room detection. A block is not a wall, but a room that touches
// one must end at its face. findEnclosure works on walls, so each block edge becomes a thin angled
// pseudo-wall just outside the block (its inner face is the block's face), and an edge that ends inside a
// real wall runs on to that wall's centre line, so the ring is joined to the walls it stands against.
import type { Block, P2, Wall } from '../core/spec.ts';
import { wallSegment } from './wall-graph.ts';

const T = 0.02;       // the pseudo-walls' thickness: they sit half of it outside the block

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const crs = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];

/** The outline moved out by d (counter-clockwise points, mitred corners). */
export function offsetOutline(pts: P2[], d: number): P2[] {
  const n = pts.length;
  const line = (i: number) => {
    const a = pts[i], b = pts[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return { p: [a[0] + u[1] * d, a[1] - u[0] * d] as P2, u };
  };
  return pts.map((v, i) => {
    const A = line((i + n - 1) % n), B = line(i), c = crs(A.u, B.u);
    if (Math.abs(c) < 1e-9) return [v[0] + B.u[1] * d, v[1] - B.u[0] * d] as P2;
    const t = crs(sub(B.p, A.p), B.u) / c;
    return [A.p[0] + A.u[0] * t, A.p[1] + A.u[1] * t] as P2;
  });
}

/** The blocks of a floor as pseudo-walls for the enclosure finder, after the real walls. */
export function blockWalls(blocks: readonly Block[] | undefined, walls: readonly Wall[]): Wall[] {
  if (!blocks?.length) return [];
  const segs = walls.map((w, i) => wallSegment(w, i));
  const out: Wall[] = [];
  for (const b of blocks) {
    const ring = offsetOutline(b.points, -T / 2), n = ring.length;
    const inWall = (p: P2) => segs.some((s) => {
      const ab = sub(s.b, s.a), l = Math.hypot(ab[0], ab[1]);
      if (l < 1e-9) return false;
      const w = sub(p, s.a), along = (w[0] * ab[0] + w[1] * ab[1]) / l;
      return along >= -s.thickness / 2 && along <= l + s.thickness / 2 && Math.abs(crs([ab[0] / l, ab[1] / l], w)) <= s.thickness / 2 + 2e-3;
    });
    // how far an edge end runs on to reach the centre line of a wall it ends in (0: it does not)
    const reach = (v: P2, p: P2, u: P2): number => {
      for (const s of segs) {
        const ab = sub(s.b, s.a), l = Math.hypot(ab[0], ab[1]);
        if (l < 1e-9) continue;
        const d: P2 = [ab[0] / l, ab[1] / l], w = sub(v, s.a);
        const along = w[0] * d[0] + w[1] * d[1];
        if (along < -s.thickness / 2 || along > l + s.thickness / 2 || Math.abs(crs(d, w)) > s.thickness / 2 + 2e-3) continue;
        const toward = -crs(d, sub(p, s.a)) / crs(d, u);                   // metres along u to the centre line
        if (Number.isFinite(toward) && toward > 0 && toward < s.thickness + 0.05) return toward;
      }
      return 0;
    };
    for (let i = 0; i < n; i++) {
      let a = ring[i], c = ring[(i + 1) % n];
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (l < 1e-6) continue;
      if (inWall(b.points[i]) && inWall(b.points[(i + 1) % n])) continue;                     // an edge lying in a wall: the wall is the boundary there
      const u: P2 = [(c[0] - a[0]) / l, (c[1] - a[1]) / l];
      const ea = reach(b.points[i], a, [-u[0], -u[1]]), ec = reach(b.points[(i + 1) % n], c, u);
      a = [a[0] - u[0] * ea, a[1] - u[1] * ea]; c = [c[0] + u[0] * ec, c[1] + u[1] * ec];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      out.push({
        rect: [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1])],
        horiz: Math.abs(u[0]) >= Math.abs(u[1]), ops: [], outer: false, material: b.material,
        angle: (Math.atan2(u[1], u[0]) * 180) / Math.PI, origin: a, length: len, thickness: T, src: `${b.src}.edge[${i}]`,
      });
    }
  }
  return out;
}

/** Whether a point lies inside a block: no room is made there. */
export function inBlock(blocks: readonly Block[] | undefined, p: P2): boolean {
  return (blocks ?? []).some((b) => {
    let inside = false;
    for (let i = 0, j = b.points.length - 1; i < b.points.length; j = i++) {
      const [xi, yi] = b.points[i], [xj, yj] = b.points[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}
