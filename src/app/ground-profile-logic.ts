// The Site view's ground profile (#247), the part without a page: which points of the chart are handles, the
// chart's scales and ticks, what a press hits, the house as a dragged height would leave it, and the line a
// selection gives. The panel is ground-profile.ts; the heights themselves come from geom/terrain-profile.ts.

import type { House, P2 } from '../core/spec.ts';
import type { ProfileHandle, TerrainProfile } from '../geom/terrain-profile.ts';

export interface ChartHandle extends ProfileHandle {
  /** stays the same while the height changes: the control's uid and which of its places this is */
  key: string;
}

/** The handles of a profile, left to right: every place a spot height or contour line shows up, once. A control
 *  that shows up twice within `apart` metres along the line is one handle there (the place nearer the line).
 *  Their z is above the garden's level (`grade`), as the chart and the Site plan show heights. */
export function chartHandles(p: TerrainProfile, grade: number, apart = 0.3): ChartHandle[] {
  const kept: ProfileHandle[] = [];
  for (const h of [...p.handles].sort((a, b) => a.offset - b.offset || a.distance - b.distance))
    if (!kept.some((k) => k.id === h.id && Math.abs(k.distance - h.distance) < apart)) kept.push(h);
  kept.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  const seen = new Map<string, number>();
  return kept.map((h) => { const n = seen.get(h.id) ?? 0; seen.set(h.id, n + 1); return { ...h, z: Math.round((h.z - grade) * 1000) / 1000 + 0, key: `${h.id}@${n}` }; });
}

export interface Box { width: number; height: number; left: number; right: number; top: number; bottom: number }
export interface Scale { x(s: number): number; y(z: number): number; s(x: number): number; z(y: number): number; lo: number; hi: number; length: number; box: Box; /** how much taller than wide a metre is drawn */ exaggeration: number }

/** Distance across, height up. The height range is at least a metre, with room above and below for dragging. */
export function chartScale(length: number, zMin: number, zMax: number, box: Box): Scale {
  const pad = Math.max((zMax - zMin) * 0.2, 0.3), span = Math.max(zMax - zMin + 2 * pad, 1), mid = (zMin + zMax) / 2;
  const lo = mid - span / 2, hi = mid + span / 2;
  const w = Math.max(1, box.width - box.left - box.right), h = Math.max(1, box.height - box.top - box.bottom);
  return {
    lo, hi, length, box, exaggeration: (h / span) / (w / length),
    x: (s) => box.left + (s / length) * w, y: (z) => box.top + ((hi - z) / span) * h,
    s: (x) => Math.min(length, Math.max(0, ((x - box.left) / w) * length)), z: (y) => hi - ((y - box.top) / h) * span,
  };
}

/** Round numbers from lo to hi, at most about `count` of them, in steps of 1, 2 or 5 times a power of ten of `unit`. */
export function ticks(lo: number, hi: number, count: number, unit = 1): number[] {
  const raw = Math.max((hi - lo) / Math.max(1, count), 1e-6) / unit, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * p).find((v) => v >= raw - 1e-9)! * unit;
  const out: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + 1e-9; k++) out.push(Math.round(k * step * 1e4) / 1e4 + 0);
  return out;
}

/** The handle a press at (x, y) takes: the nearest within `radius` pixels. */
export function hitHandle<H extends { distance: number; z: number }>(handles: H[], sc: Scale, x: number, y: number, radius: number): H | null {
  let best: H | null = null, bd = radius;
  for (const h of handles) {
    const d = Math.hypot(sc.x(h.distance) - x, sc.y(h.z) - y);
    if (d <= bd) { bd = d; best = h; }
  }
  return best;
}

export const snapHeight = (v: number, step: number): number => Math.round(Math.round(v / step) * step * 1000) / 1000 + 0;

/** The point of a polyline `s` metres along it. */
export function pointAlong(line: P2[], s: number): P2 {
  let left = s;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!, [bx, by] = line[i]!, l = Math.hypot(bx - ax, by - ay);
    if (left <= l || i === line.length - 1) { const k = l ? Math.min(1, Math.max(0, left / l)) : 0; return [ax + (bx - ax) * k, ay + (by - ay) * k]; }
    left -= l;
  }
  return line[0]!;
}

/** The house with one spot height or contour line at `h` (above grade), for the preview. */
export function withHeight(house: House, id: string, h: number): House {
  const ramp = rampHandle(house, id);
  if (ramp) return { ...house, site: { ...house.site, ramps: house.site.ramps!.map((r, i) => (i === ramp.i ? { ...r, levels: r.levels.map((v, k) => (k === ramp.k ? h : v)) } : r)) } };
  const t = house.site.terrain;
  if (!t) return house;
  const set = <T extends { uid: string; h: number }>(list: T[]) => list.map((c) => (c.uid === id ? { ...c, h } : c));
  return { ...house, site: { ...house.site, terrain: { ...t, points: set(t.points), lines: set(t.lines) } } };
}

/** A ramp's level handle (#771, "<uid>#<point>"): which ramp and which of its points, or null. */
export function rampHandle(house: House, id: string): { i: number; k: number } | null {
  const m = /^(.*)#(\d+)$/.exec(id);
  if (!m) return null;
  const i = (house.site.ramps ?? []).findIndex((r) => r.uid === m[1]);
  return i >= 0 && Number(m[2]) < house.site.ramps![i].points.length ? { i, k: Number(m[2]) } : null;
}

/** The line a selected contour line, pad, path, driveway or road gives, or null. */
export function selectedLine(house: House, path: readonly (string | number)[] | null | undefined): P2[] | null {
  if (!path || path[0] !== 'site') return null;
  let pts: readonly (readonly number[])[] | null = null;
  if (path[1] === 'terrain' && path[2] === 'lines' && path.length === 4) {
    const l = house.site.terrain?.lines[Number(path[3])];
    if (l) pts = l.closed ? [...l.points, l.points[0]!] : l.points;
  } else if (path[1] === 'ramps' && path.length === 3) {
    pts = house.site.ramps?.[Number(path[2])]?.points ?? null;          // a ramp's centre line (#771)
  } else if (path[1] === 'features' && path.length === 3) {
    const f = house.site.features?.[Number(path[2])];
    if (f && (f.type === 'path' || f.type === 'driveway' || f.type === 'road')) pts = f.points;
  }
  return pts && pts.length >= 2 ? pts.map((p) => [p[0]!, p[1]!] as P2) : null;
}
