// A heat-loss estimate per room (#591): transmission through each element that faces the outside, the ground
// or an unheated room (area × U × ΔT, with a simple factor for the ground and unheated rooms), plus ventilation
// (air changes/h × volume × 0.33 W/m³K), at a design ΔT. Pure: the house in, numbers out; no Home Assistant.
//
// Where the surfaces come from: each heated room's edges are walked in steps; a step on an outer wall with
// nothing beyond is outside wall (its part below the garden's grade: ground), one on a wall with an unheated
// room beyond is wall to unheated. Each window and door is given to the room on its inside and taken off that
// wall; a door's side lights (#883) count as windows, their posts and a transom as door (#906). Over the room: a heated room on the floor above covers it, an unheated one is a floor to unheated,
// nothing is a roof (a cold attic or the roof itself; a floor under the roof has its sloped ceiling's true
// area). On a floor with `above: closed` (#676) a heated neighbour lies over it instead of that roof, and the
// ceiling is counted as no loss. Under it: the lowest floor is on the ground (on a heated neighbour with
// `below: closed`, #689, counted as no loss), else a heated room, an unheated room or space under
// the floor's walls, or outside air (a floor over a carport). Simplifications, on purpose: roof windows and
// dormer fronts are not counted apart, the ground is level at the site's grade, thermal bridges are left out.
import type { BuildupLayer, Floor, House, P2, Rect, Room, Thermal } from './spec.ts';
import { HEAT_DEFAULTS, uValue, type ElementKind, type HeatSettings, type UResult } from './heat-spec.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { roomVolume } from '../geom/room-volume.ts';
import { nearestOnSeg, wallSegment, type WallSeg } from '../geom/wall-graph.ts';
import { arcFrame } from '../geom/arc.ts';
import { baseSlabRects } from '../geom/base-slab.ts';
import { inWells } from '../geom/stairwell.ts';
import { ceilingOf, roofFloor, type Ceiling } from '../geom/site.ts';
import { stackOf } from './outbuild.ts';
import { areaText, imperial, airVolText } from './display-units.ts';
import { wallTop } from './wall-top.ts';
import { doorTransom, lookupStyle } from '../geom/opening-styles.ts';
import { sideLightSpans } from '../geom/plan-walls.ts';

const STEP = 0.25;
const ON_WALL = 0.06;
const NEIGHBOUR_NOTE = 'ceiling borders a heated neighbour (above: closed): counted as no heat loss';
const NEIGHBOUR_BELOW_NOTE = 'floor borders a heated neighbour (below: closed): counted as no heat loss';
/** Air's heat capacity per volume, Wh/(m³K): ventilation loss = 0.33 × n × V × ΔT. */
export const AIR_HEAT = 0.33;

export type ElementType = 'wall' | 'window' | 'door' | 'roof' | 'floor';
export type Facing = 'outside' | 'ground' | 'unheated';

export interface HeatElement {
  type: ElementType;
  to: Facing;
  ref: string;             // the wall's src, the roof's name or src, the floor's id
  label: string;
  kind: ElementKind;       // what its U-value was looked up as
  area: number;            // m²
  u: number;               // W/m²K
  factor: number;          // the share of ΔT across it: 1 outside, ground_factor, unheated_factor
  h: number;               // W/K: u × area × factor
  watts: number;           // at the design ΔT
  source: UResult['source'];
  construction?: string;
  assumed: boolean;
}

export interface RoomHeat {
  ref: string;             // "ground/living"
  floor: string;
  key: string;
  name: string;
  indoor: number;
  deltaT: number;
  area: number;            // floor area inside the walls, m² (#712)
  volume: number;          // m³
  ach: number;
  elements: HeatElement[];
  h: number;               // W/K, transmission and ventilation
  transmission: number;    // W
  ventilation: number;     // W
  watts: number;           // W
  perArea: number;         // W/m²
  temperature?: string | null;   // its temperature sensor, for comparing with history
  neighbourCeiling?: number;     // m² of ceiling under a heated neighbour (floor `above: closed`): no loss
  neighbourFloor?: number;       // m² of floor over a heated neighbour (floor `below: closed`): no loss
}

