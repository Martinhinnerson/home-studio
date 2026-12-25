// A traced picture (src/core/trace-plan.ts) against the house (#590): through the underlay's calibration into metres,
// less what the house already has, as the same suggestions a room scan gives (capture-suggest.ts), so the review, the
// edit commands and the marks are the capture's. Only new walls: a wall in the house is never changed or doubled.
// Where a gap between two new walls looks like a door, a window or a passage (#612) they are suggested as one wall with
// that opening in it. Pure: no files, no DOM.
import { arcFrame, arcOf } from '../geom/arc.ts';
import type { Capture, CapWall } from '../io/capture-import.ts';
import { suggest, type CaptureSet, type Suggestion } from './capture-suggest.ts';
import { openingsThatDoNotFit } from './trace-fit.ts';
import type { P2 } from './spec.ts';
import { TRACE_LIKELY, TRACE_MAX_SIDE, type PlanTrace, type Raster, type TracedOpening, type TracedWall } from './trace-plan.ts';
import { NO_CROP, fromImage, normalDeg, type Crop, type Placement } from './underlay.ts';

/** The kept part of a picture, as traced: `width` and `height` in pixels after any reduction. */
export interface TracedPicture { width: number; height: number; /** the whole picture's height / width */ aspect: number; crop?: Crop }
export interface TraceSet extends CaptureSet {
  trace: {
    /** gaps left between traced walls, with no opening suggested in them */
    gaps: number;
    /** traced walls left out because the house has them */
    existing: number;
    /** degrees the picture's walls lie off straight in the house; the suggestions are straightened, about its middle */
    turned: number;
  };
}

/** The part of a `w` x `h` picture that the crop keeps, in whole pixels, and the size to trace it at. */
export function tracedPart(w: number, h: number, crop: Crop = NO_CROP): { x: number; y: number; w: number; h: number; width: number; height: number } {
  const x = Math.round(crop[0] * w), y = Math.round(crop[1] * h), kw = Math.max(1, Math.round((1 - crop[2]) * w) - x), kh = Math.max(1, Math.round((1 - crop[3]) * h) - y);
  const k = Math.min(1, TRACE_MAX_SIDE / Math.max(kw, kh));
  return { x, y, w: kw, h: kh, width: Math.max(1, Math.round(kw * k)), height: Math.max(1, Math.round(kh * k)) };
}

/** Metres per pixel of the traced part. */
export const tracedScale = (p: Placement, pic: TracedPicture): number => {
  const [l, , r] = pic.crop ?? NO_CROP;
  return p.width * (1 - l - r) / pic.width;
};

