// The soil over a door or window in plain words (#863): one line per floor, wall and kind, never a wall's id.
import { showLength } from '../core/display-units.ts';
import type { SoilCover } from '../geom/settle.ts';
import { msg, t, tn } from './i18n.ts';

const WALLS = { n: msg('north wall'), s: msg('south wall'), e: msg('east wall'), w: msg('west wall') };

export function soilLines(covers: SoilCover[], floorName: (id: string) => string): string[] {
  const groups = new Map<string, SoilCover[]>();
  for (const c of covers) {
    const key = `${c.floor}|${c.side}|${c.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].map((g) => {
    const c = g[0]!, p = { floor: floorName(c.floor), wall: t(WALLS[c.side]), d: showLength(Math.max(...g.map((x) => x.over))) };
    return c.kind === 'door'
      ? tn(g.length, '{floor}, {wall}: the ground outside is {d} above the threshold of a door.', '{floor}, {wall}: the ground outside covers the bottom of {n} doors, by up to {d}.', p)
      : tn(g.length, '{floor}, {wall}: the ground outside is {d} above the sill of a window.', '{floor}, {wall}: the ground outside covers the bottom of {n} windows, by up to {d}.', p);
  });
}
