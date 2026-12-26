// A stair's layout (#120): its flights and landings in the order walked, each with its treads (plan
// rect and top height). One function for the builder (geom/floor.ts), the plan, the Stair tool and
// the stair commands' checks, so what they show and check is what gets built.
import type { Side, Stair } from '../core/spec.ts';

export type V2 = [number, number];
export type Rect4 = [number, number, number, number];
export interface StairTread { rect: Rect4; z: number }
/** A flight (walked in `dir`) or a landing (one tread). `going` is a flight's tread depth. */
export interface StairPart { flight: boolean; dir: V2 | null; treads: StairTread[]; going?: number }
export interface StairLayout {
  base: number;      // where it starts, above the floor
  rise: number;      // how high it climbs
  steps: number;     // treads, a landing as one
  riser: number;     // rise / steps
  parts: StairPart[];
}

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
export function stairSteps(st: Pick<Stair, 'steps'> & { flights?: number[] }, rise: number): number {
  if (st.flights?.length) return st.flights.reduce((a, c) => a + Math.trunc(c), 0);   // the flights' own counts (a landing is the last step of the flight before it)
  return Math.trunc(st.steps ?? Math.max(3, pyRound(rise / 0.18)));
}

/** The flights and landings: a straight stair (with a landing halfway), an L turning on a corner
 *  landing, a U turning back on a landing across its end. Flights share the treads by their length;
 *  a landing is one tread. A flight left with no tread gets none (stairChecks reports it). */
export function stairLayout(st: Pick<Stair, 'rect' | 'up' | 'rise' | 'steps' | 'z' | 'shape' | 'turn' | 'width' | 'landing'> & { flights?: number[] }, floorHeight: number): StairLayout {
  const [x0, y0, x1, y1] = st.rect.map(Number);
  const up: Side = st.up ?? 'n';
  const base = Number(st.z ?? 0);
  const rise = stairRise(st, floorHeight);
  const n = stairSteps(st, rise);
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

/** One thing wrong with a stair as walked, as figures (metres): stairChecks words them for the command
 *  line, the editor in its own language (app/stair-section.ts). `flight` is its number when there are two. */
export type StairProblem =
  | { kind: 'riser-steep' | 'riser-shallow'; riser: number }
  | { kind: 'no-tread'; flight: number | null }
  | { kind: 'tread-steep'; flight: number | null; going: number }
  | { kind: 'awkward'; flight: number | null; sum: number }
  | { kind: 'uneven'; goings: number[] }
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
      case 'top': return `its top is ${cm(Math.abs(p.off))} ${p.off < 0 ? 'below' : 'above'} floor ${p.floor} (it climbs to ${Math.round(p.climbs * 1000) / 1000} m, the floor is ${Math.round(p.at * 1000) / 1000} m up)`;
    }
  });
}
