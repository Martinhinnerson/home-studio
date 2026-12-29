// The building round the home (#917) as triangles, from the plain data twin.json's site.within carries (geom/within.ts
// makes it from a house). Pure, no three.js: the viewer, the editor and the sun studies read the same shape.
//
// - Every storey is a solid of the outline; on the home's storeys the home's own walls and rooms are taken out of it.
// - Levels are kept apart, bottom up and the roof last, so a view that ends under a floor draws the first n of them and
//   lays the flat area `caps[n]` on top.
// - Everything lies in the home's metres (x east, y north, z up); faces are wound counter-clockwise seen from outside.
import { areaMinus, areaOf, ccw, inside, outline as edgesOf, type P } from './site-shape.ts';
import { offsetOutline } from './block.ts';
import { mainDirection, rightAngled } from '../core/map-fit.ts';

type V3 = [number, number, number];

/** twin.json site.within (viewer contract 1.18). */
export interface WithinData {
  outline: P[];
  /** what the building's foot goes down to: under the lowest ground along it */
  base: number;
  /** `top`: how high over z the home reaches in its storey, when what lies over it there is the building's */
  storeys: { z: number; h: number; home?: string[]; cut?: P[][]; top?: number; attic?: true }[];
  roof: { type: 'flat' | 'gable' | 'hip'; height: number; overhang: number; cut?: P[][] };
  windows: { spacing: number; width: number; height: number; sill: number; sides: Record<number, boolean> } | false;
  color: string;
}

export const KINDS = ['wall', 'plinth', 'roof', 'top', 'glass', 'frame'] as const;
export type Kind = typeof KINDS[number];
/** Triangles: positions x, y, z and one kind (an index in KINDS) per vertex. */
export interface Tris { pos: number[]; kind: number[] }
export interface WithinLevel { solid: Tris; panes: Tris; edges: number[] }
export interface WithinShape {
  /** the storeys bottom up (attic ones, that the building does not have, left out), then the roof */
  levels: WithinLevel[];
  z: number[];              // each level's foot; the roof's last
  /** the flat area on top when only the first n levels are drawn; only for the home's storeys and the one above them */
  caps: Map<number, number[]>;
  /** the home's storeys as levels: which floors stand on each */
  home: { level: number; floors: string[] }[];
}

/** How far under the home's floor the storey below ends, so the two never share a plane. */
const UNDER_HOME = 0.03;
const PARAPET = 0.35, PARAPET_WIDTH = 0.3;
/** The roof's thickness, and how far panes and their frames stand off the wall. */
const SHEET = 0.16, PANE = 0.018, FRAME = 0.009, FRAME_WIDTH = 0.07;

