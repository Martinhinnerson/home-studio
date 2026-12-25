// select.align, select.distribute, select.mirror and select.move (#210): line up, space out and mirror a
// selection. Like `do` and the recipes, each one is planned into ordinary edit ops (move, turn, opening.move,
// opening.set flip, item.copy ...) against the house as it stands, so validation, certainty, bindings and undo are
// the ones those ops already have, and a batch stays one undo step. planSelect plans one command;
// expandSelectBatch plans the select ops of a whole batch in order (each against the state the ops before it
// leave). They take items (furniture, devices, lamps, garden things), sensors and doors and windows (along their
// own wall). select.mirror also takes walls and rooms, with what stands in them (ops/mirror.ts); align and
// distribute leave walls and rooms alone and report them in `skipped`.
import { DEFAULTS, defaultOpeningWidth, uidKey, uids } from '../normalize.ts';
import { parseLength } from '../units.ts';
import type { P2 } from '../spec.ts';
import * as ops from '../edit-ops.ts';
import { groupTarget, type GroupTarget, type Skipped } from './group.ts';
import { mirrorShape } from '../mirror-shapes.ts';
import { drawnFromModel } from '../../geom/furniture.ts';
import { lampPairs } from './rest.ts';
import { mirrorFrame, planStructure, structureOf, type Structure } from './mirror.ts';

const { OpError } = ops;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const EPS = 1e-6;

type Len = number | string;
export type Edge = 'left' | 'right' | 'top' | 'bottom' | 'centre-x' | 'centre-y';
export type SelectCommand =
  | { op: 'select.align'; ids: string[]; edge: Edge; to?: 'first' | 'last' | 'bounds' | { x?: Len; y?: Len } }
  | { op: 'select.distribute'; ids: string[]; axis: 'x' | 'y'; mode?: 'gap' | 'centres'; gap?: Len }
  | { op: 'select.mirror'; ids: string[]; axis: 'x' | 'y' | { line: [[Len, Len], [Len, Len]] }; pivot?: [Len, Len]; copy?: boolean }
  | { op: 'select.move'; ids: string[]; dx: Len; dy: Len; fixed?: string[] };

export const SELECT_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'select.align', fields: ['ids', 'edge', 'to'], summary: 'line up a selection: edge left|right|top|bottom (top is +y, north) or centre-x|centre-y of each footprint, to the selection\'s outer bounds (default; centre of the bounds for centre-x/y), the first or last id, or a coordinate {x} / {y}. Items, sensors, and doors and windows along their own wall (one that cannot get there without leaving its wall is `skipped`). Plans move / opening.move ops', example: '{"op":"select.align","ids":["cab-a","cab-b","cab-c"],"edge":"left"}' },
  { op: 'select.distribute', fields: ['ids', 'axis', 'mode', 'gap'], summary: 'space a selection along axis x|y, in its order along that axis: mode centres (default) spaces the centres evenly, gap the free space between footprints; the outermost two stay. With `gap` (a length) the first stays and each next one follows at that gap. Plans move / opening.move ops', example: '{"op":"select.distribute","ids":["cab-a","cab-b","cab-c"],"axis":"x","mode":"gap"}' },
  { op: 'select.mirror', fields: ['ids', 'axis', 'pivot', 'copy'], summary: 'mirror a selection: axis "x" flips x (across the vertical line through `pivot`), "y" flips y, or {line: [[x,y],[x,y]]} for any line; pivot defaults to the centre of the selection. Positions and rotations mirror (an item\'s rot becomes 2θ+180-rot for a line at θ; -rot for "x"), a device\'s or sensor\'s facing and a lamp\'s out turn too; a door\'s hinge and swing flip as the mirror reverses them, a polygon window\'s shape is reversed. A kitchen run\'s units and hob change ends, parts and house models are mirrored, a corner sofa swaps width and depth; a library model with a left and a right keeps its shape (`notes.kept`). Walls and rooms: with their doors, windows and the things in them, refused when something outside shares a wall (see structure.mirror). Things keep their ids; copy: true leaves them and adds mirrored copies (new ids, no Home Assistant binding). A door or window that would leave its wall is `skipped`', example: '{"op":"select.mirror","ids":["ground.rooms[0]"],"axis":{"line":[[6,0],[6,4]]},"copy":true}' },
  { op: 'select.move', fields: ['ids', 'dx', 'dy', 'fixed'], summary: 'move a selection by dx, dy: the same as group.move {refs, by: [dx, dy], fixed}', example: '{"op":"select.move","ids":["cab-a","cab-b"],"dx":0.5,"dy":0}' },
];
export const SELECT_OPS = new Set(SELECT_COMMANDS.map((c) => c.op));
const FIELDS: Record<string, string[]> = Object.fromEntries(SELECT_COMMANDS.map((c) => [c.op, ['op', 'as', ...c.fields]]));

