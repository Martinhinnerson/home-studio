// Shared opening constraints (W03). Pure: no DOM, no house changes.
// One opening is `{a, b, kind, sill?, head?}` in the wall's own axis coordinate (see wallFrame): x on an
// east-west wall, y on a north-south one, local u (0 .. length from `from`) on an angled wall. The tool
// side speaks in offsets: metres from the wall's `from` end (0 .. length). A frame converts between them,
// so reversed walls (to < from) and angled walls need no special cases in a tool.
import { lenText } from '../core/display-units.ts';
import type { Floor, Opening, P2, Wall, WallArc } from '../core/spec.ts';
import { arcLocal, arcPoint } from './arc.ts';
import { analyzeWalls, cross2, dist, nearestOnSeg, refOf, wallSegment, type WallGraph, type WallRef, type WallSeg } from './wall-graph.ts';

const EPS = 1e-6;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

// ---- the wall's frame ------------------------------------------------------------------------

export interface WallFrame {
  seg: WallSeg;
  /** the coordinate the opening's a/b are in */
  axis: 'x' | 'y' | 'u';
  /** the axis coordinate of the wall's `from` end */
  origin: number;
  /** +1 when the axis coordinate grows from `from` to `to`, -1 on a reversed wall */
  sign: 1 | -1;
  /** centre-line length, metres (a curved wall: along its arc) */
  length: number;
  /** a curved wall's arc (#476): offsets run along it, and points are on it */
  arc?: WallArc;
}

export function wallFrame(wall: Wall, index = 0): WallFrame {
  const seg = wallSegment(wall, index);
  if (wall.arc) return { seg, axis: 'u', origin: 0, sign: 1, length: wall.arc.length, arc: wall.arc };
  if (seg.angled) return { seg, axis: 'u', origin: 0, sign: 1, length: seg.length };
  const k = wall.horiz ? 0 : 1;
  return { seg, axis: wall.horiz ? 'x' : 'y', origin: seg.a[k], sign: seg.b[k] >= seg.a[k] ? 1 : -1, length: seg.length };
}

/** Axis coordinate -> metres from the `from` end. */
export const toOffset = (f: WallFrame, axis: number): number => f.sign * (axis - f.origin);
/** Metres from the `from` end -> axis coordinate. */
export const toAxis = (f: WallFrame, offset: number): number => f.origin + f.sign * offset;

/** A stretch of the wall: metres from its `from` end, `from` < `to`. */
export interface Span { from: number; to: number; width: number }
const span = (from: number, to: number): Span => ({ from, to, width: to - from });

/** An opening's stretch, in offsets, whichever way the wall runs. */
export function openingSpan(f: WallFrame, op: { a: number; b: number }): Span {
  const p = toOffset(f, op.a), q = toOffset(f, op.b);
  return span(Math.min(p, q), Math.max(p, q));
}

/** The a/b (axis, a < b) of a stretch given in offsets. Rounded to 0.1 mm like the normalizer. */
export function axisRange(f: WallFrame, s: { from: number; to: number }): [number, number] {
  const p = toAxis(f, s.from), q = toAxis(f, s.to);
  return [r4(Math.min(p, q)), r4(Math.max(p, q))];
}

export interface OpeningOffsets {
  /** metres from the `from` end to the near edge */
  fromStart: number;
  /** metres from the `to` end to the near edge */
  fromEnd: number;
  /** centre, from the `from` end */
  centre: number;
  width: number;
}
/** Where an opening sits, measured from either end. */
export function offsetsOf(f: WallFrame, op: { a: number; b: number }): OpeningOffsets {
  const s = openingSpan(f, op);
  return { fromStart: s.from, fromEnd: f.length - s.to, centre: (s.from + s.to) / 2, width: s.width };
}

// ---- from a point --------------------------------------------------------------------------

export interface PointOnWall {
  /** metres from the `from` end along the centre line; may be < 0 or > length */
  offset: number;
  /** the same in the opening's axis coordinate */
  axis: number;
  /** perpendicular distance from the centre line (to the nearest point of the segment when outside it) */
  distance: number;
  /** which side of the centre line (looking from `from` to `to`) */
  side: 'left' | 'right' | 'on';
  /** 0 <= offset <= length */
  inside: boolean;
}

