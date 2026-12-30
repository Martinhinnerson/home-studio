// One floor of the house: walls with windows and doors (outer walls carry the façade on their
// outside face), door leaves, rooms, stairs and a sloping ceiling, built from a normalized floor.
// A port of ha-home-studio the old Blender builder's blender/floor.py (and the parts of run.py that set
// a floor up): the same object names, extras and geometry, so the Home Assistant card reads it as before.
//
// Like a plan drawing, the card shows each floor with its walls cut at `cut` (1.25 m): the walls'
// lower parts are the objects "Walls" and "Walls outside" with a dark cap on top. What is above the
// cut (the rest of the walls, the upper halves of windows) are separate objects with the extra
// `upper` (1: may fade, 2: never fades), which the card shows when walls are whole and in first
// person. The outer walls with their façade, the windows and the outer doors are the floor's shell
// (`shell` = 1): the card shows them for floors it doesn't draw.
//
// A wall's finish (plaster, paint, tiles, skirting, casings, linings, the façade, the plinth) is a
// property of the wall: it is built into the wall's own objects, never an object of its own.
//
// Node meshes are relative to the floor's level: every node's loc z is the floor's z.

import { lenText } from '../core/display-units.ts';
import type { Covering, Door, FinishBand, Floor, House, Side, Wall, Well } from '../core/spec.ts';
import type { BimFloor, BimWall, FloorBuild, SceneNode } from './scene.ts';
import { faceNormal, Mesh, type V2, type V3 } from './mesh.ts';
import { cutMesh } from './block-solid.ts';
import type { Material, Materials } from './materials.ts';
import { editNew, roundedBox, snapshot, type Snapshot } from './floor-mesh.ts';
import { between, clipOutline, cutAt, inset } from './opening-shapes.ts';
import { buildCovering, coverPlace } from './coverings.ts';
import { doorFrame, foldPanel, LEAF_HALF, slidePanels } from './door-forms.ts';
import { doorLeaf, doorTransom, lookupStyle, sideLightBoxes, type StyleBox, transomBoxes, windowBoxes, type DoorStyle, type OpeningStyle, type Transom, type WindowStyle } from './opening-styles.ts';
import { ROOM_FLOOR } from '../core/normalize.ts';
import { bar, minusRects } from './roof-faces.ts';
import { stairLayout, treadThickness } from './stair-layout.ts';
import { railStops, STAIR_RAIL_HEIGHT, type RunPart } from './stair-railing.ts';
import { slopedRailing, splitAt } from './site-features.ts';
import { cutWells, minusWells, onRoomFloor, wellRail } from './stairwell.ts';
import { baseSlabRects } from './base-slab.ts';
import { butted } from './butt.ts';
import { outerLeft, outerSide } from './outer-side.ts';
import { ARC_TOL, arcFrame, arcLocal, arcPoint, arcPolyline, arcStations, wallEnds } from './arc.ts';
import { bendMesh } from './arc-mesh.ts';
import { ceilingFaces, ceilingMesh, UNDER } from './ceiling-finish.ts';
import { buildupRegions, layerExtras, layerMesh } from './buildup.ts';
import { balconyMeshes } from './balcony.ts';
import { stackOf, floorOver, SLAB_MAX, baseLevel } from '../core/outbuild.ts';
import { plinthGround } from './terrain-mesh.ts';
import { boardSolid, cornerBoards, type CornerBoard } from './corner-boards.ts';
import { roofsAgainst, type RoofFoot } from './roof.ts';

export interface FloorOptions {
  flushAbove?: boolean;   // a floor above has its level at this one's top: its walking surface is flush with the wall tops (#491)
  skinTop: number;        // how high the façade reaches: the next floor's level minus this one's (up to SLAB_MAX over the ceiling), or its height
  isBase: boolean;        // the lowest floor at or above ground
  plinth: boolean;        // its façade runs down to the garden as a plinth
  openCrawl?: boolean;    // on piers (#639): the plinth is not built, the crawl space stays open (drawings keep it)
  ceil?: ((x: number, y: number) => number) | null;   // a sloping ceiling
  lid?: { under: number; wells: Well[] };   // the floor above, for ceilings with a material (#892): its underside over this floor's level, and its openings
  ceilKinks?: [number[], number[]];
  ceilHoles?: { rect: [number, number, number, number]; top: (x: number, y: number) => number }[];   // under roof windows (#202)
  knee?: number | null;
  corners?: CornerBoard[];   // the boards on its facade's corners (#885), when it has any
  registerSizes?: Record<string, { width?: number; height?: number }>;   // door sizes from the viewer, by element id
  /** Where a lower roof stands against an outer wall from outside (#921, roof.ts roofsAgainst): there the façade and
   *  the trims outside start over its top. What the roofs decide of this floor, so a kept floor is compared by it. */
  underRoof?: RoofFoot[];
}

export const UPPER_FADES = 1, UPPER_STAYS = 2;
/** Parts above the cut start this far above it (the card lowers walls from a hair above the cut;
 *  at the cut itself they would flicker against the cap). */
export const LIFT = 0.006;
/** The parts of walls and trims above the cut reach this far into the part below: meeting exactly
 *  at the cut left hairline cracks, seen as a dark seam. */
export const OVERLAP = 0.003;
/** Thickness of the room floor slab laid under each floor's level (see rooms()). */
export const FLOOR_SLAB = 0.04;

/** What would lie in the same plane as something else in sight stops this short of it: two faces in one plane flicker
 *  through each other when one walks (#992). */
const HAIR = 0.002;

/** The play between a door leaf's top and the frame over it. */
export const LEAF_PLAY = 0.003;

/** What a door leaf is called in the house's language. */
export const DOOR_WORD: Record<string, string> = { sv: 'Dörr' };

type Kind = 'window' | 'door' | 'open';
interface Op { a: number; b: number; kind: Kind; sill?: number; head?: number; frame?: boolean; shape?: string; outline?: V2[]; style?: string; covering?: Covering; pocket?: 'a' | 'b'; side_lights?: { a?: number; b?: number; bar: number };
  /** The stretch of a door's hole its leaf hangs in, and the leaf's top (#900): the frame comes down to it. */
  leaf?: { a: number; b: number; top: number } }
/** A wall as the builder works on it: a copy (the mitre shortens it), with its mitred ends. */
type W = Omit<Wall, 'rect'> & { rect: [number, number, number, number]; mitre: [number | null, number | null] };
type Ceil = (x: number, y: number) => number;

/** A mesh being built, with the object's name and extras (Mesh in floor.py). */
class Part {
  mesh = new Mesh();
  constructor(public name: string, public src?: string) {}
  get size(): number { return this.mesh.triangles(); }
}

/** A stair's parts as two objects cut at the floor's view height `at`, as the walls are: what is
 *  below it (always shown) and what is above (extras upper: shown with whole walls and from outside). */
class Cut {
  constructor(public low: Part, public up: Part, public at: number) {}
  box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, m: Material): void {
    if (z1 <= this.at + 1e-6) this.low.mesh.box(x0, y0, x1, y1, z0, z1, m);
    else if (z0 >= this.at - 1e-6) this.up.mesh.box(x0, y0, x1, y1, z0, z1, m);
    else {
      this.low.mesh.box(x0, y0, x1, y1, z0, this.at, m);
      this.up.mesh.box(x0, y0, x1, y1, this.at - OVERLAP, z1, m);
    }
  }
  /** A flat outline from z0 to z1 (a wedge step), cut as a box is. */
  slab(p: V2[], z0: number, z1: number, m: Material): void {
    if (z1 <= this.at + 1e-6) this.low.mesh.slab(p, z0, z1, m);
    else if (z0 >= this.at - 1e-6) this.up.mesh.slab(p, z0, z1, m);
    else {
      this.low.mesh.slab(p, z0, this.at, m);
      this.up.mesh.slab(p, this.at - OVERLAP, z1, m);
    }
  }
  /** An upright pole, cut the same way. */
  cyl(x: number, y: number, r: number, z0: number, z1: number, m: Material): void {
    if (z0 < this.at) this.low.mesh.cyl(x, y, r, z0, Math.min(z1, this.at), m);
    if (z1 > this.at) this.up.mesh.cyl(x, y, r, Math.max(z0, this.at - OVERLAP), z1, m);
  }
  /** A bar from p to q, cut where it crosses the height. */
  bar(p: V3, q: V3, r: number, m: Material): void {
    const H = this.at;
    if (Math.max(p[2], q[2]) <= H) return bar(this.low.mesh, p, q, r, m);
    if (Math.min(p[2], q[2]) >= H) return bar(this.up.mesh, p, q, r, m);
    const t = (H - p[2]) / (q[2] - p[2]);
    const c: V3 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, H];
    const [lo, hi] = p[2] < H ? [p, q] : [q, p];
    bar(this.low.mesh, lo, c, r, m);
    bar(this.up.mesh, c, hi, r, m);
  }
}

/** The options run.py gives floor `i` of a house (without a sloping ceiling: that is the roof's,
 *  src/geom/site.ts). */
export function floorOptions(house: House, i: number): FloorOptions {
  const fs = house.floors[i];
  const zs = stackOf(house.floors, fs).map((f) => f.z).sort((a, b) => a - b);   // its own building's floors (#122)
  const baseZ = baseLevel(house.floors, fs, house.site.grade);
  const above = zs.filter((z) => z > fs.z + 1e-6);
  const isBase = Math.abs(fs.z - baseZ) < 1e-6;
  // only for rooms whose ceiling has a material (#892): what lies over them
  const lid = fs.rooms.some((r) => r.ceiling) ? floorOver(house.floors, fs) : undefined;
  // the floor the façade goes up to: the one over this one, else (a split level beside it) the next one up
  const next = floorOver(house.floors, fs)?.z ?? above[0];
  // the façade reaches the next floor across a floor structure; over a wider gap it stops at the ceiling (#775)
  const skinTop = next !== undefined && next - fs.z - fs.height <= SLAB_MAX + 1e-3 ? next - fs.z : fs.height;
  const corners = fs.walls.some((w) => w.corners) ? cornerBoards(house, i, skinTop) : [];
  const underRoof = roofsAgainst(house, fs);
  return {
    flushAbove: above.length > 0 && Math.abs(above[0] - fs.z - fs.height) < 1e-3,
    skinTop,
    isBase,
    // the base floor's façade runs down to the garden as a plinth, unless a basement has a façade of its own
    // (none for a home up in an apartment house: the storey below is someone else's, #917)
    plinth: isBase && !(!fs.building && house.site.within && house.site.within.on_floor > 0) && !stackOf(house.floors, fs).some((o) => o.z < fs.z - 1e-6 && !!o.facade),
    openCrawl: (fs.building ? house.buildingFoundations?.[fs.building] : house.foundation)?.type === 'piers',
    ...(corners.length ? { corners } : {}),
    ...(underRoof.length ? { underRoof } : {}),
    ...(lid ? { lid: { under: lid.z - fs.z - FLOOR_SLAB, wells: lid.wells ?? [] } } : {}),
  };
}

export function buildFloor(floor: Floor, house: House, mats: Materials, opts: FloorOptions): FloorBuild {
  return new FloorBuilder(floor, house, mats, opts).build();
}

type Rect4 = [number, number, number, number];

/** A wall's finish bands for the exports (building.json, twin.json): per face, copied, empty ones left out. */
function bandsOut(w: { bands?: Partial<Record<string, FinishBand[]>> }): Pick<BimWall, 'bands'> {
  const out: NonNullable<BimWall['bands']> = {};
  for (const [side, list] of Object.entries(w.bands ?? {})) if (list?.length) out[side] = list.map((b) => ({ ...b }));
  return Object.keys(out).length ? { bands: out } : {};
}

class FloorBuilder {
  key: string; Z: number; H: number; FULL: number; SILL: number; HEAD: number; DOOR_H: number;
  walls: W[];
  objects: SceneNode[] = [];
  outside: SceneNode[] = [];
  ceil: Ceil | null;
  boxOut: [number, number, number, number] | undefined;
  bim: BimFloor;
  twin: FloorBuild['twin'] = { rooms: [], motion: [], leaks: [], lamps: [], power: [] };
  m_wall: Material; m_cap: Material; m_frame: Material; m_glass: Material;
  W!: Part; WO: Part | null = null; F!: Part; G!: Part; FU: Part | null = null; GU: Part | null = null;
  uppersPending: SceneNode[] = [];
  /** The top of each door's hole. */
  private heads = new Map<Door, number>();
  /** Where the wall being built is cut into pieces, so each band of its finish has faces of its own
   *  (along its axis, and heights); empty for a wall without bands. */
  cuts: { u: number[]; z: number[] } = { u: [], z: [] };

  constructor(public s: Floor, public house: House, public M: Materials, public o: FloorOptions) {
    this.key = s.id; this.Z = s.z;
    this.H = s.cut; this.FULL = s.height;
    this.SILL = s.sill; this.HEAD = s.head; this.DOOR_H = s.door_height;
    this.ceil = o.ceil ?? null;
    this.walls = butted(s.walls).map((w) => ({ ...w, rect: [...w.rect] as W['rect'], ops: w.ops.map((op) => ({ ...op })), mitre: [null, null] }));
    for (const d of s.doors) this.hang(d);
    this.bim = { z: this.Z, ceiling: this.FULL, sloped: false, sill: this.SILL, head: this.HEAD, door_h: this.DOOR_H, walls: [], doors: [], rooms: [] };
    this.m_wall = M.get('wall'); this.m_cap = M.get('wall_cap'); this.m_frame = M.get('frame'); this.m_glass = M.get('glass');
  }

  /** Finds the opening a door's leaf hangs in and notes there how high the leaf goes (#900). */
  private hang(d: Door): void {
    const w = this.walls.find((o) => d.src.startsWith(`${o.src}.openings[`));
    if (!w) return;
    const m: V2 = [(d.hinge[0] + d.free[0]) / 2, (d.hinge[1] + d.free[1]) / 2], r = rad(w.angle ?? 0);
    const u = w.arc ? arcLocal(w.arc, m).u : w.angle != null ? (m[0] - w.origin![0]) * Math.cos(r) + (m[1] - w.origin![1]) * Math.sin(r) : m[w.horiz ? 0 : 1];
    const op = w.ops.find((o) => o.kind === 'door' && o.a < u && u < o.b) as Op | undefined;
    if (!op) return;
    this.heads.set(d, op.head ?? this.HEAD);
    const { a, b, bar } = op.side_lights ?? { bar: 0 };
    op.leaf = { a: a ? op.a + a + bar : op.a, b: b ? op.b - b - bar : op.b, top: this.leafTop(d).fullH };
  }

  /** A door leaf's full height, under its style's transom when that is built. */
  private leafTop(d: Door): { fullH: number; tr: Transom | undefined } {
    const st = d.style ? lookupStyle(d.style, this.house.openingStyles) : undefined, tr = this.doorTransom(st, this.heads.get(d));
    const height = this.o.registerSizes?.[d.element ?? 'door:' + doorSlug(d.name)]?.height ?? d.height;
    return { fullH: height - (tr ? tr.height + tr.bar : 0), tr };   // a transom takes its share off the leaf
  }

