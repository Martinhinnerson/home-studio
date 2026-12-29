// The automatic dimensions (#229) as the editor's plan draws them (#434): the same chains, keys and
// `dimensions` settings as the exported drawing (core/auto-dims.ts, export/drawing.ts), laid out in screen
// pixels so the figures stay readable at every zoom. Also what a person's change writes back. Pure: tested in
// test/plan-autodims.test.ts.

import type { DimChain, PlanDims } from '../core/auto-dims.ts';
import type { LinkedDim } from '../core/linked-dims.ts';
import type { DimAdjust } from '../core/dims-settings.ts';
import type { Rect, Side } from '../core/spec.ts';
import { lengthLabel } from './plan-dims.ts';

/** Screen pixels: x to the right, y down, from the house's origin. */
export type Box = [number, number, number, number];
export interface DimFigure { x: number; y: number; text: string; rot: 0 | -90; box: Box; /** which segment of its chain */ seg?: number }
export interface DimItem {
  key: string;
  /** linked: a saved dimension that follows the house; free: a fixed one from `plan_dimensions` (#920). */
  kind: DimChain['kind'] | 'linked' | 'free';
  side?: Side;
  axis: 0 | 1;
  /** Where the line is across its axis, metres. */
  across: number;
  /** An inside chain's room extent across its axis, metres. */
  range?: [number, number];
  /** The extent it is shown with, metres, for the action bar. */
  length: number;
  lines: Box[];
  figures: DimFigure[];
  broken?: boolean;
  /** A saved or fixed dimension: its stored offset, the direction it grows in (house x, y) and its own text. */
  offset?: number;
  normal?: [number, number];
  own?: boolean;
}

/** A saved dimension as laid out (core/linked-dims.ts LinkedDim), or a fixed one (free-dims.ts, `free`). */
export type SavedDim = Pick<LinkedDim, 'id' | 'p' | 'anchor' | 'offset' | 'text' | 'value'> & { free?: boolean };
/** A dimension the person placed, linked or fixed: its offset is dragged, set in the bar, and it is deleted. */
export const isSaved = (i: Pick<DimItem, 'kind'>): boolean => i.kind === 'linked' || i.kind === 'free';

export const ROW = 24, TIER = 18, FONT = 11;
const TICK = 4, LIFT = 8;      // a figure stands this far above (left of) its line: a line through it reads as a colon

const hits = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

export interface LayoutOptions {
  /** Metres per screen pixel. */
  mpp: number;
  /** A figure's width, px. */
  width: (text: string) => number;
  /** What figures and inside chains keep clear of (the room name tags), px. */
  avoid?: Box[];
}

