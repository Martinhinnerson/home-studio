// The terrain tools' pure parts (#154, docs/terrain-plan.md): the "falls X m towards ..." slope helper's maths
// (plot corner heights from a fall and a direction, and back), and picking a terrain control (a spot height,
// a contour line's vertex or segment) near a point of the site plan. No DOM.

import type { P2, Rect } from '../core/spec.ts';

/** What picking needs of site.terrain (normalized, or read straight from the file). */
export interface TerrainShape { points: { at: P2; h: number }[]; lines: { points: P2[]; h: number; closed: boolean; flat: boolean }[] }

export type Dir = 'n' | 'e' | 's' | 'w';
export const DIRS: Dir[] = ['n', 'e', 's', 'w'];
export const DIR_NAMES: Record<Dir, string> = { n: 'north', e: 'east', s: 'south', w: 'west' };
const UNIT: Record<Dir, P2> = { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The plot's corners in terrain.corners order: SW, SE, NE, NW. */
export const plotCorners = (plot: Rect): P2[] => [[plot[0], plot[1]], [plot[2], plot[1]], [plot[2], plot[3]], [plot[0], plot[3]]];

/** The corner heights [sw, se, ne, nw] of a plain slope that falls `fall` metres across the plot towards `dir`,
 *  level with the garden (0) at `anchor` (default: the plot's centre; the editor passes the house's centre, so the
 *  ground stays at the house where it was). A negative fall rises towards `dir`. */
export function slopeCorners(plot: Rect, fall: number, dir: Dir, anchor?: P2): [number, number, number, number] {
  const d = UNIT[dir], span = d[0] ? plot[2] - plot[0] : plot[3] - plot[1];
  const a: P2 = anchor ?? [(plot[0] + plot[2]) / 2, (plot[1] + plot[3]) / 2];
  const grad = span > 0 ? fall / span : 0;
  return plotCorners(plot).map((c) => r3(-grad * ((c[0] - a[0]) * d[0] + (c[1] - a[1]) * d[1]))) as [number, number, number, number];
}

/** The slope that corner heights make when they are a plain fall in one of the four directions (both corners of
 *  each side level): its fall across the plot (positive) and direction; null for flat or any other shape. */
export function cornersSlope(corners: readonly number[] | null | undefined): { fall: number; dir: Dir } | null {
  if (!corners || corners.length !== 4) return null;
  const [sw, se, ne, nw] = corners, eq = (a: number, b: number) => Math.abs(a - b) < 5e-4;
  if (eq(sw, se) && eq(nw, ne) && !eq(sw, nw)) return sw > nw ? { fall: r3(sw - nw), dir: 'n' } : { fall: r3(nw - sw), dir: 's' };
  if (eq(sw, nw) && eq(se, ne) && !eq(sw, se)) return sw > se ? { fall: r3(sw - se), dir: 'e' } : { fall: r3(se - sw), dir: 'w' };
  return null;
}

export type TerrainHit =
  | { kind: 'point'; i: number; d: number }
  | { kind: 'line'; i: number; d: number; vertex: number }        // a vertex of the line
  | { kind: 'segment'; i: number; d: number; after: number; foot: P2 };

const segFoot = (p: P2, a: P2, b: P2): { foot: P2; d: number } => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1e-12;
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  const foot: P2 = [r3(a[0] + k * dx), r3(a[1] + k * dy)];
  return { foot, d: Math.hypot(p[0] - foot[0], p[1] - foot[1]) };
};

/** The terrain control at p within tol metres: spot heights and line vertices (handles) first, then a line's
 *  segment (`handles` false: handles only). */
export function terrainPick(t: TerrainShape | null | undefined, p: P2, tol: number, segments = true): TerrainHit | null {
  if (!t) return null;
  let best: TerrainHit | null = null;
  const take = (h: TerrainHit) => { if (h.d <= tol && (!best || h.d < best.d)) best = h; };
  t.points.forEach((q, i) => take({ kind: 'point', i, d: Math.hypot(p[0] - q.at[0], p[1] - q.at[1]) }));
  t.lines.forEach((l, i) => l.points.forEach((q, vertex) => take({ kind: 'line', i, vertex, d: Math.hypot(p[0] - q[0], p[1] - q[1]) })));
  if (best || !segments) return best;
  t.lines.forEach((l, i) => {
    const n = l.closed ? l.points.length : l.points.length - 1;
    for (let k = 0; k < n; k++) {
      const { foot, d } = segFoot(p, l.points[k], l.points[(k + 1) % l.points.length]);
      take({ kind: 'segment', i, d, after: k, foot });
    }
  });
  return best;
}

/** "site.terrain.points[i]" / "site.terrain.lines[i]" for a hit. */
export const hitSrc = (h: { kind: TerrainHit['kind']; i: number }) => `site.terrain.${h.kind === 'point' ? 'points' : 'lines'}[${h.i}]`;

/** Is this a terrain control's place in the house file (site.terrain.points[i] or lines[i])? */
export const isTerrainPath = (path: readonly (string | number)[]): boolean =>
  path.length === 4 && path[0] === 'site' && path[1] === 'terrain' && (path[2] === 'points' || path[2] === 'lines') && typeof path[3] === 'number';

/** site.terrain read straight from a house file (numbers only; the file's own check has passed). */
export function terrainShape(raw: any): TerrainShape | null {
  const t = raw?.site?.terrain;
  if (!t || typeof t !== 'object') return null;
  const xy = (q: any): [number, number] => [Number(q?.[0]), Number(q?.[1])];
  return {
    points: (Array.isArray(t.points) ? t.points : []).map((p: any) => ({ at: xy(p?.at), h: Number(p?.h) })),
    lines: (Array.isArray(t.lines) ? t.lines : []).map((l: any) => ({ points: (Array.isArray(l?.points) ? l.points : []).map(xy), h: Number(l?.h), closed: l?.closed === true, flat: l?.flat === true })),
  };
}
