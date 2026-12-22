// A floor's underlay (#224, A10): a plan image or scan traced over in the editor. A drafting aid only,
// never part of the built model or drawings. Pure maths and checks, no I/O.
//
// Placement: `at` is the image's centre in house metres, `width` its width in metres (the height follows
// the image's pixels), `rot` degrees counter-clockwise. Centre + width need no pixel size, so the
// calibration survives a missing image file.
import { safeRelativePath, isCredentialPath } from '../io/project-deps.ts';

export type Pt = [number, number];
export interface Placement { at: Pt; width: number; rot: number }

export const UNDERLAY_EXT = /\.(png|jpe?g|webp)$/i;
export const UNDERLAY_OPACITY = 0.5;

/** Why `path` cannot be an underlay image, or null. It must be an image next to the house file. */
export function underlayPathProblem(path: unknown): string | null {
  if (typeof path !== 'string' || !path) return 'image is the path of a picture next to the house file';
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || !safeRelativePath(path) || isCredentialPath(path)) return `image must be a relative path inside the house's folder (got '${path.slice(0, 80)}')`;
  if (!UNDERLAY_EXT.test(path)) return `image must be a PNG, JPEG or WebP file (got '${path.slice(0, 80)}')`;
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

/** The image's corners in house coordinates (top left, top right, bottom right, bottom left); `aspect` = height / width. */
export function corners(p: Placement, aspect: number): Pt[] {
  const w = p.width / 2, h = p.width * aspect / 2;
  return ([[-w, h], [w, h], [w, -h], [-w, -h]] as Pt[]).map(([x, y]) => turn([p.at[0] + x, p.at[1] + y], p.at, p.rot));
}