  build(): FloorBuild {
    this.buildShell();
    this.buildCeiling();
    this.rooms();
    this.stairs();
    this.boundRailings();
    this.balconies();
    this.blocks();
    this.wells();
    this.sensors();
    this.bim.name = this.s.name;
    this.headroom();
    return {
      key: this.key, z: this.Z, objects: this.objects, exterior: this.outside, bim: this.bim, twin: this.twin,
      ...(this.boxOut ? { boxOut: this.boxOut } : {}),
      knee: this.o.knee ?? null, ceil: this.ceil,
    };
  }

  /** Makes the object (Mesh.done): placed at loc (z above the floor), turned rot degrees. */
  done(p: Part, props: Record<string, unknown> = {}, loc: V3 = [0, 0, 0], rot = 0): SceneNode {
    const extras: Record<string, unknown> = {};
    if (p.src) extras.src = p.src;
    for (const [k, v] of Object.entries(props)) if (v !== null && v !== undefined) extras[k] = v;
    const node: SceneNode = { name: p.name, loc: [loc[0], loc[1], loc[2] + this.Z], extras };
    if (rot) node.rot = rot;
    if (!p.mesh.empty) node.mesh = p.mesh;
    this.objects.push(node);
    return node;
  }

  // ---------------------------------------------------------------- walls
  buildShell(): void {
    const outer = this.walls.filter((w) => w.outer);
    if (outer.length) {
      this.boxOut = [Math.min(...outer.map((w) => w.rect[0])), Math.min(...outer.map((w) => w.rect[1])),
                     Math.max(...outer.map((w) => w.rect[2])), Math.max(...outer.map((w) => w.rect[3]))];
    }
    this.W = new Part('Walls');
    this.F = new Part('Window frames');
    this.G = new Part('Window glass');
    this.mitre();
    for (const w of this.walls) this.wall(w);
    for (const d of this.s.doors) if (d.form) this.formDoor(d); else this.door(d);
    const locks = this.s.doors.filter((d) => d.lock).map((d) => ({ entity: d.lock, name: d.name, element: d.element ?? 'door:' + doorSlug(d.name),
      point: [round((d.hinge[0] + d.free[0]) / 2, 3), round((d.hinge[1] + d.free[1]) / 2, 3), round(this.Z + d.height, 3)], ...(d.entity ? { contact: d.entity } : {}) }));
    // the contacts of its windows: a door's is on its leaf, a window has no part of its own that moves
    const contacts = this.walls.flatMap((w) => w.ops.filter((o) => o.entity).map((o) => {
      const u = (o.a + o.b) / 2, r = rad(w.angle ?? 0), [x0, y0, x1, y1] = w.rect;
      const [x, y] = w.arc ? arcPoint(w.arc, u) : w.angle != null ? [w.origin![0] + u * Math.cos(r), w.origin![1] + u * Math.sin(r)] : w.horiz ? [u, (y0 + y1) / 2] : [(x0 + x1) / 2, u];
      return { entity: o.entity!, point: [round(x, 3), round(y, 3), round(this.Z + (o.head ?? this.HEAD), 3)] };
    })).filter((c, i, all) => all.findIndex((x) => x.entity === c.entity) === i);
    if (contacts.length) this.twin.contacts = contacts;
    if (locks.length) this.twin.locks = locks;       // #970, additive
    this.done(this.W, { role: 'walls' });
    if (this.WO) this.done(this.WO, { role: 'walls', shell: 1 });
    this.done(this.F, { role: 'window', shell: 1 });
    this.done(this.G, { role: 'window', shell: 1 });
    this.cornerBoards();
    for (const b of [this.FU, this.GU]) if (b) this.done(b, { upper: UPPER_STAYS, role: 'window', shell: 1 });
    this.coverings();
  }

  /** The boards on the façade's corners (#885, corner-boards.ts), below and above the cut as the façade they are on. */
  private cornerBoards(): void {
    if (!this.o.corners) return;
    const low = new Part('Corner boards'), up = new Part('Corner boards upper'), H = this.H;
    for (const b of this.o.corners) {
      const m = this.M.get(b.material);
      if (b.z0 < H) boardSolid(low.mesh, b, m, -Infinity, H, this.m_cap);
      if (Math.max(...b.top) > H) boardSolid(up.mesh, b, m, H - OVERLAP);
    }
    if (low.size) this.done(low, { role: 'walls', shell: 1, part: 'corner_boards' });
    if (up.size) this.done(up, { upper: UPPER_FADES, role: 'wall_upper', shell: 1, part: 'corner_boards' });
  }

  /** The windows' blinds, curtains and shutters (#479), each its own object so the viewer can move it.
   *  One that reaches above the cut counts as a window part there: shown with whole walls. */
  coverings(): void {
    let k = 0;
    for (const w of this.walls) for (const op of this.ops(w, w.angle == null)) {
      if (!op.covering) continue;
      const sill = op.sill ?? this.SILL, head = op.head ?? this.HEAD;
      this.objects.push(buildCovering({
        covering: op.covering, place: coverPlace(this.s, w, op), sill, head, z: this.Z, M: this.M, name: `Covering ${this.key} ${++k}`,
        extras: { role: 'window', src: w.src, ...(head > this.H ? { upper: UPPER_STAYS } : {}), ...(w.outer ? { shell: 1 } : {}) },
      }));
    }
  }

  /** A box from a to b along a wall (v0..v1 across it), from z0 to z1, cut off under a sloping
   *  ceiling: where the ceiling comes lower, the piece is a profile that follows it.
   *  openBottom: without its underside (an upper part standing on the cut). */
  piece(bld: Part, horiz: boolean, a: number, b: number, v0: number, v1: number, z0: number, z1: number,
        m: Material, top: Material | null = null, openBottom = false): void {
    if (b - a < 1e-4 || z1 - z0 < 1e-4) return;
    // a wall with finish bands: in pieces at the bands' edges (only the top piece keeps the cut's cap)
    const cu = this.cuts.u.filter((u) => u > a + 1e-4 && u < b - 1e-4);
    const cz = this.cuts.z.filter((z) => z > z0 + 1e-4 && z < z1 - 1e-4);
    if (cu.length || cz.length) {
      const saved = this.cuts;
      this.cuts = { u: [], z: [] };
      try {
        const ua = [a, ...cu, b], za = [z0, ...cz, z1];
        for (let i = 0; i + 1 < ua.length; i++) {
          for (let j = 0; j + 1 < za.length; j++) {
            this.piece(bld, horiz, ua[i], ua[i + 1], v0, v1, za[j], za[j + 1], m, j + 2 === za.length ? top : null, openBottom && j === 0);
          }
        }
      } finally { this.cuts = saved; }
      return;
    }
    if (openBottom) {
      const before = snapshot(bld.mesh);
      this.piece(bld, horiz, a, b, v0, v1, z0 - OVERLAP, z1, m, top);
      editNew(bld.mesh, before, (t) => (t.n[2] < -0.9 ? null : undefined));
      return;
    }
    const box = () => (horiz ? bld.mesh.box(a, v0, b, v1, z0, z1, m, top) : bld.mesh.box(v0, a, v1, b, z0, z1, m, top));
    const ceil = this.ceil;
    if (!ceil) return box();
    const c = (v0 + v1) / 2;
    const f = horiz ? (u: number) => ceil(u, c) : (u: number) => ceil(c, u);
    const n = Math.max(1, Math.ceil((b - a) / 0.05));
    const us = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
    const tops = us.map((u) => Math.min(z1, f(u)));
    // under a slope that runs across the wall (an outer wall under the eaves) its top follows the slope from face to
    // face: level at the height in its middle, a steep roof's underside would cut its outer half (#877)
    // (only a true slope steeper than 45°: under an ordinary pitch the roof's thickness hides the outer
    // half's top, and a ceiling that steps up into a dormer is no slope)
    const raw = [v0, v1, c].map((v) => us.map((u) => (horiz ? ceil(u, v) : ceil(v, u))));
    const across = raw.slice(0, 2).map((r) => r.map((z) => Math.min(z1, z)));
    const steep = (k: number) => Math.abs(raw[0][k] - raw[1][k]) > 1.01 * Math.abs(v1 - v0)
      && Math.abs(raw[2][k] - (raw[0][k] + raw[1][k]) / 2) < 0.01;
    if (us.some((_, k) => steep(k))) {
      if (Math.max(...across[0], ...across[1]) <= z0 + 1e-4) return;
      if (Math.min(...across[0], ...across[1]) >= z1 - 1e-6) return box();
      return this.slopedPiece(bld, horiz, us, v0, v1, z0, across, m, top);
    }
    if (Math.min(...tops) >= z1 - 1e-6) return box();
    if (Math.max(...tops) <= z0 + 1e-4) return;
    // only the runs where the ceiling leaves it some height: a run cut down to nothing would leave a
    // flat face on z0 (showing as a strip above the roof)
    let i = 0;
    while (i < n) {
      if (Math.max(tops[i], tops[i + 1]) <= z0 + 1e-4) { i++; continue; }
      let j = i;
      while (j < n && Math.max(tops[j], tops[j + 1]) > z0 + 1e-4) j++;
      const ru = us.slice(i, j + 1), rt = tops.slice(i, j + 1);
      // its ends where the ceiling comes down to z0, not at the sample before: under a slope steeper than 2 in 1 the
      // sample could be out by more than the roof is thick
      const cross = (k: number, l: number) => { if (rt[k] < z0 && rt[l] > z0 + 0.1) { ru[k] = ru[k] + ((z0 - rt[k]) / (rt[l] - rt[k])) * (ru[l] - ru[k]); rt[k] = z0; } };
      cross(0, 1);
      cross(rt.length - 1, rt.length - 2);
      const keep = [0];
      for (let k = 1; k < ru.length - 1; k++) if (Math.abs((rt[k + 1] - rt[k]) - (rt[k] - rt[k - 1])) > 1e-6) keep.push(k);
      keep.push(ru.length - 1);
      const pts: V2[] = [[ru[0], z0], [ru[ru.length - 1], z0], ...[...keep].reverse().map((k) => [ru[k], Math.max(z0, rt[k])] as V2)];
      bld.mesh.prism(pts, v0, v1, m, horiz ? 'y' : 'x', top);
      i = j;
    }
  }

  /** A wall piece whose top runs at tops[0] on its face at v0 and tops[1] on its face at v1 (at us along it), from z0
   *  up; only the runs where it has some height. */
  slopedPiece(bld: Part, horiz: boolean, us: number[], v0: number, v1: number, z0: number, tops: number[][], m: Material, top: Material | null): void {
    const P = (u: number, v: number, z: number): V3 => (horiz ? [u, v, z] : [v, u, z]);
    const n = us.length - 1, sv = Math.sign(v1 - v0) || 1;
    const tri = (pts: V3[], want: V3, mat: Material) => {
      const nn = faceNormal(pts);
      if (nn[0] === 0 && nn[1] === 0 && nn[2] === 0) return;
      bld.mesh.face(nn[0] * want[0] + nn[1] * want[1] + nn[2] * want[2] < 0 ? [...pts].reverse() : pts, mat);
    };
    const quad = (q: V3[], want: V3, mat: Material) => { tri([q[0], q[1], q[2]], want, mat); tri([q[0], q[2], q[3]], want, mat); };
    const dirU: V3 = P(1, 0, 0), dirV: V3 = P(0, sv, 0);
    const neg = (d: V3): V3 => [-d[0], -d[1], -d[2]];
    // at each sample the piece's two faces: where they stand across (a face whose top is under z0 moves in to where
    // the top comes down to z0) and how high they reach
    const at = us.map((_, k) => {
      const [t0, t1] = [tops[0][k], tops[1][k]];
      const v = (t: number, o: number, vt: number, vo: number) => (t >= z0 || o <= z0 ? vt : vt + ((z0 - t) / (o - t)) * (vo - vt));
      return { a: v(t0, t1, v0, v1), b: v(t1, t0, v1, v0), ha: Math.max(z0, t0), hb: Math.max(z0, t1) };
    });
    const high = (k: number) => Math.max(tops[0][k], tops[1][k], tops[0][k + 1], tops[1][k + 1]) > z0 + 1e-4;
    let i = 0;
    while (i < n) {
      if (!high(i)) { i++; continue; }
      let j = i;
      while (j < n && high(j)) j++;
      for (let k = i; k < j; k++) {
        const [p, q] = [at[k], at[k + 1]], [ua, ub] = [us[k], us[k + 1]];
        const a0 = P(ua, p.a, p.ha), b0 = P(ub, q.a, q.ha), a1 = P(ua, p.b, p.hb), b1 = P(ub, q.b, q.hb);
        quad([a0, b0, b1, a1], [0, 0, 1], top ?? m);
        quad([P(ua, p.a, z0), P(ub, q.a, z0), P(ub, q.b, z0), P(ua, p.b, z0)], [0, 0, -1], m);
        quad([P(ua, p.a, z0), P(ub, q.a, z0), b0, a0], neg(dirV), m);
        quad([P(ua, p.b, z0), P(ub, q.b, z0), b1, a1], dirV, m);
      }
      for (const [k, d] of [[i, neg(dirU)], [j, dirU]] as [number, V3][]) {
        const e = at[k];
        quad([P(us[k], e.a, z0), P(us[k], e.b, z0), P(us[k], e.b, e.hb), P(us[k], e.a, e.ha)], d, m);
      }
      i = j;
    }
  }

