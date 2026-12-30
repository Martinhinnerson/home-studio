// Vacuums whose own map an entity's attributes hold (#954, #956): states in, RobotTrack out. The adapter of the source
// reads the attributes in the robot's own units; `track.map` alone says how these lie on the floor. Without it nothing is
// shown: a scale or a place is never guessed.
import { addToTrail, applyFit, EMPTY_TRAIL, fitHeading, robotActivity, robotFreshness, trailHeading, type RobotDevice, type RobotLines, type RobotMapFit, type RobotTrack, type Trail, type TrailOptions } from '../robot-track.ts';
import type { P2 } from '../spec.ts';
import { dreameMap } from './dreame.ts';
import type { HeardState, HeardStates } from './gps.ts';
import { isPositionSource, PositionTracker, type Answers } from './position-watch.ts';
import type { Attrs, VacuumMap } from './vacuum-map.ts';
import { valetudoMap } from './valetudo.ts';
import { xiaomiMap } from './xiaomi-map.ts';

/** From attributes to the robot's map, by `track.source`. */
export const VACUUM_MAPS: Readonly<Record<string, (a: Attrs) => VacuumMap | null>> = { dreame: dreameMap, 'xiaomi-map': xiaomiMap, valetudo: valetudoMap };

/** Maps come every few seconds from a cloud; a vacuum drives at most about 0.5 m/s (a guess with room). */
const TRAIL: TrailOptions = { gapMs: 60e3, jump: 3, speed: 0.5 };
const gone = (s: HeardState | undefined): boolean => !s || s.state === 'unavailable' || s.state === 'unknown';

export class VacuumTracker {
  /** Nothing to ask the history for: a map's attributes are large, and the Dreame ones are not recorded. */
  readonly places: string[] = [];
  private seen: HeardState | undefined;
  private map: VacuumMap | null = null;
  private lost = true;
  private activity: string | undefined;
  /** The newest position, and when it was first heard so. */
  private at: { key: string; p: P2; heading?: number; time: number } | null = null;
  private trail: Trail = EMPTY_TRAIL;
  private placed: Pick<RobotTrack, 'route' | 'areas' | 'dock'> & { path?: RobotLines } = { route: [], areas: [] };

  constructor(readonly robot: RobotDevice, private readonly fit: RobotMapFit, private readonly read: (a: Attrs) => VacuumMap | null) {}

  hear(states: HeardStates, _answers?: Answers): void {
    const s = states[this.robot.track.entity ?? ''], doing = this.robot.activity ?? this.robot.entity, d = doing ? states[doing] : undefined;
    this.activity = gone(d) ? undefined : d!.state;
    this.lost = gone(s);
    if (this.lost || s === this.seen) return;
    this.seen = s;
    const m = this.read(s!.attributes ?? {});
    if (!m) return;                                                  // no map just now: the last one stays, and grows old
    if (this.map && this.map.names.join('\n') !== m.names.join('\n')) { this.trail = EMPTY_TRAIL; this.at = null; }     // another map: another place
    this.map = m;
    const on = (p: P2) => applyFit(this.fit, p), lines = (l: P2[][]) => l.map((r) => r.map(on));
    this.placed = { route: lines(m.route), areas: m.areas.map((a) => ({ ...a, outline: a.outline.map(on) })), ...(m.dock && { dock: on(m.dock) }), ...(m.path && { path: lines(m.path) }) };
    const time = Date.parse(s!.last_updated ?? s!.last_changed ?? ''), pos = m.position;
    if (!pos || !Number.isFinite(time) || (this.at && time < this.at.time)) return;
    // the entity is also written when only its access token is new: that is no news of the robot
    const key = JSON.stringify([pos, m.path?.at(-1)?.length, m.path?.at(-1)?.at(-1)]);
    if (this.at?.key === key) return;
    this.at = { key, p: on(pos.at), time, ...(pos.heading !== undefined && { heading: fitHeading(this.fit, pos.heading) }) };
    if (!m.path) this.trail = addToTrail(this.trail, this.at.p, time, TRAIL);
  }
  fill(): void {}

  /** The floor its map is of: by `track.floors` when the robot names its maps, else the device's own. Null: a map the
   *  house file has no floor for. */
  private frame(): string | null {
    const floors = this.robot.track.floors, names = this.map?.names ?? [];
    if (!floors || !names.length) return this.robot.floor;
    const name = names.find((n) => Object.hasOwn(floors, n));
    return name === undefined ? null : floors[name]!;
  }

  track(now: number): RobotTrack | null {
    const frame = this.map && this.frame(), { id, kind, name, entity, at: home } = this.robot, { path, route, areas, dock = home } = this.placed, at = this.at;
    if (!frame) return null;
    const activity = robotActivity(this.activity), heading = at?.heading ?? trailHeading(path ? { ...EMPTY_TRAIL, lines: path } : this.trail);
    return {
      id, kind, ...(name && { name }), ...(entity && { entity }), frame,
      ...(at && { position: { x: at.p[0], y: at.p[1], ...(heading !== undefined && { heading }) } }),
      trail: path ?? this.trail.lines, route: activity === 'docked' ? [] : route, done: [], areas, ...(dock && { dock }),
      activity, updated: at ? new Date(at.time).toISOString() : '', freshness: this.lost && at ? 'stale' : robotFreshness(at?.time, now, activity), source: this.robot.track.source,
    };
  }
}

/** The trackers of the vacuums among these robots, those that only tell where they are (#955) too. */
export const vacuumTrackers = (robots: readonly RobotDevice[]): (VacuumTracker | PositionTracker)[] => robots.flatMap((r): (VacuumTracker | PositionTracker)[] => {
  const own = r.track.entity ?? r.entity;
  if (isPositionSource(r.track.source)) return r.track.map && own ? [new PositionTracker(r, r.track.map, own)] : [];
  const read = Object.hasOwn(VACUUM_MAPS, r.track.source) ? VACUUM_MAPS[r.track.source]! : null;
  return read && r.track.map && r.track.entity ? [new VacuumTracker(r, r.track.map, read)] : [];
});
