// A floor's build-up (#37): the layers it is built of (screed, insulation, joists, slab ...), listed
// top-down. Per floor (`buildup`), per room (over the floor's) and per zone (`buildup_zones`, a
// renovated part, over both). This file reads them from the house file and checks them against the
// slab the house already has: the gap between a floor's level and the ceiling of the floor under it.
// A mismatch is a warning; levels are never changed to fit.

import type { BuildupLayer, BuildupZone, Floor, House, P2, Rect } from './spec.ts';
import { stackOf } from './outbuild.ts';
import { parseLength } from './units.ts';

type Fail = (m: string) => never;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const LAYER_KEYS = ['name', 'thickness', 'material', 'lambda'];
const ZONE_KEYS = ['name', 'rect', 'points', 'buildup'];
/** How far a build-up's total may be off the slab it should fill before it is reported. */
export const BUILDUP_TOLERANCE = 0.005;

function thickness(v: unknown, where: string, fail: Fail): number {
  let t: number | null = null;
  if (typeof v === 'number' && Number.isFinite(v)) t = v;
  else if (typeof v === 'string') { const r = parseLength(v); if (r.ok) t = r.metres; }
  if (t === null) fail(`${where}: thickness is a length (0.05, "5 cm" or "50 mm"), got ${JSON.stringify(v)}`);
  if (!(t! > 0) || t! > 2) fail(`${where}: thickness must be more than 0 and at most 2 m`);
  return t!;
}

/** A build-up from the house file: a list of {name, thickness, material}, top-down. */
export function buildupOf(v: unknown, where: string, fail: Fail): BuildupLayer[] {
  if (!Array.isArray(v) || !v.length) fail(`${where}: a build-up is a list of layers {name, thickness, material}, top-down`);
  if ((v as unknown[]).length > 30) fail(`${where}: at most 30 layers`);
  return (v as unknown[]).map((l, i) => {
    const at = `${where}[${i}]`;
    if (!isObj(l)) fail(`${at}: a layer is {name, thickness, material}`);
    const x = l as Record<string, unknown>;
    for (const k of Object.keys(x)) if (!LAYER_KEYS.includes(k)) fail(`${at}: a layer has no key '${k}' (${LAYER_KEYS.join(', ')})`);
    if (typeof x.name !== 'string' || !x.name.trim()) fail(`${at}: a layer needs a name (Screed, Insulation ...)`);
    const material = x.material === undefined || x.material === null ? 'concrete' : x.material;
    if (typeof material !== 'string' || !material.trim()) fail(`${at}: material is a material id or #rrggbb`);
    const out: BuildupLayer = { name: (x.name as string).trim(), thickness: thickness(x.thickness, at, fail), material: (material as string).trim() };
    // its thermal conductivity, W/(m·K), for the heat-loss estimate (#591); default: by its material (core/heat-spec.ts)
    if (x.lambda !== undefined && x.lambda !== null) {
      if (typeof x.lambda !== 'number' || !(x.lambda > 0) || x.lambda > 500) fail(`${at}: lambda is a thermal conductivity in W/(m·K), more than 0 (0.037 for mineral wool)`);
      out.lambda = x.lambda as number;
    }
    return out;
  });
}

function cross(o: P2, a: P2, b: P2): number { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }

