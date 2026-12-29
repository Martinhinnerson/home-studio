import { deviceSymbols, DEVICE_SYMBOL_RADIUS } from './plan-devices.ts';
// Picking in the vector plan from the plan's own geometry (no meshes): walls and their openings from
// the house file, rooms, stairs and items from the normalized floor. Tolerance is in metres (the
// caller converts from screen pixels). Order: handles, then the active layer, then anything but rooms
// (the background), then shapes the pointer is inside, then by layer (an opening before its host wall, items before the room under
// them), then by distance. Hidden layers are never picked. Pure: tested in test/plan-pick.test.ts.

import type { Floor } from '../core/spec.ts';
import { floorSetting, floorWalls } from './edits.ts';
import { SYMBOL_R } from './electrical-mark.ts';
import { itemFootprint } from './plan-items.ts';
import { project, type P, type WallLine } from './snap.ts';

export const PLAN_LAYERS = ['walls', 'openings', 'rooms', 'items', 'stairs', 'devices', 'electrical'] as const;
export type PlanLayer = typeof PLAN_LAYERS[number];
const ORDER: PlanLayer[] = ['electrical', 'devices', 'openings', 'walls', 'items', 'stairs', 'rooms'];

/** An opening along its wall: a..b metres from the wall's `from`. */
export interface PlanOpening { wall: string; index: number; a: number; b: number; type: string }
export interface PlanScene { walls: WallLine[]; openings: PlanOpening[]; floor: Floor | null }

export interface PlanHit {
  back?: boolean;             // background, as a room is (a floor opening)
  layer: PlanLayer;
  d: number;                  // metres from the shape (0: inside)
  handle?: 'from' | 'to';     // a wall end handle
  src?: string;               // wall, room, stair
  uid?: string;               // item
  wall?: string;              // opening: its wall's src
  index?: number;             // opening: its index
  t?: number;                 // walls and openings: metres along the wall from `from`
  side?: number;              // walls and openings: signed distance from the centre line (+ left)
}

export interface PlanPickOptions {
  tol: number;
  hidden?: Iterable<PlanLayer>;
  active?: PlanLayer | null;
  only?: Iterable<PlanLayer>;
  handles?: Iterable<string>;   // wall srcs whose ends are handles
  /** how far from its middle a thing that is only a symbol (a listening place) is taken; for a finger or pen */
  reach?: number;
}

/** The plan's pickable shapes on floor fi (raw: the house file; floor: its normalized floor). `out`: the walls and
 *  openings that are not in the house as it is shown (#935). */
export function planScene(raw: any, floor: Floor | null, fi: number, out: (src: string) => boolean = () => false): PlanScene {
  const walls = floorWalls(raw, fi).filter((w) => !out(w.src));
  const openings: PlanOpening[] = [];
  const doorW = floorSetting(raw, fi, 'door_width', 0.9), windowW = floorSetting(raw, fi, 'window_width', 1.2);
  for (const w of walls) {
    const rw = raw?.floors?.[fi]?.walls?.[w.index];
    const ops = Array.isArray(rw) ? [] : rw?.openings ?? [];
    ops.forEach((op: any, index: number) => {
      if (!op || out(`${w.src}.openings[${index}]`)) return;
      const type = String(op.type ?? 'window');
      const width = Number(op.width ?? (type === 'door' ? doorW : type === 'open' ? 1.0 : windowW));
      const a = Number(op.offset ?? 0);
      if (Number.isFinite(a) && width > 0) openings.push({ wall: w.src, index, a, b: a + width, type });
    });
  }
  return { walls, openings, floor };
}

function rectDist(p: P, r: number[]): number {
  const [x0, x1] = [Math.min(r[0], r[2]), Math.max(r[0], r[2])], [y0, y1] = [Math.min(r[1], r[3]), Math.max(r[1], r[3])];
  return Math.hypot(Math.max(0, x0 - p[0], p[0] - x1), Math.max(0, y0 - p[1], p[1] - y1));
}

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1e-12;
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}

function polyDist(p: P, pts: P[]): number {
  let inside = false, d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    d = Math.min(d, segDist(p, pts[j], pts[i]));
  }
  return inside ? 0 : d;
}

