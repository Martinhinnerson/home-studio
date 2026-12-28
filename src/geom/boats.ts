// The boats (#852): a sport boat with a windscreen and stern drive, and a small open motorboat with an outboard.
// Each is drawn at its usual size and stretched to the item's `size`, which is the whole boat over all (with its bathing
// platform or motor). Bow towards +y at rot 0, starboard to +x, the underside of the keel at z 0.
//
// A boat whose middle lies in drawn water floats: build.ts puts it at its waterline (`afloatAt`), and it is built with
// `afloat: true`, its motor down below the keel. On land it stands on its keel, with the motor tilted up.

import { Mesh, cross, sub, type V2, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';
import type { B } from './furniture-shapes.ts';
import type { Item } from '../core/spec.ts';

/** Usual sizes over all, how deep the hull lies in the water (without its motor), and the plan's outline. */
export const BOATS: Record<string, { size: V3; draft: number }> = {
  sport_boat: { size: [2.24, 5.5, 1.5], draft: 0.38 },
  small_motorboat: { size: [1.75, 4.8, 1.2], draft: 0.17 },
};

export const isBoat = (it: { type?: unknown; model?: unknown }): boolean => typeof it.type === 'string' && Object.hasOwn(BOATS, it.type) && !it.model;

/** The size a boat is drawn at; a height the file leaves out follows the length. */
export function boatSize(it: { type?: unknown; size?: unknown }): V3 {
  const own = BOATS[String(it.type)].size, s = (Array.isArray(it.size) ? it.size : []).map(Number);
  const w = s[0] || own[0], d = s[1] || own[1];
  return [w, d, s[2] || own[2] * d / own[1]];
}

/** How far its keel is under the water, metres. */
export const boatDraft = (it: { type?: unknown; size?: unknown }): number => BOATS[String(it.type)].draft * boatSize(it)[2] / BOATS[String(it.type)].size[2];

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A hull's lines: along it `u` runs from the transom (0) to the stem (1). */
interface Lines {
  y0: number; y1: number;                 // the transom and the stem
  sheer: (u: number) => V2;               // half beam and height of the hull's upper edge
  chine: (u: number) => V2;
  keel: (u: number) => number;
  flare: (u: number) => number;           // the side's curve between them: under 1 round, over 1 hollow
}

function lines(o: { y0: number; y1: number; beam: number; aft: number; full: number; sheer: [number, number]; chine: number; rise: number; dead: [number, number] }): Lines {
  const sheerZ = (u: number) => o.sheer[0] + (o.sheer[1] - o.sheer[0]) * u ** 1.7;
  const keel = (u: number) => sheerZ(1) * clamp((u - o.rise) / (1 - o.rise)) ** 2.1;
  return {
    y0: o.y0, y1: o.y1, keel,
    sheer: (u) => {
      const s = clamp((u - 0.4) / 0.6), t = clamp(1 - u / 0.4);
      return [o.beam * (1 - s ** o.full) ** 0.68 * lerp(1, o.aft, t * t), sheerZ(u)];
    },
    chine: (u) => {
      const s = clamp((u - 0.25) / 0.75), x = o.chine * (1 - s ** 2.1) * lerp(1, o.aft, clamp(1 - u / 0.25) ** 2);
      const dead = lerp(o.dead[0], o.dead[1], s ** 1.6) * Math.PI / 180;
      return [x, Math.min(sheerZ(u), keel(u) + x * Math.tan(dead))];
    },
    flare: (u) => 0.75 + 0.75 * u,
  };
}

const uAt = (L: Lines, y: number) => (y - L.y0) / (L.y1 - L.y0);
/** The side at part `f` of its height from the chine (0) to the sheer (1). */
function side(L: Lines, u: number, f: number, out = 0): V3 {
  const [c, zc] = L.chine(u), [b, zs] = L.sheer(u);
  return [lerp(c, b, f ** L.flare(u)) + (b > 0.02 ? out : 0), lerp(L.y0, L.y1, u), lerp(zc, zs, f)];
}
/** The hull's half width at a height. */
function widthAt(L: Lines, u: number, z: number): number {
  const [c, zc] = L.chine(u), [b, zs] = L.sheer(u), k = L.keel(u);
  if (z <= zc) return zc > k ? c * clamp((z - k) / (zc - k)) : 0;
  return lerp(c, b, clamp((z - zc) / (zs - zc)) ** L.flare(u));
}

/** A surface through rows of points, smooth both ways: grid[i] runs along the boat, grid[i][j] across. It faces the way
 *  a step along crossed with a step across points; `flip` turns it round. */
function skin(mesh: Mesh, grid: V3[][], paint: (j: number) => Material, flip = false): void {
  const nrm: V3[][] = grid.map((r) => r.map(() => [0, 0, 0] as V3)), quads: [number, number][] = [];
  for (let i = 0; i + 1 < grid.length; i++) for (let j = 0; j + 1 < grid[i].length; j++) {
    const n = cross(sub(grid[i + 1][j + 1], grid[i][j]), sub(grid[i][j + 1], grid[i + 1][j]));
    if (Math.hypot(...n) < 1e-9) continue;
    quads.push([i, j]);
    for (const [a, b] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) for (let k = 0; k < 3; k++) nrm[a][b][k] += flip ? -n[k] : n[k];
  }
  const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const tri = (m: Material, ...at: [number, number][]) => {
    const p = (flip ? [at[0], at[2], at[1]] : at).map(([i, j]) => grid[i][j]) as V3[], n = (flip ? [at[0], at[2], at[1]] : at).map(([i, j]) => unit(nrm[i][j])) as [V3, V3, V3];
    if (Math.hypot(...cross(sub(p[1], p[0]), sub(p[2], p[0]))) > 1e-8) mesh.tri(p[0], p[1], p[2], m, n);
  };
  for (const [i, j] of quads) { tri(paint(j), [i, j], [i + 1, j], [i + 1, j + 1]); tri(paint(j), [i, j], [i + 1, j + 1], [i, j + 1]); }
}

/** A flat face turned so that it looks towards `to`. */
function facing(mesh: Mesh, pts: V3[], to: V3, m: Material): void {
  const p = pts.filter((q, i) => { const r = pts[(i + 1) % pts.length]; return Math.hypot(q[0] - r[0], q[1] - r[1], q[2] - r[2]) > 1e-6; });
  if (p.length < 3) return;
  let n: V3 = [0, 0, 0];
  for (let i = 1; i + 1 < p.length; i++) { const c = cross(sub(p[i], p[0]), sub(p[i + 1], p[0])); n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]]; }
  mesh.face(n[0] * to[0] + n[1] * to[1] + n[2] * to[2] < 0 ? p.reverse() : p, m);
}

