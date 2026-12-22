// site.terrain (#151, docs/terrain-plan.md): reads and checks the terrain's controls (plot corners, spot heights,
// contour lines and flat pads). Heights are above site.grade. src/geom/terrain.ts solves the surface from them.
import type { P2, Rect, Terrain, TerrainLine, TerrainPoint } from './spec.ts';
import { slug } from './normalize.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';

type Fail = (message: string) => never;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const TERRAIN_KEYS = ['corners', 'points', 'lines', 'step', 'tension'];
export const TERRAIN_POINT_KEYS = ['name', 'id', 'at', 'h', 'source'];
export const TERRAIN_LINE_KEYS = ['name', 'id', 'points', 'h', 'closed', 'flat', 'source'];
export const TERRAIN_DEFAULTS = { step: 0.5, tension: 0.35 } as const;
/** The finest and coarsest grid spacing, and the most grid nodes a terrain may have (a 300 x 300 m plot at 0.5 m). */
export const TERRAIN_LIMITS = { step: [0.1, 5], nodes: 400_000 } as const;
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
  for (const [p, q] of segments(a)) for (const [r, s] of segments(b)) if (segsMeet(p, q, r, s)) return true;
  return false;
}

/** site.terrain, normalized (null: no terrain, flat ground). Errors go to `fail`, doubts to `warn`. */
export function terrain(v: unknown, plot: Rect, fail: Fail, warn: (m: string) => void = () => {}): Terrain | null {
  if (v === undefined || v === null) return null;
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

  for (let a = 0; a < lines.length; a++) for (let b = a + 1; b < lines.length; b++) {
    if (Math.abs(lines[a].h - lines[b].h) > 1e-9 && linesMeet(lines[a], lines[b])) {
      warn(`${lines[a].src} (${lines[a].name}, ${lines[a].h} m) and ${lines[b].src} (${lines[b].name}, ${lines[b].h} m) cross at different heights; the ground steps there`);
    }
  }
  return { corners, points, lines, step, tension };
}