export function positionAlong(f: WallFrame, p: P2): PointOnWall {
  if (f.arc) {                                       // along the arc; the distance to it (past an end: to that end)
    const l = arcLocal(f.arc, p), inside = l.u >= -EPS && l.u <= f.length + EPS;
    const end = arcPoint(f.arc, Math.max(0, Math.min(f.length, l.u)));
    return { offset: l.u, axis: l.u, distance: inside ? Math.abs(l.v) : dist(end, p),
             side: Math.abs(l.v) <= EPS ? 'on' : l.v > 0 ? 'left' : 'right', inside };
  }
  const s = f.seg;
  const dx = p[0] - s.a[0], dy = p[1] - s.a[1];
  const offset = dx * s.dir[0] + dy * s.dir[1];
  const perp = cross2(s.dir, [dx, dy]);
  return {
    offset, axis: toAxis(f, offset), distance: nearestOnSeg(s, p).d,
    side: Math.abs(perp) <= EPS ? 'on' : perp > 0 ? 'left' : 'right',
    inside: offset >= -EPS && offset <= s.length + EPS,
  };
}

export interface HostCandidate extends WallRef { offset: number; distance: number; side: PointOnWall['side'] }
/** Walls a point could hit: within half the wall's thickness plus `slack` (default 0.1 m) of it and along it. Nearest first. */
export function hostsAt(walls: readonly Wall[], p: P2, slack = 0.1): HostCandidate[] {
  const out: HostCandidate[] = [];
  walls.forEach((w, i) => {
    const f = wallFrame(w, i);
    if (f.length <= EPS) return;
    const pos = positionAlong(f, p);
    if (pos.inside && pos.distance <= f.seg.thickness / 2 + slack) out.push({ ...refOf(f.seg), offset: pos.offset, distance: pos.distance, side: pos.side });
  });
  return out.sort((a, b) => a.distance - b.distance || a.index - b.index);
}

/** The point on the centre line at an offset. */
export function pointAt(f: WallFrame, offset: number): P2 {
  if (f.arc) return arcPoint(f.arc, offset);
  return [f.seg.a[0] + f.seg.dir[0] * offset, f.seg.a[1] + f.seg.dir[1] * offset];
}

// ---- what is solid beside an opening -----------------------------------------------------------

/** A stretch of the host that another wall occupies: a corner, the foot of a T, a crossing wall. */
export interface Solid extends Span { by: WallRef; kind: 'end-from' | 'end-to' | 'stem' | 'crossing' }

/** Stretches of wall `index` taken by other walls, from the wall graph. A joining wall of thickness t at angle θ takes t/2/sinθ
 *  either side of the joint's centre line; a wall that continues straight on takes nothing. */
export function solidSpans(walls: readonly Wall[], index: number, graph: WallGraph = analyzeWalls(walls)): Solid[] {
  const f = wallFrame(walls[index], index);
  const out: Solid[] = [];
  const take = (other: number): number => {
    const o = graph.segments[other];
    const sin = Math.abs(cross2(f.seg.dir, o.dir));
    return sin < 0.1 ? 0 : o.thickness / 2 / sin;
  };
  const [e0, e1] = graph.ends[index];
  for (const [e, kind, at] of [[e0, 'end-from', 0], [e1, 'end-to', f.length]] as const) {
    for (const j of [...e.joins, ...e.hosts]) {
      const t = take(j.index);
      if (t > 0) out.push({ ...span(at - t, at + t), by: j, kind });
    }
  }
  for (const t of graph.tJunctions) if (t.host.index === index) {
    const k = take(t.stem.index);
    out.push({ ...span(t.hostOffset - k, t.hostOffset + k), by: t.stem, kind: 'stem' });
  }
  for (const c of graph.crossings) {
    const other = c.walls[0].index === index ? c.walls[1] : c.walls[1].index === index ? c.walls[0] : null;
    if (!other) continue;
    const at = dist(c.at, f.seg.a), k = take(other.index);
    out.push({ ...span(at - k, at + k), by: other, kind: 'crossing' });
  }
  return out.filter((s) => s.width > EPS).sort((a, b) => a.from - b.from);
}

// ---- defaults, resolved ----------------------------------------------------------------------

