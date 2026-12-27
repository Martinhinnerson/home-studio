// Ground heights from a file, placed on a house's plan by its survey points (#385): `terrain import` and the editor's
// "Bring in heights from a file…". The file's part on the plot is cut out, thinned to what site.terrain holds (contour
// lines and spot heights) and written in the house's own metres, never with the file's coordinates.
// Pure: no file access, nothing leaves the computer.
import type { HouseDocument } from '../core/document.ts';
import type { House, P2, Rect } from '../core/spec.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';
import { distPointSeg, inRing } from '../geom/setbacks.ts';
import { groundAt, solveTerrain, walls } from '../geom/terrain.ts';
import { TERRAIN_DEFAULTS } from '../core/terrain.ts';
import type { HeightFile, HeightSummary } from './heights-file.ts';
import { FAR_METRES } from './parcel-import.ts';
import { converter, inDegrees, systemOf } from './crs.ts';
import { applyTransform, conversion, fitDatum, fromSpec, invertTransform, systemHint, UNIT_FACTOR, type Registration, type SystemHint, type Transform, type Units } from './registration.ts';
import { HeightFileError, sample, simplify, traceLevel, type SurveyFeature, type SurveyGrid } from './terrain-grid.ts';

/** How the file's coordinates become the plan's: to metres, from the file's system to that of the survey points when
 *  they differ (#674), then through the survey points (null: as they stand). */
export interface Place { factor: number; transform: Transform | null; systems?: { from: string; to: string } }
/** `from`: the file's coordinate system, when it is known. A file that is converted is in metres, or in degrees. */
export function placeOf(reg: Registration | null, units: Units, from?: string | null): Place {
  const systems = conversion(reg, from);
  return { factor: systems ? 1 : UNIT_FACTOR[units], transform: reg?.transform ?? null, ...(systems ? { systems } : {}) };
}
const onPlan = ({ factor, transform, systems }: Place, [e, n]: P2): P2 => {
  let p: P2 = [e * factor, n * factor];
  if (systems) p = converter(systemOf(systems.from)!, systemOf(systems.to)!)(p);
  return transform ? applyTransform(transform, p) : p;
};
const inFile = ({ factor, transform, systems }: Place, p: P2): P2 => {
  let q = transform ? applyTransform(invertTransform(transform), p) : p;
  if (systems) q = converter(systemOf(systems.to)!, systemOf(systems.from)!)(q);
  return [q[0] / factor, q[1] / factor];
};
const cornersOf = ([x0, y0, x1, y1]: Rect): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const boxOf = (p: P2[]): Rect => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];

/** The file's edges on the plan; bent when the file is in another system. */
export function extentOnPlan(s: HeightSummary, place: Place): P2[] {
  const c = cornersOf(s.extent), n = place.systems ? 8 : 1;
  return c.flatMap((a, i) => { const b = c[(i + 1) % 4]!; return Array.from({ length: n }, (_, k) => onPlan(place, [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])); });
}

/** Metres from the plot to what the file covers; 0 where they meet. */
function gapTo(s: HeightSummary, place: Place, plot: Rect): number {
  const [x0, y0, x1, y1] = boxOf(cornersOf(plot).map((p) => inFile(place, p))), [a0, b0, a1, b1] = s.extent;
  const gap = Math.hypot(Math.max(0, a0 - x1, x0 - a1), Math.max(0, b0 - y1, y0 - b1)) * place.factor * (place.transform?.scale ?? 1);
  if (Number.isNaN(gap)) return Infinity;       // no place on the earth
  return place.systems && inDegrees(systemOf(place.systems.from)) ? gap * 111_000 : gap;
}

/** Why the file cannot be placed, or null. degrees: latitude and longitude. unregistered: survey coordinates and no
 *  survey points. misfit: far away even through them. beside: near, but not on the plot. */
export function heightsProblem(s: HeightSummary, place: Place, plot: Rect): 'degrees' | 'unregistered' | 'misfit' | 'beside' | null {
  if (s.degrees && !(place.systems && s.kind === 'lines' && inDegrees(systemOf(place.systems.from)))) return 'degrees';
  const gap = gapTo(s, place, plot);
  return !gap ? null : gap <= FAR_METRES ? 'beside' : place.transform ? 'misfit' : 'unregistered';
}

