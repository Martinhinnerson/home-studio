// Roofs (a port of the roof part of ha-home-studio the old Blender builder's blender/site.py, with
// several roofs and the shed roof added). Every roof in house.site.roofs sits over its own rectangle
// (default: the outer walls of its floor, default the top floor) at its own eave height (default:
// the floor's height, or an attic's knee walls). gable, hip, flat and shed (one slope, the high side
// opposite `low`), with gutters, fascia boards, downpipes, the gable walls in the façade's material
// and a chimney. Only the outside view shows them (they go in the base floor's exterior).
//
// Beyond that: the overhang at the gables apart from the eaves' (`verge`), fascia and barge boards
// and a ridge cap in their own materials, sides that butt against a wall (`against`: no overhang,
// gutter or gable there), a lower roof that runs into a higher one (`joins`: cut along the valleys
// where they meet) and dormers (cut into the slope, with a front wall and a window). A roof that
// joins another or has dormers is built from planar faces (roof-faces.ts); the others as before.

import { lenText } from '../core/display-units.ts';
import { Mesh, type V2, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import type { Dormer, Floor, House, P2, Rect, Roof, RoofOutline, Side } from '../core/spec.ts';
import { ceilingOf, outerBox, roofFloor, topFloor } from './site.ts';
import { bar, clipHalf, topAt, lift, minusRect, notUnder, slab, slab3, zAt, type Face, type Plane } from './roof-faces.ts';
import { DORMER_WALL, dormerFrame, dormerHole, type DormerFrame } from './dormer.ts';
import { eavesOf, growOutline, hipFaces, hipLines } from './roof-outline.ts';
import { triangulate } from './triangulate.ts';
import { frameKey } from '../core/frame.ts';
import { outerSide } from './outer-side.ts';
import { roofWindowFrames, roofWindowMesh, type WinFrame } from './roofwin.ts';
import { parapetMeshes, parapetShape } from './parapet.ts';
import { gambrelOf, gambrelRise, type Gambrel } from './gambrel.ts';
import { halfHipOf, type HalfHip } from './half-hip.ts';
import { gableShape, type GableShape } from './gable-shape.ts';
import { solarMesh, solarProblem, solarSite, type SolarRoof, type SolarSite } from './solar.ts';

const T = 0.12;                                       // the roof's thickness
// How far the edge boards (a fascia of its own, or the gutters' metal) and the ridge cap's ends stand out
// past the roof's edges (a board also above its top edge): flush with them, the two materials would
// flicker through each other (#667, #670).
const PROUD = 0.004;
const r3 = (v: number): number => { const x = Number(v.toFixed(3)); return x === 0 ? 0 : x; };

interface Ctx {
  roof: Roof; floor: Floor; fb: FloorBuild | null; mats: Materials;
  x0: number; y0: number; x1: number; y1: number;
  over: number; eave: number; slope: number; pitch: number; g: number; m: Material;
  verge: number;                 // the overhang at the gables
  against: Set<Side>;            // sides against a wall
  full: number | null;           // the floor's height when it is under the roof (knee walls)
  all: Map<string, Ctx>;         // every roof by name (a roof that joins another)
  names: { roof: string; chimney: string; gable: string };
  made?: Face[];                 // its slopes as built, when they run on into another roof (planar)
}

/** Every roof's context, roofs that meet each other sharing `all`. */
function roofCtxs(house: House, floors: FloorBuild[], mats: Materials): Ctx[] {
  const roofs = house.site.roofs ?? [];
  const byPlace = new Map<string, Map<string, Ctx>>();       // roofs meet only those in the same coordinates (#603)
  const ctxs: Ctx[] = [];
  roofs.forEach((roof) => {
    const floor = roofFloor(roof, house);
    if (!floor) throw new Error(`${roof.src}: no floor '${roof.floor}'`);
    const fb = floors.find((f) => f.key === floor.id) ?? null;
    const place = frameKey(floor), all = byPlace.get(place) ?? new Map<string, Ctx>();
    byPlace.set(place, all);
    const rect = roof.rect ?? fb?.boxOut ?? outerBox(floor);
    if (!rect) return;
    const [x0, y0, x1, y1] = rect;
    const pitch = (Number(roof.pitch) * Math.PI) / 180;
    const single = roofs.length === 1 || roof.name === 'Roof';
    const over = Number(roof.overhang ?? 0.4);
    const ctx: Ctx = {
      roof, floor, fb, mats, x0, y0, x1, y1,
      over,
      // relative to its floor (an attic: its knee walls)
      eave: roof.eave ?? (fb?.knee || floor.height),
      pitch, slope: Math.tan(pitch),
      g: house.site.grade - floor.z,
      m: mats.get(roof.material || 'roof_tiles'),
      verge: roof.verge ?? over,
      against: new Set(roof.against ?? []),
      full: fb?.knee ? floor.height : null,
      all,
      names: single ? { roof: 'Roof', chimney: 'Chimney', gable: 'Facade gable' }
        : { roof: roof.name, chimney: `${roof.name} chimney`, gable: `Facade gable ${roof.name}` },
    };
    all.set(roof.name, ctx);
    ctxs.push(ctx);
  });
  return ctxs;
}

/** Every roof of the house; `rain` is the viewer's site.roof (where rain stops) for the main roof (the largest).
 *  `sites`: filled with what solar panels see of each sloping roof (solar.ts), by the roof's src. */
export function buildRoofs(house: House, floors: FloorBuild[], mats: Materials, sites?: Map<string, SolarSite>): { nodes: SceneNode[]; rain: Record<string, unknown> | null } {
  const roofs = house.site.roofs ?? [];
  const nodes: SceneNode[] = [];
  let rain: Record<string, unknown> | null = null, best = -1;
  const ctxs = roofCtxs(house, floors, mats);
  for (const ctx of ctxs) {
    const { roof, x0, y0, x1, y1 } = ctx;
    const to = ctx.floor.frame && ctx.fb ? ctx.fb.exterior : nodes;   // a building with a frame turns its roofs with it
    if (roof.joins && !ctx.all.has(roof.joins)) throw new Error(`${roof.src}.joins: no roof '${roof.joins}' to run into`);
    const r = roof.parapet ? walled(ctx, to, house) : roof.type === 'flat' ? flat(ctx, to) : roof.type === 'hip' ? hip(ctx, to) : roof.type === 'shed' ? shed(ctx, to) : roof.type === 'gambrel' || roof.type === 'half-hip' ? planar(ctx, to) : gable(ctx, to);
    const area = (x1 - x0) * (y1 - y0);
    if (area > best) { best = area; rain = r; }
  }
  if (sites || ctxs.some((c) => c.roof.solar?.length)) solarPanels(house, ctxs, nodes, mats, sites);
  return { nodes, rain };
}

/** The solar panels on the slopes (#878), once every roof is there: one object per group. */
function solarPanels(house: House, ctxs: Ctx[], nodes: SceneNode[], mats: Materials, sites?: Map<string, SolarSite>): void {
  const seen = new Map<Ctx, SolarRoof>(ctxs.map((c) => {
    const { faces, top } = facesOf(c), axis = c.roof.type === 'shed' ? (c.roof.low === 'e' || c.roof.low === 'w' ? 'y' : 'x') : c.roof.ridge ?? (c.x1 - c.x0 >= c.y1 - c.y0 ? 'x' : 'y');
    return [c, { roof: c.roof, floor: c.floor, rect: [c.x0, c.y0, c.x1, c.y1], axis, eave: c.eave, full: c.full, reach: Math.max(c.over, c.verge), T, faces: c.made ?? faces, top }];
  }));
  const at = new Map<Ctx, SolarSite>();
  for (const c of ctxs) {
    if (c.roof.type === 'flat' || c.roof.outline || !(sites || c.roof.solar?.length)) continue;
    const site = solarSite(house, seen.get(c)!, [...c.all.values()].flatMap((o) => seen.get(o) ?? []));
    at.set(c, site);
    sites?.set(c.roof.src, site);
  }
  for (const [c, site] of at) c.roof.solar?.forEach((p, k, all) => {
    const bad = solarProblem(site, p, all.slice(0, k));
    if (bad) throw new Error(`${p.src}: ${bad.text}`);
    const n = node(c, `${c.names.roof} solar panels ${k + 1}`, solarMesh(site, p, mats), 'roof', p.src);
    n.extras!.part = 'solar';
    if (p.entity) Object.assign(n.extras!, { entity_id: p.entity, kind: 'meter' });     // the twin lists it: tap for what they produce
    (c.floor.frame && c.fb ? c.fb.exterior : nodes).push(n);
  });
}

function node(c: Ctx, name: string, mesh: Mesh, role: string, src = c.roof.src): SceneNode {
  const extras: Record<string, unknown> = { role, upper: 1 };
  if (src) extras.src = src;
  return { name, mesh, loc: [0, 0, c.floor.z], extras };
}

/** The role of a roof's gable walls: façade (the card shows them with the floors), or `gable_facade: false` part of the roof. */
const gableRole = (c: Ctx): string => (c.roof.gable_facade === false ? 'roof' : 'facade');

/** The sides of a roof with its ridge along axis: across it (the eaves: low, high), along it (the gable ends: start, end). */
const sidesOf = (axis: 'x' | 'y'): [Side, Side, Side, Side] => (axis === 'x' ? ['s', 'n', 'w', 'e'] : ['w', 'e', 's', 'n']);

/** A ridge cap along a line on top of the roof. */
function ridgeCap(b: Mesh, c: Ctx, p: V3, q: V3): void {
  if (!c.roof.ridge_cap) return;
  const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;
  const past = (a: V3, from: V3): V3 => [0, 1, 2].map((i) => a[i] + ((a[i] - from[i]) / l) * PROUD + (i === 2 ? 0.01 : 0)) as V3;
  bar(b, past(p, q), past(q, p), 0.075, c.mats.get(c.roof.ridge_cap));
}

/** A gable roof's gable triangle across its walls a0..a1 (ridge over mid): from the eaves up, or over a
 *  floor with knee walls from its ceiling's flat height up, since that floor's own gable walls (and their
 *  windows) stand under its sloping ceiling. Null when nothing is left above the floor. */
function gableTriangle(c: Ctx, a0: number, a1: number, mid: number, ridge: number, gam: Gambrel | null = null): V2[] | null {
  const base = c.full !== null && c.full > c.eave ? c.full : c.eave;
  if (ridge - base < 1e-6) return null;
  if (gam) return gambrelGable(c, gam, a0, a1, mid, base);
  const run = (ridge - base) / c.slope;
  return [[Math.max(a0, mid - run), base], [Math.min(a1, mid + run), base], [mid, ridge]];
}

/** A gambrel's gable wall (#871): its five-sided profile under the roof, from `base` (the eaves, or an attic's flat
 *  ceiling) up. */
function gambrelGable(c: Ctx, g: Gambrel, a0: number, a1: number, mid: number, base: number): V2[] {
  const half = mid - a0, z = (d: number) => c.eave + gambrelRise(g, half, d);
  const side = [0, g.run, half].map((d) => [d, z(d)] as V2);           // in from the wall, up to the ridge
  const up: V2[] = [];
  for (let k = 1; k < side.length; k++) {
    const [d0, z0] = side[k - 1], [d1, z1] = side[k];
    if (z1 <= base + 1e-6) continue;
    if (z0 < base) up.push([d0 + ((base - z0) / (z1 - z0)) * (d1 - d0), base]);
    else if (!up.length) up.push([d0, z0]);
    up.push([d1, z1]);
  }
  const left = up.map(([d, h]) => [a0 + d, h] as V2), right = up.map(([d, h]) => [a1 - d, h] as V2);
  // counter-clockwise: along the base, up the right side to the ridge, down the left
  return [left[0], right[0], ...right.slice(1, -1), [mid, z(half)], ...left.slice(1, -1).reverse()];
}

/** The gable wall of a roof with its ridge off centre or unlike pitches (#887): from the eaves (an attic's flat ceiling)
 *  up each slope to the ridge, standing straight up to the higher eaves on their side. */
function shapeGable(c: Ctx, a0: number, a1: number, mid: number, ridge: number, sh: GableShape): V2[] | null {
  const base = c.full !== null && c.full > c.eave ? c.full : c.eave;
  const wall = clipHalf([[a0, c.eave], [a1, c.eave], [a1, c.eave + sh.e1], [mid, ridge], [a0, c.eave + sh.e0]], (p) => base - p[1]);
  return wall.length ? wall : null;
}

/** Under the higher eaves of a roof with its ridge off centre (#887): the wall carried up from the eaves height to them
 *  along that side, 30 cm thick, in the façade's material. Not over a floor with knee walls: its walls follow its
 *  sloping ceiling up there themselves. */
function shapeBand(c: Ctx, gb: Mesh, gm: Material, P: GableGeom): void {
  const sh = P.shape!, k = sh.e0 > sh.e1 ? 0 : 1, e = k ? sh.e1 : sh.e0;
  if (e < 1e-6 || c.full !== null || c.against.has(k ? P.sA1 : P.sA0)) return;
  const wall = k ? P.a1 : P.a0, inn = k ? -1 : 1, s = k ? sh.s1 : sh.s0;
  const band: V2[] = [[wall, c.eave], [wall + inn * 0.3, c.eave], [wall + inn * 0.3, c.eave + e + 0.3 * s], [wall, c.eave + e]];
  const ends = P.axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
  gb.prism(band, ends[0], ends[1], gm, P.axis);
}

/** A barge board along a gable's edge: the roof's top edge (u across, z) as a board 3 cm thick,
 *  from w outwards by `out`. */
function barge(b: Mesh, c: Ctx, edge: V2[], axis: 'x' | 'y', w: number, out: number): void {
  if (!c.roof.barge) return;
  const hb = 0.2 / Math.cos(c.pitch);
  const prof: V2[] = [...edge.map(([u, z]) => [u, z + 0.02] as V2), ...[...edge].reverse().map(([u, z]) => [u, z - hb] as V2)];
  b.prism(prof, w, w + out * 0.03, c.mats.get(c.roof.barge), axis);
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
  const o = (sd: Side) => (c.against.has(sd) ? 0 : over);
  const mesh = new Mesh();
  if (c.roof.outline) upright(mesh, eavesOf(c.roof.outline, over), eave, eave + 0.25, c.m);
  else mesh.box(x0 - o('w'), y0 - o('s'), x1 + o('e'), y1 + o('n'), eave, eave + 0.25, c.m);
  nodes.push(node(c, c.names.roof, mesh, 'roof'));
  chimney(c, nodes, eave + 0.25 + 0.7);
  return null;
}

/** A flat roof inside its parapet (#881, parapet.ts): the parapet's walls are façade, as a gable's are. */
function walled(c: Ctx, nodes: SceneNode[], house: House): null {
  const s = parapetShape(house, c.roof, c.floor, [c.x0, c.y0, c.x1, c.y1], c.eave)!, made = parapetMeshes(s, c.roof, c.mats, c.m, gableMaterial(c));
  nodes.push(node(c, c.names.roof, made.roof, 'roof'));
  if (!made.walls.empty) nodes.push(node(c, c.names.gable.replace('gable', 'parapet'), made.walls, gableRole(c)));
  chimney(c, nodes, Math.max(s.surface + 0.7, s.top + 0.3));
  return null;
}

/** A solid with this outline in plan, from z0 up to z1. */
function upright(b: Mesh, pts: P2[], z0: number, z1: number, m: Material): void {
  const n = pts.length, at = [...pts.keys()];
  b.poly([...pts.map(([x, y]) => [x, y, z0] as V3), ...pts.map(([x, y]) => [x, y, z1] as V3)],
    [[...at].reverse(), at.map((i) => i + n), ...at.map((i) => [i, (i + 1) % n, ((i + 1) % n) + n, i + n])], m);
}

/** A hip roof over an outline (#546): a slope from every eave, gutters along them, downpipes by the corners. */
function roundHip(c: Ctx, nodes: SceneNode[], o: RoofOutline): Record<string, unknown> {
  const { over, slope, eave } = c, lo = eave - over * slope;
  const edge = eavesOf(o, over), n = edge.length, faces = hipFaces(edge, o.against, lo, slope);
  const b = new Mesh();
  const verts: V3[] = [], sides: number[][] = [];
  const onRim = (p: V2, q: V2) => edge.some((a, i) => {
    const e = edge[(i + 1) % n], l = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1;
    return [p, q].every((v) => Math.abs((e[0] - a[0]) * (v[1] - a[1]) - (e[1] - a[1]) * (v[0] - a[0])) / l < 1e-6);
  });
  for (const f of faces) {
    const at = verts.length, k = f.poly.length, idx = [...f.poly.keys()];
    verts.push(...f.poly.map(([x, y]) => [x, y, zAt(f.plane, x, y)] as V3), ...f.poly.map(([x, y]) => [x, y, zAt(f.plane, x, y) + T] as V3));
    sides.push(idx.map((i) => at + i).reverse(), idx.map((i) => at + k + i));
    for (const i of idx) if (onRim(f.poly[i], f.poly[(i + 1) % k])) sides.push([at + i, at + ((i + 1) % k), at + k + ((i + 1) % k), at + k + i]);
  }
  b.poly(verts, sides, c.m);
  const strip = (from: number, to: number, z0: number, z1: number, m: Material) => {
    const [p, q] = [from, to].map((d) => growOutline(edge, (i) => (i === o.against ? 0 : d)));
    edge.forEach((_, i) => { if (i !== o.against) upright(b, [p[i], q[i], q[(i + 1) % n], p[(i + 1) % n]], z0, z1, m); });
  };
  if (c.roof.fascia) strip(-0.025, PROUD, lo - 0.16, lo + T + PROUD, c.mats.get(c.roof.fascia));
  const metal = gutterMat(c);
  if (metal) {
    strip(c.roof.fascia ? PROUD : 0, 0.14, lo - 0.13, lo - 0.02, metal);   // outside the boards
    const by = growOutline(o.points, (i) => (i === o.against ? 0 : 0.09)), pipes: P2[] = [];
    for (const [x, y] of [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]]) {
      const p = by.reduce((m, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(m[0] - x, m[1] - y) ? q : m));
      if (pipes.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 1)) pipes.push(p);
    }
    for (const [px, py] of pipes) { const foot = pipeFoot(c, px, py, lo - 0.1); if (foot !== null) b.cyl(px, py, 0.04, foot, lo - 0.1, metal, 12); }
  }
  if (c.roof.ridge_cap) for (const [p, q] of hipLines(faces)) ridgeCap(b, c, [p[0], p[1], p[2] + T], [q[0], q[1], q[2] + T]);
  nodes.push(node(c, c.names.roof, b, 'roof'));
  const top = Math.max(...verts.map((v) => v[2])) - T;
  chimney(c, nodes, top + 0.7);
  const axis = c.roof.ridge ?? (c.x1 - c.x0 >= c.y1 - c.y0 ? 'x' : 'y'), mid = axis === 'x' ? (c.y0 + c.y1) / 2 : (c.x0 + c.x1) / 2;
  return { axis, ridge: r3(mid), half: r3((top - lo) / (slope || 1)), eave: r3(c.floor.z + lo), slope: r3(slope), type: 'hip' };
}

