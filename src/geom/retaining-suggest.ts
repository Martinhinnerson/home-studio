// Suggest retaining walls (#252, roadmap F7, first slice). Pure: samples the solved ground outward from the edges of
// flat pads and graded paths/driveways, finds runs of edge where the ground within a band beyond the edge is steeper
// than a limit, and proposes a #160 retaining wall (`retain: {upper, lower}`) along each run, offset slightly outward.
// Each suggestion carries its height profile and a check at both ends. Insertion is `suggestionCommands`: ordinary
// `feature.add` ops, so it goes through the edit/undo system and the caller decides which suggestions to accept.
import { widthSides } from './path-outline.ts';
import { lenRaw, lenText } from '../core/display-units.ts';
import type { House, P2, Retain, SiteFeature } from '../core/spec.ts';
import { groundAt, segInBox, solveTerrain, type TerrainGrid } from './terrain.ts';
import { highestUnder } from './terrain-drape.ts';
import { ccw, inside } from './site-shape.ts';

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
  /** A deck, terrace or ramp edge standing more than this above the ground beside it gets a wall, m (default 0.5). */
  minDrop?: number;
}

export interface WallEnd { at: P2; step: number; status: 'meets-ground' | 'open' | 'joins-next' | 'joins-previous' }
export interface WallSuggestion {
  id: string;
  /** What it stands beside: the pad's name or the path's uid, and which edge of a path. */
  source: string; kind: 'pad' | 'path' | 'deck' | 'ramp';
  /** The wall's centre line: the pad (or path) is on its left; the ground beyond on its right. */
  path: P2[]; closed: boolean;
  /** The #160 heights above grade: upper = the pad side (left), lower = the ground beyond (right). */
  retain: Retain;
  /** The level difference along the run, at each station. */
  profile: { at: number; step: number }[];
  heights: { start: number; end: number; max: number; mean: number };
  length: number;
  slope: number;          // the steepest ground slope found in the band, as a fraction
  ends: [WallEnd, WallEnd] | null;
  reason: string;
  warnings: string[];
  /** The wall's parapet above its higher side (#160 `height`, default 0) and its thickness (default: a garden wall's). */
  parapet?: number; thickness?: number;
  /** Why it cannot be inserted (outside the parcel, across the house, a pit or mound beside it); empty when it can. */
  rejected: string[];
}

interface Station { p: P2; q: P2; n: P2; at: number; corner: boolean }
/** `levelAt`: a source that stands above the ground (a deck, a ramp) has its own level at a point, above grade. */
interface Source { id: string; name: string; kind: 'pad' | 'path' | 'deck' | 'ramp'; pts: P2[]; closed: boolean; levelAt?: (p: P2) => number }

/** The least and most a suggested wall's thickness may be set to, m. */
export const THICKNESS: readonly [number, number] = [0.1, 1];
/** The highest ground the wall holds, above grade: its top stands there, or higher by its parapet. */
export const heldTop = (s: Pick<WallSuggestion, 'retain'>): number =>
  Math.max(s.retain.upper, s.retain.lower, ...(s.retain.stations ?? []).flatMap((t) => [t.upper, t.lower]));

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

