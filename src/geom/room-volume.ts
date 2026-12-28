// A room's air volume: the floor inside its walls times the ceiling height over each point, so a room under a
// sloping roof (`ceiling:` on the floor, geom/site.ts ceilingOf) has the volume under the slope, not floor × the
// floor's height. Sampled on a 25 cm grid, as heatloss.ts. Metres, plan coordinates. Throws when the outline is invalid
// (as roomInside).
import type { Floor, House, P2, Room } from '../core/spec.ts';
import { ceilingOf, type Ceiling } from './site.ts';
import { roomInside } from './room-inside.ts';

const STEP = 0.25;

export interface RoomVolume {
  volume: number;          // m³
  area: number;            // m², the floor inside the walls
  sloped: boolean;         // the floor has a sloping ceiling (the room may still be under its flat part)
  meanHeight: number;      // volume / area; the floor's height for a flat ceiling
  minHeight: number;       // the lowest ceiling sampled over the room
}

/** The floor's ceiling, or null when it is flat or cannot be worked out (then the floor's height is used). */
export function floorCeiling(floor: Floor, house: House): Ceiling | null {
  try { return ceilingOf(floor, house); } catch { return null; }
}

/** `ceiling` may be passed when the caller already has it (one per floor); `undefined` works it out. */
export function roomVolume(floor: Floor, room: Room, house: House, ceiling?: Ceiling | null): RoomVolume {
  const c = ceiling === undefined ? floorCeiling(floor, house) : ceiling;
  const inside = roomInside(floor, room);
  const heightAt = (p: P2) => (c ? Math.max(0, Math.min(floor.height, c.ceil(p[0], p[1]))) : floor.height);
  if (!c) return { volume: inside.area * floor.height, area: inside.area, sloped: false, meanHeight: floor.height, minHeight: floor.height };
  const pts: P2[] = [];
  const [x0, y0, x1, y1] = inside.bounds;
  for (let x = x0 + STEP / 2; x < x1; x += STEP) for (let y = y0 + STEP / 2; y < y1; y += STEP) if (inside.contains([x, y])) pts.push([x, y]);
  if (!pts.length) return { volume: inside.area * floor.height, area: inside.area, sloped: true, meanHeight: floor.height, minHeight: floor.height };
  const hs = pts.map(heightAt);
  const volume = hs.reduce((s, h) => s + h, 0) * (inside.area / pts.length);
  return { volume, area: inside.area, sloped: true, meanHeight: inside.area > 0 ? volume / inside.area : floor.height, minHeight: Math.min(...hs) };
}
