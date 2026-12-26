// Walls from a picture of a plan (#590): a grey picture in, straight wall pieces with a thickness and a confidence out.
// Plain image processing, the same answer every time; no service, no files, no DOM. src/core/trace-suggest.ts puts the
// result in the house. The steps:
//   1. the picture is resampled to about 1 cm per pixel and turned so its walls lie along the pixel rows and columns;
//   2. ink is what is clearly darker than the paper round it; specks and small marks (text, symbols) are dropped;
//   3. long straight bars of ink are found along both directions: a thick one is a solid wall, two thin ones a wall's
//      thickness apart are a wall drawn with lines. One thin line alone (a dimension, a border) is no wall, nor are
//      three or more evenly spaced ones (stair treads, a window's panes);
//   4. pieces in line are merged, ends brought to the centre line of the wall they meet, and each piece scored.
//   5. the gap between two pieces in line is looked at (trace-openings.ts, #612): a door, a window, a plain opening or nothing.
// Not found: slanting and curved walls, walls drawn as one thin line, pale fills without an outline.

import { fineEnd, fineFaces, jambsInside, type Look } from './trace-edges.ts';
import { lookAtGap, type GapSeen } from './trace-openings.ts';

export type Px = [number, number];
/** 0 is black, 255 white; row by row from the top left. */
export interface Raster { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export interface TracedWall {
  /** The centre line, in the given picture's pixels (x right, y down, 0 at the picture's left and top edge). */
  from: Px; to: Px;
  /** metres */
  thickness: number;
  /** 0 to 1; TRACE_LIKELY and up are worth taking unless seen to be wrong */
  confidence: number;
  drawn: 'solid' | 'lines';
  /** Whether each end meets another wall (then it lies on that one's centre line); a free end is where the ink stops. */
  meets: [boolean, boolean];
}
/** What a gap between two walls in line shows (#612). */
export interface TracedOpening {
  /** the two pieces, by their place in `walls` */
  walls: [number, number];
  /** the gap's ends on the centre line, picture pixels */
  from: Px; to: Px;
  kind: GapSeen['kind'];
  /** 0 to 1 */
  confidence: number;
  /** a door with one swing arc: the jamb the leaf hangs on, and where its tip stands when open */
  hinge?: Px; swing?: Px;
  /** a door drawn with two hinged leaves, or with two sliding past each other */
  leaves?: GapSeen['leaves'];
}
export interface PlanTrace {
  walls: TracedWall[];
  /** Openings left between pieces in line, 0.5 to 3 m wide: doors and windows, or a wall that was missed. */
  gaps: number;
  /** How far the walls are turned from the picture's edges, degrees in pixel coordinates (clockwise as seen). */
  turned: number;
  /** Gaps that look like openings; absent when none does. */
  openings?: TracedOpening[];
}
export const TRACE_LIKELY = 0.5;
/** How sure an opening is, in a word (#612). */
export const openingWord = (confidence: number): 'clear' | 'likely' | 'unsure' => (confidence >= 0.8 ? 'clear' : confidence >= 0.6 ? 'likely' : 'unsure');
/** The coarsest picture that can be traced: a 10 cm wall is then 2.5 pixels wide. */
export const TRACE_MAX_MPP = 0.04;
/** The longest side worth reading: more pixels are reduced before tracing. */
export const TRACE_MAX_SIDE = 2400;

const FINE = 0.0125;                       // metres per working pixel, when the picture has them
const MIN_WALL = 0.055, MAX_SOLID = 0.7, MIN_PAIR = 0.075, MAX_PAIR = 0.45;     // wall thickness, metres
const MIN_PIECE = 0.3, MIN_SHARED = 0.25, GAP_MIN = 0.5, GAP_MAX = 3;

/** The picture as worked on; `off` marks what lies outside it. */
interface Work { width: number; height: number; data: Uint8Array; off: Uint8Array }
interface Grid { w: number; h: number; ink: Uint8Array; /** the ink before the small marks are dropped */ all?: Uint8Array; /** the darkest ink's grey, and whether the sheet is dark with pale lines (then greys are turned round) */ dark?: number; negative?: boolean }
/** A straight bar along x: columns x0..x1, rows y0..y1 (working pixels, ends exclusive). */
interface Bar { x0: number; x1: number; y0: number; y1: number }
/** A wall piece in metres, in the turned frame: `c` across, `a` to `b` along. */
interface Piece { axis: 0 | 1; c: number; a: number; b: number; t: number; drawn: 'solid' | 'lines'; score: number; joinA: boolean; joinB: boolean; meetA: boolean; meetB: boolean; group: number }

export class TraceError extends Error { constructor(readonly code: 'coarse' | 'scale', message: string) { super(message); } }

/** `mpp`: metres per pixel of `picture`, from the underlay's calibration. */
export function tracePlan(picture: Raster, mpp: number): PlanTrace {
  if (!(mpp > 0) || !Number.isFinite(mpp)) throw new TraceError('scale', 'the picture needs a scale');
  const { width: W, height: H } = picture;
  if (picture.data.length !== W * H) throw new TraceError('scale', 'the picture is not one byte a pixel');
  const s = Math.max(mpp, FINE, Math.max(W, H) * mpp / 2600);
  if (s > TRACE_MAX_MPP) throw new TraceError('coarse', `one pixel is ${(s * 100).toFixed(1)} cm: a wall is too few pixels wide to trace (at most ${TRACE_MAX_MPP * 100} cm)`);
  const step = s / mpp;
  let work = resample(picture, step, 0), grid = inkOf(work, s);
  const turned = skewOf(grid);
  if (turned) { work = resample(picture, step, turned); grid = inkOf(work, s); }

  const pieces = [...piecesAlong(grid, s, 0), ...piecesAlong(transpose(grid), s, 1)];
  const cos = Math.cos(turned * DEG), sin = Math.sin(turned * DEG);
  const back = (u: number, v: number): Px => {            // turned frame, metres, to the given picture's pixels
    const x = (u / s - grid.w / 2) * step, y = (v / s - grid.h / 2) * step;
    return [W / 2 + x * cos - y * sin, H / 2 + x * sin + y * cos];
  };
  // the edges again, from the picture itself and finer than a working pixel (#677)
  const grey = (u: number, v: number): number => {
    const [X, Y] = back(u, v), x = X - 0.5, y = Y - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return NaN;
    const i = y0 * W + x0, d = picture.data, g = (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + W] * (1 - fx) + d[i + W + 1] * fx) * fy;
    return grid.negative ? 255 - g : g;
  };
  const looks: [Look, Look] = [grey, (u, v) => grey(v, u)];
  const shades = { dark: grid.dark!, px: mpp };
  const merged = align(merge(pieces).map((p, _i, all) => {
    const w = fineFaces(looks[p.axis], p, shades), [a, b] = freeEnds(p, all);
    return { ...w, a: (a ? fineEnd(looks[p.axis], w, 'a', shades) : null) ?? w.a, b: (b ? fineEnd(looks[p.axis], w, 'b', shades) : null) ?? w.b };
  }));
  const gaps = join(merged);
  score(merged);
  const sides = [{ ...grid, ink: grid.all! }, transpose({ ...grid, ink: grid.all! })];
  let taken = merged.filter((p) => p.b - p.a >= MIN_PIECE && p.score >= 0.25);
  const seen = gaps.flatMap(([p, q]) => {
    // a wall standing into the gap: no opening there
    if (taken.some((x) => x.axis !== p.axis && x.c > p.b + 0.05 && x.c < q.a - 0.05 && x.a <= p.c + p.t / 2 + 0.05 && x.b >= p.c - p.t / 2 - 0.05)) return [];
    // and no wall as thick lies in the gap: then these two are not neighbours
    if (taken.some((x) => x !== p && x !== q && x.axis === p.axis && Math.abs(x.c - p.c) < p.t && x.a < q.a - 0.05 && x.b > p.b + 0.05 && x.t >= Math.min(p.t, q.t) - 0.05)) return [];
    const look = lookAtGap(sides[p.axis], s, p.c, (p.t + q.t) / 2, p.b, q.a);
    return look && taken.includes(p) && taken.includes(q) ? [{ p, q, look }] : [];
  });
  // where the swings show that jamb lines cover the openings' edges, the walls beside a door or a window end that much sooner
  const told = seen.flatMap(({ p, q, look }) => {
    if (look.kind !== 'door' || look.leaves || !look.hinge || !look.swing) return [];
    const end = look.hinge[0] === p.b ? 0 : 1, side = Math.sign(look.swing[1] - p.c), grey = looks[p.axis];
    const b = fineEnd(grey, p, 'b', shades, side), a = fineEnd(grey, q, 'a', shades, side);
    if (a === null || b === null) return [];
    p.b = b; q.a = a;
    look.hinge[0] = look.swing[0] = end ? q.a : p.b;
    const d = jambsInside(grey, { c: p.c, t: (p.t + q.t) / 2, u0: p.b, u1: q.a }, end, side, Math.abs(look.swing[1] - p.c), shades);
    return d === null ? [] : [d];
  }).sort((x, y) => x - y), jamb = told.length ? told[told.length >> 1]! : 0;
  if (jamb >= 0.006) for (const { p, q, look } of seen) if (look.kind === 'window' || (look.kind === 'door' && look.confidence >= 0.7)) {
    p.b -= jamb; q.a += jamb;
    if (look.hinge) look.hinge[0] += look.hinge[0] < (p.b + q.a) / 2 ? -jamb : jamb;
    if (look.swing) look.swing[0] = look.hinge![0];
  }
  // a window's own panes can read as a thin wall across it: they are the window
  taken = taken.filter((x) => !(x.drawn === 'lines' && seen.some(({ p, q, look }) => look.kind === 'window' && x.axis === p.axis && x !== p && x !== q
    && Math.abs(x.c - p.c) <= p.t / 4 && x.t < p.t - 0.05 && x.a >= p.b - 0.1 && x.b <= q.a + 0.1)));
  const walls = taken.map((p): TracedWall => ({
    from: p.axis ? back(p.c, p.a) : back(p.a, p.c), to: p.axis ? back(p.c, p.b) : back(p.b, p.c),
    thickness: Math.round(p.t * 1000) / 1000, confidence: Math.round(p.score * 100) / 100, drawn: p.drawn, meets: [p.meetA, p.meetB],
  }));
  const found = seen.map(({ p, q, look }): TracedOpening => {
    const at = (u: number, v: number) => (p.axis ? back(v, u) : back(u, v));
    return { walls: [taken.indexOf(p), taken.indexOf(q)], from: at(p.b, p.c), to: at(q.a, p.c), kind: look.kind, confidence: look.confidence,
      ...(look.hinge ? { hinge: at(...look.hinge), swing: at(...look.swing!) } : {}), ...(look.leaves ? { leaves: look.leaves } : {}) };
  });
  return { walls, gaps: gaps.length, turned, ...(found.length ? { openings: found } : {}) };
}

