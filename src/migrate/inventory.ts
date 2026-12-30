// The inventory of a house's imported models (`{type: import, model: x.glb, place, drop}` entries of an
// ha-home-studio house file): every object in them, with the entry's `place:` moves and turns applied the
// way ha-home-studio's builder applies them, in house coordinates. Generic: knows no particular house.

import { uids, uidKey, uidOfObject, slug } from '../core/normalize.ts';
import {
  type Gltf, type M4, type Prim, type V3, apply, bounds, mul, nodePrims, nodeYaw, parseGlb, rotZ, round,
  translation, triangleCount, worldMatrices,
} from './gltf.ts';

export interface ImportEntry {
  section: string;                  // the floor's id
  list: string;                     // furniture, devices ...
  index: number;
  uid: string;                      // the entry's uid (its id, else <floor>:import:<name>)
  model: string;                    // as the house file gives it
  floorZ: number;
  exterior: boolean;
  entry: Record<string, any>;
}

export interface Pose {
  at: [number, number];             // the centre of its footprint, house coordinates
  size: [number, number, number];   // width (along its own x), depth, height
  rot: number;                      // degrees counter-clockwise
  z: number;                        // its base, relative to the floor (the file's z 0)
}

export interface InventoryObject {
  name: string;
  uid: string;                      // <entry uid>/<slug of name>: what the card's edits and the register use
  slug: string;
  file: string;                     // the model file
  import: ImportEntry;
  node: number;
  dropped: boolean;                 // in the entry's drop: list
  place: Record<string, any> | null; // its place: entry
  extras: Record<string, any>;      // the node's extras with the place: bindings over them
  prims: Prim[];                    // house coordinates relative to the floor, place applied
  box: { min: V3; max: V3 } | null; // relative to the floor
  pose: Pose | null;
  origin: V3;                       // the node's own origin, place applied (relative to the floor)
  materials: string[];              // material names
  fileMaterials: string[];          // the model file's material names, by index
  triangles: number;
}

const BINDINGS = ['entity', 'kind', 'steam', 'remaining', 'status', 'alert', 'alert_text', 'soc', 'power', 'progress'];

/** Every `type: import` entry of a (raw) ha-home-studio house file, with its uid. */
export function importEntries(raw: any): ImportEntry[] {
  const ids = uids(raw);
  const out: ImportEntry[] = [];
  for (const fl of raw?.floors ?? []) {
    for (const list of ['furniture', 'devices']) {
      (fl?.[list] ?? []).forEach((e: any, i: number) => {
        if (e && typeof e === 'object' && e.type === 'import' && e.model) {
          out.push({ section: String(fl.id), list, index: i, uid: ids.get(uidKey(String(fl.id), list, i))!, model: String(e.model),
                     floorZ: Number(fl.z ?? 0), exterior: !!e.exterior, entry: e });
        }
      });
    }
  }
  return out;
}

/** Blender's "Sofa.001" is "Sofa" again. */
export function baseName(n: string): string {
  const dot = n.lastIndexOf('.');
  return dot > 0 && /^\d+$/.test(n.slice(dot + 1)) ? n.slice(0, dot) : n;
}

/** The objects of one import entry, read from its .glb. */
export function inventoryOf(imp: ImportEntry, bytes: Uint8Array): InventoryObject[] {
  const g = parseGlb(bytes);
  const world = worldMatrices(g);
  const place: Record<string, any> = imp.entry.place ?? {};
  const drop = new Set<string>((imp.entry.drop ?? []).map(String));
  const nodes: any[] = g.json.nodes ?? [];
  const names = new Set(nodes.map((n) => baseName(String(n.name ?? ''))));
  const missing = [...Object.keys(place), ...drop].filter((n) => !names.has(n));
  if (missing.length) throw new Error(`${imp.section}.${imp.list}[${imp.index}]: no object ${missing.map((n) => `"${n}"`).join(', ')} in ${imp.model}`);
  const out: InventoryObject[] = [];
  nodes.forEach((n, i) => {
    if (n.mesh === undefined) return;
    const name = baseName(String(n.name ?? `node ${i}`));
    const p = place[name] ?? null;
    let m: M4 = world.get(i)!;
    const yaw0 = isTopLevel(g, i) ? nodeYaw(n) : null;
    let prims = nodePrims(g, i, m);
    let yaw = yaw0 ?? 0;
    if (p && isTopLevel(g, i)) {
      const P = placeMatrix(g, i, m, p);
      m = mul(P, m);
      prims = nodePrims(g, i, m);
      yaw += Number(p.rot ?? 0);
    }
    const extras: Record<string, any> = { ...(n.extras ?? {}) };
    if (p) {
      if (p.entity) { extras.entity_id = p.entity; extras.kind = p.kind ?? 'running'; }
      for (const k of BINDINGS.slice(2)) if (p[k] !== undefined) extras[k] = p[k];
    }
    const mats = [...new Set(prims.map((q) => (q.material === null ? '(none)' : String(g.json.materials[q.material].name))))];
    out.push({
      name, uid: uidOfObject(imp.uid, name), slug: slug(name), file: imp.model, import: imp, node: i,
      dropped: drop.has(name), place: p, extras, prims, box: bounds(prims),
      pose: poseOf(prims, normDeg(yaw)), origin: apply(m, [0, 0, 0]), materials: mats, fileMaterials: (g.json.materials ?? []).map((x: any) => String(x.name)), triangles: triangleCount(prims),
    });
  });
  return out;
}

