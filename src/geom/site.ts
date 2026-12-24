// The site (a port of ha-house3d builder/house3d_builder/blender/site.py): the ground plate round
// the house and the ceilings of floors under a roof. The roofs are in roof.ts, the garden's things in
// furniture.ts.

import { Mesh } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import type { Floor, House, Rect, Roof } from '../core/spec.ts';
import { DORMER_WALL, dormerFrame, slopeOf } from './dormer.ts';
import { roofWindowFrames } from './roofwin.ts';
import { buildFeatures, groundCuts } from './site-features.ts';
import { buildingHoles, retainingFaces, terrainGround, terrainHoles, terrainOf } from './terrain-mesh.ts';
import { areaMinus, type P } from './site-shape.ts';
import { mainFloors } from '../core/outbuild.ts';
import { rampCuts } from './outbuild.ts';
import { foundationMesh } from './foundation.ts';

export type CeilingFn = (x: number, y: number) => number;
/** A hole in a sloping ceiling under a roof window (#202): its plan rectangle and the roof's underside over it. */
export interface CeilingHole { rect: Rect; top: CeilingFn }
export interface Ceiling { ceil: CeilingFn; kinks: [number[], number[]]; knee: number | null; holes?: CeilingHole[] }

/** The outer walls' bounding box of a floor, or null. */
export function outerBox(floor: Floor): Rect | null {
  const outer = floor.walls.filter((w) => w.outer).map((w) => w.rect);
  if (!outer.length) return null;
  return [Math.min(...outer.map((q) => q[0])), Math.min(...outer.map((q) => q[1])),
    Math.max(...outer.map((q) => q[2])), Math.max(...outer.map((q) => q[3]))];
}

export function topFloor(house: House): Floor {
  const fs = mainFloors(house.floors);               // the house's, not a detached building's (#122)
  return fs.reduce((a, f) => (f.z > a.z ? f : a), fs[0]);
}

/** The roofs that sit on a floor (a roof's `floor`, default the top floor), largest first. */
export function roofsOn(floor: Floor, house: House): Roof[] {
  const top = topFloor(house).id;
  const box = outerBox(floor);
  const area = (r: Roof) => { const q = r.rect ?? box; return q ? (q[2] - q[0]) * (q[3] - q[1]) : 0; };
  return (house.site.roofs ?? []).filter((r) => (r.floor ?? top) === floor.id).sort((a, b) => area(b) - area(a));
}

/** A floor under the roof (`ceiling: {knee: 1.0}`, or just the knee height): its ceiling follows the
 *  slope of the roof on that floor from the knee walls up to the floor's height, flat above that.
 *  Gable roofs slope on the long sides, hip roofs on all four, a shed roof from its low side. A
 *  ceiling given on its own (`{knee, slope, across, from, to, flat}`) needs no roof. Returns the
 *  height function, where the ceiling bends ([x], [y]) and the knee, or null for a flat ceiling. */
export function ceilingOf(floor: Floor, house: House): Ceiling | null {
  const c = floor.ceiling;
  if (c && typeof c === 'object' && c.slope !== undefined && c.slope !== null) return ceilingGiven(floor, c);
  if (c === null || c === undefined || (c as unknown) === false) return null;
  const r: Partial<Roof> = roofsOn(floor, house)[0] ?? {};
  const type = r.type ?? 'gable';
  if (type === 'flat') return null;
  const knee = typeof c === 'object' ? Number(c.knee ?? 1.0) : Number(c);
  const box = outerBox(floor);
  if (!box) return null;
  const [x0, y0, x1, y1] = box;
  const slope = Math.tan((Number(r.pitch ?? 35) * Math.PI) / 180);
  const full = floor.height;
  const run = (full - knee) / slope;                  // how far in the slope reaches the flat part
  if (type === 'shed') {
    const low = r.low ?? 's';
    const ceil: CeilingFn = (x, y) => {
      const d = low === 's' ? y - y0 : low === 'n' ? y1 - y : low === 'w' ? x - x0 : x1 - x;
      return Math.min(full, knee + Math.max(0, d) * slope);
    };
    const k = { s: y0 + run, n: y1 - run, w: x0 + run, e: x1 - run }[low];
    const sx = low === 's' || low === 'n' ? 'x' : 'y';
    return withRoofWindows(withDormers({ ceil, kinks: low === 'w' || low === 'e' ? [[k], []] : [[], [k]], knee }, r as Roof, box, full, sx), r as Roof, box, knee, full, sx);
  }
  const axis = r.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  const hip = type === 'hip';
  const ceil: CeilingFn = (x, y) => {
    const ds = axis === 'x' ? [y - y0, y1 - y] : [x - x0, x1 - x];
    if (hip) ds.push(...(axis === 'x' ? [x - x0, x1 - x] : [y - y0, y1 - y]));
    return Math.min(full, knee + Math.max(0, Math.min(...ds)) * slope);
  };
  const kx = axis === 'y' || hip ? [x0 + run, x1 - run] : [];
  const ky = axis === 'x' || hip ? [y0 + run, y1 - run] : [];
  return withRoofWindows(withDormers({ ceil, kinks: [kx, ky], knee }, r as Roof, box, full, axis), r as Roof, box, knee, full, axis);
}