/** For a file that lands far away: which coordinate system, or order of the coordinates, would put it near (#674). */
export const heightsHint = (s: HeightSummary, reg: Registration, units: Units, from: string | null, plot: Rect): SystemHint | null =>
  systemHint(reg, from, s.crs, (r, as, swap) => {
    const [a, b, c, d] = s.extent, turned: HeightSummary = swap ? { ...s, extent: [b, a, d, c] } : s, place = placeOf(r, units, as);
    return heightsProblem(turned, place, plot) !== 'degrees' && gapTo(turned, place, plot) <= FAR_METRES;
  });

/** The unit of the file: what it says, else the survey points', else the first that puts it on the plot. */
export function unitsOfFile(s: HeightSummary, reg: Registration | null, plot: Rect): Units {
  if (s.metres) return 'm';
  const usual = reg?.units ?? 'm';
  return ([usual, 'm', 'ft', 'cm', 'mm'] as const).find((u) => !gapTo(s, placeOf(reg, u), plot)) ?? usual;
}

// ---- the plot's part of the file ----------------------------------------------------------------------------------

/** The heights on and just past the plot, in metres above the file's zero (the sea). Plain data: a worker sends it. */
export interface HeightCut {
  place: Place; plot: Rect;
  /** at the file's own places, averaged to about the ground's grid; or lines and spots on the plan */
  grid?: SurveyGrid; features?: SurveyFeature[];
  /** lowest and highest on the plot */
  lo: number; hi: number;
  /** heights in the file, and of them on the plot */
  count: number; inside: number;
  /** the share of the plot with heights, 0 to 1 */
  covered: number;
  /** the file's heights where the house stands */
  house: { lo: number; hi: number; mid: number } | null;
}

