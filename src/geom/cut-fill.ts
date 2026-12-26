// Cut and fill estimates (#250, roadmap F5): the earth moved between two ground surfaces inside a boundary.
// Pure: a surface is a height function (x, y) -> metres. The boundary is clipped exactly against each grid cell
// (Sutherland-Hodgman of the boundary against the cell rectangle, valid for concave boundaries), and each cell's
// clipped area is weighted by the height change at the clipped piece's centroid. Cut is where `from` lies above `to`
// (ground removed), fill where `to` lies above `from` (ground added).
import { lenRaw } from '../core/display-units.ts';
import type { P2, Site, SiteFeature } from '../core/spec.ts';
import { areaMinus, stripQuads } from './site-shape.ts';
import { widthQuads } from './path-outline.ts';
import { groundAt, segInBox, solveTerrain, splitAlong } from './terrain.ts';

export type Surface = (x: number, y: number) => number;

export interface CutFill {
  unit: 'm';
  cut: number;           // m³ excavated
  fill: number;          // m³ added
  net: number;           // fill - cut, m³ (positive: the site gains material)
  area: number;          // m², the boundary's area
  resolution: number;    // m, the grid cell size used
  cells: number;         // cells that touch the boundary
  leaves: number;        // pieces actually evaluated (cells plus refinement)
  maxDepth: number;      // the refinement depth allowed
  /** Estimate of the numeric error (m³): |V(step) - V(2 step)| for the larger of cut and fill, both adaptive. Zero for prisms. */
  errorEstimate: number;
  /** Cut in bank/loose/compacted state and the fill needed (compacted in place; bank and loose are what must be dug). */
  volumes: { cutBank: number; cutLoose: number; cutCompacted: number; fillCompacted: number; fillBank: number; fillLoose: number };
  /** Net haul in bank m³ (cut minus the bank volume the fill needs) and as loose truck volume; export when positive, import when negative. */
  haul: { bank: number; loose: number; direction: 'export' | 'import' | 'balanced' };
  swell: number;
  shrink: number;
  note: string;
}

const centroid = (p: P2[]): P2 => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length], c = u[0] * v[1] - v[0] * u[1]; a += c; cx += (u[0] + v[0]) * c; cy += (u[1] + v[1]) * c; }
  return a === 0 ? p[0] : [cx / (3 * a), cy / (3 * a)];
};
const area = (p: P2[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };

/** The polygon clipped to one half-plane: keep points with s * (coord - at) >= 0 on the given axis. */
function clipHalf(p: P2[], axis: 0 | 1, at: number, s: 1 | -1): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const da = s * (a[axis] - at), db = s * (b[axis] - at);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

export interface CutFillOptions {
  /** Deepest quartering of a grid cell (each level halves the cell). Default 4: a 0.25 m cell reaches 1.6 cm. 0 turns refinement off. */
  maxDepth?: number;
  /** A cell is refined when its height change differs from the bilinear mean of its corners by more than this (m). Default 0.005. */
  tolerance?: number;
  /** Breaklines (retaining walls): a cell one crosses is refined, and at the deepest level its piece is cut exactly along the line. */
  breaks?: [P2, P2][];
  /** Loose volume per bank volume (default 1). */
  swell?: number;
  /** Compacted volume per bank volume (default 1). */
  shrink?: number;
}

const EPS_D = 1e-9;
interface Acc { cut: number; fill: number; cells: number; leaves: number }

/** One rectangular cell's clipped piece: the centroid rule, or the cell quartered when the height change is not planar,
 *  changes sign, or a breakline crosses it. */
function cell(from: Surface, to: Surface, piece: P2[], r: [number, number, number, number], depth: number, maxDepth: number, tol: number, br: [P2, P2][], acc: Acc): void {
  const [xa, ya, xb, yb] = r;
  const d = (x: number, y: number) => to(x, y) - from(x, y);
  if (depth < maxDepth) {
    const c = [d(xa, ya), d(xb, ya), d(xb, yb), d(xa, yb)], mid = d((xa + xb) / 2, (ya + yb) / 2);
    const lo = Math.min(mid, ...c), hi = Math.max(mid, ...c);
    const crossesZero = lo < -EPS_D && hi > EPS_D;
    const curved = Math.abs(mid - (c[0] + c[1] + c[2] + c[3]) / 4) > tol;
    if (br.length || crossesZero || curved) {
      const xm = (xa + xb) / 2, ym = (ya + yb) / 2;
      for (const q of [[xa, ya, xm, ym], [xm, ya, xb, ym], [xa, ym, xm, yb], [xm, ym, xb, yb]] as [number, number, number, number][]) {
        const sub = clipHalf(clipHalf(clipHalf(clipHalf(piece, 0, q[0], 1), 0, q[2], -1), 1, q[1], 1), 1, q[3], -1);
        if (sub.length < 3 || Math.abs(area(sub)) < 1e-12) continue;
        cell(from, to, sub, q, depth + 1, maxDepth, tol, br.filter(([a, b]) => segInBox(a, b, q[0], q[1], q[2], q[3])), acc);
      }
      return;
    }
  }
  const parts = br.length ? splitAlong(piece, br.map(([a, b]) => ({ a, b, left: 0, right: 0 }))) : [piece];
  for (const part of parts) {
    const a = Math.abs(area(part));
    if (a < 1e-12) continue;
    acc.leaves++;
    const [cx, cy] = centroid(part);   // the piece's centroid: exact for a planar height change
    const v = d(cx, cy);
    if (v > 0) acc.fill += v * a; else acc.cut -= v * a;
  }
}

function integrate(from: Surface, to: Surface, boundary: P2[], step: number, maxDepth: number, tol: number, breaks: [P2, P2][]): Acc {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of boundary) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const nx = Math.max(1, Math.ceil((x1 - x0) / step - 1e-9)), ny = Math.max(1, Math.ceil((y1 - y0) / step - 1e-9));
  const acc: Acc = { cut: 0, fill: 0, cells: 0, leaves: 0 };
  for (let j = 0; j < ny; j++) {
    const ya = y0 + j * step, yb = ya + step;
    const row = clipHalf(clipHalf(boundary, 1, ya, 1), 1, yb, -1);
    if (row.length < 3) continue;
    const rowBr = breaks.filter(([a, b]) => segInBox(a, b, x0, ya, x1, yb));
    for (let i = 0; i < nx; i++) {
      const xa = x0 + i * step, xb = xa + step;
      const piece = clipHalf(clipHalf(row, 0, xa, 1), 0, xb, -1);
      if (piece.length < 3 || Math.abs(area(piece)) < 1e-12) continue;
      acc.cells++;
      cell(from, to, piece, [xa, ya, xb, yb], 0, maxDepth, tol, rowBr.filter(([a, b]) => segInBox(a, b, xa, ya, xb, yb)), acc);
    }
  }
  return acc;
}

