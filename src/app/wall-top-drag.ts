// What a drag on a low wall's top comes to (#908): where its handle stands, whether the top is drawn at its own height
// in this view, and the height it snaps to. No DOM: test/wall-top-handle.test.ts. Drawn and dragged by tool-wall-top.ts.
import type { Floor, House, Wall } from '../core/spec.ts';
import { LEAST_WALL_HEIGHT } from '../core/wall-top.ts';
import type { EditCommand } from './commands.ts';

type P3 = [number, number, number];
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** How far along the wall's axis its handle stands: the middle of its longest stretch without a passage, which goes
 *  through the top. Null: nothing is left between them. */
export function topSpot(w: Pick<Wall, 'ops'>, from: number, to: number): number | null {
  let at = from, best: [number, number] | null = null;
  const stretch = (a: number, b: number) => { if (b - a > 0.01 && (!best || b - a > best[1] - best[0] + 1e-6)) best = [a, b]; };
  for (const op of w.ops) if (op.kind === 'open' && !op.shape) { stretch(at, Math.min(op.a, to)); at = Math.max(at, op.b); }
  stretch(at, to);
  return best ? (best[0] + best[1]) / 2 : null;
}

/** Is a wall this high drawn up to its top? Half walls and walls lowered in front of the camera stop at the floor's cut. */
export const topDrawn = (height: number, cut: number, view: { whole: boolean; lowered: boolean }): boolean =>
  height <= cut + 1e-6 || (view.whole && !view.lowered);

export type TopSnap = 'ceiling' | 'wall' | 'door';
/** The heights a wall's top snaps to: the ceiling, the tops of the floor's other low walls, and its door heads. */
export function topLines(floor: Pick<Floor, 'height' | 'door_height' | 'walls'>, src: string): { z: number; kind: TopSnap }[] {
  const others = floor.walls.filter((w) => w.src !== src);
  return [
    { z: floor.height, kind: 'ceiling' },
    ...others.flatMap((w) => (w.height === undefined ? [] : [{ z: w.height, kind: 'wall' as const }])),
    ...others.flatMap((w) => w.ops.flatMap((op) => (op.kind === 'door' ? [{ z: op.head ?? floor.door_height, kind: 'door' as const }] : []))),
  ];
}

/** The height a drag to `want` gives: a line within `reach`, else the grid step (`step` 0: free, to the centimetre);
 *  never under the least height, and the ceiling is as high as it goes. */
export function draggedTop(want: number, lines: { z: number; kind: TopSnap }[], ceiling: number, o: { step: number; reach: number }): { height: number; on: TopSnap | null } {
  if (want >= ceiling) return { height: ceiling, on: 'ceiling' };
  let best: { z: number; kind: TopSnap } | null = null;
  for (const l of lines) if (l.z >= LEAST_WALL_HEIGHT && l.z <= ceiling && Math.abs(l.z - want) <= o.reach && (!best || Math.abs(l.z - want) < Math.abs(best.z - want) - 1e-9)) best = l;
  if (best) return { height: r3(best.z), on: best.kind };
  const step = o.step || 0.01, height = r3(Math.max(LEAST_WALL_HEIGHT, Math.round(want / step) * step));
  return height >= ceiling - 1e-6 ? { height: ceiling, on: 'ceiling' } : { height, on: null };
}

/** The command Properties ▸ Height gives: at the ceiling the wall has no height of its own. */
export const topCommand = (src: string, height: number, ceiling: number): EditCommand =>
  ({ op: 'wall.set', wall: src, height: height >= ceiling - 1e-6 ? null : height }) as EditCommand;

/** How far up from `at` the pointer is, metres, along the upright line through it; null: seen from right above. */
export function pulledUp(toScreen: (p: P3) => [number, number], at: P3, x: number, y: number): number | null {
  let s = 0;
  for (let i = 0; i < 6; i++) {               // perspective: a few steps to the nearest point of the line
    const [ax, ay] = toScreen([at[0], at[1], at[2] + s]), [bx, by] = toScreen([at[0], at[1], at[2] + s + 0.01]);
    const dx = (bx - ax) / 0.01, dy = (by - ay) / 0.01, l = dx * dx + dy * dy;
    if (!(l >= 25)) return i ? s : null;
    s += Math.max(-2, Math.min(2, ((x - ax) * dx + (y - ay) * dy) / l));
  }
  return s;
}

/** The low wall `src` of a floor, normalized; null when it goes up to the ceiling. */
export function lowWall(house: House | null, fi: number, src: string | undefined): { floor: Floor; wall: Wall; index: number } | null {
  const floor = house?.floors[fi], index = floor?.walls.findIndex((w) => w.src === src) ?? -1, wall = floor?.walls[index];
  return floor && wall && wall.height !== undefined ? { floor, wall, index } : null;
}
