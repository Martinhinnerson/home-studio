// A measured section (A8, #221): a vertical cut along a line in plan (house.sections, or one given on the
// command line), on a sheet at a standard scale like the plan drawings. What the cut passes through is drawn
// heavy and hatched: the earth under the ground line, the ramps, the floor slabs, the walls (a wall cut in a
// window or door shows the parts under the sill and over the head) and the roof. Walls past the cut, up to
// the cut's depth, are drawn thin with their openings. Level marks (each floor, ceiling, ridge) on the right,
// a height chain on the left and the cut walls' positions along the bottom. Pure.

import type { Floor, House, P2, Ramp, Wall } from '../core/spec.ts';
import type { SectionCut } from '../core/sections.ts';
import { wallAxis } from '../core/electrical.ts';
import { slabUnder, buildupTotal } from '../core/buildup.ts';
import { resolveOpening } from '../geom/openings.ts';
import { roofFaces } from '../geom/roof.ts';
import { siteSurface } from '../geom/cut-fill.ts';
import type { DrawingScale, Orientation, SheetSize, Units } from './drawing.ts';
import { CUT_FILL, EARTH, INK, Ink, LW, THIN, esc, f2, frame, levelText, place, placeBare, slug, svgDoc, type Pt } from './sheet.ts';

export interface SectionOptions {
  sheet?: SheetSize;         // default A3
  scale?: DrawingScale;      // default: the most detailed standard scale that fits
  orientation?: Orientation;
  title?: string;            // default the house's name
  date?: Date | string;
  units?: Units;             // default mm
  note?: string;
  bare?: boolean;           // only the drawing at `scale` (required), no frame or title block (#230)
}
/** Something the cut passes through: metres along the cut (s, from `from`) and absolute heights (z). */
export interface SectionPiece { kind: 'wall' | 'slab' | 'roof' | 'ramp-wall'; id: string; floor?: string; s0: number; s1: number; z0: number; z1: number }
export interface SectionDrawing {
  svg: string; width: number; height: number; sheet: SheetSize; orientation: Orientation; scale: DrawingScale;
  title: string; name: string; fileName: string; cut: SectionCut;
  pieces: SectionPiece[];
  /** Walls seen past the cut: their id and distance from it. */
  beyond: { id: string; floor: string; distance: number }[];
  /** The ground line where it is drawn, [s, z]. */
  ground: [number, number][];
  ramps: { id: string; points: [number, number][] }[];
  levels: { label: string; z: number }[];
  notes: string[];
  /** [s, z] to sheet millimetres. */
  toSheet(s: number, z: number): Pt;
}

type Iv = [number, number];
const EPS = 1e-9;

/** The part of segment a-b inside a convex polygon, as fractions [t0, t1], or null. */
export function clipConvex(a: P2, b: P2, poly: P2[]): Iv | null {
  let t0 = 0, t1 = 1;
  const d: P2 = [b[0] - a[0], b[1] - a[1]];
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; area += p[0] * q[1] - q[0] * p[1]; }
  const sgn = area >= 0 ? 1 : -1;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    // inside: cross(q - p, x - p) * sgn >= 0
    const ex = q[0] - p[0], ey = q[1] - p[1];
    const num = sgn * (ex * (a[1] - p[1]) - ey * (a[0] - p[0])), den = sgn * (ex * d[1] - ey * d[0]);
    if (Math.abs(den) < EPS) { if (num < 0) return null; continue; }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return t1 - t0 > 1e-7 ? [t0, t1] : null;
}

function inPoly(p: P2, pts: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The parts of segment a-b inside any polygon (not necessarily convex), as fractions. */
export function clipAny(a: P2, b: P2, poly: P2[]): Iv[] {
  const ts = [0, 1];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const rx = b[0] - a[0], ry = b[1] - a[1], sx = q[0] - p[0], sy = q[1] - p[1], den = rx * sy - ry * sx;
    if (Math.abs(den) < EPS) continue;
    const t = ((p[0] - a[0]) * sy - (p[1] - a[1]) * sx) / den, u = ((p[0] - a[0]) * ry - (p[1] - a[1]) * rx) / den;
    if (t > 0 && t < 1 && u >= -EPS && u <= 1 + EPS) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: Iv[] = [];
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] - ts[i - 1] < 1e-7) continue;
    const m = (ts[i] + ts[i - 1]) / 2;
    if (inPoly([a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m], poly)) out.push([ts[i - 1], ts[i]]);
  }
  return merge(out, 1e-6);
}

