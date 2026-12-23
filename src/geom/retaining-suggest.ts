// Suggest retaining walls (#252, roadmap F7, first slice). Pure: samples the solved ground outward from the edges of
// flat pads and graded paths/driveways, finds runs of edge where the ground within a band beyond the edge is steeper
// than a limit, and proposes a #160 retaining wall (`retain: {upper, lower}`) along each run, offset slightly outward.
// Each suggestion carries its height profile and a check at both ends. Insertion is `suggestionCommands`: ordinary
// `feature.add` ops, so it goes through the edit/undo system and the caller decides which suggestions to accept.
import type { House, P2 } from '../core/spec.ts';
import { groundAt, solveTerrain, type TerrainGrid } from './terrain.ts';

export interface SuggestOptions {
  /** The steepest ground left alone, rise over run (default 0.5 = 1:2 = 50 %). */
  maxSlope?: number;
  /** How far beyond the edge the ground is read, m (default 2). */
  band?: number;
  /** How far outside the edge the wall stands, m (default: the grid step, so its pinned cells clear the pad's). */
  offset?: number;
  /** Spacing of the stations along an edge, m (default 0.5). */
  spacing?: number;
  /** A wall end meets the ground when the step across it is at most this, m (default 0.15). */
  endTol?: number;
  /** A run is split where the outer ground differs from the run's first station by more than this, m (default 0.5). */
  splitTol?: number;
  /** Runs shorter than this are dropped, m (default 1). */
  minLength?: number;
}

export interface WallEnd { at: P2; step: number; status: 'meets-ground' | 'open' | 'joins-next' | 'joins-previous' }
export interface WallSuggestion {
  id: string;
  /** What it stands beside: the pad's name or the path's uid, and which edge of a path. */
  source: string; kind: 'pad' | 'path';
  /** The wall's centre line: the pad (or path) is on its left; the ground beyond on its right. */
  path: P2[]; closed: boolean;
  /** The #160 heights above grade: upper = the pad side (left), lower = the ground beyond (right). */
  retain: { upper: number; lower: number };
  /** The level difference along the run, at each station. */
  profile: { at: number; step: number }[];
  heights: { start: number; end: number; max: number; mean: number };
  length: number;
  slope: number;          // the steepest ground slope found in the band, as a fraction
  ends: [WallEnd, WallEnd] | null;
  reason: string;
  warnings: string[];
}

interface Station { p: P2; q: P2; n: P2; at: number; corner: boolean }
interface Source { id: string; name: string; kind: 'pad' | 'path'; pts: P2[]; closed: boolean }

const D = 0.5;   // window the slope is measured over, m (about a grid cell)
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const unit = (a: P2): P2 => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const area2 = (p: P2[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a; };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The right-hand normal of a direction. */
const right = (d: P2): P2 => [d[1], -d[0]];

/** Offsets of an open polyline sideways by w (positive: to its left), mitred. */
function offsetLine(pts: P2[], w: number): P2[] {
  return pts.map((p, i) => {
    const a = i > 0 ? unit(sub(p, pts[i - 1])) : null, b = i < pts.length - 1 ? unit(sub(pts[i + 1], p)) : null;
    const d0 = a ?? b!, d1 = b ?? a!;
    const n0: P2 = [-d0[1], d0[0]], n1: P2 = [-d1[1], d1[0]];
    const m = unit([n0[0] + n1[0], n0[1] + n1[1]]), c = Math.max(0.5, m[0] * n0[0] + m[1] * n0[1]);
    return [p[0] + (m[0] * w) / c, p[1] + (m[1] * w) / c] as P2;
  });
}

function sources(house: House): Source[] {
  const out: Source[] = [];
  for (const l of house.site.terrain?.lines ?? []) {
    if (!(l.flat && l.closed) || l.derived || l.points.length < 3) continue;
    // inside on the left: counter-clockwise
    const pts = area2(l.points) >= 0 ? l.points : [...l.points].reverse();
    out.push({ id: l.uid, name: l.name || l.uid, kind: 'pad', pts, closed: true });
  }
  for (const f of house.site.features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile || f.points.length < 2) continue;
    const w = (f.width ?? 1) / 2;
    // each edge, walked with the path on its left: the right edge forwards, the left edge backwards
    out.push({ id: `${f.uid}:right`, name: `${f.name || f.uid} (right edge)`, kind: 'path', pts: offsetLine(f.points, -w), closed: false });
    out.push({ id: `${f.uid}:left`, name: `${f.name || f.uid} (left edge)`, kind: 'path', pts: offsetLine(f.points, w).reverse(), closed: false });
  }
  return out;
}

