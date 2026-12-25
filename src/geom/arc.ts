// Curved walls (#476). A wall with `bulge` is a circular arc from its `from` to its `to` point whose middle
// stands `bulge` metres off the straight line between them (positive: to the left looking from `from` towards
// `to`). Everything along such a wall (openings, bands, electrical points) is measured along the arc of its
// centre line. The builder works on the wall unrolled (as if it ran straight east from (0, 0), u along the
// arc, v to the left) and bends what it made into place with arcPoint; everything that only needs the wall's
// shape uses its chord pieces (arcPieces), short straight walls at most a chord tolerance off the arc.
// Pure: no house state.

import type { Opening, P2, Wall, WallArc } from '../core/spec.ts';

/** How far a straight piece may stand off the true arc: 3D and plan drawing (metres). */
export const ARC_TOL = 0.01;

/** The arc from a to b with this bulge (its sagitta, signed). */
export function arcOf(a: P2, b: P2, bulge: number): WallArc {
  const dx = b[0] - a[0], dy = b[1] - a[1], c = Math.hypot(dx, dy);
  const s = Math.abs(bulge), sg = Math.sign(bulge);
  const radius = (c * c / 4 + s * s) / (2 * s);
  const nx = -dy / c, ny = dx / c;                       // the chord's left
  const k = bulge - sg * radius;                         // the centre stands this far off the chord's middle, to the left
  const centre: P2 = [(a[0] + b[0]) / 2 + nx * k, (a[1] + b[1]) / 2 + ny * k];
  const theta = 4 * Math.atan(2 * s / c);                // the angle it turns through
  const sweep = -sg * theta;                             // a bulge to the left runs clockwise round the centre
  const start = Math.atan2(a[1] - centre[1], a[0] - centre[0]);
  return { bulge, radius, centre, start: (start * 180) / Math.PI, sweep: (sweep * 180) / Math.PI, length: radius * theta };
}

const D2R = Math.PI / 180;

/** The point u metres along the arc of the centre line from `from` and v to its left (outside 0..length: on
 *  along the end's tangent, as a straight wall's run-on), with the direction of travel there. */
export function arcFrame(arc: WallArc, u: number, v = 0): { p: P2; t: P2; left: P2 } {
  const L = arc.length, uc = Math.max(0, Math.min(L, u));
  const phi = (arc.start + (arc.sweep * uc) / L) * D2R;
  const sg = Math.sign(arc.sweep);
  const t: P2 = [-sg * Math.sin(phi), sg * Math.cos(phi)];
  const left: P2 = [-t[1], t[0]];
  const c: P2 = [arc.centre[0] + arc.radius * Math.cos(phi), arc.centre[1] + arc.radius * Math.sin(phi)];
  const past = u - uc;
  return { p: [c[0] + t[0] * past + left[0] * v, c[1] + t[1] * past + left[1] * v], t, left };
}

export const arcPoint = (arc: WallArc, u: number, v = 0): P2 => arcFrame(arc, u, v).p;

/** Where along the arc (metres from `from`) a point lies nearest, and how far to the left of the centre line. */
export function arcLocal(arc: WallArc, p: P2): { u: number; v: number } {
  const sg = Math.sign(arc.sweep);
  let d = (Math.atan2(p[1] - arc.centre[1], p[0] - arc.centre[0]) / D2R - arc.start) * sg;   // degrees turned, along the wall
  d = ((d % 360) + 360) % 360;
  const sw = Math.abs(arc.sweep);
  if (d > sw) d = d - sw > 360 - d ? d - 360 : d;        // past the end: nearer the start (negative) or the end
  const r = Math.hypot(p[0] - arc.centre[0], p[1] - arc.centre[1]);
  const u = (d / sw) * arc.length;
  if (u < 0 || u > arc.length) {                         // past an end: along its tangent
    const e = arcFrame(arc, u < 0 ? 0 : arc.length);
    const q: P2 = [p[0] - e.p[0], p[1] - e.p[1]];
    return { u: (u < 0 ? 0 : arc.length) + q[0] * e.t[0] + q[1] * e.t[1], v: q[0] * e.left[0] + q[1] * e.left[1] };
  }
  // the left is outward from the centre for a clockwise arc
  return { u, v: sg < 0 ? r - arc.radius : arc.radius - r };
}

/** Where the endless line from a towards b meets the arc's centre line, in that order along it. */
export function arcMeets(arc: WallArc, a: P2, b: P2): P2[] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const m = (arc.centre[0] - a[0]) * u[0] + (arc.centre[1] - a[1]) * u[1];
  const off = Math.hypot(a[0] + u[0] * m - arc.centre[0], a[1] + u[1] * m - arc.centre[1]);
  if (off > arc.radius) return [];
  const h = Math.sqrt(arc.radius ** 2 - off ** 2);
  return [m - h, m + h].map((s): P2 => [a[0] + u[0] * s, a[1] + u[1] * s])
    .filter((p) => { const l = arcLocal(arc, p); return Math.abs(l.v) < 0.005 && l.u > -0.01 && l.u < arc.length + 0.01; });
}