/** Whether a point lies in a room of the floor, `edge` in from a rect's sides. */
function inRooms(fb: FloorBuild, x: number, y: number, edge = 0): boolean {
  return (fb.bim?.rooms ?? []).some((r) => (r.points?.length ? inside(r.points as V2[], [x, y]) : r.rects.some(([a, b, d, e]) => x > a + edge && x < d - edge && y > b + edge && y < e - edge)));
}

/** Where a downpipe at (x, y) ends (relative to the roof's floor, #918): on the ground, or just above a lower roof
 *  of the house under that spot (it drains onto it); null (no pipe) when the spot lies inside a room of its floor, or
 *  the lower roof comes up to the pipe's `head`. */
function pipeFoot(c: Ctx, x: number, y: number, head: number): number | null {
  if (c.fb && inRooms(c.fb, x, y, 0.02)) return null;
  let foot = c.g + 0.15;
  for (const o of c.all.values()) {
    if (o === c || o.floor.z + o.eave >= c.floor.z + c.eave - 1e-6) continue;       // only a roof lower than this eave
    const { faces, top: thick } = facesOf(o);
    for (const f of faces) {
      if (!inside(f.poly, [x, y])) continue;
      const top = o.floor.z + topAt(f, x, y, thick) - c.floor.z + 0.06;
      if (top > foot) foot = top;
    }
  }
  return foot < head - 0.05 ? foot : null;
}

/** gutters along an eave edge (at `edge` across, outwards `out`), its fascia, and downpipes at both
 *  ends (at `pipes` along it; default a quarter metre in from the walls' corners). A fascia of its
 *  own material (`fascia:`) takes the place of the gutters' metal strip. */
function eaveEdge(b: Mesh, c: Ctx, axis: 'x' | 'y', edge: number, out: number, wallV: number, w0: number, w1: number, lo: number, fasciaTop: number,
                  pipes: number[] = [w0 + c.over + 0.25, w1 - c.over - 0.25]): void {
  const metal = gutterMat(c);
  const fm = c.roof.fascia ? c.mats.get(c.roof.fascia) : null;
  const board = fm ?? metal;
  if (board) {
    const [f0, f1] = [edge + out * PROUD, edge - out * 0.025].sort((p, q) => p - q), v0 = w0 - PROUD, v1 = w1 + PROUD;
    if (axis === 'x') b.box(v0, f0, v1, f1, lo - 0.16, fasciaTop + PROUD, board);
    else b.box(f0, v0, f1, v1, lo - 0.16, fasciaTop + PROUD, board);
  }
  if (!metal) return;
  const [e0, e1] = [edge, edge + out * 0.14].sort((p, q) => p - q);
  if (axis === 'x') b.box(w0, e0, w1, e1, lo - 0.13, lo - 0.02, metal);
  else b.box(e0, w0, e1, w1, lo - 0.13, lo - 0.02, metal);
  for (const wpos of pipes) {
    const [px, py] = axis === 'x' ? [wpos, wallV] : [wallV, wpos];
    const foot = pipeFoot(c, px, py, lo - 0.25);
    if (foot === null) continue;
    b.cyl(px, py, 0.04, foot, lo - 0.25, metal, 12);
    const [p0, p1] = [wallV, edge + out * 0.07].sort((p, q) => p - q);
    if (axis === 'x') b.box(px - 0.04, p0, px + 0.04, p1, lo - 0.29, lo - 0.2, metal);
    else b.box(p0, py - 0.04, p1, py + 0.04, lo - 0.29, lo - 0.2, metal);
  }
}

/** The top of a roof's covering at a point (relative to its floor), or null where it has none. */
function roofTopAt(o: Ctx, x: number, y: number): number | null {
  const { faces, top } = facesOf(o);
  let z = -Infinity;
  for (const f of faces) if (inside(f.poly, [x, y])) z = Math.max(z, f.top ? zAt(f.top, x, y) : zAt(f.plane, x, y) + top);
  return z === -Infinity ? null : z;
}

/** How far the gutter and fascia hang below an eave, with a little to spare. */
const HANG = 0.3;
/** The lower roofs of the house that stand against the walls of this roof's eaves (#921: an extension built under
 *  an eave): each with the side it meets, and the stretch along the wall. Only those whose top at the wall is about at
 *  this eave, not far below it: over them the eave's overhang, gutter and fascia are left out. */
function lowerAgainst(c: Ctx): { side: Side; g0: number; g1: number; cut: Rect }[] {
  const out: { side: Side; g0: number; g1: number; cut: Rect }[] = [];
  const eaveZ = c.floor.z + c.eave, R = Math.max(c.over, c.verge) + 1;
  for (const o of c.all.values()) {
    if (o === c || o.roof.joins === c.roof.name || o.roof.continues === c.roof.name || o.floor.z > c.floor.z + 1e-6 || o.roof.type === 'flat') continue;
    const or: Rect = [o.x0, o.y0, o.x1, o.y1];
    const sides: [Side, number, boolean, number, number, number, number][] = [   // side, wall, touches, o's range along, c's range along
      ['s', c.y0, standsAgainst(or, 's', c.y0), o.x0, o.x1, c.x0, c.x1],
      ['n', c.y1, standsAgainst(or, 'n', c.y1), o.x0, o.x1, c.x0, c.x1],
      ['w', c.x0, standsAgainst(or, 'w', c.x0), o.y0, o.y1, c.y0, c.y1],
      ['e', c.x1, standsAgainst(or, 'e', c.x1), o.y0, o.y1, c.y0, c.y1],
    ];
    for (const [side, wall, touches, a0, a1, b0, b1] of sides) {
      const ex = Math.max(c.over, c.verge), g0 = a0, g1 = a1;     // the whole stretch it lies under, past the roof's ends too
      if (!touches || Math.min(a1, b1 + ex) - Math.max(a0, b0 - ex) < 0.05) continue;
      const m = (Math.max(a0, b0) + Math.min(a1, b1)) / 2, inn = side === 's' || side === 'w' ? -0.05 : 0.05;
      const at: V2 = side === 's' || side === 'n' ? [m, wall + inn] : [wall + inn, m];
      const z = roofTopAt(o, at[0], at[1]) ?? o.eave;
      // it stands clear above the eave, or clear below what hangs down from it: nothing of the eave is in its way
      if (o.floor.z + z > eaveZ + 0.3 || o.floor.z + z < eaveZ - ex * Math.max(c.slope, c.roof.lower_pitch ? Math.tan((c.roof.lower_pitch * Math.PI) / 180) : 0) - HANG) continue;
      const cut: Rect = side === 's' ? [g0, wall - R, g1, wall] : side === 'n' ? [g0, wall, g1, wall + R] : side === 'w' ? [wall - R, g0, wall, g1] : [wall, g0, wall + R, g1];
      out.push({ side, g0, g1, cut });
    }
  }
  return out;
}

