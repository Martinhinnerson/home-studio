// What a facade drawing is made of (#874): the outside of one building as src/build.ts makes it (its floors with
// their doors and windows, its roofs with dormers, chimneys and gutters, balconies, the posts of porch roofs and
// carports, the decks, railings and ramps at its walls), as triangles in the building's own coordinates. Built by the same
// builders, so it needs no files and answers at once; what stands and hangs outside is facade-things.ts (#907). No roof is worked out
// here: a roof type added to geom/roof.ts is drawn as it is built. Pure.

import { buildWells } from '../geom/window-wells.ts';
import { toOwn, toSite, type SiteFrame } from '../core/frame.ts';
import type { Floor, House, Item, P2, Roof, SiteFeature } from '../core/spec.ts';
import { Materials } from '../geom/materials.ts';
import { Mesh, type V3 } from '../geom/mesh.ts';
import { fullDoors, type FloorBuild, type SceneNode } from '../geom/scene.ts';
import { buildFloor, floorOptions } from '../geom/floor.ts';
import { ceilingOf, rampLevel, roofFloor } from '../geom/site.ts';
import { addFoundations } from '../geom/foundation-buildings.ts';
import { buildRoofs } from '../geom/roof.ts';
import { buildOutbuild, rampOutline } from '../geom/outbuild.ts';
import { bindOverheadDoors } from '../geom/overhead-door.ts';
import { buildFeatures, footprint, railingDeck } from '../geom/site-features.ts';
import { inside } from '../geom/site-shape.ts';
import { siteSurface } from '../geom/cut-fill.ts';
import { standing } from '../geom/outdoor-level.ts';
import { drawnFromModel } from '../geom/furniture.ts';
import { B, TYPES } from '../geom/furniture-shapes.ts';
import { flatWalls } from '../geom/arc.ts';
import { wallAxis } from '../core/electrical.ts';
import { outsideThings, withoutInsideBlinds, type FacadeModels, type OutsideThing } from './facade-things.ts';

export interface ShellTriangle { p: [V3, V3, V3]; mat: string; smooth: boolean; part: number; /** a railing's glass */ clear?: true }
/** `corner`: boards over the façade's corners (#885), outside the wall itself. */
export interface ShellPart { role: string; src?: string; name: string; corner?: true }
export interface Shell {
  /** The detached building's name; null: the house itself. */
  building: string | null;
  floors: Floor[]; roofs: Roof[];
  frame?: SiteFrame;
  triangles: ShellTriangle[];
  parts: ShellPart[];
  /** The ground's height at a point in the building's own coordinates; `flat` when it is one height. */
  ground: (x: number, y: number) => number;
  flat: number | null;
  /** What stands at the building in the house file and is not drawn, as sheet words. */
  left: string[];
  /** What stands and hangs outside it (#907), and the names of those drawn as a box, their model file not read. */
  things: OutsideThing[];
  firstThing: number;      // its number among `parts`; the others follow it
  boxes: string[];
}

const NEAR = 0.35;     // a deck this near a building's wall is part of it

/** The buildings with something to draw: the house first, then the detached ones as the file names them. */
export function facadeBuildings(house: House): (string | null)[] {
  const out: (string | null)[] = [];
  for (const f of house.floors) {
    const b = f.building ?? null;
    if (!out.includes(b) && (f.walls.length || (house.site.roofs ?? []).some((r) => roofFloor(r, house) === f))) out.push(b);
  }
  return out.sort((a, b) => Number(a !== null) - Number(b !== null));
}

const wallCorners = (f: Floor): P2[][] => flatWalls(f.walls).filter((w) => w.outer).map((w) => {
  const { origin: o, u, length: l, thickness: t } = wallAxis(w), n: P2 = [-u[1] * t / 2, u[0] * t / 2];
  return ([[0, -1], [l, -1], [l, 1], [0, 1]] as P2[]).map(([s, k]) => toSite(f.frame, [o[0] + u[0] * s + n[0] * k, o[1] + u[1] * s + n[1] * k]));
});
function pointToEdge(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
}
/** How far apart two outlines are in plan; 0 when they meet. */
function apart(p: readonly P2[], q: readonly P2[]): number {
  if (p.some((v) => inside(v, q as never)) || q.some((v) => inside(v, p as never))) return 0;
  let d = Infinity;
  for (const [a, b] of [[p, q], [q, p]] as const) for (const v of a) b.forEach((e, i) => { d = Math.min(d, pointToEdge(v, e, b[(i + 1) % b.length]!)); });
  return d;
}

