// Automatic plan dimensions (B6, #229): the dimension chains of a floor, generated from its walls,
// openings and rooms, with stable keys so a person's adjustments survive a regeneration.
//
//   overall:<side>      the floor's overall length on that facade (n, s, e, w)
//   ext:<side>          the wall segments seen from that side (corners and jogs); left out when it
//                       is only the overall length again
//   open:walls.i       one outer wall's openings: the wall's outer ends and each opening's edges
//   room:<key>:w / :d   a room's inner width (east-west) and depth (north-south), inside the room
//
// Outside chains stand in tiers, 0 nearest the building: the opening chains, then the segments, then
// the overall length. Chains on one side whose spans overlap never share a tier; a chain with the
// same figures as another on its side is dropped. A floor's `dimensions:` block keeps manual changes:
//
//   dimensions:
//     hide: [open:walls[2], room:hall:d]        # generated chains not to draw
//     adjust: {ext:s: {tier: 2, offset: 0.5}}   # tier, extra offset outward (metres); `at` for inside chains
//     chains: [{key: m1, points: [[0, 1], [2.5, 1], [5, 1]], side: s}]   # chains of one's own
//
// A wall's opening chain may be named by the wall's durable `id:` (open:<id>); the loader turns it
// into the wall's position (normalize.ts, dimsSettings), so the key holds when walls are reordered.
// Moving a wall keeps every key: the chains regenerate with the new figures and the same tweaks.
// Saved associative dimensions (`dimensions.linked`, #227, src/core/linked-dims.ts) are drawn apart; a
// generated chain they repeat (a wall's opening chain they measure, the same span) is dropped.
// Pure, in house metres; drawing.ts lays the chains on the sheet and avoids labels.
import { arcPoint } from '../geom/arc.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import type { Floor, Rect, Side, Wall } from './spec.ts';
import { project, wallLinesFromWalls, type P, type WallLine } from '../app/snap.ts';
import { alongWall, wallDims } from '../app/plan-dims.ts';
import type { PlanOpening } from '../app/plan-pick.ts';
import type { DimSettings } from './dims-settings.ts';

export { dimensionsRaw, dimsSettings, type DimAdjust, type DimSettings, type ManualChain } from './dims-settings.ts';

export type DimKind = 'overall' | 'exterior' | 'openings' | 'room' | 'manual';

export interface DimChain {
  key: string;
  kind: DimKind;
  /** 0: the chain runs along x (east-west), 1: along y. */
  axis: 0 | 1;
  /** Positions along the axis, metres, ascending. */
  pts: number[];
  /** Outside chains: the side of the building they stand on, and their tier (0 nearest). */
  side?: Side;
  tier?: number;
  /** Inside chains: where the chain line is across its axis (y for axis 0), metres, and the range it
   *  may be shifted within to keep clear of labels (a room's extent). */
  at?: number;
  range?: [number, number];
  /** Extra offset, metres: outward for outside chains, added to `at` for inside ones. */
  offset: number;
  /** A person placed it (an adjusted tier or `at`): the drawing does not shift it. */
  fixed?: boolean;
  /** The walls or room it measures (wall src, room key). */
  source: string[];
}


export interface PlanDims {
  /** The chains to draw (hidden ones left out). */
  chains: DimChain[];
  /** Generated chains the settings hide, and chains dropped as duplicates (key -> the one kept). */
  hidden: string[];
  dropped: Record<string, string>;
  /** Tiers in use on each side (0 when none). */
  tiers: Record<Side, number>;
  /** Walls (src) whose openings the chains give. */
  chained: Set<string>;
  /** Keys in hide or adjust that name no chain (a removed wall or room): to report, not to guess. */
  unknown: string[];
  /** The floor's outside extent the outside chains measure, metres [x0, y0, x1, y1]. */
  ext: Rect | null;
}

const EPS = 0.004;
export const SIDES_ORDER: Side[] = ['s', 'n', 'w', 'e'];

/** The wall part of a key: `walls.3` from `main.walls[3]` (no brackets: plain in YAML flow lists). */
export const wallKey = (src: string) => src.slice(src.indexOf('.') + 1).replace(/\[(\d+)\]$/, '.$1');

/** Each wall's openings as the plan's PlanOpening (metres along the wall line from its `from`). */
export function planOpenings(walls: Wall[], lines: WallLine[]): PlanOpening[] {
  const out: PlanOpening[] = [];
  for (const l of lines) {
    const w = walls[l.index];
    w.ops.forEach((op, index) => {
      const at = (u: number): P => w.arc ? arcPoint(w.arc, u) as P : w.angle != null ? [w.origin![0] + Math.cos(w.angle * Math.PI / 180) * u, w.origin![1] + Math.sin(w.angle * Math.PI / 180) * u]
        : w.horiz ? [u, (w.rect[1] + w.rect[3]) / 2] : [(w.rect[0] + w.rect[2]) / 2, u];
      const ta = project(at(op.a), l).t, tb = project(at(op.b), l).t;
      out.push({ wall: l.src, index, a: Math.min(ta, tb), b: Math.max(ta, tb), type: op.kind });
    });
  }
  return out;
}

