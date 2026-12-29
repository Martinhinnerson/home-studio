// Wedge steps (#875, #876): the turn of an L or U stair taken by winders instead of a landing, and the whole of a
// spiral stair. Each step is a polygon between two edges; its depth is measured on the walking line.
//
// The walking line is the middle of the flight, the line the plan draws and the straight flights are measured on. Rules
// differ (300 mm from the wide end in older Swedish guides, the middle of the tread in the UK's Approved Document K for
// stairs under 1 m, midway between the pole and the outer edge for spiral stairs); for house stairs of 80 to 100 cm the
// middle is within all of them, and one line for every kind keeps the figures comparable.
//
// Winders: the edges are spread evenly along the walking line and along the inner side, so no two steps meet in a point.
// The first and last of them reach a little into the flights: as far as makes the wedge steps and the straight steps
// equally deep, but never so little that the narrow ends get under NARROW_END.
export type V2 = [number, number];
export type V3 = [number, number, number];
export type Rect4 = [number, number, number, number];

/** The narrowest a wedge step may get at its inner side: 50 mm, as Approved Document K has it for tapered treads. */
export const NARROW_END = 0.05;
/** How far in from a stair's edge its railing stands (as stair-railing.ts). */
const IN = 0.04;

/** A wedge step in plan: its outline, and the middle of it on the walking line. */
export interface Wedge { poly: V2[]; walk: V2 }
/** Where one steps off a stair that ends in a wedge: the edge crossed, and the way (a unit vector). */
export interface StairExit { edge: [V2, V2]; dir: V2 }
/** A railing's posts along one side: x, y and which step each stands on. */
export type WedgeRail = [number, number, number][];

/** The turn of an L or U stair in the stair's own frame: s along the first flight from its foot, t across towards the turn. */
export interface Turn {
  wedges: Wedge[];
  /** how far the wedge steps reach into the first and the second flight */ before: number; after: number;
  /** the straight steps before and after */ counts: [number, number];
  /** the wedge steps' depth on the walking line, and the least at their narrow end */ going: number; narrow: number;
  /** the turn's outline as rects [s0, t0, s1, t1] */ cover: Rect4[];
  outer: WedgeRail; inner: WedgeRail;
  end: [V2, V2];
}

