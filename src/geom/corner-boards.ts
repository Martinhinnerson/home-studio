// Corner boards (#885): where they stand on a floor's facade, and how high. Worked out from the walls each time, so they
// follow when one moves. The house file's side of it (which walls have them, in what) is core/corner-boards.ts.
//
// - An outer corner has two boards, one on each wall, meeting in a mitre at whatever angle the walls have.
// - An inner corner has one batten, 4.5 cm: the panel's ends need a cover there, and two full boards facing each other
//   in a nook would look like a door frame. Only where both walls have boards.
// - Each floor has its piece, as high as its facade, so the pieces of a building stand in one line from the plinth to
//   the eaves; the top one goes on up under a gable's slope.
// - None on a curved wall (its boards would have to be bent; the straight wall beside it has its own), none where
//   walls turn less than 20 degrees, and none along what stands against the corner: a wing or another building, with
//   its roof, or a porch roof. Over a lower wing the boards go on from its roof.
// - Beside a window or door nearer the corner than the board is wide, the board is narrower.
import type { Floor, House, P2, Rect, Roof, Side, Wall } from '../core/spec.ts';
import { houseParapets, parapetOver } from './parapet.ts';
import { toOwn, toSite } from '../core/frame.ts';
import { arcFrame, arcPoint, flatWalls, wallEnds } from './arc.ts';
import { analyzeWalls } from './wall-graph.ts';
import { openingSpan, wallFrame } from './openings.ts';
import { ceilingOf, outerBox, roofFloor } from './site.ts';
import { roofFaces } from './roof.ts';
import { zAt } from './roof-faces.ts';
import { inside } from './site-shape.ts';
import { wallAxis } from '../core/electrical.ts';
import { isBoards } from '../core/corner-boards.ts';
import type { Mesh, V3 } from './mesh.ts';
import type { Material } from './materials.ts';

/** The facade's thickness outside the wall (floor.ts clad()). */
export const SKIN = 0.04;
/** The boards' own: 22 mm, as the 22 x 120 stock they are. */
export const BOARD = 0.022;
/** An inner corner's batten, on each wall. */
export const INNER = 0.045;
const HAIR = 0.003, MIN_TURN = 20, MIN_HIGH = 0.15, MIN_WIDE = 0.03;

export interface CornerBoard {
  /** the wall it is on (the first of the two for an inner corner's batten) */
  src: string;
  kind: 'outer' | 'inner';
  material: string;
  /** seen from in front of its wall, metres; `stock`: of the board it is cut from, when an opening made it narrower */
  width: number; stock: number;
  /** its outline in plan, counter-clockwise, in the floor's own coordinates */
  base: P2[];
  /** from here up, above the floor, to a height at each point of `base` */
  z0: number; top: number[];
  /** the piece over the facade, up to a gable's slope */
  gable?: true;
}

interface End { wall: number; p: P2; d: P2; n: P2; t: number }
const add = (p: P2, v: P2, k: number): P2 => [p[0] + v[0] * k, p[1] + v[1] * k];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];

const SIDES: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
/** The side of an outer wall its facade is on, at its start (0) or end (1): the same choice floor.ts clad() and diagonal() make. */
function outward(w: Wall, box: Rect, e: 0 | 1): P2 {
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  if (w.angle == null) {
    const [x0, y0, x1, y1] = w.rect;
    return SIDES[w.out ?? (w.horiz ? ((y0 + y1) / 2 > cy ? 'n' : 's') : ((x0 + x1) / 2 > cx ? 'e' : 'w'))];
  }
  const r = (w.angle * Math.PI) / 180, L = w.arc?.length ?? w.length!, m = w.arc ? arcPoint(w.arc, L / 2) : add(w.origin!, [Math.cos(r), Math.sin(r)], L / 2);
  let left = (cx - m[0]) * -Math.sin(r) + (cy - m[1]) * Math.cos(r) <= 0;
  if (w.arc && w.out) left = dot(arcFrame(w.arc, L / 2).left, SIDES[w.out]) > 0;
  const n = w.arc ? arcFrame(w.arc, e ? L : 0).left : ([-Math.sin(r), Math.cos(r)] as P2);
  return left ? n : [-n[0], -n[1]];
}