const dedupe = (pts: number[]) => {
  const s = [...pts].sort((p, q) => p - q);
  return s.filter((p, i) => i === 0 || p - s[i - 1] > EPS);
};
const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= EPS);
const overlaps = (a: DimChain, b: DimChain) => a.pts[0] < b.pts[b.pts.length - 1] - EPS && b.pts[0] < a.pts[a.pts.length - 1] - EPS;

/** The chains of a floor, laid out in tiers, with its `dimensions` settings applied. */
export function planDimensions(f: Floor, settings: DimSettings | undefined = f.dimensions): PlanDims {
  const set: DimSettings = settings ?? { hide: [], adjust: {}, chains: [] };
  const gen: DimChain[] = [];
  const chained = new Set<string>();
  const straight = f.walls.filter((w) => w.angle == null);
  const outer = straight.some((w) => w.outer) ? straight.filter((w) => w.outer) : straight;
  const all = f.walls.some((w) => w.outer) ? f.walls.filter((w) => w.outer) : f.walls;
  const ext: Rect | null = all.length ? [Math.min(...all.map((w) => w.rect[0])), Math.min(...all.map((w) => w.rect[1])),
    Math.max(...all.map((w) => w.rect[2])), Math.max(...all.map((w) => w.rect[3]))] : null;

  if (ext) {
    const lines = wallLinesFromWalls(f.walls), ops = planOpenings(f.walls, lines);
    const lineOf = new Map(lines.map((l) => [l.index, l]));
    for (const side of SIDES_ORDER) {
      const horiz = side === 's' || side === 'n';
      const sign = side === 's' || side === 'w' ? -1 : 1;
      const ax = horiz ? 0 : 1;
      const cand = outer.filter((w) => w.horiz === horiz);
      const pos = (w: Wall) => horiz ? (w.rect[1] + w.rect[3]) / 2 : (w.rect[0] + w.rect[2]) / 2;
      const span = (w: Wall): [number, number] => [w.rect[ax], w.rect[ax + 2]];
      // the walls seen from this side: not more than half hidden behind another further out
      const seen = cand.filter((w) => {
        const [a, b] = span(w);
        let hidden = 0;
        for (const o of cand) {
          if (o === w || (pos(o) - pos(w)) * sign <= 1e-3) continue;
          const [c, d] = span(o);
          hidden = Math.max(hidden, Math.min(b, d) - Math.max(a, c));
        }
        return hidden < (b - a) * 0.5;
      }).sort((p, q) => span(p)[0] - span(q)[0]);
      const segs: number[] = [ext[ax], ext[ax + 2]];
      for (const w of seen) {
        segs.push(...span(w));
        const l = lineOf.get(f.walls.indexOf(w));
        if (!l) continue;
        const pts: number[] = [...span(w)];
        let n = 0;
        for (const piece of wallDims(l, lines, ops).chain) {
          if (piece.opening == null) continue;
          n++;
          pts.push(alongWall(l, piece.a)[ax], alongWall(l, piece.b)[ax]);
        }
        if (!n) continue;
        chained.add(w.src);
        // a wall meeting the previous one at a jog overlaps it by a wall's thickness: this chain then
        // starts where that one ends, so the two read as one row
        let own = dedupe(pts);
        const prev = gen[gen.length - 1];
        if (prev?.kind === 'openings' && prev.side === side) {
          const end = prev.pts[prev.pts.length - 1];
          if (own[0] < end - EPS && end - own[0] < 0.3) own = [end, ...own.filter((t) => t > end + EPS)];
        }
        gen.push({ key: `open:${wallKey(w.src)}`, kind: 'openings', axis: ax, pts: own, side, offset: 0, source: [w.src] });
      }
      gen.push({ key: `ext:${side}`, kind: 'exterior', axis: ax, pts: dedupe(segs), side, offset: 0, source: seen.map((w) => w.src) });
      gen.push({ key: `overall:${side}`, kind: 'overall', axis: ax, pts: [ext[ax], ext[ax + 2]], side, offset: 0, source: all.map((w) => w.src) });
    }
  }

  // rooms: inner width and depth, inside the room, a quarter of the way in (the drawing may shift them)
  for (const r of f.rooms) {
    // a room of several rects: its largest one, so the chains stay inside the room
    const big = r.points ? null : [...r.rects].sort((p, q) => (q[2] - q[0]) * (q[3] - q[1]) - (p[2] - p[0]) * (p[3] - p[1]))[0];
    const b = (big ? insideOrNull(f, { rects: [big] }) : insideOrNull(f, r))?.bounds;
    if (!b) continue;
    if (b[2] - b[0] < 0.3 || b[3] - b[1] < 0.3) continue;
    gen.push({ key: `room:${r.key}:w`, kind: 'room', axis: 0, pts: [b[0], b[2]], at: b[3] - (b[3] - b[1]) * 0.25, range: [b[1], b[3]], offset: 0, source: [r.key] });
    gen.push({ key: `room:${r.key}:d`, kind: 'room', axis: 1, pts: [b[1], b[3]], at: b[0] + (b[2] - b[0]) * 0.25, range: [b[0], b[2]], offset: 0, source: [r.key] });
  }

  // a person's own chains
  for (const m of set.chains) {
    const xs = m.points.map((p) => p[0]), ys = m.points.map((p) => p[1]);
    const ax: 0 | 1 = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : 1;
    const across = ax === 0 ? ys : xs;
    const c: DimChain = { key: m.key, kind: 'manual', axis: ax, pts: dedupe(ax === 0 ? xs : ys), offset: m.offset ?? 0, source: [] };
    if (m.side && ext) c.side = m.side;
    else { c.at = across.reduce((s, v) => s + v, 0) / across.length; c.fixed = true; }
    gen.push(c);
  }

  // hide, and drop what only repeats another chain on its side (the earlier, more specific, goes)
  const hidden: string[] = [], dropped: Record<string, string> = {};
  const hide = new Set(set.hide);
  let chains = gen.filter((c) => {
    if (c.pts.length < 2) return false;
    if (hide.has(c.key)) { hidden.push(c.key); return false; }
    return true;
  });
  // saved associative dimensions (#227) give their own figures: a wall whose openings a saved one measures
  // loses its generated opening chain (the plan's opening widths give the rest), and a generated chain
  // that only repeats a saved one's span is not drawn again
  const linked = (set.linked ?? []).filter((l) => l.p);
  chains = chains.filter((c) => {
    if (c.kind === 'manual') return true;
    const by = linked.filter((x) => c.kind === 'openings' ? c.source.some((s) => x.walls.includes(s))
      : Math.abs(x.p![0][1 - c.axis] - x.p![1][1 - c.axis]) < EPS && same([x.p![0][c.axis], x.p![1][c.axis]].sort((p, q) => p - q), c.pts));
    if (!by.length) return true;
    dropped[c.key] = `linked:${by.map((x) => x.id).join(',')}`;
    if (c.kind === 'openings') for (const s of c.source) chained.delete(s);
    return false;
  });
  chains = chains.filter((c, i) => {
    if (!c.side || c.kind === 'manual') return true;
    const dup = chains.find((o, j) => j > i && o.side === c.side && o.kind !== 'manual' && same(o.pts, c.pts));
    if (dup) { dropped[c.key] = dup.key; return false; }
    return true;
  });

  // adjustments
  for (const c of chains) {
    const a = set.adjust[c.key];
    if (!a) continue;
    if (a.offset !== undefined) c.offset = a.offset;
    if (a.tier !== undefined && c.side) { c.tier = Math.max(0, Math.round(a.tier)); c.fixed = true; }
    if (a.at !== undefined && c.at !== undefined) { c.at = a.at; c.fixed = true; }
  }

  // tiers: per side, the opening chains, then segments, overall, own chains, each in the nearest tier
  // past the previous kind's where it overlaps nothing already there; a fixed tier stays
  const tiers: Record<Side, number> = { n: 0, s: 0, e: 0, w: 0 };
  for (const side of SIDES_ORDER) {
    const mine = chains.filter((c) => c.side === side);
    const taken = new Map<number, DimChain[]>();
    const take = (t: number, c: DimChain) => { c.tier = t; taken.set(t, [...(taken.get(t) ?? []), c]); };
    for (const c of mine) if (c.tier !== undefined) take(c.tier, c);
    let floor = 0;
    for (const kind of ['openings', 'exterior', 'overall', 'manual'] as DimKind[]) {
      let top = floor - 1;
      for (const c of mine.filter((x) => x.kind === kind && x.tier === undefined)) {
        let t = floor;
        while ((taken.get(t) ?? []).some((o) => overlaps(o, c))) t++;
        take(t, c);
        top = Math.max(top, t);
      }
      floor = top + 1;
    }
    tiers[side] = mine.length ? Math.max(...mine.map((c) => c.tier!)) + 1 : 0;
  }

  const keys = new Set(gen.map((c) => c.key));
  const unknown = [...new Set([...set.hide, ...Object.keys(set.adjust)])].filter((k) => !keys.has(k));
  return { chains, hidden, dropped, tiers, chained, unknown, ext };
}