/** The floor's zones from the house file: [{name, rect or points, buildup}]. */
export function zonesOf(v: unknown, flId: string, fail: Fail): BuildupZone[] {
  if (!Array.isArray(v)) fail(`floor ${flId}: buildup_zones is a list of {name, rect or points, buildup}`);
  return (v as unknown[]).map((z, i) => {
    const src = `${flId}.buildup_zones[${i}]`;
    if (!isObj(z)) fail(`${src}: a zone is {name, rect or points, buildup}`);
    for (const k of Object.keys(z)) if (!ZONE_KEYS.includes(k)) fail(`${src}: a zone has no key '${k}' (${ZONE_KEYS.join(', ')})`);
    const nums = (p: unknown, n: number) => Array.isArray(p) && p.length === n && p.every((c) => typeof c === 'number' && Number.isFinite(c));
    const out: BuildupZone = { name: typeof z.name === 'string' && z.name.trim() ? z.name.trim() : `Zone ${i + 1}`,
                               buildup: buildupOf(z.buildup, `${src}.buildup`, fail), src };
    const hasRect = z.rect !== undefined && z.rect !== null, hasPts = z.points !== undefined && z.points !== null;
    if (hasRect === hasPts) fail(`${src}: give rect [x0, y0, x1, y1] or points (not both)`);
    if (hasRect) {
      if (!nums(z.rect, 4)) fail(`${src}: rect is [x0, y0, x1, y1]`);
      const [a, b, c, d] = z.rect as number[];
      const r: Rect = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
      if (r[2] - r[0] < 1e-3 || r[3] - r[1] < 1e-3) fail(`${src}: rect has no area`);
      out.rect = r;
    } else {
      if (!Array.isArray(z.points) || z.points.length < 3 || !z.points.every((p) => nums(p, 2))) fail(`${src}: points is a list of at least three [x, y]`);
      let pts = (z.points as number[][]).map((p) => [p[0], p[1]] as P2);
      let area = 0;
      for (let k = 0; k < pts.length; k++) { const p = pts[k], q = pts[(k + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
      if (Math.abs(area) < 1e-6) fail(`${src}: points have no area`);
      if (area < 0) pts = pts.reverse();
      for (let k = 0; k < pts.length; k++)
        if (cross(pts[k], pts[(k + 1) % pts.length], pts[(k + 2) % pts.length]) < -1e-9) fail(`${src}: a zone's outline must be convex (split it into two zones)`);
      out.points = pts;
    }
    return out;
  });
}

/** The total thickness of a build-up. */
export function buildupTotal(layers: BuildupLayer[]): number {
  return layers.reduce((s, l) => s + l.thickness, 0);
}

/** Each layer's bottom and top, relative to the floor's level: the first layer's top is 0. */
export function layerSpans(layers: BuildupLayer[]): [number, number][] {
  let top = 0;
  return layers.map((l) => { const s: [number, number] = [top - l.thickness, top]; top -= l.thickness; return s; });
}

/** The slab a floor's build-up should fill: from the ceiling of the floor under it (its own
 *  building's) up to its level. null for the lowest floor (nothing says how thick its slab is). */
export function slabUnder(house: Pick<House, 'floors'>, f: Floor): { below: Floor; thickness: number } | null {
  const under = stackOf(house.floors, f).filter((o) => o !== f && o.z < f.z - 1e-6);
  if (!under.length) return null;
  const below = under.reduce((m, o) => (o.z > m.z ? o : m));
  return { below, thickness: f.z - (below.z + below.height) };
}

const cm = (m: number) => `${Math.round(m * 1000) / 10} cm`;

/** Warnings for build-ups whose layers do not add up to the slab between the floors. */
export function buildupWarnings(house: Pick<House, 'floors'>): string[] {
  const out: string[] = [];
  for (const f of house.floors) {
    const owners: [string, BuildupLayer[]][] = [];
    if (f.buildup?.length) owners.push([`floor ${f.id} buildup`, f.buildup]);
    for (const r of f.rooms) if (r.buildup?.length) owners.push([`${r.src}.buildup (${r.name})`, r.buildup]);
    for (const z of f.buildup_zones ?? []) owners.push([`${z.src} (${z.name})`, z.buildup]);
    if (!owners.length) continue;
    const slab = slabUnder(house, f);
    if (!slab) continue;
    for (const [where, layers] of owners) {
      const t = buildupTotal(layers);
      if (Math.abs(t - slab.thickness) > BUILDUP_TOLERANCE)
        out.push(`${where}: the layers add up to ${cm(t)}, but the slab between ${slab.below.id}'s ceiling and floor ${f.id} is ${cm(slab.thickness)}; levels are not changed`);
    }
  }
  return out;
}

/** A build-up as it is written to the house file by floor.set and room.set: checked, lengths in metres. */
export function buildupRaw(v: unknown, where: string, fail: Fail): Record<string, unknown>[] {
  return buildupOf(v, where, fail).map((l) => ({ name: l.name, thickness: Math.round(l.thickness * 1e6) / 1e6, material: l.material, ...(l.lambda !== undefined ? { lambda: l.lambda } : {}) }));
}

/** Zones as they are written to the house file (floor.set buildup_zones). */
export function zonesRaw(v: unknown, flId: string, fail: Fail): Record<string, unknown>[] {
  return zonesOf(v, flId, fail).map((z, i) => ({
    ...((v as Record<string, unknown>[])[i].name !== undefined ? { name: z.name } : {}),
    ...(z.rect ? { rect: z.rect } : { points: z.points }),
    buildup: buildupRaw(z.buildup, `${z.src}.buildup`, fail),
  }));
}