/** How far a lower roof's edge may lie off a wall's line and still stand against it. */
const TOUCH = 0.1;
/** Whether a roof over rectangle `r` stands against the line `wall` of a building's side `side` from outside: its edge
 *  on that line (give or take TOUCH; or up to `deep` further in, inside the wall), the rest of it out past it. */
function standsAgainst(r: Rect, side: Side, wall: number, deep = 0): boolean {
  const K = TOUCH, d = side === 's' ? r[3] - wall : side === 'n' ? wall - r[1] : side === 'w' ? r[2] - wall : wall - r[0];
  const past = side === 's' ? r[1] < wall - K : side === 'n' ? r[3] > wall + K : side === 'w' ? r[0] < wall - K : r[2] > wall + K;
  return d > -K && d < K + deep && past;
}

/** A stretch of a floor's outer wall (#921) that a lower roof of the house stands against from outside, in the floor's
 *  own coordinates: the wall's outside face on `side` at `at` (x for e/w, y for n/s), from `a` to `b` along it. Below
 *  `top` (over the floor's level, the roof's covering there with a little to spare) the wall has no façade or trim
 *  outside there: under the roof it would hang into what is built under it (floor.ts FloorOptions.underRoof). */
export interface RoofFoot { side: Side; at: number; a: number; b: number; top: number }

/** How far over the lower roof's covering the façade above it starts. */
const FOOT_SPARE = 0.02;
/** The longest piece of a stretch with one height: along a roof that slopes along the wall the cut steps with it. */
const FOOT_STEP = 0.25;

/** Where lower roofs stand against the outer walls of `floor` from outside (#921: an extension built against a wall of
 *  the floor above), as lowerAgainst() finds them for the eaves: a roof (not a parapet's, not one with an outline) of
 *  this floor or one below, in the same coordinates, whose edge lies on the wall (its outer face, or inside it) and whose covering there
 *  reaches over the floor's level, only up to its cut (a roof that stands higher against it, as a porch's, has the
 *  façade under it on show). Straight walls only. Only what the roofs and the walls give: a declared input of the
 *  floor's build (floorOptions), so a roof that changes builds the floors it touches again. */
export function roofsAgainst(house: House, floor: Floor): RoofFoot[] {
  const roofs = house.site.roofs ?? [];
  if (!roofs.length) return [];
  // the outer walls' faces, a line of several pieces as one
  const lines = new Map<string, { side: Side; at: number; lo: number; hi: number; deep: number }>();
  for (const w of floor.walls) {
    if (!w.outer || w.angle != null || w.arc) continue;
    const side = outerSide(floor, w), [x0, y0, x1, y1] = w.rect, along = side === 's' || side === 'n';
    const at = { s: y0, n: y1, w: x0, e: x1 }[side], [lo, hi] = along ? [x0, x1] : [y0, y1], key = `${side}|${at.toFixed(4)}`;
    const deep = along ? y1 - y0 : x1 - x0, l = lines.get(key);
    if (l) { l.lo = Math.min(l.lo, lo); l.hi = Math.max(l.hi, hi); l.deep = Math.max(l.deep, deep); } else lines.set(key, { side, at, lo, hi, deep });
  }
  if (!lines.size) return [];
  const out: RoofFoot[] = [], place = frameKey(floor);
  for (const roof of roofs) {
    if (roof.outline || roof.parapet) continue;
    const of = roofFloor(roof, house);
    if (!of || frameKey(of) !== place || of.z > floor.z + 1e-6) continue;
    const rect = roof.rect ?? outerBox(of);
    if (!rect) continue;
    let o: Ctx | null = null;
    for (const { side, at, lo, hi, deep } of lines.values()) {
      if (!standsAgainst(rect, side, at, deep)) continue;      // (its edge may be on the wall's middle line)
      const along = side === 's' || side === 'n', [r0, r1] = along ? [rect[0], rect[2]] : [rect[1], rect[3]];
      const a = Math.max(r0, lo - 1), b = Math.min(r1, hi + 1);
      if (b - a < 0.05) continue;
      o ??= faceCtx(house, roof, of, rect);
      // its covering just inside its edge on the wall
      const v = { s: rect[3] - 0.01, n: rect[1] + 0.01, w: rect[2] - 0.01, e: rect[0] + 0.01 }[side];
      const topAt = (u: number): number => { const z = roofTopAt(o!, along ? u : v, along ? v : u); return z === null ? -Infinity : of.z + z - floor.z; };
      const n = Math.max(1, Math.ceil((b - a) / FOOT_STEP));
      let last: RoofFoot | null = null;
      for (let k = 0; k < n; k++) {
        const u0 = a + ((b - a) * k) / n, u1 = k === n - 1 ? b : a + ((b - a) * (k + 1)) / n;
        const h = Math.max(topAt(u0 + 1e-3), topAt((u0 + u1) / 2), topAt(u1 - 1e-3));
        // clear below the floor's level: nothing hangs into it; over the cut: a porch's roof, the façade stays
        if (!(h > 0.01 && h < floor.cut)) { last = null; continue; }
        const top = Number((h + FOOT_SPARE).toFixed(4));
        if (last && Math.abs(last.top - top) < 1e-6) last.b = u1;
        else out.push(last = { side, at, a: u0, b: u1, top });
      }
    }
  }
  return out;
}

/** An eave along w0..w1 (at `edge` across the ridge, outwards `out`) in pieces: without the stretches
 *  where a lower roof runs into this one under it (its outline with its overhang) or a lean-to continues it (#858),
 *  each piece with the downpipes that fall in it. */
function eaveRuns(c: Ctx, axis: 'x' | 'y', edge: number, w0: number, w1: number, pipes: number[]): [number, number, number[]][] {
  let runs: [number, number][] = [[w0, w1]];
  for (const o of c.all.values()) {
    if (o.roof.joins !== c.roof.name && o.roof.continues !== c.roof.name) continue;
    const e = Math.max(o.over, o.verge);
    const [u0, u1, g0, g1] = axis === 'x' ? [o.y0 - e, o.y1 + e, o.x0 - e, o.x1 + e] : [o.x0 - e, o.x1 + e, o.y0 - e, o.y1 + e];
    if (edge < u0 || edge > u1) continue;
    runs = runs.flatMap(([a, b]) => [[a, Math.min(b, g0)], [Math.max(a, g1), b]] as [number, number][]).filter(([a, b]) => b - a > 0.05);
  }
  // a lower roof built against the wall under this eave (#921): the eave lies over it
  const sd: Side = axis === 'x' ? (edge < (c.y0 + c.y1) / 2 ? 's' : 'n') : (edge < (c.x0 + c.x1) / 2 ? 'w' : 'e');
  for (const l of lowerAgainst(c)) {
    if (l.side !== sd) continue;
    runs = runs.flatMap(([a, b]) => [[a, Math.min(b, l.g0)], [Math.max(a, l.g1), b]] as [number, number][]).filter(([a, b]) => b - a > 0.05);
  }
  // a dormer whose front stands on the wall line breaks the eaves under it (#897)
  for (const d of c.roof.dormers ?? []) {
    if (d.setback > 0.02) continue;
    const across = axis === 'x' ? [c.y0, c.y1] : [c.x0, c.x1], low = edge < (across[0] + across[1]) / 2;
    if (d.side !== (axis === 'x' ? (low ? 's' : 'n') : (low ? 'w' : 'e'))) continue;
    const [g0, g1] = [d.at - d.width / 2, d.at + d.width / 2];
    runs = runs.flatMap(([a, b]) => [[a, Math.min(b, g0)], [Math.max(a, g1), b]] as [number, number][]).filter(([a, b]) => b - a > 0.05);
  }
  return runs.map(([a, b]) => [a, b, runs.length === 1 && a === w0 && b === w1 ? pipes : pipes.filter((p) => p > a && p < b)]);
}

const holeOf = (c: Ctx, f: DormerFrame): Rect => dormerHole(f, Math.max(c.over, c.verge));

function gable(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  if (c.roof.joins || lowerAgainst(c).length || c.roof.dormers?.length || c.roof.windows?.length || (c.roof.ridge_offset ?? null) !== null || (c.roof.other_pitch ?? null) !== null) return planar(c, nodes);
  const { x0, y0, x1, y1, over, eave, slope, pitch } = c;
  const axis = c.roof.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  const [sA0, sA1, sW0, sW1] = sidesOf(axis);
  const o0 = c.against.has(sA0) ? 0 : over, o1 = c.against.has(sA1) ? 0 : over;
  const g0 = c.against.has(sW0) ? 0 : c.verge, g1 = c.against.has(sW1) ? 0 : c.verge;
  // ridge east-west: slopes to north and south
  const [a0, a1, w0, w1] = axis === 'x' ? [y0, y1, x0 - g0, x1 + g1] : [x0, x1, y0 - g0, y1 + g1];
  const mid = (a0 + a1) / 2, half = (a1 - a0) / 2;
  const ridge = eave + half * slope;
  const lo = eave - over * slope;
  const l0 = eave - o0 * slope, l1 = eave - o1 * slope;
  // the covering 12 cm square to the slope, as on every other roof (#858: a lean-to that continues it meets it flush)
  const dt = T / Math.cos(pitch), rt = ridge + dt;
  const prof: V2[] = [[a0 - o0, l0], [mid, ridge], [a1 + o1, l1], [a1 + o1, l1 + dt], [mid, rt], [a0 - o0, l0 + dt]];
  // the profile runs across the ridge; prism() extrudes along y (u = x) or along x (u = y)
  const b = new Mesh();
  b.prism([prof[0], prof[1], prof[4], prof[5]], w0, w1, c.m, axis);
  b.prism([prof[1], prof[2], prof[3], prof[4]], w0, w1, c.m, axis);
  const pipes = [w0 + g0 + 0.25, w1 - g1 - 0.25];
  for (const [edge, out, l, sd] of [[a0 - o0, -1, l0, sA0], [a1 + o1, 1, l1, sA1]] as [number, number, number, Side][]) {
    if (c.against.has(sd)) continue;
    for (const [p, q, pp] of eaveRuns(c, axis, edge, w0, w1, pipes)) eaveEdge(b, c, axis, edge, out, out < 0 ? a0 - 0.09 : a1 + 0.09, p, q, l, l + dt, pp);
  }
  const edgeTop: V2[] = [[a0 - o0, l0 + dt], [mid, rt], [a1 + o1, l1 + dt]];
  if (!c.against.has(sW0)) barge(b, c, edgeTop, axis, w0, -1);
  if (!c.against.has(sW1)) barge(b, c, edgeTop, axis, w1, 1);
  ridgeCap(b, c, along(axis, w0, mid, rt), along(axis, w1, mid, rt));
  nodes.push(node(c, c.names.roof, b, 'roof'));
  // the gables: triangles from the eaves up to the ridge, in the façade's material
  const gb = new Mesh(), gm = gableMaterial(c);
  const tri = gableTriangle(c, a0, a1, mid, eave + half * slope);
  const ends = axis === 'x' ? [x0, x1] : [y0, y1];
  for (const [e, s, sd] of [[ends[0], 1, sW0], [ends[1], -1, sW1]] as [number, number, Side][]) if (tri && !c.against.has(sd)) gb.prism(tri, e, e + s * 0.3, gm, axis);
  if (!gb.empty) nodes.push(node(c, c.names.gable, gb, gableRole(c)));
  gableChimney(c, nodes, axis, mid, ridge);
  return { axis, ridge: r3(mid), half: r3(half + over), eave: r3(c.floor.z + lo), slope: r3(slope) };
}

