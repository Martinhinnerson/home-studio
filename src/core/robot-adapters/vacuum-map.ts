// A vacuum's own map (#954, #956): one neutral form in the robot's OWN units and directions, before `track.map` puts it on
// the floor, and the small readers the adapters share (dreame.ts, xiaomi-map.ts, valetudo.ts). A value that is missing or
// not shaped as the integration's source says gives nothing: never an error, never a guess. Pure.
import { fromCalibration, type RobotAreaKind, type RobotMapFit, composeFits } from '../robot-track.ts';
import type { P2 } from '../spec.ts';

export interface VacuumMap {
  /** `heading`: degrees from the robot's +x towards its +y. */
  position?: { at: P2; heading?: number };
  dock?: P2;
  /** Where it has driven, when the integration gives it; oldest first. */
  path?: P2[][];
  /** Where it says it will drive. */
  route: P2[][];
  areas: { id: string; name?: string; kind: RobotAreaKind; outline: P2[] }[];
  /** What the robot calls this map: its name and id, whichever it gives. */
  names: string[];
}
export type Attrs = Readonly<Record<string, unknown>>;

/** A path keeps at most this many points; the oldest go. */
export const PATH_CAP = 2000;
const AREA_CAP = 200;

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const nameOf = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** {x, y} */
export const pointOf = (v: unknown): P2 | undefined => (isMap(v) && isNum(v.x) && isNum(v.y) ? [v.x, v.y] : undefined);
/** {x, y, a}: `a` in degrees from +x towards +y. */
export function placeOf(v: unknown): VacuumMap['position'] {
  const at = pointOf(v), a = (v as { a?: unknown } | undefined)?.a;
  return at && { at, ...(isNum(a) && { heading: a }) };
}
/** {x0, y0, x1, y1, x2, y2, x3, y3}: four corners, one after the other; turned about their middle by `angle`. */
export function fourCorners(v: unknown): P2[] | undefined {
  if (!isMap(v)) return undefined;
  const c = [0, 1, 2, 3].map((i) => [v[`x${i}`], v[`y${i}`]]);
  if (!c.every((p) => p.every(isNum))) return undefined;
  const pts = c as P2[], turn = isNum(v.angle) ? v.angle * Math.PI / 180 : 0;
  if (!turn) return pts;
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4, cos = Math.cos(turn), sin = Math.sin(turn);
  return pts.map(([x, y]): P2 => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
}
const twoCorners = (v: unknown): [P2, P2] | undefined =>
  (isMap(v) && isNum(v.x0) && isNum(v.y0) && isNum(v.x1) && isNum(v.y1) ? [[v.x0, v.y0], [v.x1, v.y1]] : undefined);
/** A wall nobody built: a line, kept as an outline there and back again. */
export const fence = (a: P2, b: P2): P2[] => [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]];

export const noGoAreas = (v: unknown): VacuumMap['areas'] =>
  listOf(v).slice(0, AREA_CAP).flatMap((a, i) => { const outline = fourCorners(a); return outline ? [{ id: `no-go:${i}`, kind: 'no-go' as const, outline }] : []; });
export const virtualWalls = (v: unknown): VacuumMap['areas'] =>
  listOf(v).slice(0, AREA_CAP).flatMap((w, i) => { const l = twoCorners(w); return l ? [{ id: `wall:${i}`, kind: 'no-go' as const, outline: fence(...l) }] : []; });
/** {room number: {x0, y0, x1, y1, name}}: the box round each room, square to the robot's own map. Not the room's shape:
 *  neither integration gives that. */
export function roomBoxes(v: unknown): VacuumMap['areas'] {
  return (isMap(v) ? Object.entries(v) : []).slice(0, AREA_CAP).flatMap(([id, r]) => {
    const b = twoCorners(r), name = nameOf((r as { name?: unknown } | null)?.name);
    if (!b || b[0][0] === b[1][0] || b[0][1] === b[1][1]) return [];
    const [[x0, y0], [x1, y1]] = b;
    return [{ id: `room:${id}`, kind: 'room' as const, outline: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[], ...(name && { name }) }];
  });
}

/** The newest `cap` points of a line in runs. */
export function newest<T>(lines: readonly (readonly T[])[], cap = PATH_CAP): T[][] {
  const out: T[][] = [];
  for (let i = lines.length - 1, left = cap; i >= 0 && left > 0; i--) {
    const l = lines[i]!.slice(-left);
    left -= l.length;
    if (l.length) out.unshift(l);
  }
  return out;
}

/** From the vacuum's own coordinates to the site, when it is the map's PICTURE that was lined up with the house
 *  (`picture`: from its pixels, x right and y down, to the site): through the calibration points both integrations give. */