export interface HeatEstimate {
  outdoor: number;
  indoor: number;          // the default indoor temperature
  ach: number;             // the default air change rate
  groundFactor: number;
  unheatedFactor: number;
  rooms: RoomHeat[];
  room?: string;           // only the rooms this matched (--room)
  unheated: { ref: string; name: string; why: string }[];
  total: { watts: number; transmission: number; ventilation: number; area: number; perArea: number; h: number };
  byType: Record<ElementType | 'ventilation', number>;
  assumed: string[];
  neighbourCeiling?: { area: number; note: string };   // the rooms' ceilings counted as no loss, and why
  neighbourFloor?: { area: number; note: string };     // and floors, the same way (#689)
}

export interface HeatOptions { outdoor?: number; indoor?: number; ach?: number; room?: string }

const inRect = (p: P2, r: number[], g = 1e-6) => p[0] >= r[0] - g && p[0] <= r[2] + g && p[1] >= r[1] - g && p[1] <= r[3] + g;
/** The compass direction a face looks to (y is north). */
export function facing(n: P2): string {
  const deg = ((Math.atan2(n[0], n[1]) * 180) / Math.PI + 360) % 360;
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function outline(room: Room): P2[] {
  if (room.points?.length) return room.points;
  if (room.rects.length === 1) { const [x0, y0, x1, y1] = room.rects[0]; return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }
  return [];
}

function edges(room: Room): [P2, P2][] {
  const o = outline(room);
  if (o.length) return o.map((p, i) => [p, o[(i + 1) % o.length]]);
  return room.rects.flatMap(([x0, y0, x1, y1]) => [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]] as [P2, P2][]);
}

/** Is p inside the polygon? */
function inPoly(p: P2, q: P2[]): boolean {
  let ins = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++)
    if ((q[i][1] > p[1]) !== (q[j][1] > p[1]) && p[0] < ((q[j][0] - q[i][0]) * (p[1] - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) ins = !ins;
  return ins;
}

/** The roofs' rects in plan (their own, else their floor's outer walls), with the overhang; smallest first.
 *  A roof that follows its walls (an outline) covers that outline only. */
function roofRects(house: House): { rect: Rect; i: number; floor?: string; poly?: P2[] }[] {
  return house.site.roofs.map((r, i) => {
    const floor = roofFloor(r, house)?.id;
    if (r.outline?.points?.length) {
      const q = r.outline.points;
      return { rect: [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))] as Rect, i, floor, poly: q };
    }
    let rect = r.rect ?? null;
    if (!rect) {
      const ws = roofFloor(r, house)?.walls.filter((w) => w.outer) ?? [];
      if (!ws.length) return null;
      rect = [Math.min(...ws.map((w) => w.rect[0])), Math.min(...ws.map((w) => w.rect[1])), Math.max(...ws.map((w) => w.rect[2])), Math.max(...ws.map((w) => w.rect[3]))];
    }
    const o = r.overhang ?? 0;
    return { rect: [rect[0] - o, rect[1] - o, rect[2] + o, rect[3] + o] as Rect, i, floor };
  }).filter((x): x is { rect: Rect; i: number; floor: string | undefined } => !!x)
    .sort((a, b) => (a.rect[2] - a.rect[0]) * (a.rect[3] - a.rect[1]) - (b.rect[2] - b.rect[0]) * (b.rect[3] - b.rect[1]));
}

interface RoomInfo { f: Floor; room: Room; g: RoomGeometry; ref: string; heated: boolean; why?: string }

/** A room's heat settings by its "floor/key" ref or its key. */
function roomSetting(s: HeatSettings | undefined, f: Floor, room: Room) {
  return s?.rooms?.[`${f.id}/${room.key}`] ?? s?.rooms?.[room.key];
}

const UNHEATED_NAME = /\b(garage|carport|garag|förråd|shed|vedbod|uthus)\b/i;

/** Does a room match a ref: "floor/key", its key or its name (case ignored)? */
export function roomMatches(r: { ref: string; key: string; name: string }, q: string): boolean {
  const l = q.toLowerCase();
  return r.ref.toLowerCase() === l || r.key.toLowerCase() === l || r.name.toLowerCase() === l;
}

