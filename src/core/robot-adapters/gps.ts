// Where a robot is, from Home Assistant's states (#950): a device tracker's latitude and longitude (mowers with GPS), two
// sensors with them, or two sensors with x and y in the robot's own map (`source: sensors`). States in, RobotTrack out;
// pure, so that the card, the editor and the tests use the same.
//
// What a tracker gives (Home Assistant's own names): latitude, longitude, gps_accuracy in metres. Mammotion's integration
// adds `direction`; its source calls it an orientation in degrees and does not say from where it is counted. It is taken
// as a compass bearing here (NOT confirmed), and only until the robot has moved: the way it drove is measured, not said.
//
// The last place heard is kept when the entity goes away, and is then old. Nothing is worked out ahead of it.

import { applyFit, addToTrail, EMPTY_TRAIL, fromGeo, NO_FIT, robotActivity, robotFreshness, trailHeading, type RobotDevice, type RobotPosition, type RobotTrack, type Trail, type TrailOptions } from '../robot-track.ts';
import type { P2 } from '../spec.ts';
import type { Answers } from './position-watch.ts';

/** The part of a Home Assistant state that is read. */
export interface HeardState { state: string; attributes?: Record<string, unknown>; last_updated?: string; last_changed?: string }
export type HeardStates = Readonly<Record<string, HeardState | undefined>>;
/** What a history answer is turned into: per entity, oldest first. */
export type HeardHistory = Readonly<Record<string, readonly { state: string; at: string; attributes?: Record<string, unknown> }[]>>;
type Geo = Parameters<typeof fromGeo>[0];

/** How far back the trail is asked for when the view opens. */
export const HISTORY_MS = 3 * 3600e3;
/** Trackers report from every few seconds to about once a minute; mowers drive at most about 0.7 m/s (a guess with room). */
const TRAIL: TrailOptions = { gapMs: 150e3, jump: 5, speed: 0.7 };
/** Two sensors of one place seldom change in the same message: this near in time they are one reading. */
const PAIR_MS = 1500;
/** A place this uncertain (m) says nothing on a plot. */
const TOO_VAGUE = 25;

const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN);
const gone = (s: HeardState | undefined): boolean => !s || s.state === 'unavailable' || s.state === 'unknown';
const timeOf = (s: HeardState): number => Date.parse(s.last_updated ?? s.last_changed ?? '');

interface Reading { at: P2; time: number; accuracy?: number; heading?: number }

export class StateTracker {
  private trail: Trail = EMPTY_TRAIL;
  /** The trail before its newest reading, for the second half of a pair. */
  private before: Trail = EMPTY_TRAIL;
  private last: Reading | null = null;
  private lost = false;
  private activity: string | undefined;
  private filled = false;
  private readonly place: { point(a: number, b: number): P2; heading(bearing: number): number };

  constructor(readonly robot: RobotDevice, geo: Geo | null) {
    const fix = robot.track.map ?? NO_FIT;
    this.place = robot.track.source !== 'sensors' && geo ? fromGeo(geo, fix) : { point: (x, y) => applyFit(fix, [x, y]), heading: () => 0 };
  }

  /** The entities its place comes from. */
  get places(): string[] {
    const { position: p, entity } = this.robot.track;
    if (typeof p === 'string') return [p];
    return p ? ('lat' in p ? [p.lat, p.lon] : [p.x, p.y]) : entity && this.robot.track.source === 'gps' ? [entity] : [];
  }
  private get doing(): string | undefined { return this.robot.activity ?? this.robot.entity ?? (this.robot.track.source === 'mammotion' ? this.robot.track.entity : undefined); }