/** A point on a line along the ridge's axis: w along it, u across, at z. */
const along = (axis: 'x' | 'y', w: number, u: number, z: number): V3 => (axis === 'x' ? [w, u, z] : [u, w, z]);

function gableChimney(c: Ctx, nodes: SceneNode[], axis: 'x' | 'y', mid: number, ridge: number): void {
  const ch = c.roof.chimney;
  if (!ch) return;
  const [cx, cy] = ch.at.map(Number);
  const [cw, cd] = (ch.size ?? [0.6, 0.6]).map(Number);
  const ac = axis === 'x' ? cy : cx;
  const near = Math.abs(ac - mid) - (axis === 'x' ? cd : cw) / 2;         // its edge nearest the ridge, out from the ridge
  const half = (axis === 'x' ? c.y1 - c.y0 : c.x1 - c.x0) / 2;
  const gam = gambrelOf(c.roof, half), sh = gableShape(c.roof, half);
  // off centre (#887): `mid` is the ridge, each side its own slope
  const surf = gam ? c.eave + gambrelRise(gam, half, half - Math.max(0, near)) : sh ? ridge - near * (ac < mid ? sh.s0 : sh.s1) : ridge - near * c.slope;
  chimney(c, nodes, Math.max(surf, ridge - 0.3) + 0.7);
}

interface HipGeom { axis: 'x' | 'y'; X0: number; Y0: number; X1: number; Y1: number; lo: number; half: number; ridge: number; r0: V2; r1: V2; cx: number; cy: number }

function hipGeom(c: Ctx): HipGeom {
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
  return { axis, X0, Y0, X1, Y1, lo, half, ridge, r0, r1, cx, cy };
}

/** A hip roof: four slopes, the ridge along the long side (a point on a square house), gutters all round. */
function hip(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  if (c.roof.outline) return roundHip(c, nodes, c.roof.outline);
  if (c.roof.joins) return joinedHip(c, nodes);
  const { x0, y0, x1, y1 } = c;
  const { axis, X0, Y0, X1, Y1, lo, half, ridge, r0, r1, cx, cy } = hipGeom(c);
  const E: V2[] = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
  const dt = T / Math.cos(c.pitch);                   // 12 cm square to the slopes (#858)
  const verts: V3[] = [...E.map(([x, y]) => [x, y, lo] as V3), [r0[0], r0[1], ridge], [r1[0], r1[1], ridge],
    ...E.map(([x, y]) => [x, y, lo + dt] as V3), [r0[0], r0[1], ridge + dt], [r1[0], r1[1], ridge + dt]];
  const sides = axis === 'x' ? [[0, 1, 5, 4], [2, 3, 4, 5], [3, 0, 4], [1, 2, 5]] : [[1, 2, 5, 4], [3, 0, 4, 5], [0, 1, 4], [2, 3, 5]];
  if (r1[0] - r0[0] + (r1[1] - r0[1]) < 1e-3) {       // a pyramid: one point at the top
    const px = r0[0] + 1e-3 * (axis === 'x' ? 1 : 0), py = r0[1] + 1e-3 * (axis !== 'x' ? 1 : 0);
    verts[5] = [px, py, ridge];
    verts[11] = [px, py, ridge + dt];
  }
  const b = new Mesh();
  const frames = hipDormers(c, axis);
  const wins = roofWindowFrames(c.roof, [c.x0, c.y0, c.x1, c.y1], axis);
  if (frames.length || wins.length) {
    // dormers: the four slopes as slabs (T above the underside), a hole cut in each dormer's slope
    const { faces: fs } = facesOf(c);
    for (const f of fs) {
      let pieces: V2[][] = [f.poly];
      for (const [d, fr] of frames) if (d.side === hipSide(f.plane)) pieces = pieces.flatMap((q) => minusRect(q, holeOf(c, fr)));
      for (const wf of wins) if (wf.win.side === hipSide(f.plane)) pieces = pieces.flatMap((q) => minusRect(q, wf.hole));
      for (const q of pieces) slab(b, q, f.plane, dt, c.m);
    }
  } else {
    // the roof as a solid: the top surface T above the underside
    const faces = [...sides.map((f) => [...f].reverse()), ...sides.map((f) => f.map((k) => k + 6))];
    for (let i = 0; i < 4; i++) faces.push([i, (i + 1) % 4, ((i + 1) % 4) + 6, i + 6]);
    b.poly(verts, faces, c.m);
  }
  // fascia and gutters all round, broken where a lean-to continues the roof or a lower one runs into it (#858)
  const metal = gutterMat(c), fm = c.roof.fascia ? c.mats.get(c.roof.fascia) : null, zt = lo + dt + PROUD;
  const pipesAt: P2[] = [[x0 - 0.09, y0 - 0.09], [x1 + 0.09, y0 - 0.09], [x1 + 0.09, y1 + 0.09], [x0 - 0.09, y1 + 0.09]];
  const kept = new Set<number>([0, 1, 2, 3]);
  for (const [axis2, edge, out, w0, w1, ends] of [['x', Y0, -1, X0, X1, [0, 1]], ['x', Y1, 1, X0, X1, [3, 2]], ['y', X0, -1, Y0, Y1, [0, 3]], ['y', X1, 1, Y0, Y1, [1, 2]]] as ['x' | 'y', number, number, number, number, number[]][]) {
    const runs = eaveRuns(c, axis2, edge, w0 - 0.14, w1 + 0.14, []);
    const box = (a: number, b2: number, u0: number, u1: number, z0: number, z1: number, m: Material) => {
      const [p, q] = [u0, u1].sort((m1, m2) => m1 - m2);
      if (axis2 === 'x') b.box(a, p, b2, q, z0, z1, m); else b.box(p, a, q, b2, z0, z1, m);
    };
    for (const [p, q] of runs) {
      if (fm) box(Math.max(p, w0 - PROUD), Math.min(q, w1 + PROUD), edge + out * PROUD, edge - out * 0.025, lo - 0.16, zt, fm);
      // (the gutters along x run on round the corners; those along y fit between them)
      if (metal) box(axis2 === 'x' ? p : Math.max(p, w0), axis2 === 'x' ? q : Math.min(q, w1), edge, edge + out * 0.14, lo - 0.13, lo - 0.02, metal);
    }
    // a corner's downpipe goes where a gutter still runs to it
    ends.forEach((k, j) => { const w = j ? w1 : w0; if (!runs.some(([p, q]) => w >= p - 1e-6 && w <= q + 1e-6)) kept.delete(k); });
  }
  if (metal) for (const k of kept) { const foot = pipeFoot(c, pipesAt[k][0], pipesAt[k][1], lo - 0.1); if (foot !== null) b.cyl(pipesAt[k][0], pipesAt[k][1], 0.04, foot, lo - 0.1, metal, 12); }
  if (c.roof.ridge_cap) {                             // along the ridge and down the four hips
    const top = (p: V2): V3 => [p[0], p[1], ridge + dt];
    ridgeCap(b, c, top(r0), top(r1));
    const near = (e: V2) => (Math.hypot(e[0] - r0[0], e[1] - r0[1]) < Math.hypot(e[0] - r1[0], e[1] - r1[1]) ? r0 : r1);
    for (const e of E) ridgeCap(b, c, [e[0], e[1], lo + dt], top(near(e)));
  }
  nodes.push(node(c, c.names.roof, b, 'roof'));
  frames.forEach(([d, f], k) => dormer(c, nodes, d, f, k));
  roofWindows(c, nodes, wins, facesOf(c).faces.map((f) => ({ ...f, side: hipSide(f.plane) })), dt);
  chimney(c, nodes, ridge + 0.7);
  const mid = axis === 'x' ? cy : cx;
  return { axis, ridge: r3(mid), half: r3(half), eave: r3(c.floor.z + lo), slope: r3(c.slope), type: 'hip' };
}

/** A hip roof that runs into a higher roof (#889): its end under that roof runs on to where the two meet and is cut
 *  along the valleys, as a gable wing's is; its other end is hipped. Gutters round the free sides, stopping at the
 *  walls of the roof it runs into. */
function joinedHip(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  const { axis, X0, Y0, X1, Y1, lo } = hipGeom(c);
  const { slope } = c;
  const dt = T / Math.cos(c.pitch);
  const [a0, a1, W0, W1] = axis === 'x' ? [Y0, Y1, X0, X1] : [X0, X1, Y0, Y1];    // across (u) and along (w), overhang and all
  const mid = (a0 + a1) / 2, hw = (a1 - a0) / 2, ridge = lo + hw * slope;
  const j = joinEnds(c, axis, mid, ridge + dt);
  const ext = j.ext, w0 = ext[0] ?? W0, w1 = ext[1] ?? W1;
  let rA = ext[0] !== null ? w0 : W0 + hw, rB = ext[1] !== null ? w1 : W1 - hw;
  if (rA > rB) { if (ext[0] !== null) rB = rA; else rA = rB; }
  const pt = (w: number, u: number): V2 => (axis === 'x' ? [w, u] : [u, w]);
  const other = axis === 'x' ? 'y' : 'x';
  const [sA0, sA1, sW0, sW1] = sidesOf(axis);
  const faces: (Face & { side: Side })[] = [
    { poly: [pt(w0, a0), pt(w1, a0), pt(rB, mid), pt(rA, mid)], plane: planeAcross(axis, a0, lo, slope, 1), side: sA0 },
    { poly: [pt(rA, mid), pt(rB, mid), pt(w1, a1), pt(w0, a1)], plane: planeAcross(axis, a1, lo, slope, -1), side: sA1 },
    ...(ext[0] === null ? [{ poly: [pt(W0, a0), pt(rA, mid), pt(W0, a1)], plane: planeAcross(other, W0, lo, slope, 1), side: sW0 }] : []),
    ...(ext[1] === null ? [{ poly: [pt(W1, a0), pt(W1, a1), pt(rB, mid)], plane: planeAcross(other, W1, lo, slope, -1), side: sW1 }] : []),
  ].map((f) => ({ ...f, poly: f.poly.filter((p, k, ps) => Math.hypot(p[0] - ps[(k + 1) % ps.length][0], p[1] - ps[(k + 1) % ps.length][1]) > 1e-6) }));
  c.made = faces;   // solar panels lie on these (solar.ts)
  const frames = hipDormers(c, axis);
  const wins = roofWindowFrames(c.roof, [c.x0, c.y0, c.x1, c.y1], axis);
  const b = new Mesh();
  for (const f of faces) {
    let pieces = notUnder(f.poly, f.plane, dt, j.under, j.foot);
    for (const [d, fr] of frames) if (d.side === f.side) pieces = pieces.flatMap((q) => minusRect(q, holeOf(c, fr)));
    for (const wf of wins) if (wf.win.side === f.side) pieces = pieces.flatMap((q) => minusRect(q, wf.hole));
    for (const q of pieces) slab(b, q, f.plane, dt, c.m);
  }
  // the gutters and fascia: along both eaves to the other roof's walls, round the hipped end
  const [fw0, fw1] = axis === 'x' ? [j.walls[0], j.walls[2]] : [j.walls[1], j.walls[3]];
  const gw0 = ext[0] !== null ? Math.max(w0, fw1) : W0, gw1 = ext[1] !== null ? Math.min(w1, fw0) : W1;
  const metal = gutterMat(c), fm = c.roof.fascia ? c.mats.get(c.roof.fascia) : null, zt = lo + dt + PROUD;
  const [e0, e1] = axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1], [v0, v1] = axis === 'x' ? [c.y0, c.y1] : [c.x0, c.x1];
  const pipes: V2[] = [];
  // ax: the edge runs along the ridge (w) or across it (u); at: where it is across that; p..q: its run
  const box = (ax: boolean, p: number, q: number, at0: number, at1: number, z0: number, z1: number, m: Material) => {
    const [s0, s1] = [at0, at1].sort((m1, m2) => m1 - m2);
    const [x0, y0, x1, y1] = ax ? [...pt(p, s0), ...pt(q, s1)] : [...pt(s0, p), ...pt(s1, q)];
    b.box(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1), z0, z1, m);
  };
  if (gw1 > gw0) for (const [edge, out, wallV] of [[a0, -1, v0 - 0.09], [a1, 1, v1 + 0.09]] as [number, number, number][]) {
    const lim0 = ext[0] !== null ? gw0 : W0 - PROUD, lim1 = ext[1] !== null ? gw1 : W1 + PROUD;
    const runs = eaveRuns(c, axis, edge, ext[0] !== null ? gw0 : W0 - 0.14, ext[1] !== null ? gw1 : W1 + 0.14, []);
    for (const [p, q] of runs) {
      if (fm) box(true, Math.max(p, lim0), Math.min(q, lim1), edge + out * PROUD, edge - out * 0.025, lo - 0.16, zt, fm);
      if (metal) box(true, p, q, edge, edge + out * 0.14, lo - 0.13, lo - 0.02, metal);
    }
    // a downpipe by each corner of the hipped end, and a quarter metre short of the other roof's wall
    for (const [k, w] of [[0, ext[0] !== null ? gw0 + 0.25 : e0 - 0.09], [1, ext[1] !== null ? gw1 - 0.25 : e1 + 0.09]] as [number, number][]) {
      if (runs.some(([p, q]) => w >= p - 1e-6 && w <= q + 1e-6)) pipes.push(pt(w, wallV));
    }
  }
  for (const [k, W, out] of [[0, W0, -1], [1, W1, 1]] as [number, number, number][]) {
    if (ext[k] !== null) continue;
    for (const [p, q] of eaveRuns(c, other, W, a0 - 0.14, a1 + 0.14, [])) {
      if (fm) box(false, Math.max(p, a0 - PROUD), Math.min(q, a1 + PROUD), W + out * PROUD, W - out * 0.025, lo - 0.16, zt, fm);
      if (metal) box(false, Math.max(p, a0), Math.min(q, a1), W, W + out * 0.14, lo - 0.13, lo - 0.02, metal);
    }
  }
  if (metal) for (const [x, y] of pipes) { const foot = pipeFoot(c, x, y, lo - 0.1); if (foot !== null) b.cyl(x, y, 0.04, foot, lo - 0.1, metal, 12); }
  if (c.roof.ridge_cap) {                             // along the ridge and down the hips of the hipped end
    const top = (w: number, u: number): V3 => [...pt(w, u), ridge + dt] as V3, foot = (w: number, u: number): V3 => [...pt(w, u), lo + dt] as V3;
    ridgeCap(b, c, top(rA, mid), top(rB, mid));
    if (ext[0] === null) { ridgeCap(b, c, foot(W0, a0), top(rA, mid)); ridgeCap(b, c, foot(W0, a1), top(rA, mid)); }
    if (ext[1] === null) { ridgeCap(b, c, foot(W1, a0), top(rB, mid)); ridgeCap(b, c, foot(W1, a1), top(rB, mid)); }
  }
  nodes.push(node(c, c.names.roof, b, 'roof'));
  frames.forEach(([d, f], k) => dormer(c, nodes, d, f, k));
  roofWindows(c, nodes, wins, faces, dt);
  chimney(c, nodes, ridge + 0.7);
  return { axis, ridge: r3(mid), half: r3(hw), eave: r3(c.floor.z + lo), slope: r3(slope), type: 'hip' };
}