const DEG = Math.PI / 180;

// ---- 1. the working picture --------------------------------------------------------------------------------------

/** The picture at `step` of its pixels per working pixel, turned by `deg`. */
function resample(p: Raster, step: number, deg: number): Work {
  const cos = Math.cos(deg * DEG), sin = Math.sin(deg * DEG);
  const w = Math.max(1, Math.ceil((p.width * Math.abs(cos) + p.height * Math.abs(sin)) / step)), h = Math.max(1, Math.ceil((p.width * Math.abs(sin) + p.height * Math.abs(cos)) / step));
  const out = new Uint8Array(w * h), off = new Uint8Array(w * h), n = Math.max(1, Math.round(step)), { width: W, height: H, data } = p;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : data[y * W + x]);
  for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) {
    let sum = 0, k = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = (X + (i + 0.5) / n - w / 2) * step, v = (Y + (j + 0.5) / n - h / 2) * step;
      const x = W / 2 + u * cos - v * sin - 0.5, y = H / 2 + u * sin + v * cos - 0.5;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
      let g = 0, weight = 0;
      if (a >= 0) { const q = (1 - fx) * (1 - fy); g += a * q; weight += q; }
      if (b >= 0) { const q = fx * (1 - fy); g += b * q; weight += q; }
      if (c >= 0) { const q = (1 - fx) * fy; g += c * q; weight += q; }
      if (d >= 0) { const q = fx * fy; g += d * q; weight += q; }
      if (weight > 1e-6) { sum += g / weight; k++; }
    }
    if (k) out[Y * w + X] = Math.round(sum / k); else off[Y * w + X] = 1;
  }
  return { width: w, height: h, data: out, off };
}

