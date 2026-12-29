// Kitchen cabinets placed one by one meet side by side (#937): a new one near the end of another, or of a kitchen run,
// that faces the same way goes against it with the backs in line. Pure: test/kitchen-unit.test.ts.
import type { P2 } from '../core/spec.ts';
import { UNIT_SIZES, unitOf } from '../geom/kitchen-unit.ts';

const ROW = new Set(['kitchen', 'kitchen_unit']);
const same = (a: number, b: number) => { const d = (((a - b) % 360) + 540) % 360 - 180; return Math.abs(d) < 0.5; };
/** Whether two spans of height overlap: a wall cabinet meets a wall cabinet, not the base one under it. */
const level = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 0.05;

/** Where a cabinet `size` turned `rot`, its base at `z`, goes when it is let go near `at`; null when no end is near. */
export function besideUnit(items: readonly any[], at: P2, size: readonly number[], rot: number, z: number, near = 0.12): P2 | null {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  let best: P2 | null = null, least = near;
  for (const it of items) {
    if (!ROW.has(it?.type) || it.model || !Array.isArray(it.at) || !same(Number(it.rot ?? 0), rot)) continue;
    const usual = it.type === 'kitchen' ? [2.4, 0.62, 2.2] : UNIT_SIZES[unitOf(it)], [w, d, h] = usual.map((v, i) => Number(it.size?.[i] ?? v)) as [number, number, number];
    if (!level([z, z + size[2]!], [Number(it.z ?? 0), Number(it.z ?? 0) + h])) continue;
    for (const side of [-1, 1]) {
      const u = side * (w + size[0]!) / 2, v = (size[1]! - d) / 2;
      const p: P2 = [it.at[0] + u * c - v * s, it.at[1] + u * s + v * c], off = Math.hypot(p[0] - at[0], p[1] - at[1]);
      if (off < least) { least = off; best = p; }
    }
  }
  return best;
}
