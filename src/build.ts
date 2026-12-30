// CONTRACT (entry point). A normalized house -> scene, viewer data and building data.
// Calls src/geom/floor.ts, src/geom/{site,roof,furniture,lamps}.ts and src/export/twin.ts.

import { insideAreas, makeElements } from './export/elements.ts';
import { isMarker, type Floor, type House, type Wall } from './core/spec.ts';
import { builtOnly, plannedWalls } from './core/house-parts.ts';
import { inEveryState, plannedHouse } from './core/part-states.ts';
import { Mesh } from './geom/mesh.ts';
import type { BuildResult, FloorBuild, SceneNode } from './geom/scene.ts';
import type { ReadFile } from './io/contracts.ts';
import { Materials } from './geom/materials.ts';
import { HeldMeshError } from './geom/mesh.ts';
import { buildFloor, floorOptions } from './geom/floor.ts';
import { buildGround, ceilingOf } from './geom/site.ts';
import { addFoundations } from './geom/foundation-buildings.ts';
import { buildRoofs } from './geom/roof.ts';
import { bindOverheadDoors } from './geom/overhead-door.ts';
import { buildThingKept, type ThingContext } from './geom/furniture.ts';
import { withWorktops } from './geom/kitchen-counter.ts';
import { HAS_FLUE } from './geom/heating.ts';
import type { BuildKeep } from './geom/keep.ts';
import { buildFloorKept, buildLampKept, buildRoofsKept } from './geom/kept-parts.ts';
import { lampInModel } from './geom/model-lights.ts';
import { buildElectrical } from './geom/electrical.ts';
import { buildId, floorRoots, makeBuilding, makeTwin } from './export/twin.ts';
import { writeGlb } from './export/glb.ts';
import { sameBuilding } from './geom/within.ts';
import { contextBuildings, type ContextBuilding } from './core/geo.ts';
import { mainFloors } from './core/outbuild.ts';
import { addChimneyNodes } from './geom/chimney.ts';
import { buildOutbuild } from './geom/outbuild.ts';
import { riseAt } from './geom/terrain-drape.ts';
import { standing } from './geom/outdoor-level.ts';
import { putAfloat } from './geom/afloat.ts';
import { pinTerrain, solveTerrain } from './geom/terrain.ts';
import { plantingItems } from './geom/planting.ts';
import { wallTop } from './core/wall-top.ts';

export interface BuildOptions {
  /** Reads a model: a path relative to the house file, or "library:<path>" in home-studio's library/. */
  readFile: ReadFile;
  register?: Record<string, unknown> | null; // sizes people entered in the viewer win over the house file
  now?: Date;
  lenient?: boolean;                         // an unknown material id is drawn magenta, not an error (the editor)
  floors?: string[];                         // only these floors' nodes (the editor, after an edit)
  /** What this build may take from the earlier builds of the same house, and leaves for the next (the editor, #784).
   *  Without it everything is made. The model is the same either way (test/perf-work.test.ts). */
  keep?: BuildKeep;
  /** Only the model (`nodes`, `stats`): `twin` and `building` come back empty. The editor's own view shows nothing of
   *  them, and they are a good part of a quick build (the build id reads the whole house, the headroom every stair). */
  modelOnly?: boolean;
  /** Keep the parts of the house that are only planned (`built: false`, #843): the editor's own view. Everything else, the
   *  twin, publish, exports and pictures, is made of the house as built (core/house-parts.ts builtOnly). */
  planned?: boolean;
}

/** site.context (#406): the neighbours' footprints from the GeoJSON file next to the house, in model metres, for the
 *  viewer. Context only: never part of the model. A file that cannot be read (the editor without the folder) or a house
 *  without site.geo gives none, with a console note. `radius`: metres from site.geo's point (default 300). */
export async function neighbours(house: House, readFile: ReadFile, radius?: number): Promise<ContextBuilding[] | null> {
  const { context, geo, plot } = house.site;
  if (!context) return null;
  if (!geo) { console.warn(`site.context ${context}: needs site.geo to place it; left out`); return null; }
  try {
    const list = contextBuildings(JSON.parse(new TextDecoder().decode(await readFile(context))), geo, { plot, radius }), own = house.site.within?.outline;
    return own ? list.filter((b) => !sameBuilding(own, b.p)) : list;      // the building the home is in is drawn round it (#917), not once more
  } catch (e) { console.warn(`site.context ${context}: ${(e as Error).message}; left out`); return null; }
}