/** Under each roof window the ceiling has a hole the window's size; its edges become kinks so the
 *  ceiling's grid runs along them. A window that does not fit is left to the roof builder to refuse. */
function withRoofWindows(c: Ceiling, r: Roof, box: Rect, knee: number, full: number, axis: 'x' | 'y'): Ceiling {
  if (!r.windows?.length || r.type === 'flat') return c;
  const rect = r.rect ?? box;
  let frames: ReturnType<typeof roofWindowFrames>;
  try { frames = roofWindowFrames(r, rect, axis); } catch { return c; }
  const slope = Math.tan((Number(r.pitch) * Math.PI) / 180), eave = r.eave ?? (knee || full);
  const holes: CeilingHole[] = frames.map((f) => {
    const { edge, inn } = slopeOf(r, axis, rect, f.win.side);
    const top: CeilingFn = (x, y) => eave + Math.max(0, inn * ((axis === 'x' ? y : x) - edge)) * slope;
    return { rect: f.hole, top };
  });
  const [kx, ky] = [[...c.kinks[0]], [...c.kinks[1]]];
  for (const h of holes) { kx.push(h.rect[0], h.rect[2]); ky.push(h.rect[1], h.rect[3]); }
  return { ...c, kinks: [kx, ky], holes };
}

/** Under a dormer the ceiling is flat at the dormer's eaves (or the floor's height). */
function withDormers(c: Ceiling, r: Roof, box: Rect, full: number, axis: 'x' | 'y'): Ceiling {
  const rooms = dormerRooms(r, box, c.knee ?? 1, full, axis);
  if (!rooms.length) return c;
  const base = c.ceil;
  const ceil: CeilingFn = (x, y) => {
    let z = base(x, y);
    for (const q of rooms) if (q.rect[0] <= x && x <= q.rect[2] && q.rect[1] <= y && y <= q.rect[3]) z = Math.max(z, q.z);
    return z;
  };
  const [kx, ky] = [[...c.kinks[0]], [...c.kinks[1]]];
  for (const q of rooms) { kx.push(q.rect[0], q.rect[2]); ky.push(q.rect[1], q.rect[3]); }
  return { ceil, kinks: [kx, ky], knee: c.knee };
}

/** The rooms dormers make under a roof: inside each dormer's walls, up the slope to where its
 *  cheeks meet the roof, and the height of its ceiling there. */
function dormerRooms(r: Roof, box: Rect, knee: number, full: number, axis: 'x' | 'y'): { rect: Rect; z: number }[] {
  if (!r.dormers?.length || r.type === 'flat') return [];
  const rect = r.rect ?? box;
  const eave = r.eave ?? knee;
  return r.dormers.map((d) => {
    const f = dormerFrame(d, r, rect, eave, axis, full, 0.12);
    // the room starts behind the dormer's front, so an outer wall under the front (its centre line) is cut by
    // the slope and the front with its window shows (#136)
    const [a, b] = [f.edge + f.inn * (f.vf + DORMER_WALL), f.edge + f.inn * f.ve].sort((p, q) => p - q);
    const u0 = f.uL + DORMER_WALL, u1 = f.uR - DORMER_WALL;
    return { rect: (axis === 'x' ? [u0, a, u1, b] : [a, u0, b, u1]) as Rect, z: Math.min(full, f.zf) };
  });
}

/** A sloping ceiling described on its own: the height is knee at `from` and `to` along `across`,
 *  rising by slope per metre inwards up to the floor's height; inside the `flat` rectangles (a
 *  dormer) it is the floor's height. */
function ceilingGiven(floor: Floor, c: NonNullable<Floor['ceiling']> & object): Ceiling {
  const full = floor.height, knee = Number(c.knee ?? 1.0), slope = Number(c.slope);
  const across = c.across ?? 'y';
  const lo = Number(c.from), hi = Number(c.to);
  const flats = (c.flat ?? []).map((q) => q.map(Number));
  const ceil: CeilingFn = (x, y) => {
    if (flats.some((q) => q[0] <= x && x <= q[2] && q[1] <= y && y <= q[3])) return full;
    const u = across === 'y' ? y : x;
    return Math.min(full, knee + Math.max(0, Math.min(u - lo, hi - u)) * slope);
  };
  const run = (full - knee) / slope;
  const ks = [lo + run, hi - run];
  const fx = flats.flatMap((q) => [q[0], q[2]]), fy = flats.flatMap((q) => [q[1], q[3]]);
  return { ceil, kinks: across === 'y' ? [fx, [...ks, ...fy]] : [[...ks, ...fx], fy], knee: null };
}

