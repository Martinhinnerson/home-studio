// The property line in the editor (#384), pure: its sides and area, what the check says per building (the same
// report `health` reads), and the shapes the plot view draws.
import type { House, P2 } from '../core/spec.ts';
import { distPointSeg, setbackOf, setbackReport, signedArea, type Encroachment } from '../geom/setbacks.ts';

export interface Side { index: number; from: P2; to: P2; length: number; setback: number; own: boolean }

export function sides(house: House): Side[] {
  const p = house.site.parcel;
  if (!p) return [];
  return p.outline.map((from, index) => {
    const to = p.outline[(index + 1) % p.outline.length]!;
    return { index, from, to, length: Math.hypot(to[0] - from[0], to[1] - from[1]), setback: setbackOf(p, index), own: p.setbacks.edges[index] !== undefined };
  });
}

export const parcelArea = (house: House): number => Math.abs(signedArea(house.site.parcel?.outline ?? []));

/** A building the check reports, with what to say about it: over the line, or how far inside the setback. */
export interface Flag { building: string | null; over: boolean; short: number; report: Encroachment }

export function flags(house: House): Flag[] {
  return (setbackReport(house)?.buildings ?? []).filter((b) => b.status !== 'ok')
    .map((b) => ({ building: b.building, over: b.status === 'outside', short: Math.max(0, ...b.edges.map((e) => e.short)), report: b }));
}

/** Everything closer than `r` to the segment, as a polygon: the strip a setback forbids along a side. */
export function capsule(a: P2, b: P2, r: number, steps = 12): P2[] {
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]), out: P2[] = [];
  for (const [c, start] of [[b, angle - Math.PI / 2], [a, angle + Math.PI / 2]] as [P2, number][]) {
    for (let i = 0; i <= steps; i++) {
      const t = start + (Math.PI * i) / steps;
      out.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
    }
  }
  return out;
}

/** The segment nearest `p` within `reach`, and the foot on it. */
export function nearestSide(p: P2, ring: P2[], reach: number): { side: number; at: P2; d: number } | null {
  let best: { side: number; at: P2; d: number } | null = null;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, d = distPointSeg(p, a, b);
    if (d > reach || (best && d >= best.d)) return;
    const dx = b[0] - a[0], dy = b[1] - a[1], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = { side: i, at: [a[0] + dx * k, a[1] + dy * k], d };
  });
  return best;
}
