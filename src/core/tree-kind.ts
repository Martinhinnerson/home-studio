// The kinds of garden tree (`shape`, #782) and how tall each is drawn from its keys, so that changing a tree's
// kind keeps its height. A spruce (the file's `conifer`) and a pine are drawn to `h`; a round tree and a birch
// are a bare `trunk` with a crown on it that grows with `r`, so `h` says nothing about them unless it was
// measured (`source`).

export type TreeKind = 'round' | 'birch' | 'conifer' | 'pine';
export const TREE_KINDS: readonly TreeKind[] = ['round', 'birch', 'conifer', 'pine'];

/** h per metre of crown radius when `h` is not written (geom/tree-shapes.ts). */
export const H_PER_R: Partial<Record<TreeKind, number>> = { conifer: 3.6, pine: 4.2 };
/** The crown's height above the trunk, per metre of radius. */
const CROWN_PER_R: Partial<Record<TreeKind, number>> = { round: 1.6, birch: 2.1 };

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const r2 = (v: number) => Math.round(v * 100) / 100;

export const treeKind = (it: { shape?: unknown }): TreeKind => TREE_KINDS.find((k) => k === it.shape) ?? 'round';

/** The tree's height from the ground to the top of its crown (m). */
export function treeHeight(it: Record<string, unknown>): number {
  const kind = treeKind(it), r = num(it.r, 1.3), per = H_PER_R[kind];
  if (per !== undefined) return num(it.h, r * per);
  if (it.source && typeof it.h === 'number') return it.h;
  return num(it.trunk, 1.4) + r * CROWN_PER_R[kind]!;
}

/** The keys that make a tree item another kind at the same height (null removes one); none when it is that kind.
 *  A trunk is never made shorter than 0.2 m, so a very low tree with a wide crown grows a little. */
export function kindFields(it: Record<string, unknown>, kind: TreeKind): Record<string, unknown> | null {
  if (treeKind(it) === kind) return null;
  const total = treeHeight(it);
  if (H_PER_R[kind] !== undefined) return { shape: kind, h: r2(total), ...(it.trunk !== undefined ? { trunk: null } : {}) };
  const trunk = r2(Math.max(0.2, total - num(it.r, 1.3) * CROWN_PER_R[kind]!));
  // `h` stays only where it was measured; on any other round tree or birch it would be a leftover
  return { shape: kind, trunk, ...(it.h !== undefined ? { h: it.source ? r2(total) : null } : {}) };
}
