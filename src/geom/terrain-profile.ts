// A vertical profile of the site along a line (F2, #247): the natural and finished ground by distance, what the line crosses
// (paths, ramps, retaining walls, buildings) and the spot heights and contours near it as editable handles. Pure.
// Heights are absolute (site.grade + terrain). Handle ids are the terrain controls' uids: terrain.set-height {handle, z} moves one.
import type { Floor, House, P2 } from '../core/spec.ts';
import { slabUnder, buildupTotal } from '../core/buildup.ts';
import { clipAny, clipConvex, wallPoly } from '../export/section.ts';
import { footprint } from './site-features.ts';
import { siteSurface } from './cut-fill.ts';
import { ringToSite } from '../core/frame.ts';

export interface ProfileSample { s: number; x: number; y: number; natural: number; finished: number }
export type CrossingKind = 'path' | 'ramp' | 'retaining-wall' | 'building';
export interface ProfileCrossing {
  kind: CrossingKind; id: string; name: string;
  /** distance along the line where it starts and ends (equal for a wall) */
  from: number; to: number;
  /** surface height at from and to (path, ramp); the wall's high and low ground (retaining wall); the floor level (building) */
  z0: number; z1: number;
  /** retaining wall: the ground's height on each side (left, right looking along the wall) and its top. building: the foundation's underside. */
  sides?: [number, number]; bottom?: number; top?: number;
}
export interface ProfileHandle { id: string; kind: 'spot' | 'contour' | 'ramp'; name: string; distance: number; z: number; /** metres off the line */ offset: number }
export interface TerrainProfile { from: P2; to: P2; length: number; step: number; samples: ProfileSample[]; crossings: ProfileCrossing[]; handles: ProfileHandle[]; zMin: number; zMax: number }
export interface ProfileOptions { step?: number; tolerance?: number }

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The distance along leg a->a+d*L where it meets segment p-q, or null. */
function segHit(a: P2, d: P2, L: number, p: P2, q: P2): number | null {
  const rx = d[0] * L, ry = d[1] * L, sx = q[0] - p[0], sy = q[1] - p[1], den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((p[0] - a[0]) * sy - (p[1] - a[1]) * sx) / den, u = ((p[0] - a[0]) * ry - (p[1] - a[1]) * rx) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t * L : null;
}

