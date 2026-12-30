// What solar panels should make under a clear sky, and what shades them (#962): for each group on the roofs, which part
// of it is in direct sun at a moment, over a day and over a year, and the watts and kWh that gives. Pure.
//
//   solarSetup(house, place)       the groups, points on every panel and all that can stand in the sun's way; made once
//   solarMoment / solarDay / solarYear     from that
//   solarNow(setup, states, t)     what they make against what a clear sky would give
//
// MODELLED, not measured:
//  - Clear sky: the simplified Solis model, P. Ineichen, "A broadband simplified version of the Solis clear sky model",
//    Solar Energy 82 (2008) 758-762, as pvlib-python has it (pvlib.clearsky.simplified_solis) with its usual air: aerosol
//    optical depth 0.1 and 1 cm of water, at sea level. The author gives it an error of 15 to 20 W/m².
//  - On the tilted panel: the direct beam by its angle, the sky's light the same from all over the sky and 0.2 of what
//    falls on the ground back from it (Liu and Jordan 1963).
//  - Panels: the group's rated power (`peak_w` a panel, else 200 W a square metre: 20 %) at 1000 W/m², less 14 % for the
//    inverter, cables and the rest (the loss PVGIS starts from).
//  - Shade takes the direct beam only, point by point: 3 x 3 points on each panel.
// Left out, and said wherever the numbers are shown: clouds, dirt, snow, heat, and what one shaded panel does to the
// others in its string. How near this comes to published figures: docs/agent-guide.md, "Solar panels".
//
// In the way of the sun: what the sun study has (walls, roofs, parapets, the building round the home), the neighbours and
// the ground as the sun table has them, and here chimneys, dormers, and trees and bushes by height and crown. A tree is
// solid, also in winter. Hedges, fences, balconies and other garden things are not counted.
import type { ContextBuilding } from './geo.ts';
import { dirToOwn, dirToSite, frameKey, toOwn, toSite, type SiteFrame } from './frame.ts';
import { solarSum } from './solar-panels.ts';
import { sunPosition, sunVector, zonedMinutes, zonedTime } from './solar.ts';
import type { Floor, House, Item, P2, Side, SolarPanels, Wall } from './spec.ts';
import { compass, inPoly, prismHits, shadowTest, terrainHits, wallHits, type Place } from './sun-study.ts';
import { treeHeight, treeKind } from './tree-kind.ts';
import { wallHeight } from './wall-top.ts';
import { chimneyStacks } from '../geom/chimney.ts';
import type { DormerFrame } from '../geom/dormer.ts';
import { Materials } from '../geom/materials.ts';
import { plantingItems } from '../geom/planting.ts';
import { topAt, zAt, type Face } from '../geom/roof-faces.ts';
import { buildRoofs, roofFaces } from '../geom/roof.ts';
import type { FloorBuild, SceneNode } from '../geom/scene.ts';
import { ceilingOf, roofFloor } from '../geom/site.ts';
import { solarFaces, type SolarSite } from '../geom/solar.ts';
import { standing } from '../geom/outdoor-level.ts';
import { riseAt } from '../geom/terrain-drape.ts';
import { terrainOf } from '../geom/terrain-mesh.ts';

type V3 = [number, number, number];
const RAD = Math.PI / 180;

// ---- the clear sky --------------------------------------------------------------------------------

export const SKY_MODEL = 'simplified Solis (Ineichen 2008)';
/** Rated watts a square metre of panel when a panel's `peak_w` is not given: 20 % of 1000 W/m². */
export const EFFICIENCY = 0.2;
/** What is left after the inverter, cables and the like. */
export const PERFORMANCE = 0.86;
export const GROUND_ALBEDO = 0.2;
/** The sun's strength outside the air, on the average over the year (W/m²). */
const SOLAR_CONSTANT = 1361;
const AEROSOL = 0.1, WATER = 1;