/** Lay out the turn: flights `w` wide on a footprint `run` long (s) and `across` wide (t), `n` steps of which `count` are wedges. */
export function windersTurn(kind: 'l' | 'u', run: number, across: number, w: number, n: number, count: number, own?: number[]): Turn {
  const c = w / 2, La = run - w, Lb = kind === 'l' ? across - w : run - w;
  const mid = kind === 'l' ? 0 : Math.max(0, across - 2 * w);      // the stretch between a U's two corners
  const q = (Math.PI * c) / 2, A = kind === 'l' ? q : 2 * q + mid;    // the walking line round the turn
  const W = Math.max(1, Math.min(count, n)), rest = n - W;
  const least = Math.max(0, (W * NARROW_END - mid) / 2), even = (La + A + Lb) / n;

  // how far the wedges reach into each flight, for `a` and `b` straight steps: all steps equally deep when that leaves
  // the narrow ends wide enough, else as near as it goes
  const reach = (a: number, b: number): { e1: number; e2: number; spread: number } => {
    const lo1 = Math.min(least, La), lo2 = Math.min(least, Lb);
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    let e1 = a ? clamp(La - a * even, lo1, La) : La, e2 = b ? clamp(Lb - b * even, lo2, Lb) : Lb;
    const off = (e: number, L: number, k: number) => !k || Math.abs(e - (L - k * even)) > 1e-9;
    if (b && off(e1, La, a)) e2 = clamp((W * Lb - b * (A + e1)) / (W + b), lo2, Lb);
    else if (a && off(e2, Lb, b)) e1 = clamp((W * La - a * (A + e2)) / (W + a), lo1, La);
    const goings = [(A + e1 + e2) / W, ...(a ? [(La - e1) / a] : []), ...(b ? [(Lb - e2) / b] : [])];
    return { e1, e2, spread: Math.max(...goings) - Math.min(...goings) };
  };
  let counts: [number, number] = [0, Math.max(0, rest)], best = reach(...counts);
  if (own) { counts = [own[0]!, own[1]!]; best = reach(...counts); }
  else for (let a = 1; a <= rest; a++) {
    const r = reach(a, rest - a), score = (x: typeof r) => x.spread + 1e-3 * Math.abs(x.e1 - x.e2);
    if (score(r) < score(best) - 1e-9) { best = r; counts = [a, rest - a]; }
  }
  const { e1, e2 } = best, going = (A + e1 + e2) / W;

  // the inner side and the walking line, by the distance along each from the start of the turn
  const innerAt = (x: number, d = 0): V2 => {       // d: moved that far into the stair (the railing)
    if (x < 0) return [La + x, w - d];
    if (kind === 'l') return [La + d, w + x];
    return x <= mid ? [La + d, w + x] : [La - (x - mid), w + mid + d];
  };
  const walkAt = (x: number): V2 => {
    if (x <= 0) return [La + x, w - c];
    if (x < q) return [La + c * Math.sin(x / c), w - c * Math.cos(x / c)];
    if (kind === 'l') return [La + c, w + (x - q)];
    if (x <= q + mid) return [La + c, w + (x - q)];
    const a = (x - q - mid) / c;
    return x < A ? [La + c * Math.cos(a), w + mid + c * Math.sin(a)] : [La - (x - A), w + mid + c];
  };
  // both halves of the turn stretch the inner side evenly: the edge at the middle of the turn points at its corner
  const innerOf = (x: number) => (x <= A / 2 ? -e1 + ((x + e1) * (mid / 2 + e1)) / (A / 2 + e1) : mid / 2 + ((x - A / 2) * (mid / 2 + e2)) / (A / 2 + e2));
  /** Where the edge through walking distance x meets the stair's outer side (`d` in from it). */
  const outerAt = (x: number, d = 0): V2 => {
    const p = innerAt(innerOf(x)), r = walkAt(x), dir: V2 = [r[0] - p[0], r[1] - p[1]];
    const hits: number[] = [];
    if (dir[1] < -1e-12) hits.push((d - p[1]) / dir[1]);
    if (dir[0] > 1e-12) hits.push((run - d - p[0]) / dir[0]);
    if (kind === 'u' && dir[1] > 1e-12) hits.push((across - d - p[1]) / dir[1]);
    const k = Math.min(...hits.filter((h) => h > 0));
    return [p[0] + dir[0] * k, p[1] + dir[1] * k];
  };
  /** How far round the outer side a point on it is, and the corners passed on the way. */
  const round = (p: V2): number => (p[1] < 1e-9 ? p[0] : p[0] > run - 1e-9 ? run + p[1] : run + across + (run - p[0]));
  const corners = (d: number): [number, V2][] => [[run, [run - d, d]], ...(kind === 'u' ? [[run + across, [run - d, across - d]] as [number, V2]] : [])];

  const at = (j: number) => -e1 + j * going;
  const wedges: Wedge[] = [], outer: WedgeRail = [], inner: WedgeRail = [];
  let narrow = Infinity;
  for (let j = 0; j < W; j++) {
    const x0 = at(j), x1 = at(j + 1), i0 = innerOf(x0), i1 = innerOf(x1);
    narrow = Math.min(narrow, i1 - i0);
    const o0 = outerAt(x0), o1 = outerAt(x1), r0 = round(o0), r1 = round(o1), xm = (x0 + x1) / 2;
    const passed = corners(0).filter(([r]) => r > r0 + 1e-9 && r < r1 - 1e-9).map(([, p]) => p);
    const tips = [0, mid].filter((v, k) => (k === 0 || (kind === 'u' && mid > 1e-9)) && v > i0 + 1e-9 && v < i1 - 1e-9).map((v) => innerAt(v));
    wedges.push({ poly: tidy([innerAt(i0), o0, ...passed, o1, innerAt(i1), ...tips.reverse()]), walk: walkAt(xm) });
    // the outer railing: a post in the middle of each step and one in each corner; the inner one turns on the corner post
    const om = outerAt(xm, IN), rm = round(outerAt(xm));
    const posts: [number, V2][] = [[rm, om], ...corners(IN).filter(([r]) => r > r0 + 1e-9 && r <= r1 + 1e-9)];
    for (const [, p] of posts.sort((a, b) => a[0] - b[0])) outer.push([p[0], p[1], j]);
  }
  inner.push([...innerAt(Math.min(innerOf(at(0.5)), -1e-9), IN), 0] as [number, number, number]);
  const half = Math.floor((W - 1) / 2), up = Math.ceil((W - 1) / 2);
  inner.push([La + IN, mid > 0 || kind === 'l' ? w - IN : w, half]);
  if (kind === 'u' && mid > 0) inner.push([La + IN, w + mid + IN, up]);
  if (W > 1) inner.push([...innerAt(Math.max(innerOf(at(W - 0.5)), mid + 1e-9), IN), W - 1] as [number, number, number]);

  const cover: Rect4[] = [[La - e1, 0, run, w]];
  if (kind === 'l') { if (e2 > 1e-9) cover.push([La, w, run, w + e2]); }
  else { if (mid > 1e-9) cover.push([La, w, run, w + mid]); cover.push([La - e2, w + mid, run, across]); }
  return { wedges, before: e1, after: e2, counts, going, narrow, cover, outer, inner, end: [innerAt(innerOf(A + e2)), outerAt(A + e2)] };
}

