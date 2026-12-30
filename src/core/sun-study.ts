// Sun study (H6, #265): for each window, how many hours a day direct sun can reach it. A window is lit when the
// sun is above the horizon, in front of the facade's outward normal, and a ray from the window to the sun misses
// the house's own walls (boxes, angled ones turned) and its roofs' slopes. Not yet: gable triangles, balconies,
// terrain, neighbours, terrace shade, weather. Trees and hedges: only for beds and lawns (garden-sun.ts).
import type { House, Wall, Floor, P2 } from './spec.ts';
import { houseParapets } from '../geom/parapet.ts';
import { sunPosition, sunTimes, sunVector, zonedMinutes, zonedTime, type Zone } from './solar.ts';
import { roofFaces } from '../geom/roof.ts';
import { zAt, type Face } from '../geom/roof-faces.ts';
import { dirToOwn, dirToSite, frameKey, toOwn, toSite, type SiteFrame } from './frame.ts';
import { COMPASS as SIDE_DIRS, outerSide, outwardNormal, type Sided } from '../geom/outer-side.ts';
import { wallHeight } from './wall-top.ts';
import { withinShade } from '../geom/within.ts';
import { gridAt, type TerrainGrid } from '../geom/terrain-mesh.ts';
import type { ContextBuilding } from './geo.ts';

export interface Place { latitude: number; longitude: number; north: number; tz: Zone }
export interface WindowSun {
  id: string; floor: string; wall: string; facing: string; bearing: number; room: string | null;
  hours: number; first: string | null; last: string | null; unobstructedHours: number;
  /** Each unbroken stretch of sun, [from, to]; `first` and `last` alone would hide the shade between two (#737). */
  spells: [string, string][];
}
export interface DayStudy { date: string; sunrise: string | null; sunset: string | null; state: string; windows: WindowSun[] }

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (b: number) => COMPASS[Math.round(((b % 360) + 360) % 360 / 45) % 8];

type Box = [number, number, number, number, number, number];   // x0 y0 z0 x1 y1 z1

/** A wall's outward normal in house axes, and the centre of an opening on its outer face. */
export function wallFrame(w: Wall, floor: Sided) {
  const [x0, y0, x1, y1] = w.rect;
  if (w.angle != null && w.origin && w.length != null) {
    const th = (w.thickness ?? 0.2), a = w.angle * Math.PI / 180;
    const u: [number, number] = [Math.cos(a), Math.sin(a)];
    const n: [number, number] = w.out ? [...SIDE_DIRS[w.out]] as [number, number] : outwardNormal(floor, w) as [number, number];
    return { n, at: (s: number): [number, number] => [w.origin![0] + u[0] * s + n[0] * (th / 2 + 0.05), w.origin![1] + u[1] * s + n[1] * (th / 2 + 0.05)] };
  }
  const side = outerSide(floor, w);
  if (w.horiz) {
    const up = side === 'n';
    return { n: [0, up ? 1 : -1] as [number, number], at: (s: number): [number, number] => [s, up ? y1 + 0.05 : y0 - 0.05] };
  }
  const east = side === 'e';
  return { n: [east ? 1 : -1, 0] as [number, number], at: (s: number): [number, number] => [east ? x1 + 0.05 : x0 - 0.05, s] };
}

function hits(o: [number, number, number], d: [number, number, number], b: Box): boolean {
  let t0 = 0, t1 = 1e4;
  for (let i = 0; i < 3; i++) {
    const lo = b[i], hi = b[i + 3];
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo || o[i] > hi) return false; continue; }
    let a = (lo - o[i]) / d[i], c = (hi - o[i]) / d[i];
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    if (t0 > t1) return false;
  }
  return true;
}

/** The ray from `o` towards `d` against a wall: an angled wall is tested in its own frame (along, across). */
export function wallHits(o: [number, number, number], d: [number, number, number], w: Wall, z0: number, z1: number): boolean {
  if (w.angle == null || !w.origin || w.length == null) return hits(o, d, [w.rect[0], w.rect[1], z0, w.rect[2], w.rect[3], z1]);
  const a = w.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), half = (w.thickness ?? 0.2) / 2;
  const x = o[0] - w.origin[0], y = o[1] - w.origin[1];
  return hits([x * c + y * s, y * c - x * s, o[2]], [d[0] * c + d[1] * s, d[1] * c - d[0] * s, d[2]], [0, -half, z0, w.length, half, z1]);
}