type Op = Record<string, unknown>;
export interface SelectPlan { ops: Op[]; skipped?: Skipped[]; notes?: Record<string, unknown> }

/** One selected thing: what it is, its plan footprint's bounds and how to name it in an op. */
interface Thing {
  ref: string;
  kind: 'item' | 'sensor' | 'opening';
  list: string;
  /** the id an op takes: an item's uid, a sensor's place, an opening's ref as given */
  id: string;
  entry: any;
  min: P2; max: P2;
  centre: P2;
  /** an opening's wall: its start and unit direction */
  wall?: { a: P2; d: P2; length: number };
  width?: number;
}

const ITEMS = ['furniture', 'devices', 'lamps', 'outdoor'];
const SENSORS = ['motion', 'leaks', 'power'];

function len(v: unknown, field: string, signed = true): number {
  if (num(v)) { if (!signed && v < 0) throw new OpError(`${field} must not be negative`, field); return v; }
  if (typeof v === 'string') { const r = parseLength(v, { signed }); if (!r.ok) throw new OpError(`${field}: ${r.message}`, field); return r.metres; }
  throw new OpError(`${field} must be a length: metres or text like "90 cm"`, field);
}
function pt(v: unknown, field: string): P2 {
  if (!Array.isArray(v) || v.length !== 2) throw new OpError(`${field} must be [x, y] in metres`, field);
  return [len(v[0], field), len(v[1], field)];
}

function wallLine(w: any): [P2, P2] {
  return Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
}
function openingWidth(raw: any, floor: any, o: any): number {
  if (Array.isArray(o?.points)) return Math.max(...o.points.map((p: any) => +p[0]));
  return num(o?.width) ? o.width : defaultOpeningWidth(raw, floor, o?.type ?? 'window');
}

/** An item's footprint corners: a rect, a turned `at` + size (or r), a point group, or just its point. */
export function itemCorners(e: any): P2[] | null {
  if (Array.isArray(e?.rect) && e.rect.length === 4 && e.rect.every(num)) {
    const [a, b, c, d] = e.rect;
    const cx = (a + c) / 2, cy = (b + d) / 2, w = Math.abs(c - a), h = Math.abs(d - b);
    return turned([cx, cy], w, h, num(e.rot) ? e.rot : 0);
  }
  if (Array.isArray(e?.at) && num(e.at[0]) && num(e.at[1])) {
    const at: P2 = [e.at[0], e.at[1]];
    if (Array.isArray(e.size) && num(e.size[0])) return turned(at, e.size[0], num(e.size[1]) ? e.size[1] : e.size[0], num(e.rot) ? e.rot : 0);
    if (num(e.r)) return turned(at, 2 * e.r, 2 * e.r, 0);
    return [at];
  }
  if (Array.isArray(e?.points) && e.points.length && e.points.every((p: any) => Array.isArray(p) && num(p[0]) && num(p[1]))) return e.points.map((p: any) => [p[0], p[1]] as P2);
  return null;
}
function turned(at: P2, w: number, d: number, rot: number): P2[] {
  const r = (rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as P2[]).map(([u, v]) => [at[0] + u * c - v * s, at[1] + u * s + v * c]);
}
function bounds(ps: P2[]): { min: P2; max: P2 } {
  return { min: [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1]))], max: [Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))] };
}