export function terrainProfile(house: House, line: P2[], opts: ProfileOptions = {}): TerrainProfile {
  if (line.length < 2) throw new Error('a profile line needs two points');
  const step = Math.max(0.05, opts.step ?? 0.5), tol = opts.tolerance ?? 1.5, site = house.site, grade = site.grade;
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const length = cum[cum.length - 1];
  if (length < 1e-6) throw new Error('the profile line has no length');
  const at = (s: number): P2 => {
    let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
    const k = cum[i] - cum[i - 1] < 1e-12 ? 0 : (s - cum[i - 1]) / (cum[i] - cum[i - 1]);
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k];
  };
  const legs = line.slice(1).map((b, i) => {
    const a = line[i], l = cum[i + 1] - cum[i];
    return { a, b, l, off: cum[i], dir: [(b[0] - a[0]) / (l || 1), (b[1] - a[1]) / (l || 1)] as P2 };
  }).filter((g) => g.l > 1e-9);

  const finished = siteSurface(site), natural = siteSurface({ ...site, features: undefined });
  const crossings: ProfileCrossing[] = [];
  const zOn = (s: number) => { const p = at(s); return finished(p[0], p[1]); };
  const extra = new Set<number>([0, length]);
  const interval = (kind: CrossingKind, id: string, name: string, s0: number, s1: number, z: (s: number) => number = zOn) => {
    crossings.push({ kind, id, name, from: r3(s0), to: r3(s1), z0: r3(z(s0)), z1: r3(z(s1)) });
    extra.add(s0); extra.add(s1);
  };
  /** the parts of the line inside a polygon, as [s0, s1] along the whole line */
  const clipPoly = (poly: P2[], convex: boolean): [number, number][] => {
    const out: [number, number][] = [];
    for (const g of legs) {
      const ts = convex ? [clipConvex(g.a, g.b, poly)].filter((t): t is [number, number] => !!t) : clipAny(g.a, g.b, poly);
      for (const [t0, t1] of ts) out.push([g.off + t0 * g.l, g.off + t1 * g.l]);
    }
    return out;
  };

  for (const f of site.features ?? []) {
    if (f.type === 'path' || f.type === 'driveway' || f.type === 'road') {
      for (const poly of footprint(f) as P2[][]) for (const [s0, s1] of clipPoly(poly, true)) interval('path', f.uid, f.name, s0, s1);
    } else if (f.type === 'wall' && f.retain) {
      const pts = f.closed ? [...f.points, f.points[0]] : f.points, hit = new Set<number>();
      for (const g of legs) for (let k = 1; k < pts.length; k++) {
        const d = segHit(g.a, g.dir, g.l, pts[k - 1], pts[k]);
        if (d !== null) hit.add(r3(g.off + d));
      }
      const l = grade + f.retain.upper, r = grade + f.retain.lower;
      for (const s of [...hit].sort((p, q) => p - q)) {
        crossings.push({ kind: 'retaining-wall', id: f.uid, name: f.name, from: s, to: s, z0: r3(Math.max(l, r)), z1: r3(Math.min(l, r)), sides: [r3(l), r3(r)], top: r3(Math.max(l, r) + (f.height ?? 0)), bottom: r3(Math.min(l, r)) });
        extra.add(s);
      }
    }
  }
  for (const r of site.ramps ?? []) {
    for (let i = 0; i + 1 < r.points.length; i++) {
      const p = r.points[i], q = r.points[i + 1], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-6) continue;
      const u: P2 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len], n: P2 = [-u[1] * r.width / 2, u[0] * r.width / 2];
      const strip: P2[] = [[p[0] - n[0], p[1] - n[1]], [q[0] - n[0], q[1] - n[1]], [q[0] + n[0], q[1] + n[1]], [p[0] + n[0], p[1] + n[1]]];
      const zAt = (s: number) => { const x = at(s), k = Math.min(1, Math.max(0, ((x[0] - p[0]) * u[0] + (x[1] - p[1]) * u[1]) / len)); return grade + r.levels[i] + (r.levels[i + 1] - r.levels[i]) * k; };
      for (const [s0, s1] of clipPoly(strip, true)) interval('ramp', r.uid, r.name, s0, s1, zAt);
    }
  }
  // buildings: the lowest floor of each stack, where the line passes through its walls and rooms
  const lowest = new Map<string, Floor>();
  for (const f of house.floors) { const k = f.building ?? '', m = lowest.get(k); if (!m || f.z < m.z) lowest.set(k, f); }
  for (const [k, f] of lowest) {
    const ivs: [number, number][] = [];
    for (const w of f.walls) ivs.push(...clipPoly(ringToSite(f.frame, wallPoly(w)) as P2[], true));
    for (const r of f.rooms) {
      const polys: P2[][] = r.points ? [r.points as P2[]] : r.rects.map((q) => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]] as P2[]);
      for (const p of polys) ivs.push(...clipPoly(ringToSite(f.frame, p) as P2[], false));
    }
    ivs.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const iv of ivs) { const l = merged[merged.length - 1]; if (l && iv[0] <= l[1] + 0.02) l[1] = Math.max(l[1], iv[1]); else merged.push([iv[0], iv[1]]); }
    const under = slabUnder(house, f);
    const t = Math.max(0.01, under ? under.thickness : f.buildup?.length ? buildupTotal(f.buildup) : 0.15);
    for (const [s0, s1] of merged) {
      crossings.push({ kind: 'building', id: f.id, name: k || f.id, from: r3(s0), to: r3(s1), z0: r3(f.z), z1: r3(f.z), bottom: r3(f.z - t) });
      extra.add(s0); extra.add(s1);
    }
  }
  crossings.sort((a, b) => a.from - b.from || a.to - b.to);

  // spot heights and contours near the line
  const handles: ProfileHandle[] = [];
  const near = (p: P2): { s: number; d: number } => {
    let best = { s: 0, d: Infinity };
    for (const g of legs) {
      const t = Math.min(g.l, Math.max(0, (p[0] - g.a[0]) * g.dir[0] + (p[1] - g.a[1]) * g.dir[1]));
      const d = Math.hypot(g.a[0] + g.dir[0] * t - p[0], g.a[1] + g.dir[1] * t - p[1]);
      if (d < best.d) best = { s: g.off + t, d };
    }
    return best;
  };
  const t = site.terrain;
  for (const p of t?.points ?? []) {
    const o = near(p.at);
    if (o.d <= tol) handles.push({ id: p.uid, kind: 'spot', name: p.name, distance: r3(o.s), z: r3(grade + p.h), offset: r3(o.d) });
  }
  for (const l of t?.lines ?? []) {
    if (l.derived) continue;
    const ring = l.closed ? [...l.points, l.points[0]] : l.points, found: number[] = [];
    for (const g of legs) for (let k = 1; k < ring.length; k++) { const d = segHit(g.a, g.dir, g.l, ring[k - 1], ring[k]); if (d !== null) found.push(g.off + d); }
    found.sort((a, b) => a - b);
    const keep = found.filter((s, i) => i === 0 || s - found[i - 1] > 1e-6);
    for (const s of keep) handles.push({ id: l.uid, kind: 'contour', name: l.name, distance: r3(s), z: r3(grade + l.h), offset: 0 });
    for (const v of l.points) {
      const o = near(v);
      if (o.d <= tol && !keep.some((s) => Math.abs(s - o.s) < 0.3)) handles.push({ id: l.uid, kind: 'contour', name: l.name, distance: r3(o.s), z: r3(grade + l.h), offset: r3(o.d) });
    }
  }
  // a ramp's points near the line (#771): its level there, "<uid>#<point>"
  for (const r of site.ramps ?? []) r.points.forEach((v, k) => {
    const o = near(v);
    if (o.d <= tol) handles.push({ id: `${r.uid}#${k}`, kind: 'ramp', name: `${r.name} · ${k + 1}`, distance: r3(o.s), z: r3(grade + (r.levels[k] ?? 0)), offset: r3(o.d) });
  });
  handles.sort((a, b) => a.distance - b.distance);

  const ss = new Set<number>(extra);
  for (let s = 0; s < length; s += step) ss.add(r3(s));
  const samples: ProfileSample[] = [...ss].filter((s) => s >= 0 && s <= length + 1e-9).sort((a, b) => a - b).filter((s, i, a) => i === 0 || s - a[i - 1] > 1e-6).map((s) => {
    const p = at(s);
    return { s: r3(s), x: r3(p[0]), y: r3(p[1]), natural: r3(natural(p[0], p[1])), finished: r3(finished(p[0], p[1])) };
  });
  const zs = [...samples.flatMap((s) => [s.natural, s.finished]), ...crossings.flatMap((c) => [c.z0, c.z1, c.bottom ?? c.z0, c.top ?? c.z0]), ...handles.map((h) => h.z)];
  return { from: line[0], to: line[line.length - 1], length: r3(length), step, samples, crossings, handles, zMin: Math.min(...zs), zMax: Math.max(...zs) };
}
