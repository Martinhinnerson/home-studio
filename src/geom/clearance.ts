// Clearance queries (F08). Pure: reads a normalized floor, never changes it. Metres, plan coordinates
// (x east, y north), heights relative to the floor's level.
//
// What it answers, for rotated item footprints with vertical intervals:
//  - the distance from an item to each nearby wall face (openings that are open all the way, doors and
//    gaps, are not wall),
//  - the overlaps between items: a collision, a stack (one stands on or in the other, told by the vertical
//    intervals) or mere contact (touching within TOL, never a collision),
//  - items standing in a door's swing or in the passage through it,
//  - items inside a wall.
// Every result carries the flags of what was approximated (a nominal size, an assumed depth, a model
// whose bounds are only the catalogue's).
import { arcFrame, arcPoint, arcStations } from './arc.ts';
import { isMarker, type Door, type Floor, type Item, type P2, type Wall } from '../core/spec.ts';
import { openingSpan, wallFrame } from './openings.ts';
import type { ModelSpec } from '../core/model-spec.ts';
import { partBoxes } from './model-build.ts';
import { FACING_TURN, kitFootprint, libraryFootprint, type ModelFootprint } from './footprint.ts';
import { liftDevicesOf } from './overhead-door.ts';
import { foldSweep, freeWidth, hasSwing, swingLeaves } from './door-forms.ts';
import { wallId, wallSegment, type WallRef } from './wall-graph.ts';
import { wallAt } from '../core/file-places.ts';

/** A robot vacuum on the floor is no obstacle either: it is low, drives off by itself and goes under things (#1050). */
const ROBOT_HEIGHT = 0.15;
/** Contact tolerance, metres: touching or penetrating by no more than this is contact, not a collision. */
export const TOL = 0.005;
/** A footprint this flat (a rug) covers the floor and collides with nothing. */
export const COVERING_HEIGHT = 0.03;
/** Types that lie on the ground whatever their height: they cover it and collide with nothing. */
const FLAT_TYPES = new Set(['rug', 'carpet', 'paving', 'flowerbed', 'water', 'lawn', 'gravel', 'path', 'pond']);
/** Seats may be pushed under these. */
const SEATS = new Set(['chair', 'stool', 'armchair']);
const SURFACES = new Set(['table', 'round_table', 'desk', 'island']);

export type Poly = P2[];                       // convex, counter-clockwise

// ---- convex polygons -------------------------------------------------------------------------

/** A w x d box turned `rotDeg` counter-clockwise about its centre (width east-west at rot 0). */
export function rotatedRect(at: P2, w: number, d: number, rotDeg: number): Poly {
  const a = rotDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return ([[-w, -d], [w, -d], [w, d], [-w, d]] as P2[]).map(([x, y]) => [at[0] + (x * c - y * s) / 2, at[1] + (x * s + y * c) / 2] as P2);
}

/** A circle as a 32-gon (inscribed, so the radius is at most 0.5 % short). */
export function circlePoly(at: P2, r: number, n = 32): Poly {
  return Array.from({ length: n }, (_, i) => [at[0] + r * Math.cos(2 * Math.PI * i / n), at[1] + r * Math.sin(2 * Math.PI * i / n)] as P2);
}

function normals(p: Poly): P2[] {
  return p.map((a, i) => {
    const b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [dy / l, -dx / l] as P2;
  });
}
function project(p: Poly, n: P2): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const q of p) { const v = q[0] * n[0] + q[1] * n[1]; if (v < lo) lo = v; if (v > hi) hi = v; }
  return [lo, hi];
}

/** How deep two convex polygons overlap (the shortest push that separates them); null when they only touch or are apart. */
export function penetration(a: Poly, b: Poly): number | null {
  let depth = Infinity;
  for (const n of [...normals(a), ...normals(b)]) {
    const [a0, a1] = project(a, n), [b0, b1] = project(b, n);
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return null;
    if (o < depth) depth = o;
  }
  return depth;
}