export function inPoly(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

/** Does the ray cross a roof slope? */
export function roofHits(o: [number, number, number], d: [number, number, number], f: Face): boolean {
  const den = d[2] - f.plane.a * d[0] - f.plane.b * d[1];
  if (Math.abs(den) < 1e-9) return false;
  const t = (zAt(f.plane, o[0], o[1]) - o[2]) / den;
  return t > 0.01 && inPoly(o[0] + d[0] * t, o[1] + d[1] * t, f.poly);
}

/** The room a point lies in, or null. */
export function roomAt(f: Floor, p: P2): string | null {
  return f.rooms.find((r) => r.points ? inPoly(p[0], p[1], r.points) : r.rects.some(([x0, y0, x1, y1]) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1))?.name ?? null;
}

export function houseBox(f: Floor): [number, number, number, number] {
  // the outer walls say where the house is (a free-standing wall in the yard must not turn a facade round)
  const outer = f.walls.filter((w) => w.outer), ws = outer.length ? outer : f.walls;
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const w of ws) b = [Math.min(b[0], w.rect[0]), Math.min(b[1], w.rect[1]), Math.max(b[2], w.rect[2]), Math.max(b[3], w.rect[3])];
  return b;
}

/** A parapet's stretch as a wall at an angle: from the middle of one end to the middle of the other. */
function standing([a, b, c, d]: P2[]): Wall {
  const t = Math.abs((b![0] - a![0]) * (d![1] - a![1]) - (b![1] - a![1]) * (d![0] - a![0])) / (Math.hypot(b![0] - a![0], b![1] - a![1]) || 1);
  const p: P2 = [(a![0] + d![0]) / 2, (a![1] + d![1]) / 2], q: P2 = [(b![0] + c![0]) / 2, (b![1] + c![1]) / 2];
  return { origin: p, length: Math.hypot(q[0] - p[0], q[1] - p[1]), angle: Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI, thickness: t } as Wall;
}

type V3 = [number, number, number];
/** Does a wall or a roof stand in the way of the ray from `o` along `d` (both on the site)? A turned building is
 *  tested in its own coordinates (#603): the ray is turned, not the walls. `top`: a wall's top (z absolute) when it is not
 *  its floor's ceiling, as for what lies on a roof whose slope comes down below that (core/solar-yield.ts). */
