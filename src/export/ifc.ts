// IFC export: a built house as an IFC4 STEP physical file (ISO 16739, `.ifc`), for BIM tools
// (BlenderBIM/Bonsai, FreeCAD, IfcOpenShell, xeokit ...). Port and extension of ha-home-studio's
// builder/home_studio_ha/drawings/ifc.py: it works from building.json (BimFloor/BimWall, the walls,
// openings, doors and rooms the build records) plus the scene nodes (furniture, lamps, roofs).
//
// What goes in: IfcProject (SI units), IfcSite, IfcBuilding, one IfcBuildingStorey per floor at its
// elevation; IfcWall (extruded footprint x ceiling height) with IfcOpeningElement voids, filled by
// IfcDoor and IfcWindow; IfcCovering (the facade skins); IfcSlab per floor; IfcSpace per room with
// its name and area; IfcStair; IfcRoof / IfcChimney as faceted meshes; furniture, lamps and outdoor
// things as IfcFurnishingElement / IfcLightFixture / IfcBuildingElementProxy faceted meshes with
// their material colours.
// Placement: house z-up metres as is; every element is placed relative to its storey (which sits at
// its elevation). GlobalIds are a hash of a stable key (the element id), so a re-export keeps them.
// Property sets: Pset_WallCommon, Pset_HomeStudio {ElementId, Source, HAEntityId, Material ...}.

import type { House } from '../core/spec.ts';
import type { BimFloor, BimWall, BuildResult, SceneNode } from '../geom/scene.ts';
import { faceNormal, type V3 } from '../geom/mesh.ts';
import { triangulate } from '../geom/triangulate.ts';
import { makeElements, makeWalls, pyRound } from './elements.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { arcBand, arcPoint } from '../geom/arc.ts';
import { sha1Hex } from './twin.ts';

export interface IfcOptions {
  name: string;                  // the project / file name
  author?: string;
  now?: Date;                    // the header's timestamp (default: now)
}

// ---------------------------------------------------------------------------------------------
// STEP syntax

class Ref { constructor(readonly id: number) {} }
class Raw { constructor(readonly s: string) {} }
const en = (s: string) => new Raw('.' + s + '.');
const int = (n: number) => new Raw(String(Math.round(n)));
const DEFAULT = new Raw('*');

/** A STEP string: apostrophes doubled, backslashes doubled, non-ASCII as \X2\....\X0\. */
export function stepString(s: string): string {
  let out = '', run = '';
  const flush = () => {
    if (run) { out += '\\X2\\' + run + '\\X0\\'; run = ''; }
  };
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) {
      flush();
      out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch;
    } else if (c < 32) {
      continue;
    } else {
      if (c > 0xffff) { const u = c - 0x10000; run += hex4(0xd800 + (u >> 10)) + hex4(0xdc00 + (u & 0x3ff)); }
      else run += hex4(c);
    }
  }
  flush();
  return "'" + out + "'";
}
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

function real(x: number): string {
  let r = Math.round(x * 1e6) / 1e6;
  if (Object.is(r, -0) || !Number.isFinite(r)) r = 0;
  const s = String(r);
  return /[.e]/.test(s) ? s : s + '.';
}

type Val = null | undefined | number | boolean | string | Ref | Raw | Val[];
type PVal = Val | { kind: string; v: Val };

function v(x: Val): string {
  if (x === null || x === undefined) return '$';
  if (x instanceof Ref) return '#' + x.id;
  if (x instanceof Raw) return x.s;
  if (typeof x === 'number') return real(x);
  if (typeof x === 'boolean') return x ? '.T.' : '.F.';
  if (typeof x === 'string') return stepString(x);
  return '(' + x.map(v).join(',') + ')';
}
const typed = (t: string, x: Val) => new Raw(`${t}(${v(x)})`);

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/** The 22-character IFC GlobalId (base 64 of 128 bits) from a hash of `key`. */
export function globalId(key: string): string {
  let n = BigInt('0x' + sha1Hex(new TextEncoder().encode(key)).slice(0, 32));
  let s = '';
  for (let i = 0; i < 22; i++) { s = B64[Number(n & 63n)] + s; n >>= 6n; }
  return s;
}

// ---------------------------------------------------------------------------------------------

type Pt2 = [number, number];
interface Frame { place: Ref; len: number; t: number; u0: number; end: (u: number) => Pt2; }   // a wall's local frame

