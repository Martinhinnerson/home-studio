// Rooms follow walls (#214). A room's outline is normally drawn on wall centre lines (or on a face),
// so when walls move, each piece of the outline takes its wall's new line. Pure geometry: the callers
// in edit-ops.ts read and write the house file.
import type { P2, Rect } from '../spec.ts';
import { roomOutline, tidyOutline } from '../../geom/room-geometry.ts';
import { OpError } from '../edit-ops.ts';

export interface WallMove { old: [P2, P2]; next: [P2, P2]; thickness: number }
export interface RoomIn { key?: unknown; name?: unknown; rects?: Rect[] | number[][]; points?: P2[] }
export type RoomShape = { rects: number[][] } | { points: P2[] };
export interface Followed { changed: { index: number; shape: RoomShape }[]; left: number[] }

const TOL = 0.02;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const unit = (a: P2): P2 => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const left = (u: P2): P2 => [-u[1], u[0]];
const along = (p: P2, u: P2, s: number): P2 => [p[0] + u[0] * s, p[1] + u[1] * s];

export function signedArea(ring: P2[]): number {
  return ring.reduce((a, p, i) => a + cross(p, ring[(i + 1) % ring.length]), 0) / 2;
}

/** Drops repeated and straight-through points; a backtracking spike stays, so it can be refused. */
function tidy(ring: P2[]): P2[] {
  const out = ring.map((p): P2 => [r3(p[0]), r3(p[1])]);
  for (let i = 0; out.length > 2 && i < out.length;) {
    const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
    const ab = sub(b, a), bc = sub(c, b), ac = sub(c, a);
    if (len(bc) < 0.0015 || (dot(ab, bc) > 0 && Math.abs(cross(ab, ac)) / (len(ac) || 1) < 0.0015)) {
      out.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return out;
}

const rectRing = ([x0, y0, x1, y1]: number[]): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** The outline of several rects together; null when it is not one simple ring (a hole, apart, or
 *  touching at a corner). */
function unionRing(rects: number[][]): P2[] | null {
  const axis = (k: number) => [...new Set(rects.flatMap((r) => [r[k], r[k + 2]]))].sort((a, b) => a - b);
  const xs = axis(0), ys = axis(1);
  const full = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2;
    return rects.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
  };
  const next = new Map<string, P2>();
  let count = 0, clash = false;
  const edge = (a: P2, b: P2) => { if (next.has(String(a))) clash = true; next.set(String(a), b); count++; };
  for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
    if (!full(i, j)) continue;
    const [a, b, c, d] = rectRing([xs[i], ys[j], xs[i + 1], ys[j + 1]]);
    if (!full(i, j - 1)) edge(a, b);
    if (!full(i + 1, j)) edge(b, c);
    if (!full(i, j + 1)) edge(c, d);
    if (!full(i - 1, j)) edge(d, a);
  }
  if (clash || !count) return null;
  const start = next.keys().next().value!;
  const ring: P2[] = [];
  let at = start;
  do { const p = next.get(at)!; ring.push(p); at = String(p); } while (at !== start && ring.length <= count);
  return ring.length === count ? tidy([ring.at(-1)!, ...ring.slice(0, -1)]) : null;
}

/** A room's outline as corners: its points as written, a rect's (x0,y0),(x1,y0),(x1,y1),(x0,y1),
 *  or the union of several rects. Null when the rects do not make one ring. */
export function roomRing(room: RoomIn): P2[] | null {
  if (Array.isArray(room.points) && room.points.length) {
    const pts = room.points.map((p): P2 => [+p[0], +p[1]]);
    // repeated corners and zero-width spikes are no sides (#741); what is left of a flat outline stays as written
    const tidied = tidyOutline(pts);
    return tidied.length >= 3 ? tidied : pts;
  }
  const rects = (room.rects ?? []).map((r) => r.map(Number));
  return rects.length === 1 ? rectRing(rects[0]) : unionRing(rects);
}

/** How a wall backs the line through `m` running `u`: its signed offset from the wall's line, or null. */
function backing(w: WallMove, u: P2): { dir: P2; offset(m: P2): number; span: [number, number] } | null {
  const dir = unit(sub(w.old[1], w.old[0]));
  if (Math.abs(cross(u, dir)) > 0.01) return null;
  return { dir, offset: (m) => dot(sub(m, w.old[0]), left(dir)), span: [0, len(sub(w.old[1], w.old[0]))] };
}