function merge(ivs: Iv[], gap: number): Iv[] {
  const s = [...ivs].sort((p, q) => p[0] - q[0]), out: Iv[] = [];
  for (const iv of s) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1] + gap) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

const rectPoly = (r: readonly number[]): P2[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];

export function wallPoly(w: Wall): P2[] {
  const { origin: o, u, length, thickness: t } = wallAxis(w), n: P2 = [-u[1] * t / 2, u[0] * t / 2];
  return [[o[0] - n[0], o[1] - n[1]], [o[0] + u[0] * length - n[0], o[1] + u[1] * length - n[1]],
    [o[0] + u[0] * length + n[0], o[1] + u[1] * length + n[1]], [o[0] + n[0], o[1] + n[1]]];
}
/** A point's coordinate on a wall's opening axis (x on an east-west wall, y on a north-south one, u on an angled one). */
function axisCoord(w: Wall, p: P2): number {
  if (w.angle != null) { const { origin: o, u } = wallAxis(w); return (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1]; }
  return w.horiz ? p[0] : p[1];
}
/** The plan point of an opening axis coordinate on the wall's centre line. */
function axisPoint(w: Wall, c: number): P2 {
  const { origin: o, u } = wallAxis(w);
  if (w.angle != null) return [o[0] + u[0] * c, o[1] + u[1] * c];
  return w.horiz ? [c, o[1]] : [o[0], c];
}

const stackKey = (f: Floor) => f.building ?? '';

