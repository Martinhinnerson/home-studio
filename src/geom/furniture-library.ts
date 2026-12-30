// Furniture from model files (a port of ha-home-studio the old Blender builder's blender/library.py): the
// Kenney Furniture Kit (CC0, library/kenney/), the model library (library/models/<id>/, `model:
// lib:<id>`) or a house's own .glb files.
//
// A model is read once and its parts are joined; every face keeps a *role* from its material's name:
// frame (wood), fabric (upholstery), soft (sheets, porcelain), metal, dark (dark metal), glass, plant
// or lamp. Placing a model stretches it to the item's box (width × depth × height, centred on the
// item, base at 0) and paints each role with a material of the house, so a Kenney sofa takes the
// sofa's `material`, its legs the item's `frame`, and so on.
//
// At rot 0 a model's front faces north (+y), like the built-in shapes. Kenney models face -y as
// read, so they are turned half round; a model of one's own says which way it faces with `facing:
// n|s|e|w` (default s, the glTF convention).
//
// Where models are read from: through the build's ReadFile. Paths that start with "library:" are the
// program's own library folder (library/kenney/<name>.glb, library/models/<id>/model.glb); every
// other path is relative to the house file.

import { Mesh, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { Model, ReadFile } from '../io/contracts.ts';
import { readGlb } from '../io/glb-read.ts';
import type { ModelSpec } from '../core/model-spec.ts';
import { buildModel } from './model-build.ts';

export const LIBRARY = 'library:';

/** Kenney's material names -> roles */
export const ROLE: Record<string, string> = {
  wood: 'frame', woodDark: 'frame_dark',
  carpet: 'fabric', carpetBlue: 'fabric', carpetDarker: 'fabric_dark', fur: 'fabric',
  carpetWhite: 'soft', _defaultMat: 'soft',
  metal: 'metal', metalLight: 'soft_metal', metalMedium: 'dark', metalDark: 'dark',
  glass: 'glass', plant: 'plant', lamp: 'lamp',
};

/** what each role is painted with unless the item says otherwise */
export const ROLE_DEFAULT: Record<string, string> = {
  frame: 'oak', fabric: 'fabric', soft: 'bedding', metal: 'steel', soft_metal: 'white',
  dark: 'black', glass: 'glass', plant: 'plant', lamp: 'porcelain',
};

/** A model library entry's metadata (library/models/<id>/model.json). */
export interface ModelInfo {
  id?: string;
  name?: string;
  size?: [number, number, number];
  facing?: 'n' | 's' | 'e' | 'w';
  roles?: Record<string, string>;              // material name -> role
  default_materials?: Record<string, string>;  // role -> material
  keep_materials?: boolean;                    // draw the file's own materials unless the item says keep_materials: false
  paint?: Record<string, string[]>;            // of a model that keeps them: the materials each part key paints, the main part first (#995)
  [k: string]: unknown;
}

/** A model as the builder uses it: its parts per role in a unit box (0..1 on every axis). */
export interface Loaded {
  unit: Mesh;                     // groups keyed by placeholder materials, one per role
  own: Mesh;                      // the same unit box with the file's own materials (keep_materials)
  roles: Map<Material, string>;
  ext: V3;                        // its natural size (x, y, z), metres
  lo: V3;                         // its bounding box's low corner in the file (where the file's origin is)
  info: ModelInfo | null;
}

/** Where a model is: a kit model by name, `lib:<id>`, or a .glb / .gltf path (relative to the house file). */
export function pathOf(model: string): { glb: string; json: string | null; own: boolean } {
  if (model.startsWith('lib:')) {
    const id = model.slice(4);
    return { glb: `${LIBRARY}models/${id}/model.glb`, json: `${LIBRARY}models/${id}/model.json`, own: true };
  }
  if (/\.(glb|gltf)$/i.test(model)) return { glb: model, json: null, own: true };
  return { glb: `${LIBRARY}kenney/${model}.glb`, json: null, own: false };
}

const cache = new WeakMap<ReadFile, Map<string, Promise<Loaded>>>();

export function roleOf(materialName: string, info: ModelInfo | null): string {
  const name = materialName.split('.')[0] || '_defaultMat';
  const own = info?.roles?.[materialName] ?? info?.roles?.[name];
  if (own) return own;
  return ROLE[name] ?? (name in ROLE_DEFAULT ? name : 'frame');
}

/** Read (once per ReadFile) and prepare a model. */
export function load(model: string, readFile: ReadFile): Promise<Loaded> {
  let per = cache.get(readFile);
  if (!per) cache.set(readFile, (per = new Map()));
  const hit = per.get(model);
  if (hit) return hit;
  const p = loadNow(model, readFile);
  per.set(model, p);
  p.catch(() => per!.delete(model));
  return p;
}

async function loadNow(model: string, readFile: ReadFile): Promise<Loaded> {
  const where = pathOf(model);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(where.glb);
  } catch (e) {
    throw new Error(`model file not found: ${where.glb} (${(e as Error).message ?? e})`);
  }
  let info: ModelInfo | null = null;
  if (where.json) {
    try {
      info = JSON.parse(new TextDecoder().decode(await readFile(where.json))) as ModelInfo;
    } catch {
      info = null;                                    // model.json is optional
    }
  }
  const m: Model = await readGlb(bytes, { name: where.glb });
  return prepare(m, info, where.glb);
}

