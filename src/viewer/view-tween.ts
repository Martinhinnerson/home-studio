// Saved views in motion (#258, G3): pure maths, no three.js and no DOM, so tests and the CLI run it directly.
// The camera moves by its orbit around the target: the target moves in a straight line, the direction from target to
// camera turns by the shortest arc (slerp, never through a flip) and the distance eases between the two. Floor,
// cutaway, layers and building are not blended: they switch at the halfway point of a move.

import type { SavedView, ViewCamera, Waypoint } from './contract.ts';

type V3 = [number, number, number];

/** Eases in and out: 0 at 0, 1 at 1, never going backwards. */
export const ease = (t: number): number => { const x = t <= 0 ? 0 : t >= 1 ? 1 : t; return x * x * (3 - 2 * x); };

/** How long a move takes: 0 when the user asked for reduced motion (or nothing), else the request (ms, finite, >= 0). */
export function transitionMs(requested: number | undefined, reducedMotion: boolean): number {
  if (reducedMotion || !Number.isFinite(requested) || (requested as number) <= 0) return 0;
  return requested as number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Unit vector turned from a to b by fraction t along the shortest arc. Opposite vectors turn about the vertical axis. */
export function slerp(a: V3, b: V3, t: number): V3 {
  const d = Math.min(1, Math.max(-1, dot(a, b)));
  if (d > 0.9995) { const v = lerp3(a, b, t), l = len(v) || 1; return scale(v, 1 / l); }
  let axis: V3;
  if (d < -0.9995) axis = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];     // any perpendicular: a half turn has no shortest arc
  else axis = [0, 0, 0];
  const th = Math.acos(d);
  if (d < -0.9995) {
    // rotate a about `axis` (perpendicular part) by t*pi
    const p: V3 = [axis[1] * a[2] - axis[2] * a[1], axis[2] * a[0] - axis[0] * a[2], axis[0] * a[1] - axis[1] * a[0]];
    const pl = len(p) || 1, u = scale(p, 1 / pl), ang = Math.PI * t;
    return add(scale(a, Math.cos(ang)), scale(u, Math.sin(ang)));
  }
  const s = Math.sin(th);
  return add(scale(a, Math.sin((1 - t) * th) / s), scale(b, Math.sin(t * th) / s));
}

/** The camera between a and b; t is the fraction already eased. t 0 and 1 give a and b exactly. */
export function lerpCamera(a: ViewCamera, b: ViewCamera, t: number): ViewCamera {
  if (t <= 0) return clone(a);
  if (t >= 1) return clone(b);
  const target = lerp3(a.target, b.target, t);
  const oa = sub(a.position, a.target), ob = sub(b.position, b.target), la = len(oa), lb = len(ob);
  let position: V3;
  if (la < 1e-9 || lb < 1e-9) position = lerp3(a.position, b.position, t);
  else position = add(target, scale(slerp(scale(oa, 1 / la), scale(ob, 1 / lb), t), lerp(la, lb, t)));
  const out: ViewCamera = { position, target };
  if (a.fov !== undefined || b.fov !== undefined) out.fov = lerp(a.fov ?? b.fov!, b.fov ?? a.fov!, t);
  if (a.ortho !== undefined || b.ortho !== undefined) out.ortho = lerp(a.ortho ?? b.ortho!, b.ortho ?? a.ortho!, t);
  return out;
}

const clone = (c: ViewCamera): ViewCamera => ({ ...c, position: [...c.position], target: [...c.target] });

/** Camera of view a to b at linear progress p (0..1): eased here. */
export function tweenCamera(a: ViewCamera, b: ViewCamera, p: number): ViewCamera { return lerpCamera(a, b, ease(p)); }

/** The viewer's orbit (target, distance, azimuth deg clockwise from north, polar deg from straight down) of a camera. */
export function toOrbit(c: ViewCamera): { target: V3; distance: number; azimuth: number; polar: number } {
  const o = sub(c.position, c.target), d = len(o) || 1e-9;
  return {
    target: [...c.target], distance: d,
    azimuth: ((Math.atan2(o[0], o[1]) * 180) / Math.PI + 360) % 360,
    polar: (Math.acos(Math.min(1, Math.max(-1, o[2] / d))) * 180) / Math.PI,
  };
}

/** The camera of a viewer orbit. */
export function fromOrbit(o: { target: V3; distance: number; azimuth: number; polar: number }): ViewCamera {
  const az = (o.azimuth * Math.PI) / 180, pol = (o.polar * Math.PI) / 180, h = Math.sin(pol) * o.distance;
  return { target: [...o.target], position: add(o.target, [Math.sin(az) * h, Math.cos(az) * h, Math.cos(pol) * o.distance]) };
}

/** The discrete parts (floor, cutaway, layers, building) shown at progress p: a's until halfway, then b's; a missing one stays. */
export function discrete(a: SavedView, b: SavedView, p: number): Pick<SavedView, 'floor' | 'cutaway' | 'layers' | 'building'> {
  const from = p < 0.5 ? a : b, out: Pick<SavedView, 'floor' | 'cutaway' | 'layers' | 'building'> = {};
  const pick = <K extends 'floor' | 'cutaway' | 'layers' | 'building'>(k: K) => { const v = from[k] ?? (p < 0.5 ? b[k] : a[k]); if (v !== undefined) (out as any)[k] = v; };
  pick('floor'); pick('cutaway'); pick('layers'); pick('building');
  return out;
}

export interface Sample { t: number; frame: number; camera: ViewCamera; floor?: string; cutaway?: boolean; layers?: string[]; building?: SavedView['building']; view?: string }

/** The walkthrough's state at `t` seconds (before the first: the first; after the last: the last). */
export function pathAt(w: readonly Waypoint[], t: number): Sample {
  if (!w.length) throw new Error('a path needs at least one waypoint');
  const first = w[0], last = w[w.length - 1];
  const at = (v: SavedView, tt: number): Sample => ({ t: tt, frame: 0, camera: clone(v.camera), ...(v.floor !== undefined ? { floor: v.floor } : {}),
    ...(v.cutaway !== undefined ? { cutaway: v.cutaway } : {}), ...(v.layers ? { layers: [...v.layers] } : {}), ...(v.building ? { building: v.building } : {}), view: v.id });
  if (t <= first.at || w.length === 1) return at(first.view, t);
  if (t >= last.at) return at(last.view, t);
  let i = 1;
  while (w[i].at < t) i++;
  const a = w[i - 1], b = w[i], span = b.at - a.at, p = span > 0 ? (t - a.at) / span : 1;
  const d = discrete(a.view, b.view, p);
  return { t, frame: 0, camera: tweenCamera(a.view.camera, b.view.camera, p), ...d, view: p < 0.5 ? a.view.id : b.view.id };
}

/** Frames of the walkthrough at `fps`, from 0 to the last waypoint (both included), for a renderer. */
export function samplePath(w: readonly Waypoint[], fps = 30): Sample[] {
  if (!(fps > 0) || !Number.isFinite(fps)) throw new Error('fps must be a positive number');
  const end = w.length ? w[w.length - 1].at : 0, n = Math.max(1, Math.round(end * fps));
  const out: Sample[] = [];
  for (let f = 0; f <= (end > 0 ? n : 0); f++) { const s = pathAt(w, end > 0 ? (f / n) * end : 0); s.frame = f; out.push(s); }
  return out;
}
