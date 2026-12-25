// The terrain on the site plan (#153): contour lines from the solved grid (marching squares), the terrain's
// controls (spot heights, contour lines, flat pads) and an optional hill-shade. SVG in house metres, y not
// flipped (sitePlanSvg puts it inside its flipped group, so text is flipped back the way plan-site's label is).
// Heights shown are above site.grade, like the ones in the file. Pure: no DOM.
//
// Stable attributes (the Site terrain tools rely on them):
//   data-terrain-point="<uid>"   a spot height's dot          data-terrain-line="<uid>"  a contour line's path
//   data-terrain-label="<uid>"   the height text of either     data-terrain-hatch="<uid>" a flat pad's hatching
//   data-terrain-corner="<0-3>"  a plot corner's height (SW, SE, NE, NW)
//   data-contour="<h>"           a contour of the ground (h above grade, metres)   data-contour-label="<h>"  a 1 m label
//   data-terrain-relief          the hill-shade group

import type { Site, P2 } from '../core/spec.ts';
import { groundAt, solveTerrain, type TerrainGrid } from '../geom/terrain.ts';

export interface TerrainPlanOptions {
  contours?: boolean;   // default true
  controls?: boolean;   // default true
  relief?: boolean;     // hill-shade, default false
}

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const f3 = (n: number) => Number(n.toFixed(3));
const EPS = 1e-6;

/** A height as shown: "+0.6", "-1.25", "0" (metres above the garden's level). */
export function heightText(h: number): string {
  const r = Math.round(h * 100) / 100;
  if (r === 0) return '0';
  return (r > 0 ? '+' : '') + String(r);
}

export interface Contour { h: number; strong: boolean; chains: P2[][] }

/** The spacing of the fine contour lines: 0.25 m on gentle ground, 0.5 m on steeper, 1 m on very steep. */
export function contourInterval(range: number): number {
  return range <= 4 ? 0.25 : range <= 12 ? 0.5 : 1;
}

/** Contour lines of the grid at every `interval` (heights above grade), as chains of points. Marching squares:
 *  a crossing sits on a cell edge, found by linear interpolation, and the segments of a level are joined. */
export function contourLines(grid: TerrainGrid, grade: number, interval?: number): Contour[] {
  const { x0, y0, step, nx, ny, h } = grid;
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < h.length; k++) { const v = h[k] - grade; if (v < lo) lo = v; if (v > hi) hi = v; }
  const dz = interval ?? contourInterval(hi - lo);
  const out: Contour[] = [];
  const at = (i: number, j: number, level: number) => h[j * nx + i] - grade - level;
  for (let k = Math.ceil((lo + EPS) / dz); k * dz < hi - EPS; k++) {
    const level = Math.round(k * dz * 1e6) / 1e6 + 0;     // + 0: never -0
    // an edge is named by its lower node and direction: horizontal (i,j)-(i+1,j) = 0, vertical (i,j)-(i,j+1) = 1
    const pts = new Map<number, P2>();
    const edge = (i: number, j: number, vertical: number): number => {
      const key = (j * nx + i) * 2 + vertical;
      if (!pts.has(key)) {
        const a = at(i, j, level), b = vertical ? at(i, j + 1, level) : at(i + 1, j, level);
        const t = a / (a - b);
        pts.set(key, vertical ? [x0 + i * step, y0 + (j + t) * step] : [x0 + (i + t) * step, y0 + j * step]);
      }
      return key;
    };
    const next = new Map<number, number[]>();
    const link = (a: number, b: number) => {
      (next.get(a) ?? next.set(a, []).get(a)!).push(b);
      (next.get(b) ?? next.set(b, []).get(b)!).push(a);
    };
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const v = [at(i, j, level), at(i + 1, j, level), at(i + 1, j + 1, level), at(i, j + 1, level)];
      const code = (v[0] > 0 ? 1 : 0) | (v[1] > 0 ? 2 : 0) | (v[2] > 0 ? 4 : 0) | (v[3] > 0 ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const bottom = () => edge(i, j, 0), right = () => edge(i + 1, j, 1), top = () => edge(i, j + 1, 0), left = () => edge(i, j, 1);
      switch (code) {
        case 1: case 14: link(left(), bottom()); break;
        case 2: case 13: link(bottom(), right()); break;
        case 3: case 12: link(left(), right()); break;
        case 4: case 11: link(right(), top()); break;
        case 6: case 9: link(bottom(), top()); break;
        case 7: case 8: link(left(), top()); break;
        case 5: case 10: {                          // a saddle: split by the cell's middle value
          const mid = (v[0] + v[1] + v[2] + v[3]) / 4 > 0;
          if ((code === 5) === mid) { link(left(), top()); link(bottom(), right()); } else { link(left(), bottom()); link(right(), top()); }
        }
      }
    }
    const chains = joinChains(next, pts);
    if (chains.length) out.push({ h: level, strong: Math.abs(level - Math.round(level)) < EPS, chains });
  }
  return out;
}

