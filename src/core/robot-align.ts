// Lining a robot's own map up with the drawing (#953), pure: the tool (src/app/align-robot.ts) shows the robot's map as it
// is placed now and keeps one change `d` on top of it, a fit from the site to the site. Done writes the two as one
// `track.map`. A map in metres on the earth (gps, mammotion) keeps its size and is never turned over; the map of a vacuum
// has a size and a direction of its own.
import { applyFit, composeFits, fitFromPairs, middleOf, NO_FIT, type FitResult, type PointPair, type RobotDevice, type RobotMapFit, type RobotTrack } from './robot-track.ts';
import { fitThroughPicture, type VacuumMap } from './robot-adapters/vacuum-map.ts';
import type { P2 } from './spec.ts';

const RAD = Math.PI / 180;
/** A fit this far off is not taken without a clear yes, metres. */
export const TOO_FAR = 1;
/** At most so many pairs of points. */
export const MOST_PAIRS = 3;

/** Whether the map is in metres on the earth, so that only a move and a turn can be wrong. */
export const rigidMap = (r: Pick<RobotDevice, 'track'>): boolean => r.track.source === 'gps' || r.track.source === 'mammotion';

/** Where on the unmoved map a place on the site is. */
export function undoFit(f: RobotMapFit, p: readonly number[]): P2 {
  const c = Math.cos(f.rotate * RAD) / f.scale, s = Math.sin(f.rotate * RAD) / f.scale, x = p[0]! - f.offset[0], y = p[1]! - f.offset[1], v = -x * s + y * c;
  return [x * c + y * s, f.mirror ? -v : v];
}
export const moved = (f: RobotMapFit, by: readonly number[]): RobotMapFit => ({ ...f, offset: [f.offset[0] + by[0]!, f.offset[1] + by[1]!] });
/** Turned counter-clockwise, made larger, or turned over, round a place that stays. */
export function about(f: RobotMapFit, pivot: P2, o: { turn?: number; size?: number; mirror?: boolean }): RobotMapFit {
  const g: RobotMapFit = { offset: [0, 0], rotate: o.turn ?? 0, scale: o.size ?? 1, ...(o.mirror && { mirror: true }) }, p = applyFit(g, pivot);
  return composeFits(f, { ...g, offset: [pivot[0] - p[0], pivot[1] - p[1]] });
}

/** The change that brings the pairs together. Rigid: a move and a turn alone. Else also size, and with three pairs
 *  whether the map is turned over (with two that cannot be told: `mirror` as it is). */
export function fitPairs(pairs: readonly PointPair[], rigid: boolean, mirror = false): FitResult | null {
  const free = fitFromPairs(pairs, rigid ? false : pairs.length < 3 ? mirror : undefined);
  if (!free || !rigid) return free;
  // the best turn does not depend on the size; the middles then meet
  const f: RobotMapFit = { offset: [0, 0], rotate: free.fit.rotate, scale: 1 }, n = pairs.length;
  for (const { from, to } of pairs) { const p = applyFit({ ...f, offset: [0, 0] }, from); f.offset = [f.offset[0] + (to[0] - p[0]) / n, f.offset[1] + (to[1] - p[1]) / n]; }
  const residuals = pairs.map(({ from, to }) => { const p = applyFit(f, from); return Math.hypot(p[0] - to[0], p[1] - to[1]); });
  return { fit: f, residuals, error: Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n) };
}

/** A fit as the house file writes it (millimetres, thousandths of a degree), without what is as it is anyway. */
export function cleanFit(m: RobotMapFit, rigid = false): Partial<RobotMapFit> {
  const offset: P2 = [round(m.offset[0], 3), round(m.offset[1], 3)], rotate = round(m.rotate, 3), scale = rigid ? 1 : Number(m.scale.toPrecision(6));
  return { ...((offset[0] || offset[1]) && { offset }), ...(rotate && { rotate }), ...(scale !== 1 && { scale }), ...(!rigid && m.mirror && { mirror: true }) };
}
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d + 0;
/** The robot's `track` with the change in it, as the house file writes it (millimetres, thousandths of a degree). Null:
 *  nothing changed. */
export function alignedTrack(track: RobotDevice['track'], d: RobotMapFit, base: RobotMapFit = track.map ?? NO_FIT): Record<string, unknown> | null {
  const f = composeFits(base, d), rigid = rigidMap({ track }), map = cleanFit(f, rigid), was = cleanFit(track.map ?? NO_FIT, rigid);
  if (JSON.stringify(map) === JSON.stringify(was)) return null;
  const { map: _, ...rest } = track;
  return { ...rest, ...(Object.keys(map).length && { map }) };
}

/** Metres for one of a map's units, as its source has it (roborock and roomba in millimetres and Valetudo in
 *  centimetres, by their sources; dreame, ecovacs and most of the extractor's vacuums in millimetres: likely, NOT confirmed). */
const UNIT: Partial<Record<string, number>> = { dreame: 0.001, 'xiaomi-map': 0.001, valetudo: 0.01, roborock: 0.001, ecovacs: 0.001, roomba: 0.001 };
/** Where a vacuum's map is put when the house says nothing of it. Its size by its source, or for two sensors by how large
 *  the numbers are (a guess). Valetudo's y goes down. For the others the calibration points say how the robot's app draws
 *  the map, seen from above: so whether it is turned over, and by which quarter turn. What is left is moved and turned by
 *  hand, and the points put all of it right. */