export type FloorHeights = Pick<Floor, 'height' | 'sill' | 'head' | 'door_height'>;

export interface ResolvedOpening {
  kind: Opening['kind'];
  a: number; b: number; width: number;
  /** the hole's bottom and top, relative to the floor level, as the builder cuts it */
  sill: number; head: number; height: number;
  /** a door's leaf height (the floor's door_height, moved with its head), else null */
  leaf: number | null;
}

/** A door's leaf height: the floor's door_height, moved as much as the door's own `head` is from the floor's. */
export const leafHeight = (head: number | undefined, floor: Pick<FloorHeights, 'head' | 'door_height'>): number => r6(floor.door_height - (floor.head - (head ?? floor.head)));

/** What the builder cuts for an opening: a window uses its own sill/head or the floor's; a door's hole runs from the floor to its own `head`, else the floor's
 *  (its sill is not read), and its leaf is the floor's door_height moved as much as its head is from the floor's; an open passage runs to the ceiling. */
export function resolveOpening(op: Pick<Opening, 'a' | 'b' | 'kind' | 'sill' | 'head'>, floor: FloorHeights): ResolvedOpening {
  const width = r6(Math.abs(op.b - op.a));
  const base = { kind: op.kind, a: Math.min(op.a, op.b), b: Math.max(op.a, op.b), width };
  if (op.kind === 'door') {
    const head = op.head ?? floor.head;
    return { ...base, sill: 0, head, height: head, leaf: leafHeight(head, floor) };
  }
  if (op.kind === 'open') {   // up to the ceiling, or its own head, as the 3D build has it (#541, #558)
    const head = typeof op.head === 'number' && op.head > 0 && op.head < floor.height ? op.head : floor.height;
    return { ...base, sill: 0, head, height: head, leaf: null };
  }
  const sill = op.sill ?? floor.sill, head = op.head ?? floor.head;
  return { ...base, sill, head, height: r6(head - sill), leaf: null };
}

// ---- remaining spans -----------------------------------------------------------------------

export interface SpanOptions {
  /** stretches that are not free (from solidSpans) */
  solids?: readonly Span[];
  /** index into wall.ops to leave out (the opening being moved) */
  ignore?: number;
}

/** The free stretches of a wall between its ends, other walls and its openings: in offsets, from the `from` end, widest first is not
 *  implied: they are in wall order. */
export function freeSpans(f: WallFrame, ops: readonly { a: number; b: number }[], opts: SpanOptions = {}): Span[] {
  const taken: Span[] = [...(opts.solids ?? [])];
  ops.forEach((o, i) => { if (i !== opts.ignore) taken.push(openingSpan(f, o)); });
  taken.sort((a, b) => a.from - b.from);
  const out: Span[] = [];
  let at = 0;
  for (const t of taken) {
    if (t.from > at + EPS) out.push(span(at, t.from));
    at = Math.max(at, t.to);
  }
  if (f.length > at + EPS) out.push(span(at, f.length));
  return out;
}

export interface SidesOfOpening {
  /** free space between the opening and what is next toward the `from` end (a neighbour, a solid or the wall end) */
  before: Span;
  /** the same toward the `to` end */
  after: Span;
}
/** The remaining spans either side of an opening (index into wall.ops, or a candidate span). */
export function spansBeside(f: WallFrame, ops: readonly { a: number; b: number }[], which: number | { a: number; b: number }, opts: Omit<SpanOptions, 'ignore'> = {}): SidesOfOpening {
  const s = typeof which === 'number' ? openingSpan(f, ops[which]) : openingSpan(f, which);
  let lo = 0, hi = f.length;
  const consider = (o: Span) => {
    if (o.to <= s.from + EPS) lo = Math.max(lo, o.to);
    else if (o.from >= s.to - EPS) hi = Math.min(hi, o.from);
  };
  (opts.solids ?? []).forEach(consider);
  ops.forEach((o, i) => { if (typeof which !== 'number' || i !== which) consider(openingSpan(f, o)); });
  return { before: span(Math.min(lo, s.from), s.from), after: span(s.to, Math.max(hi, s.to)) };
}

// ---- placing ---------------------------------------------------------------------------------