const empty = (): WithinLevel => ({ solid: { pos: [], kind: [] }, panes: { pos: [], kind: [] }, edges: [] });
function face(to: Tris, poly: V3[], kind: Kind): void {
  const k = KINDS.indexOf(kind);
  for (let i = 1; i + 1 < poly.length; i++) for (const p of [poly[0]!, poly[i]!, poly[i + 1]!]) { to.pos.push(p[0], p[1], p[2]); to.kind.push(k); }
}
const flat = (to: Tris, polys: P[][], z: number, kind: Kind, down = false): void => {
  for (const p of polys.flatMap(convexParts)) { face(to, (down ? [...p].reverse() : p).map(([x, y]): V3 => [x, y, z]), kind); }
};
/** An outline in convex pieces, each counter-clockwise. */
function convexParts(raw: P[]): P[][] {
  const p = ccw(raw), n = p.length;
  const convex = p.every((q, i) => { const a = p[(i + n - 1) % n]!, b = p[(i + 1) % n]!; return (q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0]) > -1e-9; });
  return convex ? [p] : areaMinus([p], []).map(ccw);
}
const upright = (to: Tris, a: P, b: P, z0: number, z1: number, kind: Kind): void => {
  if (z1 - z0 > 1e-4) face(to, [[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], kind);
};
const line = (to: number[], a: V3, b: V3): void => { to.push(...a, ...b); };
/** Slivers of a sweep: under a square centimetre. */
const solidOnly = (polys: P[][]): P[][] => polys.filter((p) => areaOf([p]) > 1e-4);

export interface Side { a: P; b: P; dir: P; out: P; length: number }
/** The outline's sides, numbered as in the file, each with its outward normal. */
export function sidesOf(outline: readonly P[]): Side[] {
  const turn = ccw(outline as P[]) === outline ? 1 : -1;
  return outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9, dir: P = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    return { a, b, dir, out: [dir[1] * turn, -dir[0] * turn], length };
  });
}
/** The stretches of a side where the storey has a wall, as [from, to] along it. */
function stretches(side: Side, edges: [P, P][]): [number, number][] {
  const on = (p: P) => Math.abs((p[0] - side.a[0]) * side.out[0] + (p[1] - side.a[1]) * side.out[1]) < 2e-3;
  const at = (p: P) => (p[0] - side.a[0]) * side.dir[0] + (p[1] - side.a[1]) * side.dir[1];
  const list = edges.filter(([a, b]) => on(a) && on(b)).map(([a, b]) => [Math.max(0, Math.min(at(a), at(b))), Math.min(side.length, Math.max(at(a), at(b)))] as [number, number]).filter(([a, b]) => b - a > 1e-3).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const s of list) { const last = out.at(-1); if (last && s[0] <= last[1] + 2e-3) last[1] = Math.max(last[1], s[1]); else out.push([...s]); }
  return out;
}

/** Where a side's windows go: their middles along it, evenly spread, whatever the home takes of it. */
export function windowsAlong(length: number, w: { spacing: number; width: number }): number[] {
  const step = Math.max(w.spacing, w.width + 0.3), room = length - w.width - 1;      // half a metre clear at both corners
  if (room < 0) return [];
  const n = Math.floor(room / step + 1e-6) + 1, first = (length - (n - 1) * step) / 2;
  return Array.from({ length: n }, (_, i) => first + i * step);
}

