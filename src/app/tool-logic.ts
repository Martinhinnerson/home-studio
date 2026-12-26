// The tools' pure logic: numeric draft input (G07), segment checks (W02), opening offsets (W04) and
// room handles (R05). No DOM, no house document: tested in test/tool-logic.test.ts.
import { lengthInput } from './length-input.ts';
import { arcLocal, arcMeets } from '../geom/arc.ts';
import { tidyOutline } from '../geom/room-geometry.ts';
import type { Floor, WallArc } from '../core/spec.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { t } from './i18n.ts';

export type P = [number, number];
export type R = [number, number, number, number];

const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const rp = (p: P): P => [r3(p[0]), r3(p[1])];
const dist = (a: P, b: P): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

// ---- numeric draft input ---------------------------------------------------------------------

export type Draft = { ok: true; p: P; length: number; angle: number } | { ok: false; message: string };

const UNIT = /^(m|cm|mm)$/i;

/** Split typed text into tokens, keeping a unit with its number ("150 cm") and an axis with its
 *  value ("x=2", "x 2"). */
function tokens(text: string): string[] {
  const raw = text.replace(/[<@]/g, ' < ').replace(/=/g, ' ').replace(/°/g, ' ').trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const t of raw) {
    if (UNIT.test(t) && out.length && /\d$/.test(out[out.length - 1])) out[out.length - 1] += ' ' + t;
    else out.push(t);
  }
  return out;
}

/** What the wall tool's typed input means, from the chain's last point:
 *  "3.5" (toward the pointer), "3.5 90" / "3.5<90" / "3.5@90" (degrees counter-clockwise from east),
 *  "x 2", "y -1.5" or "x 2 y 1" (distances along the axes). Lengths take m, cm or mm. */
export function parseDraft(text: string, from: P, toward: P | null): Draft {
  const parts0 = tokens(text);
  if (!parts0.length) return { ok: false, message: t('type a length: 3.5, 3.5 < 90, x 2 or x 2 y 1') };
  const done = (p: P): Draft => {
    const q = rp(p);
    return { ok: true, p: q, length: r3(dist(from, q)), angle: r3(((Math.atan2(q[1] - from[1], q[0] - from[0]) * 180) / Math.PI + 360) % 360) };
  };
  if (/^d?[xy]/i.test(parts0[0])) {
    // axis distances: x 2, y -1, x 2 y 1 (also "x2")
    const flat: string[] = [];
    for (const s of parts0) { const m = /^(d?[xy])(.+)$/i.exec(s); if (m && !UNIT.test(m[2])) flat.push(m[1], m[2]); else flat.push(s); }
    const d: Record<'x' | 'y', number | undefined> = { x: undefined, y: undefined };
    for (let i = 0; i < flat.length; i += 2) {
      const axis = flat[i].toLowerCase().replace(/^d/, '');
      if (axis !== 'x' && axis !== 'y') return { ok: false, message: t('"{word}": use x and y, as in x 2 y 1', { word: flat[i]! }) };
      if (d[axis] !== undefined) return { ok: false, message: t('{axis} given twice', { axis }) };
      if (flat[i + 1] === undefined) return { ok: false, message: t('{axis} needs a distance', { axis: axis! }) };
      const v = lengthInput(flat[i + 1], { signed: true });
      if (!v.ok) return { ok: false, message: `${axis}: ${v.message}` };
      d[axis] = v.metres;
    }
    return done([from[0] + (d.x ?? 0), from[1] + (d.y ?? 0)]);
  }
  const parts = parts0.filter((s) => s !== '<');
  if (parts.length > 2 || (parts0.includes('<') && parts.length !== 2)) return { ok: false, message: t('type a length and at most an angle: 3.5 < 90') };
  const len = lengthInput(parts[0]);
  if (!len.ok) return { ok: false, message: len.message };
  if (parts.length === 2) {
    const deg = Number(parts[1].replace(',', '.'));
    if (!Number.isFinite(deg) || !/^[+-]?\d*[.,]?\d+$/.test(parts[1])) return { ok: false, message: t('"{word}" is not an angle in degrees', { word: parts[1]! }) };
    const a = (deg * Math.PI) / 180;
    return done([from[0] + len.metres * Math.cos(a), from[1] + len.metres * Math.sin(a)]);
  }
  if (len.metres === 0) return done(from);      // refused later as zero length, whatever the direction
  if (!toward || dist(from, toward) < 1e-6) return { ok: false, message: t('point the way with the pointer, or give an angle: 3.5 < 90') };
  const L = dist(from, toward);
  return done([from[0] + ((toward[0] - from[0]) / L) * len.metres, from[1] + ((toward[1] - from[1]) / L) * len.metres]);
}