function resolve(raw: any, ref: unknown): GroupTarget {
  try { return groupTarget(raw, ref); } catch (e) {
    // an opening named by its wall's id ("hall.openings[0]")
    if (typeof ref === 'string' && /\.openings\[\d+\]$/.test(ref)) {
      const t = ops.parseOpeningRef(raw, ref, 'ids');
      return { ref, list: 'openings', path: ['floors', t.fi, 'walls', t.wi, 'openings', t.j], derived: false };
    }
    if (e instanceof OpError) throw new OpError(e.message, 'ids');
    throw e;
  }
}

/** The selection: what this slice takes, and what it leaves (`skipped`). */
function things(raw: any, ids: unknown, skipped: Skipped[]): Thing[] {
  if (!Array.isArray(ids) || !ids.length) throw new OpError('ids is a list of ids (or places like "ground.walls[0].openings[1]")', 'ids');
  const out: Thing[] = [], seen = new Set<string>();
  for (const ref of ids) {
    const t = resolve(raw, ref), key = t.path.join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = t.path.reduce<any>((o, k) => o?.[k], raw);
    const sec = t.path[0] === 'site' ? 'site' : String(raw.floors[t.path[1] as number].id);
    if (ITEMS.includes(t.list)) {
      const c = itemCorners(entry);
      if (!c) { skipped.push({ ref: t.ref, why: 'has no position of its own' }); continue; }
      const b = bounds(c);
      out.push({ ref: t.ref, kind: 'item', list: t.list, id: uids(raw).get(uidKey(sec, t.list, t.path[t.path.length - 1] as number)) ?? t.ref, entry, ...b, centre: centreOf(entry, b) });
    } else if (SENSORS.includes(t.list)) {
      if (!Array.isArray(entry?.at)) { skipped.push({ ref: t.ref, why: 'stands in its room, without a place of its own' }); continue; }
      const at: P2 = [+entry.at[0], +entry.at[1]];
      out.push({ ref: t.ref, kind: 'sensor', list: t.list, id: `${sec}.${t.list}[${t.path[3]}]`, entry, min: at, max: at, centre: at });
    } else if (t.list === 'openings') {
      const [a, b] = wallLine(raw.floors[t.path[1] as number].walls[t.path[3] as number]);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < EPS) { skipped.push({ ref: t.ref, why: 'its wall has no length' }); continue; }
      const d: P2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const width = openingWidth(raw, raw.floors[t.path[1] as number], entry), off = +entry.offset;
      const p = (s: number): P2 => [a[0] + d[0] * s, a[1] + d[1] * s];
      const bb = bounds([p(off), p(off + width)]);
      out.push({ ref: t.ref, kind: 'opening', list: 'openings', id: t.ref, entry, ...bb, centre: p(off + width / 2), wall: { a, d, length }, width });
    } else skipped.push({ ref: t.ref, why: t.list === 'walls' || t.list === 'rooms' ? `${t.list === 'walls' ? 'a wall' : 'a room'} is not aligned, spaced or mirrored yet (#210)` : 'cannot be aligned, spaced or mirrored' });
  }
  return out;
}
function centreOf(e: any, b: { min: P2; max: P2 }): P2 {
  if (Array.isArray(e?.at)) return [+e.at[0], +e.at[1]];
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
}

/** The ops that move one thing by [dx, dy]; an opening only along its wall. Null when nothing moves. */
function shift(t: Thing, by: P2, skipped: Skipped[]): Op | null {
  if (Math.abs(by[0]) < 5e-4 && Math.abs(by[1]) < 5e-4) return null;
  if (t.kind === 'opening') {
    const { d } = t.wall!, along = by[0] * d[0] + by[1] * d[1];
    if (Math.hypot(by[0] - along * d[0], by[1] - along * d[1]) > 0.005) { skipped.push({ ref: t.ref, why: 'would leave its wall' }); return null; }
    return { op: 'opening.move', opening: t.id, by: r3(along) };
  }
  return { op: 'move', id: t.id, at: [r3(t.centre[0] + by[0]), r3(t.centre[1] + by[1])] };
}