  /** The sloping ceiling's surface (first person shows it; extras ceiling=1), and "Ceiling low". */
  buildCeiling(): void {
    const ceil = this.ceil;
    if (!ceil || !this.boxOut) return this.finishCeilings(null);
    const [x0, y0, x1, y1] = this.boxOut;
    const [kx, ky] = this.o.ceilKinks ?? [[], []];
    const grid = (a: number, b: number, ks: number[]): number[] => {
      const s = new Set<number>();
      for (let i = 0; i <= 40; i++) s.add(round(a + ((b - a) * i) / 40, 4));
      for (const k of ks) if (a < k && k < b) s.add(round(k, 4));
      return [...s].sort((p, q) => p - q);
    };
    const xs = grid(x0, x1, kx), ys = grid(y0, y1, ky);
    const verts: V3[] = [], faces: number[][] = [];
    for (const y of ys) for (const x of xs) verts.push([x, y, ceil(x, y) - 0.005]);
    const nx = xs.length;
    const holes = this.o.ceilHoles ?? [];
    const inHole = (x: number, y: number) => holes.some(({ rect: q }) => q[0] < x && x < q[2] && q[1] < y && y < q[3]);
    for (let j = 0; j < ys.length - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        if (holes.length && inHole((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)) continue;   // open under a roof window
        faces.push([j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i]);
      }
    }
    const b = new Part('Ceiling');
    b.mesh.surface(verts, faces.map((f) => [...f].reverse()), this.M.get('ceiling'));     // facing down
    for (const h of holes) this.ceilingWell(b.mesh, h.rect, ceil, h.top);
    this.done(b, { upper: UPPER_FADES, ceiling: 1, role: 'ceiling' });
    this.finishCeilings({ verts, faces });
    this.bim.sloped = true;
    // Where the slope comes down below the cut (by low knee walls), the floor views show the roof's
    // underside there: that part on its own, from both sides, and not hidden with the upper parts
    const H = this.H, cnt = (a: number, b: number) => Math.max(1, pyRound((b - a) / 0.05));
    const lx = Array.from({ length: cnt(x0, x1) + 1 }, (_, i) => x0 + ((x1 - x0) * i) / cnt(x0, x1));
    const ly = Array.from({ length: cnt(y0, y1) + 1 }, (_, j) => y0 + ((y1 - y0) * j) / cnt(y0, y1));
    const lv: V3[] = [], lf: number[][] = [];
    for (let j = 0; j < ly.length - 1; j++) {
      for (let i = 0; i < lx.length - 1; i++) {
        const cs: V2[] = [[lx[i], ly[j]], [lx[i + 1], ly[j]], [lx[i + 1], ly[j + 1]], [lx[i], ly[j + 1]]];
        const zs = cs.map(([x, y]) => ceil(x, y));
        const mx = (cs[0][0] + cs[2][0]) / 2, my = (cs[0][1] + cs[2][1]) / 2;
        const inWall = this.walls.some((w) => w.angle == null &&
          w.rect[0] - 0.05 <= mx && mx <= w.rect[2] + 0.05 && w.rect[1] - 0.05 <= my && my <= w.rect[3] + 0.05);
        if (Math.max(...zs) < H - 1e-4 && !inWall && !(holes.length && inHole(mx, my))) {          // not in (or just over) a wall, where it met the roof
          lf.push([lv.length, lv.length + 1, lv.length + 2, lv.length + 3]);
          cs.forEach(([x, y], k) => lv.push([x, y, zs[k]]));
        }
      }
    }
    if (lf.length) {
      const lo = new Part('Ceiling low');
      lo.mesh.surface(lv, lf.map((f) => [...f].reverse()), this.M.get('ceiling'));     // from below
      lo.mesh.surface(lv, lf, this.M.get('ceiling'));                                    // and from above
      this.done(lo, { role: 'ceiling_low' });
    }
  }

  /** The rooms' ceilings with a material of their own (#892), under the plain one. A flat ceiling is not in the model (a
   *  viewer draws a white one in first person, for floors without a ceiling part), so a flat one here goes with the outside
   *  parts, which show in first person and never from above. */
  private finishCeilings(plain: { verts: V3[]; faces: number[][] } | null): void {
    const rooms = this.s.rooms.filter((r) => r.ceiling);
    if (!rooms.length) return;
    // the plain ceiling's triangles as Mesh.face cuts its squares
    const tris = plain && plain.faces.flatMap(([a, b, c, d]) => [[d, c, b], [d, b, a]].map((t) => t.reverse().map((i) => plain.verts[i!]!) as [V3, V3, V3]));
    const z = Math.min(this.FULL, (this.o.lid?.under ?? Infinity) - 0.01) - UNDER;      // the viewer's lies 1 cm under the floor above
    for (const r of rooms) {
      const faces = ceilingFaces(r, tris ? { plain: tris } : { z, wells: this.o.lid?.wells });
      const p = new Part('Ceiling ' + r.name, r.src);
      const { mesh, rot } = ceilingMesh(r, faces, this.M.get(r.ceiling));
      if (mesh.empty) continue;
      p.mesh = mesh;
      const node = this.done(p, { role: 'ceiling', ceiling: 1, finish: 1, ...(tris ? { upper: UPPER_FADES } : {}) }, [0, 0, 0], rot);
      if (!tris) { this.objects.pop(); this.outside.push(node); }
    }
  }

  /** The lining of a roof window's hole in the sloping ceiling: from the ceiling up to the roof's
   *  underside along the hole's four edges, where the ceiling runs flat under the roof (#202). */
  private ceilingWell(m: Mesh, q: [number, number, number, number], ceil: (x: number, y: number) => number, top: (x: number, y: number) => number): void {
    const [x0, y0, x1, y1] = q, n = 8, verts: V3[] = [], faces: number[][] = [];
    const edges: [V2, V2][] = [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]];
    for (const [a, b] of edges) {
      for (let k = 0; k < n; k++) {
        const p = (t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const [p0, p1] = [p(k / n), p((k + 1) / n)];
        const lo = [ceil(...p0) - 0.005, ceil(...p1) - 0.005], hi = [top(...p0), top(...p1)];
        if (hi[0] - lo[0] < 0.01 && hi[1] - lo[1] < 0.01) continue;
        const v = verts.length;
        verts.push([p0[0], p0[1], lo[0]], [p1[0], p1[1], lo[1]], [p1[0], p1[1], Math.max(lo[1], hi[1])], [p0[0], p0[1], Math.max(lo[0], hi[0])]);
        faces.push([v, v + 1, v + 2, v + 3]);
      }
    }
    if (!faces.length) return;
    m.surface(verts, faces, this.M.get('ceiling'));
    m.surface(verts, faces.map((f) => [...f].reverse()), this.M.get('ceiling'));
  }

  /** The wall's openings as the building data lists them, with the heights of those that have their own (#911). */
  bimOps(w: W): Pick<BimWall, 'ops' | 'op_heights'> {
    const ops = this.ops(w), heights = ops.map((o): [number, number] | null => {
      const usual = o.kind === 'window' ? [this.SILL, this.HEAD] : [0, o.kind === 'door' ? this.HEAD : this.FULL];
      const own: [number, number] = [round(o.kind === 'door' ? 0 : o.sill ?? usual[0]!, 4), round(o.kind === 'open' && !o.shape ? this.openHead(o) : o.head ?? usual[1]!, 4)];
      return Math.abs(own[0] - usual[0]!) < 1e-6 && Math.abs(own[1] - usual[1]!) < 1e-6 ? null : own;
    });
    return { ops: ops.map((o) => [o.a, o.b, o.kind]), ...(heights.some(Boolean) ? { op_heights: heights } : {}) };
  }

  /** The wall's openings. clip: under a sloping ceiling a window ends 5 cm below it, and one that
   *  no longer fits (under 30 cm) is left out. */
  /** Where a rectangular open passage ends above: its own head, else the ceiling (#541). */
  openHead(op: Op): number { return typeof op.head === 'number' && op.head > 0 && op.head < this.FULL ? op.head : this.FULL; }

  ops(w: W, clip = false): Op[] {
    const ops: Op[] = w.ops.map((o) => {
      const op: Op = { a: o.a, b: o.b, kind: o.kind };
      if (o.sill != null) op.sill = o.sill;
      if (o.head != null) op.head = o.head;
      if (o.frame != null) op.frame = o.frame;
      if (o.shape && o.outline) { op.shape = o.shape; op.outline = o.outline; }
      if (o.style) op.style = o.style;
      if (o.covering) op.covering = o.covering;
      if (o.side_lights) op.side_lights = o.side_lights;
      if ((o as Op).leaf) op.leaf = (o as Op).leaf;
      if (o.pocket) op.pocket = o.pocket;
      return op;
    });
    const ceil = this.ceil;
    if (!clip || !ceil) return ops;
    const [x0, y0, x1, y1] = w.rect;
    const c = w.horiz ? (y0 + y1) / 2 : (x0 + x1) / 2;
    const out: Op[] = [];
    for (const op of ops) {
      const low = Math.min(...[op.a, (op.a + op.b) / 2, op.b].map((u) => (w.horiz ? ceil(u, c) : ceil(c, u)))) - 0.05;
      if (op.kind === 'window' && !op.shape) {
        const head = Math.min(op.head ?? this.HEAD, low);
        if (head - (op.sill ?? this.SILL) < 0.3) continue;
        op.head = head;
      } else if (op.shape && op.outline && op.kind !== 'door') {   // a shaped one: its outline cut flat at the slope's lowest point
        const cut = clipOutline(op.outline, low, 0.3, () => new Error(
          `${w.src}: the ${op.shape} ${op.kind} at ${op.a.toFixed(2)}–${lenText(op.b, 2)} sticks out above the sloping ceiling (${lenText(low, 2)} there) and its outline is hollow, so it cannot be cut; lower it or make it a convex shape`));
        if (!cut) continue;
        if (cut !== op.outline) {
          op.outline = cut;
          op.head = Math.max(...cut.map((p) => p[1]));
        }
      }
      out.push(op);
    }
    return out;
  }

  /** Walls that meet an angled wall end at the mitre: run a half thickness past the corner, as
   *  straight walls do, their ends stuck out through each other's façade. Sets w.mitre = [lo end,
   *  hi end], how far past the corner point the wall goes there (null: no angled wall there), and
   *  shortens straight walls. */
  mitre(): void {
    const ends: [W, 0 | 1, V2, V2][] = [];
    for (const w of this.walls) {
      w.mitre = [null, null];
      if (w.arc) {                                   // a curved wall: its ends along the arc's tangents (#476)
        const [[p0, d0], [p1, d1]] = wallEnds(w);
        ends.push([w, 0, p0, d0], [w, 1, p1, d1]);
      } else if (w.angle != null) {
        const r = rad(w.angle), [ox, oy] = w.origin!;
        const c = Math.cos(r), s = Math.sin(r), L = w.length!;
        ends.push([w, 0, [ox, oy], [-c, -s]], [w, 1, [ox + c * L, oy + s * L], [c, s]]);
      } else {
        const [x0, y0, x1, y1] = w.rect;
        if (w.horiz) ends.push([w, 0, [x0, (y0 + y1) / 2], [-1, 0]], [w, 1, [x1, (y0 + y1) / 2], [1, 0]]);
        else ends.push([w, 0, [(x0 + x1) / 2, y0], [0, -1]], [w, 1, [(x0 + x1) / 2, y1], [0, 1]]);
      }
    }
    for (const [w, e, p, d] of ends) {
      for (const [o, , q, f] of ends) {
        if (o === w || o.angle == null || o.outer !== w.outer) continue;
        const along = (p[0] - q[0]) * d[0] + (p[1] - q[1]) * d[1];
        const off = Math.abs((p[0] - q[0]) * d[1] - (p[1] - q[1]) * d[0]);
        const turn = Math.acos(Math.max(-1, Math.min(1, -(d[0] * f[0] + d[1] * f[1]))));
        // a curved wall that carries on another wall's line (a bay's end along the façade): both end at the joint
        const smooth = (!!w.arc || !!o.arc) && turn <= 0.05 && off <= 0.02 && Math.abs(along) <= 0.02;
        if (!smooth && (off > 0.02 || !(-0.02 <= along && along <= 0.3) || !(0.05 < turn && turn < rad(100)))) continue;
        const rect = w.rect;
        const th = w.angle != null ? w.thickness! : w.horiz ? rect[3] - rect[1] : rect[2] - rect[0];
        const past = smooth ? 0 : (th / 2 + (w.outer && this.s.facade ? 0.04 : 0)) * Math.tan(turn / 2);
        w.mitre[e] = past;
        if (w.angle == null) {
          const k = (w.horiz ? 0 : 1) + 2 * e, at = w.horiz ? q[0] : q[1];
          w.rect = rect.map((v, i) => (i === k ? round(at + past * (e ? 1 : -1), 4) : v)) as W['rect'];
        }
        break;
      }
    }
  }

  wall(w: W): void {
    if (w.angle != null) return this.diagonal(w);
    const bands = Object.values(w.bands ?? {}).flat() as FinishBand[];
    this.cuts = {
      u: [...new Set(bands.flatMap((b) => [b.a, b.b]).filter((v): v is number => v != null))].sort((p, q) => p - q),
      z: [...new Set(bands.flatMap((b) => [b.z0, b.z1]).filter((v): v is number => v != null))].sort((p, q) => p - q),
    };
    const full = this.FULL;
    if (w.height !== undefined) this.FULL = w.height;      // a wall that stops below the ceiling (#888) is built as if the ceiling were there
    try { this.straight(w); } finally { this.cuts = { u: [], z: [] }; this.FULL = full; }
  }

  /** The straight wall that carries on from this one's low or high end, in one line and as thick. */
  private next(w: W, high: boolean): W | undefined {
    const u = w.horiz ? 0 : 1, v = 1 - u, same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    return this.walls.find((o) => o !== w && o.angle == null && o.horiz === w.horiz && same(o.rect[v], w.rect[v]) && same(o.rect[v + 2], w.rect[v + 2]) &&
      same(o.rect[u + (high ? 0 : 2)], w.rect[u + (high ? 2 : 0)]));
  }

  /** The wall with every piece that carries on from its ends: a wall split at its joints (#363). */
  private line(w: W): W[] {
    const out = [w];
    for (const high of [false, true]) for (let o = this.next(w, high); o && !out.includes(o); o = this.next(o, high)) out.push(o);
    return out;
  }

  // At a T the branch can extend exactly through the trunk. Its end then competes
  // with the painted face for depth. Recess only the hidden end of the solid,
  // leaving the wall record, finish coordinates, trims and openings untouched.
  private endJoint(w: W, high: boolean): "corner" | "tee" | undefined {
    if (!this.walls.includes(w)) return; // diagonal in its local frame
    const u = w.horiz ? 0 : 1, v = 1 - u;
    const end = w.rect[u + (high ? 2 : 0)], a = w.rect[v], b = w.rect[v + 2];
    for (const t of this.walls) {
      if (t.angle != null || t.horiz === w.horiz || Math.abs(t.rect[u + (high ? 2 : 0)] - end) >= 1e-6) continue;
      const line = this.line(t), lo = Math.min(...line.map(p => p.rect[v])), hi = Math.max(...line.map(p => p.rect[v + 2]));
      if (lo <= a + 1e-6 && hi >= b - 1e-6 && !line.some(p => p.ops.some(op => op.a < b && op.b > a))) return lo < a - 1e-6 && hi > b + 1e-6 ? "tee" : "corner";
    }
  }