/** Where the faces of two walls meet, `off` outside each wall's own face. */
function meet(a: End, b: End, off: number): P2 | null {
  const p = add(a.p, a.n, a.t / 2 + off), q = add(b.p, b.n, b.t / 2 + off), c = a.d[0] * b.d[1] - a.d[1] * b.d[0];
  if (Math.abs(c) < 1e-6) return null;
  return add(p, a.d, ((q[0] - p[0]) * b.d[1] - (q[1] - p[1]) * b.d[0]) / c);
}
const ccw = (q: P2[]): P2[] => (q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]!; return s + p[0] * r[1] - r[0] * p[1]; }, 0) < 0 ? [...q].reverse() : q);
const grown = (r: readonly number[], k: number): Rect => [r[0]! - k, r[1]! - k, r[2]! + k, r[3]! + k];
const within = (p: P2, r: readonly number[]) => p[0] > r[0]! && p[0] < r[2]! && p[1] > r[1]! && p[1] < r[3]!;

type Range = [number, number];
/** z0..z1 without what is taken, leaving out bits too short to be a board. */
function free(z0: number, z1: number, taken: Range[]): Range[] {
  let out: Range[] = [[z0, z1]];
  for (const [a, b] of taken) out = out.flatMap(([p, q]): Range[] => (b <= p || a >= q ? [[p, q]] : [[p, Math.min(q, a)], [Math.max(p, b), q]]));
  return out.filter(([p, q]) => q - p >= MIN_HIGH);
}

/** What a floor's walls, seen at `p` (its own coordinates), take of the ground: a room or a wall with its facade. */
function covers(f: Floor, p: P2): boolean {
  if (f.rooms.some((r) => (r.points?.length ? inside(p, r.points as never) : r.rects.some((q) => within(p, q))))) return true;
  return flatWalls(f.walls).some((w) => {
    const { origin: o, u, length: l, thickness: t } = wallAxis(w), v: P2 = [p[0] - o[0], p[1] - o[1]], k = w.outer && f.facade ? SKIN : 0;
    return Math.abs(v[0] * -u[1] + v[1] * u[0]) < t / 2 + k && dot(v, u as P2) > -t / 2 - k && dot(v, u as P2) < l + t / 2 + k;
  });
}

interface Over { roof: Roof; floor: Floor; rect: Rect; faces: ReturnType<typeof roofFaces> }
/** A roof's underside at `p`, above the zero of heights; null beside it. */
function under(o: Over, p: P2): number | null {
  const hit = o.faces.filter((f) => inside(p, f.poly as never));
  return hit.length ? Math.min(...hit.map((f) => zAt(f.plane, p[0], p[1]))) : null;
}