// ---- 2. ink ------------------------------------------------------------------------------------------------------

function inkOf(p: Work, s: number): Grid {
  const { width: w, height: h, off } = p, n = w * h;
  let data = p.data;
  const hist = new Uint32Array(256);
  let inside = 0;
  for (let i = 0; i < n; i++) if (!off[i]) { hist[data[i]]++; inside++; }
  const level = (hs: Uint32Array, total: number, part: number) => { let k = 0; for (let v = 0; v < 256; v++) { k += hs[v]; if (k >= total * part) return v; } return 255; };
  const negative = level(hist, inside, 0.5) < 100;
  if (negative) {               // white lines on a dark sheet
    data = data.map((v) => 255 - v);
    hist.reverse();
  }
  const dark = level(hist, inside, 0.005);
  // the paper's grey, block by block, so a shadow across a photographed plan is not ink
  const B = Math.max(16, Math.round(1.2 / s)), bw = Math.ceil(w / B), bh = Math.ceil(h / B), paper = new Float32Array(bw * bh);
  const local = new Uint32Array(256);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    local.fill(0);
    let k = 0;
    for (let y = by * B; y < Math.min(h, (by + 1) * B); y++) for (let x = bx * B; x < Math.min(w, (bx + 1) * B); x++) if (!off[y * w + x]) { local[data[y * w + x]]++; k++; }
    paper[by * bw + bx] = k ? level(local, k, 0.75) : 0;
  }
  const lift = new Float32Array(bw * bh);        // a block inside a dark fill takes its neighbours' paper
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let m = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const x = bx + i, y = by + j; if (x >= 0 && y >= 0 && x < bw && y < bh) m = Math.max(m, paper[y * bw + x]); }
    lift[by * bw + bx] = m;
  }
  const raw = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / B) * bw;
    for (let x = 0; x < w; x++) {
      const pap = lift[row + Math.floor(x / B)];
      if (!off[y * w + x] && pap - dark > 40 && data[y * w + x] < pap - 0.38 * (pap - dark)) raw[y * w + x] = 1;
    }
  }
  // specks go, pinholes close
  const ink = raw.slice();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, k = raw[i - w - 1] + raw[i - w] + raw[i - w + 1] + raw[i - 1] + raw[i + 1] + raw[i + w - 1] + raw[i + w] + raw[i + w + 1];
    if (raw[i] ? k < 2 : k > 5) ink[i] = raw[i] ? 0 : 1;
  }
  const all = ink.slice();
  dropMarks(ink, w, h, s);
  return { w, h, ink, all, dark, negative };
}