export function sectionSvg(house: House, cut: SectionCut, opts: SectionOptions = {}): SectionDrawing {
  const A = cut.from, B = cut.to, L = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const dir: P2 = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
  const lookN: P2 = cut.look === 'left' ? [-dir[1], dir[0]] : [dir[1], -dir[0]];
  const at = (s: number): P2 => [A[0] + dir[0] * s, A[1] + dir[1] * s];
  const sOf = (p: P2) => (p[0] - A[0]) * dir[0] + (p[1] - A[1]) * dir[1];
  const dOf = (p: P2) => (p[0] - A[0]) * lookN[0] + (p[1] - A[1]) * lookN[1];
  const notes = new Set<string>();
  const pieces: SectionPiece[] = [];
  const openingsCut: { s0: number; s1: number; z0: number; z1: number; kind: string }[] = [];
  const floorIvs = new Map<Floor, Iv[]>();

  // --- walls and slabs, floor by floor ---
  for (const f of house.floors) {
    const ivs: Iv[] = [];
    for (const w of f.walls) {
      const t = clipConvex(A, B, wallPoly(w));
      if (!t) continue;
      const s0 = t[0] * L, s1 = t[1] * L;
      ivs.push([s0, s1]);
      const top = w.top ?? f.height;
      const c = axisCoord(w, at((s0 + s1) / 2));
      const op = w.ops.find((o) => c > Math.min(o.a, o.b) + 1e-6 && c < Math.max(o.a, o.b) - 1e-6);
      const spans: Iv[] = [];
      if (op) {
        const r = resolveOpening(op, f);
        if (r.sill > 1e-6) spans.push([0, r.sill]);
        if (r.head < top - 1e-6) spans.push([r.head, top]);
        openingsCut.push({ s0, s1, z0: f.z + r.sill, z1: f.z + Math.min(r.head, top), kind: op.kind });
      } else spans.push([0, top]);
      for (const [z0, z1] of spans) pieces.push({ kind: 'wall', id: w.src, floor: f.id, s0, s1, z0: f.z + z0, z1: f.z + z1 });
    }
    for (const r of f.rooms) {
      const polys = r.points ? [r.points as P2[]] : r.rects.map(rectPoly);
      for (const p of polys) for (const [t0, t1] of clipAny(A, B, p)) ivs.push([t0 * L, t1 * L]);
    }
    floorIvs.set(f, merge(ivs, 0.02));
  }
  const lowest = new Map<string, Floor>();
  for (const f of house.floors) { const k = stackKey(f), m = lowest.get(k); if (!m || f.z < m.z) lowest.set(k, f); }
  const slabBottom = new Map<Floor, number>();
  for (const f of house.floors) {
    const ivs = floorIvs.get(f)!;
    if (!ivs.length) continue;
    const under = slabUnder(house, f);
    let t = under ? under.thickness : f.buildup?.length ? buildupTotal(f.buildup) : 0.15;
    if (!under && !f.buildup?.length) notes.add('ground slab 150 nominal');
    if (t < 0.01) t = 0.01;
    slabBottom.set(f, f.z - t);
    for (const [s0, s1] of ivs) pieces.push({ kind: 'slab', id: `${f.id}.slab`, floor: f.id, s0, s1, z0: f.z - t, z1: f.z });
  }
  const topOfStack = new Set<Floor>();
  for (const f of house.floors) if (!house.floors.some((o) => o !== f && stackKey(o) === stackKey(f) && o.z > f.z + 1e-6)) topOfStack.add(f);
  if (house.floors.some((f) => f.stairs.length && floorIvs.get(f)?.length)) notes.add('stairs not drawn');
  if (house.floors.some((f) => f.ceiling != null && floorIvs.get(f)?.length)) notes.add('sloped ceilings drawn flat');

  // --- roofs: each face's slab along the cut ---
  let ridge = -Infinity;
  for (const face of roofFaces(house)) {
    const t = clipConvex(A, B, face.poly as P2[]);
    if (!t) continue;
    const { a, b, c } = face.plane, dz = 0.12 * Math.hypot(1, a, b);
    const s0 = t[0] * L, s1 = t[1] * L, p0 = at(s0), p1 = at(s1);
    const z0 = a * p0[0] + b * p0[1] + c, z1 = a * p1[0] + b * p1[1] + c;
    pieces.push({ kind: 'roof', id: 'roof', s0, s1, z0: Math.min(z0, z1), z1: Math.max(z0, z1) + dz });
    (pieces[pieces.length - 1] as any).ends = [z0, z1, dz];
    ridge = Math.max(ridge, z0 + dz, z1 + dz);
  }

  const surf = siteSurface(house.site);
  const ground = (s: number) => { const p = at(s); return surf(p[0], p[1]); };

  // --- ramps: the surface and the retaining walls ---
  const grade = house.site.grade;
  const rampLines: { id: string; points: [number, number][] }[] = [];
  const rampIvs: { s0: number; s1: number; z: (s: number) => number }[] = [];
  for (const r of house.site.ramps ?? []) rampOnCut(r);
  function rampOnCut(r: Ramp) {
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < r.points.length; i++) {
      const p = r.points[i], q = r.points[i + 1], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-6) continue;
      const u: P2 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len], n: P2 = [-u[1], u[0]];
      const strip = (o0: number, o1: number): P2[] => [[p[0] + n[0] * o0, p[1] + n[1] * o0], [q[0] + n[0] * o0, q[1] + n[1] * o0], [q[0] + n[0] * o1, q[1] + n[1] * o1], [p[0] + n[0] * o1, p[1] + n[1] * o1]];
      const zAt = (s: number) => {
        const x = at(s), k = Math.min(1, Math.max(0, ((x[0] - p[0]) * u[0] + (x[1] - p[1]) * u[1]) / len));
        return grade + r.levels[i] + (r.levels[i + 1] - r.levels[i]) * k;
      };
      const t = clipConvex(A, B, strip(-r.width / 2, r.width / 2));
      if (t) {
        rampIvs.push({ s0: t[0] * L, s1: t[1] * L, z: zAt });
        for (const k of [0, .25, .5, .75, 1]) { const s = (t[0] + (t[1] - t[0]) * k) * L; pts.push([s, zAt(s)]); }
      }
      const wl = r.walls;
      if (wl) for (const side of wl.sides === 'both' ? [1, -1] : wl.sides === 'left' ? [1] : [-1]) {
        const o0 = side * r.width / 2, o1 = side * (r.width / 2 + wl.thickness);
        const tw = clipConvex(A, B, strip(Math.min(o0, o1), Math.max(o0, o1)));
        if (!tw) continue;
        const s0 = tw[0] * L, s1 = tw[1] * L, sm = (s0 + s1) / 2, zs = zAt(sm), g = ground(sm);
        pieces.push({ kind: 'ramp-wall', id: r.uid, s0, s1, z0: Math.min(zs, g) - 0.3, z1: Math.max(zs, g) + wl.height });
      }
    }
    if (pts.length) rampLines.push({ id: r.uid, points: pts.sort((p, q) => p[0] - q[0]) });
  }

  // --- the ground: the terrain, except under the buildings and the ramps ---
  const foot: Iv[] = merge([...lowest.values()].flatMap((f) => floorIvs.get(f) ?? []), 0.02);
  const footBottom = (s: number) => {
    let z = Infinity;
    for (const f of lowest.values()) if ((floorIvs.get(f) ?? []).some(([a, b]) => s >= a - 1e-6 && s <= b + 1e-6)) z = Math.min(z, slabBottom.get(f) ?? f.z);
    return z;
  };
  const N = Math.max(2, Math.ceil(L / 0.05));
  const samples = new Set<number>();
  for (let i = 0; i <= N; i++) samples.add(L * i / N);
  for (const [a, b] of foot) { samples.add(a); samples.add(b); }
  for (const r of rampIvs) { samples.add(r.s0); samples.add(r.s1); }
  const ss = [...samples].filter((s) => s >= 0 && s <= L).sort((p, q) => p - q);
  const inside = (s: number, ivs: { s0: number; s1: number }[]) => ivs.some((iv) => s > iv.s0 + 1e-6 && s < iv.s1 - 1e-6);
  const footIv = foot.map(([s0, s1]) => ({ s0, s1 }));
  const groundRuns: [number, number][][] = [];
  let run: [number, number][] = [];
  const earthTop: [number, number][] = [];
  for (const s of ss) {
    const g = ground(s), ramp = rampIvs.find((r) => s >= r.s0 - 1e-6 && s <= r.s1 + 1e-6);
    const inFoot = inside(s, footIv), onRamp = !!ramp && inside(s, rampIvs);
    if (inFoot) earthTop.push([s, Math.min(g, footBottom(s))]);
    else if (onRamp) earthTop.push([s, ramp!.z(s)]);
    else earthTop.push([s, g]);
    if (inFoot || onRamp) { if (run.length > 1) groundRuns.push(run); run = []; }
    else run.push([s, g]);
  }
  if (run.length > 1) groundRuns.push(run);

  // --- extent and placement ---
  const zs = [...earthTop.map((p) => p[1]), ...pieces.flatMap((p) => [p.z0, p.z1])];
  const zBot = Math.min(...zs) - 0.5, zTop = Math.max(...zs) + 0.3;
  const units = opts.units ?? 'mm', sheet = opts.sheet ?? 'A3';
  const title = opts.title ?? (house.name || 'House');
  const P = opts.bare ? placeBare(L, zTop - zBot, { n: 6, e: 36, s: 20, w: 22 }, opts.scale) : place(L, zTop - zBot, { n: 6, e: 36, s: 20, w: 22 }, { sheet, scale: opts.scale, orientation: opts.orientation }, `Section ${cut.name}`);
  const K = P.k, dw = L * K, dh = (zTop - zBot) * K;
  const ox = P.x0 + 22 + ((P.x1 - P.x0) - 22 - 36 - dw) / 2, oy = P.y0 + 6 + ((P.y1 - P.y0) - 6 - 20 - dh) / 2;
  const flip = cut.look === 'right';
  const X = (s: number) => ox + (flip ? L - s : s) * K, Y = (z: number) => oy + (zTop - z) * K;
  const toSheet = (s: number, z: number): Pt => [X(s), Y(z)];
  const S = new Ink('sec');

  // walls past the cut, far first: thin outlines with their openings
  const beyond: { id: string; floor: string; distance: number; s0: number; s1: number; z0: number; z1: number; ops: { s0: number; s1: number; z0: number; z1: number; kind: string }[] }[] = [];
  for (const f of house.floors) for (const w of f.walls) {
    const poly = wallPoly(w);
    if (clipConvex(A, B, poly)) continue;
    const ds = poly.map(dOf), sv = poly.map(sOf);
    const d0 = Math.min(...ds), s0 = Math.max(0, Math.min(...sv)), s1 = Math.min(L, Math.max(...sv));
    if (d0 <= 0 || d0 > cut.depth || s1 - s0 < 0.02) continue;
    const top = w.top ?? f.height;
    const ops = w.ops.map((op) => {
      const r = resolveOpening(op, f), a = sOf(axisPoint(w, r.a)), b = sOf(axisPoint(w, r.b));
      return { s0: Math.max(s0, Math.min(a, b)), s1: Math.min(s1, Math.max(a, b)), z0: f.z + r.sill, z1: f.z + Math.min(r.leaf ?? r.head, top), kind: op.kind };
    }).filter((o) => o.s1 - o.s0 > 0.01);
    beyond.push({ id: w.src, floor: f.id, distance: Math.round(d0 * 1000) / 1000, s0, s1, z0: f.z, z1: f.z + top, ops });
  }
  beyond.sort((p, q) => q.distance - p.distance);
  const box = (s0: number, s1: number, z0: number, z1: number): Pt[] => [[X(s0), Y(z0)], [X(s1), Y(z0)], [X(s1), Y(z1)], [X(s0), Y(z1)]];
  S.push('<g data-beyond="">');
  for (const b of beyond) {
    S.poly(box(b.s0, b.s1, b.z0, b.z1), { fill: '#fbfaf7', stroke: THIN, w: LW.seen, data: `data-wall="${esc(b.id)}"` });
    for (const o of b.ops) S.poly(box(o.s0, o.s1, o.z0, o.z1), { fill: o.kind === 'window' ? '#eef4f8' : '#fff', stroke: THIN, w: LW.ext });
  }
  S.push('</g>');

  // the earth, then the ground line
  const earth: Pt[] = [...earthTop.map(([s, z]) => toSheet(s, z)), toSheet(L, zBot), toSheet(0, zBot)];
  S.poly(earth, { fill: EARTH });
  S.hatch(earth, 2.2, 45, '#b9ab94', .1);
  S.push('<g data-ground="">');
  for (const r of groundRuns) S.poly(r.map(([s, z]) => toSheet(s, z)), { closed: false, stroke: INK, w: LW.cut });
  S.push('</g>');
  for (const r of rampLines) {   // the paving: a 100 band under the surface
    const top = r.points.map(([s, z]) => toSheet(s, z)), band = [...top, ...[...r.points].reverse().map(([s, z]) => toSheet(s, z - 0.1))];
    S.poly(band, { fill: CUT_FILL });
    S.hatch(band, .8, -45);
    S.poly(top, { closed: false, stroke: INK, w: LW.cut, data: `data-ramp="${esc(r.id)}"` });
  }

  // what the cut passes through: white, hatched, heavy outline
  for (const p of pieces) {
    let pts: Pt[];
    const ends = (p as any).ends as [number, number, number] | undefined;
    if (ends) pts = [toSheet(p.s0, ends[0]), toSheet(p.s1, ends[1]), toSheet(p.s1, ends[1] + ends[2]), toSheet(p.s0, ends[0] + ends[2])];
    else pts = box(p.s0, p.s1, p.z0, p.z1);
    S.poly(pts, { fill: CUT_FILL });
    S.hatch(pts, p.kind === 'slab' ? 1.6 : 1.2, p.kind === 'slab' ? -45 : 45);
    S.poly(pts, { stroke: INK, w: LW.cut, data: `data-cut="${p.kind}" data-id="${esc(p.id)}"${p.floor ? ` data-floor="${esc(p.floor)}"` : ''}` });
  }
  // windows cut: the glass as a thin line in the wall's middle
  for (const o of openingsCut) if (o.kind === 'window') {
    const m = (o.s0 + o.s1) / 2;
    S.line(toSheet(m, o.z0), toSheet(m, o.z1), LW.seen, INK);
  }
  // the top floors' ceilings: a thin line
  for (const f of topOfStack) for (const [s0, s1] of floorIvs.get(f) ?? []) S.line(toSheet(s0, f.z + f.height), toSheet(s1, f.z + f.height), LW.seen, THIN, ' stroke-dasharray="1.5 .8" data-ceiling=""');

  // --- level marks on the right ---
  const levels: { label: string; z: number }[] = [];
  for (const f of house.floors) {
    if (!floorIvs.get(f)?.length) continue;
    levels.push({ label: `${f.name || f.id} ${levelText(f.z)}`, z: f.z });
    if (topOfStack.has(f)) levels.push({ label: `ceiling ${levelText(f.z + f.height)}`, z: f.z + f.height });
  }
  if (Number.isFinite(ridge)) levels.push({ label: `ridge ${levelText(ridge)}`, z: ridge });
  levels.sort((p, q) => p.z - q.z);
  const rx = ox + dw + 3;
  let lastY = Infinity;
  S.push('<g data-levels="">');
  for (const l of levels) {
    const y = Y(l.z), ty = Math.min(y, lastY - 3.2);
    S.line([ox + dw, y], [rx + 3, y], LW.ext, THIN, ' stroke-dasharray="1 .6"');
    S.poly([[rx + 1.6, y], [rx + 3.2, y - 1.6], [rx, y - 1.6]], { fill: INK });
    S.text([rx + 4.5, ty + .8], l.label, 2.2, { anchor: 'start', data: `data-level="${f2(l.z)}"` });
    lastY = ty;
  }
  S.push('</g>');
  // the ground's level at the cut's ends
  for (const s of [0, L]) {
    if (foot.some(([a, b]) => s >= a - 1e-6 && s <= b + 1e-6)) continue;
    const g = ground(s), p = toSheet(s, g);
    S.text([p[0] + (X(s) < ox + dw / 2 ? 1 : -1), p[1] - 1.2], levelText(g), 2, { anchor: X(s) < ox + dw / 2 ? 'start' : 'end', fill: THIN, data: 'data-ground-level=""' });
  }

  // --- heights on the left, positions along the bottom ---
  const hz = new Set<number>();
  for (const f of house.floors) if (floorIvs.get(f)?.length) { hz.add(f.z); hz.add(f.z + f.height); }
  if (Number.isFinite(ridge)) hz.add(ridge);
  S.vChain([...hz].map(Y), ox - 10, K, units, { from: ox, key: 'heights' });
  const walls = pieces.filter((p) => p.kind === 'wall');
  if (walls.length) {
    const xs = walls.flatMap((p) => [X(p.s0), X(p.s1)]);
    S.hChain(xs, oy + dh + 7, K, units, { from: oy + dh, key: 'walls' });
    S.hChain([Math.min(...xs), Math.max(...xs)], oy + dh + 13, K, units, { key: 'overall' });
  }
  // the cut's ends, as on the plan: the section's letter
  for (const s of [0, L]) S.text([X(s), oy - 1.5], cut.id.toUpperCase(), 3, { weight: 700, data: 'data-cut-end=""' });

  const name = `Section ${cut.name}`;
  const lookText = `looking ${cut.look} of ${cut.from.join(',')} to ${cut.to.join(',')}`;
  if (!opts.bare) frame(S, P, { sheet, title, subject: name, note: [lookText, ...notes, opts.note ?? ''].filter(Boolean).join(' · '), date: opts.date, units });
  const svg = svgDoc(P, sheet, `${title} · ${name} · 1:${P.scale}`, S.parts, ` data-section="${esc(cut.id)}"`, !!opts.bare);
  const fileName = [slug(title) || 'house', 'section', slug(cut.id) || 'cut', '1', String(P.scale), sheet.toLowerCase()].join('-');
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    svg, width: P.W, height: P.H, sheet, orientation: P.orientation, scale: P.scale, title, name, fileName, cut,
    pieces: pieces.map((p) => ({ kind: p.kind, id: p.id, ...(p.floor ? { floor: p.floor } : {}), s0: r3(p.s0), s1: r3(p.s1), z0: r3(p.z0), z1: r3(p.z1) })),
    beyond: beyond.map(({ id, floor, distance }) => ({ id, floor, distance })),
    ground: groundRuns.flat().map(([s, z]) => [r3(s), r3(z)] as [number, number]),
    ramps: rampLines, levels: levels.map((l) => ({ label: l.label, z: r3(l.z) })), notes: [...notes], toSheet,
  };
}
