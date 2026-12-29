// Room lighting report (G2, #257): per room lux min/avg/max/uniformity from the lamps that state their output
// (`lumens`, `lm_m`, or `watts` at LIGHT_EFFICACY lm/W when a lamp has neither). Direct light blocked by walls
// (geom/light-blocking.ts, #386), plus reflected light as a room average (#634), on the work plane (0.8 m); see geom/photometry.ts. The plan overlay draws the same grids.
import { areaText, lenRaw } from './display-units.ts';
import type { Floor, House, Item, P2 } from './spec.ts';
import { loadHouse, problemText } from './index.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomInside } from '../geom/room-inside.ts';
import { blockersFor, floorBlockers, insideSolid, rayBlocked } from '../geom/light-blocking.ts';
import { advise, candelaFunction, illuminancePoint, roomTarget, sceneEmitters, type Advice, type PointSource, type Scene, type StripSource, type V3 } from '../geom/photometry.ts';
import { plannedHouse } from './part-states.ts';

export const LIGHT_EFFICACY = 90;   // lm/W assumed for a lamp that gives watts but no lumens
/** Where a lamp with no height of its own is taken to be, metres: under the ceiling (ceiling and pendant kinds, strips,
 *  recessed spots) or above the floor (the rest). */
export const LAMP_DROP = 0.3, STRIP_DROP = 0.1, SPOT_DROP = 0.07, LAMP_UP = 1.5;
export const SPOTS_BEAM = 60;        // recessed spots with neither beam nor profile
/** The output a lamp with watts and no lumens is counted with, per fitting. */
export const lumensFromWatts = (watts: number): number => watts * LIGHT_EFFICACY;
const OUT: Record<string, [number, number]> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

export class LightingError extends Error {
  constructor(readonly code: 'invalid_input' | 'not_found', message: string) { super(message); }
}

export interface RoomLighting {
  floor: string; room: string; name: string; area: number;
  lamps: number; lumens: number; watts: number | null; wattsPerM2: number | null;
  lux: { min: number; avg: number; max: number; uniformity: number } | null;
  target: { label: string; lux: [number, number] } | null;
  advice: Advice;
  notes: string[];
}
export interface LightingReport { plane: number; rooms: RoomLighting[]; unrated: string[]; notes: string[] }

/** Light sources of one lamp (floor-local metres, z above the floor), and their lumens. null: the lamp states no output. */
export function lampScene(l: Item, floor: Floor): { scene: Scene; lumens: number; at: P2[]; notes: string[] } | null {
  const kind = String(l.kind ?? 'ceiling');
  const notes: string[] = [];
  const pts = ((l.points ?? (l.at ? [l.at] : [])) as number[][]).filter((p) => Array.isArray(p) && p.length >= 2);
  if (!pts.length || l.mesh === false) return null;
  const watts = l.watts === undefined ? undefined : Number(l.watts);
  const ceil = floor.height;
  const scene: Scene = { points: [], strips: [] };
  if (kind === 'strip') {
    const lmPerM = l.lm_m !== undefined ? Number(l.lm_m) : undefined;
    if (!lmPerM) return null;
    const z = l.z !== undefined ? Number(l.z) : ceil - STRIP_DROP;
    const dir = String(l.dir ?? 'down');
    let aim: V3 = [0, 0, -1];
    if (dir === 'up') { aim = [0, 0, 1]; notes.push('an upward strip (cove) lights the ceiling: no direct light on the plane, indirect light is not modelled yet'); }
    else if (dir === 'out') { const [ox, oy] = OUT[String(l.out ?? 's')] ?? OUT.s; aim = [ox, oy, 0]; }
    const strip: StripSource = { points: pts.map((p) => [p[0], p[1], z] as V3), aim, lmPerM };
    scene.strips.push(strip);
    let len = 0;
    for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    return { scene, lumens: lmPerM * len, at: pts.map((p) => [p[0], p[1]] as P2), notes };
  }
  const each = l.lumens !== undefined ? Number(l.lumens) : watts !== undefined ? lumensFromWatts(watts) : undefined;
  if (each === undefined) return null;
  if (l.lumens === undefined) notes.push(`lumens from ${watts} W at ${LIGHT_EFFICACY} lm/W`);
  const recessed = kind === 'spots';
  const z = l.z !== undefined && !recessed ? Number(l.z) : recessed ? ceil - SPOT_DROP : ['ceiling', 'pendant', 'chandelier', 'crystal'].includes(kind) ? ceil - LAMP_DROP : LAMP_UP;
  const aim: V3 = [0, 0, -1];
  const cd = candelaFunction({ lumens: each, beam: l.beam !== undefined ? Number(l.beam) : l.profile !== undefined ? undefined : recessed ? SPOTS_BEAM : kind === 'ceiling' ? CEILING_BEAM : undefined, profile: l.profile as any });
  let total = 0;
  for (const p of pts) { scene.points.push({ pos: [p[0], p[1], z], aim, candela: cd } as PointSource); total += each; }
  return { scene, lumens: total, at: pts.map((p) => [p[0], p[1]] as P2), notes };
}

