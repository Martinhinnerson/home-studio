// Whether a camera can see anything from where it stands (#932): asked before a picture is made, which may take minutes and
// would come out black. It looks at the built model, not at names or types: a point is inside a closed body when that body
// surrounds it. Pure; house metres, z up.
import { toOwn } from '../core/frame.ts';
import type { ContextBuilding } from '../core/geo.ts';
import type { Floor, House, Room } from '../core/spec.ts';
import type { V3 } from './mesh.ts';
import { roomInside, solids } from './room-inside.ts';
import { fullScale, type SceneNode } from './scene.ts';
import { withinData } from './within.ts';

/** What the camera stands in, in words for a message; `free`: the lowest height that is clear, when up is the way out. */
export interface Stuck { what: string; free?: number }
export interface Indoors { floor: Floor; /** absent: a part of the floor that no room covers */ room?: Room }

const inRing = ([x, y]: readonly number[], ring: readonly (readonly number[])[]) => {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a[1]! > y!) !== (b[1]! > y!) && x! < ((b[0]! - a[0]!) * (y! - a[1]!)) / (b[1]! - a[1]!) + a[0]!) on = !on; }
  return on;
};

/** The room, or the floor inside its outer walls, a point is in; null: outside, in a wall, or above the ceiling. */
export function indoors(house: House, p: V3): Indoors | null {
  let loose: Indoors | null = null;
  for (const floor of house.floors) {
    const [x, y] = toOwn(floor.frame, p);
    if (p[2] < floor.z - 0.01 || p[2] > floor.z + floor.height) continue;
    const room = floor.rooms.find((r) => roomInside(floor, r).contains([x, y]));
    if (room) return { floor, room };
    const body = solids(floor);
    if (body.some((s) => inRing([x, y], s.poly))) continue;
    // no room is drawn here: walls on all four sides will do
    const hit = (dx: number, dy: number) => body.some(({ box: b }) => (dx ? (b[1] <= y && b[3] >= y && (dx > 0 ? b[0] >= x : b[2] <= x)) : b[0] <= x && b[2] >= x && (dy > 0 ? b[1] >= y : b[3] <= y)));
    if (hit(1, 0) && hit(-1, 0) && hit(0, 1) && hit(0, -1)) loose ??= { floor };
  }
  return loose;
}

/** How far a body surrounds a point: 1 inside a closed one, 0 outside, whatever its shape (the solid angle it fills, over 4π). */
export function surrounds(tris: Iterable<readonly number[]>, [x, y, z]: V3): number {
  let sum = 0;
  for (const t of tris) for (let i = 0; i + 8 < t.length; i += 9) {
    const ax = t[i]! - x, ay = t[i + 1]! - y, az = t[i + 2]! - z, bx = t[i + 3]! - x, by = t[i + 4]! - y, bz = t[i + 5]! - z, cx = t[i + 6]! - x, cy = t[i + 7]! - y, cz = t[i + 8]! - z;
    const a = Math.hypot(ax, ay, az), b = Math.hypot(bx, by, bz), c = Math.hypot(cx, cy, cz);
    const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    sum += Math.atan2(det, a * b * c + (ax * bx + ay * by + az * bz) * c + (bx * cx + by * cy + bz * cz) * a + (cx * ax + cy * ay + cz * az) * b);
  }
  return Math.abs(sum) / (2 * Math.PI);
}

const LEAF = 0.2;                     // leaves reach out this far from the plant's own shape
const isLeaf = (n: SceneNode) => [...n.mesh!.groups.values()].some((g) => g.material.extras.cover === 'leaf' && g.pos.length);
const SHELL = new Set(['facade', 'roof', 'ceiling', 'ceiling_low', 'floor', 'base_slab', 'foundation', 'trim']);

/** The solid things a point is inside. `skip`: nodes that will not be in the picture. */
export function bodiesAt(nodes: readonly SceneNode[], p: V3, skip: (n: SceneNode) => boolean = () => false): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode, q: V3) => {
    if (skip(n)) return;
    const l = n.loc ?? [0, 0, 0], r = (n.rot ?? 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), k = fullScale(n), x = q[0] - l[0], y = q[1] - l[1];
    const own: V3 = [(x * c + y * s) / k[0], (-x * s + y * c) / k[1], (q[2] - l[2]) / k[2]];
    if (n.mesh && n.extras?.room === undefined && n.extras?.role !== 'ground' && own.every(Number.isFinite)) {
      const groups = [...n.mesh.groups.values()].map((g) => g.pos), leaf = isLeaf(n), near = leaf ? LEAF : 0, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const g of groups) for (let i = 0; i < g.length; i++) { const a = i % 3; if (g[i]! < min[a]!) min[a] = g[i]!; if (g[i]! > max[a]!) max[a] = g[i]!; }
      if (own.every((v, a) => v > min[a]! - near && v < max[a]! + near)) {
        const at: V3[] = leaf ? [own, ...[0, 1, 2].flatMap((a) => [-near, near].map((d) => own.map((v, b) => (a === b ? v + d : v)) as V3))] : [own];
        if (at.some((v) => surrounds(groups, v) > 0.5)) out.push(n);
      }
    }
    for (const child of n.children ?? []) walk(child, own);
  };
  for (const n of nodes) walk(n, p);
  return out;
}

