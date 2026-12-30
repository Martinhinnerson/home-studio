// One neutral form for every robot that drives about: a mower on the plot, a vacuum on its floor (#948). Each Home
// Assistant integration is turned into it by an adapter (robot-adapters/), and the 3D view, the plan and the card draw
// only this. Pure: no DOM, no three.js, no Home Assistant import, so the viewer (vendored into the card) uses it too.
//
// Everything is in the site's metres (x east, y north, as the house file). Lines are lists of unbroken runs, because a
// robot is out of sight now and then: what happened between two runs is not known and is never drawn.
import { latLonToModel, type SiteGeo } from './geo.ts';
import type { P2 } from './spec.ts';

export type RobotKind = 'mower' | 'vacuum';
export type RobotActivity = 'working' | 'returning' | 'docked' | 'paused' | 'error' | 'unknown';
export type RobotFreshness = 'ok' | 'stale' | 'unknown';
export type RobotAreaKind = 'work' | 'no-go' | 'obstacle' | 'room';
/** Unbroken runs of points, oldest first. */
export type RobotLines = P2[][];

export interface RobotArea { id: string; name?: string; outline: P2[]; kind: RobotAreaKind }
/** `heading`: the way it drives, degrees counter-clockwise from +x (east), as `facing` in the house file.
 *  `accuracy`: the radius it may be wrong by, metres. */
export interface RobotPosition { x: number; y: number; heading?: number; accuracy?: number }

export interface RobotTrack {
  /** The device in the house (its uid). */
  id: string;
  kind: RobotKind;
  name?: string;
  /** The entity a tap on it is about. */
  entity?: string;
  /** Where it is: 'site' (the ground) or a floor's id. */
  frame: string;
  /** The last place it was heard at; never one worked out ahead. */
  position?: RobotPosition;
  /** Where it has been, as heard. */
  trail: RobotLines;
  /** Its plan: what is not yet driven, and what is. */
  route: RobotLines;
  done: RobotLines;
  areas: RobotArea[];
  dock?: P2;
  /** The base station that corrects its GPS. */
  base?: P2;
  /** It was asked for its map and has none yet. */
  noMap?: true;
  /** Its map does not lie on the drawing for sure (#957, robot-map.ts): it is shown at its dock, or not at all, without lines. */
  doubt?: RobotDoubt;
  /** 0..1 */
  progress?: number;
  activity: RobotActivity;
  /** When the position was heard (ISO); empty: never. */
  updated: string;
  freshness: RobotFreshness;
  /** Which adapter made it (track.source), or 'simulated'. */
  source: string;
}

// ------------------------------------------------------------------------------------------ the robot's own map

/** From a robot's own coordinates to the site's metres: mirror (y turned over, as a picture's), then scale, then turn
 *  `rotate` degrees counter-clockwise, then move by `offset`. */
export interface RobotMapFit { offset: P2; rotate: number; scale: number; mirror?: boolean }
/** What the house file keeps of a vacuum's map with its fit (#957), to know the map again (robot-map.ts): `signature` its
 *  rooms and size, `dock` where the dock was in its own units, `outside`: it also drives where no room is drawn. */
export interface RobotMapSpec extends RobotMapFit { signature?: string; dock?: P2; outside?: boolean }
/** Why a fit is not trusted: `new` a map that is not lined up, `changed` other rooms or another size, `dock` the dock is
 *  somewhere else, `outside` it says it drives outside every room, `which` it has several maps and does not say which. */
export type RobotDoubt = 'new' | 'changed' | 'dock' | 'outside' | 'which';
export interface PointPair { from: P2; to: P2 }
export interface FitResult {
  fit: RobotMapFit;
  /** How far each pair misses, metres, in the order given. */
  residuals: number[];
  /** Root mean square of them. */
  error: number;
}

export const NO_FIT: RobotMapFit = { offset: [0, 0], rotate: 0, scale: 1 };
const RAD = Math.PI / 180;
const turn = (d: number) => { const v = ((d % 360) + 360) % 360; return v > 180 ? v - 360 : v; };

