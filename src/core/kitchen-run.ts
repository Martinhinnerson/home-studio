// A kitchen put together from standard cabinets (#939): the `kitchen_unit` entries of one floor that carry the same
// `run: <name>` stand in a row along a wall, as a flat-pack kitchen does. The run has two rows: the floor row (base and
// tall cabinets, cover panels) and the wall row (wall cabinets). Each row is packed from the run's start, the back
// corner at its left end as seen from the front (the units' +x end), towards the right, backs in line, so that the
// worktop and plinth follow whatever is added, removed, swapped, moved or made wider: every base cabinet has its own
// piece of worktop and plinth (src/geom/kitchen-unit.ts), and packed side by side they make one. Wall cabinets skip the
// stretch a tall cabinet takes.
//
// A run turns where a corner cabinet stands (#944): the cabinets to its right go along the next wall, a quarter turn on,
// from the corner cabinet's other side. So an L is one run with one corner cabinet, a U one with two, and each straight
// part is a leg. The first corner stays where it is when cabinets are added or changed: the leg before it grows to the
// left. A wall corner cabinet hangs over the base one, and the wall cabinets of each leg start at that leg's left end;
// without one they stay on their own leg, clear of the other's. Pure, on the raw (or normalized) house; the commands are core/ops/kitchen.ts.
import type { P2 } from './spec.ts';
import { uidKey, uids } from './normalize.ts';
import { CORNER_SIZES, cornerFront, cornerKind, cutOut, isCorner, KITCHEN_UNITS, UNIT_SIZES, unitOf, type CornerKind, type KitchenUnitName } from '../geom/kitchen-unit.ts';
import { topStretches } from '../geom/kitchen-counter.ts';

/** The widths a run's cabinets are sold in, metres (a corner cabinet and a cover panel have their own). */
export const RUN_WIDTHS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.8] as const;
/** The cabinets a run can hold: all but the loose worktop and plinth, which the run gives itself. */
export const RUN_UNITS = KITCHEN_UNITS.filter((u) => u !== 'worktop' && u !== 'plinth');

export type RunRow = 'floor' | 'wall';
export const rowOf = (unit: string): RunRow => (unit.startsWith('wall_') ? 'wall' : 'floor');

