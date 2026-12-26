// Slope and rain runoff study (#251, F6). Pure: a height function in, grids and findings out.
// Slope, aspect, D8 flow direction and accumulation, depressions (priority flood) and exterior doors with water
// draining towards them. Assumptions are listed in the result, never hidden.
import { areaRaw, areaText, lenRaw, lenText, showLength } from '../core/display-units.ts';
import type { House, P2, Rect } from '../core/spec.ts';
import { houseBox, wallFrame } from '../core/sun-study.ts';
import type { Surface } from './cut-fill.ts';
import { dirToSite, toSite } from '../core/frame.ts';

/** A basin: neighbouring cells that hold water, merged. `depth`, `area` and `volume` are approximate (grid).
 *  `enclosed`: walled in with no way out over the ground, so depth and volume depend on the rain (both null). */
export interface Depression { x: number; y: number; depth: number | null; area: number; volume: number | null; bottom: number; spill: number | null; enclosed: boolean; cells: number[] }
export interface DoorSpot { id: string; floor: string; at: P2; normal: P2; facing: number; name?: string }
export interface DoorRunoff {
  id: string; floor: string; name?: string; at: P2; facing: number;
  /** ground rise per metre running outward from the wall (positive: ground higher outside, water comes to the wall) */
  gradientToWall: number;
  /** area (m²) of ground whose water runs through the disk of `radius` round the door (the disk included) */
  upslopeArea: number; radius: number; inDepression: boolean; atRisk: boolean; reason: string;
}
/** What water cannot pass: the insides of `solid` polygons (and their edges), and thin `lines`. */
export interface Barriers { solid: P2[][]; lines: [P2, P2][] }
export interface RunoffOptions { step?: number; doors?: DoorSpot[]; doorRadius?: number; minGradient?: number; minArea?: number; barriers?: Barriers; minBasinDepth?: number; minBasinArea?: number }
export interface Runoff {
  unit: 'm'; step: number; nx: number; ny: number; x0: number; y0: number;
  height: Float32Array; slopePct: Float32Array; slopeDeg: Float32Array;
  /** downhill compass-style bearing in degrees (0 = +y, 90 = +x); NaN on flat ground */
  aspect: Float32Array;
  /** D8 index 0..7 into DIRS of the way down (over flats: the way out), -1 for a sink or where water leaves the plot */
  flowDir: Int8Array;
  /** cells draining through each cell, itself included */
  accumulation: Float32Array;
  /** 1: covered by a building (no water there) */
  solid: Uint8Array;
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

  // barriers: cells inside a building, and the links between neighbouring cells that a wall or fence cuts
  const block = blockage(opts.barriers, px0, py0, step, nx, ny);
  const solid = block.solid;
  const open = (k: number, d: number): number => {
    const i = k % nx, a = i + DIRS[d][0], b = (k - i) / nx + DIRS[d][1];
    if (a < 0 || b < 0 || a >= nx || b >= ny) return -1;
    const m = id(a, b);
    return solid[m] || solid[k] || block.cut(px0 + i * step, py0 + ((k - i) / nx) * step, px0 + a * step, py0 + b * step) ? -1 : m;
  };
  // links are tested once
  const links = new Int32Array(n * 8);
  for (let k = 0; k < n; k++) for (let d = 0; d < 8; d++) links[k * 8 + d] = open(k, d);

