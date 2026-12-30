// Sensor coverage planner (H5, #264), first slice: 2D, per floor. Motion/presence sensors (floor.motion) and cameras
// (devices of kind camera) see a fan clipped by field of view and range and blocked by walls. Doors and open
// passages let sight through, windows and solid wall do not. Per room: covered area, coverage %, uncovered cells,
// and for a room under a threshold the wall/corner position that would cover most of it.
// Angles are degrees counter-clockwise from +x (east), like wall angles. Lighting, contact placement and
// vacuum access are not modelled yet; wireless signal is core/radio.ts (#589).
import { lenRaw } from './display-units.ts';
import type { House, Floor, Wall, Room, P2 } from './spec.ts';

export type SensorKindFilter = 'motion' | 'camera';
export interface SensorSpec { fov: number; range: number }
/** Defaults per sensor kind: field of view (degrees) and range (metres). */
export const SENSOR_DEFAULTS: Record<string, SensorSpec> = {
  pir: { fov: 90, range: 7 },
  mmwave: { fov: 120, range: 6 },
  camera: { fov: 100, range: 10 },
};

export interface PlacedSensor {
  id: string; kind: 'pir' | 'mmwave' | 'camera'; room: string | null; at: P2; facing: number; fov: number; range: number;
  covered: number;         // m² of room floor it sees
  assumed: string[];       // which of facing/fov/range were defaults
}
export interface Candidate { at: P2; facing: number; fov: number; range: number; pct: number; gain: number }
export interface RoomCoverage {
  room: string; name: string; area: number; covered: number; pct: number; sensors: number;
  uncoveredCount: number; uncovered: P2[];           // cell centres, at most UNCOVERED_CAP of them
  candidate?: Candidate;
  grid?: { cells: P2[]; seen: Uint8Array };   // every floor cell and whether it is seen (option `full`, the editor overlay)
}
export interface FloorCoverage { floor: string; cell: number; threshold: number; sensors: PlacedSensor[]; rooms: RoomCoverage[]; skipped: string[]; assumptions: string[] }
export const UNCOVERED_CAP = 200;

type Quad = P2[];
export interface Piece { quad: Quad; box: [number, number, number, number]; low?: true }

/** A sensor or camera sees a person over a wall this high or lower (#888). */
const SEE_OVER = 1.25;

const D2R = Math.PI / 180;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const quadBox = (q: Quad): Piece['box'] => [Math.min(...q.map(p => p[0])), Math.min(...q.map(p => p[1])), Math.max(...q.map(p => p[0])), Math.max(...q.map(p => p[1]))];

/** The solid parts of a wall: its footprint minus the gaps of doors and open passages. */
export function wallPieces(w: Wall): Piece[] {
  const gaps = (w.ops ?? []).filter(o => o.kind !== 'window').map(o => [o.a, o.b] as [number, number]).sort((a, b) => a[0] - b[0]);
  const make = (u0: number, u1: number, quadOf: (a: number, b: number) => Quad): Piece[] => {
    const out: Piece[] = [];
    let cur = u0;
    for (const [a, b] of gaps) {
      if (a > cur + 1e-6) out.push({ quad: quadOf(cur, Math.min(a, u1)), box: [0, 0, 0, 0] });
      cur = Math.max(cur, b);
    }
    if (u1 > cur + 1e-6) out.push({ quad: quadOf(cur, u1), box: [0, 0, 0, 0] });
    for (const p of out) { p.box = quadBox(p.quad); if (w.height !== undefined && w.height <= SEE_OVER) p.low = true; }
    return out;
  };
  if (w.angle != null && w.origin && w.length != null) {
    const a = w.angle * D2R, u: P2 = [Math.cos(a), Math.sin(a)], n: P2 = [-u[1], u[0]], h = (w.thickness ?? 0.12) / 2;
    const at = (s: number, t: number): P2 => [w.origin![0] + u[0] * s + n[0] * t, w.origin![1] + u[1] * s + n[1] * t];
    return make(0, w.length, (s0, s1) => [at(s0, -h), at(s1, -h), at(s1, h), at(s0, h)]);
  }
  const [x0, y0, x1, y1] = w.rect;
  return w.horiz
    ? make(x0, x1, (a, b) => [[a, y0], [b, y0], [b, y1], [a, y1]])
    : make(y0, y1, (a, b) => [[x0, a], [x0, b], [x1, b], [x1, a]]);
}

export const inQuad = (p: P2, q: Quad, eps = 1e-6): boolean => {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length];
    const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (Math.abs(c) / len <= eps) continue;
    const s = c > 0 ? 1 : -1;
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
};

