// How large a room's ceiling is (#892): its floor inside the walls, without what is open to the floor above (stairs and
// voids) on a flat ceiling; along the slope, without roof windows, under a roof.
import type { Floor, House, Room } from './spec.ts';
import { floorOver } from './outbuild.ts';
import { ceilingOf, type Ceiling } from '../geom/site.ts';
import { roomInside } from '../geom/room-inside.ts';

const STEP = 0.05, NEAR = 1e-3;

/** m², or 0 for an unusable outline. `slope`: the floor's sloping ceiling when the caller has it (null: flat). */
export function ceilingArea(house: House, floor: Floor, room: Room, slope?: Ceiling | null): number {
  try {
    const inside = roomInside(floor, room);
    let c = slope;
    if (c === undefined) { try { c = ceilingOf(floor, house); } catch { c = null; } }
    if (!c) {
      const open = (floorOver(house.floors, floor)?.wells ?? []).map((w) => ({ ...w, kind: 'void' as const }));
      return open.length ? roomInside({ ...floor, wells: open }, { ...room }).net : inside.area;
    }
    const [x0, y0, x1, y1] = inside.bounds, nx = Math.max(1, Math.ceil((x1 - x0) / STEP)), ny = Math.max(1, Math.ceil((y1 - y0) / STEP));
    let n = 0, sum = 0;
    // the gentler of the two sides: at a dormer's edge the height jumps
    const rise = (z: number, a: number, b: number) => Math.min(Math.abs(a - z), Math.abs(b - z)) / NEAR;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + ((x1 - x0) * (i + 0.5)) / nx, y = y0 + ((y1 - y0) * (j + 0.5)) / ny;
      if (!inside.contains([x, y])) continue;
      n++;
      if (c.holes?.some(({ rect: q }) => q[0] < x && x < q[2] && q[1] < y && y < q[3])) continue;
      const z = c.ceil(x, y);
      sum += Math.hypot(1, rise(z, c.ceil(x + NEAR, y), c.ceil(x - NEAR, y)), rise(z, c.ceil(x, y + NEAR), c.ceil(x, y - NEAR)));
    }
    return n ? (inside.area * sum) / n : inside.area;
  } catch { return 0; }
}
