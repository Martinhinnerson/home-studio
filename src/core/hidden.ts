// Hidden infrastructure records (H9, #268): wiring, pipes, heating loops, drains, studs and insulation that are inside or
// behind walls, drawn with depth and confidence. A floor's `hidden:` list holds the runs; photos and receipts live only in
// the PRIVATE records sidecar (records.ts) keyed by the run's id, never in the house file or any export.
//
//   hidden:
//     - {id: kitchen-wire, kind: wire, in_wall: {wall: w-north, along: 1.2, depth: 0.04}, z: [0.3, 2.4], size: 0.015,
//        confirmed: [position], guessed: [depth], note: "to the hob"}
//     - {id: loop1, kind: heating, path: [[1, 1], [1, 4], [5, 4]], z: 0.1, size: 0.016}
//
// Heights (`z`) are metres above the floor's level. `in_wall.along` is metres from the wall's start (a number: a run at
// that spot, [a0, a1]: a run along the wall); `depth` is metres from the wall's `side` face (default the front face).
// Confidence uses the #362 vocabulary: `confirmed:`/`guessed:` list the quantities position, depth, size.
import type { House, Wall } from './spec.ts';
import { findStable, ID_RE } from './stable-ids.ts';
import { wallHeight } from './wall-top.ts';

export const HIDDEN_KINDS = ['wire', 'pipe', 'heating', 'drain', 'stud', 'insulation'] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];
export const HIDDEN_QUANTITIES = ['position', 'depth', 'size'] as const;
export type Confidence = 'confirmed' | 'guessed' | 'unmarked';

export interface HiddenRun {
  id: string; kind: HiddenKind;
  path?: [number, number][];                  // plan points (house metres)
  z?: number | [number, number];              // metres above the floor level
  // `side` is the wall face `depth` is measured from (left or right, seen from the wall's `from` towards `to`); `points`
  // is a run bent in the wall's plane, [[along, height], ...] (then `along` is its span, and `z` too when not given).
  in_wall?: { wall: string; along: number | [number, number]; depth?: number; side?: 'left' | 'right'; points?: [number, number][] };
  size?: number;                              // diameter, or a stud's / insulation's width
  confirmed?: string[]; guessed?: string[];
  note?: string;
}
export class HiddenError extends Error {}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const range = (v: unknown, where: string): number | [number, number] => {
  if (fin(v)) return v;
  if (Array.isArray(v) && v.length === 2 && v.every(fin)) return v[0] <= v[1] ? [v[0], v[1]] : [v[1], v[0]];
  throw new HiddenError(`${where}: a number or [low, high] in metres`);
};
const markList = (v: unknown, where: string): string[] => {
  if (v === 'all') return [...HIDDEN_QUANTITIES];
  const l = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(l)) throw new HiddenError(`${where}: expected \`all\` or a list of quantities (${HIDDEN_QUANTITIES.join(', ')})`);
  for (const q of l) if (!(HIDDEN_QUANTITIES as readonly string[]).includes(q)) throw new HiddenError(`${where}: ${JSON.stringify(q)} is not a hidden-run quantity; use ${HIDDEN_QUANTITIES.join(', ')} or all`);
  return [...l];
};

