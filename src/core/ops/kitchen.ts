// The kitchen builder's commands (#939): kitchen.add, kitchen.set, kitchen.move, kitchen.remove, kitchen.style and
// kitchen.layout put a kitchen together from standard cabinets (`kitchen_unit` entries with `run: <name>`, see
// core/kitchen-run.ts). Every command lays the whole run out again, so the cabinets stay side by side and the worktop and
// plinth follow. A corner cabinet turns the run onto the next wall (#944); kitchen.corner puts one at an end of a run or
// changes its side. Same rules as edit-ops.ts: validate, change the file through the document, throw OpError.
import type { HouseDocument } from '../document.ts';
import { normalize, uids } from '../normalize.ts';
import type { P2 } from '../spec.ts';
import { OpError, deleteItem, floorIndex } from '../edit-ops.ts';
import { addItem } from './item.ts';
import { floorWallLines, FROM_CORNER, frontOf, kitchenParts, kitchenRuns, laidRun, leadRow, legOf, onWallFace, rightOf, rowOf, RUN_UNITS, RUN_WIDTHS, turnOf, unitSize, type KitchenRun, type LaidRun, type RunLeg, type RunUnit, type WallLine } from '../kitchen-run.ts';
import { penetration, type Poly } from '../../geom/clearance.ts';
import { CORNER_KINDS, CORNER_SIZES, cornerKind, FRONT_STYLES, isCorner, kitchenUnitProblem, UNIT_SIZES, unitZ, type KitchenUnitName } from '../../geom/kitchen-unit.ts';

type Len = (v: unknown, field: string, signed?: boolean) => number;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

/** The look all cabinets of a run share (kitchen.style); a new cabinet takes them from the run. */
export const RUN_STYLE_KEYS = ['material', 'frame', 'handle', 'front_style', 'worktop', 'metal', 'plinth'] as const;
/** A cabinet's own options. */
export const UNIT_OPTION_KEYS = ['drawers', 'sink', 'hob', 'downdraft', 'microwave', 'hinge', 'corner', 'name', ...RUN_STYLE_KEYS] as const;
const LONG = ['left', 'right'];
const UNITS = RUN_UNITS.join('|'), WIDTHS = RUN_WIDTHS.join(', ');

export const KITCHEN_COMMANDS = [
  { op: 'kitchen.add', fields: ['run', 'unit', 'w', 'long', 'index', 'leg', 'floor', 'start', 'rot', 'snap', 'id', ...UNIT_OPTION_KEYS, 'as'], summary: `add a standard cabinet to a kitchen run (#939; a kitchen_unit with run: <name>): unit (${UNITS}), w its width (usually ${WIDTHS} m; the kind's own when left out), index where it goes in its row, 1 = the left end seen from the front (default: the right end); base and tall cabinets make the floor row, wall cabinets the wall row, which skips tall ones. A new run needs floor, start (the back corner at its left end seen from the front, [x, y]; a start inside a wall or up to 0.3 m in front of it goes onto the wall's inner face, snap: false keeps it as given) and rot (the cabinets' turn, 0: fronts to +y, the run going to -x). The cabinets stay side by side, worktop and plinth follow; it takes the run's material, frame, handle, front_style, worktop and metal unless given. Options: drawers, sink, hob, hinge, name. A base_corner turns the run: the cabinets after it go along the next wall (kitchen.corner puts one at an end of a run); leg (1 the leftmost) says over which leg a wall cabinet hangs. Alias names it`, example: '{"op":"kitchen.add","run":"kitchen","unit":"base_drawers","w":0.6,"floor":"ground","start":[4,0],"rot":0}' },
  { op: 'kitchen.set', fields: ['id', 'unit', 'w', 'long', ...UNIT_OPTION_KEYS], summary: 'change one cabinet of a run and lay the run out again: unit swaps its kind (it takes that kind\'s depth and height; a corner or panel its own width), w its width, and its options (drawers, sink, hob, hinge, corner and long as in kitchen.corner, name, material, frame, handle, front_style, worktop, metal, plinth; null removes)', example: '{"op":"kitchen.set","id":"kitchen-2","unit":"base_dishwasher","w":0.6}' },
  { op: 'kitchen.move', fields: ['id', 'to', 'by'], summary: 'move a cabinet along its row: to (its new place, 1 = the left end seen from the front) or by (places to the right, negative to the left); the others close up', example: '{"op":"kitchen.move","id":"kitchen-4","to":1}' },
  { op: 'kitchen.remove', fields: ['id', 'drop_refs'], summary: 'take a cabinet out of its run (it is deleted); the ones to its right close the gap', example: '{"op":"kitchen.remove","id":"kitchen-3"}' },
  { op: 'kitchen.corner', fields: ['run', 'floor', 'id', 'side', 'corner', 'w', 'long', 'wall', 'snap', 'as'], summary: 'turn a kitchen run round a corner of the room (#944): run and side (left|right, seen from the front) put a corner cabinet at that end, in the room\'s corner when a wall is there (the run moves along its wall; snap: false keeps it), and the cabinets added after it go along the next wall; corner is square (two fronts, 0.88 × 0.88 m or w 0.9), diagonal (one front across, 0.9 or 0.88) or blind (1.28 × 0.68: one door, the rest behind the other row; long: left|right is the wall it stands along). A wall corner cabinet comes with it when the run has wall cabinets (wall: false leaves it out). With id, a corner cabinet that is there: side moves it, and the cabinets past it, to the other end of the others. A run turns at most twice (a U)', example: '{"op":"kitchen.corner","run":"kitchen","side":"right","corner":"square"}' },
  { op: 'kitchen.style', fields: ['run', 'floor', ...RUN_STYLE_KEYS], summary: 'the look of every cabinet of a run at once: material (fronts), frame (bodies), handle (bar|knob|none), front_style (flat|framed), worktop (a material, or none), metal (handles), plinth (toe kick height); null removes', example: '{"op":"kitchen.style","run":"kitchen","material":"#e8e4da","handle":"knob","worktop":"oak"}' },
  { op: 'kitchen.layout', fields: ['run', 'floor', 'start', 'snap'], summary: 'put a run\'s cabinets side by side again, in the order they stand, from its left end (after moving one by hand, or after giving loose kitchen_units run: <name> with item.set); start [x, y] moves its left end there, onto a wall\'s inner face when inside or up to 0.3 m in front of one (snap: false keeps it as given)', example: '{"op":"kitchen.layout","run":"kitchen"}' },
];
export const KITCHEN_OPS = KITCHEN_COMMANDS.map((c) => c.op);