/** Which way a hip face slopes down to, from its plane (the side it faces). */
function hipSide(p: Plane): Side {
  return Math.abs(p.b) > Math.abs(p.a) ? (p.b > 0 ? 's' : 'n') : (p.a > 0 ? 'w' : 'e');
}

/** The frames of a hip roof's dormers. They sit on the long slopes (the trapezoids): a dormer must
 *  lie wholly inside its slope, clear of the hips, which run in from the wall corners at 45°. */
function hipDormers(c: Ctx, axis: 'x' | 'y'): [Dormer, DormerFrame][] {
  const list = c.roof.dormers ?? [];
  if (!list.length) return [];
  const rect: Rect = [c.x0, c.y0, c.x1, c.y1];
  const [w0, w1] = axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
  return list.map((d) => {
    if ((axis === 'x') !== (d.side === 'n' || d.side === 's')) {
      throw new Error(`${d.src}: a hip roof's dormers go on its long slopes (${axis === 'x' ? 'n or s' : 'e or w'}, the ridge runs along ${axis}), not ${d.side}`);
    }
    const f = dormerFrame(d, c.roof, rect, c.eave, axis, c.full, T, c.floor);
    const o = d.overhang, ue = [f.uL - o, f.uR + o];
    // the hip's line is as far down-slope as it is along, counted from the wall corner
    const need = Math.max(f.ve, f.holeEnd, f.end(ue[0]), f.end(ue[1]));
    const room = Math.min(f.uL - o - w0, w1 - (f.uR + o));
    if (need > room + 1e-6) {
      throw new Error(`${d.src}: the dormer reaches ${lenText(need, 2)} up the slope but only ${lenText(Math.max(0, room), 2)} from the hip: move it towards the middle of the slope, or make it narrower or lower`);
    }
    return [d, f] as [Dormer, DormerFrame];
  });
}

interface ShedGeom { axis: 'x' | 'y'; up: 1 | -1; a0: number; a1: number; w0: number; w1: number; ul: number; uh: number; lo: number; hi: number; hiWall: number;
                     oL: number; oH: number; g0: number; g1: number; sLow: Side; sHigh: Side; sW0: Side; sW1: Side }

function shedGeom(c: Ctx, ext: [number | null, number | null] = [null, null]): ShedGeom {
  const { x0, y0, x1, y1, over, eave, slope } = c;
  const low = c.roof.low ?? 's';
  const axis: 'x' | 'y' = low === 's' || low === 'n' ? 'x' : 'y';   // the eaves run along x for a low south or north side
  const up: 1 | -1 = low === 's' || low === 'w' ? 1 : -1;            // +1: rising towards a1
  const sHigh = ({ s: 'n', n: 's', w: 'e', e: 'w' } as Record<Side, Side>)[low];
  const [sW0, sW1]: Side[] = axis === 'x' ? ['w', 'e'] : ['s', 'n'];
  // a lean-to that continues a roof which keeps its overhang there stops at that roof's edge: the two meet edge to edge
  // in one plane rather than lying one in the other (#877)
  const main = c.roof.continues ? c.all?.get(c.roof.continues) : undefined;
  const under = main && !main.against.has(low) ? main.over : 0;
  const oL = c.against.has(low) ? 0 : over, oH = c.against.has(sHigh) ? -under : over;
  const g0 = c.against.has(sW0) || ext[0] !== null ? 0 : c.verge, g1 = c.against.has(sW1) || ext[1] !== null ? 0 : c.verge;
  const [a0, a1] = axis === 'x' ? [y0, y1] : [x0, x1];
  const [e0, e1] = axis === 'x' ? [x0, x1] : [y0, y1];
  const w0 = ext[0] ?? e0 - g0, w1 = ext[1] ?? e1 + g1;
  const span = a1 - a0;
  const lo = eave - oL * slope, hiWall = eave + span * slope, hi = hiWall + oH * slope;
  const [ul, uh] = up > 0 ? [a0 - oL, a1 + oH] : [a1 + oL, a0 - oH];
  return { axis, up, a0, a1, w0, w1, ul, uh, lo, hi, hiWall, oL, oH, g0, g1, sLow: low, sHigh, sW0, sW1 };
}

/** A shed roof: one slope, its low side `low`, rising to the opposite side; a gutter on the low side,
 *  fascia on both, and the walls under the slope (the two sides and the high side) closed in the
 *  façade's material. */
function shed(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  if (c.roof.joins || c.roof.dormers?.length || c.roof.windows?.length) return planar(c, nodes);
  const { over, pitch } = c;
  const G = shedGeom(c);
  const { axis, up, a0, a1, w0, w1, ul, uh, lo, hi } = G;
  const dt = T / Math.cos(pitch);
  const b = new Mesh();
  b.prism([[ul, lo], [uh, hi], [uh, hi + dt], [ul, lo + dt]], w0, w1, c.m, axis);
  shedEdges(c, b, G, dt, w0, w1, [w0 + G.g0 + 0.25, w1 - G.g1 - 0.25]);
  nodes.push(node(c, c.names.roof, b, 'roof'));
  shedWalls(c, nodes, G, [true, true]);
  // for the viewer: the card's formula eave + max(0, half - |u - ridge|) * slope, with the "ridge" on the high edge
  return { axis, ridge: r3(uh), half: r3(a1 - a0 + 2 * over), eave: r3(c.floor.z + lo), slope: r3(c.slope), type: 'shed' };
}

/** A shed roof's edges: the low side's gutter, fascia and downpipes, the high side's fascia, barge boards, */
function shedEdges(c: Ctx, b: Mesh, G: ShedGeom, dt: number, gw0: number, gw1: number, pipes: number[], ends: [boolean, boolean] = [true, true]): void {
  const { axis, up, a0, a1, w0, w1, ul, uh, lo, hi } = G;
  // the low side: gutter, fascia, downpipes
  if (!c.against.has(G.sLow)) eaveEdge(b, c, axis, ul, up > 0 ? -1 : 1, up > 0 ? a0 - 0.09 : a1 + 0.09, gw0, gw1, lo, lo + dt, pipes);
  // the high side: a fascia board
  const metal = gutterMat(c);
  const fm = c.roof.fascia ? c.mats.get(c.roof.fascia) : metal;
  if (fm && !c.against.has(G.sHigh)) {
    const [f0, f1] = [uh + up * PROUD, uh - up * 0.025].sort((p, q) => p - q), v0 = w0 - PROUD, v1 = w1 + PROUD;
    if (axis === 'x') b.box(v0, f0, v1, f1, hi - 0.16, hi + dt + PROUD, fm);
    else b.box(f0, v0, f1, v1, hi - 0.16, hi + dt + PROUD, fm);
  }
  const edge: V2[] = [[ul, lo + dt], [uh, hi + dt]];
  if (ends[0] && !c.against.has(G.sW0)) barge(b, c, edge, axis, w0, -1);
  if (ends[1] && !c.against.has(G.sW1)) barge(b, c, edge, axis, w1, 1);
}

/** The walls under a shed roof's slope: a triangle on each side, a band along the high side; and its chimney. */
function shedWalls(c: Ctx, nodes: SceneNode[], G: ShedGeom, ends: [boolean, boolean]): void {
  const { eave, slope } = c;
  const { axis, up, a0, a1, hiWall } = G;
  const at = (u: number) => eave + (up > 0 ? u - a0 : a1 - u) * slope;
  const gb = new Mesh(), gm = gableMaterial(c);
  const tri: V2[] = up > 0 ? [[a0, eave], [a1, eave], [a1, hiWall]] : [[a0, eave], [a1, eave], [a0, hiWall]];
  const ends0 = axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
  for (const [e, s, sd, k] of [[ends0[0], 1, G.sW0, 0], [ends0[1], -1, G.sW1, 1]] as [number, number, Side, number][]) {
    if (ends[k] && !c.against.has(sd)) gb.prism(tri, e, e + s * 0.3, gm, axis);
  }
  if (!c.against.has(G.sHigh)) {
    const hw = up > 0 ? a1 : a0;
    const band: V2[] = [[hw, eave], [hw - up * 0.3, eave], [hw - up * 0.3, at(hw - up * 0.3)], [hw, hiWall]];
    gb.prism(band, ends0[0], ends0[1], gm, axis);
  }
  if (!gb.empty) nodes.push(node(c, c.names.gable, gb, gableRole(c)));
  const ch = c.roof.chimney;
  if (ch) {
    const [cx, cy] = ch.at.map(Number);
    const [cw, cd] = (ch.size ?? [0.6, 0.6]).map(Number);
    const ac = axis === 'x' ? cy : cx, ext = (axis === 'x' ? cd : cw) / 2;
    chimney(c, nodes, at(ac + up * ext) + 0.7);
  }
}

// ------------------------------------------------------------------ planar roofs (joins, dormers)

/** A roof's faces (their outlines in plan and the planes of their undersides), how thick it is
 *  measured vertically, and its outline with the overhang: what a lower roof is cut against. */