const sum = (polys: P2[][], f: (p: P2[]) => Acc): Acc => polys.reduce((s, p) => { const a = f(p); return { cut: s.cut + a.cut, fill: s.fill + a.fill, cells: s.cells + a.cells, leaves: s.leaves + a.leaves }; }, { cut: 0, fill: 0, cells: 0, leaves: 0 });

/** Cut and fill between two surfaces inside a boundary polygon (at least 3 points, simple, either winding). */
export function cutFill(from: Surface, to: Surface, boundary: P2[], step = 0.25, opts: CutFillOptions = {}): CutFill {
  return cutFillAreas(from, to, [boundary], step, opts);
}

/** The same over several disjoint polygons (a zone made of pieces), summed. */
export function cutFillAreas(from: Surface, to: Surface, polys: P2[][], step = 0.25, opts: CutFillOptions = {}): CutFill {
  if (polys.some((p) => p.length < 3)) throw new Error('the boundary needs at least 3 points');
  if (!(step > 0)) throw new Error('the resolution must be positive');
  const maxDepth = opts.maxDepth ?? 4, tol = opts.tolerance ?? 0.005, breaks = opts.breaks ?? [];
  const swell = opts.swell ?? 1, shrink = opts.shrink ?? 1;
  if (!(swell > 0) || !(shrink > 0)) throw new Error('swell and shrink must be positive');
  const fine = sum(polys, (p) => integrate(from, to, p, step, maxDepth, tol, breaks));
  const coarse = sum(polys, (p) => integrate(from, to, p, step * 2, maxDepth, tol, breaks));
  const err = Math.max(Math.abs(fine.cut - coarse.cut), Math.abs(fine.fill - coarse.fill));
  const fillBank = fine.fill / shrink, haulBank = fine.cut - fillBank;
  return {
    unit: 'm', cut: fine.cut, fill: fine.fill, net: fine.fill - fine.cut, area: polys.reduce((s, p) => s + Math.abs(area(p)), 0), resolution: step, cells: fine.cells,
    leaves: fine.leaves, maxDepth,
    errorEstimate: err,
    volumes: { cutBank: fine.cut, cutLoose: fine.cut * swell, cutCompacted: fine.cut * shrink, fillCompacted: fine.fill, fillBank, fillLoose: fillBank * swell },
    haul: { bank: haulBank, loose: haulBank * swell, direction: Math.abs(haulBank) < 1e-9 ? 'balanced' : haulBank > 0 ? 'export' : 'import' },
    swell, shrink,
    note: `centroid rule on a ${lenRaw(step)} grid, boundary clipped exactly per cell; cells whose height change is not planar, changes sign (cut/fill line) or is crossed by a breakline are quartered up to ${maxDepth} times, and a piece on a breakline is cut along it; error estimated from a ${step * 2} m grid run the same way. Exact for planar height changes.`,
  };
}

