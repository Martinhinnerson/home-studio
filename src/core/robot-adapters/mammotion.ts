// A Mammotion mower's own map on the plot (#952): areas, obstacles, dock and base station, the planned way, and what of it
// is done. From the answers of three services of the integration (they are asked by src/ha/response-poll.ts), and the
// live place from its device tracker (gps.ts). Read 2026-12-29, on their main branches:
//   services    https://github.com/mikey0000/Mammotion-HA/blob/main/custom_components/mammotion/services.py
//   the offset  https://github.com/mikey0000/Mammotion-HA/blob/main/custom_components/mammotion/geojson_utils.py
//   features    https://github.com/mikey0000/PyMammotion/blob/main/pymammotion/data/model/generate_geojson.py
//
// Every answer is a GeoJSON FeatureCollection, longitude first. `properties.type_name` says what a feature is:
//   get_geojson               area, obstacle, visual_obstacle_zone, visual_safety_zone   Polygon; `hash`, `title`
//                             virtual_wall                                               LineString: a fence the user drew
//                             station                                                    Point; `title` 'Dock' or 'RTK Base'
//                             path, dump, corridor_line, corridor_point, svg             not drawn
//   get_mow_path_geojson      mow_path (stripes), border_pass (along the edge)           LineString; `transaction_id`, `path_type`
//   get_mow_progress_geojson  mow_progress   LineString: the part that REMAINS, by its own source ("the remaining mow path
//                                            portion"), however it is named; `path_hash`, `is_active`. The active one begins
//                                            where the mower is
//                             dynamics_line  LineString: the way really driven, on models that keep it
// The points of an outline and of a planned or remaining line are given in REVERSE order (_convert_to_lonlat_coords);
// a dynamics_line is in the order driven. Anything not named here is taken as nothing.
//
// The integration has a map offset of its own (two numbers in Home Assistant). It is already in all three answers
// (apply_geojson_offset) and in the device tracker's place, so nothing is added for it here. `track.map` is the house's
// own correction on top, chosen by eye in the editor (#953).
//
// Not confirmed with a real mower: that the planned way comes in one piece while it works, and how old it can be.

import { fromGeo, linesLength, NO_FIT, robotActivity, robotFreshness, type RobotArea, type RobotDevice, type RobotLines, type RobotTrack } from '../robot-track.ts';
import type { P2 } from '../spec.ts';
import { StateTracker, type HeardHistory, type HeardStates } from './gps.ts';
import { own, type Answers } from './position-watch.ts';
import { fence } from './vacuum-map.ts';

type Geo = Parameters<typeof fromGeo>[0];
type Place = (lon: number, lat: number) => P2;

interface Feature { type: string; props: Record<string, unknown>; kind: string; coords: unknown }
function features(answer: unknown): Feature[] {
  const list = (answer as { features?: unknown } | null)?.features;
  return (Array.isArray(list) ? list : []).flatMap((f) => {
    const p = f?.properties, g = f?.geometry;
    return p && typeof p === 'object' && typeof p.type_name === 'string' && g && typeof g === 'object' ? [{ type: p.type_name, props: p, kind: String(g.type), coords: g.coordinates }] : [];
  });
}
function point(c: unknown, place: Place): P2 | null {
  if (!Array.isArray(c)) return null;
  const [lon, lat] = c;
  if (typeof lon !== 'number' || typeof lat !== 'number' || !(Math.abs(lon) <= 180) || !(Math.abs(lat) <= 90) || (!lon && !lat)) return null;   // 0, 0: no fix yet
  return place(lon, lat);
}
const line = (c: unknown, place: Place): P2[] => (Array.isArray(c) ? c : []).flatMap((p) => { const q = point(p, place); return q ? [q] : []; });

export interface MammotionMap { areas: RobotArea[]; dock?: P2; base?: P2 }
const AREAS: Record<string, RobotArea['kind']> = { area: 'work', obstacle: 'obstacle', visual_obstacle_zone: 'obstacle', visual_safety_zone: 'obstacle', virtual_wall: 'no-go' };

export function mammotionMap(answer: unknown, place: Place): MammotionMap {
  const out: MammotionMap = { areas: [] };
  features(answer).forEach((f, i) => {
    if (f.type === 'station' && f.kind === 'Point') {
      const p = point(f.coords, place);
      if (p && f.props.title === 'Dock') out.dock = p; else if (p && f.props.title === 'RTK Base') out.base = p;
      return;
    }
    const kind = Object.hasOwn(AREAS, f.type) ? AREAS[f.type]! : null;
    if (!kind) return;
    let outline = line(f.kind === 'Polygon' ? (f.coords as unknown[] | undefined)?.[0] : f.kind === 'LineString' ? f.coords : null, place);
    if (f.kind === 'LineString') outline = outline.length === 2 ? fence(outline[0]!, outline[1]!) : [...outline, ...outline.slice(1, -1).reverse()];      // a fence: there and back again
    else if (outline.length > 1 && outline[0]![0] === outline.at(-1)![0] && outline[0]![1] === outline.at(-1)![1]) outline = outline.slice(0, -1);
    if (outline.length < (f.kind === 'LineString' ? 2 : 3)) return;
    out.areas.push({ id: `${f.type}:${String(f.props.hash ?? i)}`, kind, outline, ...(typeof f.props.title === 'string' && f.props.title && { name: f.props.title }) });
  });
  return out;
}