/** A rod through points, `seg` sides, with closed ends. */
function rod(mesh: Mesh, pts: V3[], r: number, m: Material, seg = 6, closed = false): void {
  const n = pts.length, unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const rings = pts.map((p, i) => {
    const d = unit(sub(closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)], closed ? pts[(i + n - 1) % n] : pts[Math.max(0, i - 1)]));
    const a = unit(cross(d, Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), b = cross(d, a);
    return Array.from({ length: seg }, (_, k) => {
      const t = k / seg * Math.PI * 2, nv = [0, 1, 2].map((q) => a[q] * Math.cos(t) + b[q] * Math.sin(t)) as V3;
      return { p: [0, 1, 2].map((q) => p[q] + nv[q] * r) as V3, n: nv };
    });
  });
  for (let i = 0; i < (closed ? n : n - 1); i++) for (let k = 0; k < seg; k++) {
    const A = rings[i][k], C = rings[i][(k + 1) % seg], D = rings[(i + 1) % n][k], E = rings[(i + 1) % n][(k + 1) % seg];
    mesh.tri(A.p, C.p, E.p, m, [A.n, C.n, E.n]); mesh.tri(A.p, E.p, D.p, m, [A.n, E.n, D.n]);
  }
  if (closed) return;
  mesh.face(rings[0].map((v) => v.p).reverse(), m);
  mesh.face(rings[n - 1].map((v) => v.p), m);
}

/** A body of rounded-off rings laid on each other: each [z, middle y, half width, half length]. */
function stack(mesh: Mesh, x: number, rings: [number, number, number, number][], m: Material, seg = 12, power = 0.6): void {
  const pow = (v: number) => Math.sign(v) * Math.abs(v) ** power;
  const grid = rings.map(([z, y, hw, hl]) => Array.from({ length: seg + 1 }, (_, k) => {
    const a = (k % seg) / seg * Math.PI * 2;
    return [x + pow(Math.cos(a)) * hw, y + pow(Math.sin(a)) * hl, z] as V3;
  }));
  skin(mesh, grid, () => m, true);
  mesh.face(grid[grid.length - 1].slice(0, seg), m);
  mesh.face(grid[0].slice(0, seg).reverse(), m);
}

