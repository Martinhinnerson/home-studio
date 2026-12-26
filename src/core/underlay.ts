// A floor's underlay (#224, A10): a plan image or scan traced over in the editor. A drafting aid only,
// never part of the built model or drawings. Pure maths and checks, no I/O.
//
// Placement: `at` is the image's centre in house metres, `width` its width in metres (the height follows
// the image's pixels), `rot` degrees counter-clockwise. Centre + width need no pixel size, so the
// calibration survives a missing image file. `at` and `width` always mean the whole picture: a crop only
// hides parts of it, so cropping never moves the calibration.
import { safeRelativePath, isCredentialPath } from '../io/project-deps.ts';

export type Pt = [number, number];
export interface Placement { at: Pt; width: number; rot: number }
/** The fraction cut away from the picture's left, top, right and bottom edge. */
export type Crop = [left: number, top: number, right: number, bottom: number];
export const NO_CROP: Crop = [0, 0, 0, 0];
/** The least of the picture a crop keeps, across and down. */
export const MIN_KEPT = 0.05;
/** Two picked points nearer than this (metres) do not give a direction. */
export const MIN_PAIR = 0.05;

export const UNDERLAY_EXT = /\.(png|jpe?g|webp)$/i;
export const UNDERLAY_OPACITY = 0.5;

/** A picture fetched again from a map service each time it is shown, never stored (#693; Esri's terms allow no saved
 *  copy): `map:<service>/<z>/<x0>/<y0>/<x1>/<y1>`, the Web Mercator pixels it covers at zoom z. */
export const MAP_IMAGE = /^map:(esri)\/(\d{1,2})\/(\d{1,9})\/(\d{1,9})\/(\d{1,9})\/(\d{1,9})$/;
export const isMapImage = (path: unknown): path is string => typeof path === 'string' && MAP_IMAGE.test(path);

/** Why `path` cannot be an underlay image, or null. It must be an image next to the house file, or a map picture. */
export function underlayPathProblem(path: unknown): string | null {
  if (isMapImage(path)) return null;
  if (typeof path !== 'string' || !path) return 'image is the path of a picture next to the house file';
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || !safeRelativePath(path) || isCredentialPath(path)) return `image must be a relative path inside the house's folder (got '${path.slice(0, 80)}')`;
  if (!UNDERLAY_EXT.test(path)) return `image must be a PNG, JPEG or WebP file (got '${path.slice(0, 80)}')`;
  return null;
}

/** A PDF opened for an underlay (#477): at most this large and this long. */
export const PDF_MAX_BYTES = 50 * 1048576;
export const PDF_MAX_PAGES = 200;
const PDF_DPI = 200, PDF_MAX_SIDE = 4096;

/** Pixels per point (1/72 inch) for a page's picture: about 200 dpi, the longest side at most 4096 px. */
export const pdfRasterScale = (width: number, height: number): number => Math.min(PDF_DPI / 72, PDF_MAX_SIDE / Math.max(width, height));

/** The width in metres of paper `points` wide that is drawn at 1:`ratio`. Only for a scale the person states. */
export const drawnWidth = (points: number, ratio: number): number => (points / 72) * 0.0254 * ratio;

/** `source` of an underlay: the PDF page its picture was made from. `file` is a path beside the house when the PDF
 *  is kept there, else only the file's name (no "/"). */
export interface PdfSource { file: string; page: number; stored: boolean }
export function parseSource(source: string): PdfSource {
  const m = /#page=([1-9]\d{0,3})$/.exec(source);
  const file = m ? source.slice(0, m.index) : source;
  return { file, page: m ? Number(m[1]) : 1, stored: file.includes('/') };
}

/** Why `source` cannot be used, or null. The same paths as for the image, ending .pdf, with an optional #page=N. */
export function sourceProblem(source: unknown): string | null {
  if (typeof source !== 'string' || !source) return 'source is the PDF page the picture came from, like references/plan.pdf#page=2';
  const { file } = parseSource(source);
  if (/^[a-z][a-z0-9+.-]*:/i.test(file) || !safeRelativePath(file) || isCredentialPath(file)) return `source must be a PDF's name or a relative path inside the house's folder (got '${source.slice(0, 80)}')`;
  if (!/\.pdf$/i.test(file)) return `source must name a PDF, optionally with #page=N (got '${source.slice(0, 80)}')`;
  return null;
}

