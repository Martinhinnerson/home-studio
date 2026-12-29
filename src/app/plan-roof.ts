// The roof plan (#423): with the Roof entry of the floor list chosen, the plan shows every roof from
// above (outlines, ridges and hips, fall arrows, dormers, roof windows, chimneys) over the top floor,
// faint; solar panels too (#878); on the top floor's own plan the roofs are dashed outlines. roofPick finds what is under a point.
import { betweenFrames, frameKey, type SiteFrame } from '../core/frame.ts';
import { roofInfo, type RoofInfo } from '../core/ops/roof.ts';
import { roofIndexOfSrc } from '../core/roof-level.ts';
import type { Floor, House, Roof, RoofOutline } from '../core/spec.ts';
import { dormerFrame, slopeOf } from '../geom/dormer.ts';
import { ridgeAcross } from '../geom/gable-shape.ts';
import { inPoly } from '../core/capture-rooms.ts';
import { parapetLines } from '../geom/parapet.ts';
import { solarFrame } from '../geom/solar.ts';
import { sitesOf } from './solar-spot.ts';
import { SOLAR_GAP, solarSize } from '../core/solar-panels.ts';
import { eavesOf } from '../geom/roof-outline.ts';
import { chimneyRoofPick, chimneyRoofSvg } from './plan-chimney.ts';
import { planDrawing } from './plan.ts';
import { roofWire } from './tool-roof.ts';
import { joinedEnds } from '../core/roof-joins.ts';

type P = [number, number];
type Box = [number, number, number, number];

export interface RoofShape {
  frame?: SiteFrame;            // where its building stands, when the shape is in that building's own coordinates (#603)
  i: number; roof: Roof; info: RoofInfo;
  /** the eaves and ridge lines from above */
  lines: P[][];
  /** the rectangle the roof covers, overhang and all */
  outline: Box;
  /** that, along the walls, when the roof follows them (#546) */
  ring?: P[];
  /** from a high point down a slope */
  falls: [P, P][];
  parts: { src: string; kind: 'window' | 'dormer' | 'chimney' | 'solar'; box: Box; /** a solar group's panels */ lines?: P[][] }[];
  /** its eaves above the house's ground, for what lies on top */
  height: number;
}

const box = (a: P, b: P): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
const inside = (p: P, b: Box) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);

/** The side on which an outline stands against the house. */
function awaySide(o: RoofOutline): string {
  const [x, y] = o.points[o.against!], [x1, y1] = o.points[(o.against! + 1) % o.points.length], dx = x1 - x, dy = y1 - y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 's' : 'n') : dy > 0 ? 'e' : 'w';
}

export function roofShapes(house: House): RoofShape[] {
  return house.site.roofs.flatMap((roof, i) => {
    const info = roofInfo(house, i);
    if (!info) return [];
    const on = house.floors.find((f) => f.id === info.floor);
    const lines = roofWire(roof, info, 0, roof.joins && roof.type === 'hip' ? joinedEnds(house, i) : undefined).map((l) => l.map(([x, y]) => [x, y] as P));
    if (roof.parapet) lines.push(...parapetLines(house, roof).map((l) => l.map(([x, y]) => [x, y] as P)));   // its inside (#881)
    const all = lines.flat();
    const outline: Box = [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))];
    const [x0, y0, x1, y1] = info.rect, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const ends: Record<string, P> = { n: [mx, y1], s: [mx, y0], e: [x1, my], w: [x0, my] };
    const falls: [P, P][] = [];
    const down = (from: P, to: P) => falls.push([[from[0] + (to[0] - from[0]) * 0.25, from[1] + (to[1] - from[1]) * 0.25], [from[0] + (to[0] - from[0]) * 0.8, from[1] + (to[1] - from[1]) * 0.8]]);
    if (roof.type === 'shed') {
      const low = roof.low ?? 's';
      down(ends[{ n: 's', s: 'n', e: 'w', w: 'e' }[low]]!, ends[low]!);
    } else if (roof.type !== 'flat') {
      const taken = roof.outline?.against === undefined ? null : awaySide(roof.outline);
      // a gable's slopes fall from the ridge, wherever it lies (off centre: #887)
      const rc = roof.type === 'gable' ? ridgeAcross(roof, info.rect, info.axis) : null, from: P = rc === null ? [mx, my] : info.axis === 'x' ? [mx, rc] : [rc, my];
      for (const side of roof.type === 'hip' || roof.type === 'half-hip' ? ['n', 's', 'e', 'w'] : info.axis === 'x' ? ['n', 's'] : ['e', 'w']) if (side !== taken) down(from, ends[side]!);
    }
    const src = roof.src;                                  // its own place: a hidden roof before it is not in `house` (#872)
    const parts: RoofShape['parts'] = [];
    const along = (side: string) => {
      const { edge, inn } = slopeOf(roof, info.axis, info.rect, side as 's');
      const ax = side === 's' || side === 'n';
      return (u: number, v: number): P => (ax ? [u, edge + inn * v] : [edge + inn * v, u]);
    };
    (roof.windows ?? []).forEach((w, k) => {
      const at = along(w.side), cos = Math.cos((slopeOf(roof, info.axis, info.rect, w.side).pitch * Math.PI) / 180);   // each side its own (#887)
      parts.push({ src: `${src}.windows[${k}]`, kind: 'window', box: box(at(w.at - w.width / 2, w.up * cos), at(w.at + w.width / 2, (w.up + w.height) * cos)) });
    });
    (roof.dormers ?? []).forEach((d, k) => {
      const at = along(d.side);
      let end = d.setback + 1.2;
      try { end = Math.max(d.setback + 0.3, dormerFrame(d, roof, info.rect, info.eave, info.axis, null, 0.2).end(d.at)); } catch { /* one that does not fit: a plain mark */ }
      parts.push({ src: `${src}.dormers[${k}]`, kind: 'dormer', box: box(at(d.at - d.width / 2, d.setback), at(d.at + d.width / 2, end)) });
    });
    (roof.solar ?? []).forEach((p, k) => {
      const site = sitesOf(house).get(src), f = site && solarFrame(site, p);
      if (!f) return;
      const at = along(p.side), { w, h } = solarSize(p), lines: P[][] = [];
      for (let c = 1; c < p.columns; c++) { const u = f.uL + c * (w + SOLAR_GAP) - SOLAR_GAP / 2; lines.push([at(u, f.d0), at(u, f.d1)]); }
      for (let r = 1; r < p.rows; r++) { const d = f.d0 + (r * (h + SOLAR_GAP) - SOLAR_GAP / 2) / f.k; lines.push([at(f.uL, d), at(f.uR, d)]); }
      parts.push({ src: `${src}.solar[${k}]`, kind: 'solar', box: f.foot, lines });
    });
    if (roof.chimney) {
      const [cx, cy] = roof.chimney.at, [w, h] = roof.chimney.size ?? [0.6, 0.6];
      parts.push({ src, kind: 'chimney', box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2] });
    }
    return [{ i, roof, info, lines, outline, ...(roof.outline ? { ring: eavesOf(roof.outline, roof.overhang) } : {}), falls, parts, height: (on?.z ?? 0) + info.eave, ...(on?.frame ? { frame: on.frame } : {}) }];
  });
}

