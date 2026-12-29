// "The building your home is in" (#917), the dialog's thinking without a page: which floor in words, the home moved and
// turned in the building, held to its walls, how far it sticks out, and the one change that is written. The format and its
// guesses are src/core/within.ts's; points are the home's own metres. test/home-building-logic.test.ts.
import { bearing, type SiteGeo } from '../core/geo.ts';
import { cleanRing, inOutline, mainDirection, middle, sizeOf } from '../core/map-fit.ts';
import { layHome, moveHome, outlineAfter, rectangleRound, type HomeMove } from '../core/within.ts';
import { spotInside, type Look } from '../core/within-lay.ts';
import type { P2 } from '../core/spec.ts';
import { t, tn } from './i18n.ts';

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;

/** "the ground floor", "3 floors up": a floor counted from the street, 0 the ground floor. */
export const upWords = (i: number): string => (i === 0 ? t('Ground floor') : tn(i, '{n} floor up', '{n} floors up'));
/** "Floor 4 of 6 (3 floors up)": floors are counted from the ground floor, which is 1. */
export const floorWords = (i: number, of: number): string => t('Floor {n} of {of} ({up})', { n: i + 1, of, up: i === 0 ? t('ground floor|in a sentence') : upWords(i) });

/** What the dialog knows of the building; `guessed`: the keys nobody has said. */
export interface Facts { floors: number; on_floor: number; floor_height: number; roof?: { type: string; height?: number }; guessed: string[] }

/** The home in the building while it is moved: `base` is the outline as it was laid first, the home stays at its own
 *  numbers there, and `move` is what was done since. */
export interface Placing {
  base: P2[];
  move: Required<HomeMove>;
  /** the home's place on the map as it was laid; null: this building is not on the map */
  geo: SiteGeo | null;
}
export const placing = (base: P2[], home: readonly P2[], geo: SiteGeo | null): Placing => ({ base, geo, move: { by: [0, 0], turn: 0, about: middle(home) } });

/** A point of the home where it stands now, in `base`'s metres. */
export function homeAt(p: P2, m: Required<HomeMove>): P2 {
  const a = m.turn * Math.PI / 180, c = m.turn % 90 ? Math.cos(a) : Math.round(Math.cos(a)), s = m.turn % 90 ? Math.sin(a) : Math.round(Math.sin(a));
  const x = p[0] - m.about[0], y = p[1] - m.about[1];
  return [m.about[0] + x * c - y * s + m.by[0], m.about[1] + x * s + y * c + m.by[1]];
}
const shifted = (m: Required<HomeMove>, d: P2): Required<HomeMove> => ({ ...m, by: [m.by[0] + d[0], m.by[1] + d[1]] });
export const moved = (p: Placing, d: P2): Placing => ({ ...p, move: shifted(p.move, d) });

/** How far the building is from square to the page, degrees counter-clockwise, -45 to 45: it is drawn turned back by it. */
export const slant = (base: readonly P2[]): number => mainDirection(base) * 180 / Math.PI;

export const turnPoint = (p: P2, deg: number): P2 => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };

/** Two walls nearer each other than this are one line. */
const FLUSH = 0.02;
interface Line { at: number; from: number; to: number }
/** The walls of a ring that run along one axis: 0: they stand at one x, 1: at one y. */
const linesOf = (ring: readonly P2[], axis: 0 | 1): Line[] => ring.flatMap((a, i) => {
  const b = ring[(i + 1) % ring.length]!, other = (1 - axis) as 0 | 1;
  const long = Math.abs(a[other] - b[other]);
  return long > 0.3 && Math.abs(a[axis] - b[axis]) < Math.max(0.05, long * 0.02) ? [{ at: (a[axis] + b[axis]) / 2, from: Math.min(a[other], b[other]), to: Math.max(a[other], b[other]) }] : [];
});

/** How far to move the home so that its walls meet the building's, metres in the building's own page (square to it):
 *  along each axis the nearest within `reach`, or nothing. */
export function snap(home: readonly P2[], building: readonly P2[], reach: number): P2 {
  return ([0, 1] as const).map((axis) => {
    let best = 0, near = reach;
    for (const h of linesOf(home, axis)) for (const b of linesOf(building, axis)) {
      const d = b.at - h.at, beside = Math.min(h.to, b.to) - Math.max(h.from, b.from);
      if (beside > 0.3 - reach && Math.abs(d) < near) { near = Math.abs(d); best = d; }
    }
    return best;
  }) as P2;
}

/** The home held to the building's walls within `reach` metres. */
export function held(p: Placing, home: readonly P2[], reach: number): Placing {
  const back = -slant(p.base), page = (r: readonly P2[]) => cleanRing(r).map((q) => turnPoint(q, back));
  const d = snap(page(home.map((q) => homeAt(q, p.move))), page(p.base), reach);
  return d[0] || d[1] ? moved(p, turnPoint(d, -back)) : p;
}

/** "To the nearest walls": the home wholly inside, in the nearest corner it fits in, one where its windows look out before
 *  one a little nearer. Where it fits nowhere as it is turned, the nearest walls are what there is. */
export function toWalls(p: Placing, home: readonly P2[], windows: readonly Look[] = [], reach = 1000): Placing {
  const { about, by, turn } = p.move, at: P2 = [about[0] + by[0], about[1] + by[1]];
  const s = spotInside(home, p.base, about, turn * Math.PI / 180, slant(p.base) * Math.PI / 180, { windows, near: { at, reach } });
  return s ? { ...p, move: { ...p.move, by: [s.at[0] - about[0], s.at[1] - about[1]] } } : held(p, home, Math.min(reach, 50));
}

