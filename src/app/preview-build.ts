// A provisional model for the editor while src/build.ts isn't wired up (and its fallback when a
// build fails): walls as boxes with gaps at their openings, split at the floor's cut like the real
// builder (below: role walls, capped; above: role wall_upper, upper 1), each face in its finish,
// window glass and closed door leaves, room floors as slabs, stairs, items as boxes, the ground
// and a simple roof. Same SceneNode tree and extras (role, upper, src, uid, floor) as build().

import type { Floor, House, Item, Wall } from '../core/spec.ts';
import { Materials, type Material } from '../geom/materials.ts';
import { Mesh, type V2, type V3 } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';

export interface PreviewResult {
  nodes: SceneNode[];
  floors: Map<string, string>;   // floor id -> a hash of what built it (to rebuild only what changed)
}

/** Build the house; floors whose input is unchanged reuse the node from `cache`. */
export function previewBuild(house: House, cache?: Map<string, { hash: string; node: SceneNode }>): SceneNode[] {
  const mats = new Materials(house.materials ?? {});
  const nodes: SceneNode[] = [];
  const key = JSON.stringify([house.defaults, house.materials, house.site.footprint]);
  house.floors.forEach((f, i) => {
    const hash = key + JSON.stringify(f);
    const hit = cache?.get(f.id);
    if (hit && hit.hash === hash) return void nodes.push(hit.node);
    const node = buildFloor(house, f, i, mats);
    cache?.set(f.id, { hash, node });
    nodes.push(node);
  });
  nodes.push(buildSite(house, mats));
  return nodes;
}

const safe = (mats: Materials, ref: string | null | undefined, fallback: string): Material => {
  try { return mats.get(ref ?? fallback); } catch { return mats.get(fallback); }
};

type Side = 'n' | 's' | 'e' | 'w';

/** The compass side a normal (nx, ny) faces. */
function compass(nx: number, ny: number): Side {
  return Math.abs(nx) > Math.abs(ny) ? (nx > 0 ? 'e' : 'w') : (ny > 0 ? 'n' : 's');
}

function wallFrame(w: Wall): { from: V2; to: V2; t: number } {
  if (w.line) return { from: w.line[0], to: w.line[1], t: w.line[2] };
  if (w.origin && w.length != null && w.angle != null) {
    const a = (w.angle * Math.PI) / 180;
    return { from: w.origin, to: [w.origin[0] + Math.cos(a) * w.length, w.origin[1] + Math.sin(a) * w.length], t: w.thickness ?? 0.12 };
  }
  const [x0, y0, x1, y1] = w.rect;
  return w.horiz ? { from: [x0, (y0 + y1) / 2], to: [x1, (y0 + y1) / 2], t: y1 - y0 } : { from: [(x0 + x1) / 2, y0], to: [(x0 + x1) / 2, y1], t: x1 - x0 };
}

/** A box in the wall's own frame (u along, v across, z up) with its own material per face. */
function wallBox(m: Mesh, u0: number, u1: number, v0: number, v1: number, z0: number, z1: number,
  mat: { left: Material; right: Material; end: Material; top: Material | null; bottom: Material | null }): void {
  if (u1 - u0 < 1e-4 || z1 - z0 < 1e-4) return;
  const p = (u: number, v: number, z: number): V3 => [u, v, z];
  if (mat.top) m.face([p(u0, v0, z1), p(u1, v0, z1), p(u1, v1, z1), p(u0, v1, z1)], mat.top);
  if (mat.bottom) m.face([p(u0, v0, z0), p(u0, v1, z0), p(u1, v1, z0), p(u1, v0, z0)], mat.bottom);
  m.face([p(u0, v0, z0), p(u1, v0, z0), p(u1, v0, z1), p(u0, v0, z1)], mat.right);    // -v
  m.face([p(u1, v1, z0), p(u0, v1, z0), p(u0, v1, z1), p(u1, v1, z1)], mat.left);     // +v
  m.face([p(u0, v1, z0), p(u0, v0, z0), p(u0, v0, z1), p(u0, v1, z1)], mat.end);
  m.face([p(u1, v0, z0), p(u1, v1, z0), p(u1, v1, z1), p(u1, v0, z1)], mat.end);
}

