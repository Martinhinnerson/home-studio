// A traced picture (src/core/trace-plan.ts) against the house (#590): through the underlay's calibration into metres,
// less what the house already has, as the same suggestions a room scan gives (capture-suggest.ts), so the review, the
// edit commands and the marks are the capture's. Only new walls: a wall in the house is never changed or doubled.
// Pure: no files, no DOM.
import { arcFrame, arcOf } from '../geom/arc.ts';
import type { Capture, CapWall } from '../io/capture-import.ts';
import { suggest, type CaptureSet } from './capture-suggest.ts';
import type { P2 } from './spec.ts';
import { TRACE_LIKELY, TRACE_MAX_SIDE, type PlanTrace, type Raster, type TracedWall } from './trace-plan.ts';
import { NO_CROP, fromImage, normalDeg, type Crop, type Placement } from './underlay.ts';

/** The kept part of a picture, as traced: `width` and `height` in pixels after any reduction. */
export interface TracedPicture { width: number; height: number; /** the whole picture's height / width */ aspect: number; crop?: Crop }
export interface TraceSet extends CaptureSet {
  trace: {
    /** openings left between traced walls: doors and windows to add */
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

export function traceSuggestions(raw: any, floor: string, trace: PlanTrace, place: Placement, pic: TracedPicture, file: string): TraceSet {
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
  trace.walls.forEach((w, index) => {
    const [from, to] = runningOn(straight(at(w.from)), straight(at(w.to)), w), free = uncovered(from, to, have);
    if (!free.length) { if (w.confidence >= TRACE_LIKELY) existing++; return; }
    // along an axis both ends take the same number, not two that round apart
    const flat = ([0, 1] as const).find((k) => Math.abs(to[k] - from[k]) < 1e-6);
    if (flat !== undefined) for (const [p, q] of free) q[flat] = p[flat] = from[flat];
    for (const [p, q] of free) walls.push({ from: p.map(mm) as P2, to: q.map(mm) as P2, thickness: w.thickness, confidence: w.confidence, src: { file, kind: 'wall', index } });
  });
  const cap: Capture = { file, format: 'plan-image', walls, openings: [], objects: [], warnings: [], alignment: { rotate: 0, translate: [0, 0], scale: 1 } };
  // every suggestion is a guess the person looks at: none waits for a measurement (threshold 0). The tracing has
  // joined the walls already, so the scan's own snapping has nothing left to do
  const set = suggest(raw, cap, { floor, threshold: 0, snap: 0.0005 });
  set.suggestions = set.suggestions.filter((x) => x.kind === 'wall' && x.action === 'new');
  set.suggestions.forEach((x, i) => { x.id = `c${i + 1}`; x.data.traced = true; for (const d of x.dims) d.id = `${x.id}.${d.what.split('.')[1]}`; });
  return { ...set, trace: { gaps: trace.gaps, existing, turned: Math.round(turned * 100) / 100 } };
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