/** The plane lux is measured on, m above the floor: the work plane. */
export const WORK_PLANE = 0.8;
/** Surface reflectances for the reflected light (#634): ceiling, walls, floor. */
export const REFLECTANCE = { ceiling: 0.7, walls: 0.5, floor: 0.2 };

/** Reflected light in a room, lux, the same everywhere (the lumen method's indirect part): the flux of the room's
 *  lamps lands on the surfaces and what they reflect lights the room again, E = Φ ρ / (A (1 - ρ)) with ρ the
 *  area-weighted mean reflectance and A the area of all surfaces. */
export function reflectedLux(lumens: number, area: number, perimeter: number, height: number): number {
  const wallA = perimeter * height, total = 2 * area + wallA;
  if (!(lumens > 0) || !(total > 0)) return 0;
  const rho = (area * REFLECTANCE.ceiling + wallA * REFLECTANCE.walls + area * REFLECTANCE.floor) / total;
  return lumens * rho / (total * (1 - rho));
}

/** A flush ceiling fitting shines down, evenly (Lambertian: I = I0 cos θ, half the intensity at 60°): a 120° beam. */
const CEILING_BEAM = 120;

export interface LightingOptions { floor?: string; room?: string; plane?: number; step?: number }

/** A room's lighting with its grid: cell centres and the lux at each. */
export interface RoomLightGrid extends RoomLighting { cells: P2[]; values: number[] }
export interface FloorLight { plane: number; step: number; rooms: RoomLightGrid[]; unrated: string[] }
/** Strips are split into pieces this long for the grids, m. */
const STRIP_STEP = 0.1;
/** A piece of light under this many lux at a point is left out (and its shadow not traced). */
const FAINT = 0.005;

/** Every room of a floor on a `step` m grid, `plane` m above the floor, from all the floor's rated lamps. */
export function floorLight(f: Floor, o: { plane?: number; step?: number; room?: string } = {}): FloorLight {
  const plane = o.plane ?? WORK_PLANE, step = o.step && o.step > 0 ? o.step : 0.2;
  const walls = floorBlockers(f);
  const unrated: string[] = [];
  const rated = f.lamps.flatMap((l) => {
    const s = lampScene(l, f);
    if (!s) unrated.push(`${f.id}: ${l.uid}`);
    return s ? [{ l, s }] : [];
  });
  const emitters = rated.flatMap(({ s }) => sceneEmitters(s.scene, STRIP_STEP))
    .map((e) => ({ e, shade: blockersFor([e.pos[0], e.pos[1]], walls) }));
  const at = (p: V3): number => {
    let sum = 0;
    for (const { e, shade } of emitters) {
      const lux = illuminancePoint(e, p);
      if (lux > FAINT && !rayBlocked(e.pos, p, shade)) sum += lux;
    }
    return sum;
  };
  const rooms: RoomLightGrid[] = [];
  for (const r of f.rooms) {
    if (o.room && ![r.key, `${f.id}/${r.key}`, r.name].includes(o.room)) continue;
    const g = roomGeometry(r), inside = roomInside(f, r);
    const cells: P2[] = [], values: number[] = [];
    let roomLumens = 0;
    for (const { s } of rated) if (s.at.some((p) => g.contains(p))) roomLumens += s.lumens;
    const bounce = reflectedLux(roomLumens, inside.area, inside.perimeter, f.height);
    const [x0, y0, x1, y1] = g.bounds;
    for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) {
      if (!g.contains([x, y]) || insideSolid([x, y], walls)) continue;
      cells.push([x, y]); values.push(at([x, y, plane]) + bounce);
    }
    let lumens = 0, lamps = 0, watts = 0, anyWatts = false;
    const notes: string[] = [];
    for (const { l, s } of rated) {
      if (!s.at.some((p) => g.contains(p))) continue;   // counted in the room it stands in; its light goes where walls let it
      lumens += s.lumens; lamps++; notes.push(...s.notes);
      if (l.watts !== undefined) { watts += Number(l.watts) * (Array.isArray(l.points) && l.kind === 'spots' ? (l.points as unknown[]).length : 1); anyWatts = true; }
    }
    let min = Infinity, max = 0, sum = 0;
    for (const v of values) { min = Math.min(min, v); max = Math.max(max, v); sum += v; }
    const avg = values.length ? sum / values.length : 0;
    // a room with no lamp of its own and no light from elsewhere has nothing to report
    const lux = values.length && (lamps || max >= 1) ? { min, avg, max, uniformity: avg > 0 ? min / avg : 0 } : null;
    const target = roomTarget(r.key, r.name);
    rooms.push({
      floor: f.id, room: r.key, name: r.name, area: inside.area, lamps, lumens, watts: anyWatts ? watts : null, wattsPerM2: anyWatts && inside.area > 0 ? watts / inside.area : null,
      lux, target, advice: lux ? advise(lux.avg, target) : 'no-target', notes: [...new Set(notes)], cells, values,
    });
  }
  return { plane, step, rooms, unrated };
}

