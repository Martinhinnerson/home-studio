// Pure helpers of the furniture tool (F07): snap a footprint with the ranked snap (bestSnap's
// candidates for each corner, side middle and the centre), the clearance to the nearest wall on each
// side (as the old HA card's gizmo showed it), a typed clearance, and the turn steps.
import { lengthInput } from './length-input.ts';
import { footprintCorners, project, snapCandidates, type P, type SnapCandidate, type SnapContext, type SnapItem, type WallLine } from './snap.ts';
import { guideLine, toLine, type Guide } from './guides.ts';
import { t } from './i18n.ts';

const clean = (v: number): number => Math.round(v * 1e9) / 1e9 + 0;

export interface AxisSnap {
  /** the candidate (its point is where the footprint point goes) */
  cand: SnapCandidate;
  /** the footprint point that snapped, before the move */
  from: P;
  /** the move it asks for */
  offset: P;
}

export interface FootprintSnap {
  /** the snapped centre */
  at: P;
  /** what set x and y (one candidate may set both: a corner on a corner, a face at an angle) */
  x?: AxisSnap;
  y?: AxisSnap;
}

type Feature = { p: P; kind: 'corner' | 'side' | 'centre' };

function features(it: SnapItem): Feature[] {
  const cs = footprintCorners(it);
  return [
    ...cs.map((p) => ({ p, kind: 'corner' as const })),
    ...cs.map((p, i) => ({ p: [(p[0] + cs[(i + 1) % 4][0]) / 2, (p[1] + cs[(i + 1) % 4][1]) / 2] as P, kind: 'side' as const })),
    { p: it.at, kind: 'centre' },
  ];
}

const AXIS_EPS = 1e-6;

/** Snap an item's footprint: its edges flush against wall faces (on its own side of the wall, never
 *  into it), its corners and side middles to other items' corners and side middles, its centre to their
 *  centres. Wall faces win, then item edges, then centres; the nearer within a rank. x and y snap on
 *  their own (flush to a wall in x, lined up with a cabinet in y); an axis nothing set goes to the grid
 *  (ctx.grid; `grid: false` leaves it). */
export function snapFootprint(it: SnapItem, ctx: SnapContext, opts: { tolerance: number; exclude?: readonly string[]; grid?: boolean }): FootprintSnap {
  const walls = new Map(ctx.walls.map((w) => [w.src, w]));
  const noGrid = { ...ctx, grid: { ...ctx.grid, step: 0 }, rooms: [], intersections: [] };
  type Hit = AxisSnap & { rank: number; dist: number; axes: 'x' | 'y' | 'both' };
  let bx: Hit | null = null, by: Hit | null = null;
  const better = (a: Hit, b: Hit | null) => !b || a.rank < b.rank || (a.rank === b.rank && a.dist < b.dist - 1e-9);
  for (const f of features(it)) {
    const cands = snapCandidates(f.p, noGrid, {
      tolerance: opts.tolerance, exclude: opts.exclude,
      enabled: { grid: false, extension: false, perpendicular: false, intersection: false },
    });
    for (const c of cands) {
      const offset: P = [c.point[0] - f.p[0], c.point[1] - f.p[1]];
      const w = walls.get(c.target);
      let rank: number, axes: Hit['axes'];
      if (w) {
        if (c.kind !== 'on-wall-face' || f.kind === 'centre') continue;
        // the face on the item's side of the wall, and the item's centre outside the wall
        const d = project(it.at, w).d;
        if (Math.abs(d) < w.thickness / 2 || (d > 0) !== (c.detail === 'left')) continue;
        rank = 0;
        axes = Math.abs(offset[1]) < AXIS_EPS ? 'x' : Math.abs(offset[0]) < AXIS_EPS ? 'y' : 'both';
        if (Math.hypot(...offset) < AXIS_EPS) {        // already flush: the axis across the wall
          const dx = Math.abs(w.to[0] - w.from[0]), dy = Math.abs(w.to[1] - w.from[1]);
          axes = dy < AXIS_EPS ? 'y' : dx < AXIS_EPS ? 'x' : 'both';
        }
      } else {
        if (c.kind === 'centre' ? f.kind !== 'centre' : f.kind === 'centre') continue;
        if (c.kind !== 'centre' && c.kind !== 'endpoint' && c.kind !== 'midpoint') continue;
        rank = c.kind === 'centre' ? 2 : 1;
        axes = 'both';
      }
      const h: Hit = { cand: c, from: f.p, offset, rank, dist: c.distance, axes };
      if (axes !== 'y' && better(h, bx)) bx = h;
      if (axes !== 'x' && better(h, by)) by = h;
    }
  }
  // a snap that sets both axes at an angle moves along its offset only; it wins over a weaker rival
  const strip = ({ rank: _r, dist: _d, axes: _a, ...s }: Hit): AxisSnap => s;
  let at: P = [it.at[0], it.at[1]];
  let x: AxisSnap | undefined, y: AxisSnap | undefined;
  const angled = (h: Hit | null) => !!h && h.axes === 'both' && h.rank === 0;
  if (angled(bx) || angled(by)) {
    const h = angled(bx) && (!angled(by) || !better(by!, bx)) ? bx! : by!;
    at = [at[0] + h.offset[0], at[1] + h.offset[1]];
    x = y = strip(h);
  } else {
    if (bx) { at[0] += bx.offset[0]; x = strip(bx); }
    if (by) { at[1] += by.offset[1]; y = strip(by); }
    const step = ctx.grid.step;
    if (step > 0 && opts.grid !== false) {
      const g = (v: number, o: number) => Math.round((v - o) / step) * step + o;
      if (!x) at[0] = g(at[0], ctx.grid.origin[0]);
      if (!y) at[1] = g(at[1], ctx.grid.origin[1]);
    }
  }
  return { at: [clean(at[0]), clean(at[1])], ...(x ? { x } : {}), ...(y ? { y } : {}) };
}

