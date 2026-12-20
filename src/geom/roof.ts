// Roofs (a port of the roof part of ha-house3d builder/house3d_builder/blender/site.py, with
// several roofs and the shed roof added). Every roof in house.site.roofs sits over its own rectangle
// (default: the outer walls of its floor, default the top floor) at its own eave height (default:
// the floor's height, or an attic's knee walls). gable, hip, flat and shed (one slope, the high side
// opposite `low`), with gutters, fascia boards, downpipes, the gable walls in the façade's material
// and a chimney. Only the outside view shows them (they go in the base floor's exterior).

import { Mesh, type V2, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import type { Floor, House, Rect, Roof } from '../core/spec.ts';
import { outerBox, topFloor } from './site.ts';

const T = 0.12;                                       // the roof's thickness
const r3 = (v: number): number => { const x = Number(v.toFixed(3)); return x === 0 ? 0 : x; };

interface Ctx {
  roof: Roof; floor: Floor; fb: FloorBuild | null; mats: Materials;
  x0: number; y0: number; x1: number; y1: number;
  over: number; eave: number; slope: number; pitch: number; g: number; m: Material;
  names: { roof: string; chimney: string; gable: string };
}

/** Every roof of the house; `rain` is the viewer's site.roof (where rain stops) for the main roof (the largest). */
export function buildRoofs(house: House, floors: FloorBuild[], mats: Materials): { nodes: SceneNode[]; rain: Record<string, unknown> | null } {
  const roofs = house.site.roofs ?? [];
  const nodes: SceneNode[] = [];
  let rain: Record<string, unknown> | null = null, best = -1;
  const top = topFloor(house);
  roofs.forEach((roof) => {
    const floor = house.floors.find((f) => f.id === (roof.floor ?? top.id));
    if (!floor) throw new Error(`${roof.src}: no floor '${roof.floor}'`);
    const fb = floors.find((f) => f.key === floor.id) ?? null;
    const rect = roof.rect ?? fb?.boxOut ?? outerBox(floor);
    if (!rect) return;
    const [x0, y0, x1, y1] = rect;
    const pitch = (Number(roof.pitch) * Math.PI) / 180;
    const single = roofs.length === 1 || roof.name === 'Roof';
    const ctx: Ctx = {
      roof, floor, fb, mats, x0, y0, x1, y1,
      over: Number(roof.overhang ?? 0.4),
      // relative to its floor (an attic: its knee walls)
      eave: roof.eave ?? (fb?.knee || floor.height),
      pitch, slope: Math.tan(pitch),
      g: house.site.grade - floor.z,
      m: mats.get(roof.material || 'roof_tiles'),
      names: single ? { roof: 'Roof', chimney: 'Chimney', gable: 'Facade gable' }
        : { roof: roof.name, chimney: `${roof.name} chimney`, gable: `Facade gable ${roof.name}` },
    };
    const r = roof.type === 'flat' ? flat(ctx, nodes) : roof.type === 'hip' ? hip(ctx, nodes) : roof.type === 'shed' ? shed(ctx, nodes) : gable(ctx, nodes);
    const area = (x1 - x0) * (y1 - y0);
    if (area > best) { best = area; rain = r; }
  });
  return { nodes, rain };
}

function node(c: Ctx, name: string, mesh: Mesh, role: string): SceneNode {
  const extras: Record<string, unknown> = { role, upper: 1 };
  if (c.roof.src) extras.src = c.roof.src;
  return { name, mesh, loc: [0, 0, c.floor.z], extras };
}

const gutterMat = (c: Ctx): Material | null => (c.roof.gutters === null ? null : c.mats.get(c.roof.gutters ?? 'roof_metal'));

function chimney(c: Ctx, nodes: SceneNode[], topZ: number): void {
  const ch = c.roof.chimney;
  if (!ch) return;
  const [cx, cy] = ch.at.map(Number);
  const [cw, cd] = (ch.size ?? [0.6, 0.6]).map(Number);
  const mesh = new Mesh();
  mesh.box(cx - cw / 2, cy - cd / 2, cx + cw / 2, cy + cd / 2, c.eave, topZ, c.mats.get(ch.material ?? 'chimney'));
  mesh.box(cx - cw / 2 - 0.05, cy - cd / 2 - 0.05, cx + cw / 2 + 0.05, cy + cd / 2 + 0.05, topZ, topZ + 0.08, c.mats.get('plinth'));
  nodes.push(node(c, c.names.chimney, mesh, 'roof'));
}

function gableMaterial(c: Ctx): Material {
  return c.mats.get(c.roof.gables || (c.floor.facade || null) || 'brick');
}

function flat(c: Ctx, nodes: SceneNode[]): null {
  const { x0, y0, x1, y1, over, eave } = c;
  const mesh = new Mesh();
  mesh.box(x0 - over, y0 - over, x1 + over, y1 + over, eave, eave + 0.25, c.m);
  nodes.push(node(c, c.names.roof, mesh, 'roof'));
  chimney(c, nodes, eave + 0.25 + 0.7);
  return null;
}

/** gutters along an eave edge (at `edge` across, outwards `out`), its fascia, and downpipes at both ends */
function eaveEdge(b: Mesh, c: Ctx, axis: 'x' | 'y', edge: number, out: number, wallV: number, w0: number, w1: number, lo: number, fasciaTop: number): void {
  const metal = gutterMat(c);
  if (!metal) return;
  const [e0, e1] = [edge, edge + out * 0.14].sort((p, q) => p - q);
  const [f0, f1] = [edge, edge - out * 0.025].sort((p, q) => p - q);
  if (axis === 'x') {
    b.box(w0, e0, w1, e1, lo - 0.13, lo - 0.02, metal);
    b.box(w0, f0, w1, f1, lo - 0.16, fasciaTop, metal);
  } else {
    b.box(e0, w0, e1, w1, lo - 0.13, lo - 0.02, metal);
    b.box(f0, w0, f1, w1, lo - 0.16, fasciaTop, metal);
  }
  for (const wpos of [w0 + c.over + 0.25, w1 - c.over - 0.25]) {
    const [px, py] = axis === 'x' ? [wpos, wallV] : [wallV, wpos];
    b.cyl(px, py, 0.04, c.g + 0.15, lo - 0.25, metal, 12);
    const [p0, p1] = [wallV, edge + out * 0.07].sort((p, q) => p - q);
    if (axis === 'x') b.box(px - 0.04, p0, px + 0.04, p1, lo - 0.29, lo - 0.2, metal);
    else b.box(p0, py - 0.04, p1, py + 0.04, lo - 0.29, lo - 0.2, metal);
  }
}

function gable(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  const { x0, y0, x1, y1, over, eave, slope, pitch } = c;
  const axis = c.roof.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  // ridge east-west: slopes to north and south
  const [a0, a1, w0, w1] = axis === 'x' ? [y0, y1, x0 - over, x1 + over] : [x0, x1, y0 - over, y1 + over];
  const mid = (a0 + a1) / 2, half = (a1 - a0) / 2;
  const ridge = eave + half * slope;
  const lo = eave - over * slope;
  const prof: V2[] = [[a0 - over, lo], [mid, ridge], [a1 + over, lo], [a1 + over, lo + T], [mid, ridge + T / Math.cos(pitch)], [a0 - over, lo + T]];
  // the profile runs across the ridge; prism() extrudes along y (u = x) or along x (u = y)
  const b = new Mesh();
  b.prism([prof[0], prof[1], prof[4], prof[5]], w0, w1, c.m, axis);
  b.prism([prof[1], prof[2], prof[3], prof[4]], w0, w1, c.m, axis);
  for (const [edge, out] of [[a0 - over, -1], [a1 + over, 1]]) eaveEdge(b, c, axis, edge, out, out < 0 ? a0 - 0.09 : a1 + 0.09, w0, w1, lo, lo + T);
  nodes.push(node(c, c.names.roof, b, 'roof'));
  // the gables: triangles from the eaves up to the ridge, in the façade's material
  const gb = new Mesh(), gm = gableMaterial(c);
  const tri: V2[] = [[a0, eave], [a1, eave], [mid, eave + half * slope]];
  const ends = axis === 'x' ? [x0, x1] : [y0, y1];
  for (const [e, s] of [[ends[0], 1], [ends[1], -1]]) gb.prism(tri, e, e + s * 0.3, gm, axis);
  nodes.push(node(c, c.names.gable, gb, 'facade'));
  const ch = c.roof.chimney;
  if (ch) {
    const [cx, cy] = ch.at.map(Number);
    const [cw, cd] = (ch.size ?? [0.6, 0.6]).map(Number);
    const ac = axis === 'x' ? cy : cx;
    const surf = ridge - (Math.abs(ac - mid) - (axis === 'x' ? cd : cw) / 2) * slope;
    chimney(c, nodes, Math.max(surf, ridge - 0.3) + 0.7);
  }
  return { axis, ridge: r3(mid), half: r3(half + over), eave: r3(c.floor.z + lo), slope: r3(slope) };
}

/** A hip roof: four slopes, the ridge along the long side (a point on a square house), gutters all round. */
function hip(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  const { x0, y0, x1, y1, over, eave, slope } = c;
  const axis = c.roof.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  const X0 = x0 - over, Y0 = y0 - over, X1 = x1 + over, Y1 = y1 + over;
  const lo = eave - over * slope;
  const half = Math.min(X1 - X0, Y1 - Y0) / 2;
  const ridge = lo + half * slope;
  const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
  let r0: V2, r1: V2;
  if (axis === 'x') { r0 = [Math.min(cx, X0 + half), cy]; r1 = [Math.max(cx, X1 - half), cy]; }
  else { r0 = [cx, Math.min(cy, Y0 + half)]; r1 = [cx, Math.max(cy, Y1 - half)]; }
  const E: V2[] = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
  const verts: V3[] = [...E.map(([x, y]) => [x, y, lo] as V3), [r0[0], r0[1], ridge], [r1[0], r1[1], ridge],
    ...E.map(([x, y]) => [x, y, lo + T] as V3), [r0[0], r0[1], ridge + T], [r1[0], r1[1], ridge + T]];
  const sides = axis === 'x' ? [[0, 1, 5, 4], [2, 3, 4, 5], [3, 0, 4], [1, 2, 5]] : [[1, 2, 5, 4], [3, 0, 4, 5], [0, 1, 4], [2, 3, 5]];
  if (r1[0] - r0[0] + (r1[1] - r0[1]) < 1e-3) {       // a pyramid: one point at the top
    const px = r0[0] + 1e-3 * (axis === 'x' ? 1 : 0), py = r0[1] + 1e-3 * (axis !== 'x' ? 1 : 0);
    verts[5] = [px, py, ridge];
    verts[11] = [px, py, ridge + T];
  }
  const b = new Mesh();
  // the roof as a solid: the top surface T above the underside
  const faces = [...sides.map((f) => [...f].reverse()), ...sides.map((f) => f.map((k) => k + 6))];
  for (let i = 0; i < 4; i++) faces.push([i, (i + 1) % 4, ((i + 1) % 4) + 6, i + 6]);
  b.poly(verts, faces, c.m);
  const metal = gutterMat(c);
  if (metal) {
    b.box(X0 - 0.14, Y0 - 0.14, X1 + 0.14, Y0, lo - 0.13, lo - 0.02, metal);
    b.box(X0 - 0.14, Y1, X1 + 0.14, Y1 + 0.14, lo - 0.13, lo - 0.02, metal);
    b.box(X0 - 0.14, Y0, X0, Y1, lo - 0.13, lo - 0.02, metal);
    b.box(X1, Y0, X1 + 0.14, Y1, lo - 0.13, lo - 0.02, metal);
    for (const [px, py] of [[x0 - 0.09, y0 - 0.09], [x1 + 0.09, y0 - 0.09], [x1 + 0.09, y1 + 0.09], [x0 - 0.09, y1 + 0.09]]) {
      b.cyl(px, py, 0.04, c.g + 0.15, lo - 0.1, metal, 12);
    }
  }
  nodes.push(node(c, c.names.roof, b, 'roof'));
  chimney(c, nodes, ridge + 0.7);
  const mid = axis === 'x' ? cy : cx;
  return { axis, ridge: r3(mid), half: r3(half), eave: r3(c.floor.z + lo), slope: r3(slope), type: 'hip' };
}

/** A shed roof: one slope, its low side `low`, rising to the opposite side; a gutter on the low side,
 *  fascia on both, and the walls under the slope (the two sides and the high side) closed in the
 *  façade's material. */
function shed(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  const { x0, y0, x1, y1, over, eave, slope, pitch } = c;
  const low = c.roof.low ?? 's';
  const axis: 'x' | 'y' = low === 's' || low === 'n' ? 'x' : 'y';   // the eaves run along x for a low south or north side
  const [a0, a1, w0, w1] = axis === 'x' ? [y0, y1, x0 - over, x1 + over] : [x0, x1, y0 - over, y1 + over];
  const up = low === 's' || low === 'w' ? 1 : -1;     // +1: rising towards a1
  const span = a1 - a0;
  // height at u across: eave at the low wall, rising inwards
  const at = (u: number) => eave + (up > 0 ? u - a0 : a1 - u) * slope;
  const lo = eave - over * slope, hiWall = eave + span * slope, hi = hiWall + over * slope;
  const [ul, uh] = up > 0 ? [a0 - over, a1 + over] : [a1 + over, a0 - over];
  const dt = T / Math.cos(pitch);
  const b = new Mesh();
  b.prism([[ul, lo], [uh, hi], [uh, hi + dt], [ul, lo + dt]], w0, w1, c.m, axis);
  // the low side: gutter, fascia, downpipes
  eaveEdge(b, c, axis, ul, up > 0 ? -1 : 1, up > 0 ? a0 - 0.09 : a1 + 0.09, w0, w1, lo, lo + dt);
  // the high side: a fascia board
  const metal = gutterMat(c);
  if (metal) {
    const [f0, f1] = [uh, uh - up * 0.025].sort((p, q) => p - q);
    if (axis === 'x') b.box(w0, f0, w1, f1, hi - 0.16, hi + dt, metal);
    else b.box(f0, w0, f1, w1, hi - 0.16, hi + dt, metal);
  }
  nodes.push(node(c, c.names.roof, b, 'roof'));
  // the walls under the slope: a triangle on each side, a band along the high side
  const gb = new Mesh(), gm = gableMaterial(c);
  const tri: V2[] = up > 0 ? [[a0, eave], [a1, eave], [a1, hiWall]] : [[a0, eave], [a1, eave], [a0, hiWall]];
  const ends = axis === 'x' ? [x0, x1] : [y0, y1];
  for (const [e, s] of [[ends[0], 1], [ends[1], -1]]) gb.prism(tri, e, e + s * 0.3, gm, axis);
  const hw = up > 0 ? a1 : a0;
  const band: V2[] = [[hw, eave], [hw - up * 0.3, eave], [hw - up * 0.3, at(hw - up * 0.3)], [hw, hiWall]];
  gb.prism(band, ends[0], ends[1], gm, axis);
  nodes.push(node(c, c.names.gable, gb, 'facade'));
  const ch = c.roof.chimney;
  if (ch) {
    const [cx, cy] = ch.at.map(Number);
    const [cw, cd] = (ch.size ?? [0.6, 0.6]).map(Number);
    const ac = axis === 'x' ? cy : cx, ext = (axis === 'x' ? cd : cw) / 2;
    chimney(c, nodes, at(ac + up * ext) + 0.7);
  }
  // for the viewer: the card's formula eave + max(0, half - |u - ridge|) * slope, with the "ridge" on the high edge
  return { axis, ridge: r3(uh), half: r3(span + 2 * over), eave: r3(c.floor.z + lo), slope: r3(slope), type: 'shed' };
}

export type { Rect };
