// A film of a house, worked out before anything is drawn (#936): where the camera is in each frame, which pictures and
// scenes that takes, what is written over them and about how long it all takes. Pure; house metres (z up).
// The way itself is not made up here: a walkthrough is `paths:` as the viewer flies it (core/views.ts, viewer/view-tween.ts),
// the tour is the editor's (app/film-plan.ts). Two things differ: a walkthrough does not stop at every view, and a way that starts
// or ends in a room goes straight from place to place, where the viewer's swings about what it looks at, through the walls.
import { cuts, fromAbove, planTour, tourAt } from '../app/film-plan.ts';
import { inRoom } from '../core/coverage.ts';
import { toOwn } from '../core/frame.ts';
import type { House } from '../core/spec.ts';
import { resolvePath, type WalkPath } from '../core/views.ts';
import type { V3 } from '../geom/mesh.ts';
import type { Camera } from '../photo/shot.ts';
import type { SavedView, Waypoint } from '../viewer/contract.ts';
import { ease, pathAt, slerp, type Sample } from '../viewer/view-tween.ts';

/** The field of view of a view that names none: as `photo`. */
const FOV = 38;
/** One moment of the way. All that the view says (floor, cutaway ...) comes along. `take`: moments with the same number follow on without a cut. */
export type Moment = Omit<Sample, 'camera'> & { camera: Camera; take: number };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const from3D = (v: SavedView): SavedView => ({ ...v, camera: { fov: FOV, ...fromAbove(v.camera, FOV) } });

/** The other way round of the viewer's ease: what to give it to get `p`. */
export const unease = (p: number): number => (p <= 0 ? 0 : p >= 1 ? 1 : 0.5 - Math.sin(Math.asin(1 - 2 * p) / 3));

/** The room a camera is in, by name; null: in none. */
function roomOf(house: House, p: V3): string | null {
  for (const f of house.floors) if (p[2] >= f.z - 0.05 && p[2] < f.z + f.height) { const at = toOwn(f.frame, p), r = f.rooms.find((x) => inRoom(at, x)); if (r) return r.name; }
  return null;
}
/** Whether one walks from a to b: one of them is in a room, and neither looks into an open floor from above. */
const walked = (house: House, a: SavedView, b: SavedView): boolean => ![a, b].some((v) => openFloor(house, v)) && [a, b].some((v) => roomOf(house, v.camera.position) !== null);
/** Straight from a to b, turning on the way; `p` 0 to 1. */
function straight(a: SavedView, b: SavedView, p: number): Camera {
  const [m, n] = [a.camera, b.camera], u = sub(m.target, m.position), v = sub(n.target, n.position), position = mix(m.position, n.position, p), look = slerp(unit(u), unit(v), p), far = Math.hypot(...u) * (1 - p) + Math.hypot(...v) * p;
  return { position, target: position.map((q, i) => q + look[i]! * far) as V3, fov: m.fov! * (1 - p) + n.fov! * p };
}

/** A walkthrough's waypoints, and whether one walks to each from the one before. */
interface Way { w: Waypoint[]; walk: boolean[] }
/** The walkthrough at `t` without the stop the viewer makes at each view. */
function through({ w, walk }: Way, t: number): Sample {
  let i = 1;
  while (i < w.length - 1 && w[i]!.at < t) i++;
  const a = w[i - 1]!, b = w[i];
  if (!b || b.at <= a.at) return pathAt(w, t);
  const p = Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at))), s = pathAt(w, a.at + (b.at - a.at) * unease(p));
  return walk[i] ? { ...s, camera: straight(a.view, b.view, p) } : s;
}

/** Metres that a turn of one radian counts as, so that turning on the spot takes its time too. */
const TURN = 1.5;
/** Seconds to get going and to stop, and the seconds before and after that a corner is rounded over. */
const START = 0.8, ROUND = 0.35;

/** From time to time along the way, so that the camera goes at one speed, with a soft start and end. */
function evenly(w: Way, duration: number): (t: number) => number {
  const n = Math.max(200, Math.ceil(duration * 60)), gone = [0];
  let was = through(w, 0).camera;
  for (let i = 1; i <= n; i++) {
    const c = through(w, (i / n) * duration).camera, a = unit(sub(was.target, was.position)), b = unit(sub(c.target, c.position));
    gone.push(gone[i - 1]! + Math.hypot(...sub(c.position, was.position)) + TURN * Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    was = c;
  }
  const all = gone[n]!, r = Math.min(START, duration / 4), speed = 1 / (duration - r);
  if (all < 1e-6) return (t) => t;
  return (t) => {
    const share = t < r ? (speed * t * t) / (2 * r) : t > duration - r ? 1 - (speed * (duration - t) ** 2) / (2 * r) : speed * (t - r / 2), want = Math.max(0, Math.min(1, share)) * all;
    let lo = 0, hi = n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (gone[m]! <= want) lo = m; else hi = m; }
    const step = gone[hi]! - gone[lo]!;
    return ((lo + (step > 0 ? Math.min(1, (want - gone[lo]!) / step) : 0)) / n) * duration;
  };
}

