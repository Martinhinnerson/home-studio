// Window wells in plan (#890): the box outside each opening's wall, square to it, and which of them are one hole. In whatever
// coordinates the walls have. The heights, the ground and the 3D are window-wells.ts.
import type { Floor, Opening, P2, Wall } from '../core/spec.ts';
import type { WindowWell } from '../core/window-well.ts';
import { insideFace, wallPlan } from './coverings.ts';
import { areaMinus, inside, outline, type P } from './site-shape.ts';

/** A well in plan: `o` on the wall's outer face at the opening's middle, `u` along the wall, `n` out from it. */
export interface WellPlan { spec: WindowWell; kind: 'window' | 'door'; o: P2; u: P2; n: P2; half: number; inner: P[]; outer: P[] }
/** Wells that meet: `holes` are the clear spaces, each with its floor's level; the edge goes round them all. */
export interface WellGroup<T extends WellPlan> { wells: T[]; holes: { rings: P[][]; wells: T[] }[]; outer: P[][] }

export const at = (w: Pick<WellPlan, 'o' | 'u' | 'n'>, s: number, d: number): P => [w.o[0] + w.u[0] * s + w.n[0] * d, w.o[1] + w.u[1] * s + w.n[1] * d];
/** Counter-clockwise, whichever way u runs. */
const ring = (w: Pick<WellPlan, 'o' | 'u' | 'n'>, s0: number, s1: number, d: number): P[] => {
  const q = [at(w, s0, 0), at(w, s1, 0), at(w, s1, d), at(w, s0, d)];
  return w.u[0] * w.n[1] - w.u[1] * w.n[0] > 0 ? q : q.reverse();
};
export function shaped(w: Omit<WellPlan, 'inner' | 'outer'>): WellPlan {
  const { depth, thickness: t } = w.spec;
  return { ...w, inner: ring(w, -w.half, w.half, depth), outer: ring(w, -w.half - t, w.half + t, depth + t) };
}

/** Where the wall's outer face is at an opening: its middle, the wall's direction, the way out, half the opening's width. */
export function outsideOf(f: Pick<Floor, 'rooms' | 'walls'>, w: Wall, op: Pick<Opening, 'a' | 'b'>): { o: P2; u: P2; n: P2; half: number } {
  const fr = wallPlan(w), m = (op.a + op.b) / 2, v = -insideFace(f, w, m) * fr.thickness / 2;
  const a = fr.at(op.a, v), b = fr.at(op.b, v), mid = fr.at(m, v), half = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
  const u: P2 = [(b[0] - a[0]) / (2 * half), (b[1] - a[1]) / (2 * half)], c = fr.at(m, 0);
  let n: P2 = [-u[1], u[0]];
  if (n[0] * (mid[0] - c[0]) + n[1] * (mid[1] - c[1]) < 0) n = [-n[0], -n[1]];
  // a curved wall: from whichever of the opening's middle and ends lies furthest in, so that no strip of ground is left
  const e: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], bow = (mid[0] - e[0]) * n[0] + (mid[1] - e[1]) * n[1], back = Math.min(0, bow);
  return { o: [e[0] + n[0] * back, e[1] + n[1] * back], u, n, half };
}

/** The wells of a floor's outer walls, in the floor's own coordinates. Whether the ground reaches them is not asked. */
export function floorWells(f: Pick<Floor, 'rooms' | 'walls'>): WellPlan[] {
  const out: WellPlan[] = [];
  for (const w of f.walls) if (w.outer) for (const op of w.ops) {
    if (!op.window_well || op.kind === 'open') continue;
    const p = outsideOf(f, w, op);
    out.push(shaped({ spec: op.window_well, kind: op.kind, o: p.o, u: p.u, n: p.n, half: p.half + op.window_well.sides }));
  }
  return out;
}

/** Do two convex rings share ground (more than a line)? */
export function meet(a: readonly P[], b: readonly P[]): boolean {
  for (const q of [a, b]) for (let i = 0; i < q.length; i++) {
    const p = q[i]!, r = q[(i + 1) % q.length]!, l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1, nx = (r[1] - p[1]) / l, ny = (p[0] - r[0]) / l;
    const span = (s: readonly P[]) => { const v = s.map((x) => x[0] * nx + x[1] * ny); return [Math.min(...v), Math.max(...v)] as const; };
    const [a0, a1] = span(a), [b0, b1] = span(b);
    if (a1 - b0 < 1e-6 || b1 - a0 < 1e-6) return false;
  }
  return true;
}