  straight(w: W): void {
    const [x0, y0, x1, y1] = w.rect;
    const horiz = w.horiz, m = this.M.get(w.material || 'wall');
    const [lo, hi] = horiz ? [x0, x1] : [y0, y1];
    const H = this.H;
    const mid = horiz ? (y0 + y1) / 2 : (x0 + x1) / 2;
    const hasFinish = !!w.finish && Object.keys(w.finish).length > 0;
    this.bim.walls.push({ rect: w.rect, horiz, mat: m.name, kind: 'wall',
                          ...(hasFinish ? { finish: { ...w.finish } as Record<string, string> } : {}),
                          ...bandsOut(w),
                          ...this.bimOps(w), src: w.src,
                          ...(w.height !== undefined ? { height: w.height } : {}),
                          ...(w.line ? { line: w.line } : {}) });

    const facade = !!this.s.facade && w.outer;
    if (facade && !this.WO) this.WO = new Part('Walls outside');
    const low = facade ? this.WO! : this.W;
    const first = this.endJoint(w, false), last = this.endJoint(w, true);
    const start = first === "tee" ? lo + 0.001 : lo;
    const stop = last === "tee" ? hi - 0.001 : hi;
    // Recessing both walls at an L would leave a hole at the outer corner.
    // Keep their full lengths and drop only the two coplanar end faces.
    // An inner wall whose top is flush with the walking surface of the floor above (floor.add stacks
    // floors exactly that way) would z-fight with that floor: it stops at the floor's underside (#491).
    const cap = !w.outer && this.o.flushAbove ? this.s.height - FLOOR_SLAB : Infinity;
    // An outer wall behind a façade goes on up to the next floor's level: its top would show in that floor's doorways, level
    // with the floor in them
    const next = facade ? this.levelAbove() : null;
    const piece = (part: Part, a: number, b: number, z0: number, z1: number, top: Material | null, openBottom = false) => {
      z1 = Math.min(z1, cap);
      if (next !== null && Math.abs(z1 - next) < 1e-6) z1 -= HAIR;
      if (z1 - z0 < 1e-4) return;
      const omitStart = first === "corner" && Math.abs(a - lo) < 1e-6;
      const omitEnd = last === "corner" && Math.abs(b - hi) < 1e-6;
      const before = omitStart || omitEnd ? snapshot(part.mesh) : null;
      this.piece(part, horiz, Math.max(a, start), Math.min(b, stop), horiz ? y0 : x0, horiz ? y1 : x1, z0, z1, m, top, openBottom);
      const axis = horiz ? 0 : 1;
      if (before) editNew(part.mesh, before, t => {
        if (omitStart && t.n[axis] < -.99 && t.p.every(p => Math.abs(p[axis] - lo) < 1e-6)) return null;
        if (omitEnd && t.n[axis] > .99 && t.p.every(p => Math.abs(p[axis] - hi) < 1e-6)) return null;
      });
    };
    const solid = (a: number, b: number, z0: number, z1: number) => {
      z1 = Math.min(z1, H);
      if (b - a < 1e-4 || z1 - z0 < 1e-4) return;
      const top = z1 >= H - 1e-6 && !(w.height! <= H + 1e-6) ? this.m_cap : null;      // (a low wall's own top is not a cut)
      piece(low, a, b, z0, z1, top);
    };
    let TOP = facade ? Math.max(this.o.skinTop ?? this.FULL, this.FULL) : this.FULL;
    if (facade && w.top != null) TOP = Math.max(this.FULL, Number(w.top));   // its own top (a bay with a lower roof)
    // the part above the cut, made first: the trims above the cut go into it, so they are the
    // wall's own (a finish is never a part of its own: moved or removed, the wall takes it along)
    const ub = new Part(facade ? 'Wall upper outside' : 'Wall upper');
    const finBefore = new Map<Part, Snapshot>([[low, snapshot(low.mesh)]]);
    const clipped = this.ops(w, true);
    this.trims(horiz, x0, y0, x1, y1, lo, hi, clipped, low, ub, undefined, undefined, undefined, w.outer ? this.outSide(w) : null, this.underRoof(w));
    // the solid wall round every hole, cut along its length at every opening edge so openings that share a stretch (a window with a
    // transom window above it) leave each their own gap and the wall between them stays (#635)
    const gapOf = (op: Op): [number, number] => op.shape || op.kind === 'window' ? [op.sill ?? this.SILL, op.head ?? this.HEAD]
      : op.kind === 'open' ? [0, this.openHead(op)] : [0, op.head ?? this.HEAD];
    const around = (z0: number, z1: number, put: (a: number, b: number, z0: number, z1: number) => void) =>
      wallAround(this.ops(w, true), lo, hi, z0, z1, gapOf, put);
    around(0, w.height === undefined ? H : Math.min(H, TOP), solid);
    for (const op of this.ops(w, true)) {
      const sill = op.sill ?? this.SILL, head = op.head ?? this.HEAD;
      if (op.shape) {                                  // a shaped window or hole: the wall round its shape
        this.shaped(low, ub, horiz, op, horiz ? y0 : x0, horiz ? y1 : x1, m, TOP);
        if (op.kind === 'window' && (op.frame ?? true)) this.shapedWindow(horiz, op, mid);
      } else if (op.kind === 'open') {
        // (the header over a passage with a head is in around())
      } else if (op.kind === 'door') {
        const tr = op.style ? this.doorTransom(lookupStyle(op.style, this.house.openingStyles), head) : undefined;
        if (tr && (op.frame ?? true)) this.transomLight(horiz, op.a, op.b, mid, tr, this.F, this.G, -Infinity, H, head, lookupStyle(op.style!, this.house.openingStyles));
        if (op.side_lights) this.sideLights(horiz, op, mid, tr, this.F, this.G, -Infinity, H, head);
        if (!tr || (op.frame ?? true)) this.overLeaf(horiz, op, mid, tr, this.F, this.G, -Infinity, H, head);
      } else if (op.kind === 'window') {
        if (op.frame ?? true) this.window(horiz, op.a, op.b, mid, sill, Math.min(head, H), null, null, sill, head, op.style);
      }
    }
    // the part above the cut, with the lintels over doors and windows; an outer wall goes on up to
    // the next floor's level, so the outside has no gap at the floor slab
    if (facade) this.clad(w, low, ub, TOP);
    if (TOP <= H + 1e-6) {
      this.finish(w, low, ub, finBefore);
      this.doneUpper(ub, facade);
      return;
    }
    const upper = (a: number, b: number, z0: number, z1 = TOP) => {
      if (b - a < 1e-4 || z1 - z0 < 1e-3) return;
      piece(ub, a, b, z0, z1, null, Math.abs(z0 - H) < 1e-6);
    };
    around(H, TOP, (a, b, z0, z1) => upper(a, b, z0, z1));
    for (const op of this.ops(w, true)) {
      const head = op.head ?? this.HEAD, sill = op.sill ?? this.SILL;
      if (op.shape) continue;                          // the wall round its shape above the cut is in shaped()
      if (op.kind === 'door' && op.style && head > H) {
        const tr = this.doorTransom(lookupStyle(op.style, this.house.openingStyles), head);
        if (tr) {
          this.FU ??= new Part('Window frames upper');
          this.GU ??= new Part('Window glass upper');
          this.transomLight(horiz, op.a, op.b, mid, tr, this.FU, this.GU, H, Infinity, head, lookupStyle(op.style, this.house.openingStyles));
        }
        if (op.side_lights) {
          this.FU ??= new Part('Window frames upper');
          this.GU ??= new Part('Window glass upper');
          this.sideLights(horiz, op, mid, tr, this.FU, this.GU, H, Infinity, head);
        }
        if (this.FU && this.GU) this.overLeaf(horiz, op, mid, tr, this.FU, this.GU, H, Infinity, head);
      }
      if (op.kind === 'window' && head > H && (op.frame ?? true)) {
        this.FU ??= new Part('Window frames upper');
        this.GU ??= new Part('Window glass upper');
        this.window(horiz, op.a, op.b, mid, Math.max(H, sill), head, this.FU, this.GU, sill, head, op.style);
      }
    }
    this.finish(w, low, ub, finBefore);
    this.doneUpper(ub, facade);
  }

  /** A wall at an angle: built along its own axis as if it ran east from (0, 0), in objects of its
   *  own that are turned into place. */
  diagonal(w: W): void {
    const arc = w.arc;                               // a curved wall (#476): built unrolled, L along its arc, then bent
    const L = arc ? arc.length : w.length!, t = w.thickness!, ang = w.angle!;
    const [ox, oy] = w.origin!;
    const facade = !!this.s.facade && w.outer;
    const [e0, e1] = (w.mitre ?? [null, null]).map((v) => (v == null ? t / 2 : v));
    const local: W = { ...w, angle: undefined, arc: undefined, horiz: true, rect: [-e0, -t / 2, L + e1, t / 2] };
    // its finish by left and right (seen from `from` towards `to`): north and south of its own axis
    const lr = <V>(o: Record<string, V> | undefined): Partial<Record<Side, V>> | undefined => {
      if (!o) return o;
      const r: Partial<Record<Side, V>> = {};
      if (o.left !== undefined) r.n = o.left;
      if (o.right !== undefined) r.s = o.right;
      return r;
    };
    local.finish = lr(w.finish as Record<string, string> | undefined);
    local.bands = lr(w.bands as Record<string, FinishBand[]> | undefined);
    if (w.outer) {                                   // which side is out (the façade, a style's outside casing): left is its own north
      local.out = (arc && w.out ? arcSideOut(arc, w.out) : outerLeft(this.s, w) > 0) ? 'n' : 's';
    }
    const saved = { W: this.W, WO: this.WO, F: this.F, G: this.G, FU: this.FU, GU: this.GU, walls: this.bim.walls, ceil: this.ceil };
    const tag = ' ' + w.src.split('.').pop();
    this.W = new Part('Walls' + tag); this.WO = null;
    this.F = new Part('Window frames' + tag); this.G = new Part('Window glass' + tag);
    this.FU = this.GU = null;
    this.bim.walls = [];
    this.uppersPending = [];
    if (saved.ceil) {                                // the ceiling in the wall's own coordinates
      const c = Math.cos(rad(ang)), s = Math.sin(rad(ang)), sc = saved.ceil;
      this.ceil = arc ? (u, v) => sc(...arcPoint(arc, u, v)) : (u, v) => sc(ox + u * c - v * s, oy + u * s + v * c);
    }
    try {
      this.wall(local);
      const made: [Part | null, Record<string, unknown>][] = [
        [this.W, { role: 'walls' }], [this.WO, { role: 'walls', shell: 1 }],
        [this.F, { role: 'window', shell: 1 }], [this.G, { role: 'window', shell: 1 }],
        [this.FU, { upper: UPPER_STAYS, role: 'window', shell: 1 }], [this.GU, { upper: UPPER_STAYS, role: 'window', shell: 1 }]];
      if (arc) {                                     // bent onto its arc, in place (no turn)
        const bands = Object.values(w.bands ?? {}).flat() as FinishBand[];
        const st = arcStations(arc, ARC_TOL, t / 2 + (facade ? 0.05 : 0.01),
          [...w.ops.flatMap((o) => [o.a, o.b]), ...bands.flatMap((b) => [b.a, b.b]).filter((v): v is number => v != null)]);
        for (const [b, props] of made) if (b && b.size) { bendMesh(b.mesh, arc, st); this.done(b, props); }
        for (const u of this.uppersPending) { if (u.mesh) bendMesh(u.mesh, arc, st); u.loc = [0, 0, u.loc![2]]; delete u.rot; }
      } else {
        for (const [b, props] of made) if (b && b.size) this.done(b, props, [ox, oy, 0], ang);
        for (const u of this.uppersPending) { u.loc = [ox, oy, u.loc![2]]; u.rot = ang; }
      }
      this.uppersPending = [];
    } finally {
      this.W = saved.W; this.WO = saved.WO; this.F = saved.F; this.G = saved.G; this.FU = saved.FU; this.GU = saved.GU;
      this.ceil = saved.ceil;
      this.bim.walls = saved.walls;
    }
    const m = this.M.get(w.material || 'wall');
    // its bounding box with the façade and the mitred ends: the card lowers the wall inside it
    const c = Math.cos(rad(ang)), s = Math.sin(rad(ang)), v = t / 2 + (facade ? 0.04 : 0);
    const pts: V2[] = [];
    if (arc) for (const k of [-v, v]) pts.push(...arcPolyline(arc, -e0, L + e1, k, 0.002));
    else for (const u of [-e0, L + e1]) for (const k of [-v, v]) pts.push([ox + u * c - k * s, oy + u * s + k * c]);
    const box = [round(Math.min(...pts.map((p) => p[0])), 4), round(Math.min(...pts.map((p) => p[1])), 4),
                 round(Math.max(...pts.map((p) => p[0])), 4), round(Math.max(...pts.map((p) => p[1])), 4)] as BimWall['rect'];
    this.bim.walls.push({ rect: box, horiz: true, mat: m.name, kind: 'wall', angle: ang, origin: [ox, oy], length: w.length!, thickness: t,
                          ...(arc ? { arc: { ...arc, centre: [arc.centre[0], arc.centre[1]] as [number, number] } } : {}),
                          ...this.bimOps(w), src: w.src, ...bandsOut(w), ...(w.height !== undefined ? { height: w.height } : {}) });
  }

  /** The wall's finish (house file `finish:`, per side): the faces of this wall that lie in that
   *  side's plane, in its object below the cut and its own upper part, get that material. Faces
   *  only: the skirting and casings stand off the face and keep theirs. On an outer wall's outside
   *  it is the façade's face, `skin` further out. */
  finish(w: W, low: Part, ub: Part, before: Map<Part, Snapshot>, skin = 0.04): void {
    const fin = w.finish ?? {}, bands = w.bands ?? {};
    const sides = [...new Set([...Object.keys(fin), ...Object.keys(bands)])] as Side[];
    if (!sides.length) return;
    const [x0, y0, x1, y1] = w.rect;
    const planes: Record<Side, [number, number, number]> = { n: [1, 1, y1], s: [1, -1, y0], e: [0, 1, x1], w: [0, -1, x0] };
    const outside = w.outer && this.s.facade ? this.outSide(w) : null;
    const along = w.horiz ? 0 : 1;
    for (const bld of [low, ub]) {
      const marks = before.get(bld) ?? null;
      for (const side of sides) {
        const ref = fin[side], bs = bands[side] ?? [];
        if ((!ref && !bs.length) || !planes[side]) continue;
        const [ax, sg] = planes[side];
        let at = planes[side][2];
        if (side === outside) at += sg * skin;
        const mat = ref ? this.M.get(ref) : undefined;
        const bandMats = bs.map((b) => this.M.get(b.material));
        editNew(bld.mesh, marks, (t) => {
          if (!(t.n[ax] * sg > 0.9 && t.p.every((p) => Math.abs(p[ax] - at) < 0.002) &&
                Math.max(...t.p.map((p) => p[2])) > 0.001)) return undefined;  // not the plinth below the floor: that's `plinth:`
          // the last band the triangle lies in (the wall's faces were cut at the bands' edges; what
          // was not, such as a door lining's edge, keeps the face's own), else the face's own
          const e = 1e-5;
          for (let k = bs.length - 1; k >= 0; k--) {
            const b = bs[k];
            if (t.p.every((q) => (b.a ?? -Infinity) - e <= q[along] && q[along] <= (b.b ?? Infinity) + e &&
                                 (b.z0 ?? -Infinity) - e <= q[2] && q[2] <= (b.z1 ?? Infinity) + e)) return bandMats[k];
          }
          return mat;
        });
      }
    }
  }

  outSide(w: W): Side { return outerSide(this.s, w); }

  /** The level of the floor on top of this one, from this one's; null without one. */
  private levelAbove(): number | null {
    const { flushAbove, skinTop } = this.o;
    return flushAbove ? this.s.height : skinTop !== undefined && skinTop > this.s.height + 1e-6 ? skinTop : null;
  }

