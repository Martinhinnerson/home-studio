// Between a house with things left out (a planned part, what a part replaces, what is hidden: part-states.ts,
// object-states.ts) and the file: a wall's or an opening's place in its list is not its place in the file any more. The
// places the house holds (`src`) stay those of the file. Pure.
import type { Floor, Wall } from './spec.ts';

/** The wall a place names, "ground.walls[3]" or an opening or socket on it: where it is in the floor's list, or -1. */
export function wallAt(floor: Pick<Floor, 'walls'>, src: string): number {
  const own = src.replace(/\.(openings|electrical)\[\d+\]$/, ''), n = Number(/\.walls\[(\d+)\]$/.exec(own)?.[1] ?? -1);
  return floor.walls[n]?.src === own ? n : floor.walls.findIndex((w) => w.src === own);
}

/** For each of a wall's openings, which are sorted along its axis, which one of the file's it is. `list`: the wall's
 *  openings in the file; `sign`: the way the wall runs along its axis (WallFrame.sign). */
export function openingOrder(wall: Pick<Wall, 'ops'>, list: readonly { offset?: unknown }[], sign: number): number[] {
  if (wall.ops.some((o) => o.src)) return wall.ops.map((o) => Number(/\[(\d+)\]$/.exec(o.src ?? '')?.[1] ?? -1));
  return list.map((_, j) => j).sort((p, q) => (+(list[p]?.offset as number ?? 0) - +(list[q]?.offset as number ?? 0)) * sign);
}