export interface OpeningRequest {
  kind: Opening['kind'];
  width: number;
  /** exactly one: the centre, the near edge from the `from` end, or the near edge from the `to` end (metres) */
  at: { centre: number } | { fromStart: number } | { fromEnd: number };
  sill?: number;
  head?: number;
  frame?: boolean;
}

/** The opening a request means on this wall, in axis coordinates. Does not validate. */
export function placeOpening(f: WallFrame, req: OpeningRequest): Opening {
  const w = req.width;
  const from = 'centre' in req.at ? req.at.centre - w / 2 : 'fromStart' in req.at ? req.at.fromStart : f.length - req.at.fromEnd - w;
  const [a, b] = axisRange(f, { from, to: from + w });
  const op: Opening = { a, b, kind: req.kind };
  if (req.sill !== undefined) op.sill = req.sill;
  if (req.head !== undefined) op.head = req.head;
  if (req.frame !== undefined) op.frame = req.frame;
  return op;
}

// ---- validation ------------------------------------------------------------------------------

export interface OpeningLimits {
  /** smallest width: windows and open passages / doors. Default 0.3 / 0.5 m */
  minWidth: number;
  minDoorWidth: number;
  /** smallest hole height (head - sill). Default 0.3 m (the builder drops a window under a slope below this) */
  minHeight: number;
  /** least clear wall between an opening and a wall end, another wall or a neighbouring opening. Default 0.1 m */
  jamb: number;
}
/** an opening this close to a joining wall's face sits flush against it (m) */
export const FLUSH = 0.005;
export const DEFAULT_LIMITS: OpeningLimits = { minWidth: 0.3, minDoorWidth: 0.5, minHeight: 0.3, jamb: 0.1 };

export type OpeningIssueCode =
  | 'not-finite' | 'min-width' | 'outside-host' | 'blocked' | 'overlap'
  | 'end-clearance' | 'neighbour-clearance' | 'negative-sill' | 'head-below-sill' | 'min-height' | 'above-ceiling' | 'above-wall' | 'leaf-above-head' | 'ignored-field';
export interface OpeningIssue {
  code: OpeningIssueCode;
  severity: 'error' | 'warning';
  field: 'width' | 'position' | 'sill' | 'head' | 'kind';
  message: string;
  /** index into wall.ops of the neighbouring opening, or the id of the wall in the way */
  other?: number | WallRef;
}

export interface OpeningValidation {
  /** no errors (warnings may remain) */
  ok: boolean;
  issues: OpeningIssue[];
  resolved: ResolvedOpening;
  span: Span;
  /** free wall either side of the candidate, as spansBeside */
  sides: SidesOfOpening;
}

export interface OpeningContext {
  floor: FloorHeights;
  /** other walls in the way (solidSpans); omit for a wall on its own */
  solids?: readonly Solid[];
  /** index into wall.ops to leave out: the opening being moved or resized */
  ignore?: number;
  /** more of wall.ops to leave out: what is never in the house at the same time (#935) */
  apart?: ReadonlySet<number>;
  limits?: Partial<OpeningLimits>;
}

/** A length that is less than what is needed, for a message: rounded down, to the millimetre when centimetres would
 *  round it, so that it never reads as enough (0.0999 m is "0.099 m" where 0.10 m is needed, #938). */
export function shortLenText(v: number): string {
  const mm = Math.max(0, Math.floor(v * 1000 + 1e-6));
  return lenText(mm / 1000, mm % 10 ? 3 : 2);
}

