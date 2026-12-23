// The short film of a house (#404): timing and camera paths. Pure (no three.js, no DOM). House coordinates
// (x east, y north, z up, metres).
//   Tour: the saved views in list order. Each view is flown to in `travel` seconds and held `hold` seconds. A view
//   on another floor than the one before is cut to, never flown to (nor is one with `travel: 0`).
//   Turntable: one full orbit round the house at a constant speed.
import type { ViewCamera } from '../viewer/contract.ts';
import { tweenCamera } from '../viewer/view-tween.ts';
import { t } from './i18n.ts';

export const DEFAULT_TRAVEL = 3;
export const DEFAULT_HOLD = 1;
/** A view that is cut to stays at least this long, so it is seen. */
export const MIN_CUT_HOLD = 1;
export const TURNTABLE_SECONDS = 24;
export const TURNTABLE_ELEVATION = 30;
/** The longest video that can be recorded. */
export const MAX_VIDEO_SECONDS = 120;

export interface Shot { camera: ViewCamera; floor?: string; travel?: number; hold?: number }
export interface Leg { start: number; end: number; from: number; to: number }
export interface TourPlan { shots: readonly Shot[]; legs: Leg[]; duration: number }

/** Views on different floors (both naming one) are not flown between: the camera would pass through walls. */
export function cuts(a: Shot, b: Shot): boolean {
  return (b.travel ?? DEFAULT_TRAVEL) <= 0 || (a.floor !== undefined && b.floor !== undefined && a.floor !== b.floor);
}

export function planTour(shots: readonly Shot[]): TourPlan {
  const legs: Leg[] = [];
  let at = 0;
  const add = (seconds: number, from: number, to: number) => { if (seconds > 0) { legs.push({ start: at, end: at + seconds, from, to }); at += seconds; } };
  shots.forEach((shot, i) => {
    const cut = i > 0 && cuts(shots[i - 1]!, shot);
    if (i > 0 && !cut) add(shot.travel ?? DEFAULT_TRAVEL, i - 1, i);
    const next = shots[i + 1];
    const brief = cut || (i === 0 && !!next && cuts(shot, next));
    add(Math.max(shot.hold ?? DEFAULT_HOLD, brief ? MIN_CUT_HOLD : 0), i, i);
  });
  return { shots, legs, duration: at };
}

/** The camera at `t` seconds, and which view's floor and walls show (a move switches them halfway). */
export function tourAt(plan: TourPlan, t: number): { camera: ViewCamera; shot: number } {
  const leg = plan.legs.find((l) => t < l.end) ?? plan.legs[plan.legs.length - 1];
  if (!leg) return { camera: plan.shots[0]!.camera, shot: 0 };
  const a = plan.shots[leg.from]!.camera, b = plan.shots[leg.to]!.camera;
  if (leg.from === leg.to) return { camera: a, shot: leg.from };
  const p = Math.min(1, Math.max(0, (t - leg.start) / (leg.end - leg.start)));
  return { camera: tweenCamera(a, b, p), shot: p < 0.5 ? leg.from : leg.to };
}

/** A plan (orthographic) view as the 3D camera that shows the same height from straight above, north up. */
export function fromAbove(c: ViewCamera, fov: number): ViewCamera {
  if (c.ortho === undefined) return c;
  const [x, y, z] = c.target, d = c.ortho / 2 / Math.tan((fov * Math.PI) / 360);
  return { target: [x, y, z], position: [x, y - d * 0.001, z + d], fov };
}

export interface Orbit { centre: [number, number, number]; distance: number; azimuth: number; elevation: number; fov: number }

/** The distance at which a box (house coordinates) stays in view all the way round. */
export function orbitDistance(min: readonly number[], max: readonly number[], fov: number, aspect: number, elevation = TURNTABLE_ELEVATION): number {
  const half = [0, 1, 2].map((i) => (max[i]! - min[i]!) / 2) as [number, number, number];
  const el = (elevation * Math.PI) / 180, tan = Math.tan((fov * Math.PI) / 360);
  let distance = 2;
  for (let deg = 0; deg < 360; deg += 5) {
    const az = (deg * Math.PI) / 180;
    const back = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
    const right = [Math.cos(az), -Math.sin(az), 0];
    const up = [-Math.sin(az) * Math.sin(el), -Math.cos(az) * Math.sin(el), Math.cos(el)];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const p = [sx * half[0], sy * half[1], sz * half[2]];
      const dot = (v: number[]) => p[0]! * v[0]! + p[1]! * v[1]! + p[2]! * v[2]!;
      distance = Math.max(distance, dot(back) + (1.1 * Math.max(Math.abs(dot(right)) / aspect, Math.abs(dot(up)))) / tan);
    }
  }
  return distance;
}

/** The turntable at fraction `p` (0..1) of its round. The azimuth is in radians clockwise from north. */
export function turntableAt(o: Orbit, p: number): ViewCamera {
  const az = o.azimuth + p * 2 * Math.PI, el = (o.elevation * Math.PI) / 180, flat = Math.cos(el) * o.distance;
  const [x, y, z] = o.centre;
  return { target: [x, y, z], position: [x + Math.sin(az) * flat, y + Math.cos(az) * flat, z + Math.sin(el) * o.distance], fov: o.fov };
}

/** 0:07, 1:30 */
export function clock(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function tooLong(seconds: number): string {
  return seconds > MAX_VIDEO_SECONDS
    ? t('This is {length} long; a video can be up to {max}. Shorten the times or remove views.', { length: clock(seconds), max: clock(MAX_VIDEO_SECONDS) }) : '';
}

const TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.4d0028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/** The type to record: MP4 where the browser can, else WebM; null: it cannot record. */
export function videoType(supported: (type: string) => boolean): string | null {
  return TYPES.find(supported) ?? null;
}

export function videoName(house: string, kind: string, type: string): string {
  const base = house.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'house';
  return `${base}-${kind}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
}
