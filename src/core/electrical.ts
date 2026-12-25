// Electrical and low-voltage layout (B9, #232): points hosted on a wall like its openings (switches, outlets, sensors,
// network and TV points, thermostats) and the fuse box's circuits, independent of Home Assistant bindings.
//
//   walls:
//     - from: [0, 0]
//       to: [6, 0]
//       electrical:
//         - {id: sw-hall, type: switch, offset: 0.4, gang: 2}            # height: the type's default (1.0 m)
//         - {id: o-sofa, type: outlet, offset: 2.5, gang: 2, usb: true, side: n}
//         - {id: o-terrace, type: outlet, offset: 4, outdoor: true}      # IP44, on the outside face
//   circuits:
//     - {id: W1, name: Living room, fuse: 10, rcd: true, phase: L1, points: [o-sofa, o-terrace], lamps: [living_ceiling],
//        switches: {sw-hall: [living_ceiling]}}
//
// `offset` is metres along the wall from its `from` point to the point's middle; `height` the middle's height above the
// floor; `side` the face (left/right seen from `from`, or n/s/e/w). The top-level `grid` (the fuse box's place and its
// power sensor, for the viewer's power-flow overlay) stays as it is: circuits are what that box feeds.
import { arcFrame } from '../geom/arc.ts';
import { lenText } from './display-units.ts';
import type { Circuit, ElectricalPoint, ElectricalType, Floor, House, Item, P2, Wall } from './spec.ts';
import { ID_RE } from './stable-ids.ts';

export const POINT_TYPES: readonly ElectricalType[] = ['switch', 'outlet', 'sensor', 'data', 'tv', 'thermostat'];
/** Default mounting heights of each type's middle above the floor, metres (common Nordic practice). */
export const DEFAULT_HEIGHT: Record<ElectricalType, number> = { switch: 1.0, outlet: 0.2, sensor: 2.2, data: 0.2, tv: 0.2, thermostat: 1.5 };
/** Types that are mains-powered and belong on a circuit; data, TV and sensors are low voltage. */
export const MAINS_TYPES: readonly ElectricalType[] = ['switch', 'outlet', 'thermostat'];
/** A circuit with more points than this gets a warning (a 10 A circuit commonly feeds at most about ten outlets). */
export const MAX_POINTS = 10;

export class ElectricalError extends Error {}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 || 0;

/** A wall's centre line as a frame: its `from` point, unit direction, length and thickness. */
export function wallAxis(w: Wall): { origin: P2; u: P2; length: number; thickness: number } {
  if (w.angle != null && w.origin && w.length != null) {
    const a = w.angle * Math.PI / 180;
    return { origin: [w.origin[0], w.origin[1]], u: [Math.cos(a), Math.sin(a)], length: w.length, thickness: w.thickness ?? 0.2 };
  }
  if (w.line) {
    const [a, b, t] = w.line, dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    return { origin: [a[0], a[1]], u: L ? [dx / L, dy / L] : [1, 0], length: L, thickness: t };
  }
  const [x0, y0, x1, y1] = w.rect;
  return w.horiz ? { origin: [x0, (y0 + y1) / 2], u: [1, 0], length: x1 - x0, thickness: y1 - y0 }
    : { origin: [(x0 + x1) / 2, y0], u: [0, 1], length: y1 - y0, thickness: x1 - x0 };
}

const COMPASS: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