export function lightingReport(house: House, o: LightingOptions = {}): LightingReport {
  const plane = o.plane ?? WORK_PLANE;
  const floors = o.floor ? house.floors.filter((f) => f.id === o.floor) : house.floors;
  if (o.floor && !floors.length) throw new LightingError('not_found', `no floor '${o.floor}' (${house.floors.map((f) => f.id).join(', ')})`);
  const rooms: RoomLighting[] = [], unrated: string[] = [];
  for (const f of floors) {
    const r = floorLight(f, { plane, step: o.step, room: o.room });
    rooms.push(...r.rooms.map(({ cells: _c, values: _v, ...room }) => room));
    unrated.push(...r.unrated);
  }
  return { plane, rooms, unrated, notes: ['advisory: direct light only, blocked by walls and closed doors (reflected light as a room average, no daylight); targets are typical values, not a standard',
    `ceiling lamps and recessed spots shine down only, a strip as its dir says, other lamps all round unless given a beam; without a z, a ceiling, pendant or chandelier lamp is taken ${lenRaw(LAMP_DROP)} under the ceiling, a strip ${lenRaw(STRIP_DROP)} under it and other lamps ${lenRaw(LAMP_UP)} above the floor; recessed spots sit ${lenRaw(SPOT_DROP)} under the ceiling`] };
}

export function loadForLighting(source: string): House {
  const loaded = loadHouse(source, { lenient: true });
  if (loaded.problems.length) throw new LightingError('invalid_input', `the house does not load: ${problemText(loaded.problems)}`);
  return plannedHouse(loaded.house);      // as planned: planned parts in, what they replace out (#935)
}

const f0 = (v: number) => String(Math.round(v));
export function lightingText(r: LightingReport): string {
  const out = [`illuminance on the plane ${lenRaw(r.plane)} above the floor (advisory)`];
  for (const x of r.rooms) {
    const t = x.target ? ` target ${x.target.label} ${x.target.lux[0]}-${x.target.lux[1]} lx` : '';
    if (!x.lux) { out.push(`${x.floor}/${x.room}: ${x.name} ${areaText(x.area, 1)}: no rated lamps${t}`); continue; }
    const w = x.wattsPerM2 === null ? '' : `, ${x.watts!.toFixed(0)} W = ${x.wattsPerM2.toFixed(1)} W/m²`;
    out.push(`${x.floor}/${x.room}: ${x.name} ${areaText(x.area, 1)}: min ${f0(x.lux.min)} avg ${f0(x.lux.avg)} max ${f0(x.lux.max)} lx, uniformity ${x.lux.uniformity.toFixed(2)}, ${x.lamps ? `${f0(x.lumens)} lm in ${x.lamps} lamp(s)` : 'light from other rooms only'}${w}${t} -> ${x.advice}`);
    for (const n of x.notes) out.push(`    note: ${n}`);
  }
  if (r.unrated.length) out.push(`${r.unrated.length} lamp(s) without lumens, lm_m or watts (or without a fitting): not counted`);
  out.push(...r.notes);
  return out.join('\n');
}
