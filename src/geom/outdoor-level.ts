// How high a garden thing (`site.outdoor`) stands (#925). Its `z` counts from the ground at its middle. One with
// `level: <floor id>` and no `z`, of its own or its component's, stands on that floor's level, wherever the ground is:
// a chair on an upstairs balcony, or on the balcony of a flat up in its building. A `z` that is written keeps its
// meaning. A boat goes by the water, and an imported model has its own heights.
import type { House, Item } from '../core/spec.ts';
import { BOATS } from './boats.ts';
import { riseAt } from './terrain-drape.ts';

const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

/** The thing with the `z` it stands at over the ground; the very same object when nothing is worked out. */
export function standing(house: House, it: Item): Item {
  if (typeof it.level !== 'string' || (it.z !== undefined && it.z !== null) || it.type === 'import' || Object.hasOwn(BOATS, it.type)) return it;
  const fl = house.floors.find((f) => f.id === it.level);
  if (!fl) return it;
  const at = it.at ? it.at.map(Number) : it.rect ? [(Number(it.rect[0]) + Number(it.rect[2])) / 2, (Number(it.rect[1]) + Number(it.rect[3])) / 2] : null;
  return { ...it, z: r4(fl.z - house.site.grade - ((at && riseAt(house.site, at[0]!, at[1]!)) ?? 0)) };
}