/** Walks the linked crossings into polylines (a closed one repeats its first point at the end). */
function joinChains(next: Map<number, number[]>, pts: Map<number, P2>): P2[][] {
  const used = new Set<string>();
  const key = (a: number, b: number) => (a < b ? a + ':' + b : b + ':' + a);
  const chains: P2[][] = [];
  const walk = (start: number): void => {
    const chain = [start];
    let prev = -1, cur = start;
    for (;;) {
      const n = next.get(cur)!.find((m) => m !== prev && !used.has(key(cur, m)));
      if (n === undefined) break;
      used.add(key(cur, n));
      chain.push(n); prev = cur; cur = n;
      if (cur === start) break;
    }
    chains.push(chain.map((k) => pts.get(k)!));
  };
  const ends = [...next].filter(([, v]) => v.length === 1).map(([k]) => k);
  for (const e of ends) if (next.get(e)!.some((m) => !used.has(key(e, m)))) walk(e);       // open lines, from an end
  for (const [k, v] of next) if (v.some((m) => !used.has(key(k, m)))) walk(k);              // closed rings
  return chains;
}

const dPath = (p: P2[]) => 'M' + p.map(([x, y]) => `${f3(x)} ${f3(y)}`).join(' L');

/** A text upright in the flipped group; `halo` keeps it readable over the drawing. */
function text(x: number, y: number, s: string, size: number, fill: string, attrs = '', rotate = 0): string {
  return `<text ${attrs} transform="translate(${f3(x)} ${f3(y)}) scale(1 -1)${rotate ? ` rotate(${f3(rotate)})` : ''}" text-anchor="middle" font-family="sans-serif" ` +
    `font-size="${size}" stroke="white" stroke-width="${f3(size / 4)}" paint-order="stroke" fill="${fill}">${esc(s)}</text>`;
}

const length = (p: P2[]) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
/** The point at distance `d` along a polyline, and the line's angle there (degrees, upright text: -90..90). */
function along(p: P2[], d: number): { at: P2; deg: number } {
  let acc = 0;
  for (let i = 1; i < p.length; i++) {
    const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (acc + l >= d || i === p.length - 1) {
      const t = l ? Math.min(1, Math.max(0, (d - acc) / l)) : 0;
      let deg = (Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]) * 180) / Math.PI;
      if (deg > 90) deg -= 180; else if (deg < -90) deg += 180;
      return { at: [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t], deg };
    }
    acc += l;
  }
  return { at: p[0], deg: 0 };
}

const contourCache = new WeakMap<TerrainGrid, Map<number, Contour[]>>();
function contoursOf(grid: TerrainGrid, grade: number): Contour[] {
  let m = contourCache.get(grid);
  if (!m) contourCache.set(grid, (m = new Map()));
  if (!m.has(grade)) m.set(grade, contourLines(grid, grade));
  return m.get(grade)!;
}