export function heatLoss(house: House, opts: HeatOptions = {}): HeatEstimate {
  const s = house.heat;
  const outdoor = opts.outdoor ?? s?.outdoor ?? HEAT_DEFAULTS.outdoor;
  const indoorDefault = opts.indoor ?? s?.indoor ?? HEAT_DEFAULTS.indoor;
  const achDefault = opts.ach ?? s?.ach ?? HEAT_DEFAULTS.ach;
  const gf = s?.ground_factor ?? HEAT_DEFAULTS.ground_factor, uf = s?.unheated_factor ?? HEAT_DEFAULTS.unheated_factor;
  const names: Record<string, string> = Object.fromEntries(Object.entries(house.materials ?? {}).map(([k, m]) => [k, String((m as { name?: string }).name ?? '')]).filter(([, n]) => n));
  const assumed = new Set<string>();
  const used = new Map<string, UResult>();   // kind defaults that were used, for the notes
  const u = (kind: ElementKind, own: Thermal | undefined, where: string, buildup?: BuildupLayer[]): UResult => {
    const r = uValue(kind, own, s, { buildup, names, where });
    for (const n of r.notes) assumed.add(`${where}: ${n}`);
    if (r.source === 'default' && !r.notes.length) used.set(kind, r);
    return r;
  };

  const infos: RoomInfo[] = [];
  for (const f of house.floors) for (const room of f.rooms) {
    let g: RoomGeometry;
    try { g = roomGeometry(room); } catch { continue; }
    const set = roomSetting(s, f, room);
    const named = UNHEATED_NAME.test(room.name || room.key);
    const heated = set?.heated ?? !named;
    infos.push({ f, room, g, ref: `${f.id}/${room.key}`, heated,
      ...(heated ? {} : { why: set?.heated === false ? 'heat.rooms' : 'assumed from its name' }) });
  }
  const onFloor = (f: Floor) => infos.filter((x) => x.f === f);
  const at = (list: RoomInfo[], p: P2, skip?: RoomInfo) => list.find((x) => x !== skip && x.room.floor !== null && x.g.contains(p))
    ?? list.find((x) => x !== skip && x.g.contains(p));
  const roofs = roofRects(house);

  const rooms: RoomHeat[] = [];
  for (const info of infos) {
    if (!info.heated) continue;
    const { f, room, g } = info;
    if (opts.room && !roomMatches({ ref: info.ref, key: room.key, name: room.name || room.key }, opts.room)) continue;
    const set = roomSetting(s, f, room);
    const indoor = opts.indoor ?? set?.indoor ?? s?.indoor ?? HEAT_DEFAULTS.indoor;
    const ach = opts.ach ?? set?.ach ?? achDefault;
    const dT = indoor - outdoor;
    const els = new Map<string, HeatElement>();
    const add = (type: ElementType, to: Facing, ref: string, label: string, kind: ElementKind, area: number, ur: UResult, part = '') => {
      if (area <= 1e-6) return;
      const factor = to === 'outside' ? 1 : to === 'ground' ? gf : uf;
      const k = `${type}|${to}|${ref}${part}`;
      const e = els.get(k) ?? { type, to, ref, label, kind, area: 0, u: ur.u, factor, h: 0, watts: 0, source: ur.source,
        ...(ur.construction ? { construction: ur.construction } : {}), assumed: ur.assumed };
      e.area += area;
      els.set(k, e);
    };
    const mine = onFloor(f);
    const stack = stackOf(house.floors, f);
    const above = stack.filter((o) => o.z > f.z + 0.5).sort((a, b) => a.z - b.z)[0];
    const below = stack.filter((o) => o.z < f.z - 0.5).sort((a, b) => b.z - a.z)[0];
    const aboveRooms = above ? onFloor(above) : [], belowRooms = below ? onFloor(below) : [];
    const belowSlab = below ? baseSlabRects(below) : [];
    const aboveWells = above?.wells ?? [];
    const ceiling: Ceiling | null = (() => { try { return ceilingOf(f, house); } catch { return null; } })();
    const heightAt = (p: P2) => (ceiling ? Math.max(0, Math.min(f.height, ceiling.ceil(p[0], p[1]))) : f.height);
    const slopeAt = (p: P2) => {
      if (!ceiling) return 1;
      const e = 0.05, c = (x: number, y: number) => Math.min(f.height, ceiling.ceil(x, y));
      const gx = (c(p[0] + e, p[1]) - c(p[0] - e, p[1])) / (2 * e), gy = (c(p[0], p[1] + e) - c(p[0], p[1] - e)) / (2 * e);
      return Math.sqrt(1 + gx * gx + gy * gy);
    };
    const floorU = (kind: 'ground_floor' | 'floor') => u(kind, f.thermal, `floor ${f.id}`, room.buildup ?? f.buildup);

    // over and under the room, and its volume
    const [x0, y0, x1, y1] = g.bounds;
    const pts: P2[] = [];
    for (let x = x0 + STEP / 2; x < x1; x += STEP) for (let y = y0 + STEP / 2; y < y1; y += STEP) if (g.contains([x, y])) pts.push([x, y]);
    if (!pts.length) pts.push(g.label);
    const dA = g.area / pts.length;
    let neighbour = 0, neighbourUnder = 0;
    // the air is the floor inside the walls × height (#736), not the outline on the centre lines
    const inside = roomVolume(f, room, house, ceiling);     // under a sloping ceiling, the volume under the slope
    const volume = inside.volume;
    for (const p of pts) {
      // over it
      const open = aboveWells.some((w) => (w.polys ? inWells(p, [w]) : w.rects.some((r) => inRect(p, r))));   // a stairwell or void: the room above shares its air
      const up = open ? undefined : at(aboveRooms, p);
      if (open) { /* covered by the room above */ }
      else if (!up || up.room.floor === null) {
        if (f.above === 'closed') neighbour += dA * slopeAt(p);   // a neighbour's flat, not a roof (#676)
        else {
        const over = roofs.filter((r) => inRect(p, r.rect) && (!r.poly || inPoly(p, r.poly)));
        const rr = over.find((r) => r.floor === f.id) ?? over[0];   // the roof on its own floor first
        const roof = rr ? house.site.roofs[rr.i] : undefined;
        const ref = roof ? (roof.name || roof.src) : 'roof';
        add('roof', 'outside', ref, roof?.name ? `roof ${roof.name}` : 'roof', 'roof', dA * slopeAt(p), u('roof', roof?.thermal, roof ? `roof ${ref}` : 'roof'));
        }
      } else if (!up.heated) {
        add('floor', 'unheated', above!.id, `ceiling to ${up.room.name || up.room.key}`, 'floor', dA, u('floor', above!.thermal, `floor ${above!.id}`, up.room.buildup ?? above!.buildup));
      }
      // under it
      if (room.floor === null) continue;
      if (!below && f.below === 'closed') { neighbourUnder += dA; continue; }   // a neighbour's flat, not the ground (#689)
      if (!below) { add('floor', 'ground', f.id, 'floor on the ground', 'ground_floor', dA, floorU('ground_floor')); continue; }
      const down = at(belowRooms, p);
      if (down?.heated) continue;
      if (down || belowSlab.some((r) => inRect(p, r))) add('floor', 'unheated', f.id, down ? `floor over ${down.room.name || down.room.key}` : 'floor over unheated space', 'floor', dA, floorU('floor'));
      else add('floor', 'outside', f.id, 'floor over outside air', 'floor', dA, floorU('floor'));
    }

    // its walls
    const segs = f.walls.map((w, i) => wallSegment(w, i));
    const grade = house.site.grade ?? 0;
    for (const [a, b] of edges(room)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const n = Math.max(1, Math.ceil(len / STEP)), ds = len / n, dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      let nrm: P2 = [dir[1], -dir[0]];
      const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (g.contains([mid[0] + nrm[0] * 0.05, mid[1] + nrm[1] * 0.05])) nrm = [-nrm[0], -nrm[1]];   // outward
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n, p: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (!outline(room).length && [1, -1].every((k) => g.contains([p[0] + nrm[0] * 0.15 * k, p[1] + nrm[1] * 0.15 * k]))) continue;   // a seam of its rects
        let best: { s: WallSeg; d: number } | null = null;
        for (const sg of segs) { const d = nearestOnSeg(sg, p).d; if (d <= sg.thickness / 2 + ON_WALL && (!best || d < best.d)) best = { s: sg, d }; }
        if (!best) continue;
        const w = f.walls[best.s.index];
        const q = nearestOnSeg(best.s, p).at, off = best.s.thickness / 2 + 0.15;
        const beyondP: P2 = [q[0] + nrm[0] * off, q[1] + nrm[1] * off];
        const beyond = at(mine, beyondP, info);
        if (beyond?.heated) continue;
        let h = heightAt(p);
        if (w.height != null || w.top != null) h = Math.min(h, wallTop(w, f));
        const area = ds * h;
        if (beyond) { add('wall', 'unheated', w.src, `wall to ${beyond.room.name || beyond.room.key}`, w.outer ? 'outer_wall' : 'inner_wall', area, u(w.outer ? 'outer_wall' : 'inner_wall', w.thermal, w.src)); continue; }
        if (!w.outer) continue;
        const under = Math.max(0, Math.min(h, grade - f.z));
        const ur = u('outer_wall', w.thermal, w.src);
        add('wall', 'ground', w.src, `wall against the ground ${facing(nrm)}`, 'outer_wall', ds * under, ur);
        add('wall', 'outside', w.src, `outer wall ${facing(nrm)}`, 'outer_wall', ds * (h - under), ur);
      }
    }

    // its windows and doors: those on its walls with the outside or an unheated room beyond
    f.walls.forEach((w, wi) => {
      if (!w.ops.length) return;
      const sg = segs[wi];
      for (const op of w.ops) {
        if (op.kind === 'open') continue;
        const m = (op.a + op.b) / 2;
        let p: P2, nrm: P2;
        if (w.arc) { const fr = arcFrame(w.arc, m); p = fr.p; nrm = fr.left; }
        else if (w.angle != null && w.origin) { p = [w.origin[0] + sg.dir[0] * m, w.origin[1] + sg.dir[1] * m]; nrm = [-sg.dir[1], sg.dir[0]]; }
        else if (w.horiz) { p = [m, sg.a[1]]; nrm = [0, 1]; }
        else { p = [sg.a[0], m]; nrm = [1, 0]; }
        const off = sg.thickness / 2 + 0.15;
        const sides = [1, -1].map((k) => at(mine, [p[0] + nrm[0] * off * k, p[1] + nrm[1] * off * k]));
        const k = sides.indexOf(info);
        if (k < 0) continue;
        const other = sides[1 - k];
        if (other?.heated) continue;
        if (!other && !w.outer) continue;
        const to: Facing = other ? 'unheated' : 'outside';
        const isDoor = op.kind === 'door';
        let area: number;
        if (op.outline?.length) area = Math.abs(op.outline.reduce((acc, q, i) => { const r = op.outline![(i + 1) % op.outline!.length]; return acc + q[0] * r[1] - r[0] * q[1]; }, 0) / 2);
        else area = (op.b - op.a) * Math.max(0, (op.head ?? f.head) - (isDoor ? 0 : op.sill ?? f.sill));
        const ur = u(isDoor ? 'door' : 'window', op.thermal, `${w.src} ${op.kind} at ${r2(op.a)}`);
        const look = facing([-nrm[0] * (k === 0 ? 1 : -1), -nrm[1] * (k === 0 ? 1 : -1)]);
        // the glass beside a door's leaf, up to where a transom starts
        let glass = 0;
        const lights = isDoor ? sideLightSpans(op) : [];
        if (lights.length) {
          const head = op.head ?? f.head, tr = doorTransom(op.style ? lookupStyle(op.style, house.openingStyles) : undefined, head);
          glass = lights.reduce((acc, [a0, a1]) => acc + a1 - a0, 0) * (tr ? head - tr.height - tr.bar : head);
        }
        add(isDoor ? 'door' : 'window', to, w.src, isDoor ? (to === 'outside' ? `outer door ${look}` : 'door to unheated') : `window ${look}`, isDoor ? 'door' : 'window', area - glass, ur, `|${ur.u}`);      // a wall's openings together, those with another U-value apart
        // kept apart from the wall's windows, whose own U-value it must not take or give
        if (glass) add('window', to, w.src, `side light ${look}`, 'window', glass, u('window', undefined, `${w.src} side light at ${r2(op.a)}`), '|side');
        // off its wall
        const wk = `wall|${to}|${w.src}`, we = els.get(wk);
        if (we) we.area = Math.max(0, we.area - area);
      }
    });

    const elements = [...els.values()].filter((e) => e.area > 1e-3).map((e) => {
      const hh = e.u * e.area * e.factor;
      return { ...e, area: r2(e.area), u: r3(e.u), h: r2(hh), watts: Math.round(hh * dT) };
    }).sort((p, q) => q.watts - p.watts);
    const hv = AIR_HEAT * ach * volume;
    const transmission = elements.reduce((acc, e) => acc + e.u * e.area * e.factor, 0) * dT;
    const ventilation = hv * dT;
    const watts = transmission + ventilation;
    const floorArea = inside.area;   // what a person reads; the surfaces above keep the outline
    rooms.push({ ref: info.ref, floor: f.id, key: room.key, name: room.name || room.key, indoor, deltaT: r1(dT), area: r2(floorArea), volume: r2(volume), ach,
      elements, h: r2(elements.reduce((acc, e) => acc + e.u * e.area * e.factor, 0) + hv), transmission: Math.round(transmission), ventilation: Math.round(ventilation),
      watts: Math.round(watts), perArea: floorArea > 0 ? r1(watts / floorArea) : 0, ...(room.temperature ? { temperature: room.temperature } : {}),
      ...(neighbour > 1e-3 ? { neighbourCeiling: r2(neighbour) } : {}),
      ...(neighbourUnder > 1e-3 ? { neighbourFloor: r2(neighbourUnder) } : {}) });
  }

  for (const [kind, r] of used) assumed.add(`${kind.replace('_', ' ')}: U ${r.u} W/m²K assumed (give u or layers, or heat.constructions.${kind})`);
  const picked = rooms;
  const sum = (k: 'watts' | 'transmission' | 'ventilation' | 'area' | 'h') => picked.reduce((acc, r) => acc + r[k], 0);
  const byType = { wall: 0, window: 0, door: 0, roof: 0, floor: 0, ventilation: 0 } as HeatEstimate['byType'];
  for (const r of picked) { for (const e of r.elements) byType[e.type] += e.watts; byType.ventilation += r.ventilation; }
  const area = sum('area'), watts = sum('watts');
  const neighbour = picked.reduce((acc, r) => acc + (r.neighbourCeiling ?? 0), 0);
  const neighbourUnder = picked.reduce((acc, r) => acc + (r.neighbourFloor ?? 0), 0);
  return {
    outdoor, indoor: indoorDefault, ach: achDefault, groundFactor: gf, unheatedFactor: uf, rooms: picked, ...(opts.room ? { room: opts.room } : {}),
    unheated: infos.filter((x) => !x.heated).map((x) => ({ ref: x.ref, name: x.room.name || x.room.key, why: x.why ?? '' })),
    total: { watts, transmission: sum('transmission'), ventilation: sum('ventilation'), area: r2(area), perArea: area > 0 ? r1(watts / area) : 0, h: r2(sum('h')) },
    byType, assumed: [...assumed].sort(),
    ...(neighbour > 0 ? { neighbourCeiling: { area: r2(neighbour), note: NEIGHBOUR_NOTE } } : {}),
    ...(neighbourUnder > 0 ? { neighbourFloor: { area: r2(neighbourUnder), note: NEIGHBOUR_BELOW_NOTE } } : {}),
  };
}

