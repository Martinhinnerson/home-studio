// site.terrain (#151, docs/terrain-plan.md): reads and checks the terrain's controls (plot corners, spot heights,
// contour lines and flat pads). Heights are above site.grade. src/geom/terrain.ts solves the surface from them.
import type { P2, Rect, Terrain, TerrainImport, TerrainLine, TerrainPoint, TerrainSculpt } from './spec.ts';
import { slug } from './normalize.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';

type Fail = (message: string) => never;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const TERRAIN_KEYS = ['corners', 'points', 'lines', 'step', 'tension', 'sculpt', 'import'];
/** site.terrain.import (#798): where heights from a file must not come. */
export const TERRAIN_IMPORT_KEYS = ['exclude', 'keep_clear'];
export const TERRAIN_SCULPT_KEYS = ['cell', 'rows'];
export const TERRAIN_SCULPT_ROW_KEYS = ['y', 'x', 'h'];
export const TERRAIN_POINT_KEYS = ['name', 'id', 'at', 'h', 'source'];
export const TERRAIN_LINE_KEYS = ['name', 'id', 'points', 'h', 'closed', 'flat', 'source'];
export const TERRAIN_DEFAULTS = { step: 0.5, tension: 0.35 } as const;
/** The finest and coarsest grid spacing, and the most grid nodes a terrain may have (a 300 x 300 m plot at 0.5 m). */
export const TERRAIN_LIMITS = {
  step: [0.1, 5], nodes: 400_000,
  /** Sculpting (#246): the largest offset either way (m), the brush's radius (m), a raise or lower stroke's
   *  height (m), the points of one stroke, and the grid's largest size over the plot when the brush picks it. */
  sculpt: 20, radius: [0.25, 100], raise: 5, path: 2000, sculptNodes: 40_000,
} as const;
const EPS = 1e-6;

const inside = (p: P2, r: Rect) => p[0] >= r[0] - EPS && p[0] <= r[2] + EPS && p[1] >= r[1] - EPS && p[1] <= r[3] + EPS;

/** Do the segments ab and cd cross or touch? */
function segsMeet(a: P2, b: P2, c: P2, d: P2): boolean {
  const cr = (o: P2, p: P2, q: P2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  const on = (p: P2, q: P2, r: P2) => Math.abs(cr(p, q, r)) <= EPS && Math.min(p[0], q[0]) - EPS <= r[0] && r[0] <= Math.max(p[0], q[0]) + EPS && Math.min(p[1], q[1]) - EPS <= r[1] && r[1] <= Math.max(p[1], q[1]) + EPS;
  return on(c, d, a) || on(c, d, b) || on(a, b, c) || on(a, b, d);
}

const segments = (l: Pick<TerrainLine, 'points' | 'closed'>): [P2, P2][] => {
  const out: [P2, P2][] = [];
  for (let k = 1; k < l.points.length; k++) out.push([l.points[k - 1], l.points[k]]);
  if (l.closed) out.push([l.points[l.points.length - 1], l.points[0]]);
  return out;
};

/** Do two contour lines cross or touch? */
export function linesMeet(a: Pick<TerrainLine, 'points' | 'closed'>, b: Pick<TerrainLine, 'points' | 'closed'>): boolean {
  // Lines and segments whose boxes are apart cannot meet. Every house read compares all the lines, so this counts (#642).
  if (apart(boxOf(a.points), boxOf(b.points))) return false;
  const others = segments(b).map(([r, s]) => [r, s, boxOf([r, s])] as const);
  for (const [p, q] of segments(a)) {
    const box = boxOf([p, q]);
    for (const [r, s, other] of others) if (!apart(box, other) && segsMeet(p, q, r, s)) return true;
  }
  return false;
}

function boxOf(points: P2[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

/** Further apart than segsMeet's tolerance can bridge. */
const apart = (a: Rect, b: Rect) => a[0] > b[2] + 1e-3 || b[0] > a[2] + 1e-3 || a[1] > b[3] + 1e-3 || b[1] > a[3] + 1e-3;

function inRing(x: number, y: number, poly: P2[]): boolean {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

/** The grid nodes a pad pins (src/geom/terrain.ts controls): inside it, and the corners of every cell its outline
 *  crosses. The solver's grid starts at the plot's SW corner. Coarser multigrid levels use a subset of these
 *  nodes and pin nothing, so a clash on the finest grid is the only one there can be. */
function padNodes(pts: P2[], plot: Rect, step: number): Set<number> {
  const nx = Math.max(3, Math.ceil((plot[2] - plot[0]) / step - 1e-9) + 1), ny = Math.max(3, Math.ceil((plot[3] - plot[1]) / step - 1e-9) + 1);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const i0 = Math.max(0, Math.floor((Math.min(...xs) - plot[0]) / step)), i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) - plot[0]) / step));
  const j0 = Math.max(0, Math.floor((Math.min(...ys) - plot[1]) / step)), j1 = Math.min(ny - 1, Math.ceil((Math.max(...ys) - plot[1]) / step));
  const out = new Set<number>();
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (inRing(plot[0] + i * step, plot[1] + j * step, pts)) out.add(j * nx + i);
  for (const [a, b] of segments({ points: pts, closed: true })) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (step / 4)));
    for (let s = 0; s < n; s++) {
      const x = a[0] + ((b[0] - a[0]) * s) / n, y = a[1] + ((b[1] - a[1]) * s) / n;
      const ci = Math.min(Math.max(Math.floor((x - plot[0]) / step), 0), nx - 2), cj = Math.min(Math.max(Math.floor((y - plot[1]) / step), 0), ny - 2);
      for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) out.add((cj + dj) * nx + ci + di);
    }
  }
  return out;
}