/** Whether the wall lies along the edge a-b (centre line or face) over more than `min` metres. */
export function backsEdge(w: { old: [P2, P2]; thickness: number }, a: P2, b: P2, min = 0.05): boolean {
  const u = unit(sub(b, a));
  const hit = backing({ ...w, next: w.old }, u);
  if (!hit || Math.abs(hit.offset(along(a, u, len(sub(b, a)) / 2))) > w.thickness / 2 + TOL) return false;
  const s = w.old.map((p) => dot(sub(p, a), u));
  return Math.min(Math.max(...s), len(sub(b, a))) - Math.max(Math.min(...s), 0) > min;
}

interface Piece { edge: number; from: P2; to: P2; p: P2; u: P2; moved: boolean; backed: boolean }

/** An open stretch of a room's outline (no wall behind it) that went along with a moved wall (#514): the
 *  room next to it, sharing that edge, must take the same new line or the two overlap or leave a gap. */
interface Shared { a: P2; b: P2; p: P2; u: P2 }

const lineMoved = (w: WallMove) => {
  const n = left(unit(sub(w.old[1], w.old[0])));
  return w.next.some((p) => Math.abs(dot(sub(p, w.old[0]), n)) > 1e-6);
};

/** The ring cut where walls along its edges start and end, each piece with the line it now has. */
function pieces(ring: P2[], walls: WallMove[], shared: Shared[] = []): Piece[] {
  const out: Piece[] = [];
  ring.forEach((a, edge) => {
    const b = ring[(edge + 1) % ring.length];
    const L = len(sub(b, a));
    if (L < 1e-9) return;
    const u = unit(sub(b, a));
    const near = walls.map((w) => ({ w, hit: backing(w, u) }))
      .filter((c) => c.hit && Math.abs(c.hit.offset(a)) <= c.w.thickness / 2 + TOL);
    const cuts = [0];
    const mates = shared.filter((h) => Math.abs(cross(sub(h.b, h.a), u)) < 0.01 * len(sub(h.b, h.a)) && Math.abs(cross(sub(h.a, a), u)) <= TOL);
    for (const s of [...near.flatMap((c) => c.w.old.map((p) => dot(sub(p, a), u))), ...mates.flatMap((h) => [h.a, h.b].map((p) => dot(sub(p, a), u)))].sort((x, y) => x - y)) {
      if (s > TOL && s < L - TOL && s - cuts.at(-1)! > TOL) cuts.push(s);
    }
    cuts.push(L);
    const first = out.length;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const m = along(a, u, (cuts[k] + cuts[k + 1]) / 2);
      // the centre line before a face, then a wall that moves, then the nearest
      const best = near.map((c) => ({ ...c, d: c.hit!.offset(m), s: dot(sub(m, c.w.old[0]), c.hit!.dir), moves: lineMoved(c.w) }))
        .filter((c) => c.s >= c.hit!.span[0] - TOL && c.s <= c.hit!.span[1] + TOL && Math.abs(c.d) <= c.w.thickness / 2 + TOL)
        .sort((x, y) => Number(Math.abs(x.d) > TOL) - Number(Math.abs(y.d) > TOL) || Number(y.moves) - Number(x.moves) || Math.abs(x.d) - Math.abs(y.d))[0];
      const piece: Piece = { edge, from: k ? along(a, u, cuts[k]) : a, to: along(a, u, cuts[k + 1]), p: a, u, moved: false, backed: !!best };
      if (best?.moves) {
        const dir = unit(sub(best.w.next[1], best.w.next[0]));
        piece.p = along(best.w.next[0], left(dir), best.d);
        piece.u = dot(best.hit!.dir, u) < 0 ? [-dir[0], -dir[1]] : dir;
        piece.moved = true;
      } else if (!best) {
        const mate = mates.find((h) => dot(sub(m, h.a), unit(sub(h.b, h.a))) >= -TOL && dot(sub(m, h.b), unit(sub(h.b, h.a))) <= TOL);
        if (mate) { piece.p = mate.p; piece.u = dot(mate.u, u) < 0 ? [-mate.u[0], -mate.u[1]] : mate.u; piece.moved = true; }
      }
      out.push(piece);
    }
    // an open part of a wall line goes along with the moved piece next to it
    const own = out.slice(first);
    for (const order of [own, [...own].reverse()]) {
      for (let k = 1; k < order.length; k++) {
        const q = order[k], prev = order[k - 1];
        if (!q.backed && !q.moved && prev.moved) { q.p = prev.p; q.u = prev.u; q.moved = true; }
      }
    }
  });
  return out;
}