/** A cushion: a box whose upper edges are taken off. */
function pad(mesh: Mesh, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: Material, e = 0.03): void {
  const ring = (d: number, z: number): V3[] => [[x0 + d, y0 + d, z], [x1 - d, y0 + d, z], [x1 - d, y1 - d, z], [x0 + d, y1 - d, z]];
  const v = [...ring(0, z0), ...ring(0, z1 - e), ...ring(e, z1)], f: number[][] = [[3, 2, 1, 0], [8, 9, 10, 11]];
  for (const o of [0, 4]) for (let k = 0; k < 4; k++) f.push([o + k, o + (k + 1) % 4, o + 4 + (k + 1) % 4, o + 4 + k]);
  mesh.poly(v, f, m);
}

/** A steering wheel facing aft, leaning forward. */
function wheel(mesh: Mesh, x: number, y: number, z: number, r: number, m: Material, hub: Material): void {
  const at = (a: number, k: number): V3 => [x + Math.cos(a) * r * k, y + Math.sin(a) * r * k * 0.42, z + Math.sin(a) * r * k * 0.91];
  rod(mesh, Array.from({ length: 12 }, (_, i) => at(i / 12 * Math.PI * 2, 1)), 0.015, m, 5, true);
  for (const a of [Math.PI * 0.5, Math.PI * 1.17, Math.PI * 1.83]) rod(mesh, [at(a, 0), at(a, 1)], 0.012, hub, 4);
  rod(mesh, [[x, y - 0.015, z], [x, y + 0.13, z - 0.07]], 0.03, hub, 6);
}

function cleat(mesh: Mesh, x: number, y: number, z: number, m: Material): void {
  mesh.box(x - 0.012, y - 0.03, x + 0.012, y + 0.03, z - 0.005, z + 0.03, m);
  mesh.box(x - 0.012, y - 0.085, x + 0.012, y + 0.085, z + 0.03, z + 0.05, m);
}

/** A propeller behind (x, y, z), its shaft along y. */
function propeller(mesh: Mesh, y: number, z: number, r: number, m: Material): void {
  rod(mesh, [[0, y + 0.05, z], [0, y - 0.04, z]], r * 0.26, m, 8);
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + Math.PI / 2, p = (rad: number, t: number, dy: number): V3 => [Math.cos(a + t) * rad, y + dy, z + Math.sin(a + t) * rad];
    const blade = [p(r * 0.2, -0.5, 0.03), p(r * 0.85, -0.42, 0.03), p(r, 0, 0), p(r * 0.85, 0.42, -0.03), p(r * 0.2, 0.5, -0.03)];
    for (let i = 1; i < 4; i++) { mesh.tri(blade[0], blade[i], blade[i + 1], m); mesh.tri(blade[0], blade[i + 1], blade[i], m); }
  }
}

/** What is on both sides: `draw` makes the starboard one. */
function both(mesh: Mesh, draw: (half: Mesh) => void): void {
  const half = new Mesh();
  draw(half);
  mesh.add(half);
  mesh.add(half, [0, 0, 0], 0, [-1, 1, 1]);
}

const swung = (mesh: Mesh, part: Mesh, y: number, z: number, deg: number): void => {
  // Mesh.add turns about z only: the motor's tilt is about x
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  const at = ([X, Y, Z]: V3, move: number): V3 => [X, (Y - y * move) * c + (Z - z * move) * s + y * move, -(Y - y * move) * s + (Z - z * move) * c + z * move];
  for (const g of part.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
    const v = (a: number[], k: number) => [a[i + k], a[i + k + 1], a[i + k + 2]] as V3;
    mesh.tri(at(v(g.pos, 0), 1), at(v(g.pos, 3), 1), at(v(g.pos, 6), 1), g.material, [at(v(g.nrm, 0), 0), at(v(g.nrm, 3), 0), at(v(g.nrm, 6), 0)]);
  }
};

