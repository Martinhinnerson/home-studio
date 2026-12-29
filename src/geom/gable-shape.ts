/** A gable roof with its ridge off centre or unlike pitches (#887): `ridge_offset` moves the ridge from the middle
 *  (towards the north on a ridge along x, the east on one along y), `other_pitch` is the north (east) slope's pitch,
 *  `pitch` then the south (west) one's. The lower eaves are at the roof's eave height; the other side's stand higher,
 *  so both slopes reach the same ridge. Measured across the ridge from the walls: side 0 the south (west) one. */
import type { Roof, Side } from '../core/spec.ts';

export interface GableShape {
  /** how far in from each eave wall the ridge lies (m); r0 + r1 is the span */
  r0: number;
  r1: number;
  /** each slope (rise per metre) and its pitch (degrees) */
  s0: number;
  s1: number;
  p0: number;
  p1: number;
  /** how far above the roof's eave height each side's eaves stand at the wall line (one is 0) */
  e0: number;
  e1: number;
  /** the ridge above the roof's eave height */
  rise: number;
}

const tan = (d: number) => Math.tan((d * Math.PI) / 180);

/** The shape of a gable roof whose walls lie `half` from the middle; null for a plain one (the ridge in the middle and
 *  one pitch) or any other roof. Throws when the ridge would lie outside the walls. */
export function gableShape(r: Pick<Roof, 'type' | 'pitch' | 'other_pitch' | 'ridge_offset'> & { src?: string }, half: number): GableShape | null {
  if (r.type !== 'gable' || ((r.ridge_offset ?? null) === null && (r.other_pitch ?? null) === null)) return null;
  const p0 = Number(r.pitch), p1 = r.other_pitch ?? p0, s0 = tan(p0), s1 = tan(p1);
  const off = r.ridge_offset ?? null;
  if (off !== null && Math.abs(off) > half - 0.05) {
    throw new Error(`${r.src ?? 'roof'}.ridge_offset: the ridge ${off} m off the middle lies outside the walls (they are ${half.toFixed(2)} m either side of it)`);
  }
  // no offset: where both eaves are level
  const r0 = off !== null ? half + off : (2 * half * s1) / (s0 + s1), r1 = 2 * half - r0;
  const rise = Math.max(r0 * s0, r1 * s1);
  return { r0, r1, s0, s1, p0, p1, e0: rise - r0 * s0, e1: rise - r1 * s1, rise };
}

/** Which side of a gable roof with ridge `axis` a slope facing `side` is: 0 the south (west) one, 1 the north (east). */
export const sideIndex = (side: Side): 0 | 1 => (side === 'n' || side === 'e' ? 1 : 0);

/** Where a roof's ridge lies across its walls `rect` (y on a ridge along x, x along y): off centre on a gable shaped so
 *  (#887), else in the middle. */
export function ridgeAcross(r: Pick<Roof, 'type' | 'pitch' | 'other_pitch' | 'ridge_offset'> & { src?: string }, rect: readonly number[], axis: 'x' | 'y'): number {
  const [a0, a1] = axis === 'x' ? [rect[1]!, rect[3]!] : [rect[0]!, rect[2]!];
  let sh: GableShape | null = null;
  try { sh = gableShape(r, (a1 - a0) / 2); } catch { /* a ridge outside the walls: the builder says so */ }
  return sh ? a0 + sh.r0 : (a0 + a1) / 2;
}
