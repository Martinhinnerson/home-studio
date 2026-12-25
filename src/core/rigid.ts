// A rigid move in plan (#601): a turn by quarter turns counter-clockwise, then a shift. building.move, .copy and
// .turn apply it to a building's floors and roofs (src/core/building-shift.ts), and the certainty guard
// (src/core/certainty.ts) to the confirmed quantities it must still find, moved along. No imports.
import type { P2, Side } from './spec.ts';

export interface Frame { q: 0 | 1 | 2 | 3; k: P2 }

const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
const SIDES: Side[] = ['e', 'n', 'w', 's'];          // counter-clockwise, so a quarter turn is one step on

/** A point [x, y, ...]: turned about the origin and shifted; what comes after y (a height) stays. */
export function at(f: Frame, p: readonly number[]): number[] {
  const x = Number(p[0]), y = Number(p[1]);
  const [u, v] = f.q === 0 ? [x, y] : f.q === 1 ? [-y, x] : f.q === 2 ? [-x, -y] : [y, -x];
  return [r6(u + f.k[0]), r6(v + f.k[1]), ...p.slice(2)];
}
/** A rectangle [x0, y0, x1, y1], written low corner first. */
export function box(f: Frame, r: readonly number[]): [number, number, number, number] {
  const [a, b] = at(f, [r[0]!, r[1]!]), [c, d] = at(f, [r[2]!, r[3]!]);
  return [Math.min(a!, c!), Math.min(b!, d!), Math.max(a!, c!), Math.max(b!, d!)];
}
/** A compass side; anything else (left, right) is as it was. */
export function side<T>(f: Frame, s: T): T {
  const i = SIDES.indexOf(s as Side);
  return i < 0 ? s : (SIDES[(i + f.q) % 4] as T);
}
export const odd = (f: Frame) => f.q % 2 === 1;
/** An x or y axis. */
export const axis = <T,>(f: Frame, a: T): T => (odd(f) && (a === 'x' || a === 'y') ? ((a === 'x' ? 'y' : 'x') as T) : a);
/** An angle in degrees, keeping the file's range: one written below zero stays about zero, else 0 to 360. */
export function angle(f: Frame, deg: number): number {
  const v = (((deg + f.q * 90) % 360) + 360) % 360;
  return r6(deg < 0 && v > 180 ? v - 360 : v);
}
/** A turn about `c` by q quarter turns. */
export function about(c: P2, q: Frame['q']): Frame {
  const [x, y] = at({ q, k: [0, 0] }, c);
  return { q, k: [r6(c[0] - x!), r6(c[1] - y!)] };
}