/** Door sizes people entered in the viewer's register (mm), by element id, in metres. */
function registerSizes(reg: Record<string, unknown> | null | undefined): Record<string, { width?: number; height?: number }> {
  const out: Record<string, { width?: number; height?: number }> = {};
  const items = (reg && (reg as { items?: Record<string, { size?: Record<string, unknown> }> }).items) || {};
  for (const [k, it] of Object.entries(items)) {
    const sz = (it && it.size) || {};
    const w = sz.width ?? sz.bredd, h = sz.height ?? sz['höjd'];
    const e: { width?: number; height?: number } = {};
    if (typeof w === 'number' && w > 0) e.width = w / 1000;
    if (typeof h === 'number' && h > 0) e.height = h / 1000;
    if (e.width || e.height) out[k] = e;
  }
  return out;
}

/** The errors the geometry build would throw for the structure (floors, roofs and their dormers, outbuildings), without
 *  furniture, lamps, ground, twin or export, so `check` can report them cheaply (#511). Empty when it builds. */
export function structureErrors(house: House): string[] {
  return inEveryState(house, oneStateErrors, (m) => m);
}
function oneStateErrors(house: House): string[] {
  const errors: string[] = [];
  const mats = new Materials(house.materials, true);
  const floors: FloorBuild[] = [];
  try {
    for (let i = 0; i < house.floors.length; i++) {
      const fs = house.floors[i];
      const sl = ceilingOf(fs, house);
      floors.push(buildFloor(fs, house, mats, { ...floorOptions(house, i), ceil: sl?.ceil ?? null, ceilKinks: sl?.kinks,
        ...(sl?.holes ? { ceilHoles: sl.holes } : {}), knee: sl?.knee ?? null, registerSizes: {} }));
    }
  } catch (e) { errors.push((e as Error).message); return errors; }
  try { buildRoofs(house, floors, mats); } catch (e) { errors.push((e as Error).message); }
  try { buildOutbuild(house, mats, floors); } catch (e) { errors.push((e as Error).message); }
  return errors;
}

/** The twin's elements (doors, windows, room floors) without building the rest of the house: what the register's
 *  wishes are keyed by (#396). Throws as the structure build does. */
export function twinElements(house: House): Record<string, unknown>[] {
  house = builtOnly(house);
  const mats = new Materials(house.materials, true);
  const bim: Record<string, FloorBuild['bim']> = {};
  for (let i = 0; i < house.floors.length; i++) {
    const { floor } = bindOverheadDoors(house.floors[i], house);
    const sl = ceilingOf(floor, house);
    const fb = buildFloor(floor, house, mats, { ...floorOptions(house, i), ceil: sl?.ceil ?? null, ceilKinks: sl?.kinks,
      ...(sl?.holes ? { ceilHoles: sl.holes } : {}), knee: sl?.knee ?? null, registerSizes: {} });
    bim[fb.key] = fb.bim;
  }
  return insideAreas(makeElements(bim, house.language || 'en'), house);
}

export async function build(house: House, opts: BuildOptions): Promise<BuildResult> {
  // the one place a planned part is left out of what is made of the house, and else what the parts replace (#935): one state, never both
  house = opts.planned ? plannedHouse(house) : builtOnly(house);
  const ghosts = opts.planned ? plannedWalls(house) : null;   // the editor: planned walls as ghosts of their own (#844)
  if (ghosts) house = ghosts.house;
  const done = pinTerrain(house.site);      // the site is not changed while it is built
  // what every kept result depends on besides its own inputs
  opts.keep?.begin({ materials: house.materials, lenient: !!opts.lenient, defaults: house.defaults, models: house.models, readFile: opts.readFile });
  try { return await buildNow(house, opts, ghosts?.walls); }
  catch (e) {
    // a builder added to a mesh that is kept between builds (stopped before it changed it): rather than an error in
    // the editor or a wrong picture later, everything kept is dropped and the house is built from nothing
    if (!(e instanceof HeldMeshError) || !opts.keep) throw e;
    console.warn(`${e.message}: built again with nothing kept`);
    opts.keep.forget();
    return await buildNow(house, { ...opts, keep: undefined }, ghosts?.walls);
  }
  finally { done(); opts.keep?.end(); }
}