/** The hull's skin on one side: bottom, sides (painted by row), transom and the rub rail along its edge. */
function shell(half: Mesh, L: Lines, us: number[], rows: { f: (u: number) => number; m: Material }[], lap: number, hull: Material, rail: Material, thick: number): void {
  const mid = (u: number): V3 => { const [c, zc] = L.chine(u); return [c * 0.5, lerp(L.y0, L.y1, u), lerp(L.keel(u), zc, 0.48)]; };
  skin(half, us.map((u) => [[0, lerp(L.y0, L.y1, u), L.keel(u)], mid(u), side(L, u, 0)]), () => hull);
  // the side: one smooth skin, or boards that each stand a little out over the one below
  const fs = [() => 0, ...rows.map((r) => r.f)];
  if (!lap) skin(half, us.map((u) => fs.map((f) => side(L, u, f(u)))), (j) => rows[j].m);
  else rows.forEach((r, j) => {
    skin(half, us.map((u) => [side(L, u, fs[j](u), j ? lap : 0), side(L, u, lerp(fs[j](u), fs[j + 1](u), 0.5), j ? lap / 2 : 0), side(L, u, fs[j + 1](u))]), () => r.m);
    if (j) skin(half, us.map((u) => [side(L, u, fs[j](u)), side(L, u, fs[j](u), lap)]), () => r.m);
  });
  const steps = fs.flatMap((f, j) => (lap && j && j < rows.length ? [side(L, 0, f(0)), side(L, 0, f(0), lap)] : [side(L, 0, f(0))]));
  const back: V3[] = [[0, L.y0, L.keel(0)], mid(0), ...steps, [0, L.y0, L.sheer(0)[1]]];
  facing(half, back, [0, -1, 0], hull);
  const edge = us.map((u) => {
    const e = 1e-3, [b, z] = L.sheer(u), [b0] = L.sheer(Math.max(0, u - e)), [b1] = L.sheer(Math.min(1, u + e));
    const d: V2 = [b1 - b0, (Math.min(1, u + e) - Math.max(0, u - e)) * (L.y1 - L.y0)], l = Math.hypot(...d) || 1;
    const n: V2 = u >= 1 ? [0, 1] : [d[1] / l, -d[0] / l], y = lerp(L.y0, L.y1, u);
    return ([[-0.012, -0.05], [thick, -0.042], [thick, -0.008], [thick * 0.4, 0.012], [-0.03, 0.012], [-0.04, 0]] as V2[]).map(([o, dz]) => [Math.max(0, b + n[0] * o), y + n[1] * o, z + dz] as V3);
  });
  for (let j = 0; j < 5; j++) skin(half, edge.map((r) => [r[j], r[j + 1]]), () => rail);
  facing(half, edge[0], [0, -1, 0], rail);
}

/** The inside: a deck round it and one or more wells. Each stretch from y0 to y1 has a profile from the sheer inwards;
 *  a stretch with no `well` is deck all over. */
interface Stretch { y0: number; y1: number; well?: (u: number) => V2[] }
function inside(half: Mesh, L: Lines, us: number[], parts: Stretch[], deck: Material, lining: Material): void {
  const at = (u: number, p: V2): V3 => [p[0], lerp(L.y0, L.y1, u), p[1]];
  parts.forEach((s, k) => {
    const a = uAt(L, s.y0), e = uAt(L, s.y1), on = [a, ...us.filter((u) => u > a + 1e-6 && u < e - 1e-6), e];
    if (!s.well) skin(half, on.map((u) => { const [b, z] = L.sheer(u); return [[b, lerp(L.y0, L.y1, u), z], [0, lerp(L.y0, L.y1, u), z]] as V3[]; }), () => deck);
    else {
      skin(half, on.map((u) => { const [b, z] = L.sheer(u); return [at(u, [b, z]), at(u, s.well!(u)[0])]; }), () => deck);
      const n = s.well(a).length;
      for (let j = 0; j + 1 < n; j++) skin(half, on.map((u) => [at(u, s.well!(u)[j]), at(u, s.well!(u)[j + 1])]), () => lining);
    }
    // where the well changes, the wall across it
    const next = parts[k + 1], z = L.sheer(e)[1], here = s.well?.(e) ?? [[0, z]], there = next?.well?.(e) ?? [[0, z]];
    if (!next) return;
    const area = (w: V2[]) => { const q = [...w, [0, z] as V2]; return Math.abs(q.reduce((t, p, i) => { const r = q[(i + 1) % q.length]; return t + p[0] * r[1] - r[0] * p[1]; }, 0)); };
    const big = area(here) > area(there) ? here : there, small = big === here ? there : here;
    facing(half, [...big, ...[...small].reverse()].map((p) => at(e, p)), [0, big === here ? -1 : 1, 0], lining);
  });
}