/** The area two convex polygons share (Sutherland-Hodgman). */
export function overlapArea(a: Poly, b: Poly): number {
  let out = a;
  for (let i = 0; i < b.length && out.length; i++) {
    const p = b[i], q = b[(i + 1) % b.length];
    const side = (v: P2) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    const next: P2[] = [];
    out.forEach((v, k) => {
      const w = out[(k + 1) % out.length], sv = side(v), sw = side(w);
      if (sv >= 0) next.push(v);
      if ((sv >= 0) !== (sw >= 0)) { const t = sv / (sv - sw); next.push([v[0] + (w[0] - v[0]) * t, v[1] + (w[1] - v[1]) * t]); }
    });
    out = next;
  }
  let s = 0;
  out.forEach((v, k) => { const w = out[(k + 1) % out.length]; s += v[0] * w[1] - w[0] * v[1]; });
  return Math.abs(s) / 2;
}

function pointSeg(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}
function segCross(a: P2, b: P2, c: P2, d: P2): boolean {
  const o = (p: P2, q: P2, r: P2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
function inside(p: Poly, v: P2, slack = 0): boolean {
  return p.every((a, i) => { const b = p[(i + 1) % p.length]; return (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]) >= -slack; });
}

/** Shortest distance between two convex polygons; 0 when they touch or overlap. */
export function polyDistance(a: Poly, b: Poly): number {
  if (penetration(a, b) != null) return 0;
  let best = Infinity;
  for (const [x, y] of [[a, b], [b, a]] as [Poly, Poly][])
    for (const v of x) y.forEach((p, i) => { best = Math.min(best, pointSeg(v, p, y[(i + 1) % y.length])); });
  return best;
}

/** Shortest distance from a convex polygon to a segment; 0 when they meet. */
export function polySegDistance(poly: Poly, p: P2, q: P2): number {
  if (inside(poly, p) || inside(poly, q)) return 0;
  let best = Infinity;
  poly.forEach((v, i) => {
    const w = poly[(i + 1) % poly.length];
    if (segCross(p, q, v, w)) best = 0;
    best = Math.min(best, pointSeg(v, p, q), pointSeg(p, v, w), pointSeg(q, v, w));
  });
  return best;
}

// ---- bodies: items with a footprint and a vertical interval -----------------------------------

export type BodyKind = 'furniture' | 'device' | 'lamp' | 'outdoor';
export type ApproxFlag =
  | 'size-nominal'      // no size: the catalogue's nominal size
  | 'size-default'      // no size and no catalogue entry: 0.5 m
  | 'depth-assumed'     // only a width given; the depth is the catalogue's or 0.5 m
  | 'height-nominal'    // no height: the catalogue's, or 0.5 m
  | 'model-bounds'      // a model of its own with no size: its real bounds are unknown
  | 'rect-no-rotation'  // a rect has no turn, `rot` is ignored
  | 'lamp-nominal';     // a lamp's body is a guess from its kind

export interface Body {
  id: string;           // the item's own id, else its uid
  uid: string;
  src: string;
  kind: BodyKind;
  type: string;
  floor: string;
  at: P2;
  rot: number;
  size: [number, number, number];
  shape: Poly;
  /** vertical interval above the floor's level */
  z0: number;
  z1: number;
  /** a flat covering (a rug), or a robot vacuum: never collides */
  covering: boolean;
  flags: ApproxFlag[];
  /** a hollow or L/U-shaped piece (a house model drawn from parts, or a library model with a footprint in its metadata):
   *  its pieces' footprints, whose union is the real footprint.
   *  Absent: `shape` is the footprint. */
  parts?: Poly[];
}

/** The convex pieces that make up a body's footprint. */
export const footprint = (b: Pick<Body, 'shape' | 'parts'>): Poly[] => b.parts ?? [b.shape];
/** How deep two bodies' footprints overlap (null when they only touch or are apart), over their parts. */
export function bodyPenetration(a: Body, b: Body): number | null {
  if (!a.parts && !b.parts) return penetration(a.shape, b.shape);
  if (penetration(a.shape, b.shape) == null) return null;           // bounding shapes apart: cheap exit
  let best: number | null = null;
  for (const p of footprint(a)) for (const q of footprint(b)) {
    const d = penetration(p, q);
    if (d != null && (best == null || d > best)) best = d;
  }
  return best;
}

export interface BodyOptions {
  /** Nominal [w, d, h] by type (the catalogue). */
  nominal?: (type: string) => number[] | undefined;
  /** The house's own models (`house:<id>`): items that use one get their parts as a footprint. */
  models?: Record<string, ModelSpec>;
  /** Library models' footprints (`lib:<id>`): the library's index unless given (tests). */
  footprints?: (model: string) => ModelFootprint | undefined;
}

/** Boxes [x0, y0, x1, y1] in item coordinates at rot 0 (metres from its middle) -> footprint pieces on the plan. */
const placeBoxes = (boxes: [number, number, number, number][], at: P2, rot: number): Poly[] => {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return boxes.map(([x0, y0, x1, y1]) => ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map(([x, y]) =>
    [at[0] + x * c - y * s, at[1] + x * s + y * c] as P2));
};

const partsOf = (item: Item, at: P2, w: number, d: number, rot: number, opts: BodyOptions): Poly[] | undefined => {
  if (typeof item.model !== 'string') return undefined;
  if (item.model.startsWith('house:')) {
    const m = opts.models?.[item.model.slice(6)];
    if (!m) return undefined;
    const boxes = partBoxes(m);
    if (boxes.length < 2) return undefined;
    const sx = w / (m.size[0] || w), sy = d / (m.size[1] || d);
    return placeBoxes(boxes.map(([x0, y0, x1, y1]) => [x0 * sx, y0 * sy, x1 * sx, y1 * sy]), at, rot);
  }
  // a library model (`lib:<id>`) or a kit model (`loungeSofaCorner`; the builder always turns those half round, whatever `facing` says):
  // its footprint boxes are fractions of the file's own plan box, turned as the builder turns it
  const lib = item.model.startsWith('lib:');
  if (!lib && /\.(glb|gltf)$/i.test(item.model)) return undefined;
  const fp = lib ? (opts.footprints ?? libraryFootprint)(item.model) : (opts.footprints ?? kitFootprint)(item.model);
  if (!fp?.boxes.length) return undefined;
  const raw = item as Record<string, unknown>;
  const turn = FACING_TURN[lib && typeof raw.facing === 'string' ? raw.facing : fp.facing ?? 's'] ?? 180;
  const quarter = ((turn % 180) + 180) % 180 === 90, [sx, sy] = quarter ? [d, w] : [w, d];
  const a = turn * Math.PI / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
  return placeBoxes(fp.boxes.map(([u0, v0, u1, v1]) => {
    const xs = [(u0 - 0.5) * sx, (u1 - 0.5) * sx], ys = [(v0 - 0.5) * sy, (v1 - 0.5) * sy];
    const px = [xs[0] * c - ys[0] * s, xs[1] * c - ys[1] * s], py = [xs[0] * s + ys[0] * c, xs[1] * s + ys[1] * c];
    return [Math.min(...px), Math.min(...py), Math.max(...px), Math.max(...py)] as [number, number, number, number];
  }), at, rot);
};

// Lamps that hang or sit in the ceiling take no room; the others stand on the floor or a surface.
export const LAMP_BODY: Record<string, [number, number]> = { floor: [0.35, 1.6], table: [0.25, 0.4], mushroom: [0.25, 0.4], ball: [0.3, 0.3], candles: [0.15, 0.2], bollard: [0.2, 0.6] };

/** A kitchen run's base-unit height (worktop), metres. */
const KITCHEN_BASE_HEIGHT = 0.9;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The body of an item, or null when it has no position (or hangs from the ceiling) and so cannot be measured. */
export function bodyOf(item: Item, kind: BodyKind, floor: string, opts: BodyOptions = {}): Body | null {
  const flags: ApproxFlag[] = [];
  const raw = item as Record<string, unknown>;
  const rect = Array.isArray(item.rect) && item.rect.length === 4 ? item.rect : undefined;
  const sz = Array.isArray(item.size) ? item.size.filter(num) : [];
  const nominal = opts.nominal?.(item.type);
  // a library model is drawn at its own size where the item's size does not say (furniture.ts, #987), which the library's index has
  const own = sz.length < 3 && typeof item.model === 'string' && item.model.startsWith('lib:') ? (opts.footprints ?? libraryFootprint)(item.model)?.size : undefined;
  let at: P2, w: number, d: number, h: number | undefined = sz[2];
  let rot = num(item.rot) ? item.rot : 0;
  let shape: Poly | undefined;

  if (kind === 'lamp') {
    const spec = LAMP_BODY[String(raw.kind ?? 'ceiling')];
    if (!spec || !Array.isArray(item.at)) return null;
    flags.push('lamp-nominal');
    at = [item.at[0], item.at[1]]; w = d = spec[0]; h = spec[1];
  } else if (rect) {
    at = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2]; w = Math.abs(rect[2] - rect[0]); d = Math.abs(rect[3] - rect[1]);
    if (rot) flags.push('rect-no-rotation');
    rot = 0;
  } else if (Array.isArray(item.at) && item.at.length >= 2) {
    at = [item.at[0], item.at[1]];
    if (num(raw.r)) { w = d = raw.r * 2; shape = circlePoly(at, raw.r); }
    else if (sz.length >= 2) { w = sz[0]; d = sz[1]; if (own) h = own[2]; }
    else if (own) { w = sz[0] ?? own[0]; d = own[1]; h = own[2]; }
    else if (sz.length === 1) { w = sz[0]; d = nominal?.[1] ?? 0.5; flags.push('depth-assumed'); }
    else if (nominal) { w = nominal[0]; d = nominal[1]; flags.push('size-nominal'); }
    else { w = d = 0.5; flags.push('size-default'); }
    if (item.model && !sz.length && !num(raw.r) && !own) flags.push('model-bounds');
  } else return null;

  if (h == null) {
    // what is drawn by its radius says its height as `h` (a cylinder, a bush, a lamp post)
    h = kind === 'lamp' ? h : num(raw.h) ? raw.h : nominal?.[2];
    // a kitchen run without wall units is only worktop height (the catalogue's height includes the wall units)
    if (item.type === 'kitchen' && raw.upper === false) h = num(raw.counter) ? raw.counter as number : KITCHEN_BASE_HEIGHT;
    if (h == null) h = 0.5;
    if (kind !== 'lamp' && !num(raw.h)) flags.push('height-nominal');
  }
  const z0 = num(item.z) ? item.z : 0;
  const id = (raw.id as string | undefined) || item.uid;
  return { id, uid: item.uid, src: item.src, kind, type: item.type, floor, at, rot, size: [w, d, h], shape: shape ?? rotatedRect(at, w, d, rot),
    z0, z1: z0 + h, covering: h <= COVERING_HEIGHT || FLAT_TYPES.has(item.type) || (raw.kind === 'vacuum' && z0 < 0.05 && h <= ROBOT_HEIGHT), flags: [...new Set(flags)],
    ...(shape || rect || kind === 'lamp' ? {} : (() => { const parts = partsOf(item, at, w, d, rot, opts); return parts ? { parts } : {}; })()) };
}