export interface RunUnit {
  /** Its index in the floor's furniture. */
  i: number;
  uid: string;
  unit: KitchenUnitName;
  w: number; d: number; h: number;
  /** Its middle and turn now. */
  at: P2; rot: number;
  /** The leg it is on, 0 the leftmost; a corner cabinet ends its leg. */
  leg: number;
}
export interface KitchenRun {
  name: string;
  /** The floor's index and id. */
  fi: number; floor: string;
  /** The turn of the run's cabinets (its first leg's). */
  rot: number;
  /** The back corner at its left end seen from the front, where both rows start. */
  start: P2;
  /** Left to right as seen from the front. */
  floorRow: RunUnit[]; wallRow: RunUnit[];
  /** Where each corner cabinet's back corner is, and its leg's turn, by the cabinet's index: the floor row's, or the wall
   *  row's when the run has only that. */
  pins: Map<number, { at: P2; rot: number }>;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const axes = (rot: number): [P2, P2] => { const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [[c, s], [-s, c]]; };
const dot = (p: P2, v: P2) => p[0] * v[0] + p[1] * v[1];
const along = (p: P2, v: P2, k: number): P2 => [p[0] + v[0] * k, p[1] + v[1] * k];
/** A turn in degrees, 0 up to 360. */
export const turnOf = (rot: number): number => r3(((rot % 360) + 360) % 360) % 360;
/** The way a row goes seen from the front (to the right), for cabinets turned `rot`. */
export const rightOf = (rot: number): P2 => { const [ex] = axes(rot); return [-ex[0], -ex[1]]; };
/** The way cabinets turned `rot` face. */
export const frontOf = (rot: number): P2 => axes(rot)[1];
/** The leg of a run whose first leg is turned `first` that cabinets turned `rot` stand on. */
export const legOf = (rot: number, first: number): number => Math.round(turnOf(first - rot) / 90) % 4;
/** The row that decides where the run turns: the floor row, or the wall row when there is nothing under it. */
export const leadRow = <T>(floorRow: readonly T[], wallRow: readonly T[]): readonly T[] => (floorRow.length ? floorRow : wallRow);

/** A cabinet's size, its own or its kind's. */
export function unitSize(it: Record<string, any>): [number, number, number] {
  const s = Array.isArray(it.size) ? it.size : [];
  return UNIT_SIZES[unitOf(it)].map((v, k) => (Number(s[k]) > 0 ? Number(s[k]) : v)) as [number, number, number];
}

/** Every kitchen run of a house, by floor and name. */
export function kitchenRuns(raw: any): KitchenRun[] {
  const ids = uids(raw), out: KitchenRun[] = [];
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((f: any, fi: number) => {
    const byName = new Map<string, RunUnit[]>();
    (Array.isArray(f?.furniture) ? f.furniture : []).forEach((it: any, i: number) => {
      if (!isObj(it) || it.type !== 'kitchen_unit' || typeof it.run !== 'string' || !it.run || !Array.isArray(it.at)) return;
      const [w, d, h] = unitSize(it);
      const u: RunUnit = { i, uid: ids.get(uidKey(String(f.id), 'furniture', i))!, unit: unitOf(it), w, d, h, at: [Number(it.at[0]), Number(it.at[1])], rot: Number(it.rot ?? 0) || 0, leg: 0 };
      byName.set(it.run, [...(byName.get(it.run) ?? []), u]);
    });
    for (const [name, units] of byName) out.push(readRun(name, fi, String(f.id), units));
  });
  return out;
}

/** The back corner at the left end of cabinets that stand along one wall. */
function leftEnd(units: readonly RunUnit[], rot: number): P2 {
  const [ex, ey] = axes(rot);
  let sx = -Infinity, sy = Infinity;
  for (const u of units) { sx = Math.max(sx, dot(u.at, ex) + u.w / 2); sy = Math.min(sy, dot(u.at, ey) - u.d / 2); }
  return [r3(ex[0] * sx + ey[0] * sy), r3(ex[1] * sx + ey[1] * sy)];
}
const backCorner = (u: RunUnit): P2 => { const [ex, ey] = axes(u.rot); return along(along(u.at, ex, -u.w / 2), ey, -u.d / 2); };

function readRun(name: string, fi: number, floor: string, units: RunUnit[]): KitchenRun {
  const order = (row: RunRow) => units.filter((u) => rowOf(u.unit) === row)
    .sort((a, b) => a.leg - b.leg || dot(b.at, axes(b.rot)[0]) - dot(a.at, axes(a.rot)[0]) || a.i - b.i);
  const turned = units.find((u) => isCorner(u.unit) && rowOf(u.unit) === 'floor') ?? units.find((u) => isCorner(u.unit));
  let rot = units[0]!.rot;
  if (!turned) {                                     // straight: in one line whatever way single cabinets were turned by hand
    const [ex] = axes(rot), line = (row: RunRow) => units.filter((u) => rowOf(u.unit) === row).sort((a, b) => dot(b.at, ex) - dot(a.at, ex) || a.i - b.i);
    return { name, fi, floor, rot, start: leftEnd(units, rot), floorRow: line('floor'), wallRow: line('wall'), pins: new Map() };
  }
  // the first leg: from a corner cabinet's, a quarter turn back as long as cabinets stand there
  const has = (r: number) => units.some((u) => legOf(u.rot, r) === 0);
  rot = turned.rot;
  for (let k = 0; k < 2 && has(turnOf(rot + 90)); k++) rot = turnOf(rot + 90);
  for (const u of units) u.leg = legOf(u.rot, rot);
  let floorRow = order('floor'), wallRow = order('wall');
  const lead = leadRow(floorRow, wallRow);
  // a corner cabinet put at the left end of a straight row, turned as the row is: the row keeps its wall and the corner turns
  if (lead.length > 1 && isCorner(lead[0]!.unit) && units.every((u) => u.leg === 0)) {
    const c = lead[0]!, was = rot, start = leftEnd(units, was);
    rot = turnOf(was + 90);
    for (const u of units) u.leg = u === c || (isCorner(u.unit) && u === wallRow[0]) ? 0 : 1;
    return { name, fi, floor, rot, start: along(start, rightOf(rot), -c.w), floorRow, wallRow, pins: new Map([[c.i, { at: start, rot }]]) };
  }
  const pins = new Map(lead.filter((u) => isCorner(u.unit)).map((u) => [u.i, { at: backCorner(u), rot: turnOf(rot - 90 * u.leg) }] as const));
  const first = lead.find((u) => isCorner(u.unit) && u.leg === 0);
  const own = units.filter((u) => u.leg === 0);
  const start = first ? along(pins.get(first.i)!.at, rightOf(rot), -lead.filter((u) => u.leg === 0).reduce((a, u) => a + u.w, 0)) : leftEnd(own.length ? own : units, rot);
  return { name, fi, floor, rot, start: [r3(start[0]), r3(start[1])], floorRow, wallRow, pins };
}

export interface Placed { i: number; at: P2; rot: number; from: number; to: number; leg: number }
/** A straight part of a run: its cabinets' turn, the back corner at its left end (in the room's corner, for a leg after
 *  the first) and its length along the wall, corner cabinets included at both ends. */
export interface RunLeg { rot: number; at: P2; length: number }
export interface LaidRun {
  placed: Placed[];
  legs: RunLeg[];
  /** The wall cabinets of a leg reach this far past where its wall corner cabinet has to hang. */
  over?: { leg: number; by: number };
}

/** Where each cabinet of the rows goes: packed from `start` to the right, backs on the back line, a quarter turn on
 *  after each corner cabinet; a wall cabinet that would hang in front of a tall one goes past it. `from`/`to` is its
 *  stretch along the walls, metres from the start (a corner cabinet takes both its sides). */
export function laidRun(start: P2, rot: number, floorRow: readonly RunUnit[], wallRow: readonly RunUnit[]): LaidRun {
  const placed: Placed[] = [], tall: { leg: number; from: number; to: number }[] = [];
  const turn = (k: number) => turnOf(rot - 90 * k);
  /** One row's legs as they come to be: where each starts, and how far along the walls that is. */
  const line = (legs: RunLeg[], bases: number[]) => {
    let k = 0, s = 0;
    const put = (u: RunUnit) => {
      const leg = legs[k]!, [, ey] = axes(leg.rot), p = along(along(leg.at, rightOf(leg.rot), s + u.w / 2), ey, u.d / 2);
      const from = bases[k]! + s, to = from + u.w + (isCorner(u.unit) ? u.d : 0);
      placed.push({ i: u.i, at: [r3(p[0]), r3(p[1])], rot: leg.rot, from: r3(from), to: r3(to), leg: k });
      s += u.w;
    };
    const next = (at: number) => { k++; s = at; };
    return { get k() { return k; }, get s() { return s; }, set s(v: number) { s = v; }, put, next };
  };
  const legs: RunLeg[] = [{ rot: turn(0), at: start, length: 0 }], bases = [0];
  const floor = line(legs, bases);
  for (const u of floorRow) {
    const from = floor.s;
    floor.put(u);
    legs[floor.k]!.length = r3(floor.s);
    if (u.unit.startsWith('tall_')) tall.push({ leg: floor.k, from, to: floor.s });
    if (!isCorner(u.unit)) continue;
    const leg = legs[floor.k]!;
    legs.push({ rot: turn(floor.k + 1), at: along(leg.at, rightOf(leg.rot), floor.s), length: r3(u.d) });
    bases.push(bases[floor.k]! + floor.s);
    floor.next(u.d);
  }
  const fixed = legs.length - 1;                     // the corners the floor row says
  const wall = line(legs, bases);
  let over: LaidRun['over'];
  wallRow.forEach((u, n) => {
    const last = wallRow[n - 1];
    // round a corner with no wall corner cabinet: clear of what hangs on the leg before, when that reaches the corner
    const round = () => { const full = last && wall.s > legs[wall.k]!.length - u.d - 1e-6; wall.next(full ? last.d : 0); };
    while (wall.k < Math.min(fixed, u.leg)) round();
    if (isCorner(u.unit)) {
      const leg = legs[wall.k]!;
      if (wall.k < fixed) {
        const at = leg.length - u.w;
        if (wall.s > at + 1e-6) over ??= { leg: wall.k, by: r3(wall.s - at) }; else wall.s = at;
      }
      wall.put(u);
      if (wall.k >= fixed) {
        leg.length = Math.max(leg.length, r3(wall.s));
        legs.push({ rot: turn(wall.k + 1), at: along(leg.at, rightOf(leg.rot), wall.s), length: r3(u.d) });
        bases.push(bases[wall.k]! + wall.s);
      }
      return wall.next(u.d);
    }
    for (let moved = true; moved;) {
      moved = false;
      for (const x of tall) if (x.leg === wall.k && wall.s < x.to - 1e-6 && wall.s + u.w > x.from + 1e-6) { wall.s = x.to; moved = true; }
      const corner = wallRow.slice(n + 1).some((o) => isCorner(o.unit) && o.leg <= wall.k);
      if (wall.k < fixed && !corner && wall.s + u.w > legs[wall.k]!.length + 1e-6) { round(); moved = true; }
    }
    wall.put(u);
    if (!floorRow.length) legs[wall.k]!.length = r3(wall.s);
  });
  return { placed, legs, ...(over ? { over } : {}) };
}
export const layRun = (start: P2, rot: number, floorRow: readonly RunUnit[], wallRow: readonly RunUnit[]): Placed[] => laidRun(start, rot, floorRow, wallRow).placed;

/** The cabinet of `over` (uids) that stands under a point of floor `fi`: a joined worktop is one thing over all of them. */
export function unitUnder(raw: any, fi: number, over: readonly string[], p: readonly number[]): string | undefined {
  const floor = raw?.floors?.[fi], ids = uids(raw);
  let best: string | undefined, least = Infinity;
  (floor?.furniture ?? []).forEach((it: any, i: number) => {
    const uid = ids.get(uidKey(String(floor.id), 'furniture', i));
    if (uid === undefined || !over.includes(uid) || !Array.isArray(it?.at)) return;
    const [w, d] = unitSize(it), [ex, ey] = axes(Number(it.rot ?? 0) || 0), q: P2 = [p[0]! - it.at[0], p[1]! - it.at[1]];
    const off = Math.hypot(Math.max(0, Math.abs(dot(q, ex)) - w / 2), Math.max(0, Math.abs(dot(q, ey)) - d / 2));
    if (off < least) { least = off; best = uid; }
  });
  return best;
}

// ---- what a run consists of ---------------------------------------------------------------------

export interface PartLine { pos: number; id: string; unit: KitchenUnitName; row: RunRow; w: number; d: number; h: number; standard: boolean; options: string[] }
/** `legs`: a piece that goes round a corner, its length along each wall, the corner in both; `length` counts it once. */
export interface Stretch { from: number; to: number; length: number; legs?: number[] }
/** A hole in the worktop: `middle` is how far its middle is from the left end of the leg (0 the first) it is in. */
export interface CutOut { id: string; kind: 'sink' | 'hob'; leg: number; middle: number; w: number; d: number }
export interface KitchenParts {
  run: string; floor: string;
  /** The floor row's and the wall row's length along the walls. */
  length: number; wallLength: number;
  /** Each leg's length along its wall, the corners in both legs; one for a straight run. */
  legs: number[];
  cabinets: PartLine[];
  /** The same kind at the same width counted: "2 × base_door 0.6 m". */
  counts: { unit: KitchenUnitName; w: number; n: number }[];
  /** Worktop: over the base cabinets that have one, one piece per stretch between tall cabinets and panels. */
  worktop: Stretch[]; worktopLength: number;
  /** The holes for sinks and hobs in it. */
  cutouts: CutOut[];
  /** What is too close to a corner: a sink or hob, or a front whose handle the next cabinet's drawers would hit. */
  tight: { id: string; why: 'cutout' | 'handle' }[];
  /** Plinth (toe kick): under the base and tall cabinets that have one. */
  plinth: Stretch[]; plinthLength: number;
  notes: string[];
}

/** The least worktop between a sink or hob and the inner corner, metres: 3 inches, as kitchen planners ask for a sink. */
export const FROM_CORNER = 0.075;
const cornerUsual = (unit: string, kind: CornerKind, w: number, d: number) => (CORNER_SIZES[unit === 'base_corner' ? 'base' : 'wall'][kind] ?? [])
  .some(([a, b]) => Math.abs(Math.max(w, d) - Math.max(a, b)) < 0.0005 && Math.abs(Math.min(w, d) - Math.min(a, b)) < 0.0005);
const usual = (unit: KitchenUnitName, w: number) => (unit === 'panel'
  ? Math.abs(w - UNIT_SIZES[unit][0]) < 0.0005 : RUN_WIDTHS.some((s) => Math.abs(s - w) < 0.0005));

/** Neighbouring lengths of the row that belong together, and how long the piece over or under them is. */
function stretch(line: readonly number[], row: readonly RunUnit[], placed: readonly Placed[], corner: (u: RunUnit, own: number, next: number) => number): Stretch {
  const legs = new Map<number, number>();
  let length = 0;
  for (const k of line) {
    const u = row[k]!, p = placed[k]!, add = (leg: number, v: number) => legs.set(leg, (legs.get(leg) ?? 0) + v);
    add(p.leg, u.w);
    if (isCorner(u.unit)) { add(p.leg + 1, u.d); length += corner(u, u.w, u.d); } else length += u.w;
  }
  const from = placed[line[0]!]!.from, to = placed[line[line.length - 1]!]!.to;
  return { from, to, length: r3(length), ...(legs.size > 1 ? { legs: [...legs.values()].map(r3) } : {}) };
}

/** What a run consists of: its cabinets left to right, counted, and the worktop and plinth they need. */
export function kitchenParts(raw: any, run: KitchenRun): KitchenParts {
  const items: any[] = raw.floors[run.fi].furniture;
  const { placed, legs } = laidRun(run.start, run.rot, run.floorRow, run.wallRow);
  const at = new Map(placed.map((p) => [p.i, p]));
  const notes: string[] = [];
  const line = (u: RunUnit, k: number, row: RunRow): PartLine => {
    const it = items[u.i], o: string[] = [];
    if (u.unit === 'base_drawers') o.push(`${it.drawers ?? 3} drawers`);
    if (it.sink === true) o.push('sink');
    if (it.hob === true) o.push('hob');
    if (it.worktop === 'none') o.push('no worktop');
    if (isCorner(u.unit)) { const kind = cornerKind(it); o.push(`${kind}, ${cm(u.w)} along the left wall, ${cm(u.d)} along the right`); return { pos: k + 1, id: u.uid, unit: u.unit, row, w: r3(u.w), d: r3(u.d), h: r3(u.h), standard: cornerUsual(u.unit, kind, u.w, u.d), options: o }; }
    return { pos: k + 1, id: u.uid, unit: u.unit, row, w: r3(u.w), d: r3(u.d), h: r3(u.h), standard: usual(u.unit, u.w), options: o };
  };
  const cabinets = [...run.floorRow.map((u, k) => line(u, k, 'floor')), ...run.wallRow.map((u, k) => line(u, k, 'wall'))];
  const counts: KitchenParts['counts'] = [];
  for (const c of cabinets) {
    const same = counts.find((x) => x.unit === c.unit && Math.abs(x.w - c.w) < 0.0005);
    if (same) same.n++; else counts.push({ unit: c.unit, w: c.w, n: 1 });
  }
  const floorPlaced = run.floorRow.map((u) => at.get(u.i)!);
  // the worktop as it is drawn (geom/kitchen-counter.ts), with the cabinets where the run puts them
  const tops = topStretches(run.floorRow.map((u, k) => ({ at: floorPlaced[k]!.at, rot: floorPlaced[k]!.rot, w: u.w, d: u.d, h: u.h, z: Number(items[u.i].z ?? 0) || 0, it: items[u.i] })));
  const worktop = tops.map((line) => stretch(line, run.floorRow, floorPlaced, (u, a, b) => a + b - cornerFront(items[u.i], a, b).leg));
  const stands = run.floorRow.map((u) => u.unit !== 'panel' && items[u.i].plinth !== 0), under: number[][] = [];
  stands.forEach((yes, k) => { if (yes) { if (stands[k - 1]) under[under.length - 1]!.push(k); else under.push([k]); } });
  // the plinth runs along its front, set back from the fronts
  const plinth = under.map((line) => stretch(line, run.floorRow, floorPlaced, (u, a, b) => {
    const { kind, leg, lip } = cornerFront(items[u.i], a, b), x = a - leg + lip + 0.05, y = b - leg + lip + 0.05;
    return kind === 'diagonal' ? Math.hypot(x, y) : x + y;
  }));
  const cutouts: CutOut[] = [], tight: KitchenParts['tight'] = [];
  run.floorRow.forEach((u, k) => {
    const p = floorPlaced[k]!, it = items[u.i];
    if (it.worktop === 'none') return;
    if (isCorner(u.unit)) {
      const { kind, leg, lip } = cornerFront(it, u.w, u.d), handle = it.handle === 'none' ? 0.005 : it.handle === 'knob' ? 0.028 : 0.034;
      if (kind !== 'diagonal' && Math.min(u.w, u.d) - leg + lip < handle) tight.push({ id: u.uid, why: 'handle' });
      return;
    }
    const cut = cutOut(it, u.w, u.d);
    if (!cut) return;
    const leg = legs[p.leg]!, along = dot([p.at[0] - leg.at[0], p.at[1] - leg.at[1]], rightOf(leg.rot)), half = (cut.box[2] - cut.box[0]) / 2;
    cutouts.push({ id: u.uid, kind: cut.kind, leg: p.leg, middle: r3(along), w: r3(cut.box[2] - cut.box[0]), d: r3(cut.box[3] - cut.box[1]) });
    const before = p.leg > 0 ? run.floorRow.find((c) => isCorner(c.unit) && at.get(c.i)!.leg === p.leg - 1) : undefined;
    const after = run.floorRow.find((c) => isCorner(c.unit) && at.get(c.i)!.leg === p.leg);
    const depth = (c: RunUnit) => cornerFront(items[c.i], c.w, c.d).leg;
    if ((before && along - half - depth(before) < FROM_CORNER - 1e-6) || (after && leg.length - along - half - depth(after) < FROM_CORNER - 1e-6)) tight.push({ id: u.uid, why: 'cutout' });
  });
  for (const x of tight) notes.push(x.why === 'cutout' ? `the sink or hob in ${x.id} is less than ${cm(FROM_CORNER)} from the inner corner of the worktop: move it along the run`
    : `the drawers and doors beside ${x.id} would hit its handles: make it wider`);
  for (const c of cabinets) if (!c.standard) notes.push(isCorner(c.unit) ? `${c.id} (${c.unit}) is ${cm(c.w)} × ${cm(c.d)}, not a standard size` : `${c.id} (${c.unit}) is ${Math.round(c.w * 1000) / 10} cm wide, not a standard width (${RUN_WIDTHS.map((w) => w * 100).join(', ')} cm)`);
  const off = [...run.floorRow, ...run.wallRow].filter((u) => { const p = at.get(u.i)!; return Math.hypot(p.at[0] - u.at[0], p.at[1] - u.at[1]) > 0.002 || Math.abs(((u.rot - p.rot) % 360 + 540) % 360 - 180) > 0.01; });
  if (off.length) notes.push(`${off.map((u) => u.uid).join(', ')} ${off.length > 1 ? 'are' : 'is'} out of line with the run; kitchen.layout puts ${off.length > 1 ? 'them' : 'it'} back`);
  const sum = (s: Stretch[]) => r3(s.reduce((a, x) => a + x.length, 0));
  const wallEnd = placed.filter((p) => run.wallRow.some((u) => u.i === p.i)).reduce((a, p) => Math.max(a, p.to), 0);
  return { run: run.name, floor: run.floor, length: r3(run.floorRow.reduce((a, u) => a + u.w + (isCorner(u.unit) ? u.d : 0), 0)), wallLength: r3(wallEnd), legs: legs.map((l) => l.length), cabinets, counts,
    worktop, worktopLength: sum(worktop), cutouts, tight, plinth, plinthLength: sum(plinth), notes };
}

const cm = (m: number) => `${Math.round(m * 1000) / 10} cm`;
/** The parts list as text. */
export function kitchenPartsText(p: KitchenParts): string {
  const out = [`kitchen run '${p.run}' on ${p.floor}: ${cm(p.length)} long${p.wallLength ? `, wall cabinets over ${cm(p.wallLength)}` : ''}${p.legs.length > 1 ? `; it turns ${p.legs.length === 2 ? 'once' : 'twice'}, legs ${p.legs.map(cm).join(' + ')} along the walls` : ''}`];
  for (const row of ['floor', 'wall'] as const) {
    const list = p.cabinets.filter((c) => c.row === row);
    if (!list.length) continue;
    out.push(row === 'floor' ? '  base and tall cabinets, left to right seen from the front:' : '  wall cabinets, left to right:');
    for (const c of list) out.push(`    ${String(c.pos).padStart(2)}. ${c.unit.padEnd(16)} ${cm(c.w).padStart(8)}${c.standard ? '' : ' (not standard)'}${c.options.length ? `  ${c.options.join(', ')}` : ''}  [${c.id}]`);
  }
  out.push('  counted:');
  for (const c of p.counts) out.push(`    ${c.n} × ${c.unit} ${cm(c.w)}`);
  const piece = (s: Stretch) => cm(s.length) + (s.legs ? ` round the corner, ${s.legs.map(cm).join(' × ')} along the walls` : '');
  const pieces = (list: Stretch[]) => (list.length > 1 ? ` in ${list.length} pieces (${list.map(piece).join(' + ')})` : list[0]?.legs ? ` in one piece (${list[0].legs.map(cm).join(' × ')} along the walls)` : '');
  out.push(`  worktop: ${cm(p.worktopLength)}${pieces(p.worktop)}`);
  for (const c of p.cutouts) out.push(`    cut-out for the ${c.kind}: ${cm(c.w)} × ${cm(c.d)}, its middle ${cm(c.middle)} from the left end${p.legs.length > 1 ? ` of leg ${c.leg + 1}` : ''}  [${c.id}]`);
  out.push(`  plinth: ${cm(p.plinthLength)}${pieces(p.plinth)}`);
  for (const n of p.notes) out.push(`  note: ${n}`);
  return out.join('\n');
}

// ---- a new run against a wall (#945) -------------------------------------------------------------

/** A straight wall's centre line and thickness. */
export type WallLine = [P2, P2, number];

/** A normalized floor's straight walls (a curved one has no straight face to stand against). */
export function floorWallLines(floor: { walls?: readonly any[] } | undefined): WallLine[] {
  const out: WallLine[] = [];
  for (const w of floor?.walls ?? []) {
    if (w?.arc || w?.arcPiece) continue;
    if (Array.isArray(w?.line)) { out.push([w.line[0], w.line[1], Number(w.line[2])]); continue; }
    if (w?.origin && w.angle !== undefined && w.length !== undefined && w.thickness !== undefined) {
      const r = (w.angle * Math.PI) / 180;
      out.push([w.origin, [w.origin[0] + Math.cos(r) * w.length, w.origin[1] + Math.sin(r) * w.length], Number(w.thickness)]);
    }
  }
  return out;
}

/** A run's start (its back corner at the left end) moved onto the inner face of the wall it stands in or just in front
 *  of: a start on a wall's centre line would sink the cabinets into the wall. Only a wall along the run's back counts,
 *  and only from inside the wall to `reach` in front of its face. Null when no wall is there. */
export function onWallFace(walls: readonly WallLine[], start: P2, rot: number, reach = 0.3): { start: P2; wall: number } | null {
  const [, ey] = axes(rot);
  let best: { start: P2; wall: number } | null = null, least = Infinity;
  walls.forEach(([a, b, t], k) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 1e-6) || !(t > 0)) return;
    const dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], rel: P2 = [start[0] - a[0], start[1] - a[1]];
    if (Math.abs(dot(dir, ey)) > 0.035) return;               // not along the run's back
    const along = dot(rel, dir);
    if (along < -t / 2 - 0.05 || along > len + t / 2 + 0.05) return;
    const s = dot(rel, ey), move = t / 2 - s;                 // the face towards the cabinets is half the thickness in front
    if (s < -t / 2 - 1e-6 || s > t / 2 + reach + 1e-6 || Math.abs(move) >= least) return;
    least = Math.abs(move);
    best = { start: [r3(start[0] + ey[0] * move), r3(start[1] + ey[1] * move)], wall: k };
  });
  return best;
}

/** A run name no floor uses yet: `kitchen`, then `kitchen-2`, …. */
export function freshRunName(raw: any, base = 'kitchen'): string {
  const used = new Set(kitchenRuns(raw).map((r) => r.name));
  for (const f of Array.isArray(raw?.floors) ? raw.floors : []) for (const it of Array.isArray(f?.furniture) ? f.furniture : []) if (typeof it?.run === 'string') used.add(it.run);
  if (!used.has(base)) return base;
  for (let k = 2; ; k++) if (!used.has(`${base}-${k}`)) return `${base}-${k}`;
}