/** A read model -> its unit-box form (exported for tests and for models read some other way). */
export function prepare(m: Model, info: ModelInfo | null = null, what = 'model'): Loaded {
  const joined = new Mesh(), joinedOwn = new Mesh();
  const roleMat = new Map<string, Material>();
  const roles = new Map<Material, string>();
  const placeholder = (role: string): Material => {
    let p = roleMat.get(role);
    if (!p) {
      p = { key: 'role:' + role, name: role, color: '#ffffff', rough: 1, metal: 0, alpha: 1, extras: {} };
      roleMat.set(role, p);
      roles.set(p, role);
    }
    return p;
  };
  for (const n of m.nodes) {
    joined.add(n.mesh, [0, 0, 0], 0, [1, 1, 1], (mat) => placeholder(roleOf(mat.name, info)));
    joinedOwn.add(n.mesh);
  }
  const bb = joined.bounds();
  if (!bb) throw new Error(`no mesh in model file ${what}`);
  const ext: V3 = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]];
  const unit = new Mesh();
  // (v - lo) / ext: first move lo to the origin, then scale
  const moved = new Mesh();
  moved.add(joined, [-bb.min[0], -bb.min[1], -bb.min[2]]);
  const k: V3 = [1 / (ext[0] || 1), 1 / (ext[1] || 1), 1 / (ext[2] || 1)];
  unit.add(moved, [0, 0, 0], 0, k);
  const own = new Mesh(), movedOwn = new Mesh();
  movedOwn.add(joinedOwn, [-bb.min[0], -bb.min[1], -bb.min[2]]);
  own.add(movedOwn, [0, 0, 0], 0, k);
  return { unit, own, roles, ext, lo: [bb.min[0], bb.min[1], bb.min[2]], info };
}

export async function naturalSize(model: string, readFile: ReadFile): Promise<V3> {
  const l = await load(model, readFile);
  return l.info?.size ? (l.info.size.map(Number) as V3) : l.ext;
}

/** A darker (f < 1) copy of a material, for the second wood or fabric tone: its linear colour times f,
 *  as Blender's shading multiplied the base colour. */
export function shade(m: Material, f: number): Material {
  const c = m.color.replace('#', '');
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const ch = (i: number) => {
    const v = srgb(Math.min(1, lin(parseInt(c.slice(i, i + 2), 16) / 255) * f));
    return Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  };
  return { ...m, key: m.key + ' shade', name: m.name + ' shade', color: '#' + ch(0) + ch(2) + ch(4), extras: { ...m.extras } };
}

/** The light's glow material, in the model's own colour when it is not the usual warm white (a blue globe). */
function glowOf(M: Materials, entity: string, own: Material): Material {
  const base = M.glow(entity);
  return own.color === base.color ? base : { ...base, key: base.key + ':' + own.color, color: own.color };
}

const shades = new WeakMap<Material, Material>();
function shadeOnce(m: Material): Material {
  let s = shades.get(m);
  if (!s) shades.set(m, (s = shade(m, 0.72)));
  return s;
}

/** How far a model of one's own is turned, by the way it faces as read, so that its front is north at rot 0. */
export const TURN: Record<string, number> = { s: 180, n: 0, e: 90, w: -90 };

/** A material of a model that keeps its own, on an item with `keep_materials: painted` (#995): what the item's part key paints
 *  it, or itself. Which materials a key paints is in the model's `paint`; a key that is not there (or a file without
 *  model.json) paints every material of its role, the darker tone of a role a shade darker. */
function paintedOver(own: Material, info: ModelInfo | null, paint: Record<string, string>, M: Materials): Material {
  const parts = info?.paint ?? {};
  for (const [key, names] of Object.entries(parts)) if (paint[key] !== undefined && names.includes(own.name)) return M.get(paint[key]);
  const role = roleOf(own.name, info), base = role.replace(/_dark$/, '');
  if (paint[base] === undefined || parts[base]) return own;
  return role === base ? M.get(paint[base]) : shadeOnce(M.get(paint[base]));
}

/** Add a model to the mesh `out`, stretched to the box (item coordinates). paint: {role: material
 *  id or "#rrggbb"}; missing roles use the model's default_materials, then ROLE_DEFAULT.
 *  keep: draw the file's own materials (a house's own model made for it: the item's `keep_materials`); `painted`: those,
 *  except the parts that `paint` names (#995).
 *  glow: a light entity; the model's material named "Glow" becomes that light's glow material.
 *  Returns where the file's origin lands, in the box's coordinates. */