/** site.terrain, normalized (null: no terrain, flat ground). Errors go to `fail`, doubts to `warn`. */
export function terrain(v: unknown, plot: Rect, fail: Fail, warn: (m: string) => void = () => {}): Terrain | null {
  if (v === undefined || v === null) return null;
  // Read once per terrain and plot as written (#824): every read of the house compares all its contour lines with
  // each other, and an edit of anything else (each step of a drag) reads the house again. What is kept is a copy,
  // and a copy is handed out; a terrain that is refused is read, and refused, every time.
  const key = textOf([v, plot]);
  const hit = READ.get(key);
  if (hit) {
    READ.delete(key); READ.set(key, hit);              // used last
    for (const m of hit.warnings) warn(m);
    return structuredClone(hit.terrain);
  }
  const warnings: string[] = [];
  const made = terrainNow(v, plot, fail, (m) => { warnings.push(m); warn(m); });
  if (made) {
    READ.set(key, { terrain: structuredClone(made), warnings });
    if (READ.size > 4) READ.delete(READ.keys().next().value!);
  }
  return made;
}

const READ = new Map<string, { terrain: Terrain; warnings: string[] }>();
/** A text that is the same only for the same data: JSON, with what JSON blurs (-0, numbers that are none) kept apart. */
function textOf(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === 'number' && (Object.is(x, -0) || !Number.isFinite(x)) ? `\u0000${Object.is(x, -0) ? '-0' : String(x)}`
    : typeof x === 'string' && x.startsWith('\u0000') ? `\u0000s${x}` : x === undefined ? '\u0000u' : x));
}