export function applyFit(f: RobotMapFit, p: readonly number[]): P2 {
  const c = Math.cos(f.rotate * RAD) * f.scale, s = Math.sin(f.rotate * RAD) * f.scale, x = p[0]!, y = f.mirror ? -p[1]! : p[1]!;
  return [f.offset[0] + x * c - y * s, f.offset[1] + x * s + y * c];
}
/** A direction (degrees counter-clockwise from the robot map's +x) on the site. */
export const fitHeading = (f: RobotMapFit, deg: number): number => ((f.mirror ? -deg : deg) + f.rotate + 720) % 360;

/** First `a`, then `b`. */
export function composeFits(a: RobotMapFit, b: RobotMapFit): RobotMapFit {
  const mirror = !!a.mirror !== !!b.mirror;
  return { offset: applyFit(b, a.offset), rotate: turn((b.mirror ? -a.rotate : a.rotate) + b.rotate), scale: a.scale * b.scale, ...(mirror && { mirror }) };
}

function solve(pairs: readonly PointPair[], mirror: boolean): FitResult | null {
  const n = pairs.length;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const { from, to } of pairs) { ax += from[0] / n; ay += (mirror ? -from[1] : from[1]) / n; bx += to[0] / n; by += to[1] / n; }
  let re = 0, im = 0, size = 0;
  for (const { from, to } of pairs) {
    const x = from[0] - ax, y = (mirror ? -from[1] : from[1]) - ay, u = to[0] - bx, v = to[1] - by;
    re += x * u + y * v; im += x * v - y * u; size += x * x + y * y;
  }
  const len = Math.hypot(re, im);
  if (!(size > 1e-12) || !(len > 1e-12)) return null;                  // the points lie on each other
  re /= size; im /= size;
  const fit: RobotMapFit = { offset: [bx - (ax * re - ay * im), by - (ax * im + ay * re)], rotate: Math.atan2(im, re) / RAD, scale: len / size, ...(mirror && { mirror }) };
  const residuals = pairs.map(({ from, to }) => { const p = applyFit(fit, from); return Math.hypot(p[0] - to[0], p[1] - to[1]); });
  return { fit, residuals, error: Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n) };
}

/** The fit that brings the robot's points nearest their places on the site (least squares). Two pairs cannot tell a
 *  mirrored map from a plain one: `mirror` says which (default plain). With three or more it is found, unless said;
 *  points in one line cannot tell it either, and then it is plain. Null: fewer than two pairs, or all in one spot. */
export function fitFromPairs(pairs: readonly PointPair[], mirror?: boolean): FitResult | null {
  if (pairs.length < 2 || !pairs.every((p) => [...p.from, ...p.to].every(Number.isFinite))) return null;
  if (mirror !== undefined || pairs.length === 2) return solve(pairs, !!mirror);
  const plain = solve(pairs, false), over = solve(pairs, true);
  if (!plain || !over) return plain ?? over;
  return over.error < plain.error - 1e-6 ? over : plain;
}

/** Robot map cards' calibration points: where three of the vacuum's own points are on its map picture, in pixels
 *  (https://github.com/PiotrMachowski/lovelace-xiaomi-vacuum-map-card, "Calibration points options"). The fit goes
 *  from the vacuum's coordinates to pixels; composeFits() it with the picture's own fit to the site. */