/** Does the open segment p..c cross the edge a..b? */
export function crosses(p: P2, c: P2, a: P2, b: P2): boolean {
  const d1x = c[0] - p[0], d1y = c[1] - p[1], d2x = b[0] - a[0], d2y = b[1] - a[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return false;
  const t = ((a[0] - p[0]) * d2y - (a[1] - p[1]) * d2x) / den;
  const s = ((a[0] - p[0]) * d1y - (a[1] - p[1]) * d1x) / den;
  return t > 1e-9 && t < 1 - 1e-9 && s >= 0 && s <= 1;
}

function blocked(p: P2, c: P2, pieces: Piece[]): boolean {
  const bx0 = Math.min(p[0], c[0]), bx1 = Math.max(p[0], c[0]), by0 = Math.min(p[1], c[1]), by1 = Math.max(p[1], c[1]);
  for (const pc of pieces) {
    if (pc.box[2] < bx0 || pc.box[0] > bx1 || pc.box[3] < by0 || pc.box[1] > by1) continue;
    const q = pc.quad;
    for (let i = 0; i < 4; i++) if (crosses(p, c, q[i], q[(i + 1) % 4])) return true;
  }
  return false;
}

const inRect = (p: P2, r: number[]) => p[0] >= r[0] && p[0] < r[2] && p[1] >= r[1] && p[1] < r[3];
function inPoly(p: P2, pts: P2[]): boolean {
  let ins = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
export const inRoom = (p: P2, r: Room) => (r.points && r.points.length >= 3 ? inPoly(p, r.points) : r.rects.some(x => inRect(p, x)));

interface Cam { at: P2; facing: number; fov: number; range: number }
function sees(s: Cam, c: P2, pieces: Piece[]): boolean {
  const dx = c[0] - s.at[0], dy = c[1] - s.at[1], d = Math.hypot(dx, dy);
  if (d > s.range) return false;
  if (d > 1e-9) {
    let da = Math.atan2(dy, dx) / D2R - s.facing;
    da = ((da % 360) + 540) % 360 - 180;
    if (Math.abs(da) > s.fov / 2 + 1e-6) return false;
  }
  return !blocked(s.at, c, pieces);
}

/** The pieces a sensor at `at` is not blocked by: those it is inside. On a wall's face it is not inside, so the wall still blocks. */
const deepIn = (p: P2, q: Quad): boolean => {
  const d = q.map((a, i) => { const b = q[(i + 1) % q.length]; return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1); });
  return d.every(v => v > 1e-3) || d.every(v => v < -1e-3);
};
const mountsOf = (at: P2, pieces: Piece[]) => pieces.filter(p => deepIn(at, p.quad));

/** The outline of what one sensor sees (its fan, cut off at walls), for drawing: the sensor first, then the arc. */
export function visibleFan(floor: Floor, s: { at: P2; facing: number; fov: number; range: number }): P2[] {
  const all = floor.walls.flatMap(wallPieces), mount = mountsOf(s.at, all);
  const pieces = all.filter(p => !p.low && !mount.includes(p) && p.box[0] <= s.at[0] + s.range && p.box[2] >= s.at[0] - s.range && p.box[1] <= s.at[1] + s.range && p.box[3] >= s.at[1] - s.range);
  const half = Math.min(s.fov, 360) / 2;
  const angles: number[] = [];
  for (let a = -half; a < half; a += 1.5) angles.push(a);
  angles.push(half);
  // a ray to each side of every wall corner, so the shadow edges are sharp
  for (const pc of pieces) for (const v of pc.quad) {
    const rel = (((Math.atan2(v[1] - s.at[1], v[0] - s.at[0]) / D2R - s.facing) % 360) + 540) % 360 - 180;
    for (const a of [rel - 0.02, rel + 0.02]) if (Math.abs(a) < half) angles.push(a);
  }
  angles.sort((a, b) => a - b);
  const out: P2[] = s.fov < 360 ? [[s.at[0], s.at[1]]] : [];
  for (const a of angles) {
    const r = (s.facing + a) * D2R, dx = Math.cos(r), dy = Math.sin(r);
    let t = s.range;
    for (const pc of pieces) for (let i = 0; i < 4; i++) {
      const p = pc.quad[i], q = pc.quad[(i + 1) % 4];
      const ex = q[0] - p[0], ey = q[1] - p[1], den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const u = ((p[0] - s.at[0]) * ey - (p[1] - s.at[1]) * ex) / den, w = ((p[0] - s.at[0]) * dy - (p[1] - s.at[1]) * dx) / den;
      if (u > 1e-6 && u < t && w >= 0 && w <= 1) t = u;
    }
    out.push([s.at[0] + dx * t, s.at[1] + dy * t]);
  }
  return out;
}

export interface CoverageOptions { floor?: string; kind?: SensorKindFilter; cell?: number; threshold?: number; full?: boolean }

export function floorCoverage(floor: Floor, opts: CoverageOptions = {}): FloorCoverage {
  const cell = opts.cell ?? 0.1, threshold = opts.threshold ?? 80;
  const pieces = floor.walls.flatMap(wallPieces);
  const skipped: string[] = [];
  const assumptions = [
    `2D plan view: a sensor sees every floor cell in its fan regardless of height, furniture or the sensor's mounting height (${lenRaw(cell)} cells)`,
    'walls block sight; doors and open passages let it through (doors are taken as open); windows block it',
    `defaults when not given: PIR 90°/${lenRaw(7)}, mmWave presence 120°/${lenRaw(6)}, camera 100°/${lenRaw(10)} (fov/range); a sensor with no facing looks at the middle of its room`,
    'angles are degrees counter-clockwise from east (+x); a sensor inside a wall (not just on its face) is not blocked by that wall',
    `a candidate is the best wall/corner position (${lenRaw(0.15)} inside the room, facing 8 directions) for a room under ${threshold}%; it adds to the sensors already there`,
    ...(pieces.some(p => p.low) ? [`a wall up to ${lenRaw(SEE_OVER)} high is seen over`] : []),
    'not modelled here: lighting, contact placement, vacuum access, multi-floor sight (wireless signal: coverage --tech)',
  ];

  // room cells
  const rooms = floor.rooms.map(room => {
    const cells: P2[] = [];
    const xs = room.points?.length ? room.points.map(p => p[0]) : room.rects.flatMap(r => [r[0], r[2]]);
    const ys = room.points?.length ? room.points.map(p => p[1]) : room.rects.flatMap(r => [r[1], r[3]]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    for (let i = Math.floor(x0 / cell); i * cell < x1; i++) for (let j = Math.floor(y0 / cell); j * cell < y1; j++) {
      const c: P2 = [(i + 0.5) * cell, (j + 0.5) * cell];
      if (inRoom(c, room) && !pieces.some(p => inQuad(c, p.quad, 0))) cells.push(c);
    }
    return { room, cells };
  });
  const roomAt = (p: P2) => floor.rooms.find(r => inRoom(p, r)) ?? null;
  const centroid = (cs: P2[]): P2 => cs.length ? [cs.reduce((a, c) => a + c[0], 0) / cs.length, cs.reduce((a, c) => a + c[1], 0) / cs.length] : [0, 0];

  // sensors
  const sensors: PlacedSensor[] = [];
  const add = (id: string, kind: PlacedSensor['kind'], roomKey: string | null, at: P2, raw: any) => {
    const def = SENSOR_DEFAULTS[kind], assumed: string[] = [];
    const fov = num(raw.fov) ?? (assumed.push('fov'), def.fov), range = num(raw.range) ?? (assumed.push('range'), def.range);
    let facing = num(raw.facing);
    if (facing == null && kind === 'camera' && num(raw.rot) != null) facing = 90 + raw.rot;   // rot 0 faces north, turns counter-clockwise (like audio.ts)
    if (facing == null) {
      assumed.push('facing');
      const rc = rooms.find(r => r.room.key === (roomKey ?? roomAt(at)?.key));
      const c = rc ? centroid(rc.cells) : at;
      // a camera in no room and without `rot` stands as every item does then: facing north (#969)
      facing = !rc && kind === 'camera' ? 90 : Math.atan2(c[1] - at[1], c[0] - at[0]) / D2R;
    }
    sensors.push({ id, kind, room: roomKey ?? roomAt(at)?.key ?? null, at: [at[0], at[1]], facing, fov, range, covered: 0, assumed });
  };
  const wantMotion = !opts.kind || opts.kind === 'motion', wantCam = !opts.kind || opts.kind === 'camera';
  if (wantMotion) floor.motion.forEach((m: any, k) => {
    const id = `${floor.id}.motion[${k}]`;
    if (!Array.isArray(m.at) || m.at.length < 2 || !m.at.every(Number.isFinite)) { skipped.push(`${id}: no at [x, y], cannot place it`); return; }
    add(id, m.kind === 'mmwave' || m.kind === 'presence' ? 'mmwave' : 'pir', m.room ?? null, [m.at[0], m.at[1]], m);
  });
  if (wantCam) for (const d of floor.devices as any[]) {
    if (d.kind !== 'camera' && d.type !== 'camera') continue;
    if (!Array.isArray(d.at)) { skipped.push(`${d.src}: no at`); continue; }
    add(d.uid ?? d.src, 'camera', null, [d.at[0], d.at[1]], { ...d, facing: typeof d.facing === 'number' ? d.facing : undefined });
  }

  const seen = rooms.map(r => new Uint8Array(r.cells.length));
  sensors.forEach(s => {
    const mount = mountsOf(s.at, pieces);
    const visible = pieces.filter(p => !p.low && !mount.includes(p));
    rooms.forEach((r, ri) => r.cells.forEach((c, ci) => {
      if (sees(s, c, visible)) { seen[ri][ci] = 1; s.covered += cell * cell; }
    }));
    s.covered = Math.round(s.covered * 100) / 100;
  });

  const round2 = (v: number) => Math.round(v * 100) / 100;
  const out: RoomCoverage[] = [];
  rooms.forEach((r, ri) => {
    if (!r.cells.length) return;
    const covered = seen[ri].reduce((a, v) => a + v, 0);
    const unc = r.cells.filter((_, ci) => !seen[ri][ci]);
    const rc: RoomCoverage = {
      room: r.room.key, name: r.room.name, area: round2(r.cells.length * cell * cell), covered: round2(covered * cell * cell),
      pct: Math.round(1000 * covered / r.cells.length) / 10, sensors: sensors.filter(s => s.room === r.room.key).length,
      uncoveredCount: unc.length, uncovered: unc.slice(0, UNCOVERED_CAP).map(c => [round2(c[0]), round2(c[1])] as P2),
    };
    if (opts.full) rc.grid = { cells: r.cells, seen: seen[ri] };
    if (rc.pct < threshold) rc.candidate = bestCandidate(r.room, r.cells, seen[ri], pieces, wantCam && !wantMotion ? 'camera' : 'pir', centroid(r.cells));
    out.push(rc);
  });
  return { floor: floor.id, cell, threshold, sensors, rooms: out, skipped, assumptions };
}

function bestCandidate(room: Room, cells: P2[], seen: Uint8Array, pieces: Piece[], kind: 'pir' | 'camera', mid: P2): Candidate | undefined {
  const inset = 0.15, spots: P2[] = [];
  const base = seen.reduce((a, v) => a + v, 0);
  const rects = room.points?.length ? [] : room.rects;
  const edge = (a: P2, b: P2) => {
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let i = 0; i <= n; i++) spots.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
  };
  for (const r of rects) {
    const [x0, y0, x1, y1] = [r[0] + inset, r[1] + inset, r[2] - inset, r[3] - inset];
    if (x1 > x0 && y1 > y0) { edge([x0, y0], [x1, y0]); edge([x1, y0], [x1, y1]); edge([x1, y1], [x0, y1]); edge([x0, y1], [x0, y0]); }
  }
  if (room.points?.length) {
    const pts = room.points, c = mid;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const move = (p: P2): P2 => { const d = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1; return [p[0] + (c[0] - p[0]) / d * inset, p[1] + (c[1] - p[1]) / d * inset]; };
      edge(move(a), move(b));
    }
  }
  const def = SENSOR_DEFAULTS[kind], tall = pieces.filter(p => !p.low);
  let best: Candidate | undefined, bestN = base;
  const seenKey = new Set<string>();
  for (const at of spots) {
    const key = at.map(v => v.toFixed(2)).join();
    if (seenKey.has(key) || !inRoom(at, room) || pieces.some(p => inQuad(at, p.quad, 0))) continue;
    seenKey.add(key);
    for (let f = 0; f < 8; f++) {
      const facing = f * 45;
      let n = 0;
      for (let i = 0; i < cells.length; i++) if (seen[i] || sees({ at, facing, fov: def.fov, range: def.range }, cells[i], tall)) n++;
      if (n > bestN) { bestN = n; best = { at: [Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100], facing, fov: def.fov, range: def.range, pct: 0, gain: 0 }; }
    }
  }
  if (best) { best.pct = Math.round(1000 * bestN / cells.length) / 10; best.gain = Math.round(1000 * (bestN - base) / cells.length) / 10; }
  return best;
}

export function houseCoverage(house: House, opts: CoverageOptions = {}): FloorCoverage[] {
  const floors = opts.floor ? house.floors.filter(f => f.id === opts.floor) : house.floors;
  return floors.map(f => floorCoverage(f, opts));
}
