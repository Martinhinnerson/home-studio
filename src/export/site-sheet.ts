// The detached buildings on the site plan's sheet (#721): each one's name at a size that can be read, its outside
// measures, and the shortest distance to the property line and to the nearest building. Measured from the outside of
// the outer walls (not the eaves), as the main house's own dimensions are. Pure; lays out in sheet millimetres.

import type { House, P2, Rect } from '../core/spec.ts';
import { distPointSeg, houseFootprints, inRing } from '../geom/setbacks.ts';

export interface Span { a: P2; b: P2; length: number }
export interface SiteBuilding {
  /** null: the main house */
  building: string | null;
  poly: P2[];
  /** its outer box, turned as it stands: four corners */
  box: [P2, P2, P2, P2];
  width: number; depth: number;
  toLine: Span | null;
  toBuilding: (Span & { building: string | null }) | null;
}

const nearest = (p: P2, a: P2, b: P2): P2 => {
  const dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy, t = q ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / q)) : 0;
  return [a[0] + dx * t, a[1] + dy * t];
};
/** The shortest line from outline `p` to outline `q`: from a corner of one to an edge of the other. */
function shortest(p: P2[], q: P2[]): Span {
  let best: Span = { a: p[0]!, b: q[0]!, length: Infinity };
  const from = (us: P2[], them: P2[], swap: boolean) => {
    for (const v of us) them.forEach((a, i) => {
      const b = them[(i + 1) % them.length]!, d = distPointSeg(v, a, b);
      if (d < best.length - 1e-6) { const n = nearest(v, a, b); best = swap ? { a: n, b: v, length: d } : { a: v, b: n, length: d }; }
    });
  };
  from(p, q, false); from(q, p, true);
  // two sides that run alongside each other: from a third along the side, clear of the corner
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length]!, v: P2 = [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3];
    q.forEach((c, j) => { const e = q[(j + 1) % q.length]!, d = distPointSeg(v, c, e); if (d <= best.length + 1e-6) best = { a: v, b: nearest(v, c, e), length: d }; });
  });
  return best;
}

/** The property line: the parcel's outline, else the plot's edge. */
export function propertyLine(house: House): P2[] {
  if (house.site.parcel) return house.site.parcel.outline as P2[];
  const [x0, y0, x1, y1] = house.site.plot;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

export function siteBuildings(house: House): SiteBuilding[] {
  const line = propertyLine(house), all = houseFootprints(house).filter((f) => f.poly);
  return all.map((f) => {
    const poly = f.poly!;
    // turned as its longest side
    let u: P2 = [1, 0], long = 0;
    poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > long + 1e-6) { long = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } });
    if (Math.abs(u[0]) < Math.abs(u[1])) u = [u[1], -u[0]];
    if (u[0] < 0) u = [-u[0], -u[1]];
    const v: P2 = [-u[1], u[0]], us = poly.map((p) => p[0] * u[0] + p[1] * u[1]), vs = poly.map((p) => p[0] * v[0] + p[1] * v[1]);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)], at = (s: number, t: number): P2 => [u[0] * s + v[0] * t, u[1] * s + v[1] * t];
    const inside = poly.every((p) => inRing(p, line)), toLine = inside ? shortest(poly, line) : null;
    const others = all.filter((o) => o !== f && !o.poly!.some((p) => inRing(p, poly)) && !poly.some((p) => inRing(p, o.poly!))).map((o) => ({ ...shortest(poly, o.poly!), building: o.building }));
    return { building: f.building, poly, box: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], width: u1 - u0, depth: v1 - v0,
      toLine, toBuilding: others.length ? others.reduce((a, b) => (b.length < a.length ? b : a)) : null };
  });
}

type P = [number, number];
export interface SiteLabel { at: P; text: string; size: number; rot?: number; box: Rect; building: string; kind: 'name' | 'size' | 'line' | 'building'; length?: number }
export interface SiteLine { from: P; to: P; building: string; kind: 'size' | 'line' | 'building' | 'leader' }
export interface SiteLayout { labels: SiteLabel[]; lines: SiteLine[] }

/** Where the names and dimensions of the detached buildings go on the sheet. `wide`: a text's width in mm; `taken`:
 *  what is drawn already. A figure without a free place is left out; a name never is. */