/** `ext`: the outline the outside chains stand off, as in the drawing (export/drawing.ts buildingBounds). */
export function layoutDims(plan: PlanDims, ext: Rect, linked: SavedDim[], o: LayoutOptions): DimItem[] {
  const k = 1 / o.mpp;
  const P = (x: number, y: number): [number, number] => [x * k, -y * k];
  const taken: Box[] = [...(o.avoid ?? [])];
  const free = (b: Box) => !taken.some((t) => hits(t, b));
  const out: DimItem[] = [];
  const figureAt = (x: number, y: number, text: string, rot: 0 | -90): DimFigure => {
    const w = o.width(text) + 4, h = FONT + 2;
    const [bw, bh] = rot ? [h, w] : [w, h];
    return { x, y, text, rot, box: [x - bw / 2, y - bh / 2, x + bw / 2, y + bh / 2] };
  };
  const tick = ([x, y]: [number, number]): Box => [x - TICK, y + TICK, x + TICK, y - TICK];

  // saved dimensions (#227) and fixed ones (#920) first, so that the chains' figures keep clear of theirs
  let lost = 0;
  for (const d of linked) {
    // nothing left to stand on: a short stub above the building's north west corner, so it can be taken care of
    const at: [number, number] = d.p || d.anchor ? [0, 0] : [ext[0], ext[3] + 0.4 + 0.35 * lost++];
    const [a, b] = d.p ?? (d.anchor ? [d.anchor.at, [d.anchor.at[0] + d.anchor.dir[0], d.anchor.at[1] + d.anchor.dir[1]] as [number, number]] : [at, [at[0] + 1, at[1]] as [number, number]]);
    const offset = d.p || d.anchor ? d.offset : 0;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const u: [number, number] = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: [number, number] = [-u[1], u[0]];
    const qa = P(a[0] + n[0] * offset, a[1] + n[1] * offset), qb = P(b[0] + n[0] * offset, b[1] + n[1] * offset);
    const axis: 0 | 1 = Math.abs(u[0]) >= Math.abs(u[1]) ? 0 : 1;
    const text = !d.p ? '?' : d.text ?? lengthLabel(d.value!);
    let rot = Math.atan2(-u[1], u[0]) * 180 / Math.PI;
    rot = d.p && Math.abs(rot) > 45 && Math.abs(rot) < 135 ? -90 : 0;      // a broken one's "?" stays upright
    // beside the middle, else further along where another figure or a room name leaves room
    const places = [.5, .3, .7, .15, .85].map((s) => figureAt(qa[0] + (qb[0] - qa[0]) * s - (rot ? LIFT : 0), qa[1] + (qb[1] - qa[1]) * s - (rot ? 0 : LIFT), text, rot as 0 | -90));
    const f = places.find((p) => free(p.box)) ?? places[0]!;
    out.push({ key: d.id, kind: d.free ? 'free' : 'linked', axis, across: 0, length: d.value ?? 0, broken: !d.p, offset, normal: n, own: d.text !== undefined,
      lines: [[...qa, ...qb], [...P(a[0], a[1]), ...qa], ...(d.p ? [[...P(b[0], b[1]), ...qb] as Box] : []), tick(qa), ...(d.p ? [tick(qb)] : [])], figures: [f] });
    taken.push(f.box);
  }

  for (const c of plan.chains.filter((x) => x.side).sort((a, b) => a.tier! - b.tier!)) {
    const side = c.side!, horiz = side === 's' || side === 'n', sign = side === 's' || side === 'w' ? -1 : 1;
    const edge = side === 's' ? ext[1] : side === 'n' ? ext[3] : side === 'w' ? ext[0] : ext[2];
    const at = edge + sign * ((ROW + TIER * c.tier!) * o.mpp + c.offset);
    const Q = (t: number, a = at) => horiz ? P(t, a) : P(a, t);
    const item: DimItem = { key: c.key, kind: c.kind, side, axis: c.axis, across: at, length: c.pts[c.pts.length - 1] - c.pts[0], lines: [[...Q(c.pts[0]), ...Q(c.pts[c.pts.length - 1])]], figures: [] };
    for (const t of c.pts) {
      // the extension line: from just outside the building (or the row before) to just past this one
      const from = edge + sign * (c.tier ? ROW + TIER * (c.tier - 1) + 5 : 6) * o.mpp;
      if ((at - from) * sign > 0) item.lines.push([...Q(t, from), ...Q(t, at + sign * 5 * o.mpp)]);
      item.lines.push(tick(Q(t)));
    }
    for (let i = 0; i + 1 < c.pts.length; i++) {
      const len = c.pts[i + 1] - c.pts[i], text = lengthLabel(len);
      if (len * k < o.width(text) + 4) continue;           // no room for it at this zoom
      const [x, y] = Q((c.pts[i] + c.pts[i + 1]) / 2);
      const f = figureAt(horiz ? x : x - LIFT, horiz ? y - LIFT : y, text, horiz ? 0 : -90);
      if (!free(f.box)) continue;
      taken.push(f.box);
      item.figures.push({ ...f, seg: i });
    }
    out.push(item);
  }

  for (const c of plan.chains.filter((x) => !x.side)) {
    const horiz = c.axis === 0, len = c.pts[c.pts.length - 1] - c.pts[0];
    const texts = c.pts.slice(1).map((t, i) => lengthLabel(t - c.pts[i]));
    if (c.kind === 'room' && (len * k < o.width(texts[0]) + 8 || (c.range![1] - c.range![0]) * k < 32)) continue;
    const lo = c.range?.[0] ?? c.at!, hi = c.range?.[1] ?? c.at!;
    const cands = c.fixed || !c.range ? [c.at! + c.offset]
      : [.25, .75, .15, .85, .4, .6, .1, .9].map((f) => horiz ? hi - (hi - lo) * f : lo + (hi - lo) * f);
    for (const at of cands) {
      const Q = (t: number) => horiz ? P(t, at) : P(at, t);
      const a = Q(c.pts[0]), b = Q(c.pts[c.pts.length - 1]);
      const line: Box = [Math.min(a[0], b[0]) - 1, Math.min(a[1], b[1]) - 1, Math.max(a[0], b[0]) + 1, Math.max(a[1], b[1]) + 1];
      const figures = texts.map((text, i) => {
        const [x, y] = Q((c.pts[i] + c.pts[i + 1]) / 2);
        return { ...figureAt(horiz ? x : x - LIFT, horiz ? y - LIFT : y, text, horiz ? 0 : -90), seg: i };
      });
      if (!c.fixed && ((o.avoid ?? []).some((t) => hits(t, line)) || !figures.every((f) => free(f.box)))) continue;
      taken.push(...figures.map((f) => f.box));
      out.push({ key: c.key, kind: c.kind, axis: c.axis, across: at, ...(c.range ? { range: c.range } : {}), length: len,
        lines: [[...a, ...b], ...c.pts.map((t) => tick(Q(t)))], figures });
      break;
    }
  }
  return out;
}