/** Checks one raw run and returns it normalized (throws HiddenError naming `where`). */
export function parseRun(raw: unknown, where: string): HiddenRun {
  if (!isObj(raw)) throw new HiddenError(`${where}: must be a mapping`);
  const id = raw.id;
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new HiddenError(`${where}: needs an id (letters, digits, - and _, starting with a letter)`);
  if (!(HIDDEN_KINDS as readonly unknown[]).includes(raw.kind)) throw new HiddenError(`${where}: kind must be one of ${HIDDEN_KINDS.join(', ')}`);
  const run: HiddenRun = { id, kind: raw.kind };
  if (raw.path !== undefined) {
    if (!Array.isArray(raw.path) || !raw.path.length || !raw.path.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every(fin))) throw new HiddenError(`${where}.path: a list of [x, y] points`);
    run.path = raw.path.map((p: number[]) => [p[0], p[1]] as [number, number]);
  }
  if (raw.z !== undefined) run.z = range(raw.z, `${where}.z`);
  if (raw.in_wall !== undefined) {
    const w = raw.in_wall;
    if (!isObj(w) || typeof w.wall !== 'string' || (w.along === undefined && w.points === undefined)) throw new HiddenError(`${where}.in_wall: {wall: <wall id>, along or points, depth?, side?}`);
    let points: [number, number][] | undefined;
    if (w.points !== undefined) {
      if (!Array.isArray(w.points) || w.points.length < 2 || !w.points.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every(fin))) throw new HiddenError(`${where}.in_wall.points: at least two [along, height] points`);
      points = w.points.map((p: number[]) => [p[0], p[1]] as [number, number]);
    }
    const span = (i: number): [number, number] => [Math.min(...points!.map((p) => p[i]!)), Math.max(...points!.map((p) => p[i]!))];
    if (w.side !== undefined && w.side !== 'left' && w.side !== 'right') throw new HiddenError(`${where}.in_wall.side: left or right`);
    run.in_wall = { wall: w.wall, along: points ? span(0) : range(w.along, `${where}.in_wall.along`), ...(w.depth !== undefined ? { depth: Number(w.depth) } : {}), ...(w.side ? { side: w.side } : {}), ...(points ? { points } : {}) };
    if (points && run.z === undefined) run.z = span(1);
    if (w.depth !== undefined && (!fin(w.depth) || w.depth < 0)) throw new HiddenError(`${where}.in_wall.depth: metres from the face, 0 or more`);
  }
  if (!run.path && !run.in_wall) throw new HiddenError(`${where}: give a path (plan points) or in_wall`);
  if (raw.size !== undefined) { if (!fin(raw.size) || raw.size <= 0) throw new HiddenError(`${where}.size: metres, above 0`); run.size = raw.size; }
  if (raw.confirmed !== undefined && raw.confirmed !== null) run.confirmed = markList(raw.confirmed, `${where}.confirmed`);
  if (raw.guessed !== undefined && raw.guessed !== null) run.guessed = markList(raw.guessed, `${where}.guessed`);
  const both = (run.confirmed ?? []).filter((q) => (run.guessed ?? []).includes(q));
  if (both.length) throw new HiddenError(`${where}: ${both.join(', ')} cannot be both confirmed and guessed`);
  if (raw.note !== undefined && raw.note !== null) run.note = String(raw.note);
  return run;
}

/** Parses a floor's raw `hidden:` list; ids must be unique across the whole house (they key the private sidecar). */
export function parseHidden(raw: unknown, floor: string, seen: Set<string> = new Set()): HiddenRun[] {
  if (!Array.isArray(raw)) throw new HiddenError(`floor ${floor} hidden: must be a list of runs`);
  return raw.map((r, i) => {
    const run = parseRun(r, `${floor}.hidden[${i}]`);
    if (seen.has(run.id)) throw new HiddenError(`${floor}.hidden[${i}]: id '${run.id}' is given twice`);
    seen.add(run.id);
    return run;
  });
}

/** Every raw run id in a raw house (for records.ts: a record keyed by a run id is not an orphan). */
export function hiddenIds(raw: any): string[] {
  const out: string[] = [];
  for (const f of Array.isArray(raw?.floors) ? raw.floors : []) for (const r of Array.isArray(f?.hidden) ? f.hidden : []) if (typeof r?.id === 'string') out.push(r.id);
  return out;
}

export const confidenceOf = (run: HiddenRun, q: string): Confidence =>
  run.confirmed?.includes(q) ? 'confirmed' : run.guessed?.includes(q) ? 'guessed' : 'unmarked';

// ---- walls --------------------------------------------------------------------------------------------------------------

export interface WallFrame { floor: string; id: string; src: string; origin: [number, number]; u: [number, number]; length: number; thickness: number; z0: number; height: number }

/** A wall (by its stable id, or its "ground.walls[3]" place) as a frame: start, direction, length, thickness. */
export function wallFrameOf(house: House, raw: any, wallId: string): WallFrame {
  let src: string | null = null;
  const hit = findStable(raw, wallId, 'wall');
  if (hit) src = `${hit.floor}.walls[${hit.wi}]`; else if (/^[^.]+\.walls\[\d+\]$/.test(wallId)) src = wallId;
  const fl = house.floors.find((f) => src && f.walls.some((w) => w.src === src));
  const w: Wall | undefined = fl?.walls.find((x) => x.src === src);
  if (!fl || !w) throw new HiddenError(`no wall '${wallId}' (give a wall's id: or "floor.walls[n]")`);
  let origin: [number, number], u: [number, number], length: number, thickness: number;
  if (w.angle != null && w.origin && w.length != null) {
    const a = w.angle * Math.PI / 180; origin = [w.origin[0], w.origin[1]]; u = [Math.cos(a), Math.sin(a)]; length = w.length; thickness = w.thickness ?? 0.2;
  } else if (w.line) {
    const [a, b, t] = w.line; const dx = b[0] - a[0], dy = b[1] - a[1]; length = Math.hypot(dx, dy);
    origin = [a[0], a[1]]; u = length ? [dx / length, dy / length] : [1, 0]; thickness = t;
  } else {
    const [x0, y0, x1, y1] = w.rect;
    if (w.horiz) { origin = [x0, (y0 + y1) / 2]; u = [1, 0]; length = x1 - x0; thickness = y1 - y0; }
    else { origin = [(x0 + x1) / 2, y0]; u = [0, 1]; length = y1 - y0; thickness = x1 - x0; }
  }
  return { floor: fl.id, id: wallId, src: src!, origin, u, length, thickness, z0: fl.z, height: wallHeight(w, fl) };
}