/** The planned way, in the order driven. */
export const mammotionPath = (answer: unknown, place: Place): RobotLines =>
  features(answer).filter((f) => (f.type === 'mow_path' || f.type === 'border_pass') && f.kind === 'LineString').map((f) => line(f.coords, place).reverse()).filter((l) => l.length > 1);

export interface MammotionProgress { remaining: RobotLines; driven: RobotLines; at?: P2 }
export function mammotionProgress(answer: unknown, place: Place): MammotionProgress {
  const out: MammotionProgress = { remaining: [], driven: [] };
  for (const f of features(answer)) {
    if (f.kind !== 'LineString') continue;
    const l = line(f.coords, place);
    if (l.length < 2) continue;
    if (f.type === 'dynamics_line') { out.driven.push(l); out.at = l.at(-1); }
    else if (f.type === 'mow_progress') { l.reverse(); out.remaining.push(l); if (f.props.is_active === true && !out.at) out.at = l[0]; }
  }
  return out;
}

const key = (p: P2) => `${Math.round(p[0] * 200)},${Math.round(p[1] * 200)}`;                     // half a centimetre
/** What of the plan is done and what is left. The remaining lines are cut from the same points as the plan, so what they
 *  do not hold is done. A remaining line that shares nothing with the plan is of another job: then only it is known. */
export function splitPath(plan: RobotLines, p: MammotionProgress): { route: RobotLines; done: RobotLines } {
  if (p.driven.length) return { route: p.remaining.length ? p.remaining : plan, done: p.driven };
  if (!p.remaining.length) return { route: plan, done: [] };                                     // nothing said yet
  const left = new Set(p.remaining.flat().map(key));
  if (!plan.flat().some((q) => left.has(key(q)))) return { route: p.remaining, done: [] };
  const done: RobotLines = [];
  for (const l of plan) {
    let run: P2[] = [];
    const end = (on?: P2) => { if (on && run.length) run.push(on); if (run.length > 1) done.push(run); run = []; };
    for (const q of l) if (left.has(key(q))) end(p.at); else run.push(q);
    end();
  }
  return { route: p.remaining, done };
}

/** One Mammotion mower: its place from the tracker, all else from the answers. */
export class MammotionTracker {
  private readonly place: Place;
  private readonly live: StateTracker;
  private map: MammotionMap | null = null;
  private path: RobotLines = [];
  private progress: MammotionProgress = { remaining: [], driven: [] };
  private split: { route: RobotLines; done: RobotLines } = { route: [], done: [] };
  private heardAt = '';
  private from: Record<string, unknown> = {};
  /** When it was last seen in its dock: what was planned before that is an earlier job. */
  private homeAt = 0;
  private state: string | undefined;

  constructor(readonly robot: RobotDevice, geo: Geo) {
    const g = fromGeo(geo, robot.track.map ?? NO_FIT);
    this.place = (lon, lat) => g.point(lat, lon);
    this.live = new StateTracker(robot, geo);
  }
  get places(): string[] { return this.live.places; }
  fill(h: HeardHistory): void { this.live.fill(h); }

  hear(states: HeardStates, answers: Answers = {}): void {
    this.live.hear(states);
    const entity = this.robot.track.entity ?? this.robot.entity, s = entity ? states[entity] : undefined;
    this.state = s?.state;
    if (s && robotActivity(s.state) === 'docked') this.homeAt = Math.max(this.homeAt, Date.parse(s.last_changed ?? s.last_updated ?? '') || 0);
    const read = (service: string, take: (response: unknown) => void, job: boolean): boolean => {
      const a = answers[`mammotion.${service}@${entity}`];
      const response = a && a.response !== undefined && (!job || Date.parse(a.at) >= this.homeAt) ? a.response : undefined;
      if (this.from[service] === response) return false;
      this.from[service] = response;
      take(entity ? own(response, entity) : response);
      if (response !== undefined && a!.at > this.heardAt) this.heardAt = a!.at;
      return true;
    };
    read('get_geojson', (r) => { this.map = r === undefined ? null : mammotionMap(r, this.place); }, false);
    const path = read('get_mow_path_geojson', (r) => { this.path = mammotionPath(r, this.place); }, true);
    const progress = read('get_mow_progress_geojson', (r) => { this.progress = mammotionProgress(r, this.place); }, true);
    if (path || progress) this.split = splitPath(this.path, this.progress);
  }

  track(now: number): RobotTrack | null {
    const { id, kind, name, entity, floor, at } = this.robot, live = this.live.track(now), activity = live?.activity ?? robotActivity(this.state);
    if (!live && !this.map && !this.path.length && !this.progress.at) return null;
    const works = activity === 'working' || activity === 'returning' || activity === 'paused' || activity === 'error';
    // without a tracker: where the mower said it was when it was asked for its progress
    const said = !live && works ? this.progress.at : undefined, updated = live?.updated ?? this.heardAt;
    const { route, done } = works ? this.split : { route: [], done: [] }, all = linesLength(route) + linesLength(done);
    return {
      id, kind, ...(name && { name }), ...(entity && { entity }), frame: floor, trail: live?.trail ?? [], route, done, areas: this.map?.areas ?? [], activity, updated,
      ...(live?.position ? { position: live.position } : said && { position: { x: said[0], y: said[1] } }),
      ...((this.map?.dock ?? at) && { dock: this.map?.dock ?? at }), ...(this.map?.base && { base: this.map.base }),
      ...(done.length && all > 0 && { progress: linesLength(done) / all }), ...(this.map && !this.map.areas.length && { noMap: true }),
      freshness: live?.freshness ?? robotFreshness(updated, now, activity), source: 'mammotion',
    };
  }
}