/** The times of the frames: the first at the start, the last at the end. */
const times = (duration: number, fps: number): number[] => { const n = Math.max(1, Math.round(duration * fps)); return Array.from({ length: n }, (_, i) => (n > 1 ? (i / (n - 1)) * duration : 0)); };

/** A walkthrough. One through views goes at an even speed; keyframes keep the times they were given. Corners are rounded in both. */
export function pathMoments(house: House, path: WalkPath, fps: number, seconds = path.duration): Moment[] {
  const w = resolvePath({ ...path, duration: seconds }, house.views ?? []).map((p) => ({ ...p, view: from3D(p.view) })), way: Way = { w, walk: w.map((b, i) => i > 0 && walked(house, w[i - 1]!.view, b.view)) };
  if (w.length < 2 || !(seconds > 0)) return times(Math.max(seconds, 1), fps).map((t, i) => ({ ...pathAt(w, 0), t, frame: i, take: 0 }) as Moment);
  const pace = path.keyframes ? (t: number) => t : evenly(way, seconds);
  return times(seconds, fps).map((t, i) => {
    const s = through(way, pace(t)), half = Math.min(ROUND, t, seconds - t), STEPS = 8;
    let position: V3 = [0, 0, 0], look: V3 = [0, 0, 0], far = 0, fov = 0, sum = 0;
    for (let k = -STEPS; k <= STEPS; k++) {
      const c = through(way, pace(t + (half * k) / STEPS)).camera, by = STEPS + 1 - Math.abs(k), d = sub(c.target, c.position), u = unit(d);
      position = [0, 1, 2].map((q) => position[q]! + c.position[q]! * by) as V3; look = [0, 1, 2].map((q) => look[q]! + u[q]! * by) as V3;
      far += Math.hypot(...d) * by; fov += (c.fov ?? FOV) * by; sum += by;
    }
    position = position.map((v) => v / sum) as V3; far /= sum;
    const u = unit(look);
    return { ...s, t, frame: i, take: 0, camera: { position, target: position.map((v, q) => v + u[q]! * far) as V3, fov: fov / sum } };
  });
}

/** The editor's tour of the views, in list order, with its flights, pauses and cuts. */
export function tourMoments(house: House, fps: number): Moment[] {
  const shots = (house.views ?? []).map(from3D), plan = planTour(shots), take = [0];
  for (let i = 1; i < shots.length; i++) take.push(take[i - 1]! + (cuts(shots[i - 1]!, shots[i]!) ? 1 : 0));
  return times(plan.duration, fps).map((t, i) => {
    const { camera: flown, shot } = tourAt(plan, t), leg = plan.legs.find((l) => t < l.end), a = leg && shots[leg.from]!, b = leg && shots[leg.to]!;
    const camera = leg && a !== b && walked(house, a!, b!) ? straight(a!, b!, ease((t - leg.start) / (leg.end - leg.start))) : flown, { id, name: _, camera: __, travel: ___, hold: ____, ...rest } = shots[shot]!;
    return { ...rest, t, frame: i, view: id, take: take[shot]!, camera: { position: camera.position, target: camera.target, fov: camera.fov ?? FOV } };
  });
}

/** What is built for a moment: the whole house, or, seen from above its ceiling, the floor a view names with nothing over it. */
export function openFloor(house: House, m: Pick<SavedView, 'floor' | 'camera'>): string | null {
  const f = m.floor === undefined ? undefined : house.floors.find((x) => x.id === m.floor);
  return f && m.camera.position[2] > f.z + f.height ? f.id : null;
}

