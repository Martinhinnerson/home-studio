// People in a room (#967). A motion entry of the house file may say which sensors give its targets, as a millimetre-wave
// radar does, and which zones it has: `targets: [{x: sensor.a, y: sensor.b}]`, `zones: [{rect: [x1, y1, x2, y2], entity?}]`.
// The radar's own axes: y straight out from it, x to its right (minus to its left, as the LD2450 in ESPHome). With the
// entry's `at` and `facing` (degrees counter-clockwise from east, as in coverage.ts) that is a place on the floor. A
// building at an angle keeps its own metres here; the viewer turns the finished place (frame.ts).
//
// Where somebody is comes from live states alone and is never written: this file knows sensors, zones and arithmetic.
// What is missing, wrong or old gives null, never a guess.
import type { House, P2, Room } from './spec.ts';

export const MAX_TARGETS = 10, MAX_ZONES = 10;
/** A target farther outside its sensor's room than this is another room's, or noise; metres. */
export const OUTSIDE = 0.5;
/** A target's sensors not heard of for this long say nothing about now. */
export const TARGET_STALE_MS = 5 * 60e3;

const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isEntity = (v: unknown): v is string => typeof v === 'string' && ENTITY.test(v);
const unknownKey = (v: Record<string, unknown>, known: string[]) => Object.keys(v).find((k) => !known.includes(k));

export type Rect = [number, number, number, number];
export interface RadarTarget { x: string; y: string }
export interface RadarZone { rect: Rect; entity?: string }

/** Why one entry of `targets` cannot be used, or null. */
function targetProblem(v: unknown): string | null {
  if (!isObj(v)) return 'is {x: sensor.…, y: sensor.…}';
  const other = unknownKey(v, ['x', 'y']);
  if (other) return `has no key '${other}' (x, y)`;
  for (const k of ['x', 'y']) if (!isEntity(v[k])) return `needs ${k}, the sensor with its ${k}, like sensor.radar_target_1_${k}`;
  return v.x === v.y ? 'has the same sensor for x and y' : null;
}
/** Why one entry of `zones` cannot be used, or null. */
function zoneProblem(v: unknown): string | null {
  if (!isObj(v)) return 'is {rect: [x1, y1, x2, y2], entity: …}';
  const other = unknownKey(v, ['rect', 'entity']);
  if (other) return `has no key '${other}' (rect, entity)`;
  const r = v.rect;
  if (!Array.isArray(r) || r.length !== 4 || !r.every(finite)) return 'needs rect: [x1, y1, x2, y2] in metres from the sensor';
  if (r[0] === r[2] || r[1] === r[3]) return 'is no rectangle: its two corners lie on one line';
  if (r.some((n) => Math.abs(n) > 100)) return 'has a rect over 100 m from the sensor (rect is in metres, not millimetres)';
  return v.entity === undefined || isEntity(v.entity) ? null : 'has an entity that is not an entity id';
}

const LISTS = { targets: [targetProblem, MAX_TARGETS], zones: [zoneProblem, MAX_ZONES] } as const;
export type RadarList = keyof typeof LISTS;

/** What is wrong with a whole `targets:` or `zones:`, or null. */
export function radarListProblem(key: RadarList, v: unknown): string | null {
  const [one, max] = LISTS[key];
  if (!Array.isArray(v)) return `${key} is a list`;
  if (v.length > max) return `${key} has ${v.length} entries, at most ${max}`;
  for (const [i, x] of v.entries()) { const why = one(x); if (why) return `${key}[${i}] ${why}`; }
  return null;
}

/** What `check` says about a motion entry of the file. */
export function radarProblems(m: unknown): string[] {
  if (!isObj(m)) return [];
  const out: string[] = [];
  for (const k of ['targets', 'zones'] as const) if (m[k] !== undefined && m[k] !== null) { const why = radarListProblem(k, m[k]); if (why) out.push(why); }
  if (Array.isArray(m.targets) && m.targets.length || Array.isArray(m.zones) && m.zones.length) {
    const missing = [Array.isArray(m.at) ? '' : 'at', finite(m.facing) ? '' : 'facing'].filter(Boolean);
    if (missing.length) out.push(`targets and zones need ${missing.join(' and ')}: without it nobody is shown`);
  }
  return out;
}

const goodTargets = (v: unknown): RadarTarget[] => (Array.isArray(v) ? v.filter((x) => !targetProblem(x)).slice(0, MAX_TARGETS).map((x) => ({ x: x.x, y: x.y })) : []);
const goodZones = (v: unknown): RadarZone[] => (Array.isArray(v) ? v.filter((x) => !zoneProblem(x)).slice(0, MAX_ZONES).map((x) => ({ rect: [...x.rect] as Rect, ...(x.entity ? { entity: x.entity } : {}) })) : []);

// ---- where a target is --------------------------------------------------------------------------------------------

const METRES: Record<string, number> = { mm: 0.001, cm: 0.01, dm: 0.1, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048, yd: 0.9144 };
/** A length sensor's state in metres, by its own unit; null without a number or a unit of length. */
export function metresOf(state: unknown, unit: unknown): number | null {
  const n = typeof state === 'number' ? state : typeof state === 'string' && state.trim() !== '' ? Number(state) : NaN;
  const k = typeof unit === 'string' ? METRES[unit.trim()] : undefined;
  return Number.isFinite(n) && k !== undefined ? n * k : null;
}

