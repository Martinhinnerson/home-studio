// Offset, extend and trim walls (#212, A5). wall.offset makes a parallel copy of a wall, or of the chain it
// is part of, or moves it there; wall.extend runs one end on to meet another wall (a T junction) or a
// point; wall.trim cuts a wall where another meets it and takes away one part. Openings keep their place
// in the plan: one across a cut, or on the part that goes, is a conflict. With `preview: true` an op is
// tried on a copy: it reports what it would do and its conflicts, and the house file stays as it is.
// wall.split (in edit-ops.ts) takes `preview` the same way through previewSplit.
import { HouseDocument } from '../document.ts';
import { arcMeets, arcPoint } from '../../geom/arc.ts';
import type { P2, WallArc } from '../spec.ts';
import { ensureStableId } from '../stable-ids.ts';
import { wallRef } from '../human.ts';
import {
  OpError, applyEnds, arcOfWall, cutFinish, deleteOpening, floorIssues, followWalls, guard, line, moveWall, moveWallEnd,
  openingSrc, splitWall, wallSegments, wallSrc, widthOf, type EndMove, type Pin, type WallT,
} from '../edit-ops.ts';
import { applyRoomChange, roomChangeFor, type RoomChange } from '../room-repair.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const rp = (p: P2): P2 => [r3(p[0]), r3(p[1])];
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: P2, s: number): P2 => [a[0] * s, a[1] * s];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const dist = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const unit = (a: P2): P2 => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const left = (u: P2): P2 => [-u[1], u[0]];
const fmt = (p: P2) => `[${r3(p[0])}, ${r3(p[1])}]`;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Ends this near are one joint. */
const JOINT = 0.005;
/** How far past its ends a wall still counts as met. */
const REACH = 0.01;

/** What a curved wall (#476) cannot do yet, said plainly. */
function straightOnly(raw: any, t: WallT, what: string): void {
  if (arcOfWall(raw.floors[t.fi].walls[t.wi])) throw new OpError(`A curved wall cannot be ${what}. Make it straight first, or move its ends.`, 'wall', `${wallSrc(raw, t)} is curved`);
}

export interface Conflict { opening: string; id?: string; kind: string; span: [number, number]; why: string }

const wallLine = (raw: any, t: WallT) => line(raw.floors[t.fi].walls[t.wi]);
const openingsOf = (raw: any, t: WallT): any[] => { const w = raw.floors[t.fi].walls[t.wi]; return Array.isArray(w) ? [] : w?.openings ?? []; };

/** Where the lines through a-b and c-d meet; null when they are parallel. */
function meet(a: P2, b: P2, c: P2, d: P2): P2 | null {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s);
  if (Math.abs(den) / ((dist(a, b) * dist(c, d)) || 1) < 1e-3) return null;
  return add(a, mul(r, cross(sub(c, a), s) / den));
}

/** Whether `p`, on the line c-d, lies within the wall c-d (give or take REACH). */
function within(p: P2, c: P2, d: P2): boolean {
  const L = dist(c, d), u = dot(sub(p, c), unit(sub(d, c)));
  return u > -REACH && u < L + REACH;
}

/** Openings across a cut `at` metres from the wall's from, and those on the part from `gone[0]` to `gone[1]`. */
function conflicts(raw: any, t: WallT, at: number, gone?: [number, number]): Conflict[] {
  return openingsOf(raw, t).flatMap((o, j) => {
    const lo = +o.offset, hi = lo + widthOf(raw, t.fi, o);
    const base = { opening: openingSrc(raw, { ...t, j }), ...(o.id ? { id: String(o.id) } : {}), kind: String(o.type ?? 'window'), span: [r3(lo), r3(hi)] as [number, number] };
    if (lo < at - 1e-6 && hi > at + 1e-6) return [{ ...base, why: `across the cut at ${r3(at)} m` }];
    if (gone && lo >= gone[0] - 1e-6 && hi <= gone[1] + 1e-6) return [{ ...base, why: 'on the part that is taken away' }];
    return [];
  });
}
const conflictText = (list: Conflict[]) => list.map((c) => `the ${c.kind} ${c.opening} is ${c.why}`).join('; ');