function plan(raw: any, c: Record<string, any>, tag: string): SelectPlan {
  const skipped: Skipped[] = [];
  const done = (o: Op[], notes?: Record<string, unknown>): SelectPlan => ({ ops: o, ...(skipped.length ? { skipped } : {}), ...(notes ? { notes } : {}) });
  if (c.op === 'select.move') {
    return done([{ op: 'group.move', refs: c.ids, by: [c.dx, c.dy], ...(c.fixed !== undefined ? { fixed: c.fixed } : {}) }]);
  }
  if (c.op === 'select.mirror') return mirrorSelection(raw, c, skipped, done, tag);
  const list = things(raw, c.ids, skipped);
  if (!list.length) throw new OpError(`nothing here can be ${c.op === 'select.align' ? 'aligned' : 'spaced'}: ${skipped.map((s) => `${s.ref} ${s.why}`).slice(0, 3).join('; ')}`, 'ids');
  const all = bounds(list.flatMap((t) => [t.min, t.max]));
  if (c.op === 'select.align') {
    const edges: Record<string, [0 | 1, (t: { min: P2; max: P2 }) => number]> = {
      left: [0, (t) => t.min[0]], right: [0, (t) => t.max[0]], bottom: [1, (t) => t.min[1]], top: [1, (t) => t.max[1]],
      'centre-x': [0, (t) => (t.min[0] + t.max[0]) / 2], 'centre-y': [1, (t) => (t.min[1] + t.max[1]) / 2],
    };
    const e = edges[String(c.edge === 'center-x' ? 'centre-x' : c.edge === 'center-y' ? 'centre-y' : c.edge)];
    if (!e) throw new OpError('edge is left, right, top, bottom, centre-x or centre-y', 'edge');
    const [k, of] = e, to = c.to ?? 'bounds';
    let target: number;
    if (to === 'bounds') target = of(all);
    else if (to === 'first' || to === 'last') target = of(list[to === 'first' ? 0 : list.length - 1]);
    else if (isObj(to)) {
      const key = k === 0 ? 'x' : 'y';
      if (to[key] === undefined || Object.keys(to).some((x) => x !== key)) throw new OpError(`to is {"${key}": a length} for edge ${c.edge}`, 'to');
      target = len(to[key], 'to');
    } else throw new OpError('to is first, last, bounds or {x} / {y}', 'to');
    const out = list.map((t) => shift(t, k === 0 ? [target - of(t), 0] : [0, target - of(t)], skipped)).filter((o): o is Op => !!o);
    return done(out, { edge: c.edge, at: r3(target), ...(out.length ? {} : { already: true }) });
  }
  if (c.op === 'select.distribute') {
    if (c.axis !== 'x' && c.axis !== 'y') throw new OpError('axis is x or y', 'axis');
    const k: 0 | 1 = c.axis === 'x' ? 0 : 1;
    const mode = c.mode ?? 'centres';
    if (mode !== 'centres' && mode !== 'center' && mode !== 'centers' && mode !== 'gap') throw new OpError('mode is centres or gap', 'mode');
    const gap = c.gap === undefined ? undefined : len(c.gap, 'gap', false);
    if (gap !== undefined && mode !== 'gap') throw new OpError('gap goes with mode gap', 'gap');
    const mid = (t: Thing) => (t.min[k] + t.max[k]) / 2;
    const sorted = [...list].sort((a, b) => mid(a) - mid(b));
    if (sorted.length < (gap === undefined ? 3 : 2)) throw new OpError(`spacing needs ${gap === undefined ? 'three' : 'two'} or more things it can move`, 'ids');
    const want: number[] = [];   // each one's new low edge (gap) or centre (centres)
    if (mode === 'gap') {
      const sizes = sorted.map((t) => t.max[k] - t.min[k]);
      const g = gap ?? (sorted.at(-1)!.max[k] - sorted[0].min[k] - sizes.reduce((s, v) => s + v, 0)) / (sorted.length - 1);
      if (g < -EPS) throw new OpError('these overlap along that axis: there is no room for even gaps', 'ids');
      let at = sorted[0].min[k];
      for (let i = 0; i < sorted.length; i++) { want.push(at); at += sizes[i] + g; }
      const out = sorted.map((t, i) => shift(t, axisBy(k, want[i] - t.min[k]), skipped)).filter((o): o is Op => !!o);
      return done(out, { axis: c.axis, mode: 'gap', gap: r3(g), ...(out.length ? {} : { already: true }) });
    }
    const a = mid(sorted[0]), step = (mid(sorted.at(-1)!) - a) / (sorted.length - 1);
    const out = sorted.map((t, i) => shift(t, axisBy(k, a + step * i - mid(t)), skipped)).filter((o): o is Op => !!o);
    return done(out, { axis: c.axis, mode: 'centres', step: r3(step), ...(out.length ? {} : { already: true }) });
  }
  throw new OpError(`unknown op ${c.op}`, 'op');
}
const axisBy = (k: number, v: number): P2 => (k === 0 ? [v, 0] : [0, v]);