/** A pane seen from both sides. */
function pane(mesh: Mesh, pts: V3[], m: Material): void {
  for (let i = 1; i + 1 < pts.length; i++) { mesh.tri(pts[0], pts[i], pts[i + 1], m); mesh.tri(pts[0], pts[i + 1], pts[i], m); }
}

interface Paints { hull: Material; stripe: Material; seat: Material; white: Material; lining: Material; dark: Material; steel: Material; glass: Material }
function paints(b: B, it: Item, stripe: string, seat: string): Paints {
  const own = (k: string, d: string) => b.M.get((it[k] as string | undefined) ?? d);
  return { hull: own('material', 'white'), stripe: own('stripe', stripe), seat: own('fabric', seat), white: b.M.get('#f1f2ef'), lining: b.M.get('#dfe1de'),
    dark: b.M.get('#24272b'), steel: b.M.get('steel'), glass: b.M.get('glass') };
}

const SPORT = lines({ y0: -2.34, y1: 2.73, beam: 1.1, aft: 0.95, full: 2.5, sheer: [1.0, 1.16], chine: 0.95, rise: 0.63, dead: [21, 48] });
const SMALL = lines({ y0: -1.95, y1: 2.38, beam: 0.855, aft: 0.88, full: 2.2, sheer: [0.6, 0.86], chine: 0.7, rise: 0.62, dead: [9, 45] });

