import type { P2, Rect } from '../core/spec.ts';

export interface SurveyGrid {
  width: number;
  height: number;
  west: number;
  north: number;
  dx: number;
  dy: number;
  values: Float64Array;
}

export interface SurveyFeature {
  points: P2[];
  height: number;
}

/** What is wrong with a height file, for the words the editor has for it; the message is the command line's. */
export type HeightFileProblem = 'format' | 'truncated' | 'size' | 'degrees' | 'units' | 'compression' | 'empty';
export class HeightFileError extends Error {
  constructor(readonly kind: HeightFileProblem, message: string) { super(message); }
}
/** The most heights one grid may hold: 3 x 3 km at 1 m. */
export const MAX_SAMPLES = 10_000_000;

/** An ESRI ASCII grid. Read token by token: a list of them all would take many times the file's size. */
export function readAsciiGrid(text: string): SurveyGrid {
  const word = /\S+/g;
  const next = () => word.exec(text)?.[0];
  const fields: Record<string, number> = Object.create(null);
  let token = next();
  while (/^(ncols|nrows|[xy]ll(corner|center)|cellsize|nodata_value)$/i.test(token ?? '')) {
    const key = token!.toLowerCase();
    if (Object.hasOwn(fields, key)) throw new HeightFileError('format', `duplicate ASCII grid header ${key}`);
    fields[key] = Number(next());
    if (!Number.isFinite(fields[key])) throw new HeightFileError('format', `invalid ASCII grid header ${key}`);
    token = next();
  }
  const { ncols: width, nrows: height, cellsize: step } = fields;
  const wrong = (kind: HeightFileProblem) => new HeightFileError(kind, 'invalid ASCII grid size, cell spacing or sample count');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || !(step > 0)) throw wrong('format');
  if (width * height > MAX_SAMPLES) throw wrong('size');
  const center = (axis: 'x' | 'y') => {
    const middle = fields[axis + 'llcenter'], corner = fields[axis + 'llcorner'];
    if ((middle === undefined) === (corner === undefined)) throw new HeightFileError('format', `ASCII grid requires one ${axis} origin`);
    return middle ?? corner + step / 2;
  };
  const west = center('x'), north = center('y') + (height - 1) * step;
  const values = new Float64Array(width * height), noData = fields.nodata_value ?? -9999;
  for (let k = 0; k < values.length; k++) {
    if (token === undefined) throw wrong('truncated');
    const value = Number(token);
    if (!Number.isFinite(value)) throw new HeightFileError('format', 'invalid ASCII grid sample');
    values[k] = value === noData ? NaN : value;
    token = next();
  }
  if (token !== undefined) throw wrong('format');
  return { width, height, west, north, dx: step, dy: step, values };
}

/** The height at a place of the file, between its four samples; NaN outside, and where one of them is no height. */
export function sample(grid: SurveyGrid, [x, y]: P2) {
  const { west, north, dx, dy, width, height, values } = grid;
  const col = (x - west) / dx, row = (north - y) / dy;
  if (col < 0 || col > width - 1 || row < 0 || row > height - 1) return NaN;
  const c = Math.floor(col), r = Math.floor(row);
  let h = 0;
  for (let j = 0; j <= 1; j++) for (let i = 0; i <= 1; i++) {
    const weight = (1 - Math.abs(col - c - i)) * (1 - Math.abs(row - r - j));
    if (weight > 0) h += weight * values[(r + j) * width + c + i];
  }
  return h;
}