/** An item's snap with the construction guides in it (#376): `x` and `y` are what is left of the snap given. */
export interface GuidedSnap<S> { at: P; x?: S; y?: S; guides: { id: string; at: P }[] }

/** Put an item's corner, side or centre on the guides near it. `base` is where it snaps without them (what set x
 *  and y; the same thing for both when it is a face at an angle), `it` the item where the pointer has it. The nearer
 *  wins, a tie goes to `base`; then the nearest thing that can be met as well, so two guides, or a guide and a wall,
 *  give their crossing. `axis`: the item keeps to that axis (`it` is on it already). Null: no guide is taken. */
export function footprintToGuides<S extends object>(it: SnapItem, base: { at: P; x?: S; y?: S }, guides: readonly Guide[], o: { tolerance: number; axis?: 'x' | 'y' | null }): GuidedSnap<S> | null {
  /** The move m has n·m = c. */
  type Hold = { n: P; c: number; cost: number; guide?: { id: string; from: P }; set?: 'x' | 'y' | 'both' };
  const near: Hold[] = [], pool: Hold[] = [], along: P | null = o.axis ? (o.axis === 'x' ? [1, 0] : [0, 1]) : null;
  const points = guides.length ? features(it) : [];
  for (const g of guides) {
    const l = guideLine(g), n: P = [-l.u[1], l.u[0]], k = along ? Math.abs(n[0] * along[0] + n[1] * along[1]) : 1;
    if (k < 0.01) continue;
    for (const f of points) {
      const d = toLine(f.p, l).d, cost = Math.abs(d) / k;
      if (cost <= o.tolerance + AXIS_EPS) near.push({ n, c: -d, cost, guide: { id: g.id, from: f.p } });
    }
  }
  if (!near.length) return null;
  const bx = base.at[0] - it.at[0], by = base.at[1] - it.at[1], L = Math.hypot(bx, by);
  if (along) pool.push({ n: [along[1], along[0]], c: 0, cost: -1 });
  if (base.x && base.x === base.y) {
    if (L < AXIS_EPS) return null;
    pool.push({ n: [bx / L, by / L], c: L, cost: L, set: 'both' });
  } else {
    if (base.x) pool.push({ n: [1, 0], c: bx, cost: Math.abs(bx), set: 'x' });
    if (base.y) pool.push({ n: [0, 1], c: by, cost: Math.abs(by), set: 'y' });
  }
  pool.push(...near);
  const first = pool.reduce((a, b) => (b.cost < a.cost - AXIS_EPS ? b : a));
  let m: P = [first.n[0] * first.c, first.n[1] * first.c], second: Hold | null = null, reach = o.tolerance * (along ? 1 : Math.SQRT2) + AXIS_EPS;
  for (const h of pool) {
    const den = first.n[0] * h.n[1] - first.n[1] * h.n[0];
    if (Math.abs(den) < 0.01) continue;
    const q: P = [(first.c * h.n[1] - h.c * first.n[1]) / den, (h.c * first.n[0] - first.c * h.n[0]) / den], far = Math.hypot(...q);
    if (far < reach - (second ? AXIS_EPS : 0)) { reach = far; m = q; second = h; }
  }
  const held = second ? [first, second] : [first], on = held.filter((h) => h.guide);
  if (!on.length) return null;
  const at: P = [it.at[0] + m[0], it.at[1] + m[1]];
  // one guide along x or y leaves the other to the grid, as a wall does
  if (!second && Math.abs(first.n[1]) < AXIS_EPS) at[1] = base.at[1];
  if (!second && Math.abs(first.n[0]) < AXIS_EPS) at[0] = base.at[0];
  const moved: P = [at[0] - it.at[0], at[1] - it.at[1]], kept = (a: 'x' | 'y') => (held.some((h) => h.set === a || h.set === 'both') ? base[a] : undefined);
  const x = kept('x'), y = kept('y');
  return { at: [clean(at[0]), clean(at[1])], ...(x ? { x } : {}), ...(y ? { y } : {}), guides: on.map(({ guide: g }) => ({ id: g!.id, at: [g!.from[0] + moved[0], g!.from[1] + moved[1]] as P })) };
}

export type Side = 'e' | 'w' | 'n' | 's';
export interface Clearance { side: Side; d: number; from: P; to: P; wall: string }