/** Why a wall from a to b can't be drawn (before asking the command), or null. */
export function segmentProblem(a: P, b: P, walls: readonly { from: P; to: P }[]): string | null {
  if (dist(a, b) < 0.01) return t('zero length: a wall needs two different points');
  const same = (p: P, q: P) => dist(p, q) < 0.001;
  const k = walls.findIndex((w) => (same(w.from, a) && same(w.to, b)) || (same(w.from, b) && same(w.to, a)));
  return k >= 0 ? t('there is already a wall from [{a}] to [{b}]', { a: String(rp(a)), b: String(rp(b)) }) : null;
}

// ---- opening offsets -------------------------------------------------------------------------

export type OffsetAt = { from_start: number } | { from_end: number } | { centre: number };

/** "1.2" or "s 1.2": the near edge 1.2 m from the wall's start; "e 0.8" or "0.8 e": from its end; "c 2.4" or "2.4 c": the centre. */
export function parseOffset(text: string): { ok: true; at: OffsetAt } | { ok: false; message: string } {
  const WORD = '(start|end|centre|center|mid|s|e|c)';
  const pre = new RegExp(`^\\s*${WORD}\\s*[:=]?\\s+(.*)$`, 'i').exec(text) ?? new RegExp(`^\\s*${WORD}\\s*[:=]\\s*(.*)$`, 'i').exec(text);
  const post = pre ? null : new RegExp(`^(.*?\\d\\s*(?:mm|cm|m)?)\\s+${WORD}\\s*$`, 'i').exec(text);
  const which = (pre?.[1] ?? post?.[2] ?? 's').toLowerCase()[0];
  const rest = (pre?.[2] ?? post?.[1] ?? text).trim();
  if (!rest) return { ok: false, message: t('type an offset: 1.2 (from the start), 0.8 e (from the end) or 2.4 c (centre)') };
  const v = lengthInput(rest);
  if (!v.ok) return { ok: false, message: v.message };
  return { ok: true, at: which === 'e' ? { from_end: v.metres } : which === 'c' || which === 'm' ? { centre: v.metres } : { from_start: v.metres } };
}

/** The centre (metres from the wall's start) an offset means for an opening of this width. */
export function centreOf(at: OffsetAt, width: number, length: number): number {
  return 'centre' in at ? at.centre : 'from_start' in at ? at.from_start + width / 2 : length - at.from_end - width / 2;
}

// ---- room shapes and handles -----------------------------------------------------------------

/** How far along a wall (metres from `from`, unclamped) the pointer's ray passes over its centre
 *  line. `lo` and `hi` are where the ray meets two horizontal planes (house x, y): in 3D the ray's
 *  track over the floor, so a door is slid by where the pointer is on the wall, not on the floor
 *  behind it (#49). Straight down (lo = hi), or a track along the wall: lo projected. */
export function alongWallFromRay(lo: P, hi: P, w: { from: P; to: P; arc?: WallArc }): number {
  if (w.arc) {                                         // a curved wall: where the ray's track crosses its line, nearest the eye
    const [p] = dist(lo, hi) > 1e-9 ? arcMeets(w.arc, lo, hi).sort((a, b) => dist(a, lo) - dist(b, lo)) : [];
    return arcLocal(w.arc, p ?? lo).u;
  }
  const L = dist(w.from, w.to) || 1e-9;
  const ux = (w.to[0] - w.from[0]) / L, uy = (w.to[1] - w.from[1]) / L;
  const along = (q: P) => (q[0] - w.from[0]) * ux + (q[1] - w.from[1]) * uy;
  const dx = hi[0] - lo[0], dy = hi[1] - lo[1];
  const across = (q: P) => -(q[0] - w.from[0]) * uy + (q[1] - w.from[1]) * ux;
  const dl = across(lo), dh = across(hi);
  // the track crosses the line where `across` is zero; nearly parallel: the near end
  if (Math.hypot(dx, dy) < 1e-9 || Math.abs(dh - dl) < 0.05 * Math.hypot(dx, dy)) return along(lo);
  const k = dl / (dl - dh);
  return along([lo[0] + dx * k, lo[1] + dy * k]);
}

/** The centre of an opening of `width` slid to `centre` on a wall `length` long: its near edge on
 *  the grid (unless free), the whole opening on the wall. */
export function slideCentre(length: number, width: number, centre: number, grid: number, free: boolean): number {
  let off = centre - width / 2;
  if (grid > 0 && !free) off = Math.round(off / grid) * grid;
  off = Math.max(0, Math.min(length - width, off));
  return Math.round((off + width / 2) * 1e6) / 1e6;
}

