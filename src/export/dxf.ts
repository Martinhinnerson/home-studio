// DXF export of a floor plan or the site plan (#478): plain ASCII AutoCAD R12 (AC1009), no dependency, real
// house metres (x east, y north; $INSUNITS 6), one DXF layer per drawing layer, for kitchen planners,
// electricians and CAD tools to draw on top of. Walls are closed POLYLINEs (one per solid piece between the
// openings, not merged; a curved wall's with arc segments, #476), door swings are ARCs, labels TEXT. The same layer toggles as the SVG drawing.
// Pure: the CLI (src/cli/drawing.ts, --format dxf) calls it. Tested in test/export-dxf.test.ts.

import { baseFloor } from '../app/plan-site.ts';
import { planWells, wellLines } from '../geom/well-plan.ts';
import { toSite } from '../core/frame.ts';
import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import { underCut } from '../core/wall-top.ts';
import { blockSection } from '../app/plan-walls.ts';
import type { Floor, House, Wall } from '../core/spec.ts';
import { butted } from '../geom/butt.ts';
import { overheadDoorPlan, sideLightSpans, wallSpan } from '../geom/plan-walls.ts';
import { foldSymbol, hasSwing, slideSymbol, swingLeaves } from '../geom/door-forms.ts';
import { arcFrame, arcPoint } from '../geom/arc.ts';
import { stairLayout, treadPoly, walkingLine } from '../geom/stair-layout.ts';
import { planDimensions, planOpenings, type DimChain } from '../core/auto-dims.ts';
import { wallLinesFromWalls, type P } from '../app/snap.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomInside } from '../geom/room-inside.ts';
import { footprint, itemFootprint } from '../geom/site-features.ts';
import { setbackReport } from '../geom/setbacks.ts';
import { itemRect } from '../cli/render-plan.ts';
import { facadeSvg, type FacadeSide } from './facade.ts';
import type { FacadeModels } from './facade-things.ts';
import type { SheetLanguage } from './sheet-words.ts';
import { areaLabel, defaultLayers, lengthText, type DrawingLayer, type Units } from './drawing.ts';

export interface DxfOptions extends PlannedOption { floor?: string; site?: boolean; layers?: DrawingLayer[]; units?: Units; electrical?: boolean }
export interface Dxf { dxf: string; layers: Record<string, number>; floor: string }

/** The DXF layers: name, AutoCAD colour index, line type. */
export const DXF_LAYERS: Record<string, [number, string]> = {
  WALLS: [7, 'CONTINUOUS'], 'WALLS-LOW': [8, 'CONTINUOUS'], OPENINGS: [3, 'CONTINUOUS'], DOORS: [1, 'CONTINUOUS'], WINDOWS: [5, 'CONTINUOUS'],
  ROOMS: [8, 'CONTINUOUS'], 'ROOM-LABELS': [7, 'CONTINUOUS'], FURNITURE: [30, 'CONTINUOUS'], STAIRS: [30, 'CONTINUOUS'],
  DIMENSIONS: [4, 'CONTINUOUS'], ELECTRICAL: [6, 'CONTINUOUS'], GRID: [9, 'CONTINUOUS'],
  PLOT: [3, 'DASHDOT'], HOUSE: [7, 'CONTINUOUS'], 'SITE-FEATURES': [94, 'CONTINUOUS'], 'SITE-ITEMS': [30, 'CONTINUOUS'],
  'WINDOW-WELLS': [8, 'CONTINUOUS'],       // #890
  PARCEL: [200, 'DASHDOT'], SETBACK: [200, 'DASHED'],
  // a facade's lines by weight (#874)
  'FACADE-OUTLINE': [7, 'CONTINUOUS'], 'FACADE-EDGE': [8, 'CONTINUOUS'], 'FACADE-DETAIL': [9, 'CONTINUOUS'], 'FACADE-THROUGH': [9, 'CONTINUOUS'], 
  'FACADE-OUTDOOR': [8, 'CONTINUOUS'], 'FACADE-BLINDS': [8, 'CONTINUOUS'], 'FACADE-LAMPS': [8, 'CONTINUOUS'],   // what stands and hangs outside (#907)
  GROUND: [94, 'CONTINUOUS'], LEVELS: [4, 'DASHED'],
};