// ---- body against body ----------------------------------------------------------------------------

export type PairKind =
  | 'collision'   // the footprints overlap by more than TOL and so do the vertical intervals
  | 'stacked'     // one stands on or inside the other: told by the vertical intervals (or assumed, see `assumed`)
  | 'contact'     // touching or overlapping by no more than TOL
  | 'covering'    // one is a flat covering (a rug)
  | 'tucked';     // a chair pushed under a table: assumed, since heights alone cannot tell

export interface PairResult {
  a: string;
  b: string;
  kind: PairKind;
  /** the shortest push that separates the footprints, metres */
  depth: number;
  /** the footprints' shared area, m² */
  area: number;
  /** how far the vertical intervals overlap, metres (<= 0: they do not) */
  vertical: number;
  /** stacked: the id of the one above */
  above?: string;
  /** stacked only because one sits inside the other's footprint and its base is above the other's base, with overlapping heights */
  assumed?: boolean;
  /** what was approximated in either body */
  approx: ApproxFlag[];
}

/** Compare two bodies on one floor. Null when their footprints do not meet. */
export function comparePair(a: Body, b: Body): PairResult | null {
  const depth = bodyPenetration(a, b);
  if (depth == null) return null;
  const area = a.parts || b.parts ? footprint(a).reduce((t, p) => t + footprint(b).reduce((u, q) => u + overlapArea(p, q), 0), 0) : overlapArea(a.shape, b.shape);
  const vertical = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
  const approx = [...new Set([...a.flags, ...b.flags])];
  const base = { a: a.id, b: b.id, depth, area, vertical, approx };
  if (depth <= TOL) return { ...base, kind: 'contact' };
  if (a.covering || b.covering) return { ...base, kind: 'covering' };
  if (vertical <= TOL) return { ...base, kind: 'stacked', above: a.z0 >= b.z1 - TOL ? a.id : b.id };
  const [seat, top] = SEATS.has(a.type) && SURFACES.has(b.type) ? [a, b] : SEATS.has(b.type) && SURFACES.has(a.type) ? [b, a] : [];
  if (seat && top && area <= 0.6 * overlapArea(seat.shape, seat.shape)) return { ...base, kind: 'tucked', assumed: true };
  const [hi, lo] = a.z0 >= b.z0 ? [a, b] : [b, a];
  // a thing raised off the floor over the other's footprint rests on or in it: a lamp on a shelf (#540, see core/ops/rest.ts)
  if (hi.z0 >= lo.z0 + 0.05 && (hi.shape.every(v => inside(lo.shape, v, -TOL)) || (!hi.covering && hi.z1 <= lo.z1 + TOL && inside(lo.shape, hi.at)))) return { ...base, kind: 'stacked', above: hi.id, assumed: true };
  return { ...base, kind: 'collision' };
}

