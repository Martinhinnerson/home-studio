// The site (a port of ha-home-studio the old Blender builder's blender/site.py): the ground plate round
// the house and the ceilings of floors under a roof. The roofs are in roof.ts, the garden's things in
// furniture.ts.

import { gambrelIn, gambrelOf, gambrelRise } from './gambrel.ts';
import { halfHipOf } from './half-hip.ts';
import { gableShape } from './gable-shape.ts';
import { Mesh } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import type { Floor, House, Rect, Roof } from '../core/spec.ts';
import { DORMER_WALL, dormerFrame, slopeOf, slopeProfile } from './dormer.ts';
import { roofWindowFrames } from './roofwin.ts';
import { buildFeatures, groundCuts } from './site-features.ts';
import { buildingHoles, gridAt, retainingFaces, terrainGroundHeld, terrainGroundKept, terrainHoles, terrainOf } from './terrain-mesh.ts';
import { areaMinus, ccw, inside, outline, type P } from './site-shape.ts';
import { mainFloors } from '../core/outbuild.ts';
import { rampCuts } from './outbuild.ts';
import { baseSlabRects } from './base-slab.ts';
import { buildWells, wellCuts, wellSpaces } from './window-wells.ts';
import { openCrawls } from './foundation-mesh.ts';
import type { BuildKeep } from './keep.ts';
import { FeatureKeep } from './kept-parts.ts';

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

/** The floor a roof sits on: its `floor`, default the house's top floor (not a detached building's). Shared by the build and the tour. */
export function roofFloor(roof: Roof, house: House): Floor | undefined {
  return house.floors.find((f) => f.id === (roof.floor ?? (house.floors.length ? topFloor(house).id : undefined)));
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
    return withRoofWindows(withDormers({ ceil, kinks: low === 'w' || low === 'e' ? [[k], []] : [[], [k]], knee }, r as Roof, box, full, sx, floor), r as Roof, box, knee, full, sx);
  }
  const axis = r.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  const hip = type === 'hip';
  const half = (axis === 'x' ? y1 - y0 : x1 - x0) / 2;
  const gam = gambrelOf(r as Roof, half);
  if (gam) {                       // a gambrel (#871): steep from the knee walls up to the break, flatter above
    const ceil: CeilingFn = (x, y) => {
      const d = axis === 'x' ? Math.min(y - y0, y1 - y) : Math.min(x - x0, x1 - x);
      // outside the walls (their façade's skin) the steep slope goes on down: level with the knee there it would reach
      // into the roof (#877)
      return Math.min(full, knee + gambrelRise(gam, half, d));
    };
    const ins = [...new Set([...(gam.breakRise < full - knee ? [gam.run] : []), gambrelIn(gam, half, full - knee)])].filter((d) => d < half);
    const k = ins.flatMap((d) => (axis === 'x' ? [y0 + d, y1 - d] : [x0 + d, x1 - d]));
    // its dormers' rooms and roof windows' holes as on any roof (#877)
    return withRoofWindows(withDormers({ ceil, kinks: axis === 'x' ? [[], k] : [k, []], knee }, r as Roof, box, full, axis, floor), r as Roof, box, knee, full, axis);
  }
  const sh = gableShape(r as Roof, half);
  if (sh) {                        // a ridge off centre or unlike pitches (#887): each side from its own knee wall, up its own slope
    const [a0, a1] = axis === 'x' ? [y0, y1] : [x0, x1];
    const ceil: CeilingFn = (x, y) => {
      const u = axis === 'x' ? y : x;
      return Math.min(full, knee + sh.e0 + Math.max(0, u - a0) * sh.s0, knee + sh.e1 + Math.max(0, a1 - u) * sh.s1);
    };
    const ins = [a0 + (full - knee - sh.e0) / sh.s0, a1 - (full - knee - sh.e1) / sh.s1].filter((v) => v > a0 && v < a1);
    if (knee + sh.rise < full) ins.push(a0 + sh.r0);
    const k = [...new Set(ins)];
    return withRoofWindows(withDormers({ ceil, kinks: axis === 'x' ? [[], k] : [k, []], knee }, r as Roof, box, full, axis, floor), r as Roof, box, knee, full, axis);
  }
  // a half-hipped roof (#886): its hips come down at the gable walls to `hh.k` in from the eaves' wall line
  const hh = halfHipOf(r as Roof, half, slope), ends = new Set(r.against ?? []), ahead = hh ? hh.k : 0;
  const hipped = hh ? (axis === 'x' ? [!ends.has('w'), !ends.has('e')] : [!ends.has('s'), !ends.has('n')]) : [hip, hip];
  const ceil: CeilingFn = (x, y) => {
    const ds = axis === 'x' ? [y - y0, y1 - y] : [x - x0, x1 - x];
    const along = axis === 'x' ? [x - x0, x1 - x] : [y - y0, y1 - y];
    along.forEach((d, k) => { if (hipped[k]) ds.push(d + ahead); });
    return Math.min(full, knee + Math.max(0, Math.min(...ds)) * slope);
  };
  const ka = (lo: number, hi: number) => [lo + run - ahead, hi - run + ahead].filter((v, k) => hipped[k] && v > lo && v < hi);
  const kx = axis === 'y' ? [x0 + run, x1 - run] : hip ? [x0 + run, x1 - run] : hh ? ka(x0, x1) : [];
  const ky = axis === 'x' ? [y0 + run, y1 - run] : hip ? [y0 + run, y1 - run] : hh ? ka(y0, y1) : [];
  return withRoofWindows(withDormers({ ceil, kinks: [kx, ky], knee }, r as Roof, box, full, axis, floor), r as Roof, box, knee, full, axis);
}