/** The rectangle plot minus the rectangles holes, as rectangles. */
export function without(plot: Rect, holes: Rect[]): Rect[] {
  const [x0, y0, x1, y1] = plot;
  const ys = [...new Set([y0, y1, ...holes.flatMap((h) => [h[1], h[3]]).filter((y) => y0 < y && y < y1)])].sort((a, b) => a - b);
  const out = new Map<string, [number, number, number, number]>();   // "x0,x1" -> [x0, x1, y0, y1] still growing upwards
  const done: Rect[] = [];
  for (let k = 0; k + 1 < ys.length; k++) {
    const a = ys[k], b = ys[k + 1];
    const spans: [number, number][] = [];
    let cur = x0;
    const cut = holes.filter((h) => h[1] < b - 1e-9 && h[3] > a + 1e-9).map((h) => [h[0], h[2]] as [number, number])
      .sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    for (const [h0, h1] of cut) {
      if (h0 > cur + 1e-6) spans.push([cur, Math.min(h0, x1)]);
      cur = Math.max(cur, h1);
    }
    if (cur < x1 - 1e-6) spans.push([cur, x1]);
    const keys = new Set(spans.map((s) => s.join(',')));
    for (const [key, v] of [...out]) {
      if (!keys.has(key)) { done.push([v[0], v[2], v[1], v[3]]); out.delete(key); }
    }
    for (const s of spans) {
      const key = s.join(','), o = out.get(key);
      out.set(key, o ? [o[0], o[1], o[2], b] : [s[0], s[1], a, b]);
    }
  }
  return [...done, ...[...out.values()].map((v) => [v[0], v[2], v[1], v[3]] as Rect)];
}

/** The ground plate "Ground" (the viewer paints snow, frost and wet on it), on the base floor, cut
 *  out round the floors below it (so a basement's windows don't show the lawn running through its
 *  rooms) and round ponds. `ground: false`: none.
 *  It also adds the garden's features (site.features, site-features.ts) to the base floor's objects:
 *  build.ts (a shared contract) has no call of its own for them yet. */
export function buildGround(house: House, base: FloorBuild, below: Floor[], mats: Materials): SceneNode | null {
  const site = house.site;
  if (site.features?.length) base.objects.push(...buildFeatures(house, mats));
  const fm = foundationMesh(house, mats.get('concrete'));      // only with a `foundation:` block (#379)
  if (fm) base.objects.push({ name: 'Foundation', mesh: fm, loc: [0, 0, base.z], extras: { role: 'foundation' } });
  if (site.ground === false) return null;
  const g = site.grade - base.z;
  const e = 0.04;                                     // inside the outer walls' faces, so the edge stays hidden
  const holes: Rect[] = [];
  for (const f of below) {
    for (const w of f.walls) if (w.outer && !w.angle) { const [a, c, b, d] = w.rect; holes.push([a + e, c + e, b - e, d - e]); }
    for (const r of f.rooms) for (const [a, c, b, d] of r.rects) holes.push([a - e, c - e, b + e, d + e]);
  }
  const mesh = new Mesh();
  const m = mats.get(site.ground || 'ground');
  const ponds = [...groundCuts(house), ...rampCuts(house)];
  const grid = terrainOf(site);
  // sloped ground (#152): every building's lowest floor is cut out, the façade runs down to the ground
  if (grid) {
    terrainGround(mesh, grid, site.plot, terrainHoles(house), -base.z, m);
    const wall = retainingFaces(house, -base.z, mats.get('stone'));     // where a sunk terrace is cut out of higher ground (#179)
    if (wall) base.objects.push({ name: 'Terrace retaining edge', mesh: wall, loc: [0, 0, base.z], extras: { role: 'retaining' } });
  }
  // flat ground: the building's footprint is cut out too, else the plate's top (at grade) shares its plane with the
  // base floor's top and the two z-fight (#447)
  else groundWithCuts(mesh, site.plot, holes, [...ponds, ...buildingHoles(house)], g, m);
  return { name: 'Ground', mesh, loc: [0, 0, base.z], extras: { role: 'ground' } };
}

/** The ground plate as a polygon sweep: the plot minus the house's holes and the ponds on top, its
 *  edges and the bottom as plain faces. */
function groundWithCuts(mesh: Mesh, plot: Rect, holes: Rect[], cuts: P[][], g: number, m: import('./materials.ts').Material): void {
  const rect = (q: Rect): P[] => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]];
  const [x0, y0, x1, y1] = plot, z0 = g - 0.2;
  // the bottom has the same holes: a ramp or a pond goes deeper than the plate (#122)
  for (const q of areaMinus([rect(plot)], [...holes.map(rect), ...cuts])) {
    mesh.face(q.map(([x, y]) => [x, y, g] as [number, number, number]), m);
    mesh.face(q.map(([x, y]) => [x, y, z0] as [number, number, number]).reverse(), m);
  }
  mesh.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, g], [x0, y0, g]], m);
  mesh.face([[x1, y0, z0], [x1, y1, z0], [x1, y1, g], [x1, y0, g]], m);
  mesh.face([[x1, y1, z0], [x0, y1, z0], [x0, y1, g], [x1, y1, g]], m);
  mesh.face([[x0, y1, z0], [x0, y0, z0], [x0, y0, g], [x0, y1, g]], m);
}
