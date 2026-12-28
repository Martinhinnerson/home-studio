// Window coverings (#479): venetian, roller and pleated blinds, curtains and roller shutters. Pure: the
// geometry of one covering, and the pose of its moving parts for an openness and a slat tilt, which the
// build (the resting pose baked into the model) and the viewer (live states) share.
//
// A covering is one node at the middle of the window's top edge, turned with the wall: local x along the
// wall, y across it, z up (the node's origin is at the window head). Its moving parts carry `cover_part`
// (and `cover_i`); `posePart` says where each stands.

import { arcPoint } from './arc.ts';
import { outwardNormal } from './outer-side.ts';
import type { Covering, CoveringType, Floor, Opening, P2, Wall } from '../core/spec.ts';
import { Mesh, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { SceneNode } from './scene.ts';

export const COVERING_TYPES: readonly CoveringType[] = ['venetian', 'roller', 'curtain', 'shutter', 'pleated'];
export const coveringSide = (c: { type: CoveringType; side?: 'in' | 'out' }): 'in' | 'out' => c.side ?? (c.type === 'shutter' ? 'out' : 'in');
export const COVERING_COLOURS: Record<CoveringType, string> = {
  venetian: '#d9d6cf', roller: '#e4d9c3', curtain: '#9a8f85', shutter: '#b9bdbe', pleated: '#ede8da',
};
const RAIL = '#c9c7c2';

/** How it stands when nothing says otherwise: nearly raised, curtains drawn apart, slats level. Never a reading. */
export const restPose = (type: CoveringType): { open: number; tilt: number } => ({ open: type === 'curtain' ? 1 : 0.85, tilt: 1 });

/** What the pose math needs: the type, the travel (m) and how many slats. */
export interface CoverSize { type: CoveringType; h: number; n: number }
/** z: metres below the node's origin (negative); sx, sz: scale along the wall and upwards; tilt: radians
 *  about the wall's direction; hide: rolled up into its box. */
export interface PartPose { z?: number; sx?: number; sz?: number; tilt?: number; hide?: boolean }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const STACK = 0.008;              // a raised venetian slat's share of the pile
const CURTAIN_STACK = 0.2;        // a drawn-back curtain takes this share of its closed width
export const MAX_SLAT_TILT = (75 * Math.PI) / 180;

/** Where a moving part stands for `open` (0 closed/drawn .. 1 fully open) and `tilt` (0 closed .. 1 level). */
export function posePart(c: CoverSize, part: string, i: number, open: number, tilt: number): PartPose {
  const drop = 1 - clamp01(open), H = c.h, n = Math.max(1, c.n);
  if (part === 'panel') return { sz: Math.max(drop, 0.02) };
  if (part === 'left' || part === 'right') return { sx: CURTAIN_STACK + (1 - CURTAIN_STACK) * drop };
  if (c.type === 'venetian') {
    const bottom = -Math.max(H * drop, n * STACK);
    if (part === 'bar') return { z: bottom };
    return { z: Math.max(-(i + 0.5) * (H / n), bottom + (n - i - 0.5) * STACK), tilt: (1 - clamp01(tilt)) * MAX_SLAT_TILT };
  }
  if (c.type === 'shutter' && part === 'slat') {
    const z = -(i + 0.5) * (H / n) + H * (1 - drop);
    return z > -0.001 ? { z: 0, hide: true } : { z, hide: false };
  }
  return { z: -Math.max(H * drop, 0.02) };          // a bottom bar
}

/** Where a window's covering hangs, in the wall's frame. */
export interface CoverPlace {
  /** the middle of the window on the wall's centre line, plan coordinates */
  at: P2;
  /** the wall's direction, degrees counter-clockwise from east (the node's local x) */
  rot: number;
  /** +1: the covering's side is the node's local +y */
  face: 1 | -1;
  width: number;
  thickness: number;
}

/** The wall's frame in plan: a point at axis coordinate u, v across (+v: the node's local +y). */
export function wallPlan(w: Wall): { at(u: number, v: number): P2; rot: number; thickness: number } {
  const arc = w.arc;
  if (arc) return { at: (u, v) => arcPoint(arc, u, v), rot: w.angle!, thickness: w.thickness! };   // curved (#476): rot is the chord's
  if (w.angle != null) {
    const a = (w.angle * Math.PI) / 180, [ox, oy] = w.origin!, c = Math.cos(a), s = Math.sin(a);
    return { at: (u, v) => [ox + c * u - s * v, oy + s * u + c * v], rot: w.angle, thickness: w.thickness! };
  }
  const [x0, y0, x1, y1] = w.rect;
  if (w.horiz) { const m = (y0 + y1) / 2; return { at: (u, v) => [u, m + v], rot: 0, thickness: y1 - y0 }; }
  const m = (x0 + x1) / 2;
  return { at: (u, v) => [m - v, u], rot: 90, thickness: x1 - x0 };
}

function inRoom(floor: Pick<Floor, 'rooms'>, [x, y]: P2): boolean {
  return floor.rooms.some((r) => {
    if (!r.points) return r.rects.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
    let inside = false;
    for (let i = 0, j = r.points.length - 1; i < r.points.length; j = i++) {
      const [xi, yi] = r.points[i]!, [xj, yj] = r.points[j]!;
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}

const OUT: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0], o: [1, 0], v: [-1, 0] };

/** Which side of a window is indoors (+1: local +y): the side with a room; else away from the wall's `out`
 *  side; else away from an outer wall's outside, and towards the middle of the floor's walls for an inner one. */
export function insideFace(floor: Pick<Floor, 'rooms' | 'walls'>, w: Wall, u: number): 1 | -1 {
  const f = wallPlan(w), d = f.thickness / 2 + 0.2;
  const plus = inRoom(floor, f.at(u, d)), minus = inRoom(floor, f.at(u, -d));
  if (plus !== minus) return plus ? 1 : -1;
  const here = f.at(u, 0), up = f.at(u, 1);
  const normal: P2 = [up[0] - here[0], up[1] - here[1]];
  const out = w.out ? OUT[w.out] : undefined;
  if (out) return normal[0] * out[0] + normal[1] * out[1] > 0 ? -1 : 1;
  if (w.outer) {
    const away = outwardNormal(floor, w);
    return normal[0] * away[0] + normal[1] * away[1] > 0 ? -1 : 1;
  }
  const xs = floor.walls.flatMap((x) => [x.rect[0], x.rect[2]]), ys = floor.walls.flatMap((x) => [x.rect[1], x.rect[3]]);
  const centre: P2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  return normal[0] * (centre[0] - here[0]) + normal[1] * (centre[1] - here[1]) >= 0 ? 1 : -1;
}

export function coverPlace(floor: Pick<Floor, 'rooms' | 'walls'>, w: Wall, op: Pick<Opening, 'a' | 'b' | 'covering'>): CoverPlace {
  const f = wallPlan(w), u = (op.a + op.b) / 2, inside = insideFace(floor, w, u);
  if (w.arc) {                                       // a curved wall: straight across the opening's chord
    const p = arcPoint(w.arc, op.a), q = arcPoint(w.arc, op.b);
    return { at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], rot: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI,
             face: coveringSide(op.covering!) === 'in' ? inside : (-inside as 1 | -1), width: Math.hypot(q[0] - p[0], q[1] - p[1]), thickness: f.thickness };
  }
  return { at: f.at(u, 0), rot: f.rot, face: coveringSide(op.covering!) === 'in' ? inside : (-inside as 1 | -1), width: op.b - op.a, thickness: f.thickness };
}

/** A sheet through a line of points, seen from both sides: `p(k)` at its two edges. */
function sheet(mesh: Mesh, m: Material, count: number, edge: (k: number) => [V3, V3]): void {
  for (let k = 0; k < count; k++) {
    const [a, b] = edge(k), [d, c] = edge(k + 1);
    mesh.tri(a, c, b, m); mesh.tri(a, d, c, m);
    mesh.tri(a, b, c, m); mesh.tri(a, c, d, m);
  }
}

export interface CoveringInput {
  covering: Covering;
  place: CoverPlace;
  /** the window's sill and head, metres above the floor; z: the floor's level */
  sill: number; head: number; z: number;
  M: Materials;
  name: string;
  /** more extras for the node (role, upper, shell, src) */
  extras?: Record<string, unknown>;
}

/** One window's covering: the node, its fixed parts and its moving parts in the resting pose. */
export function buildCovering(o: CoveringInput): SceneNode {
  const { covering: c, place: p, sill, head, M } = o;
  const type = c.type, face = p.face, rest = restPose(type);
  const fabric = M.get(c.material ?? COVERING_COLOURS[type]), rail = M.get(RAIL);
  const half = p.thickness / 2;
  const children: SceneNode[] = [];
  const fixed = new Mesh();
  /** y across the wall for a distance out from the centre line on the covering's side */
  const y = (d: number) => face * d;
  const box = (mesh: Mesh, x0: number, x1: number, d0: number, d1: number, z0: number, z1: number, m: Material) =>
    mesh.box(x0, Math.min(y(d0), y(d1)), x1, Math.max(y(d0), y(d1)), z0, z1, m);

  // local z is measured from the window head
  const floorZ = -head, sillZ = sill - head;
  const inside = coveringSide(c) === 'in';
  // where it hangs: in the reveal in front of the frame, outside past the façade, a curtain clear of the sill board
  const d = type === 'curtain' ? Math.max(half, 0.175) + 0.055 : inside ? 0.085 : half + 0.085;
  let top = 0, h = 0, n = 0;
  const part = (name: string, mesh: Mesh, kind: string, i: number, x: number, z: number) => {
    const size = { type, h, n };
    const pose = posePart(size, kind, i, rest.open, rest.tilt);
    const node: SceneNode = { name, mesh, loc: [x, y(d), pose.z === undefined ? z : top + pose.z], extras: { cover_part: kind, cover_i: i } };
    if (pose.sx !== undefined || pose.sz !== undefined) node.scale = [pose.sx ?? 1, 1, pose.sz ?? 1];
    if (pose.hide) node.scale = [0.0001, 0.0001, 0.0001];
    children.push(node);
  };

  if (type === 'curtain') {
    const w = p.width + 0.4;
    const zTop = 0.14, zBottom = Math.max(floorZ + 0.02, sillZ < 0.5 - head ? floorZ + 0.02 : sillZ - 0.25);
    top = zTop; h = zTop - zBottom;
    box(fixed, -w / 2 - 0.05, w / 2 + 0.05, d - 0.012, d + 0.012, zTop, zTop + 0.025, rail);
    for (const [kind, dir] of [['left', 1], ['right', -1]] as const) {
      const mesh = new Mesh(), len = w / 2, k = Math.max(8, Math.round(len / 0.035));
      sheet(mesh, fabric, k, (j) => {
        const x = (dir * len * j) / k, wave = y(0.035 * Math.sin((j * Math.PI) / 2));
        return [[x, wave, -h], [x, wave, 0]];
      });
      part(`${o.name} ${kind}`, mesh, kind, 0, (-dir * w) / 2, zTop);
    }
  } else {
    const w = Math.max(0.1, p.width - (inside ? 0.02 : -0.02));
    const boxed = type === 'shutter';
    // a shutter's box sits over the window; a blind's headrail takes the top of the reveal
    top = boxed ? 0 : -0.06;
    h = Math.max(0.1, top - (sillZ + 0.01));
    if (boxed) {
      box(fixed, -w / 2 - 0.05, w / 2 + 0.05, half, half + 0.17, 0, 0.18, rail);
      for (const x of [-w / 2 - 0.04, w / 2]) box(fixed, x, x + 0.04, d - 0.02, d + 0.025, sillZ, 0, rail);
    } else box(fixed, -w / 2, w / 2, d - 0.032, d + 0.032, top, 0, rail);

    if (type === 'venetian' || type === 'shutter') {
      const pitch = type === 'venetian' ? 0.045 : 0.055;
      n = Math.max(2, Math.ceil(h / pitch));
      const depth = type === 'venetian' ? 0.05 : 0.014;
      const tall = type === 'venetian' ? 0.003 : h / n - 0.004;
      for (let i = 0; i < n; i++) {
        const mesh = new Mesh();
        mesh.box(-w / 2, -depth / 2, w / 2, depth / 2, -tall / 2, tall / 2, fabric);
        part(`${o.name} slat ${i + 1}`, mesh, 'slat', i, 0, 0);
      }
    } else {
      const mesh = new Mesh();
      if (type === 'roller') mesh.box(-w / 2, -0.003, w / 2, 0.003, -h, 0, fabric);
      else {
        const k = Math.max(8, 2 * Math.round(h / 0.05));
        sheet(mesh, fabric, k, (j) => {
          const z = (-h * j) / k, fold = j % 2 ? 0.014 : -0.014;
          return [[-w / 2, fold, z], [w / 2, fold, z]];
        });
      }
      part(`${o.name} panel`, mesh, 'panel', 0, 0, top);
    }
    const bar = new Mesh();
    bar.box(-w / 2, -0.012, w / 2, 0.012, -0.012, 0.012, rail);
    part(`${o.name} bar`, bar, 'bar', 0, 0, 0);
  }

  const live = c.entity ? { entity_id: c.entity, kind: 'covering' } : {};
  return {
    name: o.name, mesh: fixed, loc: [p.at[0], p.at[1], o.z + head], rot: p.rot, children,
    extras: { ...o.extras, ...live, cover: type, cover_h: Math.round(h * 1e4) / 1e4, cover_top: Math.round(top * 1e4) / 1e4, cover_n: n },
  };
}