export function fromCalibration(points: unknown): FitResult | null {
  if (!Array.isArray(points) || points.length < 2) return null;
  const pairs: PointPair[] = [];
  for (const p of points as { vacuum?: { x?: unknown; y?: unknown }; map?: { x?: unknown; y?: unknown } }[]) {
    const v = [p?.vacuum?.x, p?.vacuum?.y, p?.map?.x, p?.map?.y];
    if (!v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    const [a, b, c, d] = v as number[];
    pairs.push({ from: [a!, b!], to: [c!, d!] });
  }
  return fitFromPairs(pairs);
}

/** Latitude and longitude, and a compass bearing, to the site, through site.geo and then the robot's own correction. */
export function fromGeo(geo: SiteGeo, fix: RobotMapFit = NO_FIT): { point(lat: number, lon: number): P2; heading(bearing: number): number } {
  return {
    point: (lat, lon) => applyFit(fix, latLonToModel(geo, lat, lon)),
    // +y has the bearing `north`; bearings go clockwise, headings counter-clockwise from +x
    heading: (b) => fitHeading(fix, 90 - (b - geo.north)),
  };
}

// ------------------------------------------------------------------------------------------ the trail

export interface TrailOptions {
  /** A new point only this far from the last one (m). */
  step?: number;
  /** Longer without news than this, and what lies between is not known: the line breaks (ms). */
  gapMs?: number;
  /** A longer jump than this breaks the line too (m) ... */
  jump?: number;
  /** ... unless it had the time to drive there, at this speed (m/s; 0: never). */
  speed?: number;
  /** At most this many points; the oldest go first. */
  cap?: number;
}
export const TRAIL: Required<TrailOptions> = { step: 0.15, gapMs: 60e3, jump: 5, speed: 0, cap: 2000 };
/** After a long silence this near the last point, nothing unknown lies between: it stood still. */
const STOOD = 1;

export interface Trail { readonly lines: RobotLines; readonly count: number; readonly last: { readonly at: P2; readonly time: number } | null }
export const EMPTY_TRAIL: Trail = { lines: [], count: 0, last: null };

/** The trail with a place it was heard at (`time` in ms). The same object when it has not moved far enough, but for the
 *  time; places older than the last are left out. */
export function addToTrail(t: Trail, at: P2, time: number, o: TrailOptions = {}): Trail {
  const { step, gapMs, jump, speed, cap } = { ...TRAIL, ...o };
  if (!Number.isFinite(at[0]) || !Number.isFinite(at[1]) || !Number.isFinite(time)) return t;
  if (!t.last) return { lines: [[at]], count: 1, last: { at, time } };
  if (time < t.last.time) return t;
  const d = Math.hypot(at[0] - t.last.at[0], at[1] - t.last.at[1]), dt = time - t.last.time;
  if (d < step) return time === t.last.time ? t : { ...t, last: { at: t.last.at, time } };
  const broken = d > STOOD && (dt > gapMs || d > Math.max(jump, speed * dt / 1000));
  let lines = broken ? [...t.lines, [at]] : [...t.lines.slice(0, -1), [...t.lines[t.lines.length - 1]!, at]];
  let count = t.count + 1;
  while (count > cap) {
    const first = lines[0]!, drop = Math.min(count - cap, first.length);
    lines = drop === first.length ? lines.slice(1) : [first.slice(drop), ...lines.slice(1)];
    count -= drop;
  }
  return { lines, count, last: { at, time } };
}

/** The way it drove last: degrees counter-clockwise from +x, or undefined before it has moved. */
export function trailHeading(t: Trail): number | undefined {
  const line = t.lines[t.lines.length - 1];
  if (!line || line.length < 2) return undefined;
  const a = line[line.length - 2]!, b = line[line.length - 1]!;
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD + 360) % 360;
}

/** How long a line is, metres. */
export const linesLength = (lines: RobotLines): number =>
  lines.reduce((s, l) => s + l.reduce((r, p, i) => (i ? r + Math.hypot(p[0] - l[i - 1]![0], p[1] - l[i - 1]![1]) : 0), 0), 0);

/** Where an area's name stands: its middle by area, or, where a bent area has that outside itself, the middle of the
 *  widest piece of the line through it. */
export function middleOf(o: readonly P2[]): P2 {
  let a = 0, x = 0, y = 0;
  o.forEach((p, i) => { const q = o[(i + 1) % o.length]!, k = p[0] * q[1] - q[0] * p[1]; a += k; x += (p[0] + q[0]) * k; y += (p[1] + q[1]) * k; });
  const mid: P2 = Math.abs(a) > 1e-9 ? [x / (3 * a), y / (3 * a)] : [o.reduce((s, p) => s + p[0], 0) / o.length, o.reduce((s, p) => s + p[1], 0) / o.length];
  const cuts: number[] = [];
  o.forEach((p, i) => { const q = o[(i + 1) % o.length]!; if ((p[1] > mid[1]) !== (q[1] > mid[1])) cuts.push(p[0] + (mid[1] - p[1]) / (q[1] - p[1]) * (q[0] - p[0])); });
  cuts.sort((m, n) => m - n);
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < cuts.length; i += 2) { const s: [number, number] = [cuts[i]!, cuts[i + 1]!]; if (mid[0] >= s[0] && mid[0] <= s[1]) return mid; if (!best || s[1] - s[0] > best[1] - best[0]) best = s; }
  return best ? [(best[0] + best[1]) / 2, mid[1]] : mid;
}

