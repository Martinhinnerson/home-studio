// The parts of a house the editor's build takes from the build before (#784, keep.ts, docs/performance.md): a garden
// feature's nodes, a floor's shell, a lamp and the roofs. Each is made from a part of the house that holds only what it
// may read, and that part is what a kept one is compared by: a builder cannot come to depend on something that is not
// compared without the model being wrong in every build, also the first, where test/perf-work.test.ts sees it.

import type { Floor, House, Item, Site, SiteFeature } from '../core/spec.ts';
import type { Materials } from './materials.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import { copyOf, freshNode, holdNodes, trianglesOf, type BuildKeep, type Kept } from './keep.ts';
import { FLAT_ITEMS, buildFeature } from './site-features.ts';
import { buildFloor, type FloorOptions } from './floor.ts';
import { pinView, solveTerrain } from './terrain.ts';
import { ceilingOf, outerBox, roofFloor } from './site.ts';
import { buildLamp } from './lamps.ts';
import { buildRoofs } from './roof.ts';
import { parapetWalls } from './parapet.ts';
import type { ThingContext } from './furniture.ts';

/** What a feature may be made from, and so what a kept one is compared by. A feature is built from a house that
 *  holds only this (`view`), so it cannot depend on anything that is not compared:
 *  - always: the feature itself, how many of its type came before it, the grade, the plot and the solved ground;
 *  - held at a floor's level (also a pond under a deck on posts), or a lawn: every floor's id, level, building and place, its outer walls and its
 *    rooms' outlines (the floors' levels, the rooms under a deck, the house a lawn is cut round);
 *  - a lawn: every feature, the flat garden things and the ramps (all cut out of it);
 *  - a deck on posts (#913): the ponds and lakes (a post over one goes down to its bottom).
 *  Railings (their own, and a deck's) are another part of the code that reads what it needs of the house: those
 *  features are made every time, from the whole house. */
export class FeatureKeep {
  private nodes: Kept<SceneNode[]>;
  private grid: number;
  private floors: Floor[] | null = null;
  private floorsToken = 0;
  private lawn: { features: SiteFeature[]; outdoor: Item[]; ramps: House['site']['ramps']; token: number } | null = null;

  constructor(private house: House, private mats: Materials, private keep: BuildKeep) {
    this.nodes = keep.kind<SceneNode[]>('features');
    this.grid = keep.idOf(house.site.terrain ? solveTerrain(house.site) : null);
  }

  private floorsView(): Floor[] {
    if (!this.floors) {
      this.floors = this.house.floors.map((f) => ({ id: f.id, z: f.z, sill: f.sill, head: f.head, building: f.building, frame: f.frame,
        walls: f.walls.filter((w) => w.outer), rooms: f.rooms.map((r) => ({ points: r.points, rects: r.rects })) }) as unknown as Floor);
      this.floorsToken = this.keep.token('features: floors', this.floors);
    }
    return this.floors;
  }

  private lawnView(): NonNullable<FeatureKeep['lawn']> {
    if (!this.lawn) {
      const site = this.house.site;
      const features = site.features ?? [], outdoor = site.outdoor.filter((it) => FLAT_ITEMS.has(it.type)), ramps = site.ramps;
      this.lawn = { features, outdoor, ramps, token: this.keep.token('features: lawn', [features, outdoor, ramps ?? null]) };
    }
    return this.lawn;
  }

  build(f: SiteFeature, k: number): SceneNode[] {
    const { house } = this, site = house.site;
    if (f.type === 'railing' || f.railing) return buildFeature(house, f, this.mats, k);
    const lawn = f.type === 'lawn' ? this.lawnView() : null;
    const waters = f.type === 'deck' && f.under === 'posts' ? (site.features ?? []).filter((x) => x.type === 'water') : null;
    // a deck at a floor of a flat up in its apartment house is a balcony (#917)
    const aloft = !!f.level && (site.within?.on_floor ?? 0) > 0;
    const floors = lawn || f.level || waters?.some((w) => w.level) ? this.floorsView() : null;
    const inputs = { f, k, grade: site.grade, plot: site.plot, grid: this.grid, floors: floors ? this.floorsToken : 0, lawn: lawn ? lawn.token : 0, ...(f.type === 'water' ? { ground: site.ground } : {}),
      ...(waters ? { waters } : {}), ...(aloft ? { aloft } : {}) };
    const slot = `${f.type}|${f.uid}`;
    let hit = this.nodes.get(slot, inputs);
    if (!hit) {
      const part = { grade: site.grade, plot: site.plot, terrain: site.terrain, ...(f.type === 'water' ? { ground: site.ground } : {}), features: lawn ? lawn.features : waters ? [f, ...waters] : [f], outdoor: lawn ? lawn.outdoor : [],
        ...(lawn && lawn.ramps ? { ramps: lawn.ramps } : {}), ...(aloft ? { within: site.within } : {}) } as Site;
      const made = fromPart(site, part, () => buildFeature({ site: part, floors: floors ?? [] } as unknown as House, f, this.mats, k));
      if (!made) return buildFeature(house, f, this.mats, k);
      hit = this.nodes.put(slot, inputs, made, trianglesOf(made));
      holdNodes(hit);
    }
    return hit.map((n) => freshNode(n));
  }
}