/** Stations along the arc (0 .. length, both ends included) no further apart than keeps a straight piece
 *  within tol of the arc at the radius reach (the far face), plus the given ones. */
export function arcStations(arc: WallArc, tol = ARC_TOL, reach = 0, extra: number[] = []): number[] {
  const R = arc.radius + Math.max(0, reach);
  const step = 2 * Math.acos(Math.max(-1, 1 - tol / R));
  const n = Math.max(1, Math.ceil((Math.abs(arc.sweep) * D2R) / step - 1e-9));
  const out = Array.from({ length: n + 1 }, (_, k) => (arc.length * k) / n);
  for (const e of extra) if (e > 1e-6 && e < arc.length - 1e-6) out.push(e);
  out.sort((p, q) => p - q);
  return out.filter((v, i) => i === 0 || v - out[i - 1] > 1e-4);
}

/** Points along the arc from u0 to u1 at v to the left. */
export function arcPolyline(arc: WallArc, u0: number, u1: number, v = 0, tol = ARC_TOL): P2[] {
  const inside = arcStations(arc, tol, Math.abs(v)).filter((u) => u > Math.min(u0, u1) + 1e-6 && u < Math.max(u0, u1) - 1e-6);
  const us = [u0, ...(u0 <= u1 ? inside : inside.reverse()), u1];
  return us.map((u) => arcPoint(arc, u, v));
}

/** The outline of the band u0..u1 of the wall, v0..v1 across (counter-clockwise when v0 < v1 on a clockwise arc). */
export function arcBand(arc: WallArc, u0: number, u1: number, v0: number, v1: number, tol = ARC_TOL): P2[] {
  return [...arcPolyline(arc, u0, u1, v0, tol), ...arcPolyline(arc, u1, u0, v1, tol)];
}

/** A wall's arc, when it is curved. */
export const wallArc = (w: Pick<Wall, 'arc'>): WallArc | undefined => w.arc ?? undefined;

/** The ends of a wall as [point, outward direction] (`from`, then `to`): along a curved wall's tangent. */
export function wallEnds(w: Wall): [[P2, P2], [P2, P2]] {
  if (w.arc) {
    const s = arcFrame(w.arc, 0), e = arcFrame(w.arc, w.arc.length);
    return [[s.p, [-s.t[0], -s.t[1]]], [e.p, e.t]];
  }
  if (w.angle != null && w.origin && w.length != null) {
    const r = w.angle * D2R, c = Math.cos(r), s = Math.sin(r), [ox, oy] = w.origin;
    return [[[ox, oy], [-c, -s]], [[ox + c * w.length, oy + s * w.length], [c, s]]];
  }
  const [x0, y0, x1, y1] = w.rect;
  return w.horiz ? [[[x0, (y0 + y1) / 2], [-1, 0]], [[x1, (y0 + y1) / 2], [1, 0]]]
                 : [[[(x0 + x1) / 2, y0], [0, -1]], [[(x0 + x1) / 2, y1], [0, 1]]];
}

/** A curved wall as straight walls at an angle along its chords (one per piece, every piece within tol of the
 *  arc at its faces), split at its openings' edges. Each piece keeps the wall's src (and `arcPiece`: which
 *  piece and where it starts along the arc); openings are carried over to the pieces they lie on, measured
 *  along each piece. A straight wall comes back as itself. For checks and drawings that read walls as
 *  straight boxes (clearance, sections, the spatial index): never written back. */
export function arcPieces(w: Wall, tol = 0.02): Wall[] {
  const arc = w.arc;
  if (!arc) return [w];
  const t = w.thickness ?? 0.12;
  const st = arcStations(arc, tol, t / 2, w.ops.flatMap((o) => [o.a, o.b]));
  const out: Wall[] = [];
  for (let k = 0; k + 1 < st.length; k++) {
    const u0 = st[k], u1 = st[k + 1];
    const p = arcPoint(arc, u0), q = arcPoint(arc, u1);
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), sc = L / (u1 - u0);
    const ang = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
    const ops: Opening[] = [];
    for (const o of w.ops) {
      const a = Math.max(o.a, u0), b = Math.min(o.b, u1);
      if (b - a < 1e-6) continue;
      ops.push({ ...o, a: (a - u0) * sc, b: (b - u0) * sc });
    }
    const c = Math.cos(ang * D2R), s = Math.sin(ang * D2R), h = t / 2;
    const e0 = k === 0 ? h : 0, e1 = k + 2 === st.length ? h : 0;
    const pts: P2[] = [];
    for (const u of [-e0, L + e1]) for (const v of [-h, h]) pts.push([p[0] + u * c - v * s, p[1] + u * s + v * c]);
    const { arc: _arc, bulge: _b, ...rest } = w as Wall & { bulge?: number };
    out.push({
      ...rest, ops, angle: ang, origin: p, length: L, thickness: t, line: undefined,
      rect: [Math.min(...pts.map((v) => v[0])), Math.min(...pts.map((v) => v[1])), Math.max(...pts.map((v) => v[0])), Math.max(...pts.map((v) => v[1]))],
      arcPiece: { k, n: st.length - 1, u0, u1 },
    });
  }
  return out;
}