function segDist(x: number, y: number, [ax, ay, bx, by]: Box): number {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** The dimension under a point (px, as laid out): a figure first, else a line within `tol`. */
export function dimAt(items: DimItem[], x: number, y: number, tol: number): DimItem | null {
  const figure = items.find((i) => i.figures.some((f) => x >= f.box[0] - tol / 2 && x <= f.box[2] + tol / 2 && y >= f.box[1] - tol / 2 && y <= f.box[3] + tol / 2));
  if (figure) return figure;
  let best: DimItem | null = null, d = tol;
  for (const i of items) for (const l of i.lines) { const e = segDist(x, y, l); if (e <= d) { best = i; d = e; } }
  return best;
}

// --- what a person's change writes ---------------------------------------------------------------

export type DimChange = { hide: string; dropped: Record<string, string> } | { move: string; patch: DimAdjust } | { reset: string } | { showAll: true };

/** The floor's `dimensions:` block as written (raw), with one change: the whole value for floor.set
 *  (null when nothing is left). `wallIds`: each wall's durable id, so a wall's chain is named by it. */
export function changeDimensions(raw: any, wallIds: (string | undefined)[], change: DimChange): Record<string, unknown> | null {
  const block: Record<string, any> = structuredClone(raw ?? {});
  // the key as the file should name it, and every way it may be named there
  const named = (key: string) => {
    const m = /^open:walls\.(\d+)$/.exec(key), id = m && wallIds[Number(m[1])];
    return { write: id ? `open:${id}` : key, all: id ? [key, `open:${id}`] : [key] };
  };
  const hide: string[] = block.hide ?? [];
  const adjust: Record<string, DimAdjust> = block.adjust ?? {};
  const take = (key: string): DimAdjust => {
    let old: DimAdjust = {};
    for (const k of named(key).all) if (adjust[k]) { old = { ...old, ...adjust[k] }; delete adjust[k]; }
    return old;
  };
  if ('showAll' in change) hide.length = 0;
  else if ('hide' in change) {
    // also the chains left out as its copies, else one of them would take its place
    const keys = [change.hide];
    for (let i = 0; i < keys.length; i++) for (const [k, into] of Object.entries(change.dropped)) if (into === keys[i] && !keys.includes(k)) keys.push(k);
    for (const k of keys) if (!named(k).all.some((a) => hide.includes(a))) hide.push(named(k).write);
  } else if ('reset' in change) take(change.reset);
  else {
    const next = { ...take(change.move), ...change.patch };
    if (change.patch.at !== undefined) delete next.offset;       // the drawing adds offset to `at`
    adjust[named(change.move).write] = next;
  }
  if (hide.length) block.hide = hide; else delete block.hide;
  if (Object.keys(adjust).length) block.adjust = adjust; else delete block.adjust;
  return Object.keys(block).length ? block : null;
}