function isTopLevel(g: Gltf, i: number): boolean {
  return !(g.json.nodes ?? []).some((n: any) => (n.children ?? []).includes(i));
}

/** ha-home-studio's _place: turn `rot` degrees about `pivot` (default: the middle of the object's footprint,
 *  from its local bounding box's corners, as Blender's bound_box), then move by `move`. House coordinates. */
function placeMatrix(g: Gltf, i: number, m: M4, p: Record<string, any>): M4 {
  const mv = [...(p.move ?? []).map(Number), 0, 0, 0].slice(0, 3);
  let P = translation(mv[0], mv[1], mv[2]);
  const rot = Number(p.rot ?? 0);
  if (rot) {
    let px: number, py: number;
    if (Array.isArray(p.pivot)) [px, py] = p.pivot.map(Number);
    else {
      const local = bounds(nodePrims(g, i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))!;
      const pts: V3[] = [];
      for (const x of [local.min[0], local.max[0]]) for (const y of [local.min[1], local.max[1]]) for (const z of [local.min[2], local.max[2]]) pts.push(apply(m, [x, y, z]));
      px = (Math.min(...pts.map((q) => q[0])) + Math.max(...pts.map((q) => q[0]))) / 2;
      py = (Math.min(...pts.map((q) => q[1])) + Math.max(...pts.map((q) => q[1]))) / 2;
    }
    P = mul(P, mul(translation(px, py, 0), mul(rotZ(rot), translation(-px, -py, 0))));
  }
  return P;
}

export function normDeg(d: number): number {
  let r = ((d % 360) + 360) % 360;
  if (r > 180) r -= 360;
  return round(r, 3);
}

/** Its pose for an item: turned back by `rot`, its box gives the size; `at` is the box's centre turned into place. */
export function poseOf(prims: Prim[], rot: number): Pose | null {
  const un = rotZ(-rot);
  const local = prims.map((p) => {
    const pos = new Float64Array(p.pos.length);
    for (let k = 0; k < p.pos.length; k += 3) pos.set(apply(un, [p.pos[k], p.pos[k + 1], p.pos[k + 2]]), k);
    return { ...p, pos };
  });
  const b = bounds(local);
  if (!b) return null;
  const c = apply(rotZ(rot), [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, 0]);
  return {
    at: [round(c[0], 3), round(c[1], 3)],
    size: [round(b.max[0] - b.min[0], 3), round(b.max[1] - b.min[1], 3), round(b.max[2] - b.min[2], 3)],
    rot: round(rot, 2),
    z: round(b.min[2], 3),
  };
}

/** The object's mesh at the origin, for a model file of its own: turned back by its pose's rot, its
 *  footprint centred on (0, 0) and its base at z = 0 (house coordinates). */
export function atOrigin(obj: InventoryObject): Prim[] {
  const pose = obj.pose!;
  const m = mul(translation(-0, -0, -pose.z), mul(rotZ(-pose.rot), translation(-pose.at[0], -pose.at[1], 0)));
  return obj.prims.map((p) => {
    const pos = new Float64Array(p.pos.length);
    for (let k = 0; k < p.pos.length; k += 3) pos.set(apply(m, [p.pos[k], p.pos[k + 1], p.pos[k + 2]]), k);
    let nrm: Float64Array | null = null;
    if (p.nrm) {
      nrm = new Float64Array(p.nrm.length);
      const r = rotZ(-pose.rot);
      for (let k = 0; k < p.nrm.length; k += 3) nrm.set(apply([...r.slice(0, 12), 0, 0, 0, 1], [p.nrm[k], p.nrm[k + 1], p.nrm[k + 2]]), k);
    }
    return { ...p, pos, nrm };
  });
}

/** The materials of the objects' file, by index (for writing them out). */
export function gltfOf(bytes: Uint8Array): Gltf {
  return parseGlb(bytes);
}