/** Stations along an edge, `spacing` apart and at each corner, with the outward (right-hand) normal. */
function stationsOf(pts: P2[], closed: boolean, spacing: number, offset: number): Station[] {
  const ring = closed ? [...pts, pts[0]] : pts, dirs: P2[] = [];
  for (let k = 1; k < ring.length; k++) dirs.push(unit(sub(ring[k], ring[k - 1])));
  const cornerN = (k: number): P2 => {   // the mitred normal at ring[k]
    const a = k > 0 ? dirs[k - 1] : closed ? dirs[dirs.length - 1] : dirs[0], b = k < dirs.length ? dirs[k] : closed ? dirs[0] : dirs[dirs.length - 1];
    const na = right(a), nb = right(b), m = unit([na[0] + nb[0], na[1] + nb[1]]);
    return m;
  };
  const out: Station[] = [];
  let at = 0;
  const push = (p: P2, n: P2, corner: boolean, s: number) => out.push({ p, n, q: [p[0] + n[0] * offset, p[1] + n[1] * offset], at: s, corner });
  for (let k = 1; k < ring.length; k++) {
    const a = ring[k - 1], b = ring[k], L = len(sub(b, a)), n = Math.max(1, Math.ceil(L / spacing - 1e-9)), nrm = right(dirs[k - 1]);
    for (let s = 0; s < n; s++) {
      if (s === 0) { const m = cornerN(k - 1), c = Math.max(0.5, m[0] * nrm[0] + m[1] * nrm[1]); push(a, m, true, at); out[out.length - 1].q = [a[0] + (m[0] * offset) / c, a[1] + (m[1] * offset) / c]; }
      else push([a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n], nrm, false, at + (L * s) / n);
    }
    at += L;
  }
  if (!closed) { const m = cornerN(ring.length - 1), nrm = right(dirs[dirs.length - 1]), c = Math.max(0.5, m[0] * nrm[0] + m[1] * nrm[1]); const e = ring[ring.length - 1]; push(e, m, true, at); out[out.length - 1].q = [e[0] + (m[0] * offset) / c, e[1] + (m[1] * offset) / c]; }
  return out;
}

/** Whether (x, y) lies within `d` of an existing retaining wall. */
function nearWall(walls: P2[][], x: number, y: number, d: number): boolean {
  for (const w of walls) for (let i = 1; i < w.length; i++) {
    const [ax, ay] = w[i - 1], [bx, by] = w[i], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const u = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
    if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= d) return true;
  }
  return false;
}