function buildWall(house: House, f: Floor, w: Wall, mats: Materials, centre: V2): SceneNode[] {
  const { from, to, t } = wallFrame(w);
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return [];
  const ux = dx / L, uy = dy / L;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const horiz = Math.abs(dy) < 1e-6, vert = Math.abs(dx) < 1e-6;
  // openings in the wall's own u (metres from `from`)
  const ops = w.ops.map((o) => {
    let a = o.a, b = o.b;
    if (horiz) [a, b] = [(o.a - from[0]) * ux, (o.b - from[0]) * ux];
    else if (vert) [a, b] = [(o.a - from[1]) * uy, (o.b - from[1]) * uy];
    return { ...o, a: Math.min(a, b), b: Math.max(a, b) };
  }).sort((p, q) => p.a - q.a);
  // faces: left (+v) and right (-v), their compass sides, which is outside
  const leftSide = compass(-uy, ux), rightSide = compass(uy, -ux);
  const midx = (from[0] + to[0]) / 2, midy = (from[1] + to[1]) / 2;
  const leftOut = w.out ? w.out === leftSide : ((-uy) * (midx - centre[0]) + ux * (midy - centre[1])) > 0;
  const finish = (w.finish ?? {}) as Record<string, string>;
  const inside = safe(mats, w.material, 'wall');
  const facade = w.outer && f.facade !== false ? safe(mats, w.facade ?? (f.facade as string), 'render') : inside;
  const faceMat = (side: Side, leftish: boolean, out: boolean): Material => {
    const own = finish[side] ?? finish[leftish ? 'left' : 'right'];
    if (own) return safe(mats, own, 'wall');
    return out && w.outer ? facade : inside;
  };
  const left = faceMat(leftSide, true, leftOut), right = faceMat(rightSide, false, !leftOut);
  const cap = safe(mats, 'wall_cap', 'grey');
  const height = w.outer && w.top != null ? w.top : f.height;
  const cut = Math.min(f.cut, height);
  const lower = new Mesh(), upper = new Mesh();
  const set = { left, right, end: inside, bottom: null };
  const piece = (u0: number, u1: number, z0: number, z1: number) => {
    if (z0 < cut) wallBox(lower, u0, u1, -t / 2, t / 2, z0, Math.min(z1, cut), { ...set, top: z1 <= cut ? inside : cap });
    if (z1 > cut) wallBox(upper, u0, u1, -t / 2, t / 2, Math.max(z0, cut), z1, { ...set, top: inside, bottom: z0 >= cut ? inside : null });
  };
  let u = -t / 2;
  const fills = new Mesh();
  for (const o of ops) {
    piece(u, o.a, 0, height);
    const sill = o.kind === 'window' ? (o.sill ?? f.sill) : 0;
    const head = Math.min(height, o.head ?? (o.kind === 'door' ? f.door_height : f.head));
    if (sill > 0) piece(o.a, o.b, 0, sill);
    piece(o.a, o.b, head, height);
    if (o.kind === 'window' && o.frame !== false) {
      fills.box(o.a, -0.01, o.b, 0.01, sill, head, safe(mats, 'glass', 'glass'));
      fills.box(o.a, -0.04, o.b, 0.04, sill - 0.03, sill, safe(mats, 'frame', 'white'));
    }
    if (o.kind === 'door') fills.box(o.a + 0.02, -0.02, o.b - 0.02, 0.02, 0, head - 0.01, safe(mats, w.outer ? 'door' : 'door_inner', 'white'));
    u = o.b;
  }
  piece(u, L + t / 2, 0, height);
  const base: Record<string, unknown> = { src: w.src };
  if (w.outer) base.shell = 1;
  const z = f.z;
  const out: SceneNode[] = [];
  const name = w.src.replace(/^.*\./, '');
  if (!lower.empty) out.push({ name: `Wall ${name}`, mesh: lower, loc: [from[0], from[1], z], rot: angle, extras: { ...base, role: 'walls' } });
  if (!upper.empty) out.push({ name: `Wall ${name} upper`, mesh: upper, loc: [from[0], from[1], z], rot: angle, extras: { ...base, role: 'wall_upper', upper: 1 } });
  if (!fills.empty) out.push({ name: `Openings ${name}`, mesh: fills, loc: [from[0], from[1], z], rot: angle, extras: { ...base, role: 'window' } });
  return out;
}