/** The footprint's bounding box. */
export function footprintBox(it: SnapItem): { x0: number; y0: number; x1: number; y1: number } {
  const cs = footprintCorners(it);
  const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The distance from each side of the footprint's box to the nearest wall face that faces it (walls
 *  along x or y; one that only touches a corner does not count), up to `max` metres. */
export function wallClearances(it: SnapItem, walls: readonly WallLine[], max = 8): Clearance[] {
  const b = footprintBox(it);
  const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 0.05;
  const best: Partial<Record<Side, { f: number; lo: number; hi: number; wall: string }>> = {};
  const take = (side: Side, f: number, lo: number, hi: number, wall: string, nearer: (a: number, b: number) => boolean) => {
    const cur = best[side];
    if (!cur || nearer(f, cur.f)) best[side] = { f, lo, hi, wall };
  };
  for (const w of walls) {
    const dx = Math.abs(w.to[0] - w.from[0]), dy = Math.abs(w.to[1] - w.from[1]);
    if (dx > AXIS_EPS && dy > AXIS_EPS) continue;          // at an angle
    const h = w.thickness / 2;
    const wb = dy <= AXIS_EPS
      ? { x0: Math.min(w.from[0], w.to[0]), x1: Math.max(w.from[0], w.to[0]), y0: w.from[1] - h, y1: w.from[1] + h }
      : { x0: w.from[0] - h, x1: w.from[0] + h, y0: Math.min(w.from[1], w.to[1]), y1: Math.max(w.from[1], w.to[1]) };
    if (overlap(b.y0, b.y1, wb.y0, wb.y1)) {
      const lo = Math.max(b.y0, wb.y0), hi = Math.min(b.y1, wb.y1);
      if (wb.x0 >= b.x1 - 0.02) take('e', wb.x0, lo, hi, w.src, (a, c) => a < c);
      if (wb.x1 <= b.x0 + 0.02) take('w', wb.x1, lo, hi, w.src, (a, c) => a > c);
    }
    if (overlap(b.x0, b.x1, wb.x0, wb.x1)) {
      const lo = Math.max(b.x0, wb.x0), hi = Math.min(b.x1, wb.x1);
      if (wb.y0 >= b.y1 - 0.02) take('n', wb.y0, lo, hi, w.src, (a, c) => a < c);
      if (wb.y1 <= b.y0 + 0.02) take('s', wb.y1, lo, hi, w.src, (a, c) => a > c);
    }
  }
  const out: Clearance[] = [];
  for (const side of ['e', 'w', 'n', 's'] as Side[]) {
    const c = best[side];
    if (!c) continue;
    const m = clean((c.lo + c.hi) / 2);
    const edge = side === 'e' ? b.x1 : side === 'w' ? b.x0 : side === 'n' ? b.y1 : b.y0;
    const d = clean(Math.max(0, side === 'e' || side === 'n' ? c.f - edge : edge - c.f));
    if (d >= max) continue;
    const from: P = side === 'e' || side === 'w' ? [clean(edge), m] : [m, clean(edge)];
    const to: P = side === 'e' || side === 'w' ? [clean(c.f), m] : [m, clean(c.f)];
    out.push({ side, d, from, to, wall: c.wall });
  }
  return out;
}

/** A typed clearance: "0.5" (to the nearest wall), "50 cm w", "1.2 n". */
export function parseClearance(text: string): { d: number; side?: Side } | { error: string } {
  const m = /^\s*(.*?)\s*(?:\b([nsewNSEW]))?\s*$/.exec(text);
  const len = (m?.[1] ?? '').trim();
  if (!len) return { error: t('type a distance to a wall: 0.5, 50 cm w, 1.2 n') };
  const r = lengthInput(len);
  if (!r.ok) return { error: r.message };
  return m?.[2] ? { d: r.metres, side: m[2].toLowerCase() as Side } : { d: r.metres };
}

/** Where the item goes so that `side` (default: the nearest measured side) is `d` from its wall. */
export function clearanceMove(it: SnapItem, walls: readonly WallLine[], want: { d: number; side?: Side }): { at: P; side: Side } | { error: string } {
  const all = wallClearances(it, walls, Infinity);
  const c = want.side ? all.find((x) => x.side === want.side) : [...all].sort((a, b) => a.d - b.d)[0];
  if (!c) return { error: want.side ? t('no wall faces the {side} side', { side: t(({ e: 'east', w: 'west', n: 'north', s: 'south' })[want.side]) }) : t('no wall faces the item') };
  const by = c.d - want.d;
  const at: P = c.side === 'e' ? [it.at[0] + by, it.at[1]] : c.side === 'w' ? [it.at[0] - by, it.at[1]]
    : c.side === 'n' ? [it.at[0], it.at[1] + by] : [it.at[0], it.at[1] - by];
  return { at: [clean(at[0]), clean(at[1])], side: c.side };
}

/** A turn in 15° steps, or free. */
export function snapTurn(deg: number, free: boolean): number {
  return free ? deg : Math.round(deg / 15) * 15 + 0;
}