export type RoomShape = { rects: R[] } | { points: P[] };
export type Handle =
  | { kind: 'vertex'; i: number; rect?: number; at: P }
  | { kind: 'edge'; i: number; rect?: number; at: P; a: P; b: P }
  | { kind: 'mid'; i: number; at: P };

/** A room's shape from the house file (rects or points), or null. */
export function roomShape(room: any): RoomShape | null {
  if (Array.isArray(room?.points) && room.points.length >= 3) {
    // the handles and side numbers of the corners roomRing counts (#741)
    const points = room.points.map((p: any) => [+p[0], +p[1]] as P), tidied = tidyOutline(points) as P[];
    return { points: tidied.length >= 3 ? tidied : points };
  }
  if (Array.isArray(room?.rects) && room.rects.length) {
    return { rects: room.rects.map((r: any) => [Math.min(+r[0], +r[2]), Math.min(+r[1], +r[3]), Math.max(+r[0], +r[2]), Math.max(+r[1], +r[3])] as R) };
  }
  return null;
}

const corners = (r: R): P[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];

/** The outlines of a shape: one polygon per rect, or the points. */
export function shapeRings(s: RoomShape): P[][] {
  return 'rects' in s ? s.rects.map(corners) : [s.points];
}

/** Vertex and edge handles for every ring; mid points (insert a corner) only on a single ring. */
export function shapeHandles(s: RoomShape): Handle[] {
  const out: Handle[] = [];
  const rings = shapeRings(s);
  const multi = 'rects' in s;
  rings.forEach((ring, k) => {
    const rect = multi ? k : undefined;
    ring.forEach((p, i) => out.push({ kind: 'vertex', i, rect, at: p }));
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      out.push({ kind: 'edge', i, rect, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], a: p, b: q });
    });
  });
  if (rings.length === 1) {
    const ring = rings[0];
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; out.push({ kind: 'mid', i, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] }); });
  }
  return out;
}

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1e-12;
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}

/** The handle under p: a vertex first, then a mid point, then an edge. */
export function pickHandle(handles: readonly Handle[], p: P, tol: number): Handle | null {
  let best: Handle | null = null, bd = Infinity;
  for (const kind of ['vertex', 'mid'] as const) {
    for (const h of handles) if (h.kind === kind) { const d = dist(h.at, p); if (d <= tol && d < bd) { best = h; bd = d; } }
    if (best) return best;
  }
  for (const h of handles) if (h.kind === 'edge') { const d = segDist(p, h.a, h.b); if (d <= tol && d < bd) { best = h; bd = d; } }
  return best;
}

const norm = (r: number[]): R => [r3(Math.min(r[0], r[2])), r3(Math.min(r[1], r[3])), r3(Math.max(r[0], r[2])), r3(Math.max(r[1], r[3]))];

/** The shape after dragging handle h from `from` to `to` (both already snapped). */
export function dragHandle(s: RoomShape, h: Handle, from: P, to: P): RoomShape {
  const d: P = [to[0] - from[0], to[1] - from[1]];
  if (h.kind === 'mid') {
    const pts = 'rects' in s ? corners(s.rects[0]) : s.points;
    return { points: [...pts.slice(0, h.i + 1), rp(to), ...pts.slice(h.i + 1)].map(rp) };
  }
  if ('rects' in s) {
    const k = h.rect ?? 0;
    const r = [...s.rects[k]];
    // corner i: 0 (x0,y0) 1 (x1,y0) 2 (x1,y1) 3 (x0,y1); edge i: 0 y0, 1 x1, 2 y1, 3 x0
    const xs = h.kind === 'vertex' ? [h.i === 0 || h.i === 3 ? 0 : 2] : h.i === 1 ? [2] : h.i === 3 ? [0] : [];
    const ys = h.kind === 'vertex' ? [h.i < 2 ? 1 : 3] : h.i === 0 ? [1] : h.i === 2 ? [3] : [];
    for (const j of xs) r[j] += d[0];
    for (const j of ys) r[j] += d[1];
    return { rects: s.rects.map((q, j) => (j === k ? norm(r) : q)) };
  }
  const pts = s.points.map((p) => [...p] as P);
  if (h.kind === 'vertex') pts[h.i] = [pts[h.i][0] + d[0], pts[h.i][1] + d[1]];
  else {
    const a = pts[h.i], b = pts[(h.i + 1) % pts.length];
    const L = dist(a, b) || 1;
    const n: P = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    const k = d[0] * n[0] + d[1] * n[1];
    for (const j of [h.i, (h.i + 1) % pts.length]) pts[j] = [pts[j][0] + n[0] * k, pts[j][1] + n[1] * k];
  }
  return { points: pts.map(rp) };
}