export function withinShape(d: WithinData): WithinShape {
  const outline = ccw(d.outline), sides = sidesOf(d.outline), real = d.storeys.filter((s) => !s.attic), last = real.length - 1;
  const region = real.map((s) => (s.cut?.length ? solidOnly(areaMinus([outline], s.cut)) : [outline]));
  const levels = real.map(empty), top = real[last]!.z + real[last]!.h, z = [...real.map((s) => s.z), top];
  const corners = sharpCorners(outline);
  real.forEach((s, i) => {
    const { solid, panes, edges } = levels[i]!, foot = i === 0 ? Math.min(d.base, s.z) : s.z, head = s.z + s.h, whole = !s.cut?.length;
    const parts = whole ? sides.map((e): [P, P] => (ccw(d.outline) === d.outline ? [e.a, e.b] : [e.b, e.a])) : edgesOf(region[i]!, region[i]!);
    for (const [a, b] of parts) {
      if (i === 0 && s.z - foot > 0.02) upright(solid, a, b, foot, s.z, 'plinth');
      upright(solid, a, b, s.z, head, 'wall');
    }
    // the floor of the opening and its lid: only where the storey next to it does not go on
    if (i > 0) {
      const cut = s.cut ?? [], had = real[i - 1]!.cut ?? [];
      if (cut.length) flat(levels[i - 1]!.solid, solidOnly(areaMinus(region[i - 1]!, region[i]!)), s.z - UNDER_HOME, 'top');
      if (had.length && !lidded(real[i - 1]!)) flat(solid, solidOnly(areaMinus(region[i]!, region[i - 1]!)), s.z, 'top', true);
    }
    // what is between the home's ceiling and this storey: part of this one, so the home stands open when it is not drawn
    if (i > 0) lid(levels[i]!, real[i - 1]!, outline, s.cut ?? []);
    for (const c of corners) if (whole || region[i]!.some((p) => p.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 2e-3))) line(edges, [c[0], c[1], foot], [c[0], c[1], head]);
    if (!whole) {
      // the edges of the opening in the facades
      for (const side of sides) for (const [u0, u1] of stretches(side, parts)) for (const u of [u0, u1]) if (u > 0.02 && u < side.length - 0.02) {
        const p: P = [side.a[0] + side.dir[0] * u, side.a[1] + side.dir[1] * u];
        line(edges, [...p, s.z], [...p, head]);
      }
      for (const side of sides) for (const [u0, u1] of gaps(stretches(side, parts), side.length)) for (const h of [s.z, head]) {
        const at = (u: number): V3 => [side.a[0] + side.dir[0] * u, side.a[1] + side.dir[1] * u, h];
        line(edges, at(u0), at(u1));
      }
    }
    if (d.windows) sides.forEach((side, k) => { if ((d.windows as { sides: Record<number, boolean> }).sides[k] !== false) windowsOn(panes, side, stretches(side, parts), s, d.windows as Exclude<WithinData['windows'], false>); });
  });
  if (d.base < real[0]!.z - 0.02) for (const e of sides) line(levels[0]!.edges, [...e.a, real[0]!.z], [...e.b, real[0]!.z]);

  const caps = new Map<number, number[]>(), home: WithinShape['home'] = [];
  const cap = (n: number, polys: P[][], at: number) => { const t: Tris = { pos: [], kind: [] }; flat(t, polys, at, 'top'); caps.set(n, t.pos); };
  real.forEach((s, i) => { if (s.home?.length) { cap(i, region[i]!, s.z); home.push({ level: i, floors: s.home }); } });
  const over = home.at(-1);
  if (over) cap(over.level + 1, region[over.level]!, z[over.level + 1]!);
  // the home's floors above the building's: they stand in its roof
  const attic = d.storeys.filter((s) => s.attic);
  attic.forEach((s) => home.push({ level: real.length, floors: s.home ?? [] }));
  if (attic.length) cap(real.length, solidOnly(areaMinus([outline], attic.flatMap((s) => s.cut ?? []))), top);

  const over1 = roofLevel(d, outline, top);
  lid(over1, real[last]!, outline, d.roof.cut ?? []);
  levels.push(over1);
  return { levels, z, caps, home };
}

const lidded = (s: WithinData['storeys'][number]): boolean => !!s.top && s.top <= s.h - 0.02;
/** The building over the home's ceiling, up to the next storey. */
function lid(to: WithinLevel, s: WithinData['storeys'][number], outline: P[], not: P[][]): void {
  if (!s.cut?.length || !lidded(s)) return;
  const around = solidOnly(areaMinus([outline], s.cut)), over = solidOnly(areaMinus([outline], [...around, ...not]));
  if (!over.length) return;
  for (const [a, b] of edgesOf(over, over)) upright(to.solid, a, b, s.z + s.top!, s.z + s.h, 'wall');
  flat(to.solid, over, s.z + s.top!, 'top', true);
}

const gaps = (list: [number, number][], length: number): [number, number][] => {
  const out: [number, number][] = [];
  let at = 0;
  for (const [a, b] of list) { if (a - at > 0.02) out.push([at, a]); at = b; }
  if (length - at > 0.02) out.push([at, length]);
  return out;
};
/** The outline's corners that turn enough to be drawn as an edge. */
const sharpCorners = (r: P[]): P[] => r.filter((p, i) => {
  const a = r[(i + r.length - 1) % r.length]!, b = r[(i + 1) % r.length]!;
  const u = Math.atan2(p[1] - a[1], p[0] - a[0]), v = Math.atan2(b[1] - p[1], b[0] - p[0]), t = Math.abs(((v - u) * 180 / Math.PI + 540) % 360 - 180);
  return t > 20;
});

