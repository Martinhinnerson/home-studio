// A stair's layout (#120): its flights and landings in the order walked, each with its treads (plan
// rect and top height). One function for the builder (geom/floor.ts), the plan, the Stair tool and
// the stair commands' checks, so what they show and check is what gets built.
// Wedge steps (winders and spiral stairs, stair-wedges.ts) are treads with an outline of their own, `poly`; every
// reader takes a tread's shape from treadPoly and its thickness from treadThickness, so all kinds are handled alike.
import type { Side, Stair } from '../core/spec.ts';
import { onCircle, spiralSteps, windersTurn, NARROW_END, type Spiral, type StairExit, type V3 } from './stair-wedges.ts';

export type V2 = [number, number];
export type Rect4 = [number, number, number, number];
/** `poly`: a wedge step's outline (then `rect` is the box round it), `walk` the middle of it on the walking line. */
export interface StairTread { rect: Rect4; z: number; poly?: V2[]; walk?: V2 }
/** A flight (walked in `dir`) or a landing (one tread). `going` is a flight's tread depth. */
export interface StairPart {
  flight: boolean; dir: V2 | null; treads: StairTread[]; going?: number;
  wedges?: {                  // a turn of wedge steps, or a whole spiral stair: `going` is their depth on the walking line
    cover: Rect4[] | null;    // the turn's outline as rects (null: a spiral's is round)
    narrow: number;           // the least depth at their narrow end (a spiral's meet the pole)
    rail: { left: V3[]; right: V3[] };   // the railing's posts along each side
    exit: StairExit;          // where one steps off, when the stair ends here
  };
}
export interface StairLayout {
  base: number;      // where it starts, above the floor
  rise: number;      // how high it climbs
  steps: number;     // treads, a landing as one
  riser: number;     // rise / steps
  parts: StairPart[];
  spiral?: Spiral;   // a spiral stair's circle, pole and turn
}

const UP: Record<Side, V2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
/** The wedge steps an L or U stair turns with when nothing else is said: 30 degrees each. */
export const WINDERS = { l: 3, u: 6 } as const;
/** What stands on a stair needs this much free height over the steps: 2 m, as the Swedish and the UK's building rules have it. */
export const HEADROOM = 2;

/** A tread's outline in plan. */
export const treadPoly = (t: StairTread): V2[] => t.poly ?? [[t.rect[0], t.rect[1]], [t.rect[2], t.rect[1]], [t.rect[2], t.rect[3]], [t.rect[0], t.rect[3]]];
/** Where the walking line passes a tread. */
export const treadWalk = (t: StairTread): V2 => t.walk ?? [(t.rect[0] + t.rect[2]) / 2, (t.rect[1] + t.rect[3]) / 2];
/** A tread is 5 cm thick, a landing 15. */
export const treadThickness = (p: StairPart): number => (p.flight || p.wedges ? 0.05 : 0.15);

/** Where one steps off the stair, and the way: over the last tread's far edge. */
export function stairExit(L: StairLayout): StairExit | null {
  const last = L.parts.filter((p) => p.treads.length).at(-1);
  if (!last) return null;
  if (last.wedges) return last.wedges.exit;
  if (!last.dir) return null;
  const [x0, y0, x1, y1] = last.treads.at(-1)!.rect, [ux, uy] = last.dir;
  return { dir: last.dir, edge: Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? [[x1, y0], [x1, y1]] : [[x0, y0], [x0, y1]]) : uy > 0 ? [[x0, y1], [x1, y1]] : [[x0, y0], [x1, y0]] };
}

/** The walking line of a stair as drawn: from the first step's front edge through the steps to where one steps off, and the
 *  arrow's head there (`wing` metres). For stairs with wedge steps; the others draw theirs through the treads' middles. */