/** Remove corner i (a single rect becomes points); a string says why not. */
export function removeVertex(s: RoomShape, i: number): RoomShape | string {
  if ('rects' in s && s.rects.length > 1) return t('a room of several rectangles keeps its corners; drag an edge instead');
  const pts = 'rects' in s ? corners(s.rects[0]) : s.points;
  if (pts.length <= 3) return t('a room needs at least three corners');
  return { points: pts.filter((_, j) => j !== i).map(rp) };
}

export function polygonArea(pts: readonly P[]): number {
  let t = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; t += p[0] * q[1] - q[0] * p[1]; });
  return Math.abs(t) / 2;
}

/** Area as the command counts it: the rects added up, or the outline's. */
export function shapeArea(s: RoomShape): number {
  return 'rects' in s ? s.rects.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0) : polygonArea(s.points);
}

/** The shape fields for room.add / room.reshape. */
export function shapeCommand(s: RoomShape): { rects: R[] } | { points: P[] } {
  return 'rects' in s ? { rects: s.rects.map((r) => norm(r)) } : { points: s.points.map(rp) };
}

/** Is p inside the shape (any of its rings)? */
export function insideShape(s: RoomShape, p: P): boolean {
  return shapeRings(s).some((pts) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });
}

/** What a room handle drag sends (without room and floor). */
export type RoomDrag =
  | { op: 'room.move-side'; side: number; by: number }
  | { op: 'room.move-side'; sides: { side: number; by: number }[] }
  | ({ op: 'room.reshape' } & ({ rects: R[] } | { points: P[] }));

/** How far edge i of a ring moved along its outward normal. */
function outward(ring: readonly P[], i: number, d: P): number {
  const a = ring[i], b = ring[(i + 1) % ring.length];
  const turn = ring.reduce((t, p, k) => { const q = ring[(k + 1) % ring.length]; return t + p[0] * q[1] - q[0] * p[1]; }, 0) < 0 ? -1 : 1;
  return r3((turn * (d[0] * (b[1] - a[1]) - d[1] * (b[0] - a[0]))) / (dist(a, b) || 1));
}

/** The command for dragging handle h from `from` to `to` (both already snapped), or null when nothing
 *  would change. An edge moves that side, walls and neighbours with it, and so does a corner of a
 *  one-rect room (its two sides). Other corners, a new corner and rooms of several rects (their edges
 *  are not the outline's) reshape this room only. */
export function roomDragCommand(s: RoomShape, h: Handle, from: P, to: P): RoomDrag | null {
  const one = !('rects' in s) || s.rects.length === 1;
  if (one && (h.kind === 'edge' || (h.kind === 'vertex' && 'rects' in s))) {
    const ring = shapeRings(s)[0]!, d: P = [to[0] - from[0], to[1] - from[1]];
    // corner i lies between edge i - 1 and edge i
    const sides = (h.kind === 'edge' ? [h.i] : [(h.i + ring.length - 1) % ring.length, h.i])
      .map((side) => ({ side, by: outward(ring, side, d) })).filter((x) => Math.abs(x.by) > 1e-6);
    if (!sides.length) return null;
    return sides.length === 1 ? { op: 'room.move-side', ...sides[0]! } : { op: 'room.move-side', sides };
  }
  const next = shapeCommand(dragHandle(s, h, from, to));
  return JSON.stringify(next) === JSON.stringify(shapeCommand(s)) ? null : { op: 'room.reshape', ...next };
}

/** The floor area inside the walls (#712) of the file's room `key` on a built floor; null when it cannot be read. */
export function floorArea(floor: Floor | undefined, rooms: readonly any[], key: string): number | null {
  const shape = roomShape(rooms.find((r) => String(r?.key) === key));
  return (floor && shape && insideOrNull(floor, shape)?.area) || null;
}

/** The rooms of `keys` as they are before and after a change, for its preview: where to put the tag,
 *  the new outlines and the areas. */
export function roomChanges(before: readonly any[], after: readonly any[], keys: readonly string[]): { key: string; at: P; rings: P[][]; from: number; to: number }[] {
  return keys.flatMap((key) => {
    const a = roomShape(before.find((r) => String(r?.key) === key)), b = roomShape(after.find((r) => String(r?.key) === key));
    if (!a || !b) return [];
    const rings = shapeRings(b), ring = rings[0]!;
    const at: P = [ring.reduce((t, p) => t + p[0], 0) / ring.length, ring.reduce((t, p) => t + p[1], 0) / ring.length];
    return [{ key, at, rings, from: shapeArea(a), to: shapeArea(b) }];
  });
}