/** Moments that are drawn from one built scene. `eye`: the camera's place nearest the middle of them; `fov` the widest lens. */
export interface Scene { open: string | null; moments: number[]; eye: V3; fov: number }
/** How far apart cameras of one scene may be when there is a cut between them: what stands close to `eye` is drawn finest. */
const REACH = 30;
export function scenesOf(house: House, moments: readonly Moment[]): Scene[] {
  const out: { open: string | null; last: number; moments: number[]; min: V3; max: V3 }[] = [];
  moments.forEach((m, i) => {
    const open = openFloor(house, m), p = m.camera.position, wider = (s: { min: V3; max: V3 }) => Math.hypot(...[0, 1, 2].map((c) => Math.max(s.max[c]!, p[c]!) - Math.min(s.min[c]!, p[c]!)));
    let s = out.find((x) => x.open === open && (x.last === m.take || wider(x) <= REACH));
    if (!s) out.push(s = { open, last: m.take, moments: [], min: [...p], max: [...p] });
    s.last = m.take; s.moments.push(i);
    for (let c = 0; c < 3; c++) { s.min[c] = Math.min(s.min[c]!, p[c]!); s.max[c] = Math.max(s.max[c]!, p[c]!); }
  });
  return out.map((s) => {
    const mid = mix(s.min, s.max, 0.5), off = (i: number) => Math.hypot(...sub(moments[i]!.camera.position, mid));
    return { open: s.open, moments: s.moments, eye: moments[s.moments.reduce((a, b) => (off(b) < off(a) ? b : a))]!.camera.position, fov: Math.max(...s.moments.map((i) => moments[i]!.camera.fov)) };
  });
}

/** One picture for the renderer that holds a scene seen from `base`: the camera as a move from there. */
export interface Ask { yaw: number; elevation: number; distance: number; pan_x: number; pan_y: number; pan_z: number }
const D = 180 / Math.PI;
export function ask(base: Camera, c: Camera): Ask {
  const up = (v: V3): V3 => [v[0], v[2], -v[1]], a = up(sub(base.position, base.target)), b = up(sub(c.position, c.target)), pan = up(sub(c.target, base.target));
  const az = (v: V3) => Math.atan2(v[0], v[2]), pitch = (v: V3) => Math.atan2(v[1], Math.hypot(v[0], v[2])), r = (v: number) => Math.round(v * 1e5) / 1e5 + 0;
  return { yaw: r((az(b) - az(a)) * D), elevation: r((pitch(b) - pitch(a)) * D), distance: r(Math.hypot(...b) / Math.hypot(...a)), pan_x: r(pan[0]), pan_y: r(pan[1]), pan_z: r(pan[2]) };
}
/** What the renderer reads only when it starts: how much light it takes in, and the lens. Starting takes seconds (it reads the
 *  whole scene), so while either changes from frame to frame it goes in steps, and the little that is left is done to the
 *  picture: `gain` more light (within some percent), and the middle kept of a sheet of `w` by `h` dots. */
export interface Start { light: number; fov: number }
export interface Shot { ask: Ask; start: Start; w: number; h: number; gain: number }
const STEP = { light: 1.15, fov: 3 }, OFTEN = 4;
export function shotsOf(s: Scene, moments: readonly Moment[], light: readonly number[], width: number, height: number): Map<number, Shot> {
  const base = baseOf(s), round = (v: number) => Math.round(v * 100) / 100, count = new Map<string, number>(), more = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
  for (const i of s.moments) { more(`light ${light[i]}`); more(`fov ${round(moments[i]!.camera.fov)}`); }
  const even = (v: number) => 2 * Math.round(v / 2);
  return new Map(s.moments.map((i) => {
    const l = light[i]!, f = round(moments[i]!.camera.fov);
    const start = { light: count.get(`light ${l}`)! >= OFTEN ? l : Math.round(STEP.light ** Math.round(Math.log(l) / Math.log(STEP.light)) * 1000) / 1000, fov: count.get(`fov ${f}`)! >= OFTEN ? f : Math.min(150, Math.ceil(f / STEP.fov) * STEP.fov) };
    const k = Math.max(1, Math.tan(start.fov / 2 / D) / Math.tan(f / 2 / D));
    return [i, { ask: ask(base, moments[i]!.camera), start, w: Math.max(width, even(width * k)), h: Math.max(height, even(height * k)), gain: Math.round((l / start.light) * 1000) / 1000 }];
  }));
}
/** Where the scene's own camera stands: at `eye`, looking almost straight down, so that what is drawn finely is so all the way round. */
export const baseOf = (s: Pick<Scene, 'eye' | 'fov'>): Camera => ({ position: s.eye, target: [s.eye[0], s.eye[1] + 0.05, s.eye[2] - 1], fov: s.fov });

/** Words over the picture: a card fills it, a caption stands at its foot. `alpha` 0 to 1. */
export type Words = { card: { title: string; text: string } | null; caption?: string; alpha: number };
/** A frame of the film: which moment is behind, or null when a card covers it all. */
export interface Frame { moment: number | null; words: Words | null }
export interface Titles { card?: { title: string; text: string; seconds: number }; /** the name shown at each moment */ names?: (string | null)[] }
const FADE = 0.5, CAPTION = 3, SHORTEST = 1.2;

