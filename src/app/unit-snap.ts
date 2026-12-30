// Kitchen cabinets placed one by one meet side by side (#937): a new one near the end of another, or of a kitchen run,
// that faces the same way goes against it with the backs in line. Pure: test/kitchen-unit.test.ts.
import type { P2 } from '../core/spec.ts';
import { isCorner, UNIT_SIZES, unitOf } from '../geom/kitchen-unit.ts';

const ROW = new Set(['kitchen', 'kitchen_unit']);
const same = (a: number, b: number) => { const d = (((a - b) % 360) + 540) % 360 - 180; return Math.abs(d) < 0.5; };
/** Whether two spans of height overlap: a wall cabinet meets a wall cabinet, not the base one under it. */
const level = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 0.05;

/** Where a cabinet `size` turned `rot`, its base at `z`, goes when it is let go near `at`; null when no end is near. */
export function besideUnit(items: readonly any[], at: P2, size: readonly number[], rot: number, z: number, near = 0.12): P2 | null {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  let best: P2 | null = null, least = near;
  for (const it of items) {
    if (!ROW.has(it?.type) || it.model || !Array.isArray(it.at) || !(same(Number(it.rot ?? 0), rot) || (isCorner(it.unit) && same(Number(it.rot ?? 0), rot + 90)))) continue;
    const usual = it.type === 'kitchen' ? [2.4, 0.62, 2.2] : UNIT_SIZES[unitOf(it)], [w, d, h] = usual.map((v, i) => Number(it.size?.[i] ?? v)) as [number, number, number];
    if (!level([z, z + size[2]!], [Number(it.z ?? 0), Number(it.z ?? 0) + h])) continue;
    if (it.type === 'kitchen_unit' && isCorner(it.unit)) {      // past a corner cabinet, along the next wall (#944): only its other side is free there
      if (!same(Number(it.rot ?? 0), rot)) {
        const u = -(d + size[0]!) / 2, v = (size[1]! - w) / 2;
        const p: P2 = [it.at[0] + u * c - v * s, it.at[1] + u * s + v * c], off = Math.hypot(p[0] - at[0], p[1] - at[1]);
        if (off < least) { least = off; best = p; }
        continue;
      }
    }
    for (const side of it.type === 'kitchen_unit' && isCorner(it.unit) ? [1] : [-1, 1]) {
      const u = side * (w + size[0]!) / 2, v = (size[1]! - d) / 2;
      const p: P2 = [it.at[0] + u * c - v * s, it.at[1] + u * s + v * c], off = Math.hypot(p[0] - at[0], p[1] - at[1]);
      if (off < least) { least = off; best = p; }
    }
  }
  return best;
}

/** The kitchen cabinet (its index in `items`) that cabinet `k` stands right beside, facing the same way with the backs
 *  in line, as besideUnit puts it (#945); one in a kitchen run first. -1 when none. */
export function besideIndex(items: readonly any[], k: number): number {
  const me = items[k];
  if (me?.type !== 'kitchen_unit' || !Array.isArray(me.at)) return -1;
  const [w, d, h] = UNIT_SIZES[unitOf(me)].map((v, i) => Number(me.size?.[i] ?? v)) as [number, number, number];
  const rot = Number(me.rot ?? 0), z = Number(me.z ?? 0);
  let found = -1;
  items.forEach((it, j) => {
    if (j === k || it?.type !== 'kitchen_unit' || /^(worktop|plinth)$/.test(String(it.unit))) return;
    const p = besideUnit([it], [me.at[0], me.at[1]], [w, d, h], rot, z, 0.003);
    if (p && (found < 0 || (typeof it.run === 'string' && typeof items[found].run !== 'string'))) found = j;
  });
  return found;
}
