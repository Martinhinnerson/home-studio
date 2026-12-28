// The size a thing gets when the piece it is drawn with changes (#856, piece-from-item.ts).
import type { P3 } from './model-spec.ts';
import { mm } from './piece-parts.ts';

/** `to`: the piece's own size. `grow`: its size times this per axis (a stretched thing stays stretched as it was). */
export type SizeRule = { to: P3 } | { grow: P3 };

/** The `size` to write for `item`, or null when nothing needs writing. A size without a height keeps having none: the
 *  height follows from the piece. */
export function applyRule(item: { size?: unknown }, rule: SizeRule): number[] | null {
  const size = Array.isArray(item.size) ? item.size.map(Number) : null;
  if ('to' in rule) {
    if (size?.length === 2 && size.every((v, k) => Math.abs(v - rule.to[k]!) < 1e-9)) return size;
    return [...rule.to];
  }
  if (!size || rule.grow.every((v) => Math.abs(v - 1) < 1e-9)) return null;
  return size.map((v, k) => mm(v * rule.grow[k]!));
}
