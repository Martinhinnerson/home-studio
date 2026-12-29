// A window well (#890, Swedish: ljusbrunn): the dug-out space outside a window or door whose lower edge is under the
// ground, on the opening itself (`window_well:`), so that it goes with it. This is what the file says and what it means
// when it says less; where the well lies and how deep it gets is geom/window-wells.ts.
import type { Opening } from './spec.ts';

export interface WindowWell {
  /** clear depth out from the wall's outer face */
  depth: number;
  /** clear room past the opening on each side of it */
  sides: number;
  /** how far under the window's sill (a door's threshold) its floor lies */
  below: number;
  /** how far its edge stands over the highest ground beside it */
  rise: number;
  /** the retaining edge's thickness */
  thickness: number;
  material: string;
  grating: boolean;
  src: string;             // the opening: "basement.walls[0].openings[1]"
}
export type WellField = Exclude<keyof WindowWell, 'src'>;

/** Depth: the least a window well may measure out from the house in the International Residential Code where the window
 *  is a way out, 36 in (IRC R310, 0.914 m), as a round number. A door needs room to stand while it opens. The rest is
 *  ordinary practice: a cast edge a hand's breadth thick and high, the floor a little under the sill so that rain and
 *  leaves do not lie against the frame. */
export const WELL_DEFAULTS: Record<'window' | 'door', Omit<WindowWell, 'src'>> = {
  window: { depth: 0.9, sides: 0.2, below: 0.15, rise: 0.1, thickness: 0.15, material: 'concrete', grating: false },
  door: { depth: 1.2, sides: 0.2, below: 0, rise: 0.1, thickness: 0.15, material: 'concrete', grating: false },
};
/** The least and most each measure may be, metres. */
export const WELL_LIMITS: Record<'depth' | 'sides' | 'below' | 'rise' | 'thickness', [number, number]> = {
  depth: [0.2, 6], sides: [0, 3], below: [0, 2], rise: [0, 1], thickness: [0.02, 0.6],
};
export const WELL_LENGTHS = Object.keys(WELL_LIMITS) as (keyof typeof WELL_LIMITS)[];
export const WELL_KEYS: WellField[] = [...WELL_LENGTHS, 'material', 'grating'];

/** Why a `window_well` value cannot be used, or null. */
export function wellProblem(v: unknown, kind: Opening['kind']): string | null {
  if (v === undefined || v === null || v === false) return null;
  if (kind === 'open') return 'only a window or a door has a window well';
  if (v === true) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return `window_well is true or a mapping {${WELL_KEYS.join(', ')}}`;
  for (const [k, x] of Object.entries(v)) {
    if (!(WELL_KEYS as string[]).includes(k)) return `window_well: '${k}' is not one of its keys (${WELL_KEYS.join(', ')})`;
    if (x === null || x === undefined) continue;
    if (k === 'material') { if (typeof x !== 'string' || !x.trim()) return 'window_well: material is a material id or "#rrggbb"'; }
    else if (k === 'grating') { if (typeof x !== 'boolean') return 'window_well: grating is true or false'; }
    else {
      const [lo, hi] = WELL_LIMITS[k as keyof typeof WELL_LIMITS];
      if (typeof x !== 'number' || !Number.isFinite(x) || x < lo - 1e-9 || x > hi + 1e-9) return `window_well: ${k} is from ${lo} to ${hi} m, not ${JSON.stringify(x)}`;
    }
  }
  return null;
}

/** The well a valid `window_well` value means, with the usual measures for what it leaves out; null: none. */
export function wellOf(v: unknown, kind: Opening['kind'], src: string): WindowWell | null {
  if (v === undefined || v === null || v === false || kind === 'open') return null;
  const own = v === true ? {} : Object.fromEntries(Object.entries(v as object).filter(([, x]) => x !== null && x !== undefined));
  return { ...WELL_DEFAULTS[kind], ...own, src };
}