/** Walls and rooms of the selection bring what stands in them; then the whole is mirrored about one line. */
function mirrorSelection(raw: any, c: Record<string, any>, skipped: Skipped[], done: (o: Op[], n?: Record<string, unknown>) => SelectPlan, tag: string): SelectPlan {
  const copy = c.copy === undefined ? false : c.copy;
  if (typeof copy !== 'boolean') throw new OpError('copy is true or false', 'copy');
  if (!Array.isArray(c.ids) || !c.ids.length) throw new OpError('ids is a list of ids (or places like "ground.walls[0].openings[1]")', 'ids');
  const built = c.ids.filter((r: unknown) => ['walls', 'rooms'].includes(resolve(raw, r).list));
  const rest = c.ids.filter((r: unknown) => !built.includes(r));
  let structure: Structure | null = null, ids: unknown[] = rest;
  if (built.length) {
    structure = structureOf(raw, built);
    const named = new Set(rest.map((r: unknown) => resolve(raw, r).path.join('/')));
    let extra = structure.things.filter((r) => !named.has(resolve(raw, r).path.join('/')));
    // a lamp drawn as a model is two entries: a copy of the model brings its light
    if (copy) { const lights = new Set([...lampPairs(raw)].filter(([uid]) => extra.includes(uid)).map(([, p]) => p.lampId)); extra = extra.filter((r) => !lights.has(r)); }
    ids = [...rest, ...extra];
  }
  const inWall = (t: Thing) => { const p = resolve(raw, t.ref).path; return !!structure && p[1] === structure.fi && structure.walls.includes(p[3] as number); };
  const list = (ids.length ? things(raw, ids, skipped) : []).filter((t) => t.kind !== 'opening' || !inWall(t));
  if (!list.length && !structure) throw new OpError(`nothing here can be mirrored: ${skipped.map((s) => `${s.ref} ${s.why}`).slice(0, 3).join('; ')}`, 'ids');
  const all = bounds([...list.flatMap((t) => [t.min, t.max]), ...(structure?.points ?? [])]);
  // the mirror line: a point on it and its direction angle θ
  let p0: P2, theta: number;
  if (c.axis === 'x' || c.axis === 'y') {
    p0 = c.pivot === undefined ? [(all.min[0] + all.max[0]) / 2, (all.min[1] + all.max[1]) / 2] : pt(c.pivot, 'pivot');
    theta = c.axis === 'x' ? 90 : 0;
  } else if (isObj(c.axis) && Array.isArray(c.axis.line) && c.axis.line.length === 2 && Object.keys(c.axis).length === 1) {
    if (c.pivot !== undefined) throw new OpError('pivot goes with axis "x" or "y"; a line is a place already', 'pivot');
    const a = pt(c.axis.line[0], 'axis'), b = pt(c.axis.line[1], 'axis');
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-3) throw new OpError('the mirror line needs two different points', 'axis');
    p0 = a; theta = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  } else throw new OpError('axis is "x", "y" or {line: [[x, y], [x, y]]}', 'axis');
  const out: Op[] = [];
  if (structure) {
    const line: [P2, P2] = [p0, [p0[0] + Math.cos((theta * Math.PI) / 180), p0[1] + Math.sin((theta * Math.PI) / 180)]];
    skipped.push(...planStructure(raw, built, line, copy).skipped);
    out.push({ op: 'structure.mirror', refs: built, line, copy });
  }
  const { point: reflect, dir: reflectDir } = mirrorFrame(p0, theta);
  const norm = (d: number) => { let v = ((d % 360) + 360) % 360; if (v > 180) v -= 360; return r3(v); };
  // an item's width runs along its local x and it is symmetric front to back about local y: rot -> 2θ + 180 - rot
  const rotOf = (rot: number) => norm(2 * theta + 180 - rot);
  const facingOf = (f: number) => r3((((2 * theta - f) % 360) + 360) % 360);   // as device.set and sensor.set keep it: 0..360
  const COMPASS: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
  const kept: Skipped[] = [];
  list.forEach((th, n) => {
    const e = th.entry;
    if (th.kind === 'opening') {
      if (copy) { skipped.push({ ref: th.ref, why: 'a door or window is not copied by a mirror yet; mirror it in place or add one' }); return; }
      const { a, d, length } = th.wall!;
      const c2 = reflect(th.centre), d2 = reflectDir(d);
      const along = (c2[0] - a[0]) * d[0] + (c2[1] - a[1]) * d[1];
      const off = Math.abs((c2[0] - a[0]) * d[1] - (c2[1] - a[1]) * d[0]);
      const dot = d2[0] * d[0] + d2[1] * d[1];
      if (off > 0.005 || Math.abs(Math.abs(dot) - 1) > 1e-4 || along < -EPS || along > length + EPS) { skipped.push({ ref: th.ref, why: 'would leave its wall' }); return; }
      const by = r3(along - (+e.offset + th.width! / 2));
      if (Math.abs(by) >= 5e-4) out.push({ op: 'opening.move', opening: th.id, by });
      const reversed = dot < 0;
      const nrm: P2 = [-d[1], d[0]], n2 = reflectDir(nrm), sideFlips = n2[0] * nrm[0] + n2[1] * nrm[1] < 0;
      if ((e.type ?? 'window') === 'door') {
        const flip = [...(reversed ? ['hinge'] : []), ...(sideFlips ? ['swing'] : [])];
        if (flip.length) out.push({ op: 'opening.set', opening: th.id, flip });
      } else if (reversed && Array.isArray(e.points)) {
        out.push({ op: 'opening.set', opening: th.id, points: e.points.map((q: any) => [r3(th.width! - +q[0]), +q[1]]).reverse() });
      }
      return;
    }
    const at = reflect(th.centre);
    const set: Op = {};
    if (th.kind === 'item' && Array.isArray(e.points) && !Array.isArray(e.at)) set.points = e.points.map((q: any) => [...reflect([+q[0], +q[1]]), ...q.slice(2)]);
    if (num(e.facing)) set.facing = facingOf(e.facing);
    if (th.list === 'lamps' && typeof e.out === 'string' && COMPASS[e.out]) {
      const v = reflectDir(COMPASS[e.out]), hit = Object.entries(COMPASS).find(([, w]) => Math.abs(w[0] - v[0]) + Math.abs(w[1] - v[1]) < 1e-6);
      if (hit) set.out = hit[0];
    }
    const shape = th.kind === 'item' && th.list !== 'lamps' ? mirrorShape(raw, copy ? { ...e, confirmed: undefined } : e) : {};
    const turns = th.kind === 'item' && !set.points && (num(e.rot) || Array.isArray(e.size) || Array.isArray(e.rect) || num(e.r) || shape.turn !== undefined || drawnFromModel(e, raw.defaults?.furniture));
    const rot = num(e.rot) ? e.rot : 0;
    let deg = turns ? norm(rotOf(rot) + (shape.turn ?? 0) - rot) : 0;
    if (deg !== 0 && Array.isArray(e.rect) && !Array.isArray(e.at)) {
      // a rect has no rot: a half turn changes nothing, a quarter turn swaps its sides, anything else cannot be
      if (Math.abs(deg) % 90 > 1e-6) { skipped.push({ ref: th.ref, why: `a rect cannot turn ${deg}°: mirrored in place only` }); deg = 0; }
      else if (Math.abs(deg) % 180 < 1e-6) deg = 0;
    }
    let id = th.id;
    if (copy) {
      if (th.kind === 'sensor') { skipped.push({ ref: th.ref, why: 'a sensor is not copied by a mirror; add one with sensor.add' }); return; }
      const alias = `${tag}${n}`;
      out.push({ op: 'item.copy', id: th.id, at, drop_refs: true, as: alias });   // the copy has no Home Assistant binding (the change lists any dropped)
      id = '@' + alias;
    } else if (set.points === undefined && (Math.abs(at[0] - th.centre[0]) >= 5e-4 || Math.abs(at[1] - th.centre[1]) >= 5e-4)) out.push({ op: 'move', id, at });
    if (deg) out.push({ op: 'turn', id, deg });
    if (shape.set || shape.model) out.push({ op: 'item.mirror-shape', id });
    if (shape.note) kept.push({ ref: th.ref, why: shape.note });
    if (Object.keys(set).length) {
      if (th.kind === 'sensor') out.push({ op: 'sensor.set', sensor: id, ...set });
      else if (th.list === 'lamps') out.push({ op: 'lamp.set', id, ...set });
      else if (th.list === 'devices') out.push({ op: 'device.set', id, ...set });
      else out.push({ op: 'item.set', id, ...set });
    }
  });
  return done(out, { line: { through: [r3(p0[0]), r3(p0[1])], deg: r3(norm(theta)) }, ...(copy ? { copy: true } : {}), ...(kept.length ? { kept } : {}) });
}