const hexRgb = (c: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  const n = m ? parseInt(m[1], 16) : 0x888888;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

class Model {
  lines: string[] = [];
  private used = new Set<string>();
  private styles = new Map<string, Ref>();
  private materials = new Map<string, Ref>();
  private pending = new Map<string, Ref[]>();       // material key -> elements to associate
  ctx!: Ref;

  e(type: string, ...args: Val[]): Ref {
    const id = this.lines.length + 1;
    this.lines.push(`#${id}=${type}(${args.map(v).join(',')});`);
    return new Ref(id);
  }

  gid(key: string): string {
    let k = key, n = 1;
    while (this.used.has(k)) k = `${key}#${++n}`;
    this.used.add(k);
    return globalId(k);
  }

  /** An IfcRoot entity: GlobalId from key, then the type's own attributes. */
  root(type: string, key: string, name: string | null, ...rest: Val[]): Ref {
    return this.e(type, this.gid(key), null, name, ...rest);
  }

  pt(x: number, y: number, z?: number): Ref { return this.e('IFCCARTESIANPOINT', z === undefined ? [x, y] : [x, y, z]); }
  dir(x: number, y: number, z: number): Ref { return this.e('IFCDIRECTION', [x, y, z]); }
  ax3(loc: [number, number, number] = [0, 0, 0], axis?: [number, number, number], ref?: [number, number, number]): Ref {
    return this.e('IFCAXIS2PLACEMENT3D', this.pt(...loc), axis ? this.dir(...axis) : null, ref ? this.dir(...ref) : null);
  }
  place(rel: Ref | null, loc: [number, number, number] = [0, 0, 0], xdir?: Pt2): Ref {
    const ref = xdir && (Math.abs(xdir[0] - 1) > 1e-9 || Math.abs(xdir[1]) > 1e-9) ? ([xdir[0], xdir[1], 0] as [number, number, number]) : undefined;
    return this.e('IFCLOCALPLACEMENT', rel, this.ax3(loc, undefined, ref));
  }

  // ---- geometry
  private polyProfile(pts: Pt2[]): Ref {
    const poly = this.e('IFCPOLYLINE', [...pts, pts[0]].map(([x, y]) => this.pt(x, y)));
    return this.e('IFCARBITRARYCLOSEDPROFILEDEF', en('AREA'), null, poly);
  }
  private rectProfile(x0: number, y0: number, x1: number, y1: number): Ref {
    return this.e('IFCRECTANGLEPROFILEDEF', en('AREA'), null,
      this.e('IFCAXIS2PLACEMENT2D', this.pt((x0 + x1) / 2, (y0 + y1) / 2), null), x1 - x0, y1 - y0);
  }
  /** A prism from a plan polygon, from z0 up to z1 (local coordinates). */
  prism(pts: Pt2[], z0: number, z1: number): Ref {
    return this.e('IFCEXTRUDEDAREASOLID', this.polyProfile(pts), this.ax3([0, 0, z0]), this.dir(0, 0, 1), z1 - z0);
  }
  box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number): Ref {
    return this.e('IFCEXTRUDEDAREASOLID', this.rectProfile(x0, y0, x1, y1), this.ax3([0, 0, z0]), this.dir(0, 0, 1), z1 - z0);
  }
  /** A vertical-plane solid: the profile in the local x-z plane, extruded across y from y0 to y1. */
  vsolid(profile: Ref, y0: number, y1: number): Ref {
    return this.e('IFCEXTRUDEDAREASOLID', profile, this.ax3([0, y1, 0], [0, -1, 0], [1, 0, 0]), this.dir(0, 0, 1), y1 - y0);
  }
  vrect(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number): Ref {
    return this.vsolid(this.rectProfile(x0, z0, x1, z1), y0, y1);
  }
  vring(x0: number, z0: number, x1: number, z1: number, wall: number, y0: number, y1: number): Ref {
    const prof = this.e('IFCRECTANGLEHOLLOWPROFILEDEF', en('AREA'), null,
      this.e('IFCAXIS2PLACEMENT2D', this.pt((x0 + x1) / 2, (z0 + z1) / 2), null), x1 - x0, z1 - z0, wall, null, null);
    return this.vsolid(prof, y0, y1);
  }

  style(item: Ref, key: string, color: [number, number, number], alpha = 1): void {
    let st = this.styles.get(key);
    if (!st) {
      const rend = this.e('IFCSURFACESTYLERENDERING', this.e('IFCCOLOURRGB', null, color[0], color[1], color[2]),
        alpha < 1 ? 1 - alpha : 0, null, null, null, null, null, null, en('NOTDEFINED'));
      st = this.e('IFCSURFACESTYLE', key, en('BOTH'), [rend]);
      this.styles.set(key, st);
    }
    this.e('IFCSTYLEDITEM', item, [st], null);
  }

  /** Triangle soup (x y z per vertex, 3 per triangle) -> an IfcTriangulatedFaceSet. */
  faceSet(pos: number[], flip = false): Ref | null {
    const index = new Map<string, number>(), pts: number[][] = [], faces: Val[] = [];
    const vid = (x: number, y: number, z: number) => {
      const k = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
      let i = index.get(k);
      if (i === undefined) { i = pts.length; index.set(k, i); pts.push([pyRound(x, 4), pyRound(y, 4), pyRound(z, 4)]); }
      return i + 1;
    };
    for (let i = 0; i + 8 < pos.length; i += 9) {
      const a = vid(pos[i], pos[i + 1], pos[i + 2]), b = vid(pos[i + 3], pos[i + 4], pos[i + 5]), c = vid(pos[i + 6], pos[i + 7], pos[i + 8]);
      if (a === b || b === c || a === c) continue;
      faces.push(flip ? [int(a), int(c), int(b)] : [int(a), int(b), int(c)]);
    }
    if (!faces.length) return null;
    return this.e('IFCTRIANGULATEDFACESET', this.e('IFCCARTESIANPOINTLIST3D', pts), null, null, faces, null);
  }

  shape(items: Ref[], type = 'SweptSolid'): Ref {
    return this.e('IFCPRODUCTDEFINITIONSHAPE', null, null, [this.e('IFCSHAPEREPRESENTATION', this.ctx, 'Body', type, items)]);
  }

  // ---- properties
  prop(name: string, value: PVal): Ref {
    const nv = value && typeof value === 'object' && 'kind' in value ? typed(value.kind, value.v) : typeof value === 'boolean' ? typed('IFCBOOLEAN', value)
      : typeof value === 'number' ? typed('IFCREAL', value) : typed('IFCLABEL', value as string);
    return this.e('IFCPROPERTYSINGLEVALUE', name, null, nv, null);
  }
  pset(owner: Ref, key: string, name: string, props: Record<string, PVal>): void {
    const items = Object.entries(props).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => this.prop(k, x));
    if (!items.length) return;
    const ps = this.root('IFCPROPERTYSET', `${key}/${name}`, name, null, items);
    this.root('IFCRELDEFINESBYPROPERTIES', `${key}/${name}/rel`, null, null, [owner], ps);
  }
  area(owner: Ref, key: string, name: string, areas: Record<string, number>): void {
    const q = Object.entries(areas).map(([k, x]) => this.e('IFCQUANTITYAREA', k, null, null, x, null));
    const eq = this.root('IFCELEMENTQUANTITY', `${key}/${name}`, name, null, null, q);
    this.root('IFCRELDEFINESBYPROPERTIES', `${key}/${name}/rel`, null, null, [owner], eq);
  }
  material(owner: Ref, name: string | null | undefined): void {
    if (!name) return;
    let m = this.materials.get(name);
    if (!m) { m = this.e('IFCMATERIAL', name, null, null); this.materials.set(name, m); this.pending.set(name, []); }
    this.pending.get(name)!.push(owner);
  }
  /** A layered material for a slab (#37): its layers top-down, measured down from the slab's top. */
  layerSet(owner: Ref, key: string, name: string, layers: { name: string; thickness: number; material: string }[]): void {
    const ls = layers.map((l) => {
      let mat = this.materials.get(l.material);
      if (!mat) { mat = this.e('IFCMATERIAL', l.material, null, null); this.materials.set(l.material, mat); this.pending.set(l.material, []); }
      return this.e('IFCMATERIALLAYER', mat, l.thickness, null, l.name, null, null, null);
    });
    const set = this.e('IFCMATERIALLAYERSET', ls, name, null);
    const usage = this.e('IFCMATERIALLAYERSETUSAGE', set, en('AXIS3'), en('NEGATIVE'), 0, null);
    this.root('IFCRELASSOCIATESMATERIAL', `${key}/layers`, null, null, [owner], usage);
  }
  flushMaterials(): void {
    for (const [name, owners] of this.pending)
      if (owners.length) this.root('IFCRELASSOCIATESMATERIAL', `material/${name}`, null, null, owners, this.materials.get(name)!);
  }
}