/** W/m² under a clear sky: `dni` straight at the sun, `dhi` from the rest of the sky on level ground, `ghi` all of it on
 *  level ground. `elevation` in degrees; `extra`: outside the air. */
export function clearSky(elevation: number, extra = SOLAR_CONSTANT): { dni: number; dhi: number; ghi: number } {
  const s = Math.sin(elevation * RAD), a = AEROSOL, w = WATER, l = Math.log(w);
  if (s <= 1e-6) return { dni: 0, dhi: 0, ghi: 0 };
  const i0 = extra * (0.12 * w ** 0.56 * a * a + 0.97 * w ** 0.032 * a + 1.08 * w ** 0.0051);
  const tb = (1.82 + 0.056 * l + 0.0071 * l * l) * a + 0.33 + 0.045 * l + 0.0096 * l * l;
  const b = (0.00925 * a * a + 0.0148 * a - 0.0172) * l - 0.7565 * a * a + 0.5057 * a + 0.4557;
  const tg = (1.24 + 0.047 * l + 0.0061 * l * l) * a + 0.27 + 0.043 * l + 0.009 * l * l;
  const g = -0.0147 * l - 0.3079 * a * a + 0.2846 * a + 0.3798;
  const td = (-0.21 * w + 11.6) * a ** 4 + (0.27 * w - 20.7) * a ** 3 + (-0.134 * w + 15.5) * a * a + (0.0554 * w - 5.71) * a + 0.0057 * w + 2.94;
  const d = -0.337 * a * a + 0.63 * a + 0.116;
  return { dni: i0 * Math.exp(-tb / s ** b), ghi: i0 * Math.exp(-tg / s ** g) * s, dhi: i0 * Math.exp(-td / s ** d) };
}

/** The sun's strength outside the air at an instant: nearest in early January. */
function extraAt(t: number): number {
  const year = new Date(t).getUTCFullYear(), day = (t - Date.UTC(year, 0, 1)) / 86400000 + 1;
  return SOLAR_CONSTANT * (1 + 0.033 * Math.cos((2 * Math.PI * day) / 365));
}

// ---- what stands in the way -----------------------------------------------------------------------

/** house: its walls and roofs, and a building it is in. */
export type Shader = 'house' | 'dormer' | 'chimney' | 'neighbour' | 'tree' | 'ground';
interface Blocker { what: Shader; hit: (o: V3, d: V3) => boolean; /** a ball round it; none: it is always asked */ at?: V3; r?: number }

/** The ray against what lies on the inner side of every plane (n · p <= k). */
function convexHits(o: V3, d: V3, planes: [V3, number][]): boolean {
  let t0 = 0.01, t1 = Infinity;
  for (const [n, k] of planes) {
    const den = n[0] * d[0] + n[1] * d[1] + n[2] * d[2], over = k - (n[0] * o[0] + n[1] * o[1] + n[2] * o[2]);
    if (Math.abs(den) < 1e-12) { if (over < 0) return false; continue; }
    if (den > 0) t1 = Math.min(t1, over / den); else t0 = Math.max(t0, over / den);
    if (t0 > t1) return false;
  }
  return true;
}

/** A dormer in its roof's own coordinates, `z` that floor's level: front, cheeks and roof, down to the slope. */
function dormerPlanes(f: DormerFrame & { gable: boolean }, z: number): [V3, number][] {
  const mid = (f.uL + f.uR) / 2, half = (f.uR - f.uL) / 2, thick = 0.12 * Math.hypot(1, f.sd);
  /** u·a + d·b + z·c <= k, as a plane of the plan */
  const plane = (a: number, b: number, c: number, k: number): [V3, number] =>
    [f.axis === 'x' ? [a, b * f.inn, c] : [b * f.inn, a, c], k + b * f.inn * f.edge + c * z];
  const front = f.vf - f.fo;
  return [plane(1, 0, 0, f.uR), plane(-1, 0, 0, -f.uL), plane(0, -1, 0, -front), plane(0, 0, -1, -f.zb),
    ...(f.gable ? [plane(f.sd, 0, 1, f.zf + (half + mid) * f.sd + thick), plane(-f.sd, 0, 1, f.zf + (half - mid) * f.sd + thick)] : [plane(0, -f.sd, 1, f.zf - f.vf * f.sd + thick)]),
    f.bend === null ? plane(0, f.slope, -1, f.vf * f.slope - f.zb) : plane(0, 1, 0, f.end(mid))];
}

