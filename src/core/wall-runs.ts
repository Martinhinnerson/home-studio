// Runs in a wall (`in_wall`, #268) when the wall under them is split, shortened or deleted (#654). `along` is metres
// from the wall's `from`, so: a split hands each part of a run to the wall it is now in; a wall end that moves along its
// own line keeps the run where it is in the plan, as it keeps openings; and what no longer has wall under it becomes a
// `path` at the same place. No run is left pointing past the end of its wall.
import type { HouseDocument } from './document.ts';
import { parseRun, type HiddenRun } from './hidden.ts';
import { instanceIds } from './records.ts';
import { ensureStableId, stableIds } from './stable-ids.ts';
import { DEFAULTS } from './normalize.ts';
import { arcOf, arcPoint } from '../geom/arc.ts';
import type { P2 } from './spec.ts';

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const NEAR = 0.002;

const taken = new WeakMap<HouseDocument, string[]>();
/** The runs that came off their wall since the last call, and forgets them. */
export function takeRunsOff(doc: HouseDocument): string[] {
  const ids = taken.get(doc) ?? [];
  taken.delete(doc);
  return ids;
}

/** Indexes of the floor's runs that are in wall `wi`, named by its id or its place. */
function onWall(floor: any, wi: number): number[] {
  const w = floor.walls?.[wi], refs = [`${floor.id}.walls[${wi}]`, ...(w && !Array.isArray(w) && w.id ? [String(w.id)] : [])];
  return list(floor.hidden).flatMap((r, i) => (refs.includes(r?.in_wall?.wall) ? [i] : []));
}

/** A run as [along, height] points; a run given by its span is a flat line over it. */
const poly = (run: HiddenRun): P2[] => {
  if (run.in_wall!.points) return run.in_wall!.points;
  const al = run.in_wall!.along, [a, b] = Array.isArray(al) ? al : [al, al];
  return a === b ? [[a, 0]] : [[a, 0], [b, 0]];
};

/** A polyline cut where `along` passes a value in `cuts`: the pieces in order, each with the stretch it is in (0 before
 *  the first cut, 1 after it, ...). A piece that only touches a cut stays in its stretch. */
function pieces(points: P2[], cuts: number[]): { at: number; points: P2[] }[] {
  const stretch = (u: number) => cuts.filter((c) => u > c + 1e-6).length;
  if (points.length === 1) return [{ at: stretch(points[0]![0]), points }];
  const out: { at: number; points: P2[] }[] = [];
  points.slice(1).forEach((q, k) => {
    const p = points[k]!, d = q[0] - p[0];
    const stops = [0, ...cuts.map((c) => (d ? (c - p[0]) / d : -1)).filter((s) => s > 0 && s < 1).sort((a, b) => a - b), 1];
    stops.slice(1).forEach((s1, j) => {
      const s0 = stops[j]!, lerp = (s: number): P2 => [r3(p[0] + d * s), r3(p[1] + (q[1] - p[1]) * s)];
      const a = lerp(s0), b = lerp(s1);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < NEAR) return;
      const at = stretch(p[0] + d * ((s0 + s1) / 2)), last = out[out.length - 1];
      if (last && last.at === at) last.points.push(b); else out.push({ at, points: [a, b] });
    });
  });
  return out.length ? out : [{ at: stretch(points[0]![0]), points: [points[0]!] }];
}

/** A free id after `id`: wire-1, wire-1_2, ... */
function fresh(raw: any, id: string): string {
  const used = instanceIds(raw), stable = stableIds(raw);
  let n = 2;
  while (used.has(`${id}_${n}`) || stable.has(`${id}_${n}`)) n++;
  return `${id}_${n}`;
}