/** Drops separate marks smaller than 90 cm both ways (letters, figures, arrows), unless one is a solid bar. */
function dropMarks(ink: Uint8Array, w: number, h: number, s: number): void {
  const seen = new Uint8Array(ink.length), stack: number[] = [], members: number[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    members.length = 0;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w;
      members.push(i);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const X = x + k, Y = y + j, q = Y * w + X;
        if (X >= 0 && Y >= 0 && X < w && Y < h && ink[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    const bw = (x1 - x0 + 1) * s, bh = (y1 - y0 + 1) * s;
    if (Math.max(bw, bh) >= 0.9) continue;
    const bar = Math.max(bw, bh) >= MIN_PIECE && Math.min(bw, bh) >= MIN_WALL && members.length * s * s >= 0.85 * bw * bh;
    if (!bar) for (const i of members) ink[i] = 0;
  }
}

/** The angle the ink's straight edges lie at: where their points, seen along it, pile up in the fewest rows. */
function skewOf(g: Grid): number {
  const { w, h, ink } = g, xs: number[] = [], ys: number[] = [];
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
    const i = y * w + x;
    if (ink[i] && (!ink[i - 1] || !ink[i - w])) { xs.push(x - w / 2); ys.push(y - h / 2); }
  }
  const stride = Math.max(1, xs.length / 16000), n = Math.floor(xs.length / stride), R = Math.ceil(Math.hypot(w, h) / 2) + 2;
  if (n < 50) return 0;
  const hu = new Uint32Array(2 * R + 1), hv = new Uint32Array(2 * R + 1);
  const pile = (deg: number, bin: number) => {
    hu.fill(0); hv.fill(0);
    const c = Math.cos(deg * DEG) / bin, q = Math.sin(deg * DEG) / bin;
    for (let k = 0; k < n; k++) { const i = Math.floor(k * stride), x = xs[i], y = ys[i]; hu[Math.round(x * c + y * q) + R]++; hv[Math.round(y * c - x * q) + R]++; }
    let sum = 0;
    for (let k = 0; k < hu.length; k++) sum += hu[k] * hu[k] + hv[k] * hv[k];
    return sum;
  };
  const best = (from: number, to: number, by: number, bin: number) => {
    let top = -1, at = 0;
    for (let k = 0; from + k * by <= to + 1e-9; k++) { const d = from + k * by, v = pile(d, bin); if (v > top) { top = v; at = d; } }
    return at;
  };
  const coarse = best(-45, 44.5, 0.5, 3), fine = best(coarse - 0.6, coarse + 0.6, 0.05, 1);
  return Math.abs(fine) < 0.08 ? 0 : Math.round(fine * 100) / 100;
}

const transpose = (g: Grid): Grid => {
  const ink = new Uint8Array(g.ink.length);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) ink[x * g.h + y] = g.ink[y * g.w + x];
  return { w: g.h, h: g.w, ink };
};