/** The upright ends under a roof's slopes (its gables), which the slopes themselves leave open to a low sun along the
 *  ridge: over each side of its rectangle, from the eaves up to the slope. `z`: its floor's level. */
function gableHits(o: V3, d: V3, { rect, faces }: SolarSite, eave: number, z: number): boolean {
  for (let i = 0; i < 4; i++) {
    const k = i % 2, line = rect[i]!;
    if (Math.abs(d[k]!) < 1e-9) continue;
    const t = (line - o[k]!) / d[k]!, p: P2 = [o[0] + d[0] * t, o[1] + d[1] * t], h = o[2] + d[2] * t - z;
    if (t <= 0.01 || h < eave || p[1 - k]! < rect[1 - k]! || p[1 - k]! > rect[3 - k]!) continue;
    p[k] = line + (i < 2 ? 0.02 : -0.02);
    if (faces.some((f) => inPoly(p[0], p[1], f.poly) && zAt(f.top, p[0], p[1]) >= h)) return true;
  }
  return false;
}

/** A crown: an egg from `z0` to `z1` with radius `r`, or a cone (a spruce). */
function crownHits(o: V3, d: V3, [x, y]: P2, r: number, z0: number, z1: number, cone: boolean): boolean {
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
function crownOf(it: Item): { r: number; z0: number; z1: number; cone: boolean } | null {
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

/** How high each wall goes for something on the roof: where a slope comes down below the ceiling, the wall ends there. */
function wallTops(house: House): (w: Wall, f: Floor) => number {
  const byFrame = new Map<string, Face[]>();
  for (const r of roofFaces(house)) { const k = frameKey(r); byFrame.set(k, [...(byFrame.get(k) ?? []), r]); }
  return (w, f) => {
    const full = f.z + wallHeight(w, f), faces = byFrame.get(frameKey(f)) ?? [], [x0, y0, x1, y1] = w.rect, a = (w.angle ?? 0) * RAD;
    const along = (s: number): P2 => (w.angle != null && w.origin && w.length != null ? [w.origin[0] + Math.cos(a) * w.length * s, w.origin[1] + Math.sin(a) * w.length * s]
      : w.horiz ? [x0 + (x1 - x0) * s, (y0 + y1) / 2] : [(x0 + x1) / 2, y0 + (y1 - y0) * s]);
    return Math.min(full, ...[0.02, 0.5, 0.98].map((s) => {
      const [x, y] = along(s), over = faces.filter((r) => inPoly(x, y, r.poly)).map((r) => topAt(r, x, y)).filter((z) => z > f.z + 0.2);
      return over.length ? Math.max(...over) - 0.12 : full;
    }));
  };
}

const ball = (points: V3[]): { at: V3; r: number } => {
  const lo = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i]!))), hi = [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i]!)));
  return { at: [0, 1, 2].map((i) => (lo[i]! + hi[i]!) / 2) as V3, r: Math.hypot(...[0, 1, 2].map((i) => hi[i]! - lo[i]!)) / 2 };
};

