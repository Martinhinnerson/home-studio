// A strip cut into its segments (#966): which stretch of the line each light has, and the parts of the bar.
import { segmentsOf } from '../core/strip-segments.ts';

type P2 = [number, number];
/** One stretch of the strip and the light that has it; '' is the strip's own light (what no segment covers). */
export interface StripPart { entity: string; from: number; to: number }

/** The strip's stretches in order, the uncovered ones too. */
export function stripParts(segments: unknown): StripPart[] {
  const out: StripPart[] = [];
  let at = 0;
  for (const s of segmentsOf(segments)) {
    if (s.from - at > 1e-3) out.push({ entity: '', from: at, to: s.from });
    out.push(s);
    at = s.to;
  }
  if (out.length && 1 - at > 1e-3) out.push({ entity: '', from: at, to: 1 });
  return out;
}

/** The line from share `a` to share `b` of its length. */
export function cutLine(pts: readonly number[][], a: number, b: number): P2[] {
  const run = pts.slice(1).map((p, i) => Math.hypot(p[0]! - pts[i]![0]!, p[1]! - pts[i]![1]!)), total = run.reduce((s, v) => s + v, 0);
  const at = (share: number): P2 => {
    let d = share * total;
    for (let k = 0; k < run.length; k++) {
      if (d <= run[k]! || k === run.length - 1) { const t = run[k] ? Math.min(1, d / run[k]!) : 0, p = pts[k]!, q = pts[k + 1]!; return [p[0]! + (q[0]! - p[0]!) * t, p[1]! + (q[1]! - p[1]!) * t]; }
      d -= run[k]!;
    }
    return [pts[0]![0]!, pts[0]![1]!];
  };
  const out: P2[] = [at(a)];
  for (let k = 0, d = 0; k < run.length - 1; k++) { d += run[k]!; if (d > a * total + 1e-6 && d < b * total - 1e-6) out.push([pts[k + 1]![0]!, pts[k + 1]![1]!]); }
  out.push(at(b));
  return out;
}

/** The viewer's lamps of a strip with segments: one per light, each with the light points in its part. `strip` is the
 *  whole strip's (its `points` spread evenly along it, `mid` gives the middle of a part without one). */
export function stripLamps(strip: Record<string, unknown>, parts: StripPart[], mid: (share: number) => number[]): Record<string, unknown>[] {
  const all = strip.points as number[][], main = String(strip.entity ?? ''), by = new Map<string, { points: number[][]; middles: number[] }>();
  for (const p of parts) {
    const e = p.entity || main;
    if (!e) continue;
    const l = by.get(e) ?? by.set(e, { points: [], middles: [] }).get(e)!;
    all.forEach((q, i) => { const s = (i + 0.5) / all.length; if (s >= p.from && s < p.to) l.points.push(q); });
    l.middles.push((p.from + p.to) / 2);
  }
  // a part with no light point gets one of its own; with many parts it only glows (each light costs in every frame)
  const few = by.size <= 8;
  return [...by].map(([entity, l]) => ({ ...strip, entity, ...(entity !== main ? { main } : {}),       // '' when the strip has no light of its own
    ...(l.points.length ? { points: l.points } : { points: [mid(l.middles[0]!)], ...(few ? {} : { glow_only: true }) }) }));
}