/** Cuts the file to the plot, with a margin so that contours reach its edge. Cells without data stay without. */
export function cutHeights(file: HeightFile, place: Place, plot: Rect, footprint: Rect, step: number = TERRAIN_DEFAULTS.step): HeightCut {
  const on = ([x, y]: P2, r = plot) => x >= r[0] - 1e-6 && x <= r[2] + 1e-6 && y >= r[1] - 1e-6 && y <= r[3] + 1e-6;
  let lo = Infinity, hi = -Infinity, inside = 0;
  const take = (h: number) => { lo = Math.min(lo, h); hi = Math.max(hi, h); inside++; };
  const base = { place, plot };
  const mid = (r: Rect): P2 => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
  if (file.kind === 'lines') {
    const margin = 5, wide: Rect = [plot[0] - margin, plot[1] - margin, plot[2] + margin, plot[3] + margin], centre = mid(footprint);
    const features: SurveyFeature[] = [];
    let near = Infinity, at = NaN, count = 0, box: Rect | null = null;
    for (const f of file.features) {
      const points = f.points.map((p) => onPlan(place, p)), height = f.height * place.factor;
      count += points.length;
      points.forEach((p, i) => { const d = distPointSeg(centre, p, points[i + 1] ?? p); if (d < near) { near = d; at = height; } });
      const b = boxOf(points);
      box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
      if (b[0] > wide[2] || b[2] < wide[0] || b[1] > wide[3] || b[3] < wide[1]) continue;
      const parts = points.length === 1 ? (on(points[0]!) ? [points] : []) : clippedLines(points, plot);
      for (const part of parts) { features.push({ points: part, height }); part.forEach(() => take(height)); }
    }
    const w = box ? Math.max(0, Math.min(box[2], plot[2]) - Math.max(box[0], plot[0])) * Math.max(0, Math.min(box[3], plot[3]) - Math.max(box[1], plot[1])) : 0;
    if (!inside) throw new HeightFileError('empty', 'survey has no usable controls inside the plot');
    return { ...base, features, lo, hi, count, inside, covered: w / ((plot[2] - plot[0]) * (plot[3] - plot[1])), house: Number.isFinite(at) ? { lo: at, hi: at, mid: at } : null };
  }
  const g = file.grid, cell = Math.min(g.dx, g.dy) * place.factor * (place.transform?.scale ?? 1);
  const box = boxOf(cornersOf(plot).map((p) => inFile(place, p)));
  const window = (margin: number): Rect => [Math.max(0, Math.floor((box[0] - g.west) / g.dx) - margin), Math.max(0, Math.floor((g.north - box[3]) / g.dy) - margin),
    Math.min(g.width - 1, Math.ceil((box[2] - g.west) / g.dx) + margin), Math.min(g.height - 1, Math.ceil((g.north - box[1]) / g.dy) + margin)];
  let [c0, r0, c1, r1] = window(2);
  if (c0 > c1 || r0 > r1) throw new HeightFileError('empty', 'survey has no usable controls inside the plot');
  // finer than the ground's own grid says nothing more, and a huge plot is kept within bounds
  const k = Math.max(1, Math.round(step / cell), Math.ceil(Math.sqrt(((c1 - c0 + 1) * (r1 - r0 + 1)) / 40_000)));
  if (k > 1) [c0, r0, c1, r1] = window(2 * k);
  const width = Math.ceil((c1 - c0 + 1) / k), height = Math.ceil((r1 - r0 + 1) / k), values = new Float64Array(width * height);
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) {
    let sum = 0, n = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
      const col = c0 + c * k + i, row = r0 + r * k + j;
      const h = col <= c1 && row <= r1 ? g.values[row * g.width + col]! * place.factor : NaN;
      if (!Number.isFinite(h)) continue;
      sum += h; n++;
      if (on(onPlan(place, [g.west + col * g.dx, g.north - row * g.dy]))) take(h);
    }
    values[r * width + c] = n * 2 > k * k || n === k * k ? sum / n : NaN;
  }
  const grid: SurveyGrid = { width, height, west: g.west + (c0 + (k - 1) / 2) * g.dx, north: g.north - (r0 + (k - 1) / 2) * g.dy, dx: g.dx * k, dy: g.dy * k, values };
  const lattice = (r: Rect, n: number) => Array.from({ length: n * n }, (_, i) => sample(grid, inFile(place, [r[0] + (r[2] - r[0]) * ((i % n) + 0.5) / n, r[1] + (r[3] - r[1]) * (Math.floor(i / n) + 0.5) / n])));
  const known = lattice(plot, 40).filter(Number.isFinite), under = lattice(footprint, 9).filter(Number.isFinite);
  if (!known.length) throw new HeightFileError('empty', 'survey has no usable controls inside the plot');
  // cells so large that none has its middle on the plot still give it heights
  if (!inside) for (const h of known) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
  return { ...base, grid, lo, hi, count: g.width * g.height, inside, covered: known.length / 1600,
    house: under.length ? { lo: Math.min(...under), hi: Math.max(...under), mid: under.reduce((a, b) => a + b, 0) / under.length } : null };
}

// ---- lines clipped to the plot ------------------------------------------------------------------------------------

const distance = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The part of a segment inside the box. */
export function clip(a: P2, b: P2, bounds: Rect): [P2, P2] | undefined {
  let enter = 0, leave = 1;
  for (const axis of [0, 1] as const) {
    const delta = b[axis] - a[axis];
    const lo = bounds[axis], hi = bounds[axis + 2];
    if (!delta) {
      if (a[axis] < lo || a[axis] > hi) return;
      continue;
    }
    const from = (lo - a[axis]) / delta, to = (hi - a[axis]) / delta;
    enter = Math.max(enter, Math.min(from, to));
    leave = Math.min(leave, Math.max(from, to));
    if (enter > leave) return;
  }
  const at = (t: number): P2 => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  return [at(enter), at(leave)];
}

/** To the millimetre, never outside the box. */
export function roundIn([x, y]: P2, [left, bottom, right, top]: Rect): P2 {
  const mm = (v: number, lo: number, hi: number) =>
    Math.min(Math.floor(hi * 1000 + 1e-8), Math.max(Math.ceil(lo * 1000 - 1e-8), Math.round(v * 1000))) / 1000 + 0;
  return [mm(x, left, right), mm(y, bottom, top)];
}