export function fitThroughPicture(calibration: unknown, picture: RobotMapFit): RobotMapFit | null {
  const own = fromCalibration(calibration);
  return own && composeFits(own.fit, picture);
}

// ------------------------------------------------------------------------- what may leave the server

const pick = (v: unknown, keys: readonly string[]): Record<string, unknown> | undefined => {
  if (!isMap(v)) return undefined;
  const out: Record<string, unknown> = {};
  for (const k of keys) { const x = v[k]; if (isNum(x) || (k === 'name' && typeof x === 'string')) out[k] = x; }
  return out;
};
const POINT = ['x', 'y', 'a'], BOX = ['x0', 'y0', 'x1', 'y1', 'name'], CORNERS = ['x0', 'y0', 'x1', 'y1', 'x2', 'y2', 'x3', 'y3', 'angle'];
const each = (keys: readonly string[]) => (v: unknown) => listOf(v).slice(0, AREA_CAP).flatMap((x) => pick(x, keys) ?? []);
const point = (v: unknown) => pick(v, POINT);
/** The lines of a map extractor's path: {path: [[{x, y}]]}. */
export const pathRuns = (v: unknown): unknown[][] => listOf(isMap(v) ? v.path : undefined).filter(Array.isArray);
const path = (v: unknown) => (isMap(v) ? { path: newest(pathRuns(v)).map((l) => l.flatMap((p) => pick(p, ['x', 'y']) ?? [])) } : undefined);
const text = (v: unknown) => (typeof v === 'string' || isNum(v) ? v : undefined);
const CAMERA: Record<string, (v: unknown) => unknown> = {
  vacuum_position: point, charger_position: point, charger: point, path, goto_predicted_path: path,
  rooms: (v) => (isMap(v) ? Object.fromEntries(Object.entries(v).slice(0, AREA_CAP).flatMap(([k, r]) => { const b = pick(r, BOX); return b ? [[k, b]] : []; })) : undefined),
  no_go_areas: each(CORNERS), virtual_walls: each(BOX.slice(0, 4)), walls: each(BOX.slice(0, 4)),
  map_id: text, map_name: text,
  calibration_points: (v) => listOf(v).slice(0, 10).flatMap((c) => { const vacuum = pick((c as any)?.vacuum, ['x', 'y']), map = pick((c as any)?.map, ['x', 'y']); return vacuum && map ? [{ vacuum, map }] : []; }),
};
const ENTITY = { robot_position: 1, charger_location: 1, path: 0, predicted_path: 0, no_go_area: 0, virtual_wall: 0 } as Record<string, number>;
/** Numbers in all rooms' pixel runs together; a map with more is sent without its rooms. */
const PIXEL_CAP = 150_000;

/** The map part of an entity's attributes, cut to what the adapters read: no picture, no address, no token, and a path of
 *  at most PATH_CAP points. Null: this entity has no vacuum map. */
export function mapAttributes(entity: string, a: Attrs | null | undefined): Record<string, unknown> | null {
  if (!a) return null;
  if (entity.startsWith('camera.') && ('vacuum_position' in a || 'calibration_points' in a)) {
    const out: Record<string, unknown> = {};
    for (const [k, read] of Object.entries(CAMERA)) { const v = k in a ? read(a[k]) : undefined; if (v !== undefined) out[k] = v; }
    return out;
  }
  if (entity.startsWith('vacuum.') && typeof a.position === 'string' && a.position.length < 100) return { position: a.position };      // Roomba (#955)
  if (entity.startsWith('sensor.') && isNum(a.pixelSize) && Array.isArray(a.entities)) {
    const entities = a.entities.slice(0, 1000).flatMap((e: any) => {
      if (!isMap(e) || typeof e.type !== 'string' || !Object.hasOwn(ENTITY, e.type) || !Array.isArray(e.points)) return [];
      const angle = (e.metaData as any)?.angle;
      return [{ type: e.type, points: e.points.slice(-2 * PATH_CAP), ...(ENTITY[e.type] && isNum(angle) && { metaData: { angle } }) }];
    });
    let left = PIXEL_CAP;
    const layers = listOf(a.layers).slice(0, AREA_CAP).flatMap((l: any) => {
      if (l?.type !== 'segment' || !Array.isArray(l.compressedPixels)) return [];
      left -= l.compressedPixels.length;
      return [{ type: 'segment', compressedPixels: l.compressedPixels, metaData: { segmentId: text(l.metaData?.segmentId), name: text(l.metaData?.name) } }];
    });
    return { pixelSize: a.pixelSize, entities, ...(left >= 0 && layers.length && { layers }) };
  }
  return null;
}
