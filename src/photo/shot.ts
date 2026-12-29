// Where the photographer stands and where the sun is (#823). Pure; house metres, z up.
import { sunPosition, sunVector, zonedTime } from '../core/solar.ts';
import type { V3 } from '../geom/mesh.ts';
import { frameBox, orbitPosition } from '../viewer/profiles.ts';
import type { Gathered, TreeSpot } from './scene.ts';
import type { Panorama } from './sky.ts';

export interface Camera { position: V3; target: V3; fov: number }
const EYE = 1.6, FOV = 38;

/** The ground's height at a point, or null where there is none. */
export function groundUnder(g: Gathered): (x: number, y: number) => number | null {
  const cell = 4, grid = new Map<string, number[][]>();
  for (const p of g.pieces) if (p.ground) for (let i = 0; i + 8 < p.pos.length; i += 9) {
    const t = p.pos.slice(i, i + 9), xs = [t[0]!, t[3]!, t[6]!], ys = [t[1]!, t[4]!, t[7]!];
    for (let x = Math.floor(Math.min(...xs) / cell); x <= Math.floor(Math.max(...xs) / cell); x++) for (let y = Math.floor(Math.min(...ys) / cell); y <= Math.floor(Math.max(...ys) / cell); y++) { const k = `${x},${y}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(t); }
  }
  return (x, y) => {
    let best: number | null = null;
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of (grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? []) as [number, number, number, number, number, number, number, number, number][]) {
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-9) continue;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, w = 1 - u - v;
      if (u >= -1e-6 && v >= -1e-6 && w >= -1e-6) { const z = u * az + v * bz + w * cz; if (best === null || z > best) best = z; }
    }
    return best;
  };
}

/** Trees the photographer would stand in or right behind: they are left out of the picture. */
export const inTheWay = (g: Gathered, eye: V3): Set<TreeSpot> => new Set(g.trees.filter((t) => Math.hypot(t.at[0] - eye[0], t.at[1] - eye[1]) < t.radius + 2.5 && eye[2] < t.at[2] + t.height + 1));

/** How much of what is to be seen is hidden from here, 0 to 1: by trees and by the ground. */
export function hidden(g: Gathered, eye: V3, { min, max }: { min: V3; max: V3 }, height: (x: number, y: number) => number | null): number {
  const left = inTheWay(g, eye), look: V3[] = [];
  for (const u of [0.1, 0.5, 0.9]) for (const v of [0.1, 0.5, 0.9]) for (const w of [0.25, 0.75]) look.push([min[0] + (max[0] - min[0]) * u, min[1] + (max[1] - min[1]) * v, min[2] + (max[2] - min[2]) * w]);
  let n = 0;
  for (const p of look) {
    let shut = 0;
    for (let k = 1; k < 24 && !shut; k++) {
      const s = k / 25, q = [0, 1, 2].map((c) => eye[c]! + (p[c]! - eye[c]!) * s) as V3;
      if (q[0] > min[0] && q[0] < max[0] && q[1] > min[1] && q[1] < max[1]) break;          // at the house itself
      if ((height(q[0], q[1]) ?? -Infinity) > q[2]) shut = 1;
    }
    const dx = p[0] - eye[0], dy = p[1] - eye[1], len = dx * dx + dy * dy || 1;
    for (const t of g.trees) {
      if (shut || left.has(t)) continue;
      const s = ((t.at[0] - eye[0]) * dx + (t.at[1] - eye[1]) * dy) / len; if (s <= 0 || s >= 1) continue;
      const off = Math.hypot(eye[0] + dx * s - t.at[0], eye[1] + dy * s - t.at[1]), z = eye[2] + (p[2] - eye[2]) * s - t.at[2];
      if (off < t.radius * 0.8 && z < t.height && z > t.height * (t.kind === 'pine' ? 0.35 : 0.1)) shut = 0.8;
    }
    n += shut;
  }
  return n / look.length;
}

/** A photo of the whole house from where it shows best (`stuck`: and where one can see from): a little above eye height, from the south-west when nothing is in the way. */
export function findView(g: Gathered, aspect: number, box: { min: V3; max: V3 } = g, stuck?: (eye: V3) => boolean): Camera {
  const height = groundUnder(g);
  let best: Camera | null = null, least = Infinity;
  for (let azimuth = 0; azimuth < 360; azimuth += 15) for (const polar of [82, 74]) {
    const o = frameBox(box.min, box.max, aspect, { azimuth, polar, fov: FOV, margin: 0.12 }), eye = orbitPosition(o), floor = height(eye[0], eye[1]);
    if (floor !== null) eye[2] = Math.max(eye[2], floor + EYE);
    const away = Math.abs(((azimuth - 205 + 540) % 360) - 180) / 180, cost = hidden(g, eye, box, height) + away * 0.35 + (polar === 74 ? 0.04 : 0) + (floor === null && g.plot ? 0.05 : 0);
    if (cost < least && !stuck?.(eye)) { least = cost; best = { position: eye, target: o.target, fov: FOV }; }
  }
  return best ?? findView(g, aspect, box);            // stuck all round: as if nobody had asked
}

export interface Sun { towards: V3; elevation: number }
/** The sun that suits a view: over the photographer's shoulder, in the middle of a summer afternoon. */
export function goodSun(c: Camera): Sun {
  const back = Math.atan2(c.position[0] - c.target[0], c.position[1] - c.target[1]), az = back + 55 * Math.PI / 180, el = 38 * Math.PI / 180;
  return { towards: [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)], elevation: 38 };
}
/** Below this the sky of these photos, a day with some clouds, is no longer true. */
export const LOWEST = 8;
export function realSun(date: string, minutes: number, place: { latitude: number; longitude: number; north: number; zone: string | number }): Sun {
  const p = sunPosition(new Date(zonedTime(date, minutes, place.zone)), place.latitude, place.longitude);
  return { towards: sunVector(p, place.north), elevation: p.elevation };
}

/** Sunlight at another height than when the sky was photographed: weaker and warmer the lower it stands. */
export function sunlight(beam: readonly number[], from: number, to: number): V3 {
  const air = (deg: number) => 1 / Math.sin(Math.max(3, deg) * Math.PI / 180);
  return [0.1, 0.16, 0.28].map((k, c) => beam[c]! * Math.exp(-k * (air(to) - air(from)))) as V3;
}

/** The sky turned about up, so its bright part is where the sun is. `turn` in radians, from +z towards +x (y up). */
export function turnSky(dome: Panorama, turn: number): Panorama {
  const { width: w, height: h } = dome, by = ((Math.round(turn / (2 * Math.PI) * w) % w) + w) % w, rgb = new Float32Array(dome.rgb.length);
  for (let y = 0; y < h; y++) { const row = dome.rgb.subarray(y * w * 3, (y + 1) * w * 3); rgb.set(row.subarray((w - by) * 3), y * w * 3); rgb.set(row.subarray(0, (w - by) * 3), (y * w + by) * 3); }
  return { width: w, height: h, rgb };
}