/** `make()` while `part` stands for a part of the site with the site's own ground. Null when it could not be made
 *  from the part: then the caller makes it from the whole house and keeps nothing (an error of the house itself
 *  comes again there; a builder that has come to read more than its part still gives the right model). */
function fromPart<T>(site: Site, part: Site, make: () => T): T | null {
  const done = pinView(site, part);
  try { return make(); } catch { return null; } finally { done(); }
}

/** The floor's build as build.ts asks for it: under its roof's sloping ceiling when it has one. */
function floorBuilt(floor: Floor, house: House, mats: Materials, opts: FloorOptions): FloorBuild {
  const sl = ceilingOf(floor, house);
  return buildFloor(floor, house, mats, { ...opts, ceil: sl?.ceil ?? null, ceilKinks: sl?.kinks, ...(sl?.holes ? { ceilHoles: sl.holes } : {}), knee: sl?.knee ?? null });
}

/** A floor's shell (buildFloor under its ceiling, site.ts ceilingOf), from an earlier build of this house when
 *  everything it is made from is the same: the floor as normalize left it (without its furniture, devices and lamps,
 *  which are built apart), its options (what the floors round it decide: where the façade ends, whether it is the
 *  base floor; door sizes from the viewer), the house's opening styles and language, the grade and the solved ground
 *  its plinth runs down to, and for a floor with a ceiling under the roof: the roofs, and every floor's id, level and
 *  building (which floor a roof sits on). The floor is built from a house that holds only those.
 *  What is handed out is a copy round the kept meshes: the build adds to a floor's lists. */
export function buildFloorKept(floor: Floor, house: House, mats: Materials, opts: FloorOptions, keep?: BuildKeep): FloorBuild {
  if (!keep) return floorBuilt(floor, house, mats, opts);
  const floors = keep.kind<FloorBuild>('floors');
  const site = house.site;
  const shell = { ...floor, furniture: [], devices: [], lamps: [] } as Floor;
  const roofed = floor.ceiling !== null && floor.ceiling !== undefined && (floor.ceiling as unknown) !== false;
  const stack = roofed ? house.floors.map((f) => (f === floor ? shell : { id: f.id, z: f.z, building: f.building } as Floor)) : [];
  const inputs = { floor: shell, opts, styles: house.openingStyles, language: house.language, grade: site.grade,
    grid: keep.idOf(site.terrain ? solveTerrain(site) : null),
    roofs: roofed ? [site.roofs ?? null, stack.map((f) => (f === shell ? f.id : f))] : 0 };
  let hit = floors.get(floor.id, inputs);
  if (!hit) {
    const part = { grade: site.grade, terrain: site.terrain, ...(roofed && site.roofs ? { roofs: site.roofs } : {}) } as Site;
    const made = fromPart(site, part, () => floorBuilt(shell, { site: part, floors: stack, openingStyles: house.openingStyles, language: house.language } as unknown as House, mats, opts));
    if (!made) return floorBuilt(floor, house, mats, opts);
    hit = floors.put(floor.id, inputs, made, trianglesOf(made.objects) + trianglesOf(made.exterior));
    holdNodes(hit.objects);
    holdNodes(hit.exterior);
  }
  return { ...hit, objects: hit.objects.map((n) => freshNode(n)), exterior: hit.exterior.map((n) => freshNode(n)), bim: copyOf(hit.bim), twin: copyOf(hit.twin),
    ...(hit.boxOut ? { boxOut: [...hit.boxOut] as [number, number, number, number] } : {}) };
}

/** buildLamp, from an earlier build when the lamp, its floor's id, level, height and window heads and the grade are the
 *  same (#834). A lamp is made from those alone. Where it is written (`src`) only labels its node, as for furniture. */