/** Under each roof window the ceiling has a hole the window's size; its edges become kinks so the
 *  ceiling's grid runs along them. A window that does not fit is left to the roof builder to refuse. */
function withRoofWindows(c: Ceiling, r: Roof, box: Rect, knee: number, full: number, axis: 'x' | 'y'): Ceiling {
  if (!r.windows?.length || r.type === 'flat') return c;
  const rect = r.rect ?? box;
  let frames: ReturnType<typeof roofWindowFrames>;
  try { frames = roofWindowFrames(r, rect, axis); } catch { return c; }
  const eave = r.eave ?? (knee || full);
  const holes: CeilingHole[] = frames.map((f) => {
    const { edge, inn, span, pitch, lift } = slopeOf(r, axis, rect, f.win.side), P = slopeProfile(r, span, 0, pitch);   // (a gambrel's bends)
    const top: CeilingFn = (x, y) => eave + lift + P.rise(Math.max(0, inn * ((axis === 'x' ? y : x) - edge)));
    return { rect: f.hole, top };
  });
  const [kx, ky] = [[...c.kinks[0]], [...c.kinks[1]]];
  for (const h of holes) { kx.push(h.rect[0], h.rect[2]); ky.push(h.rect[1], h.rect[3]); }
  return { ...c, kinks: [kx, ky], holes };
}

/** Under a dormer the ceiling is flat at the dormer's eaves (or the floor's height). */
function withDormers(c: Ceiling, r: Roof, box: Rect, full: number, axis: 'x' | 'y', floor?: Floor): Ceiling {
  const rooms = dormerRooms(r, box, c.knee ?? 1, full, axis, floor);
  if (!rooms.length) return c;
  const base = c.ceil;
  const ceil: CeilingFn = (x, y) => {
    let z = base(x, y);
    for (const q of rooms) if (q.rect[0] <= x && x <= q.rect[2] && q.rect[1] <= y && y <= q.rect[3]) z = Math.max(z, q.z);
    return z;
  };
  // the ceiling's grid lines run along the room's edges and the dormer's outer faces: it steps up into the room inside
  // the cheeks and the front, never across a cell reaching out under the roof beside it (#899)
  const [kx, ky] = [[...c.kinks[0]], [...c.kinks[1]]];
  for (const q of rooms) for (const r of [q.rect, q.outer]) { kx.push(r[0], r[2]); ky.push(r[1], r[3]); }
  return { ceil, kinks: [kx, ky], knee: c.knee };
}

/** The rooms dormers make under a roof: inside each dormer's walls, up the slope to where its
 *  cheeks meet the roof, and the height of its ceiling there. */