/** The last stretch of a line, at most `metres` long: what is drawn as a clear line, on top of the tint of all it has done. */
export const LATEST = 25;
export function latestPart(lines: RobotLines, metres = LATEST): RobotLines {
  const out: RobotLines = [];
  let left = metres;
  for (let i = lines.length - 1; i >= 0 && left > 1e-6; i--) {
    const l = lines[i]!, run: P2[] = l.length ? [l[l.length - 1]!] : [];
    for (let k = l.length - 2; k >= 0 && left > 1e-6; k--) {
      const a = run[run.length - 1]!, b = l[k]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]), u = d > left ? left / d : 1;
      run.push(u < 1 ? [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u] : b);
      left -= d;
    }
    if (run.length > 1) out.push(run.reverse());
  }
  return out.reverse();
}
/** How wide a strip a robot leaves finished, metres: about what mowers and vacuums are sold with (0.2-0.4, 0.15-0.3).
 *  Only for the tint; nothing is measured by it. */
export const SWATH: Record<RobotKind, number> = { mower: 0.35, vacuum: 0.25 };

/** After this long without news a robot is shown as it was last seen, and says so. Home Assistant writes nothing when
 *  nothing changes, so silence in the dock is no sign of anything: the tag still says how long ago it was heard. */
export const STALE_MS: Record<RobotActivity, number> = { working: 2 * 60e3, returning: 2 * 60e3, unknown: 10 * 60e3, paused: 30 * 60e3, error: 30 * 60e3, docked: Infinity };
export function robotFreshness(updated: string | number | null | undefined, now: number, activity: RobotActivity): RobotFreshness {
  const at = typeof updated === 'number' ? updated : updated ? Date.parse(updated) : NaN;
  if (!Number.isFinite(at)) return 'unknown';
  return now - at > STALE_MS[activity] ? 'stale' : 'ok';
}

/** What a lawn_mower's, vacuum's or activity sensor's state says it is doing. The words are Home Assistant's own states
 *  (lawn_mower: mowing, docked, paused, returning, error; vacuum: cleaning, docked, returning, idle, paused, error) and
 *  the ones the brands' own activity sensors use. */
export function robotActivity(state: unknown): RobotActivity {
  const s = String(state ?? '').toLowerCase();
  if (/error|stuck|fault|trapped|lifted/.test(s)) return 'error';
  if (/leav/.test(s)) return 'working';                                 // leaving the dock
  if (/return|go(?:ing)?[ _]?(?:home|to[ _]dock)|back/.test(s)) return 'returning';
  if (/pause|idle|stopped|stand/.test(s)) return 'paused';
  if (/dock|charg|parked|home/.test(s)) return 'docked';
  if (/mow|clean|cut|work|^on$/.test(s)) return 'working';
  return 'unknown';
}

// ------------------------------------------------------------------------------------------ the house file

/** What the house file says about following a robot (a device's `track`). */
export interface TrackSpec {
  source: TrackSource;
  /** The entity the source is about, when it is not the device's own (a GPS device tracker). */
  entity?: string;
  /** Two sensors with the position; with `mammotion` the mower's device tracker. */
  position?: string | { lat: string; lon: string } | { x: string; y: string };
  /** From the robot's own map to the site; with `gps` a correction in metres. */
  map?: RobotMapSpec;
  /** The same for each further map of a vacuum, by the robot's name or id of it (#957). */
  maps?: Record<string, RobotMapSpec>;
  /** The robot's own map names, each with the floor it is of. */
  floors?: Record<string, string>;
  /** The entity whose state is the name of the map it uses now, when its source does not say (#957). */
  selected?: string;
}
/** Where a track comes from: what any integration gives (gps, sensors), or one integration's own services, which the
 *  house opens for reading by naming it (response-services.ts, #951). A new one also goes in the schema, in
 *  the same order, and in robot-adapters/watch.ts. */
