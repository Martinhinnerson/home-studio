// Vacuums that only tell where they are (#955): Roborock and Ecovacs when they are asked, at most every half minute and only
// while they work (core/response-services.ts), Roomba in its state. States and answers in, RobotTrack out. The driven line
// is made of the places heard since the view opened: straight from one to the next, which with half a minute between them
// is coarse. `track.map` says how the robot's own numbers lie on the floor; without it nothing is shown.
//
// In its dock a robot is not asked, so its last answer is from somewhere on the way there. Its state says it is home, and
// then it is shown at the dock: the robot's own, else where the device stands in the house.
import { MapCheck, mapSignature, type ToldMap } from '../robot-map.ts';
import { addToTrail, applyFit, doubtful, EMPTY_TRAIL, fitHeading, robotActivity, robotFreshness, trailHeading, type RobotDevice, type RobotTrack, type Trail, type TrailOptions } from '../robot-track.ts';
import type { P2 } from '../spec.ts';
import { ecovacsPlace } from './ecovacs.ts';
import type { HeardState, HeardStates } from './gps.ts';
import { roborockMaps, roborockPlace, type RoborockMap } from './roborock.ts';
import { roombaPlace } from './roomba.ts';

/** In the robot's own units. `heading`: degrees from its +x towards its +y. */
export interface VacuumPlace { at?: P2; heading?: number; dock?: P2 }
/** The newest answers of the services that only answer, by `<service>@<entity>` (response-services.ts readKey). */
export type Answers = Readonly<Record<string, { at: string; response?: unknown } | undefined>>;

/** A vacuum drives at most about 0.5 m/s (a guess with room). Asked every 30 s, one missed answer is no gap. */
const TRAIL: TrailOptions = { gapMs: 75e3, jump: 3, speed: 0.5 };
const gone = (s: HeardState | undefined): boolean => !s || s.state === 'unavailable' || s.state === 'unknown';
/** Home Assistant answers a service of an entity as {entity: answer} (helpers/service.py, entity_service_call). */
export const own = (response: unknown, entity: string): unknown => (response && typeof response === 'object' && Object.hasOwn(response, entity) ? (response as Record<string, unknown>)[entity] : response);

const ASKED: Readonly<Record<string, { service: string; read: (a: unknown) => VacuumPlace }>> = {
  roborock: { service: 'roborock.get_vacuum_current_position', read: roborockPlace },
  ecovacs: { service: 'ecovacs.raw_get_positions', read: ecovacsPlace },
};
export const isPositionSource = (source: string): boolean => source === 'roomba' || Object.hasOwn(ASKED, source);

export class PositionTracker {
  /** The line begins when the view opens: nothing is asked of the history. */
  readonly places: string[] = [];
  private at: { p: P2; heading?: number; time: number } | null = null;
  /** In the robot's own units. */
  private dock: P2 | undefined;
  private trail: Trail = EMPTY_TRAIL;
  private from: unknown;
  /** When the newest answer was given, and until when they were of another map. */
  private newest = NaN;
  private others = -Infinity;
  private lost = true;
  private activity: string | undefined;
  /** Since when its state is what it is. */
  private since = NaN;
  private maps: RoborockMap[] = [];
  private selected = '';
  private readonly check: MapCheck;

  constructor(readonly robot: RobotDevice, private readonly entity: string) { this.check = new MapCheck(robot); }
  /** What it tells of its map now (#957). */
  get told(): ToldMap | null { return this.check.told; }

