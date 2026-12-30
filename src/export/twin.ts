// The viewer data: twin.json (what the Home Assistant card needs besides the model) and
// building.json (the building data per floor, for drawings). Port of the twin and building part of
// ha-home-studio the old Blender builder's blender/run.py, with the same keys, so the card reads them
// unchanged. What the old house files set by hand under `site.card` (footprint, centre, outdoor
// centre, lift, the roof for rain) is worked out from the house here.

import { gambrelOf } from '../geom/gambrel.ts';
import { gableShape } from '../geom/gable-shape.ts';
import { boxOnSite } from '../core/frame.ts';
import { exportHidden } from '../core/hidden.ts';
import { robotsOf } from '../core/robot-house.ts';
import { twinPeople } from '../core/whereabouts.ts';
import { houseCameras } from '../core/camera-view.ts';
import { twinElectrical } from '../core/electrical.ts';
import type { Floor, House, Roof } from '../core/spec.ts';
import { onRoomFloor } from '../geom/stairwell.ts';
import type { ContextBuilding } from '../core/geo.ts';
import type { BimBuildup, BimFloor, FloorBuild, SceneNode } from '../geom/scene.ts';
import type { V3 } from '../geom/mesh.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { withinData } from '../geom/within.ts';
import { insideAreas, makeElements, makeWalls, pyRound } from './elements.ts';

type Rect = [number, number, number, number];
type Obj = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------
// build id

/** JSON the way Python's json.dumps(sort_keys=True, ensure_ascii=False) writes it. */
function pyJson(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : v !== v ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => pyJson(x === undefined ? null : x)).join(', ') + ']';
  if (typeof v === 'object') {
    const o = v as Obj;
    const ks = Object.keys(o).filter((k) => o[k] !== undefined && typeof o[k] !== 'function').sort();
    return '{' + ks.map((k) => JSON.stringify(k) + ': ' + pyJson(o[k])).join(', ') + '}';
  }
  return 'null';
}