function sport(mesh: Mesh, P: Paints, afloat: boolean): void {
  const L = SPORT, FLOOR = 0.43, SEAT = 0.72, AISLE = 0.27;
  const cuts = [-1.28, 0.5, 0.98, 1.62, 2.0].map((y) => uAt(L, y));
  const us = [0, 0.1, 0.3, 0.4, 0.48, 0.72, 0.89, 0.92, 0.945, 0.965, 0.98, 0.992, 1, ...cuts].sort((p, q) => p - q);
  const inner = (u: number) => Math.max(0.05, L.sheer(u)[0] - 0.17), low = (u: number, z: number, w: number) => Math.min(w, widthAt(L, u, z) - 0.035);
  const bow = (u: number): V2[] => { const g = low(u, FLOOR, AISLE), i = inner(u); return [[i, L.sheer(u)[1]], [low(u, SEAT, i), SEAT], [g, SEAT], [g, FLOOR], [0, FLOOR]]; };
  both(mesh, (h) => {
    shell(h, L, us, [{ f: (u) => 0.4 + 0.22 * u, m: P.hull }, { f: (u) => 0.74 + 0.04 * u, m: P.stripe }, { f: () => 1, m: P.hull }], 0, P.hull, P.dark, 0.02);
    inside(h, L, us, [{ y0: L.y0, y1: -1.28 }, { y0: -1.28, y1: 0.5, well: (u) => [[inner(u), L.sheer(u)[1]], [low(u, FLOOR, inner(u)), FLOOR], [0, FLOOR]] },
      { y0: 0.5, y1: 0.98, well: (u) => [[AISLE, L.sheer(u)[1]], [AISLE, FLOOR], [0, FLOOR]] },
      { y0: 0.98, y1: 1.62, well: bow }, { y0: 1.62, y1: 2.0, well: (u) => [[inner(u), L.sheer(u)[1]], [low(u, SEAT, inner(u)), SEAT], [0, SEAT]] }, { y0: 2.0, y1: L.y1 }], P.white, P.lining);
    // the bow's cushions, and their backs along the side
    const seat = [1.0, 1.3, 1.6].map((y) => uAt(L, y)), y = (u: number) => lerp(L.y0, L.y1, u);
    const edge = (u: number) => low(u, SEAT, inner(u)) - 0.015, z1 = SEAT + 0.09;
    skin(h, seat.map((u) => [[edge(u), y(u), z1], [bow(u)[2][0] + 0.01, y(u), z1]]), () => P.seat);
    skin(h, seat.map((u) => [[bow(u)[2][0] + 0.01, y(u), z1], [bow(u)[2][0] + 0.01, y(u), SEAT]]), () => P.seat);
    skin(h, seat.map((u) => [[inner(u) - 0.01, y(u), L.sheer(u)[1] - 0.03], [inner(u) - 0.075, y(u), L.sheer(u)[1] - 0.05], [edge(u) - 0.07, y(u), z1]]), () => P.seat);
    facing(h, [[bow(seat[0])[2][0], 1.0, SEAT], [edge(seat[0]), 1.0, SEAT], [edge(seat[0]), 1.0, z1], [bow(seat[0])[2][0], 1.0, z1]], [0, -1, 0], P.seat);
    // a seat that turns, on its foot
    pad(h, 0.3, 0.78, -0.42, 0.03, 0.66, 0.8, P.seat);
    h.box(0.44, -0.3, 0.64, -0.1, FLOOR, 0.66, P.dark);
    h.prism([[-0.52, 0.72], [-0.40, 0.72], [-0.44, 1.2], [-0.53, 1.2]], 0.32, 0.76, P.seat, 'x');
    pad(h, 0.012, 0.8, -2.2, -1.36, 1.0, 1.1, P.seat, 0.04);            // the sun pad over the engine
    // the dashboard behind the screen
    h.prism([[0.42, 0.98], [0.46, 1.13], [0.62, 1.2], [0.9, 1.06], [0.9, 1.02]], AISLE + 0.01, 0.86, P.dark, 'x');
    // the windscreen
    const foot = (x: number, yy: number): V3 => [x, yy, L.sheer(uAt(L, yy))[1] + 0.01], F = [foot(0, 1.0), foot(0.56, 0.96), foot(0.86, 0.72), foot(0.95, -0.2)];
    const T: V3[] = [[0, 0.62, 1.487], [0.5, 0.59, 1.487], [0.75, 0.4, 1.46], [0.91, -0.38, 1.2]];
    for (let i = 0; i < 3; i++) pane(h, [F[i], F[i + 1], T[i + 1], T[i]], P.glass);
    rod(h, T, 0.014, P.steel, 5); rod(h, F, 0.012, P.steel, 4);
    for (const i of [1, 2, 3]) rod(h, [F[i], T[i]], 0.011, P.steel, 4);
    // a grab rail on the bow, cleats, a light
    const R = [1.15, 1.35, 1.7, 1.95].map((yy, i) => { const u = uAt(L, yy), [bb, z] = L.sheer(u); return [bb - 0.085, yy, z + (i % 3 ? 0.075 : 0)] as V3; });
    rod(h, R, 0.012, P.steel, 5);
    cleat(h, 0.93, -1.9, L.sheer(0.1)[1], P.steel);
  });
  mesh.box(-0.02, 2.28, 0.02, 2.4, 1.13, 1.18, P.steel);
  // the bench across, its back against the sun pad
  pad(mesh, -0.84, 0.84, -1.26, -0.8, FLOOR, 0.8, P.seat);
  pad(mesh, -0.84, 0.84, -1.27, -1.13, 0.8, 1.1, P.seat);
  wheel(mesh, 0.56, 0.3, 1.08, 0.17, P.dark, P.steel);
  // the bathing platform
  const plat: V2[] = [[-0.86, -2.36], [-0.86, -2.62], [-0.72, -2.75], [0.72, -2.75], [0.86, -2.62], [0.86, -2.36]];
  mesh.slab(plat.map(([x, yy]) => [x, yy < -2.5 ? yy : -2.33]), 0.5, 0.58, P.white);
  mesh.slab([[-0.7, -2.7], [0.7, -2.7], [0.7, -2.4], [-0.7, -2.4]], 0.58, 0.586, P.lining);
  // the stern drive
  const drive = new Mesh();
  stack(drive, 0, [[-0.4, -2.55, 0.012, 0.05], [-0.26, -2.55, 0.02, 0.09], [-0.2, -2.52, 0.06, 0.16], [-0.12, -2.52, 0.055, 0.15], [-0.02, -2.51, 0.045, 0.13], [0.3, -2.47, 0.075, 0.14], [0.42, -2.46, 0.07, 0.11]], P.dark, 10, 0.8);
  drive.slab([[-0.11, -2.4], [0.11, -2.4], [0.09, -2.7], [-0.09, -2.7]], -0.03, -0.015, P.dark);
  propeller(drive, -2.7, -0.18, 0.17, P.steel);
  mesh.box(-0.16, -2.4, 0.16, -2.33, 0.12, 0.46, P.dark);
  swung(mesh, drive, -2.38, 0.4, afloat ? 0 : 58);
}

