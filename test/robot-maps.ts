// Made-up maps of a vacuum for test/fixtures/robot-floors (#957), as the attributes of dreame-vacuum's map camera: A is the
// ground floor, B the upper one, and `again` is A mapped anew, with another [0, 0] and turned 90 degrees. Where a thing
// lies in the house is given; its numbers on the robot's map are worked out from how that map lies (`fit`). No real robot.
import type { P2 } from '../src/core/spec.ts';

export interface Lies { offset: P2; rotate: 0 | 90 | 180 | 270; mirror?: boolean }
export interface MadeMap { id: number; name?: string; fit: Lies; rooms: readonly { id: number; name?: string; rect: readonly [number, number, number, number] }[]; dock?: P2 }

/** Millimetres on the robot's map of a place in the house; by hand, not by the code under test. */
export function own({ offset, rotate, mirror }: Lies, [x, y]: readonly [number, number]): P2 {
  const u = Math.round((x - offset[0]) * 1000), v = Math.round((y - offset[1]) * 1000);
  const [a, b] = ({ 0: [u, v], 90: [v, -u], 180: [-u, -v], 270: [-v, u] } as const)[rotate];
  return [a + 0, (mirror ? -b : b) + 0];
}
const GROUND = [{ id: 1, name: 'Living room', rect: [0, 0, 6, 8] }, { id: 2, name: 'Hall', rect: [6, 0, 10, 4] }, { id: 3, name: 'Kitchen', rect: [6, 4, 10, 8] }] as const;
export const A: MadeMap = { id: 7, name: 'Downstairs', fit: { offset: [5.6, 0.4], rotate: 90 }, rooms: GROUND, dock: [5.6, 0.4] };
export const B: MadeMap = { id: 8, name: 'Upstairs', fit: { offset: [2, 1], rotate: 0 }, rooms: [{ id: 1, name: 'Loft', rect: [0, 0, 10, 5] }, { id: 2, name: 'Bedroom', rect: [0, 5, 5, 8] }, { id: 3, name: 'Bathroom', rect: [5, 5, 10, 8] }] };
/** The same home and the same name of the map, mapped again. */
export const again: MadeMap = { ...A, id: 9, fit: { offset: [3, 6], rotate: 180 } };

/** What the camera says with the robot at `at` in the house. */
export function cameraOf(m: MadeMap, at: readonly [number, number], more: Record<string, unknown> = {}): Record<string, unknown> {
  const p = (q: readonly [number, number]) => { const [x, y] = own(m.fit, q); return { x, y }; };
  return {
    vacuum_position: { ...p(at), a: 0 }, ...(m.dock && { charger_position: { ...p(m.dock), a: 0 } }), map_id: m.id, ...(m.name && { map_name: m.name }),
    rooms: Object.fromEntries(m.rooms.map((r) => { const a = p([r.rect[0], r.rect[1]]), b = p([r.rect[2], r.rect[3]]); return [r.id, { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y), ...(r.name && { name: r.name }) }]; })),
    ...more,
  };
}
