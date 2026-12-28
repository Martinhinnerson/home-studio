/** A gambrel roof (brutet tak, #871): on each side a steep lower slope from the eaves up to a break, then a
 *  flatter upper slope to the ridge. Its profile across the ridge, measured in from the wall line. */
import type { Roof } from '../core/spec.ts';

/** The lower slopes' pitch (degrees) and how far in the break lies (a share of the half span) when not given. */
export const GAMBREL_LOWER = 60;
export const GAMBREL_BREAK = 0.25;

export interface Gambrel {
  /** the lower and upper slopes (rise per metre) */
  s1: number;
  s2: number;
  /** how far in from the wall line the break lies (m, across the ridge) */
  run: number;
  /** how high the break is above the eaves, and the ridge */
  breakRise: number;
  ridgeRise: number;
}

/** The profile of a gambrel roof whose walls lie `half` from the ridge; null for any other roof. */
export function gambrelOf(r: Pick<Roof, 'type' | 'pitch' | 'lower_pitch' | 'break'>, half: number): Gambrel | null {
  if (r.type !== 'gambrel') return null;
  const s1 = Math.tan(((r.lower_pitch ?? GAMBREL_LOWER) * Math.PI) / 180), s2 = Math.tan((Number(r.pitch) * Math.PI) / 180);
  const run = Math.max(0, Math.min(half, r.break ?? GAMBREL_BREAK * half));
  return { s1, s2, run, breakRise: run * s1, ridgeRise: run * s1 + (half - run) * s2 };
}

/** How high the roof's top line stands above the eaves at d metres in from the wall line (negative: out over the eaves,
 *  where the lower slope runs on); level at the ridge. */
export function gambrelRise(g: Gambrel, half: number, d: number): number {
  return d <= g.run ? d * g.s1 : g.breakRise + (Math.min(d, half) - g.run) * g.s2;
}

/** How far in from the wall line the roof reaches `rise` above the eaves (the inverse of gambrelRise, up to the ridge). */
export function gambrelIn(g: Gambrel, half: number, rise: number): number {
  if (rise <= g.breakRise) return rise / g.s1;
  return Math.min(half, g.run + (rise - g.breakRise) / g.s2);
}
