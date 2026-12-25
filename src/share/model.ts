// What goes into a shared read-only view (#631). An allow-list: the model is built as usual, then copied out field by
// field. Every text in the result is either one the person sharing sees on the page (the house's, floors', rooms' and
// saved views' names) or a word from a fixed list here; everything else (ids, keys, node and material names, entities,
// paths, the place) is left behind or replaced by a numbered stand-in. No DOM, no node: the command and the editor use it.
import { build, writeHouseGlb } from '../build.ts';
import type { House } from '../core/spec.ts';
import type { ReadFile } from '../io/contracts.ts';
import { cleanPath, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import type { SceneNode } from '../geom/scene.ts';
import type { Mesh } from '../geom/mesh.ts';
import { COVERING_TYPES } from '../geom/coverings.ts';
import { COVER, LIBRARY, PATTERNS, type Material } from '../geom/materials.ts';
import { sha1Hex } from '../export/twin.ts';
import { writeGlb } from '../export/glb.ts';
import type { SavedView } from '../viewer/contract.ts';

export interface ShareModel {
  name: string;
  glb: Uint8Array;
  twin: Record<string, unknown> & { floors: Record<string, unknown> };
  views: SavedView[];
  /** Cameras, alarms and locks that were taken out. */
  security: number;
}

export interface ShareOptions {
  /** Reads a model the house names; it must refuse private files. */
  readFile: ReadFile;
  /** The name shown, when the house file's name says too much (an address). */
  name?: string;
}

/** A model the house names: never a private file, never one outside the house's folder. `library` reads "library:…". */
export function shareReader(read: ReadFile, library: ReadFile): ReadFile {
  return (p) => {
    if (!p.startsWith('library:')) {
      const path = cleanPath(p);
      if (p.startsWith('/') || !safeRelativePath(path) || isPrivateName(path) || isCredentialPath(path)) return Promise.reject(new Error(`${path} is private or outside the house's folder`));
      return read(p);
    }
    return library(p);
  };
}

const SECURITY = /camera|alarm|siren|keypad|doorbell|smart_?lock|(^|[^a-z])lock/i;
const isSecurity = (it: any): boolean => SECURITY.test(`${it?.type ?? ''} ${it?.kind ?? ''} ${String(it?.entity ?? '').split('.')[0]}`);

/** The house without what must not even be built: the neighbours' file, and alarms, cameras and locks. */
function shareable(house: House): { house: House; security: number } {
  let security = 0;
  const keep = <T>(list: T[] | undefined): T[] | undefined => list?.filter((it) => !isSecurity(it) || (security++, false));
  const floors = house.floors.map((f: any) => ({ ...f, furniture: keep(f.furniture), devices: keep(f.devices), ...(f.electrical ? { electrical: keep(f.electrical) } : {}) }));
  const { context: _context, ...site } = house.site as any;
  return { house: { ...house, floors, site: { ...site, outdoor: keep(site.outdoor) } }, security };
}

// ---------------------------------------------------------------------------------------------
// the model's tree

/** The builder's own names (the viewer goes by some of them); anything else becomes "Part". */
const NODE_NAMES = ['Walls outside', 'Walls', 'Wall upper outside', 'Wall upper', 'Window frames upper', 'Window glass upper',
  'Window frames', 'Window glass', 'Ceiling low', 'Ceiling', 'Floor', 'Room', 'Stairs', 'Door', 'Lamp', 'Base slab', 'Foundation', 'Earth', 'Roof'];
const MATERIAL_NAMES = new Set([...Object.values(LIBRARY).map((e) => e[0]), 'Leaves', 'Leaves light', 'Hedge', 'Conifer', 'Slabs', 'Stone',
  'Trunk', 'Birch bark', 'Lawn', 'Water', 'Asphalt', 'Concrete', 'Steps', 'Concrete steps']);
const ROLES = new Set(['walls', 'wall_upper', 'facade', 'window', 'door', 'trim', 'floor', 'stairs', 'ground', 'ground_item', 'deck',
  'furniture', 'lamp', 'electrical', 'ceiling', 'ceiling_low', 'roof', 'foundation', 'retaining', 'base_slab', 'balcony']);
const MOVING = new Set(['door', 'slide', 'lift']);
const COVERS = new Set<string>(COVERING_TYPES);
const COVER_PARTS = new Set(['panel', 'bar', 'slat', 'left', 'right']);
const COVER_KINDS = new Set(Object.values(COVER).concat(['grass', 'leaf', 'roof', 'paved']));
/** Extras that are numbers (or yes/no) and say only how the model looks and moves. */
const NUMBERS = ['upper', 'shell', 'well', 'void', 'block', 'ceiling', 'stretch', 'stair_cut', 'swing', 'slide', 'lift', 'cover_h', 'cover_top', 'cover_n', 'cover_i', 'floor_z'];

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numbers = (v: unknown): boolean => num(v) || (Array.isArray(v) && v.every(numbers));

interface Ids { floor: Map<string, string>; room: Map<string, string>; element: Map<string, string>; building: Map<string, string>; used: Set<string> }

function namer(): (name: string) => string {
  const seen = new Map<string, number>();
  return (name) => {
    const base = name === 'Ground' ? name : NODE_NAMES.find((n) => name === n || name.startsWith(n + ' ') || name.startsWith(n + '.')) ?? 'Part';
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    return k ? `${base}.${String(k).padStart(3, '0')}` : base;
  };
}

function cleaner() {
  const cache = new Map<Material, Material>();
  let others = 0;
  return (m: Material): Material => {
    let out = cache.get(m);
    if (out) return out;
    const base = m.name.replace(/ shade [\d.]+$/, '');
    const name = MATERIAL_NAMES.has(base) || /^(Colour|Glass) #[0-9a-f]{6}( \([\d.]+, [\d.]+\))?$/.test(base) ? m.name
      : /^(Glow|Glöd) /.test(m.name) ? 'Lamp glow' : `Material ${++others}`;
    const x = m.extras ?? {}, extras: Material['extras'] = {};
    if (PATTERNS.has(String(x.pattern))) extras.pattern = String(x.pattern);
    if (COVER_KINDS.has(String(x.cover))) extras.cover = String(x.cover);
    for (const k of ['scale', 'glass', 'screen']) if (num(x[k])) extras[k] = x[k] as number;
    out = { key: name, name, color: m.color, rough: m.rough, metal: m.metal, alpha: m.alpha, ...(m.emissive ? { emissive: m.emissive } : {}), extras };
    cache.set(m, out);
    return out;
  };
}

function cleanNode(n: SceneNode, floor: string, ids: Ids, rename: (s: string) => string, material: (m: Material) => Material): SceneNode | null {
  const x = n.extras ?? {};
  if (x.role === 'floor_layer') return null;      // the build-up's layers: hidden in the viewer, and their names are free text
  const extras: Record<string, unknown> = {};
  for (const k of NUMBERS) if (num(x[k]) || typeof x[k] === 'boolean') extras[k] = x[k];
  if (ROLES.has(String(x.role))) extras.role = x.role;
  if (MOVING.has(String(x.kind))) extras.kind = x.kind;
  if (COVERS.has(String(x.cover))) extras.cover = x.cover;
  if (COVER_PARTS.has(String(x.cover_part))) extras.cover_part = x.cover_part;
  if (numbers(x.dir)) extras.dir = x.dir;
  if (typeof x.room === 'string') { const r = ids.room.get(`${floor}\0${x.room}`); if (r) extras.room = r; }
  if (typeof x.element === 'string') { const e = ids.element.get(x.element); if (e) { extras.element = e; ids.used.add(x.element); } }
  let mesh: Mesh | undefined;
  if (n.mesh) mesh = { empty: n.mesh.empty, groups: new Map([...n.mesh.groups].map(([k, g]) => [k, { pos: g.pos, nrm: g.nrm, material: material(g.material) }])) } as unknown as Mesh;
  return {
    name: rename(n.name),
    ...(mesh ? { mesh } : {}),
    ...(n.loc ? { loc: n.loc } : {}), ...(n.rot ? { rot: n.rot } : {}), ...(n.scale ? { scale: n.scale } : {}),
    extras,
    ...(n.children ? { children: n.children.map((c) => cleanNode(c, floor, ids, rename, material)).filter((c): c is SceneNode => !!c) } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// the twin

const pick = (o: any, keys: readonly string[], ok: (v: unknown) => boolean): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && ok(o[k])) out[k] = o[k];
  return out;
};
const flat = (v: unknown) => numbers(v) || typeof v === 'boolean';

function cleanWall(w: any): Record<string, unknown> {
  const out = pick(w, ['rect', 'outer', 'z', 'h', 'horiz', 'skin', 'z0', 'line', 'origin', 'angle', 'length', 'thickness', 'sill', 'head', 'door_h'], flat);
  if (['n', 's', 'e', 'w'].includes(w.out)) out.out = w.out;
  if (w.arc) out.arc = pick(w.arc, ['bulge', 'radius', 'centre', 'start', 'sweep', 'length'], flat);
  if (w.ops) out.ops = w.ops.map((op: unknown[]) => [op[0], op[1], op[2] === 'window' ? 'window' : 'door']);
  return out;
}

export async function shareModel(source: House, opts: ShareOptions): Promise<ShareModel> {
  const { house, security } = shareable(source);
  const built = await build(house, { readFile: opts.readFile, register: null, lenient: true, now: new Date(0) });
  const full = built.twin as any;

  const ids: Ids = { floor: new Map(), room: new Map(), element: new Map(), building: new Map(), used: new Set() };
  for (const k of Object.keys(full.floors)) ids.floor.set(k, `f${ids.floor.size + 1}`);
  for (const r of full.rooms) ids.room.set(`${r.floor}\0${r.key}`, `r${ids.room.size + 1}`);
  for (const e of full.elements) if (e.kind === 'door') ids.element.set(e.id, `e${ids.element.size + 1}`);

  const rename = namer(), material = cleaner();
  const nodes: SceneNode[] = [];
  for (const root of built.nodes) {
    const floor = String(root.extras!.floor), key = ids.floor.get(floor)!;
    const building = root.extras!.building_name as string | undefined;
    if (building !== undefined && !ids.building.has(building)) ids.building.set(building, `b${ids.building.size + 1}`);
    const children = (root.children ?? []).map((c) => {
      const out = cleanNode(c, floor, ids, rename, material);
      if (out && c.extras?.exterior !== undefined) { out.name = `exterior_${key}`; out.extras = { exterior: key }; }
      return out;
    }).filter((c): c is SceneNode => !!c);
    nodes.push({
      name: `floor_${key}`, ...(root.loc ? { loc: root.loc } : {}), ...(root.rot ? { rot: root.rot } : {}),
      extras: { floor: key, floor_z: root.extras!.floor_z, ...(building !== undefined ? { building: true, building_name: ids.building.get(building) } : {}) },
      children,
    });
  }

  const name = (opts.name ?? '').trim() || source.name;
  const floors: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(full.floors) as [string, any][]) {
    floors[ids.floor.get(k)!] = {
      name: String(f.name), z: f.z,
      ...(f.building !== undefined ? { building: ids.building.get(f.building) } : {}),
      ...(f.frame ? { frame: { at: f.frame.at, rot: f.frame.rot } } : {}),
    };
  }
  const walls: Record<string, unknown> = {};
  for (const [k, ws] of Object.entries(full.walls) as [string, any[]][]) walls[ids.floor.get(k)!] = ws.map(cleanWall);
  const site = pick(full.site, ['footprint', 'plot', 'grade', 'center', 'lift', 'outdoor_center'], flat);
  if (full.site.terrain) {
    const t = full.site.terrain;
    site.terrain = { ...pick(t, ['x0', 'y0', 'step', 'nx', 'ny', 'h'], flat), slope: pick(t.slope, ['w', 'e', 's', 'n'], flat) };
  }
  const twin = {
    name, floors, lamps: [], motion: [], leaks: [], devices: [], power: [],
    rooms: full.rooms.map((r: any) => ({ key: ids.room.get(`${r.floor}\0${r.key}`), floor: ids.floor.get(r.floor), label: String(r.label), center: r.center })),
    elements: full.elements.filter((e: any) => ids.used.has(e.id)).map((e: any) => ({
      id: ids.element.get(e.id), kind: 'door', floor: ids.floor.get(e.floor), name: 'door', outer: !!e.outer,
      size: pick(e.size, ['width', 'height'], num),
    })),
    walls, site,
  } as ShareModel['twin'];

  // the pair's id is made from what is shared, so it says nothing about the rest of the house file
  const id = sha1Hex(writeGlb(nodes, { generator: 'home-studio' })).slice(0, 12);
  twin.build = { id };
  const glb = writeHouseGlb({ ...built, nodes, twin });

  const views: SavedView[] = (source.views ?? []).map((v, i) => {
    const floor = v.floor === 'outdoor' || v.floor === 'all' ? v.floor : v.floor === undefined ? undefined : ids.floor.get(v.floor);
    const c = v.camera;
    return {
      id: `v${i + 1}`, name: String(v.name ?? `${i + 1}`),
      camera: { position: c.position, target: c.target, ...(num(c.fov) ? { fov: c.fov } : {}) },
      ...(floor ? { floor } : {}), ...(typeof v.cutaway === 'boolean' ? { cutaway: v.cutaway } : {}),
    };
  });
  return { name, glb, twin, views, security };
}
