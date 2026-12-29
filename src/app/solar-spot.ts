// Where solar panels put on a roof at a point would lie (#878). No DOM: test/solar-panels.test.ts.
import { roofInfo } from '../core/ops/roof.ts';
import { solarSites } from '../core/ops/solar.ts';
import { roofRef } from '../core/roof-level.ts';
import type { House, Roof, SolarPanels } from '../core/spec.ts';
import { solarAuto, solarCorners, solarSlope } from '../geom/solar.ts';
import type { EditCommand } from './commands.ts';

type P = [number, number];
type P3 = [number, number, number];
const cache = new WeakMap<House, ReturnType<typeof solarSites>>();
/** What panels see of each roof, worked out once for a house. */
export const sitesOf = (h: House) => { let s = cache.get(h); if (!s) cache.set(h, s = solarSites(h)); return s; };

export interface SolarSpot { i: number; roof: Roof; panels: SolarPanels; corners: P3[]; cmd: EditCommand }

/** New panels round plan point p on roof i: 2 × 4, fewer where the slope has not room, as near the point as they fit.
 *  'none': not over a slope; 'full': no room on that slope for even one. */
export function solarSpot(h: House, i: number, p: P): SolarSpot | 'none' | 'full' {
  const roof = h.site.roofs[i], site = roof && sitesOf(h).get(roof.src), on = site && solarSlope(site, p);
  if (!roof || !site || !on) return 'none';
  const panels = solarAuto(site, { side: on.side }, [], on);
  if (!panels) return 'full';
  const { side, at, up, rows, columns, lay } = panels, z = h.floors.find((f) => f.id === roofInfo(h, i)?.floor)?.z ?? 0;
  return { i, roof, panels, corners: solarCorners(site, panels).map(([x, y, v]) => [x, y, v + z]), cmd: { op: 'solar.add', roof: roofRef(h, i), side, at, up, rows, columns, lay } as EditCommand };
}