// ---- 3. bars, and walls from them --------------------------------------------------------------------------------

/** For every ink pixel the length of the straight run through it along the rows; holes of 2 pixels do not end one. */
function runs(g: Grid): Uint16Array {
  const out = new Uint16Array(g.ink.length);
  for (let y = 0; y < g.h; y++) {
    const row = y * g.w;
    for (let x = 0; x < g.w;) {
      if (!g.ink[row + x]) { x++; continue; }
      let end = x + 1;
      for (let k = end, hole = 0; k < g.w && hole <= 2; k++) if (g.ink[row + k]) { end = k + 1; hole = 0; } else hole++;
      out.fill(Math.min(65535, end - x), row + x, row + end);
      x = end;
    }
  }
  return out;
}

/** The straight bars along the rows. */
function bars(g: Grid, s: number): Bar[] {
  const { w, h, ink } = g, along = runs(g), acrossT = runs(transpose(g));
  const least = Math.round(0.25 / s), long = 0.9 / s;
  type Open = Bar & { top: number; bottom: number; tops: number[]; bottoms: number[]; last: number };
  let open: Open[] = [];
  const out: Bar[] = [];
  const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
  const close = (o: Open) => { if (o.last + 1 - o.x0 >= least) out.push({ x0: o.x0, x1: o.last + 1, y0: mid(o.tops), y1: mid(o.bottoms) }); };
  for (let x = 0; x <= w; x++) {
    if (x < w) for (let y = 0; y < h;) {
      const on = (Y: number) => { const i = Y * w + x, r = along[i]; return ink[i] === 1 && r >= least && (r >= long || r >= 1.3 * acrossT[x * h + Y]); };
      if (!on(y)) { y++; continue; }
      const y0 = y;
      while (y < h && on(y)) y++;
      const o = open.find((q) => q.last < x && Math.abs(q.top - y0) <= 2 && Math.abs(q.bottom - y) <= 2);
      if (o) { o.last = x; o.tops.push(y0); o.bottoms.push(y); o.top += (y0 - o.top) * 0.2; o.bottom += (y - o.bottom) * 0.2; }
      else open.push({ x0: x, x1: x, y0, y1: y, top: y0, bottom: y, tops: [y0], bottoms: [y], last: x });
    }
    open = open.filter((o) => { if (x < w && x - o.last <= 3) return true; close(o); return false; });
  }
  return out;
}

