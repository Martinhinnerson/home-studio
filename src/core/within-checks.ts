// What is wrong with how a home stands in its building (site.within, #917), for the design rules: a window or balcony
// door that looks into the building, or the home farther out of it than a balcony hangs. It is told, never refused:
// the walls on a map are not exact, and a home may be drawn before its building is right.
import type { House, P2 } from './spec.ts';
import { facingInside, homeOutside, type FacingInside } from '../geom/within.ts';

/** As far out as a balcony usually hangs, metres: the rule's usual limit. */
export const BALCONY_OUT = 2;

export type WithinIssue =
  | ({ code: 'faces' } & FacingInside)
  /** by: how far outside the building the home's walls and rooms reach */
  | { code: 'out'; floor: string; at: P2; by: number };

/** `raw`: the file the house was read from, for the references of its openings. */
export function withinIssues(house: House, limit = BALCONY_OUT, raw?: unknown): WithinIssue[] {
  if (!house.site.within) return [];
  const far = homeOutside(house);
  return [...(far && far.by > limit + 1e-6 ? [{ code: 'out' as const, ...far }] : []),
    ...facingInside(house, { doors: true, raw }).map((x) => ({ code: 'faces' as const, ...x }))];
}