// ---------------------------------------------------------------------------------------------
// the export

interface Dr { name: string; hinge: [number, number]; closed: number; width: number; height: number; entity?: string | null; src: string }
type Placed = { ref: Ref; storey: number };

const SLAB_LOWEST = 0.15;       // no data: default slab thickness under the lowest floor
const SLAB_DEFAULT = 0.25;      // and between floors when the floors' heights don't say

export function writeIfc(house: House, built: Pick<BuildResult, 'nodes' | 'building'>, opts: IfcOptions): string {
  const m = new Model();
  const building = built.building as { name?: string; floors: Record<string, BimFloor> };
  const floorKeys = Object.keys(building.floors).sort((a, b) => building.floors[a].z - building.floors[b].z);
  const elements = makeElements(building.floors, house.language) as { id: string; kind: string; floor: string; name: string; box?: number[] }[];
  const walls = makeWalls(building.floors);
  // railings that follow a stair (#764): their objects (role stairs, feature railing) are IfcRailings, one each, not stairs
  const onStair = new Set<string>(), upperOf = new Map<string, SceneNode>();
  const scan = (ns: SceneNode[] | undefined) => { for (const n of ns ?? []) {
    if (n.extras?.role === 'stairs' && n.extras?.feature === 'railing') { onStair.add(n.name); if (n.extras.upper) upperOf.set(String(n.extras.uid), n); }
    scan(n.children);
  } };
  scan(built.nodes);
  const winId = new Map<string, string>();
  const doorId = new Map<string, string>();
  for (const el of elements) {
    if (el.kind === 'window' && el.box) winId.set(`${el.floor}|${el.box.join(',')}`, el.id);
    else if (el.kind === 'door') doorId.set(`${el.floor}|${el.name}`, el.id);
  }

  // ---- project, units, contexts, spatial structure
  const project = m.root('IFCPROJECT', 'project', opts.name, null, null, null, null, [], null);
  m.ctx = m.e('IFCGEOMETRICREPRESENTATIONCONTEXT', null, 'Model', int(3), 1e-5, m.ax3(), m.dir(0, 1, 0));
  const body = m.e('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', 'Body', 'Model', DEFAULT, DEFAULT, DEFAULT, DEFAULT, m.ctx, null, en('MODEL_VIEW'), null);
  const modelCtx = m.ctx;
  m.ctx = body;
  const units = [m.e('IFCSIUNIT', DEFAULT, en('LENGTHUNIT'), null, en('METRE')),
    m.e('IFCSIUNIT', DEFAULT, en('AREAUNIT'), null, en('SQUARE_METRE')),
    m.e('IFCSIUNIT', DEFAULT, en('VOLUMEUNIT'), null, en('CUBIC_METRE')),
    m.e('IFCSIUNIT', DEFAULT, en('PLANEANGLEUNIT'), null, en('RADIAN'))];
  const unitAssign = m.e('IFCUNITASSIGNMENT', units);
  // fill the project's contexts and units (attributes 8 and 9)
  m.lines[project.id - 1] = m.lines[project.id - 1].replace(/,\$,\(\),\$\);$/, `,$,(#${modelCtx.id}),#${unitAssign.id});`);

  const sitePlace = m.place(null);
  const site = m.root('IFCSITE', 'site', 'Site', null, null, sitePlace, null, null, en('ELEMENT'), null, null, null, null, null);
  const bPlace = m.place(sitePlace);
  const bld = m.root('IFCBUILDING', 'building', house.name || opts.name, null, null, bPlace, null, null, en('ELEMENT'), null, null, null);
  m.root('IFCRELAGGREGATES', 'rel/project-site', null, null, project, [site]);
  // each detached building is an IfcBuilding of its own (#604); the main one keeps its GlobalId
  const own = new Map(house.floors.map((f) => [f.id, f]));
  const buildings = new Map<string, { ref: Ref; storeys: Ref[] }>([['', { ref: bld, storeys: [] }]]);
  for (const f of house.floors) if (f.building && !buildings.has(f.building))
    buildings.set(f.building, { ref: m.root('IFCBUILDING', `building/${f.building}`, f.building, null, null, m.place(sitePlace), null, null, en('ELEMENT'), null, null, null), storeys: [] });
  m.root('IFCRELAGGREGATES', 'rel/site-building', null, null, site, [...buildings.values()].map((b) => b.ref));

  const storeys: { key: string; ref: Ref; place: Ref; z: number; fl: BimFloor; building: string }[] = [];
  for (const key of floorKeys) {
    const fl = building.floors[key];
    const f = own.get(key), at = f?.frame, a = ((at?.rot ?? 0) * Math.PI) / 180, name = f?.building ?? '';
    // a building with a place of its own (#603): its storeys stand there, everything in them in the building's coordinates
    const place = m.place(bPlace, at ? [at.at[0], at.at[1], fl.z] : [0, 0, fl.z], at ? [Math.cos(a), Math.sin(a)] : undefined);
    const ref = m.root('IFCBUILDINGSTOREY', `storey/${key}`, fl.name || key, null, null, place, null, null, en('ELEMENT'), fl.z);
    m.pset(ref, `storey/${key}`, 'Pset_HomeStudio', { ElementId: `floor-level:${key}`, FloorId: key });
    storeys.push({ key, ref, place, z: fl.z, fl, building: name });
    buildings.get(name)!.storeys.push(ref);
  }
  for (const [name, b] of buildings) if (b.storeys.length) m.root('IFCRELAGGREGATES', name ? `rel/building-storeys/${name}` : 'rel/building-storeys', null, null, b.ref, b.storeys);
  const contained = new Map<string, Ref[]>(storeys.map((s) => [s.key, []]));
  const add = (storey: string, r: Ref) => contained.get(storey)!.push(r);

  const props = (r: Ref, key: string, p: Record<string, PVal>) => m.pset(r, key, 'Pset_HomeStudio', p);

  // ---- floors
  storeys.forEach((st) => {
    const { key, fl, place, z } = st;
    const ceiling = fl.ceiling || 2.4;
    const wallInfo = walls[key] ?? [];
    const doors: Dr[] = [...fl.doors] as Dr[];
    let wi = 0, doorN = 0, winN = 0;
    const seenSrc = new Map<string, number>();

    for (const w of fl.walls) {
      const info = (wallInfo[wi++] ?? {}) as { outer?: boolean };
      const n = (seenSrc.get(w.kind + w.src) ?? 0) + 1;
      seenSrc.set(w.kind + w.src, n);
      const idKey = `${w.kind === 'skin' ? 'skin' : 'wall'}:${key}:${w.src}${w.side ? ':' + w.side : ''}${n > 1 ? ':' + n : ''}`;
      const isSkin = w.kind === 'skin';
      let frame: Frame, z0 = 0, z1 = w.height ?? ceiling;
      const angled = w.angle !== undefined && w.angle !== null;
      const { arc } = w;
      if (arc) frame = { place, len: arc.length + w.thickness!, t: w.thickness!, u0: 0, end: (u) => arcPoint(arc, u) };
      else if (angled) {
        const r = (w.angle! * Math.PI) / 180, ux = Math.cos(r), uy = Math.sin(r), t = w.thickness!, [ox, oy] = w.origin!, L = w.length!, ext = t / 2;
        const org: Pt2 = [ox - ux * ext + (uy * t) / 2, oy - uy * ext - (ux * t) / 2];
        frame = { place: m.place(place, [org[0], org[1], 0], [ux, uy]), len: L + 2 * ext, t, u0: -ext,
          end: (u) => [ox + ux * u, oy + uy * u] };
      } else {
        const [xa, ya, xb, yb] = w.rect;
        if (w.horiz) frame = { place: m.place(place, [xa, ya, 0]), len: xb - xa, t: yb - ya, u0: xa, end: (u) => [u, (ya + yb) / 2] };
        else frame = { place: m.place(place, [xb, ya, 0], [0, 1]), len: yb - ya, t: xb - xa, u0: ya, end: (u) => [(xa + xb) / 2, u] };
      }
      if (isSkin) { z0 = w.z0 ?? 0; z1 = w.z1 ?? ceiling; }
      // a curved wall's solids are drawn in the storey's coordinates, as fine polygons along the arc (#542)
      const half = frame.t / 2, bent = (u0: number, u1: number, v: number) => arcBand(arc!, u0, u1, -v, v, 0.005);
      const solid = arc ? m.prism(bent(-half, arc.length + half, half), z0, z1) : m.box(0, 0, frame.len, frame.t, z0, z1);
      const label = isSkin ? 'Cladding' : 'Wall';
      const el = isSkin
        ? m.root('IFCCOVERING', idKey, `${label} ${wi}`, null, null, frame.place, m.shape([solid]), null, en('CLADDING'))
        : m.root('IFCWALL', idKey, `${label} ${wi}`, null, null, frame.place, m.shape([solid]), null, en('STANDARD'));
      props(el, idKey, { ElementId: idKey, Source: w.src, Material: w.mat, Side: w.side });
      if (!isSkin)
        m.pset(el, idKey, 'Pset_WallCommon', { Reference: w.src, IsExternal: Boolean(info.outer) });
      m.material(el, w.mat);
      add(key, el);

      for (const [oi, [a, b, kind]] of w.ops.entries()) {
        const own = w.op_heights?.[oi];                      // an opening with heights of its own (#911)
        const u0 = a - frame.u0, u1 = b - frame.u0;
        let oz0: number, oz1: number;
        if (kind === 'window') [oz0, oz1] = own ?? [fl.sill, fl.head];
        else if (kind === 'door') [oz0, oz1] = own ?? [0, fl.head];
        else if (own) [oz0, oz1] = [own[0] > 0 ? own[0] : isSkin ? z0 - 0.05 : -0.05, own[1]];
        else [oz0, oz1] = isSkin ? [z0 - 0.05, w.open_top ?? z1] : [-0.05, z1];
        if (isSkin && kind === 'door') oz0 = 0;
        const opKey = `${idKey}/op/${pyRound(a, 3)}-${pyRound(b, 3)}`;
        const op = m.root('IFCOPENINGELEMENT', opKey, 'Opening', null, null, frame.place,
          m.shape([arc ? m.prism(bent(a, b, half + 0.05), oz0, oz1) : m.box(u0, -0.05, u1, frame.t + 0.05, oz0, oz1)]), null, en('OPENING'));
        m.root('IFCRELVOIDSELEMENT', `${opKey}/void`, null, null, el, op);
        if (isSkin || kind === 'open') continue;
        // what stands in it: a door or a window hangs straight, across the opening's chord
        const [p, q] = [frame.end(a), frame.end(b)], width = arc ? Math.hypot(q[0] - p[0], q[1] - p[1]) : b - a;
        const d: Pt2 = [(q[0] - p[0]) / width, (q[1] - p[1]) / width];
        const inPlace = arc ? m.place(place, [p[0] + d[1] * half, p[1] - d[0] * half, oz0], d) : m.place(frame.place, [u0, 0, oz0]);
        if (kind === 'door') {
          const hinge = [frame.end(a), frame.end(b)];
          let best: { d: number; dr: Dr; k: number } | null = null;
          for (const dr of doors)
            hinge.forEach((h, k) => {
              const dist = Math.hypot(dr.hinge[0] - h[0], dr.hinge[1] - h[1]);
              // beside a side light the leaf hangs inside the opening, not at its end (#883)
              const inside = !!dr.src?.startsWith(w.src + '.') && dr.width < width - 0.1
                && hinge.reduce((l, e) => l + Math.hypot(dr.hinge[0] - e[0], dr.hinge[1] - e[1]), 0) < width + 0.05;
              if ((dist < frame.t + 0.15 || inside) && (!best || dist < best.d)) best = { d: dist, dr, k };
            });
          const found = best as { d: number; dr: Dr; k: number } | null;
          if (found) doors.splice(doors.indexOf(found.dr), 1);
          const dr = found?.dr;
          const name = dr?.name ?? `Door ${++doorN}`;
          const id = (dr && doorId.get(`${key}|${dr.name}`)) || `door:${key}:${w.src}:${pyRound(a, 3)}`;
          const height = dr?.height ?? fl.door_h;
          const hh = Math.min(height, oz1 - oz0);
          const mid = frame.t / 2;
          const lining = m.vring(0, 0, width, hh, 0.05, mid - 0.04, mid + 0.04);
          // the leaf's stretch of the opening: all of it, or what its side lights leave (their glass beside it, #883)
          const at = dr ? (dr.hinge[0] - p[0]) * d[0] + (dr.hinge[1] - p[1]) * d[1] : 0, way = dr ? Math.cos((dr.closed * Math.PI) / 180) * d[0] + Math.sin((dr.closed * Math.PI) / 180) * d[1] : 1;
          const lit = !!dr?.src?.startsWith(w.src + '.') && dr.width < width - 0.1;
          const [l0, l1] = lit ? [Math.min(at, at + way * dr!.width), Math.max(at, at + way * dr!.width)] : [0, width];
          const leaf = m.vrect(Math.max(0.05, l0), 0, Math.min(width - 0.05, l1), hh - 0.05, mid - 0.02, mid + 0.02);
          const lights = lit ? ([[0.05, l0 - 0.05], [l1 + 0.05, width - 0.05]] as const).filter(([u, v]) => v - u > 0.05).map(([u, v]) => m.vrect(u, 0.05, v, hh - 0.05, mid - 0.005, mid + 0.005)) : [];
          for (const g of lights) m.style(g, 'Glass', [0.7, 0.85, 0.95], 0.35);
          m.style(lining, 'Door frame', [0.93, 0.93, 0.9]);
          m.style(leaf, 'Door leaf', [0.8, 0.7, 0.55]);
          const made = m.root('IFCDOOR', id, name, null, null, inPlace, m.shape([lining, leaf, ...lights]), null,
            height, width, en('DOOR'), en(found && found.k === 1 ? 'SINGLE_SWING_RIGHT' : 'SINGLE_SWING_LEFT'), null);
          props(made, id, { ElementId: id, Source: dr?.src ?? w.src, HAEntityId: dr?.entity ?? undefined });
          m.root('IFCRELFILLSELEMENT', `${id}/fills`, null, null, op, made);
          add(key, made);
        } else {
          const bx = w.horiz && !angled && !arc
            ? [a, w.rect[1], z + oz0, b, w.rect[3], z + oz1] : !angled && !arc ? [w.rect[0], a, z + oz0, w.rect[2], b, z + oz1] : null;
          const id = (bx && winId.get(`${key}|${bx.map((q) => pyRound(q, 3)).join(',')}`)) || `window:${key}:${w.src}:${pyRound(a, 3)}`;
          const height = oz1 - oz0, mid = frame.t / 2;
          const lining = m.vring(0, 0, width, height, 0.05, mid - 0.035, mid + 0.035);
          const glass = m.vrect(0.05, 0.05, width - 0.05, height - 0.05, mid - 0.005, mid + 0.005);
          m.style(lining, 'Window frame', [0.95, 0.95, 0.95]);
          m.style(glass, 'Glass', [0.7, 0.85, 0.95], 0.35);
          const win = m.root('IFCWINDOW', id, `Window ${++winN}`, null, null, inPlace, m.shape([lining, glass]), null,
            height, width, en('WINDOW'), en('SINGLE_PANEL'), null);
          props(win, id, { ElementId: id, Source: w.src });
          m.root('IFCRELFILLSELEMENT', `${id}/fills`, null, null, op, win);
          add(key, win);
        }
      }
    }

    // rooms
    const floor = house.floors.find((f) => f.id === key);
    for (const r of fl.rooms) {
      const id = `room:${key}:${r.key}`;
      const prisms = r.points && r.points.length >= 3 ? [m.prism(r.points, 0, ceiling)]
        : r.rects.map(([x0, y0, x1, y1]) => m.box(x0, y0, x1, y1, 0, ceiling));
      const sp = m.root('IFCSPACE', id, r.label, null, null, m.place(place), m.shape(prisms), r.label, en('ELEMENT'), en('INTERNAL'), null);
      const area = r.points && r.points.length >= 3 ? polyArea(r.points) : r.rects.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
      // gross is the room's outline; net is inside the walls (#712), less the floor's voids and hatches (#502);
      // stairwells stay in, as in the editor's room areas
      const net = (floor && insideOrNull(floor, r)?.net) ?? area;
      m.area(sp, id, 'Qto_SpaceBaseQuantities', { GrossFloorArea: pyRound(area, 2), NetFloorArea: pyRound(net, 2) });
      props(sp, id, { ElementId: id, FloorElementId: `floor:${key}:${r.key}`, Source: r.src, HAArea: r.area ?? undefined,
        AreaWithHeadroom190: r.area_190 !== undefined ? { kind: 'IFCAREAMEASURE', v: r.area_190 } : undefined });
      m.root('IFCRELAGGREGATES', `${id}/agg`, null, null, st.ref, [sp]);
    }

    // the floor slab: under every room and wall of the floor (not the facade skins)
    const stack = storeys.filter((s) => s.building === st.building), si = stack.indexOf(st);
    const lowest = si === 0;
    const below = stack[si - 1];
    const gap = below ? z - (below.z + (below.fl.ceiling || 2.4)) : 0;
    const ups = fl.buildup ?? [];                       // build-ups (#37): the slab's layers
    const own = ups.find((b) => b.id === 'floor');
    const total = (b: NonNullable<BimFloor['buildup']>[number]) => b.layers.reduce((a, l) => a + l.thickness, 0);
    const th = own ? total(own) : lowest ? SLAB_LOWEST : gap > 0.05 && gap < 0.6 ? gap : SLAB_DEFAULT;
    const items: Ref[] = [];
    const ownUp = new Set(ups.filter((b) => b.id.startsWith('room:')).map((b) => b.id.slice(5)));
    if (own) for (const p of own.polys) items.push(m.prism(p, -th, 0));
    else for (const r of fl.rooms) {
      if (ownUp.has(r.key)) continue;                   // a room with a build-up of its own is a slab of its own
      if (r.points && r.points.length >= 3) items.push(m.prism(r.points, -th, 0));
      else for (const [x0, y0, x1, y1] of r.rects) items.push(m.box(x0, y0, x1, y1, -th, 0));
    }
    for (const w of fl.walls) {
      if (w.kind === 'skin') continue;
      if (w.angle !== undefined && w.angle !== null) continue;
      const [x0, y0, x1, y1] = w.rect;
      items.push(m.box(x0, y0, x1, y1, -th, 0));
    }
    if (items.length) {
      const slab = m.root('IFCSLAB', `slab:${key}`, `Slab ${fl.name || key}`, null, null, m.place(place), m.shape(items), null,
        en(lowest ? 'BASESLAB' : 'FLOOR'));
      props(slab, `slab:${key}`, { ElementId: `slab:${key}`, ...(own ? { Thickness: { kind: 'IFCLENGTHMEASURE', v: th } } : { ThicknessAssumed: { kind: 'IFCLENGTHMEASURE', v: th } }) });
      if (own) m.layerSet(slab, `slab:${key}`, `${fl.name || key} build-up`, own.layers);
      add(key, slab);
    }
    // a room's or zone's own build-up: a slab of its own with its layers
    for (const b of ups) {
      if (b === own || !b.polys.length) continue;
      const id = `slab:${key}:${b.id}`, t = total(b);
      const sl = m.root('IFCSLAB', id, `Slab ${b.label}`, null, null, m.place(place), m.shape(b.polys.map((p) => m.prism(p, -t, 0))), null, en('FLOOR'));
      props(sl, id, { ElementId: id, Source: b.src, Thickness: { kind: 'IFCLENGTHMEASURE', v: t } });
      m.layerSet(sl, id, `${b.label} build-up`, b.layers);
      add(key, sl);
    }

    // stairs
    for (const [i, s] of ((fl.stairs ?? []) as { name: string; mesh: { v: V3[]; f: number[][] } }[]).entries()) {
      if (onStair.has(s.name)) continue;               // a railing that follows a stair (#764): an IfcRailing below
      const pos: number[] = [];
      for (const f of s.mesh.f) {
        const pts = f.map((k) => s.mesh.v[k]);
        if (pts.length === 3) pos.push(...pts[0], ...pts[1], ...pts[2]);
        else if (pts.length > 3) for (const [a, b, c] of triangulate(pts, faceNormal(pts))) pos.push(...pts[a], ...pts[b], ...pts[c]);
      }
      const fs = m.faceSet(pos);
      if (!fs) continue;
      const id = `stairs:${key}:${i + 1}`;
      const stair = m.root('IFCSTAIR', id, s.name, null, null, m.place(place), m.shape([fs], 'Tessellation'), null, en('NOTDEFINED'));
      props(stair, id, { ElementId: id });
      add(key, stair);
    }
  });

  // ---- things from the scene: furniture, lamps, outdoor items, roofs (meshes)
  const topOf = (building: string) => storeys.filter((s) => s.building === building).at(-1)!;
  const byKey = new Map(storeys.map((s) => [s.key, s]));
  const uids = new Set<string>();
  const visit = (n: SceneNode, storey: { key: string; z: number; place: Ref; building: string }, floorKey: string) => {
    const role = n.extras?.role as string | undefined;
    const corner = n.extras?.part === 'corner_boards';                   // boards on the façade's corners (#885), as cladding
    if (n.extras?.floor && !role) { for (const c of n.children ?? []) visit(c, storey, floorKey); return; }
    if (n.extras?.exterior) { for (const c of n.children ?? []) visit(c, storey, floorKey); return; }
    const bound = role === 'stairs' && n.extras?.feature === 'railing';   // a railing that follows a stair (#764)
    if (bound && n.extras?.upper) return;                                // its part above the cut goes with the part below
    const cls = n.extras?.finish ? { t: 'IFCCOVERING', p: en('CEILING') } : corner ? ROLE.facade! : role && (bound ? { t: 'IFCRAILING' } : ROLE[role]);
    if (!cls) return;
    const target = role === 'roof' || role === 'facade' ? topOf(storey.building) : storey;
    const groups = meshOf(n, target.z);
    if (bound) {
      const up = upperOf.get(String(n.extras?.uid));
      if (up) for (const g of meshOf(up, target.z)) { const same = groups.find((x) => x.name === g.name && x.flip === g.flip); if (same) same.pos.push(...g.pos); else groups.push(g); }
    }
    const items: Ref[] = [];
    for (const g of groups) {
      const fs = m.faceSet(g.pos, g.flip);
      if (!fs) continue;
      items.push(fs);
      m.style(fs, g.name, hexRgb(g.color), g.alpha);
    }
    if (!items.length) return;
    let uid = String(n.extras?.uid ?? `${floorKey}:${role}:${n.name}`);
    for (let i = 2; uids.has(uid); i++) uid = `${n.extras?.uid ?? n.name}#${i}`;
    uids.add(uid);
    const place = m.place(target.place);
    const shape = m.shape(items, 'Tessellation');
    const isChimney = role === 'roof' && /chimney/i.test(n.name);
    const railing = n.extras?.feature === 'railing';          // a railing of its own (#762)
    const kind = role === 'facade' || corner ? { t: 'IFCCOVERING', p: en('CLADDING') } : isChimney ? { t: 'IFCCHIMNEY', p: en('NOTDEFINED') } : railing ? { t: 'IFCRAILING', p: en('GUARDRAIL') } : n.extras?.part === 'solar' ? { t: 'IFCSOLARDEVICE', p: en('SOLARPANEL') } : cls;
    const attrs: Val[] = [null, null, place, shape, null];
    if (kind.p) attrs.push(kind.p);
    const el = m.root(kind.t, uid, n.name, ...attrs);
    props(el, uid, { ElementId: uid, Source: n.extras?.src as string | undefined, HAEntityId: n.extras?.entity_id as string | undefined });
    add(target.key, el);
  };
  const ROLE: Record<string, { t: string; p?: Raw }> = {
    furniture: { t: 'IFCFURNISHINGELEMENT' },
    lamp: { t: 'IFCLIGHTFIXTURE', p: en('NOTDEFINED') },
    ground_item: { t: 'IFCBUILDINGELEMENTPROXY', p: en('NOTDEFINED') },
    deck: { t: 'IFCBUILDINGELEMENTPROXY', p: en('NOTDEFINED') },
    roof: { t: 'IFCROOF', p: en('NOTDEFINED') },
    facade: { t: 'IFCCOVERING', p: en('CLADDING') },
  };
  for (const n of built.nodes) {
    const fk = (n.extras?.floor as string) ?? '';
    const st = byKey.get(fk);
    if (st) for (const c of n.children ?? []) visit(c, st, fk);
  }

  for (const [key, els] of contained)
    if (els.length) m.root('IFCRELCONTAINEDINSPATIALSTRUCTURE', `contain:${key}`, null, null, els, storeys.find((s) => s.key === key)!.ref);
  m.flushMaterials();

  // ---- the file
  const ts = (opts.now ?? new Date()).toISOString().replace(/\.\d+Z$/, '');
  const header = [
    'ISO-10303-21;', 'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
    `FILE_NAME(${stepString(opts.name + '.ifc')},${stepString(ts)},(${stepString(opts.author ?? '')}),(${stepString('')}),${stepString('home-studio')},${stepString('home-studio')},${stepString('')});`,
    "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
  ];
  return [...header, ...m.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}

