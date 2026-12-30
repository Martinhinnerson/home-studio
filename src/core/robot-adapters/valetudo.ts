// Vacuums freed with Valetudo (#956): its own map as JSON, with the driven path AND the way it will take. Read 2026-12-29,
// on its main branch:
//   the map  https://github.com/Hypfer/Valetudo/blob/master/backend/lib/entities/map/ValetudoMap.js
//            ("Everything is int. Coordinates and size are in cm. The origin is found in the top-left corner")
//   on it    .../backend/lib/entities/map/entities/*.js: robot_position and charger_location {points: [x, y],
//            metaData.angle "0-360°. 0° being North"}, path and predicted_path {points: [x, y, x, y, ...]}, no_go_area
//            {points: four corners}, virtual_wall {points: two ends}
//   rooms    .../backend/lib/entities/map/MapLayer.js: compressedPixels [x, y, count, ...] in pixels of pixelSize cm
//   turning  .../frontend/src/map/structures/map_structures/RobotPositionMapStructure.ts (clockwise on a map with y down)
//   the JSON .../backend/lib/webserver/RobotRouter.js: GET /api/v2/robot/state/map
//
// So a fit has scale 0.01 and mirror: true. No Home Assistant entity of Valetudo's own has this map in its attributes: its
// camera has it inside a picture (valetudo-picture.ts). A RESTful sensor the user makes in Home Assistant does
// (docs/format.md), and that is what is read. An area where only mopping is off (no_mop_area) is no no-go zone.
import { simplifyRing } from '../../geom/freehand.ts';
import type { P2 } from '../spec.ts';
import { fence, isNum, listOf, nameOf, newest, type Attrs, type VacuumMap } from './vacuum-map.ts';

const pairs = (v: unknown): P2[] => {
  const n = listOf(v), out: P2[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) if (isNum(n[i]) && isNum(n[i + 1])) out.push([n[i] as number, n[i + 1] as number]);
  return out;
};

/** The outer edge of a room's pixels (runs [x, y, count]), in cm; the largest piece when it has several. */
export function pixelOutline(runs: unknown, size: number): P2[] | null {
  const r = listOf(runs), rows: [number, number, number][] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 2 < r.length; i += 3) {
    const [x, y, n] = [r[i], r[i + 1], r[i + 2]] as number[];
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(n) || n! < 1) return null;
    rows.push([x!, y!, n!]);
    x0 = Math.min(x0, x!); y0 = Math.min(y0, y!); x1 = Math.max(x1, x! + n!); y1 = Math.max(y1, y! + 1);
  }
  const w = x1 - x0 + 2, h = y1 - y0 + 2;
  if (!rows.length || !(w * h <= 4e6)) return null;                  // 4 million pixels of 5 cm: 100 by 100 m
  const on = new Uint8Array(w * h);
  for (const [x, y, n] of rows) on.fill(1, (y - y0 + 1) * w + x - x0 + 1, (y - y0 + 1) * w + x - x0 + 1 + n);
  // each edge between inside and outside once, with the inside on the same hand: they close into rings
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const, used = new Uint8Array(w * h);      // bit d: the edge that leaves this corner in direction d
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && on[y * w + x] === 1;
  /** Right, down, left, up from corner (x, y): the pixel on the inner hand is on, the one on the other hand off. */
  const edge = (x: number, y: number, d: number) => (d === 0 ? inside(x, y) && !inside(x, y - 1) : d === 1 ? inside(x - 1, y) && !inside(x, y) : d === 2 ? inside(x - 1, y - 1) && !inside(x - 1, y) : inside(x, y - 1) && !inside(x - 1, y - 1));
  let best: P2[] | null = null, most = 0;
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
    if (!edge(x, y, 0) || used[y * w + x]! & 1) continue;
    const ring: P2[] = [];
    let cx = x, cy = y, d = 0, area = 0, turned = true;
    for (let left = w * h * 4; left > 0 && !(used[cy * w + cx]! & (1 << d)); left--) {
      used[cy * w + cx]! |= 1 << d;
      const [dx, dy] = DIRS[d]!;
      if (turned) ring.push([cx, cy]);
      area += cx * (cy + dy) - (cx + dx) * cy;
      cx += dx; cy += dy;
      const next = [(d + 1) % 4, d, (d + 3) % 4].find((n) => edge(cx, cy, n));
      if (next === undefined) break;
      turned = next !== d;
      d = next;
    }
    if (area > most) { most = area; best = ring; }                   // holes go the other way round: a negative area
  }
  if (!best || best.length < 4) return null;
  return simplifyRing(best.map(([x, y]): P2 => [(x + x0 - 1) * size, (y + y0 - 1) * size]), size * 1.5);
}

export function valetudoMap(a: Attrs): VacuumMap | null {
  if (!isNum(a.pixelSize) || !(a.pixelSize > 0) || !Array.isArray(a.entities)) return null;
  const of = (type: string) => (a.entities as any[]).filter((e) => e && typeof e === 'object' && e.type === type);
  const robot = of('robot_position')[0], at = pairs(robot?.points)[0], angle = robot?.metaData?.angle, dock = pairs(of('charger_location')[0]?.points)[0];
  const lines = (type: string) => newest(of(type).map((e) => pairs(e.points))).filter((l) => l.length > 1), path = lines('path');
  const areas: VacuumMap['areas'] = [];
  listOf(a.layers).forEach((l: any, i) => {
    if (l?.type !== 'segment') return;
    const outline = pixelOutline(l.compressedPixels, a.pixelSize as number), name = nameOf(l.metaData?.name), id = l.metaData?.segmentId;
    if (outline) areas.push({ id: `room:${typeof id === 'string' || isNum(id) ? id : i}`, kind: 'room', outline, ...(name && { name }) });
  });
  of('no_go_area').forEach((e, i) => { const outline = pairs(e.points); if (outline.length > 2) areas.push({ id: `no-go:${i}`, kind: 'no-go', outline }); });
  of('virtual_wall').forEach((e, i) => { const [p, q] = pairs(e.points); if (p && q) areas.push({ id: `wall:${i}`, kind: 'no-go', outline: fence(p, q) }); });
  if (!at && !dock && !path.length && !areas.length) return null;
  // clockwise from up on a map whose y goes down: up is -90 from +x towards +y
  return { ...(at && { position: { at, ...(isNum(angle) && { heading: angle - 90 }) } }), ...(dock && { dock }), ...(path.length && { path }), route: lines('predicted_path'), areas, names: [] };
}