  private read(of: (id: string) => HeardState | undefined): Reading | null {
    const ids = this.places, ss = ids.map(of);
    if (!ids.length || ss.some(gone)) return null;
    const attrs = ss[0]!.attributes ?? {}, gps = this.robot.track.source !== 'sensors';
    const [a, b] = ids.length === 2 ? [num(ss[0]!.state), num(ss[1]!.state)] : [num(attrs.latitude), num(attrs.longitude)];
    const time = Math.max(...ss.map((s) => timeOf(s!)));
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(time)) return null;
    if (gps && ((!a && !b) || Math.abs(a!) > 90 || Math.abs(b!) > 180)) return null;      // 0, 0: no fix yet
    const accuracy = ids.length === 1 ? num(attrs.gps_accuracy) : NaN, direction = ids.length === 1 ? num(attrs.direction) : NaN;
    if (accuracy > TOO_VAGUE) return null;
    return { at: this.place.point(a!, b!), time, ...(accuracy > 0 && { accuracy }), ...(Number.isFinite(direction) && { heading: this.place.heading(direction) }) };
  }
  private take(r: Reading): void {
    if (this.last && r.time < this.last.time) return;
    const pair = this.places.length === 2 && this.last && r.time - this.last.time < PAIR_MS;
    if (!pair) this.before = this.trail;
    // standing still, an uncertain place wanders: a step is at least half of how uncertain it is
    this.trail = addToTrail(pair ? this.before : this.trail, r.at, r.time, { ...TRAIL, step: Math.max(0.15, (r.accuracy ?? 0) / 2) });
    this.last = r;
  }

  /** The states as they are now. */
  hear(states: HeardStates, _answers?: Answers): void {
    this.lost = this.places.some((id) => gone(states[id]));
    const r = this.read((id) => states[id]);
    if (r) this.take(r);
    const s = this.doing ? states[this.doing] : undefined;
    this.activity = gone(s) ? undefined : s!.state;
  }

  /** What was heard before the view opened. Taken once; what has been heard since is kept after it. */
  fill(history: HeardHistory): void {
    if (this.filled) return;
    this.filled = true;
    const ids = this.places, since = this.trail, now = this.last, seen: Record<string, HeardState> = {};
    const rows = ids.flatMap((id) => (history[id] ?? []).map((r) => ({ id, time: Date.parse(r.at), s: { state: r.state, attributes: r.attributes, last_updated: r.at } }))).filter((r) => Number.isFinite(r.time)).sort((a, b) => a.time - b.time);
    if (!rows.length) return;
    this.trail = this.before = EMPTY_TRAIL;
    this.last = null;
    for (const { id, s } of rows) { seen[id] = s; const r = this.read((x) => seen[x]); if (r) this.take(r); }
    if (!now) return;
    const newest = this.last as Reading | null;
    if (!newest) { this.trail = since; this.last = now; return; }
    const later = since.lines.flat();
    // live readings since: their own times are not kept, but the first and the last are close to each other
    for (const at of later.slice(0, -1)) if (now.time > newest.time) this.trail = addToTrail(this.trail, at, newest.time, { ...TRAIL, gapMs: Infinity, jump: Infinity });
    if (now.time >= newest.time) this.take(now);
  }

  track(now: number): RobotTrack | null {
    const { id, kind, name, entity, floor, at } = this.robot, r = this.last;
    if (!r) return null;
    let activity = robotActivity(this.activity);
    if (activity === 'unknown' && !this.lost && this.trail.count > 1 && now - r.time < 60e3) activity = 'working';   // it moves
    const heading = trailHeading(this.trail) ?? r.heading;
    const position: RobotPosition = { x: r.at[0], y: r.at[1], ...(heading !== undefined && { heading }), ...(r.accuracy !== undefined && { accuracy: r.accuracy }) };
    return {
      id, kind, ...(name && { name }), ...(entity && { entity }), frame: floor, position, trail: this.trail.lines, route: [], done: [], areas: [], ...(at && { dock: at }),
      activity, updated: new Date(r.time).toISOString(), freshness: this.lost ? 'stale' : robotFreshness(r.time, now, activity), source: this.robot.track.source,
    };
  }
}