function polyArea(pts: Pt2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}

/** A node's meshes in house coordinates, z relative to the storey, one entry per material. */
function meshOf(n: SceneNode, z0: number): { name: string; color: string; alpha: number; pos: number[]; flip: boolean }[] {
  const out = new Map<string, { name: string; color: string; alpha: number; pos: number[]; flip: boolean }>();
  const walk = (node: SceneNode, xf: (p: V3) => V3, flip: boolean) => {
    const rot = ((node.rot ?? 0) * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
    const sc = node.scale ?? [1, 1, 1], loc = node.loc ?? [0, 0, 0];
    const mine = (p: V3): V3 => {
      const x = p[0] * sc[0], y = p[1] * sc[1], zz = p[2] * sc[2];
      return xf([loc[0] + c * x - s * y, loc[1] + s * x + c * y, loc[2] + zz]);
    };
    const fl = flip !== (sc[0] * sc[1] * sc[2] < 0);
    if (node.mesh)
      for (const g of node.mesh.groups.values()) {
        const key = g.material.key + (fl ? '-' : '+');
        let o = out.get(key);
        if (!o) out.set(key, (o = { name: g.material.name, color: g.material.color, alpha: g.material.alpha, pos: [], flip: fl }));
        for (let i = 0; i + 2 < g.pos.length; i += 3) {
          const p = mine([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
          o.pos.push(p[0], p[1], p[2] - z0);
        }
      }
    for (const ch of node.children ?? []) walk(ch, mine, fl);
  };
  walk(n, (p) => p, false);
  return [...out.values()];
}