/** Walls (other than `t`) with an end at `p`. */
function endsAt(raw: any, fi: number, p: P2, skip: number): number[] {
  return (raw.floors[fi].walls ?? []).flatMap((w: any, k: number) => (k !== skip && line(w).some((q) => dist(q, p) < JOINT) ? [k] : []));
}

// ---- trim ---------------------------------------------------------------------------------------

export interface TrimOptions { dropOpenings?: boolean; dropRefs?: boolean }

const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
/** Where wall `t` is cut by `at`: the point and its distance from t's from. */
function cutBy(raw: any, t: WallT, at: WallT): { p: P2; u: number; L: number } {
  if (at.fi !== t.fi) throw new OpError(`${cap(wallRef(raw, at.fi, at.wi))} is on another floor.`, 'at', `${wallSrc(raw, at)} is on another floor`);
  if (at.wi === t.wi) throw new OpError('A wall cannot be trimmed by itself.', 'at', 'a wall cannot cut itself');
  const [a, b] = wallLine(raw, t), [c, d] = wallLine(raw, at);
  straightOnly(raw, t, 'trimmed');
  const arc = arcOfWall(raw.floors[at.fi].walls[at.wi]), dir = unit(sub(b, a)), whole = dist(a, b);
  const hits = arc ? arcMeets(arc, a, b).filter((q) => dot(sub(q, a), dir) > 0.05 && dot(sub(q, a), dir) < whole - 0.05) : [];
  const p = arc ? hits[0] ?? null : meet(a, b, c, d);
  if (!p && arc) throw new OpError(`${cap(wallRef(raw, at.fi, at.wi))} does not reach ${wallRef(raw, t.fi, t.wi)}.`, 'at', `${wallSrc(raw, at)} does not reach ${wallSrc(raw, t)}`);
  if (!p) throw new OpError(`${cap(wallRef(raw, at.fi, at.wi))} runs parallel to ${wallRef(raw, t.fi, t.wi)}, so they never meet.`, 'at', `${wallSrc(raw, at)} runs parallel to ${wallSrc(raw, t)}: they never meet`);
  const L = dist(a, b), u = r3(dot(sub(p, a), unit(sub(b, a))));
  if (!arc && !within(p, c, d)) throw new OpError(`${cap(wallRef(raw, at.fi, at.wi))} does not reach ${wallRef(raw, t.fi, t.wi)}.`, 'at', `${wallSrc(raw, at)} does not reach ${wallSrc(raw, t)}: their lines meet at ${fmt(p)}`);
  if (!(u > 0.05 && u < L - 0.05)) throw new OpError(`${cap(wallRef(raw, at.fi, at.wi))} meets ${wallRef(raw, t.fi, t.wi)} at its end, not along it: there is nothing to trim.`, 'at', `${wallSrc(raw, at)} meets ${wallSrc(raw, t)} at ${fmt(p)}, not inside it: nothing to trim (wall.extend runs a wall on)`);
  return { p: rp(p), u, L };
}

export function trimConflicts(doc: HouseDocument, t: WallT, at: WallT, keep: 'from' | 'to'): Conflict[] {
  const raw = doc.raw(), { u, L } = cutBy(raw, t, at);
  return conflicts(raw, t, u, keep === 'from' ? [u, L] : [0, u]);
}

/** Cuts wall `t` where wall `at` meets it and keeps the part on its `keep` side. The wall keeps its id,
 *  its openings their place in the plan and its finish bands theirs. An opening across the cut is
 *  refused; one on the part taken away too, unless `dropOpenings`. Walls joined to the part that goes
 *  stay where they are (reported as `detached`). */