const g = (n: number) => String(Math.round(n * 1e5) / 1e5);
/** ASCII only: other characters as \U+XXXX, which CAD programs read back. */
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/gu, (c) => `\\U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);

class Writer {
  out: string[] = [];
  counts: Record<string, number> = {};
  private pair(code: number, v: string | number) { this.out.push(String(code), String(v)); }
  private hit(layer: string) { this.counts[layer] = (this.counts[layer] ?? 0) + 1; }
  line(layer: string, a: P, b: P) {
    this.hit(layer); this.pair(0, 'LINE'); this.pair(8, layer);
    this.pair(10, g(a[0])); this.pair(20, g(a[1])); this.pair(30, 0); this.pair(11, g(b[0])); this.pair(21, g(b[1])); this.pair(31, 0);
  }
  /** bulges: per vertex, the bulge of the segment to the next (tan of a quarter of its turn, + counter-clockwise): an arc. */
  poly(layer: string, pts: readonly P[], closed = true, bulges?: readonly number[]) {
    if (pts.length < 2) return;
    this.hit(layer); this.pair(0, 'POLYLINE'); this.pair(8, layer); this.pair(66, 1); this.pair(70, closed ? 1 : 0);
    pts.forEach((p, i) => {
      this.pair(0, 'VERTEX'); this.pair(8, layer); this.pair(10, g(p[0])); this.pair(20, g(p[1])); this.pair(30, 0);
      if (bulges?.[i]) this.pair(42, g(bulges[i]));
    });
    this.pair(0, 'SEQEND'); this.pair(8, layer);
  }
  arc(layer: string, c: P, r: number, a0: number, a1: number) {
    this.hit(layer); this.pair(0, 'ARC'); this.pair(8, layer); this.pair(10, g(c[0])); this.pair(20, g(c[1])); this.pair(30, 0);
    this.pair(40, g(r)); this.pair(50, g(a0)); this.pair(51, g(a1));
  }
  circle(layer: string, c: P, r: number) {
    this.hit(layer); this.pair(0, 'CIRCLE'); this.pair(8, layer); this.pair(10, g(c[0])); this.pair(20, g(c[1])); this.pair(30, 0); this.pair(40, g(r));
  }
  /** Text centred on `at` (middle centre), height in metres, rotation in degrees. */
  text(layer: string, at: P, s: string, height = .15, rot = 0) {
    this.hit(layer); this.pair(0, 'TEXT'); this.pair(8, layer);
    this.pair(10, g(at[0])); this.pair(20, g(at[1])); this.pair(30, 0); this.pair(40, g(height)); this.pair(1, ascii(s));
    if (rot) this.pair(50, g(rot));
    this.pair(72, 1); this.pair(11, g(at[0])); this.pair(21, g(at[1])); this.pair(31, 0); this.pair(73, 2);
  }
}

// --- walls: the same pieces as the plan draws (src/geom/plan-walls.ts), as world coordinates ---

/** A wall's solid pieces and its openings, each in its own axis (u along, v across), and the turn into the world. */
function wallPieces(w: Wall, floor: Floor) {
  const { half, start: s0, end, theta, ox, oy } = wallSpan(w, floor);
  const c = Math.cos(theta), s = Math.sin(theta);
  const world = (u: number, v: number): P => [ox + u * c - v * s, oy + u * s + v * c];
  let start = s0;
  const solids: [number, number][] = [];
  const solid = (a: number, b: number) => { if (b > a) solids.push([a, b]); };
  for (const op of w.ops) { solid(start, Math.min(end, op.a)); start = Math.max(start, op.b); }
  solid(start, end);
  return { half, solids, world };
}

/** A curved wall (#476) along u0 .. u1 at v across: its vertices and their bulges, true arcs where it runs along
 *  the arc and straight past its ends (the run-on). */
function arcRun(w: Wall, u0: number, u1: number, v: number): { pts: P[]; bulges: number[] } {
  const arc = w.arc!, L = arc.length;
  const cuts = [u0, ...[0, L].filter((u) => (u - u0) * (u - u1) < -1e-9).sort((a, b) => (u1 > u0 ? a - b : b - a)), u1];
  const pts: P[] = [], bulges: number[] = [];
  for (let k = 0; k < cuts.length; k++) {
    pts.push(arcPoint(arc, cuts[k], v) as P);
    if (k + 1 === cuts.length) break;
    const a = cuts[k], b = cuts[k + 1], inside = Math.min(a, b) >= -1e-9 && Math.max(a, b) <= L + 1e-9;
    bulges.push(inside ? Math.tan(((arc.sweep * Math.PI) / 180) * ((b - a) / L) / 4) : 0);
  }
  return { pts, bulges };
}

/** A curved wall's plan: closed outlines with true arcs for its solid parts, jambs and the glass's two arcs. */
function arcWall(W: Writer, w: Wall, f: Floor, on: string) {
  const { half, start: s0, end } = wallSpan(w, f);
  const band = (a: number, b: number, layer: string) => {
    if (b - a < 1e-6) return;
    const p = arcRun(w, a, b, -half), q = arcRun(w, b, a, half);
    W.poly(layer, [...p.pts, ...q.pts], true, [...p.bulges, 0, ...q.bulges, 0]);
  };
  let start = s0;
  for (const op of w.ops) { band(start, Math.min(end, op.a), on); start = Math.max(start, op.b); }
  band(start, end, on);
  for (const op of w.ops) {
    const jambs = (layer: string) => { for (const u of [op.a, op.b]) W.line(layer, arcPoint(w.arc!, u, -half) as P, arcPoint(w.arc!, u, half) as P); };
    if (op.kind === 'window') { jambs('WINDOWS'); for (const v of [-half * .6, half * .6]) { const r = arcRun(w, op.a, op.b, v); W.poly('WINDOWS', r.pts, false, r.bulges); } }
    else if (op.kind === 'door') {
      jambs('DOORS');
      for (const [a, b] of sideLightSpans(op)) {   // its side lights (#883)
        for (const v of [-half * .6, half * .6]) { const r = arcRun(w, a, b, v); W.poly('WINDOWS', r.pts, false, r.bulges); }
        const p = a === op.a ? b : a - op.side_lights!.bar, q = p + op.side_lights!.bar;
        W.poly('DOORS', [[p, -.05], [q, -.05], [q, .05], [p, .05]].map(([u, v]) => arcPoint(w.arc!, u, v) as P));
      }
    }
  }
}

const deg = (rad: number) => ((rad * 180 / Math.PI) % 360 + 360) % 360;

/** Window wells (#890): the lines round their edges, outside and inside. */
function windowWells(W: Writer, f: Floor) {
  const on = (p: P): P => toSite(f.frame, p);
  for (const g of planWells(f)) for (const [a, b] of wellLines(g)) W.line('WINDOW-WELLS', on(a), on(b));
}

function floorPlan(W: Writer, house: House, f: Floor, on: Set<DrawingLayer>, units: Units, electrical: boolean) {
  const rooms = on.has('rooms'), walls = on.has('walls');
  for (const room of f.rooms) {
    if (rooms) for (const ring of room.points ? [room.points as P[]] : room.rects.map(([x, y, u, v]) => [[x, y], [u, y], [u, v], [x, v]] as P[])) W.poly('ROOMS', ring);
    if (on.has('labels') || on.has('areas')) {
      const { label } = roomGeometry(room), { area } = roomInside(f, room);
      const lines = [on.has('labels') ? room.name || room.key : '', on.has('areas') ? areaLabel(area, units) : ''].filter(Boolean);
      lines.forEach((s, i) => W.text('ROOM-LABELS', [label[0], label[1] - (i - (lines.length - 1) / 2) * .25], s, .2));
    }
  }
  if (walls) {
    windowWells(W, f);
    const lines = wallLinesFromWalls(f.walls), ops = planOpenings(f.walls, lines);
    for (const w of butted(f.walls)) {
      const on = underCut(w, f) ? 'WALLS-LOW' : 'WALLS';      // seen from above, below the plan's cut (#888)
      if (w.arc) { arcWall(W, w, f, on); continue; }
      const { half, solids, world } = wallPieces(w, f);
      for (const [a, b] of solids) W.poly(on, [world(a, -half), world(b, -half), world(b, half), world(a, half)]);
      for (const op of w.ops) {
        const jambs = (layer: string) => { for (const u of [op.a, op.b]) W.line(layer, world(u, -half), world(u, half)); };
        if (op.kind === 'window') { jambs('WINDOWS'); for (const v of [-half * .6, half * .6]) W.line('WINDOWS', world(op.a, v), world(op.b, v)); }
        else if (op.kind === 'door') {
          jambs('DOORS');
          for (const [a, b] of sideLightSpans(op)) {   // its side lights (#883): glass as a window's, and the post
            for (const v of [-half * .6, half * .6]) W.line('WINDOWS', world(a, v), world(b, v));
            const p = a === op.a ? b : a - op.side_lights!.bar, q = p + op.side_lights!.bar;
            W.poly('DOORS', [world(p, -.05), world(q, -.05), world(q, .05), world(p, .05)]);
          }
        }
      }
    }
    for (const b of f.blocks ?? []) for (const loop of blockSection(b, f)) W.poly('WALLS', loop as P[]);
    for (const d of f.doors.flatMap(swingLeaves)) {   // the swing, as plan-walls draws it: leaf open at its angle, and the arc the free end sweeps
      if (d.overhead) {                   // an overhead door: the closed leaf and the raised leaf's track (#552)
        const o = overheadDoorPlan(d);
        W.line('DOORS', o.leaf[0], o.leaf[1]);
        W.poly('DOORS', o.track);
        continue;
      }
      if (d.form === 'folding') {         // a folding door: its panels half folded and the way they run (#883)
        const s = foldSymbol(d);
        for (let i = 1; i < s.leaves.length; i++) W.line('DOORS', s.leaves[i - 1], s.leaves[i]);
        W.line('DOORS', ...s.track);
        continue;
      }
      if (!hasSwing(d)) {                 // a sliding door: its panels, where it goes and the arrow (#357)
        const s = slideSymbol(d);
        for (const p of [...s.panels, ...s.dashed, ...(s.slot ? [s.slot] : [])]) W.poly('DOORS', p);
        for (const [a, b] of s.arrow) W.line('DOORS', a, b);
        continue;
      }
      const [x, y] = d.hinge, [u, v] = d.free, [nx, ny] = d.opens_vec ?? ({ n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] } as const)[d.opens];
      const dx = u - x, dy = v - y, sign = dx * ny - dy * nx > 0 ? 1 : -1, ang = Math.min(180, Math.abs(d.swing)) * Math.PI / 180;
      const r = Math.hypot(dx, dy), a0 = Math.atan2(dy, dx), a1 = a0 + sign * ang;
      W.arc('DOORS', [x, y], r, deg(sign > 0 ? a0 : a1), deg(sign > 0 ? a1 : a0));
      W.line('DOORS', [x, y], [x + r * Math.cos(a1), y + r * Math.sin(a1)]);
    }
    if (on.has('openings')) {              // opening widths beside each opening
      for (const op of ops) {
        const cw = f.walls.find((x) => x.src === op.wall && x.arc);
        if (cw) {                          // a curved wall: beside the opening's middle on the arc, along its tangent there
          const fr = arcFrame(cw.arc!, (op.a + op.b) / 2, cw.thickness! / 2 + .15);
          let rot = deg(Math.atan2(fr.t[1], fr.t[0])); if (rot > 90 && rot <= 270) rot -= 180;
          W.text('OPENINGS', fr.p as P, lengthText(op.b - op.a, units), .12, rot);
          continue;
        }
        const l = lines.find((x) => x.src === op.wall)!, L = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]) || 1;
        const ux = (l.to[0] - l.from[0]) / L, uy = (l.to[1] - l.from[1]) / L, m = (op.a + op.b) / 2, off = l.thickness / 2 + .15;
        let rot = deg(Math.atan2(uy, ux)); if (rot > 90 && rot <= 270) rot -= 180;
        W.text('OPENINGS', [l.from[0] + ux * m - uy * off, l.from[1] + uy * m + ux * off], lengthText(op.b - op.a, units), .12, rot);
      }
    }
  }
  if (on.has('furniture')) {
    for (const it of f.furniture) {
      if (it.type === 'cylinder' && it.at) { W.circle('FURNITURE', [Number(it.at[0]), Number(it.at[1])], Number(it.r ?? .3)); continue; }
      const fp = itemFootprint(it) ?? (itemRect(it) && (([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d]] as P[])(itemRect(it)!));
      if (fp) W.poly('FURNITURE', fp);
    }
    for (const st of f.stairs) if (st.winders || st.shape === 'spiral') {      // wedge steps: each one's outline, and the walking line with its arrow
      const L = stairLayout(st, f.height);
      for (const part of L.parts) for (const t of part.treads) W.poly('STAIRS', treadPoly(t));
      if (L.spiral) W.circle('STAIRS', L.spiral.centre, L.spiral.pole);
      const line = walkingLine(L);
      for (const run of [line.points, line.head]) for (let i = 0; i + 1 < run.length; i++) W.line('STAIRS', run[i]!, run[i + 1]!);
    } else { const [a, b, c, d] = st.rect; W.poly('STAIRS', [[a, b], [c, b], [c, d], [a, d]]); }
    for (const wl of f.wells ?? []) if (wl.polys) for (const p of wl.outline ? [wl.outline] : wl.polys) W.poly('STAIRS', p);
    else for (const [a, b, c, d] of wl.rects) W.poly('STAIRS', [[a, b], [c, b], [c, d], [a, d]]);
  }
  if (electrical) {
    for (const it of f.devices) if (it.at) { W.circle('ELECTRICAL', [Number(it.at[0]), Number(it.at[1])], .08); W.text('ELECTRICAL', [Number(it.at[0]), Number(it.at[1]) + .2], String(it.kind ?? it.type), .1); }
    for (const it of f.lamps) if (it.at) { W.circle('ELECTRICAL', [Number(it.at[0]), Number(it.at[1])], .12); W.text('ELECTRICAL', [Number(it.at[0]), Number(it.at[1]) + .25], String(it.name ?? 'lamp'), .1); }
  }
  if (on.has('dims')) chains(W, planDimensions(f).chains, buildingBox(f), units);
  if (on.has('grid')) grid(W, buildingBox(f));
}

function buildingBox(f: Floor): [number, number, number, number] {
  const r = f.walls.map((w) => w.rect);
  if (!r.length) return [0, 0, 1, 1];
  return [Math.min(...r.map((x) => x[0])), Math.min(...r.map((x) => x[1])), Math.max(...r.map((x) => x[2])), Math.max(...r.map((x) => x[3]))];
}

/** Dimension chains as plain lines and text: the chain line, a tick and an extension at each point, a figure per span. */
function chains(W: Writer, list: DimChain[], box: [number, number, number, number], units: Units) {
  for (const c of list) {
    const k = c.axis, o = 1 - k;       // k: along the chain, o: across it
    let across: number;
    if (c.side) {
      const out = c.side === 'n' || c.side === 'e' ? 1 : -1, edge = out > 0 ? box[o + 2] : box[o];
      across = edge + out * (.5 + .45 * (c.tier ?? 0) + Math.max(0, c.offset));
    } else across = (c.at ?? 0) + c.offset;
    const at = (t: number, u: number): P => k === 0 ? [t, u] : [u, t];
    W.line('DIMENSIONS', at(c.pts[0], across), at(c.pts[c.pts.length - 1], across));
    for (const t of c.pts) W.line('DIMENSIONS', at(t, across - .08), at(t, across + .08));
    for (let i = 0; i + 1 < c.pts.length; i++) {
      const m = (c.pts[i] + c.pts[i + 1]) / 2;
      const [x, y] = at(m, across);
      W.text('DIMENSIONS', k === 0 ? [x, y + .15] : [x - .15, y], lengthText(c.pts[i + 1] - c.pts[i], units), .12, k === 0 ? 0 : 90);
    }
  }
}

function grid(W: Writer, [x0, y0, x1, y1]: [number, number, number, number]) {
  const gx0 = Math.floor(x0), gx1 = Math.ceil(x1), gy0 = Math.floor(y0), gy1 = Math.ceil(y1);
  for (let x = gx0; x <= gx1; x++) W.line('GRID', [x, gy0], [x, gy1]);
  for (let y = gy0; y <= gy1; y++) W.line('GRID', [gx0, y], [gx1, y]);
}

function sitePlan(W: Writer, house: House, on: Set<DrawingLayer>, units: Units) {
  const [px0, py0, px1, py1] = house.site.plot, [fx0, fy0, fx1, fy1] = house.site.footprint;
  W.poly('PLOT', [[px0, py0], [px1, py0], [px1, py1], [px0, py1]]);
  if (on.has('rooms') || on.has('walls')) W.poly('HOUSE', [[fx0, fy0], [fx1, fy0], [fx1, fy1], [fx0, fy1]]);
  if (on.has('walls')) windowWells(W, baseFloor(house));
  for (const f of house.site.features ?? []) for (const poly of footprint(f)) W.poly('SITE-FEATURES', poly);
  if (on.has('furniture')) for (const it of house.site.outdoor ?? []) { const fp = itemFootprint(it); if (fp) W.poly('SITE-ITEMS', fp); }
  if (on.has('dims')) {
    const xs = [px0, fx0, fx1, px1].sort((a, b) => a - b), ys = [py0, fy0, fy1, py1].sort((a, b) => a - b);
    const mk = (key: string, axis: 0 | 1, pts: number[], side: 's' | 'w', tier: number): DimChain => ({ key, kind: 'exterior', axis, pts, side, tier, offset: 0, source: [] });
    chains(W, [mk('s', 0, xs, 's', 0), mk('o', 0, [px0, px1], 's', 1), mk('w', 1, ys, 'w', 0), mk('ow', 1, [py0, py1], 'w', 1)], [px0, py0, px1, py1], units);
  }
  if (on.has('parcel')) {
    const rep = setbackReport(house);
    if (rep) {
      W.poly('PARCEL', rep.outline as P[]);
      if (rep.guide) W.poly('SETBACK', rep.guide as P[]);
    }
  }
  if (on.has('grid')) grid(W, [px0, py0, px1, py1]);
}

/** The whole file round what is drawn: header, line types, the layers in use, the text style. */
function dxfFile(W: Writer, floor: string): Dxf {
  const used = Object.keys(DXF_LAYERS).filter((n) => W.counts[n]);
  const t = (code: number, v: string | number) => [String(code), String(v)];
  const head = [
    ...t(0, 'SECTION'), ...t(2, 'HEADER'), ...t(9, '$ACADVER'), ...t(1, 'AC1009'),
    ...t(9, '$INSUNITS'), ...t(70, 6), ...t(9, '$MEASUREMENT'), ...t(70, 1),
    ...t(0, 'ENDSEC'),
  ];
  const ltypes = [['CONTINUOUS', 'Solid line', '', 0], ['DASHED', 'Dashed', '2 -1', 1.2], ['DASHDOT', 'Dash dot', '3 -.5 .3 -.5', 4.3]] as const;
  const dash = (pat: string) => pat ? pat.split(' ').map(Number) : [];
  const tables = [
    ...t(0, 'SECTION'), ...t(2, 'TABLES'),
    ...t(0, 'TABLE'), ...t(2, 'LTYPE'), ...t(70, ltypes.length),
    ...ltypes.flatMap(([n, d, p, len]) => [...t(0, 'LTYPE'), ...t(2, n), ...t(70, 0), ...t(3, d), ...t(72, 65), ...t(73, dash(p).length), ...t(40, len), ...dash(p).flatMap((x) => t(49, x))]),
    ...t(0, 'ENDTAB'),
    ...t(0, 'TABLE'), ...t(2, 'LAYER'), ...t(70, used.length + 1),
    ...[['0', 7, 'CONTINUOUS'] as [string, number, string], ...used.map((n) => [n, ...DXF_LAYERS[n]] as [string, number, string])].flatMap(([n, col, lt]) => [...t(0, 'LAYER'), ...t(2, n), ...t(70, 0), ...t(62, col), ...t(6, lt)]),
    ...t(0, 'ENDTAB'),
    ...t(0, 'TABLE'), ...t(2, 'STYLE'), ...t(70, 1), ...t(0, 'STYLE'), ...t(2, 'STANDARD'), ...t(70, 0), ...t(40, 0), ...t(41, 1), ...t(50, 0), ...t(71, 0), ...t(42, .2), ...t(3, 'txt'), ...t(4, ''), ...t(0, 'ENDTAB'),
    ...t(0, 'ENDSEC'),
  ];
  const lines = [...head, ...tables, ...t(0, 'SECTION'), ...t(2, 'ENTITIES'), ...W.out, ...t(0, 'ENDSEC'), ...t(0, 'EOF')];
  return { dxf: lines.join('\n') + '\n', layers: Object.fromEntries(used.map((n) => [n, W.counts[n]])), floor };
}

export function drawingDxf(house: House, opts: DxfOptions = {}): Dxf {
  house = forOthers(house, opts.planned);   // a planned part (#843) is not drawn for others unless asked for
  const site = opts.site || opts.floor === 'site';
  const floor = site ? undefined : opts.floor ? house.floors.find((f) => f.id === opts.floor) : house.floors[0];
  if (!site && !floor) throw Error(`No floor '${opts.floor}'; floors: ${house.floors.map((f) => f.id).join(', ')}, site`);
  const units = opts.units ?? 'mm', on = new Set<DrawingLayer>(opts.layers ?? (opts.electrical ? ['rooms', 'walls', 'labels'] : defaultLayers(!!site)));
  const W = new Writer();
  if (site) sitePlan(W, house, on, units); else floorPlan(W, house, floor!, on, units, !!opts.electrical);
  return dxfFile(W, site ? 'site' : floor!.id);
}

/** A facade (#874) in metres: x from the building's left end as seen, y the height over the ground floor. The lines are
 *  the drawing's own (facade.ts), one layer a line weight, and one each for the pieces, blinds and lamps outside (#907); the marks for the levels and the dimensions beside them. */
export function facadeDxf(house: House, side: FacadeSide, opts: PlannedOption & SheetLanguage & { building?: string | null; units?: Units; models?: FacadeModels; loose?: boolean } = {}): Dxf & { name: string } {
  const d = facadeSvg(house, side, { ...opts, bare: true, scale: 100 }), W = new Writer(), units = opts.units ?? 'mm';
  for (const l of d.lines) W.line(`FACADE-${(l.of ?? l.kind).toUpperCase()}`, l.a, l.b);
  W.poly('GROUND', d.ground, false);
  const xs = d.lines.flatMap((l) => [l.a[0], l.b[0]]), x1 = xs.reduce((a, b) => Math.max(a, b), d.length), x0 = xs.reduce((a, b) => Math.min(a, b), 0);
  for (const l of d.levels) { W.line('LEVELS', [d.length, l.z], [x1 + 1, l.z]); W.text('LEVELS', [x1 + 2.2, l.z], l.label, .15); }
  const low = d.ground.reduce((m, p) => Math.min(m, p[1]), Infinity) - .5, y = low - .3;
  const dim = (a: P, b: P, off: P) => {                 // a dimension line, its ticks and its figure
    W.line('DIMENSIONS', a, b);
    for (const p of [a, b]) W.line('DIMENSIONS', [p[0] - off[0] * .08, p[1] - off[1] * .08], [p[0] + off[0] * .08, p[1] + off[1] * .08]);
    W.text('DIMENSIONS', [(a[0] + b[0]) / 2 + (off[0] ? -.15 : 0), (a[1] + b[1]) / 2 + (off[1] ? .15 : 0)], lengthText(Math.hypot(b[0] - a[0], b[1] - a[1]), units), .15, off[0] ? 90 : 0);
  };
  dim([0, y], [d.length, y], [0, 1]);
  d.heights.slice(1).forEach((z, i) => dim([x0 - 1, d.heights[i]!], [x0 - 1, z], [1, 0]));
  return { ...dxfFile(W, side), name: d.name };
}