export function firstBase(robot: RobotDevice, numbers: readonly number[], calibration?: unknown): RobotMapFit {
  if (robot.track.map || rigidMap(robot)) return robot.track.map ?? NO_FIT;
  const { source } = robot.track, most = numbers.reduce((m, v) => (Number.isFinite(v) ? Math.max(m, Math.abs(v)) : m), 0);
  const scale = UNIT[source] ?? (most > 2000 ? 0.001 : most > 60 ? 0.01 : 1);
  const seen = source === 'valetudo' ? { rotate: 0, mirror: true } : calibration ? fitThroughPicture(calibration, { offset: [0, 0], rotate: 0, scale: 1, mirror: true }) : null;
  return { offset: [0, 0], rotate: seen ? round(Math.round(seen.rotate / 90) * 90, 0) : 0, scale, ...(seen?.mirror && { mirror: true }) };
}
/** Where another map of the same vacuum is put before anybody has lined it up (#957): as large and as much turned over as the
 *  map that is, since its numbers are the same kind; the rest is new. */
export function nextBase(robot: RobotDevice, numbers: readonly number[], calibration?: unknown): RobotMapFit {
  const { map, maps, ...track } = robot.track, like = map ?? Object.values(maps ?? {})[0], first = firstBase({ ...robot, track }, numbers, calibration);
  return like ? { offset: [0, 0], rotate: first.rotate, scale: like.scale, ...(like.mirror && { mirror: true }) } : first;
}
/** All numbers of a robot's own map, for firstBase. */
export const mapNumbers = (m: VacuumMap): number[] => [...(m.position ? [m.position.at] : []), ...(m.dock ? [m.dock] : []), ...m.areas.flatMap((a) => a.outline), ...(m.path ?? []).flat()].flat();

/** The places of a robot's map a point can be taken at: dock, base, itself, corners, and its line. */
export function mapPoints(t: RobotTrack): P2[] {
  return [...(t.dock && ownDock(t) ? [t.dock] : []), ...(t.base ? [t.base] : []), ...(t.position ? [[t.position.x, t.position.y] as P2] : []), ...t.areas.flatMap((a) => a.outline), ...[...t.trail, ...t.done, ...t.route].flat()];
}
/** With gps and sensors the track's dock is the drawn one, not one the robot told. */
export const ownDock = (t: RobotTrack): boolean => t.source !== 'gps' && t.source !== 'sensors';
/** The middle of all of it (of its box), round which it turns. */
export function mapMiddle(t: RobotTrack): P2 | null {
  const ps = mapPoints(t);
  if (!ps.length) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ps) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
/** The nearest of the places, or null when none is within `reach`. */
export function nearest(places: readonly P2[], p: P2, reach: number): P2 | null {
  let best: P2 | null = null, most = reach;
  for (const q of places) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d <= most) { most = d; best = q; } }
  return best;
}

export interface Drawn { dock?: P2; /** each with its middle by area */ rooms: readonly { name: string; middle: P2 }[] }
/** The middle by area of a room made of rectangles. */
export function rectsMiddle(rects: readonly (readonly number[])[]): P2 | null {
  let a = 0, x = 0, y = 0;
  for (const [x0, y0, x1, y1] of rects as [number, number, number, number][]) { const k = Math.abs((x1 - x0) * (y1 - y0)); a += k; x += k * (x0 + x1) / 2; y += k * (y0 + y1) / 2; }
  return a > 0 ? [x / a, y / a] : null;
}
/** A place to start from: the robot's rooms on the drawn rooms of the same name (two or more; least squares over their
 *  middles), else its dock on the drawn dock. Null: it has told neither. */
export function guessFit(t: RobotTrack, drawn: Drawn, rigid: boolean): { fit: RobotMapFit; by: 'rooms' | 'dock'; error: number } | null {
  const key = (s: string) => s.trim().toLocaleLowerCase(), pairs: PointPair[] = [];
  for (const a of t.areas) {
    if (!a.name || a.kind !== 'room') continue;
    const same = drawn.rooms.filter((r) => key(r.name) === key(a.name!));
    if (same.length === 1 && t.areas.filter((b) => b.name && key(b.name) === key(a.name!)).length === 1) pairs.push({ from: middleOf(a.outline), to: same[0]!.middle });
  }
  const got = pairs.length > 1 ? fitPairs(pairs, rigid) : null;
  if (got) return { fit: got.fit, by: 'rooms', error: got.error };
  if (!t.dock || !drawn.dock || !ownDock(t)) return null;
  return { fit: moved(NO_FIT, [drawn.dock[0] - t.dock[0], drawn.dock[1] - t.dock[1]]), by: 'dock', error: 0 };
}

/** How far off, as one says it: "20 cm", "1.4 m" (`show`: the units on screen, when they are not metres). */
export function offText(m: number, show?: (m: number) => string): string {
  if (show) return show(m);
  const cm = m * 100;
  return m >= 0.995 ? `${m.toFixed(1)} m` : `${cm < 10 ? Math.round(cm) : Math.round(cm / 5) * 5} cm`;
}
