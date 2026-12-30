// Vacuums whose own map an entity's attributes hold (#954, #956): states in, RobotTrack out. The adapter of the source
// reads the attributes in the robot's own units; `track.map`, or for further maps `track.maps`, alone says how these lie on
// the floor. Without it nothing is shown: a scale or a place is never guessed. Whether the map is still the one that was
// lined up is checked in robot-map.ts (#957).
import { MapCheck, toldOf, type ToldMap } from '../robot-map.ts';
import { addToTrail, applyFit, doubtful, EMPTY_TRAIL, fitHeading, robotActivity, robotFreshness, trailHeading, type RobotDevice, type RobotLines, type RobotTrack, type Trail, type TrailOptions } from '../robot-track.ts';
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
  /** When it last told a map, wherever that lies. */
  private heard = NaN;
  private chosen = '';
  private lost = true;
  private activity: string | undefined;
  /** The newest position, and when it was first heard so. */
  private at: { key: string; p: P2; heading?: number; time: number } | null = null;
  private trail: Trail = EMPTY_TRAIL;
  private placed: Pick<RobotTrack, 'route' | 'areas' | 'dock'> & { path?: RobotLines } = { route: [], areas: [] };

  private readonly check: MapCheck;

  constructor(readonly robot: RobotDevice, private readonly read: (a: Attrs) => VacuumMap | null) { this.check = new MapCheck(robot); }
  /** What it tells of its map now (#957). */
  get told(): ToldMap | null { return this.check.told; }

  hear(states: HeardStates, _answers?: Answers): void {
    const s = states[this.robot.track.entity ?? ''], doing = this.robot.activity ?? this.robot.entity, d = doing ? states[doing] : undefined;
    this.activity = gone(d) ? undefined : d!.state;
    this.lost = gone(s);
    const other = states[this.robot.track.selected ?? ''], chosen = gone(other) ? '' : other!.state;
    if (this.lost || (s === this.seen && chosen === this.chosen)) return;
    this.seen = s; this.chosen = chosen;
    const m = this.read(s!.attributes ?? {});
    if (!m) return;                                                  // no map just now: the last one stays, and grows old
    const told = toldOf(m);
    if (this.check.tell(chosen ? { ...told, names: [chosen, ...told.names.filter((n) => n !== chosen)] } : told)) { this.trail = EMPTY_TRAIL; this.at = null; }     // another map: another place
    this.map = m;
    const fit = this.check.on?.fit;
    this.placed = { route: [], areas: [] };
    const at = Date.parse(s!.last_updated ?? s!.last_changed ?? '');
    if (Number.isFinite(at)) this.heard = at;
    if (!fit) return;
    const on = (p: P2) => applyFit(fit, p), lines = (l: P2[][]) => l.map((r) => r.map(on));
    this.placed = { route: lines(m.route), areas: m.areas.map((a) => ({ ...a, outline: a.outline.map(on) })), ...(m.dock && { dock: on(m.dock) }), ...(m.path && { path: lines(m.path) }) };
    const time = Date.parse(s!.last_updated ?? s!.last_changed ?? ''), pos = m.position;
    if (!pos || !Number.isFinite(time) || (this.at && time < this.at.time)) return;
    // the entity is also written when only its access token is new: that is no news of the robot
    const key = JSON.stringify([pos, m.path?.at(-1)?.length, m.path?.at(-1)?.at(-1)]);
    if (this.at?.key === key) return;
    this.at = { key, p: on(pos.at), time, ...(pos.heading !== undefined && { heading: fitHeading(fit, pos.heading) }) };
    if (!m.path) this.trail = addToTrail(this.trail, this.at.p, time, TRAIL);
    this.check.place(this.at.p, this.placed.path);
  }
  fill(): void {}

  track(now: number): RobotTrack | null {
    const frame = this.map && this.check.on?.floor, { id, kind, name, entity, at: home } = this.robot, { path, route, areas } = this.placed, dock = this.placed.dock ?? (frame === this.robot.floor ? home : undefined), at = this.at;
    if (!frame) return null;
    const activity = robotActivity(this.activity), heading = at?.heading ?? trailHeading(path ? { ...EMPTY_TRAIL, lines: path } : this.trail);
    const doubt = this.check.why, t: RobotTrack = {
      id, kind, ...(name && { name }), ...(entity && { entity }), frame,
      ...(at && { position: { x: at.p[0], y: at.p[1], ...(heading !== undefined && { heading }) } }),
      trail: path ?? this.trail.lines, route: activity === 'docked' ? [] : route, done: [], areas, ...(dock && { dock }),
      activity, updated: at ? new Date(at.time).toISOString() : '', freshness: this.lost && at ? 'stale' : robotFreshness(at?.time, now, activity), source: this.robot.track.source,
    };
    return doubt ? doubtful({ ...t, ...(!at && Number.isFinite(this.heard) && { updated: new Date(this.heard).toISOString(), freshness: robotFreshness(this.heard, now, activity) }) }, this.robot, doubt) : t;
  }
}

/** The trackers of the vacuums among these robots, those that only tell where they are (#955) too. */
export const vacuumTrackers = (robots: readonly RobotDevice[]): (VacuumTracker | PositionTracker)[] => robots.flatMap((r): (VacuumTracker | PositionTracker)[] => {
  const own = r.track.entity ?? r.entity, placed = r.track.map ?? r.track.maps;
  if (isPositionSource(r.track.source)) return placed && own ? [new PositionTracker(r, own)] : [];
  const read = Object.hasOwn(VACUUM_MAPS, r.track.source) ? VACUUM_MAPS[r.track.source]! : null;
  return read && placed && r.track.entity ? [new VacuumTracker(r, read)] : [];
});
