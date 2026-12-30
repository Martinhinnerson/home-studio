// The small things that make a room look lived in (#979): cushions, curtains on a rod and rugs, shared by several pieces.
// Drawn at usual sizes; each stays right when it is stretched 0.5 to 2 times along one side (nothing round in plan that
// would turn oval in a way that shows, patterns laid along the sides).
import { leaning, loft, pillow, rod, soft, turned, type Material, type Mesh, type V3 } from './parts.ts';

/** A cushion standing up against a back behind it: its foot at (x, y) on z, its top leant back by `deg`. */
export function cushionUp(m: Mesh, x: number, y: number, z: number, w: number, h: number, mat: Material, deg = 18, thick = 0.15): void {
  // drawn lying flat with its front edge on the pivot, then turned up: the top goes back (to -y)
  leaning(m, -(90 - deg), y, z + thick / 2, (t) => pillow(t, x, y - h / 2, z + thick / 2, w, h, thick, mat));
}

/** One curtain gathered in folds, `w` wide at its rod, hanging from z1 to z0, its middle at x and its back at y. */
export function curtain(m: Mesh, x: number, y: number, z0: number, z1: number, w: number, mat: Material, folds = 5): void {
  const k = folds * 4, depth = 0.05, t = 0.008;
  const ring = (z: number, flare: number): V3[] => {
    const front: V3[] = [], back: V3[] = [];
    for (let i = 0; i <= k; i++) {
      const u = i / k, px = x - (w * flare) / 2 + u * w * flare, wave = (Math.sin(u * folds * Math.PI * 2 - Math.PI / 2) + 1) / 2;
      front.push([px, y + t + wave * depth, z]);
      back.push([px, y + wave * depth, z]);
    }
    return [...front, ...back.reverse()];
  };
  // a little wider at the hem than at the rod, as cloth falls
  loft(m, [ring(z1, 1), ring(z1 - (z1 - z0) * 0.35, 1.04), ring(z0 + 0.02, 1.1), ring(z0, 1.1)], mat);
}

/** A pair of curtains on a round rod with knobs at its ends, on two brackets from the wall at y = 0 (back). */
export function curtainPair(m: Mesh, rodMat: Material, cloth: Material, w: number, z0: number, z1: number): void {
  const y = 0.07, r = 0.012, half = w * 0.26;
  rod(m, [-w / 2, y, z1], [w / 2, y, z1], r, rodMat);
  for (const s of [-1, 1]) {
    turned(m, s * (w / 2 + 0.02), y, [[0.002, -0.02], [0.022, -0.012], [0.022, 0.012], [0.002, 0.02]].map(([a, b]) => [a!, b! + z1] as [number, number]), rodMat, 10);
    rod(m, [s * (w / 2 - 0.1), 0, z1], [s * (w / 2 - 0.1), y, z1], 0.007, rodMat);
    curtain(m, s * (w / 2 - half / 2 - 0.03), y - 0.03, z0, z1 - 0.015, half, cloth);
  }
}

/** A rug's base, `w` by `d`, its top at 0.012. */
export const RUG_T = 0.012;
export function rugBase(m: Mesh, w: number, d: number, mat: Material): void { soft(m, -w / 2, -d / 2, 0, w / 2, d / 2, RUG_T, 0.004, mat); }
/** How far a mark stands over the rug's top: 2 mm, so that the viewer's depth buffer (near 0.05 m, 24 bits) keeps the two
 *  apart out to about 40 m, and it still looks flat. */
export const MARK_UP = 0.002;
/** A flat mark lying on a rug (a stripe, a border) at height z, just over its top: a thin plate, so nothing is doubled. */
export function mark(m: Mesh, x0: number, y0: number, x1: number, y1: number, mat: Material, z = RUG_T): void { m.box(x0, y0, x1, y1, z - 0.002, z + MARK_UP, mat); }
/** A strip from a to b of width `s` lying on the rug at height z (a diagonal line). */
export function strip(m: Mesh, a: [number, number], b: [number, number], s: number, mat: Material, z: number): void {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * (s / 2), ny = (dx / l) * (s / 2);
  m.face([[a[0] - nx, a[1] - ny, z], [b[0] - nx, b[1] - ny, z], [b[0] + nx, b[1] + ny, z], [a[0] + nx, a[1] + ny, z]], mat);
}
/** A fringe of short strands at both ends of a rug, `w` wide at y = ±d/2. */
export function fringe(m: Mesh, w: number, d: number, mat: Material, len = 0.04, gap = 0.08): void {
  const n = Math.floor((w - 0.06) / gap);
  for (const s of [-1, 1]) for (let i = 0; i <= n; i++) { const x = -((n * gap) / 2) + i * gap; m.box(x - 0.005, s > 0 ? d / 2 : -d / 2 - len, x + 0.005, s > 0 ? d / 2 + len : -d / 2, 0, 0.004, mat); }
}