function windowsOn(to: Tris, side: Side, walls: [number, number][], s: { z: number; h: number }, w: Exclude<WithinData['windows'], false>): void {
  const z0 = s.z + w.sill, z1 = Math.min(z0 + w.height, s.z + s.h - 0.25);
  if (z1 - z0 < 0.2) return;
  const quad = (u0: number, u1: number, a: number, b: number, off: number, kind: Kind) => {
    const at = (u: number): P => [side.a[0] + side.dir[0] * u + side.out[0] * off, side.a[1] + side.dir[1] * u + side.out[1] * off];
    const left = side.dir[0] * side.out[1] - side.dir[1] * side.out[0] < 0;          // the outside on the right: counter-clockwise as it runs
    upright(to, left ? at(u0) : at(u1), left ? at(u1) : at(u0), a, b, kind);
  };
  for (const u of windowsAlong(side.length, w)) {
    const u0 = u - w.width / 2, u1 = u + w.width / 2, f = FRAME_WIDTH;
    if (!walls.some(([a, b]) => u0 - f - 0.05 >= a && u1 + f + 0.05 <= b)) continue;   // the home is there, or no wall
    quad(u0 - f, u1 + f, z0 - f, z1 + f, FRAME, 'frame');
    quad(u0, u1, z0, z1, PANE, 'glass');
  }
}

// ---- the roof -------------------------------------------------------------------------------------

/** A roof's slopes (top faces, counter-clockwise from above) and its gable walls, over an outline. */
export interface RoofForm { slopes: V3[][]; gables: V3[][] }

function roofLevel(d: WithinData, outline: P[], z: number): WithinLevel {
  const out = empty(), { roof } = d, form = roof.type === 'flat' ? null : roofForm(outline, roof, z), cut = roof.cut ?? [];
  if (!form) {
    // flat, with a low parapet
    const inner = offsetOutline(outline, -PARAPET_WIDTH), fits = areaOf([inner]) < areaOf([outline]) && inner.every((p) => inside(p, outline)) && ccw(inner) === inner;
    flat(out.solid, cut.length ? solidOnly(areaMinus([outline], cut)) : [outline], z, 'roof');
    if (fits) outline.forEach((a, i) => {
      const j = (i + 1) % outline.length, b = outline[j]!, c = inner[i]!, e = inner[j]!, h = z + PARAPET;
      upright(out.solid, a, b, z, h, 'wall');
      upright(out.solid, e, c, z, h, 'wall');
      face(out.solid, [[...a, h], [...b, h], [...e, h], [...c, h]], 'roof');
      line(out.edges, [...a, h], [...b, h]);
    });
    else outline.forEach((a, i) => line(out.edges, [...a, z], [...outline[(i + 1) % outline.length]!, z]));
    if (fits) for (const c of sharpCorners(outline)) line(out.edges, [...c, z], [...c, z + PARAPET]);
    return out;
  }
  // the attic floor, so nobody looks up into the roof from the side of a wing
  flat(out.solid, cut.length ? solidOnly(areaMinus([outline], cut)) : [outline], z, 'top', true);
  for (const g of form.gables) {
    for (const p of cut.length ? cutUpright(g, cut) : [g]) face(out.solid, p, 'wall');
  }
  for (const s of form.slopes) {
    const lift = planeOf(s), plan = s.map(([x, y]): P => [x, y]);
    const parts = cut.length ? solidOnly(areaMinus([ccw(plan)], cut)).map(ccw) : [ccw(plan)];
    for (const p of parts) {
      face(out.solid, p.map(([x, y]): V3 => [x, y, lift(x, y)]), 'roof');
      face(out.solid, [...p].reverse().map(([x, y]): V3 => [x, y, lift(x, y) - SHEET]), 'roof');
    }
    for (const [a, b] of edgesOf(parts, parts)) {
      const za = lift(...a), zb = lift(...b);
      face(out.solid, [[...a, za - SHEET], [...b, zb - SHEET], [...b, zb], [...a, za]], 'roof');
      line(out.edges, [...a, za], [...b, zb]);
    }
  }
  return out;
}
/** The height of a plane given by a face, over a point. */
function planeOf(f: V3[]): (x: number, y: number) => number {
  let n: V3 = [0, 0, 0];
  f.forEach((a, i) => { const b = f[(i + 1) % f.length]!; n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])]; });
  const o = f[0]!;
  return (x, y) => (Math.abs(n[2]) < 1e-9 ? o[2] : o[2] - (n[0] * (x - o[0]) + n[1] * (y - o[1])) / n[2]);
}
/** An upright face without the stretches that lie in `cut` (seen from above). */
function cutUpright(g: V3[], cut: P[][]): V3[][] {
  const o = g.reduce((m, p) => (p[2] < m[2] ? p : m)), far = g.reduce((m, p) => (Math.hypot(p[0] - o[0], p[1] - o[1]) > Math.hypot(m[0] - o[0], m[1] - o[1]) ? p : m));
  const l = Math.hypot(far[0] - o[0], far[1] - o[1]), dir: P = [(far[0] - o[0]) / l, (far[1] - o[1]) / l];
  const own = g.map((p): P => [(p[0] - o[0]) * dir[0] + (p[1] - o[1]) * dir[1], p[2]]);
  const at = (u: number): P => [o[0] + dir[0] * u, o[1] + dir[1] * u], n = Math.max(1, Math.round(l / 0.1)), inCut = (u: number) => cut.some((c) => inside(at(u), c));
  const strips: P[][] = [];
  for (let i = 0, from = -1; i <= n; i++) {
    const hit = i < n && inCut((i + 0.5) * l / n);
    if (hit && from < 0) from = i;
    if (!hit && from >= 0) { strips.push([[from * l / n, -1e4], [i * l / n, -1e4], [i * l / n, 1e4], [from * l / n, 1e4]]); from = -1; }
  }
  return solidOnly(areaMinus([ccw(own)], strips)).map((p) => p.map(([u, h]): V3 => [...at(u), h]));
}