  /** The stretches along an outer wall's outside where a lower roof stands against it (#921, FloorOptions.underRoof):
   *  [from, to, the height the façade and trims there start at]. Also the end of its façade that closes the corner
   *  with a wall the roof stands against, out past that wall's face. None for a wall at an angle (its local copy). */
  underRoof(w: W, t = 0.04): [number, number, number][] {
    const list = this.o.underRoof;
    if (!list?.length || !w.outer || w.origin || w.angle != null) return [];
    const side = this.outSide(w), [x0, y0, x1, y1] = w.rect, face = { n: y1, s: y0, w: x0, e: x1 }[side];
    const along = side === 'n' || side === 's', [lo, hi] = along ? [x0, x1] : [y0, y1];
    const [v0, v1] = ({ n: [y1, y1 + t], s: [y0 - t, y0], w: [x0 - t, x0], e: [x1, x1 + t] } as Record<Side, [number, number]>)[side];
    const out: [number, number, number][] = [];
    for (const r of list) {
      if (r.side === side && Math.abs(r.at - face) < 0.02) out.push([r.a, r.b, r.top]);
      else if ((r.side === 'n' || r.side === 's') !== along && r.a <= v0 + 1e-6 && v1 <= r.b + 1e-6) {
        const first = r.side === 's' || r.side === 'w';       // the face looks towards this wall's low end, or its high end
        if (first ? Math.abs(r.at - lo) < 0.5 : Math.abs(r.at - hi) < 0.5) out.push(first ? [lo - 1, r.at, r.top] : [r.at, hi + 1, r.top]);
      }
    }
    return out;
  }

  doneUpper(ub: Part, facade: boolean): void {
    if (!ub.size) return;
    const ob = this.done(ub, { upper: UPPER_FADES, role: 'wall_upper', shell: facade ? 1 : null });
    this.uppersPending.push(ob);                     // a diagonal wall turns it into place
  }

  /** What an outer wall shows outside, to compare two of them: façade, plinth, and the finish over it. */
  private outerLook(w: W): string {
    const side = this.outSide(w);
    return JSON.stringify([w.facade || null, w.plinth || null, w.finish?.[side] ?? null, w.bands?.[side] ?? null]);
  }

  /** An outer wall carries the façade on its outside face: a layer t thick in the same objects as
   *  the wall, up to the next floor's level (TOP), past the wall's ends to close the corners. The
   *  base floor's goes on down to the garden as a plinth: the wall's own as well (its `plinth:`
   *  material, the house's `plinth` by default), never an object of its own. */
  clad(w: W, low: Part, ub: Part, TOP: number, t = 0.04): void {
    const H = this.H;
    const material = this.s.facade;
    const mf = w.facade ? this.M.get(w.facade) : this.M.get(typeof material === 'string' ? material : 'brick');
    const [x0, y0, x1, y1] = w.rect;
    const horiz = w.horiz;
    const side: Side = this.outSide(w);
    const [lo, hi] = horiz ? [x0, x1] : [y0, y1];
    const [v0, v1] = ({ n: [y1, y1 + t], s: [y0 - t, y0], w: [x0 - t, x0], e: [x1, x1 + t] } as Record<Side, [number, number]>)[side];
    // the garden, relative to this floor: on sloped ground the lowest ground along the wall's outer face (#152;
    // an angled wall's local copy, which has its origin, does not know where it is: round the floor)
    const vo = side === 'n' || side === 'e' ? v1 : v0;
    const sloped = plinthGround(this.house, this.Z, w.origin ? null : horiz ? [[lo - t, vo], [hi + t, vo]] : [[vo, lo - t], [vo, hi + t]], this.boxOut, this.s.frame);
    const grade = sloped ?? this.house.site.grade - this.Z;
    let zBot = grade < 0 && this.o.plinth ? grade - 0.02 : 0;
    if (this.s.facade_from != null) zBot = Math.max(zBot, Number(this.s.facade_from));   // a basement: plain wall below
    // At an outward corner where this wall butts against the other one, the façade goes on over
    // that wall's end (whose own layer closes the corner); elsewhere it ends t past the wall.
    const [mLo, mHi] = w.mitre ?? [null, null];
    // where the wall carries on in another piece the façade stops at the joint, and the next one's starts
    const onLo = !w.origin && !!this.next(w, false), onHi = !w.origin && !!this.next(w, true);
    let cLo = lo - (mLo == null && !onLo ? t : 0), cHi = hi + (mHi == null && !onHi ? t : 0);
    const face = { n: y1, s: y0, w: x0, e: x1 }[side];
    // past a face: the hair an end that must not lie flush with another face stops short of it
    const gap = 0.001;
    const thick = horiz ? y1 - y0 : x1 - x0;
    let inLo = cLo, inHi = cHi;   // ends at inner corners (#904)
    let trimLo = -Infinity, trimHi = Infinity;   // where unlike façades meet: the mesh only, the building data keeps the layer whole
    const look = this.outerLook(w);
    for (const o of this.walls) {
      // (o === w never holds for an angled wall's local copy: floor.py compares it with the floor's
      // walls in its own coordinates as well)
      if (o === w || !o.outer || o.angle || w.angle != null || o.horiz === horiz) continue;
      const [a0, a1] = horiz ? [o.rect[0], o.rect[2]] : [o.rect[1], o.rect[3]];
      const [e0, e1] = horiz ? [o.rect[1], o.rect[3]] : [o.rect[0], o.rect[2]];
      // At an inner corner the other wall goes on out past this face, over this wall's end: the façade stops
      // inside it (a lower one beside it still meets no hole), not 4 cm on into the room behind it
      const out = side === 'n' || side === 'e' ? 1 : -1;
      if ((out > 0 ? e1 - face : face - e0) > 0.02 && (out > 0 ? face - e0 : e1 - face) > -0.02) {
        if (mLo == null && !onLo && a0 < lo + thick && a1 > lo + 0.02) inLo = Math.max(lo, a0) + gap;
        if (mHi == null && !onHi && a1 > hi - thick && a0 < hi - 0.02) inHi = Math.min(hi, a1) - gap;
        continue;
      }
      if (Math.abs((side === 'n' || side === 'e' ? e1 : e0) - face) > 0.02) continue;
      if (!onLo && Math.abs(a1 - lo) < 0.02) cLo = Math.min(cLo, a0);
      if (!onHi && Math.abs(a0 - hi) < 0.02) cHi = Math.max(cHi, a1);
      // Both layers fill the corner. Where they look different each stops a hair inside the other's face, so that
      // the two do not flicker through each other there (alike, nothing shows and nothing changes)
      if (this.outerLook(o) === look) continue;
      if (mLo == null && !onLo && Math.abs(a0 - lo) < 0.02 && this.outSide(o) === (horiz ? 'w' : 's')) trimLo = a0 - t + gap;
      if (mHi == null && !onHi && Math.abs(a1 - hi) < 0.02 && this.outSide(o) === (horiz ? 'e' : 'n')) trimHi = a1 + t - gap;
    }
    cLo = Math.max(cLo, inLo);
    cHi = Math.min(cHi, inHi);
    const sk = horiz ? [cLo, v0, cHi, v1] : [v0, cLo, v1, cHi];
    const plinth = this.M.get(w.plinth || 'plinth');      // its own plinth's material
    this.bim.walls.push({ rect: sk.map((v) => round(v, 4)) as BimWall['rect'], horiz, mat: mf.name, kind: 'skin', side,
                          ...this.bimOps(w), z0: round(zBot, 3), z1: TOP,
                          plinth: plinth.name, open_top: this.HEAD, src: w.src });
    // a hair into the wall behind it: side by side they left cracks, dashed lines along the cut faces
    const [i0, i1] = side === 'n' || side === 'e' ? [v0 - OVERLAP, v1] : [v0, v1 + OVERLAP];
    // under a lower roof that stands against the wall the façade starts over its top (#921)
    const feet = this.underRoof(w);
    const put = (a: number, b: number, z0: number, z1: number) => {
      a = Math.max(a, trimLo); b = Math.min(b, trimHi);
      if (b - a < 1e-4) return;
      for (const [pa, pb, foot] of raisedFoot(a, b, feet)) {
        const parts: [Part, number, number, Material][] = [
          [low, z0, this.o.openCrawl ? z0 : Math.min(z1, 0), plinth], [low, Math.max(z0, 0), Math.min(z1, H), mf], [ub, z0 > H ? z0 : H - OVERLAP, z1, mf]];
        for (const [bld, zl, zb, mm] of parts) {
          const za = Math.max(zl, foot);
          if (zb - za < 1e-4) continue;
          const cap = bld === low && zb >= H - 1e-6 ? this.m_cap : null;
          this.piece(bld, horiz, pa, pb, i0, i1, za, zb, mm, cap);
        }
      }
    };
    // An open passage in an outer wall leads into a room built onto the house: its outside is that
    // room's inside, so the façade over it starts at the ceiling, and the façade beside it stops
    // 1 mm short, inside that room's side walls (flush, the two faces flicker)
    const clipped = this.ops(w, true);
    // (cut at every opening edge, so openings that share a stretch each keep their own gap, #635)
    wallAround(clipped.map((o) => (o.kind === 'open' && !o.shape ? { ...o, a: o.a - gap, b: o.b + gap } : o)), cLo, cHi, zBot, TOP,
      (op) => op.shape || op.kind === 'window' ? [op.sill ?? this.SILL, op.head ?? this.HEAD]
        : op.kind === 'open' ? [zBot, Math.max(this.openHead(op), H + LIFT)] : [0, op.head ?? this.HEAD], put);
    for (const op of clipped) if (op.shape) this.shaped(low, ub, horiz, op, i0, i1, mf, TOP);
  }

  /** Skirting boards along both faces (broken at doors and openings), casings round doors and
   *  windows on both faces, and a lining inside door openings: a finish of the wall, never a part
   *  of its own. Below the cut they are in the wall's object below the cut (low), above it in the
   *  wall's own upper part (up). */
  trims(horiz: boolean, x0: number, y0: number, x1: number, y1: number, lo: number, hi: number, ops: Op[],
        low: Part, up: Part, T = 0.012, BB = 0.07, CW = 0.06, outside: Side | null = null, feet: [number, number, number][] = []): void {
    const m = this.M.get('trim'), H = this.H;
    const bx = (bld: Part, u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, mt: Material) => {
      if (u1 - u0 < 1e-4 || z1 - z0 < 1e-4) return;
      if (horiz) bld.mesh.box(u0, v0, u1, v1, z0, z1, mt);
      else bld.mesh.box(v0, u0, v1, u1, z0, z1, mt);
    };
    const putAll = (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, mt = m) => {
      if (this.FULL < this.s.height) z1 = Math.min(z1, this.FULL);      // no casing above a low wall's top (#888)
      bx(low, u0, u1, v0, v1, z0, Math.min(z1, H), mt);
      if (z1 > H && this.FULL > H) bx(up, u0, u1, v0, v1, z0 > H ? z0 : H - OVERLAP, z1, mt);
    };
    const put = putAll;
    const [a0, a1] = horiz ? [y0, y1] : [x0, x1];
    // an opening's style may give its casings, lining and threshold (#222); without one, today's trims
    const styleOf = (op: Op) => (op.style && (op.kind === 'door' || op.kind === 'window') ? lookupStyle(op.style, this.house.openingStyles) : undefined);
    const faces: [number, number, Side][] = [[a0 - T, a0, horiz ? 's' : 'w'], [a1, a1 + T, horiz ? 'n' : 'e']];
    /** The casing's width on this face (0: none), its material. */
    const casing = (op: Op, side: Side): [number, Material] => {
      const c = styleOf(op)?.casing;
      if (c === undefined) return [CW, m];
      if (c === false || (side === outside ? c.outside === false : c.inside === false)) return [0, m];
      return [c.width ?? CW, c.material ? this.M.get(c.material) : m];
    };
    for (const [v0, v1, side] of faces) {
      // outside, under a lower roof that stands against the wall, the trims start over its top (#921)
      const put = side === outside && feet.length ? (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, mt = m) => {
        for (const [a, b, foot] of raisedFoot(u0, u1, feet)) putAll(a, b, v0, v1, Math.max(z0, foot), z1, mt);
      } : putAll;
      // outside, the façade covers these boards: at an opening its cut edge is seen, and theirs stop short of that plane
      const s = side === outside && this.s.facade ? HAIR : 0;
      let cur = lo;
      for (const op of ops) {
        if (op.kind === 'door' || (op.kind === 'open' && !(op.shape && (op.sill ?? 0) > 0.01))) {
          const cw = op.kind === 'door' ? casing(op, side)[0] : 0, e = cw ? 0 : s;
          put(cur, op.a - cw - e, v0, v1, 0, BB);
          cur = op.b + cw + e;
        }
      }
      put(cur, hi, v0, v1, 0, BB);
      for (const op of ops) {
        if (op.kind !== 'door' && !(op.kind === 'window' && !op.shape)) continue;   // (a shaped window has no casing)
        const [cw, cm] = casing(op, side);
        if (!cw) continue;
        if (op.kind === 'door') {
          const head = op.head ?? this.HEAD;
          put(op.a - cw, op.a - s, v0, v1, 0, head + cw, cm);
          put(op.b + s, op.b + cw, v0, v1, 0, head + cw, cm);
          put(op.a - cw, op.b + cw, v0, v1, head + s, head + cw, cm);
        } else {
          const sill = op.sill ?? this.SILL, wh = op.head ?? this.HEAD;
          put(op.a - cw, op.a - s, v0, v1, sill - 0.03, wh + cw, cm);
          put(op.b + s, op.b + cw, v0, v1, sill - 0.03, wh + cw, cm);
          put(op.a - cw, op.b + cw, v0, v1, wh + s, wh + cw, cm);
        }
      }
    }
    for (const op of ops) {
      if (op.kind === 'door') {
        const head = op.head ?? this.HEAD, st = styleOf(op);
        const d = st?.kind === 'door' ? st : undefined;
        const fw = d?.frame ?? 0.02, fm = d?.frame_material ? this.M.get(d.frame_material) : m;
        const c = (a0 + a1) / 2, [l0, l1] = d?.depth === undefined ? [a0, a1] : [c - d.depth / 2, c + d.depth / 2];
        // a pocket door's leaf goes into one jamb (#357): that lining is in two, either side of its slot
        const jamb = (u0: number, u1: number, pocket: boolean) => {
          if (!pocket) return put(u0, u1, l0, l1, 0, head, fm);
          put(u0, u1, l0, c - 0.028, 0, head, fm);
          put(u0, u1, c + 0.028, l1, 0, head, fm);
        };
        // a door right beside a wall that ends in this one: the lining's face stands clear of that wall's
        const u = horiz ? 0 : 1, clear = (at: number) => (this.walls.some((o) => o.angle == null && o.horiz !== horiz && o.rect[1 - u] < a1 && o.rect[3 - u] > a0
          && [o.rect[u], o.rect[u + 2]].some((v) => Math.abs(v - at) < HAIR / 2)) ? HAIR : 0);
        jamb(op.a, op.a + fw + clear(op.a + fw), op.pocket === 'a');
        jamb(op.b - fw - clear(op.b - fw), op.b, op.pocket === 'b');
        // the head lining comes down to the leaf (#900); under a transom or between side lights their own frame does
        const down = op.leaf && !op.side_lights && !this.doorTransom(st, head) ? op.leaf.top + LEAF_PLAY : head;
        put(op.a, op.b, l0, l1, Math.min(head - fw, down), head, fm);
        if (d?.threshold) {   // a threshold across the hole's foot, between the linings
          const th = d.threshold, [t0, t1] = th.depth === undefined ? [a0, a1] : [c - th.depth / 2, c + th.depth / 2];
          put(op.a + fw, op.b - fw, t0, t1, 0, th.height ?? 0.02, this.M.get(th.material ?? 'oak'));
        }
      }
    }
  }