export interface KitchenCommand { op: string; [k: string]: unknown }

/** The run named `name` (on `floor` when given). */
function runNamed(doc: HouseDocument, name: unknown, floor?: unknown): KitchenRun | undefined {
  if (typeof name !== 'string' || !name.trim()) return fail('run is the kitchen run\'s name', 'run');
  const all = kitchenRuns(doc.raw()).filter((r) => r.name === name && (floor === undefined || r.floor === String(floor)));
  if (all.length > 1) fail(`there is a run '${name}' on ${all.map((r) => r.floor).join(' and ')}: give floor`, 'floor');
  return all[0];
}
const mustRun = (doc: HouseDocument, name: unknown, floor?: unknown) => runNamed(doc, name, floor) ?? fail(`there is no kitchen run '${String(name)}'${kitchenRuns(doc.raw()).length ? `; runs are ${[...new Set(kitchenRuns(doc.raw()).map((r) => r.name))].join(', ')}` : ''}`, 'run');

/** The run a cabinet (by uid) is in, and the cabinet. */
function runOfUnit(doc: HouseDocument, uid: string): { run: KitchenRun; u: RunUnit } {
  const hit = doc.findItem(uid);
  if (!hit || hit.path[0] !== 'floors' || hit.path[2] !== 'furniture' || hit.item?.type !== 'kitchen_unit') return fail(`'${uid}' is not a kitchen cabinet (kitchen_unit)`, 'id');
  if (typeof hit.item.run !== 'string') return fail(`'${uid}' is in no kitchen run: give it run: <name> with item.set, or kitchen.add a new one`, 'id');
  const run = kitchenRuns(doc.raw()).find((r) => r.fi === hit.path[1] && r.name === hit.item.run)!;
  return { run, u: [...run.floorRow, ...run.wallRow].find((x) => x.i === hit.path[3])! };
}

const isC = (u: { unit: string }) => isCorner(u.unit);
const back = (p: P2, v: P2, k: number): P2 => [p[0] - v[0] * k, p[1] - v[1] * k];

interface Laying {
  /** A command that puts in, takes out or moves a corner: refuse what does not fit between the walls. */
  corner?: boolean;
  /** Put a corner that is new into the room's corner. */
  snap?: boolean;
  /** ... only when it is this near already (a new run whose start was given). */
  near?: number;
  /** Where the first leg starts, given: nothing else decides. */
  start?: P2; rot?: number;
}

/** Puts every cabinet of the rows (furniture indexes on the run's floor, left to right) in its place, and says what is to
 *  say of its corners. `legs`: the leg a wall cabinet hangs on, where it is not its own. */