/** Something given in a building's own coordinates, on the site. */
function turned(frame: SiteFrame | undefined, what: Shader, points: V3[], hit: (o: V3, d: V3) => boolean): Blocker {
  const b = ball(points.map((p): V3 => [...toSite(frame, [p[0], p[1]]), p[2]]));
  return { what, ...b, hit: frame ? (o, d) => hit([...toOwn(frame, [o[0], o[1]]), o[2]], [...dirToOwn(frame, [d[0], d[1]]), d[2]]) : hit };
}
const corners = ([x0, y0, x1, y1]: readonly number[], z0: number, z1: number): V3[] => [[x0!, y0!, z0], [x1!, y1!, z1]].flatMap(([x, y, z]) => [[x, y, z], [x === x0 ? x1! : x0!, y, z]] as V3[]);
const boxed = (frame: SiteFrame | undefined, what: Shader, rect: readonly number[], z0: number, z1: number): Blocker =>
  turned(frame, what, corners(rect, z0, z1), (o, d) => wallHits(o, d, { rect } as unknown as Wall, z0, z1));

function meshBox(n: SceneNode): { rect: [number, number, number, number]; z0: number; z1: number } | null {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const g of n.mesh?.groups.values() ?? []) for (let i = 0; i < g.pos.length; i++) { const k = i % 3, v = g.pos[i]! + (n.loc?.[k] ?? 0); lo[k] = Math.min(lo[k]!, v); hi[k] = Math.max(hi[k]!, v); }
  return lo[0] === Infinity ? null : { rect: [lo[0]!, lo[1]!, hi[0]!, hi[1]!], z0: lo[2]!, z1: hi[2]! };
}

// ---- the panels -----------------------------------------------------------------------------------

/** One panel of a group: its row from the eaves up and its place from the left, as seen from outside, facing the slope. */
export interface SolarPanelAt { row: number; column: number; /** its corners on the site, z absolute */ corners: V3[]; points: V3[] }
export interface SolarGroup {
  /** Its place in the file, "roof.roofs[0].solar[1]", as energy-model.ts names a group. */
  id: string;
  roof: string;
  /** More than one on that roof: which. */
  nth: number | null;
  side: Side;
  facing: string;
  bearing: number;
  tilt: number;
  count: number;
  /** Rated power of the group, watts, and whether it is worked out from the panels' area. */
  peak: number;
  assumed: boolean;
  entity: string | null;
  normal: V3;
  panels: SolarPanelAt[];
  at: V3; r: number; low: number;
}
export interface SolarSetup { place: Place; groups: SolarGroup[]; blockers: Blocker[]; /** Kinds of things there are to shade them. */ counted: Shader[] }