export function trimWall(doc: HouseDocument, t: WallT, at: WallT, keep: 'from' | 'to', o: TrimOptions = {}) {
  let raw = doc.raw();
  const { p, u, L } = cutBy(raw, t, at);
  const [a, b] = wallLine(raw, t);
  const list = conflicts(raw, t, u, keep === 'from' ? [u, L] : [0, u]);
  const across = list.filter((c) => c.why.startsWith('across'));
  if (across.length) throw new OpError(`${conflictText(across)}: move it or cut elsewhere`, 'at');
  if (list.length && !o.dropOpenings) throw new OpError(`${conflictText(list)}: pass drop_openings: true to take it away too`, 'drop_openings');
  const id = wallSrc(raw, t);
  const before = floorIssues(doc.house(), raw, t.fi);
  const pins: Pin[] = [];
  const doomed = new Set(list.map((c) => c.opening));
  for (let j = openingsOf(raw, t).length - 1; j >= 0; j--) {
    if (!doomed.has(openingSrc(raw, { ...t, j }))) continue;
    pins.push(...deleteOpening(doc, { ...t, j }, o.dropRefs).pins);
  }
  const gone = keep === 'from' ? b : a;
  const detached = endsAt(raw, t.fi, gone, t.wi).map((k) => wallSrc(raw, { fi: t.fi, wi: k }));
  raw = doc.raw();
  const w = raw.floors[t.fi].walls[t.wi];
  if (isObj(w) && isObj(w.finish) && Object.values(w.finish).some(Array.isArray)) {
    const fin = cutFinish(w.finish, u, keep === 'from' ? 0 : 1);
    if (Object.keys(fin).length) doc.set(['floors', t.fi, 'walls', t.wi, 'finish'], fin);
    else doc.remove(['floors', t.fi, 'walls', t.wi, 'finish']);
  }
  // a from sliding along the wall's own line takes the openings' offsets with it
  applyEnds(doc, t.fi, new Map<number, EndMove>([[t.wi, keep === 'from' ? { to: p } : { from: p }]]));
  guard(doc, before, t.fi);
  doc.house();
  return {
    change: { id, at: p, keep, length: r3(keep === 'from' ? u : L - u), ...(list.length ? { removed: list.map((c) => c.id ?? c.opening) } : {}), ...(detached.length ? { detached } : {}) },
    pins,
  };
}

// ---- extend -------------------------------------------------------------------------------------

/** Where wall `t`'s `end` goes to meet `to` (a wall: where the lines meet; a point: its place on t's line). */
function reachTo(raw: any, t: WallT, end: 'from' | 'to', to: { wall: WallT } | { point: P2 }): P2 {
  const [a, b] = wallLine(raw, t);
  const fixed = end === 'from' ? b : a, moving = end === 'from' ? a : b;
  const dir = unit(sub(moving, fixed));
  straightOnly(raw, t, 'extended');
  let p: P2;
  if ('wall' in to) {
    if (to.wall.fi !== t.fi) throw new OpError(`${wallSrc(raw, to.wall)} is on another floor`, 'to');
    if (to.wall.wi === t.wi) throw new OpError('a wall cannot meet itself', 'to');
    const [c, d] = wallLine(raw, to.wall);
    const arc = arcOfWall(raw.floors[to.wall.fi].walls[to.wall.wi]);
    const reach = (q: P2) => dot(sub(q, fixed), dir), ahead = arc ? arcMeets(arc, fixed, moving).filter((q) => reach(q) > dist(a, b) + 0.001) : [];
    if (arc && !ahead.length) throw new OpError(`${wallSrc(raw, t)} does not meet ${wallSrc(raw, to.wall)} past its ${end} end`, 'to');
    const hit = arc ? ahead[0]! : meet(a, b, c, d);
    if (!hit) throw new OpError(`${wallSrc(raw, to.wall)} runs parallel to ${wallSrc(raw, t)}: they never meet`, 'to');
    if (!arc && !within(hit, c, d)) throw new OpError(`${wallSrc(raw, t)} would meet the line of ${wallSrc(raw, to.wall)} at ${fmt(hit)}, past its ends: extend that wall first`, 'to');
    p = hit;
  } else {
    if (Math.abs(cross(sub(to.point, fixed), dir)) > 0.5) throw new OpError(`point ${fmt(to.point)} is not on or next to the line of ${wallSrc(raw, t)}`, 'to');
    p = add(fixed, mul(dir, dot(sub(to.point, fixed), dir)));
  }
  const s = dot(sub(p, fixed), dir), L = dist(a, b);
  if (s < L + 0.001) throw new OpError(`${wallSrc(raw, t)}'s ${end} end already reaches ${fmt(p)}${s < L - 0.001 ? ': use wall.trim to shorten it' : ''}`, 'to');
  return rp(p);
}