function apply(doc: HouseDocument, run: Pick<KitchenRun, 'fi' | 'start' | 'rot' | 'pins' | 'name'>, floorRow: number[], wallRow: number[], how: Laying = {}, legs: Map<number, number> = new Map()): Record<string, unknown> {
  const items: any[] = doc.raw().floors[run.fi].furniture;
  const unitAt = (i: number): RunUnit => { const it = items[i], [w, d, h] = unitSize(it); return { i, uid: '', unit: it.unit ?? 'base_door', w, d, h, at: [0, 0], rot: Number(it.rot ?? 0) || 0, leg: 0 }; };
  const floor = floorRow.map(unitAt), wall = wallRow.map(unitAt), lead = leadRow(floor, wall), corners = lead.filter(isC);
  if (corners.length > 2) fail('a kitchen run turns at most twice (a U): start another run for more', 'unit');
  let rot = how.rot ?? run.rot, start = how.start ?? run.start, fresh = false;
  if (!how.start && corners.length) {
    const known = corners.findIndex((c) => run.pins.has(c.i));
    if (known >= 0) {                                  // that corner stays where it is
      const pin = run.pins.get(corners[known]!.i)!, legLength = (k: number) => {
        let n = 0, sum = k ? corners[k - 1]!.d : 0;
        for (const u of lead) { if (n === k) sum += u.w; if (isC(u)) n++; if (n > k) break; }
        return sum;
      };
      rot = turnOf(pin.rot + 90 * known);
      start = pin.at;
      for (let k = known; k >= 0; k--) start = back(start, rightOf(rot - 90 * k), legLength(k));
    } else {
      fresh = true;
      // at the left end the cabinets keep their places and the corner cabinet goes before them
      if (isC(lead[0]!) && lead.length > 1) { const c = lead[0]!, r = rightOf(run.rot); rot = turnOf(run.rot + 90); start = back(back(run.start, r, c.d), rightOf(rot), c.w); }
    }
  }
  const first = rot;
  for (const u of wall) u.leg = legs.get(u.i) ?? (corners.length ? Math.min(corners.length, legOf(u.rot, first)) : 0);
  let laid = laidRun(start, rot, floor, wall);
  const out: Record<string, unknown> = {};
  if (laid.over) fail(`the wall cabinets of leg ${laid.over.leg + 1} are ${cm(laid.over.by)} too long to leave room for the wall corner cabinet: take one away or make them narrower${how.corner ? ', or leave the wall corner cabinet out (wall: false)' : ''}`, 'wall');
  if (corners.length) {
    const walls = wallsOf(doc, run.fi);
    if (fresh && how.snap !== false) {
      const left = isC(lead[0]!) && lead.length > 1, leg = laid.legs[left ? 1 : 0]!, way = rightOf(leg.rot), to: P2 = left ? [-way[0], -way[1]] : way;
      const from = left ? back(leg.at, way, -leg.length) : leg.at, ahead = faceAhead(walls, from, to, frontOf(leg.rot));
      const near = ahead !== null && Math.abs(ahead - leg.length) <= (how.near ?? Infinity);
      if (near && Math.abs(ahead - leg.length) > 0.0005) {
        const move = ahead - leg.length;
        start = [r3(start[0] + to[0] * move), r3(start[1] + to[1] * move)];
        laid = laidRun(start, rot, floor, wall);
        out.moved = r3(Math.abs(move));
      }
      if (near) out.in_corner = true;
    }
    if (how.corner || how.start) {
      const bad = how.snap === false ? null : tooLong(walls, laid.legs);
      if (bad) fail(bad, 'side');
    }
    // what is left between a corner cabinet and the wall it should stand against
    const gaps: { leg: number; to_wall: number }[] = [];
    const look = (k: number, end: P2, way: P2) => {
      const to = faceAhead(walls, back(end, way, 0.1), way, frontOf(laid.legs[k]!.rot));
      if (to !== null && to - 0.1 > 0.005 && to < 1.1) gaps.push({ leg: k + 1, to_wall: r3(to - 0.1) });
    };
    laid.legs.forEach((leg, k) => {
      const v = rightOf(leg.rot);
      if (k < laid.legs.length - 1) look(k, back(leg.at, v, -leg.length), v);
      if (k > 0) look(k, leg.at, [-v[0], -v[1]]);
    });
    if (gaps.length) out.gap = gaps;
  }
  for (const p of laid.placed) {
    const path = ['floors', run.fi, 'furniture', p.i];
    if (JSON.stringify(items[p.i].at) !== JSON.stringify(p.at)) doc.set([...path, 'at'], p.at);
    if (Math.abs(turnOf(Number(items[p.i].rot ?? 0)) - turnOf(p.rot)) > 1e-6) { const rot = turnOf(p.rot); if (rot) doc.set([...path, 'rot'], rot); else doc.remove([...path, 'rot']); }
  }
  if (corners.length) {
    const now = kitchenRuns(doc.raw()).find((x) => x.fi === run.fi && x.name === run.name);
    const close = now && kitchenParts(doc.raw(), now).tight.find((x) => x.why === 'cutout');
    if (close) fail(`the sink or hob in '${close.id}' would be less than ${cm(FROM_CORNER)} from the inner corner of the worktop: put another cabinet between them first`, 'sink');
  }
  return out;
}
const cm = (m: number) => `${Math.round(m * 1000) / 10} cm`;