  // D8 flow direction: steepest descent
  const flowDir = new Int8Array(n).fill(-1);
  for (let k = 0; k < n; k++) {
    const i = k % nx, j = (k - i) / nx;
    if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) continue;   // water at the plot's edge has left
    let best = EPS, bd = -1;
    for (let d = 0; d < 8; d++) {
      const m = links[k * 8 + d]; if (m < 0) continue;
      const drop = (height[k] - height[m]) / (step * Math.hypot(DIRS[d][0], DIRS[d][1]));
      if (drop > best) { best = drop; bd = d; }
    }
    flowDir[k] = bd;
  }

  // priority flood from the plot edge, over open links only, gives the level each cell fills to
  const filled = new Float32Array(n).fill(Infinity), done = new Uint8Array(n), parent = new Int8Array(n).fill(-1);
  const heap: number[] = [];
  const less = (a: number, b: number) => filled[a] < filled[b];
  const push = (k: number) => { heap.push(k); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (!less(heap[c], heap[p])) break; [heap[c], heap[p]] = [heap[p], heap[c]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let c = 0; for (;;) { let m = c; const l = 2 * c + 1, r = l + 1; if (l < heap.length && less(heap[l], heap[m])) m = l; if (r < heap.length && less(heap[r], heap[m])) m = r; if (m === c) break; [heap[c], heap[m]] = [heap[m], heap[c]]; c = m; } } return top; };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) { const k = id(i, j); if (solid[k]) continue; filled[k] = height[k]; done[k] = 1; push(k); }
  while (heap.length) {
    const k = pop();
    for (let d = 0; d < 8; d++) {
      const m = links[k * 8 + d]; if (m < 0 || done[m]) continue;
      done[m] = 1; filled[m] = Math.max(height[m], filled[k]); parent[m] = (d + 4) % 8; push(m);
    }
  }
  // flat ground that is not under water drains the way the flood came in
  for (let k = 0; k < n; k++) {
    if (flowDir[k] >= 0 || parent[k] < 0 || filled[k] - height[k] > EPS) continue;
    if (height[links[k * 8 + parent[k]]] <= height[k]) flowDir[k] = parent[k];
  }
  // accumulation, upstream cells first (the flow graph has no cycles); water leaving the plot edge is lost
  const into = new Int32Array(n);
  for (let k = 0; k < n; k++) if (flowDir[k] >= 0) into[links[k * 8 + flowDir[k]]]++;
  const order: number[] = [];
  for (let k = 0; k < n; k++) if (!into[k]) order.push(k);
  const accumulation = new Float32Array(n);
  for (let k = 0; k < n; k++) accumulation[k] = solid[k] ? 0 : 1;
  for (let q = 0; q < order.length; q++) {
    const k = order[q]; if (flowDir[k] < 0) continue;
    const m = links[k * 8 + flowDir[k]];
    accumulation[m] += accumulation[k];
    if (!--into[m]) order.push(m);
  }

  // basins: connected wet cells merged; connected cells the flood never reached are walled in
  const depressions: Depression[] = [], seen = new Uint8Array(n), cellArea = step * step;
  const minDepth = opts.minBasinDepth ?? 0.02, minBasin = opts.minBasinArea ?? 1;
  const wet = (k: number) => !solid[k] && (!done[k] || filled[k] - height[k] > EPS);
  for (let s = 0; s < n; s++) {
    if (seen[s] || !wet(s)) continue;
    const enclosed = !done[s], cells: number[] = [s]; seen[s] = 1;
    let depth = 0, volume = 0, bk = s, spill = -Infinity;
    for (let q = 0; q < cells.length; q++) {
      const k = cells[q];
      if (enclosed) { if (height[k] < height[bk]) bk = k; }
      else {
        const d = filled[k] - height[k];
        volume += d * cellArea; spill = Math.max(spill, filled[k]);
        if (d > depth) { depth = d; bk = k; }
      }
      for (let d = 0; d < 8; d++) { const m = links[k * 8 + d]; if (m >= 0 && !seen[m] && wet(m) && !done[m] === enclosed) { seen[m] = 1; cells.push(m); } }
    }
    const area = cells.length * cellArea;
    if (area < minBasin || (!enclosed && depth < minDepth)) continue;
    const bi = bk % nx, bj = (bk - bi) / nx;
    depressions.push({ x: px0 + bi * step, y: py0 + bj * step, depth: enclosed ? null : depth, area, volume: enclosed ? null : volume, bottom: height[bk], spill: enclosed ? null : spill, enclosed, cells });
  }
  depressions.sort((a, b) => (b.volume ?? Infinity) - (a.volume ?? Infinity));
  const pooled = new Uint8Array(n);
  for (const d of depressions) for (const k of d.cells) pooled[k] = 1;

  const radius = opts.doorRadius ?? 1, minGradient = opts.minGradient ?? 0.01, minArea = opts.minArea ?? 5;
  const doors = (opts.doors ?? []).map((d): DoorRunoff => {
    const at = d.at, h = (x: number, y: number) => surface(x, y);
    const e = Math.max(step / 2, 0.25);
    // ground rise per metre, outward from the door: positive means water arrives at the wall. A wall or fence
    // just outside keeps the ground beyond it away, so then it counts as level.
    const out: P2 = [at[0] + d.normal[0] * 2 * e, at[1] + d.normal[1] * 2 * e];
    const gradientToWall = block.cut(at[0], at[1], out[0], out[1]) ? 0 : (h(out[0], out[1]) - h(at[0], at[1])) / (2 * e);
    let inDep = false, cells = 0;
    const r = Math.ceil(radius / step), through = new Uint8Array(n);
    const ci = Math.round((at[0] - px0) / step), cj = Math.round((at[1] - py0) / step);
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      const x = px0 + i * step, y = py0 + j * step;
      // on the door's side of every wall and fence, and not inside a building
      if (i < 0 || j < 0 || i >= nx || j >= ny || Math.hypot(x - at[0], y - at[1]) > radius || solid[id(i, j)] || block.cut(at[0], at[1], x, y)) continue;
      through[id(i, j)] = 1; cells++;
      if (pooled[id(i, j)]) inDep = true;
    }
    // contributing area: every cell whose flow path passes through the disk (downstream first)
    for (let q = order.length - 1; q >= 0; q--) {
      const k = order[q];
      if (!through[k] && flowDir[k] >= 0 && through[links[k * 8 + flowDir[k]]]) { through[k] = 1; cells++; }
    }
    const upslope = cells * step * step;
    const toWall = gradientToWall >= minGradient;
    const atRisk = inDep || (toWall && upslope >= minArea);
    const reason = inDep ? 'in a basin where water pools' : toWall ? (upslope >= minArea ? `ground rises ${(gradientToWall * 100).toFixed(1)}% away from the door and ${areaText(upslope, 0)} drains past it` : `ground rises towards the door but only ${areaText(upslope, 1)} drains past it`) : 'ground falls or is flat away from the door';
    return { id: d.id, floor: d.floor, name: d.name, at, facing: d.facing, gradientToWall, upslopeArea: upslope, radius, inDepression: inDep, atRisk, reason };
  });

  return {
    unit: 'm', step, nx, ny, x0: px0, y0: py0, height, slopePct, slopeDeg, aspect, flowDir, accumulation, solid,
    maxSlopePct: maxP, meanSlopePct: sum / n, maxSlopeDeg: Math.atan(maxP / 100) * 180 / Math.PI,
    depressions, doors,
    assumptions: [
      'No drains, gutters, downpipes or soakaways: all rain stays on the ground surface.',
      'The ground is impermeable: no infiltration, soil type is not modelled.',
      'Rainfall is uniform over the plot; no intensity or duration is modelled, only where water goes.',
      `The ground is read every ${lenRaw(step)} and water is followed downhill from point to point, so anything smaller than about ${lenText((step * 2), 1)} is missed.`,
      opts.barriers
        ? 'Water goes round buildings, garden walls and board, panel or glass fences. Picket, mesh and bar fences, gates, hedges and kerbs let it through; ramps, decks and things standing outdoors are ignored. Water leaves the plot at its edge.'
        : 'Nothing blocks the flow; only the ground height is used. Water leaves the plot at its edge.',
      `Basins shallower than ${showLength(minDepth, (m) => `${(m * 100).toFixed(0)} cm`)} or smaller than ${areaRaw(minBasin)} are left out; depth and volume are approximate.`,
      `A door is at risk when it sits in a basin, or the ground rises towards it by at least ${(minGradient * 100).toFixed(0)}% and at least ${areaRaw(minArea)} drains within ${lenRaw(radius)} of it.`,
    ],
  };
}

