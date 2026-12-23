// Slope and rain runoff study (#251, F6). Pure: a height function in, grids and findings out.
// Slope, aspect, D8 flow direction and accumulation, depressions (priority flood) and exterior doors with water
// draining towards them. Assumptions are listed in the result, never hidden.
import type { House, P2, Rect } from '../core/spec.ts';
import { houseBox, wallFrame } from '../core/sun-study.ts';
import type { Surface } from './cut-fill.ts';

export interface Depression { x: number; y: number; depth: number; area: number; bottom: number; spill: number }
export interface DoorSpot { id: string; floor: string; at: P2; normal: P2; facing: number }
export interface DoorRunoff {
  id: string; at: P2; facing: number;
  /** ground rise per metre running outward from the wall (positive: ground higher outside, water comes to the wall) */
  gradientToWall: number;
  /** area (m²) of ground whose water runs through the disk of `radius` round the door (the disk included) */
  upslopeArea: number; radius: number; inDepression: boolean; atRisk: boolean; reason: string;
}
export interface RunoffOptions { step?: number; doors?: DoorSpot[]; doorRadius?: number; minGradient?: number; minArea?: number }
export interface Runoff {
  unit: 'm'; step: number; nx: number; ny: number; x0: number; y0: number;
  height: Float32Array; slopePct: Float32Array; slopeDeg: Float32Array;
  /** downhill compass-style bearing in degrees (0 = +y, 90 = +x); NaN on flat ground */
  aspect: Float32Array;
  /** D8 index 0..7 into DIRS of the steepest way down, -1 for a sink or flat cell */
  flowDir: Int8Array;
  /** cells draining through each cell, itself included */
  accumulation: Float32Array;
  maxSlopePct: number; meanSlopePct: number; maxSlopeDeg: number;
  depressions: Depression[]; doors: DoorRunoff[]; assumptions: string[];
}

export const DIRS: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const EPS = 1e-5;