/** The floor's straight walls, or none when the house cannot be read yet. */
function wallsOf(doc: HouseDocument, fi: number): WallLine[] {
  try { return floorWallLines(normalize(doc.raw()).floors.find((f) => f.id === String(doc.raw().floors[fi].id))); } catch { return []; }
}
/** How far from `p` the nearest wall across the way `v` is, looked for 30 cm out from the back (`n`); null when there is none. */
function faceAhead(walls: readonly WallLine[], p: P2, v: P2, n: P2): number | null {
  const q: P2 = [p[0] + n[0] * 0.3, p[1] + n[1] * 0.3];
  let best: number | null = null;
  for (const [a, b, t] of walls) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 1e-6)) continue;
    const dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], rel: P2 = [a[0] - q[0], a[1] - q[1]];
    if (Math.abs(dir[0] * v[0] + dir[1] * v[1]) > 0.035) continue;
    const at = -(rel[0] * dir[0] + rel[1] * dir[1]), face = rel[0] * v[0] + rel[1] * v[1] - t / 2;
    if (at < -t / 2 || at > len + t / 2 || face < 0.02) continue;
    if (best === null || face < best) best = face;
  }
  return best;
}
/** Why a leg does not fit where it stands: a wall goes through it. */
function tooLong(walls: readonly WallLine[], legs: readonly RunLeg[]): string | null {
  const box = (at: P2, v: P2, n: P2, x0: number, x1: number, y0: number, y1: number): Poly => ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map(([x, y]) => [at[0] + v[0] * x + n[0] * y, at[1] + v[1] * x + n[1] * y]);
  for (const [k, leg] of legs.entries()) {
    const v = rightOf(leg.rot), n = frontOf(leg.rot), body = box(leg.at, v, n, 0.01, leg.length - 0.01, 0.02, 0.35);
    const hit = walls.some(([a, b, t]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!(len > 1e-6)) return false;
      const d: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      return (penetration(body, box(a, d, [-d[1], d[0]], -t / 2, len + t / 2, -t / 2, t / 2)) ?? 0) > 0.005;
    });
    if (!hit) continue;
    const mid = back(leg.at, v, -leg.length / 2), one = faceAhead(walls, mid, v, n), two = faceAhead(walls, mid, [-v[0], -v[1]], n);
    return `leg ${k + 1} is ${cm(leg.length)} along its wall${one === null || two === null ? ' and goes through another wall' : `, and there is room for ${cm(one + two)}`}: take a cabinet away or make one narrower (snap: false puts it there all the same)`;
  }
  return null;
}
/** A corner cabinet's size: [along the left wall, along the right wall]. */
function cornerSize(unit: KitchenUnitName, kind: unknown, w: number | undefined, long: unknown): [number, number] {
  const k = kind === undefined || kind === null ? 'square' : kind as (typeof CORNER_KINDS)[number];
  const sizes = CORNER_SIZES[unit === 'wall_corner' ? 'wall' : 'base'][k];
  if (!sizes) return fail(unit === 'wall_corner' && k === 'blind' ? 'corner blind is for a base cabinet: a wall one is square or diagonal' : `corner is ${CORNER_KINDS.join(', ')}, not ${JSON.stringify(kind)}`, 'corner');
  if (long !== undefined && long !== null && !LONG.includes(long as string)) fail('long is left or right: the wall a blind corner cabinet stands along', 'long');
  const usual = sizes[0]!;
  if (k !== 'blind') { const s = w ?? usual[0], least = unit === 'wall_corner' ? 0.5 : 0.7; if (s < least) fail(`a corner cabinet is at least ${least} m along each wall: the row round the corner starts past it`, 'w'); return [s, s]; }
  const a = w ?? usual[0], b = usual[1];
  if (a < b + 0.2) fail(`a blind corner cabinet is at least ${r3(b + 0.2)} m long: ${b} m of it is hidden`, 'w');
  return long === 'right' ? [b, a] : [a, b];
}

const indexes = (row: RunUnit[]) => row.map((u) => u.i);

/** A start given in a command: [x, y], put on the inner face of the wall it is in or just in front of (#945) unless
 *  snap is false. */
function startOf(doc: HouseDocument, fi: number, c: KitchenCommand, rot: number, len: Len): { start: P2; wall?: string } {
  if (!Array.isArray(c.start) || c.start.length !== 2) fail('start is [x, y] in metres', 'start');
  const start: P2 = [r3(len((c.start as unknown[])[0], 'start', true)), r3(len((c.start as unknown[])[1], 'start', true))];
  if (c.snap === false) return { start };
  let floor: any;
  try { floor = normalize(doc.raw()).floors.find((f) => f.id === String(doc.raw().floors[fi].id)); } catch { return { start }; }
  const walls = (floor?.walls ?? []).flatMap((w: any) => floorWallLines({ walls: [w] }).map((line) => ({ line, src: String(w.src ?? '') })));
  const hit = onWallFace(walls.map((w: { line: WallLine }) => w.line), start, rot);
  return hit ? { start: hit.start, wall: walls[hit.wall]!.src } : { start };
}

function width(v: unknown, len: Len): number {
  const w = len(v, 'w');
  if (!(w >= 0.01 && w <= 1.5)) fail(`w is a cabinet's width, ${WIDTHS} m are the usual ones (0.01 to 1.5)`, 'w');
  return r3(w);
}
function unitName(v: unknown): KitchenUnitName {
  if (!(RUN_UNITS as readonly unknown[]).includes(v)) fail(v === 'worktop' || v === 'plinth' ? `a run makes its own ${v}: add cabinets` : `unit is ${UNITS}, not ${JSON.stringify(v)}`, 'unit');
  return v as KitchenUnitName;
}
/** Where `place` (1-based, clamped) puts a cabinet in a row of `n`. */
const slot = (place: unknown, n: number, field: string): number => {
  if (place === undefined || place === null) return n;
  if (!Number.isInteger(place)) fail(`${field} is a place in the row, 1 = the left end seen from the front`, field);
  return Math.max(0, Math.min(n, (place as number) - 1));
};