function sources(house: House, grid: TerrainGrid): Source[] {
  const out: Source[] = [];
  for (const l of house.site.terrain?.lines ?? []) {
    if (!(l.flat && l.closed) || l.derived || l.points.length < 3) continue;
    // inside on the left: counter-clockwise
    const pts = area2(l.points) >= 0 ? l.points : [...l.points].reverse();
    out.push({ id: l.uid, name: l.name || l.uid, kind: 'pad', pts, closed: true });
  }
  for (const f of house.site.features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile || f.points.length < 2) continue;
    const w = (f.width ?? 1) / 2, varying = widthSides(f), ring = (p: P2[]) => (f.closed ? [...p, p[0]] : p);
    // each edge, walked with the path on its left: the right edge forwards, the left edge backwards
    out.push({ id: `${f.uid}:right`, name: `${f.name || f.uid} (right edge)`, kind: 'path', pts: varying ? ring(varying.right as P2[]) : offsetLine(f.points, -w), closed: false });
    out.push({ id: `${f.uid}:left`, name: `${f.name || f.uid} (left edge)`, kind: 'path', pts: (varying ? ring(varying.left as P2[]) : offsetLine(f.points, w)).reverse(), closed: false });
  }
  for (const f of house.site.features ?? []) {
    if ((f.type !== 'deck' && f.type !== 'terrace') || f.level || f.points.length < 3) continue;
    const pts = ccw(f.points) as P2[], top = highestUnder(grid, pts) + f.z + (f.height ?? 0) - house.site.grade;
    out.push({ id: f.uid, name: f.name || f.uid, kind: 'deck', pts, closed: true, levelAt: () => top });
  }
  for (const r of house.site.ramps ?? []) {
    if (r.points.length < 2 || r.levels.length !== r.points.length) continue;
    const w = r.width / 2, cum = [0];
    for (let k = 1; k < r.points.length; k++) cum.push(cum[k - 1] + len(sub(r.points[k], r.points[k - 1])));
    const levelAt = (p: P2) => {   // the surface's height at the nearest point of the centre line
      let best = Infinity, lv = r.levels[0];
      for (let k = 1; k < r.points.length; k++) {
        const a = r.points[k - 1], b = r.points[k], d = sub(b, a), l2 = d[0] * d[0] + d[1] * d[1] || 1;
        const u = Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
        const e = len([p[0] - a[0] - u * d[0], p[1] - a[1] - u * d[1]]);
        if (e < best) { best = e; lv = r.levels[k - 1] + (r.levels[k] - r.levels[k - 1]) * u; }
      }
      return lv;
    };
    out.push({ id: `${r.uid}:right`, name: `${r.name || r.uid} (right edge)`, kind: 'ramp', pts: offsetLine(r.points, -w), closed: false, levelAt });
    out.push({ id: `${r.uid}:left`, name: `${r.name || r.uid} (left edge)`, kind: 'ramp', pts: offsetLine(r.points, w).reverse(), closed: false, levelAt });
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

/** How far from p along the unit direction n the first existing retaining wall lies, or Infinity: the band beyond an edge
 *  stops there (#518), as the ground breaks at a wall; what lies past it is that wall's business, not this edge's. */
function wallAhead(walls: P2[][], p: P2, n: P2): number {
  let best = Infinity;
  for (const w of walls) for (let i = 1; i < w.length; i++) {
    const a = w[i - 1], e = sub(w[i], a), den = n[0] * e[1] - n[1] * e[0];
    if (Math.abs(den) < 1e-12) continue;
    const q = sub(a, p), t = (q[0] * e[1] - q[1] * e[0]) / den, u = (q[0] * n[1] - q[1] * n[0]) / den;
    if (t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best;
}

const wallsOf = (site: House['site']): P2[][] => (site.features ?? []).filter((f) => f.type === 'wall' && f.retain).map((f) => f.closed ? [...f.points, f.points[0]] : f.points);

interface Controls { lines: P2[][]; points: P2[] }
const controlsOf = (site: House['site'], own = ''): Controls => ({
  lines: (site.terrain?.lines ?? []).filter((l) => l.uid !== own).map((l): P2[] => (l.closed ? [...l.points, l.points[0]] : l.points)),
  points: (site.terrain?.points ?? []).map((q) => q.at),
});

/** How far from p along the unit direction n the ground is next held by something of its own, or Infinity (#638): a
 *  contour line or another pad's outline it crosses, or a spot height within `near` of the way. The ground bends there,
 *  so what lies past it says nothing about the ground at the edge. The source's own line is not among the controls. */
function controlAhead(controls: Controls, p: P2, n: P2, near: number): number {
  let best = wallAhead(controls.lines, p, n);
  for (const at of controls.points) {
    const d = sub(at, p), t = d[0] * n[0] + d[1] * n[1];
    if (t > 1e-9 && Math.abs(d[0] * n[1] - d[1] * n[0]) <= near) best = Math.min(best, t);
  }
  return best;
}

/** A suggested wall may move the ground by at most this beyond `band` metres from it, m (#638). A wall steepens the ground
 *  at itself, and the slope beyond eases to it: up to about 0.5 m for a wall of 1.5 m. More is a pit or a mound the
 *  heights round it make, not what the wall is for. */
export const GROUND_MOVES = 0.6;

/** How far a point is from the suggestion's line, m. */
export function toWall(s: Pick<WallSuggestion, 'path' | 'closed'>, p: P2): number {
  let least = Infinity;
  for (let i = s.closed ? 0 : 1; i < s.path.length; i++) {
    const a = s.path[i ? i - 1 : s.path.length - 1], d = sub(s.path[i], a), q = sub(p, a);
    const u = Math.max(0, Math.min(1, (q[0] * d[0] + q[1] * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1)));
    least = Math.min(least, len([q[0] - u * d[0], q[1] - u * d[1]]));
  }
  return least;
}

/** Solves the ground with these walls in it and says which move it too far, too far away (the nearest wall answers). */
function movers(house: House, grid: TerrainGrid, walls: WallSuggestion[], band: number): Map<WallSuggestion, { by: number; at: P2 }> {
  const features: SiteFeature[] = walls.map((s) => ({ uid: s.id, src: '', type: 'wall', shape: 'line', name: s.id, points: s.path, closed: s.closed, radius: 0, material: 'stone', z: 0, retain: s.retain }));
  const next = solveTerrain({ ...house.site, features: [...(house.site.features ?? []), ...features] }), out = new Map<WallSuggestion, { by: number; at: P2 }>();
  if (!next) return out;
  const [x0, y0, x1, y1] = house.site.plot;
  for (let k = 0; k < grid.h.length; k++) {
    const by = next.h[k] - grid.h[k];
    if (Math.abs(by) <= GROUND_MOVES) continue;
    const at: P2 = [grid.x0 + (k % grid.nx) * grid.step, grid.y0 + Math.floor(k / grid.nx) * grid.step];
    if (at[0] < x0 || at[0] > x1 || at[1] < y0 || at[1] > y1) continue;
    let near = walls[0], least = Infinity;
    for (const s of walls) { const d = toWall(s, at); if (d < least) { least = d; near = s; } }
    if (least > band && Math.abs(by) > Math.abs(out.get(near)?.by ?? 0)) out.set(near, { by, at });
  }
  return out;
}

const MOVES = 'moves the ground';
const movesText = ({ by, at }: { by: number; at: P2 }, band: number, together: boolean) =>
  `${MOVES} by ${lenText(Math.abs(by), 2)} at ${r3(at[0])}, ${r3(at[1])}, more than ${lenText(band, 2)} from it${together ? ', together with the other walls' : ''} (limit ${lenText(GROUND_MOVES, 2)})`;

/** Holds back the suggestions that would move the ground beyond their own band (#638): each alone, then those left all
 *  together. Walls far apart do not reach each other, so they share a solve. One solve a step. */
function* holdBack(house: House, all: WallSuggestion[], grid: TerrainGrid, band: number): Generator<void, void> {
  const box = (s: WallSuggestion) => { const x = s.path.map((p) => p[0]), y = s.path.map((p) => p[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
  const apart = (a: number[], b: number[]) => Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]) >= 4 * band;
  const groups: { walls: WallSuggestion[]; boxes: number[][] }[] = [];
  for (const s of all.filter((q) => !q.rejected.length)) {
    const b = box(s), g = groups.find((q) => q.boxes.every((o) => apart(o, b)));
    if (g) { g.walls.push(s); g.boxes.push(b); } else groups.push({ walls: [s], boxes: [b] });
  }
  for (const g of groups) {
    yield;
    for (const [s, m] of movers(house, grid, g.walls, band)) s.rejected.push(movesText(m, band, false));
  }
  for (let again = groups.length > 1; again;) {
    const left = all.filter((q) => !q.rejected.length);
    if (left.length < 2) return;
    yield;
    const found = movers(house, grid, left, band);
    for (const [s, m] of found) s.rejected.push(movesText(m, band, true));
    again = found.size > 0;
  }
}

/** The exact set about to be added, solved once together (#638): the walls that would move the ground too far, by id, each
 *  with the reason. Leaving a wall out or moving one changes what the others do, so only the whole of `all` (what
 *  `suggestWalls` gave and checked), unchanged, needs no solve. */
export function checkSet(house: House, set: WallSuggestion[], all: WallSuggestion[], opt: SuggestOptions = {}, grid: TerrainGrid | null = solveTerrain(house.site)): Map<string, string> {
  const ground = (l: WallSuggestion[]) => JSON.stringify(l.map((s) => [s.id, s.path, s.closed, s.retain]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  if (!grid || !set.length || ground(set) === ground(all.filter((s) => !s.rejected.length))) return new Map();
  const band = opt.band ?? 2;
  return new Map([...movers(house, grid, set, band)].map(([s, m]) => [s.id, movesText(m, band, set.length > 1)]));
}

/** Suggested retaining walls for the house's pads and graded paths, longest first. */
export function suggestWalls(house: House, opt: SuggestOptions = {}, grid: TerrainGrid | null = solveTerrain(house.site)): WallSuggestion[] {
  const steps = suggestInSteps(house, opt, grid);
  for (;;) { const s = steps.next(); if (s.done) return s.value; }
}

/** The same in steps of about one solve of the ground each, for a page that must stay awake meanwhile. */
export function* suggestInSteps(house: House, opt: SuggestOptions = {}, grid: TerrainGrid | null = solveTerrain(house.site)): Generator<void, WallSuggestion[]> {
  const all = findWalls(house, opt, grid);
  if (grid) yield* holdBack(house, all, grid, opt.band ?? 2);
  return all;
}

function findWalls(house: House, opt: SuggestOptions, grid: TerrainGrid | null): WallSuggestion[] {
  if (!grid) return [];
  const maxSlope = opt.maxSlope ?? 0.5, band = opt.band ?? 2, spacing = opt.spacing ?? 0.5;
  const offset = opt.offset ?? Math.max(0.25, house.site.terrain?.step ?? grid.step);
  const minDrop = opt.minDrop ?? 0.5, endTol = opt.endTol ?? 0.15, splitTol = opt.splitTol ?? 0.3, minLength = opt.minLength ?? 1;
  const G = house.site.grade, ground = (x: number, y: number) => groundAt(grid, x, y) - G;
  const existing = wallsOf(house.site);
  const out: WallSuggestion[] = [];
  const used = new Set((house.site.features ?? []).map((f) => f.uid));
  /** An id by where the run starts along its edge (stable when other suggestions are accepted), unused by any feature. */
  const uniq = (id: string) => { let k = id, n = 1; while (used.has(k)) k = `${id}-${++n}`; used.add(k); return k; };

  for (const src of sources(house, grid)) {
    const st = stationsOf(src.pts, src.closed, spacing, offset), controls = controlsOf(house.site, src.id);
    // per station: the level at the edge, the ground at the band's end, and the steepest slope in between
    const info = st.map((s) => {
      if (nearWall(existing, s.p[0], s.p[1], offset + grid.step)) return null;
      const at = (d: number) => ground(s.p[0] + s.n[0] * d, s.p[1] + s.n[1] * d);
      // an existing wall within the band is a breakline: read the ground only up to just before it (#518)
      const reach = Math.min(band, wallAhead(existing, s.p, s.n) - 0.05, controlAhead(controls, s.p, s.n, grid.step));
      if (reach < D / 2) return null;
      const outer = at(reach);
      if (src.levelAt) {   // a deck or ramp edge standing above the ground beside it
        const lv = src.levelAt(s.p), drop = lv - at(offset);
        return drop > minDrop ? { level: lv, outer, slope: Math.max(0, lv - outer) / reach } : null;
      }
      const lvl = at(0);
      let slope = 0;
      for (let d = D; d <= reach + 1e-9; d += D) slope = Math.max(slope, Math.abs(at(d) - at(d - D)) / D);
      if (reach < D) slope = Math.abs(at(reach) - lvl) / reach;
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
      // heights that vary along the wall (#383): stations at the arcs of the wall line, thinned to where the heights bend
      const spread = Math.max(...inf.map((v) => v.outer)) - Math.min(...inf.map((v) => v.outer)), lspread = Math.max(...inf.map((v) => v.level)) - Math.min(...inf.map((v) => v.level));
      const retain: Retain = { upper: r3(level), lower: r3(outer) };
      if (spread > 0.2 || lspread > 0.2) {
        const arcs: number[] = [0];
        for (let k = 1; k < is.length; k++) arcs.push(arcs[k - 1] + len(sub(is[k].q, is[k - 1].q)));
        retain.stations = thin(arcs, inf.map((v) => v.level), inf.map((v) => v.outer), 0.05).map((k) => ({ at: r3(arcs[k]), upper: r3(inf[k].level), lower: r3(inf[k].outer) }));
      }
      for (const e of ends ?? []) if (e.status === 'open') warnings.push(`open end at ${e.at[0]}, ${e.at[1]}: a ${lenText(e.step, 2)} step remains (the ground eases out over 1 m past it)`);
      const slope = Math.max(...inf.map((v) => v.slope));
      out.push({
        id: uniq(`${{ pad: 'rw', path: 'rwp', deck: 'rwd', ramp: 'rwr' }[src.kind]}-${slug(src.id)}-${Math.round(is[0].at * 10)}`), source: src.name, kind: src.kind, path, closed, retain, profile, heights, length: r3(length),
        slope: r3(slope), ends,
        reason: src.levelAt ? `${src.name}: its edge stands ${lenText(heights.max, 2)} above the ground beside it (limit ${lenText(minDrop, 2)})`
          : `${src.name}: ground beyond the edge is ${(slope * 100).toFixed(0)}% steep (limit ${(maxSlope * 100).toFixed(0)}%), ${lenText(heights.max, 2)} ${outer < level ? 'below' : 'above'} the ${src.kind === 'pad' ? 'pad' : 'path'}`,
        warnings, rejected: crossCheck(house, path, closed, undefined),
      });
    });
  }
  return out.sort((a, b) => b.length - a.length || a.id.localeCompare(b.id));
}

/** The edit op that inserts a suggestion as a #160 retaining wall (`feature.add`). */
export function suggestionCommand(s: WallSuggestion): Record<string, unknown> {
  return { op: 'feature.add', type: 'wall', id: s.id, name: `Retaining wall (${s.source})`, points: s.path, closed: s.closed || undefined, material: 'stone', retain: s.retain,
    ...(s.parapet ? { height: s.parapet } : {}), ...(s.thickness ? { width: s.thickness } : {}) };
}

/** The stations to keep (indices) so the linear interpolation of both series stays within `tol` of every station (Douglas-Peucker). */
function thin(at: number[], a: number[], b: number[], tol: number): number[] {
  const keep = new Set([0, at.length - 1]);
  const go = (i: number, j: number) => {
    let worst = -1, k0 = -1;
    for (let k = i + 1; k < j; k++) {
      const u = (at[k] - at[i]) / ((at[j] - at[i]) || 1);
      const e = Math.max(Math.abs(a[i] + (a[j] - a[i]) * u - a[k]), Math.abs(b[i] + (b[j] - b[i]) * u - b[k]));
      if (e > worst) { worst = e; k0 = k; }
    }
    if (worst > tol) { keep.add(k0); go(i, k0); go(k0, j); }
  };
  go(0, at.length - 1);
  return [...keep].sort((x, y) => x - y);
}

const segsCross = (a: P2, b: P2, c: P2, d: P2) => {
  const o = (p: P2, q: P2, r: P2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};

/** Why a wall along `path` cannot be built: beyond the parcel (site.parcel, #253/#384) or across the house's footprint. Empty when it can. */
export function crossCheck(house: House, path: P2[], closed: boolean, thickness: number | undefined): string[] {
  const why: string[] = [], t = (thickness ?? 0.25) / 2;
  const segs: [P2, P2][] = [];
  for (let k = 1; k < path.length; k++) segs.push([path[k - 1], path[k]]);
  if (closed && path.length > 2) segs.push([path[path.length - 1], path[0]]);
  const out = house.site.parcel?.outline;
  if (out && out.length >= 3) {
    const beyond = path.filter((p) => !inside(p, out));
    const edges = out.map((p, i) => [p, out[(i + 1) % out.length]] as [P2, P2]);
    if (beyond.length) why.push(`outside the parcel: ${beyond.length} of ${path.length} points lie beyond its outline (first at ${beyond[0][0]}, ${beyond[0][1]})`);
    else if (segs.some(([a, b]) => edges.some(([c, d]) => segsCross(a, b, c, d)))) why.push('crosses the parcel boundary');
  }
  const [x0, y0, x1, y1] = house.site.footprint ?? [0, 0, 0, 0];
  if (x1 > x0 && y1 > y0 && segs.some(([a, b]) => segInBox(a, b, x0 - t, y0 - t, x1 + t, y1 + t))) why.push('crosses the house footprint');
  return why;
}

export interface SuggestionEdit {
  /** A new centre line (the pad or path on its left, as suggested); the heights are read again along it. */
  path?: P2[];
  /** The wall's top above grade, m: the parapet is whatever stands above the higher ground. */
  top?: number;
  thickness?: number;
}

/** A suggestion with the caller's edits applied and re-validated: heights re-read along a new path, ends and cross-checks judged again. */
export function editSuggestion(house: House, s: WallSuggestion, e: SuggestionEdit, opt: SuggestOptions = {}, grid: TerrainGrid | null = solveTerrain(house.site)): WallSuggestion {
  const out: WallSuggestion = { ...s, warnings: [...s.warnings], rejected: [] };
  if (e.thickness !== undefined) {
    if (!(e.thickness >= THICKNESS[0] && e.thickness <= THICKNESS[1])) throw new Error(`thickness must be between ${THICKNESS[0]} and ${THICKNESS[1]} m`);
    out.thickness = e.thickness;
  }
  if (e.path) {
    if (!grid) throw new Error('a new path needs terrain to read the heights from');
    if (e.path.length < 2 || e.path.some((p) => p.length !== 2 || !p.every(Number.isFinite))) throw new Error('path needs at least 2 points [x, y]');
    const spacing = opt.spacing ?? 0.5, band = opt.band ?? 2, offset = opt.offset ?? Math.max(0.25, house.site.terrain?.step ?? grid.step), G = house.site.grade;
    const closed = s.closed, ring = closed ? [...e.path, e.path[0]] : e.path;
    const ground = (x: number, y: number) => groundAt(grid, x, y) - G;
    const existing = wallsOf(house.site), controls = controlsOf(house.site);
    const pts: { p: P2; at: number; upper: number; lower: number }[] = [];
    let at = 0;
    for (let k = 1; k < ring.length; k++) {
      const a = ring[k - 1], b = ring[k], L = len(sub(b, a));
      if (L < 1e-6) throw new Error(`path points ${k - 1} and ${k} coincide`);
      const d = unit(sub(b, a)), nl: P2 = [-d[1], d[0]], n = Math.max(1, Math.ceil(L / spacing - 1e-9));
      for (let j = 0; j <= n; j++) {
        if (j === n && k < ring.length - 1) break;   // the next segment starts there
        const p: P2 = [a[0] + d[0] * L * j / n, a[1] + d[1] * L * j / n];
        const out: P2 = [-nl[0], -nl[1]], reach = Math.max(0, Math.min(band - offset, wallAhead(existing, p, out) - 0.05, controlAhead(controls, p, out, grid.step)));   // as a suggestion's (#518, #638)
        pts.push({ p, at: at + L * j / n, upper: ground(p[0] + nl[0] * offset, p[1] + nl[1] * offset), lower: ground(p[0] + out[0] * reach, p[1] + out[1] * reach) });
      }
      at += L;
    }
    const length = at;
    if (length < (opt.minLength ?? 1)) throw new Error(`the path is ${lenText(length, 2)} long; walls shorter than ${(opt.minLength ?? 1)} m are not suggested`);
    const steps = pts.map((v) => v.lower - v.upper), abs = steps.map(Math.abs);
    if (Math.max(...abs) < 0.1) throw new Error('the ground has no level difference along that path (under 0.1 m): a retaining wall holds nothing there');
    const up = pts.map((v) => v.upper), lo = pts.map((v) => v.lower), keep = thin(pts.map((v) => v.at), up, lo, 0.05);
    const mean = (v: number[]) => r3(v.reduce((x, y) => x + y, 0) / v.length);
    out.path = e.path.map((p) => [r3(p[0]), r3(p[1])] as P2);
    out.length = r3(length);
    out.retain = { upper: mean(up), lower: mean(lo) };
    if (Math.max(...up) - Math.min(...up) > 0.2 || Math.max(...lo) - Math.min(...lo) > 0.2) out.retain.stations = keep.map((k) => ({ at: r3(pts[k].at), upper: r3(up[k]), lower: r3(lo[k]) }));
    out.profile = pts.map((v, k) => ({ at: r3(v.at), step: r3(steps[k]) }));
    out.heights = { start: abs[0], end: abs[abs.length - 1], max: r3(Math.max(...abs)), mean: mean(abs) };
    const endTol = opt.endTol ?? 0.15, endOf = (k: number): WallEnd => ({ at: pts[k].p, step: r3(abs[k]), status: abs[k] <= endTol ? 'meets-ground' : 'open' });
    out.ends = closed ? null : [endOf(0), endOf(pts.length - 1)];
    out.slope = r3(Math.max(...abs) / band);
    out.warnings = ['edited path: heights read again from the ground beside it', ...(out.ends ?? []).filter((x) => x.status === 'open').map((x) => `open end at ${x.at[0]}, ${x.at[1]}: a ${lenText(x.step, 2)} step remains (the ground eases out over 1 m past it)`)];
    out.reason = `${s.source}: path edited; ${lenText(out.heights.max, 2)} level difference`;
  }
  if (e.top !== undefined) {
    if (!Number.isFinite(e.top)) throw new Error('top must be a number (m above grade)');
    const hi = heldTop(out);
    if (e.top < hi - 1e-6) throw new Error(`top ${lenRaw(e.top)} is below the higher ground the wall holds (${lenText(hi, 2)} above grade)`);
    out.parapet = r3(e.top - hi);
  }
  out.rejected = crossCheck(house, out.path, out.closed, out.thickness);
  // the ground depends on the line and its heights, not on the parapet or the thickness
  if (!e.path) out.rejected.push(...s.rejected.filter((w) => w.startsWith(MOVES)));
  else if (grid && !out.rejected.length) for (const m of movers(house, grid, [out], opt.band ?? 2).values()) out.rejected.push(movesText(m, opt.band ?? 2, false));
  return out;
}