// ---- queries ------------------------------------------------------------------------------------------------------------

/** A run seen on a wall: the part of it inside the wall's plane as an along range and a height range (metres above the floor). */
export interface WallHit { run: HiddenRun; a0: number; a1: number; z0: number; z1: number; depth: number | null; samples?: [number, number][]; line?: [number, number][] }

const zr = (r: HiddenRun, f: WallFrame): [number, number] => (r.z === undefined ? [0, f.height] : Array.isArray(r.z) ? r.z : [r.z, r.z]);

/** Runs of the wall's floor that are in the wall or cross it. */
export function wallHits(house: House, raw: any, wallId: string): { frame: WallFrame; hits: WallHit[] } {
  const frame = wallFrameOf(house, raw, wallId);
  const fl = house.floors.find((f) => f.id === frame.floor)!;
  const same = (w: string) => { try { const o = wallFrameOf(house, raw, w); return o.src === frame.src; } catch { return false; } };
  const hits: WallHit[] = [];
  for (const run of fl.hidden ?? []) {
    const [z0, z1] = zr(run, frame);
    if (run.in_wall) {
      if (!same(run.in_wall.wall)) continue;
      const al = run.in_wall.along; const [a0, a1] = Array.isArray(al) ? al : [al, al];
      hits.push({ run, a0, a1, z0, z1, depth: run.in_wall.depth ?? null, ...(run.in_wall.points ? { line: run.in_wall.points } : {}) });
    } else if (run.path) {
      const pts: [number, number][] = [];
      for (let i = 0; i < run.path.length; i++) {
        const p = run.path[i], q = run.path[i + 1] ?? p; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.01));
        for (let k = 0; k <= n; k++) pts.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
      }
      const inside = pts.map((p) => { const dx = p[0] - frame.origin[0], dy = p[1] - frame.origin[1]; return { s: dx * frame.u[0] + dy * frame.u[1], t: -dx * frame.u[1] + dy * frame.u[0] }; })
        .filter(({ s, t }) => s >= -1e-9 && s <= frame.length + 1e-9 && Math.abs(t) <= frame.thickness / 2 + 1e-9);
      if (inside.length) hits.push({ run, a0: Math.min(...inside.map((i) => i.s)), a1: Math.max(...inside.map((i) => i.s)), z0, z1, depth: null, samples: inside.map((i) => [i.s, i.t]) });
    }
  }
  return { frame, hits };
}

