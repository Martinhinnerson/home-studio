// A deck's or terrace's railing side by side, as a person sees it (#847): which sides carry it and the openings in
// each. Places are told as one sees them standing on the deck and looking out: metres from the left. Pure; the panel
// (deck-railing.ts) and the handles in the view (tool-railing-gaps.ts) write what these return with feature.set.

import type { House, Side, SiteFeature } from '../core/spec.ts';
import { railEdges, type RailEdge } from '../geom/site-features.ts';

export interface Gap { side: Side; width?: number; offset?: number }
export interface RailSide {
  side: Side;
  railed: boolean;
  /** Towards the house: against its wall; away: the side opposite one that is. */
  faces: 'house' | 'away' | null;
  /** The edge its openings are cut in. */
  edge: RailEdge;
}

const OPPOSITE: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };
const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The sides the deck has, north round to west. */
export function railSides(house: House, f: SiteFeature): RailSide[] {
  const edges = railEdges(house, f).filter((e) => e.length > 0), at = (s: Side) => edges.filter((e) => e.side === s);
  const walled = (s: Side) => at(s).some((e) => e.faces);
  return (['n', 'e', 's', 'w'] as Side[]).flatMap((side) => {
    const own = at(side), edge = own.find((e) => e.gapEdge) ?? own[0];
    return edge ? [{ side, railed: own.some((e) => e.railed), faces: walled(side) ? 'house' as const : walled(OPPOSITE[side]) ? 'away' as const : null, edge }] : [];
  });
}

/** The railing as a mapping (`railing: true` has no keys). */
export const railKeys = (raw: unknown): Record<string, any> => (raw && typeof raw === 'object' ? { ...(raw as object) } : {});
const tidy = (r: Record<string, any>): Record<string, any> | true => (Object.keys(r).length ? r : true);

/** The railing with one side switched on or off; null: no side is left. The free sides are written as no `sides`. */
export function withSide(house: House, f: SiteFeature, raw: unknown, side: Side, on: boolean): Record<string, any> | true | null {
  const sides = railSides(house, f), next = sides.filter((s) => (s.side === side ? on : s.railed)).map((s) => s.side);
  if (!next.length) return null;
  const free = sides.filter((s) => railEdges(house, f).some((e) => e.side === s.side && e.free)).map((s) => s.side), out = railKeys(raw);
  if (free.join() === next.join()) delete out.sides; else out.sides = next;
  return tidy(out);
}

/** Metres from the left end of its side (looking out) to an opening's near end. The outline runs counter-clockwise, so
 *  the left end is the edge's last point. */
export const fromLeft = (edge: RailEdge, o: { to: number }): number => r3(edge.length - o.to);

/** The gap of that width there, kept on its edge. */
export function gapAt(edge: RailEdge, left: number, width: number): Gap {
  const w = Math.max(0.1, Math.min(width, edge.length)), l = Math.max(0, Math.min(left, edge.length - w));
  return { side: edge.side, width: r3(w), offset: r3(edge.length / 2 - l - w / 2) };
}

/** An opening in the middle of the longest stretch of railing on this side: 1.2 m, or what there is room for. */
export function newGap(edge: RailEdge): Gap | null {
  let on: [number, number][] = [[0, edge.length]];
  for (const o of edge.openings) on = on.flatMap(([s, e]) => [[s, Math.min(e, o.from)], [Math.max(s, o.to), e]] as [number, number][]).filter(([s, e]) => e > s);
  const [s, e] = on.sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0] ?? [0, 0], width = Math.min(1.2, r3((e - s) * 0.6));
  return width < 0.3 ? null : gapAt(edge, edge.length - (s + e) / 2 - width / 2, width);
}

/** The railing with its k:th gap changed, removed (null) or, with no k, one added. */
export function withGap(raw: unknown, gap: Gap | null, k?: number): Record<string, any> | true {
  const out = railKeys(raw), gaps: Gap[] = Array.isArray(out.gaps) ? [...out.gaps] : [];
  if (k === undefined) { if (gap) gaps.push(gap); } else if (gap) gaps[k] = gap; else gaps.splice(k, 1);
  if (gaps.length) out.gaps = gaps; else delete out.gaps;
  return tidy(out);
}