/** Shortest gap between two footprints in plan, 0 when they meet. */
export const gap = (a: Body, b: Body): number => Math.min(...footprint(a).flatMap(p => footprint(b).map(q => polyDistance(p, q))));

// ---- walls ----------------------------------------------------------------------------------------------

export interface WallPiece {
  wall: WallRef;
  thickness: number;
  /** a wall lower than the ceiling (#888): its top above the floor; what is higher does not meet it */
  top?: number;
  /** the solid stretch, metres from the wall's `from` end (a door or gap is not solid) */
  from: number;
  to: number;
  /** the stretch's body as a rectangle */
  body: Poly;
  /** the two faces, as segments */
  faces: { side: 'left' | 'right'; facing?: 'interior' | 'exterior'; a: P2; b: P2 }[];
}

const SIDE: Record<string, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

const lowTop = (w: Wall): { top?: number } => w.height === undefined ? {} : { top: w.height };

/** The walls that reach up to something `z` metres above the floor: not a low one it is clear of (#888). */
export const piecesAt = (pieces: readonly WallPiece[], z: number): readonly WallPiece[] =>
  pieces.some(p => p.top !== undefined && z >= p.top - TOL) ? pieces.filter(p => p.top === undefined || z < p.top - TOL) : pieces;

/** The solid stretches of every wall: the whole wall less the doors and gaps that are open to the floor. */
export function wallPieces(walls: readonly Wall[]): WallPiece[] {
  const out: WallPiece[] = [];
  walls.forEach((w, index) => {
    if (w.arc) return out.push(...arcWallPieces(w, index));
    const f = wallFrame(w, index), s = f.seg, t = s.thickness;
    const gaps = w.ops.filter(o => o.kind !== 'window' && !(o.sill && o.sill > 0)).map(o => openingSpan(f, o)).sort((p, q) => p.from - q.from);
    const ranges: [number, number][] = [];
    let at = -s.ext[0];
    for (const g of gaps) { if (g.from > at) ranges.push([at, g.from]); at = Math.max(at, g.to); }
    if (at < s.length + s.ext[1]) ranges.push([at, s.length + s.ext[1]]);
    const n: P2 = [-s.dir[1], s.dir[0]];          // left of a -> b
    const out2: P2 | undefined = w.out ? SIDE[w.out] : undefined;
    const facing = (sgn: number): 'interior' | 'exterior' | undefined =>
      !out2 || !w.outer ? undefined : (n[0] * out2[0] + n[1] * out2[1]) * sgn > 0 ? 'exterior' : 'interior';
    for (const [from, to] of ranges) {
      if (to - from < 1e-6) continue;
      const pt = (u: number, k: number): P2 => [s.a[0] + s.dir[0] * u + n[0] * t / 2 * k, s.a[1] + s.dir[1] * u + n[1] * t / 2 * k];
      out.push({ wall: { index, id: wallId(w) }, thickness: t, ...lowTop(w), from, to, body: [pt(from, -1), pt(to, -1), pt(to, 1), pt(from, 1)],
        faces: [{ side: 'left', facing: facing(1), a: pt(from, 1), b: pt(to, 1) }, { side: 'right', facing: facing(-1), a: pt(from, -1), b: pt(to, -1) }] });
    }
  });
  return out;
}