export function walkingLine(L: StairLayout, wing = 0.09): { points: V2[]; head: V2[] } {
  const first = L.parts.find((p) => p.treads.length), x = stairExit(L);
  if (!first || !x) return { points: [], head: [] };
  const t0 = first.treads[0]!, points = L.parts.flatMap((p) => p.treads.map(treadWalk)), [x0, y0, x1, y1] = t0.rect;
  const w0 = points[0]!, foot: V2 = L.spiral ? onCircle(L.spiral.centre, (L.spiral.pole + L.spiral.radius) / 2, L.spiral.start)
    : first.dir ? [w0[0] - (first.dir[0] * (x1 - x0)) / 2, w0[1] - (first.dir[1] * (y1 - y0)) / 2] : w0;
  const last = points.at(-1)!, far: V2 = [(x.edge[0][0] + x.edge[1][0]) / 2, (x.edge[0][1] + x.edge[1][1]) / 2];
  // over the edge stepped off, and a little on: the way one is going there
  const over = (far[0] - last[0]) * x.dir[0] + (far[1] - last[1]) * x.dir[1] + 0.15, tip: V2 = [last[0] + x.dir[0] * over, last[1] + x.dir[1] * over], [ux, uy] = x.dir;
  return { points: [foot, ...points, tip], head: [[tip[0] - ux * wing - uy * wing, tip[1] - uy * wing + ux * wing], tip, [tip[0] - ux * wing + uy * wing, tip[1] - uy * wing - ux * wing]] };
}

const boxOf = (p: V2[]): Rect4 => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];

