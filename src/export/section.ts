// A measured section (A8, #221): a vertical cut along a line in plan (house.sections, or one given on the
// command line), on a sheet at a standard scale like the plan drawings. What the cut passes through is drawn
// heavy and hatched: the earth under the ground line, the ramps, the floor slabs, the walls (a wall cut in a
// window or door shows the parts under the sill and over the head), the roof and its dormers, and the stairs'
// treads. Slabs are open over stairwells and voids (#512); a floor under the roof has its sloping ceiling along the
// roof's underside, its walls (the knee walls) ending under it. Walls, stairs, balustrades and dormers past the
// cut, up to the cut's depth, are drawn thin. Level marks (each floor, ceiling, ridge) on the right,
// a height chain on the left and the cut walls' positions along the bottom. Pure.

import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import { floorTitle } from '../core/outbuild.ts';
import { dugWells, edgeHeights, holeFloor } from '../geom/window-wells.ts';
import { wellPieces } from '../geom/well-plan.ts';
import { buildingHoles } from '../geom/terrain-mesh.ts';
import type { Dormer, Floor, House, P2, Ramp, Wall } from '../core/spec.ts';
import type { SectionCut } from '../core/sections.ts';
import { wallAxis } from '../core/electrical.ts';
import { flatWalls } from '../geom/arc.ts';
import { slabUnder, buildupTotal } from '../core/buildup.ts';
import { resolveOpening } from '../geom/openings.ts';
import { roofFaces } from '../geom/roof.ts';
import { topAt } from '../geom/roof-faces.ts';
import { frameKey, toOwn, toSite, type SiteFrame } from '../core/frame.ts';
import { FLAT, houseParapets } from '../geom/parapet.ts';
import { ceilingOf, outerBox, topFloor, type CeilingFn } from '../geom/site.ts';
import { DORMER_WALL, dormerFrame, dormerHole, type DormerFrame } from '../geom/dormer.ts';
import { stairLayout, treadPoly, treadThickness } from '../geom/stair-layout.ts';
import { wellPolys, wellRail } from '../geom/stairwell.ts';
import { siteSurface } from '../geom/cut-fill.ts';
import type { DrawingScale, Orientation, SheetSize, Units } from './drawing.ts';
import { checkLine } from './drawing.ts';
import { sheetWords, type SheetLanguage } from './sheet-words.ts';
import { chimneysInSection } from './chimney-drawings.ts';
import { lookingText } from './elevation-names.ts';
import { CUT_FILL, EARTH, INK, Ink, LW, THIN, esc, f2, frame, levelText, place, placeBare, slug, svgDoc, type Pt } from './sheet.ts';
import { wallTop } from '../core/wall-top.ts';

export interface SectionOptions extends SheetLanguage, PlannedOption {
  sheet?: SheetSize;         // default A3
  scale?: DrawingScale;      // default: the most detailed standard scale that fits
  orientation?: Orientation;
  title?: string;            // default the house's name
  date?: Date | string;
  units?: Units;             // default mm
  note?: string;
  check?: boolean;           // checkLine (drawing.ts)
  bare?: boolean;           // only the drawing at `scale` (required), no frame or title block (#230)
}
/** Something the cut passes through: metres along the cut (s, from `from`) and absolute heights (z). */
export interface SectionPiece { kind: 'wall' | 'slab' | 'roof' | 'ramp-wall' | 'well' | 'dormer' | 'stair' | 'chimney'; id: string; floor?: string; s0: number; s1: number; z0: number; z1: number }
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
  /** Each floor's ceiling where the cut passes under it: [s, z] along the cut (a sloping one follows the roof). */
  ceilings: { floor: string; points: [number, number][] }[];
  /** The stairs and balustrades the cut passes through or sees: what and how. */
  seen: { kind: 'stair' | 'rail' | 'dormer' | 'chimney'; id: string; cut: boolean }[];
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

