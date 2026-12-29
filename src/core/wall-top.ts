// How high a wall goes (#888). An inner wall may have a `height` of its own (a half wall, a low screen); without it it
// goes up to the ceiling. `top` is another thing: how high an outer wall's façade goes. No imports but types.
import type { Floor, Wall } from './spec.ts';

/** The least height a wall may have, metres. */
export const LEAST_WALL_HEIGHT = 0.1;

/** A wall's top, metres above its floor. */
export const wallTop = (w: Pick<Wall, 'height' | 'top'>, f: Pick<Floor, 'height'>): number => w.height ?? w.top ?? f.height;

/** The height of the wall itself, whatever its façade does: its own, else the ceiling's. */
export const wallHeight = (w: Pick<Wall, 'height'>, f: Pick<Floor, 'height'>): number => w.height ?? f.height;

/** Is it seen from above in the plan, instead of cut through? The plan is cut at `cut` (1.25 m unless the floor says). */
export const underCut = (w: Pick<Wall, 'height'>, f: Pick<Floor, 'cut'>): boolean => w.height !== undefined && w.height <= f.cut + 1e-6;

/** A line across the house at one height (a sensor's or a speaker's), at `z` above the floor: does it go over this wall? */
export const passesOver = (w: Pick<Wall, 'height'>, z: number): boolean => w.height !== undefined && z > w.height + 1e-6;