/** The corner boards of floor `i`. `skinTop`: how high its facade goes (floorOptions). */
export function cornerBoards(house: House, i: number, skinTop: number): CornerBoard[] {
  const f = house.floors[i]!, out: CornerBoard[] = [];
  if (!f.facade || !f.walls.some((w) => w.corners)) return out;
  const box = outerBox(f)!, ceil = ceilingOf(f, house)?.ceil;
  const roofs: Over[] = (house.site.roofs ?? []).flatMap((roof) => {
    const floor = roofFloor(roof, house), rect = floor && (roof.rect ?? outerBox(floor));
    if (!floor || !rect) return [];
    // each on its own: where it runs into another is not needed here
    const alone = { ...house, site: { ...house.site, roofs: [{ ...roof, joins: undefined, dormers: [], windows: [] }] } } as unknown as House;
    try { return [{ roof, floor, rect: rect as Rect, faces: roofFaces(alone) }]; } catch { return []; }
  });

  // --- the walls' ends, each looking along its wall away from the corner ---
  const skin = f.walls.map((w) => w.outer);
  const endOf = (k: number, node: P2): End => {
    const w = f.walls[k]!, both = wallEnds(w), e = Math.hypot(both[0][0][0] - node[0], both[0][0][1] - node[1]) <= Math.hypot(both[1][0][0] - node[0], both[1][0][1] - node[1]) ? 0 : 1, [p, back] = both[e], d: P2 = [-back[0], -back[1]], n = outward(w, box, e);
    return { wall: k, p: p as P2, d, n, t: w.arc || w.angle != null ? w.thickness! : w.horiz ? w.rect[3] - w.rect[1] : w.rect[2] - w.rect[0] };
  };
  const graph = analyzeWalls(f.walls), pairs: [End, End][] = [];
  for (const node of graph.nodes) {
    const ends = node.ends.filter((x) => skin[x.wall.index] && graph.segments[x.wall.index]!.length > 0.05).map((x) => endOf(x.wall.index, node.at));
    ends.forEach((a, k) => ends.slice(k + 1).forEach((b) => { if (a.wall !== b.wall) pairs.push([a, b]); }));
  }
  for (const t of graph.tJunctions) {
    if (!skin[t.stem.index] || !skin[t.host.index] || f.walls[t.host.index]!.arc) continue;
    const stem = endOf(t.stem.index, t.at), host = endOf(t.host.index, t.at);
    for (const s of [1, -1]) pairs.push([stem, { ...host, p: t.at, d: [host.d[0] * s, host.d[1] * s] }]);
  }

  // --- what stands against a corner: heights above this floor ---
  const takenAt = (p: P2, own: P2): Range[] => {
    const site = toSite(f.frame, p), home = toSite(f.frame, own), taken: Range[] = [];
    for (const g of house.floors) {
      if (!covers(g, toOwn(g.frame, site))) continue;
      if (g === f) return [[-Infinity, Infinity]];
      taken.push([g.z - f.z, g.z + g.height - f.z]);
    }
    for (const o of roofs) {
      const q = toOwn(o.floor.frame, site);
      if (within(toOwn(o.floor.frame, home), grown(o.rect, 0.05))) continue;      // the roof over this very corner
      const z = under(o, q);
      if (z === null) continue;
      // the gable or loft between a wing's walls and its roof goes with them
      const from = o.floor !== f && covers(o.floor, q) ? Math.min(z, o.floor.z + o.floor.height) : z;
      taken.push([from - f.z, z + 0.2 - f.z]);
    }
    return taken;
  };

  // --- up to the slope over a gable's corner, where no floor stands on this one ---
  const overAt = (p: P2, own: P2): number | null => {
    if (ceil) return null;
    for (const o of roofs) {
      if (o.floor !== f || !within(own, grown(o.rect, 0.05))) continue;
      if ((o.roof.eave ?? f.height) > skinTop + 0.02) continue;
      if (o.roof.gables && o.roof.gables !== f.facade && !isBoards(o.roof.gables, house.materials)) continue;
      const [x0, y0, x1, y1] = o.rect, z = under(o, [Math.max(x0 + 1e-6, Math.min(x1 - 1e-6, p[0])), Math.max(y0 + 1e-6, Math.min(y1 - 1e-6, p[1]))]);
      if (z !== null) return z - f.z;
    }
    return null;
  };

  const bottom = Math.max(0, Number(f.facade_from ?? 0));
  const parapets = (house.site.roofs ?? []).some((r) => r.parapet) ? houseParapets(house).filter((p) => p.floor === f) : [];
  /** `p`: the walls' corner; under a parapet the boards go on up it (#881) */
  const topOf = (w: Wall, p: P2) => Math.max(w.top != null ? Math.max(f.height, Number(w.top)) : Math.max(skinTop, f.height), ...parapets.map((o) => parapetOver(o.shape, w.src, p) ?? 0));

  for (const [a, b] of pairs) {
    const turn = 180 - Math.acos(Math.max(-1, Math.min(1, dot(a.d, b.d)))) * 180 / Math.PI;
    if (turn < MIN_TURN || turn > 150) continue;
    const s1 = dot(a.n, b.d), s2 = dot(b.n, a.d), outer = s1 < 0 && s2 < 0;
    if (!outer && !(s1 > 0 && s2 > 0)) continue;       // their facades look different ways round: no corner outside
    const at = (k: number) => meet(a, b, k)!;
    const mid: P2 = [a.d[0] + b.d[0], a.d[1] + b.d[1]], home = add(at(0), mid, outer ? 0.4 : -0.4);
    const A = f.walls[a.wall]!, B = f.walls[b.wall]!;
    const has = (w: Wall) => !!w.corners && !w.arc;
    if (!outer) {
      if (!has(A) || !has(B)) continue;
      const C = at(SKIN - HAIR), s = INNER + HAIR, base = ccw([C, add(C, a.d, s), add(add(C, a.d, s), b.d, s), add(C, b.d, s)]);
      if ([a, b].some((e) => nearest(f, e, at(SKIN)).some((o) => o.from < INNER))) continue;
      const z1 = Math.min(topOf(A, at(0)), topOf(B, at(0)));
      for (const [z0, z] of free(bottom, z1, takenAt(add(at(SKIN), mid, INNER + 0.03), home)))
        push({ src: A.src, kind: 'inner', material: A.corners!.material, width: INNER, stock: INNER, base, z0, top: base.map((p) => (ceil ? Math.min(z, ceil(...p)) : z)) });
      continue;
    }
    const M = at(SKIN + BOARD), past = -dot([M[0] - at(SKIN)[0], M[1] - at(SKIN)[1]], a.d);
    const beside = [a, b].flatMap((e) => takenAt(add(add(M, e.d, 0.1), e.n, 0.05), home));
    for (const e of [a, b]) {
      const w = f.walls[e.wall]!;
      if (!has(w)) continue;
      const { material, width } = w.corners!, z1 = topOf(w, at(0)), near = nearest(f, e, at(SKIN)).filter((o) => o.from < width - past);
      const quad = (wide: number, back: number): P2[] => { const q = add(M, e.d, wide); return ccw([at(back), M, q, add(q, e.n, back - SKIN - BOARD)]); };
      for (const [lo, hi] of free(bottom, z1, beside)) {
        const cuts = [lo, ...new Set(near.flatMap((o) => [o.z0, o.z1]).filter((z) => z > lo + 1e-4 && z < hi - 1e-4))].sort((p, q) => p - q).concat(hi);
        for (let k = 0; k + 1 < cuts.length; k++) {
          const z = (cuts[k]! + cuts[k + 1]!) / 2, wide = Math.min(width, ...near.filter((o) => o.z0 < z && z < o.z1).map((o) => o.from + past));
          if (wide < MIN_WIDE) continue;
          const base = quad(wide, SKIN - HAIR);
          push({ src: w.src, kind: 'outer', material, width: wide, stock: width, base, z0: cuts[k]!, top: base.map((p) => (ceil ? Math.min(cuts[k + 1]!, ceil(...p)) : cuts[k + 1]!)) });
        }
      }
      // the gable's wall stands behind the facade under it: this piece reaches in to it
      if (w.top == null && !parapets.length) {
        const base = quad(width, -HAIR), top = base.map((p) => Math.max(z1, overAt(p, home) ?? z1));
        if (Math.max(...top) > z1 + 0.005 && !beside.some(([p, q]) => p < z1 + 0.01 && q > z1 + 0.01)) push({ src: w.src, kind: 'outer', material, width, stock: width, base, z0: z1, top, gable: true });
      }
    }
  }
  return out;
  function push(b: CornerBoard) { if (Math.max(...b.top) > b.z0 + 0.005) out.push(b); }
}