function facesOf(c: Ctx): { faces: Face[]; top: number; foot: Rect } {
  const { x0, y0, x1, y1, eave, slope, pitch } = c;
  const t = c.roof.type;
  if (c.roof.outline) {
    const edge = eavesOf(c.roof.outline, c.over);
    const foot: Rect = [Math.min(...edge.map((p) => p[0])), Math.min(...edge.map((p) => p[1])), Math.max(...edge.map((p) => p[0])), Math.max(...edge.map((p) => p[1]))];
    if (t === 'hip') return { faces: hipFaces(edge, c.roof.outline.against, eave - c.over * slope, slope), top: T, foot };
    const flat: V3[] = edge.map(([x, y]) => [x, y, 0]);
    return { faces: triangulate(flat, [0, 0, 1]).map((f) => ({ poly: f.map((i) => edge[i]), plane: { a: 0, b: 0, c: eave } })), top: 0.25, foot };
  }
  if (t === 'flat') {
    const o = (sd: Side) => (c.against.has(sd) ? 0 : c.over);
    const foot: Rect = [x0 - o('w'), y0 - o('s'), x1 + o('e'), y1 + o('n')];
    return { faces: [{ poly: rectPoly(foot), plane: { a: 0, b: 0, c: eave } }], top: 0.25, foot };
  }
  if (t === 'hip') {
    const H = hipGeom(c);
    const { X0, Y0, X1, Y1, lo, r0, r1 } = H;
    const s = slope;
    const S: Face = { poly: H.axis === 'x' ? [[X0, Y0], [X1, Y0], r1, r0] : [[X0, Y0], [X1, Y0], r0], plane: { a: 0, b: s, c: lo - Y0 * s } };
    const N: Face = { poly: H.axis === 'x' ? [r0, r1, [X1, Y1], [X0, Y1]] : [r1, [X1, Y1], [X0, Y1]], plane: { a: 0, b: -s, c: lo + Y1 * s } };
    const W: Face = { poly: H.axis === 'x' ? [[X0, Y0], r0, [X0, Y1]] : [[X0, Y0], r0, r1, [X0, Y1]], plane: { a: s, b: 0, c: lo - X0 * s } };
    const E: Face = { poly: H.axis === 'x' ? [[X1, Y0], [X1, Y1], r1] : [[X1, Y0], [X1, Y1], r1, r0], plane: { a: -s, b: 0, c: lo + X1 * s } };
    return { faces: [S, N, W, E].filter((f) => f.poly.length >= 3), top: T / Math.cos(pitch), foot: [X0, Y0, X1, Y1] };
  }
  const dt = T / Math.cos(pitch);
  if (t === 'shed') {
    const G = shedGeom(c);
    return { faces: [shedFace(c, G)], top: dt, foot: footOf(G.axis, Math.min(G.ul, G.uh), Math.max(G.ul, G.uh), G.w0, G.w1) };
  }
  const P = gableGeom(c, [null, null]);
  return { faces: P.faces, top: P.gam ? gambrelTops(P.gam).dL : dt, foot: footOf(P.axis, P.a0 - P.o0, P.a1 + P.o1, P.w0, P.w1) };
}

/** Every roof's slopes as flat polygons in the coordinates of its floor (Face.frame: a turned building's own), with their undersides as planes (z absolute).
 *  For shadow tests (core/sun-study.ts): no mesh, no dormers, window holes or gable triangles. */
export function roofFaces(house: House): Face[] {
  const out: Face[] = [];
  const top = house.floors.length ? topFloor(house) : null;
  for (const roof of house.site.roofs ?? []) {
    const floor = roofFloor(roof, house);
    const rect = floor && (roof.rect ?? outerBox(floor));
    if (!floor || !rect) continue;
    const of = facesOf(faceCtx(house, roof, floor, rect));
    for (const f of of.faces) {
      out.push({ poly: f.poly, plane: lift(f.plane, floor.z), ...(f.top ? { top: lift(f.top, floor.z) } : {}), ...(roof.parapet ? { parapet: true as const } : {}), ...(floor.frame ? { frame: floor.frame } : {}) });
    }
  }
  return out;
}

/** How high each of `roofs` reaches: the top of its covering (z absolute) at its highest, and where that meets the
 *  outer face of the wall under its eaves; `area` of the rectangle it covers. null for a roof with no outline.
 *  Chimneys and dormers are not counted; a parapet is, on both. */
export function roofHeights(house: House, roofs: Roof[]): ({ ridge: number; eaves: number; area: number; floor: string } | null)[] {
  return roofs.map((roof) => {
    const floor = roofFloor(roof, house);
    const rect = floor && (roof.rect ?? outerBox(floor));
    if (!floor || !rect) return null;
    const c = faceCtx(house, roof, floor, rect);
    const { faces, top } = facesOf(c);
    const ridge = Math.max(...faces.flatMap((f) => f.poly.map(([x, y]) => (f.top ? zAt(f.top, x, y) : zAt(f.plane, x, y) + top))));
    const up = roof.parapet?.height ?? 0;            // the walls end at the top of the parapet (#881)
    return { ridge: floor.z + ridge + up, eaves: floor.z + c.eave + top + up, area: (rect[2] - rect[0]) * (rect[3] - rect[1]), floor: floor.id };
  });
}

/** What facesOf() reads of a roof, without the build's materials and meshes. */
function faceCtx(house: House, roof: Roof, floor: Floor, rect: Rect): Ctx {
  const [x0, y0, x1, y1] = rect;
  const pitch = (Number(roof.pitch) * Math.PI) / 180, over = Number(roof.overhang ?? 0.4);
  return { roof, floor, x0, y0, x1, y1, over, pitch, slope: Math.tan(pitch), verge: roof.verge ?? over,
    eave: roof.eave ?? (ceilingOf(floor, house)?.knee || floor.height), against: new Set(roof.against ?? []) } as unknown as Ctx;
}

const rectPoly = (r: Rect): V2[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
/** A rectangle from a range across the ridge (u) and one along it (w). */
const footOf = (axis: 'x' | 'y', u0: number, u1: number, w0: number, w1: number): Rect => (axis === 'x' ? [w0, u0, w1, u1] : [u0, w0, u1, w1]);

/** A plane rising by `s` per metre from height z0 at u = u0 across the ridge (inwards: dir). */
function planeAcross(axis: 'x' | 'y', u0: number, z0: number, s: number, dir: number): Plane {
  // z = z0 + dir * (u - u0) * s
  return axis === 'x' ? { a: 0, b: dir * s, c: z0 - dir * u0 * s } : { a: dir * s, b: 0, c: z0 - dir * u0 * s };
}

interface GableGeom { axis: 'x' | 'y'; a0: number; a1: number; w0: number; w1: number; o0: number; o1: number; g0: number; g1: number; mid: number; half: number; ridge: number;
                      faces: (Face & { side: Side })[]; sA0: Side; sA1: Side; sW0: Side; sW1: Side; gam: Gambrel | null;
                      /** a half-hipped roof's hips (#886), and which ends have one */ hh?: HalfHip; hips?: [boolean, boolean];
                      /** a ridge off centre or unlike pitches (#887): mid is the ridge; `m` where the two coverings' tops meet,
                       *  d0, d1 each side's covering straight up */ shape?: GableShape & { m: number; d0: number; d1: number } }

/** A gable roof's two faces; ext: the ends that run on into another roof, to there. */
function gableGeom(c: Ctx, ext: [number | null, number | null]): GableGeom {
  const { x0, y0, x1, y1, over, eave, slope } = c;
  const axis = c.roof.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  const [sA0, sA1, sW0, sW1] = sidesOf(axis);
  const o0 = c.against.has(sA0) ? 0 : over, o1 = c.against.has(sA1) ? 0 : over;
  const g0 = c.against.has(sW0) || ext[0] !== null ? 0 : c.verge, g1 = c.against.has(sW1) || ext[1] !== null ? 0 : c.verge;
  const [a0, a1] = axis === 'x' ? [y0, y1] : [x0, x1];
  const [e0, e1] = axis === 'x' ? [x0, x1] : [y0, y1];
  const w0 = ext[0] ?? e0 - g0, w1 = ext[1] ?? e1 + g1;
  const mid = (a0 + a1) / 2, half = (a1 - a0) / 2;
  const gam = gambrelOf(c.roof, half);
  if (gam) {                       // a gambrel (#871): a steep lower face and a flatter upper one on each side
    // each slope its covering square to it; the tops meet in a mitre, `mitre` in from the wall line (inside the break,
    // the steep slope being the thicker straight up): from there on in the lower face's top is the upper's (#877)
    const b0 = a0 + gam.run, b1 = a1 - gam.run, zb = eave + gam.breakRise;
    const { dL, dU, mitre } = gambrelTops(gam);
    const L0 = planeAcross(axis, a0, eave, gam.s1, 1), U0 = planeAcross(axis, b0, zb, gam.s2, 1);
    const U1 = planeAcross(axis, b1, zb, gam.s2, -1), L1 = planeAcross(axis, a1, eave, gam.s1, -1);
    const m0 = Math.max(a0 - o0, a0 + mitre), m1 = Math.min(a1 + o1, a1 - mitre);
    const faces = [
      { poly: rectPoly(footOf(axis, a0 - o0, m0, w0, w1)), plane: L0, top: lift(L0, dL), side: sA0 },
      { poly: rectPoly(footOf(axis, m0, b0, w0, w1)), plane: L0, top: lift(U0, dU), side: sA0 },
      { poly: rectPoly(footOf(axis, b0, mid, w0, w1)), plane: U0, top: lift(U0, dU), side: sA0 },
      { poly: rectPoly(footOf(axis, mid, b1, w0, w1)), plane: U1, top: lift(U1, dU), side: sA1 },
      { poly: rectPoly(footOf(axis, b1, m1, w0, w1)), plane: L1, top: lift(U1, dU), side: sA1 },
      { poly: rectPoly(footOf(axis, m1, a1 + o1, w0, w1)), plane: L1, top: lift(L1, dL), side: sA1 },
    ].filter((f) => Math.abs(f.poly[1][0] - f.poly[0][0]) > 1e-6 && Math.abs(f.poly[2][1] - f.poly[1][1]) > 1e-6);
    return { axis, a0, a1, w0, w1, o0, o1, g0, g1, mid, half, ridge: eave + gam.ridgeRise, faces, sA0, sA1, sW0, sW1, gam };
  }
  const sh = gableShape(c.roof, half);
  if (sh) {                        // a ridge off centre or unlike pitches (#887): the lower eaves at `eave`, the other side's higher
    const r = a0 + sh.r0, d0 = T * Math.hypot(1, sh.s0), d1 = T * Math.hypot(1, sh.s1);
    const m = r + (d1 - d0) / (sh.s0 + sh.s1);       // where the tops meet: past the ridge on the side with the thinner covering straight up
    const P0 = planeAcross(axis, a0, eave + sh.e0, sh.s0, 1), P1 = planeAcross(axis, a1, eave + sh.e1, sh.s1, -1);
    const T0 = lift(P0, d0), T1 = lift(P1, d1);
    const faces = [
      { poly: rectPoly(footOf(axis, a0 - o0, Math.min(r, m), w0, w1)), plane: P0, top: T0, side: sA0 },
      { poly: rectPoly(footOf(axis, Math.min(r, m), r, w0, w1)), plane: P0, top: T1, side: sA0 },
      { poly: rectPoly(footOf(axis, r, Math.max(r, m), w0, w1)), plane: P1, top: T0, side: sA1 },
      { poly: rectPoly(footOf(axis, Math.max(r, m), a1 + o1, w0, w1)), plane: P1, top: T1, side: sA1 },
    ].filter((f) => Math.abs(f.poly[1][0] - f.poly[0][0]) > 1e-6 && Math.abs(f.poly[2][1] - f.poly[1][1]) > 1e-6);
    return { axis, a0, a1, w0, w1, o0, o1, g0, g1, mid: r, half, ridge: eave + sh.rise, faces, sA0, sA1, sW0, sW1, gam: null, shape: { ...sh, m, d0, d1 } };
  }
  const hh = halfHipOf(c.roof, half, slope);
  if (hh) return halfHipGeom(c, { axis, a0, a1, w0, w1, o0, o1, g0, g1, mid, half, ridge: eave + half * slope, faces: [], sA0, sA1, sW0, sW1, gam: null }, hh, e0, e1, ext);
  const lowFace = rectPoly(footOf(axis, a0 - o0, mid, w0, w1)), highFace = rectPoly(footOf(axis, mid, a1 + o1, w0, w1));
  const faces = [
    { poly: lowFace, plane: planeAcross(axis, a0, eave, slope, 1), side: sA0 },
    { poly: highFace, plane: planeAcross(axis, a1, eave, slope, -1), side: sA1 },
  ];
  return { axis, a0, a1, w0, w1, o0, o1, g0, g1, mid, half, ridge: eave + half * slope, faces, sA0, sA1, sW0, sW1, gam: null };
}

/** A half-hipped roof's faces (#886): the two long slopes, cut along the hips at the ends that have one (those not
 *  against a wall or running on into another roof), and a hip at each of those ends, level along its eave across the
 *  gable. e0, e1: the gable walls' lines along the ridge. */
function halfHipGeom(c: Ctx, G: GableGeom, hh: HalfHip, e0: number, e1: number, ext: [number | null, number | null]): GableGeom {
  const { axis, a0, a1, w0, w1, o0, o1, g0, g1, mid, sA0, sA1, sW0, sW1 } = G, { eave, slope } = c;
  const hips: [boolean, boolean] = [!c.against.has(sW0) && ext[0] === null, !c.against.has(sW1) && ext[1] === null];
  const pt = (w: number, u: number): V2 => (axis === 'x' ? [w, u] : [u, w]);
  const r0 = hips[0] ? e0 + hh.run : w0, r1 = hips[1] ? e1 - hh.run : w1;
  if (r1 - r0 < 0.05) throw new Error(`${c.roof.src}: its hips (each ${lenText(hh.run, 2)} in from the gable along the ridge) meet: make hip_drop smaller, or make it a hip roof`);
  for (const [k, g] of [[0, g0], [1, g1]] as [number, number][]) {
    if (hips[k] && hh.k - g < -(k ? o1 : o0) + 0.05) throw new Error(`${c.roof.src}.hip_drop: the hips come down to the eaves (${lenText(hh.drop, 2)} of ${lenText(G.ridge - eave, 2)}): make it smaller, or make it a hip roof`);
  }
  // one long slope, its points along the ridge and in from its eaves' wall line (u = a + inn * d)
  const slopePoly = (a: number, inn: 1 | -1, o: number): V2[] => {
    const u = (d: number) => a + inn * d, top = (G.half);
    return [pt(w0, u(-o)), pt(w1, u(-o)), ...(hips[1] ? [pt(w1, u(hh.k - g1)), pt(r1, u(top))] : [pt(w1, u(top))]),
      ...(hips[0] ? [pt(r0, u(top)), pt(w0, u(hh.k - g0))] : [pt(w0, u(top))])];
  };
  const zh = eave + hh.rise, other = axis === 'x' ? 'y' : 'x';
  const faces: (Face & { side: Side })[] = [
    { poly: slopePoly(a0, 1, o0), plane: planeAcross(axis, a0, eave, slope, 1), side: sA0 },
    { poly: slopePoly(a1, -1, o1), plane: planeAcross(axis, a1, eave, slope, -1), side: sA1 },
  ];
  if (hips[0]) faces.push({ poly: [pt(w0, a0 + hh.k - g0), pt(r0, mid), pt(w0, a1 - hh.k + g0)], plane: planeAcross(other, e0, zh, slope, 1), side: sW0 });
  if (hips[1]) faces.push({ poly: [pt(w1, a0 + hh.k - g1), pt(w1, a1 - hh.k + g1), pt(r1, mid)], plane: planeAcross(other, e1, zh, slope, -1), side: sW1 });
  return { ...G, faces, hh, hips };
}

/** A gambrel's coverings straight up (the lower and the upper slope's, each T square to its slope) and how far in from
 *  the wall line their tops meet. */
function gambrelTops(g: Gambrel): { dL: number; dU: number; mitre: number } {
  const dL = T * Math.hypot(1, g.s1), dU = T * Math.hypot(1, g.s2);
  return { dL, dU, mitre: g.s1 - g.s2 > 1e-6 ? g.run + (dU - dL) / (g.s1 - g.s2) : g.run };
}

function shedFace(c: Ctx, G: ShedGeom): Face & { side: Side } {
  const plane = planeAcross(G.axis, G.up > 0 ? G.a0 : G.a1, c.eave, c.slope, G.up);
  return { poly: rectPoly(footOf(G.axis, Math.min(G.ul, G.uh), Math.max(G.ul, G.uh), G.w0, G.w1)), plane, side: G.sLow };
}

/** Where a roof's ends run into the roof it joins: for each end (start, end along the ridge) the
 *  point along the ridge where its top line (z at u across) meets that roof's top, or null. */
function joinEnds(c: Ctx, axis: 'x' | 'y', u: number, z: number): { ext: [number | null, number | null]; under: Face[]; foot: Rect; walls: Rect } {
  const t = c.all.get(c.roof.joins!)!;
  const { faces, top, foot } = facesOf(t);
  const dz = t.floor.z - c.floor.z;
  const under = faces.map((f) => ({ poly: f.poly, plane: f.top ? lift(f.top, dz) : lift(f.plane, top + dz) }));
  const zTop = (x: number, y: number): number => {
    let best = -Infinity;
    for (const f of under) if (inside(f.poly, [x, y])) best = Math.max(best, zAt(f.plane, x, y));
    return best;
  };
  const [fw0, fw1] = axis === 'x' ? [foot[0], foot[2]] : [foot[1], foot[3]];
  const [fu0, fu1] = axis === 'x' ? [foot[1], foot[3]] : [foot[0], foot[2]];
  const ends = axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
  const ext: [number | null, number | null] = [null, null];
  if (u > fu0 && u < fu1) {
    ends.forEach((e, k) => {
      if (e < fw0 - 1e-3 || e > fw1 + 1e-3) return;
      const dir = k ? 1 : -1;
      for (let w = e; w >= fw0 - 1e-3 && w <= fw1 + 1e-3; w += dir * 0.01) {
        const [x, y] = axis === 'x' ? [w, u] : [u, w];
        if (zTop(x, y) >= z) { ext[k] = w + dir * 0.02; return; }
      }
      throw new Error(`${c.roof.src}.joins: its top (${lenText((c.floor.z + z), 2)}) is above '${t.roof.name}' all the way across: it cannot run into it`);
    });
  }
  if (ext[0] === null && ext[1] === null) {
    throw new Error(`${c.roof.src}.joins: neither end of it lies under '${t.roof.name}' (its ridge would have to run into that roof's outline ${foot.map((v) => v.toFixed(2)).join(', ')})`);
  }
  return { ext, under, foot, walls: [t.x0, t.y0, t.x1, t.y1] };
}

function inside(poly: V2[], p: V2): boolean {
  let sgn = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cr = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (Math.abs(cr) < 1e-9) continue;
    if (sgn === 0) sgn = Math.sign(cr);
    else if (Math.sign(cr) !== sgn) return false;
  }
  return true;
}