/** A curved wall's solid stretches (#476), each cut into short straight pieces along its arc (within 1 cm of it at
 *  its faces), so nothing inside the bulge counts as in the wall. `from`/`to` are along the arc. */
function arcWallPieces(w: Wall, index: number): WallPiece[] {
  const arc = w.arc!, t = w.thickness ?? 0.12, L = arc.length, out: WallPiece[] = [];
  const gaps = w.ops.filter(o => o.kind !== 'window' && !(o.sill && o.sill > 0)).map(o => [o.a, o.b]).sort((p, q) => p[0] - q[0]);
  const ranges: [number, number][] = [];
  let at = -t / 2;
  for (const [a, b] of gaps) { if (a > at) ranges.push([at, a]); at = Math.max(at, b); }
  if (at < L + t / 2) ranges.push([at, L + t / 2]);
  const st = arcStations(arc, 0.01, t / 2);
  const out2: P2 | undefined = w.out ? SIDE[w.out] : undefined;
  for (const [from, to] of ranges) {
    const us = [from, ...st.filter((u) => u > from + 1e-6 && u < to - 1e-6), to];
    for (let k = 0; k + 1 < us.length; k++) {
      const u0 = us[k], u1 = us[k + 1];
      if (u1 - u0 < 1e-6) continue;
      const pt = (u: number, sg: number): P2 => arcPoint(arc, u, sg * t / 2);
      const n = arcFrame(arc, (u0 + u1) / 2).left;
      const facing = (sgn: number): 'interior' | 'exterior' | undefined =>
        !out2 || !w.outer ? undefined : (n[0] * out2[0] + n[1] * out2[1]) * sgn > 0 ? 'exterior' : 'interior';
      out.push({ wall: { index, id: wallId(w) }, thickness: t, ...lowTop(w), from: u0, to: u1, body: [pt(u0, -1), pt(u1, -1), pt(u1, 1), pt(u0, 1)],
        faces: [{ side: 'left', facing: facing(1), a: pt(u0, 1), b: pt(u1, 1) }, { side: 'right', facing: facing(-1), a: pt(u0, -1), b: pt(u1, -1) }] });
    }
  }
  return out;
}