function terrainNow(v: unknown, plot: Rect, fail: Fail, warn: (m: string) => void): Terrain | null {
  if (!isObj(v)) fail('site.terrain: a mapping {corners, points, lines, step, tension}');
  const t = v as Record<string, any>;
  for (const k of Object.keys(t)) if (!TERRAIN_KEYS.includes(k)) fail(`site.terrain: '${k}' is not a key of the terrain (${TERRAIN_KEYS.join(', ')})`);
  let corners: Terrain['corners'] = null;
  if (t.corners !== undefined && t.corners !== null) {
    if (!Array.isArray(t.corners) || t.corners.length !== 4 || !t.corners.every(isNum)) {
      fail('site.terrain.corners: four heights above the garden\'s level, at the plot\'s SW, SE, NE and NW corners');
    }
    corners = (t.corners as number[]).map(Number) as Terrain['corners'];
  }
  const step = t.step ?? TERRAIN_DEFAULTS.step;
  if (!isNum(step) || step < TERRAIN_LIMITS.step[0] || step > TERRAIN_LIMITS.step[1]) {
    fail(`site.terrain.step: the grid's spacing, ${TERRAIN_LIMITS.step[0]} to ${TERRAIN_LIMITS.step[1]} m (default ${TERRAIN_DEFAULTS.step})`);
  }
  const nodes = (Math.ceil((plot[2] - plot[0]) / step) + 1) * (Math.ceil((plot[3] - plot[1]) / step) + 1);
  if (nodes > TERRAIN_LIMITS.nodes) fail(`site.terrain.step: ${step} m makes ${nodes} grid nodes over the plot, more than ${TERRAIN_LIMITS.nodes}; give a larger step`);
  const tension = t.tension ?? TERRAIN_DEFAULTS.tension;
  if (!isNum(tension) || tension < 0 || tension > 1) fail(`site.terrain.tension: 0 (smoothest) to 1 (tight, no overshoot); default ${TERRAIN_DEFAULTS.tension}`);

  const taken = new Set<string>();
  const uidOf = (e: Record<string, any>, name: string, f: Fail): string => {
    let uid = e.id !== undefined && e.id !== null && e.id !== '' ? String(e.id) : `site:terrain:${slug(name) || 'control'}`;
    if (taken.has(uid)) { if (e.id) f(`id '${uid}' is given twice`); let n = 2; while (taken.has(`${uid}-${n}`)) n++; uid = `${uid}-${n}`; }
    taken.add(uid);
    return uid;
  };
  const pt = (p: unknown, field: string, f: Fail): P2 => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(isNum)) f(`${field}: [x, y] in metres`);
    const q: P2 = [Number((p as number[])[0]), Number((p as number[])[1])];
    if (!inside(q, plot)) f(`${field} [${q[0]}, ${q[1]}] is outside the plot [${plot.join(', ')}]`);
    return q;
  };
  const height = (e: Record<string, any>, f: Fail): number => {
    if (!isNum(e.h)) f('h: its height in metres above the garden\'s level');
    return Number(e.h);
  };

  if (t.points !== undefined && t.points !== null && !Array.isArray(t.points)) fail('site.terrain.points: a list of spot heights ({name, at, h})');
  const points: TerrainPoint[] = ((t.points ?? []) as unknown[]).map((e, i) => {
    const src = `site.terrain.points[${i}]`;
    const f: Fail = (m) => fail(`${src}: ${m}`);
    if (!isObj(e)) f('a spot height is {name, at, h}');
    for (const k of Object.keys(e as object)) if (!TERRAIN_POINT_KEYS.includes(k)) f(`'${k}' is not a key of a spot height (${TERRAIN_POINT_KEYS.join(', ')})`);
    const r = e as Record<string, any>;
    if (r.source !== undefined && r.source !== 'import') f('source must be import');
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : `Point ${i + 1}`;
    return { uid: uidOf(r, name, f), src, name, at: pt(r.at, 'at', f), h: height(r, f) };
  });

  if (t.lines !== undefined && t.lines !== null && !Array.isArray(t.lines)) fail('site.terrain.lines: a list of contour lines ({name, points, h, closed, flat})');
  const lines: TerrainLine[] = ((t.lines ?? []) as unknown[]).map((e, i) => {
    const src = `site.terrain.lines[${i}]`;
    const f: Fail = (m) => fail(`${src}: ${m}`);
    if (!isObj(e)) f('a contour line is {name, points, h, closed, flat}');
    for (const k of Object.keys(e as object)) if (!TERRAIN_LINE_KEYS.includes(k)) f(`'${k}' is not a key of a contour line (${TERRAIN_LINE_KEYS.join(', ')})`);
    const r = e as Record<string, any>;
    if (r.source !== undefined && r.source !== 'import') f('source must be import');
    for (const k of ['closed', 'flat']) if (r[k] !== undefined && typeof r[k] !== 'boolean') f(`${k}: true or false`);
    const closed = r.closed === true, flat = r.flat === true;
    if (flat && !closed) f('flat: true needs closed: true (a pad is a closed line)');
    if (!Array.isArray(r.points) || r.points.length < (closed ? 3 : 2)) f(closed ? 'points: a closed line needs at least three [x, y]' : 'points: at least two [x, y]');
    const ps = (r.points as unknown[]).map((p, k) => pt(p, `points[${k}]`, f));
    for (let k = 1; k < ps.length; k++) if (Math.hypot(ps[k][0] - ps[k - 1][0], ps[k][1] - ps[k - 1][1]) < 0.01) f(`points[${k}] is on points[${k - 1}]`);
    if (closed && selfCrossing(ps)) f('a closed line must not cross itself');
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : flat ? `Pad ${i + 1}` : `Line ${i + 1}`;
    return { uid: uidOf(r, name, f), src, name, points: ps, h: height(r, f), closed, flat };
  });

  // Pads at different heights must not nest, overlap or pin the same grid node (the solver would average them).
  const pads = lines.filter((l) => l.flat && l.closed);
  const padSets = new Map<string, Set<number>>();
  for (let a = 0; a < pads.length; a++) for (let b = a + 1; b < pads.length; b++) {
    const A = pads[a], B = pads[b];
    if (Math.abs(A.h - B.h) <= 1e-9) continue;
    const who = `${A.src} (${A.name}, ${A.h} m) and ${B.src} (${B.name}, ${B.h} m)`;
    const how = linesMeet(A, B) ? 'overlap' : B.points.some((p) => inRing(p[0], p[1], A.points)) || A.points.some((p) => inRing(p[0], p[1], B.points)) ? 'are nested' : '';
    if (how) fail(`site.terrain: flat pads ${who} ${how} at different heights; a pad is level, so one ground cannot hold both. Make them the same height or keep them apart`);
    const na = padSets.get(A.uid) ?? padNodes(A.points, plot, step), nb = padSets.get(B.uid) ?? padNodes(B.points, plot, step);
    padSets.set(A.uid, na); padSets.set(B.uid, nb);
    for (const k of na) if (nb.has(k)) fail(`site.terrain: flat pads ${who} share grid nodes (they are closer than the ${step} m grid resolves) at different heights; move them apart or use a finer step`);
  }
  for (let a = 0; a < lines.length; a++) for (let b = a + 1; b < lines.length; b++) {
    if (Math.abs(lines[a].h - lines[b].h) > 1e-9 && linesMeet(lines[a], lines[b])) {
      warn(`${lines[a].src} (${lines[a].name}, ${lines[a].h} m) and ${lines[b].src} (${lines[b].name}, ${lines[b].h} m) cross at different heights; the ground steps there`);
    }
  }
  const sculpt = sculptOf(t.sculpt, plot, fail), kept = importOf(t.import, fail);
  return { corners, points, lines, step, tension, ...(sculpt ? { sculpt } : {}), ...(kept ? { import: kept } : {}) };
}