  /** The wall round a shaped opening, inside its box (a..b, sill..head) and outside its outline,
   *  from v0 to v1 across: below the cut in `low` (with the cut's cap), above it in `ub`. */
  shaped(low: Part, ub: Part, horiz: boolean, op: Op, v0: number, v1: number, m: Material, TOP: number): void {
    const sill = op.sill ?? this.SILL, head = op.head ?? this.HEAD;
    const box: V2[] = [[op.a, sill], [op.b, sill], [op.b, head], [op.a, head]];
    this.extrudeSplit(between(box, [op.outline!]), horiz, v0, v1, m, low, ub, TOP, true);
  }

  /** Plane regions (u, z) extruded across the wall from v0 to v1, cut at the cut: the parts below
   *  it into `low`, those above into `ub` (up to TOP). wall: the cut's cap on the lower parts, the
   *  upper ones reaching a hair into them and open underneath, as the wall's own pieces. */
  extrudeSplit(regions: V2[][], horiz: boolean, v0: number, v1: number, m: Material, low: Part, ub: Part, TOP: number, wall: boolean): void {
    const H = this.H, ax = horiz ? 'y' : 'x';
    const from = wall ? H - OVERLAP : H;
    for (const r of regions) {
      const lp = cutAt(r, H, 'below');
      if (lp.length) {
        const before = snapshot(low.mesh);
        low.mesh.prism(lp, v0, v1, m, ax);
        if (wall) editNew(low.mesh, before, (t) => (t.n[2] > 0.9 && t.p.every((p) => Math.abs(p[2] - H) < 1e-6) ? this.m_cap : undefined));
      }
      if (TOP <= H + 1e-6) continue;
      const up = cutAt(cutAt(r, from, 'above'), TOP, 'below');
      if (up.length) {
        const before = snapshot(ub.mesh);
        ub.mesh.prism(up, v0, v1, m, ax);
        if (wall) editNew(ub.mesh, before, (t) => (t.n[2] < -0.9 && t.p.every((p) => Math.abs(p[2] - from) < 1e-6) ? null : undefined));
      }
    }
  }

  /** A shaped window: a frame following its outline (6 cm wide, 10 cm deep) and glass inside it,
   *  centred on c across the wall; the parts above the cut in their upper objects. An arched window
   *  has a sill board. */
  shapedWindow(horiz: boolean, op: Op, c: number): void {
    const f = 0.06, d = 0.1, t = 0.03;
    const out = op.outline!, inner = inset(out, f);
    const head = op.head ?? this.HEAD, sill = op.sill ?? this.SILL;
    if (head > this.H) { this.FU ??= new Part('Window frames upper'); this.GU ??= new Part('Window glass upper'); }
    const FU = this.FU ?? this.F, GU = this.GU ?? this.G;
    this.extrudeSplit(between(out, [inner]), horiz, c - d / 2, c + d / 2, this.m_frame, this.F, FU, Infinity, false);
    // the glass: only its two faces (side faces between its strips would show through it)
    const va = horiz ? 1 : 0;
    const marks = [snapshot(this.G.mesh), snapshot(GU.mesh)] as const;
    this.extrudeSplit(between(inner), horiz, c - t / 2, c + t / 2, this.m_glass, this.G, GU, Infinity, false);
    editNew(this.G.mesh, marks[0], (tr) => (Math.abs(tr.n[va]) < 0.9 ? null : undefined));
    if (GU !== this.G) editNew(GU.mesh, marks[1], (tr) => (Math.abs(tr.n[va]) < 0.9 ? null : undefined));
    if (op.shape === 'arch') {
      const bx = (u0: number, u1: number, w0: number, w1: number, z0: number, z1: number) =>
        (horiz ? this.F.mesh.box(u0, c + w0, u1, c + w1, z0, z1, this.m_frame) : this.F.mesh.box(c + w0, u0, c + w1, u1, z0, z1, this.m_frame));
      bx(op.a - 0.03, op.b + 0.03, -0.175, 0.175, sill - 0.03, sill + 0.004);
    }
  }

  /** A window in an opening from a to b along the wall, centred on c across it. */
  window(horiz: boolean, a: number, b: number, c: number, z0: number, z1: number,
         F: Part | null = null, G: Part | null = null, sill: number | null = null, head: number | null = null, style?: string): void {
    const s = sill ?? this.SILL, h = head ?? this.HEAD;
    const Fp = F ?? this.F, Gp = G ?? this.G;
    if (z1 - z0 < 0.05) return;
    const st = style ? lookupStyle(style, this.house.openingStyles) : undefined;
    if (st?.kind === 'window') return this.styledWindow(st, horiz, a, b, c, z0, z1, Fp, Gp, s, h);
    const t = 0.03, f = 0.06, d = 0.1;
    const bx = (bld: Part, u0: number, u1: number, v0: number, v1: number, za: number, zb: number, m: Material) => {
      if (horiz) bld.mesh.box(u0, c + v0, u1, c + v1, za, zb, m);
      else bld.mesh.box(c + v0, u0, c + v1, u1, za, zb, m);
    };
    const before = snapshot(Gp.mesh);
    bx(Gp, a + f, b - f, -t / 2, t / 2, z0, z1, this.m_glass);
    // no end faces where the glass goes on past the cut: they show through it as a line across the window
    if (h > this.H && this.H > s) editNew(Gp.mesh, before, (tr) => (tr.p.every((p) => Math.abs(p[2] - this.H) < 1e-4) ? null : undefined));
    bx(Fp, a, a + f, -d / 2, d / 2, z0, z1, this.m_frame);
    bx(Fp, b - f, b, -d / 2, d / 2, z0, z1, this.m_frame);
    if (z0 <= s + 1e-6) {
      bx(Fp, a + f, b - f, -d / 2, d / 2, z0, z0 + f, this.m_frame);
      bx(Fp, a - 0.03, b + 0.03, -0.175, 0.175, z0 - 0.03, z0 + 0.004, this.m_frame);   // sill board, its top clear of the wall's
    }
    if (z1 >= h - 1e-6) bx(Fp, a + f, b - f, -d / 2, d / 2, z1 - f, z1, this.m_frame);
  }

  /** A window from the openings library (#357): its boxes from s..h, the part from z0 to z1 of them (the sill board
   *  with the lowest part, as window() has it); glass without faces on the cut, like window()'s. */
  styledWindow(st: WindowStyle, horiz: boolean, a: number, b: number, c: number, z0: number, z1: number, Fp: Part, Gp: Part, s: number, h: number): void {
    const lo = z0 <= s + 1e-6 ? -Infinity : z0, hi = z1 >= h - 1e-6 ? Infinity : z1;
    const before = snapshot(Gp.mesh);
    // a style's own frame and sill board materials (#222); without them the house's window frame
    const fm = st.frame_material ? this.M.get(st.frame_material) : this.m_frame;
    const sm = st.sill_board && st.sill_board.material ? this.M.get(st.sill_board.material) : fm;
    const gm = this.glassOf(st);
    for (const q of windowBoxes(st, a, b, s, h)) {
      const za = Math.max(q.z0, lo), zb = Math.min(q.z1, hi);
      if (zb - za < 1e-5) continue;
      const [bld, m] = q.part === 'glass' ? [Gp, gm] : [Fp, q.part === 'sill' ? sm : fm];
      if (horiz) bld.mesh.box(q.u0, c + q.v0, q.u1, c + q.v1, za, zb, m);
      else bld.mesh.box(c + q.v0, q.u0, c + q.v1, q.u1, za, zb, m);
    }
    if (h > this.H && this.H > s) editNew(Gp.mesh, before, (tr) => (tr.p.every((p) => Math.abs(p[2] - this.H) < 1e-4) ? null : undefined));
  }

  /** The material of a style's glass panes (#916): its own `glass`, else the house's. */
  glassOf(st: OpeningStyle | undefined): Material {
    return st?.glass ? this.M.get(st.glass) : this.m_glass;
  }

  /** The transom of a door style (#357), when the hole is tall enough for it over a leaf of 1.5 m or more. */
  doorTransom(st: OpeningStyle | undefined, head = this.HEAD): Transom | undefined {
    return doorTransom(st, head);
  }

  /** The fixed light over a door's leaf, in the wall's frame and glass parts, from z lo up to hi. */
  transomLight(horiz: boolean, a: number, b: number, c: number, t: Transom, Fp: Part, Gp: Part, lo: number, hi: number, head = this.HEAD, st?: OpeningStyle): void {
    this.fixedLight(horiz, c, transomBoxes(t, a, b, head), Fp, Gp, lo, hi, head, this.m_frame, this.glassOf(st));
  }

  /** The frame between a door's leaf and what stands over it (#900), where a transom or side lights are in the hole:
   *  as deep as their posts, in their frame's material. A plain door's lining does it (trims()). */
  overLeaf(horiz: boolean, op: Op, c: number, t: Transom | undefined, Fp: Part, Gp: Part, lo: number, hi: number, head: number): void {
    if (!op.leaf || !(t || op.side_lights)) return;
    const st = op.style ? lookupStyle(op.style, this.house.openingStyles) : undefined, z0 = op.leaf.top + LEAF_PLAY, z1 = t ? head - t.height - t.bar : head;
    const box: StyleBox = { u0: op.leaf.a, u1: op.leaf.b, v0: -0.05, v1: 0.05, z0, z1, part: 'frame' };
    this.fixedLight(horiz, c, [box], Fp, Gp, lo, hi, head, !t && st?.frame_material ? this.M.get(st.frame_material) : this.m_frame);
  }

  /** The fixed lights beside a door's leaf (#883), under its transom when it has one: in the wall's frame and glass
   *  parts like the transom's, or in the style's own frame material. */
  sideLights(horiz: boolean, op: Op, c: number, t: Transom | undefined, Fp: Part, Gp: Part, lo: number, hi: number, head: number): void {
    const { a, b, bar } = op.side_lights!, top = t ? head - t.height - t.bar : head;
    const st = op.style ? lookupStyle(op.style, this.house.openingStyles) : undefined;
    const boxes = [...(a ? sideLightBoxes(op.a, op.a + a, op.a + a + bar, top) : []), ...(b ? sideLightBoxes(op.b - b, op.b, op.b - b - bar, top) : [])];
    this.fixedLight(horiz, c, boxes, Fp, Gp, lo, hi, head, st?.frame_material ? this.M.get(st.frame_material) : this.m_frame, this.glassOf(st));
  }

  fixedLight(horiz: boolean, c: number, boxes: StyleBox[], Fp: Part, Gp: Part, lo: number, hi: number, head: number, frame = this.m_frame, glass = this.m_glass): void {
    const before = snapshot(Gp.mesh);
    for (const q of boxes) {
      const za = Math.max(q.z0, lo), zb = Math.min(q.z1, hi);
      if (zb - za < 1e-5) continue;
      const [bld, m] = q.part === 'glass' ? [Gp, glass] : [Fp, frame];
      if (horiz) bld.mesh.box(q.u0, c + q.v0, q.u1, c + q.v1, za, zb, m);
      else bld.mesh.box(c + q.v0, q.u0, c + q.v1, q.u1, za, zb, m);
    }
    if (head > this.H) editNew(Gp.mesh, before, (tr) => (tr.p.every((p) => Math.abs(p[2] - this.H) < 1e-4) ? null : undefined));
  }

  /** A door leaf from the openings library (#357), hinge at the origin: leaf and panels in the door's material,
   *  glass in the house's glass (so the viewer's glazing applies), the handle in steel. Laid out at its full
   *  height and pressed into h (the leaf under the cut), so the outside view's stretch gives it back true. */
  styledLeaf(mesh: Mesh, st: DoorStyle, width: number, fullH: number, h: number, leaf: Material): void {
    // (leafBoxes takes the style's own glass, #916)
    // recessed panels a touch darker and grooves darker still, so a styled leaf reads without shadows (#527)
    this.leafBoxes(mesh, doorLeaf(st, width, fullH), width, fullH, h, leaf, this.glassOf(st));
  }

  leafBoxes(mesh: Mesh, boxes: StyleBox[], width: number, fullH: number, h: number, leaf: Material, glass = this.m_glass): void {
    const mat = { leaf, panel: this.M.shade(leaf, 0.92), frame: leaf, sill: leaf, bar: leaf, groove: this.M.shade(leaf, 0.7), glass, handle: this.M.get('steel') };
    const k = h / fullH;
    for (const q of boxes) {
      if (q.part === 'leaf' && q.u1 - q.u0 >= width - 1e-6 && q.z1 - q.z0 >= fullH - 1e-6) roundedBox(mesh, q.u0, q.v0, q.u1, q.v1, 0, h, leaf, 0.008);
      else mesh.box(q.u0, q.v0, q.u1, q.v1, q.z0 * k, q.z1 * k, mat[q.part]);
    }
  }