export interface WallDistance {
  wall: WallRef;
  side: 'left' | 'right';
  facing?: 'interior' | 'exterior';
  /** metres from the footprint to the face, 0 when it touches or enters the wall */
  distance: number;
}

/** The nearest face of every wall within `radius` of a footprint (a point is a zero-size footprint): the face on its side. */
export function wallDistances(shape: Poly, pieces: readonly WallPiece[], radius = Infinity): WallDistance[] {
  const best = new Map<number, WallDistance>();
  for (const p of pieces) for (const f of p.faces) {
    const distance = polySegDistance(shape, f.a, f.b);
    const cur = best.get(p.wall.index);
    if (!cur || distance < cur.distance) best.set(p.wall.index, { wall: p.wall, side: f.side, facing: f.facing, distance });
  }
  return [...best.values()].filter(d => d.distance <= radius).sort((a, b) => a.distance - b.distance || a.wall.index - b.wall.index);
}

export interface InWall { wall: WallRef; /** the shortest push out of the wall, metres */ depth: number }

/** The walls a footprint stands inside, by more than TOL. */
export function wallIntrusions(shape: Poly | readonly Poly[], pieces: readonly WallPiece[]): InWall[] {
  const best = new Map<number, InWall>();
  const shapes: readonly Poly[] = typeof shape[0]?.[0] === 'number' ? [shape as Poly] : (shape as readonly Poly[]);
  for (const p of pieces) {
    const depth = shapes.reduce<number | null>((m, sh) => { const d = penetration(sh, p.body); return d != null && (m == null || d > m) ? d : m; }, null);
    if (depth == null || depth <= TOL) continue;
    const cur = best.get(p.wall.index);
    if (!cur || depth > cur.depth) best.set(p.wall.index, { wall: p.wall, depth });
  }
  return [...best.values()].sort((a, b) => a.wall.index - b.wall.index);
}