export function place(out: Mesh, l: Loaded, model: string, box: [number, number, number, number, number, number],
  paint: Record<string, string>, facing: string | undefined, M: Materials, keep: boolean | 'painted' = false, snap = false, glow?: string): V3 {
  const [x0, y0, x1, y1, z0, z1] = box;
  const own = pathOf(model).own;
  const face = facing ?? l.info?.facing ?? 's';
  const turn = own ? TURN[face] ?? 180 : 180;
  const mats = new Map<string, Material>();
  const mat = (role: string): Material => {
    let m = mats.get(role);
    if (!m) {
      if (role === 'frame_dark' || role === 'fabric_dark') m = shadeOnce(mat(role.slice(0, -5)));
      else m = M.get(paint[role] ?? l.info?.default_materials?.[role] ?? ROLE_DEFAULT[role] ?? 'white');
      mats.set(role, m);
    }
    return m;
  };
  const quarter = ((turn % 180) + 180) % 180 === 90;
  let [sx, sy] = quarter ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
  let sz = z1 - z0;
  // snap: a size within half a millimetre of the model's own (a size rounded to the millimetre) is its own size,
  // so the model is not stretched (and a file origin far from the model stays where it is)
  if (snap) {
    if (Math.abs(sx - l.ext[0]) < 5e-4) sx = l.ext[0];
    if (Math.abs(sy - l.ext[1]) < 5e-4) sy = l.ext[1];
    if (Math.abs(sz - l.ext[2]) < 5e-4) sz = l.ext[2];
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // unit cube (0..1) -> centred -> stretched -> turned about its centre -> the box
  const centred = new Mesh();
  centred.add(l.unit, [-0.5, -0.5, 0]);
  // the file's origin, through the same steps
  const u = [(-l.lo[0] / (l.ext[0] || 1) - 0.5) * sx, (-l.lo[1] / (l.ext[1] || 1) - 0.5) * sy, (-l.lo[2] / (l.ext[2] || 1)) * sz];
  const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
  const origin: V3 = [u[0] * c - u[1] * s + cx, u[0] * s + u[1] * c + cy, u[2] + z0];
  if (keep) {
    const c2 = new Mesh();
    c2.add(l.own, [-0.5, -0.5, 0]);
    const mine = keep === 'painted' ? (p: Material) => paintedOver(p, l.info, paint, M) : (p: Material) => p;
    out.add(c2, [cx, cy, z0], turn, [sx, sy, sz], glow || keep === 'painted' ? (p) => (glow && p.name === 'Glow' ? glowOf(M, glow, p) : mine(p)) : undefined);
    return origin;
  }
  out.add(centred, [cx, cy, z0], turn, [sx, sy, sz], (p) => mat(l.roles.get(p) ?? 'frame'));
  return origin;
}

// The house's own models (`model: house:<id>`, #418). Kept per spec object: a changed house is normalised into new
// objects, so a changed spec is always drawn anew.
const drawn = new WeakMap<ModelSpec, Mesh>();
const houseMaterials = new WeakMap<Materials, Map<string, Material>>();

/** What each of a house model's materials is drawn with: see placeSpec. */
export function specMaterial(spec: ModelSpec, paint: Record<string, string>, M: Materials, keep = true, glow?: string): (own: Material) => Material {
  let made = houseMaterials.get(M);
  if (!made) houseMaterials.set(M, (made = new Map()));
  return (own: Material): Material => {
    const { role } = spec.materials[own.key];
    const base = role.endsWith('_dark') ? role.slice(0, -5) : null;
    if (paint[role] !== undefined) return M.get(paint[role]);
    if (base && paint[base] !== undefined) return shadeOnce(M.get(paint[base]));
    if (role === 'lamp' && glow) return glowOf(M, glow, own);
    if (!keep) return base ? shadeOnce(M.get(ROLE_DEFAULT[base])) : M.get(ROLE_DEFAULT[role]);
    const glass = role === 'glass';
    const key = `model:${own.color} ${own.rough} ${own.metal}${glass ? ' glass' : ''}`;
    let m = made!.get(key);                                     // one material per look, shared by every piece
    if (!m) made!.set(key, (m = { ...own, key, name: (glass ? 'Glass ' : 'Colour ') + own.color + ` (${own.rough}, ${own.metal})`, extras: glass ? { glass: 1 } : {} }));
    return m;
  };
}

/** Add a house model to `out`, stretched from its `size` to `size`, standing on z = 0 and facing north. The model's
 *  own colours stay unless the item paints a role (keep false: every role is painted, as other models are).
 *  glow: a light entity; the `lamp` parts become that light's glow material. */
export function placeSpec(out: Mesh, spec: ModelSpec, size: V3, paint: Record<string, string>, M: Materials, keep = true, glow?: string): void {
  let mesh = drawn.get(spec);
  if (!mesh) drawn.set(spec, (mesh = buildModel(spec)));
  out.add(mesh, [0, 0, 0], 0, [size[0] / spec.size[0], size[1] / spec.size[1], size[2] / spec.size[2]], specMaterial(spec, paint, M, keep, glow));
}