/** A garden thing or a tall piece of furniture drawn from its built-in shape; null when it is a model from a file. */
function plainThing(house: House, it: Item, mats: Materials, z: number): SceneNode | null {
  const t = String(it.type || 'box');
  if (it.model || !Object.hasOwn(TYPES, t) || drawnFromModel(it, house.defaults?.furniture) || !it.at) return null;
  const mesh = new Mesh();
  TYPES[t]!(new B(mesh, mats), it);
  return { name: String(it.name ?? t), mesh, loc: [Number(it.at[0]), Number(it.at[1]), z + Number(it.z ?? 0)], rot: Number(it.rot ?? 0), extras: { role: 'thing', src: it.src } };
}
const topOf = (n: SceneNode): number => {
  let m = -Infinity;
  for (const g of n.mesh!.groups.values()) for (let i = 2; i < g.pos.length; i += 3) m = Math.max(m, g.pos[i]!);
  return m + (n.loc?.[2] ?? 0);
};

/** Glass in these is drawn as a surface: a window is not looked into. A railing's is looked through (#901). */
const SOLID = new Set(['window', 'door', 'walls', 'wall_upper', 'roof', 'thing']);

/** One building of the house, ready to be seen from any side. */
export function facadeShell(house: House, building: string | null, models?: FacadeModels, loose = false): Shell {
  const mats = new Materials(house.materials, true);
  const mine = (f: Floor | undefined) => !!f && (f.building ?? null) === building;
  const built: FloorBuild[] = house.floors.map((own, i) => {
    const { floor } = bindOverheadDoors(withoutInsideBlinds(own), house), sl = ceilingOf(floor, house);
    const fb = buildFloor(floor, house, mats, { ...floorOptions(house, i), ceil: sl?.ceil ?? null, ceilKinks: sl?.kinks, ...(sl?.holes ? { ceilHoles: sl.holes } : {}), knee: sl?.knee ?? null, registerSizes: {} });
    if (own.frame) fb.frame = own.frame;
    return fb;
  });
  addFoundations(house, built, mats);
  const floors = house.floors.filter(mine), roofs = (house.site.roofs ?? []).filter((r) => mine(roofFloor(r, house)));
  const frame = floors.find((f) => f.frame)?.frame;
  const nodes: { n: SceneNode; site: boolean }[] = [];
  const left = new Set<string>();
  // the unframed roofs of every building come in one list: each goes to the building its floor is of
  const ofRoof = (n: SceneNode) => { const src = String(n.extras?.src ?? ''); return roofs.some((r) => src === r.src || src.startsWith(`${r.src}.`)); };
  const roofNodes = [...buildRoofs(house, built, mats).nodes, ...buildOutbuild({ ...house, site: { ...house.site, ramps: [] } } as House, mats, built).exterior];
  nodes.push(...roofNodes.filter(ofRoof).map((n) => ({ n, site: false })));
  house.floors.forEach((f, i) => { if (mine(f)) nodes.push(...[...built[i]!.objects, ...built[i]!.exterior].map((n) => ({ n, site: false }))); });

  // --- what stands at its walls: decks, terraces, their railings, ramps, pergolas ---
  const walls = floors.flatMap(wallCorners), grade = house.site.grade;
  const at = (polys: readonly P2[][], reach = NEAR) => polys.some((p) => walls.some((w) => apart(p, w) <= reach));
  const features = house.site.features ?? [], decks = new Set(features.filter((f) => (f.type === 'deck' || f.type === 'terrace') && at(footprint(f) as P2[][])));
  // a deck beside a deck at the wall is the same deck in two pieces
  for (let more = true; more;) {
    more = false;
    for (const f of features) if ((f.type === 'deck' || f.type === 'terrace') && !decks.has(f) && [...decks].some((d) => (footprint(f) as P2[][]).some((p) => (footprint(d) as P2[][]).some((q) => apart(p, q) < 0.05)))) { decks.add(f); more = true; }
  }
  const kept = features.filter((f) => decks.has(f) || (f.type === 'railing' && (f.on ? decks.has(railingDeck(house, f) as SiteFeature) : at([f.points.map((p) => [p[0], p[1]] as P2)]))));
  const outside = new Set(kept.map((f) => f.src));
  nodes.push(...buildFeatures(house, mats).filter((n) => outside.has(String(n.extras?.src ?? '').replace(/\.gates\[\d+\]$/, ''))).map((n) => ({ n, site: true })));
  const ramps = (house.site.ramps ?? []).filter((r) => at([rampOutline(r) as P2[]], 0.6));
  if (ramps.length) nodes.push(...buildOutbuild({ ...house, site: { ...house.site, roofs: [], ramps } } as House, mats).objects.map((n) => ({ n, site: true })));
  nodes.push(...buildWells(house, mats, building).map((n) => ({ n, site: true })));       // the edges of its window wells (#890)
  const surface = siteSurface(house.site), drawn = new Set<Item>();
  for (const it of house.site.outdoor) {
    const s = it.size?.map(Number), p = it.at?.map(Number);
    if (it.type === 'pergola' && p && s && at([box(p as P2, s[0]!, s[1]!, Number(it.rot ?? 0))])) {
      const n = plainThing(house, standing(house, it), mats, surface(p[0]!, p[1]!));
      if (n) { nodes.push({ n, site: true }); drawn.add(it); }
    }
  }
  if (features.some((f) => !kept.includes(f) && !f.stair)) left.add('garden');
  // a stove's pipe or another thing that reaches out through the roof is seen from outside
  for (const f of floors) {
    for (const it of f.furniture) {
      const n = plainThing(house, it, mats, f.z);
      if (n && topOf(n) > f.z + f.height + 0.3) { nodes.push({ n, site: false }); drawn.add(it); }
    }
  }
  // --- what stands and hangs outside (#907) ---
  const boxes = new Set<string>(), things = outsideThings(house, { building, ...(frame ? { frame } : {}), mats, surface, apart, drawn, models, loose, buildings: facadeBuildings(house),
    walls: (b) => house.floors.filter((f) => (f.building ?? null) === b).flatMap(wallCorners), decks: [...decks].flatMap((d) => footprint(d) as P2[][]),
    nodes: house.floors.flatMap((f, i) => (mine(f) ? built[i]!.objects : [])) }, left, boxes);
  if (facadeBuildings(house).length > 1 || house.site.context) left.add('other buildings');

  // --- to triangles, in the building's own coordinates ---
  const triangles: ShellTriangle[] = [], parts: ShellPart[] = [];
  const round = new Set(roofs.filter((r) => r.outline && (!r.parapet || r.wall || roofFloor(r, house)?.walls.some((w) => w.outer && w.arc))).map((r) => r.src));      // over a curved wall: its facets are one bend
  const add = (n: SceneNode, move: (p: V3) => V3) => {
    const e = n.extras ?? {}, role = String(e.role ?? '');
    if (e.room !== undefined || e.cover !== undefined || role === 'electrical' || role.startsWith('ceiling')) return;   // inside
    const a = (n.rot ?? 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), [lx, ly, lz] = n.loc ?? [0, 0, 0], [kx, ky, kz] = n.scale ?? [1, 1, 1];
    const to = (p: V3): V3 => { const x = p[0] * kx, y = p[1] * ky; return move([lx + x * c - y * s, ly + x * s + y * c, lz + p[2] * kz]); };
    if (n.mesh) {
      const part = parts.length;
      parts.push({ role, name: n.name, ...(e.src ? { src: String(e.src) } : {}), ...(e.part === 'corner_boards' ? { corner: true as const } : {}) });
      for (const g of n.mesh.groups.values()) for (let i = 0; i + 8 < g.pos.length; i += 9) {
        const v = (k: number): V3 => [g.pos[i + k]!, g.pos[i + k + 1]!, g.pos[i + k + 2]!], m = g.nrm;
        const smooth = round.has(String(e.src ?? '')) || m[i] !== m[i + 3] || m[i + 1] !== m[i + 4] || m[i + 2] !== m[i + 5] || m[i] !== m[i + 6] || m[i + 1] !== m[i + 7] || m[i + 2] !== m[i + 8];
        triangles.push({ p: [to(v(0)), to(v(3)), to(v(6))], mat: g.material.key, smooth, part, ...(g.material.extras.glass && !SOLID.has(role) ? { clear: true as const } : {}) });
      }
    }
    for (const k of n.children ?? []) add(k, to);
  };
  const own = (p: V3): V3 => { const [x, y] = toOwn(frame, p); return [x, y, p[2]]; };
  for (const { n, site } of nodes) for (const full of fullDoors([n])) add(full, site && frame ? own : (p) => p);

  const first = parts.length;
  for (const t of things) parts.push({ role: t.of, name: t.name });
  const outlines = ramps.map((r) => rampOutline(r));
  const height = (x: number, y: number): number => {
    const p = toSite(frame, [x, y]), k = outlines.findIndex((o) => inside(p, o));
    return k < 0 ? surface(p[0], p[1]) : grade + rampLevel(ramps[k]!, p);
  };
  return { building, floors, roofs, ...(frame ? { frame } : {}), triangles, parts, ground: height, firstThing: first, flat: house.site.terrain || ramps.length ? null : grade, left: [...left], things, boxes: [...boxes] };
}

function box(at: P2, w: number, d: number, rot: number): P2[] {
  const c = Math.cos(rot * Math.PI / 180), s = Math.sin(rot * Math.PI / 180);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as P2[]).map(([i, j]) => [at[0] + i * w / 2 * c - j * d / 2 * s, at[1] + i * w / 2 * s + j * d / 2 * c]);
}
