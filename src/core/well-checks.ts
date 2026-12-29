// What is wrong with a window well (#890), for the design rules: deep enough to fall into without a grating, in the same
// place as something else, or where the ground does not reach it.
import type { House } from './spec.ts';
import { footprint } from '../geom/site-features.ts';
import { areaMinus, areaOf, type P } from '../geom/site-shape.ts';
import { rampOutline } from '../geom/outbuild.ts';
import { houseFootprints } from '../geom/setbacks.ts';
import { inGround, placedWells } from '../geom/window-wells.ts';

export interface WellIssue {
  code: 'deep' | 'blocked' | 'dry';
  /** the opening the well is at */
  src: string; floor: string;
  /** deep: from the ground down to its floor, metres */
  size: number;
  /** blocked: what stands there; a building's name when it is one, null for the house */
  thing?: string; name?: string; building?: string | null;
  box: [number, number, number, number];
}
/** Garden features one cannot dig a well through. A lawn, a bed and a hedge are cut round it. */
const HARD = new Set(['deck', 'terrace', 'path', 'road', 'driveway', 'water', 'pool', 'wall', 'fence', 'railing']);
const TOUCH = 0.02;       // m², less than this in common is only side by side

export function wellIssues(house: House, limit: number): WellIssue[] {
  const wells = placedWells(house), out: WellIssue[] = [];
  if (!wells.length) return out;
  const features = (house.site.features ?? []).filter((f) => HARD.has(f.type)).map((f) => ({ id: f.uid, name: f.name || f.type, rings: footprint(f) }));
  const ramps = (house.site.ramps ?? []).map((r) => ({ id: r.uid, name: r.name || 'a ramp', rings: [rampOutline(r) as P[]] }));
  const buildings = houseFootprints(house);
  for (const w of wells) {
    const xs = w.outer.map((p) => p[0]), ys = w.outer.map((p) => p[1]);
    const at = { src: w.spec.src, floor: w.floor, size: Math.round((w.ground.high - w.z) * 1000) / 1000, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as WellIssue['box'] };
    if (!inGround(w)) { out.push({ code: 'dry', ...at }); continue; }
    if (at.size > limit + 1e-6 && !w.spec.grating) out.push({ code: 'deep', ...at });
    const area = areaOf([w.outer]), hit = (rings: P[][]) => area - areaOf(areaMinus([w.outer], rings)) > TOUCH;
    for (const f of [...features, ...ramps]) if (hit(f.rings)) out.push({ code: 'blocked', ...at, thing: f.id, name: f.name });
    for (const b of buildings) if ((b.building ?? null) !== w.building && hit([b.poly as P[]])) out.push({ code: 'blocked', ...at, thing: `building:${b.building ?? 'house'}`, name: b.building ?? 'the house', building: b.building ?? null });
  }
  return out;
}