export function simplify(points: P2[], tolerance = 0.05): P2[] {
  const last = points.length - 1;
  const keep = new Set([0, last]);
  const intervals = [[0, last]];
  while (intervals.length) {
    const [from, to] = intervals.pop()!;
    const [ax, ay] = points[from], [bx, by] = points[to];
    const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
    let far = tolerance, index = -1;
    for (let i = from + 1; i < to; i++) {
      const px = points[i][0] - ax, py = points[i][1] - ay;
      const t = length2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / length2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > far) { far = d; index = i; }
    }
    if (index >= 0) {
      keep.add(index);
      intervals.push([from, index], [index, to]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

/** The lines at one height in the samples c0..c1, r0..r1 (marching squares), unsimplified; a ring ends where it began.
 *  Intersections are keyed by grid edge to join neighboring cell segments. */
export function traceLevel(grid: SurveyGrid, [c0, r0, c1, r1]: Rect, level: number, local: (col: number, row: number) => P2): P2[][] {
  const at = (col: number, row: number) => grid.values[row * grid.width + col];
  const width = grid.width, lines: P2[][] = [];
  const nodes = new Map<number, { point: P2; edges: number[] }>();
  const edge = (col: number, row: number, vertical: boolean) => {
    const id = (row * width + col) * 2 + Number(vertical);
    if (!nodes.has(id)) {
      const a = at(col, row), b = vertical ? at(col, row + 1) : at(col + 1, row);
      const t = (level - a) / (b - a);
      nodes.set(id, { point: local(col + (vertical ? 0 : t), row + (vertical ? t : 0)), edges: [] });
    }
    return id;
  };
  const connect = (a: number, b: number) => { nodes.get(a)!.edges.push(b); nodes.get(b)!.edges.push(a); };
  for (let row = r0; row < r1; row++) for (let col = c0; col < c1; col++) {
    const heights = [at(col, row), at(col + 1, row), at(col + 1, row + 1), at(col, row + 1)];
    if (!heights.every(Number.isFinite)) continue;
    const above = heights.map(h => h > level);
    const crossings: number[] = [];
    if (above[0] !== above[1]) crossings.push(edge(col, row, false));
    if (above[1] !== above[2]) crossings.push(edge(col + 1, row, true));
    if (above[2] !== above[3]) crossings.push(edge(col, row + 1, false));
    if (above[3] !== above[0]) crossings.push(edge(col, row, true));
    if (crossings.length === 2) connect(crossings[0], crossings[1]);
    if (crossings.length === 4) {
      const shift = above[1] === (heights.reduce((sum, h) => sum + h / 4, 0) > level) ? 1 : 0;
      connect(crossings[shift], crossings[shift + 1]);
      connect(crossings[shift + 2], crossings[(shift + 3) % 4]);
    }
  }
  const walk = (start: number) => {
    let cur = start;
    const points = [nodes.get(cur)!.point];
    for (;;) {
      const next = nodes.get(cur)!.edges.pop();
      if (next === undefined) break;
      const node = nodes.get(next)!;
      node.edges.splice(node.edges.indexOf(cur), 1);
      points.push(node.point);
      cur = next;
    }
    lines.push(points);
  };
  for (const [id, node] of nodes) if (node.edges.length === 1) walk(id);
  for (const [id, node] of nodes) if (node.edges.length > 0) walk(id);
  return lines;
}

/** The contours and local peaks of a grid, for `terrain import --origin`. */
export function gridFeatures(grid: SurveyGrid, plot: Rect, origin: P2, interval: number,
  toLocal: (x: number, y: number) => P2, toSurvey: (p: P2) => P2, explicitDatum?: number) {
  const datum = explicitDatum ?? sample(grid, origin);
  if (!Number.isFinite(datum)) throw new Error('survey does not cover the house origin with valid samples; supply --datum');
  const { west, north, dx, dy, width, height, values } = grid;
  const [left, bottom, right, top] = plot;
  const corners: P2[] = [[left, bottom], [left, top], [right, bottom], [right, top]];
  const cols = corners.map(p => (toSurvey(p)[0] - west) / dx);
  const rows = corners.map(p => (north - toSurvey(p)[1]) / dy);
  const c0 = Math.max(0, Math.floor(Math.min(...cols))), c1 = Math.min(width - 1, Math.ceil(Math.max(...cols)));
  const r0 = Math.max(0, Math.floor(Math.min(...rows))), r1 = Math.min(height - 1, Math.ceil(Math.max(...rows)));
  const features: SurveyFeature[] = [];
  if (c0 > c1 || r0 > r1) return { datum, features };
  const at = (col: number, row: number) => values[row * width + col];
  const local = (col: number, row: number) => toLocal(west + col * dx, north - row * dy);
  let lo = Infinity, hi = -Infinity;
  let lowest: SurveyFeature | undefined, highest: SurveyFeature | undefined;
  for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
    const h = at(col, row);
    if (!Number.isFinite(h)) continue;
    lo = Math.min(lo, h); hi = Math.max(hi, h);
    const p = local(col, row);
    if (p[0] >= left && p[0] <= right && p[1] >= bottom && p[1] <= top) {
      if (!lowest || h < lowest.height) lowest = { points: [p], height: h };
      if (!highest || h > highest.height) highest = { points: [p], height: h };
    }
    if (row === 0 || row === height - 1 || col === 0 || col === width - 1) continue;
    const neighbors = [
      at(col - 1, row - 1), at(col, row - 1), at(col + 1, row - 1), at(col - 1, row),
      at(col + 1, row), at(col - 1, row + 1), at(col, row + 1), at(col + 1, row + 1),
    ];
    if (neighbors.every(n => n < h) || neighbors.every(n => n > h)) {
      if (p[0] >= left && p[0] <= right && p[1] >= bottom && p[1] <= top) features.push({ points: [p], height: h });
      if (features.length > 100) throw new Error('import exceeds the 100-operation limit');
    }
  }
  if (!Number.isFinite(lo)) return { datum, features };
  const start = Math.ceil((lo - datum) / interval), end = Math.floor((hi - datum) / interval);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end - start > 1000 ||
      (end - start + 1) * (r1 - r0) * (c1 - c0) > 10_000_000) {
    throw new Error('too many contour cells or levels; try a larger --interval');
  }
  for (let index = start; index <= end && hi > lo; index++) {
    const level = datum + index * interval;
    for (const points of traceLevel(grid, [c0, r0, c1, r1], level, local)) {
      const line = simplify(points);
      const last = line[line.length - 1];
      if (line.length < 4 && line[0][0] === last[0] && line[0][1] === last[1]) continue;
      features.push({ points: line, height: level });
      if (features.length > 500) throw new Error('survey produces too many contour fragments; try a larger --interval');
    }
  }
  if (!features.length && lowest && highest) {
    features.push(lowest);
    if (highest.height !== lowest.height) features.push(highest);
  }
  return { datum, features };
}