/** Writes options (null removes) and checks the cabinet still makes sense. */
function options(doc: HouseDocument, path: (string | number)[], c: KitchenCommand, keys: readonly string[]) {
  for (const k of keys) {
    const v = c[k];
    if (v === undefined) continue;
    if (k === 'name' && v !== null && (typeof v !== 'string' || !v.trim())) fail('name is a non-empty string', 'name');
    if (['material', 'frame', 'worktop', 'metal'].includes(k) && v !== null && (typeof v !== 'string' || !/^(#[0-9a-fA-F]{6}|[A-Za-z][\w-]*)$/.test(v))) fail(`${k} is a material id or "#rrggbb"`, k);
    if (v === null) { if ((doc.get(path) as any)[k] !== undefined) doc.remove([...path, k]); }
    else if (JSON.stringify((doc.get(path) as any)[k]) !== JSON.stringify(v)) doc.set([...path, k], v);
  }
  const why = kitchenUnitProblem(doc.get(path) as Record<string, unknown>);
  if (why) fail(why, why.split(' ')[0]);
}

export function kitchenCommand(doc: HouseDocument, c: KitchenCommand, len: Len): { change: Record<string, unknown>; id?: string } {
  switch (c.op) {
    case 'kitchen.add': {
      const unit = unitName(c.unit);
      const run = runNamed(doc, c.run, c.floor);
      let fi: number, start: P2, rot: number, floorRow: number[], wallRow: number[], wall: string | undefined;
      const row0 = rowOf(unit) === 'floor' ? run?.floorRow : run?.wallRow, corner = isCorner(unit);
      if (unit === 'wall_corner' && run?.floorRow.length && run.wallRow.filter(isC).length >= run.floorRow.filter(isC).length)
        fail(run.floorRow.some(isC) ? 'a wall corner cabinet hangs there already' : 'a wall corner cabinet hangs over a base one: turn the run first (kitchen.corner)', 'unit');
      if (run) {
        if (c.start !== undefined || c.rot !== undefined) fail(`run '${run.name}' is already there: its start and turn are its cabinets' (kitchen.layout; item.set moves them)`, c.start !== undefined ? 'start' : 'rot');
        ({ fi, start, rot } = run);
        floorRow = indexes(run.floorRow); wallRow = indexes(run.wallRow);
      } else {
        if (c.floor === undefined || c.start === undefined) fail(`there is no run '${String(c.run)}' yet: a new one needs floor and start (the back corner at its left end seen from the front) and rot`, c.floor === undefined ? 'floor' : 'start');
        fi = floorIndex(doc.raw(), c.floor);
        rot = c.rot === undefined || c.rot === null ? 0 : Number(c.rot);
        if (!Number.isFinite(rot)) fail('rot is degrees', 'rot');
        ({ start, wall } = startOf(doc, fi, c, rot, len));
        floorRow = []; wallRow = [];
      }
      const size = [...UNIT_SIZES[unit]];
      if (c.w !== undefined && c.w !== null) size[0] = width(c.w, len);
      if (corner) [size[0], size[1]] = cornerSize(unit, c.corner, c.w === undefined || c.w === null ? undefined : size[0], c.long ?? (row0!?.length && slot(c.index, row0!.length, 'index') === 0 ? 'right' : 'left'));
      else if (c.corner !== undefined) fail('corner is for a base_corner or wall_corner', 'corner');
      const items: any[] = doc.raw().floors[fi!].furniture ?? [];
      const first = run ? items[run.floorRow[0]?.i ?? run.wallRow[0]!.i] : undefined;
      const extra: Record<string, unknown> = { unit, run: c.run };
      if (first) for (const k of RUN_STYLE_KEYS) if (first[k] !== undefined && !(k === 'worktop' && first[k] === 'none')) extra[k] = first[k];
      let id = c.id === undefined ? undefined : String(c.id);
      if (id === undefined) {
        const taken = new Set(uids(doc.raw()).values());
        for (let k = 1; ; k++) if (!taken.has(`${c.run}-${k}`)) { id = `${c.run}-${k}`; break; }
      }
      const r = addItem(doc, fi!, { type: 'kitchen_unit', at: start!, rot: rot! || undefined, z: unitZ(unit) || undefined, size: size.map(r3), id, extra });
      const hit = doc.findItem(r.id)!, i = hit.path[3] as number;
      options(doc, hit.path as (string | number)[], c, UNIT_OPTION_KEYS);
      const row = rowOf(unit) === 'floor' ? floorRow! : wallRow!;
      let k = slot(c.index, row.length, 'index');
      const legs = new Map<number, number>();
      if (run && rowOf(unit) === 'wall') {            // over which leg it hangs: the one asked for, or its neighbour's
        const turns = leadRow(run.floorRow, run.wallRow).filter(isC).length, list = run.wallRow;
        let leg: number;
        if (corner) {                                 // over the first base corner cabinet that has none
          const taken = list.filter(isC).map((u) => u.leg);
          leg = 0; while (taken.includes(leg)) leg++;
          k = list.filter((u) => u.leg <= leg).length;
          for (const u of list) if (u.leg > leg) legs.set(u.i, u.leg);
        } else if (c.leg !== undefined && c.leg !== null) {
          if (!Number.isInteger(c.leg) || (c.leg as number) < 1 || (c.leg as number) > turns + 1) fail(`leg is a leg of the run, 1 to ${turns + 1} from the left`, 'leg');
          leg = (c.leg as number) - 1;
          if (c.index === undefined || c.index === null) k = list.filter((u) => u.leg < leg || (u.leg === leg && !isC(u))).length;
        } else { const l = list[k - 1], n = list[k]; leg = l ? l.leg + (isC(l) ? 1 : 0) : n ? n.leg : 0; }
        legs.set(i, leg);
      }
      row.splice(k, 0, i);
      const said = apply(doc, run ?? { fi: fi!, start: start!, rot: rot!, pins: new Map(), name: String(c.run) }, floorRow!, wallRow!, { corner, snap: c.snap !== false, ...(run ? {} : { near: 0.3 }) }, legs);
      return { change: { id: r.id, run: c.run, unit, w: size[0], row: rowOf(unit), index: k + 1, ...said, ...(run ? {} : { start: start!, ...(wall ? { on_wall: wall } : {}) }) }, id: r.id };
    }
    case 'kitchen.set': {
      const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
      const path = ['floors', run.fi, 'furniture', u.i], it = doc.get(path) as any;
      const unit = c.unit === undefined ? u.unit : unitName(c.unit);
      const size = unit === u.unit ? [u.w, u.d, u.h] : [...UNIT_SIZES[unit]];
      if (unit !== u.unit && !/corner|panel/.test(unit) && !/corner|panel/.test(u.unit)) size[0] = u.w;
      if (c.w !== undefined && c.w !== null) size[0] = width(c.w, len);
      if (isCorner(unit)) {
        const was = isC(u) ? cornerKind(it) : undefined, kind = c.corner === undefined ? was : c.corner;
        if (kind !== was || c.w !== undefined || c.long !== undefined || !isC(u)) {
          const row = rowOf(unit) === 'floor' ? run.floorRow : run.wallRow, last = row[row.length - 1] === u;
          [size[0], size[1]] = cornerSize(unit, kind, c.w === undefined || c.w === null ? undefined : size[0], c.long ?? (was === 'blind' ? (u.w >= u.d ? 'left' : 'right') : row[0] === u && !last ? 'right' : 'left'));
        }
        if (unit === 'wall_corner' && !isC(u)) fail('a wall corner cabinet hangs over a base one: add it with kitchen.add or kitchen.corner', 'unit');
      } else {
        if (c.corner !== undefined && c.corner !== null) fail('corner is for a base_corner or wall_corner', 'corner');
        if (it.corner !== undefined) doc.remove([...path, 'corner']);
      }
      if (unit !== u.unit) {
        doc.set([...path, 'unit'], unit);
        const z = unitZ(unit);
        if (z) doc.set([...path, 'z'], z); else if (it.z !== undefined) doc.remove([...path, 'z']);
      }
      if (JSON.stringify(it.size) !== JSON.stringify(size.map(r3))) doc.set([...path, 'size'], size.map(r3));
      options(doc, path, c, UNIT_OPTION_KEYS);
      const floorRow = indexes(run.floorRow), wallRow = indexes(run.wallRow);
      if (rowOf(unit) !== rowOf(u.unit)) {   // into the other row, where it stands along the run
        const [from, to] = rowOf(unit) === 'floor' ? [wallRow, floorRow] : [floorRow, wallRow];
        from.splice(from.indexOf(u.i), 1);
        const toUnits = rowOf(unit) === 'floor' ? run.floorRow : run.wallRow;
        const a = (run.rot * Math.PI) / 180, x = (p: P2) => p[0] * Math.cos(a) + p[1] * Math.sin(a);
        const k = toUnits.findIndex((o) => x(o.at) < x(u.at));
        to.splice(k < 0 ? to.length : k, 0, u.i);
      }
      const turns = isC({ unit }) !== isC(u);
      let also: string[] = [], said: Record<string, unknown>;
      if (turns && isC(u)) ({ also, said } = straighten(doc, run, u, floorRow, wallRow, false));
      else said = apply(doc, run, floorRow, wallRow, { corner: isCorner(unit) });
      return { change: { id: uid, run: run.name, unit, w: r3(size[0]!), ...said, ...(also.length ? { removed: also } : {}), ...(unit !== u.unit ? { was: u.unit } : {}) }, id: uid };
    }
    case 'kitchen.move': {
      const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
      const row = indexes(rowOf(u.unit) === 'floor' ? run.floorRow : run.wallRow), now = row.indexOf(u.i);
      if ((c.to === undefined) === (c.by === undefined)) fail('give to (a place in the row, 1 = the left end) or by (places to the right)', 'to');
      if (c.by !== undefined && !Number.isInteger(c.by)) fail('by is a whole number of places, negative to the left', 'by');
      row.splice(now, 1);
      const k = c.to !== undefined ? slot(c.to, row.length, 'to') : Math.max(0, Math.min(row.length, now + (c.by as number)));
      row.splice(k, 0, u.i);
      const legs = new Map<number, number>();
      if (rowOf(u.unit) === 'wall' && k !== now) {
        if (isC(u) && run.floorRow.length) fail('a wall corner cabinet hangs over the base one: move that one', 'id');
        const past = run.wallRow[k]!;                   // the last one it goes past
        legs.set(u.i, past.leg + (isC(past) && k > now ? 1 : 0));
      }
      const rows = rowOf(u.unit) === 'floor' ? [row, indexes(run.wallRow)] : [indexes(run.floorRow), row];
      const said = apply(doc, run, rows[0]!, rows[1]!, { corner: isC(u) }, legs);
      return { change: { id: uid, run: run.name, from: now + 1, to: k + 1, ...said }, id: uid };
    }
    case 'kitchen.remove': {
      const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
      const left = run.floorRow.length + run.wallRow.length - 1;
      if (isC(u) && left) {
        const { also, said } = straighten(doc, run, u, indexes(run.floorRow), indexes(run.wallRow), true, c.drop_refs === true);
        return { change: { deleted: uid, run: run.name, unit: u.unit, left: left - also.length, ...said, ...(also.length ? { removed: also } : {}) } };
      }
      const r = deleteItem(doc, uid, c.drop_refs === true);
      const shift = (row: RunUnit[]) => row.filter((x) => x.i !== u.i).map((x) => (x.i > u.i ? x.i - 1 : x.i));
      const pins = new Map([...run.pins].map(([i, p]) => [i > u.i ? i - 1 : i, p] as const));
      const said = left ? apply(doc, { ...run, pins }, shift(run.floorRow), shift(run.wallRow)) : {};
      return { change: { ...r, run: run.name, unit: u.unit, left, ...said } };
    }
    case 'kitchen.corner': return corner(doc, c, len);
    case 'kitchen.style': {
      const run = mustRun(doc, c.run, c.floor);
      if (!RUN_STYLE_KEYS.some((k) => c[k] !== undefined)) fail(`give at least one of ${RUN_STYLE_KEYS.join(', ')}`, 'material');
      if (c.front_style !== undefined && c.front_style !== null && !(FRONT_STYLES as readonly unknown[]).includes(c.front_style)) fail(`front_style is ${FRONT_STYLES.join(' or ')}`, 'front_style');
      const all = [...run.floorRow, ...run.wallRow];
      for (const u of all) options(doc, ['floors', run.fi, 'furniture', u.i], c, RUN_STYLE_KEYS);
      return { change: { run: run.name, cabinets: all.length, ...Object.fromEntries(RUN_STYLE_KEYS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])) } };
    }
    case 'kitchen.layout': {
      const run = mustRun(doc, c.run, c.floor);
      const { start, wall } = c.start === undefined || c.start === null ? { start: run.start, wall: undefined } : startOf(doc, run.fi, c, run.rot, len);
      const said = apply(doc, run, indexes(run.floorRow), indexes(run.wallRow), { start, rot: run.rot, snap: false });
      return { change: { run: run.name, cabinets: run.floorRow.length + run.wallRow.length, start, rot: run.rot, ...said, ...(wall ? { on_wall: wall } : {}) } };
    }
  }
  return fail(`unknown kitchen command ${c.op}`, 'op');
}

/** A corner cabinet that goes (`del`) or has become another kind: the legs it joined become one, along the wall of the one
 *  with cabinets, ending where the corner was. The wall corner cabinet over it goes too. */
function straighten(doc: HouseDocument, run: KitchenRun, u: RunUnit, floorRow: number[], wallRow: number[], del: boolean, dropRefs = false): { also: string[]; said: Record<string, unknown> } {
  const lead = leadRow(run.floorRow, run.wallRow), over = lead.includes(u) && rowOf(u.unit) === 'floor' ? run.wallRow.find((x) => isC(x) && x.leg === u.leg) : undefined;
  const before = lead.filter((x) => x.leg === u.leg && x !== u), after = lead.filter((x) => x.leg === u.leg + 1 && !isC(x));
  const other = lead.some((x) => isC(x) && x !== u), pin = run.pins.get(u.i);
  let start = run.start, rot = run.rot;
  if (pin && !other) {
    if (!before.length && after.length) { rot = turnOf(run.rot - 90); start = pin.at; }
    else if (after.length) {                           // the cabinets from round the corner stand last, and the row ends in the room's corner
      const items = doc.raw().floors[run.fi].furniture;
      start = back(pin.at, rightOf(run.rot), [...before, ...after, ...(del ? [] : [u])].reduce((a, x) => a + unitSize(items[x.i])[0], 0));
    }
  }
  const gone = [...(del ? [u] : []), ...(over ? [over] : [])].sort((a, b) => b.i - a.i), also = over ? [over.uid] : [];
  for (const x of gone) deleteItem(doc, x.uid, dropRefs);
  const now = (i: number) => i - gone.filter((x) => x.i < i).length, left = (row: number[]) => row.filter((i) => !gone.some((x) => x.i === i)).map(now);
  const pins = new Map([...run.pins].filter(([i]) => i !== u.i).map(([i, p]) => [now(i), p] as const));
  const straight = pins.size === 0 && lead.includes(u);
  const said = apply(doc, { ...run, start, rot, pins }, left(floorRow), left(wallRow), { corner: true });
  if (straight && after.length) {
    const r = kitchenRuns(doc.raw()).find((x) => x.fi === run.fi && x.name === run.name)!, legs = laidRun(r.start, r.rot, r.floorRow, r.wallRow).legs, bad = tooLong(wallsOf(doc, run.fi), legs);
    if (bad) fail(`without its corner ${bad.replace(/^leg 1/, 'the run')}`.replace(/ \(snap: false.*$/, ''), 'id');
  }
  return { also, said };
}

function corner(doc: HouseDocument, c: KitchenCommand, len: Len): { change: Record<string, unknown>; id?: string } {
  if (c.side !== undefined && c.side !== 'left' && c.side !== 'right') fail('side is left or right, seen from the front', 'side');
  if (c.id === undefined) {
    const run = mustRun(doc, c.run, c.floor), row = leadRow(run.floorRow, run.wallRow);
    if (c.side === undefined) fail('side is the end the corner cabinet goes to: left or right, seen from the front', 'side');
    if (!run.floorRow.length) fail(`run '${run.name}' has only wall cabinets: add base cabinets first`, 'run');
    const end = c.side === 'left' ? row[0]! : row[row.length - 1]!;
    if (isC(end) && row.length > 1) fail(`run '${run.name}' turns at its ${c.side} end already: add cabinets after the corner, or move it with id and side`, 'side');
    const r = kitchenCommand(doc, { op: 'kitchen.add', run: run.name, floor: run.floor, unit: 'base_corner', index: c.side === 'left' ? 1 : row.length + 1, w: c.w, long: c.long, corner: c.corner, snap: c.snap }, len);
    let wall: string | undefined;
    if (c.wall === true || (c.wall !== false && run.wallRow.length && !run.wallRow.some(isC))) {
      const hung = kitchenRuns(doc.raw()).find((x) => x.fi === run.fi && x.name === run.name)!.wallRow.filter(isC).map((x) => x.leg);
      const leg = c.side === 'left' ? 0 : row.filter(isC).length;
      if (!hung.includes(leg)) wall = String(hangCorner(doc, run, leg, c.corner === 'diagonal' ? 'diagonal' : undefined));
    }
    return { change: { ...r.change, side: c.side, ...(wall ? { wall } : {}) }, id: r.id };
  }
  const uid = String(c.id), { run, u } = runOfUnit(doc, uid);
  if (!isC(u) || rowOf(u.unit) !== 'floor') fail(`'${uid}' is not a base corner cabinet`, 'id');
  if (c.corner !== undefined || c.w !== undefined || c.long !== undefined) kitchenCommand(doc, { op: 'kitchen.set', id: uid, corner: c.corner, w: c.w, long: c.long }, len);
  if (c.side === undefined) return { change: { id: uid, run: run.name }, id: uid };
  if (run.floorRow.filter(isC).length > 1) fail('the run turns at both ends already', 'side');
  const parts = (row: RunUnit[]) => ({ left: row.filter((x) => x.leg === 0 && !isC(x)), mid: row.filter(isC), right: row.filter((x) => x.leg === 1 && !isC(x)) });
  const floor = parts(run.floorRow), wall = parts(run.wallRow), stay = c.side === 'left' ? floor.left : floor.right;
  if (!stay.length) return { change: { id: uid, run: run.name, side: c.side, unchanged: true }, id: uid };
  // the cabinets on this wall stay on it; the corner and what is round it go to their other end, the nearest still nearest
  const turned = (p: ReturnType<typeof parts>) => indexes(c.side === 'left' ? [...[...p.right].reverse(), ...p.mid, ...p.left] : [...p.right, ...p.mid, ...[...p.left].reverse()]);
  const swap = (x: RunUnit) => {
    const path = ['floors', run.fi, 'furniture', x.i, 'size'], [w, d, h] = unitSize(doc.get(path.slice(0, -1)) as any);
    if (Math.abs(w - d) > 1e-6) doc.set(path, [d, w, h].map(r3));
  };
  [...floor.mid, ...wall.mid].forEach(swap);
  const [cw, cd] = unitSize(doc.get(['floors', run.fi, 'furniture', u.i]) as any), own = rightOf(stay[0]!.rot), length = stay.reduce((a, x) => a + x.w, 0);
  const pin = run.pins.get(u.i)!, before = (x: RunUnit[]) => x.reduce((a, y) => a + y.w, 0);
  // where the cabinets that stay begin, then the corner cabinet at their other end
  const begin: P2 = c.side === 'left' ? run.start : back(pin.at, own, -u.d), wallRot = c.side === 'left' ? run.rot : turnOf(run.rot - 90);
  const at: P2 = c.side === 'left' ? back(begin, own, cd) : back(begin, own, -(length + cw));
  const rot = c.side === 'left' ? turnOf(wallRot + 90) : wallRot;
  let start: P2 = c.side === 'left' ? back(at, rightOf(rot), cw + before(floor.right)) : begin;
  const said: Record<string, unknown> = {};
  if (c.snap !== false) {
    const way: P2 = c.side === 'left' ? [-own[0], -own[1]] : own, inside = back(at, way, length + 0.2), ahead = faceAhead(wallsOf(doc, run.fi), inside, way, frontOf(wallRot));
    if (ahead !== null) {
      const move = ahead - length - 0.2;
      start = [start[0] + way[0] * move, start[1] + way[1] * move];
      said.in_corner = true;
      if (Math.abs(move) > 0.0005) said.moved = r3(Math.abs(move));
    }
  }
  const legs = new Map<number, number>([...wall.left, ...wall.mid, ...wall.right].map((x) => [x.i, isC(x) ? 0 : x.leg === 0 ? 1 : 0] as const));
  Object.assign(said, apply(doc, run, turned(floor), turned(wall), { start: [r3(start[0]), r3(start[1])], rot, corner: true, snap: c.snap !== false }, legs));
  return { change: { id: uid, run: run.name, side: c.side, ...said }, id: uid };
}

/** A wall corner cabinet over the base one that ends leg `leg`. */
function hangCorner(doc: HouseDocument, was: KitchenRun, leg: number, kind: string | undefined): string {
  const run = kitchenRuns(doc.raw()).find((x) => x.fi === was.fi && x.name === was.name)!, items: any[] = doc.raw().floors[run.fi].furniture;
  const [w, d] = cornerSize('wall_corner', kind, undefined, undefined), first = items[(run.wallRow[0] ?? run.floorRow[0]!).i];
  const taken = new Set(uids(doc.raw()).values());
  let k = 1; while (taken.has(`${run.name}-${k}`)) k++;
  // as high as the wall cabinets beside it
  const beside = run.wallRow.find((x) => x.unit !== 'wall_hood'), h = beside?.h ?? UNIT_SIZES.wall_corner[2], z = beside ? Number(items[beside.i].z ?? 0) : unitZ('wall_corner');
  const extra: Record<string, unknown> = { unit: 'wall_corner', run: run.name, ...(kind ? { corner: kind } : {}) };
  for (const key of RUN_STYLE_KEYS) if (first[key] !== undefined && key !== 'worktop' && key !== 'plinth') extra[key] = first[key];
  const r = addItem(doc, run.fi, { type: 'kitchen_unit', at: run.start, z: r3(z) || undefined, size: [w, d, h].map(r3), id: `${run.name}-${k}`, extra });
  const i = doc.findItem(r.id)!.path[3] as number, row = indexes(run.wallRow), at = run.wallRow.filter((x) => x.leg <= leg).length;
  row.splice(at, 0, i);
  apply(doc, run, indexes(run.floorRow), row, { corner: true }, new Map([[i, leg], ...run.wallRow.map((x) => [x.i, x.leg] as const)]));
  return r.id;
}