async function buildNow(house: House, opts: BuildOptions, ghosts?: ReadonlyMap<string, Wall[]>): Promise<BuildResult> {
  const mats = new Materials(house.materials, opts.lenient);
  const sizes = registerSizes(opts.register);

  const floors: FloorBuild[] = [];
  for (let i = 0; i < house.floors.length; i++) {
    const { floor: fs, skip } = bindOverheadDoors(house.floors[i], house);
    // under its roof's ceiling (ceilingOf); in the editor from the build before when nothing it is made from changed
    const fb = buildFloorKept(fs, house, mats, { ...floorOptions(house, i), registerSizes: sizes }, opts.keep);
    // a fire's flue goes up to the ceiling over it, which follows the roof on a floor under it (#879)
    const under = fs.furniture.some((it) => HAS_FLUE.has(String(it.type))) ? ceilingOf(fs, house)?.ceil : undefined;
    const ctx: ThingContext = { house, floor: fs, z: fs.z, zBase: 0, ground: false, mats, readFile: opts.readFile, ceiling: under ?? (() => fs.height) };
    for (const it of [...withWorktops(fs.furniture), ...fs.devices]) {   // a kitchen run's worktop as one piece (#944)
      if (isMarker(it) || skip.has(it)) continue;   // a listening position is a plan/CLI annotation (#325), never a 3D object
      const r = await buildThingKept(...putAfloat(house, it, ctx, fs.frame), opts.keep);
      fb.objects.push(...r.nodes);
      if (r.exterior) fb.exterior.push(...r.exterior);
    }
    for (const lp of fs.lamps) {
      const r = buildLampKept(lampInModel(fs, lp), ctx, opts.keep);   // a lamp drawn as a model shines from its shade (#947)
      fb.objects.push(...r.nodes);
      if (r.exterior) fb.exterior.push(...r.exterior);
      fb.twin.lamps.push(...r.twinLamps);
    }
    fb.objects.push(...buildElectrical(fs, mats));   // switches, outlets ... on the walls (#232)
    if (fs.frame) fb.frame = fs.frame;
    for (const w of ghosts?.get(fs.id) ?? []) fb.objects.push(ghostWall(w, fs, mats));
    floors.push(fb);
  }

  // the site belongs to the base floor (the house's lowest at or above ground; a detached building's floors are not the house's, #122)
  const zs = mainFloors(house.floors).map((f) => f.z);
  const above = zs.filter((z) => z >= -1e-6);
  const baseZ = Math.min(...(above.length ? above : zs));
  const bi = Math.max(0, floors.findIndex((f, k) => !house.floors[k].building && Math.abs(f.z - baseZ) < 1e-6));
  const base = floors[bi];
  const below = mainFloors(house.floors).filter((f) => f.z < base.z - 1e-6);
  const ground = buildGround(house, base, below, mats, opts.keep);
  if (ground) base.objects.push(ground);
  addFoundations(house, floors, mats);                // only with `foundation:` blocks (#379, #640)
  // a deck or terrace held at a floor's level belongs to that floor (#524): the floor views below it leave it out, as
  // they leave out that floor's balconies, instead of showing it over what is under it
  for (const n of [...base.objects]) {
    const to = n.extras?.role === 'deck' ? floors.find((f, k) => !house.floors[k].building && f.key === n.extras!.level) : undefined;
    if (to && to !== base) { base.objects.splice(base.objects.indexOf(n), 1); to.objects.push(n); }
  }
  const gctx: ThingContext = { house, floor: house.floors[bi], z: base.z, zBase: house.site.grade - base.z, ground: true, mats, readFile: opts.readFile };
  // the plantings' plants (#254) are grown here, from their seed, and built like garden trees and bushes
  for (const own of [...house.site.outdoor, ...plantingItems(house)]) {
    const it = standing(house, own);          // on the floor it names, when it has no height of its own (#925)
    // on a sloped ground a garden thing stands on the ground at its middle (#155)
    const at = it.at ? it.at.map(Number) : it.rect ? [(Number(it.rect[0]) + Number(it.rect[2])) / 2, (Number(it.rect[1]) + Number(it.rect[3])) / 2] : null;
    const rise = at ? riseAt(house.site, at[0], at[1]) : null;
    const draped = it.type === 'paving' && rise !== null && !it.model && it === own;   // paving drapes on the ground (#180)
    const r = await buildThingKept(...putAfloat(house, it, draped ? { ...gctx, terrain: solveTerrain(house.site) ?? undefined } : rise === null ? gctx : { ...gctx, zBase: gctx.zBase + rise }), opts.keep);
    // a garden thing with `level` is held at that floor like a deck (#682): the floor views below it leave it out
    const held = typeof it.level === 'string' ? floors.find((f, k) => !house.floors[k].building && f.key === it.level) : undefined;
    if (held) for (const n of r.nodes) n.extras = { ...n.extras, role: 'deck', level: it.level };
    (held ?? base).objects.push(...r.nodes);
    if (r.exterior) base.exterior.push(...r.exterior);
  }
  const roofs = buildRoofsKept(house, floors, mats, opts.keep);
  base.exterior.push(...roofs.nodes);
  addChimneyNodes(house, floors, base, mats);        // the chimneys through the floors, above the roof (#859)
  const out = buildOutbuild(house, mats, floors);    // canopy posts and ramps (#122)
  base.exterior.push(...out.exterior);
  base.objects.push(...out.objects);

  let twin: BuildResult['twin'] = {}, building: BuildResult['building'] = {};
  if (!opts.modelOnly) {
    const id = buildId(house);
    const at = (opts.now ?? new Date()).toISOString().replace(/\.\d+Z$/, 'Z');
    // the rain roof for the viewer is worked out from site.roofs in twin.ts (the main roof, `low` from the others)
    const context = await neighbours(house, opts.readFile);
    twin = makeTwin(house, floors, { build: { id, at }, ...(house.site.rain ? { rain: house.site.rain } : {}), ...(context ? { context } : {}) });
    building = makeBuilding(house, floors);
  }
  const shown = opts.floors ? floors.filter((f) => opts.floors!.includes(f.key)) : floors;
  const nodes = floorRoots(shown, new Map(house.floors.filter((f) => f.building).map((f) => [f.id, f.building!] as const)));   // a detached building's floor: site context in every floor view

  // unique object names across the scene, numbered the way Blender numbered them ("Wall upper.001")
  const seen = new Map<string, number>();
  const unique = (n: SceneNode) => {
    const k = seen.get(n.name) ?? 0;
    seen.set(n.name, k + 1);
    if (k) {
      let i = k, name: string;
      do name = `${n.name}.${String(i++).padStart(3, '0')}`; while (seen.has(name));
      seen.set(name, 1);
      n.name = name;
    }
    for (const c of n.children ?? []) unique(c);
  };
  nodes.forEach(unique);

  let triangles = 0, objects = 0;
  const walk = (n: SceneNode) => {
    objects++;
    if (n.mesh) triangles += n.mesh.triangles();
    for (const c of n.children ?? []) walk(c);
  };
  nodes.forEach(walk);
  return { nodes, twin, building, stats: { triangles, objects } };
}