// ---- doors: swing and passage -------------------------------------------------------------------------

export interface DoorZone {
  /** the door's source: "ground.walls[3].openings[1]" */
  id: string;
  name: string;
  height: number;
  swing: Poly;          // empty for an overhead door: it has no swing (#551)
  passage: Poly;
  /** uids of the lift devices that drive an overhead door: they stand in its opening and are no obstacle */
  drivenBy?: ReadonlySet<string>;
}

export interface DoorZoneOptions {
  /** how far the passage runs beyond each wall face, metres. Default 0.5. */
  passageDepth?: number;
  /** wall thickness by wall index */
  thickness?: (src: string) => number | undefined;
}

/** The area a door's leaf sweeps and the strip people walk through. */
export function doorZone(door: Door, opts: DoorZoneOptions = {}): DoorZone | null {
  const [hx, hy] = door.hinge, dx = door.free[0] - hx, dy = door.free[1] - hy, len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  const c: P2 = [dx / len, dy / len];
  const open: P2 = door.opens_vec ?? SIDE[door.opens] ?? [0, 0];
  const sgn = c[0] * open[1] - c[1] * open[0] >= 0 ? 1 : -1;
  const sweep = (door.swing || 80) * Math.PI / 180;
  // a sliding door sweeps nothing (#357); a folding one the strip its panels pass over (#883)
  const swing: Poly = hasSwing(door) ? [[hx, hy]] : door.form === 'folding' ? foldSweep(door) : [];
  const N = hasSwing(door) ? 12 : -1;
  for (let k = 0; k <= N; k++) {
    const a = sgn * sweep * k / N, ca = Math.cos(a), sa = Math.sin(a);
    swing.push([hx + len * (c[0] * ca - c[1] * sa), hy + len * (c[0] * sa + c[1] * ca)]);
  }
  if (sgn < 0) swing.reverse();
  const t = opts.thickness?.(door.src) ?? 0.12;
  const reach = t / 2 + (opts.passageDepth ?? 0.5), n: P2 = [-c[1], c[0]];
  // a patio or bypass door opens only the half its moving panel leaves (the free side)
  // (a folding door the part its folded panels leave)
  const half = door.form === 'patio' || door.form === 'bypass' ? 0.5 : door.form === 'folding' ? 1 - freeWidth(door) / door.width : 0, px = hx + dx * half, py = hy + dy * half;
  const passage: Poly = [
    [px - n[0] * reach, py - n[1] * reach], [hx + dx - n[0] * reach, hy + dy - n[1] * reach],
    [hx + dx + n[0] * reach, hy + dy + n[1] * reach], [px + n[0] * reach, py + n[1] * reach]];
  return { id: door.src, name: door.name, height: door.height, swing, passage };
}

export interface DoorHit {
  door: string;
  name: string;
  zone: 'swing' | 'passage';
  /** how far the item reaches into the zone, metres */
  depth: number;
  approx: ApproxFlag[];
}

/** The doors whose swing or passage a body stands in. A covering, or a body that starts above the door, is no obstacle. */
export function doorHits(body: Body, zones: readonly DoorZone[]): DoorHit[] {
  if (body.covering) return [];
  const out: DoorHit[] = [];
  for (const z of zones) {   // a double door has a zone for each leaf under one id: one hit per door and zone
    if (body.z0 >= z.height || z.drivenBy?.has(body.uid)) continue;
    for (const zone of ['swing', 'passage'] as const) {
      if (zone === 'swing' && !z.swing.length) continue;
      const depth = footprint(body).reduce<number | null>((m, sh) => { const d = penetration(sh, z[zone]); return d != null && (m == null || d > m) ? d : m; }, null);
      const had = out.find((h) => h.door === z.id && h.zone === zone);
      if (had) had.depth = Math.max(had.depth, depth ?? 0);
      else if (depth != null && depth > TOL) out.push({ door: z.id, name: z.name, zone, depth, approx: body.flags });
    }
  }
  return out;
}