/** Check one opening, as it would stand on the host wall, against the host's ends, other walls, neighbouring openings, the floor's heights. */
export function validateOpening(wall: Wall, op: Opening, ctx: OpeningContext, index = 0): OpeningValidation {
  const f = wallFrame(wall, index);
  const lim = { ...DEFAULT_LIMITS, ...ctx.limits };
  const resolved = resolveOpening(op, ctx.floor);
  const s = openingSpan(f, op);
  const issues: OpeningIssue[] = [];
  const err = (code: OpeningIssueCode, field: OpeningIssue['field'], message: string, other?: OpeningIssue['other']) => issues.push({ code, severity: 'error', field, message, ...(other !== undefined ? { other } : {}) });
  const warn = (code: OpeningIssueCode, field: OpeningIssue['field'], message: string) => issues.push({ code, severity: 'warning', field, message });
  const m = (v: number) => `${lenText(v, 2)}`;
  const short = (v: number) => shortLenText(v);

  const nums = [op.a, op.b, op.sill, op.head].filter((v): v is number => v !== undefined);
  if (nums.some((v) => !Number.isFinite(v))) {
    err('not-finite', 'position', 'an opening value is not a finite number');
    return { ok: false, issues, resolved, span: s, sides: { before: span(0, 0), after: span(0, 0) } };
  }

  const minW = op.kind === 'door' ? lim.minDoorWidth : lim.minWidth;
  if (s.width < minW - EPS) err('min-width', 'width', `a ${op.kind} must be at least ${m(minW)} wide (this one is ${m(s.width)})`);

  // along the host
  if (s.width > f.length + EPS) {
    err('outside-host', 'position', `the ${m(s.width)} ${op.kind} is wider than the ${m(f.length)} wall`);
  } else if (s.from < -EPS || s.to > f.length + EPS) {
    const room = f.length - s.width;
    err('outside-host', 'position', `the ${m(s.width)} ${op.kind} ends ${s.from < 0 ? m(-s.from) + ' before the start' : m(s.to - f.length) + ' past the end'} of the ${m(f.length)} wall; from_start must be 0–${m(Math.max(0, room))}`);
  } else {
    for (const sol of ctx.solids ?? []) {
      if (s.to > sol.from + EPS && s.from < sol.to - EPS) err('blocked', 'position', `${sol.by.id} occupies this part of the wall`, sol.by);
      else {
        const gap = s.to <= sol.from + EPS ? sol.from - s.to : s.from - sol.to;
        if (gap < lim.jamb - EPS) {
          // a joining wall's face is a finished edge: an open passage, or an opening flush against it (no sliver of wall left), is only a warning
          const joining = sol.kind !== 'crossing', flush = gap < FLUSH;
          const text = `only ${short(gap)} of wall between the opening and ${sol.by.id}, need ${m(lim.jamb)}`;
          if (joining && (op.kind === 'open' || flush)) warn('end-clearance', 'position', text);
          else err('end-clearance', 'position', text, sol.by);
        }
      }
    }
    if (s.from < lim.jamb - EPS && !(ctx.solids ?? []).some((q) => q.kind === 'end-from')) err('end-clearance', 'position', `only ${short(s.from)} of wall before the opening, need ${m(lim.jamb)}`);
    if (f.length - s.to < lim.jamb - EPS && !(ctx.solids ?? []).some((q) => q.kind === 'end-to')) err('end-clearance', 'position', `only ${short(f.length - s.to)} of wall after the opening, need ${m(lim.jamb)}`);
  }

  // neighbours
  wall.ops.forEach((o, i) => {
    if (i === ctx.ignore || ctx.apart?.has(i)) return;
    const t = openingSpan(f, o);
    const gap = Math.max(t.from - s.to, s.from - t.to);
    // one above the other (a transom window over a window): the heights, sill to head, do not meet, so they do not touch (#635)
    const ro = resolveOpening(o, ctx.floor);
    if (gap < 1e-3 && !(resolved.sill < ro.head - 1e-3 && ro.sill < resolved.head - 1e-3)) return;
    if (gap < -EPS) err('overlap', 'position', `overlaps the ${o.kind} at ${m(t.from)}..${m(t.to)}`, i);
    else if (gap < lim.jamb - EPS) err('neighbour-clearance', 'position', `only ${short(gap)} between this and the ${o.kind} next to it, need ${m(lim.jamb)}`, i);
  });

  // heights
  if (op.kind !== 'window' && (op.sill !== undefined || op.head !== undefined)) warn('ignored-field', 'sill', `a ${op.kind}'s own sill and head are not used: its hole runs ${op.kind === 'door' ? 'from the floor to the floor\'s head' : 'from the floor to the ceiling'}`);
  if (op.kind === 'window') {
    if (resolved.sill < -EPS) err('negative-sill', 'sill', `the sill is below the floor (${m(resolved.sill)})`);
    if (resolved.head <= resolved.sill + EPS) err('head-below-sill', 'head', `the head (${m(resolved.head)}) is not above the sill (${m(resolved.sill)})`);
    else if (resolved.height < lim.minHeight - EPS) err('min-height', 'head', `the window is only ${m(resolved.height)} high, need ${m(lim.minHeight)}`);
    if (resolved.head > ctx.floor.height + EPS) err('above-ceiling', 'head', `the head (${m(resolved.head)}) is above the ceiling (${m(ctx.floor.height)})`);
  }
  if (op.kind === 'door') {
    if (ctx.floor.head > ctx.floor.height + EPS) err('above-ceiling', 'head', `the door hole (${m(ctx.floor.head)}) is above the ceiling (${m(ctx.floor.height)})`);
    if (resolved.leaf !== null && resolved.leaf > resolved.head + EPS) warn('leaf-above-head', 'head', `the door leaf (${m(resolved.leaf)}) is taller than its hole (${m(resolved.head)})`);
  }

  // a wall that stops below the ceiling (#888)
  const own = (wall as { height?: number }).height;
  if (own !== undefined && op.kind !== 'open' && resolved.head > own + EPS) err('above-wall', 'head', `the ${op.kind} reaches ${m(resolved.head)}, above the wall's top (${m(own)})`);

  const sides = spansBeside(f, wall.ops.filter((_, i) => i !== ctx.ignore && !ctx.apart?.has(i)), op, { solids: ctx.solids });
  return { ok: !issues.some((i) => i.severity === 'error'), issues, resolved, span: s, sides };
}