const inPoly = (x: number, y: number, p: P2[]): boolean => {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if ((a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
};

/** Whether (x, y) is inside or on the edge of the polygon. */
const onOrIn = (x: number, y: number, p: P2[]): boolean => inPoly(x, y, p) || p.some((a, i) => {
  const b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / L));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < 1e-6;
});

/** Does the way p→q meet the segment a–b? A point on the segment's line counts as being on its left. */
function meets(px: number, py: number, qx: number, qy: number, a: P2, b: P2): boolean {
  const side = (x: number, y: number) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -1e-9;
  if (side(px, py) === side(qx, qy)) return false;
  const o = (x: number, y: number) => (qx - px) * (y - py) - (qy - py) * (x - px);
  const u = o(a[0], a[1]), v = o(b[0], b[1]);
  return (u >= -1e-9 && v <= 1e-9) || (u <= 1e-9 && v >= -1e-9);
}

/** The barriers on the grid: the cells buildings cover, and a test for a way cut by a wall or fence. */
function blockage(b: Barriers | undefined, x0: number, y0: number, step: number, nx: number, ny: number) {
  const solid = new Uint8Array(nx * ny);
  const segs: [P2, P2][] = [...(b?.lines ?? [])];
  for (const p of b?.solid ?? []) {
    const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    for (let j = Math.max(0, Math.ceil((Math.min(...ys) - y0) / step - 1e-6)); j < ny && y0 + j * step <= Math.max(...ys) + 1e-6; j++)
      for (let i = Math.max(0, Math.ceil((Math.min(...xs) - x0) / step - 1e-6)); i < nx && x0 + i * step <= Math.max(...xs) + 1e-6; i++)
        if (onOrIn(x0 + i * step, y0 + j * step, p)) solid[j * nx + i] = 1;
    p.forEach((a, i) => segs.push([a, p[(i + 1) % p.length]]));
  }
  // segments by 1 m bucket, so a long wall list is not walked for every link
  const buckets = new Map<string, number[]>();
  segs.forEach(([a, c], k) => {
    for (let i = Math.floor(Math.min(a[0], c[0]) - 0.01); i <= Math.floor(Math.max(a[0], c[0]) + 0.01); i++)
      for (let j = Math.floor(Math.min(a[1], c[1]) - 0.01); j <= Math.floor(Math.max(a[1], c[1]) + 0.01); j++) {
        const key = i + ',' + j;
        (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(k);
      }
  });
  const cut = (px: number, py: number, qx: number, qy: number): boolean => {
    if (!segs.length) return false;
    for (let i = Math.floor(Math.min(px, qx)); i <= Math.floor(Math.max(px, qx)); i++)
      for (let j = Math.floor(Math.min(py, qy)); j <= Math.floor(Math.max(py, qy)); j++)
        for (const k of buckets.get(i + ',' + j) ?? []) if (meets(px, py, qx, qy, segs[k][0], segs[k][1])) return true;
    return false;
  };
  return { solid, cut };
}

/** Doors in outer walls of floors no more than 0.5 m above the ground outside them (without `surface`: above
 *  grade), with their outward normal and a point just outside. Outward is the side with no room; an angled wall's
 *  normal is square to the wall (its `out` only picks the side). */
export function exteriorDoors(house: House, surface?: (x: number, y: number) => number): DoorSpot[] {
  const out: DoorSpot[] = [];
  for (const f of house.floors) {
    const box = houseBox(f);
    const rooms: P2[][] = f.rooms.flatMap(r => r.points?.length ? [r.points as P2[]]
      : r.rects.map(([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d]] as P2[]));
    f.walls.forEach((w, wi) => {
      if (!w.outer) return;
      const fr = wallFrame(w, box), angled = w.angle != null && !!w.origin && w.length != null;
      const rad = (w.angle ?? 0) * Math.PI / 180;
      const half = angled ? (w.thickness ?? 0.2) / 2 : (w.horiz ? w.rect[3] - w.rect[1] : w.rect[2] - w.rect[0]) / 2;
      w.ops.forEach((o, oi) => {
        if (o.kind !== 'door') return;
        const u = (o.a + o.b) / 2;
        const mid: P2 = angled ? [w.origin![0] + Math.cos(rad) * u, w.origin![1] + Math.sin(rad) * u]
          : w.horiz ? [u, (w.rect[1] + w.rect[3]) / 2] : [(w.rect[0] + w.rect[2]) / 2, u];
        let n: P2 = angled ? [-Math.sin(rad), Math.cos(rad)] : fr.n;
        if (angled && (n[0] * fr.n[0] + n[1] * fr.n[1]) < 0) n = [-n[0], -n[1]];
        const inside = (s: number) => rooms.some(p => inPoly(mid[0] + n[0] * s * (half + 0.15), mid[1] + n[1] * s * (half + 0.15), p));
        if (inside(1) && !inside(-1)) n = [-n[0], -n[1]];
        const at = toSite(f.frame, [mid[0] + n[0] * (half + 0.05), mid[1] + n[1] * (half + 0.05)]);
        if (f.z > (surface ? surface(at[0], at[1]) : house.site.grade) + 0.5) return;
        const name = f.doors.find(d => Math.hypot((d.hinge[0] + d.free[0]) / 2 - mid[0], (d.hinge[1] + d.free[1]) / 2 - mid[1]) < 0.6)?.name;
        n = dirToSite(f.frame, n);
        out.push({ id: `${f.id}.walls[${wi}].ops[${oi}]`, floor: f.id, name, at, normal: n, facing: Math.round(((Math.atan2(n[0], n[1]) * 180 / Math.PI) + 360) % 360) });
      });
    });
  }
  return out;
}