/** The src of the dormer, roof window or roof under a plan point (the topmost roof), or null. `frame`: whose
 *  coordinates p is in (#603); only the roofs written in them can be taken. */
export function roofPick(house: House, p: P, frame?: SiteFrame, other?: (i: number) => boolean): string | null {
  const chimney = chimneyRoofPick(house, p, frame);       // one through the floors, over whatever roof (#859)
  if (chimney) return chimney;
  const shapes = roofShapes(house).filter((s) => frameKey(s) === frameKey({ frame }) && !other?.(roofIndexOfSrc(s.roof.src) ?? s.i)).sort((a, b) => b.height - a.height || area(a.outline) - area(b.outline));
  for (const s of shapes) for (const part of s.parts) if (inside(p, part.box)) return part.src;
  const hit = shapes.find((s) => (s.ring ? inPoly(p, s.ring) : inside(p, s.outline)));
  return hit ? hit.roof.src : null;
}

export const boxRing = ([x0, y0, x1, y1]: Box): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const n = (v: number) => Math.round(v * 1000) / 1000;
const path = (pts: P[], closed = false) => 'M' + pts.map(([x, y]) => `${n(x)} ${n(y)}`).join('L') + (closed ? 'Z' : '');

function arrow([a, b]: [P, P]): string {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  if (L < 0.05) return '';
  const ux = dx / L, uy = dy / L, s = Math.min(0.2, L / 2);
  return `<path d="${path([a, b])}" fill="none" stroke="#777" stroke-width=".025"/>`
    + `<path d="${path([b, [b[0] - ux * s - uy * s / 2, b[1] - uy * s + ux * s / 2], [b[0] - ux * s + uy * s / 2, b[1] - uy * s - ux * s / 2]], true)}" fill="#777"/>`;
}

/** A roof of another building, where it stands in the drawing's coordinates (#603). */
function put(s: RoofShape, frame: SiteFrame | undefined): string {
  const t = betweenFrames(s.frame, frame);
  return t && ` transform="${t}"`;
}

/** The roof plan: the floor below faint, the roofs over it (lower ones first). */
export function roofPlanSvg(house: House, below: Floor, other?: (i: number) => boolean): string {
  const out = roofShapes(house).sort((a, b) => a.height - b.height).map((s) => `<g data-roof="${s.i}"${other?.(roofIndexOfSrc(s.roof.src) ?? s.i) ? ' opacity=".3"' : ''}${put(s, below.frame)}>`
    + `<path d="${path(s.ring ?? boxRing(s.outline), true)}" fill="#b9a99a" fill-opacity=".35" stroke="none"/>`
    + s.lines.map((l) => `<path d="${path(l)}" fill="none" stroke="#4a4e52" stroke-width=".045" stroke-linejoin="round"/>`).join('')
    + s.falls.map(arrow).join('')
    + s.parts.map((p) => `<path data-roof-part="${p.kind}" d="${path(boxRing(p.box), true)}" fill="${p.kind === 'window' ? '#cfe3ee' : p.kind === 'chimney' ? '#8a6f63' : p.kind === 'solar' ? '#5c7391' : '#e9e2d8'}" stroke="#4a4e52" stroke-width=".035"/>`
      + (p.lines?.length ? `<path d="${p.lines.map((l) => path(l)).join('')}" fill="none" stroke="#e4eaf1" stroke-width=".03"/>` : '')).join('')
    + '</g>');
  return `<g opacity=".3">${planDrawing(below)}</g><g transform="scale(1 -1)">${out.join('')}${chimneyRoofSvg(house, below.frame)}</g>`;
}

/** The roofs as dashed outlines over the plan of the floor under them. */
export function roofOutlinesSvg(house: House, frame?: SiteFrame): string {
  const out = roofShapes(house).map((s) => `<path data-roof-outline="${s.i}"${put(s, frame)} d="${path(s.ring ?? boxRing(s.outline), true)}" fill="none" stroke="#6b6f73" stroke-width=".03" stroke-dasharray=".25 .15" pointer-events="none"/>`);
  return `<g transform="scale(1 -1)">${out.join('')}</g>`;
}