export const TRACK_SOURCES = ['gps', 'sensors', 'mammotion', 'roborock', 'ecovacs', 'dreame', 'xiaomi-map', 'valetudo', 'roomba'] as const;
/** The sources of the robot's own entity. */
const SERVICE_ENTITY: Partial<Record<string, string>> = { mammotion: 'lawn_mower', roborock: 'vacuum', ecovacs: 'vacuum', roomba: 'vacuum' };
/** The sources that read a vacuum's own map from an entity's attributes (#954, #956), and the kind of entity it is. */
const MAP_ENTITY: Partial<Record<string, string>> = { dreame: 'camera', 'xiaomi-map': 'camera', valetudo: 'sensor' };
export type TrackSource = (typeof TRACK_SOURCES)[number];
/** The vacuums that tell their map or their place in numbers of their own (#954-#956): nothing is shown before `track.map`
 *  (or one of `track.maps`) says how these lie on the floor. */
export const MAP_SOURCES: readonly string[] = ['dreame', 'xiaomi-map', 'valetudo', 'roborock', 'ecovacs', 'roomba'];
/** The device kinds that may be followed. A vacuum placed as a machine that runs (`running`) counts as a vacuum. */
export const ROBOT_KINDS: readonly string[] = ['mower', 'vacuum', 'running'];
export const robotKind = (kind: unknown): RobotKind => (kind === 'mower' ? 'mower' : 'vacuum');

const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const extra = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).find((k) => !keys.includes(k));

const FIT_KEYS = ['offset', 'rotate', 'scale', 'mirror', 'signature', 'dock', 'outside'];
function fitProblem(m: unknown, at: string): string | undefined {
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x), pair = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every(num);
  if (!isMap(m)) return `${at}: a mapping {offset, rotate, scale, mirror}`;
  const mk = extra(m, FIT_KEYS);
  if (mk) return `${at}.${mk}: unknown key (${FIT_KEYS.join(', ')})`;
  if (m.offset != null && !pair(m.offset)) return `${at}.offset: [x, y] in metres`;
  if (m.rotate != null && !num(m.rotate)) return `${at}.rotate: degrees counter-clockwise`;
  if (m.scale != null && !(num(m.scale) && (m.scale as number) > 0)) return `${at}.scale: metres for one of the robot's own units, more than 0`;
  for (const k of ['mirror', 'outside']) if (m[k] != null && typeof m[k] !== 'boolean') return `${at}.${k}: true or false`;
  if (m.signature != null && typeof m.signature !== 'string') return `${at}.signature: text, written when the map is lined up`;
  return m.dock != null && !pair(m.dock) ? `${at}.dock: [x, y] in the robot's own units` : undefined;
}
function mapProblem(v: Record<string, unknown>): string | undefined {
  const bad = v.map != null ? fitProblem(v.map, 'track.map') : undefined;
  if (bad) return bad;
  if (v.maps != null || v.selected != null) {
    if (!MAP_SOURCES.includes(v.source as string)) return `track.${v.maps != null ? 'maps' : 'selected'}: only for a vacuum with maps of its own (${MAP_SOURCES.join(', ')})`;
    if (v.selected != null && !(typeof v.selected === 'string' && ENTITY.test(v.selected))) return 'track.selected: the entity that says which map the robot uses, like select.robot_selected_map';
    if (v.maps != null && !isMap(v.maps)) return 'track.maps: {the robot\'s map name: {offset, rotate, scale, mirror}}';
    for (const [k, m] of Object.entries(v.maps ?? {})) { const p = fitProblem(m, `track.maps.${k}`); if (p) return p; }
  }
  if (v.floors != null && !(isMap(v.floors) && Object.values(v.floors).every((f) => typeof f === 'string' && f))) return 'track.floors: {the robot\'s map name: a floor id}';
  return undefined;
}