function buildItem(it: Item, z: number, mats: Materials, role: string): SceneNode | null {
  let cx: number, cy: number, w: number, d: number;
  if (Array.isArray(it.rect)) {
    [cx, cy, w, d] = [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2, Math.abs(it.rect[2] - it.rect[0]), Math.abs(it.rect[3] - it.rect[1])];
  } else if (Array.isArray(it.at)) {
    [cx, cy] = [Number(it.at[0]), Number(it.at[1])];
    const r = typeof it.r === 'number' ? it.r : null;
    w = it.size?.[0] ?? (r ? r * 2 : 0.5);
    d = it.size?.[1] ?? (r ? r * 2 : w);
  } else return null;
  const kind = String(it.kind ?? '');
  const isLamp = role === 'lamp';
  let h = it.size?.[2] ?? (typeof it.h === 'number' ? it.h : DEFAULT_H[it.type] ?? (isLamp ? 0.15 : 0.8));
  if (it.type === 'paving' && typeof it.h !== 'number') h = 0.03;
  let z0 = typeof it.z === 'number' ? it.z : (Array.isArray(it.at) && typeof it.at[2] === 'number' ? Number(it.at[2]) : 0);
  if (isLamp && typeof it.z !== 'number' && (kind === 'ceiling' || kind === 'spots' || kind === 'pendant' || kind === 'chandelier' || kind === 'crystal' || !kind)) z0 = 2.3;
  if (isLamp) { w = Math.min(w, 0.35); d = Math.min(d, 0.35); }
  const m = new Mesh();
  const mat = safe(mats, it.material ?? (isLamp ? 'shade' : DEFAULT_MAT[it.type]), 'grey');
  if (it.type === 'tree' || it.type === 'bush' || it.type === 'plant') {
    const r = typeof it.r === 'number' ? it.r : w / 2;
    const trunk = it.type === 'tree' ? (typeof it.trunk === 'number' ? it.trunk : 1.6) : 0;
    if (trunk) m.cyl(0, 0, 0.12, 0, trunk, safe(mats, 'trunk', 'grey'), 10);
    m.ball(0, 0, trunk + r * 0.9, r, safe(mats, it.material ?? 'leaves', 'grey'), it.type === 'tree' ? 1 : 0.8, 8, 12);
  } else if (it.type === 'pergola') {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.box(sx * w / 2 - 0.06 * sx, sy * d / 2 - 0.06 * sy, sx * w / 2, sy * d / 2, 0, h, mat);
    m.box(-w / 2, -d / 2, w / 2, d / 2, h, h + 0.12, mat);
  } else if (it.type === 'cylinder' || it.type === 'round_table' || isLamp) {
    m.cyl(0, 0, Math.max(w, d) / 2, 0, h, mat, 20);
  } else {
    m.box(-w / 2, -d / 2, w / 2, d / 2, 0, Math.max(0.01, h), mat);
  }
  return { name: String(it.name ?? it.type), mesh: m, loc: [cx, cy, z + z0], rot: Number(it.rot ?? 0),
    extras: { role, uid: it.uid, src: it.src, ...(it.entity ? { entity_id: it.entity } : {}), ...(kind ? { kind } : {}) } };
}

