// The crowns of trees and bushes as simple solids a sun ray meets or misses, from their kind, height and radius: for what
// shades the solar panels (solar-yield.ts, #962) and the beds (garden-sun.ts, #1015). Pure.
import type { Item, P2 } from './spec.ts';
import { treeHeight, treeKind } from './tree-kind.ts';

type V3 = [number, number, number];

/** A crown: an egg from `z0` to `z1` with radius `r`, or a cone (a spruce). */
export function crownHits(o: V3, d: V3, [x, y]: P2, r: number, z0: number, z1: number, cone: boolean): boolean {
  const ox = o[0] - x, oy = o[1] - y, first = (a: number, b: number, c: number, ok: (t: number) => boolean): boolean => {
    if (Math.abs(a) < 1e-12) return Math.abs(b) > 1e-12 && ok(-c / (2 * b));
    const q = b * b - a * c;
    if (q < 0) return false;
    return ok((-b - Math.sqrt(q)) / a) || ok((-b + Math.sqrt(q)) / a);
  };
  if (!cone) {
    const h = (z1 - z0) / 2, k = r / h, oz = (o[2] - z0 - h) * k, dz = d[2] * k;
    return first(d[0] ** 2 + d[1] ** 2 + dz * dz, ox * d[0] + oy * d[1] + oz * dz, ox * ox + oy * oy + oz * oz - r * r, (t) => t > 0.01);
  }
  const k = r / (z1 - z0), oz = (o[2] - z1) * k, dz = d[2] * k;
  if (first(d[0] ** 2 + d[1] ** 2 - dz * dz, ox * d[0] + oy * d[1] - oz * dz, ox * ox + oy * oy - oz * oz, (t) => t > 0.01 && o[2] + d[2] * t >= z0 && o[2] + d[2] * t <= z1)) return true;
  const t = (z0 - o[2]) / d[2];                          // up into it through its underside
  return t > 0.01 && Math.hypot(ox + d[0] * t, oy + d[1] * t) <= r;
}

/** A tree's or a bush's crown over the ground: its foot and top, metres. */
export function crownOf(it: Item): { r: number; z0: number; z1: number; cone: boolean } | null {
  const raw = it as Record<string, unknown>, num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  if (it.type === 'bush') {
    const r = num(raw.r, 0.5), h = raw.shape === 'column' ? num(raw.h, r * 4) : r * 1.5;
    return r > 0 && h > 0 ? { r, z0: 0, z1: h, cone: false } : null;
  }
  if (it.type !== 'tree') return null;
  const kind = treeKind(it as { shape?: unknown }), r = num(raw.r, 1.3), h = treeHeight(raw);
  if (!(r > 0) || !(h > 0)) return null;
  const z0 = kind === 'conifer' ? h * 0.1 : kind === 'pine' ? h * 0.55 : Math.max(h * 0.1, h - r * (kind === 'birch' ? 2 : 1.5));
  return { r, z0, z1: h, cone: kind === 'conifer' };
}

/** The ball round some points: what a sun ray misses is in nobody's way. */
export const ball = (points: V3[]): { at: V3; r: number } => {
  const lo = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i]!))), hi = [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i]!)));
  return { at: [0, 1, 2].map((i) => (lo[i]! + hi[i]!) / 2) as V3, r: Math.hypot(...[0, 1, 2].map((i) => hi[i]! - lo[i]!)) / 2 };
};