function small(mesh: Mesh, P: Paints, afloat: boolean): void {
  const L = SMALL, FLOOR = 0.25, A = -1.88, C = 1.16, Z = 1.66, SEAT = 0.5;
  const us = [0, 0.15, 0.3, 0.42, 0.52, 0.62, 0.68, 0.77, 0.88, 0.92, 0.95, 0.975, 0.99, 1, uAt(L, A), uAt(L, C), uAt(L, Z)].sort((p, q) => p - q);
  const inner = (u: number) => L.sheer(u)[0] - 0.075, foot = (u: number) => Math.min(inner(u), widthAt(L, u, FLOOR) - 0.03);
  /** The lining's half width at a height, for what stands between the sides. */
  const wide = (yy: number, z: number) => { const u = uAt(L, yy), zs = L.sheer(u)[1]; return lerp(foot(u), inner(u), (z - FLOOR) / (zs - FLOOR)); };
  const bow = (u: number) => Math.min(wide(lerp(L.y0, L.y1, u), SEAT), widthAt(L, u, SEAT) - 0.03);
  both(mesh, (h) => {
    shell(h, L, us, [{ f: () => 0.36, m: P.hull }, { f: () => 0.68, m: P.hull }, { f: () => 1, m: P.stripe }], 0.013, P.hull, P.dark, 0.02);
    inside(h, L, us, [{ y0: L.y0, y1: A }, { y0: A, y1: C, well: (u) => [[inner(u), L.sheer(u)[1]], [foot(u), FLOOR], [0, FLOOR]] },
      { y0: C, y1: Z, well: (u) => [[inner(u), L.sheer(u)[1]], [bow(u), SEAT], [0, SEAT]] }, { y0: Z, y1: L.y1 }], P.white, P.lining);
    cleat(h, 0.68, -1.72, L.sheer(uAt(L, -1.72))[1] + 0.01, P.steel);
    const R = [1.3, 1.42, 1.75, 1.87].map((yy, i) => { const [bb, z] = L.sheer(uAt(L, yy)); return [bb - 0.055, yy, z + (i % 3 ? 0.07 : 0)] as V3; });
    rod(h, R, 0.011, P.steel, 5);
  });
  cleat(mesh, 0, 2.02, L.sheer(uAt(L, 2.02))[1], P.steel);
  // benches across from side to side, aft and amidships (the one in the bow is a step of the lining)
  const bench = (y0: number, y1: number, z: number) => {
    const v = [FLOOR, z].flatMap((k) => ([[-1, y0], [1, y0], [1, y1], [-1, y1]] as V2[]).map(([s, yy]) => [s * wide(yy, k), yy, k] as V3));
    mesh.poly(v, [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], P.white);
    const w = Math.min(wide(y0, z), wide(y1, z)) - 0.05;
    pad(mesh, -w, w, y0 + 0.02, y1 - 0.02, z, z + 0.055, P.seat, 0.02);
  };
  bench(-1.62, -1.24, 0.47);
  bench(-0.42, -0.08, 0.49);
  // the console on the starboard side, its wheel and small screen
  mesh.prism([[0.3, FLOOR], [0.62, FLOOR], [0.64, 0.86], [0.5, 0.93], [0.28, 0.82]], 0.13, 0.52, P.white, 'x');
  mesh.poly([[0.155, 0.275, 0.84], [0.495, 0.275, 0.84], [0.495, 0.485, 0.945], [0.155, 0.485, 0.945], [0.155, 0.275, 0.80], [0.495, 0.275, 0.80], [0.495, 0.485, 0.9], [0.155, 0.485, 0.9]],
    [[0, 1, 2, 3], [7, 6, 5, 4], [4, 5, 1, 0], [5, 6, 2, 1], [6, 7, 3, 2], [7, 4, 0, 3]], P.dark);
  const g: V3[] = [[0.14, 0.6, 0.875], [0.51, 0.6, 0.875], [0.48, 0.44, 1.188], [0.17, 0.44, 1.188]];
  pane(mesh, g, P.glass);
  rod(mesh, [g[0], g[3], g[2], g[1]], 0.011, P.steel, 5);
  wheel(mesh, 0.325, 0.19, 0.82, 0.15, P.dark, P.steel);
  // the outboard: cowling, leg, plate, gear housing and propeller, on its bracket
  const motor = new Mesh(), my = -2.148;
  stack(motor, 0, [[0.72, my, 0.1, 0.17], [0.77, my, 0.15, 0.23], [0.94, my, 0.165, 0.255], [1.07, my + 0.01, 0.15, 0.235], [1.14, my + 0.02, 0.105, 0.18], [1.155, my + 0.02, 0.05, 0.1]], P.dark, 14);
  stack(motor, 0, [[0.8, my, 0.163, 0.247], [0.85, my, 0.169, 0.256]], P.stripe, 14);
  stack(motor, 0, [[-0.24, my - 0.05, 0.01, 0.04], [-0.14, my - 0.03, 0.018, 0.075], [-0.1, my - 0.02, 0.045, 0.14], [-0.04, my - 0.02, 0.045, 0.13], [0.02, my - 0.01, 0.03, 0.1], [0.4, my, 0.05, 0.1], [0.72, my, 0.08, 0.13]], P.dark, 10, 0.8);
  motor.slab([[-0.08, my + 0.1], [0.08, my + 0.1], [0.07, my - 0.21], [-0.07, my - 0.21]], 0.015, 0.027, P.dark);
  propeller(motor, my - 0.2, -0.07, 0.115, P.steel);
  mesh.box(-0.11, -2.03, 0.11, -1.86, 0.38, 0.65, P.dark);
  swung(mesh, motor, -1.99, 0.6, afloat ? 0 : 52);
}