/** The openings of an end's wall: how far each starts from the corner `c` along the wall, and its heights. */
function nearest(f: Floor, e: End, c: P2): { from: number; z0: number; z1: number }[] {
  const w = f.walls[e.wall]!, fr = wallFrame(w, e.wall), start = dot([c[0] - fr.seg.a[0], c[1] - fr.seg.a[1]], fr.seg.dir), s = Math.sign(dot(e.d, fr.seg.dir)) || 1;
  return w.ops.flatMap((o) => {
    const sp = openingSpan(fr, o), from = s > 0 ? sp.from - start : start - sp.to, to = s > 0 ? sp.to - start : start - sp.from;
    if (to < 0) return [];
    return [{ from, z0: o.kind === 'door' ? 0 : o.sill ?? (o.kind === 'window' ? f.sill : 0), z1: o.head ?? (o.kind === 'open' ? f.height : f.head) }];
  });
}

/** A board as a solid from z0 (or `from`) to its top, no higher than `to`; `cap`: the material of a flat cut. */
export function boardSolid(mesh: Mesh, b: CornerBoard, m: Material, from = -Infinity, to = Infinity, cap?: Material): void {
  const z0 = Math.max(b.z0, from), top = b.top.map((z) => Math.max(z0, Math.min(z, to))), n = b.base.length;
  if (Math.max(...top) - z0 < 1e-4) return;
  const lo = b.base.map(([x, y]) => [x, y, z0] as V3), hi = b.base.map(([x, y], k) => [x, y, top[k]!] as V3);
  mesh.surface([...lo].reverse(), [lo.map((_, k) => k)], m);
  b.base.forEach((_, k) => {
    const j = (k + 1) % n, up = [top[k]! > z0 + 1e-6, top[j]! > z0 + 1e-6];
    if (!up[0] && !up[1]) return;
    mesh.surface([lo[k]!, lo[j]!, ...(up[1] ? [hi[j]!] : []), ...(up[0] ? [hi[k]!] : [])], [[...Array(2 + Number(up[0]) + Number(up[1])).keys()]], m);
  });
  const flat = top.every((z) => Math.abs(z - top[0]!) < 1e-6), roof = cap && flat && Number.isFinite(to) && Math.abs(top[0]! - to) < 1e-6 ? cap : m;
  // a sloping top need not be flat: in triangles
  mesh.surface(hi, flat ? [hi.map((_, k) => k)] : Array.from({ length: n - 2 }, (_, k) => [0, k + 1, k + 2]), roof);
}