/** A gable or shed roof from planar faces: it may run into a higher roof (`joins`: its ends that
 *  lie under that roof run on to where the two meet, and what is under that roof is cut away) and
 *  carry dormers (each cuts a hole in its slope). */
function planar(c: Ctx, nodes: SceneNode[]): Record<string, unknown> {
  const { eave, slope, pitch, over } = c;
  const isShed = c.roof.type === 'shed';
  const dt = T / Math.cos(pitch);
  // the top line: the ridge (gable) or the high edge (shed)
  let ext: [number | null, number | null] = [null, null];
  let cut: { under: Face[]; foot: Rect; walls: Rect } | null = null;
  const first = isShed ? shedGeom(c) : gableGeom(c, ext);
  const axis = first.axis;
  if (c.roof.joins) {
    const [u, z] = isShed ? [(first as ShedGeom).up > 0 ? (first as ShedGeom).a1 : (first as ShedGeom).a0, eave + ((first as ShedGeom).a1 - (first as ShedGeom).a0) * slope + dt]
      : [(first as GableGeom).mid, (first as GableGeom).ridge + dt];
    const j = joinEnds(c, axis, u, z);
    ext = j.ext;
    cut = { under: j.under, foot: j.foot, walls: j.walls };
  }
  const G = isShed ? shedGeom(c, ext) : null;
  const P = isShed ? null : gableGeom(c, ext);
  const faces: (Face & { side: Side })[] = G ? [shedFace(c, G)] : P!.faces;
  const { w0, w1 } = G ?? P!;
  c.made = faces;
  // the dormers' frames, and the holes they cut
  const rect: Rect = [c.x0, c.y0, c.x1, c.y1];
  const frames = (c.roof.dormers ?? []).map((d) => {
    const f = dormerFrame(d, c.roof, rect, eave, axis, c.full, T, c.floor);
    if (!faces.some((fc) => fc.side === d.side)) throw new Error(`${d.src}: the roof has no slope facing ${d.side}`);
    if (P?.hh) halfHipClear(c, P, d, f);
    return [d, f] as [Dormer, DormerFrame];
  });
  const wins = roofWindowFrames(c.roof, rect, axis);
  for (const wf of wins) if (!faces.some((fc) => fc.side === wf.win.side)) throw new Error(`${wf.win.src}: the roof has no slope facing ${wf.win.side}`);
  const b = new Mesh();
  for (const f of faces) {
    let pieces = cut ? notUnder(f.poly, f.plane, dt, cut.under, cut.foot) : [f.poly];
    if (!G) for (const l of lowerAgainst(c)) if (l.side === f.side) pieces = pieces.flatMap((p) => minusRect(p, l.cut));   // no overhang over a lower roof against the wall (#921)
    for (const [d, fr] of frames) if (d.side === f.side) pieces = pieces.flatMap((p) => minusRect(p, holeOf(c, fr)));
    for (const wf of wins) if (wf.win.side === f.side) pieces = pieces.flatMap((p) => minusRect(p, wf.hole));
    for (const p of pieces) slab(b, p, f.plane, f.top ?? dt, c.m);
  }
  // the eaves' gutters stop at the walls of the roof it runs into
  const [fw0, fw1] = cut ? (axis === 'x' ? [cut.walls[0], cut.walls[2]] : [cut.walls[1], cut.walls[3]]) : [w0, w1];
  const gw0 = ext[0] !== null ? Math.max(w0, fw1) : w0, gw1 = ext[1] !== null ? Math.min(w1, fw0) : w1;
  const pipes = [ext[0] !== null ? gw0 + 0.25 : w0 + (G ?? P!).g0 + 0.25, ext[1] !== null ? gw1 - 0.25 : w1 - (G ?? P!).g1 - 0.25];
  const free: [boolean, boolean] = [ext[0] === null, ext[1] === null];
  let rain: Record<string, unknown>;
  if (G) {
    shedEdges(c, b, G, dt, gw0, gw1, pipes, free);
    nodes.push(node(c, c.names.roof, b, 'roof'));
    shedWalls(c, nodes, G, free);
    rain = { axis, ridge: r3(G.uh), half: r3(G.a1 - G.a0 + 2 * over), eave: r3(c.floor.z + G.lo), slope: r3(slope), type: 'shed' };
  } else {
    const { a0, a1, o0, o1, mid, half, ridge, sA0, sA1, sW0, sW1, gam } = P!, sh = P!.shape;
    // a gambrel's eaves sit on its steep lower slopes; each slope's covering is its own, the tops mitred (#877)
    const gt = gam ? gambrelTops(gam) : null;
    const sE = gam ? gam.s1 : slope, dE = gt ? gt.dL : dt, dR = gt ? gt.dU : dt;
    // a ridge off centre or unlike pitches (#887): each side's eaves at their own height, on their own slope
    const l0 = sh ? eave + sh.e0 - o0 * sh.s0 : eave - o0 * sE, l1 = sh ? eave + sh.e1 - o1 * sh.s1 : eave - o1 * sE;
    const dE0 = sh ? sh.d0 : dE, dE1 = sh ? sh.d1 : dE;
    const um = sh ? sh.m : mid, rt = sh ? ridge + (sh.m - mid) * sh.s0 + sh.d0 : ridge + dR;
    for (const [edge, out, l, sd, de] of [[a0 - o0, -1, l0, sA0, dE0], [a1 + o1, 1, l1, sA1, dE1]] as [number, number, number, Side, number][]) {
      if (c.against.has(sd) || gw1 <= gw0) continue;
      for (const [p, q, pp] of eaveRuns(c, axis, edge, gw0, gw1, pipes)) eaveEdge(b, c, axis, edge, out, out < 0 ? a0 - 0.09 : a1 + 0.09, p, q, l, l + de, pp);
    }
    const breaks: V2[] = gam && gt ? [[a0 + gt.mitre, eave + gt.mitre * gam.s1 + dE], [a1 - gt.mitre, eave + gt.mitre * gam.s1 + dE]] : [];
    const edgeTop: V2[] = gam ? [[a0 - o0, l0 + dE], breaks[0], [mid, rt], breaks[1], [a1 + o1, l1 + dE]] : [[a0 - o0, l0 + dE0], [um, rt], [a1 + o1, l1 + dE1]];
    let tri = sh ? shapeGable(c, a0, a1, mid, ridge, sh) : gableTriangle(c, a0, a1, mid, ridge, gam);
    if (P!.hh) tri = halfHipEnds(c, b, P!, dt, l0, l1);  // the hips' eaves, barge boards up to them, the ridge cap down the hips
    else {
      if (free[0] && !c.against.has(sW0)) barge(b, c, edgeTop, axis, w0, -1);
      if (free[1] && !c.against.has(sW1)) barge(b, c, edgeTop, axis, w1, 1);
      ridgeCap(b, c, along(axis, w0, um, rt), along(axis, w1, um, rt));
    }
    nodes.push(node(c, c.names.roof, b, 'roof'));
    const gb = new Mesh(), gm = gableMaterial(c);
    if (sh) shapeBand(c, gb, gm, P!);
    const ends = axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
    for (const [e, s, sd, k] of [[ends[0], 1, sW0, 0], [ends[1], -1, sW1, 1]] as [number, number, Side, number][]) {
      if (tri && free[k] && !c.against.has(sd)) gb.prism(tri, e, e + s * 0.3, gm, axis);
    }
    if (!gb.empty) nodes.push(node(c, c.names.gable, gb, gableRole(c)));
    gableChimney(c, nodes, axis, mid, ridge);
    // the viewer's rain stops on one slope a side: a gambrel's from its eaves straight to its ridge; one with its ridge
    // off centre as if both slopes were its lower eaves' (#887)
    const lo = eave - over * sE;
    if (sh) {
      const k = sh.e0 <= sh.e1 ? 0 : 1, run = k ? sh.r1 : sh.r0, sk = k ? sh.s1 : sh.s0;
      rain = { axis, ridge: r3(mid), half: r3(run + over), eave: r3(c.floor.z + eave - over * sk), slope: r3(sk) };
    } else rain = { axis, ridge: r3(mid), half: r3(half + over), eave: r3(c.floor.z + lo), slope: r3(gam ? (ridge - lo) / (half + over) : slope) };
  }
  frames.forEach(([d, f], k) => dormer(c, nodes, d, f, k));
  roofWindows(c, nodes, wins, faces, dt);
  return rain;
}