  // ---------------------------------------------------------------- doors
  /** A door leaf with its origin on the hinge; with an entity (a door contact) the card swings it
   *  while the sensor is on. Outer doors stretch to full height in the outside view. */
  door(d: Door): SceneNode {
    const element = d.element ?? 'door:' + doorSlug(d.name);   // d.element: a detached building's own id (#609)
    const reg = this.o.registerSizes?.[element] ?? {};
    const word = DOOR_WORD[this.house.language] ?? 'Door';
    const width = reg.width ?? d.width;
    const st = d.style ? lookupStyle(d.style, this.house.openingStyles) : undefined;
    const { fullH, tr } = this.leafTop(d);
    const h = Math.min(fullH, this.H);
    const lower = d.name.toLowerCase();
    const name = lower.startsWith('door') || lower.startsWith(word.toLowerCase()) ? d.name : word + ' ' + d.name;
    const b = new Part(name, d.src);
    if (st?.kind === 'door') this.styledLeaf(b.mesh, st, width, fullH, h, this.M.get(d.material));
    else roundedBox(b.mesh, 0, -0.022, width, 0.022, 0, h, this.M.get(d.material), 0.008);
    if (d.glass && st?.kind !== 'door') {   // a style's own glazing replaces the old glass strip
      const [g0, g1] = d.glass;
      roundedBox(b.mesh, g0, -0.026, g1, 0.026, 0.15 * h, 0.93 * h, this.M.get('door_glass'), 0.004);
    }
    const [hx, hy] = d.hinge, [fx, fy] = d.free;
    const dx = fx - hx, dy = fy - hy;
    const closed = (Math.atan2(dy, dx) * 180) / Math.PI;
    const [nx, ny] = d.opens_vec ?? ({ n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] } as Record<Side, V2>)[d.opens];
    const sign = -dy * nx + dx * ny > 0 ? 1 : -1;               // counter-clockwise opens towards `opens`
    const props: Record<string, unknown> = { role: 'door', stretch: round(fullH / h, 4), element, shell: d.outer ? 1 : null };
    if (d.entity && st?.kind === 'door' && st.overhead) {
      // an overhead door never swings: a sectional one slides up under the ceiling, an up-and-over one tilts up (#537)
      Object.assign(props, { entity_id: d.entity, kind: 'lift', lift: d.lift ?? round(fullH, 3), ...(st.overhead.sections === 1 ? { tilt: sign } : {}) });
    } else if (d.entity) Object.assign(props, { entity_id: d.entity, kind: 'door', swing: sign * Math.abs(d.swing) });
    const ob = this.done(b, props, [hx, hy, 0], closed + sign * (d.open ?? 0));
    const entry = { name: d.name, object: ob.name, hinge: [round(hx, 4), round(hy, 4)] as [number, number], width: round(width, 4),
                    height: tr ? fullH + tr.height + tr.bar : fullH, closed, dir: sign, dir_guess: false, outer: d.outer, entity: d.entity ?? null, src: d.src, ...(d.element ? { element: d.element } : {}) };
    this.bim.doors.push(entry);
    return ob;
  }

  /** A door with two leaves or a sliding one (#357, geom/door-forms.ts). Two hinged leaves are two door nodes on
   *  one entity and element, so they swing together. A sliding door is a group turned along its wall with its
   *  panels in it: the moving one is `kind: slide`, which the viewer moves along the group's x. */
  formDoor(d: Door): void {
    const element = d.element ?? 'door:' + doorSlug(d.name);
    const reg = this.o.registerSizes?.[element] ?? {};
    const word = DOOR_WORD[this.house.language] ?? 'Door';
    const lower = d.name.toLowerCase();
    const name = lower.startsWith('door') || lower.startsWith(word.toLowerCase()) ? d.name : word + ' ' + d.name;
    const st = lookupStyle(d.style!, this.house.openingStyles) as DoorStyle;
    const { fullH, tr } = this.leafTop(d);
    // a pocket door stops just under the cut: its top would lie in the wall's cap there
    const h = Math.min(fullH, d.form === 'pocket' ? this.H - 0.004 : this.H);
    const leaf = this.M.get(d.material), stretch = round(fullH / h, 4);
    const { width, side } = doorFrame(d);
    const [hx, hy] = d.hinge, closed = (Math.atan2(d.free[1] - hy, d.free[0] - hx) * 180) / Math.PI;
    const shell = d.outer ? 1 : null;
    let object = name;
    if (d.form === 'double') {
      const w = width / 2 - 0.002;
      for (const second of [false, true]) {
        const b = new Part(name, d.src);
        this.styledLeaf(b.mesh, st, w, fullH, h, leaf);
        const turn = second ? -side : side;
        this.done(b, { role: 'door', stretch, element, shell, entity_id: d.entity || null, kind: 'door', swing: turn * Math.abs(d.swing) },
          second ? [d.free[0], d.free[1], 0] : [hx, hy, 0], closed + (second ? 180 : 0) + turn * (d.open ?? 0));
      }
    } else if (d.form === 'folding') {
      // each panel hangs in the one before it (#883): the first turns out from the jamb, the next back twice as far, so
      // all fold up together from the one state. The first carries the stretch; the others stand in it
      const { n, w, half, from } = foldPanel({ ...d, width }), at = doorFrame(d).at(from, 0);
      const turn = side * Math.min(89, Math.abs(d.swing || 80)), open = side * Math.min(89, Math.abs(d.open ?? 0));
      let parent: SceneNode | null = null;
      for (let i = 0; i < n; i++) {
        const b = new Part(i ? `${name} panel ${i + 1}` : name, d.src), k = i === 0 ? 1 : i % 2 ? -2 : 2;
        const boxes = doorLeaf({ ...st, handle: false }, w - 0.004, fullH).map((q) => ({ ...q, v0: q.v0 * half / LEAF_HALF, v1: q.v1 * half / LEAF_HALF }));
        if (st.handle && i === n - 1) {
          const hz = Math.min(1.0, fullH / 2), u = w - 0.07;
          for (const s of [1, -1]) boxes.push({ u0: u, u1: u + 0.025, v0: Math.min(s * half, s * (half + 0.0015)), v1: Math.max(s * half, s * (half + 0.0015)), z0: hz - 0.09, z1: hz + 0.09, part: 'handle' });
        }
        this.leafBoxes(b.mesh, boxes, w - 0.004, fullH, h, leaf, this.glassOf(st));
        const props = { role: 'door', element, shell, entity_id: d.entity || null, kind: 'door', swing: k * turn };
        if (!parent) { parent = this.done(b, { ...props, stretch }, [at[0], at[1], 0], closed + open); continue; }
        const node: SceneNode = { name: b.name, loc: [w, 0, 0], rot: k * open, mesh: b.mesh, extras: { src: d.src, ...Object.fromEntries(Object.entries(props).filter(([, v]) => v !== null)) } };
        (parent.children ??= []).push(node);
        parent = node;
      }
    } else {
      const children: SceneNode[] = [];
      const panels = slidePanels(d.form!, width, d.thick ?? 0.12);
      panels.forEach((p, i) => {
        const b = new Part(p.moving ? name : name + ' fixed', d.src);
        // flush pulls instead of lever handles, which would catch on the wall and on the other panel
        const boxes = doorLeaf({ ...st, handle: false }, p.w, fullH).map((q) => ({ ...q, v0: q.v0 * p.half / LEAF_HALF, v1: q.v1 * p.half / LEAF_HALF }));
        if (st.handle && p.w >= 0.3) {
          const hz = Math.min(1.0, fullH / 2), u = i === 0 ? p.w - 0.075 : 0.045;
          for (const s of [1, -1]) boxes.push({ u0: u, u1: u + 0.025, v0: Math.min(s * p.half, s * (p.half + 0.0015)), v1: Math.max(s * p.half, s * (p.half + 0.0015)), z0: hz - 0.09, z1: hz + 0.09, part: 'handle' });
        }
        this.leafBoxes(b.mesh, boxes, p.w, fullH, h, leaf, this.glassOf(st));
        children.push({ name: b.name, loc: [p.u0, side * p.v, 0], mesh: b.mesh, extras: {
          src: d.src, role: p.moving ? 'door' : 'trim', stretch, ...(shell ? { shell } : {}),
          ...(p.moving ? { element, kind: 'slide', slide: round(p.dx, 4), ...(d.entity ? { entity_id: d.entity } : {}) } : {}) } });
      });
      if (d.form === 'sliding') {   // the track it hangs from, over the opening and where the leaf parks
        const b = new Part(name + ' track', d.src), t = (d.thick ?? 0.12) / 2;
        const [v0, v1] = [side * (t + 0.012), side * (t + 0.062)].sort((a, c) => a - c);
        b.mesh.box(-width, v0, width, v1, h + 0.004 * h / fullH, h + 0.04 * h / fullH, this.M.get('steel'));
        children.push({ name: b.name, loc: [0, 0, 0], mesh: b.mesh, extras: { src: d.src, role: 'trim', stretch, ...(shell ? { shell } : {}) } });
      }
      const node: SceneNode = { name: name + ' slides', loc: [hx, hy, this.Z], rot: closed, extras: { src: d.src }, children };
      this.objects.push(node);
      object = name;
    }
    const entry = { name: d.name, object, hinge: [round(hx, 4), round(hy, 4)] as [number, number], width: round(d.width, 4),
      height: tr ? fullH + tr.height + tr.bar : fullH, closed, dir: side, dir_guess: false, outer: d.outer, entity: d.entity ?? null, src: d.src, ...(d.element ? { element: d.element } : {}) };
    this.bim.doors.push(entry);
  }

  // ---------------------------------------------------------------- rooms
  rooms(): void {
    this.baseSlab();
    this.buildup();
    const glow = this.M.get('room_glow');
    for (const r of this.s.rooms) {
      const floorRef = r.floor === undefined ? ROOM_FLOOR : r.floor;
      if (floorRef) {
        const fl = new Part('Floor ' + r.name, r.src);
        const fm = this.M.get(floorRef);
        this.laid(fl.mesh, r, -0.04, 0, fm);
        this.done(fl, { role: 'floor' });
      }
      const b = new Part('Room ' + r.key, r.src);
      this.laid(b.mesh, r, 0.008, 0.012, glow);
      this.done(b, { room: r.key });
      const [x0, y0, x1, y1] = r.rects[0];
      this.twin.rooms.push({ key: r.key, area: r.area ?? null, label: r.name,
                             center: [round((x0 + x1) / 2, 3), round((y0 + y1) / 2, 3), round(this.Z, 3)],
                             temperature: r.temperature ?? null, humidity: r.humidity ?? null,
                             ...Object.fromEntries((['co2', 'pm25', 'voc'] as const).filter((k) => r[k]).map((k) => [k, r[k]])) });   // #970, additive
      this.bim.rooms.push({ key: r.key, area: r.area ?? null, label: r.name, rects: r.rects, src: r.src,
                            ...(r.points?.length ? { points: r.points } : {}) });
    }
  }

  /** The floor's build-up (#37): one part per layer of each build-up (the floor's, a room's, a
   *  zone's), stacked down from the floor's level, and the layers in the building data. */
  buildup(): void {
    const regions = buildupRegions(this.s);
    if (!regions.length) return;
    this.bim.buildup = regions.map((reg) => ({
      id: reg.id, label: reg.label, ...(reg.src ? { src: reg.src } : {}),
      layers: reg.layers.map((l, i) => {
        const p = new Part(`Build-up ${reg.label}: ${l.name}`, reg.src);
        layerMesh(p.mesh, reg, i, this.M.get(l.material));
        const ob = this.done(p, layerExtras(reg, i));
        return { name: l.name, thickness: l.thickness, material: l.material, object: ob.name };
      }),
      polys: reg.polys.map((poly) => poly.map(([x, y]) => [round(x, 4), round(y, 4)] as [number, number])),
    }));
  }

  /** A plain slab under the walled space no room covers (#144), in the floor's own thickness. */
  baseSlab(): void {
    const rects = baseSlabRects(this.s);
    if (!rects.length) return;
    const p = new Part('Base slab');
    const m = this.M.get('concrete');
    for (const [x0, y0, x1, y1] of rects) p.mesh.box(x0, y0, x1, y1, -0.04, 0, m);
    this.done(p, { role: 'base_slab' });
  }

  /** A room's floor from z0 to z1 with the stairwells of the stairs below cut away (#132). A room
   *  drawn by points is cut whatever its shape (#679). */
  laid(mesh: Mesh, r: Floor['rooms'][number], z0: number, z1: number, m: Material): void {
    const wells = this.s.wells ?? [];
    if (wells.some((w) => w.polys)) {                 // a round opening (over a spiral stair)
      for (const p of cutWells(r, wells)) if (p.length >= 3) mesh.slab(p, z0, z1, m);
      return;
    }
    if (r.points?.length) {
      const pieces = minusRects(r.points as V2[], wells.flatMap((w) => w.rects));
      for (const p of pieces) if (p.length >= 3) mesh.slab(p, z0, z1, m);
      return;
    }
    for (const rect of r.rects) for (const [x0, y0, x1, y1] of minusWells(rect as [number, number, number, number], wells)) mesh.box(x0, y0, x1, y1, z0, z1, m);
  }

  /** The balustrade round each stairwell opening over this floor: posts at the ends and at most
   *  1.1 m apart, a handrail on them and a rail halfway. One object per stair, standing on the floor. */
  wells(): void {
    for (const [k, w] of (this.s.wells ?? []).entries()) {
      if (!w.rail.length) continue;
      const m = this.M.get(w.material ?? 'steel');
      const b = new Part(w.kind ? `Void railing ${k + 1}` : `Stairwell railing ${k + 1}`, w.src);
      const H = w.height, PW = 0.02;
      for (const piece of w.rail) {
        const [x0, y0, x1, y1] = wellRail(w, piece);
        const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / 1.1));
        const at = (t: number): [number, number] => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
        for (let j = 0; j <= n; j++) { const [x, y] = at(j / n); b.mesh.box(x - PW, y - PW, x + PW, y + PW, 0, H, m); }
        for (const [z, r] of [[H - 0.03, 0.03], [H * 0.5, 0.012]]) bar(b.mesh, [x0, y0, z], [x1, y1, z], r, m);   // the handrail's top is the height
      }
      this.done(b, { role: 'stairs', well: 1, ...(w.kind ? { void: 1 } : {}) });
    }
  }

  /** Solid blocks (#87): a mass from the floor up, cut at the floor view's height like a wall (a filled
   *  top in the wall-cut colour), with the rest above the cut as an upper part that fades with the walls. */
  blocks(): void {
    (this.s.blocks ?? []).forEach((b, i) => {
      const H = this.H, top = b.height ?? this.FULL, m = this.M.get(b.material);
      const name = b.name || `Block ${i + 1}`;
      const low = new Part(name, b.src);
      if (b.cuts) cutMesh(low.mesh, b.points, b.cuts, 0, Math.min(top, H), m, { top: top > H + 1e-6 ? this.m_cap : m });
      else low.mesh.slab(b.points, 0, Math.min(top, H), m, top > H + 1e-6 ? this.m_cap : m);
      this.done(low, { role: 'walls', block: 1 });
      if (top <= H + 1e-6) return;
      const up = new Part(`${name} upper`, b.src);
      if (b.cuts) cutMesh(up.mesh, b.points, b.cuts, H - OVERLAP, top, m, { openBottom: true });
      else {
        up.mesh.slab(b.points, H - OVERLAP, top, m);
        editNew(up.mesh, null, (t) => (t.n[2] < -0.9 ? null : undefined));
      }
      this.done(up, { role: 'wall_upper', upper: UPPER_FADES });
    });
  }

  /** Balconies (#123): the slab and its railing, outside an outer wall, level with this floor. */
  balconies(): void {
    (this.s.balconies ?? []).forEach((b, i) => {
      const { slab, rail } = balconyMeshes(b, this.M);
      const name = b.name || `Balcony ${i + 1}`;
      const sp = new Part(name, b.src);
      sp.mesh = slab;
      this.done(sp, { role: 'balcony' });
      if (rail) { const rp = new Part(`${name} railing`, b.src); rp.mesh = rail; this.done(rp, { role: 'balcony' }); }
    });
  }

  /** Straight stairs: {rect, up: n|s|e|w, rise (default: the floor's height + 0.2), steps}. Also
   *  their building data (treads and the mesh, as run.py read them from the stairs object). */
  stairs(): void {
    const out: unknown[] = [], next = this.levelAbove();
    // the last tread at the level of the floor above reaches in under that floor's edge
    const topOf = (z: number) => (next !== null && Math.abs(z - next) < HAIR ? next - HAIR : z);
    this.s.stairs.forEach((st, i) => {
      const [x0, y0, x1, y1] = st.rect.map(Number);
      const up = st.up ?? 'n';
      const rise = Number(st.rise ?? this.FULL + 0.2);
      const n = Math.trunc(st.steps ?? Math.max(3, pyRound(rise / 0.18)));
      const b = new Part(`Stairs ${i + 1}`, `${this.key}.stairs[${i}]`);
      const cut = new Cut(b, new Part(`Stairs ${i + 1} upper`, `${this.key}.stairs[${i}]`), this.H);
      const m = this.M.get(st.material ?? 'oak');
      const data = { name: b.name, treads: [] as unknown[], mesh: { v: [] as number[][], f: [] as number[][] } };
      const step = (bx0: number, by0: number, bx1: number, by1: number, z0: number, z1: number) => {
        cut.box(bx0, by0, bx1, by1, z0, topOf(z1), m);
        // the vertices and faces of Blender's cube, in its order
        const k = data.mesh.v.length;
        for (const x of [bx0, bx1]) for (const y of [by0, by1]) for (const z of [z0, z1]) data.mesh.v.push([round(x, 4), round(y, 4), round(z, 4)]);
        data.mesh.f.push(...[[0, 1, 3, 2], [2, 3, 7, 6], [6, 7, 5, 4], [4, 5, 1, 0], [2, 6, 4, 0], [7, 3, 1, 5]].map((f) => f.map((v) => v + k)));
        data.treads.push({ z: round(z1, 3), pts: [[bx1, by1], [bx0, by1], [bx0, by0], [bx1, by0]].map(([x, y]) => [round(x, 4), round(y, 4)]) });
      };
      const rail = st.railing && st.railing !== 'none';
      const layout: RunPart[] = [];
      if (rail || st.z !== undefined || (st.shape && st.shape !== 'straight') || st.landing !== undefined || st.under !== undefined) {
        const wedge = (p: V2[], z0: number, z1: number) => {
          cut.slab(p, z0, topOf(z1), m);
          const k = data.mesh.v.length, c = p.length;
          for (const z of [z0, z1]) for (const [x, y] of p) data.mesh.v.push([round(x, 4), round(y, 4), round(z, 4)]);
          data.mesh.f.push(p.map((_, j) => k + c - 1 - j), p.map((_, j) => k + c + j), ...p.map((_, j) => [j, (j + 1) % c, c + ((j + 1) % c), c + j].map((v) => v + k)));
          data.treads.push({ z: round(z1, 3), pts: p.map(([x, y]) => [round(x, 4), round(y, 4)]) });
        };
        this.runs(st, step, wedge, cut, layout);
        this.doneCut(cut);
        this.pole(st, i);
        if (rail) this.railing(st, i, layout);
        out.push(data);
        return;
      }
      for (let k = 0; k < n; k++) {
        const z = (rise * (k + 1)) / n;
        const t0 = k / n, t1 = (k + 1) / n;
        if (up === 'n' || up === 's') {
          const [a, c] = up === 'n' ? [y0 + (y1 - y0) * t0, y0 + (y1 - y0) * t1] : [y1 - (y1 - y0) * t1, y1 - (y1 - y0) * t0];
          step(x0, a, x1, c, Math.max(0, z - 0.05), z);
        } else {
          const [a, c] = up === 'e' ? [x0 + (x1 - x0) * t0, x0 + (x1 - x0) * t1] : [x1 - (x1 - x0) * t1, x1 - (x1 - x0) * t0];
          step(a, y0, c, y1, Math.max(0, z - 0.05), z);
        }
      }
      this.doneCut(cut);
      out.push(data);
    });
    this.bim.stairs = out;
  }

  /** A stair's two objects: below the cut, and the part above it (only when it has one). */
  doneCut(c: Cut): void {
    const split = c.up.size > 0;                       // its low part has a cap at the cut (not a tread: building.json skips it)
    this.done(c.low, { role: 'stairs', ...(split ? { stair_cut: c.at } : {}) });
    if (split) this.done(c.up, { upper: UPPER_FADES, role: 'stairs' });
  }

  /** A stair's railing (`railing: left|right|both`, left and right as you walk up): posts and a
   *  handrail along each flight's open side, and round a landing where the side is open. The rail
   *  stands 0.9 m over the treads; a post on the first and last tread of a flight and on every
   *  third between, and at the corners of a landing's route and at most 1.2 m apart. */
  railing(st: Floor['stairs'][number], i: number, layout: RunPart[]): void {
    const side = st.railing as 'left' | 'right' | 'both';
    const m = this.M.get(st.railing_material ?? 'steel');
    const b = new Part(`Stairs ${i + 1} railing`, `${this.key}.stairs[${i}]`);
    const cut = new Cut(b, new Part(`Stairs ${i + 1} railing upper`, `${this.key}.stairs[${i}]`), this.H);
    const H = STAIR_RAIL_HEIGHT, PW = 0.02;
    for (const sd of side === 'both' ? (['left', 'right'] as const) : [side]) {
      const pts = railStops(layout, sd).map(([x, y, z]) => [x, y, z + H] as V3);
      // posts, and a handrail through their tops (a bar a 5 cm square)
      for (const [x, y, z] of pts) {
        const base = z - H;
        cut.box(x - PW, y - PW, x + PW, y + PW, base, z, m);
      }
      for (let j = 0; j + 1 < pts.length; j++) cut.bar(pts[j], pts[j + 1], 0.03, m);
    }
    if (!b.size && !cut.up.size) return;
    this.doneCut(cut);
  }

  /** The railings of their own bound to this floor's stairs (#764, site.features type railing with `stair`): they
   *  follow the flight (normalize gives each its line and the tread's top under each point, `zs`) and are cut at
   *  the floor view's height like the stair's own railing. Style `rail` is the stair's look (posts on the treads
   *  and a handrail, as its own railing); the other styles are the fence builder's, raked along the slope. */
  boundRailings(): void {
    for (const r of this.s.railings ?? []) {
      if (!r.stair || !r.zs || r.points.length < 2) continue;
      const m = this.M.get(r.material);
      const low = new Part(r.name, r.src), up = new Part(`${r.name} upper`, r.src);
      const cut = new Cut(low, up, this.H);
      const H = r.height ?? STAIR_RAIL_HEIGHT, PW = 0.02;
      const pts = r.points.map((p, k) => [p[0], p[1], r.zs![k]! + r.z] as V3);
      if (r.style === 'rail') {
        for (const [x, y, z] of pts) cut.box(x - PW, y - PW, x + PW, y + PW, z, z + H, m);
        for (const [dz, rad] of [[H, 0.03]] as const) {   // posts and a handrail, as the stair's own railing (#791)
          for (let j = 0; j + 1 < pts.length; j++) cut.bar([pts[j][0], pts[j][1], pts[j][2] + dz], [pts[j + 1][0], pts[j + 1][1], pts[j + 1][2] + dz], rad, m);
        }
      } else {
        const mesh = new Mesh();
        slopedRailing(mesh, r, pts, this.M);
        const parts = splitAt(mesh, this.H);
        low.mesh = parts.low; up.mesh = parts.up;
      }
      if (r.handrail && r.style !== 'rail') {
        for (let j = 0; j + 1 < pts.length; j++) cut.bar([pts[j][0], pts[j][1], pts[j][2] + H + 0.075], [pts[j + 1][0], pts[j + 1][1], pts[j + 1][2] + H + 0.075], 0.025, m);
      }
      const split = !up.mesh.empty;
      this.done(low, { role: 'stairs', uid: r.uid, feature: 'railing', stair: r.stair, ...(split ? { stair_cut: this.H } : {}) });
      if (split) this.done(up, { upper: UPPER_FADES, role: 'stairs', uid: r.uid, feature: 'railing', stair: r.stair });
    }
  }

  /** A spiral stair's pole (#876): from its foot to the height of a handrail over the top, in the railing's material. */
  pole(st: Floor['stairs'][number], i: number): void {
    const L = stairLayout(st, this.FULL), S = L.spiral;
    if (!S) return;
    const src = `${this.key}.stairs[${i}]`, cut = new Cut(new Part(`Stairs ${i + 1} pole`, src), new Part(`Stairs ${i + 1} pole upper`, src), this.H);
    cut.cyl(S.centre[0], S.centre[1], S.pole, L.base, L.base + L.rise + STAIR_RAIL_HEIGHT, this.M.get(st.railing_material ?? 'steel'));
    this.doneCut(cut);
  }

  /** A stair in flights and landings (geom/stair-layout.ts): from z (above the floor) up `rise` in
   *  `steps` treads; a straight one with a landing halfway, an L turning on a corner landing, a U
   *  turning back on a landing across its end, either of them on wedge steps, or a spiral. Treads are 5 cm thick, landings 15 cm; `under` fills
   *  below them in `under_material` (`solid`: down to the floor, or to its foot when it starts below
   *  the floor; a number: that deep under the step below, a closed stair with a stepped underside). */
  runs(st: Floor['stairs'][number], step: (bx0: number, by0: number, bx1: number, by1: number, z0: number, z1: number) => void,
       wedge: (poly: V2[], z0: number, z1: number) => void, b: Cut, layout?: RunPart[]): void {
    const L = stairLayout(st, this.FULL);
    const under = st.under, um = under !== undefined ? this.M.get(st.under_material ?? 'white') : null;
    const foot = Math.min(0, L.base);                   // the floor, or the stair's foot below it (front steps down to the garden)
    for (const p of L.parts) {
      layout?.push({ flight: p.flight, dir: p.dir, treads: p.treads, ...(p.wedges ? { wedges: p.wedges } : {}) });
      for (const t of p.treads) {
        const z0 = Math.max(L.base, t.z - treadThickness(p));
        if (t.poly) wedge(t.poly, z0, t.z); else step(...t.rect, z0, t.z);
        if (!um) continue;
        const low = under === 'solid' ? foot : Math.max(foot, t.z - L.riser - Number(under));
        if (z0 - low <= 1e-4) continue;
        if (t.poly) b.slab(t.poly, low, z0, um); else b.box(...t.rect, low, z0, um);
      }
    }
  }

  // ---------------------------------------------------------------- sensors
  sensors(): void {
    // sensors not yet bound to an entity (#38) are the editor's only
    for (const mo of this.s.motion) if (mo.entity) this.twin.motion.push({ entity: mo.entity, room: mo.room });
    for (const lk of this.s.leaks) {
      if (!lk.entity) continue;
      const [x, y] = lk.at;
      this.twin.leaks.push({ entity: lk.entity, point: [round(x, 3), round(y, 3), round(this.Z + 0.02, 3)] });
    }
    for (const p of this.s.power) {
      if (!p.sensor || !p.at) continue;
      const [x, y, z] = [...p.at, 0.5].slice(0, 3);
      this.twin.power.push({ sensor: p.sensor, label: p.label ?? p.sensor, kind: p.kind ?? 'appliance',
                             point: [round(x, 3), round(y, 3), round(this.Z + z, 3)] });
    }
  }

  /** Under a sloping ceiling: each room's floor area with at least 1.9 m, and the headroom grid (run.py). */
  headroom(): void {
    const ceil = this.ceil, b = this.bim;
    if (!ceil || !b.walls.length) return;
    const step = 0.05;
    for (const r of b.rooms) {
      let n = 0;
      const floor = onRoomFloor(this.s, r);
      for (const [x0, y0, x1, y1] of r.rects) {
        const nx = pyRound((x1 - x0) / step), ny = pyRound((y1 - y0) / step);
        for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
          const x = x0 + (i + 0.5) * step, y = y0 + (j + 0.5) * step;
          if (floor(x, y) && ceil(x, y) >= 1.9) n++;
        }
      }
      r.area_190 = round(n * step * step, 2);
    }
    const xs = b.walls.flatMap((w) => [w.rect[0], w.rect[2]]), ys = b.walls.flatMap((w) => [w.rect[1], w.rect[3]]);
    const gx0 = Math.min(...xs), gx1 = Math.max(...xs), gy0 = Math.min(...ys), gy1 = Math.max(...ys);
    const grid: number[][] = [];
    for (let j = 0; j < Math.trunc((gy1 - gy0) / step) + 1; j++) {
      const row: number[] = [];
      for (let i = 0; i < Math.trunc((gx1 - gx0) / step) + 1; i++) row.push(round(ceil(gx0 + i * step, gy0 + j * step), 3));
      grid.push(row);
    }
    b.headroom = { h: 1.9, x0: gx0, y0: gy0, step, grid };
  }
}