const DEFAULT_H: Record<string, number> = { sofa: 0.85, armchair: 0.85, bed: 0.5, table: 0.74, desk: 0.74, chair: 0.9, wardrobe: 2.1, bookcase: 1.9,
  sideboard: 0.8, kitchen: 0.9, island: 0.9, fridge: 1.85, rug: 0.01, tv: 0.6, toilet: 0.75, washbasin: 0.85, bathtub: 0.55, shower: 2.0, washer: 0.85,
  radiator: 0.6, car: 1.45, hedge: 1.2, fence: 1.2, shed: 2.1, water: 0.02, flowerbed: 0.1, planter: 0.4, mailbox: 1.1, lamppost: 3, pergola: 2.4, piano: 1.2 };
const DEFAULT_MAT: Record<string, string> = { sofa: 'fabric', armchair: 'fabric', bed: 'bedding', table: 'oak', desk: 'oak', chair: 'oak', wardrobe: 'white',
  bookcase: 'oak', kitchen: 'cabinet', island: 'cabinet', fridge: 'white', rug: 'rug', toilet: 'porcelain', washbasin: 'porcelain', bathtub: 'porcelain',
  washer: 'white', car: 'grey', hedge: 'hedge', water: 'water', flowerbed: 'soil', planter: 'timber', fence: 'fence', shed: 'boards', paving: 'slabs', pergola: 'timber' };

export function buildFloor(house: House, f: Floor, _index: number, mats: Materials): SceneNode {
  const objects: SceneNode[] = [];
  const fp = house.site.footprint;
  const centre: V2 = fp ? [(fp[0] + fp[2]) / 2, (fp[1] + fp[3]) / 2] : [0, 0];
  for (const w of f.walls) objects.push(...buildWall(house, f, w, mats, centre));
  for (const r of f.rooms) {
    if (r.floor === null) continue;
    const m = new Mesh();
    const mat = safe(mats, r.floor, 'wood_floor');
    if (r.points && r.points.length >= 3) m.slab(r.points as V2[], -0.02, 0.005, mat);
    else for (const [x0, y0, x1, y1] of r.rects) m.box(x0, y0, x1, y1, -0.02, 0.005, mat);
    objects.push({ name: `Floor ${r.name}`, mesh: m, loc: [0, 0, f.z], extras: { role: 'floor', src: r.src, room: r.key } });
  }
  for (const s of f.stairs) {
    const m = new Mesh();
    const [x0, y0, x1, y1] = s.rect;
    const rise = s.rise ?? f.height + 0.2;
    const n = s.steps ?? Math.max(2, Math.round(rise / 0.18));
    const mat = safe(mats, s.material, 'oak');
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n, top = ((i + 1) * rise) / n;
      if (s.up === 'n') m.box(x0, y0 + a * (y1 - y0), x1, y0 + b * (y1 - y0), top - 0.05, top, mat);
      else if (s.up === 's') m.box(x0, y1 - b * (y1 - y0), x1, y1 - a * (y1 - y0), top - 0.05, top, mat);
      else if (s.up === 'e') m.box(x0 + a * (x1 - x0), y0, x0 + b * (x1 - x0), y1, top - 0.05, top, mat);
      else m.box(x1 - b * (x1 - x0), y0, x1 - a * (x1 - x0), y1, top - 0.05, top, mat);
    }
    objects.push({ name: 'Stairs', mesh: m, loc: [0, 0, f.z], extras: { role: 'stairs', src: s.src, upper: 1 } });
  }
  for (const [list, role] of [[f.furniture, 'furniture'], [f.devices, 'furniture'], [f.lamps, 'lamp']] as [Item[], string][])
    for (const it of list) {
      const n = buildItem(it, f.z, mats, role);
      if (n) objects.push(n);
    }
  return { name: f.name, loc: [0, 0, 0], extras: { floor: f.id, floor_z: f.z }, children: objects };
}