/** Runs wall `t`'s `end` on along its own line to meet a wall (a T junction) or a point. Walls joined at
 *  that end go along unless `detach`; openings keep their place in the plan. */
export function extendWall(doc: HouseDocument, t: WallT, end: 'from' | 'to', to: { wall: WallT } | { point: P2 }, detach = false) {
  const raw = doc.raw();
  const p = reachTo(raw, t, end, to);
  const [a, b] = wallLine(raw, t);
  const r = moveWallEnd(doc, t, end, p, detach);
  return { id: wallSrc(raw, t), end, at: p, by: r3(dist(end === 'from' ? a : b, p)), ...('wall' in to ? { meets: wallSrc(raw, to.wall) } : {}), ...r };
}

// ---- offset -------------------------------------------------------------------------------------

export interface Chain { walls: { wi: number; rev: boolean }[]; pts: P2[]; closed: boolean }

/** The walls joined end to end with `wi`, one to one: the chain stops where more than two walls meet. */
export function chainOf(raw: any, fi: number, wi: number): Chain {
  const lines: [P2, P2][] = (raw.floors[fi].walls ?? []).map(line);
  const at = (p: P2, skip: number) => lines.flatMap((l, k) => (k !== skip && l.some((q) => dist(q, p) < JOINT) ? [k] : []));
  const walls = [{ wi, rev: false }], pts: P2[] = [...lines[wi]];
  const used = new Set([wi]);
  let closed = false;
  for (const forward of [true, false]) {
    if (closed) break;
    for (;;) {
      const tip = forward ? pts.at(-1)! : pts[0], last = forward ? walls.at(-1)!.wi : walls[0].wi;
      const next = at(tip, last);
      if (next.length !== 1) break;
      const k = next[0];
      if (used.has(k)) { if (k === (forward ? walls[0].wi : walls.at(-1)!.wi) && walls.length > 2) closed = true; break; }
      const [a, b] = lines[k];
      const startsHere = dist(a, tip) < JOINT;
      used.add(k);
      if (forward) { walls.push({ wi: k, rev: !startsHere }); pts.push(startsHere ? b : a); }
      else { walls.unshift({ wi: k, rev: startsHere }); pts.unshift(startsHere ? b : a); }
    }
  }
  if (closed) pts.pop();
  return { walls, pts, closed };
}

/** The chain's points moved `d` to the left of its run (mitred corners). */
function offsetPoints(c: Chain, d: number): P2[] {
  const n = c.pts.length, segs = c.closed ? n : n - 1;
  const dirs = Array.from({ length: segs }, (_, i) => unit(sub(c.pts[(i + 1) % n], c.pts[i])));
  return c.pts.map((p, i) => {
    const prev = i > 0 ? i - 1 : c.closed ? segs - 1 : -1, next = i < segs ? i : -1;
    if (prev < 0) return add(p, mul(left(dirs[next]), d));
    if (next < 0) return add(p, mul(left(dirs[prev]), d));
    const u = dirs[prev], v = dirs[next];
    const hit = meet(add(p, mul(left(u), d)), add(add(p, mul(left(u), d)), u), add(p, mul(left(v), d)), add(add(p, mul(left(v), d)), v));
    return hit && dot(u, v) > -0.9 ? hit : add(p, mul(left(v), d));
  });
}

export type Side = 'left' | 'right' | 'n' | 's' | 'e' | 'w';
const COMPASS: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