/** Every shape within tol of p, best first. */
export function planPicks(scene: PlanScene, p: P, opts: PlanPickOptions): PlanHit[] {
  const hidden = new Set(opts.hidden ?? []);
  const only = opts.only ? new Set(opts.only) : null;
  const on = (l: PlanLayer) => !hidden.has(l) && (!only || only.has(l));
  const tol = Math.max(0, opts.tol);
  const hits: PlanHit[] = [];
  const add = (h: PlanHit) => { if (h.d <= tol) hits.push(h); };
  const byWall = new Map(scene.walls.map(w => [w.src, w]));
  if (on('walls')) {
    for (const src of opts.handles ?? []) {
      const w = byWall.get(src);
      if (w) for (const end of ['from', 'to'] as const) add({ layer: 'walls', handle: end, src, d: Math.hypot(p[0] - w[end][0], p[1] - w[end][1]), t: end === 'from' ? 0 : project(w.to, w).len });
    }
  }
  const across = (w: WallLine) => {
    const { t, d, len } = project(p, w);
    return { t, side: d, len, out: Math.max(0, Math.abs(d) - w.thickness / 2) };
  };
  if (on('walls')) for (const w of scene.walls) {
    const { t, side, len, out } = across(w);
    const along = Math.max(0, -w.thickness / 2 - t, t - len - w.thickness / 2);
    add({ layer: 'walls', src: w.src, d: Math.hypot(out, along), t, side });
  }
  if (on('openings')) for (const o of scene.openings) {
    const w = byWall.get(o.wall);
    if (!w) continue;
    const { t, side, out } = across(w);
    add({ layer: 'openings', wall: o.wall, index: o.index, src: o.wall, d: Math.hypot(out, Math.max(0, o.a - t, t - o.b)), t, side });
  }
  const f = scene.floor;
  // a point's symbol reaches from its wall face out into the room
  if (f && on('electrical')) for (const q of f.electrical ?? []) {
    const end: P = [q.at[0] + q.normal[0] * SYMBOL_R * 2.6, q.at[1] + q.normal[1] * SYMBOL_R * 2.6];
    add({ layer: 'electrical', src: q.src, d: Math.max(0, segDist(p, [q.at[0], q.at[1]], end) - SYMBOL_R) });
  }
  if (f && on('devices')) for (const symbol of deviceSymbols(f)) {
    const r = symbol.marker ? Math.max(DEVICE_SYMBOL_RADIUS, opts.reach ?? 0) : DEVICE_SYMBOL_RADIUS;
    for (const q of symbol.points) add({ layer: 'devices', uid: symbol.uid, src: symbol.src, d: Math.max(0, Math.hypot(p[0] - q[0], p[1] - q[1]) - r) });
  }
  if (f) for (const [layer, items] of [['items', f.furniture], ['devices', f.devices]] as const) for (const it of on(layer) ? items : []) {
    const fp = itemFootprint(it);
    if (!fp || !it.uid) continue;
    const a = (-fp.rot * Math.PI) / 180, dx = p[0] - fp.x, dy = p[1] - fp.y;
    const u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
    add({ layer, uid: it.uid, d: rectDist([u, v], [-fp.w / 2, -fp.d / 2, fp.w / 2, fp.d / 2]) });
  }
  // a railing of its own drawn on this floor's plan (#762, #847), before the stair it may stand on
  if (f && on('stairs')) for (const r of f.railings ?? []) {
    const pts = r.points as P[], n = r.closed ? pts.length : pts.length - 1;
    for (let k = 0; k < n; k++) add({ layer: 'stairs', uid: r.uid, d: Math.max(0, segDist(p, pts[k]!, pts[(k + 1) % pts.length]!) - 0.05) });
  }
  if (f && !only && !hidden.has('walls')) for (const b of f.blocks ?? []) if (b.chimney) add({ layer: 'stairs', src: b.src, d: polyDist(p, b.points as P[]) });   // a chimney through the floors (#859)
  if (f && on('stairs')) for (const s of f.stairs) add({ layer: 'stairs', src: s.src, d: rectDist(p, s.rect) });
  // a floor opening is background like the room it is cut in (#486): a near miss of a wall or a thing wins
  if (f && on('stairs')) for (const v of f.voids ?? []) add({ layer: 'stairs', src: v.src, d: Math.min(...v.rects.map(q => rectDist(p, q))), back: true });
  if (f && on('rooms')) for (const r of f.rooms) {
    const d = r.points?.length ? polyDist(p, r.points as P[]) : Math.min(...r.rects.map(q => rectDist(p, q)));
    if (Number.isFinite(d)) add({ layer: 'rooms', src: r.src, d });
  }
  const eps = 1e-9;
  // Rooms are the background: a near miss of a wall or an item beats the room the pointer is in.
  const key = (h: PlanHit) => [h.handle ? 0 : 1, opts.active && h.layer === opts.active ? 0 : 1,
    h.layer === 'rooms' || h.back ? 1 : 0, h.d <= eps ? 0 : 1, ORDER.indexOf(h.layer), h.d];
  return hits.sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });
}

export function planPick(scene: PlanScene, p: P, opts: PlanPickOptions): PlanHit | null {
  return planPicks(scene, p, opts)[0] ?? null;
}