/** Suggested retaining walls for the house's pads and graded paths, longest first. */
export function suggestWalls(house: House, opt: SuggestOptions = {}, grid: TerrainGrid | null = solveTerrain(house.site)): WallSuggestion[] {
  if (!grid) return [];
  const maxSlope = opt.maxSlope ?? 0.5, band = opt.band ?? 2, spacing = opt.spacing ?? 0.5;
  const offset = opt.offset ?? Math.max(0.25, house.site.terrain?.step ?? grid.step);
  const endTol = opt.endTol ?? 0.15, splitTol = opt.splitTol ?? 0.3, minLength = opt.minLength ?? 1;
  const G = house.site.grade, ground = (x: number, y: number) => groundAt(grid, x, y) - G;
  const existing: P2[][] = (house.site.features ?? []).filter((f) => f.type === 'wall' && f.retain).map((f) => f.closed ? [...f.points, f.points[0]] : f.points);
  const out: WallSuggestion[] = [];
  const used = new Set((house.site.features ?? []).map((f) => f.uid));
  /** An id by where the run starts along its edge (stable when other suggestions are accepted), unused by any feature. */
  const uniq = (id: string) => { let k = id, n = 1; while (used.has(k)) k = `${id}-${++n}`; used.add(k); return k; };

  for (const src of sources(house)) {
    const st = stationsOf(src.pts, src.closed, spacing, offset);
    // per station: the level at the edge, the ground at the band's end, and the steepest slope in between
    const info = st.map((s) => {
      if (nearWall(existing, s.p[0], s.p[1], offset + grid.step)) return null;
      const at = (d: number) => ground(s.p[0] + s.n[0] * d, s.p[1] + s.n[1] * d);
      const lvl = at(0), outer = at(band);
      let slope = 0;
      for (let d = D; d <= band + 1e-9; d += D) slope = Math.max(slope, Math.abs(at(d) - at(d - D)) / D);
      return slope > maxSlope ? { level: lvl, outer, slope } : null;
    });
    // runs of consecutive steep stations (wrapping a closed edge), split where the outer height drifts
    const n = st.length, steep = info.map((i) => i !== null);
    if (!steep.some(Boolean)) continue;
    const whole = steep.every(Boolean) && src.closed;
    let start = 0;
    if (!whole && src.closed) while (steep[(start + n - 1) % n]) start = (start + n - 1) % n;   // begin at a run's first station
    const runs: number[][] = [];
    let cur: number[] = [];
    for (let k = 0; k < n; k++) {
      const i = whole || src.closed ? (start + k) % n : k;
      if (steep[i]) {
        if (cur.length && Math.abs(info[i]!.outer - info[cur[0]]!.outer) > splitTol) { runs.push(cur); cur = []; }
        cur.push(i);
      } else if (cur.length) { runs.push(cur); cur = []; }
    }
    if (cur.length) runs.push(cur);
    // each run's wall line (stations at its ends and corners); runs too short are dropped before the ends are judged
    const cands = runs.map((run) => {
      const closed = whole && runs.length === 1, is = run.map((i) => st[i]);
      const pick = closed ? is.filter((x) => x.corner) : is.filter((x, k) => k === 0 || k === is.length - 1 || x.corner);
      const path = pick.map((x) => [r3(x.q[0]), r3(x.q[1])] as P2);
      let length = 0;
      for (let k = 1; k < path.length; k++) length += len(sub(path[k], path[k - 1]));
      if (closed && path.length > 1) length += len(sub(path[0], path[path.length - 1]));
      return { run, closed, is, path, length };
    }).filter((c) => c.length >= minLength && c.path.length >= 2);
    const kept = new Set(cands.map((c) => c.run[0])), keptEnd = new Set(cands.map((c) => c.run[c.run.length - 1]));

    cands.forEach(({ run, closed, is, path, length }) => {
      const inf = run.map((i) => info[i]!);
      const level = inf.reduce((a, v) => a + v.level, 0) / inf.length, outer = inf.reduce((a, v) => a + v.outer, 0) / inf.length;
      const profile = inf.map((v, k) => ({ at: r3(is[k].at), step: r3(v.outer - v.level) }));
      const abs = profile.map((p) => Math.abs(p.step));
      const heights = { start: abs[0], end: abs[abs.length - 1], max: Math.max(...abs), mean: r3(abs.reduce((a, v) => a + v, 0) / abs.length) };
      const endOf = (k: number, side: 'first' | 'last'): WallEnd => {
        const i = run[k], j = side === 'first' ? (i + n - 1) % n : (i + 1) % n;
        const exists = src.closed || (side === 'first' ? i > 0 : i < n - 1);
        const joins = exists && (side === 'first' ? keptEnd.has(j) : kept.has(j));
        const step = r3(Math.abs(info[i]!.outer - info[i]!.level));
        return { at: [r3(st[i].q[0]), r3(st[i].q[1])], step, status: joins ? (side === 'first' ? 'joins-previous' : 'joins-next') : step <= endTol ? 'meets-ground' : 'open' };
      };
      const ends: [WallEnd, WallEnd] | null = closed ? null : [endOf(0, 'first'), endOf(run.length - 1, 'last')];
      const warnings: string[] = [];
      const spread = Math.max(...inf.map((v) => v.outer)) - Math.min(...inf.map((v) => v.outer));
      if (spread > 0.2) warnings.push(`the ground beyond varies by ${spread.toFixed(2)} m along the wall; the wall holds the mean (${outer.toFixed(2)} m above grade)`);
      for (const e of ends ?? []) if (e.status === 'open') warnings.push(`open end at ${e.at[0]}, ${e.at[1]}: a ${e.step.toFixed(2)} m step remains (the ground eases out over 1 m past it)`);
      const slope = Math.max(...inf.map((v) => v.slope));
      out.push({
        id: uniq(`${src.kind === 'pad' ? 'rw' : 'rwp'}-${slug(src.id)}-${Math.round(is[0].at * 10)}`), source: src.name, kind: src.kind, path, closed, retain: { upper: r3(level), lower: r3(outer) }, profile, heights, length: r3(length),
        slope: r3(slope), ends,
        reason: `${src.name}: ground beyond the edge is ${(slope * 100).toFixed(0)}% steep (limit ${(maxSlope * 100).toFixed(0)}%), ${heights.max.toFixed(2)} m ${outer < level ? 'below' : 'above'} the ${src.kind === 'pad' ? 'pad' : 'path'}`,
        warnings,
      });
    });
  }
  return out.sort((a, b) => b.length - a.length || a.id.localeCompare(b.id));
}

/** The edit op that inserts a suggestion as a #160 retaining wall (`feature.add`). */
export function suggestionCommand(s: WallSuggestion): Record<string, unknown> {
  return { op: 'feature.add', type: 'wall', id: s.id, name: `Retaining wall (${s.source})`, points: s.path, closed: s.closed || undefined, material: 'stone', retain: s.retain };
}