// ---- text -------------------------------------------------------------------------------------

const FT2 = 0.3048 * 0.3048;
/** Told as the command line tells them; the editor's Heat loss study uses the same. */
export const tempText = (c: number) => (imperial() ? `${r1(c * 9 / 5 + 32)} °F` : `${r1(c)} °C`);
const deltaText = (k: number) => (imperial() ? `${r1(k * 9 / 5)} °F` : `${r1(k)} K`);
export const perAreaText = (w: number) => (imperial() ? `${r1(w * FT2)} W/ft²` : `${r1(w)} W/m²`);
export const wText = (w: number) => `${Math.round(w).toLocaleString('en-US').replace(/,/g, ' ')} W`;
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');

/** The estimate for a person: per room its total, W/m² and each element's share; the house's total; what was assumed. */
export function heatText(e: HeatEstimate): string {
  const out: string[] = [];
  out.push(`Heat loss at ${tempText(e.outdoor)} outdoors, ${tempText(e.indoor)} indoors (ΔT ${deltaText(e.indoor - e.outdoor)}), ${e.ach} air changes/h`);
  out.push(`  ground factor ${e.groundFactor}, unheated rooms ${e.unheatedFactor} of ΔT; * marks an assumed U-value`);
  for (const r of e.rooms) {
    out.push('');
    out.push(`${r.name} (${r.ref})  ${wText(r.watts)}  ${perAreaText(r.perArea)}  ${areaText(r.area, 1)}, ${airVolText(r.volume, 1)}${r.indoor !== e.indoor ? `, ${tempText(r.indoor)}` : ''}`);
    for (const el of r.elements) {
      const to = el.to === 'outside' ? '' : el.to === 'ground' ? ' (ground)' : ' (unheated)';
      out.push(`  ${(el.label + to).padEnd(34)} ${areaText(el.area, 1).padStart(10)}  U ${el.u.toFixed(2)}${el.assumed ? '*' : ' '} ${wText(el.watts).padStart(8)}  ${pct(el.watts, r.watts).padStart(4)}  ${el.ref}`);
    }
    if (r.neighbourCeiling) out.push(`  ${'ceiling to a heated neighbour'.padEnd(34)} ${areaText(r.neighbourCeiling, 1).padStart(10)}         ${wText(0).padStart(8)}`);
    if (r.neighbourFloor) out.push(`  ${'floor to a heated neighbour'.padEnd(34)} ${areaText(r.neighbourFloor, 1).padStart(10)}         ${wText(0).padStart(8)}`);
    out.push(`  ${'ventilation'.padEnd(34)} ${`${r.ach}/h`.padStart(10)}         ${wText(r.ventilation).padStart(8)}  ${pct(r.ventilation, r.watts).padStart(4)}`);
  }
  out.push('');
  const t = e.total;
  out.push(`${e.room ? `Rooms matching '${e.room}'` : 'Whole house'}: ${wText(t.watts)}, ${areaText(t.area, 1)} heated, ${perAreaText(t.perArea)}, ${r1(t.h)} W/K`);
  const parts = (Object.entries(e.byType) as [string, number][]).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]);
  out.push(`  ${parts.map(([k, w]) => `${k} ${wText(w)} (${pct(w, t.watts)})`).join(', ')}`);
  if (e.neighbourCeiling) out.push(`  The ${NEIGHBOUR_NOTE} (${areaText(e.neighbourCeiling.area, 1)}).`);
  if (e.neighbourFloor) out.push(`  The ${NEIGHBOUR_BELOW_NOTE} (${areaText(e.neighbourFloor.area, 1)}).`);
  if (e.unheated.length) out.push(`Unheated: ${e.unheated.map((u) => `${u.name} (${u.ref}${u.why === 'assumed from its name' ? ', assumed from its name' : ''})`).join(', ')}`);
  out.push('Left out: the floor slab between storeys (outer walls are counted at the room height), and thermal bridges.');
  if (imperial()) out.push('U-values are in W/m²K.');
  if (e.assumed.length) { out.push('Assumed:'); for (const a of e.assumed) out.push(`  ${a}`); }
  return out.join('\n');
}