/** Every wall of a list with the curved ones as their chord pieces. */
export const flatWalls = (walls: readonly Wall[], tol = 0.02): Wall[] => walls.flatMap((w) => arcPieces(w, tol));

/** A room edge from p to q that runs along a curved wall's chord (from .. to, within `reach` of its line): the
 *  points it takes instead between its ends, the arc at the edge's own distance off the centre line. An end
 *  part-way along the chord (another wall ends on the curve there, #542) moves to the arc along the room's side
 *  there: `prev` → p, or q → `next`; the new ends are given. Null when the edge is not along the chord. */
export function edgeAlongArc(arc: WallArc, from: P2, to: P2, p: P2, q: P2, prev: P2, next: P2, reach: number, tol = 0.005): { pts: P2[]; p?: P2; q?: P2 } | null {
  const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (el < 1e-6) return null;
  const e: P2 = [(q[0] - p[0]) / el, (q[1] - p[1]) / el];
  const along = (r: P2) => (r[0] - p[0]) * e[0] + (r[1] - p[1]) * e[1];
  const across = (r: P2) => -(r[0] - p[0]) * e[1] + (r[1] - p[1]) * e[0];
  if (Math.abs(across(from)) > reach + 1e-6 || Math.abs(across(to)) > reach + 1e-6) return null;
  const sa = along(from), sb = along(to), lo = Math.min(sa, sb), hi = Math.max(sa, sb);
  if (Math.min(hi, el) - Math.max(lo, 0) < 0.1) return null;          // beside the wall, not along it
  // the edge's distance off the centre line, to the chord's left
  const cx = to[0] - from[0], cy = to[1] - from[1], cl = Math.hypot(cx, cy);
  const v = ((p[0] - from[0]) * -cy + (p[1] - from[1]) * cx) / cl;
  if (Math.abs(v) > reach + 1e-6) return null;
  /** Where the room's side from `far` to its corner c meets the arc (metres along it), going on or cut short. */
  const meet = (far: P2, c: P2): number | null => {
    let d: P2 = [c[0] - far[0], c[1] - far[1]];
    const l = Math.hypot(...d);
    d = l < 1e-6 || Math.abs(d[0] * e[1] - d[1] * e[0]) < 0.2 * l ? [-e[1], e[0]] : [d[0] / l, d[1] / l];
    const r = arc.radius + (arc.sweep < 0 ? v : -v), m = (arc.centre[0] - c[0]) * d[0] + (arc.centre[1] - c[1]) * d[1];
    const off2 = (c[0] + d[0] * m - arc.centre[0]) ** 2 + (c[1] + d[1] * m - arc.centre[1]) ** 2;
    if (off2 > r * r) return null;
    const h = Math.sqrt(r * r - off2);
    return [m - h, m + h].filter((s) => s > -l).sort((a, b) => Math.abs(a) - Math.abs(b))
      .map((s) => arcLocal(arc, [c[0] + d[0] * s, c[1] + d[1] * s])).find((a) => Math.abs(a.v - v) < 0.01 && a.u >= 0 && a.u <= arc.length)?.u ?? null;
  };
  const inP = lo < -reach - 1e-6, inQ = hi > el + reach + 1e-6, back = sa > sb;       // an end part-way; the arc runs against the edge
  const uP = inP ? meet(prev, p) : back ? arc.length : 0, uQ = inQ ? meet(next, q) : back ? 0 : arc.length;
  if (uP === null || uQ === null || (back ? uP <= uQ : uQ <= uP)) return null;
  const ends = { ...(inP ? { p: arcPoint(arc, uP, v) } : {}), ...(inQ ? { q: arcPoint(arc, uQ, v) } : {}) };
  const a = ends.p ?? p, b = ends.q ?? q;
  const pts = arcPolyline(arc, uP, uQ, v, tol).filter((r) => Math.hypot(r[0] - a[0], r[1] - a[1]) > 0.02 && Math.hypot(r[0] - b[0], r[1] - b[1]) > 0.02);
  return { pts, ...ends };
}

/** Sample count helper for tests and drawings: the arc's sweep in degrees, unsigned. */
export const arcDegrees = (arc: WallArc) => Math.abs(arc.sweep);

/** A wall's footprint as one outline (counter-clockwise): its rect, or a curved wall's band with its run-on at
 *  both ends (`pad` more on each side, e.g. a façade). */
export function wallOutline(w: Wall, pad = 0): P2[] {
  if (w.arc) {
    const h = (w.thickness ?? 0.12) / 2 + pad, band = arcBand(w.arc, -h + pad, w.arc.length + h - pad, -h, h, 0.005);
    return w.arc.sweep < 0 ? band : band.reverse();
  }
  const [x0, y0, x1, y1] = w.rect;
  return [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad], [x0 - pad, y1 + pad]];
}