/** A pitched roof over an outline: gables or hips over the rectangles a right-angled one is made of, the wings running
 *  into the main one; a hip over any other convex outline; null (flat) for the rest. */
export function roofForm(outline: P[], roof: { type: 'flat' | 'gable' | 'hip'; height: number; overhang: number }, z: number): RoofForm | null {
  if (rightAngled(outline)) {
    const t = mainDirection(outline), c = Math.cos(t), s = Math.sin(t), wings = wingsOf(outline.map(([x, y]): P => [x * c + y * s, -x * s + y * c]));
    if (wings.length) {
      const back = (p: V3): V3 => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]], form: RoofForm = { slopes: [], gables: [] };
      const slope = roof.height / (Math.min(wings[0]!.x1 - wings[0]!.x0, wings[0]!.y1 - wings[0]!.y0) / 2);
      for (const w of wings) { const f = over(w, roof, slope, z); form.slopes.push(...f.slopes.map((p) => p.map(back))); form.gables.push(...f.gables.map((p) => p.map(back))); }
      return form;
    }
  }
  return convexHip(outline, roof, z);
}

interface Wing { x0: number; y0: number; x1: number; y1: number; along: 'x' | 'y'; /** the ridge's ends that run into another roof */ into: [boolean, boolean] }
/** The rectangles of a right-angled outline (in its own axes), the largest first, together covering it. */
export function wingsOf(ring: P[]): Wing[] {
  const lines = (v: number[]) => { const out: number[] = []; for (const x of [...v].sort((a, b) => a - b)) if (!out.length || x - out.at(-1)! > 0.3) out.push(x); return out; };
  const xs = lines(ring.map((p) => p[0])), ys = lines(ring.map((p) => p[1])), nx = xs.length - 1, ny = ys.length - 1;
  if (nx < 1 || ny < 1 || nx * ny > 900) return [];
  const full = (i: number, j: number) => inside([(xs[i]! + xs[i + 1]!) / 2, (ys[j]! + ys[j + 1]!) / 2], ring);
  const cell = Array.from({ length: nx }, (_, i) => Array.from({ length: ny }, (_, j) => (full(i, j) ? 1 : 0) as number));
  const size = (i: number, j: number) => (xs[i + 1]! - xs[i]!) * (ys[j + 1]! - ys[j]!);
  const out: Wing[] = [];
  for (let round = 0; round < 12; round++) {
    let best: [number, number, number, number] | null = null, gain = 0, area = 0;
    for (let i0 = 0; i0 < nx; i0++) for (let j0 = 0; j0 < ny; j0++) for (let i1 = i0; i1 < nx; i1++) {
      for (let j1 = j0; j1 < ny; j1++) {
        let ok = true, g = 0, a = 0;
        for (let i = i0; ok && i <= i1; i++) for (let j = j0; j <= j1; j++) { if (!cell[i]![j]) { ok = false; break; } a += size(i, j); if (cell[i]![j] === 1) g += size(i, j); }
        if (!ok) break;
        if (g > gain + 1e-6 || (g > gain - 1e-6 && a > area + 1e-6)) { best = [i0, j0, i1, j1]; gain = g; area = a; }
      }
    }
    if (!best || gain < 1) break;
    const [i0, j0, i1, j1] = best;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) cell[i]![j] = 2;
    const w: Wing = { x0: xs[i0]!, y0: ys[j0]!, x1: xs[i1 + 1]!, y1: ys[j1 + 1]!, along: 'x', into: [false, false] };
    w.along = w.x1 - w.x0 >= w.y1 - w.y0 ? 'x' : 'y';
    for (const m of out) {
      // across the whole depth of an earlier one: it runs out from that one, and ends at its ridge
      const across = m.along === 'x' ? w.y0 <= m.y0 + 0.01 && w.y1 >= m.y1 - 0.01 && w.x0 < m.x1 - 0.01 && w.x1 > m.x0 + 0.01 : w.x0 <= m.x0 + 0.01 && w.x1 >= m.x1 - 0.01 && w.y0 < m.y1 - 0.01 && w.y1 > m.y0 + 0.01;
      if (!across) continue;
      w.along = m.along === 'x' ? 'y' : 'x';
      if (w.along === 'y') { const r = (m.y0 + m.y1) / 2; if (w.y0 >= m.y0 - 0.01) { w.y0 = r; w.into[0] = true; } else if (w.y1 <= m.y1 + 0.01) { w.y1 = r; w.into[1] = true; } }
      else { const r = (m.x0 + m.x1) / 2; if (w.x0 >= m.x0 - 0.01) { w.x0 = r; w.into[0] = true; } else if (w.x1 <= m.x1 + 0.01) { w.x1 = r; w.into[1] = true; } }
      break;
    }
    out.push(w);
  }
  return out;
}
function over(w: Wing, roof: { type: string; height: number; overhang: number }, slope: number, z: number): RoofForm {
  const flip = w.along === 'y', [a0, a1, b0, b1] = flip ? [w.y0, w.y1, w.x0, w.x1] : [w.x0, w.x1, w.y0, w.y1];
  const half = (b1 - b0) / 2, mid = (b0 + b1) / 2, rise = Math.min(roof.height, half * slope), k = rise / half, o = roof.overhang, up = z + SHEET;
  const at = (a: number, b: number, h: number): V3 => (flip ? [b, a, h] : [a, b, h]);
  const turned = (p: V3[]): V3[] => (flip ? [...p].reverse() : p);           // the other axis first turns a face round
  const eave = up - o * k, ridge = up + rise, hip = roof.type === 'hip';
  const p0 = a0 - (w.into[0] ? 0 : o), p1 = a1 + (w.into[1] ? 0 : o), run = Math.min(half + o, (p1 - p0) / 2);
  const r0 = hip && !w.into[0] ? p0 + run : p0, r1 = hip && !w.into[1] ? p1 - run : p1;
  const slopes = [
    turned([at(p0, b0 - o, eave), at(p1, b0 - o, eave), at(r1, mid, ridge), at(r0, mid, ridge)]),
    turned([at(p1, b1 + o, eave), at(p0, b1 + o, eave), at(r0, mid, ridge), at(r1, mid, ridge)]),
  ];
  const gables: V3[][] = [];
  if (hip && !w.into[0]) slopes.push(turned([at(p0, b1 + o, eave), at(p0, b0 - o, eave), at(r0, mid, ridge)]));
  if (hip && !w.into[1]) slopes.push(turned([at(p1, b0 - o, eave), at(p1, b1 + o, eave), at(r1, mid, ridge)]));
  if (!hip && !w.into[0]) gables.push(turned([at(a0, b1, z), at(a0, b0, z), at(a0, mid, z + rise)]));
  if (!hip && !w.into[1]) gables.push(turned([at(a1, b0, z), at(a1, b1, z), at(a1, mid, z + rise)]));
  return { slopes, gables };
}
/** A hip over a convex outline: each side's slope is where that side is the nearest. */
function convexHip(outline: P[], roof: { height: number; overhang: number }, z: number): RoofForm | null {
  const n = outline.length, turnsLeft = outline.every((p, i) => { const a = outline[(i + n - 1) % n]!, b = outline[(i + 1) % n]!; return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) > -1e-6; });
  if (!turnsLeft) return null;
  const ring = offsetOutline(outline, roof.overhang), sides = sidesOf(ring);
  const inward = (s: Side, p: P) => -((p[0] - s.a[0]) * s.out[0] + (p[1] - s.a[1]) * s.out[1]);
  const faces = sides.map((s, i) => {
    let poly: P[] = ring;
    sides.forEach((q, j) => { if (j !== i) poly = clip(poly, (p) => inward(q, p) - inward(s, p)); });
    return { poly, s };
  }).filter((f) => f.poly.length >= 3);
  const deep = Math.max(...faces.flatMap((f) => f.poly.map((p) => inward(f.s, p)))), k = roof.height / Math.max(0.1, deep - roof.overhang), low = z + SHEET - roof.overhang * k;
  return { slopes: faces.map((f) => f.poly.map((p): V3 => [...p, low + inward(f.s, p) * k])), gables: [] };
}
/** The part of a convex polygon where `f` is 0 or more. */
function clip(poly: P[], f: (p: P) => number): P[] {
  const out: P[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!, u = f(a), v = f(b);
    if (u >= -1e-9) out.push(a);
    if ((u > 1e-9 && v < -1e-9) || (u < -1e-9 && v > 1e-9)) { const t = u / (u - v); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  });
  return out;
}