/** A half-hipped roof's ends (#886): at each hip its eave's fascia and gutter (no downpipe: it drains to the long
 *  eaves' corners), the barge boards up the gable's edges to it, and the ridge cap along the shortened ridge and down
 *  the hips. Returns the gable wall under the hips: from the eaves (an attic's flat ceiling) up to the hips' eaves. */
function halfHipEnds(c: Ctx, b: Mesh, P: GableGeom, dt: number, l0: number, l1: number): V2[] | null {
  const { axis, a0, a1, w0, w1, o0, o1, g0, g1, mid, ridge } = P, hh = P.hh!, hips = P.hips!, { eave, slope } = c;
  const other = axis === 'x' ? 'y' : 'x', zh = eave + hh.rise;
  const [e0, e1] = axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1];
  const r0 = hips[0] ? e0 + hh.run : w0, r1 = hips[1] ? e1 - hh.run : w1;
  ridgeCap(b, c, along(axis, r0, mid, ridge + dt), along(axis, r1, mid, ridge + dt));
  ([[0, w0, g0, -1, e0], [1, w1, g1, 1, e1]] as [number, number, number, number, number][]).forEach(([k, w, g, out, e]) => {
    if (!hips[k]) return;
    const zl = zh - g * slope, u0 = a0 + hh.k - g, u1 = a1 - hh.k + g;
    eaveEdge(b, c, other, w, out, e + out * 0.09, u0, u1, zl, zl + dt, []);
    barge(b, c, [[a0 - o0, l0 + dt], [u0, zl + dt]], axis, w, out);
    barge(b, c, [[u1, zl + dt], [a1 + o1, l1 + dt]], axis, w, out);
    for (const u of [u0, u1]) ridgeCap(b, c, along(axis, w, u, zl + dt), along(axis, k ? r1 : r0, mid, ridge + dt));
  });
  const base = c.full !== null && c.full > eave ? c.full : eave;
  const wall = clipHalf([[a0, eave], [a1, eave], [a1 - hh.k, zh], [a0 + hh.k, zh]], (p) => base - p[1]);
  return wall.length ? wall : null;
}

/** A dormer on a half-hipped roof (#886): on one of its long slopes, clear of the hips (which run in at 45° from where
 *  the slope reaches the hips' eaves at the gable walls). */
function halfHipClear(c: Ctx, P: GableGeom, d: Dormer, f: DormerFrame): void {
  if (d.side !== P.sA0 && d.side !== P.sA1) throw new Error(`${d.src}: a half-hipped roof's dormers go on its long slopes (${P.sA0} or ${P.sA1}), not on a hip`);
  const [e0, e1] = P.axis === 'x' ? [c.x0, c.x1] : [c.y0, c.y1], hh = P.hh!, o = d.overhang;
  const need = Math.max(f.ve, f.holeEnd, f.end(f.uL - o), f.end(f.uR + o)) - hh.k;
  const room = Math.min(P.hips![0] ? f.uL - o - e0 : Infinity, P.hips![1] ? e1 - (f.uR + o) : Infinity);
  if (need > room + 1e-6) {
    throw new Error(`${d.src}: the dormer reaches ${lenText(need + hh.k, 2)} up the slope, into the hip (${lenText(Math.max(0, room + hh.k), 2)} there): move it towards the middle of the slope, or make it narrower or lower`);
  }
}

// ------------------------------------------------------------------ roof windows

/** The frame and glass of each roof window, one object per window, on the face it sits in (#123): on a gambrel the
 *  one under its middle, as thick as the covering is there. */
function roofWindows(c: Ctx, nodes: SceneNode[], wins: WinFrame[], faces: { poly?: V2[]; plane: Plane; top?: Plane; side: Side }[], dt: number): void {
  wins.forEach((wf, k) => {
    const mid: V2 = [(wf.hole[0] + wf.hole[2]) / 2, (wf.hole[1] + wf.hole[3]) / 2];
    const face = faces.find((f) => f.side === wf.win.side && (!f.poly || inside(f.poly, mid))) ?? faces.find((f) => f.side === wf.win.side);
    if (!face) return;
    const t = face.top ? zAt(face.top, ...mid) - zAt(face.plane, ...mid) : dt;
    const n = node(c, `${c.names.roof} window ${k + 1}`, roofWindowMesh(wf, face.plane, t, c.mats), 'window', wf.win.src);
    if (wf.win.entity) Object.assign(n.extras!, { entity_id: wf.win.entity, kind: 'window' });   // the twin lists it (#202)
    nodes.push(n);
  });
}

// ------------------------------------------------------------------ dormers

/** A dormer: its roof (gable or shed, cut where it meets the slope), its front wall and cheeks, and
 *  the window in its front. */
function dormer(c: Ctx, nodes: SceneNode[], d: Dormer, f: DormerFrame, k: number): void {
  const tw = DORMER_WALL, o = d.overhang;
  const roofM = d.material ? c.mats.get(d.material) : c.m;
  const wallM = d.walls ? c.mats.get(d.walls) : gableMaterial(c);
  const { uL, uR, vf, ve, zb, zf, zr, sd } = f;
  const base = `${c.names.roof} dormer ${k + 1}`;
  // the front (a profile across: u, z), extruded inwards from vf; the cheeks (a profile up the slope: d, z), extruded along u
  const across = (m: Mesh, pts: V2[], d0: number, d1: number, mat: Material) => {
    const [p, q] = [f.edge + f.inn * d0, f.edge + f.inn * d1];
    m.prism(pts, p, q, mat, f.axis === 'x' ? 'y' : 'x');
  };
  const upSlope = (m: Mesh, pts: V2[], u0: number, u1: number, mat: Material) =>
    m.prism(pts.map(([dd, z]) => [f.edge + f.inn * dd, z] as V2), u0, u1, mat, f.axis === 'x' ? 'x' : 'y');
  const rect = (a: number, b: number, z0: number, z1: number): V2[] => [[a, z0], [b, z0], [b, z1], [a, z1]];
  const walls = new Mesh();
  const w = f.window;
  const fronts: V2[][] = w
    ? [rect(uL, w.u0, zb, zf), rect(w.u1, uR, zb, zf), rect(w.u0, w.u1, zb, w.sill), rect(w.u0, w.u1, w.head, zf)]
    : [rect(uL, uR, zb, zf)];
  if (d.type === 'gable') fronts.push([[uL, zf], [uR, zf], [d.at, zr]]);
  for (const p of fronts) if (Math.abs(signed(p)) > 1e-6) across(walls, p, vf - f.fo, vf + f.tf, wallM);
  const cheek: V2[] = d.type === 'gable' ? [[vf, zb], [vf, zf], [ve, zf]] : [[vf, zb], [vf, zf], [ve, zr]];
  if (f.bend !== null) cheek.push([f.bend, f.under(f.bend)]);        // over a gambrel's break its foot bends with the slope
  upSlope(walls, cheek, uL, uL + tw, wallM);
  upSlope(walls, cheek, uR - tw, uR, wallM);
  // its roof: underside planes, ending where they meet the slope's underside
  const rm = new Mesh();
  const dtd = 0.1 / Math.cos((d.pitch * Math.PI) / 180);
  if (d.type === 'gable') {
    const zd = (u: number) => zf + (d.width / 2 - Math.abs(u - d.at)) * sd;
    for (const s of [-1, 1]) {
      const ue = d.at + s * (d.width / 2 + o);
      const loc: V2[] = [[ue, vf - f.fo - o], [d.at, vf - f.fo - o], [d.at, f.end(d.at)], [ue, f.end(ue)]];
      // on a gambrel its end bends where it crosses the break: there too it meets the slope (#877)
      const run = gambrelOf(c.roof, (f.axis === 'x' ? c.y1 - c.y0 : c.x1 - c.x0) / 2)?.run ?? null;
      if (run !== null && (f.end(d.at) - run) * (f.end(ue) - run) < 0) {
        let lo = d.at, hi = ue;
        for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if ((f.end(m) - run) * (f.end(d.at) - run) > 0) lo = m; else hi = m; }
        loc.splice(3, 0, [hi, f.end(hi)]);
      }
      slab3(rm, loc.map(([u, dd]) => f.at(u, dd, zd(u))), dtd, roofM);
    }
    ridgeCap(rm, c, f.at(d.at, vf - f.fo - o, zr + dtd), f.at(d.at, f.end(d.at), zr + dtd));
  } else {
    const loc: V2[] = [[uL - o, vf - f.fo - o], [uR + o, vf - f.fo - o], [uR + o, ve], [uL - o, ve]];
    slab3(rm, loc.map(([u, dd]) => f.at(u, dd, zf + (dd - vf) * sd)), dtd, roofM);
  }
  if (c.roof.fascia && d.type === 'shed') {           // a board along its front edge (its eaves)
    const fm = c.mats.get(c.roof.fascia);
    const zt = zf - (o + f.fo) * sd;
    lbox(rm, f, uL - o, uR + o, vf - f.fo - o - 0.025, vf - f.fo - o, zt - 0.14, zt + dtd, fm);
  }
  // every part is marked dormer: a floor view hides them with the roof they sit in, though the walls are façade (#680)
  const mark = (n: SceneNode): SceneNode => { n.extras!.dormer = 1; return n; };
  nodes.push(mark(node(c, base, rm, 'roof', d.src)));
  nodes.push(mark(node(c, `${base} walls`, walls, gableRole(c), d.src)));
  if (w) {
    const win = new Mesh(), fr = 0.06, mid = vf + (f.tf - f.fo) / 2;
    const frame = c.mats.get('frame'), glass = c.mats.get('glass');
    lbox(win, f, w.u0 + fr, w.u1 - fr, mid - 0.015, mid + 0.015, w.sill, w.head, glass);
    lbox(win, f, w.u0, w.u0 + fr, mid - 0.05, mid + 0.05, w.sill, w.head, frame);
    lbox(win, f, w.u1 - fr, w.u1, mid - 0.05, mid + 0.05, w.sill, w.head, frame);
    lbox(win, f, w.u0 + fr, w.u1 - fr, mid - 0.05, mid + 0.05, w.sill, w.sill + fr, frame);
    lbox(win, f, w.u0 + fr, w.u1 - fr, mid - 0.05, mid + 0.05, w.head - fr, w.head, frame);
    nodes.push(mark(node(c, `${base} window`, win, 'window', d.src)));
  }
}

const signed = (p: V2[]): number => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

/** A box in a dormer's frame (u along the ridge, d inwards, z up). */
function lbox(m: Mesh, f: DormerFrame, u0: number, u1: number, d0: number, d1: number, z0: number, z1: number, mat: Material): void {
  const p = f.at(u0, d0, z0), q = f.at(u1, d1, z1);
  m.box(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), z0, z1, mat);
}

export type { Rect };