/** Draws the boat, stretched to its size. */
export function boat(b: B, it: Item): void {
  const own = BOATS[it.type].size, [w, d, h] = boatSize(it), mesh = new Mesh();
  if (it.type === 'sport_boat') sport(mesh, paints(b, it, '#1f3f66', '#e9e4da'), it.afloat === true);
  else small(mesh, paints(b, it, '#2f5d73', '#6f7f8c'), it.afloat === true);
  b.mesh.add(mesh, [0, 0, 0], 0, [w / own[0], d / own[1], h / own[2]]);
}

/** The hull seen from above, in a box from (0, 0) to (1, 1) with the bow at v = 1: the outline and what tells the bow
 *  from the stern (the wells' edge, the windscreen, the platform or motor). For the plan's symbol. */
export function boatPlan(type: string): { hull: V2[]; well: V2[]; screen: V2[]; stern: V2[] } {
  const L = type === 'sport_boat' ? SPORT : SMALL, [w, d] = BOATS[type].size;
  const uv = ([x, y]: V2): V2 => [x / w + 0.5, y / d + 0.5];
  const round = (us: number[], x: (u: number) => number): V2[] => {
    const right = us.map((u) => [x(u), lerp(L.y0, L.y1, u)] as V2);
    return [...right, ...right.map(([p, y]) => [-p, y] as V2).reverse()].map(uv);
  };
  const upTo = (a: number, e: number) => Array.from({ length: 9 }, (_, i) => a + (e - a) * i / 8);
  const hull = round([0, 0.12, 0.25, 0.4, 0.5, 0.6, 0.7, 0.8, 0.88, 0.94, 0.98, 1], (u) => L.sheer(u)[0] + 0.02);
  if (type === 'sport_boat') return { hull, well: round(upTo(uAt(L, -1.28), uAt(L, 2.0)), (u) => L.sheer(u)[0] - 0.17),
    screen: ([[-0.95, -0.2], [-0.86, 0.72], [-0.56, 0.96], [0.56, 0.96], [0.86, 0.72], [0.95, -0.2]] as V2[]).map(uv), stern: ([[-0.86, -2.34], [-0.86, -2.62], [-0.72, -2.75], [0.72, -2.75], [0.86, -2.62], [0.86, -2.34]] as V2[]).map(uv) };
  return { hull, well: round(upTo(uAt(L, -1.88), uAt(L, 1.66)), (u) => L.sheer(u)[0] - 0.075),
    screen: ([[0.13, 0.6], [0.52, 0.6]] as V2[]).map(uv), stern: ([[-0.15, -1.95], [-0.165, -2.3], [-0.1, -2.4], [0.1, -2.4], [0.165, -2.3], [0.15, -1.95]] as V2[]).map(uv) };
}
