// A chimney through the floors (#859, core/chimneys.ts): what of it the floors do not show. The part above the last
// floor stands on the outside view's roof; a chimney outside the walls is there whole, from the ground up. How high it
// goes is worked out from the roofs' own slopes (roofFaces), so the roof's code knows nothing of it. The same figure
// (`chimneyStack`) serves the sections, the façades and the roof plan.
import { CHIMNEY_DEFAULTS, chimneyRect, chimneysOf, reaches, type Chimney } from '../core/chimneys.ts';
import { frameKey, toSite, type SiteFrame } from '../core/frame.ts';
import { stackOf } from '../core/outbuild.ts';
import type { Floor, House, P2, Rect } from '../core/spec.ts';
import { cutMesh, cutVolumes, rectOutline, type CutVolume } from './block-solid.ts';
import type { Materials } from './materials.ts';
import { Mesh, type V2 } from './mesh.ts';
import { clipConvex, zAt } from './roof-faces.ts';
import { roofFaces, roofHeights } from './roof.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import { outerBox, roofFloor } from './site.ts';
import { riseAt } from './terrain-drape.ts';

/** The cap on top: how high it is, and how far it stands out. */
export const CAP = { h: 0.08, out: 0.05 };
const ROOF_T = 0.12;                   // a slope's covering, square to it (roof.ts)

/** A chimney as a solid. Heights are the site's. */
export interface ChimneyStack {
  chimney: Chimney;
  rect: Rect;                          // in its floor's own coordinates
  frame?: SiteFrame;                   // a turned building's
  z0: number;                          // its foot: the first floor, or the ground for one outside the walls
  z1: number;                          // under the cap
  capped: boolean;
  outside: boolean;                    // it stands outside the walls of a floor it passes
  roof: number | null;                 // the lowest the roof's surface is over it; null: no roof there
  cuts: CutVolume[];                   // its openings, on every floor
}

/** Where the roofs lie over a rectangle of the floor's coordinates: the lowest and the highest of their top surfaces. */
function surfaceOver(house: House, floor: Floor, rect: Rect): { low: number; high: number } | null {
  const place = frameKey(floor), zs: number[] = [];
  for (const f of roofFaces(house)) {
    if (frameKey(f) !== place) continue;
    const over = clipConvex(f.poly, rectOutline(rect) as V2[]);
    const dz = f.dz ?? ROOF_T * Math.hypot(1, f.plane.a, f.plane.b);
    if (over.length >= 3) zs.push(...over.map((p) => zAt(f.plane, p[0], p[1]) + dz));
  }
  return zs.length ? { low: Math.min(...zs), high: Math.max(...zs) } : null;
}

/** The highest ridge of the pitched roofs the chimney stands in or beside; null without one. */
function ridgeBy(house: House, floor: Floor, at: P2): number | null {
  const stack = new Set(stackOf(house.floors, floor).map((f) => f.id));
  const roofs = (house.site.roofs ?? []).filter((r) => {
    if (r.type === 'shed' || r.type === 'flat') return false;            // no ridge: measured from the surface alone
    const on = roofFloor(r, house), q = on && (r.rect ?? outerBox(on));
    if (!on || !q || !stack.has(on.id)) return false;
    const by = Math.max(1, Number(r.overhang ?? 0.4));
    return at[0] >= q[0] - by && at[0] <= q[2] + by && at[1] >= q[1] - by && at[1] <= q[3] + by;
  });
  const zs = roofHeights(house, roofs).flatMap((h) => (h ? [h.ridge] : []));
  return zs.length ? Math.max(...zs) : null;
}

export function chimneyStack(house: House, c: Chimney): ChimneyStack {
  const floors = c.floors.flatMap((id) => house.floors.filter((f) => f.id === id)), first = floors[0]!, last = floors.at(-1)!;
  const rect = chimneyRect(c), ceiling = last.z + last.height;
  const outside = floors.some((f) => { const o = f.walls.some((w) => w.outer) && outerBox(f); return !!o && !(rect[0] >= o[0] - 1e-6 && rect[1] >= o[1] - 1e-6 && rect[2] <= o[2] + 1e-6 && rect[3] <= o[3] + 1e-6); });
  let z1 = ceiling, roof: number | null = null;
  if (c.through) {
    const over = surfaceOver(house, first, rect), ridge = ridgeBy(house, first, c.at);
    roof = over?.low ?? null;
    const surface = Math.max(over?.high ?? (ridge === null ? ceiling : -Infinity), -Infinity);
    z1 = c.above !== null ? (over?.high ?? ceiling) + c.above : Math.max(surface, ridge === null ? -Infinity : ridge - 0.3) + CHIMNEY_DEFAULTS.above;
  }
  let z0 = first.z;
  const lowest = !stackOf(house.floors, first).some((f) => f.z < first.z - 0.0015 && reaches(f, c.at));
  if (outside && lowest) {
    // down to the ground at its lowest corner, and a little into it
    const rise = Math.min(...rectOutline(rect).map((p) => { const [x, y] = toSite(first.frame, p); return riseAt(house.site, x, y) ?? 0; }));
    z0 = Math.min(z0, house.site.grade + rise - 0.05);
  }
  const cuts = floors.flatMap((f) => {
    const v = cutVolumes(rectOutline(rect), 1e3, c.openings.filter((o) => o.floor === f.id));   // checked by normalize
    return Array.isArray(v) ? v.map((x) => ({ foot: x.foot, z0: f.z + Math.max(0, x.z0), z1: f.z + x.z1 })) : [];
  });
  return { chimney: c, rect, ...(first.frame ? { frame: first.frame } : {}), z0, z1, capped: c.through || outside, outside, roof, cuts };
}

/** Every chimney through the floors as a solid. */
export const chimneyStacks = (house: House): ChimneyStack[] => chimneysOf(house).filter((c) => c.floors.every((id) => house.floors.some((f) => f.id === id))).map((c) => chimneyStack(house, c));

/** The name of its object: starts with Chimney, which is what the smoke, the IFC file and the price list look for. */
const nameOf = (c: Chimney): string => (!c.name ? 'Chimney' : /^chimney/i.test(c.name) ? c.name[0]!.toUpperCase() + c.name.slice(1) : `Chimney ${c.name}`);

/** What the outside view shows of the chimneys, put in the base floor's exterior, or for a building with a place of its
 *  own in the exterior of the floor the chimney starts on, which turns with it. */
export function addChimneyNodes(house: House, built: FloorBuild[], base: FloorBuild, mats: Materials): void {
  for (const s of chimneyStacks(house)) {
    if (!s.capped) continue;                                            // it ends under a floor
    const c = s.chimney, last = house.floors.find((f) => f.id === c.floors.at(-1))!;
    const from = s.outside ? s.z0 : Math.min(last.z + last.height, s.roof ?? Infinity) - 0.3;
    const mesh = new Mesh(), z = last.z, [x0, y0, x1, y1] = s.rect;
    cutMesh(mesh, rectOutline(s.rect), s.outside ? s.cuts.map((v) => ({ ...v, z0: v.z0 - z, z1: v.z1 - z })) : [], from - z, s.z1 - z, mats.get(c.material));
    mesh.box(x0 - CAP.out, y0 - CAP.out, x1 + CAP.out, y1 + CAP.out, s.z1 - z, s.z1 - z + CAP.h, mats.get('plinth'));
    const node: SceneNode = { name: nameOf(c), mesh, loc: [0, 0, z], extras: { role: 'roof', upper: 1, src: c.src } };
    (s.frame ? built.find((f) => f.key === c.floors[0]) ?? base : base).exterior.push(node);
  }
}