/** Python's round (half to even), as the builder's defaults use it. */
export function pyRound(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** The floor structure a default stair climbs past the ceiling to reach the next floor; also the gap a moved floor
 *  is left with when the one before is not known (core/ops/floor-height.ts). */
export const FLOOR_STRUCTURE = 0.2;

/** The format's defaults: rise the floor's height + FLOOR_STRUCTURE less z, one step per 18 cm (at least 3). */
export function stairRise(st: Pick<Stair, 'rise' | 'z'>, floorHeight: number): number {
  return Number(st.rise ?? floorHeight + FLOOR_STRUCTURE - Number(st.z ?? 0));
}
export function stairSteps(st: Pick<Stair, 'steps' | 'winders'> & { flights?: number[] }, rise: number): number {
  if (st.flights?.length) return st.flights.reduce((a, c) => a + Math.trunc(c), 0) + (st.winders ?? 0);   // the flights' own counts (a landing is the last step of the flight before it; wedge steps come on top)
  return Math.trunc(st.steps ?? Math.max(3, pyRound(rise / 0.18)));
}

/** The flights and landings: a straight stair (with a landing halfway), an L turning on a corner
 *  landing, a U turning back on a landing across its end. Flights share the treads by their length;
 *  a landing is one tread. A flight left with no tread gets none (stairChecks reports it). */
export function stairLayout(st: Pick<Stair, 'rect' | 'up' | 'rise' | 'steps' | 'z' | 'shape' | 'turn' | 'width' | 'landing' | 'winders' | 'degrees' | 'pole'> & { flights?: number[] }, floorHeight: number): StairLayout {
  const [x0, y0, x1, y1] = st.rect.map(Number);
  const up: Side = st.up ?? 'n';
  const base = Number(st.z ?? 0);
  const rise = stairRise(st, floorHeight);
  const n = stairSteps(st, rise);
  if (st.shape === 'spiral') return spiralLayout(st, base, rise, n);
  // local frame: s along `up` from its foot, t across towards the turn (or east/north)
  const U = ({ n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] } as Record<Side, V2>)[up];
  const right: V2 = [U[1], -U[0]];
  const V: V2 = st.turn === 'left' ? [-right[0], -right[1]] : right;
  const ox = U[0] > 0 || V[0] > 0 ? x0 : x1, oy = U[1] > 0 || V[1] > 0 ? y0 : y1;
  const Ls = Math.abs(U[0]) ? x1 - x0 : y1 - y0, Lt = Math.abs(U[0]) ? y1 - y0 : x1 - x0;
  const rectOf = (s0: number, s1: number, t0: number, t1: number): Rect4 => {
    const xs = [ox + U[0] * s0 + V[0] * t0, ox + U[0] * s1 + V[0] * t1], ys = [oy + U[1] * s0 + V[1] * t0, oy + U[1] * s1 + V[1] * t1];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const dirOf = (p: { ax?: 's' | 't'; dir?: 1 | -1 }): V2 => {
    const a = p.ax === 't' ? V : U, d = p.dir ?? 1;
    return [a[0] * d + 0, a[1] * d + 0];
  };
  type P = { flight: boolean; s: [number, number]; t: [number, number]; ax?: 's' | 't'; dir?: 1 | -1; len: number };
  const parts: P[] = [];
  const shape = st.shape ?? 'straight';
  if (shape === 'straight') {
    const L = st.landing ?? 0, f = (Ls - L) / 2;
    parts.push({ flight: true, s: [0, f], t: [0, Lt], ax: 's', dir: 1, len: f });
    if (L > 0) parts.push({ flight: false, s: [f, f + L], t: [0, Lt], len: 0 }, { flight: true, s: [f + L, Ls], t: [0, Lt], ax: 's', dir: 1, len: f });
    else parts[0] = { flight: true, s: [0, Ls], t: [0, Lt], ax: 's', dir: 1, len: Ls };
  } else if (shape === 'l') {
    const w = st.width ?? Math.min(Ls, Lt) / 2;
    parts.push({ flight: true, s: [0, Ls - w], t: [0, w], ax: 's', dir: 1, len: Ls - w },
               { flight: false, s: [Ls - w, Ls], t: [0, w], len: 0 },
               { flight: true, s: [Ls - w, Ls], t: [w, Lt], ax: 't', dir: 1, len: Lt - w });
  } else {
    const w = st.width ?? Lt / 2, L = st.landing ?? w;
    parts.push({ flight: true, s: [0, Ls - L], t: [0, w], ax: 's', dir: 1, len: Ls - L },
               { flight: false, s: [Ls - L, Ls], t: [0, Lt], len: 0 },
               { flight: true, s: [0, Ls - L], t: [Lt - w, Lt], ax: 's', dir: -1, len: Ls - L });
  }
  if (st.winders && (shape === 'l' || shape === 'u')) {
    // the landing's place taken by wedge steps: the straight steps before them, the wedges, the straight steps after
    const w = shape === 'l' ? st.width ?? Math.min(Ls, Lt) / 2 : st.width ?? Lt / 2;
    const turn = windersTurn(shape, Ls, Lt, w, n, st.winders, st.flights?.length === 2 ? st.flights.map(Math.trunc) : undefined);
    const at = ([s, t]: V2): V2 => [ox + U[0] * s + V[0] * t, oy + U[1] * s + V[1] * t];
    const zAt = (j: number) => base + (rise * (j + 1)) / n, [a, b] = turn.counts, W = turn.wedges.length;
    const straight = (c: number, from: number, len: number, second: boolean): StairPart[] => {
      if (!c) return len > 1e-6 ? [{ flight: true, dir: dirOf(second ? (shape === 'l' ? { ax: 't' } : { dir: -1 }) : {}), treads: [], going: 0 }] : [];
      const d = len / c, Lb = shape === 'l' ? Lt : Ls - w;
      return [{ flight: true, dir: dirOf(second ? (shape === 'l' ? { ax: 't' } : { dir: -1 }) : {}), going: d,
        treads: Array.from({ length: c }, (_, j) => {
          const q0 = j * d, q1 = (j + 1) * d;
          const rect = !second ? rectOf(q0, q1, 0, w) : shape === 'l' ? rectOf(Ls - w, Ls, Lb - len + q0, Lb - len + q1) : rectOf(len - q1, len - q0, Lt - w, Lt);
          return { rect, z: zAt(from + j) };
        }) }];
    };
    const rail = (posts: typeof turn.outer) => posts.map(([s, t, j]) => [...at([s, t]), zAt(a + j)] as V3);
    const end = turn.end.map(at) as [V2, V2];
    return { base, rise, steps: n, riser: rise / n, parts: [
      ...straight(a, 0, Ls - w - turn.before, false),
      { flight: false, dir: null, going: turn.going,
        treads: turn.wedges.map((x, j) => { const poly = x.poly.map(at); return { rect: boxOf(poly), z: zAt(a + j), poly, walk: at(x.walk) }; }),
        wedges: { cover: turn.cover.map(([s0, t0, s1, t1]) => rectOf(s0, s1, t0, t1)), narrow: turn.narrow,
          rail: st.turn === 'left' ? { left: rail(turn.inner), right: rail(turn.outer) } : { left: rail(turn.outer), right: rail(turn.inner) },
          exit: { edge: end, dir: dirOf(shape === 'l' ? { ax: 't' } : { dir: -1 }) } } },
      ...straight(b, a + W, (shape === 'l' ? Lt : Ls) - w - turn.after, true),
    ] };
  }
  const flights = parts.filter((p) => p.flight);
  const treads = n - (parts.length - flights.length);
  const total = flights.reduce((a, p) => a + p.len, 0);
  let left = treads;
  const own = st.flights?.length === flights.length ? st.flights : undefined;   // each flight's steps, its landing the last of them
  const counts = own ? own.map((c, i) => Math.trunc(c) - (i < flights.length - 1 ? 1 : 0)) : flights.map((p, i) => {
    const c = i === flights.length - 1 ? left : Math.max(1, Math.round((treads * p.len) / total));
    left -= c;
    return c;
  });
  let k = 0, fi = 0;
  const zAt = (j: number) => base + (rise * (j + 1)) / n;
  const out: StairPart[] = [];
  for (const p of parts) {
    if (!p.flight) {
      out.push({ flight: false, dir: null, treads: [{ rect: rectOf(p.s[0], p.s[1], p.t[0], p.t[1]), z: zAt(k++) }] });
      continue;
    }
    const c = Math.max(0, counts[fi++]);
    const part: StairPart = { flight: true, dir: dirOf(p), treads: [], going: c ? p.len / c : 0 };
    for (let j = 0; j < c; j++) {
      const z = zAt(k++);
      const [a0, a1] = p.ax === 's' ? p.s : p.t;
      let q0 = a0 + ((a1 - a0) * j) / c, q1 = a0 + ((a1 - a0) * (j + 1)) / c;
      if (p.dir === -1) [q0, q1] = [a1 - (q1 - a0), a1 - (q0 - a0)];
      part.treads.push({ rect: p.ax === 's' ? rectOf(q0, q1, p.t[0], p.t[1]) : rectOf(p.s[0], p.s[1], q0, q1), z });
    }
    out.push(part);
  }
  return { base, rise, steps: n, riser: rise / n, parts: out };
}

/** A spiral stair: wedge steps round a pole in the middle of its square footprint. */
function spiralLayout(st: Parameters<typeof stairLayout>[0], base: number, rise: number, n: number): StairLayout {
  const S = spiralSteps(st.rect.map(Number) as Rect4, UP[st.up ?? 'n'], st.turn ?? 'right', n, st.degrees, st.pole);
  const zAt = (j: number) => base + (rise * (j + 1)) / n;
  const outer = S.outer.map(([x, y, j]) => [x, y, zAt(j)] as V3);
  return { base, rise, steps: n, riser: rise / n, spiral: S, parts: [{ flight: false, dir: null, going: S.going,
    treads: S.wedges.map((w, j) => ({ rect: boxOf(w.poly), z: zAt(j), poly: w.poly, walk: w.walk })),
    wedges: { cover: null, narrow: Infinity, exit: S.exit, rail: S.sign > 0 ? { left: [], right: outer } : { left: outer, right: [] } } }] };
}

/** The free height over a spiral stair's steps where it turns over itself (null: it does not). `under` as the stair has it. */
export function spiralHeadroom(L: StairLayout, under?: Stair['under']): number | null {
  if (!L.spiral) return null;
  const d = L.spiral.sweep / L.steps, over = Math.floor((2 * Math.PI) / d - 1 + 1e-9) + 1;   // the next step that covers part of one
  if (over > L.steps - 1) return null;
  if (under === 'solid') return 0;
  const below = 0.05 + (under === undefined ? 0 : Math.max(0, L.riser + under - 0.05));
  return over * L.riser - (over === L.steps - 1 ? Math.max(below, FLOOR_STRUCTURE) : below);     // the last one lies in the floor above
}

/** One thing wrong with a stair as walked, as figures (metres): stairChecks words them for the command
 *  line, the editor in its own language (app/stair-section.ts). `flight` is its number when there are two. */
export type StairProblem =
  | { kind: 'riser-steep' | 'riser-shallow'; riser: number }
  | { kind: 'no-tread'; flight: number | null }
  | { kind: 'tread-steep'; flight: number | null; going: number }
  | { kind: 'awkward'; flight: number | null; sum: number }
  | { kind: 'uneven'; goings: number[] }
  | { kind: 'wedge-steep'; going: number }
  | { kind: 'wedge-awkward'; sum: number }
  | { kind: 'wedge-uneven'; going: number; flight: number }
  | { kind: 'narrow'; width: number }
  | { kind: 'headroom'; clear: number }
  | { kind: 'top'; off: number; floor: string; climbs: number; at: number };

/** Steep or shallow risers, short treads, flights with uneven treads, and (given the height of the
 *  floor above, over this floor) where its top lands. */
export function stairProblems(st: Parameters<typeof stairLayout>[0], floorHeight: number, above?: { id: string; gap: number }): StairProblem[] {
  const L = stairLayout(st, floorHeight);
  const w: StairProblem[] = [];
  if (L.riser > 0.2) w.push({ kind: 'riser-steep', riser: L.riser });
  else if (L.riser < 0.12) w.push({ kind: 'riser-shallow', riser: L.riser });
  const flights = L.parts.filter((p) => p.flight);
  flights.forEach((p, i) => {
    const flight = flights.length > 1 ? i + 1 : null;
    if (!p.treads.length) { w.push({ kind: 'no-tread', flight }); return; }
    if (p.going! < 0.22) w.push({ kind: 'tread-steep', flight, going: p.going! });
    const blondel = 2 * L.riser + p.going!;
    if (p.going! >= 0.22 && L.riser <= 0.2 && (blondel < 0.57 || blondel > 0.68)) w.push({ kind: 'awkward', flight, sum: blondel });
  });
  const goings = flights.filter((p) => p.treads.length).map((p) => p.going!);
  if (goings.length > 1 && Math.max(...goings) - Math.min(...goings) > 0.02) w.push({ kind: 'uneven', goings });
  const wedges = L.parts.find((p) => p.wedges), going = wedges?.going ?? 0;
  if (wedges) {
    const blondel = 2 * L.riser + going;
    if (going < 0.2195) w.push({ kind: 'wedge-steep', going });      // 22 cm as it is shown
    else if (L.riser <= 0.2 && (blondel < 0.57 || blondel > 0.68)) w.push({ kind: 'wedge-awkward', sum: blondel });
    // straight steps a little less deep than the wedges are walked without a thought; deeper ones trip one up in the turn
    const flight = goings.length ? goings.reduce((a, c) => a + c, 0) / goings.length : going;
    if (going < flight - 0.02 || going > flight + 0.04) w.push({ kind: 'wedge-uneven', going, flight });
    if (wedges.wedges!.narrow < NARROW_END - 1e-6) w.push({ kind: 'narrow', width: wedges.wedges!.narrow });
    const clear = spiralHeadroom(L, (st as Pick<Stair, 'under'>).under);
    if (clear !== null && clear < HEADROOM - 1e-6) w.push({ kind: 'headroom', clear });
  }
  if (above) {
    const climbs = L.base + L.rise, off = climbs - above.gap;
    if (Math.abs(off) > 0.02) w.push({ kind: 'top', off, floor: above.id, climbs, at: above.gap });
  }
  return w;
}

/** stairProblems in the command line's words. */
export function stairChecks(st: Parameters<typeof stairLayout>[0], floorHeight: number, above?: { id: string; gap: number }): string[] {
  const cm = (v: number) => `${Math.round(v * 1000) / 10} cm`;
  const name = (flight: number | null) => (flight === null ? 'the flight' : `flight ${flight}`);
  return stairProblems(st, floorHeight, above).map((p) => {
    switch (p.kind) {
      case 'riser-steep': return `steep: each step rises ${cm(p.riser)} (over 20 cm); give it more steps`;
      case 'riser-shallow': return `shallow: each step rises only ${cm(p.riser)}; give it fewer steps`;
      case 'no-tread': return `${name(p.flight)} gets no tread: give it more steps or a longer rect`;
      case 'tread-steep': return `steep: ${name(p.flight)}'s treads are ${cm(p.going)} deep (under 22 cm)`;
      case 'awkward': return `awkward: ${name(p.flight)}: two risers and a tread make ${cm(p.sum)} (comfortable is 57 to 68 cm)`;
      case 'uneven': return `uneven: the flights' treads are ${p.goings.map(cm).join(', ')} deep`;
      case 'wedge-steep': return `steep: the wedge steps are ${cm(p.going)} deep on the walking line (under 22 cm)`;
      case 'wedge-awkward': return `awkward: two risers and a wedge step's depth on the walking line make ${cm(p.sum)} (comfortable is 57 to 68 cm)`;
      case 'wedge-uneven': return `uneven: the wedge steps are ${cm(p.going)} deep on the walking line, the straight ones ${cm(p.flight)}; try ${p.going > p.flight ? 'more' : 'fewer'} wedge steps or longer flights`;
      case 'narrow': return `narrow: the wedge steps are ${cm(p.width)} at their narrow end (at least ${cm(NARROW_END)}); make a flight longer or give fewer wedge steps`;
      case 'headroom': return `low: ${cm(p.clear)} of free height under the turn above (at least 2 m); let it turn less`;
      case 'top': return `its top is ${cm(Math.abs(p.off))} ${p.off < 0 ? 'below' : 'above'} floor ${p.floor} (it climbs to ${Math.round(p.climbs * 1000) / 1000} m, the floor is ${Math.round(p.at * 1000) / 1000} m up)`;
    }
  });
}