// ---- the sun --------------------------------------------------------------------------------------

/** Whether something of the building stands in the way of a ray from `o` along `d`. */
export function withinBlocks(d: WithinData): (o: V3, v: V3) => boolean {
  const { levels } = withinShape(d), tri: number[] = levels.flatMap((l) => l.solid.pos);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i++) { const k = i % 3; lo[k] = Math.min(lo[k]!, tri[i]!); hi[k] = Math.max(hi[k]!, tri[i]!); }
  return (o, v) => {
    let t0 = 0, t1 = Infinity;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(v[k]!) < 1e-12) { if (o[k]! < lo[k]! || o[k]! > hi[k]!) return false; continue; }
      const a = (lo[k]! - o[k]!) / v[k]!, b = (hi[k]! - o[k]!) / v[k]!;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) return false;
    }
    for (let i = 0; i < tri.length; i += 9) {
      const ax = tri[i]!, ay = tri[i + 1]!, az = tri[i + 2]!, ex = tri[i + 3]! - ax, ey = tri[i + 4]! - ay, ez = tri[i + 5]! - az, fx = tri[i + 6]! - ax, fy = tri[i + 7]! - ay, fz = tri[i + 8]! - az;
      const px = v[1] * fz - v[2] * fy, py = v[2] * fx - v[0] * fz, pz = v[0] * fy - v[1] * fx, det = ex * px + ey * py + ez * pz;
      if (Math.abs(det) < 1e-12) continue;
      const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, w = (v[0] * qx + v[1] * qy + v[2] * qz) / det;
      if (w < 0 || u + w > 1) continue;
      if ((fx * qx + fy * qy + fz * qz) / det > 0.01) return true;
    }
    return false;
  };
}