function piecesAlong(g: Grid, s: number, axis: 0 | 1): Piece[] {
  const all = bars(g, s).map((b) => ({ a: b.x0 * s, b: b.x1 * s, top: b.y0 * s, bottom: b.y1 * s }));
  const len = (b: { a: number; b: number }) => b.b - b.a;
  const thin = all.filter((b) => b.bottom - b.top < MIN_WALL).sort((p, q) => (p.bottom - p.top) - (q.bottom - q.top));
  // a pen can be thick too: a solid wall is clearly thicker than the drawing's lines
  let half = thin.reduce((n, b) => n + len(b), 0) / 2, pen = 0;
  for (const b of thin) { pen = b.bottom - b.top; half -= len(b); if (half <= 0) break; }
  const solidFrom = Math.max(MIN_WALL, 1.8 * pen);
  const piece = (a: number, b: number, top: number, bottom: number, drawn: Piece['drawn'], score: number): Piece => ({ axis, a, b, c: (top + bottom) / 2, t: bottom - top, drawn, score, joinA: false, joinB: false, meetA: false, meetB: false, group: -1 });
  const solid: Piece[] = [], lines: { a: number; b: number; top: number; bottom: number }[] = [];
  for (const b of all) {
    const t = b.bottom - b.top;
    if (t < solidFrom) lines.push(b);
    else if (t <= MAX_SOLID && len(b) >= 1.2 * t) solid.push(piece(b.a, b.b, b.top, b.bottom, 'solid', 0.92));
  }

  // two lines a wall apart
  lines.sort((p, q) => p.top - q.top);
  const pairs: { i: number; j: number; a: number; b: number; t: number }[] = [];
  const shared = (p: { a: number; b: number }, q: { a: number; b: number }) => Math.min(p.b, q.b) - Math.max(p.a, q.a);
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const p = lines[i], q = lines[j], t = q.bottom - p.top;
    if (q.top - p.top > MAX_PAIR) break;
    if (t < MIN_PAIR || t > MAX_PAIR || q.top - p.bottom < 1.5 * s || shared(p, q) < MIN_SHARED) continue;
    pairs.push({ i, j, a: Math.max(p.a, q.a), b: Math.min(p.b, q.b), t });
  }
  // the nearest pair first, but a long one before a short one at much the same distance
  const rank = (p: { a: number; b: number; t: number }) => p.t * (1 + 0.5 / (p.b - p.a));
  pairs.sort((p, q) => rank(p) - rank(q));
  const used = lines.map(() => [] as { a: number; b: number }[]);
  const out: Piece[] = [];
  for (const p of pairs) {
    const A = lines[p.i], B = lines[p.j], gap = B.top - A.bottom;
    // where a third line lies between them, or one outside at much the same distance, they are a window's
    // panes, stair treads or shelves: that stretch is no wall
    const others = lines.filter((l, k) => {
      if (k === p.i || k === p.j || shared(l, p) < MIN_PIECE || l.bottom < A.top - 2 * gap || l.top > B.bottom + 2 * gap) return false;
      if (l.top > A.top && l.bottom < B.bottom) return true;
      const below = l.top > B.top, d = below ? l.top - B.bottom : A.top - l.bottom, middle = below ? B : A;
      return d > 0.55 * gap && d < 1.8 * gap && shared(l, p) >= 0.8 * (p.b - p.a) && middle.b - middle.a <= 1.25 * (p.b - p.a);
    });
    for (const [a, b] of without([p.a, p.b], [...others, ...used[p.i], ...used[p.j]])) {
      if (b - a < MIN_SHARED) continue;
      const w = piece(a, b, A.top, B.bottom, 'lines', 0.8);
      // thin lines in line with a solid wall, starting where it ends: a window in it, which stays a gap
      if (solid.some((q) => Math.abs(q.c - w.c) <= 0.06 && w.t <= q.t + 0.05 && Math.min(Math.abs(q.a - w.b), Math.abs(q.b - w.a)) <= 0.12)) continue;
      used[p.i].push({ a, b }); used[p.j].push({ a, b });
      out.push(w);
    }
  }
  return [...solid, ...out];
}