  hear(states: HeardStates, answers: Answers = {}): void {
    const s = states[this.entity], source = this.robot.track.source, d = states[this.robot.activity ?? this.robot.entity ?? this.entity];
    this.lost = gone(s);
    this.activity = gone(d) ? undefined : d!.state;
    this.since = Date.parse(d?.last_changed ?? d?.last_updated ?? '');
    const chosen = states[this.robot.track.selected ?? ''];
    if (!gone(chosen)) this.selected = chosen!.state;
    if (source === 'roborock') this.maps = roborockMaps(own(answers[`roborock.get_maps@${this.entity}`]?.response, this.entity));
    this.tell();
    if (source === 'roomba') { if (!this.lost && s !== this.from) { this.from = s; this.take(roombaPlace(s!.attributes?.position), s!.last_updated ?? s!.last_changed); } return; }
    const { service, read } = ASKED[source]!, a = answers[`${service}@${this.entity}`];
    if (a && a !== this.from) { this.from = a; this.take(read(own(a.response, this.entity)), a.at); }
  }
  /** Its map now: the one `track.selected` names, or the only one there is. */
  private tell(): void {
    const name = this.selected, map = name ? this.maps.find((m) => (m.name ?? `Map ${m.flag}`) === name) : this.maps.length === 1 ? this.maps[0] : undefined;
    const signature = map && mapSignature(map.rooms), names = [...new Set([...(name ? [name] : []), ...(map?.name ? [map.name] : []), ...(map ? [String(map.flag)] : [])])];
    const news = this.check.tell({ names, ...(signature && { signature }), ...(this.dock && { dock: this.dock }), ...(!names.length && this.maps.length > 1 && { several: true as const }) });
    if (!news) return;
    this.trail = EMPTY_TRAIL; this.at = null;
    if (news === 'known') this.from = undefined;          // the last answer is read again, where it belongs
    else this.others = Number.isFinite(this.newest) ? this.newest : -Infinity;
    if (news === 'other' && this.dock && names.length) { this.dock = undefined; this.tell(); }
  }
  private take(r: VacuumPlace, when: string | undefined): void {
    const time = Date.parse(when ?? '');
    if (r.dock) { this.dock = r.dock; this.tell(); }
    const fit = this.check.on?.fit, old = time <= this.others;
    if (Number.isFinite(time)) this.newest = time;
    if (old || !fit || !r.at || !Number.isFinite(time) || (this.at && time < this.at.time)) return;         // no place just now: the last one stays, and grows old
    const p = applyFit(fit, r.at);
    // Roomba: its state is also written for its battery and the like, with the place it had
    if (this.robot.track.source === 'roomba' && this.at && p[0] === this.at.p[0] && p[1] === this.at.p[1]) return;
    this.at = { p, time, ...(r.heading !== undefined && { heading: fitHeading(fit, r.heading) }) };
    this.trail = addToTrail(this.trail, p, time, TRAIL);
    this.check.place(p);
  }
  fill(): void {}

  track(now: number): RobotTrack | null {
    const { id, kind, name, entity, at: stands } = this.robot, activity = robotActivity(this.activity), on = this.check.on, frame = on?.floor, told = this.dock && on?.fit ? applyFit(on.fit, this.dock) : undefined;
    const doubt = this.check.why, dock = told ?? (frame === this.robot.floor ? stands : undefined);
    const home = activity === 'docked' && !(this.at && this.at.time >= this.since), heard = home ? (dock && Number.isFinite(this.since) ? { p: dock, time: this.since, heading: undefined } : null) : this.at;
    if (!frame || (!heard && !this.at && !doubt)) return null;
    const heading = home ? undefined : trailHeading(this.trail) ?? heard?.heading;
    const t: RobotTrack = {
      id, kind, ...(name && { name }), ...(entity && { entity }), frame,
      ...(heard && { position: { x: heard.p[0], y: heard.p[1], ...(heading !== undefined && { heading }) } }),
      trail: this.trail.lines, route: [], done: [], areas: [], ...(dock && { dock }),
      activity, updated: heard ? new Date(heard.time).toISOString() : '', freshness: this.lost && heard ? 'stale' : robotFreshness(heard?.time, now, activity), source: this.robot.track.source,
    };
    return doubt ? doubtful(t, this.robot, doubt) : t;
  }
}
