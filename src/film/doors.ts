// Doors that stand open in a film (#936): every door the camera goes through is open from the first frame to the last, as if
// somebody had gone before. The house file is not changed: the built doors are turned, slid or, overhead, taken away. Pure.
import { toOwn } from '../core/frame.ts';
import type { Door, House, P2 } from '../core/spec.ts';
import { doorFrame } from '../geom/door-forms.ts';
import type { V3 } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';
import type { Moment } from './plan.ts';

/** How close to a door's opening counts as going through it, metres. */
const NEAR = 0.25;
const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const meet = (a: P2, b: P2, c: P2, d: P2) => cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0 && (cross(a, b, c) !== 0 || cross(a, b, d) !== 0);

/** The doors the camera goes through or stands in. */
export function doorsOnTheWay(house: House, moments: readonly Pick<Moment, 'camera' | 'take'>[]): Door[] {
  return house.floors.flatMap((f) => {
    const way = moments.map((m) => ({ at: toOwn(f.frame, m.camera.position), z: m.camera.position[2] - f.z, take: m.take }));
    return f.doors.filter((d) => {
      const { width, at } = doorFrame(d), a = at(-NEAR, 0), b = at(width + NEAR, 0);
      const within = (z: number) => z > -0.1 && z < d.height + 0.3;
      return way.some((p, i) => {
        if (!within(p.z)) return false;
        const [x, y] = d.hinge, dx = (d.free[0] - x) / width, dy = (d.free[1] - y) / width, u = (p.at[0] - x) * dx + (p.at[1] - y) * dy, v = Math.abs((p.at[1] - y) * dx - (p.at[0] - x) * dy);
        const next = way[i + 1];
        return (u > -NEAR && u < width + NEAR && v < NEAR) || (!!next && next.take === p.take && meet(p.at, next.at, a, b));
      });
    });
  });
}

/** What opening a door does to one built part of it: turned by degrees about its hinge, slid along its wall, or lifted out of sight. */
export type Move = { turn: number } | { slide: number } | { away: true };
/** By the door's place in the file; the parts of a folding door each turn in the one before. */
export function moveOf(d: Door, part: Readonly<Record<string, unknown>>): Move | null {
  if (part.role !== 'door') return null;
  if (d.overhead) return { away: true };
  if (typeof part.slide === 'number') return { slide: part.slide };
  const whole = typeof part.swing === 'number' ? part.swing : doorFrame(d).side * Math.abs(d.swing), left = 1 - Math.min(1, Math.abs(d.open ?? 0) / (Math.abs(d.swing) || 80));
  return { turn: whole * left };
}

/** The built house with these doors open; what is given stays as it is. */
export function openDoors(nodes: readonly SceneNode[], doors: readonly Door[]): SceneNode[] {
  const by = new Map(doors.map((d) => [d.src, d]));
  const walk = (n: SceneNode): SceneNode[] => {
    const d = by.get(String(n.extras?.src)), move = d && moveOf(d, n.extras!), children = n.children?.flatMap(walk), out: SceneNode = { ...n, ...(children ? { children } : {}) };
    if (!move) return [out];
    if ('away' in move) return [];
    if ('slide' in move) { const [x, y, z] = n.loc ?? [0, 0, 0] as V3; return [{ ...out, loc: [x + move.slide, y, z] }]; }
    return [{ ...out, rot: (n.rot ?? 0) + move.turn }];
  };
  return by.size ? nodes.flatMap(walk) : [...nodes];
}