export function clippedLines(points: P2[], bounds: Rect): P2[][] {
  const lines: P2[][] = [];
  let active: P2[] | undefined;
  let previous: P2 | undefined;
  for (let i = 1; i < points.length; i++) {
    const segment = clip(points[i - 1], points[i], bounds);
    if (!segment) { active = undefined; continue; }
    const [a, b] = segment.map(p => roundIn(p, bounds));
    if (!active || !previous || distance(previous, a) > 0) {
      active = [a];
      lines.push(active);
    }
    previous = b;
    // Keep vertices at least 1 cm apart after rounding to the YAML precision.
    if (distance(active[active.length - 1], b) >= 0.0100000001) active.push(b);
  }
  return lines.filter(line => line.length > 1);
}

// ---- thinned to what the ground holds -----------------------------------------------------------------------------

/** The most contour lines and spot heights, and corners of the lines, one import adds. */
export const MAX_CONTROLS = 100, MAX_VERTICES = 4096;

/** What a person made of the ground. Heights from an earlier file (`source: import`) are not among it. */
export interface HandMade { corners: boolean; points: number; lines: number; pads: number; sculpt: boolean }
type RawControl = { source?: unknown; flat?: unknown; at?: P2; points?: P2[]; closed?: unknown };
const rawTerrain = (raw: any) => {
  const t = raw?.site?.terrain ?? {}, list = (v: unknown): RawControl[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  return { corners: Array.isArray(t.corners), sculpt: !!t.sculpt, points: list(t.points), lines: list(t.lines) };
};
const byHand = (c: RawControl) => c.source !== 'import';
export function groundNow(raw: any): { hand: HandMade; imported: number } {
  const t = rawTerrain(raw), pads = t.lines.filter((l) => byHand(l) && l.flat === true).length;
  return {
    hand: { corners: t.corners, points: t.points.filter(byHand).length, lines: t.lines.filter(byHand).length - pads, pads, sculpt: t.sculpt },
    imported: [...t.points, ...t.lines].filter((c) => !byHand(c)).length,
  };
}

export interface HeightPlan {
  points: { at: P2; h: number }[];
  lines: { points: P2[]; h: number; closed: boolean }[];
  vertices: number;
  /** metres between the contour lines; null when the file has its own */
  interval: number | null;
}
export interface PlanOptions {
  /** the height above the sea that the garden's level (site.grade) has */
  level: number;
  /** metres between contour lines; without it the finest that stays within the limits */
  interval?: number;
  /** the ground made by hand goes, all but the flat areas */
  removeHand?: boolean;
}

const INTERVALS = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50];

/** The contour lines and spot heights to add. Lines at different heights are kept a cell of the ground apart, and the
 *  new ones two cells from what stays (made by hand, flat areas, pools, retaining walls): closer, they would pull the
 *  ground past both (src/geom/terrain.ts). */