/** site.terrain.import (#798), normalized (null: none). The names in keep_clear are looked up when a file comes in. */
export function importOf(v: unknown, fail: Fail): TerrainImport | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) fail('site.terrain.import: a mapping {exclude, keep_clear}');
  const s = v as Record<string, any>;
  for (const k of Object.keys(s)) if (!TERRAIN_IMPORT_KEYS.includes(k)) fail(`site.terrain.import: '${k}' is not a key of it (${TERRAIN_IMPORT_KEYS.join(', ')})`);
  if (s.exclude !== undefined && s.exclude !== null && !Array.isArray(s.exclude)) fail('site.terrain.import.exclude: a list of outlines, each three or more [x, y]');
  const exclude = ((s.exclude ?? []) as unknown[]).map((o, i) => {
    const f = `site.terrain.import.exclude[${i}]`;
    if (!Array.isArray(o) || o.length < 3) fail(`${f}: an outline of three or more [x, y]`);
    const ps = (o as unknown[]).map((p, k) => {
      if (!Array.isArray(p) || p.length !== 2 || !p.every(isNum)) fail(`${f}[${k}]: [x, y] in metres`);
      return [Number((p as number[])[0]), Number((p as number[])[1])] as P2;
    });
    if (selfCrossing(ps)) fail(`${f}: an outline must not cross itself`);
    return ps;
  });
  if (s.keep_clear !== undefined && s.keep_clear !== null && !(Array.isArray(s.keep_clear) && s.keep_clear.every((n: unknown) => typeof n === 'string' && n.trim()))) {
    fail('site.terrain.import.keep_clear: a list of garden features (their names or ids)');
  }
  const keep = ((s.keep_clear ?? []) as string[]).map((n) => n.trim());
  return exclude.length || keep.length ? { exclude, keep_clear: keep } : null;
}