/** How far it is to the nearest triangle that way, or Infinity. */
export function reach(tris: Iterable<readonly number[]>, o: V3, d: V3): number {
  let best = Infinity;
  for (const t of tris) for (let i = 0; i + 8 < t.length; i += 9) {
    const ex = t[i + 3]! - t[i]!, ey = t[i + 4]! - t[i + 1]!, ez = t[i + 5]! - t[i + 2]!, fx = t[i + 6]! - t[i]!, fy = t[i + 7]! - t[i + 1]!, fz = t[i + 8]! - t[i + 2]!;
    const px = d[1] * fz - d[2] * fy, py = d[2] * fx - d[0] * fz, pz = d[0] * fy - d[1] * fx, det = ex * px + ey * py + ez * pz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = o[0] - t[i]!, sy = o[1] - t[i + 1]!, sz = o[2] - t[i + 2]!, u = (sx * px + sy * py + sz * pz) / det; if (u < 0 || u > 1) continue;
    const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det; if (v < 0 || u + v > 1) continue;
    const far = (fx * qx + fy * qy + fz * qz) / det; if (far > 1e-4 && far < best) best = far;
  }
  return best;
}

/** The highest these triangles are right over or under a point, or null where there are none. */
export function heightAt(tris: Iterable<readonly number[]>, x: number, y: number): number | null {
  let best: number | null = null;
  for (const t of tris) for (let i = 0; i + 8 < t.length; i += 9) {
    const ax = t[i]!, ay = t[i + 1]!, bx = t[i + 3]!, by = t[i + 4]!, cx = t[i + 6]!, cy = t[i + 7]!;
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-9) continue;
    const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, w = 1 - u - v;
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
    const z = u * t[i + 2]! + v * t[i + 5]! + w * t[i + 8]!; if (best === null || z > best) best = z;
  }
  return best;
}

/** The metres from the middle of a doorway to the room beyond, in the thickest walls. */
const DOORWAY = 0.6;
/** Whether a room begins right beside this place, as it does all through a doorway. */
export const byRoom = (house: House, p: V3): boolean => Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4).some((a) => indoors(house, [p[0] + Math.cos(a) * DOORWAY, p[1] + Math.sin(a) * DOORWAY, p[2]])?.room);

/** Directions spread evenly all round. */
const ROUND: V3[] = Array.from({ length: 48 }, (_, i) => { const z = 1 - (2 * i + 1) / 48, r = Math.sqrt(1 - z * z), a = i * 2.399963; return [Math.cos(a) * r, Math.sin(a) * r, z]; });

export interface Around {
  /** everything drawn that light does not pass, as corners on the site */
  opaque: readonly (readonly number[])[];
  /** the ground's height (outside the plot too, when it is drawn there), or null where there is none */
  ground: (x: number, y: number) => number | null;
  /** the height of water */
  water?: (x: number, y: number) => number | null;
  skip?: (n: SceneNode) => boolean;
  /** what this picture draws besides the model: the neighbours on the map, and the building the home is in */
  neighbours?: readonly ContextBuilding[] | null;
  within?: boolean;
  /** the house is shown cut open: its own walls, roof and lofts hide nothing */
  open?: boolean;
}

/** What a camera at `eye` would be stuck in, or null when it can see. In a room is fine. */
export function stuckIn(house: House, nodes: readonly SceneNode[], eye: V3, w: Around): Stuck | null {
  const inside = indoors(house, eye), name = (n: SceneNode) => n.name.replace(/\.\d{3}$/, '');
  const bodies = bodiesAt(nodes, eye, w.skip).filter((n) => { const role = String(n.extras?.role); return !((inside || w.open) && SHELL.has(role)) && !(w.open && (role === 'walls' || role === 'wall_upper')); });
  if (bodies.length) {
    const n = bodies.find((b) => !SHELL.has(String(b.extras?.role))) ?? bodies[0]!, role = String(n.extras?.role ?? '');
    return { what: role === 'walls' || role === 'wall_upper' ? 'a wall of the house' : isLeaf(n) ? `the plant '${name(n)}'` : SHELL.has(role) ? `the house's ${role === 'roof' ? 'roof' : 'structure'}` : `'${name(n)}'` };
  }
  if (inside) return null;
  const next = w.neighbours?.find((b) => eye[2] < b.h + groundOr(w, eye) && inRing(eye, b.p));
  if (next) return { what: 'a neighbouring building' };
  const own = w.within && !w.open ? withinData(house) : null;
  // its storeys, less what of them is the home's own (its balconies too)
  if (own && inRing(eye, own.outline) && own.storeys.some((s) => eye[2] > (s === own.storeys[0] ? own.base : s.z) && eye[2] < s.z + s.h && !s.cut?.some((c) => inRing(eye, c)))) return { what: 'the building the home is in, outside the home' };
  const ground = w.ground(eye[0], eye[1]), water = w.water?.(eye[0], eye[1]) ?? null;
  if (ground !== null && eye[2] < ground) return { what: 'the ground', free: Math.max(ground, water ?? -Infinity) };
  if (water !== null && eye[2] < water) return { what: 'the water', free: water };
  // a loft, a hollow wall, a box without a door: nothing it stands in, and still no light
  // (a doorway is in no room and has walls about it: that is no closed space)
  if (!w.open && !byRoom(house, eye) && ROUND.every((d) => reach(w.opaque, eye, d) < 60)) return { what: 'a closed space that is not a room (a loft, or inside something hollow)' };
  return null;
}
const groundOr = (w: Around, p: V3) => w.ground(p[0], p[1]) ?? 0;

const n2 = (v: number) => String(Math.round(v * 100) / 100);
/** The message: where, in what, and what to do. */
export const stuckText = (eye: V3, s: Stuck): string => `the camera at ${eye.map(n2).join(',')} stands inside ${s.what}, so the picture would show nothing: move it${s.free === undefined ? '' : ` (eye height there is z ${n2(s.free + 1.6)})`}, or add --anyway`;