/** Pixels (red, green, blue, opacity) to grey, on white paper. */
export function greyOf(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Raster {
  const data = new Uint8Array(width * height);
  for (let i = 0, k = 0; i < data.length; i++, k += 4) {
    const a = rgba[k + 3] / 255;
    data[i] = Math.round((rgba[k] * 0.299 + rgba[k + 1] * 0.587 + rgba[k + 2] * 0.114) * a + 255 * (1 - a));
  }
  return { width, height, data };
}

/** Walls off straight by at most this many degrees are straightened; more is taken as meant. */
const STRAIGHT = 3;
/** A traced wall lies on a house wall when it runs along it this near (metres), as for a scan. */
const SAME = 0.3;
const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** `openings: false` suggests walls only, the gaps left open. */
export function traceSuggestions(raw: any, floor: string, trace: PlanTrace, place: Placement, pic: TracedPicture, file: string, opts: { openings?: boolean } = {}): TraceSet {
  const [l, t, r, b] = pic.crop ?? NO_CROP;
  const at = ([x, y]: P2): P2 => fromImage(place, pic.aspect, [l + (x / pic.width) * (1 - l - r), t + (y / pic.height) * (1 - t - b)]) as P2;
  let off = normalDeg(place.rot - trace.turned) % 90;                      // off the house's axes, -45 to 45
  if (off > 45) off -= 90; else if (off <= -45) off += 90;
  const turned = Math.abs(off) <= STRAIGHT ? off : 0;
  const middle = at([pic.width / 2, pic.height / 2]), c = Math.cos(-turned * Math.PI / 180), s = Math.sin(-turned * Math.PI / 180);
  const straight = ([x, y]: P2): P2 => { const u = x - middle[0], v = y - middle[1]; return [middle[0] + u * c - v * s, middle[1] + u * s + v * c]; };

  const fl = (raw?.floors ?? []).find((f: any) => String(f?.id) === floor);
  const have = (fl?.walls ?? []).flatMap(linesOf);
  let existing = 0;
  const walls: CapWall[] = [];
  /** the traced walls suggested in full, by their place in the tracing: only those can be joined */
  const whole = new Map<number, CapWall>();
  trace.walls.forEach((w, index) => {
    const [from, to] = runningOn(straight(at(w.from)), straight(at(w.to)), w), free = uncovered(from, to, have);
    if (!free.length) { if (w.confidence >= TRACE_LIKELY) existing++; return; }
    // along an axis both ends take the same number, not two that round apart
    const flat = ([0, 1] as const).find((k) => Math.abs(to[k] - from[k]) < 1e-6);
    if (flat !== undefined) for (const [p, q] of free) q[flat] = p[flat] = from[flat];
    const made = free.map(([p, q]): CapWall => ({ from: p.map(mm) as P2, to: q.map(mm) as P2, thickness: w.thickness, confidence: w.confidence, src: { file, kind: 'wall', index } }));
    walls.push(...made);
    if (free.length === 1 && Math.hypot(free[0]![0][0] - from[0], free[0]![0][1] - from[1]) < 0.001 && Math.hypot(free[0]![1][0] - to[0], free[0]![1][1] - to[1]) < 0.001 && w.confidence >= TRACE_LIKELY) whole.set(index, made[0]!);
  });

  // the gaps that may become openings: both walls suggested in full, and no house wall in the gap
  const point = (p: P2) => straight(at(p)).map(mm) as P2;
  const may = opts.openings === false ? [] : (trace.openings ?? []).flatMap((o, index) => {
    if (!whole.has(o.walls[0]) || !whole.has(o.walls[1])) return [];
    const from = point(o.from), to = point(o.to), free = uncovered(from, to, have);
    return free.length === 1 && Math.hypot(free[0]![0][0] - from[0], free[0]![0][1] - from[1]) < 0.001 && Math.hypot(free[0]![1][0] - to[0], free[0]![1][1] - to[1]) < 0.001
      ? [{ o, index, from, to }] : [];
  });
  // what does not fit its wall, as the house checks an opening, stays a gap
  const make = (use: GapOpening[]): CaptureSet => {
    const fit = joined(walls, whole, use);
    const cap: Capture = { file, format: 'plan-image', walls: fit.walls, openings: [], objects: [], warnings: [], alignment: { rotate: 0, translate: [0, 0], scale: 1 } };
    // every suggestion is a guess the person looks at: none waits for a measurement (threshold 0). The tracing has
    // joined the walls already, so the scan's own snapping has nothing left to do
    const set = suggest(raw, cap, { floor, threshold: 0, snap: 0.0005 });
    set.suggestions = set.suggestions.filter((x) => x.kind === 'wall' && x.action === 'new');
    set.suggestions.forEach((x, i) => { x.id = `c${i + 1}`; x.data.traced = true; for (const d of x.dims) d.id = `${x.id}.${d.what.split('.')[1]}`; });
    fit.openings.forEach((f) => set.suggestions.push(openingSuggestion(set.suggestions, f, floor, file, `c${set.suggestions.length + 1}`, point)));
    return set;
  };
  let use = may, set = make(use);
  for (let bad = openingsThatDoNotFit(raw, set); bad.size; bad = openingsThatDoNotFit(raw, set)) set = make(use = use.filter((g) => !bad.has(g.index)));
  const openings = set.suggestions.filter((x) => x.kind === 'opening').length;
  return { ...set, trace: { gaps: trace.gaps - openings, existing, turned: Math.round(turned * 100) / 100 } };
}

/** A wall at least this thick is taken for an outer one, metres. */
const PATIO_WALL = 0.2;

/** An opening waiting to be put in: where the tracing saw it, and its gap in the house's metres. */
export interface GapOpening { o: TracedOpening; index: number; from: P2; to: P2 }
export interface Placed extends GapOpening { wall: CapWall; width: number }

/** The walls with those on either side of each opening in `use` made one. */
function joined(walls: CapWall[], whole: Map<number, CapWall>, use: GapOpening[]): { walls: CapWall[]; openings: Placed[] } {
  const chains: { members: CapWall[]; gaps: GapOpening[] }[] = [];
  for (const g of use) {
    const [a, b] = [whole.get(g.o.walls[0])!, whole.get(g.o.walls[1])!];
    const found = chains.filter((c) => c.members.includes(a) || c.members.includes(b));
    const chain = { members: [...new Set([...found.flatMap((c) => c.members), a, b])], gaps: [...found.flatMap((c) => c.gaps), g] };
    for (const c of found) chains.splice(chains.indexOf(c), 1);
    chains.push(chain);
  }
  const openings: Placed[] = [], out = new Map<CapWall, CapWall | null>();
  for (const c of chains) {
    const first = c.members[0]!, L = Math.hypot(first.to[0] - first.from[0], first.to[1] - first.from[1]);
    const u = [(first.to[0] - first.from[0]) / L, (first.to[1] - first.from[1]) / L];
    const along = (p: P2) => (p[0] - first.from[0]) * u[0]! + (p[1] - first.from[1]) * u[1]!;
    const ends = c.members.flatMap((w) => [w.from, w.to]).sort((p, q) => along(p) - along(q));
    const from = ends[0]!, to = [...ends[ends.length - 1]!] as P2, length = (w: CapWall) => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    for (const k of [0, 1] as const) if (Math.abs(to[k] - from[k]) < 0.002) to[k] = from[k];      // still straight
    const all = c.members.reduce((n, w) => n + length(w), 0);
    const wall: CapWall = { ...first, from, to, thickness: Math.round(c.members.reduce((n, w) => n + w.thickness! * length(w), 0) / all * 200) / 200, confidence: Math.min(...c.members.map((w) => w.confidence)) };
    for (const w of c.members) out.set(w, w === first ? wall : null);
    for (const g of c.gaps) {
      openings.push({ ...g, wall, width: mm(Math.abs(along(g.to) - along(g.from))) });
    }
  }
  return { walls: walls.flatMap((w) => (out.has(w) ? (out.get(w) ? [out.get(w)!] : []) : [w])), openings };
}

/** The opening as a suggestion, on the wall suggestion that stands for its joined wall. */
function openingSuggestion(walls: Suggestion[], p: Placed, floor: string, file: string, id: string, point: (p: P2) => P2): Suggestion {
  const near = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
  const middle: P2 = [(p.from[0] + p.to[0]) / 2, (p.from[1] + p.to[1]) / 2];
  // the wall suggestion under the gap: two that meet at a crossing may have been made one
  const off = (x: Suggestion) => {
    const [a, b] = [x.data.from as P2, x.data.to as P2], dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((middle[0] - a[0]) * dx + (middle[1] - a[1]) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(middle[0] - a[0] - u * dx, middle[1] - a[1] - u * dy);
  };
  const w = walls.filter((x) => x.kind === 'wall').sort((x, y) => off(x) - off(y))[0]!;
  const a = w.data.from as P2, b = w.data.to as P2, L = Math.hypot(b[0] - a[0], b[1] - a[1]), horizontal = a[1] === b[1], vertical = a[0] === b[0];
  let swing: { hinge: 'start' | 'end'; opens: string } | undefined;
  if (p.o.hinge && p.o.swing) {
    const hinge = point(p.o.hinge), tip = point(p.o.swing), far = (q: P2) => Math.hypot(q[0] - a[0], q[1] - a[1]);
    const other = near(hinge, p.from) ? p.to : p.from;
    const left = (b[0] - a[0]) * (tip[1] - a[1]) - (b[1] - a[1]) * (tip[0] - a[0]) > 0;
    swing = { hinge: far(hinge) < far(other) ? 'start' : 'end', opens: horizontal ? (tip[1] > a[1] ? 'n' : 's') : vertical ? (tip[0] > a[0] ? 'e' : 'w') : left ? 'left' : 'right' };
  }
  // the style only where the picture showed it: two arcs, or two leaves sliding (in a thick, outer wall: a patio door)
  const style = p.o.leaves === 'double' ? 'double' : p.o.leaves === 'sliding' ? (p.wall.thickness! >= PATIO_WALL ? 'patio' : 'bypass') : undefined;
  return {
    id, kind: 'opening', action: 'new', label: `new ${p.o.kind} on ${w.data.id}`, source: [{ file, kind: 'opening', index: p.index }], confidence: p.o.confidence,
    data: { floor, wall: w.data.id, on: w.id, kind: p.o.kind, centre: mm(((middle[0] - a[0]) * (b[0] - a[0]) + (middle[1] - a[1]) * (b[1] - a[1])) / L), at: [mm(middle[0]), mm(middle[1])], traced: true, ...(swing ? { swing } : {}), ...(style ? { style } : {}) },
    dims: [{ id: `${id}.width`, what: 'opening.width', value: p.width, model: null, delta: null, status: 'ok' }],
  };
}

/** A house wall runs on by half its thickness past both ends of its centre line, so a free end is drawn in by that much:
 *  the wall then stops where the picture's does. */
function runningOn(from: P2, to: P2, w: TracedWall): [P2, P2] {
  const L = Math.hypot(to[0] - from[0], to[1] - from[1]), free = w.meets.filter((m) => !m).length, by = free ? Math.max(0, Math.min(w.thickness / 2, (L - 0.1) / free)) : 0;
  const ux = (to[0] - from[0]) / L * by, uy = (to[1] - from[1]) / L * by;
  return [w.meets[0] ? from : [from[0] + ux, from[1] + uy], w.meets[1] ? to : [to[0] - ux, to[1] - uy]];
}

/** A house wall's centre line as straight pieces (a curved one as short ones). */
function linesOf(w: any): [P2, P2][] {
  if (Array.isArray(w)) return [[[+w[0], +w[1]], [+w[2], +w[3]]]];
  if (!Array.isArray(w?.from) || !Array.isArray(w?.to)) return [];
  const a: P2 = [+w.from[0], +w.from[1]], b: P2 = [+w.to[0], +w.to[1]];
  if (!(Math.abs(Number(w.bulge)) > 0.001)) return [[a, b]];
  const arc = arcOf(a, b, Number(w.bulge)), n = 24, pts = Array.from({ length: n + 1 }, (_, i) => arcFrame(arc, arc.length * i / n).p);
  return pts.slice(1).map((p, i) => [pts[i], p]);
}

/** The stretches of a wall that no house wall runs along; what is left of one partly there is 30 cm or longer. */
function uncovered(from: P2, to: P2, have: [P2, P2][]): [P2, P2][] {
  const dx = to[0] - from[0], dy = to[1] - from[1], L = Math.hypot(dx, dy);
  const near = have.flatMap(([a, b]) => {
    const M = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(M > 0) || !(L > 0) || Math.abs(dx * (b[0] - a[0]) + dy * (b[1] - a[1])) < 0.985 * L * M) return [];
    const along = (p: P2) => ((p[0] - from[0]) * dx + (p[1] - from[1]) * dy) / L, across = (p: P2) => Math.abs((p[0] - from[0]) * dy - (p[1] - from[1]) * dx) / L;
    if ((across(a) + across(b)) / 2 > SAME) return [];
    const u = along(a), v = along(b);
    return [[Math.min(u, v), Math.max(u, v)]];
  }).sort((p, q) => p[0] - q[0]);
  const out: [P2, P2][] = [], point = (u: number): P2 => [from[0] + dx * u / L, from[1] + dy * u / L];
  let at = 0;
  for (const [u, v] of [...near, [L, L]]) { const end = Math.min(L, u); if (end - at >= (near.length ? 0.3 : 0.05)) out.push([point(at), point(end)]); at = Math.max(at, v); }
  return out;
}