/** A site's ground as a height function: the solved terrain, or flat at grade. */
export function siteSurface(site: Site): Surface {
  const grid = solveTerrain(site);
  return grid ? (x, y) => groundAt(grid, x, y) : () => site.grade;
}

/** A site's retaining walls as breakline segments, for cutFill's `breaks`. */
export function siteBreaks(site: Site): [P2, P2][] {
  return (solveTerrain(site)?.breaks ?? []).map((b) => [b.a, b.b] as [P2, P2]);
}

// ---- regions from the site's features (#381) ----------------------------------------------------------------

/** A feature's ground footprint as disjoint convex pieces: an area's outline, or a line's strip at its width (or widths). */
function footprint(f: SiteFeature): P2[][] {
  if (f.shape === 'area') return areaMinus([f.points], []);
  if (!(f.width && f.width > 0)) throw new Error(`site feature '${f.name || f.uid}' is a ${f.type} without a width: it has no area`);
  return areaMinus(widthQuads(f) ?? stripQuads(f.points, f.width, f.closed), []);
}

/** The region of `--boundary`: 'plot', 'lawn' (all lawns), or 'feature:<id|name>' (matched on id/uid, then name, case-insensitive). */
export function boundaryRegion(site: Site, spec: string): P2[][] {
  if (spec === 'plot') { const [x0, y0, x1, y1] = site.plot; return [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]; }
  const fs = site.features ?? [];
  if (spec === 'lawn') {
    const l = fs.filter((f) => f.type === 'lawn');
    if (!l.length) throw new Error('the site has no lawn feature');
    return areaMinus(l.flatMap(footprint), []);
  }
  if (spec.startsWith('feature:')) {
    const key = spec.slice(8).toLowerCase();
    const hit = fs.find((f) => f.uid.toLowerCase() === key || f.uid.toLowerCase().endsWith(`:${key}`)) ?? fs.find((f) => f.name.toLowerCase() === key);
    if (!hit) throw new Error(`no site feature '${spec.slice(8)}' (ids: ${fs.map((f) => f.uid).join(', ') || 'none'})`);
    return footprint(hit);
  }
  throw new Error(`unknown boundary '${spec}'`);
}

export interface Zone { name: string; features: string[]; polys: P2[][] }
const ZONES: [string, string[]][] = [
  ['terraces', ['terrace']], ['paving', ['paving']], ['decks', ['deck']], ['pools and water', ['pool', 'water']], ['beds', ['bed']],
  ['paths', ['path', 'driveway', 'road']], ['lawn', ['lawn']],
];
/** The boundary split into the site's zones, in that priority (a terrace on a lawn belongs to the terrace); the rest is "rest".
 *  Zones are disjoint and together cover the boundary. Empty zones are left out. */
export function zonesOf(site: Site, boundary: P2[][]): Zone[] {
  const inside = (polys: P2[][]) => areaMinus(polys, areaMinus(polys, boundary));   // polys ∩ boundary
  const out: Zone[] = []; let taken: P2[][] = [];
  for (const [name, types] of ZONES) {
    const fs = (site.features ?? []).filter((f) => types.includes(f.type) && (f.shape === 'area' || (f.width ?? 0) > 0));
    if (!fs.length) continue;
    const mine = areaMinus(inside(areaMinus(fs.flatMap(footprint), [])), taken);
    if (!mine.length) continue;
    out.push({ name, features: fs.map((f) => f.name || f.uid), polys: mine }); taken = [...taken, ...mine];
  }
  const rest = areaMinus(boundary, taken);
  if (rest.length) out.push({ name: 'rest', features: [], polys: rest });
  return out;
}

export interface SitesCutFill extends CutFill { zones?: (CutFill & { name: string; features: string[] })[] }
/** The earth moved to turn one site's solved ground into another's: what `home-studio cutfill` prints and the editor's
 *  Cut and fill study shows. Without `polys` inside the second site's plot; `zones` also splits it by the site's features. */
export function sitesCutFill(from: Site, to: Site, o: { polys?: P2[][]; step?: number; maxDepth?: number; swell?: number; shrink?: number; zones?: boolean } = {}): SitesCutFill {
  const step = o.step ?? 0.25, polys = o.polys ?? boundaryRegion(to, 'plot');
  const opts: CutFillOptions = { swell: o.swell ?? 1, shrink: o.shrink ?? 1, maxDepth: o.maxDepth ?? 4, breaks: [...siteBreaks(from), ...siteBreaks(to)] };
  const a = siteSurface(from), b = siteSurface(to), whole: SitesCutFill = cutFillAreas(a, b, polys, step, opts);
  if (o.zones) whole.zones = zonesOf(to, polys).map((z) => ({ name: z.name, features: z.features, ...cutFillAreas(a, b, z.polys, step, opts) }));
  return whole;
}