/** An outline without points on top of each other. */
function tidy(p: V2[]): V2[] {
  return p.filter((a, i) => { const b = p[(i + 1) % p.length]!; return Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-7; });
}

/** A spiral stair in plan, in the floor's coordinates. */
export interface Spiral {
  centre: V2; radius: number;
  pole: number;                  // the pole's radius
  start: number;                 // the angle of the first step's front edge (radians)
  sign: 1 | -1;                  // the way it winds: 1 counter-clockwise (turning left)
  sweep: number;                 // how far it turns from the first step's front edge to the last one's back (radians)
  wedges: Wedge[]; going: number;
  /** the railing's posts along the outer edge: none on the last step when one steps off over that edge */ outer: WedgeRail;
  /** one steps off outwards: the turn after the last step is the opening, or too narrow to walk on */ outward: boolean;
  exit: StairExit;
}

/** The pole's diameter and the turn a spiral stair has when it gives none: a steel tube of 10 cm, once round. */
export const SPIRAL_POLE = 0.1, SPIRAL_DEGREES = 360;
/** An arc is drawn in chords of at most this many degrees. */
const CHORD = 7.5;

/** A point of the circle round `c`. */
export const onCircle = (c: V2, r: number, a: number): V2 => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];

/** Points along the arc from angle a to b (both ends in), in chords of at most `chord` degrees. */
export function arcPoints(c: V2, r: number, a: number, b: number, chord = CHORD): V2[] {
  const m = Math.max(1, Math.ceil((Math.abs(b - a) * 180) / Math.PI / chord - 1e-6));
  return Array.from({ length: m + 1 }, (_, i) => onCircle(c, r, a + ((b - a) * i) / m));
}

/** The spiral on a square footprint: `n` equal wedge steps over `degrees`; one starts walking the way `up` with the pole
 *  on the side it turns towards. */
export function spiralSteps(rect: Rect4, up: V2, turn: 'left' | 'right', n: number, degrees = SPIRAL_DEGREES, pole = SPIRAL_POLE): Spiral {
  const centre: V2 = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2], radius = Math.min(rect[2] - rect[0], rect[3] - rect[1]) / 2;
  const sign = turn === 'left' ? 1 : -1, ri = pole / 2, walk = (ri + radius) / 2;
  // walking north and turning right the pole is to the east: the first step is west of it
  const start = Math.atan2(-up[0] * sign, up[1] * sign);
  const sweep = (degrees * Math.PI) / 180, d = sweep / n, at = (k: number) => start + sign * k * d;
  const wedges: Wedge[] = Array.from({ length: n }, (_, k) => ({
    poly: [onCircle(centre, ri, at(k)), ...arcPoints(centre, radius, at(k), at(k + 1)), onCircle(centre, ri, at(k + 1))],
    walk: onCircle(centre, walk, at(k + 0.5)),
  }));
  const outward = degrees > 300 + 1e-9;      // under 60 degrees of floor beside the last step is no way off it
  const outer = wedges.slice(0, outward && n > 2 ? n - 1 : n).map((_, k) => [...onCircle(centre, radius - IN, at(k + 0.5)), k] as [number, number, number]);
  if (outer.length === n - 1) outer.push([...onCircle(centre, radius - IN, at(n - 1)), n - 2]);
  const last = at(n), mid = at(n - 0.5);
  const exit: StairExit = outward ? { edge: [onCircle(centre, radius, at(n - 1)), onCircle(centre, radius, last)], dir: [Math.cos(mid), Math.sin(mid)] }
    : { edge: [onCircle(centre, ri, last), onCircle(centre, radius, last)], dir: [-Math.sin(last) * sign, Math.cos(last) * sign] };
  return { centre, radius, pole: ri, start, sign, sweep, wedges, going: walk * d, outer, outward, exit };
}