export function buildSite(house: House, mats: Materials): SceneNode {
  const children: SceneNode[] = [];
  const [x0, y0, x1, y1] = house.site.plot;
  const g = house.site.grade;
  if (house.site.ground !== false) {
    const m = new Mesh();
    m.box(x0, y0, x1, y1, g - 0.1, g - 0.005, safe(mats, house.site.ground as string, 'grass'));
    children.push({ name: 'Ground', mesh: m, loc: [0, 0, 0], extras: { role: 'ground' } });
  }
  for (const it of house.site.outdoor) {
    const n = buildItem(it, g, mats, 'furniture');
    if (!n) continue;
    n.extras = { ...n.extras, role: 'ground_item' };
    // a pergola (a canopy, a carport) shows only in the outside view, like the roof
    if (it.type === 'pergola' && it.exterior !== false) n.extras.exterior = 1;
    children.push(n);
  }
  // a simple roof over the top floor's outer walls, only in the outside view
  const exterior: SceneNode[] = [];
  const top = house.floors[house.floors.length - 1];
  for (const r of house.site.roofs.length ? house.site.roofs : []) {
    const f = house.floors.find((x) => x.id === r.floor) ?? top;
    if (!f) continue;
    const outer = f.walls.filter((w) => w.outer);
    const rect = r.rect ?? (outer.length ? [Math.min(...outer.map((w) => w.rect[0])), Math.min(...outer.map((w) => w.rect[1])), Math.max(...outer.map((w) => w.rect[2])), Math.max(...outer.map((w) => w.rect[3]))] : null);
    if (!rect) continue;
    const o = r.overhang;
    const [a0, b0, a1, b1] = [rect[0] - o, rect[1] - o, rect[2] + o, rect[3] + o];
    const eave = f.z + (r.eave ?? (typeof f.ceiling === 'object' && f.ceiling?.knee != null ? f.ceiling.knee : f.height));
    const m = new Mesh();
    const mat = safe(mats, r.material, 'roof_tiles');
    if (r.type === 'flat') m.box(a0, b0, a1, b1, eave, eave + 0.25, mat);
    else {
      const alongX = (r.ridge ?? ((a1 - a0) >= (b1 - b0) ? 'x' : 'y')) === 'x';
      const half = alongX ? (b1 - b0) / 2 : (a1 - a0) / 2;
      const rise = Math.tan((r.pitch * Math.PI) / 180) * half;
      // a hip roof's ridge stops half the span short of each end
      const inset = r.type === 'hip' ? Math.min(half, (alongX ? a1 - a0 : b1 - b0) / 2 - 1e-3) : 0;
      const verts: V3[] = alongX
        ? [[a0, b0, eave], [a1, b0, eave], [a1, b1, eave], [a0, b1, eave], [a0 + inset, (b0 + b1) / 2, eave + rise], [a1 - inset, (b0 + b1) / 2, eave + rise]]
        : [[a0, b0, eave], [a1, b0, eave], [a1, b1, eave], [a0, b1, eave], [(a0 + a1) / 2, b0 + inset, eave + rise], [(a0 + a1) / 2, b1 - inset, eave + rise]];
      const faces = alongX ? [[0, 1, 5, 4], [2, 3, 4, 5], [3, 0, 4], [1, 2, 5]] : [[1, 2, 5, 4], [3, 0, 4, 5], [0, 1, 4], [2, 3, 5]];
      m.poly(verts, faces, mat);
    }
    exterior.push({ name: r.name, mesh: m, loc: [0, 0, 0], extras: { role: 'roof', src: r.src, exterior: 1 } });
  }
  if (exterior.length) children.push({ name: 'Exterior', extras: { exterior: 1 }, children: exterior });
  return { name: 'Site', loc: [0, 0, 0], extras: { site: 1 }, children };
}