/** The contour lines: fine ones thin, every whole metre stronger and labelled (about every 14 m along it). */
export function contoursSvg(grid: TerrainGrid, grade: number): string {
  const fine: string[] = [], strong: string[] = [], labels: string[] = [];
  for (const c of contoursOf(grid, grade)) {
    for (const ch of c.chains) {
      const d = dPath(ch);
      (c.strong ? strong : fine).push(`<path data-contour="${c.h}" d="${d}" fill="none"/>`);
      if (c.strong) {
        const L = length(ch), n = Math.max(1, Math.round(L / 14));
        if (L < 1.2) continue;
        for (let k = 0; k < n; k++) {
          const { at, deg } = along(ch, (L * (k + 0.5)) / n);
          labels.push(text(at[0], at[1], heightText(c.h), 0.3, '#5a3d1e', `data-contour-label="${c.h}"`, -deg));
        }
      }
    }
  }
  return `<g data-terrain-contours="" pointer-events="none">` +
    `<g stroke="#9c6b3a" stroke-opacity=".6" stroke-width=".02" stroke-linejoin="round">${fine.join('')}</g>` +
    `<g stroke="#7a4a1c" stroke-width=".05" stroke-linejoin="round">${strong.join('')}</g>${labels.join('')}</g>`;
}

/** Hill-shade: each cell shaded by its slope against a light from the north-west, in 13 steps, as runs of rects
 *  (white where it faces the light, black where it faces away; flat ground is left clear). */
export function reliefSvg(grid: TerrainGrid, maxCells = 30_000): string {
  const { x0, y0, step, nx, ny, h } = grid;
  const stride = Math.max(1, Math.ceil(Math.sqrt(((nx - 1) * (ny - 1)) / maxCells)));
  const L = [-0.5, 0.5, 0.7071], ln = Math.hypot(L[0], L[1], L[2]);
  const flat = L[2] / ln;
  const buckets = new Map<number, string[]>();
  const s = step * stride;
  for (let j = 0; j + stride < ny; j += stride) {
    let run = 0, runLevel = 0, start = 0;
    const flush = (i: number) => {
      if (run && runLevel) (buckets.get(runLevel) ?? buckets.set(runLevel, []).get(runLevel)!).push(`M${f3(x0 + start * step)} ${f3(y0 + j * step)}h${f3(run * s)}v${f3(s)}h${f3(-run * s)}z`);
      run = 0;
    };
    for (let i = 0; i + stride < nx; i += stride) {
      const a = h[j * nx + i], b = h[j * nx + i + stride], c = h[(j + stride) * nx + i], d = h[(j + stride) * nx + i + stride];
      const dzdx = (b + d - a - c) / (2 * s), dzdy = (c + d - a - b) / (2 * s);
      const nn = Math.hypot(dzdx, dzdy, 1);
      const shade = ((-dzdx * L[0] - dzdy * L[1] + L[2]) / nn / ln - flat) * 6;         // about -1..1 around flat (gentle slopes are exaggerated)
      const level = Math.max(-6, Math.min(6, Math.round(shade * 6)));
      if (run && level === runLevel) { run++; continue; }
      flush(i);
      run = 1; runLevel = level; start = i;
    }
    flush(nx);
  }
  const paths = [...buckets].map(([level, d]) =>
    `<path d="${d.join('')}" fill="${level > 0 ? '#fff' : '#000'}" fill-opacity="${f3(Math.abs(level) * 0.04)}"/>`);
  return `<g data-terrain-relief="" pointer-events="none" shape-rendering="crispEdges">${paths.join('')}</g>`;
}

/** The terrain's controls: spot heights as dots with their height, contour lines along their path with
 *  theirs (closed solid, open dashed), flat pads hatched, and the plot's corner heights. */