/** The home turned a quarter about its middle, and put to the walls it then stands by. */
export function turned(p: Placing, home: readonly P2[], quarter: 1 | -1, windows: readonly Look[] = []): Placing {
  const [long, short] = sizeOf(home);       // a long home reaches that much further out on two sides, turned
  return toWalls({ ...p, move: { ...p.move, turn: (p.move.turn + quarter * 90 + 360) % 360 } }, home, windows, (long - short) / 2 + 0.5);
}

function nearestOn(p: P2, ring: readonly P2[]): number {
  let d = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    d = Math.min(d, Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy));
  });
  return d;
}
/** How far the home reaches out through the building's walls, and how many of the home's walls stand on them. */
export function fitOf(p: Placing, home: readonly P2[]): { out: number; against: number; outside: boolean } {
  const ring = cleanRing(home).map((q) => homeAt(q, p.move));
  let out = 0, any = false, against = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, long = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(long / 0.25));
    let on = 0;
    for (let k = 0; k <= n; k++) {
      const q: P2 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n], d = nearestOn(q, p.base), inside = inOutline(q, p.base);
      if (inside) any = true; else if (d > FLUSH) out = Math.max(out, d);
      if (d <= FLUSH * 2.5) on++;
    }
    if (long > 0.5 && on / (n + 1) > 0.5) against++;
  });
  return { out: r2(out), against, outside: !any && against === 0 };
}

/** The building in the home's own metres, where the home stands now. */
export const outlineNow = (p: Placing): P2[] => outlineAfter(p.base, p.move);
export const isMoved = (p: Placing): boolean => p.move.turn % 360 !== 0 || Math.hypot(...p.move.by) > 0.0005;

/** The fields of the one `site.set` that "Use this" is. `had`: site.within as the file has it now, and null for a home
 *  in none; `fresh`: another building was chosen or drawn. Null: nothing is different. */
export function changeFor(o: { had: Record<string, any> | null; fresh: boolean; place: Placing; facts: Facts }): { within: Record<string, unknown>; geo?: Record<string, unknown> } | null {
  const { had, facts, place } = o, all = o.fresh || !had, moves = isMoved(place);
  const within: Record<string, unknown> = {};
  if (all || moves) within.outline = outlineNow(place);
  for (const k of ['floors', 'on_floor', 'floor_height'] as const) {
    // a height the file does not say is not written while it is still the usual one
    if (all || (had![k] !== facts[k] && !(had![k] === undefined && facts.guessed.includes(k)))) within[k] = facts[k];
  }
  if (all) {
    if (facts.roof) within.roof = facts.roof;
    within.guessed = facts.guessed.length ? facts.guessed : null;
    // what was said of another building does not hold for this one
    if (had) {
      for (const k of ['name', 'ground_height', 'plinth', 'color']) if (had[k] !== undefined) within[k] = null;
      if (had.windows?.sides) within.windows = { sides: null };
    }
  }
  if (place.geo && (o.fresh || moves)) {
    const now = moveHome({ within: { outline: place.base } as never, geo: place.geo }, place.move).geo!;
    const zero = !now.anchor[0] && !now.anchor[1];
    return { within, geo: { ...(o.fresh ? { lat: place.geo.lat, lon: place.geo.lon, north_deg: place.geo.north } : {}), ...now, anchor: zero ? null : now.anchor } };
  }
  return Object.keys(within).length ? { within } : null;
}

/** A drawn building round the home, `width` from left to right on its plan, the home laid against its walls. */
export function drawn(home: readonly P2[], width: number, depth: number, windows: readonly Look[] = []): P2[] {
  const ring = rectangleRound(home, width, depth), wide = (r: P2[]) => Math.max(...r.map((q) => q[0])) - Math.min(...r.map((q) => q[0]));
  return layHome(home, ring, { prefer: 0, windows })?.find((w) => Math.abs(wide(w.outline) - width) < 0.01)?.outline ?? ring;
}
/** A size to start a drawn building with: a few homes wide, and a home and a stair deep. */
export function usualSize(home: readonly P2[]): [number, number] {
  const xs = home.map((p) => p[0]), ys = home.map((p) => p[1]), w = Math.max(...xs) - Math.min(...xs), d = Math.max(...ys) - Math.min(...ys);
  return [Math.max(24, Math.ceil(w * 3)), Math.max(12, Math.ceil(d + 1))];
}

/** The building's sides that can have windows of their own, longest first told apart by where they face: `by` the
 *  compass when the home is on the map, else as on the plan. Side i runs from corner i to i+1, as in the file. */
export function sidesOf(outline: readonly P2[], north: number | null): { i: number; long: number; faces: string }[] {
  const area = outline.reduce((s, a, i) => { const b = outline[(i + 1) % outline.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0), way = area > 0 ? 1 : -1;
  const winds = [t('north'), t('north-east'), t('east'), t('south-east'), t('south'), t('south-west'), t('west'), t('north-west')];
  const plan = [t('up on the plan'), t('right on the plan'), t('down on the plan'), t('left on the plan')];
  return outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length]!, dx = (b[0] - a[0]) * way, dy = (b[1] - a[1]) * way;
    const up = bearing(Math.atan2(dy, -dx) * 180 / Math.PI + (north ?? 0));      // outwards: the wall's way turned a quarter clockwise
    return { i, long: Math.hypot(dx, dy), faces: north === null ? plan[Math.round(up / 90) % 4]! : winds[Math.round(up / 45) % 8]! };
  }).filter((s) => s.long >= 1);
}