/** The signed distance to the left of the wall's from→to for `distance` towards `side`. */
function signed(raw: any, t: WallT, distance: number, side?: Side): number {
  if (side === undefined) return distance;
  const d = Math.abs(distance);
  if (side === 'left') return d;
  if (side === 'right') return -d;
  const toward = COMPASS[side];
  if (!toward) throw new OpError('side is left, right (of the wall from its from to its to), n, s, e or w', 'side');
  const [a, b] = wallLine(raw, t), k = dot(left(unit(sub(b, a))), toward);
  if (Math.abs(k) < 0.2) throw new OpError(`${wallSrc(raw, t)} runs ${side === 'n' || side === 's' ? 'north-south' : 'east-west'}: offset it left or right, or ${side === 'n' || side === 's' ? 'e or w' : 'n or s'}`, 'side');
  return k > 0 ? d : -d;
}

export interface OffsetOptions { side?: Side; copy?: boolean; chain?: boolean }

/** A parallel copy of wall `t` (and with `chain`, of every wall joined end to end with it, the corners
 *  kept) `distance` metres away, or with `copy: false` the walls moved there: walls joined to them
 *  stretch, stems on them follow, openings keep their place along the wall and rooms along them follow.
 *  A copy takes the wall's thickness, material and plain finishes, not its openings or id. */
export function offsetWall(doc: HouseDocument, t: WallT, distance: number, o: OffsetOptions = {}) {
  const raw = doc.raw();
  const d = signed(raw, t, distance, o.side);
  if (Math.abs(d) < 0.01) throw new OpError('distance must be at least 1 cm', 'distance');
  const id = wallSrc(raw, t);
  const own = arcOfWall(raw.floors[t.fi].walls[t.wi]);
  if (own || (o.chain && chainOf(raw, t.fi, t.wi).walls.some((x) => arcOfWall(raw.floors[t.fi].walls[x.wi])))) return offsetArc(doc, t, own, d, o);
  const c: Chain = o.chain ? chainOf(raw, t.fi, t.wi) : { walls: [{ wi: t.wi, rev: false }], pts: wallLine(raw, t), closed: false };
  const run = c.walls.find((x) => x.wi === t.wi)!.rev ? -d : d;   // left of the chain's run
  const q = offsetPoints(c, run).map(rp);
  const n = c.pts.length;
  const lineOf = (i: number): [P2, P2] => { const [p0, p1] = [q[i], q[(i + 1) % n]]; return c.walls[i].rev ? [p1, p0] : [p0, p1]; };
  const chain = c.walls.map((x) => wallSrc(raw, { fi: t.fi, wi: x.wi }));
  for (let i = 0; i < c.walls.length; i++) {
    const [p0, p1] = lineOf(i);
    if (dist(p0, p1) < 0.05) throw new OpError(`${chain[i]} would be shorter than 5 cm at that distance`, 'distance');
  }
  const side = { distance: r3(Math.abs(d)), side: d > 0 ? 'left' : 'right' };
  if (o.copy === false) {
    if (c.walls.length === 1) {
      const [a, b] = wallLine(raw, t), by = mul(left(unit(sub(b, a))), d);
      return { id, ...side, ...moveWall(doc, t, rp(by)) };
    }
    return { id, ...side, chain, ...moveChain(doc, t.fi, c, q) };
  }
  // a copy: appended after the floor's walls, in the chain's order
  const before = floorIssues(doc.house(), raw, t.fi);
  const existing: [P2, P2][] = (raw.floors[t.fi].walls ?? []).map(line);
  const n0 = existing.length;
  c.walls.forEach((x, i) => {
    const [from, to] = lineOf(i);
    const dup = existing.findIndex((e) => (dist(e[0], from) < 0.001 && dist(e[1], to) < 0.001) || (dist(e[0], to) < 0.001 && dist(e[1], from) < 0.001));
    if (dup >= 0) throw new OpError(`the copy of ${chain[i]} would lie on ${wallSrc(raw, { fi: t.fi, wi: dup })}`, 'distance');
    const w = raw.floors[t.fi].walls[x.wi];
    const entry: Record<string, unknown> = { from, to };
    if (Array.isArray(w)) { if (w.length > 4) entry.thickness = w[4]; }
    else {
      const { id: _i, from: _f, to: _t, openings: _o, confirmed: _c, guessed: _g, finish, ...keys } = w;
      Object.assign(entry, keys);
      // bands are measured along the wall: a copy of another length keeps only plain finishes
      if (isObj(finish)) { const plain = Object.fromEntries(Object.entries(finish).filter(([, v]) => !Array.isArray(v))); if (Object.keys(plain).length) entry.finish = plain; }
    }
    doc.insert(['floors', t.fi, 'walls'], n0 + i, entry);
    ensureStableId(doc, 'wall', ['floors', t.fi, 'walls', n0 + i]);
  });
  guard(doc, before, t.fi);
  doc.house();
  return { id, ...side, chain, new: c.walls.map((_, i) => wallSrc(raw, { fi: t.fi, wi: n0 + i })), wis: c.walls.map((_, i) => n0 + i) };
}

