// What the Dimension tool can stick to (#440): the parts of the house a saved dimension may name
// (core/linked-dims.ts), the one under the pointer, and whether two picked ones measure what was picked.
// Pure; tested in test/app-linked-snap.test.ts.

import type { LinkedDim } from '../core/linked-dims.ts';
import { HouseDocument } from '../core/document.ts';
import { DEFAULTS, normalize } from '../core/normalize.ts';
import type { Floor } from '../core/spec.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { applyCommands } from './commands.ts';
import { msg } from './i18n.ts';
import { project, r3, type P, type WallLine } from './snap.ts';

export interface LinkPick {
  /** The reference as dimension.add takes it (walls and openings by their place, rooms by key). */
  ref: Record<string, string>;
  /** The point on the thing nearest the pointer. */
  p: P;
  /** A face or a room side: its normal. A wall end or an opening edge is a point. */
  n?: P;
  /** What it is, in English (for t()). */
  name: string;
}

/** The linkable thing at `at`, within `tol` metres: an opening edge or a wall end or corner first, else a wall
 *  face or a room side. `walls` are the floor's shown walls; `raw` and `floor` the file and the built floor. */
export function linkAt(at: P, raw: any, fi: number, walls: WallLine[], floor: Floor | undefined, tol: number): LinkPick | null {
  let point: LinkPick | null = null, pointD = tol, line: LinkPick | null = null, lineD = tol;
  const asPoint = (d: number, pick: LinkPick) => { if (d <= pointD) { point = pick; pointD = d; } };
  const asLine = (d: number, pick: LinkPick) => { if (d < lineD) { line = pick; lineD = d; } };
  const defaults = { ...DEFAULTS, ...(raw?.defaults ?? {}) } as { door_width: number; window_width: number };
  for (const w of walls) {
    const rw = raw?.floors?.[fi]?.walls?.[w.index];
    const q = project(at, w), half = w.thickness / 2, ext = rw?.extend === false ? 0 : half;
    const u: P = [(w.to[0] - w.from[0]) / q.len, (w.to[1] - w.from[1]) / q.len], left: P = [-u[1], u[0]];
    const on = (t: number, d: number): P => [r3(w.from[0] + u[0] * t + left[0] * d), r3(w.from[1] + u[1] * t + left[1] * d)];
    (rw?.openings ?? []).forEach((o: any, j: number) => {
      const width = Array.isArray(o?.points) ? Math.max(...o.points.map((p: any) => +p[0]))
        : typeof o?.width === 'number' ? o.width : (o?.type ?? 'window') === 'door' ? defaults.door_width : defaults.window_width;
      if (Math.abs(q.d) > half + tol / 2) return;
      for (const [edge, t] of [['start', +o.offset], ['end', +o.offset + width]] as const)
        asPoint(Math.abs(q.t - t), { ref: { opening: `${w.src}.openings[${j}]`, edge }, p: on(t, 0), name: msg('Opening edge') });
    });
    for (const [end, t] of [['start', -ext], ['end', q.len + ext]] as const) {
      for (const [face, d] of [[undefined, 0], ['left', half], ['right', -half]] as const) {
        asPoint(Math.hypot(q.t - t, q.d - d), { ref: { wall: w.src, end, ...(face ? { face } : {}) }, p: on(t, d), name: face ? msg('Wall corner') : msg('Wall end') });
      }
    }
    if (q.t >= -ext - tol && q.t <= q.len + ext + tol) {
      const t = Math.max(-ext, Math.min(q.len + ext, q.t));
      for (const [face, d] of [['left', half], ['right', -half]] as const)
        asLine(Math.abs(q.d - d), { ref: { wall: w.src, face }, p: on(t, d), n: face === 'left' ? left : [-left[0], -left[1]], name: msg('Wall face') });
    }
  }
  for (const room of floor?.rooms ?? []) {
    const [x0, y0, x1, y1] = roomGeometry(room).bounds;
    for (const [side, axis, v, n] of [['s', 0, y0, [0, -1]], ['n', 0, y1, [0, 1]], ['w', 1, x0, [-1, 0]], ['e', 1, x1, [1, 0]]] as const) {
      const [lo, hi] = axis === 0 ? [x0, x1] : [y0, y1], along = at[axis], across = at[1 - axis]!;
      if (along < lo - tol || along > hi + tol) continue;
      const t = r3(Math.max(lo, Math.min(hi, along)));
      // a wall's face wins over a room side as near
      asLine(Math.abs(across - v) + tol / 4, { ref: { room: room.key, side }, p: axis === 0 ? [t, v] : [v, t], n: [n[0], n[1]], name: msg('Room side') });
    }
  }
  return point ?? line;
}

export interface Link { a: Record<string, string>; b: Record<string, string>; p: [P, P] }

/** A saved dimension between two picks, in the order whose figure is the distance that was picked; null when
 *  the core cannot measure it that way (then it would not follow). Tried on a copy of the file. */
export function linkPair(text: string, fi: number, a: LinkPick, b: LinkPick): Link | null {
  if (a.n && b.n && Math.abs(a.n[0] * b.n[1] - a.n[1] * b.n[0]) > 0.01) return null;   // faces that are not parallel
  const n = a.n ?? b.n, dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1];
  const picked = n ? Math.abs(dx * n[0] + dy * n[1]) : Math.hypot(dx, dy);
  if (picked < 0.001) return null;
  for (const [x, y] of [[a, b], [b, a]] as const) {
    try {
      const doc = HouseDocument.parse(text);
      applyCommands(doc, [{ op: 'dimension.add', id: 'preview-dim', a: x.ref, b: y.ref }]);
      const list = (normalize(doc.raw()).floors[fi]?.dimensions?.linked ?? []) as LinkedDim[];
      const d = list.find((l) => l.id === 'preview-dim');
      if (d?.p && Math.abs(d.value! - picked) < 0.005) return { a: x.ref, b: y.ref, p: d.p };
    } catch { /* refused: not linkable this way */ }
  }
  return null;
}