/** Between two wells side by side in one wall with less ground than an edge is thick: the strip that makes them one. */
function between(a: WellPlan, b: WellPlan): P[] | null {
  if (a.n[0] * b.n[0] + a.n[1] * b.n[1] < 1 - 1e-6) return null;
  const dx = b.o[0] - a.o[0], dy = b.o[1] - a.o[1], s = dx * a.u[0] + dy * a.u[1], off = dx * a.n[0] + dy * a.n[1];
  if (Math.abs(off) > 0.01) return null;
  const from = a.half, to = Math.abs(s) - b.half;
  if (to - from >= Math.max(a.spec.thickness, b.spec.thickness) - 1e-6 || to - from < 1e-6) return null;
  const d = Math.min(a.spec.depth, b.spec.depth);
  return s > 0 ? ring(a, from, to, d) : ring(a, -to, -from, d);
}

function components<T>(list: readonly T[], joined: (a: T, b: T) => boolean): T[][] {
  const left = new Set(list), out: T[][] = [];
  for (const first of list) {
    if (!left.delete(first)) continue;
    const got = [first];
    for (let i = 0; i < got.length; i++) for (const x of [...left]) if (joined(got[i]!, x)) { left.delete(x); got.push(x); }
    out.push(got);
  }
  return out;
}

/** The wells that meet, together. Two whose clear spaces touch (or nearly: less ground between them than an edge is thick)
 *  are one space; two that only share an edge keep a wall between them. */
export function wellGroups<T extends WellPlan>(wells: readonly T[]): WellGroup<T>[] {
  return components(wells, (a, b) => meet(a.outer, b.outer)).map((group) => ({
    wells: group, outer: group.map((w) => w.outer),
    holes: components(group, (a, b) => meet(a.inner, b.inner) || !!between(a, b)).map((ws) => ({
      wells: ws, rings: [...ws.map((w) => w.inner), ...ws.flatMap((a, i) => ws.slice(i + 1).flatMap((b) => { const s = between(a, b); return s ? [s] : []; }))] })),
  }));
}

/** The lines of a group's edge in plan, outside and inside, each drawn once where two wells have it in common. */
export function wellLines<T extends WellPlan>(g: WellGroup<T>): [P, P][] {
  const lines: { o: P; u: P; ivs: [number, number][] }[] = [];
  for (const [a, b] of [...outline(g.outer, g.outer), ...g.holes.flatMap((h) => outline(h.rings, h.rings))]) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const on = lines.find((q) => [a, b].every((p) => Math.abs((p[0] - q.o[0]) * q.u[1] - (p[1] - q.o[1]) * q.u[0]) < 1e-5)) ?? lines[lines.push({ o: a, u: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], ivs: [] }) - 1]!;
    const s = [a, b].map((p) => (p[0] - on.o[0]) * on.u[0] + (p[1] - on.o[1]) * on.u[1]).sort((p, q) => p - q);
    on.ivs.push([s[0]!, s[1]!]);
  }
  return lines.flatMap(({ o, u, ivs }) => {
    const out: [number, number][] = [];
    for (const [p, q] of ivs.sort((x, y) => x[0] - y[0])) { const last = out[out.length - 1]; if (last && p <= last[1] + 1e-6) last[1] = Math.max(last[1], q); else out.push([p, q]); }
    return out.map(([p, q]): [P, P] => [[o[0] + u[0] * p, o[1] + u[1] * p], [o[0] + u[0] * q, o[1] + u[1] * q]]);
  });
}

/** The edge of a group in plan as pieces side by side, and each hole's floor; the buildings cut away. */
export function wellPieces<T extends WellPlan>(g: WellGroup<T>, solid: P[][]): { edge: P[][]; floors: P[][][] } {
  const near = solid.filter((q) => q.length >= 3);
  return { edge: areaMinus(g.outer, [...g.holes.flatMap((h) => h.rings), ...near]), floors: g.holes.map((h) => areaMinus(h.rings, near)) };
}

/** A grating in plan: a line every 10 cm out from the wall over one ring of a hole, not over the rings before it. */
export function grateLines(w: WellPlan, q: readonly P[], before: readonly P[][]): [P, P][] {
  const s = q.map((p) => (p[0] - w.o[0]) * w.u[0] + (p[1] - w.o[1]) * w.u[1]), d = q.map((p) => (p[0] - w.o[0]) * w.n[0] + (p[1] - w.o[1]) * w.n[1]);
  const [s0, s1, d0, d1] = [Math.min(...s), Math.max(...s), Math.min(...d), Math.max(...d)], k = Math.max(1, Math.round((s1 - s0) / 0.1)), out: [P, P][] = [];
  for (let i = 1; i < k; i++) {
    const c = s0 + (s1 - s0) * i / k, m = at(w, c, (d0 + d1) / 2);
    if (!before.some((b) => inside(m, b))) out.push([at(w, c, d0), at(w, c, d1)]);
  }
  return out;
}

/** A house's wells as a floor's plan shows them: the floor's own, and on the first floor over them those looked down on,
 *  in the floor's own coordinates. */
export const planWells = (f: Floor): WellGroup<WellPlan>[] => {
  const all: WellPlan[] = [...floorWells(f), ...(f.wells_below ?? [])];
  return all.length ? wellGroups(all) : [];
};
