/** A half-hipped roof (halvvalmat tak, #886): a gable roof whose gables' tops are cut off by a small hip. Its slopes
 *  all have the roof's pitch; at each gable end a hip comes down from the ridge to a level eave across the gable, and
 *  the gable wall under it ends there. Measured across the ridge in from the eaves' wall line, and along it in from the
 *  gable wall. */
import type { Roof } from '../core/spec.ts';

/** How far down the hips come when not given: a share of the ridge's height above the eaves. */
export const HALF_HIP_DROP = 1 / 3;

export interface HalfHip {
  /** how far the hips come down from the ridge (m) */
  drop: number;
  /** the hips' eaves (at the gable wall line) above the roof's eaves */
  rise: number;
  /** how far in from the eaves' wall line the slope reaches the hips' eaves (m, across the ridge) */
  k: number;
  /** how far in from the gable wall the ridge starts (m, along it) */
  run: number;
}

/** The hips of a half-hipped roof whose walls lie `half` from the ridge at `slope` (rise per metre); null for any
 *  other roof. */
export function halfHipOf(r: Pick<Roof, 'type' | 'hip_drop'>, half: number, slope: number): HalfHip | null {
  if (r.type !== 'half-hip' || slope <= 0) return null;
  const full = half * slope;
  const drop = Math.max(0, Math.min(full, r.hip_drop ?? HALF_HIP_DROP * full));
  const rise = full - drop;
  return { drop, rise, k: rise / slope, run: drop / slope };
}
