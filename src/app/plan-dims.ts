// Dimensions of a selected wall in the plan: its centre-line length, its clear length between the
// faces of the walls it meets, the chain of openings along it (with its total), and its clear
// distance to the nearest parallel wall on each side. Pure, in house metres; nothing here edits the
// house. Tested in test/plan-dims.test.ts.

import { showLength, stepUnit } from '../core/display-units.ts';
import type { PlanOpening } from './plan-pick.ts';
import { project, type P, type WallLine } from './snap.ts';

export interface Dim {
  kind: 'centre' | 'clear' | 'chain' | 'offset';
  a: P;
  b: P;
  length: number;
}

export interface WallDims {
  centre: number;
  clear: number;
  /** Where the clear length starts and ends, metres along the wall from `from`. */
  start: number;
  end: number;
  /** Chain pieces along the wall (wall, opening, wall, ...), metres along the wall; they add up to clear. */
  chain: { a: number; b: number; opening?: number }[];
  /** Clear distance to the nearest parallel wall on the left (+) and right (-), with the foot points. */
  offsets: Dim[];
}

const TOUCH = 0.002;

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1e-12;
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}

/** How far the faces of the walls meeting this end reach into the wall, along it. */
function endCut(w: WallLine, end: P, walls: WallLine[]): number {
  const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
  const ux = (w.to[0] - w.from[0]) / L, uy = (w.to[1] - w.from[1]) / L;
  let cut = 0;
  for (const o of walls) {
    if (o.src === w.src || segDist(end, o.from, o.to) > TOUCH) continue;
    const ol = Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]) || 1;
    const sin = Math.abs(ux * (o.to[1] - o.from[1]) / ol - uy * (o.to[0] - o.from[0]) / ol);
    if (sin < 0.2) continue;          // a wall running on in line: no face here
    cut = Math.max(cut, o.thickness / 2 / sin);
  }
  return cut;
}

export function wallDims(w: WallLine, walls: WallLine[], openings: PlanOpening[] = []): WallDims {
  const centre = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
  const start = Math.min(centre, endCut(w, w.from, walls));
  const end = Math.max(start, centre - endCut(w, w.to, walls));
  const chain: WallDims['chain'] = [];
  let at = start;
  for (const o of openings.filter(o => o.wall === w.src).sort((p, q) => p.a - q.a)) {
    const a = Math.max(at, Math.min(end, o.a)), b = Math.max(a, Math.min(end, o.b));
    if (a > at + 1e-6) chain.push({ a: at, b: a });
    if (b > a + 1e-6) chain.push({ a, b, opening: o.index });
    at = b;
  }
  if (end > at + 1e-6 || !chain.length) chain.push({ a: at, b: end });
  return { centre, clear: end - start, start, end, chain, offsets: parallelOffsets(w, walls) };
}

/** The nearest parallel wall on each side whose length overlaps this one: face to face, at the
 *  three tenths along the overlap. */
function parallelOffsets(w: WallLine, walls: WallLine[]): Dim[] {
  const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
  const ux = (w.to[0] - w.from[0]) / L, uy = (w.to[1] - w.from[1]) / L;
  const best = new Map<number, { gap: number; t: number; d: number; o: WallLine }>();
  for (const o of walls) {
    if (o.src === w.src) continue;
    const ol = Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]) || 1;
    if (Math.abs(ux * (o.to[1] - o.from[1]) / ol - uy * (o.to[0] - o.from[0]) / ol) > 0.02) continue;
    const pa = project(o.from, w), pb = project(o.to, w);
    const lo = Math.max(0, Math.min(pa.t, pb.t)), hi = Math.min(L, Math.max(pa.t, pb.t));
    if (hi - lo < 0.05) continue;
    const d = (pa.d + pb.d) / 2, side = Math.sign(d);
    const gap = Math.abs(d) - w.thickness / 2 - o.thickness / 2;
    if (!side || gap <= 0.001) continue;
    const prev = best.get(side);
    if (!prev || gap < prev.gap) best.set(side, { gap, t: lo + (hi - lo) * 0.3, d, o });   // off the middle, where the length tags are
  }
  const nx = -uy, ny = ux;
  return [...best.entries()].sort((a, b) => b[0] - a[0]).map(([side, { gap, t }]) => {
    const base: P = [w.from[0] + ux * t, w.from[1] + uy * t];
    const s0 = side * w.thickness / 2, s1 = s0 + side * gap;
    return { kind: 'offset' as const, a: [base[0] + nx * s0, base[1] + ny * s0], b: [base[0] + nx * s1, base[1] + ny * s1], length: gap };
  });
}

/** A point along the wall at t, shifted s metres to its left. */
export function alongWall(w: WallLine, t: number, s = 0): P {
  const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
  const ux = (w.to[0] - w.from[0]) / L, uy = (w.to[1] - w.from[1]) / L;
  return [w.from[0] + ux * t - uy * s, w.from[1] + uy * t + ux * s];
}

/** A length as a label: centimetres under 1 m, else metres with two decimals; or the units chosen (#474). */
export function lengthLabel(m: number): string {
  return showLength(m, (v) => (v < 1 ? `${Math.round(v * 100)} cm` : `${v.toFixed(2)} m`));
}

/** A round scale-bar length (1, 2 or 5 × 10^n metres) whose bar is near `px` pixels. */
export function scaleBar(metresPerPixel: number, px = 100): { metres: number; px: number } {
  const unit = stepUnit(), target = (metresPerPixel * px) / unit;
  const p = 10 ** Math.floor(Math.log10(target));
  const metres = [1, 2, 5, 10].map(k => k * p).reduce((a, b) => Math.abs(Math.log(b / target)) < Math.abs(Math.log(a / target)) ? b : a);
  return { metres: metres * unit, px: (metres * unit) / metresPerPixel };
}