/** site.terrain.sculpt, normalized (null: none). */
function sculptOf(v: unknown, plot: Rect, fail: Fail): TerrainSculpt | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) fail('site.terrain.sculpt: a mapping {cell, rows}');
  const s = v as Record<string, any>;
  for (const k of Object.keys(s)) if (!TERRAIN_SCULPT_KEYS.includes(k)) fail(`site.terrain.sculpt: '${k}' is not a key of it (${TERRAIN_SCULPT_KEYS.join(', ')})`);
  const [lo, hi] = TERRAIN_LIMITS.step;
  if (!isNum(s.cell) || s.cell < lo || s.cell > hi) fail(`site.terrain.sculpt.cell: the offsets' spacing, ${lo} to ${hi} m`);
  const cell = s.cell as number;
  const nodes = (Math.ceil((plot[2] - plot[0]) / cell) + 1) * (Math.ceil((plot[3] - plot[1]) / cell) + 1);
  if (nodes > TERRAIN_LIMITS.nodes) fail(`site.terrain.sculpt.cell: ${cell} m makes ${nodes} nodes over the plot, more than ${TERRAIN_LIMITS.nodes}`);
  if (s.rows !== undefined && s.rows !== null && !Array.isArray(s.rows)) fail('site.terrain.sculpt.rows: a list of {y, x, h}');
  const index = (x: unknown, f: string) => {
    const k = isNum(x) ? Math.round(x / cell) : NaN;
    if (!isNum(x) || Math.abs(k * cell - x) > 1e-3 || Math.abs(k) > 1e6) fail(`${f}: metres, a whole number of cells (${cell} m)`);
    return k;
  };
  const seen = new Set<number>();
  let total = 0;
  const rows = ((s.rows ?? []) as unknown[]).map((e, n) => {
    const src = `site.terrain.sculpt.rows[${n}]`;
    if (!isObj(e)) fail(`${src}: a row is {y, x, h}`);
    const r = e as Record<string, any>;
    for (const k of Object.keys(r)) if (!TERRAIN_SCULPT_ROW_KEYS.includes(k)) fail(`${src}: '${k}' is not a key of a row (${TERRAIN_SCULPT_ROW_KEYS.join(', ')})`);
    const j = index(r.y, `${src}.y`), i = index(r.x, `${src}.x`);
    if (seen.has(j)) fail(`${src}: the row y ${r.y} is given twice`);
    seen.add(j);
    if (!Array.isArray(r.h) || !r.h.every((x: unknown) => isNum(x) && Math.abs(x) <= TERRAIN_LIMITS.sculpt)) fail(`${src}.h: height offsets in metres, at most ${TERRAIN_LIMITS.sculpt} either way`);
    total += r.h.length;
    if (total > TERRAIN_LIMITS.nodes) fail(`site.terrain.sculpt: more than ${TERRAIN_LIMITS.nodes} heights`);
    return { i, j, h: (r.h as number[]).map(Number) };
  });
  return rows.length ? { cell, rows } : null;
}