/** A copy of a curved wall at the same distance all along: on a circle round the same centre. */
function offsetArc(doc: HouseDocument, t: WallT, arc: WallArc | null, d: number, o: OffsetOptions) {
  if (!arc || (o.chain && chainOf(doc.raw(), t.fi, t.wi).walls.length > 1)) throw new OpError('A run with a curved wall in it cannot be offset as one. Offset its walls one by one.', 'chain');
  if (o.copy === false) throw new OpError('A curved wall cannot be moved by an offset. Copy it, or drag it.', 'copy');
  const raw = doc.raw(), radius = arc.radius + (arc.sweep < 0 ? d : -d);
  if (radius < 0.1) throw new OpError('The curve is too tight for that distance.', 'distance');
  const { id: _i, from: _f, to: _t, bulge: _b, openings: _o, confirmed: _c, guessed: _g, finish, ...keys } = raw.floors[t.fi].walls[t.wi];
  const plain = isObj(finish) ? Object.entries(finish).filter(([, v]) => !Array.isArray(v)) : [];
  const n = raw.floors[t.fi].walls.length, before = floorIssues(doc.house(), raw, t.fi);
  doc.insert(['floors', t.fi, 'walls'], n, { from: rp(arcPoint(arc, 0, d)), to: rp(arcPoint(arc, arc.length, d)), bulge: r3(arc.bulge * radius / arc.radius), ...keys, ...(plain.length ? { finish: Object.fromEntries(plain) } : {}) });
  ensureStableId(doc, 'wall', ['floors', t.fi, 'walls', n]);
  guard(doc, before, t.fi);
  doc.house();
  const id = wallSrc(raw, t);
  return { id, distance: r3(Math.abs(d)), side: d > 0 ? 'left' : 'right', chain: [id], new: [wallSrc(raw, { fi: t.fi, wi: n })], wis: [n] };
}

/** Moves a chain's walls to the points `q`: other walls' ends at its points go to the new ones, stems on
 *  a wall move across with it, openings keep their place along their wall, rooms follow. */
function moveChain(doc: HouseDocument, fi: number, c: Chain, q: P2[]) {
  const raw = doc.raw();
  const walls: any[] = raw.floors[fi].walls;
  const segments = wallSegments(doc, fi);
  const before = floorIssues(doc.house(), raw, fi);
  const n = c.pts.length, own = new Set(c.walls.map((x) => x.wi));
  const moves = new Map<number, EndMove>();
  c.walls.forEach((x, i) => {
    const [p0, p1] = [q[i], q[(i + 1) % n]];
    const [from, to] = x.rev ? [p1, p0] : [p0, p1];
    const [a, b] = line(walls[x.wi]);
    const s = dot(sub(from, a), unit(sub(b, a)));         // how far the from slid along the wall
    openingsOf(raw, { fi, wi: x.wi }).forEach((o, j) => { if (Math.abs(s) > 1e-9) doc.set(['floors', fi, 'walls', x.wi, 'openings', j, 'offset'], r3(+o.offset - s)); });
    moves.set(x.wi, { from, to, keep: true, slid: s });
  });
  walls.forEach((w, k) => {
    if (own.has(k)) return;
    const ends = line(w);
    ends.forEach((e, which) => {
      const key = which ? 'to' : 'from';
      const v = c.pts.findIndex((p) => dist(p, e) < JOINT);
      if (v >= 0) { moves.set(k, { ...moves.get(k), [key]: q[v] }); return; }
      c.walls.forEach((x, i) => {                            // a stem on a wall of the chain moves across with it
        const [p0, p1] = [c.pts[i], c.pts[(i + 1) % n]];
        const u = unit(sub(p1, p0)), along = dot(sub(e, p0), u);
        if (Math.abs(cross(sub(e, p0), u)) < JOINT && along > JOINT && along < dist(p0, p1) - JOINT) {
          const across = left(u);
          moves.set(k, { ...moves.get(k), [key]: add(e, mul(across, dot(sub(q[i], p0), across))) });
        }
      });
    });
    const m = moves.get(k);
    if (m?.from && m.to && dist(sub(m.from, ends[0]), sub(m.to, ends[1])) < 1e-6) m.keep = true;   // carried whole: openings go along
  });
  applyEnds(doc, fi, moves);
  guard(doc, before, fi);
  return { moved: [...moves.keys()].map((k) => wallSrc(raw, { fi, wi: k })), ...followWalls(doc, fi, segments) };
}