// ------------------------------------------------------------------ helpers

/** The solid wall round the holes of `ops` between lo and hi, z0..z1: the wall is cut along its length at every opening edge, and in each
 *  stretch the parts between the openings' gaps (a gap is [bottom, top] of one opening there) are handed to `put`. Openings that share a
 *  stretch (a window with a transom window above it) each leave their own gap and the wall between them stays (#635). */
export function wallAround<O extends { a: number; b: number }>(ops: readonly O[], lo: number, hi: number, z0: number, z1: number,
    gapOf: (op: O) => [number, number], put: (a: number, b: number, z0: number, z1: number) => void): void {
  const cuts = [...new Set([lo, hi, ...ops.flatMap((o) => [o.a, o.b]).filter((v) => v > lo && v < hi)])].sort((p, q) => p - q);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    const gaps = ops.filter((o) => o.a <= a + 1e-9 && o.b >= b - 1e-9).map(gapOf).sort((p, q) => p[0] - q[0]);
    let at = z0;
    for (const [g0, g1] of gaps) {
      if (g0 > at) put(a, b, at, Math.min(g0, z1));
      at = Math.max(at, g1);
    }
    if (at < z1) put(a, b, at, z1);
  }
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Whether a curved wall's `out` side (n/s/e/w) is its left at the arc's middle. */
function arcSideOut(arc: NonNullable<Wall['arc']>, out: Side): boolean {
  const { left } = arcFrame(arc, arc.length / 2);
  const d = ({ n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] } as Record<Side, V2>)[out];
  return left[0] * d[0] + left[1] * d[1] > 0;
}

/** a..b in pieces at the ends of the stretches `feet` ([from, to, foot]), each with the height its foot is raised to
 *  (-Infinity where none is): the highest of the stretches over it (#921). Without any, a..b whole. */
export function raisedFoot(a: number, b: number, feet: readonly [number, number, number][]): [number, number, number][] {
  if (!feet.length) return [[a, b, -Infinity]];
  const at = [...new Set([a, b, ...feet.flatMap(([p, q]) => [p, q]).filter((u) => u > a + 1e-6 && u < b - 1e-6)])].sort((p, q) => p - q);
  const out: [number, number, number][] = [];
  for (let k = 0; k + 1 < at.length; k++) {
    const p = at[k]!, q = at[k + 1]!, m = (p + q) / 2;
    const foot = Math.max(-Infinity, ...feet.filter(([f0, f1]) => f0 <= m && m <= f1).map((f) => f[2]));
    const prev = out[out.length - 1];
    if (prev && prev[2] === foot) prev[1] = q; else out.push([p, q, foot]);
  }
  return out;
}

/** Python's round(x, n) (near enough: halves away from zero after scaling). */
export function round(x: number, n = 0): number {
  const f = 10 ** n;
  return Math.round((x + Math.sign(x) * Number.EPSILON * Math.abs(x)) * f) / f;
}

/** Python's round(x) to an integer: halves to even. */
export function pyRound(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** An id stem the way ha-home-studio's spec.slug makes one. */
export function slug(s: string): string {
  let t = String(s).toLowerCase();
  for (const [a, b] of [['å', 'a'], ['ä', 'a'], ['ö', 'o'], ['é', 'e'], ['ü', 'u'], ['ø', 'o'], ['æ', 'ae']]) t = t.split(a).join(b);
  return t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** A door's id stem: its name without the word door (in English or the house's language). */
export function doorSlug(s: string): string {
  for (const w of ['Door', ...Object.values(DOOR_WORD)]) if (s.startsWith(w + ' ')) return slug(s.slice(w.length + 1));
  return slug(s);
}
