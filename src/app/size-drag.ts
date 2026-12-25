// What dragging a size handle does (#218), pure: a side of a piece of furniture moves and the opposite one stays;
// a jamb of a door or window moves along the wall and the other one stays. size-handles.ts draws and drags them.
import type { P } from './snap.ts';

export type Side = 'left' | 'right' | 'front' | 'back' | 'top';
export type Box3 = { at: P; w: number; d: number; h: number | null; rot: number };
/** The smallest a thing and an opening can be dragged to; typed values may go lower. */
export const LEAST = 0.05, LEAST_OPENING = 0.3;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** Which way a side faces, in the house (the front is local +y, as in size-box.ts). */
export function facing(rot: number, side: Side): P {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const [x, y] = { left: [-1, 0], right: [1, 0], front: [0, 1], back: [0, -1], top: [0, 0] }[side] as P;
  return [x * c - y * s, x * s + y * c];
}

const extent = (b: Box3, side: Side): number => (side === 'top' ? b.h ?? 0 : side === 'left' || side === 'right' ? b.w : b.d);

/** The length across the side after it moved out by `by`: on the step, or against a wall `gap` away within `reach`. */
export function newExtent(b: Box3, side: Side, by: number, o: { step?: number; gap?: number | null; reach?: number } = {}): number {
  const was = extent(b, side);
  if (o.gap !== undefined && o.gap !== null && Math.abs(by - o.gap) <= (o.reach ?? 0)) return r3(Math.max(LEAST, was + o.gap));
  const step = o.step || 0.01;
  return r3(Math.max(LEAST, Math.round((was + by) / step) * step));
}

/** The thing with that length: its size and where its middle goes. `round`: width and depth are one, its middle stays. */
export function resized(b: Box3, at: P, side: Side, to: number, round = false): { size: number[]; at: P } {
  const wide = side === 'left' || side === 'right', high = side === 'top';
  const w = round && !high ? to : wide ? to : b.w, d = round && !high ? to : wide || high ? b.d : to, h = high ? to : b.h;
  const out = facing(b.rot, side), by = high || round ? 0 : (to - extent(b, side)) / 2;
  return { size: [w, d, ...(h === null ? [] : [h])].map(r3), at: [r3(at[0] + out[0] * by), r3(at[1] + out[1] * by)] };
}

/** An opening's width with one jamb taken to `t` along the wall (on the step), the other one staying. */
export function jambWidth(offset: number, width: number, end: 'start' | 'end', t: number, step: number, wall: number): number {
  const on = Math.min(wall, Math.max(0, step ? Math.round(t / step) * step : t));
  return r3(Math.max(LEAST_OPENING, end === 'start' ? offset + width - on : on - offset));
}