// ---- split preview ------------------------------------------------------------------------------

/** The openings across a cut `at` metres from wall `t`'s from (wall.split's conflicts). */
export function splitConflicts(doc: HouseDocument, t: WallT, at: number): Conflict[] {
  return conflicts(doc.raw(), t, at);
}

// ---- commands -----------------------------------------------------------------------------------

type Helpers = {
  wall(v: unknown, field?: string): WallT;
  len(v: unknown, field: string, signed?: boolean): number;
  pt(v: unknown, field: string): P2;
  bool(v: unknown, field: string): boolean | undefined;
  fail(message: string, field?: string): never;
};

export const WALL_EDIT_OPS = ['wall.offset', 'wall.extend', 'wall.trim'];
export const WALL_EDIT_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'wall.offset', fields: ['wall', 'distance', 'side', 'copy', 'chain', 'preview'], summary: 'a parallel copy of a wall `distance` away (side left|right of from→to, or n|s|e|w; or a signed distance, + is left); chain: the walls joined end to end with it too, corners kept; copy: false moves them instead (joined walls stretch, rooms follow). Alias @a names the first copy', example: '{"op":"wall.offset","wall":"ground.walls[0]","distance":"1.2 m","side":"n","chain":true}' },
  { op: 'wall.extend', fields: ['wall', 'end', 'to', 'detach', 'rooms', 'preview'], summary: 'run a wall\'s end (from|to) on along its line to meet another wall `to` (a T junction) or a point [x, y]; walls joined at that end go along (detach: they stay). A room the wall now crosses from side to side is split (rooms: false leaves rooms alone)', example: '{"op":"wall.extend","wall":"ground.walls[4]","end":"to","to":"ground.walls[1]"}' },
  { op: 'wall.trim', fields: ['wall', 'at', 'keep', 'drop_openings', 'drop_refs', 'rooms', 'preview'], summary: 'cut a wall where wall `at` meets it and keep its from or to part; an opening across the cut is refused, one on the part taken away needs drop_openings. Rooms only the part taken away kept apart are merged (rooms: false leaves rooms alone). preview (on wall.offset|extend|trim|split): report the conflicts and result, change nothing', example: '{"op":"wall.trim","wall":"ground.walls[4]","at":"ground.walls[5]","keep":"from"}' },
];

// ---- rooms follow (#397) ------------------------------------------------------------------------

/** What extending wall `t` does to the rooms: the wall as it will run, from its fixed end to where it
 *  meets, drawn as a new wall (room-repair splits a room it now crosses from side to side). */
function extendRooms(doc: HouseDocument, t: WallT, end: 'from' | 'to', to: { wall: WallT } | { point: P2 }): RoomChange | null {
  const raw = doc.raw();
  try {
    const p = reachTo(raw, t, end, to), [a, b] = wallLine(raw, t);
    return roomChangeFor(doc, { op: 'wall.add', floor: String(raw.floors[t.fi].id), from: end === 'from' ? b : a, to: p });
  } catch (e) { if (e instanceof OpError) return null; throw e; }   // extendWall reports it
}

/** What trimming wall `t` does to the rooms: the part that goes, deleted on a copy (room-repair merges
 *  the rooms it alone kept apart). */