/** SHA-1 of bytes, as hex (small and synchronous, so it runs the same in Bun and the browser). */
export function sha1Hex(data: Uint8Array): string {
  const ml = data.length, n = (((ml + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(n);
  buf.set(data);
  buf[ml] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(n - 8, Math.floor(ml / 0x20000000));
  dv.setUint32(n - 4, (ml << 3) >>> 0);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rotl = (x: number, c: number) => (x << c) | (x >>> (32 - c));
  for (let off = 0; off < n; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** The model's version: the same house gives the same id (12 hex, a SHA-1 of the house as
 *  key-sorted JSON). Edits made in the viewer record it, so it can tell an edit made on an older model. */
export function buildId(house: House): string {
  const { ha_entities: _h, ha_sensors: _s, ...rest } = house;   // which sensors to expose is not the model (K8)
  const built = { ...rest, floors: house.floors?.map(({ underlay: _, ...f }) => f) };   // a traced plan image is not the model (#224)
  return sha1Hex(new TextEncoder().encode(pyJson(built))).slice(0, 12);
}

// ---------------------------------------------------------------------------------------------
// scene walking

type Xf = (p: V3) => V3;
const IDENT: Xf = (p) => p;

function nodeXf(n: SceneNode, parent: Xf): Xf {
  const [lx, ly, lz] = n.loc ?? [0, 0, 0];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const a = ((n.rot ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  if (!n.loc && !n.scale && !n.rot) return parent;
  return (p) => {
    const x = p[0] * sx, y = p[1] * sy;
    return parent([lx + c * x - s * y, ly + s * x + c * y, lz + p[2] * sz]);
  };
}

/** Every node under the given ones, depth first, with its world transform. */
function walk(nodes: SceneNode[], fn: (n: SceneNode, xf: Xf, flip: boolean) => void, xf: Xf = IDENT, flip = false): void {
  for (const n of nodes) {
    const nx = nodeXf(n, xf), sc = n.scale ?? [1, 1, 1];
    const nf = flip !== (sc[0] * sc[1] * sc[2] < 0);
    fn(n, nx, nf);
    if (n.children?.length) walk(n.children, fn, nx, nf);
  }
}

/** One root node per floor (the viewer finds floors by the extras floor / floor_z) with its objects,
 *  and its exterior node (extras exterior: only the outside view shows it) under it. */
export function floorRoots(floors: FloorBuild[], buildings: ReadonlyMap<string, string> = new Map()): SceneNode[] {
  return floors.map((f) => {
    const children = [...f.objects];
    if (f.exterior.length) children.push({ name: 'exterior_' + f.key, extras: { exterior: f.key }, children: [...f.exterior] });
    return { name: 'floor_' + f.key, ...(f.frame ? { loc: [f.frame.at[0], f.frame.at[1], 0] as V3, rot: f.frame.rot } : {}), extras: { floor: f.key, floor_z: f.z, ...(buildings.has(f.key) ? { building: true, building_name: buildings.get(f.key)! } : {}) }, children };
  });
}

// ---------------------------------------------------------------------------------------------
// building.json: stairs and headroom

interface Poly { idx: number[]; n: V3 }

/** A mesh node's faces in world coordinates, coplanar neighbouring triangles joined back into
 *  polygons (a step's top: one quad, as Blender had it). */
function polygons(tris: V3[][]): { verts: V3[]; polys: Poly[] } {
  const verts: V3[] = [], index = new Map<string, number>();
  const vid = (p: V3) => {
    const k = p.map((v) => v.toFixed(4)).join(',');
    let i = index.get(k);
    if (i === undefined) { i = verts.length; index.set(k, i); verts.push(p); }
    return i;
  };
  const faces: { v: number[]; n: V3; plane: string }[] = [];
  for (const t of tris) {
    const v = t.map(vid);
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    const [a, b, c] = t;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nn: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...nn);
    if (l < 1e-12) continue;
    const n: V3 = [nn[0] / l, nn[1] / l, nn[2] / l];
    const d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
    faces.push({ v, n, plane: [...n, d].map((x) => (Math.abs(x) < 5e-4 ? 0 : x).toFixed(3)).join(',') });
  }
  // join triangles of one plane that share an edge
  const parent = faces.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const edges = new Map<string, number>();
  faces.forEach((f, i) => {
    for (let k = 0; k < 3; k++) {
      const a = f.v[k], b = f.v[(k + 1) % 3], key = f.plane + '|' + Math.min(a, b) + '-' + Math.max(a, b);
      const j = edges.get(key);
      if (j === undefined) edges.set(key, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, number[]>();
  faces.forEach((_, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(i);
  });
  const polys: Poly[] = [];
  for (const g of groups.values()) {
    const n = faces[g[0]].n;
    if (g.length === 1) { polys.push({ idx: faces[g[0]].v, n }); continue; }
    // the outline: directed edges whose reverse isn't in the group
    const dir = new Set<string>();
    for (const i of g) for (let k = 0; k < 3; k++) dir.add(faces[i].v[k] + '>' + faces[i].v[(k + 1) % 3]);
    const next = new Map<number, number>();
    let ok = true;
    for (const e of dir) {
      const [a, b] = e.split('>').map(Number);
      if (dir.has(b + '>' + a)) continue;
      if (next.has(a)) ok = false;
      next.set(a, b);
    }
    let loop: number[] = [];
    if (ok && next.size >= 3) {
      const start = next.keys().next().value as number;
      let v = start;
      do { loop.push(v); v = next.get(v)!; } while (v !== undefined && v !== start && loop.length <= next.size);
      if (v !== start || loop.length !== next.size) ok = false;
    } else ok = false;
    if (!ok) { for (const i of g) polys.push({ idx: faces[i].v, n }); continue; }    // holes or more than one loop
    loop = loop.filter((v, i) => {                     // drop points on a straight edge
      const p = verts[loop[(i + loop.length - 1) % loop.length]], q = verts[v], r = verts[loop[(i + 1) % loop.length]];
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - q[0], r[1] - q[1], r[2] - q[2]];
      return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) > 1e-9;
    });
    polys.push({ idx: loop, n });
  }
  return { verts, polys };
}

/** The stairs of a floor (objects with role stairs): their mesh (z relative to the floor) and treads. */
export function stairsOf(f: FloorBuild): Obj[] {
  // A stair cut at the floor's view height is two objects ("Stairs 1" and "Stairs 1 upper"): one stair here.
  const found: { name: string; tris: V3[][]; cut?: number; split: boolean }[] = [];
  walk(f.objects.concat(f.exterior), (n, xf, flip) => {
    if (!n.mesh || n.extras?.role !== 'stairs' || n.extras.well) return;
    const tris: V3[][] = [];
    for (const g of n.mesh.groups.values())
      for (let i = 0; i + 8 < g.pos.length; i += 9) {
        const t = [0, 1, 2].map((k) => xf([g.pos[i + 3 * k], g.pos[i + 3 * k + 1], g.pos[i + 3 * k + 2]]));
        tris.push(flip ? [t[0], t[2], t[1]] : t);
      }
    const up = n.extras.upper ? found.find((e) => e.name + ' upper' === n.name) : undefined;
    if (up) { up.tris.push(...tris); return; }
    found.push({ name: n.name, tris, split: typeof n.extras.stair_cut === 'number', cut: n.extras.stair_cut as number | undefined });
  });
  // the last tread is drawn a hair under the floor it leads to (geom/floor.ts HAIR); here it has its own height
  const tops = new Map(((f.bim.stairs ?? []) as { name: string; mesh: { v: number[][] } }[]).map((s) => [s.name, Math.max(...s.mesh.v.map((p) => p[2]!))]));
  return found.map(({ name, tris, cut }) => {
    const { verts, polys } = polygons(tris), top = tops.get(name.replace(/ upper$/, '')) ?? -Infinity;
    for (const p of verts) if (p[2] - f.z < top - 1e-6 && p[2] - f.z > top - 0.003) p[2] = f.z + top;
    const used = new Map<number, number>(), v: number[][] = [];
    const ix = (i: number) => {
      let j = used.get(i);
      if (j === undefined) { j = v.length; used.set(i, j); const p = verts[i]; v.push([pyRound(p[0], 4), pyRound(p[1], 4), pyRound(p[2] - f.z, 4)]); }
      return j;
    };
    const faces = polys.map((p) => p.idx.map(ix));
    const treads = polys.filter((p) => p.n[2] > 0.9).map((p) => ({
      z: pyRound(verts[p.idx[0]][2] - f.z, 3),
      pts: p.idx.map((i) => [pyRound(verts[i][0], 4), pyRound(verts[i][1], 4)]),
    })).filter((t) => cut === undefined || Math.abs(t.z - cut) > 1e-3);
    return { name, treads, mesh: { v, f: faces } };
  });
}

/** Under a sloping ceiling: each room's floor area with at least 1.9 m headroom (area_190), and a
 *  grid of the ceiling's height every 5 cm over the floor's walls. Changes `bim` (a copy). */
function headroom(bim: BimFloor & Obj, ceil: (x: number, y: number) => number, spec?: Floor): void {
  const step = 0.05;
  bim.rooms = bim.rooms.map((r) => {
    let n = 0;
    const floor = onRoomFloor(spec, r);
    for (const [x0, y0, x1, y1] of r.rects) {
      const nx = pyRound((x1 - x0) / step), ny = pyRound((y1 - y0) / step);
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++) {
          const x = x0 + (i + 0.5) * step, y = y0 + (j + 0.5) * step;
          if (floor(x, y) && ceil(x, y) >= 1.9) n++;
        }
    }
    return { ...r, area_190: pyRound(n * step * step, 2) };
  });
  const xs = bim.walls.flatMap((w) => [w.rect[0], w.rect[2]]), ys = bim.walls.flatMap((w) => [w.rect[1], w.rect[3]]);
  const gx0 = Math.min(...xs), gx1 = Math.max(...xs), gy0 = Math.min(...ys), gy1 = Math.max(...ys);
  const grid: number[][] = [];
  for (let j = 0; j < Math.trunc((gy1 - gy0) / step) + 1; j++) {
    const row: number[] = [];
    for (let i = 0; i < Math.trunc((gx1 - gx0) / step) + 1; i++) row.push(pyRound(ceil(gx0 + i * step, gy0 + j * step), 3));
    grid.push(row);
  }
  bim.headroom = { h: 1.9, x0: gx0, y0: gy0, step, grid };
}

function floorName(house: House, key: string): string {
  return house.floors.find((f) => f.id === key)?.name ?? key;
}

function bims(house: House, floors: FloorBuild[]): Record<string, BimFloor & Obj> {
  const out: Record<string, BimFloor & Obj> = {};
  for (const f of floors) {
    const b: BimFloor & Obj = { ...f.bim, name: floorName(house, f.key), stairs: stairsOf(f) };
    if (f.ceil && b.walls.length) headroom(b, f.ceil, house.floors.find((x) => x.id === f.key));
    out[f.key] = b;
  }
  return out;
}

/** building.json: {name, floors: {key: BimFloor with name, stairs and (sloping ceilings) headroom}}. */
export function makeBuilding(house: House, floors: FloorBuild[]): Record<string, unknown> {
  return { name: house.name, floors: bims(house, floors) };
}

// ---------------------------------------------------------------------------------------------
// the site

function baseFloor(floors: FloorBuild[]): FloorBuild {
  const above = floors.filter((f) => f.z >= -1e-6);
  return (above.length ? above : floors).reduce((a, b) => (b.z < a.z ? b : a));
}

const area = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]);

/** The main roof's shape for where rain stops in the viewer: a gable (or hip) by its ridge line,
 *  half-width, eave height and slope, {axis, ridge, half, eave, slope[, type: hip][, low]}. The main
 *  roof is the largest gable or hip roof; `low` is where drops stop over the house outside its
 *  slopes: the highest eave of the other roofs (a porch, a lower wing), when there are any. Null
 *  without a gable or hip roof (the viewer then stops rain at the model's top). */
export function rainRoof(house: House, floors: FloorBuild[]): Record<string, unknown> | null {
  if (!floors.length || !house.site.roofs?.length) return null;
  const top = floors.reduce((a, b) => (b.z > a.z ? b : a));
  const placed = house.site.roofs.map((r: Roof) => {
    const fb = (r.floor && floors.find((f) => f.key === r.floor)) || top;
    const fs = house.floors.find((f) => f.id === fb.key);
    const rect = (r.rect ?? fb.boxOut ?? null) as Rect | null;
    const eave = r.eave ?? (fb.knee || fs?.height || 2.5);        // relative to its floor (an attic: its knee walls)
    return { r, fb, rect, eave };
  }).filter((p) => p.rect);
  // (not a roof of a building with a place of its own, #603: the ridge here is straight along the site's x or y)
  const shaped = placed.filter((p) => (p.r.type === 'gable' || p.r.type === 'hip' || p.r.type === 'gambrel' || p.r.type === 'half-hip') && !p.fb.frame);
  if (!shaped.length) return null;
  const main = shaped.reduce((a, b) => (area(b.rect!) > area(a.rect!) ? b : a));
  const { r, fb, eave } = main;
  const [x0, y0, x1, y1] = main.rect!;
  const over = r.overhang ?? 0.4;
  const axis = r.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y');
  // a gambrel (#871): one slope a side from its eaves (on the steep lower slope) straight to its ridge
  const halfW = (axis === 'x' ? y1 - y0 : x1 - x0) / 2, gam = gambrelOf(r, halfW);
  const lo = eave - over * (gam ? gam.s1 : Math.tan(((r.pitch ?? 35) * Math.PI) / 180));
  const slope = gam ? (eave + gam.ridgeRise - lo) / (halfW + over) : Math.tan(((r.pitch ?? 35) * Math.PI) / 180);
  let out: Record<string, unknown>;
  if (r.type === 'hip') {
    const X0 = x0 - over, Y0 = y0 - over, X1 = x1 + over, Y1 = y1 + over;
    const half = Math.min(X1 - X0, Y1 - Y0) / 2;
    const mid = axis === 'x' ? (Y0 + Y1) / 2 : (X0 + X1) / 2;
    out = { axis, ridge: pyRound(mid, 3), half: pyRound(half, 3), eave: pyRound(fb.z + lo, 3), slope: pyRound(slope, 3), type: 'hip' };
  } else {
    const [a0, a1] = axis === 'x' ? [y0, y1] : [x0, x1];
    let sh = null;
    try { sh = gableShape(r, halfW); } catch { /* the build says so */ }
    if (sh) {                      // its ridge off centre (#887): as if both slopes were its lower eaves'
      const k = sh.e0 <= sh.e1 ? 0 : 1, run = k ? sh.r1 : sh.r0, sk = k ? sh.s1 : sh.s0;
      out = { axis, ridge: pyRound(a0 + sh.r0, 3), half: pyRound(run + over, 3), eave: pyRound(fb.z + eave - over * sk, 3), slope: pyRound(sk, 3) };
    } else out = { axis, ridge: pyRound((a0 + a1) / 2, 3), half: pyRound((a1 - a0) / 2 + over, 3), eave: pyRound(fb.z + lo, 3),
            slope: pyRound(slope, 3) };
  }
  const others = placed.filter((p) => p !== main);
  if (others.length) out.low = pyRound(Math.max(...others.map((p) => p.fb.z + p.eave)), 3);
  return out;
}

function itemBox(it: Obj): Rect | null {
  const rect = it.rect as number[] | undefined;
  if (Array.isArray(rect) && rect.length >= 4) return [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
  const at = it.at as number[] | undefined;
  if (Array.isArray(at) && at.length >= 2) return [at[0], at[1], at[0], at[1]];
  const pts = it.points as number[][] | undefined;
  if (Array.isArray(pts) && pts.length) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  return null;
}

/** Where the outside view looks: the middle of what stands on the plot (the house with every
 *  floor's outer walls, a garage under a terrace included, and the garden's things), kept on the plot. */
export function outdoorCenter(house: House, floors: FloorBuild[]): [number, number] {
  const boxes: Rect[] = [house.site.footprint];
  for (const f of floors) {
    for (const r of f.boxOut ? [f.boxOut] : f.bim.walls.map((w) => w.rect)) boxes.push(boxOnSite(f.frame, r));
  }
  for (const it of house.site.outdoor ?? []) {
    const b = itemBox(it as Obj);
    if (b) boxes.push(b);
  }
  const p = house.site.plot;
  const x0 = Math.max(p[0], Math.min(...boxes.map((b) => b[0]))), x1 = Math.min(p[2], Math.max(...boxes.map((b) => b[2])));
  const y0 = Math.max(p[1], Math.min(...boxes.map((b) => b[1]))), y1 = Math.min(p[3], Math.max(...boxes.map((b) => b[3])));
  return [pyRound((x0 + x1) / 2, 2), pyRound((y0 + y1) / 2, 2)];
}

function makeSite(house: House, floors: FloorBuild[], rain: Record<string, unknown> | null, context?: ContextBuilding[]): Obj {
  const st = house.site, fp = st.footprint;
  const site: Obj = {
    footprint: fp, plot: st.plot, grade: st.grade,
    center: st.center ?? [pyRound((fp[0] + fp[2]) / 2, 3), pyRound((fp[1] + fp[3]) / 2, 3)],
    lift: st.lift ?? pyRound(Math.max(3.5, 1.6 * Math.max(...house.floors.map((f) => f.height))), 2),
    outdoor_center: st.outdoor_center ?? outdoorCenter(house, floors),
  };
  if (st.latitude !== undefined && st.latitude !== null) site.latitude = st.latitude;
  if (st.longitude !== undefined && st.longitude !== null) site.longitude = st.longitude;
  // where it is on the map (#406): additive, the card ignores it; north is the bearing of +y
  if (st.geo) site.geo = { lat: st.geo.lat, lon: st.geo.lon, north: st.geo.north, anchor: st.geo.anchor };
  if (context?.length) site.context = context;
  // the building the home is in (#917): context the viewer draws round it, never part of the model
  const within = withinData(house);
  if (within) site.within = within;
  // the property outline, for the neighbours' fade from the plot's edge (#691); only beside them
  if (context?.length && st.parcel && st.parcel.outline.length >= 3) site.parcel = st.parcel.outline;
  if (rain) site.roof = rain;
  const terrain = twinTerrain(house);
  if (terrain) site.terrain = terrain;
  return site;
}

/** site.terrain for the card (#159): the solved ground resampled at 1 m over the plot as integer centimetres
 *  (absolute, the same datum as grade), row-major from the plot's south-west corner, plus the ground's outward
 *  slope (rise per metre, 3 decimals) at each edge node: w and e per row, s and n per column. The viewer carries
 *  the slope on past the plot (src/viewer/terrain.ts). Null without terrain, so such a twin.json is unchanged. */
export function twinTerrain(house: House): Obj | null {
  const st = house.site, grid = st.terrain ? solveTerrain(st) : null;
  if (!grid) return null;
  const [px0, py0, px1, py1] = st.plot, step = 1;
  const nx = Math.max(2, Math.ceil(px1 - px0 - 1e-6) + 1), ny = Math.max(2, Math.ceil(py1 - py0 - 1e-6) + 1);
  const G = (x: number, y: number) => groundAt(grid, x, y);
  const h: number[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h.push(Math.round(G(px0 + i * step, py0 + j * step) * 100));
  const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
  const xe = px0 + (nx - 1) * step, ye = py0 + (ny - 1) * step;
  const rows = Array.from({ length: ny }, (_, j) => py0 + j * step), cols = Array.from({ length: nx }, (_, i) => px0 + i * step);
  return {
    x0: px0, y0: py0, step, nx, ny, h,
    slope: {
      w: rows.map((y) => r3(G(px0, y) - G(px0 + step, y))),
      e: rows.map((y) => r3(G(xe, y) - G(xe - step, y))),
      s: cols.map((x) => r3(G(x, py0) - G(x, py0 + step))),
      n: cols.map((x) => r3(G(x, ye) - G(x, ye - step))),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// twin.json

const num = (v: unknown) => Number(v);

/** A floor's build-ups for the viewer (#37): each one's layers top-down with their parts' names and
 *  their bottom and top relative to the floor's level, and the total. */
function twinBuildup(bs: BimBuildup[]): Obj[] {
  return bs.map((b) => {
    let top = 0;
    const layers = b.layers.map((l) => {
      const out = { name: l.name, thickness: l.thickness, material: l.material, object: l.object, top: pyRound(top, 4), bottom: pyRound(top - l.thickness, 4) };
      top -= l.thickness;
      return out;
    });
    return { id: b.id, label: b.label, ...(b.src ? { src: b.src } : {}), total: pyRound(-top, 4), layers };
  });
}

/** twin.json: name, build {id, at}, floors, lamps, rooms, motion, leaks, devices, power, grid, car,
 *  site, the house's other card data (`extra`), elements and walls. `rain`: the roof for rain as the
 *  roof builder gave it; left out (undefined), it is worked out from the house (rainRoof). */
export function makeTwin(house: House, floors: FloorBuild[],
                         extra: { rain?: Record<string, unknown> | null; build: { id: string; at: string }; context?: ContextBuilding[] }): Record<string, unknown> {
  const twin: Obj & { floors: Obj; lamps: unknown[]; rooms: unknown[]; motion: unknown[]; leaks: unknown[]; devices: Obj[]; power: unknown[] } = {
    name: house.name, build: extra.build, floors: {}, lamps: [], rooms: [], motion: [], leaks: [], devices: [], power: [],
  };
  for (const f of floors) {
    walk(f.objects.concat(f.exterior), (n) => {
      const x = n.extras;
      if (!x || !x.entity_id || !x.kind) return;
      const d: Obj = { entity: x.entity_id, kind: x.kind, floor: f.key, object: n.name };
      if (x.uid) d.uid = x.uid;
      if (x.presence) d.presence = x.presence;            // a car: shown while this tracker is home
      if (x.progress) { d.progress = x.progress; if (x.remaining) d.remaining = x.remaining; }   // a printer (#981)
      twin.devices.push(d);
    });
    const building = house.floors.find((h) => h.id === f.key)?.building;
    // #597 building, #603 frame (both additive): positions on a framed floor stay in the building's own metres
    twin.floors[f.key] = { name: floorName(house, f.key), z: f.z, ...(building ? { building } : {}), ...(f.frame ? { frame: { at: f.frame.at, rot: f.frame.rot } } : {}) };
    if (f.bim.buildup?.length) (twin.floors[f.key] as Obj).buildup = twinBuildup(f.bim.buildup);   // #37, additive
    for (const k of ['rooms', 'motion', 'leaks', 'power'] as const)
      for (const x of f.twin[k]) twin[k].push({ ...x, floor: f.key });
    twin.lamps.push(...f.twin.lamps);
    for (const k of ['locks', 'contacts'] as const) if (f.twin[k]) twin[k] = [...((twin[k] as Obj[] | undefined) ?? []), ...f.twin[k]!.map((x) => ({ ...x, floor: f.key }))];   // #970, additive
  }
  const own = floors.filter((f) => !house.floors.find((x) => x.id === f.key)?.building);   // not a detached building's (#122)
  const base = floors.length ? baseFloor(own.length ? own : floors) : null;
  const g = house.grid as Obj | null | undefined;
  if (g) {
    const grid: Obj = { sensor: g.sensor, box: ((g.at as unknown[]) ?? []).map(num), floor: g.floor ?? base?.key };
    for (const k of ['street', 'entry'])                 // where the feed comes in (default: straight from the north)
      if (g[k]) grid[k] = (g[k] as unknown[]).map(num);
    twin.grid = grid;
  }
  if (house.energy) {                                  // which sensors are the home's energy (#959), for the card: energySources(prefs, twin)
    const roofs = (house.site.roofs ?? []).flatMap((r) => (r.solar ?? []).map((p, k) => [`${r.name}.solar[${k}]`, p.src] as const));
    twin.energy = { ...house.energy, ...(house.energy.solar ? { solar: house.energy.solar.map((s) => ({ ...s, ...(s.roof ? { roof: roofs.find(([name]) => name === s.roof)?.[1] ?? s.roof } : {}) })) } : {}) };
  }
  const cameras = houseCameras(house, base?.key);     // #969, additive: only a house with a camera has it
  if (cameras.length) twin.cameras = cameras;
  if (house.car) twin.car = { ...house.car, floor: (house.car as Obj).floor ?? base?.key };
  const rain = extra.rain === undefined ? rainRoof(house, floors) : extra.rain;
  twin.site = makeSite(house, floors, rain, extra.context);
  for (const [k, v] of Object.entries(house.extra ?? {}))   // other card data the builder doesn't make (the mower ...)
    if (!(k in twin)) twin[k] = v;
  const bim: Record<string, BimFloor> = {};
  for (const f of floors) bim[f.key] = f.bim;
  if (house.installs?.length) twin.installs = house.installs;   // installation histories (#319): "bulb replaced 2026-03-02"
  const hid = exportHidden(house);   // only with `hidden_export: true`, never attachments (#268)
  if (hid) twin.hidden = hid;
  const elec = twinElectrical(house);   // wall-hosted points and circuits (#232); left out without any
  if (elec) twin.electrical = elec;
  const robots = robotsOf(house);   // mowers and vacuums that are followed (#948); left out without any
  if (robots.length) twin.robots = robots;
  const people = twinPeople(house);   // the sensors that say where somebody is (#967), never where; left out without any
  if (people) twin.people = people;
  twin.elements = insideAreas(makeElements(bim, house.language || 'en'), house);
  twin.walls = makeWalls(bim);
  return twin;
}
