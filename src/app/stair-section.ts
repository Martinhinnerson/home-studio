// What the Stairs section of Properties shows and sends (#733), apart from the page: the figures come from
// stairLayout and stairProblems (what is built and what stair.set warns about), a change of kind, turn,
// direction or width from the Stair tool's own frame. Every change is the fields of one stair.set.
import type { Side, Stair } from '../core/spec.ts';
import { WINDERS, type StairLayout } from '../geom/stair-layout.ts';
import { SPIRAL_POLE } from '../geom/stair-wedges.ts';
import { stepSize } from './stair-words.ts';
import { frameKeys, frameOf, leastSpiral, plainKind, spiralAbout, spiralCentre, wedged, type StairFrame, type StairKind } from './tool-stair.ts';
import { t } from './i18n.ts';

type Fields = Record<string, unknown>;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const turned = (k: StairKind) => plainKind(k) === 'l' || plainKind(k) === 'u';
const flightsOf = (k: StairKind) => (k === 'straight' ? 1 : 2);

/** Of the keys a change writes, those that differ from what the stair has. */
function changes(st: Stair, keys: Fields): Fields {
  const now: Fields = { ...st, up: st.up ?? 'n', shape: st.shape ?? 'straight' };
  return Object.fromEntries(Object.entries(keys).filter(([k, v]) => !same(now[k], v) && !(v === null && now[k] === undefined)));
}

/** Another kind: the foot, the direction, the run and the first flight's width stay. */
export function kindFields(st: Stair, L: StairLayout, kind: StairKind): Fields {
  const own = frameOf(st);
  if (kind === own.kind) return {};
  if (kind === 'spiral') {          // about the middle of where the stair stands, its steps as wide as the flights if there is room
    const [x0, y0, x1, y1] = st.rect, pole = SPIRAL_POLE;
    const d = r3(Math.max(leastSpiral(pole), 1.6, 2 * (turned(own.kind) ? own.width : own.across) + pole));
    return changes(st, { ...frameKeys(spiralAbout([(x0 + x1) / 2, (y0 + y1) / 2], d, own)), width: null, landing: null, winders: null, flights: null, steps: st.flights ? L.steps : st.steps });
  }
  const f = own.kind === 'spiral' ? unwound(own, L, kind) : own;
  const width = turned(f.kind) ? f.width : f.across;
  const plain = plainKind(kind), across = plain === 'u' ? (turned(f.kind) ? Math.max(f.across, 2 * width) : 2 * width)
    : plain === 'l' ? (turned(f.kind) ? f.across : width + Math.max(0.8, r3(f.run / 2))) : width;
  const winders = wedged(kind) ? WINDERS[plain as 'l' | 'u'] : undefined;
  const next: StairFrame = { ...f, kind, winders, width, across, landing: kind === 'landing' || kind === 'u' ? st.landing ?? width : undefined };
  const keys = frameKeys(next);
  const out = changes(st, { rect: keys.rect, shape: keys.shape ?? 'straight', turn: keys.turn ?? null, width: keys.width ?? null, landing: keys.landing ?? null, winders: winders ?? null, degrees: null, pole: null });
  // a list of steps per flight no longer fits another number of flights: the number of steps stays
  if (st.flights && (flightsOf(kind) !== flightsOf(f.kind) || wedged(kind) !== wedged(f.kind))) Object.assign(out, { flights: null, steps: L.steps });
  return out;
}

/** A spiral stair stretched out into another kind, about the same middle: flights as wide as its steps, 26 cm for each. */
function unwound(f: StairFrame, L: StairLayout, kind: StairKind): StairFrame {
  const c = spiralCentre(f), U = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] }[f.up] as [number, number];
  const width = r3(Math.max(0.6, (f.across - (f.pole ?? SPIRAL_POLE)) / 2)), long = L.steps * 0.26, plain = plainKind(kind);
  const run = r3(plain === 'l' || plain === 'u' ? width + Math.max(0.8, long / 2) : kind === 'landing' ? long + width : long);
  return { ...f, kind: 'straight', run, width, across: width, foot: [r3(c[0] - U[0] * run / 2), r3(c[1] - U[1] * run / 2)] };
}