function trimRooms(doc: HouseDocument, t: WallT, at: WallT, keep: 'from' | 'to'): RoomChange | null {
  try {
    const trial = HouseDocument.parse(doc.toString());
    const { u } = cutBy(trial.raw(), t, at);
    const r = splitWall(trial, t, u);
    const piece = keep === 'from' ? r.wi : t.wi;      // the second part is the new wall
    return roomChangeFor(trial, { op: 'wall.delete', wall: wallSrc(trial.raw(), { fi: t.fi, wi: piece }) });
  } catch (e) { if (e instanceof OpError) return null; throw e; }    // trimWall reports it
}

/** Applies a room plan after the wall change; the result for the change report, when rooms changed. */
function followRooms(doc: HouseDocument, plan: RoomChange | null): Record<string, unknown> {
  if (!plan || (!plan.split.length && !plan.merge.length)) return {};
  const r = applyRoomChange(doc, plan);
  return { rooms: { ...(r.split.length ? { split: r.split } : {}), ...(r.merged.length ? { merged: r.merged } : {}), ...(plan.ambiguous ? { ambiguous: true } : {}) } };
}

/** Runs one of WALL_EDIT_OPS for the command layer. `wis` are the walls an alias names. */
export function wallEditCommand(doc: HouseDocument, c: Record<string, unknown>, h: Helpers): { change: Record<string, unknown>; pins: Pin[]; wis: number[]; fi: number } {
  const t = h.wall(c.wall);
  const end = (v: unknown, field: string) => { if (v !== 'from' && v !== 'to') h.fail(`${field} is "from" or "to"`, field); return v as 'from' | 'to'; };
  const apply = (d: HouseDocument): { change: Record<string, unknown>; pins: Pin[]; wis: number[] } => {
    if (c.op === 'wall.offset') {
      if (c.side !== undefined && typeof c.side !== 'string') h.fail('side is left, right, n, s, e or w', 'side');
      const r = offsetWall(d, t, h.len(c.distance, 'distance', true), { side: c.side as Side | undefined, copy: h.bool(c.copy, 'copy'), chain: h.bool(c.chain, 'chain') });
      const { wis, ...change } = r as typeof r & { wis?: number[] };
      return { change, pins: [], wis: wis ?? [t.wi] };
    }
    const rooms = c.rooms === undefined || h.bool(c.rooms, 'rooms');   // rooms follow unless rooms: false
    if (c.op === 'wall.extend') {
      const to = typeof c.to === 'string' ? { wall: h.wall(c.to, 'to') } : { point: h.pt(c.to, 'to') };
      const e = end(c.end, 'end'), plan = rooms ? extendRooms(d, t, e, to) : null;
      const change = extendWall(d, t, e, to, h.bool(c.detach, 'detach'));
      return { change: { ...change, ...followRooms(d, plan) }, pins: [], wis: [t.wi] };
    }
    const at = h.wall(c.at, 'at'), keep = end(c.keep, 'keep'), plan = rooms ? trimRooms(d, t, at, keep) : null;
    const r = trimWall(d, t, at, keep, { dropOpenings: h.bool(c.drop_openings, 'drop_openings'), dropRefs: h.bool(c.drop_refs, 'drop_refs') });
    return { ...r, change: { ...r.change, ...followRooms(d, plan) }, wis: [t.wi] };
  };
  if (!h.bool(c.preview, 'preview')) return { ...apply(doc), fi: t.fi };
  // a dry run on a copy: the house file stays as it is
  const list = c.op === 'wall.trim' ? (() => { try { return trimConflicts(doc, t, h.wall(c.at, 'at'), end(c.keep, 'keep')); } catch { return []; } })() : [];
  try {
    const r = apply(HouseDocument.parse(doc.toString()));
    return { change: { preview: true, ok: true, conflicts: list, would: r.change }, pins: [], wis: [], fi: t.fi };
  } catch (e) {
    if (!(e instanceof OpError)) throw e;
    return { change: { preview: true, ok: false, conflicts: list, error: e.message }, pins: [], wis: [], fi: t.fi };
  }
}