/** The groups of panels and what can shade them. `neighbours`: the footprints of site.context, read by the caller. */
export function solarSetup(house: House, place: Place, neighbours: readonly ContextBuilding[] = []): SolarSetup {
  const roofs = house.site.roofs ?? [], blockers: Blocker[] = [], groups: SolarGroup[] = [];
  if (!roofs.some((r) => r.solar?.length)) return { place, groups, blockers, counted: [] };
  const sites = new Map<string, SolarSite>(), nodes: { n: SceneNode; frame?: SiteFrame }[] = [];
  const builds = house.floors.map((f) => ({ key: f.id, knee: ceilingOf(f, house)?.knee ?? null, exterior: [] as SceneNode[] }) as unknown as FloorBuild);
  try { nodes.push(...buildRoofs(house, builds, new Materials(house.materials, true), sites).nodes.map((n) => ({ n }))); } catch { /* a roof that cannot be built: the build says why */ }
  builds.forEach((b, i) => nodes.push(...b.exterior.map((n) => ({ n, frame: house.floors[i]!.frame }))));

  for (const roof of roofs) {
    const site = sites.get(roof.src), floor = roofFloor(roof, house);
    if (!site || !floor) continue;
    const tops = site.faces.flatMap((f) => f.poly.map(([x, y]) => zAt(f.top, x, y))), eave = Math.min(...([[0, 1], [2, 1], [2, 3], [0, 3]] as const).map(([i, j]) => {
      const x = site.rect[i] + (i ? -0.02 : 0.02), y = site.rect[j] + (j > 1 ? -0.02 : 0.02), f = site.faces.find((q) => inPoly(x, y, q.poly));
      return f ? zAt(f.top, x, y) : Infinity;
    }));
    if (Number.isFinite(eave)) blockers.push(turned(floor.frame, 'house', corners(site.rect, floor.z + eave, floor.z + Math.max(...tops)), (o, d) => gableHits(o, d, site, eave, floor.z)));
    for (const x of site.things) if (x.dormer) {
      const f = x.dormer, planes = dormerPlanes(f, floor.z);
      const top = floor.z + Math.max(f.zf, f.zr) + 0.2, deep = [f.edge + f.inn * (f.vf - f.fo), f.edge + f.inn * f.end((f.uL + f.uR) / 2)].sort((a, b) => a - b);
      const rect = f.axis === 'x' ? [f.uL, deep[0]!, f.uR, deep[1]!] : [deep[0]!, f.uL, deep[1]!, f.uR];
      blockers.push(turned(floor.frame, 'dormer', corners(rect, floor.z + f.zb, top), (o, d) => convexHits(o, d, planes)));
    }
    (roof.solar ?? []).forEach((p: SolarPanels, k) => {
      const got = solarFaces(site, p);
      if (!got) return;
      const up = (q: V3): V3 => [...toSite(floor.frame, [q[0], q[1]]), q[2] + floor.z];
      const panels = got.panels.map((x) => ({ ...x, corners: x.corners.map(up), points: x.points.map(up) }));
      const normal: V3 = [...dirToSite(floor.frame, [got.n[0], got.n[1]]), got.n[2]], { count, area } = solarSum([p]);
      const bearing = (((Math.atan2(normal[0], normal[1]) / RAD + place.north) % 360) + 360) % 360, all = panels.flatMap((x) => x.points);
      groups.push({ id: p.src, roof: roof.name, nth: roof.solar!.length > 1 ? k + 1 : null, side: p.side, facing: compass(bearing), bearing: Math.round(bearing), tilt: Math.round(Math.acos(normal[2]) / RAD),
        count, peak: p.peak_w ? p.peak_w * count : area * EFFICIENCY * 1000, assumed: !p.peak_w, entity: p.entity ?? null, normal, panels, ...ball(all), low: Math.min(...all.map((q) => q[2])) });
    });
  }
  if (!groups.length) return { place, groups, blockers: [], counted: [] };

  for (const { n, frame } of nodes) {
    const roof = roofs.find((r) => r.src === n.extras?.src && r.chimney), box = roof && (n.name === 'Chimney' || n.name === `${roof.name} chimney`) ? meshBox(n) : null;
    if (box) blockers.push(boxed(frame, 'chimney', box.rect, box.z0, box.z1));
  }
  for (const c of chimneyStacks(house)) blockers.push(boxed(c.frame, 'chimney', c.rect, c.z0, c.z1 + (c.capped ? 0.08 : 0)));
  const ground = house.site.grade;
  for (const b of neighbours) if (b.p.length > 2) blockers.push({ what: 'neighbour', ...ball(b.p.flatMap(([x, y]): V3[] => [[x, y, ground], [x, y, ground + b.h]])), hit: (o, d) => prismHits(o, d, b, ground) });
  for (const raw of [...house.site.outdoor, ...plantingItems(house)]) {
    const it = standing(house, raw), crown = it.at && crownOf(it);
    if (!crown) continue;
    const at: P2 = [Number(it.at![0]), Number(it.at![1])], z = ground + (riseAt(house.site, at[0], at[1]) ?? 0) + Number(it.z ?? 0), { r, cone } = crown, z0 = z + crown.z0, z1 = z + crown.z1;
    blockers.push({ what: 'tree', ...ball([[at[0] - r, at[1] - r, z0], [at[0] + r, at[1] + r, z1]]), hit: (o, d) => crownHits(o, d, at, r, z0, z1, cone) });
  }
  // the sun is over the horizon, so what ends below every panel is in nobody's way
  const low = Math.min(...groups.map((g) => g.low)), seen = blockers.filter((b) => b.at![2] + b.r! > low);
  const own = shadowTest(house, wallTops(house)), grid = terrainOf(house.site);
  seen.unshift({ what: 'house', hit: own });
  if (grid && grid.h.some((z) => z > low)) seen.push({ what: 'ground', hit: (o, d) => terrainHits(o, d, grid) });
  return { place, groups, blockers: seen, counted: [...new Set(seen.map((b) => b.what))] };
}