export function runoff(surface: Surface, plot: Rect, opts: RunoffOptions = {}): Runoff {
  const step = opts.step ?? 0.5;
  if (!(step > 0)) throw new Error('step must be positive');
  const [px0, py0, px1, py1] = plot;
  const nx = Math.max(3, Math.floor((px1 - px0) / step + 1e-9) + 1), ny = Math.max(3, Math.floor((py1 - py0) / step + 1e-9) + 1);
  const n = nx * ny, id = (i: number, j: number) => j * nx + i;
  const height = new Float32Array(n);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) height[id(i, j)] = surface(px0 + i * step, py0 + j * step);
  const H = (i: number, j: number) => height[id(Math.min(nx - 1, Math.max(0, i)), Math.min(ny - 1, Math.max(0, j)))];

  const slopePct = new Float32Array(n), slopeDeg = new Float32Array(n), aspect = new Float32Array(n);
  let maxP = 0, sum = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    // central differences (one-sided on the edge), Horn-free so a plane gives exactly its slope
    const gx = (H(i + 1, j) - H(i - 1, j)) / (((i > 0 ? 1 : 0) + (i < nx - 1 ? 1 : 0)) * step);
    const gy = (H(i, j + 1) - H(i, j - 1)) / (((j > 0 ? 1 : 0) + (j < ny - 1 ? 1 : 0)) * step);
    const g = Math.hypot(gx, gy), k = id(i, j);
    slopePct[k] = g * 100; slopeDeg[k] = Math.atan(g) * 180 / Math.PI;
    aspect[k] = g < 1e-6 ? NaN : (Math.atan2(-gx, -gy) * 180 / Math.PI + 360) % 360;
    maxP = Math.max(maxP, g * 100); sum += g * 100;
  }

  // D8 flow direction: steepest descent
  const flowDir = new Int8Array(n).fill(-1);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let best = EPS, bd = -1;
    DIRS.forEach(([di, dj], d) => {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny) return;
      const drop = (height[id(i, j)] - height[id(a, b)]) / (step * Math.hypot(di, dj));
      if (drop > best) { best = drop; bd = d; }
    });
    flowDir[id(i, j)] = bd;
  }
  // accumulation: highest cells first; water leaving the plot edge is lost (flowDir -1 there if nothing lower inside)
  const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => height[b] - height[a]);
  const accumulation = new Float32Array(n).fill(1);
  for (const k of order) {
    const d = flowDir[k]; if (d < 0) continue;
    const i = k % nx, j = (k - i) / nx;
    accumulation[id(i + DIRS[d][0], j + DIRS[d][1])] += accumulation[k];
  }

  // depressions: priority flood from the plot edge gives the level each cell fills to
  const filled = new Float32Array(n).fill(Infinity), done = new Uint8Array(n);
  const heap: number[] = [];
  const less = (a: number, b: number) => filled[a] < filled[b];
  const push = (k: number) => { heap.push(k); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (!less(heap[c], heap[p])) break; [heap[c], heap[p]] = [heap[p], heap[c]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let c = 0; for (;;) { let m = c; const l = 2 * c + 1, r = l + 1; if (l < heap.length && less(heap[l], heap[m])) m = l; if (r < heap.length && less(heap[r], heap[m])) m = r; if (m === c) break; [heap[c], heap[m]] = [heap[m], heap[c]]; c = m; } } return top; };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) { const k = id(i, j); filled[k] = height[k]; done[k] = 1; push(k); }
  while (heap.length) {
    const k = pop(), i = k % nx, j = (k - i) / nx;
    for (const [di, dj] of DIRS) {
      const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const m = id(a, b); if (done[m]) continue;
      done[m] = 1; filled[m] = Math.max(height[m], filled[k]); push(m);
    }
  }
  const depressions: Depression[] = [], seen = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (seen[s] || filled[s] - height[s] <= EPS) continue;
    const stack = [s]; seen[s] = 1; let area = 0, depth = 0, bk = s, spill = filled[s];
    while (stack.length) {
      const k = stack.pop()!, i = k % nx, j = (k - i) / nx; area++;
      if (filled[k] - height[k] > depth) { depth = filled[k] - height[k]; bk = k; }
      for (const [di, dj] of DIRS) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const m = id(a, b); if (!seen[m] && filled[m] - height[m] > EPS && Math.abs(filled[m] - filled[s]) < EPS) { seen[m] = 1; stack.push(m); } }
    }
    const bi = bk % nx, bj = (bk - bi) / nx;
    depressions.push({ x: px0 + bi * step, y: py0 + bj * step, depth, area: area * step * step, bottom: height[bk], spill });
  }
  depressions.sort((a, b) => b.depth - a.depth);

  const radius = opts.doorRadius ?? 1, minGradient = opts.minGradient ?? 0.01, minArea = opts.minArea ?? 5;
  const doors = (opts.doors ?? []).map((d): DoorRunoff => {
    const at = d.at, h = (x: number, y: number) => surface(x, y);
    const e = Math.max(step / 2, 0.25);
    // ground rise per metre, outward from the wall: positive means water arrives at the wall
    const gradientToWall = (h(at[0] + d.normal[0] * e, at[1] + d.normal[1] * e) - h(at[0] - d.normal[0] * e, at[1] - d.normal[1] * e)) / (2 * e);
    let inDep = false;
    const r = Math.ceil(radius / step), inDisk = new Uint8Array(n);
    const ci = Math.round((at[0] - px0) / step), cj = Math.round((at[1] - py0) / step);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= nx || j >= ny || Math.hypot(px0 + i * step - at[0], py0 + j * step - at[1]) > radius) continue;
      inDisk[id(i, j)] = 1;
      if (filled[id(i, j)] - height[id(i, j)] > EPS) inDep = true;
    }
    // contributing area: every cell whose flow path passes through the disk (downstream cells are lower, so go upwards)
    let cells = 0;
    for (let q = n - 1; q >= 0; q--) {
      const k = order[q], dd = flowDir[k];
      if (!inDisk[k] && dd >= 0) { const i = k % nx, j = (k - i) / nx; if (inDisk[id(i + DIRS[dd][0], j + DIRS[dd][1])] === 2) inDisk[k] = 2; }
      if (inDisk[k]) { cells++; if (inDisk[k] === 1) inDisk[k] = 2; }
    }
    const upslope = cells * step * step;
    const toWall = gradientToWall >= minGradient;
    const atRisk = inDep || (toWall && upslope >= minArea);
    const reason = inDep ? 'in a depression where water pools' : toWall ? (upslope >= minArea ? `ground rises ${(gradientToWall * 100).toFixed(1)}% away from the door and ${upslope.toFixed(0)} m² drains past it` : `ground rises towards the door but only ${upslope.toFixed(1)} m² drains past it`) : 'ground falls or is flat away from the door';
    return { id: d.id, at, facing: d.facing, gradientToWall, upslopeArea: upslope, radius, inDepression: inDep, atRisk, reason };
  });

  return {
    unit: 'm', step, nx, ny, x0: px0, y0: py0, height, slopePct, slopeDeg, aspect, flowDir, accumulation,
    maxSlopePct: maxP, meanSlopePct: sum / n, maxSlopeDeg: Math.atan(maxP / 100) * 180 / Math.PI,
    depressions, doors,
    assumptions: [
      'No drains, gutters, downpipes or soakaways: all rain stays on the ground surface.',
      'The ground is impermeable: no infiltration, soil type is not modelled.',
      'Rainfall is uniform over the plot; no intensity or duration is modelled, only where water goes.',
      `Terrain sampled on a ${step} m grid; D8 flow (8 neighbours) on that grid, so features smaller than ~${(step * 2).toFixed(1)} m are not resolved.`,
      'The house, fences and walls do not block flow; only the ground height function is used. Water leaves the plot at its edge.',
      `A door is at risk when it sits in a depression, or the ground rises towards it by at least ${(minGradient * 100).toFixed(0)}% and at least ${minArea} m² drains within ${radius} m of it.`,
    ],
  };
}

/** Doors in outer walls of floors at or below grade+0.5 m, with their outward normal and a point just outside. */
export function exteriorDoors(house: House): DoorSpot[] {
  const out: DoorSpot[] = [];
  for (const f of house.floors) {
    if (f.z > house.site.grade + 0.5) continue;
    const box = houseBox(f);
    f.walls.forEach((w, wi) => {
      if (!w.outer) return;
      const fr = wallFrame(w, box);
      w.ops.forEach((o, oi) => {
        if (o.kind !== 'door') return;
        out.push({ id: `${f.id}.walls[${wi}].ops[${oi}]`, floor: f.id, at: fr.at((o.a + o.b) / 2), normal: fr.n, facing: Math.round(((Math.atan2(fr.n[0], fr.n[1]) * 180 / Math.PI) + 360) % 360) });
      });
    });
  }
  return out;
}