/** Writes a run's in_wall (wall, and `along` or `points`), leaving the rest of it as written. */
function writeInWall(doc: HouseDocument, fi: number, i: number, run: HiddenRun, wall: string, points: P2[]) {
  const at = ['floors', fi, 'hidden', i, 'in_wall'];
  const now = doc.raw().floors[fi].hidden[i].in_wall;
  if (now.wall !== wall) doc.set([...at, 'wall'], wall);
  if (run.in_wall!.points) {
    if (JSON.stringify(now.points) !== JSON.stringify(points)) doc.set([...at, 'points'], points);
    if (now.along !== undefined) doc.remove([...at, 'along']);
  } else {
    const xs = points.map((p) => p[0]), lo = r3(Math.min(...xs)), hi = r3(Math.max(...xs));
    const along = Array.isArray(run.in_wall!.along) ? [lo, hi] : lo;
    if (JSON.stringify(now.along) !== JSON.stringify(along)) doc.set([...at, 'along'], along);
  }
}

/** A further part of run `i`, as a run of its own at the end of the list. Where it is counts as not measured, as the new
 *  wall of a split does (#362); depth and size stay as they were. */
function addPart(doc: HouseDocument, fi: number, i: number, change: (entry: Record<string, any>) => void): string {
  const raw = doc.raw(), entry = structuredClone(raw.floors[fi].hidden[i]);
  entry.id = fresh(raw, String(entry.id));
  const sure = parseRun(raw.floors[fi].hidden[i], 'hidden run').confirmed?.filter((q) => q !== 'position') ?? [];
  if (sure.length) entry.confirmed = sure; else delete entry.confirmed;
  change(entry);
  doc.insert(['floors', fi, 'hidden'], raw.floors[fi].hidden.length, entry);
  return entry.id;
}

/** Wall `wi` was split `at` metres from its from; its rest is now wall `rest` (an id). Returns the runs touched. */
export function splitRuns(doc: HouseDocument, fi: number, which: number[], at: number, rest: string): string[] {
  const touched: string[] = [];
  for (const i of which) {
    const entry = doc.raw().floors[fi].hidden[i], run = parseRun(entry, `hidden run ${entry.id}`);
    const parts = pieces(poly(run), [at]);
    const shift = (pts: P2[]): P2[] => pts.map((p) => [Math.max(0, r3(p[0] - at)), p[1]]);
    if (parts.length === 1 && parts[0]!.at === 0) continue;
    touched.push(run.id);
    parts.forEach((part, k) => {
      const wall = part.at ? rest : run.in_wall!.wall, points = part.at ? shift(part.points) : part.points;
      if (!k) return writeInWall(doc, fi, i, run, wall, points);
      touched.push(addPart(doc, fi, i, (e) => {
        e.in_wall = { ...e.in_wall, wall };
        if (run.in_wall!.points) { e.in_wall.points = points; delete e.in_wall.along; }
        else e.in_wall.along = [points[0]![0], points[points.length - 1]![0]].sort((a, b) => a - b);
      }));
    });
  }
  return touched;
}

/** The runs in wall `wi` of floor `fi`, to hand to splitRuns once the wall has been split. */
export const runsIn = (raw: any, fi: number, wi: number): number[] => onWall(raw.floors[fi], wi);

export interface Ends { a: P2; b: P2; na: P2; nb: P2; slid: number }

/** Before wall `wi` gets new ends: runs keep their place in the plan when `from` slid `slid` metres along the wall, and
 *  what has no wall under it afterwards becomes a path where it was. */
