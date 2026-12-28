// The lens (#832): how wide the camera sees, in degrees up and down. Two of them, both remembered in this browser: for
// looking at the house (3D, side by side, Live) and for walking at eye height. The camera moves in or out with the
// first, so that what it looks at keeps its size. A saved view, a film and a picture have an angle of their own and
// never change these. No DOM: test/lens.test.ts.
import type { LensChoice, ViewCamera } from '../viewer/contract.ts';
import { CAMERA, LENS } from '../viewer/profiles.ts';
import { msg } from './i18n.ts';

export type LensKind = 'orbit' | 'walk';
export const LENSES: Record<LensKind, { min: number; normal: number; max: number }> = {
  orbit: { min: 15, normal: CAMERA.fov, max: 75 },
  walk: { min: 50, normal: LENS.walk, max: 100 },
};
export const LENS_KEY = 'home-studio:lens';

/** What was stored, for anything that reads: a missing or strange value is the normal lens. */
export function lensesFrom(stored: string | null): Record<LensKind, number> {
  let v: Partial<Record<LensKind, unknown>> = {};
  try { v = JSON.parse(stored ?? '{}') ?? {}; } catch { /* not ours */ }
  const one = (k: LensKind) => {
    const n = v[k], { min, normal, max } = LENSES[k];
    return typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : normal;
  };
  return { orbit: one('orbit'), walk: one('walk') };
}
/** For the viewer: null is its normal lens, which it widens by itself on a narrow screen. */
export const lensChoice = (l: Record<LensKind, number>): LensChoice => ({ orbit: l.orbit === LENSES.orbit.normal ? null : l.orbit, walk: l.walk === LENSES.walk.normal ? null : l.walk });

/** The angle in a word. */
export function lensWord(kind: LensKind, deg: number): string {
  const { normal } = LENSES[kind];
  return Math.abs(deg - normal) < 0.5 ? msg('Normal|lens') : deg < normal ? msg('Close|lens') : msg('Wide|lens');
}

const half = (deg: number) => Math.tan((deg * Math.PI) / 360);
/** How much further off the camera stands with the lens `to` than with `from`, for the same size of what it looks at. */
export const lensMove = (from: number, to: number): number => half(from) / half(to);
/** The same camera with another lens. */
export function relens(c: ViewCamera, to: number): ViewCamera {
  if (c.ortho !== undefined || c.fov === undefined || c.fov === to) return c;
  const k = lensMove(c.fov, to), at = (i: 0 | 1 | 2) => c.target[i] + (c.position[i] - c.target[i]) * k;
  return { ...c, position: [at(0), at(1), at(2)], fov: to };
}