/** Where a dragged opening may rest: its near edge `off` moved out of any other wall's stretch and, within `jamb` of a joining wall's face,
 *  flush against it (an opening may go right up to the inner face of a joining wall; only a sliver of wall under `jamb` is refused). A
 *  crossing wall keeps `jamb` clear. The result is clamped to the wall; validateOpening has the last word. */
export function settleOffset(solids: readonly Solid[], length: number, off: number, width: number, jamb = DEFAULT_LIMITS.jamb): number {
  for (let pass = 0; pass < 3; pass++) {
    for (const q of solids) {
      const m = q.kind === 'crossing' ? jamb : 0;
      const lo = q.from - m, hi = q.to + m;
      const gapBefore = q.from - (off + width), gapAfter = off - q.to;
      if (off + width > lo + EPS && off < hi - EPS) off = off + width / 2 < (q.from + q.to) / 2 ? lo - width : hi;
      else if (q.kind !== 'crossing' && gapBefore > -EPS && gapBefore < jamb) off = q.from - width;
      else if (q.kind !== 'crossing' && gapAfter > -EPS && gapAfter < jamb) off = q.to;
    }
  }
  return Math.max(0, Math.min(length - width, off));
}

// ---- one host, ready to use ------------------------------------------------------------------

export interface OpeningHost {
  index: number;
  wall: Wall;
  frame: WallFrame;
  floor: FloorHeights;
  solids: Solid[];
  /** the existing openings as spans, in wall.ops order */
  spans: Span[];
  /** free stretches between ends, other walls and openings */
  free: Span[];
  place(req: OpeningRequest): Opening;
  /** validate a candidate; `ignore` = index in wall.ops of the opening being moved */
  validate(op: Opening, ignore?: number, limits?: Partial<OpeningLimits>): OpeningValidation;
  /** place then validate */
  check(req: OpeningRequest, ignore?: number, limits?: Partial<OpeningLimits>): OpeningValidation & { opening: Opening };
}

/** Everything a tool needs about one host wall on one floor. */
export function openingHost(walls: readonly Wall[], index: number, floor: FloorHeights, graph?: WallGraph): OpeningHost {
  const wall = walls[index];
  const g = graph ?? analyzeWalls(walls);
  const frame = wallFrame(wall, index);
  const solids = solidSpans(walls, index, g);
  const validate: OpeningHost['validate'] = (op, ignore, limits) => validateOpening(wall, op, { floor, solids, ignore, limits }, index);
  return {
    index, wall, frame, floor, solids,
    spans: wall.ops.map((o) => openingSpan(frame, o)),
    free: freeSpans(frame, wall.ops, { solids }),
    place: (req) => placeOpening(frame, req),
    validate,
    check(req, ignore, limits) { const opening = placeOpening(frame, req); return { opening, ...validate(opening, ignore, limits) }; },
  };
}