function dormerRooms(r: Roof, box: Rect, knee: number, full: number, axis: 'x' | 'y', floor?: Floor): { rect: Rect; outer: Rect; z: number }[] {
  if (!r.dormers?.length || r.type === 'flat') return [];
  const rect = r.rect ?? box;
  const eave = r.eave ?? knee;
  return r.dormers.map((d) => {
    const f = dormerFrame(d, r, rect, eave, axis, full, 0.12, floor);
    // the room starts behind the dormer's front, so an outer wall under the front (its centre line) is cut by
    // the slope and the front with its window shows (#136); a front on the wall is as thick as the wall (#897)
    const [a, b] = [f.edge + f.inn * (f.vf + f.tf), f.edge + f.inn * f.ve].sort((p, q) => p - q);
    const u0 = f.uL + DORMER_WALL, u1 = f.uR - DORMER_WALL;
    const [oa, ob] = [f.edge + f.inn * (f.vf - f.fo), f.edge + f.inn * f.ve].sort((p, q) => p - q);      // its walls' outer faces
    return { rect: (axis === 'x' ? [u0, a, u1, b] : [a, u0, b, u1]) as Rect, outer: (axis === 'x' ? [f.uL, oa, f.uR, ob] : [oa, f.uL, ob, f.uR]) as Rect, z: Math.min(full, f.zf) };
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
export function buildGround(house: House, base: FloorBuild, below: Floor[], mats: Materials, keep?: BuildKeep): SceneNode | null {
  const site = house.site;
  if (site.features?.length) {
    const kept = keep ? new FeatureKeep(house, mats, keep) : null;
    base.objects.push(...buildFeatures(house, mats, kept ? (f, k) => kept.build(f, k) : undefined));
  }
  const dug = buildWells(house, mats);                 // window wells (#890)
  if (dug.length) base.objects.push(...dug);
  if (site.ground === false) return null;
  const g = site.grade - base.z;
  const e = 0.04;                                     // inside the outer walls' faces, so the edge stays hidden
  const holes: Rect[] = [], shaped: P[][] = [];
  for (const f of below) {
    for (const w of f.walls) if (w.outer && !w.angle) { const [a, c, b, d] = w.rect; holes.push([a + e, c + e, b - e, d - e]); }
    for (const r of f.rooms) {
      if (r.arcs && r.points) { shaped.push(r.points as P[]); continue; }   // by a curved wall (#476): its outline, not its box
      for (const [a, c, b, d] of r.rects) holes.push([a - e, c - e, b + e, d + e]);
    }
  }
  let mesh = new Mesh();
  const m = mats.get(site.ground || 'ground');
  const ponds = [...groundCuts(house), ...rampCuts(house), ...wellCuts(house)];
  const grid = terrainOf(site);
  const open = openCrawls(house);                     // on piers: no hole in the ground under it (#639)
  // sloped ground (#152): every building's lowest floor is cut out, the façade runs down to the ground
  if (grid) {
    if (keep) mesh = terrainGroundHeld(keep, grid, site.plot, terrainHoles(house, open), -base.z, m);
    else terrainGroundKept(mesh, grid, site.plot, terrainHoles(house, open), -base.z, m);
    const wall = retainingFaces(house, -base.z, mats.get('stone'));     // where a sunk terrace is cut out of higher ground (#179)
    if (wall) base.objects.push({ name: 'Terrace retaining edge', mesh: wall, loc: [0, 0, base.z], extras: { role: 'retaining' } });
  }
  // flat ground: the building's footprint is cut out too, else the plate's top (at grade) shares its plane with the
  // base floor's top and the two z-fight (#447)
  else groundWithCuts(mesh, site.plot, holes, [...ponds, ...shaped, ...buildingHoles(house, open)], g, m);
  const em = earth(house, base.z, below, grid ? (x, y) => gridAt(grid, x, y) - base.z : () => g, m, mats.get('soil'));
  // its own object (the ground's surroundings role, so it shows wherever the ground does): the plate stays the plate
  if (em) (base.objects ??= []).push({ name: 'Earth', mesh: em, loc: [0, 0, base.z], extras: { role: 'ground' } });
  // plot: where the ground ends, for a viewer that carries it on past the edge (#745); a lake can take the plate's own edge
  return { name: 'Ground', mesh, loc: [0, 0, base.z], extras: { role: 'ground', plot: [...site.plot] } };
}

/** The cut earth round the floors below grade (#523), so a basement's floor view (cut walls, the ground round them)
 *  shows no sky between them: a face of soil from the ground down to each such floor along the outside of its
 *  footprint (a hair outside the façade, facing the house), and the ground carried on, a little under the base
 *  floor's slab, over the part of the house's hole no floor below fills (a ground floor reaching past the basement).
 *  Hidden from outside: it is under the ground and the house. `top(x, y)`: the ground's height, base floor relative. */
function earth(house: House, baseZ: number, below: Floor[], top: (x: number, y: number) => number,
               ground: import('./materials.ts').Material, soil: import('./materials.ts').Material): Mesh | null {
  const mesh = new Mesh();
  const rect = (q: number[]): P[] => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]];
  const prints = (f: Floor): P[][] => [
    ...f.walls.filter((w) => w.outer).map((w) => rect(w.rect)),
    ...f.rooms.flatMap((r) => (r.points?.length ? [ccw(r.points as P[])] : r.rects.map(rect))),
    ...baseSlabRects(f, true).map(rect),                                        // a walled space no room covers is enclosed too (#538)
  ];
  const deep = below.filter((f) => prints(f).length);
  if (!deep.length) return null;
  const all = deep.flatMap(prints);
  const ramps = rampCuts(house), drives = house.site.ramps ?? [], wells = wellSpaces(house);
  // a ramp down to a basement garage opens the earth (it keeps to under the drive), and no lawn hangs over it
  const under = (p: P): number => Math.min(top(...p), ...ramps.map((q, i) => (inside(p, q) ? rampLevel(drives[i], p) + house.site.grade - baseZ - 0.02 : Infinity)));
  // the hole's part over no floor below: ground just under the base slab (its pieces are the sweep's trapezoids)
  for (const q of areaMinus(buildingHoles(house), [...all, ...ramps])) {
    const z = Math.min(0, ...q.map(([x, y]) => top(x, y))) - 0.06;
    mesh.face(q.map(([x, y]) => [x, y, z] as [number, number, number]), ground);
  }
  for (const f of deep) {
    const z0 = f.z - baseZ - 0.05;
    for (const [a, b] of outline(prints(f), all, wells.length ? [...ramps, ...wells.map((w) => w.ring)] : ramps)) {
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), o = 0.01;
      const nx = (dy / l) * o, ny = (-dx / l) * o;                        // outward (to the right of a ccw edge)
      const A: P = [a[0] + nx, a[1] + ny], B: P = [b[0] + nx, b[1] + ny];
      const mid: P = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
      const open = ramps.some((q) => inside(mid, q));                      // this whole piece is where a ramp comes in
      const well = wells.find((w) => inside(mid, w.ring));                  // open down to a window well's floor (#890)
      const ta = well ? well.z - baseZ : open ? under(nudge(A, mid)) : top(...A), tb = well ? well.z - baseZ : open ? under(nudge(B, mid)) : top(...B);
      if (Math.max(ta, tb) <= z0 + 1e-3) continue;
      mesh.face([[B[0], B[1], z0], [A[0], A[1], z0], [A[0], A[1], Math.max(ta, z0)], [B[0], B[1], Math.max(tb, z0)]], soil);   // facing the house
    }
  }
  return mesh;
}

/** A ramp's drive at a point over it, relative to the grade: the level of the nearest point of its centre line. */
export function rampLevel(r: NonNullable<House['site']['ramps']>[number], [x, y]: P): number {
  let best = Infinity, level = r.levels[0];
  for (let i = 0; i + 1 < r.points.length; i++) {
    const [ax, ay] = r.points[i], [bx, by] = r.points[i + 1], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d < best) { best = d; level = r.levels[i] + t * (r.levels[i + 1] - r.levels[i]); }
  }
  return level;
}
const nudge = (p: P, to: P): P => [p[0] + (to[0] - p[0]) * 1e-4, p[1] + (to[1] - p[1]) * 1e-4];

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