export interface BehindItem { id: string; kind: HiddenKind; distance: number; gap: number; size: number | null; depth: number | null; position: Confidence; depthMark: Confidence; along: [number, number]; z: [number, number]; note?: string; side?: 'left' | 'right' }
const clampGap = (v: number, lo: number, hi: number) => Math.max(lo - v, 0, v - hi);
const round = (n: number) => Math.round(n * 1e6) / 1e6;
/** Distance from a point to a polyline, both in one plane. */
export function lineDistance(p: [number, number], line: [number, number][]): number {
  let best = Infinity;
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!, b = line[i + 1] ?? a, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

/** Runs within `radius` metres of a point on a wall face: `along` metres from the wall start, `height` above the floor.
 *  `distance` is to the run's centre line, `gap` the clear distance to its edge (distance minus half its size). Nearest first. */
export function behind(house: House, raw: any, wallId: string, along: number, height: number, radius = 0.5): { frame: WallFrame; items: BehindItem[] } {
  const { frame, hits } = wallHits(house, raw, wallId);
  const items: BehindItem[] = [];
  for (const h of hits) {
    const distance = h.line ? lineDistance([along, height], h.line) : Math.hypot(clampGap(along, h.a0, h.a1), clampGap(height, h.z0, h.z1));
    const half = (h.run.size ?? defaultSize(h.run.kind)) / 2;
    const gap = Math.max(0, distance - half);
    if (gap > radius) continue;
    items.push({ id: h.run.id, kind: h.run.kind, distance: round(distance), gap: round(gap), size: h.run.size ?? null, depth: h.depth, position: confidenceOf(h.run, 'position'), depthMark: confidenceOf(h.run, 'depth'), along: [h.a0, h.a1], z: [h.z0, h.z1], ...(h.run.note ? { note: h.run.note } : {}), ...(h.run.in_wall?.side ? { side: h.run.in_wall.side } : {}) });
  }
  items.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  return { frame, items };
}
export const defaultSize = (k: HiddenKind): number => (k === 'stud' ? 0.045 : k === 'insulation' ? 0.1 : k === 'drain' ? 0.05 : 0.015);

export interface DrillResult { wall: string; along: number; height: number; clearance: number; safe: boolean; conflicts: BehindItem[]; unverified: BehindItem[]; note: string }

/** Is it safe to drill at a point on a wall face? A wire, pipe, heating or drain run conflicts when its edge is within
 *  `clearance` (default 0.05 m); a stud when the point is within its width (plus clearance only if one is given). Insulation
 *  never conflicts. A conflict whose position is `guessed` or unmarked is flagged: do not trust it to be exact. */
export function drillCheck(house: House, raw: any, wallId: string, along: number, height: number, clearance?: number): DrillResult {
  const c = clearance ?? 0.05;
  const { items } = behind(house, raw, wallId, along, height, Math.max(c, 0.1));
  const conflicts = items.filter((i) => i.kind !== 'insulation' && (i.kind === 'stud' ? (clearance === undefined ? i.gap <= 0 : i.gap < c) : i.gap < c));
  const unverified = conflicts.filter((i) => i.position !== 'confirmed');
  const note = conflicts.length ? `${conflicts.length} run(s) within ${Math.round(c * 1000)} mm${unverified.length ? `; ${unverified.length} with a guessed or unmarked position, so check by other means` : ''}`
    : 'nothing recorded within the clearance (hidden runs not in the file are unknown)';
  return { wall: wallId, along, height, clearance: c, safe: !conflicts.length, conflicts, unverified, note };
}

/** The vertical cut along a wall: every run in or crossing it, left to right. */
export function wallSection(house: House, raw: any, wallId: string): { frame: WallFrame; runs: BehindItem[] } {
  const { frame, hits } = wallHits(house, raw, wallId);
  const runs = hits.map((h): BehindItem => ({ id: h.run.id, kind: h.run.kind, distance: 0, gap: 0, size: h.run.size ?? null, depth: h.depth, position: confidenceOf(h.run, 'position'), depthMark: confidenceOf(h.run, 'depth'), along: [round(h.a0), round(h.a1)], z: [h.z0, h.z1], ...(h.run.note ? { note: h.run.note } : {}) }));
  runs.sort((a, b) => a.along[0] - b.along[0] || a.id.localeCompare(b.id));
  return { frame, runs };
}

/** Runs of a floor whose plan path passes within `radius` of a point (plan view query), nearest first. */
export function runsNear(house: House, floor: string, p: [number, number], radius = 0.5): { id: string; kind: HiddenKind; distance: number; position: Confidence }[] {
  const out: { id: string; kind: HiddenKind; distance: number; position: Confidence }[] = [];
  for (const r of house.floors.find((f) => f.id === floor)?.hidden ?? []) {
    if (!r.path) continue;
    let best = Infinity;
    for (let i = 0; i < r.path.length; i++) {
      const a = r.path[i], b = r.path[i + 1] ?? a; const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
    if (best <= radius) out.push({ id: r.id, kind: r.kind, distance: round(best), position: confidenceOf(r, 'position') });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/** What a public export may carry of the hidden runs: nothing, unless the house says `hidden_export: true`; then the runs
 *  without notes (notes may name people or rooms). Attachments (photos, receipts) are never part of it. */
export function exportHidden(house: House): { floor: string; runs: Omit<HiddenRun, 'note'>[] }[] | null {
  if (!house.hiddenExport) return null;
  return house.floors.filter((f) => f.hidden?.length).map((f) => ({ floor: f.id, runs: f.hidden!.map(({ note: _n, ...r }) => r) }));
}