// ---- 4. pieces to walls ------------------------------------------------------------------------------------------

/** The parts of a stretch that none of `cuts` covers. */
function without([a, b]: [number, number], cuts: { a: number; b: number }[]): [number, number][] {
  const out: [number, number][] = [];
  let at = a;
  for (const c of [...cuts].sort((p, q) => p.a - q.a)) { if (c.a > at) out.push([at, Math.min(b, c.a)]); at = Math.max(at, c.b); if (at >= b) return out; }
  out.push([at, b]);
  return out;
}

const inLine = (p: Piece, q: Piece, thicker = 0.06) => p.axis === q.axis && Math.abs(p.c - q.c) <= Math.max(0.03, 0.2 * Math.min(p.t, q.t)) && Math.abs(p.t - q.t) <= thicker;

/** Pieces in line become one where only a small break, or a crossing wall, parts them. */
function merge(pieces: Piece[]): Piece[] {
  const out = [...pieces].sort((p, q) => p.a - q.a);
  for (let again = true; again;) {
    again = false;
    outer: for (let i = 0; i < out.length; i++) for (let j = 0; j < out.length; j++) {
      const p = out[i], q = out[j];
      if (i === j || q.a < p.a || !inLine(p, q)) continue;
      const gap = q.a - p.b, crossed = gap <= MAX_SOLID && pieces.some((x) => x.axis !== p.axis && x.a <= p.c + 0.1 && x.b >= p.c - 0.1 && x.c - x.t / 2 <= p.b + 0.06 && x.c + x.t / 2 >= q.a - 0.06);
      if (gap > 0.18 && !crossed) continue;
      const lp = p.b - p.a, lq = q.b - q.a, sum = lp + lq;
      out[i] = { ...p, a: Math.min(p.a, q.a), b: Math.max(p.b, q.b), c: (p.c * lp + q.c * lq) / sum, t: (p.t * lp + q.t * lq) / sum, drawn: lp >= lq ? p.drawn : q.drawn, score: Math.max(p.score, q.score) };
      out.splice(j, 1);
      again = true;
      break outer;
    }
  }
  return out;
}