/** A point of the radar's own [x to its right, y straight out], metres, on the floor it hangs over. */
export function radarPoint(at: readonly number[], facing: number, x: number, y: number): P2 {
  const q = ((facing / 90) % 4 + 4) % 4, a = facing * Math.PI / 180;
  const [c, s] = Number.isInteger(q) ? ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[q]! : [Math.cos(a), Math.sin(a)];
  return [at[0]! + y * c + x * s, at[1]! + y * s - x * c];
}

/** The other way: a point of the floor as the radar says it, [x, y] in metres. */
export function toRadar(at: readonly number[], facing: number, p: readonly number[]): P2 {
  const [ux, uy] = radarPoint([0, 0], facing, 0, 1), dx = p[0]! - at[0]!, dy = p[1]! - at[1]!;
  return [dx * uy - dy * ux, dx * ux + dy * uy];
}

/** The sensor's room, as the points of an outline or as rectangles. */
export interface RoomShape { points?: P2[]; rects?: Rect[] }
function toSegment(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
/** How far outside a room a point is; 0 inside it. */
export function outsideBy(p: P2, room: RoomShape): number {
  if (room.points && room.points.length > 2) {
    const pts = room.points;
    let inside = false, near = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i]!, b = pts[j]!;
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
      near = Math.min(near, toSegment(p, a, b));
    }
    return inside ? 0 : near;
  }
  return Math.min(Infinity, ...(room.rects ?? []).map((r) => Math.hypot(Math.max(r[0] - p[0], 0, p[0] - r[2]), Math.max(r[1] - p[1], 0, p[1] - r[3]))));
}

/** How far a point inside a room is from its nearest wall; 0 outside. Each rectangle for itself. */
export function clearIn(p: P2, room: RoomShape): number {
  if (outsideBy(p, room) > 0) return 0;
  if (room.points && room.points.length > 2) return Math.min(...room.points.map((a, i, all) => toSegment(p, a, all[(i + 1) % all.length]!)));
  return Math.max(0, ...(room.rects ?? []).map((r) => Math.min(p[0] - r[0], r[2] - p[0], p[1] - r[1], r[3] - p[1])));
}

/** A radar as twin.json `people.radars` has it: sensor names, zones and its room. All in its floor's own metres. */
export interface TwinRadar { floor: string; room: string; at: P2; facing: number; shape: RoomShape; targets?: [x: string, y: string][]; zones?: RadarZone[] }

/** Where one target is on the floor. `x`, `y`: metres from the sensor, null when not known. 0, 0 is no target. */
export function targetPlace(r: Pick<TwinRadar, 'at' | 'facing' | 'shape'>, x: number | null, y: number | null): P2 | null {
  if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return null;
  const p = radarPoint(r.at, r.facing, x, y);
  return outsideBy(p, r.shape) <= OUTSIDE + 1e-9 ? p : null;
}

export interface TargetState { state?: unknown; attributes?: Record<string, unknown> | null; last_updated?: string | null; last_changed?: string | null; last_reported?: string | null }
/** One target from its two sensors' states. */
export function targetFrom(r: TwinRadar, x: TargetState | null | undefined, y: TargetState | null | undefined): P2 | null {
  if (!x || !y) return null;
  return targetPlace(r, metresOf(x.state, x.attributes?.unit_of_measurement), metresOf(y.state, y.attributes?.unit_of_measurement));
}
/** The time (ms) a state is from: its newest stamp; null without one. */
export function stampOf(s: TargetState | null | undefined): number | null {
  const all = [s?.last_reported, s?.last_updated, s?.last_changed].map((v) => (typeof v === 'string' ? Date.parse(v) : NaN)).filter(Number.isFinite);
  return all.length ? Math.max(...all) : null;
}

/** A zone's four corners on the floor. */
export const zoneCorners = (r: Pick<TwinRadar, 'at' | 'facing'>, [x1, y1, x2, y2]: Rect): P2[] => ([[x1, y1], [x2, y1], [x2, y2], [x1, y2]] as const).map(([x, y]) => radarPoint(r.at, r.facing, x, y));
/** Somebody is in the zone: its entity is on, or counts more than none. */
export const zoneOn = (state: unknown): boolean => state === 'on' || (state !== '' && state !== null && typeof state !== 'boolean' && Number(state) > 0);

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
export const shapeOf = (room: Room): RoomShape => (room.points && room.points.length > 2 ? { points: room.points.map((p) => [r3(p[0]), r3(p[1])] as P2) } : { rects: room.rects.map((r) => r.map(r3) as Rect) });

/** The radars that can show where somebody is: those with a place, a direction, a room and something to read. */
export function houseRadars(house: House): TwinRadar[] {
  return house.floors.flatMap((f) => (f.motion as unknown[]).flatMap((m): TwinRadar[] => {
    if (!isObj(m) || !Array.isArray(m.at) || !m.at.slice(0, 2).every(finite) || m.at.length < 2 || !finite(m.facing)) return [];
    const targets = goodTargets(m.targets), zones = goodZones(m.zones), room = f.rooms.find((r) => r.key === String(m.room));
    if (!room || (!targets.length && !zones.length)) return [];
    return [{ floor: f.id, room: room.key, at: [m.at[0], m.at[1]] as P2, facing: m.facing, shape: shapeOf(room),
      ...(targets.length ? { targets: targets.map((t): [string, string] => [t.x, t.y]) } : {}), ...(zones.length ? { zones } : {}) }];
  }));
}