/** An L or U stair turning the other way: the first flight stays where it is. */
export function turnFields(st: Stair, turn: 'left' | 'right'): Fields {
  const f = frameOf(st);
  if (f.kind === 'spiral' && turn !== f.turn) return { turn };
  if (!turned(f.kind) || turn === f.turn) return {};
  return changes(st, { turn, rect: frameKeys({ ...f, turn }).rect });
}

/** Climbing another way: the whole stair turns about the middle of its footprint. */
export function upFields(st: Stair, up: Side): Fields {
  const was = st.up ?? 'n';
  if (up === was) return {};
  if (st.shape === 'spiral' || 'ns'.includes(was) === 'ns'.includes(up)) return { up };
  const [x0, y0, x1, y1] = st.rect;
  const w = r3(y1 - y0), h = r3(x1 - x0), nx = r3((x0 + x1 - w) / 2), ny = r3((y0 + y1 - h) / 2);
  return { up, rect: [nx, ny, r3(nx + w), r3(ny + h)] };
}

/** The flights' width. A straight stair is as wide as its rect, which grows about its walking line. */
export function widthFields(st: Stair, width: number): Fields {
  const f = frameOf(st);
  if (turned(f.kind)) return { width: r3(width) };
  if (f.kind === 'spiral') return changes(st, { rect: frameKeys(spiralAbout(spiralCentre(f), r3(width), f)).rect });      // its diameter
  const [x0, y0, x1, y1] = st.rect, upright = f.up === 'n' || f.up === 's';
  const mid = upright ? (x0 + x1) / 2 : (y0 + y1) / 2, a = r3(mid - width / 2), b = r3(a + width);
  return changes(st, { rect: upright ? [a, y0, b, y1] : [x0, a, x1, b] });
}

/** The widest flights the footprint of an L or U stair takes (a straight stair: any). */
export function widthLimit(st: Stair): number | undefined {
  const f = frameOf(st);
  if (plainKind(f.kind) === 'l') return r3(Math.min(f.across, f.run) - 0.5);
  if (plainKind(f.kind) === 'u') return r3(Math.min(f.across / 2, st.landing === undefined ? f.run - 0.5 : Infinity));
  return undefined;
}

/** Each flight's steps as built, a landing counted as the last step of the flight before it: what
 *  `flights` in the file says. */
export function flightCounts(L: StairLayout): number[] {
  const flights = L.parts.filter((p) => p.flight), turn = L.parts.findIndex((p) => p.wedges);
  if (L.spiral) return [L.steps];
  if (turn >= 0) return [turn ? L.parts[turn - 1]!.treads.length : 0, L.parts[turn + 1]?.treads.length ?? 0];     // the straight steps; a turn at the foot or the top has none there
  return flights.map((p, i) => p.treads.length + (i < flights.length - 1 ? 1 : 0));
}

/** The typed steps per flight as stair.set's fields; a message when the list does not fit the stair.
 *  Blank goes back to sharing by length, with the number of steps kept. */
export function flightFields(st: Stair, L: StairLayout, list: number[] | undefined | null): Fields | string {
  const n = flightCounts(L).length;
  if (L.spiral) {
    if (list === undefined) return st.steps ? { steps: null } : {};
    if (list === null || list.length !== 1) return t('One whole number, the number of steps, like 15');
    return list[0] === st.steps ? {} : list[0]! < 3 || list[0]! > 100 ? t('3 to 100 steps') : { steps: list[0] };
  }
  if (list === undefined) return st.flights ? { flights: null, steps: L.steps } : {};
  if (list === null || list.length !== n) return n === 1 ? t('One whole number, the number of steps, like 15') : t('Two whole numbers, one per flight, like 6, 7');
  if (same(list, st.flights)) return {};
  const sum = list.reduce((a, c) => a + c, 0);
  return sum < 2 || sum > 100 ? t('2 to 100 steps') : { flights: list };
}

/** A railing side, keeping a railing component (`has`: the railing as it counts, its component's too). */
export function railingFields(has: unknown, side: string): Fields {
  if (side === 'none') return { railing: null };
  return { railing: has && typeof has === 'object' ? { ...has, side } : side };
}

/** The tread depth, or each flight's when they differ (wedge steps' on the walking line, in the order walked). A flight without treads has none. */
export function treadText(L: StairLayout): string {
  const all = L.parts.filter((p) => (p.flight || p.wedges) && p.treads.length).map((p) => stepSize(p.going!));
  return !all.length ? '—' : all.every((x) => x === all[0]) ? all[0] : all.join(', ');
}