/** ivs less the parts in cut. */
function minus(ivs: Iv[], cut: Iv[]): Iv[] {
  let out = ivs.map((iv): Iv => [iv[0], iv[1]]);
  for (const [c0, c1] of cut) out = out.flatMap(([a, b]): Iv[] => {
    if (c1 <= a + 1e-6 || c0 >= b - 1e-6) return [[a, b]];
    return [...(c0 > a + 1e-6 ? [[a, c0] as Iv] : []), ...(c1 < b - 1e-6 ? [[c1, b] as Iv] : [])];
  });
  return out.filter(([a, b]) => b - a > 1e-4);
}
/** s0..s1 in steps no longer than `step`, both ends included. */
function stepsOf(s0: number, s1: number, step: number): number[] {
  const n = Math.max(1, Math.ceil((s1 - s0) / step));
  return Array.from({ length: n + 1 }, (_, i) => s0 + (s1 - s0) * i / n);
}
/** Points less the ones on a straight line between their neighbours. */
function simplify(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(cr) > 1e-7) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
type Piece = SectionPiece & { pts: [number, number][] };
/** The roof's thickness (geom/roof.ts). */
const ROOF_T = 0.12;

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
  house = forOthers(house, opts.planned);   // a planned part (#843) is not drawn for others unless asked for
  const words = sheetWords(opts, house.language), { say } = words;
  const L = Math.hypot(cut.to[0] - cut.from[0], cut.to[1] - cut.from[1]);
  /** The cut in some coordinates: its ends, the point at `s` along it, and a point's place along it and distance past it. */
  const lineIn = (A: P2, B: P2) => {
    const dir: P2 = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
    const lookN: P2 = cut.look === 'left' ? [-dir[1], dir[0]] : [dir[1], -dir[0]];
    return { A, B, dir, at: (s: number): P2 => [A[0] + dir[0] * s, A[1] + dir[1] * s],
      sOf: (p: P2) => (p[0] - A[0]) * dir[0] + (p[1] - A[1]) * dir[1],
      dOf: (p: P2) => (p[0] - A[0]) * lookN[0] + (p[1] - A[1]) * lookN[1] };
  };
  const { A, B, at, sOf, dOf } = lineIn(cut.from, cut.to);
  // a turned building is cut in its own coordinates (#603): the line is turned, not the walls; s and d stay the same
  const turned = new Map<string, ReturnType<typeof lineIn>>();
  const cutIn = (f: { frame?: SiteFrame }) => {
    const k = frameKey(f);
    return turned.get(k) ?? turned.set(k, lineIn(toOwn(f.frame, cut.from), toOwn(f.frame, cut.to))).get(k)!;
  };
  const notes = new Set<string>();
  const pieces: Piece[] = [];
  const openingsCut: { s0: number; s1: number; z0: number; z1: number; kind: string }[] = [];
  const floorIvs = new Map<Floor, Iv[]>();
  const seen: SectionDrawing['seen'] = [];
  const addPiece = (kind: SectionPiece['kind'], id: string, floor: string | undefined, pts: [number, number][]) => {
    if (pts.length < 3) return;
    const ss = pts.map((p) => p[0]), zz = pts.map((p) => p[1]);
    pieces.push({ kind, id, ...(floor ? { floor } : {}), s0: Math.min(...ss), s1: Math.max(...ss), z0: Math.min(...zz), z1: Math.max(...zz), pts: simplify(pts) });
  };
  const boxPts = (s0: number, s1: number, z0: number, z1: number): [number, number][] => [[s0, z0], [s1, z0], [s1, z1], [s0, z1]];

  // a floor under the roof: its ceiling follows the roof's underside down to the knee walls (geom/site.ts)
  const ceilings = new Map<Floor, CeilingFn>();
  for (const f of house.floors) {
    let c = null;
    try { c = ceilingOf(f, house); } catch { /* a ceiling that cannot be built is drawn flat */ }
    if (c) ceilings.set(f, c.ceil);
  }
  const ceilAt = (f: Floor, s: number) => { const c = ceilings.get(f); if (!c) return Infinity; const p = cutIn(f).at(s); return f.z + c(p[0], p[1]); };
  /** A band from z0 up to z1 over s0..s1 with its top cut down to floor f's sloping ceiling ([] when nothing is left). */
  const underCeiling = (f: Floor, s0: number, s1: number, z0: number, z1: number): [number, number][] => {
    if (!ceilings.has(f)) return boxPts(s0, s1, z0, z1);
    const top = stepsOf(s0, s1, 0.02).map((s): [number, number] => [s, Math.min(z1, ceilAt(f, s))]);
    if (top.every(([, z]) => z <= z0 + 1e-3)) return [];
    return [[s0, z0], [s1, z0], ...top.reverse().map(([s, z]): [number, number] => [s, Math.max(z0, z)])];
  };

  // --- walls and slabs, floor by floor ---
  for (const f of house.floors) {
    const ivs: Iv[] = [], { A, B, at } = cutIn(f);
    for (const w of flatWalls(f.walls)) {   // a curved wall by its chord pieces (#476)
      const t = clipConvex(A, B, wallPoly(w));
      if (!t) continue;
      const s0 = t[0] * L, s1 = t[1] * L;
      ivs.push([s0, s1]);
      const top = wallTop(w, f);
      const c = axisCoord(w, at((s0 + s1) / 2));
      const op = w.ops.find((o) => c > Math.min(o.a, o.b) + 1e-6 && c < Math.max(o.a, o.b) - 1e-6);
      const spans: Iv[] = [];
      if (op) {
        const r = resolveOpening(op, f);
        if (r.sill > 1e-6) spans.push([0, r.sill]);
        if (r.head < top - 1e-6) spans.push([r.head, top]);
        openingsCut.push({ s0, s1, z0: f.z + r.sill, z1: Math.min(f.z + Math.min(r.head, top), ceilAt(f, (s0 + s1) / 2)), kind: op.kind });
      } else spans.push([0, top]);
      for (const [z0, z1] of spans) addPiece('wall', w.src, f.id, underCeiling(f, s0, s1, f.z + z0, f.z + z1));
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
  // a floor's slab is open over its stairwells and voids (#475): the cut shows the gap and its edges
  const wellIvs = (f: Floor): Iv[] => merge((f.wells ?? []).flatMap((w) => wellPolys(w).flatMap((p) => {
    const { A, B } = cutIn(f), t = clipConvex(A, B, p);
    return t ? [[t[0] * L, t[1] * L] as Iv] : [];
  })), 1e-6);
  for (const f of house.floors) {
    const ivs = floorIvs.get(f)!;
    if (!ivs.length) continue;
    const under = slabUnder(house, f);
    let t = under ? under.thickness : f.buildup?.length ? buildupTotal(f.buildup) : 0.15;
    if (!under && !f.buildup?.length) notes.add(say('ground slab 150 nominal'));
    if (t < 0.01) t = 0.01;
    slabBottom.set(f, f.z - t);
    for (const [s0, s1] of minus(ivs, wellIvs(f))) addPiece('slab', `${f.id}.slab`, f.id, boxPts(s0, s1, f.z - t, f.z));
  }
  const topOfStack = new Set<Floor>();
  for (const f of house.floors) if (!house.floors.some((o) => o !== f && stackKey(o) === stackKey(f) && o.z > f.z + 1e-6)) topOfStack.add(f);

  // the sloping ceilings along the cut
  const ceilLines: { floor: Floor; points: [number, number][] }[] = [];
  for (const [f] of ceilings) for (const [s0, s1] of floorIvs.get(f) ?? []) {
    const pts = stepsOf(s0, s1, 0.02).map((s): [number, number] => [s, Math.min(f.z + f.height, ceilAt(f, s))]);
    ceilLines.push({ floor: f, points: simplify(pts) });
  }

  // --- dormers: where they sit (their frames), the holes they cut in the slopes ---
  const dormers: { d: Dormer; f: DormerFrame; z: number; id: string; frame?: SiteFrame; over: number }[] = [];
  const topF = house.floors.length ? topFloor(house) : null;
  for (const roof of house.site.roofs ?? []) {
    if (!roof.dormers?.length || roof.type === 'flat') continue;
    const floor = house.floors.find((f) => f.id === (roof.floor ?? topF?.id));
    const rect = floor && (roof.rect ?? outerBox(floor));
    if (!floor || !rect) continue;
    let knee: number | null | undefined;
    try { knee = ceilingOf(floor, house)?.knee; } catch { knee = null; }
    const eave = roof.eave ?? (knee || floor.height), full = knee ? floor.height : null;
    const axis = roof.ridge ?? (rect[2] - rect[0] >= rect[3] - rect[1] ? 'x' : 'y');
    for (const d of roof.dormers) {
      try { dormers.push({ d, f: dormerFrame(d, roof, rect, eave, axis, full, ROOF_T, floor), z: floor.z, id: d.src, frame: floor.frame, over: Math.max(Number(roof.overhang ?? 0.4), Number(roof.verge ?? roof.overhang ?? 0.4)) }); } catch { /* the 3D build reports it */ }
    }
  }
  const dormerHoles = merge(dormers.flatMap(({ f, frame, over }) => { const { A, B } = cutIn({ frame }), t = clipConvex(A, B, rectPoly(dormerHole(f, over))); return t ? [[t[0] * L, t[1] * L] as Iv] : []; }), 1e-6);

  // --- parapets (#881): the walls under them go on up, the capping on top; the roof lies between them ---
  let ridge = -Infinity;
  const parapets = houseParapets(house), solids = parapets.flatMap((p) => p.solids), between: Iv[] = [];
  let parapetTop = -Infinity;
  for (const p of solids) {
    const { A, B } = cutIn(p), t = clipConvex(A, B, p.poly);
    if (!t || (t[1] - t[0]) * L < 1e-4) continue;
    const s0 = t[0] * L, s1 = t[1] * L;
    if (p.kind === 'cap') { addPiece('roof', p.roof.src, undefined, boxPts(s0, s1, p.z0, p.z1)); parapetTop = Math.max(parapetTop, p.z1); continue; }
    between.push([s0, s1]);
    const on = pieces.find((w) => w.kind === 'wall' && w.floor === p.floor.id && w.pts.length === 4 && Math.abs(w.z1 - p.z0) < 0.02 && Math.abs(w.s0 - s0) < 0.03 && Math.abs(w.s1 - s1) < 0.03);
    if (on) { on.z1 = p.z1; on.pts = boxPts(on.s0, on.s1, on.z0, on.z1); } else addPiece('wall', p.src ?? p.roof.src, p.floor.id, boxPts(s0, s1, p.z0, p.z1));
  }

  // --- roofs: each face's slab along the cut, open where a dormer stands in it ---
  const flats = new Map<string, Iv[]>();          // a roof inside a parapet is one slab, however its outline is divided
  for (const face of roofFaces(house)) {
    const { A, B, at } = cutIn(face), t = clipConvex(A, B, face.poly as P2[]);
    if (!t) continue;
    const { a, b, c } = face.plane;
    const zOf = (s: number) => { const p = at(s); return a * p[0] + b * p[1] + c; };
    const tOf = (s: number) => { const p = at(s); return topAt(face, p[0], p[1], ROOF_T); };
    if (face.parapet) { const key = `${c}`; flats.set(key, [...(flats.get(key) ?? []), [t[0] * L, t[1] * L]]); }
    else for (const [s0, s1] of minus([[t[0] * L, t[1] * L]], dormerHoles)) {
      const z0 = zOf(s0), z1 = zOf(s1);
      addPiece('roof', 'roof', undefined, [[s0, z0], [s1, z1], [s1, tOf(s1)], [s0, tOf(s0)]]);
    }
    ridge = Math.max(ridge, tOf(t[0] * L), tOf(t[1] * L));
  }

  for (const [z, ivs] of flats) for (const [s0, s1] of minus(merge(ivs, 1e-3), merge(between, 1e-6))) if (s1 - s0 > 1e-3) addPiece('roof', 'roof', undefined, boxPts(s0, s1, Number(z), Number(z) + FLAT));
  ridge = Math.max(ridge, parapetTop);

  // --- dormers cut: the front wall (under and over its window), the cheeks, its roof ---
  for (const { d, f, z: fz, id, frame } of dormers) {
    const { A, B, at } = cutIn({ frame });
    const tw = DORMER_WALL, o = d.overhang, dtd = 0.1 / Math.cos((d.pitch * Math.PI) / 180);
    const reach = Math.max(f.ve, f.end(d.at));
    const u0 = f.uL - o, u1 = f.uR + o, v0 = f.vf - f.fo - o, v1 = f.vf + f.tf;   // (a front on the wall is as thick as it, #897)
    const foot: P2[] = [[u0, v0], [u1, v0], [u1, reach], [u0, reach]].map(([u, v]) => { const p = f.at(u, v, 0); return [p[0], p[1]] as P2; });
    const t = clipConvex(A, B, foot);
    if (!t) continue;
    const uv = (s: number): [number, number] => { const p = at(s); const [a, b] = f.axis === 'x' ? [p[0], p[1]] : [p[1], p[0]]; return [a, f.inn * (b - f.edge)]; };
    const w = f.window;
    const topOf = (u: number) => d.type === 'gable' ? f.zf + Math.max(0, d.width / 2 - Math.abs(u - d.at)) * f.sd : f.zf;
    const layers: ((s: number) => Iv | null)[] = [
      (s) => {   // the front, up to the sill where the window is
        const [u, v] = uv(s);
        if (u < f.uL || u > f.uR || v < f.vf - f.fo || v > v1) return null;
        return [f.zb, w && u > w.u0 && u < w.u1 ? w.sill : topOf(u)];
      },
      (s) => {   // over the window's head
        const [u, v] = uv(s);
        if (!w || u <= w.u0 || u >= w.u1 || v < f.vf - f.fo || v > v1) return null;
        return [w.head, topOf(u)];
      },
      (s) => {   // a cheek, on the slope
        const [u, v] = uv(s);
        if (!((u >= f.uL && u <= f.uL + tw) || (u >= f.uR - tw && u <= f.uR)) || v <= v1 || v > f.ve) return null;
        return [f.under(v), d.type === 'gable' ? f.zf : f.zf + (v - f.vf) * f.sd];
      },
      (s) => {   // its roof, ending where it meets the slope
        const [u, v] = uv(s);
        if (u < u0 || u > u1 || v < v0) return null;
        if (d.type === 'gable') { if (v > f.end(u)) return null; const z = f.zf + (d.width / 2 - Math.abs(u - d.at)) * f.sd; return [z, z + dtd]; }
        if (v > f.ve) return null;
        const z = f.zf + (v - f.vf) * f.sd;
        return [z, z + dtd];
      },
    ];
    const ss = stepsOf(t[0] * L, t[1] * L, 0.005);
    for (const layer of layers) {
      let run: [number, number, number][] = [];
      const flush = () => {
        if (run.length > 1) addPiece('dormer', id, undefined, [...run.map(([s, z0]): [number, number] => [s, fz + z0]), ...[...run].reverse().map(([s, , z1]): [number, number] => [s, fz + z1])]);
        run = [];
      };
      for (const s of ss) { const iv = layer(s); if (iv && iv[1] > iv[0] + 1e-4) run.push([s, iv[0], iv[1]]); else flush(); }
      flush();
    }
    if (w) {   // the glass, where the cut crosses the front through the window
      const inWin = ss.filter((s) => { const [u, v] = uv(s); return u > w.u0 && u < w.u1 && v >= f.vf - f.fo && v <= v1; });
      if (inWin.length) openingsCut.push({ s0: inWin[0], s1: inWin[inWin.length - 1], z0: fz + w.sill, z1: fz + w.head, kind: 'window' });
    }
    seen.push({ kind: 'dormer', id, cut: true });
    for (const p of pieces) if (p.kind === 'dormer') ridge = Math.max(ridge, p.z1);
  }

  // --- stairs, balustrades and dormers: cut where the cut passes through them, else seen past it (thin) ---
  type V3 = [number, number, number];
  const seenSegs: { p: V3; q: V3; w: number; c: string }[] = [];
  /** Lines of one thing seen past the cut: all of it when its nearest part is within the cut's depth (as the walls), else none. */
  const seeAll = (own: { p: V3; q: V3; w: number; c: string }[], frame?: SiteFrame): boolean => {
    const on = (p: V3): V3 => [...toSite(frame, p), p[2]], segs = frame ? own.map((g) => ({ ...g, p: on(g.p), q: on(g.q) })) : own;
    if (!segs.length || !within(segs.flatMap((g) => [[g.p[0], g.p[1]], [g.q[0], g.q[1]]] as P2[]))) return false;
    seenSegs.push(...segs);
    return true;
  };
  const seenBoxes: { s0: number; s1: number; z0: number; z1: number; id: string }[] = [];
  const railCuts: { s: number; z0: number; z1: number; id: string }[] = [];
  const within = (pts: P2[], dOf = cutIn({}).dOf) => { const ds = pts.map(dOf).filter((d) => d > 1e-3); return ds.length > 0 && Math.min(...ds) <= cut.depth; };
  for (const f of house.floors) for (const st of f.stairs) {
    const { A, B, sOf, dOf } = cutIn(f);
    let Ly: ReturnType<typeof stairLayout>;
    try { Ly = stairLayout(st, f.height); } catch { continue; }
    const foot = Math.min(0, Ly.base);
    let wasCut = false, wasSeen = false;
    for (const part of Ly.parts) for (const t of part.treads) {
      const z0 = Math.max(Ly.base, t.z - treadThickness(part));
      const low = st.under === undefined ? z0 : st.under === 'solid' ? foot : Math.max(foot, t.z - Ly.riser - Number(st.under));
      const poly = treadPoly(t), one = t.poly ? null : clipConvex(A, B, poly), cuts = t.poly ? clipAny(A, B, poly) : one ? [one] : [];   // a wedge round the inner corner is not convex
      if (cuts.length) { for (const tt of cuts) addPiece('stair', st.src, f.id, boxPts(tt[0] * L, tt[1] * L, f.z + low, f.z + t.z)); wasCut = true; }
      else if (within(poly, dOf)) {
        const sv = poly.map(sOf);
        seenBoxes.push({ s0: Math.min(...sv), s1: Math.max(...sv), z0: f.z + low, z1: f.z + t.z, id: st.src });
        wasSeen = true;
      }
    }
    if (Ly.spiral) {      // the pole: cut through its circle, else seen
      const S = Ly.spiral, z = f.z + Ly.base, top = z + Ly.rise + 0.9, round = Array.from({ length: 16 }, (_, k): P2 => [S.centre[0] + S.pole * Math.cos(k * Math.PI / 8), S.centre[1] + S.pole * Math.sin(k * Math.PI / 8)]);
      const tt = clipConvex(A, B, round), sv = round.map(sOf);
      if (tt) { addPiece('stair', st.src, f.id, boxPts(tt[0] * L, tt[1] * L, z, top)); wasCut = true; }
      else if (within(round, dOf)) { seenBoxes.push({ s0: Math.min(...sv), s1: Math.max(...sv), z0: z, z1: top, id: st.src }); wasSeen = true; }
    }
    // its railing: posts on the treads and a handrail 0.9 over them, along each open side (geom/floor.ts)
    if (st.railing && st.railing !== 'none') for (const sd of st.railing === 'both' ? ['left', 'right'] : [st.railing]) {
      const pts: V3[] = [];
      for (const part of Ly.parts) {
        if (part.wedges) for (const [x, y, z] of part.wedges.rail[sd as 'left' | 'right']) pts.push([x, y, f.z + z]);
        if (!part.flight || !part.dir) continue;
        const D = part.dir, n: P2 = sd === 'left' ? [-D[1], D[0]] : [D[1], -D[0]];
        for (const t of part.treads) {
          const [x0, y0, x1, y1] = t.rect, half = Math.abs(n[0]) > 0.5 ? (x1 - x0) / 2 : (y1 - y0) / 2;
          pts.push([(x0 + x1) / 2 + n[0] * (half - 0.04), (y0 + y1) / 2 + n[1] * (half - 0.04), f.z + t.z]);
        }
      }
      if (pts.length < 2) continue;
      const segs: typeof seenSegs = [];
      for (let j = 0; j + 1 < pts.length; j++) segs.push({ p: [pts[j][0], pts[j][1], pts[j][2] + 0.9], q: [pts[j + 1][0], pts[j + 1][1], pts[j + 1][2] + 0.9], w: LW.seen, c: INK });
      pts.forEach((p, j) => { if (j === 0 || j === pts.length - 1 || j % 3 === 0) segs.push({ p, q: [p[0], p[1], p[2] + 0.9], w: LW.ext, c: THIN }); });
      wasSeen = seeAll(segs, f.frame) || wasSeen;
    }
    if (wasCut || wasSeen) seen.push({ kind: 'stair', id: st.src, cut: wasCut });
  }
  // railings that follow a stair (#764): seen like a stair's own, a handrail over the treads and its posts
  for (const f of house.floors) for (const r of f.railings ?? []) {
    if (!r.stair || !r.zs) continue;
    const H = r.height ?? 0.9, pts = r.points.map((p, k) => [p[0], p[1], f.z + r.zs![k]! + r.z] as V3);
    const segs: typeof seenSegs = [];
    for (let j = 0; j + 1 < pts.length; j++) segs.push({ p: [pts[j][0], pts[j][1], pts[j][2] + H], q: [pts[j + 1][0], pts[j + 1][1], pts[j + 1][2] + H], w: LW.seen, c: INK });
    for (const p of pts) segs.push({ p, q: [p[0], p[1], p[2] + H], w: LW.ext, c: THIN });
    seeAll(segs, f.frame);
  }
  // the balustrades round the floors' openings: cut (a post and the rail's section) or seen (the rail, its posts and bars)
  for (const f of house.floors) for (const w of f.wells ?? []) for (const piece of w.rail) {
    const { A, B } = cutIn(f);
    const [x0, y0, x1, y1] = wellRail(w, piece);
    const rx = x1 - x0, ry = y1 - y0, ax = B[0] - A[0], ay = B[1] - A[1], den = ax * ry - ay * rx;
    let wasCut = false;
    if (Math.abs(den) > EPS) {
      const ta = ((x0 - A[0]) * ry - (y0 - A[1]) * rx) / den, tr = ((x0 - A[0]) * ay - (y0 - A[1]) * ax) / den;
      if (ta >= 0 && ta <= 1 && tr >= -1e-6 && tr <= 1 + 1e-6) { railCuts.push({ s: ta * L, z0: f.z, z1: f.z + w.height, id: w.src }); wasCut = true; }
    }
    const len = Math.hypot(rx, ry);
    let wasSeen = false;
    if (!wasCut && len > 1e-6) {
      const z = f.z, h = w.height, segs: typeof seenSegs = [];
      segs.push({ p: [x0, y0, z + h], q: [x1, y1, z + h], w: LW.seen, c: INK });
      segs.push({ p: [x0, y0, z + 0.1], q: [x1, y1, z + 0.1], w: LW.ext, c: THIN });
      const n = Math.max(1, Math.round(len / 0.12));
      for (let k = 0; k <= n; k++) {
        const x = x0 + rx * k / n, y = y0 + ry * k / n;
        segs.push({ p: [x, y, z + (k === 0 || k === n ? 0 : 0.1)], q: [x, y, z + h], w: k === 0 || k === n ? LW.seen : LW.hatch, c: THIN });
      }
      wasSeen = seeAll(segs, f.frame);
    }
    if (wasCut || wasSeen) seen.push({ kind: 'rail', id: w.src, cut: wasCut });
  }
  // the dormers past the cut: their outlines (front, window, roof edges, where the cheeks meet the slope)
  for (const { d, f, z: fz, id, frame } of dormers) {
    const o = d.overhang, dtd = 0.1 / Math.cos((d.pitch * Math.PI) / 180);
    const P = (u: number, v: number, z: number): V3 => { const p = f.at(u, v, z); return [p[0], p[1], fz + p[2]]; };
    const lines: [V3, V3][] = [], chain = (pts: V3[]) => { for (let j = 0; j + 1 < pts.length; j++) lines.push([pts[j], pts[j + 1]]); };
    const base = f.zb + f.tp;
    if (d.type === 'gable') {
      const ue0 = d.at - d.width / 2 - o, ue1 = d.at + d.width / 2 + o, ze = f.zf - o * f.sd + dtd;
      chain([P(f.uL, f.vf, base), P(f.uL, f.vf, f.zf), P(d.at, f.vf, f.zr), P(f.uR, f.vf, f.zf), P(f.uR, f.vf, base), P(f.uL, f.vf, base)]);
      chain([P(ue0, f.vf - o, ze), P(d.at, f.vf - o, f.zr + dtd), P(ue1, f.vf - o, ze)]);
      chain([P(d.at, f.vf - o, f.zr + dtd), P(d.at, f.end(d.at), f.zr + dtd)]);
      for (const ue of [ue0, ue1]) chain([P(ue, f.vf - o, ze), P(ue, Math.max(f.vf - o, f.end(ue)), ze)]);
      for (const u of [f.uL, f.uR]) chain([P(u, f.vf, base), P(u, f.ve, f.zf)]);
    } else {
      const ze = f.zf - o * f.sd + dtd, zr = f.zf + (f.ve - f.vf) * f.sd + dtd;
      chain([P(f.uL, f.vf, base), P(f.uL, f.vf, f.zf), P(f.uR, f.vf, f.zf), P(f.uR, f.vf, base), P(f.uL, f.vf, base)]);
      chain([P(f.uL - o, f.ve, zr), P(f.uL - o, f.vf - o, ze), P(f.uR + o, f.vf - o, ze), P(f.uR + o, f.ve, zr)]);
      for (const u of [f.uL, f.uR]) chain([P(u, f.vf, base), P(u, f.ve, f.zr)]);
    }
    if (f.window) { const { u0, u1, sill, head } = f.window; chain([P(u0, f.vf, sill), P(u1, f.vf, sill), P(u1, f.vf, head), P(u0, f.vf, head), P(u0, f.vf, sill)]); }
    const any = seeAll(lines.map(([p, q]) => ({ p, q, w: LW.seen, c: THIN })), frame);
    if (any && !seen.some((x) => x.id === id)) seen.push({ kind: 'dormer', id, cut: false });
  }

  const chimneyTops = chimneysInSection(house, { length: L, cutIn, addPiece, seeAll, seen });   // #859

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
        addPiece('ramp-wall', r.uid, undefined, boxPts(s0, s1, Math.min(zs, g) - 0.3, Math.max(zs, g) + wl.height));
      }
    }
    if (pts.length) rampLines.push({ id: r.uid, points: pts.sort((p, q) => p[0] - q[0]) });
  }

  // --- window wells (#890): the edge that holds the ground back, their floor and a grating ---
  const edgeIvs: { s0: number; s1: number }[] = [], dugIvs: { s0: number; s1: number; z: number }[] = [], grates: { s0: number; s1: number; z: number }[] = [];
  const dug = dugWells(house), solid = dug.length ? buildingHoles(house) : [];
  const across = (rings: P2[][]): Iv[] => merge(rings.flatMap((q): Iv[] => { const t = clipConvex(A, B, q); return t && (t[1] - t[0]) * L > 1e-4 ? [[t[0] * L, t[1] * L]] : []; }), 0.002);
  for (const g of dug) {
    const { edge, floors } = wellPieces(g, solid), { top, foot } = edgeHeights(g);
    for (const [s0, s1] of across(edge)) edgeIvs.push({ s0, s1 }), addPiece('well', g.wells[0]!.spec.src, undefined, boxPts(s0, s1, foot, top));
    g.holes.forEach((h, i) => { for (const [s0, s1] of across(floors[i]!)) {
      dugIvs.push({ s0, s1, z: holeFloor(h) });
      if (h.wells.some((w) => w.spec.grating)) grates.push({ s0, s1, z: top });
    } });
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
  for (const w of dugIvs) for (const s of [w.s0, w.s1]) for (const d of [-1e-5, 0, 1e-5]) samples.add(s + d);
  for (const e of edgeIvs) { samples.add(e.s0); samples.add(e.s1); }
  const ss = [...samples].filter((s) => s >= 0 && s <= L).sort((p, q) => p - q);
  const inside = (s: number, ivs: { s0: number; s1: number }[]) => ivs.some((iv) => s > iv.s0 + 1e-6 && s < iv.s1 - 1e-6);
  const footIv = foot.map(([s0, s1]) => ({ s0, s1 }));
  const groundRuns: [number, number][][] = [];
  let run: [number, number][] = [];
  const earthTop: [number, number][] = [];
  for (const s of ss) {
    const g = ground(s), ramp = rampIvs.find((r) => s >= r.s0 - 1e-6 && s <= r.s1 + 1e-6);
    const well = dugIvs.find((w) => s >= w.s0 - 1e-6 && s <= w.s1 + 1e-6);
    const inFoot = inside(s, footIv), onRamp = !!ramp && inside(s, rampIvs);
    if (inFoot) earthTop.push([s, Math.min(g, footBottom(s))]);
    else if (onRamp) earthTop.push([s, ramp!.z(s)]);
    else earthTop.push([s, well ? well.z : g]);
    if (inFoot || onRamp || well || inside(s, edgeIvs)) { if (run.length > 1) groundRuns.push(run); run = []; }
    else run.push([s, g]);
  }
  if (run.length > 1) groundRuns.push(run);

  // --- extent and placement ---
  const zs = [...earthTop.map((p) => p[1]), ...pieces.flatMap((p) => [p.z0, p.z1]), ...chimneyTops];
  const zBot = Math.min(...zs) - 0.5, zTop = Math.max(...zs) + 0.3;
  const units = opts.units ?? 'mm', sheet = opts.sheet ?? 'A3';
  const title = opts.title ?? (house.name || say('House'));
  const P = opts.bare ? placeBare(L, zTop - zBot, { n: 6, e: 36, s: 20, w: 22 }, opts.scale) : place(L, zTop - zBot, { n: 6, e: 36, s: 20, w: 22 }, { sheet, scale: opts.scale, orientation: opts.orientation, units }, `Section ${cut.name}`);
  const K = P.k, dw = L * K, dh = (zTop - zBot) * K;
  const ox = P.x0 + 22 + ((P.x1 - P.x0) - 22 - 36 - dw) / 2, oy = P.y0 + 6 + ((P.y1 - P.y0) - 6 - 20 - dh) / 2;
  const flip = cut.look === 'right';
  const X = (s: number) => ox + (flip ? L - s : s) * K, Y = (z: number) => oy + (zTop - z) * K;
  const toSheet = (s: number, z: number): Pt => [X(s), Y(z)];
  const S = new Ink('sec');

  // walls past the cut, far first: thin outlines with their openings; under a sloping ceiling their tops follow it
  const beyond: { id: string; floor: string; distance: number; s0: number; s1: number; z0: number; z1: number; top: [number, number][]; ops: { s0: number; s1: number; z0: number; z1: number; kind: string }[] }[] = [];
  for (const f of house.floors) for (const w of flatWalls(f.walls)) {
    const { A, B, dir, sOf, dOf } = cutIn(f), poly = wallPoly(w);
    if (clipConvex(A, B, poly)) continue;
    const ds = poly.map(dOf), sv = poly.map(sOf);
    const d0 = Math.min(...ds), s0 = Math.max(0, Math.min(...sv)), s1 = Math.min(L, Math.max(...sv));
    if (d0 <= 0 || d0 > cut.depth || s1 - s0 < 0.02) continue;
    const top = wallTop(w, f), cf = ceilings.get(f);
    let topLine: [number, number][] = [[s0, f.z + top], [s1, f.z + top]];
    if (cf) {
      const { origin: o, u, length } = wallAxis(w), k = u[0] * dir[0] + u[1] * dir[1];
      const zAt = (p: P2) => f.z + Math.min(top, cf(p[0], p[1]));
      if (Math.abs(k) > 0.05) {
        topLine = stepsOf(s0, s1, 0.02).map((s): [number, number] => {
          const c = Math.min(length, Math.max(0, (s - sOf(o)) / k));
          return [s, zAt([o[0] + u[0] * c, o[1] + u[1] * c])];
        });
      } else {
        const z = Math.max(...stepsOf(0, length, 0.05).map((c) => zAt([o[0] + u[0] * c, o[1] + u[1] * c])));
        topLine = [[s0, z], [s1, z]];
      }
      topLine = simplify(topLine);
    }
    const ops = w.ops.map((op) => {
      const r = resolveOpening(op, f), a = sOf(axisPoint(w, r.a)), b = sOf(axisPoint(w, r.b));
      return { s0: Math.max(s0, Math.min(a, b)), s1: Math.min(s1, Math.max(a, b)), z0: f.z + r.sill, z1: f.z + Math.min(r.leaf ?? r.head, top), kind: op.kind };
    }).filter((o) => o.s1 - o.s0 > 0.01);
    beyond.push({ id: w.src, floor: f.id, distance: Math.round(d0 * 1000) / 1000, s0, s1, z0: f.z, z1: Math.max(...topLine.map((p) => p[1])), top: topLine, ops });
  }
  for (const p of solids) {       // the parapets past the cut: a wall's own goes on up from it, without a line between them
    const { A, B, sOf, dOf } = cutIn(p);
    if (clipConvex(A, B, p.poly)) continue;
    const ds = p.poly.map(dOf), sv = p.poly.map(sOf), d0 = Math.min(...ds), s0 = Math.max(0, Math.min(...sv)), s1 = Math.min(L, Math.max(...sv));
    if (d0 <= 0 || d0 > cut.depth || s1 - s0 < 0.02) continue;
    const w = p.kind === 'wall' && beyond.find((b) => b.floor === p.floor.id && b.id === p.src && b.top.length === 2 && Math.abs(b.z1 - p.z0) < 0.02 && Math.abs(b.s0 - s0) < 0.35 && Math.abs(b.s1 - s1) < 0.35);
    if (w) { w.z1 = p.z1; w.top = w.top.map(([s]) => [s, p.z1]); continue; }
    beyond.push({ id: p.roof.src, floor: p.floor.id, distance: Math.round(d0 * 1000) / 1000, s0, s1, z0: p.z0, z1: p.z1, top: [[s0, p.z1], [s1, p.z1]], ops: [] });
  }
  beyond.sort((p, q) => q.distance - p.distance);
  const box = (s0: number, s1: number, z0: number, z1: number): Pt[] => [[X(s0), Y(z0)], [X(s1), Y(z0)], [X(s1), Y(z1)], [X(s0), Y(z1)]];
  S.push('<g data-beyond="">');
  for (const b of beyond) {
    S.poly([toSheet(b.s0, b.z0), toSheet(b.s1, b.z0), ...[...b.top].reverse().map(([s, z]) => toSheet(s, z))], { fill: '#fbfaf7', stroke: THIN, w: LW.seen, data: `data-wall="${esc(b.id)}"` });
    for (const o of b.ops) S.poly(box(o.s0, o.s1, o.z0, o.z1), { fill: o.kind === 'window' ? '#eef4f8' : '#fff', stroke: THIN, w: LW.ext });
  }
  S.push('</g>');
  // stairs, balustrades and dormers seen past the cut: thin lines, clipped to the cut's depth and length
  S.push('<g data-seen="">');
  for (const b of seenBoxes) S.poly(box(Math.max(0, b.s0), Math.min(L, b.s1), b.z0, b.z1), { fill: '#fbfaf7', stroke: THIN, w: LW.seen, data: `data-stair="${esc(b.id)}"` });
  for (const g of seenSegs) {
    let t0 = 0, t1 = 1;
    const clip = (v0: number, v1: number, lo: number, hi: number) => {
      if (Math.abs(v1 - v0) < 1e-12) { if (v0 < lo || v0 > hi) t1 = -1; return; }
      const a = (lo - v0) / (v1 - v0), b = (hi - v0) / (v1 - v0);
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    };
    const p2: P2 = [g.p[0], g.p[1]], q2: P2 = [g.q[0], g.q[1]];
    clip(dOf(p2), dOf(q2), 1e-3, Infinity);
    clip(sOf(p2), sOf(q2), 0, L);
    if (t1 - t0 < 1e-6) continue;
    const pt = (t: number): Pt => toSheet(sOf(p2) + (sOf(q2) - sOf(p2)) * t, g.p[2] + (g.q[2] - g.p[2]) * t);
    // not what a cut piece or a nearer wall hides (an opening shows what is behind it)
    const ds = dOf(p2), dq = dOf(q2), ps = sOf(p2), qs = sOf(q2);
    const sAt = (t: number): P2 => [ps + (qs - ps) * t, g.p[2] + (g.q[2] - g.p[2]) * t];
    const hidden = (t: number): boolean => {
      const pnt = sAt(t), d = ds + (dq - ds) * t;
      if (pieces.some((c) => pnt[0] >= c.s0 && pnt[0] <= c.s1 && pnt[1] >= c.z0 && pnt[1] <= c.z1 && inPoly(pnt, c.pts))) return true;
      return beyond.some((b) => b.distance < d - 1e-3 && pnt[0] >= b.s0 && pnt[0] <= b.s1 && pnt[1] >= b.z0 && inPoly(pnt, [[b.s0, b.z0], [b.s1, b.z0], ...[...b.top].reverse()])
        && !b.ops.some((o) => pnt[0] > o.s0 && pnt[0] < o.s1 && pnt[1] > o.z0 && pnt[1] < o.z1));
    };
    const len = Math.hypot(qs - ps, g.q[2] - g.p[2]) * (t1 - t0), n = Math.max(1, Math.min(400, Math.ceil(len / 0.01)));
    let start = -1;
    for (let k = 0; k <= n; k++) {
      const vis = k < n && !hidden(t0 + (t1 - t0) * (k + 0.5) / n);
      if (vis && start < 0) start = k;
      if (!vis && start >= 0) { S.line(pt(t0 + (t1 - t0) * start / n), pt(t0 + (t1 - t0) * k / n), g.w, g.c); start = -1; }
    }
  }
  S.push('</g>');

  // the earth, then the ground line
  const earth: Pt[] = [...earthTop.map(([s, z]) => toSheet(s, z)), toSheet(L, zBot), toSheet(0, zBot)];
  S.poly(earth, { fill: EARTH });
  S.hatch(earth, 2.2, 45, '#b9ab94', .1);
  S.push('<g data-ground="">');
  for (const r of groundRuns) S.poly(r.map(([s, z]) => toSheet(s, z)), { closed: false, stroke: INK, w: LW.cut });
  S.push('</g>');
  for (const w of dugIvs) S.line(toSheet(w.s0, w.z), toSheet(w.s1, w.z), LW.cut, INK, ' data-window-well=""');
  for (const w of grates) S.line(toSheet(w.s0, w.z - 0.015), toSheet(w.s1, w.z - 0.015), LW.cut, INK, ' data-well-grating=""');
  for (const r of rampLines) {   // the paving: a 100 band under the surface
    const top = r.points.map(([s, z]) => toSheet(s, z)), band = [...top, ...[...r.points].reverse().map(([s, z]) => toSheet(s, z - 0.1))];
    S.poly(band, { fill: CUT_FILL });
    S.hatch(band, .8, -45);
    S.poly(top, { closed: false, stroke: INK, w: LW.cut, data: `data-ramp="${esc(r.id)}"` });
  }

  // what the cut passes through: white, hatched, heavy outline
  for (const p of pieces) {
    const pts = p.pts.map(([s, z]) => toSheet(s, z));
    S.poly(pts, { fill: CUT_FILL });
    S.hatch(pts, p.kind === 'slab' ? 1.6 : p.kind === 'stair' ? .8 : 1.2, p.kind === 'slab' ? -45 : 45);
    S.poly(pts, { stroke: INK, w: LW.cut, data: `data-cut="${p.kind}" data-id="${esc(p.id)}"${p.floor ? ` data-floor="${esc(p.floor)}"` : ''}` });
  }
  // windows cut: the glass as a thin line in the wall's middle
  for (const o of openingsCut) if (o.kind === 'window' && o.z1 > o.z0) {
    const m = (o.s0 + o.s1) / 2;
    S.line(toSheet(m, o.z0), toSheet(m, o.z1), LW.seen, INK);
  }
  // balustrades cut: the post up to the handrail's section
  for (const r of railCuts) {
    S.line(toSheet(r.s, r.z0), toSheet(r.s, r.z1), LW.cut, INK, ` data-rail="${esc(r.id)}"`);
    S.poly(box(r.s - 0.025, r.s + 0.025, r.z1 - 0.05, r.z1), { fill: INK });
  }
  // the ceilings: a sloping one along the roof's underside and flat where it is level; a top floor's flat one dashed
  S.push('<g data-ceilings="">');
  for (const c of ceilLines) S.poly(c.points.map(([s, z]) => toSheet(s, z)), { closed: false, stroke: INK, w: LW.cut * .7, data: `data-ceiling="${esc(c.floor.id)}"` });
  for (const f of topOfStack) if (!ceilings.has(f)) for (const [s0, s1] of floorIvs.get(f) ?? []) S.line(toSheet(s0, f.z + f.height), toSheet(s1, f.z + f.height), LW.seen, THIN, ' stroke-dasharray="1.5 .8" data-ceiling=""');
  S.push('</g>');

  // --- level marks on the right ---
  const levels: { label: string; z: number }[] = [];
  for (const f of house.floors) {
    if (!floorIvs.get(f)?.length) continue;
    levels.push({ label: `${floorTitle(f)} ${levelText(f.z)}`, z: f.z });
    if (topOfStack.has(f)) levels.push({ label: say('ceiling {z}', { z: levelText(f.z + f.height) }), z: f.z + f.height });
  }
  if (Number.isFinite(ridge)) levels.push({ label: say(ridge === parapetTop ? 'top of parapet {z}' : 'ridge {z}', { z: levelText(ridge) }), z: ridge });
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

  const name = say('Section {name}', { name: cut.name });
  const lookText = lookingText(house, cut.look === 'left' ? [cut.from[1] - cut.to[1], cut.to[0] - cut.from[0]] : [cut.to[1] - cut.from[1], cut.from[0] - cut.to[0]], words);
  if (!opts.bare) frame(S, P, { sheet, title, subject: name, note: [lookText, ...notes, opts.note ?? ''].filter(Boolean).join(' · '), words, check: checkLine(opts, words.lang), date: opts.date, units });
  const svg = svgDoc(P, sheet, `${title} · ${name} · 1:${P.scale}`, S.parts, ` data-section="${esc(cut.id)}"`, !!opts.bare);
  const fileName = [slug(title) || 'house', 'section', slug(cut.id) || 'cut', '1', String(P.scale), sheet.toLowerCase()].join('-');
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    svg, width: P.W, height: P.H, sheet, orientation: P.orientation, scale: P.scale, title, name, fileName, cut,
    pieces: pieces.map((p) => ({ kind: p.kind, id: p.id, ...(p.floor ? { floor: p.floor } : {}), s0: r3(p.s0), s1: r3(p.s1), z0: r3(p.z0), z1: r3(p.z1) })),
    beyond: beyond.map(({ id, floor, distance }) => ({ id, floor, distance })),
    ground: groundRuns.flat().map(([s, z]) => [r3(s), r3(z)] as [number, number]),
    ramps: rampLines, levels: levels.map((l) => ({ label: l.label, z: r3(l.z) })),
    ceilings: ceilLines.map((c) => ({ floor: c.floor.id, points: c.points.map(([s, z]) => [r3(s), r3(z)] as [number, number]) })),
    seen, notes: [...notes], toSheet,
  };
}