// ---- comparison with temperature history ---------------------------------------------------------

/** One moment of history: the outdoor temperature, each room's (by "floor/key", key or its temperature
 *  sensor's entity id), and optionally the heating power then (W, the whole house). */
export interface HistorySample { t: number | string; outdoor: number; rooms: Record<string, number>; power?: number }

export interface HistoryFit {
  samples: number;
  hours: number;
  meanOutdoor: number;
  rooms: { ref: string; samples: number; meanIndoor: number | null; meanDeltaT: number | null; modelWatts: number | null }[];
  model: { meanWatts: number; kWh: number };
  measured?: { meanWatts: number; kWh: number; ratio: number; slope: number; r2: number };
  unmatched: string[];       // sample keys that name no room
  note: string;
}

const timeOf = (t: number | string) => (typeof t === 'number' ? t : Date.parse(t));

/** How the estimate fits a stretch of temperature history: the loss the model gives for the temperatures that
 *  were measured (each room's W/K × its ΔT), and, when the samples carry the heating power, how that compares
 *  (measured ÷ modelled energy, and a least-squares fit of power on the modelled loss: slope and r²). Pure. */
export function historyFit(e: HeatEstimate, samples: HistorySample[]): HistoryFit {
  const list = samples.filter((x) => Number.isFinite(x.outdoor) && Number.isFinite(timeOf(x.t))).sort((a, b) => timeOf(a.t) - timeOf(b.t));
  const keyOf = new Map<string, RoomHeat>();
  for (const r of e.rooms) { keyOf.set(r.ref, r); if (!keyOf.has(r.key)) keyOf.set(r.key, r); if (r.temperature) keyOf.set(r.temperature, r); }
  const unmatched = new Set<string>();
  const acc = new Map<string, { n: number; sumT: number; sumDT: number }>();
  const model: number[] = [];
  for (const x of list) {
    const temps = new Map<RoomHeat, number>();
    for (const [k, v] of Object.entries(x.rooms ?? {})) {
      const r = keyOf.get(k);
      if (!r) { unmatched.add(k); continue; }
      if (Number.isFinite(v)) temps.set(r, v);
    }
    const known = [...temps.values()], mean = known.length ? known.reduce((p, q) => p + q, 0) / known.length : null;
    let w = 0;
    for (const r of e.rooms) {
      const ti = temps.get(r) ?? mean ?? r.indoor;   // a room without a reading: the others' mean, else its design temperature
      w += r.h * (ti - x.outdoor);
      if (temps.has(r)) {
        const a = acc.get(r.ref) ?? { n: 0, sumT: 0, sumDT: 0 };
        a.n++; a.sumT += ti; a.sumDT += ti - x.outdoor; acc.set(r.ref, a);
      }
    }
    model.push(w);
  }
  // energy by the trapezoid rule over the samples' times
  const kWh = (vals: number[]) => {
    let s = 0;
    for (let i = 1; i < list.length; i++) s += ((vals[i - 1] + vals[i]) / 2) * ((timeOf(list[i].t) - timeOf(list[i - 1].t)) / 3.6e6);
    return s / 1000;
  };
  const hours = list.length > 1 ? (timeOf(list.at(-1)!.t) - timeOf(list[0].t)) / 3.6e6 : 0;
  const meanOf = (v: number[]) => (v.length ? v.reduce((p, q) => p + q, 0) / v.length : 0);
  const out: HistoryFit = {
    samples: list.length, hours: r2(hours), meanOutdoor: r1(meanOf(list.map((x) => x.outdoor))),
    rooms: e.rooms.map((r) => {
      const a = acc.get(r.ref);
      return { ref: r.ref, samples: a?.n ?? 0, meanIndoor: a ? r1(a.sumT / a.n) : null, meanDeltaT: a ? r1(a.sumDT / a.n) : null, modelWatts: a ? Math.round(r.h * a.sumDT / a.n) : null };
    }),
    model: { meanWatts: Math.round(meanOf(model)), kWh: r2(kWh(model)) },
    unmatched: [...unmatched].sort(),
    note: '',
  };
  const withPower = list.map((x, i) => [model[i], x.power] as const).filter((p): p is readonly [number, number] => typeof p[1] === 'number' && Number.isFinite(p[1]));
  if (withPower.length >= 2 && withPower.length === list.length) {
    const xs = withPower.map((p) => p[0]), ys = withPower.map((p) => p[1]);
    const mx = meanOf(xs), my = meanOf(ys);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    const slope = sxx > 0 ? sxy / sxx : 0, r2v = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
    const mk = kWh(ys), modelK = kWh(model);
    out.measured = { meanWatts: Math.round(my), kWh: r2(mk), ratio: modelK > 0 ? r2(mk / modelK) : 0, slope: r2(slope), r2: r2(r2v) };
    out.note = `the heating used ${out.measured.ratio}× the energy the model gives for these temperatures (1: it fits; above 1: it loses more than estimated, or the heating also makes hot water; below 1: the sun, people and appliances heat too)`;
  } else {
    out.note = list.length < 2 ? 'too few samples' : 'no heating power in every sample: only the modelled loss for the measured temperatures';
  }
  return out;
}