/** What is wrong with a device's `track:`, or undefined. */
export function trackProblem(v: unknown, kind?: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (kind !== undefined && !ROBOT_KINDS.includes(String(kind))) return `track: only a device of kind ${ROBOT_KINDS.join(', ')} is followed`;
  if (!isMap(v)) return 'track: a mapping {source, entity, position, map, maps, floors, selected}';
  const k = extra(v, ['source', 'entity', 'position', 'map', 'maps', 'floors', 'selected']);
  if (k) return `track.${k}: unknown key (source, entity, position, map, maps, floors, selected)`;
  if (!(TRACK_SOURCES as readonly string[]).includes(v.source as string)) return `track.source: one of ${TRACK_SOURCES.join(', ')}`;
  if (v.entity != null && !(typeof v.entity === 'string' && ENTITY.test(v.entity))) return 'track.entity: a Home Assistant entity like device_tracker.mower';
  const holder = MAP_ENTITY[v.source as string];
  if (holder && !(typeof v.entity === 'string' && v.entity.startsWith(holder + '.'))) return `track.entity: with ${v.source} the ${holder} that holds the vacuum's map, like ${holder}.vacuum_map`;
  if (holder && v.position != null) return `track.position: not used with ${v.source}`;
  const domain = SERVICE_ENTITY[v.source as string];
  if (domain && v.entity != null && !(v.entity as string).startsWith(domain + '.')) return `track.entity: with ${v.source} the robot's own ${domain} entity, or left out when the device has it`;
  const pos = v.position;
  if (domain && pos != null) return v.source === 'mammotion' && typeof pos === 'string' && /^device_tracker\.[a-z0-9_]+$/.test(pos) ? mapProblem(v) : v.source === 'mammotion' ? 'track.position: with mammotion the mower\'s device tracker, like device_tracker.mower' : `track.position: not used with ${v.source}`;
  if (pos != null) {
    const pair = isMap(pos) && !extra(pos, ['lat', 'lon']) ? [pos.lat, pos.lon] : isMap(pos) && !extra(pos, ['x', 'y']) ? [pos.x, pos.y] : [];
    if (pair.length !== 2 || !pair.every((e) => typeof e === 'string' && ENTITY.test(e))) return 'track.position: {lat: entity, lon: entity} or {x: entity, y: entity}';
  }
  if (v.source === 'gps' && v.entity == null && pos == null) return 'track: give entity (a device_tracker) or position {lat, lon}';
  if (v.source === 'gps' && isMap(pos) && 'x' in pos) return 'track.position: gps takes {lat, lon}; use source sensors for {x, y}';
  if (v.source === 'sensors' && !(isMap(pos) && 'x' in pos)) return 'track.position: sensors takes {x: entity, y: entity}';
  return mapProblem(v);
}

/** A device's `track:` read (checked before by trackProblem). */
export function trackSpec(v: unknown): TrackSpec | null {
  if (!isMap(v) || trackProblem(v)) return null;
  const spec = (m: Partial<RobotMapSpec>): RobotMapSpec => ({ offset: [...(m.offset ?? [0, 0])] as P2, rotate: m.rotate ?? 0, scale: m.scale ?? 1, ...(m.mirror && { mirror: true }),
    ...(m.signature && { signature: m.signature }), ...(m.dock && { dock: [...m.dock] as P2 }), ...(m.outside && { outside: true }) });
  const maps = Object.entries(v.maps ?? {}) as [string, Partial<RobotMapSpec>][];
  return {
    source: v.source as TrackSource,
    ...(v.entity != null && { entity: v.entity as string }),
    ...(v.position != null && { position: v.position as TrackSpec['position'] & {} }),
    ...(v.map != null && { map: spec(v.map as Partial<RobotMapSpec>) }),
    ...(maps.length && { maps: Object.fromEntries(maps.map(([name, m]) => [name, spec(m)])) }),
    ...(v.floors != null && { floors: { ...(v.floors as Record<string, string>) } }),
    ...(v.selected != null && { selected: v.selected as string }),
  };
}

/** A robot of the house, as twin.json `robots` and the adapters have it. */
export interface RobotDevice {
  id: string;
  kind: RobotKind;
  /** 'site' or a floor's id. */
  floor: string;
  name?: string;
  /** Its place in the house: where it stands when it is home. */
  at?: P2;
  entity?: string;
  /** The sensor that says what it is doing, when its own entity does not. */
  activity?: string;
  track: TrackSpec;
  /** The outlines of the rooms by floor, on the site: only for a vacuum whose map is checked (#957, robot-map.ts). */
  rooms?: Record<string, P2[][]>;
}

/** A robot in doubt: in its dock as it is drawn, and nothing else. Without a dock in the house it has no place at all. */
export function doubtful(t: RobotTrack, robot: Pick<RobotDevice, 'floor' | 'at'>, doubt: RobotDoubt): RobotTrack {
  const { position: _, dock: _dock, base: _base, progress: _progress, noMap: _noMap, ...rest } = t, { at, floor } = robot;
  return { ...rest, frame: floor, trail: [], route: [], done: [], areas: [], ...(at && { position: { x: at[0], y: at[1] }, dock: at }), doubt };
}
