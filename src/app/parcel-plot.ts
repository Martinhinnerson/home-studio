// The small drawings of the plot in the property line's, the survey points' and the ground heights' dialogs (#653,
// #655, #385).
import type { House, P2 } from '../core/spec.ts';
import { houseFootprints } from '../geom/setbacks.ts';
import { t } from './i18n.ts';

/** The plot from above, north as on the plan: buildings, the line there is (dashed), the file's line or
 *  lines, and the survey points (numbered). */
export function plot(house: House, rings: P2[][], old: P2[] | null, points: readonly (P2 | null)[] = []): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const buildings = houseFootprints(house).map((f) => f.poly ?? []).filter((p) => p.length > 2);
  const all = [...rings.flat(), ...(old ?? []), ...buildings.flat(), ...points.filter((p) => p !== null)];
  if (!all.length) return svg;
  const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  const y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  const size = Math.max(x1 - x0, y1 - y0) || 1, pad = size * 0.08;
  svg.setAttribute('viewBox', `${x0 - pad} ${-y1 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', points.length ? t('The survey points on the plan') : t('The property line on the plot'));
  const shape = (ring: P2[], cls: string) => {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M${ring.map((p) => `${p[0]} ${-p[1]}`).join('L')}Z`);
    path.setAttribute('class', cls);
    svg.append(path);
  };
  for (const b of buildings) shape(b, 'house');
  if (old) shape(old, 'old');
  for (const ring of rings) shape(ring, 'new');
  const number = (at: P2, n: number, up = 0) => {
    const text = document.createElementNS(NS, 'text');
    text.setAttribute('x', String(at[0]));
    text.setAttribute('y', String(-at[1] - up));
    text.setAttribute('font-size', String(size * 0.055));
    text.textContent = String(n);
    svg.append(text);
  };
  points.forEach((p, i) => {
    if (!p) return;
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', String(p[0]));
    dot.setAttribute('cy', String(-p[1]));
    dot.setAttribute('r', String(size * 0.018));
    svg.append(dot);
    number(p, i + 1, size * 0.05);
  });
  // side numbers, as in the list under the drawing
  if (rings.length === 1 && rings[0]!.length <= 30) rings[0]!.forEach((a, i, ring) => {
    const b = ring[(i + 1) % ring.length]!;
    number([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], i + 1);
  });
  return svg;
}

/** The plot from above with new contour lines and spot heights: buildings, the property line, the plot (dashed) and the
 *  edge of what the file covers, where it is near. A file that lies beside the plot is shown whole. */
export function groundPlot(house: House, covers: P2[], lines: readonly { points: P2[]; closed: boolean }[], spots: readonly P2[]): SVGSVGElement {
  const [x0, y0, x1, y1] = house.site.plot, edge: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], parcel = house.site.parcel?.outline;
  const svg = plot(house, [], edge);
  const xs = covers.map((p) => p[0]), ys = covers.map((p) => p[1]);
  const beside = Math.min(...xs) > x1 || Math.max(...xs) < x0 || Math.min(...ys) > y1 || Math.max(...ys) < y0;
  const all = [...edge, ...(parcel ?? []), ...(beside ? covers : [])];
  const a = Math.min(...all.map((p) => p[0])), b = Math.max(...all.map((p) => p[0])), c = Math.min(...all.map((p) => p[1])), d = Math.max(...all.map((p) => p[1]));
  const size = Math.max(b - a, d - c), pad = size * 0.08;
  svg.setAttribute('viewBox', `${a - pad} ${-d - pad} ${b - a + 2 * pad} ${d - c + 2 * pad}`);
  svg.setAttribute('aria-label', t('The new ground heights on the plot'));
  const add = (tag: string, attrs: Record<string, string>) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    svg.append(e);
  };
  const path = (p: readonly P2[], cls: string, closed: boolean) => add('path', { d: `M${p.map((q) => `${q[0]} ${-q[1]}`).join('L')}${closed ? 'Z' : ''}`, class: cls });
  if (parcel) path(parcel, 'line', true);
  path(covers, 'covers', true);
  for (const l of lines) path(l.points, 'ground', l.closed);
  for (const p of spots) add('circle', { cx: String(p[0]), cy: String(-p[1]), r: String(size * 0.006) });
  return svg;
}