/** Parses one wall's raw `electrical:` list into points (throws ElectricalError naming the place). */
export function parsePoints(raw: unknown, w: Wall, floor: { id: string; height: number }, rawOut?: string): ElectricalPoint[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ElectricalError(`${w.src}.electrical: must be a list`);
  const ax = wallAxis(w);
  if (w.arc) ax.length = w.arc.length;               // a curved wall (#476): offsets along its arc
  return raw.map((p, j) => {
    const fr = w.arc && fin((p as any)?.offset) ? arcFrame(w.arc, (p as any).offset) : null;
    const left: P2 = fr ? fr.left : [-ax.u[1], ax.u[0]];
    const src = `${w.src}.electrical[${j}]`;
    if (!isObj(p)) throw new ElectricalError(`${src}: must be a mapping {type, offset, ...}`);
    const type = p.type as ElectricalType;
    if (!POINT_TYPES.includes(type)) throw new ElectricalError(`${src}: type must be one of ${POINT_TYPES.join(', ')}`);
    if (p.id !== undefined && p.id !== null && (typeof p.id !== 'string' || !ID_RE.test(p.id))) throw new ElectricalError(`${src}: id is a letter, then letters, digits, - or _`);
    if (!fin(p.offset)) throw new ElectricalError(`${src}: offset is metres along the wall from its start`);
    if (p.offset < -1e-6 || p.offset > ax.length + 1e-6) throw new ElectricalError(`${src}: offset ${p.offset} is off the wall (0 to ${lenText(ax.length, 2)})`);
    const height = p.height === undefined || p.height === null ? DEFAULT_HEIGHT[type] : p.height;
    if (!fin(height) || height < 0 || height > floor.height + 1e-6) throw new ElectricalError(`${src}: height is metres above the floor, 0 to ${floor.height}`);
    const gang = p.gang === undefined || p.gang === null ? 1 : p.gang;
    if (gang !== 1 && gang !== 2) throw new ElectricalError(`${src}: gang is 1 or 2`);
    const outdoor = p.outdoor === true;
    // the face: given, else the inside (the side opposite `out`), or the outside for an outdoor outlet
    let sideRaw: string | undefined = p.side ?? undefined;
    const out = (w.out ?? rawOut) as string | undefined;
    let sign = 1;
    if (sideRaw === undefined && out && COMPASS[out]) {
      const d = COMPASS[out], towardsOut = d[0] * left[0] + d[1] * left[1] > 0 ? 1 : -1;
      sign = outdoor ? towardsOut : -towardsOut;
    } else if (sideRaw !== undefined) {
      if (sideRaw === 'left') sign = 1;
      else if (sideRaw === 'right') sign = -1;
      else if (COMPASS[sideRaw]) {
        const d = COMPASS[sideRaw], dot = d[0] * left[0] + d[1] * left[1];
        if (Math.abs(dot) < 0.2) throw new ElectricalError(`${src}: side ${sideRaw} runs along this wall; use left or right`);
        sign = dot > 0 ? 1 : -1;
      } else throw new ElectricalError(`${src}: side is left, right, n, s, e or w`);
    }
    const normal: P2 = [r4(left[0] * sign), r4(left[1] * sign)];
    const on: P2 = fr ? fr.p : [ax.origin[0] + ax.u[0] * p.offset, ax.origin[1] + ax.u[1] * p.offset];
    const x = on[0] + normal[0] * ax.thickness / 2;
    const y = on[1] + normal[1] * ax.thickness / 2;
    const pt: ElectricalPoint = {
      id: typeof p.id === 'string' ? p.id : src, type, gang, offset: p.offset, height, side: sign > 0 ? 'left' : 'right',
      at: [r4(x), r4(y), height], normal, wall: w.src, floor: floor.id, src,
    };
    if (p.dimmer === true) pt.dimmer = true;
    if (p.usb === true) pt.usb = true;
    if (outdoor) pt.outdoor = true;
    if (typeof p.name === 'string' && p.name) pt.name = p.name;
    if (typeof p.entity === 'string' && p.entity) pt.entity = p.entity;
    return pt;
  });
}

/** Parses the top-level `circuits:` list (structure only; references are checked by circuitReport). */
export function parseCircuits(raw: unknown): Circuit[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ElectricalError('circuits: must be a list');
  const seen = new Set<string>();
  const strs = (v: unknown, where: string): string[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || !v.every((s) => typeof s === 'string')) throw new ElectricalError(`${where}: a list of ids`);
    return [...v];
  };
  return raw.map((c, i) => {
    const where = `circuits[${i}]`;
    if (!isObj(c)) throw new ElectricalError(`${where}: must be a mapping {id, name, fuse, ...}`);
    const id = c.id === undefined ? undefined : String(c.id);
    if (!id || !/^[A-Za-z0-9][\w-]{0,40}$/.test(id)) throw new ElectricalError(`${where}: needs an id (letters, digits, - and _)`);
    if (seen.has(id)) throw new ElectricalError(`${where}: id '${id}' is given twice`);
    seen.add(id);
    if (c.fuse !== undefined && c.fuse !== null && (!fin(c.fuse) || c.fuse <= 0)) throw new ElectricalError(`${where}.fuse: amperes, above 0`);
    const switches: Record<string, string[]> = {};
    if (c.switches !== undefined && c.switches !== null) {
      if (!isObj(c.switches)) throw new ElectricalError(`${where}.switches: {switch id: [lamp, ...]}`);
      for (const [k, v] of Object.entries(c.switches)) switches[k] = strs(v, `${where}.switches.${k}`);
    }
    const out: Circuit = { id, name: typeof c.name === 'string' && c.name ? c.name : id, rcd: c.rcd === true,
      points: strs(c.points, `${where}.points`), lamps: strs(c.lamps, `${where}.lamps`), switches, src: where };
    if (fin(c.fuse)) out.fuse = c.fuse;
    if (c.phase !== undefined && c.phase !== null) out.phase = String(c.phase);
    return out;
  });
}