export function planHeights(cut: HeightCut, house: House, raw: any, o: PlanOptions): HeightPlan {
  const { plot } = cut, step = house.site.terrain?.step ?? TERRAIN_DEFAULTS.step;
  const blocked = staying(house, raw, !!o.removeHand, 2 * step);
  const fits = (p: HeightPlan) => p.points.length + p.lines.length <= MAX_CONTROLS && p.vertices <= MAX_VERTICES;
  const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

  const attempt = (levels: { h: number; lines: P2[][] }[], spots: { at: P2; h: number; free?: number }[], interval: number | null, tolerance: number): HeightPlan => {
    const plan: HeightPlan = { points: [], lines: [], vertices: 0, interval }, taken = new Near(1.5 * step);
    for (const { h, lines } of levels) for (const line of lines) {
      const ring = line.length > 3 && distance(line[0]!, line[line.length - 1]!) < 1e-9;
      const dots = along(line, step / 2), free = dots.map((p) => !blocked(p) && !taken.other(p, h));
      const runs: P2[][] = [];
      dots.forEach((p, i) => { if (!free[i]) return; if (i && free[i - 1]) runs[runs.length - 1]!.push(p); else runs.push([p]); });
      for (const run of runs) {
        if (lengthOf(run) < (ring && runs.length === 1 ? 6 : 2) * step) continue;
        const whole = ring && run.length === dots.length;
        const kept = apart(simplify(run, tolerance));
        if (kept.length < 2) continue;
        const loop = whole ? kept.slice(0, -1) : kept, closed = whole && loop.length >= 3 && !selfCrossing(loop);
        const points = closed ? loop : kept;
        plan.lines.push({ points, h: r3(h - o.level), closed });
        plan.vertices += points.length;
        for (const p of run) taken.add(p, h);
      }
    }
    for (const s of spots) {
      const at = roundIn(s.at, plot);
      if (blocked(at) || taken.other(at, s.h) || (s.free !== undefined && taken.within(at, s.free))) continue;
      plan.points.push({ at, h: r3(s.h - o.level) });
      taken.add(at, s.h);
    }
    return plan;
  };

  let best: HeightPlan | undefined;
  if (cut.features) {
    const spots = spread(cut.features.filter((f) => f.points.length === 1).map((f) => ({ at: f.points[0]!, h: f.height })), 40);
    const heights = [...new Set(cut.features.filter((f) => f.points.length > 1).map((f) => f.height))].sort((a, b) => a - b);
    for (const [every, tolerance] of [[1, 0.05], [1, 0.15], [2, 0.15], [4, 0.2], [5, 0.2], [10, 0.3], [20, 0.4], [50, 0.5], [200, 0.5]] as const) {
      const some = heights.filter((_, i) => i % every === 0);
      best = attempt(some.map((h) => ({ h, lines: cut.features!.filter((f) => f.points.length > 1 && f.height === h).map((f) => f.points) })), spots, null, tolerance);
      if (fits(best)) break;
    }
  } else {
    let grid = cut.grid!;
    const at = (g: SurveyGrid) => (c: number, r: number) => onPlan(cut.place, [g.west + c * g.dx, g.north - r * g.dy]);
    const grids = (interval: number) => {
      const first = Math.ceil((cut.lo - o.level) / interval - 1e-9), last = Math.floor((cut.hi - o.level) / interval + 1e-9);
      if (last - first > 1000) throw new Error('too many contour cells or levels; try a larger --interval');
      const n = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
      const weight = (i: number) => (i % 10 === 0 ? 0 : i % 5 === 0 ? 1 : i % 2 === 0 ? 2 : 3);     // on a steep bank the round heights stay
      const local = at(grid);
      const levels = n.sort((a, b) => weight(a) - weight(b) || a - b).map((i) => {
        const h = o.level + i * interval;
        return { h, lines: traceLevel(grid, [0, 0, grid.width - 1, grid.height - 1], h, local).flatMap((l) => clippedLines(l, plot)) };
      });
      return attempt(levels, [...peaks(grid, local, plot, interval, o.level), ...between(grid, cut)], interval, 0.05);
    };
    if (o.interval !== undefined) best = grids(o.interval);
    else {
      let i = INTERVALS.findIndex((x) => (cut.hi - cut.lo) / x <= 40);
      if (i < 0) i = INTERVALS.length - 1;
      best = grids(INTERVALS[i]!);
      // a survey's noise makes many small rings: even it out before giving up detail
      for (let n = 0; n < 2 && !fits(best); n++) { grid = smooth(grid); best = grids(INTERVALS[i]!); }
      while (!fits(best) && ++i < INTERVALS.length) best = grids(INTERVALS[i]!);
    }
  }
  if (!best || !fits(best)) throw new HeightFileError('size', `import exceeds ${MAX_CONTROLS} contour lines and spot heights or ${MAX_VERTICES} contour vertices; try a larger --interval`);
  if (!best.points.length && !best.lines.length) throw new HeightFileError('empty', 'survey has no usable controls inside the plot');
  return best;
}

/** Whether a place is too near something of the ground that stays: made by hand, flat areas, pools, retaining walls,
 *  ramps (their width), and where the house keeps heights from a file out (site.terrain.import, #798). */
function staying(house: House, raw: any, removeHand: boolean, reach: number): (p: P2) => boolean {
  const t = rawTerrain(raw), points: P2[] = [], segments: [P2, P2][] = [], areas: P2[][] = [], out = inKeptOut(keptOut(house), reach);
  const line = (p: P2[], closed: boolean) => p.forEach((a, i) => { const b = p[i + 1] ?? (closed ? p[0]! : null); if (b) segments.push([a, b]); });
  if (!removeHand) {
    if (t.corners) points.push(...cornersOf(house.site.plot));
    for (const c of t.points) if (byHand(c) && Array.isArray(c.at)) points.push(c.at);
  }
  for (const l of t.lines) {
    if (!byHand(l) || !Array.isArray(l.points)) continue;
    if (l.flat === true) areas.push(l.points); else if (!removeHand) line(l.points, l.closed === true);
  }
  for (const f of house.site.features ?? []) if (f.type === 'pool' && f.points.length > 2) areas.push(f.points.map((p) => [p[0], p[1]] as P2));
  for (const a of areas) line(a, true);
  for (const s of walls(house.site).flat()) segments.push([s.a, s.b]);
  return (p) => points.some((q) => distance(p, q) < reach) || segments.some(([a, b]) => distPointSeg(p, a, b) < reach) || areas.some((a) => inRing(p, a)) || out(p);
}