const project = (q: P2, p: Piece) => along(p.p, p.u, dot(sub(q, p.p), p.u));

/** The new corner(s) between two consecutive pieces: where their lines meet, or a jog. */
function corner(a: Piece, b: Piece): P2[] {
  if (!a.moved && !b.moved) return [b.from];
  const s = cross(a.u, b.u);
  if (Math.abs(s) >= 0.05) return [along(a.p, a.u, cross(sub(b.p, a.p), b.u) / s)];
  const q1 = project(b.from, a), q2 = project(b.from, b);
  return len(sub(q1, q2)) < 0.002 ? [q2] : [q1, q2];
}

/** The ring after the walls moved, or null when nothing of it changes. Throws when the room would close. */
function followRing(ring: P2[], walls: WallMove[], name: string, shared: Shared[] = []): P2[] | null {
  const list = pieces(ring, walls, shared);
  if (!list.some((p) => p.moved)) return null;
  const joints = list.map((p, i) => corner(list[(i + list.length - 1) % list.length], p));
  const next = tidy(joints.flat());
  const before = tidy(ring);
  if (next.length === before.length && next.every((p, i) => len(sub(p, before[i])) < 0.0015)) return null;
  const closed = () => new OpError(`the wall would close the room '${name}'`);
  // moving past the far side turns the outline over; past the far corner turns most edges round
  const turned = list.filter((p, i) => dot(sub(joints[(i + 1) % list.length][0], joints[i].at(-1)!), unit(sub(ring[(p.edge + 1) % ring.length], ring[p.edge]))) < -0.001).length;
  const area = signedArea(next);
  if (next.length < 3 || Math.abs(area) < 0.05 || area * signedArea(ring) < 0 || turned * 2 > list.length) throw closed();
  // `next` has no repeated corners: fewer corners back means a side folded onto its neighbour
  try { if (roomOutline(next).points.length < next.length) throw closed(); } catch { throw closed(); }
  return next;
}

const isRect = (ring: P2[]) => ring.length === 4 && ring.every((p, i) => {
  const q = ring[(i + 1) % 4];
  return Math.abs(p[0] - q[0]) < 0.001 || Math.abs(p[1] - q[1]) < 0.001;
});

/** The shape to write for a new ring: rects stay rects while one rect can say it. */
function shapeOf(room: RoomIn, ring: P2[]): RoomShape {
  if (!room.points?.length && room.rects?.length === 1 && isRect(ring)) {
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    return { rects: [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] };
  }
  return { points: ring };
}

/** New shapes of the rooms that change when `walls` (every wall of the floor, unchanged ones too)
 *  go from `old` to `next`. `left` lists rooms that would change but whose rects make no single
 *  outline: they stay as they are; with `free` (#914) also one the walls would close. */
export function followRooms(rooms: RoomIn[], walls: WallMove[], opts: { skip?: Set<number>; free?: boolean } = {}): Followed {
  const out: Followed = { changed: [], left: [] };
  if (!walls.some(lineMoved)) return out;
  // open edges that went along with a wall, and the rooms across them (#514): to a fixpoint, as a moved edge can pull the next
  const shared: Shared[] = [];
  const rings = rooms.map((r, i) => (opts.skip?.has(i) ? null : roomRing(r ?? {})));
  for (let pass = 0; pass < 6; pass++) {
    const before = shared.length;
    for (const ring of rings) {
      if (!ring) continue;
      for (const pc of pieces(ring, walls, shared)) {
        if (!pc.moved || pc.backed) continue;
        if (shared.some((h) => len(sub(h.a, pc.from)) < 1e-6 && len(sub(h.b, pc.to)) < 1e-6)) continue;
        shared.push({ a: pc.from, b: pc.to, p: pc.p, u: pc.u });
      }
    }
    if (shared.length === before) break;
  }
  rooms.forEach((room, index) => {
    if (opts.skip?.has(index)) return;
    const name = String(room?.name ?? room?.key);
    const ring = roomRing(room ?? {});
    if (!ring) {
      if ((room.rects ?? []).some((r) => pieces(rectRing(r.map(Number)), walls).some((p) => p.moved))) out.left.push(index);
      return;
    }
    let next: P2[] | null;
    // free (#914): a room the walls would close or turn over stays as it is, as one that makes no outline
    try { next = followRing(ring, walls, name, shared); } catch (e) { if (!opts.free) throw e; out.left.push(index); return; }
    if (next) out.changed.push({ index, shape: shapeOf(room, next) });
  });
  return out;
}