export function framesOf(count: number, fps: number, titles: Titles = {}): Frame[] {
  const out: Frame[] = [], { card, names } = titles;
  if (card) {
    const n = Math.max(1, Math.round(card.seconds * fps)), fade = Math.min(n - 1, Math.round(FADE * fps));
    for (let i = 0; i < n; i++) { const left = n - i, alpha = left > fade ? 1 : left / (fade + 1); out.push({ moment: alpha < 1 ? 0 : null, words: { card: { title: card.title, text: card.text }, alpha } }); }
  }
  const over: (Words | null)[] = Array(count).fill(null);
  if (names) for (let from = 0, to; from < count; from = to) {
    for (to = from + 1; to < count && names[to] === names[from]; ) to++;
    const name = names[from], n = Math.min(to - from, Math.round(CAPTION * fps)), fade = Math.max(1, Math.round(FADE * fps * 0.8));
    if (name && to - from >= SHORTEST * fps) for (let i = 0; i < n; i++) over[from + i] = { card: null, caption: name, alpha: Math.min(1, (i + 1) / fade, (n - i) / fade) };
  }
  for (let i = 0; i < count; i++) out.push({ moment: i, words: over[i]! });
  return out;
}

/** The room the camera is in, by name; null: in none. */
export function roomNames(house: House, moments: readonly Moment[]): (string | null)[] {
  return moments.map((m) => roomOf(house, m.camera.position));
}
/** The name of the view each moment belongs to. */
export function viewNames(views: readonly SavedView[], path: WalkPath | null, moments: readonly Moment[]): (string | null)[] {
  const by = new Map([...views, ...(path?.keyframes ?? [])].map((v) => [v.id, v.name ?? null]));
  return moments.map((m) => (m.view === undefined ? null : by.get(m.view) ?? null));
}

/** How much more light the film takes in indoors, where the sun does not reach, and the seconds before and after a doorway over which it gets used to it. */
export const INDOORS = 6;
const USED = 0.6;
/** The light taken in at each moment, 1 outdoors. An open floor seen from above has the day in it: 1 too. */
export function lightOf(house: House, moments: readonly Moment[], rooms: readonly (string | null)[], indoors = INDOORS): number[] {
  const inside = moments.map((m, i) => (rooms[i] !== null && !openFloor(house, m) ? 1 : 0)), n = moments.length;
  return moments.map((m, i) => {
    let sum = inside[i]!, count = 1;
    for (const d of [-1, 1]) for (let k = i + d; k >= 0 && k < n && moments[k]!.take === m.take && Math.abs(moments[k]!.t - m.t) <= USED; k += d) { sum += inside[k]!; count++; }
    return Math.round(indoors ** (sum / count) * 1000) / 1000;
  });
}

/** Seconds, measured on an M2 with a small house while the Mac did other work too: one picture, a million light paths, one light in as many, getting a scene ready, another amount of light or another lens. */
export const PACE = { picture: 0.2, paths: 2, light: 0.008, scene: 6, start: 3, quick: 0.15, quickStart: 12 };
/** What is to be drawn, told apart as the renderer will: the same camera, light and scene twice is one picture. */
export interface Work { pictures: number; scenes: number; starts: number; /** lights, added up over the pictures */ lights: number }
export function workOf(scenes: readonly Scene[], moments: readonly Moment[], light: readonly number[], lights: readonly number[] = []): Work {
  const work = { pictures: 0, scenes: scenes.length, starts: 0, lights: 0 };
  for (const [k, s] of scenes.entries()) {
    const shots = [...shotsOf(s, moments, light, 1280, 720).values()];
    const pictures = new Set(shots.map((x) => JSON.stringify(x))).size; work.pictures += pictures; work.lights += pictures * (lights[k] ?? 0);
    work.starts += new Set(shots.map((x) => JSON.stringify(x.start))).size;
  }
  return work;
}
/** `each`: seconds a picture of this house took before, when that is known. */
export function filmSeconds(w: Work, width: number, height: number, samples: number, quick: boolean, each?: number | null): number {
  if (quick) return PACE.quickStart + w.pictures * (each ?? PACE.quick);
  return w.scenes * PACE.scene + w.starts * PACE.start + w.pictures * (each ?? PACE.picture + (PACE.paths * width * height * samples) / 1e6) + (each ? 0 : (w.lights * PACE.light * width * height * samples) / 1e6);
}
export const spell = (s: number): string => (s < 90 ? `${Math.max(1, Math.round(s))} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 360) / 10} h`);