export function siteLayout(house: House, o: { toSheet: (p: P) => P; size: number; wide: (text: string, size: number, bold?: boolean) => number; length: (m: number) => string; taken: Rect[]; dims: boolean; names: boolean }): SiteLayout {
  const all = siteBuildings(house), mine = all.filter((b) => b.building !== null), labels: SiteLabel[] = [], lines: SiteLine[] = [];
  const boxOf = (ps: P[]): Rect => [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
  const sheet = (ps: P2[]) => ps.map((p) => o.toSheet(p as P));
  const solid = all.map((b) => sheet(b.poly)), taken: Rect[] = [...o.taken];
  const over = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  /** Whether a box crosses a building's outline or lies in it. */
  const onBuilding = (r: Rect, ring: P[]) => {
    const c: P[] = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
    if (c.some((p) => inRing(p, ring)) || ring.some((p) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3])) return true;
    const cross = (a: P, b: P, p: P, q: P) => { const s = (u: P, v: P, w: P) => Math.sign((v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0])); return s(a, b, p) !== s(a, b, q) && s(p, q, a) !== s(p, q, b); };
    return c.some((p, i) => ring.some((q, j) => cross(p, c[(i + 1) % 4]!, q, ring[(j + 1) % ring.length]!)));
  };
  const free = (r: Rect, but: Rect[] = []) => !taken.some((t) => over(t, r) && !but.includes(t)) && !solid.some((ring) => onBuilding(r, ring));
  const alongLine = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  /** Boxes along a line, so that texts keep off it. */
  const strip = (a: P, b: P): Rect[] => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5)), out = Array.from({ length: n + 1 }, (_, i): Rect => { const p = alongLine(a, b, i / n); return [p[0] - .4, p[1] - .4, p[0] + .4, p[1] + .4]; });
    taken.push(...out);
    return out;
  };
  /** A figure over the line a-b, or beside its end where the line is shorter than the figure. */
  const figure = (a: P, b: P, text: string, own: Rect[] = []): { at: P; rot: number; box: Rect } | null => {
    const s = o.size * .9, len = Math.hypot(b[0] - a[0], b[1] - a[1]), w = o.wide(text, s) + .6;
    let [p, q] = a[0] > b[0] + 1e-6 || (Math.abs(a[0] - b[0]) < 1e-6 && a[1] < b[1]) ? [b, a] : [a, b];
    const c = (q[0] - p[0]) / (len || 1), n = (q[1] - p[1]) / (len || 1), rot = Math.atan2(n, c) * 180 / Math.PI;
    let first: { at: P; rot: number; box: Rect } | null = null;
    for (const t of len >= w ? [.5, .3, .7, .15, .85] : [.5 + (len / 2 + w / 2 + .8) / (len || 1), .5 - (len / 2 + w / 2 + .8) / (len || 1), .5]) for (const up of [-.7, s * .75 + .7]) {
      const m = alongLine(p, q, t), at: P = [m[0] - n * up, m[1] + c * up];
      const corner = (x: number, y: number): P => [at[0] + c * x - n * y, at[1] + n * x + c * y];
      const box = boxOf([corner(-w / 2, -s * .75), corner(w / 2, -s * .75), corner(w / 2, .1), corner(-w / 2, .1)]);
      const got = { at, rot, box };
      if (free(box, own)) return got;
      first ??= got;
    }
    return first && !taken.some((t) => over(t, first!.box) && !own.includes(t)) ? first : null;
  };

  // to the property line and to the nearest building: the lines first, so that names and sizes keep off them
  const spans: { a: P; e: P; own: Rect[]; building: string; kind: 'line' | 'building'; length: number }[] = [];
  if (o.dims) {
    const pairs = new Set<string>();
    for (const b of mine) for (const [kind, span, other] of [['line', b.toLine, undefined], ['building', b.toBuilding, b.toBuilding?.building]] as const) {
      if (!span || span.length < 0.05) continue;
      if (kind === 'building') { const key = JSON.stringify([b.building, other].map(String).sort()); if (pairs.has(key)) continue; pairs.add(key); }
      const a = o.toSheet(span.a as P), e = o.toSheet(span.b as P);
      spans.push({ a, e, own: strip(a, e), building: b.building!, kind, length: span.length });
    }
  }

  if (o.dims) for (const b of mine) {
    const name = b.building!, box = sheet(b.box), mid: P = [(box[0]![0] + box[2]![0]) / 2, (box[0]![1] + box[2]![1]) / 2];
    // the width and the depth outside the wall, each on the side with room for it
    for (const [sides, length] of [[[[0, 1], [3, 2]], b.width], [[[0, 3], [1, 2]], b.depth]] as [[number, number][], number][]) {
      const text = o.length(length);
      const tries = sides.flatMap(([i, j]) => [2.4, 4.8].map((off) => {
        const m = alongLine(box[i]!, box[j]!, .5), l = Math.hypot(m[0] - mid[0], m[1] - mid[1]) || 1, d: P = [(m[0] - mid[0]) / l * off, (m[1] - mid[1]) / l * off];
        const a: P = [box[i]![0] + d[0], box[i]![1] + d[1]], e: P = [box[j]![0] + d[0], box[j]![1] + d[1]], fig = figure(a, e, text);
        const hit = solid.some((ring) => onBuilding(boxOf([a, e]), ring) && ring.length > 2 && [0, .25, .5, .75, 1].some((t) => inRing(alongLine(a, e, t), ring))) || [0, .25, .5, .75, 1].some((t) => { const p = alongLine(a, e, t); return taken.some((r) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3]); });
        return { a, e, fig, bad: (fig ? free(fig.box) ? 0 : 1 : 2) + (hit ? 2 : 0) };
      }));
      const best = tries.reduce((x, y) => (y.bad < x.bad ? y : x));
      if (!best.fig || best.bad >= 3) continue;
      lines.push({ from: best.a, to: best.e, building: name, kind: 'size' });
      labels.push({ ...best.fig, text, size: o.size * .9, building: name, kind: 'size', length });
      taken.push(best.fig.box); strip(best.a, best.e);
    }
  }
  // the names: inside where they fit, else beside the building with a short line to it
  if (o.names) for (const b of mine) {
    const name = b.building!, ring = sheet(b.poly), r = boxOf(ring), c: P = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], s = o.size, w = o.wide(name, s, true) + .8;
    const at = (x: number, y: number): Rect => [x - w / 2, y - s, x + w / 2, y + s * .35];
    const inside = at(c[0], c[1] + s * .35), corners: P[] = [[inside[0], inside[1]], [inside[2], inside[1]], [inside[2], inside[3]], [inside[0], inside[3]]];
    let spot: P = [c[0], c[1] + s * .35], leader = false;
    if (!corners.every((p) => inRing(p, ring)) || taken.some((t) => over(t, inside))) {
      const spots: P[] = [0, 3, 6, 9].flatMap((k): P[] => [[c[0], r[1] - .8 - k], [c[0], r[3] + s + .6 + k], [r[2] + w / 2 + .8 + k, c[1]], [r[0] - w / 2 - .8 - k, c[1]], [r[2] + w / 2 + k, r[1] - .8 - k], [r[0] - w / 2 - k, r[3] + s + k]]);
      const got = spots.find((p) => free(at(...p)));
      if (got) { spot = got; const q = at(...got); leader = q[0] - r[2] > 1.6 || r[0] - q[2] > 1.6 || q[1] - r[3] > 1.6 || r[1] - q[3] > 1.6; }
    }
    const box = at(...spot);
    if (leader) {
      const x = Math.max(box[0], Math.min(box[2], c[0])), y = c[1] < box[1] ? box[1] : c[1] > box[3] ? box[3] : (box[1] + box[3]) / 2, from: P = [x, y];
      lines.push({ from: c[1] >= box[1] && c[1] <= box[3] ? [c[0] < box[0] ? box[0] : box[2], y] : from, to: c, building: name, kind: 'leader' });
    }
    labels.push({ at: spot, text: name, size: s, box, building: name, kind: 'name' });
    taken.push(box);
  }
  for (const { a, e, own, building, kind, length } of spans) {
    const text = o.length(length), fig = figure(a, e, text, own);
    if (!fig) continue;
    lines.push({ from: a, to: e, building, kind });
    labels.push({ ...fig, text, size: o.size * .9, building, kind, length });
    taken.push(fig.box);
  }
  return { labels, lines };
}