export function buildLampKept(lamp: Item, ctx: ThingContext, keep?: BuildKeep): ReturnType<typeof buildLamp> {
  if (!keep || !ctx.floor) return buildLamp(lamp, ctx);
  const lamps = keep.kind<ReturnType<typeof buildLamp>>('lamps');
  const { src, ...rest } = lamp, { id, height, head } = ctx.floor;
  const floor = { id, height, head }, grade = ctx.house.site.grade, label = typeof src === 'string' && src !== '';
  const inputs = { lamp: label ? rest : lamp, label, floor, z: ctx.z, grade }, slot = `${id}|${lamp.kind}|${lamp.at}`;
  let hit = lamps.get(slot, inputs);
  if (!hit) {
    let made: ReturnType<typeof buildLamp>;
    try { made = buildLamp(lamp, { ...ctx, floor: floor as Floor, house: { site: { grade } } as House }); } catch { return buildLamp(lamp, ctx); }
    hit = lamps.put(slot, inputs, made, trianglesOf(made.nodes) + trianglesOf(made.exterior ?? []));
    holdNodes(hit.nodes);
    if (hit.exterior) holdNodes(hit.exterior);
  }
  const again = (list: SceneNode[]) => list.map((n) => freshNode(n, label ? src as string : undefined));
  return { nodes: again(hit.nodes), twinLamps: copyOf(hit.twinLamps), ...(hit.exterior ? { exterior: again(hit.exterior) } : {}) };
}

type Roofs = { nodes: SceneNode[]; own: SceneNode[][]; rain: Record<string, unknown> | null };

/** buildRoofs, from an earlier build when all of this is the same (#834): every roof, the grade, and of every floor its
 *  id, level, height, façade, building and place, the box round its outer walls and its knee height, and the rooms that
 *  reach outside its roofs. The roofs are made
 *  together (they run into each other) and from those alone, so a wall moved inside the house leaves them be. The roofs
 *  of a building with a place of its own go to its floor, as buildRoofs puts them there. */
export function buildRoofsKept(house: House, built: FloorBuild[], mats: Materials, keep?: BuildKeep): ReturnType<typeof buildRoofs> {
  const roofs = house.site.roofs ?? [];
  if (!keep || !roofs.length) return buildRoofs(house, built, mats);
  const kind = keep.kind<Roofs>('roofs'), site = { roofs, grade: house.site.grade } as Site;
  // a dormer on the wall line reads the straight outer walls under it (dormer.ts, wallUnder): only those, and only what it reads
  const outer = (f: Floor) => f.walls.filter((w) => w.outer && w.angle == null && !w.arc).map((w) => ({ outer: true, horiz: w.horiz, rect: w.rect }));
  // a parapet is the walls carried up (#881): what it reads of them is all in parapetWalls()
  const walls = roofs.some((r) => r.parapet) ? parapetWalls : outer;
  const solar = roofs.some((r) => r.solar?.length);                 // solar panels keep clear of the chimneys (solar.ts)
  const floors = house.floors.map((f) => ({ id: f.id, z: f.z, height: f.height, facade: f.facade, building: f.building, frame: f.frame, walls: walls(f), ...(solar && f.chimneys ? { chimneys: f.chimneys } : {}) }) as unknown as Floor);
  const shells = built.map((b, i) => {
    const boxOut = b.boxOut ?? outerBox(house.floors[i]!) ?? undefined;
    // a downpipe stands outside its roof's walls and is left out inside a room (#918): only rooms that reach out there count
    const on = roofs.filter((r) => roofFloor(r, house) === house.floors[i]);
    const rooms = on.length ? (b.bim?.rooms ?? []).filter((m) => on.some((r) => {
      const q = r.outline ? null : r.rect ?? boxOut;
      return !q || (m.points?.length ? m.points.some(([x, y]) => x < q[0] || x > q[2] || y < q[1] || y > q[3]) : m.rects.some((v) => v[0] < q[0] || v[2] > q[2] || v[1] < q[1] || v[3] > q[3]));
    })).map((m) => ({ rects: m.rects, ...(m.points?.length ? { points: m.points } : {}) })) : [];
    return { key: b.key, boxOut, knee: b.knee, ...(rooms.length ? { bim: { rooms } } : {}) };
  });
  const inputs = { site, floors, shells };
  let hit = kind.get('', inputs);
  if (!hit) {
    const own = shells.map((b) => ({ ...b, exterior: [] as SceneNode[] }) as unknown as FloorBuild);
    let made: ReturnType<typeof buildRoofs>;
    try { made = buildRoofs({ site, floors } as unknown as House, own, mats); } catch { return buildRoofs(house, built, mats); }
    const all = { ...made, own: own.map((b) => b.exterior) };
    hit = kind.put('', inputs, all, [all.nodes, ...all.own].reduce((n, list) => n + trianglesOf(list), 0));
    for (const list of [hit.nodes, ...hit.own]) holdNodes(list);
  }
  hit.own.forEach((list, i) => built[i]!.exterior.push(...list.map((n) => freshNode(n))));
  return { nodes: hit.nodes.map((n) => freshNode(n)), rain: hit.rain && copyOf(hit.rain) };
}
