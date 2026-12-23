// Sun study (H6, #265): for each window, how many hours a day direct sun can reach it. A window is lit when the
// sun is above the horizon, in front of the facade's outward normal, and a ray from the window to the sun misses
// the house's own walls (boxes). Not yet: roofs, terrain, neighbours, terrace shade, weather.
import type { House, Wall, Floor } from './spec.ts';
import { sunPosition, sunTimes, sunVector } from './solar.ts';

export interface Place { latitude: number; longitude: number; north: number; tz: number }
export interface WindowSun {
  id: string; floor: string; wall: string; facing: string; bearing: number;
  hours: number; first: string | null; last: string | null; unobstructedHours: number;
}
export interface DayStudy { date: string; sunrise: string | null; sunset: string | null; state: string; windows: WindowSun[] }

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (b: number) => COMPASS[Math.round(((b % 360) + 360) % 360 / 45) % 8];

type Box = [number, number, number, number, number, number];   // x0 y0 z0 x1 y1 z1

/** A wall's outward normal in house axes, and the centre of an opening on its outer face. */
export function wallFrame(w: Wall, box: [number, number, number, number]) {
  const [x0, y0, x1, y1] = w.rect;
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  if (w.angle != null && w.origin && w.length != null) {
    const th = (w.thickness ?? 0.2), a = w.angle * Math.PI / 180;
    const u: [number, number] = [Math.cos(a), Math.sin(a)];
    let n: [number, number] = [-u[1], u[0]];
    const mx = w.origin[0] + u[0] * w.length / 2, my = w.origin[1] + u[1] * w.length / 2;
    if (w.out === 'n') n = [0, 1]; else if (w.out === 's') n = [0, -1]; else if (w.out === 'e') n = [1, 0]; else if (w.out === 'w') n = [-1, 0];
    else if ((mx - cx) * n[0] + (my - cy) * n[1] < 0) n = [-n[0], -n[1]];
    return { n, at: (s: number): [number, number] => [w.origin![0] + u[0] * s + n[0] * (th / 2 + 0.05), w.origin![1] + u[1] * s + n[1] * (th / 2 + 0.05)] };
  }
  if (w.horiz) {
    const side = w.out ?? ((y0 + y1) / 2 > cy ? 'n' : 's'), up = side === 'n';
    return { n: [0, up ? 1 : -1] as [number, number], at: (s: number): [number, number] => [s, up ? y1 + 0.05 : y0 - 0.05] };
  }
  const side = w.out ?? ((x0 + x1) / 2 > cx ? 'e' : 'w'), east = side === 'e';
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

function wallBoxes(h: House): Box[] {
  const out: Box[] = [];
  for (const f of h.floors) for (const w of f.walls) {
    if (w.angle != null) continue;       // angled walls: only their bounding box, which over-shades; skipped
    out.push([w.rect[0], w.rect[1], f.z, w.rect[2], w.rect[3], f.z + f.height]);
  }
  return out;
}

export function houseBox(f: Floor): [number, number, number, number] {
  const ws = f.walls.length ? f.walls : [];
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const w of ws) b = [Math.min(b[0], w.rect[0]), Math.min(b[1], w.rect[1]), Math.max(b[2], w.rect[2]), Math.max(b[3], w.rect[3])];
  return b;
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(Math.round(min % 60) % 60)}`;

/** `date` is YYYY-MM-DD in local time at UTC offset place.tz hours; samples every `step` minutes. */
export function studyDay(h: House, date: string, place: Place, step = 10): DayStudy {
  const [Y, M, D] = date.split('-').map(Number);
  const localMidnightUtc = Date.UTC(Y, M - 1, D) - place.tz * 3600000;
  const times = sunTimes(new Date(localMidnightUtc), place.latitude, place.longitude);
  const local = (d: Date | null) => d ? hhmm((d.getTime() - localMidnightUtc) / 60000) : null;
  const boxes = wallBoxes(h);
  const samples: { m: number; v: [number, number, number] }[] = [];
  for (let m = 0; m < 1440; m += step) {
    const pos = sunPosition(new Date(localMidnightUtc + m * 60000), place.latitude, place.longitude);
    if (pos.elevation > 0) samples.push({ m, v: sunVector(pos, place.north) });
  }
  const windows: WindowSun[] = [];
  for (const f of h.floors) {
    const box = houseBox(f);
    f.walls.forEach((w, wi) => {
      if (!w.outer) return;
      const fr = wallFrame(w, box);
      const bearing = (((Math.atan2(fr.n[0], fr.n[1]) * 180 / Math.PI) + place.north) % 360 + 360) % 360;
      w.ops.forEach((o, oi) => {
        if (o.kind !== 'window') return;
        const [px, py] = fr.at((o.a + o.b) / 2);
        const z = f.z + ((o.sill ?? f.sill) + (o.head ?? f.head)) / 2;
        let lit = 0, free = 0, first = -1, last = -1;
        for (const s of samples) {
          if (s.v[0] * fr.n[0] + s.v[1] * fr.n[1] <= 0.02) continue;
          free++;
          if (boxes.some(b => hits([px, py, z], s.v, b))) continue;
          lit++; if (first < 0) first = s.m; last = s.m + step;
        }
        windows.push({ id: `${f.id}.walls[${wi}].ops[${oi}]`, floor: f.id, wall: w.src, facing: compass(bearing), bearing: Math.round(bearing),
          hours: +(lit * step / 60).toFixed(2), first: first < 0 ? null : hhmm(first), last: last < 0 ? null : hhmm(last), unobstructedHours: +(free * step / 60).toFixed(2) });
      });
    });
  }
  return { date, sunrise: local(times.sunrise), sunset: local(times.sunset), state: times.state, windows };
}

export function defaultDates(year: number): string[] { return [`${year}-03-20`, `${year}-06-21`, `${year}-09-22`, `${year}-12-21`]; }