export function controlsSvg(site: Site): string {
  const t = site.terrain;
  if (!t) return '';
  const out: string[] = [];
  const [x0, y0, x1, y1] = site.plot;
  if (t.corners) {
    const at: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    t.corners.forEach((h, k) => {
      const [x, y] = at[k], sx = k === 0 || k === 3 ? 1 : -1, sy = k < 2 ? 1 : -1;
      out.push(`<circle data-terrain-corner="${k}" cx="${f3(x)}" cy="${f3(y)}" r=".1" fill="#fff" stroke="#7a4a1c" stroke-width=".04"/>`);
      out.push(text(x + sx * 0.8, y + sy * 0.55, heightText(h), 0.3, '#5a3d1e'));
    });
  }
  for (const l of t.lines) {
    if (l.derived) continue;                 // a pool's pad is not a control
    const ring = l.closed ? [...l.points, l.points[0]] : l.points, uid = esc(l.uid);
    if (l.closed && l.flat) out.push(hatch(l.points, l.uid));
    out.push(`<path data-terrain-line="${uid}" data-uid="${uid}" d="${dPath(ring)}${l.closed ? 'Z' : ''}" fill="none" stroke="#b5532a" stroke-width=".07" stroke-linejoin="round"${l.closed ? '' : ' stroke-dasharray=".35 .2"'}/>`);
    const m = lineLabel(l);
    out.push(text(m.at[0], m.at[1], m.text, 0.3, '#8f3a14', `data-terrain-label="${uid}"`, -m.deg));
  }
  for (const p of t.points) {
    const uid = esc(p.uid);
    out.push(`<circle data-terrain-point="${uid}" data-uid="${uid}" cx="${f3(p.at[0])}" cy="${f3(p.at[1])}" r=".16" fill="#fff" stroke="#b5532a" stroke-width=".06"/>`);
    out.push(`<circle cx="${f3(p.at[0])}" cy="${f3(p.at[1])}" r=".05" fill="#b5532a" pointer-events="none"/>`);
    out.push(text(p.at[0], p.at[1] + 0.42, heightText(p.h), 0.3, '#8f3a14', `data-terrain-label="${uid}"`));
  }
  return `<g data-terrain-controls="">${out.join('')}</g>`;
}

type Line = NonNullable<Site['terrain']>['lines'][number];
/** A contour line's height text and where it is written. */
function lineLabel(l: Line): { at: P2; deg: number; text: string } {
  const ring = l.closed ? [...l.points, l.points[0]] : l.points;
  const mid = (k: 0 | 1) => (Math.min(...l.points.map((q) => q[k])) + Math.max(...l.points.map((q) => q[k]))) / 2;
  const m = l.closed ? { at: [mid(0), mid(1)] as P2, deg: 0 } : along(ring, length(ring) / 2);
  return { at: [m.at[0], m.at[1] + 0.12], deg: m.deg, text: heightText(l.h) + (l.flat ? ' flat' : '') };
}

/** The controls' height texts (size 0.3), so that names on the site plan can keep clear of them. */
export function controlLabels(site: Site): { at: P2; text: string }[] {
  const t = site.terrain;
  if (!t) return [];
  return [...t.lines.filter((l) => !l.derived).map(lineLabel), ...t.points.map((p) => ({ at: [p.at[0], p.at[1] + 0.42] as P2, text: heightText(p.h) }))];
}

/** Diagonal hatching clipped to a pad. */
function hatch(poly: P2[], uid: string): string {
  const id = 'tp' + Math.abs([...uid].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36);
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), gap = 0.35;
  const ls: string[] = [];
  for (let t = x0 - (y1 - y0); t <= x1; t += gap) ls.push(`M${f3(t)} ${f3(y0)} L${f3(t + (y1 - y0))} ${f3(y1)}`);
  return `<clipPath id="${id}"><path d="${dPath(poly)}Z"/></clipPath>` +
    `<path data-terrain-hatch="${esc(uid)}" d="${ls.join(' ')}" stroke="#b5532a" stroke-opacity=".55" stroke-width=".025" clip-path="url(#${id})" pointer-events="none"/>`;
}

/** What goes under the garden: the hill-shade ('' when off or there is no terrain). */
export function terrainUnderSvg(site: Site, opt: TerrainPlanOptions = {}): string {
  if (!opt.relief) return '';
  const grid = solveTerrain(site);
  return grid ? reliefSvg(grid) : '';
}

/** What goes over the garden: contours, then the controls ('' when there is no terrain). */
export function terrainOverSvg(site: Site, opt: TerrainPlanOptions = {}): string {
  if (!site.terrain) return '';
  const grid = solveTerrain(site);
  if (!grid) return opt.controls === false ? '' : controlsSvg(site);
  return (opt.contours === false ? '' : contoursSvg(grid, site.grade)) + (opt.controls === false ? '' : controlsSvg(site));
}

/** The ground's height above site.grade at (x, y) (null: no terrain). */
export function heightAbove(site: Site, x: number, y: number): number | null {
  const grid = solveTerrain(site);
  return grid ? groundAt(grid, x, y) - site.grade : null;
}