// ---- a floor ---------------------------------------------------------------------------------------------------

export interface FloorScene {
  floor: string;
  /** every item with a measurable body */
  bodies: Body[];
  /** items that could not be measured (no position, or they hang from the ceiling) */
  unmeasured: string[];
  pieces: WallPiece[];
  doors: DoorZone[];
}

export function floorScene(floor: Floor, opts: BodyOptions & DoorZoneOptions = {}): FloorScene {
  const bodies: Body[] = [], unmeasured: string[] = [];
  for (const [list, kind] of [[floor.furniture, 'furniture'], [floor.devices, 'device'], [floor.lamps, 'lamp']] as [Item[], BodyKind][])
    for (const it of list) {
      if (isMarker(it)) continue;   // a listening position has no body (the 3D build skips it too)
      const b = bodyOf(it, kind, floor.id, opts);
      if (b) bodies.push(b); else if (kind !== 'lamp') unmeasured.push((it as { id?: string }).id || it.uid);
    }
  const thickness = (src: string) => { const i = wallAt(floor, src); return i < 0 ? undefined : wallSegment(floor.walls[i], i).thickness; };
  const doors = floor.doors.flatMap(swingLeaves).map(d => doorZone(d, { thickness, ...opts })).filter((z): z is DoorZone => !!z);
  for (const z of doors) {                           // an overhead door's own lift device (#551)
    const d = floor.doors.find(x => x.src === z.id);
    if (d?.overhead) z.drivenBy = new Set(liftDevicesOf(d, floor).map(it => it.uid));
  }
  return { floor: floor.id, bodies, unmeasured, pieces: wallPieces(floor.walls), doors };
}

/** The garden's things: no walls, no doors. */
export function outdoorScene(items: Item[], opts: BodyOptions = {}): FloorScene {
  const bodies: Body[] = [], unmeasured: string[] = [];
  for (const it of items) { const b = bodyOf(it, 'outdoor', 'site', opts); if (b) bodies.push(b); else unmeasured.push((it as { id?: string }).id || it.uid); }
  return { floor: 'site', bodies, unmeasured, pieces: [], doors: [] };
}

/** Every pair of bodies on the floor whose footprints meet (contacts included; filter on `kind`). */
export function findPairs(scene: FloorScene): PairResult[] {
  const out: PairResult[] = [], bs = scene.bodies;
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const r = comparePair(bs[i], bs[j]);
    if (r) out.push(r);
  }
  return out;
}

export interface BodyClearance {
  body: string;
  walls: WallDistance[];
  inWalls: InWall[];
  /** footprints that meet this one */
  pairs: PairResult[];
  /** the nearest other bodies that do not meet it, with the gap in plan */
  neighbours: { id: string; gap: number }[];
  doors: DoorHit[];
}

/** Everything near one body, within `radius`. */
export function bodyClearance(scene: FloorScene, body: Body, radius = 1.5): BodyClearance {
  const others = scene.bodies.filter(b => b !== body);
  const pairs = others.map(o => comparePair(body, o)).filter((p): p is PairResult => !!p).map(p => (p.a === body.id ? p : { ...p, a: p.b, b: p.a }));
  const neighbours = others.map(o => ({ id: o.id, gap: gap(body, o) })).filter(n => n.gap > 0 && n.gap <= radius).sort((a, b) => a.gap - b.gap || (a.id < b.id ? -1 : 1));
  return { body: body.id, walls: wallDistances(body.shape, scene.pieces, radius), inWalls: wallIntrusions(footprint(body), piecesAt(scene.pieces, body.z0)), pairs, neighbours,
    doors: doorHits(body, scene.doors) };
}