/** Plan one select command against the house as it stands (`raw`). Throws OpError (with the field) on bad input.
 *  `tag` starts the aliases a mirror copy uses (`@<tag>0` ...): make it unique within a batch. */
export function planSelect(raw: any, c: Record<string, any>, tag = 'mirror'): SelectPlan {
  const fields = FIELDS[String(c?.op)];
  if (!fields) throw new OpError(`unknown op. Select ops are ${[...SELECT_OPS].join(', ')}`, 'op');
  for (const k of Object.keys(c)) if (!fields.includes(k)) throw new OpError('unknown field', k);
  if (c.as !== undefined) throw new OpError('a select op names several things: it takes no alias', 'as');
  return plan(raw, c, tag);
}

export class SelectError extends Error {
  constructor(readonly index: number, message: string, readonly field?: string) { super(message); }
}

/**
 * Replace each select op of a batch with the ops it plans. `rawAfter(prefix)` is the house after the ops before it
 * (the caller stages them; the prefix is empty for the first; `origin` maps its ops back as below). `origin[i]` is the index in `batch` that expanded op i
 * came from, so the caller can report an error against the op the user wrote. A batch without select ops comes back as
 * it is.
 */
export function expandSelectBatch<C>(batch: readonly C[], rawAfter: (prefix: C[], origin: number[]) => any) {
  if (!Array.isArray(batch) || !batch.some((c: any) => SELECT_OPS.has(c?.op))) return { ops: batch as C[], origin: batch.map((_, i) => i), selected: [] };
  const out: C[] = [], origin: number[] = [], selected: Record<string, unknown>[] = [];
  batch.forEach((c: any, i) => {
    if (!SELECT_OPS.has(c?.op)) { out.push(c); origin.push(i); return; }
    let p: SelectPlan;
    try { p = planSelect(rawAfter([...out], [...origin]), c, `mirror${i}_`); } catch (e) {
      if (e instanceof OpError) throw new SelectError(i, e.message, e.field);
      throw e;
    }
    selected.push({ index: i, op: c.op, ops: p.ops.length, ...(p.skipped ? { skipped: p.skipped } : {}), ...(p.notes ? { notes: p.notes } : {}) });
    for (const o of p.ops) { out.push(o as C); origin.push(i); }
  });
  return { ops: out, origin, selected };
}