export function fitRuns(doc: HouseDocument, fi: number, wi: number, e: Ends): void {
  const raw = doc.raw(), floor = raw.floors[fi], w = floor.walls[wi];
  const which = onWall(floor, wi);
  if (!which.length) return;
  const bulge = !Array.isArray(w) && Number(w.bulge) ? Number(w.bulge) : 0;
  const length = (a: P2, b: P2) => (bulge ? arcOf(a, b, bulge).length : Math.hypot(b[0] - a[0], b[1] - a[1]));
  const L = length(e.na, e.nb), L0 = length(e.a, e.b);
  const key = !Array.isArray(w) && w.outer ? 'outer_wall' : 'wall';
  const t = Number((!Array.isArray(w) && w.thickness) || floor[key] || raw.defaults?.[key] || DEFAULTS[key]);
  /** where `along` u of the old wall is in the plan, on the face side and depth say */
  const place = (u: number, run: HiddenRun): P2 => {
    const { side, depth } = run.in_wall!;
    const off = side && depth !== undefined ? (side === 'left' ? 1 : -1) * (t / 2 - depth) : 0;
    if (bulge) { const p = arcPoint(arcOf(e.a, e.b, bulge), u, off); return [r3(p[0]), r3(p[1])]; }
    const x = (e.b[0] - e.a[0]) / L0, y = (e.b[1] - e.a[1]) / L0;
    return [r3(e.a[0] + x * u - y * off), r3(e.a[1] + y * u + x * off)];
  };
  for (const i of which) {
    const entry = doc.raw().floors[fi].hidden[i], run = parseRun(entry, `hidden run ${entry.id}`);
    // what is within 2 mm of an end is at that end
    const snap = (u: number) => (Math.abs(u) <= NEAR ? 0 : Math.abs(u - L) <= NEAR ? r3(L) : r3(u));
    const now = poly(run).map((p): P2 => [snap(p[0] - e.slid), p[1]]);
    const parts = pieces(now, [-2e-6, Math.max(r3(L), L)]);
    const clip = (pts: P2[]): P2[] => pts.map((p) => [r3(Math.min(Math.max(p[0], 0), L)), p[1]]);
    const on = parts.filter((p) => p.at === 1), off = parts.filter((p) => p.at !== 1);
    if (!off.length) { writeInWall(doc, fi, i, run, run.in_wall!.wall, clip(now)); continue; }
    const asPath = (target: Record<string, any>, pts: P2[]) => {
      delete target.in_wall;
      // a part that goes up or down the wall is one point in the plan
      target.path = pts.map((p) => place(p[0] + e.slid, run)).filter((p, k, all) => !k || String(p) !== String(all[k - 1]));
      if (run.in_wall!.points) {
        const hs = pts.map((p) => p[1]);
        target.z = [Math.min(...hs), Math.max(...hs)];
        target.note = [target.note, `was bent in wall ${run.in_wall!.wall}: ${JSON.stringify(pts.map((p) => [r3(p[0] + e.slid), p[1]]))}`].filter(Boolean).join('; ');
      }
    };
    const added = (on.length ? off : off.slice(1)).map((part) => addPart(doc, fi, i, (x) => asPath(x, part.points)));
    if (on.length) {
      writeInWall(doc, fi, i, run, run.in_wall!.wall, clip(on[0]!.points));
      for (const part of on.slice(1)) added.push(addPart(doc, fi, i, (x) => {
        const pts = clip(part.points);
        if (run.in_wall!.points) { x.in_wall.points = pts; delete x.in_wall.along; }
        else x.in_wall.along = [pts[0]![0], pts[pts.length - 1]![0]].sort((a, b) => a - b);
      }));
    } else {
      const next = structuredClone(entry);
      asPath(next, off[0]!.points);
      const at = ['floors', fi, 'hidden', i];
      for (const k of ['path', 'z', 'note'] as const) if (next[k] !== undefined && JSON.stringify(next[k]) !== JSON.stringify(entry[k])) doc.set([...at, k], next[k]);
      doc.remove([...at, 'in_wall']);
    }
    taken.set(doc, [...(taken.get(doc) ?? []), run.id, ...added]);
  }
}

/** Before wall `wi` is deleted: its runs go with it, as its openings do, and later walls named by their place get named by id. */
export function dropRuns(doc: HouseDocument, fi: number, wi: number): string[] {
  const floor = doc.raw().floors[fi], which = onWall(floor, wi);
  const ids = which.map((i) => String(floor.hidden[i].id));
  list(floor.hidden).forEach((r, i) => {
    const m = /^(.*)\.walls\[(\d+)\]$/.exec(String(r?.in_wall?.wall ?? ''));
    // a place would name another wall afterwards: name the wall by an id instead
    if (m && m[1] === String(floor.id) && Number(m[2]) > wi && floor.walls[Number(m[2])]) {
      doc.set(['floors', fi, 'hidden', i, 'in_wall', 'wall'], ensureStableId(doc, 'wall', ['floors', fi, 'walls', Number(m[2])], true));
    }
  });
  if (which.length && which.length === floor.hidden.length) doc.remove(['floors', fi, 'hidden']);
  else for (const i of [...which].reverse()) doc.remove(['floors', fi, 'hidden', i]);
  return ids;
}