// ---- a moment, a day, a year ----------------------------------------------------------------------

export interface SolarMoment {
  t: number;
  elevation: number;
  /** The part of the group in direct sun, 0 to 1; null: the sun is down or behind the slope. */
  lit: number | null;
  /** Watts under a clear sky as they stand, and with nothing in the way. */
  w: number; free: number;
  /** How much of each panel is in shade, in the group's order (all 0 when lit is null). */
  shade: number[];
  /** Points in shade by what shades them. */
  by: Partial<Record<Shader, number>>;
}

export function solarMoment(s: SolarSetup, g: SolarGroup, t: number): SolarMoment {
  const { place } = s, sun = sunPosition(new Date(t), place.latitude, place.longitude), shade = g.panels.map(() => 0), by: SolarMoment['by'] = {};
  if (sun.elevation <= 0) return { t, elevation: sun.elevation, lit: null, w: 0, free: 0, shade, by };
  const v = sunVector(sun, place.north), sky = clearSky(sun.elevation, extraAt(t)), n = g.normal, face = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  const beam = sky.dni * Math.max(0, face), rest = (sky.dhi * (1 + n[2])) / 2 + (GROUND_ALBEDO * sky.ghi * (1 - n[2])) / 2;
  const watts = (irradiance: number) => (g.peak * irradiance * PERFORMANCE) / 1000;
  if (face <= 0) return { t, elevation: sun.elevation, lit: null, w: watts(rest), free: watts(rest), shade, by };
  // only what the group's sun rays can pass near
  const near = s.blockers.filter((b) => {
    if (!b.at) return true;
    const d = [b.at[0] - g.at[0], b.at[1] - g.at[1], b.at[2] - g.at[2]], on = d[0]! * v[0] + d[1]! * v[1] + d[2]! * v[2], reach = b.r! + g.r;
    return on > -reach && Math.hypot(...d) ** 2 - on * on <= reach * reach;
  });
  let dark = 0, all = 0;
  g.panels.forEach((p, i) => {
    let own = 0;
    for (const o of p.points) { const hit = near.find((b) => b.hit(o, v)); if (hit) { own++; by[hit.what] = (by[hit.what] ?? 0) + 1; } }
    shade[i] = own / p.points.length;
    dark += own; all += p.points.length;
  });
  const lit = 1 - dark / all;
  return { t, elevation: sun.elevation, lit, w: watts(beam * lit + rest), free: watts(beam + rest), shade, by };
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${pad(Math.floor(Math.round(min) / 60) % 24)}:${pad(Math.round(min) % 60)}`;
/** What shades most, first. */
const order = (by: Partial<Record<Shader, number>>): Shader[] => (Object.entries(by) as [Shader, number][]).sort((a, b) => b[1] - a[1]).map(([k]) => k);

/** From one clock hour to the next: means. `lit` null: no direct sun on the slope in that hour. */
export interface SolarHour { hour: string; lit: number | null; w: number; free: number }
export interface SolarDay {
  date: string;
  /** Hours the sun is up. */
  hours: SolarHour[];
  /** When something shades them (a twentieth of them or more), and what. */
  shaded: { from: string; to: string; by: Shader[] }[];
  kwh: number; free: number;
}
const LEAST = 0.05;

/** A day by the clock of the place (as studyDay: 23 or 25 hours when the clocks change), every `step` minutes. */
export function solarDay(s: SolarSetup, g: SolarGroup, date: string, step = 10): SolarDay {
  const { tz } = s.place, start = zonedTime(date, 0, tz), end = zonedTime(date, 1440, tz), hours: SolarHour[] = [], runs: { a: number; b: number; by: SolarMoment['by'] }[] = [];
  const clock = (t: number) => hhmm(zonedMinutes(t, tz));
  let kwh = 0, free = 0;
  for (let h = start; h < end; h += 3600000) {
    let n = 0, w = 0, f = 0, lit = 0, front = 0, up = false;
    for (let t = h; t < Math.min(end, h + 3600000); t += step * 60000) {
      const m = solarMoment(s, g, t + step * 30000);
      n++; w += m.w; f += m.free; up ||= m.elevation > 0;
      if (m.lit === null) continue;
      front++; lit += m.lit;
      if (m.lit > 1 - LEAST) continue;
      let run = runs.at(-1);
      if (!run || run.b !== t) runs.push(run = { a: t, b: t, by: {} });
      run.b = t + step * 60000;
      for (const [k, v] of Object.entries(m.by) as [Shader, number][]) run.by[k] = (run.by[k] ?? 0) + v;
    }
    kwh += (w * step) / 60000; free += (f * step) / 60000;
    if (up) hours.push({ hour: clock(h), lit: front ? lit / front : null, w: w / n, free: f / n });
  }
  return { date, hours, shaded: runs.map((r) => ({ from: clock(r.a), to: clock(r.b), by: order(r.by) })), kwh, free };
}

/** Klein's average days (S. A. Klein, Solar Energy 19 (1977) 325-329): the day whose sun is the month's mean. */
const MEAN_DAY = [17, 16, 16, 15, 15, 11, 17, 16, 15, 15, 14, 10];
export interface SolarMonth {
  month: number; date: string;
  /** Were every day of it clear. */
  kwh: number; free: number;
  /** By the clock's hours 0 to 23: the part in direct sun; null: none on the slope. */
  lit: (number | null)[];
}
export interface SolarYear {
  year: number; months: SolarMonth[]; kwh: number; free: number;
  /** What each thing that shades takes in a year, kWh, most first. */
  by: { what: Shader; kwh: number }[];
  /** The part of its year each panel loses to shade, most first. */
  panels: { row: number; column: number; lost: number }[];
}

/** A year under a clear sky: one day for each month, every `step` minutes, times the days of the month. */
export function solarYear(s: SolarSetup, g: SolarGroup, year: number, step = 30): SolarYear {
  const { tz } = s.place, taken = g.panels.map(() => 0), by: Partial<Record<Shader, number>> = {}, months: SolarMonth[] = [];
  MEAN_DAY.forEach((day, i) => {
    const date = `${year}-${pad(i + 1)}-${pad(day)}`, days = new Date(Date.UTC(year, i + 1, 0)).getUTCDate(), sum = Array.from({ length: 24 }, () => [0, 0]), share = (days * step) / 60000;
    let kwh = 0, free = 0;
    for (let t = zonedTime(date, 0, tz), end = zonedTime(date, 1440, tz); t < end; t += step * 60000) {
      const m = solarMoment(s, g, t + step * 30000);
      kwh += m.w * share; free += m.free * share;
      if (m.lit === null) continue;
      const hour = sum[Math.floor(zonedMinutes(t, tz) / 60)]!, points = Object.values(m.by).reduce((a, b) => a + b, 0), lost = (m.free - m.w) * share;
      hour[0]! += m.lit; hour[1]!++;
      if (!points) continue;
      for (const [k, v] of Object.entries(m.by) as [Shader, number][]) by[k] = (by[k] ?? 0) + (lost * v) / points;
      const all = m.shade.reduce((a, b) => a + b, 0);
      m.shade.forEach((x, k) => { taken[k]! += (lost * x) / all; });
    }
    months.push({ month: i + 1, date, kwh, free, lit: sum.map(([lit, n]) => (n ? lit! / n : null)) });
  });
  const kwh = months.reduce((n, m) => n + m.kwh, 0), free = months.reduce((n, m) => n + m.free, 0), each = free / g.panels.length || 1;
  return { year, months, kwh, free, by: order(by).map((what) => ({ what, kwh: by[what]! })),
    panels: g.panels.map((p, i) => ({ row: p.row, column: p.column, lost: taken[i]! / each })).sort((a, b) => b.lost - a.lost) };
}

// ---- against what they make -----------------------------------------------------------------------

/** What one sensor says its panels make, and what a clear sky would give them (watts). `w` null: not known, never 0. */
export interface SolarNow { entity: string; ids: string[]; w: number | null; expected: number }
const WATTS: Record<string, number> = { mW: 1e-3, W: 1, kW: 1e3, MW: 1e6 };

/** Each `entity` the groups name, once, however many of them share it. The Energy settings of Home Assistant (#959):
 *  hand `w` from energyNow().solar here, by `roof` (= a group's id), instead of reading the entity. Home Assistant's own
 *  forecast (energy/solar_forecast) belongs beside `expected`; it is not read yet. */
export function solarNow(s: SolarSetup, states: Readonly<Record<string, { state: string; attributes?: Record<string, unknown> } | undefined>>, t: number): SolarNow[] {
  const out = new Map<string, SolarNow>();
  for (const g of s.groups) {
    if (!g.entity) continue;
    const now = out.get(g.entity) ?? { entity: g.entity, ids: [], w: null, expected: 0 };
    now.ids.push(g.id);
    now.expected += solarMoment(s, g, t).w;
    out.set(g.entity, now);
  }
  for (const now of out.values()) {
    const e = Object.hasOwn(states, now.entity) ? states[now.entity] : undefined, unit = String(e?.attributes?.unit_of_measurement ?? ''), n = e?.state.trim() ? Number(e.state) : NaN;
    if (Number.isFinite(n) && Object.hasOwn(WATTS, unit)) now.w = n * WATTS[unit]!;
  }
  return [...out.values()];
}

/** No more digits than the model deserves: two that count. */
export const about = (v: number): number => (v ? Number(v.toPrecision(2)) : 0);
/** Watts or kilowatts, as people say them. */
export const wattText = (w: number): string => { const v = about(w); return v >= 1000 ? `${(v / 1000).toFixed(v < 10000 ? 1 : 0)} kW` : `${v >= 10 ? v : Math.round(v)} W`; };
/** A share as a whole twentieth of a hundred, in per cent; what is neither none nor all never reads as if it were. */
export const shareText = (x: number): string => `${x <= 0 ? 0 : x >= 1 ? 100 : Math.max(5, Math.min(95, Math.round(x * 20) * 5))} %`;

// ---- the study ------------------------------------------------------------------------------------

export interface SolarStudyGroup extends Omit<SolarGroup, 'panels' | 'normal' | 'at' | 'r' | 'low'> { days: SolarDay[]; year: SolarYear }
export interface SolarStudy { groups: SolarStudyGroup[]; counted: Shader[] }

/** Every group on `dates`, and over the year of the first of them: what the command line prints and the Solar study shows. */
export function solarStudy(house: House, place: Place, dates: readonly string[], neighbours: readonly ContextBuilding[] = []): SolarStudy {
  const s = solarSetup(house, place, neighbours);
  return { counted: s.counted, groups: s.groups.map((g) => {
    const { panels: _p, normal: _n, at: _a, r: _r, low: _l, ...own } = g;
    return { ...own, days: dates.map((d) => solarDay(s, g, d)), year: solarYear(s, g, Number(dates[0]!.slice(0, 4))) };
  }) };
}
