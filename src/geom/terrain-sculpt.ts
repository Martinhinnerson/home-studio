// The sculpting brushes' maths (#246): a grid of height offsets (site.terrain.sculpt) added to the surface the
// controls make. Pure and deterministic; the command terrain.sculpt (src/core/ops/terrain.ts) writes it and
// solveTerrain (./terrain.ts) applies it.
//
// Pinned ground: spot heights, corners, contour lines, pads, retaining walls and graded paths hold the ground
// where the user put it. The offsets are multiplied by a mask that is 0 on and next to each of them and eases to
// 1 further out, at solve time, so a control placed after a stroke is met exactly too. The mask's zero reaches
// one and a half grid steps, so every node of a cell a control lies in keeps the controls' height.

import type { P2, Site, TerrainSculpt } from '../core/spec.ts';
import { TERRAIN_LIMITS } from '../core/terrain.ts';
import { fillet } from './site-shape.ts';
import { centreLine, controlsOf } from './path-profile.ts';
import type { TerrainGrid } from './terrain.ts';

export type Brush = 'raise' | 'lower' | 'smooth' | 'flatten';
export const BRUSHES: Brush[] = ['raise', 'lower', 'smooth', 'flatten'];
/** radius in metres; strength in metres for raise and lower, 0..1 for smooth and flatten. */
export const BRUSH_DEFAULTS = { radius: 2, raise: 0.25, blend: 0.5, falloff: 0.7 } as const;

/** Offsets by row j (y = j * cell), then column i (x = i * cell). */
export type Offsets = Map<number, Map<number, number>>;

export function offsetsOf(s: TerrainSculpt | null | undefined): Offsets {
  const out: Offsets = new Map();
  for (const r of s?.rows ?? []) {
    const row = new Map<number, number>();
    r.h.forEach((v, k) => { if (v) row.set(r.i + k, v); });
    if (row.size) out.set(r.j, row);
  }
  return out;
}

/** The offsets as the file's rows, south to north: each from its first to its last raised or lowered node. */
export function rowsOf(o: Offsets, cell: number): { y: number; x: number; h: number[] }[] {
  const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
  return [...o.keys()].sort((a, b) => a - b).flatMap((j) => {
    const row = o.get(j)!, is = [...row.keys()].filter((i) => r3(row.get(i)!) !== 0);
    if (!is.length) return [];
    const i0 = Math.min(...is), i1 = Math.max(...is);
    return [{ y: r3(j * cell), x: r3(i0 * cell), h: Array.from({ length: i1 - i0 + 1 }, (_, k) => r3(row.get(i0 + k) ?? 0)) }];
  });
}

/** The offset at (x, y): bilinear between the lattice's nodes, 0 where none is stored. */
export function offsetAt(o: Offsets, cell: number, x: number, y: number): number {
  const fx = x / cell, fy = y / cell, i = Math.floor(fx + 1e-9), j = Math.floor(fy + 1e-9);
  const u = Math.max(0, fx - i), v = Math.max(0, fy - j);
  const a = o.get(j), b = o.get(j + 1);
  if (!a && !b) return 0;
  return ((a?.get(i) ?? 0) * (1 - u) + (a?.get(i + 1) ?? 0) * u) * (1 - v) + ((b?.get(i) ?? 0) * (1 - u) + (b?.get(i + 1) ?? 0) * u) * v;
}

const ease = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

function segDistance(x: number, y: number, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const u = l2 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
  return Math.hypot(x - a[0] - u * dx, y - a[1] - u * dy);
}

function inPoly(x: number, y: number, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** How much of a stroke the ground takes at (x, y): 0 on and next to what the user placed, 1 away from it.
 *  `walls` are the retaining walls' centre lines. */
export function pinMask(site: Site, walls: { a: P2; b: P2 }[]): (x: number, y: number) => number {
  const t = site.terrain!;
  const core = 1.5 * t.step, fade = Math.max(1, 2 * t.step);
  const segs: { a: P2; b: P2; r: number }[] = [];
  const seg = (a: P2, b: P2, r = core) => segs.push({ a, b, r });
  const [x0, y0, x1, y1] = site.plot;
  if (t.corners) for (const p of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]) seg(p, p);
  for (const p of t.points) seg(p.at, p.at);
  const pads: P2[][] = [];
  for (const l of t.lines) {
    for (let k = 1; k < l.points.length; k++) seg(l.points[k - 1], l.points[k]);
    if (l.closed) seg(l.points[l.points.length - 1], l.points[0]);
    if (l.flat && l.closed) pads.push(l.points);
  }
  for (const w of walls) seg(w.a, w.b);
  for (const f of site.features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile) continue;
    const line = centreLine(f), ctl = controlsOf(f, line);
    if (!ctl.length) continue;
    const half = Math.max(f.width ?? 0, ...(f.widths ?? []).map((w) => w.width)) / 2;
    const pts = fillet(f.points, f.radius, f.closed);
    for (let k = 1; k < pts.length; k++) seg(pts[k - 1], pts[k], core + half);
  }
  // a hash of square buckets, so that a survey's many lines cost little per node
  const size = 4, buckets = new Map<string, typeof segs>();
  for (const s of segs) {
    const reach = s.r + fade;
    for (let bx = Math.floor((Math.min(s.a[0], s.b[0]) - reach) / size); bx <= Math.floor((Math.max(s.a[0], s.b[0]) + reach) / size); bx++) {
      for (let by = Math.floor((Math.min(s.a[1], s.b[1]) - reach) / size); by <= Math.floor((Math.max(s.a[1], s.b[1]) + reach) / size); by++) {
        const k = `${bx},${by}`, l = buckets.get(k);
        if (l) l.push(s); else buckets.set(k, [s]);
      }
    }
  }
  return (x, y) => {
    for (const p of pads) if (inPoly(x, y, p)) return 0;
    let m = 1;
    for (const s of buckets.get(`${Math.floor(x / size)},${Math.floor(y / size)}`) ?? []) {
      const d = segDistance(x, y, s.a, s.b);
      if (d <= s.r) return 0;
      if (d < s.r + fade) m = Math.min(m, ease((d - s.r) / fade));
    }
    return m;
  };
}

