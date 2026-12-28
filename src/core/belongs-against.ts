// Which building's wall a new deck or garden thing stands against (#857), so that the editor can offer to mark it as
// belonging to that building. It only finds; nothing is written.
import type { House, P2 } from './spec.ts';
import { HOUSE } from './belongs.ts';
import { houseFootprints, inRing, polySegDistance } from '../geom/setbacks.ts';
import { itemFootprint, shapeOf } from '../geom/site-features.ts';

/** How near a wall something counts as standing against it, metres. */
export const AGAINST = 0.3;
/** Things that stand by a house without being part of it. */
const APART = new Set(['tree', 'bush', 'hedge', 'car', 'sport_boat', 'small_motorboat', 'paving', 'water']);

/** The outline to measure from: a deck's or terrace's, or a garden thing's footprint; null for what is never offered. */
function outlineOf(house: House, uid: string): P2[] | null {
  const f = house.site.features?.find((x) => x.uid === uid);
  if (f) return f.building === undefined && (f.type === 'deck' || f.type === 'terrace') ? (shapeOf(f) as P2[]) : null;
  const it = house.site.outdoor.find((x) => x.uid === uid);
  if (!it || it.building !== undefined || APART.has(it.type)) return null;
  return (itemFootprint(it) as P2[] | null) ?? (it.at ? [[Number(it.at[0]), Number(it.at[1])]] : null);
}

/** The nearest building (`house` for the house's own floors) whose outer wall the thing `uid` stands against, or null. */
export function againstBuilding(house: House, uid: string): string | null {
  const own = outlineOf(house, uid);
  if (!own) return null;
  let best: { b: string; d: number } | null = null;
  for (const { building, poly } of houseFootprints(house)) {
    if (!poly) continue;
    // what lies all round a building is ground, not something against it
    if (own.length > 2 && poly.every((p) => inRing(p, own))) continue;
    const d = own.length < 2 ? (inRing(own[0]!, poly) ? 0 : polySegDistance(poly, own[0]!, own[0]!))
      : Math.min(...own.map((a, i) => polySegDistance(poly, a, own[(i + 1) % own.length]!)));
    if (d <= AGAINST && (!best || d < best.d)) best = { b: building ?? HOUSE, d };
  }
  return best?.b ?? null;
}