export function shadowTest(h: House, top?: (w: Wall, f: Floor) => number): (o: V3, d: V3) => boolean {
  const groups = new Map<string, { frame?: SiteFrame; walls: { w: Wall; z0: number; z1: number }[]; faces: Face[] }>();
  const of = (frame?: SiteFrame) => { const k = frameKey({ frame }); return groups.get(k) ?? groups.set(k, { frame, walls: [], faces: [] }).get(k)!; };
  for (const f of h.floors) for (const w of f.walls) of(f.frame).walls.push({ w, z0: f.z, z1: top ? top(w, f) : f.z + wallHeight(w, f) });
  for (const r of roofFaces(h)) of(r.frame).faces.push(r);
  for (const p of houseParapets(h)) for (const s of p.solids) if (s.kind === 'wall') of(s.frame).walls.push({ w: standing(s.poly), z0: s.z0, z1: s.z1 });   // (#881)
  const all = [...groups.values()], building = withinShade(h);      // the apartment house round it (#917)
  return (o, d) => !!building?.(o, d) || all.some((g) => {
    const p: V3 = g.frame ? [...toOwn(g.frame, o), o[2]] : o, v: V3 = g.frame ? [...dirToOwn(g.frame, d), d[2]] : d;
    return g.walls.some((b) => wallHits(p, v, b.w, b.z0, b.z1)) || g.faces.some((r) => roofHits(p, v, r));
  });
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => { const m = Math.round(min); return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; };

/** `date` is YYYY-MM-DD in the local time of place.tz (a zone name or a UTC offset in hours); samples every
 *  `step` minutes of real time, so a day on which the clocks change is 23 or 25 hours long. */
export function studyDay(h: House, date: string, place: Place, step = 10): DayStudy {
  const start = zonedTime(date, 0, place.tz), end = zonedTime(date, 1440, place.tz);
  const times = sunTimes(new Date(start), place.latitude, place.longitude);
  const clock = (t: number) => hhmm(zonedMinutes(t, place.tz));
  const shaded = shadowTest(h);
  const samples: { t: number; v: [number, number, number] }[] = [];
  for (let t = start; t < end; t += step * 60000) {
    const pos = sunPosition(new Date(t), place.latitude, place.longitude);
    if (pos.elevation > 0) samples.push({ t, v: sunVector(pos, place.north) });
  }
  const windows: WindowSun[] = [];
  for (const f of h.floors) {
    f.walls.forEach((w, wi) => {
      if (!w.outer) return;
      const fr = wallFrame(w, f), n = dirToSite(f.frame, fr.n);
      const bearing = (((Math.atan2(n[0], n[1]) * 180 / Math.PI) + place.north) % 360 + 360) % 360;
      w.ops.forEach((o, oi) => {
        if (o.kind !== 'window') return;
        const [px, py] = fr.at((o.a + o.b) / 2), [sx, sy] = toSite(f.frame, [px, py]);
        const z = f.z + ((o.sill ?? f.sill) + (o.head ?? f.head)) / 2;
        let lit = 0, free = 0, first = -1, last = -1;
        const spells: [number, number][] = [];
        for (const s of samples) {
          if (s.v[0] * n[0] + s.v[1] * n[1] <= 0.02) continue;
          free++;
          if (shaded([sx, sy, z], s.v)) continue;
          lit++; if (first < 0) first = s.t; last = s.t + step * 60000;
          const run = spells[spells.length - 1];
          if (run && run[1] === s.t) run[1] = last; else spells.push([s.t, last]);
        }
        windows.push({ id: `${f.id}.walls[${wi}].ops[${oi}]`, floor: f.id, wall: w.src, facing: compass(bearing), bearing: Math.round(bearing),
          room: roomAt(f, [px - fr.n[0] * ((w.thickness ?? 0.3) + 0.3), py - fr.n[1] * ((w.thickness ?? 0.3) + 0.3)]),
          hours: +(lit * step / 60).toFixed(2), first: first < 0 ? null : clock(first), last: last < 0 ? null : clock(last), unobstructedHours: +(free * step / 60).toFixed(2),
          spells: spells.map(([a, b]) => [clock(a), clock(b)]) });
      });
    });
  }
  return { date, sunrise: times.sunrise && clock(times.sunrise.getTime()), sunset: times.sunset && clock(times.sunset.getTime()), state: times.state, windows };
}

export function defaultDates(year: number): string[] { return [`${year}-03-20`, `${year}-06-21`, `${year}-09-22`, `${year}-12-21`]; }

/** The ray from `o` along `d` against a neighbour: a prism of its footprint from the ground (`base`) to `base + h`. */
export function prismHits(o: V3, d: V3, b: ContextBuilding, base: number): boolean {
  const top = base + b.h;
  if (o[2] >= top && d[2] >= 0) return false;
  const p = b.p;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const ax = p[j][0], ay = p[j][1], ex = p[i][0] - ax, ey = p[i][1] - ay;
    const den = d[0] * ey - d[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const qx = ax - o[0], qy = ay - o[1];
    const t = (qx * ey - qy * ex) / den, s = (qx * d[1] - qy * d[0]) / den;
    if (t <= 0.01 || s < 0 || s > 1) continue;
    const z = o[2] + d[2] * t;
    if (z <= top && z >= base) return true;
  }
  return false;
}

/** Does the ray dip under the ground before it leaves the terrain's grid? */
export function terrainHits(o: V3, d: V3, g: TerrainGrid): boolean {
  const flat = Math.hypot(d[0], d[1]);
  if (flat < 1e-6) return false;
  const x1 = g.x0 + (g.nx - 1) * g.step, y1 = g.y0 + (g.ny - 1) * g.step;
  const dt = g.step / flat;
  for (let t = Math.max(dt, 0.3); ; t += dt) {
    const x = o[0] + d[0] * t, y = o[1] + d[1] * t;
    if (x < g.x0 || x > x1 || y < g.y0 || y > y1) return false;
    if (o[2] + d[2] * t < gridAt(g, x, y) - 0.05) return true;
  }
}