/** Where heights from a file do not go besides the margin round the ground that stays (#798): the ramps, the outlines
 *  of site.terrain.import.exclude and the garden features its keep_clear names. Bands: a centre line and half its width. */
export function keptOut(house: House, o: { ramps?: boolean } = {}): { areas: P2[][]; bands: { points: P2[]; closed: boolean; half: number }[] } {
  const { site } = house, kept = site.terrain?.import, areas: P2[][] = [...(kept?.exclude ?? [])], bands: { points: P2[]; closed: boolean; half: number }[] = [];
  if (o.ramps !== false) for (const r of site.ramps ?? []) if (r.points.length > 1) bands.push({ points: r.points, closed: false, half: r.width / 2 + (r.walls ? r.walls.thickness : 0) });
  for (const name of kept?.keep_clear ?? []) {
    const f = (site.features ?? []).find((x) => x.uid === name || x.src === name) ?? (site.features ?? []).find((x) => x.name === name);
    if (!f) throw new Error(`site.terrain.import.keep_clear: no garden feature is named ${JSON.stringify(name)} (site.features: its name or id)`);
    if (f.shape === 'area') areas.push(f.points.map((p) => [p[0], p[1]] as P2));
    else bands.push({ points: f.points.map((p) => [p[0], p[1]] as P2), closed: f.closed, half: (f.width ?? 0) / 2 });
  }
  return { areas, bands };
}

/** Whether a place lies in what keptOut gives, or nearer to it than `reach`. */
export function inKeptOut(out: ReturnType<typeof keptOut>, reach: number): (p: P2) => boolean {
  const segs: [P2, P2, number][] = [];
  const line = (p: P2[], closed: boolean, wide: number) => p.forEach((a, i) => { const b = p[i + 1] ?? (closed ? p[0]! : null); if (b) segs.push([a, b, wide]); });
  for (const a of out.areas) line(a, true, 0);
  for (const b of out.bands) line(b.points, b.closed, b.half);
  return (p) => out.areas.some((a) => inRing(p, a)) || segs.some(([a, b, wide]) => distPointSeg(p, a, b) < reach + wide);
}

/** The parts of a line outside what is blocked, looked at every `every` metres: the line itself when nothing of it is. */
export function linesOutside(line: P2[], blocked: (p: P2) => boolean, every: number): P2[][] {
  const dots = along(line, every);
  if (!dots.some(blocked)) return [line];
  const runs: P2[][] = [];
  dots.forEach((p, i) => { if (blocked(p)) return; if (i && !blocked(dots[i - 1]!)) runs[runs.length - 1]!.push(p); else runs.push([p]); });
  return runs.map((r) => apart(simplify(r, 0.02))).filter((r) => r.length > 1);
}

/** Places with their heights, found by how near they are. */
class Near {
  private cells = new Map<string, [number, number, number][]>();
  private all: P2[] = [];
  constructor(private gap: number) {}
  add(p: P2, h: number) {
    const key = `${Math.floor(p[0] / this.gap)} ${Math.floor(p[1] / this.gap)}`, cell = this.cells.get(key);
    if (cell) cell.push([p[0], p[1], h]); else this.cells.set(key, [[p[0], p[1], h]]);
    this.all.push(p);
  }
  /** something at another height is nearer than the gap */
  other(p: P2, h: number): boolean {
    const i = Math.floor(p[0] / this.gap), j = Math.floor(p[1] / this.gap);
    for (let y = j - 1; y <= j + 1; y++) for (let x = i - 1; x <= i + 1; x++) {
      for (const q of this.cells.get(`${x} ${y}`) ?? []) if (Math.abs(q[2] - h) > 1e-9 && Math.hypot(q[0] - p[0], q[1] - p[1]) < this.gap) return true;
    }
    return false;
  }
  within(p: P2, reach: number): boolean { return this.all.some((q) => distance(p, q) < reach); }
}