/** house.glb for a build: its asset extras carry twin.json's build {id, at}, so a viewer can tell that the
 *  model and the twin belong together (src/viewer/contract.ts checkPair). */
export function writeHouseGlb(r: BuildResult, opts: { generator?: string } = {}): Uint8Array {
  return writeGlb(r.nodes, { generator: opts.generator ?? 'home-studio', assetExtras: { build: r.twin.build } });
}

/** A planned wall in the editor (#844): a plain block where it will stand, with its src so it is picked and edited as the
 *  wall; the editor draws it pale (extras.planned). Its doors and windows are not cut. */
function ghostWall(w: Wall, f: Floor, mats: Materials): SceneNode {
  const m = new Mesh(), mat = mats.get(w.material, 'wall'), top = wallTop(w, f);
  const extras = { role: 'planned_wall', src: w.src, planned: 1 };
  if (w.angle !== undefined && w.origin && w.length && w.thickness) {
    m.box(0, -w.thickness / 2, w.length, w.thickness / 2, 0, top, mat);
    return { name: 'Planned wall', mesh: m, loc: [w.origin[0], w.origin[1], f.z], rot: w.angle, extras };
  }
  const [x0, y0, x1, y1] = w.rect;
  m.box(x0, y0, x1, y1, f.z, f.z + top, mat);
  return { name: 'Planned wall', mesh: m, extras };
}