/** `base`'s heights with site.terrain.sculpt's offsets on them (times the mask). */
export function sculptedHeights(site: Site, base: TerrainGrid, walls: { a: P2; b: P2 }[]): Float32Array {
  const s = site.terrain!.sculpt!, o = offsetsOf(s), mask = pinMask(site, walls);
  const h = Float32Array.from(base.h);
  for (let j = 0; j < base.ny; j++) for (let i = 0; i < base.nx; i++) {
    const x = base.x0 + i * base.step, y = base.y0 + j * base.step;
    const v = offsetAt(o, s.cell, x, y);
    if (v) h[j * base.nx + i] += v * mask(x, y);
  }
  return h;
}

/** The lattice spacing for a new sculpting: the terrain's step, doubled until the plot's grid is small enough. */
export function sculptCell(site: Site): number {
  const [x0, y0, x1, y1] = site.plot;
  let cell = site.terrain?.step ?? 0.5;
  while ((Math.ceil((x1 - x0) / cell) + 1) * (Math.ceil((y1 - y0) / cell) + 1) > TERRAIN_LIMITS.sculptNodes && cell * 2 <= TERRAIN_LIMITS.step[1]) cell *= 2;
  return cell;
}

export interface Stroke {
  brush: Brush;
  points: P2[];
  radius: number;
  strength: number;
  falloff: number;
  /** Flatten: the height it goes to, metres above the garden's level. */
  height?: number;
}

/** Each lattice node the stroke reaches and how strongly (0..1]: by its distance to the path, so how often the
 *  pointer reported does not matter. Full strength out to radius * (1 - falloff), then easing to 0 at radius. */
function reach(stroke: Stroke, cell: number, plot: Site['plot']): Map<string, { i: number; j: number; w: number }> {
  const { points, radius, falloff } = stroke;
  const out = new Map<string, { i: number; j: number; w: number }>();
  const inner = radius * (1 - falloff);
  const lo = [Math.floor(plot[0] / cell), Math.floor(plot[1] / cell)], hi = [Math.ceil(plot[2] / cell), Math.ceil(plot[3] / cell)];
  for (let k = 0; k < Math.max(1, points.length - 1); k++) {
    const a = points[k], b = points[k + 1] ?? a;
    const i0 = Math.max(lo[0], Math.ceil((Math.min(a[0], b[0]) - radius) / cell)), i1 = Math.min(hi[0], Math.floor((Math.max(a[0], b[0]) + radius) / cell));
    const j0 = Math.max(lo[1], Math.ceil((Math.min(a[1], b[1]) - radius) / cell)), j1 = Math.min(hi[1], Math.floor((Math.max(a[1], b[1]) + radius) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = segDistance(i * cell, j * cell, a, b);
      if (d > radius + 1e-9) continue;
      const w = d <= inner ? 1 : ease((radius - d) / (radius - inner));
      const key = `${i},${j}`, cur = out.get(key);
      if (!cur) out.set(key, { i, j, w }); else if (w > cur.w) cur.w = w;
    }
  }
  return out;
}

/** One stroke over the offsets (changed in place). `ground` is the surface without sculpting at (x, y), metres
 *  above the garden's level. Returns how many nodes changed; pinned nodes are left as they are. */
export function applyStroke(site: Site, o: Offsets, cell: number, stroke: Stroke, ground: (x: number, y: number) => number, mask: (x: number, y: number) => number): number {
  const { brush, strength, radius } = stroke;
  const at = (i: number, j: number) => o.get(j)?.get(i) ?? 0;
  const level = (i: number, j: number) => ground(i * cell, j * cell) + at(i, j);
  const next: [number, number, number][] = [];
  const half = Math.max(1, Math.round(Math.min(radius / 3, 1.5) / cell));   // smooth: the window averaged over
  for (const { i, j, w } of reach(stroke, cell, site.plot).values()) {
    if (mask(i * cell, j * cell) <= 0) continue;
    let d = 0;
    if (brush === 'raise') d = strength * w;
    else if (brush === 'lower') d = -strength * w;
    else if (brush === 'flatten') d = strength * w * (stroke.height! - level(i, j));
    else {
      let sum = 0, n = 0;
      for (let b = -half; b <= half; b++) for (let a = -half; a <= half; a++) {
        const k = (half + 1 - Math.abs(a)) * (half + 1 - Math.abs(b));
        sum += k * level(i + a, j + b); n += k;
      }
      d = strength * w * (sum / n - level(i, j));
    }
    const old = at(i, j), max = TERRAIN_LIMITS.sculpt;
    const v = Math.round(Math.min(max, Math.max(-max, old + d)) * 1000) / 1000 + 0;
    if (v !== old) next.push([i, j, v]);
  }
  for (const [i, j, v] of next) {
    let row = o.get(j);
    if (!row) o.set(j, (row = new Map()));
    if (v) row.set(i, v); else row.delete(i);
    if (!row.size) o.delete(j);
  }
  return next.length;
}