/** Pieces of one wall on either side of a door share its line; thicknesses within 8 mm are one. */
function align(ps: Piece[]): Piece[] {
  const len = (p: Piece) => p.b - p.a;
  const even = (group: Piece[], key: 'c' | 't') => { const sum = group.reduce((n, p) => n + len(p), 0), v = group.reduce((n, p) => n + p[key] * len(p), 0) / sum; for (const p of group) p[key] = v; };
  const cluster = (list: Piece[], key: 'c' | 't', by: number, also: (p: Piece, q: Piece) => boolean) => {
    const sorted = [...list].sort((p, q) => p[key] - q[key]);
    let group: Piece[] = [];
    for (const p of sorted) {
      if (group.length && (p[key] - group[0][key] > by || !group.some((q) => also(p, q)))) { even(group, key); group = []; }
      group.push(p);
    }
    if (group.length) even(group, key);
  };
  for (const axis of [0, 1]) cluster(ps.filter((p) => p.axis === axis), 'c', 0.025, (p, q) => Math.max(p.a, q.a) - Math.min(p.b, q.b) <= GAP_MAX);
  cluster(ps, 't', 0.008, () => true);
  return ps;
}

/** Which ends of a piece no crossing wall takes: `join` leaves those where the ink stops. */
function freeEnds(p: Piece, ps: Piece[]): [boolean, boolean] {
  const meets = (at: number) => ps.some((q) => q.axis !== p.axis && p.c >= q.a - 0.1 - p.t / 2 && p.c <= q.b + 0.1 + p.t / 2 && Math.abs(at - q.c) <= q.t / 2 + 0.1);
  return [!meets(p.a), !meets(p.b)];
}

/** Ends go to the centre line of the wall they meet. Groups what hangs together; returns the openings left. */
function join(ps: Piece[]): [Piece, Piece][] {
  const parent = ps.map((_, i) => i), root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const ends = ps.map((p, i) => (['a', 'b'] as const).map((end) => {
    let best = -1, near = Infinity;
    ps.forEach((q, k) => {
      if (q.axis === p.axis || p.c < q.a - 0.1 - p.t / 2 || p.c > q.b + 0.1 + p.t / 2) return;
      const d = Math.abs(p[end] - q.c);
      if (d <= q.t / 2 + 0.1 && d < near) { near = d; best = k; }
    });
    if (best >= 0) parent[root(i)] = root(best);
    return best;
  }));
  const gaps: [Piece, Piece][] = [];
  ps.forEach((p, i) => {
    const next = ps.map((q, k) => ({ q, k })).filter(({ q, k }) => k !== i && inLine(p, q, 0.08) && q.a > p.b).sort((x, y) => x.q.a - y.q.a)[0];
    if (!next) return;
    const gap = next.q.a - p.b;
    if (gap > GAP_MAX) return;
    if (gap >= GAP_MIN) gaps.push([p, next.q]);
    p.joinB = next.q.joinA = true;
    parent[root(i)] = root(next.k);
  });
  const at = ps.map((p) => p.c);
  ps.forEach((p, i) => {
    const [a, b] = ends[i];
    if (a >= 0) { p.a = at[a]; p.joinA = p.meetA = true; }
    if (b >= 0) { p.b = at[b]; p.joinB = p.meetB = true; }
    p.group = root(i);
  });
  return gaps;
}

function score(ps: Piece[]): void {
  const total = new Map<number, number>();
  let solid = 0, lines = 0;
  for (const p of ps) {
    const l = p.b - p.a;
    total.set(p.group, (total.get(p.group) ?? 0) + l);
    if (p.drawn === 'solid') solid += l; else lines += l;
  }
  const most = Math.max(0, ...total.values());
  for (const p of ps) {
    const l = p.b - p.a, group = total.get(p.group)!;
    // furniture, scale bars and dimension lines stand apart from the building; the smallest are letters
    if (group < most && group < 0.9) { p.score = 0; continue; }
    if (group < most) p.score *= group < Math.min(5, 0.5 * most) ? 0.5 : 0.85;
    if (!p.joinA && !p.joinB) p.score *= 0.7; else if (!p.joinA || !p.joinB) p.score *= 0.88;
    if (l < 0.6) p.score *= 0.85;
    // in a drawing with solid walls, a pair of lines is more often something else
    if (p.drawn === 'lines' && solid > 4 && solid > lines) p.score *= 0.6;
  }
}