/** Every point of the house, floor by floor. */
export const allPoints = (house: House): ElectricalPoint[] => house.floors.flatMap((f) => f.electrical ?? []);

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** A lamp by its uid, its name (`name`, the uid's last part, or its entity without the domain) or its entity. */
export function findLamp(house: House, ref: string): { lamp: Item; floor: Floor } | null {
  const s = slugOf(ref);
  for (const floor of house.floors) for (const lamp of floor.lamps) {
    const e = typeof lamp.entity === 'string' ? lamp.entity : '';
    if (lamp.uid === ref || e === ref || lamp.name === ref || e.slice(e.indexOf('.') + 1) === ref || lamp.uid.split(':').pop() === s) return { lamp, floor };
  }
  return null;
}

/** A lamp's plan position (its `at`, else its first point). */
export function lampAt(l: Item): P2 | null {
  if (Array.isArray(l.at) && l.at.length >= 2) return [Number(l.at[0]), Number(l.at[1])];
  const pts = l.points as number[][] | undefined;
  if (Array.isArray(pts) && pts.length && Array.isArray(pts[0])) return [Number(pts[0][0]), Number(pts[0][1])];
  return null;
}

export type WarningCode = 'no_circuit' | 'too_many_points' | 'outdoor_no_rcd' | 'unknown_point' | 'unknown_lamp' | 'two_circuits' | 'not_a_switch';
export interface ElectricalWarning { code: WarningCode; message: string; circuit?: string; point?: string; lamp?: string }
export interface CircuitSummary {
  id: string; name: string; fuse: number | null; rcd: boolean; phase: string | null;
  points: { id: string; type: ElectricalType; floor: string; height: number; outdoor?: boolean }[];
  lamps: { ref: string; uid: string | null; floor: string | null }[];
  switches: Record<string, string[]>;
  counts: Partial<Record<ElectricalType, number>>;
  warnings: ElectricalWarning[];
}
export interface ElectricalReport {
  circuits: CircuitSummary[];
  unassigned: { id: string; type: ElectricalType; floor: string }[];   // mains points on no circuit
  lowVoltage: { id: string; type: ElectricalType; floor: string }[];   // data, TV and sensor points on no circuit (fine)
  warnings: ElectricalWarning[];                                       // every warning, circuits' included
  /** The circuit each point id is on (the first one listed). */
  circuitOf: Record<string, string>;
}

/** Each circuit with its points, lamps and switches, and what looks wrong: a mains point on no circuit, a circuit over
 *  `maxPoints` points, an outdoor outlet without an RCD, references to points or lamps that are not in the house. */
export function circuitReport(house: House, opts: { maxPoints?: number } = {}): ElectricalReport {
  const max = opts.maxPoints ?? MAX_POINTS;
  const points = allPoints(house);
  const byId = new Map(points.map((p) => [p.id, p]));
  const circuitOf: Record<string, string> = {};
  const warnings: ElectricalWarning[] = [];
  const circuits = (house.circuits ?? []).map((c): CircuitSummary => {
    const w: ElectricalWarning[] = [];
    const counts: Partial<Record<ElectricalType, number>> = {};
    const pts: CircuitSummary['points'] = [];
    for (const id of c.points) {
      const p = byId.get(id);
      if (!p) { w.push({ code: 'unknown_point', circuit: c.id, point: id, message: `circuit ${c.id}: no point '${id}' in the house` }); continue; }
      if (circuitOf[id] && circuitOf[id] !== c.id) w.push({ code: 'two_circuits', circuit: c.id, point: id, message: `point ${id} is on circuits ${circuitOf[id]} and ${c.id}` });
      else circuitOf[id] = c.id;
      counts[p.type] = (counts[p.type] ?? 0) + 1;
      pts.push({ id, type: p.type, floor: p.floor, height: p.height, ...(p.outdoor ? { outdoor: true } : {}) });
      if (p.type === 'outlet' && p.outdoor && !c.rcd) w.push({ code: 'outdoor_no_rcd', circuit: c.id, point: id, message: `outdoor outlet ${id} is on circuit ${c.id}, which has no RCD` });
    }
    const lamps = c.lamps.map((ref) => {
      const hit = findLamp(house, ref);
      if (!hit) w.push({ code: 'unknown_lamp', circuit: c.id, lamp: ref, message: `circuit ${c.id}: no lamp '${ref}' in the house` });
      return { ref, uid: hit?.lamp.uid ?? null, floor: hit?.floor.id ?? null };
    });
    for (const [sw, ls] of Object.entries(c.switches)) {
      const p = byId.get(sw);
      if (!p) w.push({ code: 'unknown_point', circuit: c.id, point: sw, message: `circuit ${c.id}: no switch '${sw}' in the house` });
      else if (p.type !== 'switch') w.push({ code: 'not_a_switch', circuit: c.id, point: sw, message: `circuit ${c.id}: ${sw} is a ${p.type}, not a switch` });
      for (const ref of ls) if (!findLamp(house, ref)) w.push({ code: 'unknown_lamp', circuit: c.id, lamp: ref, message: `circuit ${c.id}: switch ${sw} works no lamp '${ref}' in the house` });
    }
    if (pts.length > max) w.push({ code: 'too_many_points', circuit: c.id, message: `circuit ${c.id} has ${pts.length} points (more than ${max})` });
    warnings.push(...w);
    return { id: c.id, name: c.name, fuse: c.fuse ?? null, rcd: c.rcd, phase: c.phase ?? null, points: pts, lamps, switches: c.switches, counts, warnings: w };
  });
  // a switch named under a circuit's `switches` counts as on that circuit (it switches its lamps)
  for (const c of house.circuits ?? []) for (const sw of Object.keys(c.switches)) if (byId.has(sw) && !circuitOf[sw]) circuitOf[sw] = c.id;
  const unassigned: ElectricalReport['unassigned'] = [], lowVoltage: ElectricalReport['lowVoltage'] = [];
  for (const p of points) {
    if (circuitOf[p.id]) continue;
    if (MAINS_TYPES.includes(p.type)) {
      unassigned.push({ id: p.id, type: p.type, floor: p.floor });
      warnings.push({ code: 'no_circuit', point: p.id, message: `${p.type} ${p.id} (${p.floor}) is on no circuit` });
      if (p.type === 'outlet' && p.outdoor) warnings.push({ code: 'outdoor_no_rcd', point: p.id, message: `outdoor outlet ${p.id} has no circuit, so no RCD` });
    } else lowVoltage.push({ id: p.id, type: p.type, floor: p.floor });
  }
  return { circuits, unassigned, lowVoltage, warnings, circuitOf };
}

/** twin.json's electrical points and circuits (for selecting and binding them in the viewer later); null when none. */
export function twinElectrical(house: House): { points: Record<string, unknown>[]; circuits: Record<string, unknown>[] } | null {
  const pts = allPoints(house);
  if (!pts.length && !house.circuits?.length) return null;
  const { circuitOf } = circuitReport(house);
  const z = new Map(house.floors.map((f) => [f.id, f.z]));
  return {
    points: pts.map((p) => ({
      id: p.id, type: p.type, floor: p.floor, at: [p.at[0], p.at[1], r4((z.get(p.floor) ?? 0) + p.height)], normal: p.normal,
      height: p.height, ...(p.gang === 2 ? { gang: 2 } : {}), ...(p.dimmer ? { dimmer: true } : {}), ...(p.usb ? { usb: true } : {}),
      ...(p.outdoor ? { outdoor: true } : {}), ...(p.name ? { name: p.name } : {}), ...(p.entity ? { entity: p.entity } : {}),
      ...(circuitOf[p.id] ? { circuit: circuitOf[p.id] } : {}), src: p.src,
    })),
    circuits: (house.circuits ?? []).map((c) => ({ id: c.id, name: c.name, ...(c.fuse ? { fuse: c.fuse } : {}), rcd: c.rcd, ...(c.phase ? { phase: c.phase } : {}) })),
  };
}

/** A short human label for a point: "2-gang switch, dimmer", "double outlet, USB, IP44". */
export function pointLabel(p: Pick<ElectricalPoint, 'type' | 'gang' | 'dimmer' | 'usb' | 'outdoor'>): string {
  const extra = [p.dimmer ? 'dimmer' : '', p.usb ? 'USB' : '', p.outdoor ? 'IP44' : ''].filter(Boolean);
  const base = p.type === 'switch' ? `${p.gang}-gang switch` : p.type === 'outlet' ? `${p.gang === 2 ? 'double' : 'single'} outlet`
    : p.type === 'data' ? 'network point' : p.type === 'tv' ? 'TV/antenna point' : p.type;
  return [base, ...extra].join(', ');
}
