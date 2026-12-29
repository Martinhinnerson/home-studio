// A room's ceiling in a material of its own (`ceiling:` on a room, #892): a surface just under the plain ceiling, facing
// down only. A flat one lies under the floor above (or at the floor's height), open where stairs and voids come through;
// under a roof it follows the floor's sloping ceiling, cut out under roof windows as that is. Nothing here is made for a
// room without the key.
import { Mesh, type V2, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';
import type { Room, Well } from '../core/spec.ts';
import { convexPieces } from './roof-faces.ts';
import { cutWells } from './stairwell.ts';

type Wells = readonly Pick<Well, 'rects' | 'polys'>[];
type Shape = Pick<Room, 'rects' | 'points'>;
/** How far under the plain ceiling a room's own lies: clear of it, and too little to see. */
export const UNDER = 0.01;
/** Steeper than this is the step at a dormer's side, not a slope to panel. */
const STEEP = Math.tan((80 * Math.PI) / 180);
/** Patterns drawn upright on walls: their boards run up a slope, and along the node's own y on a flat ceiling. The floor
 *  patterns' planks run along its x (src/app/patterns.ts, src/viewer/floor-patterns.ts). */
export const UPRIGHT = new Set(['brick', 'roof_tiles', 'fence', 'lattice', 'wall_tiles', 'panel_white', 'boards_black', 'roof_seam', 'boards', 'garage_panel']);

/** The room in convex pieces, without the floor above's openings, square or round. */
function pieces(room: Shape, wells: Wells): V2[][] {
  return cutWells(room, wells as Well[]).flatMap((p) => convexPieces(p)).filter((p) => p.length >= 3);
}

/** The part of a flat polygon that lies over a convex, counter-clockwise plan shape. */
function over(poly: V3[], shape: V2[]): V3[] {
  let out = poly;
  for (let i = 0; i < shape.length && out.length; i++) {
    const [ax, ay] = shape[i]!, [bx, by] = shape[(i + 1) % shape.length]!;
    const side = (p: V3) => (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax);
    const next: V3[] = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length]!, sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) { const t = sp / (sp - sq); next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); }
    });
    out = next;
  }
  return out.length >= 3 ? out : [];
}

/** The room's ceiling as flat faces, their corners counter-clockwise seen from above. `plain`: the floor's sloping
 *  ceiling as triangles, corners likewise; without it the ceiling is flat at `z`. */
export function ceilingFaces(room: Shape, at: { z: number; wells?: Wells } | { plain: readonly [V3, V3, V3][] }): V3[][] {
  if ('z' in at) return pieces(room, at.wells ?? []).map((p) => p.map(([x, y]): V3 => [x, y, at.z]));
  const shapes = pieces(room, []).map((s) => ({ s, x0: Math.min(...s.map((p) => p[0])), x1: Math.max(...s.map((p) => p[0])), y0: Math.min(...s.map((p) => p[1])), y1: Math.max(...s.map((p) => p[1])) }));
  const out: V3[][] = [];
  for (const t of at.plain) for (const { s, x0, x1, y0, y1 } of shapes) {
    if (Math.max(t[0][0], t[1][0], t[2][0]) <= x0 || Math.min(t[0][0], t[1][0], t[2][0]) >= x1 || Math.max(t[0][1], t[1][1], t[2][1]) <= y0 || Math.min(t[0][1], t[1][1], t[2][1]) >= y1) continue;
    const cut = over(t.map(([x, y, z]): V3 => [x, y, z - UNDER]), s);
    if (cut.length) out.push(cut);
  }
  return out;
}

/** Which way the boards run, degrees counter-clockwise from the x axis (0 to 180): up the slope when there is one, and the
 *  same way over the flat part beside it; else along the room's long side. */
export function boardsAlong(room: Shape, faces: readonly V3[][]): number {
  let all = 0, sloping = 0, c = 0, s = 0;
  for (const f of faces) {
    let nx = 0, ny = 0, nz = 0;
    f.forEach((p, i) => { const q = f[(i + 1) % f.length]!; nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]); });
    const flat = Math.abs(nz) / 2, steep = Math.hypot(nx, ny) / (Math.abs(nz) || 1e-9);
    all += flat;
    if (steep < 0.02 || steep > STEEP) continue;
    const a = 2 * Math.atan2(ny, nx);                    // opposite slopes run the same way
    sloping += flat; c += flat * Math.cos(a); s += flat * Math.sin(a);
  }
  const deg = (rad: number) => { const d = Math.round(((rad * 180) / Math.PI) * 100) / 100; return ((d % 180) + 180) % 180; };
  if (sloping > 0.05 * all && Math.hypot(c, s) > 0.05 * sloping) return deg(Math.atan2(s, c) / 2);
  const pts: V2[] = room.points?.length ? room.points as V2[] : room.rects.flatMap(([x0, y0, x1, y1]): V2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  let along = 0;
  if (room.points?.length) {
    let longest = 0;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > longest + 1e-6) { longest = l; along = Math.atan2(q[1] - p[1], q[0] - p[0]); } });
  }
  const wide = (a: number) => { const t = pts.map(([x, y]) => x * Math.cos(a) + y * Math.sin(a)); return Math.max(...t) - Math.min(...t); };
  return deg(wide(along) >= wide(along + Math.PI / 2) - 1e-6 ? along : along + Math.PI / 2);
}

const below = new WeakMap<Material, Material>();
/** The material as a ceiling wears it: seen from its front, below, only. */
function fromBelow(m: Material): Material {
  let one = below.get(m);
  if (!one) below.set(m, one = { ...m, oneSided: true });
  return one;
}

/** The faces as a mesh seen from below, and the turn its node takes: viewers draw a pattern by the node's own x and y, so
 *  turning the node is what lays the boards. */
export function ceilingMesh(room: Shape, faces: readonly V3[][], m: Material): { mesh: Mesh; rot: number } {
  const pattern = m.extras.pattern, along = pattern === undefined ? 0 : boardsAlong(room, faces);
  const rot = pattern === undefined ? 0 : (UPRIGHT.has(String(pattern)) ? along + 90 : along) % 180;
  const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180), mesh = new Mesh();
  for (const f of faces) mesh.face([...f].reverse().map(([x, y, z]): V3 => (rot ? [x * c + y * s, y * c - x * s, z] : [x, y, z])), fromBelow(m));
  return { mesh, rot };
}
