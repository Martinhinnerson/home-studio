// Where a made-up robot drives in Live's simulation (#949): over the free part of a lawn or a floor in stripes, round what
// stands in the way. Only for showing what following a robot looks like; a real one's way comes from Home Assistant.
import type { House, Item, P2, Rect, Room } from '../core/spec.ts';
import { toOwn, toSite } from '../core/frame.ts';
import { outdoorScene, floorScene, footprint, piecesAt, wallPieces, polySegDistance } from './clearance.ts';
import { inside } from '../core/room-repair.ts';

export interface Ground {
  /** May the robot's middle be here (the area's own metres)? */
  free(p: P2): boolean;
  /** Which part of it: a room's number; stripes finish one before the next. */
  part?(p: P2): number;
  box: Rect;
}

/** A way over all of the free ground that can be reached from `start`: stripes `gap` apart, joined by the shortest way
 *  round what is in between. Empty when there is nowhere to drive. `o.only`: stripes only there, the rest is driven through
 *  (#958); `o.end`: where it stops, when that is not where it began. */
export function coverPath(g: Ground, start: P2, gap: number, cell = 0.15, o: { only?: (p: P2) => boolean; end?: P2 } = {}): P2[] {
  const [x0, y0, x1, y1] = g.box, w = Math.ceil((x1 - x0) / cell), h = Math.ceil((y1 - y0) / cell);
  if (!(w > 1) || !(h > 1) || w * h > 400_000) return [];
  const at = (k: number): P2 => [x0 + (k % w + 0.5) * cell, y0 + (Math.floor(k / w) + 0.5) * cell];
  const free = new Uint8Array(w * h);
  let from = -1, near = Infinity, to = -1, nearEnd = Infinity;
  for (let k = 0; k < free.length; k++) {
    const p = at(k);
    if (!g.free(p)) continue;
    free[k] = 1;
    const d = Math.hypot(p[0] - start[0], p[1] - start[1]);
    if (d < near) { near = d; from = k; }
    const e = o.end ? Math.hypot(p[0] - o.end[0], p[1] - o.end[1]) : Infinity;
    if (e < nearEnd) { nearEnd = e; to = k; }
  }
  if (from < 0) return [];
  const steps = (k: number) => { const i = k % w, out: number[] = []; if (i) out.push(k - 1); if (i < w - 1) out.push(k + 1); if (k >= w) out.push(k - w); if (k < w * (h - 1)) out.push(k + w); return out; };
  // the cells between a and b, by the fewest steps; the search stops when `b` is reached (or nowhere is left)
  const back = new Int32Array(w * h);
  const flood = (a: number, b: number | null) => {
    back.fill(-1); back[a] = a;
    const queue = [a];
    for (let q = 0; q < queue.length && (b === null || back[b] === -1); q++) for (const n of steps(queue[q]!)) if (free[n] && back[n] === -1) { back[n] = queue[q]!; queue.push(n); }
  };
  const search = (a: number, b: number): number[] => {
    flood(a, b);
    if (back[b] === -1) return [];
    const out = [b];
    while (out[out.length - 1] !== a) out.push(back[out[out.length - 1]!]!);
    return out.reverse();
  };
  const clear = (a: P2, b: P2) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell / 2));
    for (let i = 0; i <= n; i++) { const c = Math.floor((a[0] + (b[0] - a[0]) * i / (n || 1) - x0) / cell), r = Math.floor((a[1] + (b[1] - a[1]) * i / (n || 1) - y0) / cell); if (!free[r * w + c]) return false; }
    return true;
  };
  const link = (a: number, b: number): P2[] => {
    if (clear(at(a), at(b))) return [at(b)];
    const cells = search(a, b).map(at), out: P2[] = [];
    let i = 0;
    while (i < cells.length - 1) { let j = cells.length - 1; while (j > i + 1 && !clear(cells[i]!, cells[j]!)) j--; out.push(cells[j]!); i = j; }
    return out;
  };
  // what can be reached at all
  flood(from, null);
  const reach = back.map((b) => (b === -1 ? 0 : 1));
  const every = Math.max(1, Math.round(gap / cell)), runs: { a: number; b: number; part: number; col: number }[] = [];
  for (let i = Math.floor(every / 2); i < w; i += every) {
    let a = -1;
    for (let j = 0; j <= h; j++) {
      const k = j * w + i, ok = j < h && reach[k] && (!o.only || o.only(at(k))) && (a < 0 || !g.part || g.part(at(k)) === g.part(at(a)));
      if (ok && a < 0) a = k;
      else if (!ok && a >= 0) {
        const b = (j - 1) * w + i;
        if (b - a >= w * 2) runs.push({ a, b, part: g.part?.(at(a)) ?? 0, col: i });
        a = j < h && reach[k] && (!o.only || o.only(at(k))) ? k : -1;
      }
    }
  }
  const path: P2[] = [at(from)];
  let here = from, part = -1;
  while (runs.length) {
    const p = at(here);
    let best = 0, cost = Infinity;
    runs.forEach((r, n) => {
      for (const e of [r.a, r.b]) { const q = at(e), c = Math.hypot(q[0] - p[0], q[1] - p[1]) + (part >= 0 && r.part !== part ? 100 : 0); if (c < cost - 1e-9) { cost = c; best = n; } }
    });
    const r = runs.splice(best, 1)[0]!, da = Math.hypot(at(r.a)[0] - p[0], at(r.a)[1] - p[1]), db = Math.hypot(at(r.b)[0] - p[0], at(r.b)[1] - p[1]);
    const [s, e] = da <= db ? [r.a, r.b] : [r.b, r.a];
    path.push(...link(here, s), at(e));
    here = e; part = r.part;
  }
  path.push(...link(here, to < 0 ? from : to));
  return path.filter((q, i) => !i || Math.hypot(q[0] - path[i - 1]![0], q[1] - path[i - 1]![1]) > 1e-6);
}