function along(points: P2[], every: number): P2[] {
  const out: P2[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, n = Math.max(1, Math.ceil(distance(a, b) / every));
    for (let k = 1; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    out.push(b);
  }
  return out;
}
const lengthOf = (p: P2[]) => p.reduce((sum, q, i) => (i ? sum + distance(p[i - 1]!, q) : 0), 0);
/** To the millimetre, and no two corners in a row on one spot. */
function apart(points: P2[]): P2[] {
  const out: P2[] = [];
  for (const p of points) {
    const q: P2 = [Math.round(p[0] * 1000) / 1000 + 0, Math.round(p[1] * 1000) / 1000 + 0];
    if (!out.length || distance(out[out.length - 1]!, q) > 0.0101) out.push(q);
  }
  return out;
}

/** At most `most` of the spots, as far from each other as they go. */
function spread(spots: { at: P2; h: number }[], most: number): { at: P2; h: number }[] {
  if (spots.length <= most) return spots;
  const out = [spots[0]!], d = spots.map((s) => distance(s.at, spots[0]!.at));
  while (out.length < most) {
    let k = 0;
    for (let i = 1; i < d.length; i++) if (d[i]! > d[k]!) k = i;
    if (d[k]! < 0.5) break;
    out.push(spots[k]!);
    spots.forEach((s, i) => { d[i] = Math.min(d[i]!, distance(s.at, spots[k]!.at)); });
  }
  return out;
}

/** Tops and hollows, the highest and lowest within 4 cells, that a quarter of the interval or more lies between and the
 *  nearest line: those that stand out most first. */
function peaks(g: SurveyGrid, local: (c: number, r: number) => P2, plot: Rect, interval: number, level: number): { at: P2; h: number; free: number }[] {
  const out: { at: P2; h: number; by: number; free: number }[] = [], R = 4;
  const at = (c: number, r: number) => g.values[r * g.width + c]!;
  for (let r = R; r < g.height - R; r++) for (let c = R; c < g.width - R; c++) {
    const h = at(c, r), up = h > at(c + 1, r);
    let is = Number.isFinite(h), same = 0;
    for (let j = -R; is && j <= R; j++) for (let i = -R; i <= R; i++) {
      const q = at(c + i, r + j);
      if (q === h && ++same > 5) { is = false; break; }        // level ground is no top
      if (!(up ? q <= h : q >= h)) { is = false; break; }
    }
    if (!is) continue;
    const p = local(c, r), off = (h - level) / interval, by = Math.abs(off - Math.round(off)) * interval;
    if (by >= Math.max(interval / 4, 0.05) && clip(p, p, plot)) out.push({ at: p, h, by, free: 2 });
  }
  return out.sort((a, b) => b.by - a.by).slice(0, 15);
}

/** Spot heights over the plot, its corners among them, for where no line runs near: flat ground has none. */
function between(g: SurveyGrid, { plot, place }: HeightCut): { at: P2; h: number; free: number }[] {
  const w = plot[2] - plot[0], d = plot[3] - plot[1], s = Math.max(w, d) / 6, nx = Math.max(1, Math.round(w / s)), ny = Math.max(1, Math.round(d / s));
  const out: { at: P2; h: number; free: number }[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const at: P2 = [plot[0] + (w * i) / nx, plot[1] + (d * j) / ny], h = sample(g, inFile(place, at));
    if (Number.isFinite(h)) out.push({ at, h, free: s / 2 });
  }
  return out;
}

/** Each height evened out with its neighbours. */
function smooth(g: SurveyGrid): SurveyGrid {
  const values = new Float64Array(g.values.length);
  for (let r = 0; r < g.height; r++) for (let c = 0; c < g.width; c++) {
    if (!Number.isFinite(g.values[r * g.width + c]!)) { values[r * g.width + c] = NaN; continue; }
    let sum = 0, n = 0;
    for (let j = Math.max(0, r - 1); j <= Math.min(g.height - 1, r + 1); j++) for (let i = Math.max(0, c - 1); i <= Math.min(g.width - 1, c + 1); i++) {
      const h = g.values[j * g.width + i]!, w = (i === c ? 2 : 1) * (j === r ? 2 : 1);
      if (Number.isFinite(h)) { sum += h * w; n += w; }
    }
    values[r * g.width + c] = sum / n;
  }
  return { ...g, values };
}

// ---- writing ------------------------------------------------------------------------------------------------------

/** Writes the plan: the heights of an earlier file go, what was made by hand stays unless `removeHand`, and flat areas
 *  always. A plot that only follows the walls is written down: the heights reach its edge, and must stay inside it.
 *  `zero`: the height above the sea of the house's zero, kept with the survey points for the next file. */
export function writeHeights(doc: HouseDocument, plan: HeightPlan, o: { removeHand?: boolean; zero?: number } = {}): void {
  const raw = doc.raw(), t = rawTerrain(raw), at = ['site', 'terrain'];
  if (!Array.isArray(raw?.site?.plot)) doc.set(['site', 'plot'], [...doc.house().site.plot]);
  if (raw?.site?.terrain === undefined || raw.site.terrain === null) doc.set(at, {});
  if (o.removeHand && t.corners) doc.remove([...at, 'corners']);
  if (o.removeHand && t.sculpt) doc.remove([...at, 'sculpt']);
  const put = (key: 'points' | 'lines', gone: (c: RawControl) => boolean, add: Record<string, unknown>[]) => {
    const had: RawControl[] = Array.isArray(raw?.site?.terrain?.[key]) ? raw.site.terrain[key] : [];
    const drop = had.map((c, i) => (gone(c) ? i : -1)).filter((i) => i >= 0);
    if (drop.length === had.length) {
      if (add.length) doc.set([...at, key], add); else if (had.length) doc.remove([...at, key]);
      return;
    }
    for (const i of drop.reverse()) doc.remove([...at, key, i]);
    for (const entry of add) doc.insert([...at, key], Infinity, entry);
  };
  put('points', (c) => !byHand(c) || !!o.removeHand, plan.points.map((p) => ({ at: p.at, h: p.h, source: 'import' })));
  put('lines', (c) => !byHand(c) || (!!o.removeHand && c.flat !== true), plan.lines.map((l) => ({ points: l.points, h: l.h, ...(l.closed ? { closed: true } : {}), source: 'import' })));
  // with survey points the height lives with them: one home, so what the house itself said goes
  if (o.zero !== undefined && raw?.site?.registration && Math.abs((raw.site.registration.datum ?? 0) - o.zero) > 5e-4) {
    doc.set(['site', 'registration', 'datum'], o.zero);
    if (raw.site.datum !== undefined) doc.remove(['site', 'datum']);
  }
}

/** The lowest and highest ground round the house, in metres from the house's zero. */
export function groundRound(house: House): { lo: number; hi: number } | null {
  const { site } = house, [x0, y0, x1, y1] = site.plot;
  if (!site.terrain) return null;
  const ground = solveTerrain({ ...site, terrain: { ...site.terrain, step: Math.max(site.terrain.step, Math.max(x1 - x0, y1 - y0) / 120) } });
  if (!ground) return null;
  const f = site.footprint, ring = along([...cornersOf(f), [f[0], f[1]]], 1).map(([x, y]) => groundAt(ground, x, y));
  return { lo: Math.min(...ring), hi: Math.max(...ring) };
}

/** How high above the sea the house's zero lies, by the survey points: the datum, else their heights. Null: not known. */
export function zeroOf(reg: Registration | null): number | null {
  if (!reg) return null;
  return reg.datum || (reg.controls.some((c) => c.localZ !== undefined && c.surveyZ !== undefined) ? fitDatum(reg.controls, UNIT_FACTOR[reg.units]) : null);
}

/** The height above the sea of the house's zero (z = 0), and where it is written: with the survey points when they
 *  give it (they win), else site.datum. Null: not known. */
export function houseZero(site: House['site']): { zero: number; from: 'survey points' | 'site.datum' } | null {
  const survey = site.registration ? zeroOf(fromSpec(site.registration)) : null;
  if (survey !== null) return { zero: survey, from: 'survey points' };
  return site.datum === undefined ? null : { zero: site.datum, from: 'site.datum' };
}