/** A picked file's name made safe to stand alone as a `source`, when the PDF itself is not kept. */
export function sourceName(fileName: string): string {
  let name = fileName.replace(/[#:/\\\u0000-\u001f]+/g, '-').trim().slice(-120);
  if (!/\.pdf$/i.test(name)) name += '.pdf';
  return sourceProblem(name) ? 'plan.pdf' : name;
}

/** Why `crop` cannot be used, or null. */
export function cropProblem(crop: unknown): string | null {
  if (!Array.isArray(crop) || crop.length !== 4 || !crop.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0))
    return 'crop is [left, top, right, bottom], the fraction cut from each edge (0 or more)';
  const [l, t, r, b] = crop as Crop;
  if (l + r > 1 - MIN_KEPT + 1e-9 || t + b > 1 - MIN_KEPT + 1e-9) return `crop must keep at least ${MIN_KEPT * 100} % of the picture across and down`;
  return null;
}

const DEG = Math.PI / 180;
const turn = (p: Pt, pivot: Pt, deg: number): Pt => {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG), x = p[0] - pivot[0], y = p[1] - pivot[1];
  return [pivot[0] + x * c - y * s, pivot[1] + x * s + y * c];
};
/** (-180, 180] */
export const normalDeg = (d: number): number => {
  const r = ((d % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
};

/** Scale so the picked points `a` and `b` (house coordinates, on the image as it lies now) are `distance`
 *  metres apart. `a` stays where it is. */
export function scaleByPoints(p: Placement, a: Pt, b: Pt, distance: number): Placement {
  const now = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(now > 1e-6)) throw new Error('pick two different points');
  if (!(distance > 0) || !Number.isFinite(distance)) throw new Error('the distance must be more than 0');
  const k = distance / now;
  return { at: [a[0] + (p.at[0] - a[0]) * k, a[1] + (p.at[1] - a[1]) * k], width: p.width * k, rot: p.rot };
}

/** Turn the image about `a`, by the smallest angle, so the line a→b becomes horizontal or vertical. */
export function alignLine(p: Placement, a: Pt, b: Pt, to: 'horizontal' | 'vertical'): Placement {
  if (!(Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6)) throw new Error('pick two different points');
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) / DEG;
  const want = to === 'horizontal' ? 0 : 90;
  const delta = ((((want - angle) % 180) + 270) % 180) - 90;   // [-90, 90)
  return { at: turn(p.at, a, delta), width: p.width, rot: normalDeg(p.rot + delta) };
}

export const moveBy = (p: Placement, from: Pt, to: Pt): Placement =>
  ({ ...p, at: [p.at[0] + to[0] - from[0], p.at[1] + to[1] - from[1]] });

/** A place in the picture, as fractions from its left and top edge, in house coordinates; `aspect` = height / width. */
export function fromImage(p: Placement, aspect: number, [fx, fy]: Pt): Pt {
  return turn([p.at[0] + (fx - 0.5) * p.width, p.at[1] + (0.5 - fy) * p.width * aspect], p.at, p.rot);
}

/** The inverse of fromImage. */
export function toImage(p: Placement, aspect: number, q: Pt): Pt {
  const [x, y] = turn(q, p.at, -p.rot);
  return [(x - p.at[0]) / p.width + 0.5, 0.5 - (y - p.at[1]) / (p.width * aspect)];
}

/** The corners of the kept part in house coordinates (top left, top right, bottom right, bottom left). */
export function corners(p: Placement, aspect: number, [l, t, r, b]: Crop = NO_CROP): Pt[] {
  return ([[l, t], [1 - r, t], [1 - r, 1 - b], [l, 1 - b]] as Pt[]).map((f) => fromImage(p, aspect, f));
}

/** The crop after dragging a handle to `f` (fractions of the picture). `hx` is -1 for the left edge, 1 for
 *  the right and 0 for neither; `hy` -1 for the top, 1 for the bottom. An edge stops short of the other. */
export function cropDrag(crop: Crop, hx: -1 | 0 | 1, hy: -1 | 0 | 1, f: Pt): Crop {
  const out: Crop = [...crop];
  const edge = (i: number, value: number) => {
    const most = 1 - MIN_KEPT - crop[(i + 2) % 4];
    out[i] = Math.round(Math.max(0, Math.min(most, value)) * 10000) / 10000;
  };
  if (hx) edge(hx < 0 ? 0 : 2, hx < 0 ? f[0] : 1 - f[0]);
  if (hy) edge(hy < 0 ? 1 : 3, hy < 0 ? f[1] : 1 - f[1]);
  return out;
}

/** Puts two points picked on this picture (`from`, as it lies now) onto the same two points elsewhere (`to`).
 *  Position and rotation always; the scale too unless `keepScale`, when the two mid points meet and any
 *  difference in length is shared between the ends. `factor` is how much longer the line in `to` is. */
export function lineUp(p: Placement, from: [Pt, Pt], to: [Pt, Pt], keepScale: boolean): Placement & { factor: number } {
  const span = ([a, b]: [Pt, Pt]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(span(from) >= MIN_PAIR)) throw new Error('the two points on this picture are in the same place: pick points further apart');
  if (!(span(to) >= MIN_PAIR)) throw new Error('the two points on the other floor are in the same place: pick points further apart');
  const factor = span(to) / span(from), k = keepScale ? 1 : factor;
  const angle = ([a, b]: [Pt, Pt]) => Math.atan2(b[1] - a[1], b[0] - a[0]) / DEG;
  const delta = angle(to) - angle(from);
  const mid = ([a, b]: [Pt, Pt]): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const a = mid(from), b = mid(to);
  const [x, y] = turn([a[0] + (p.at[0] - a[0]) * k, a[1] + (p.at[1] - a[1]) * k], a, delta);
  return { at: [x + b[0] - a[0], y + b[1] - a[1]], width: p.width * k, rot: normalDeg(p.rot + delta), factor };
}