const boxOf = (ps: readonly P2[], grow: number): Rect => [Math.min(...ps.map((p) => p[0])) - grow, Math.min(...ps.map((p) => p[1])) - grow, Math.max(...ps.map((p) => p[0])) + grow, Math.max(...ps.map((p) => p[1])) + grow];
const within = (b: Rect, p: P2) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
/** Keeps `reach` metres from each of these shapes. */
function keepOff(shapes: readonly P2[][], reach: number): (p: P2) => boolean {
  const list = shapes.filter((s) => s.length > 2).map((s) => ({ s, b: boxOf(s, reach) }));
  return (p) => list.every(({ s, b }) => !within(b, p) || (!inside(p, s) && polySegDistance(s, p, p) >= reach));
}

const ring = (r: Rect): P2[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
const roomRings = (r: Room): P2[][] => (r.points && r.points.length > 2 ? [r.points] : r.rects.map(ring));

/** A vacuum on its floor: every room, round the furniture, through the doors. */
export function floorGround(house: House, floorId: string, self: string): Ground | null {
  const f = house.floors.find((x) => x.id === floorId);
  if (!f) return null;
  const rooms = f.rooms.flatMap((r, room) => roomRings(r).map((r) => ({ r, room, b: boxOf(r, 0.35) })));
  if (!rooms.length) return null;
  const reach = 0.19, low = floorScene(f).bodies.filter((b) => !b.covering && b.z0 < 0.12 && b.uid !== self).flatMap(footprint) as P2[][];
  const walls = piecesAt(wallPieces(f.walls), 0.05).map((p) => p.body) as P2[][];
  const off = keepOff([...low, ...walls], reach);
  const holes = keepOff(f.stairs.flatMap((s) => { const r = (s as { rect?: Rect }).rect; return r ? [ring(r)] : []; }), reach);
  const near = (p: P2) => rooms.some(({ r, b }) => within(b, p) && (inside(p, r) || polySegDistance(r, p, p) < 0.35));
  return { free: (p) => near(p) && off(p) && holes(p), part: (p) => rooms.find(({ r, b }) => within(b, p) && inside(p, r))?.room ?? -1, box: boxOf(rooms.flatMap(({ r }) => r), 0) };
}

/** A mower on the plot round its dock: the lawn there, round the house, trees and paving. */
export function gardenGround(house: House, at: P2, size = 16): Ground {
  const site = house.site, plot = site.plot, half = size / 2;
  const box: Rect = [Math.max(plot[0] + 0.6, at[0] - half), Math.max(plot[1] + 0.6, at[1] - half), Math.min(plot[2] - 0.6, at[0] + half), Math.min(plot[3] - 0.6, at[1] + half)];
  const rectOf = (it: Item) => (Array.isArray(it.rect) ? [ring(it.rect as Rect)] : []);
  const outdoor = site.outdoor.filter((it) => it.kind !== 'mower');
  const things = outdoorScene(outdoor).bodies.filter((b) => b.z0 < 0.4).flatMap(footprint) as P2[][];
  const areas = (site.features ?? []).filter((x) => x.shape === 'area'), lawns = areas.filter((x) => x.type === 'lawn').map((x) => x.points);
  const houses = house.floors.flatMap((f) => f.rooms.flatMap((r) => roomRings(r).map((o) => o.map((p) => toSite(f.frame, p)))));
  const off = keepOff([...things, ...outdoor.flatMap(rectOf), ...areas.filter((x) => x.type !== 'lawn').map((x) => x.points)], 0.35);
  const offHouse = keepOff([ring(site.footprint), ...houses], 0.6);
  const parcel = site.parcel?.outline;
  return { free: (p) => (!lawns.length || lawns.some((l) => inside(p, l))) && (!parcel || parcel.length < 3 || inside(p, parcel)) && off(p) && offHouse(p), box };
}

/** A robot's way over its ground, on the site. `trip` (#958): from where it stands now to chosen rooms (by their number on
 *  the floor; none: straight home) and back to its dock. */
export function robotWay(house: House, robot: { kind: 'mower' | 'vacuum'; id: string; floor: string; at: P2 }, trip?: { from: P2; rooms: number[] }): P2[] {
  if (robot.kind === 'mower' || robot.floor === 'site') return trip ? coverPath(gardenGround(house, robot.at), trip.from, 0.6, 0.2, { only: () => false, end: robot.at }) : coverPath(gardenGround(house, robot.at), robot.at, 0.6, 0.2);
  const f = house.floors.find((x) => x.id === robot.floor), g = floorGround(house, robot.floor, robot.id);
  if (g && trip) return coverPath(g, toOwn(f?.frame, trip.from), 0.3, 0.1, { only: (p) => trip.rooms.includes(g.part!(p)), end: toOwn(f?.frame, robot.at) }).map((p) => toSite(f?.frame, p));
  return g ? coverPath(g, toOwn(f?.frame, robot.at), 0.3, 0.1).map((p) => toSite(f?.frame, p)) : [];
}
