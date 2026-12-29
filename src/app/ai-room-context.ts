// What the AI is told of a room to furnish (#419, task-protocol.ts RoomContext): the outline, the walls round it, its
// doors and windows, what stands there, and the types it may place, all as numbers with the room's lower left corner at
// 0, 0. Names, ids, entities and where the house is are not in it. Pure; the geometry is the clearance checks' own.
import { ITEM_TYPES } from '../core/ops/item.ts';
import { PASSAGE } from '../core/inspect/layout.ts';
import type { House, P2, Room } from '../core/spec.ts';
import { floorScene, footprint, rotatedRect, type Poly } from '../geom/clearance.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { openingSpan, pointAt, resolveOpening, wallFrame } from '../geom/openings.ts';
import type { RoomContext } from '../agent/task-protocol.ts';
import { CATALOGUE, LIBRARY_MODELS } from './catalogue.ts';

/** Not to be placed by the AI: they hang on walls or are only boxes. */
const NOT_TYPES = new Set(['box', 'cylinder', 'radiator', 'water_heater', 'wall_heat_pump', 'tv', 'speaker']);
const LIBRARY_ROOMS = new Set(['Living', 'Bedroom', 'Storage', 'Office', 'Sofa', 'Bathroom', 'Dining', 'Children']);
export const furnishTypes = (): RoomContext['types'] => [
  ...CATALOGUE.filter((c) => !NOT_TYPES.has(c.type) && c.size).map((c) => ({ id: c.type, size: [c.size![0], c.size![1], c.size![2] ?? 0.8] as [number, number, number] })),
  ...LIBRARY_MODELS.filter((m) => LIBRARY_ROOMS.has(m.category) && !m.z).map((m) => ({ id: m.model, size: m.size })),
];

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const nominal = (type: string) => CATALOGUE.find((c) => c.type === type)?.size;
const corners = ([x0, y0, x1, y1]: number[]): Poly => [[x0!, y0!], [x1!, y0!], [x1!, y1!], [x0!, y1!]];
export const roomRings = (room: Room): Poly[] => (room.points ? [room.points] : room.rects.map(corners));

/** The room `ri` of the floor with id `floorId`; `origin` is what to add to the AI's places. Null without an outline. */
export function roomContext(house: House, floorId: string, ri: number): { context: RoomContext; origin: P2 } | null {
  const floor = house.floors.find((f) => f.id === floorId), room = floor?.rooms[ri];
  if (!floor || !room) return null;
  const rings = roomRings(room).filter((p) => p.length >= 3);
  if (!rings.length) return null;
  const all = rings.flat(), x0 = Math.min(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1]));
  const x1 = Math.max(...all.map((p) => p[0])), y1 = Math.max(...all.map((p) => p[1]));
  const to = (p: P2): P2 => [r3(p[0] - x0), r3(p[1] - y0)], poly = (p: Poly) => p.map(to);
  const near = (p: Poly, m = 0.05) => p.length > 0 && Math.min(...p.map((q) => q[0])) < x1 + m && Math.max(...p.map((q) => q[0])) > x0 - m
    && Math.min(...p.map((q) => q[1])) < y1 + m && Math.max(...p.map((q) => q[1])) > y0 - m;
  const g = roomGeometry(room);
  const sc = floorScene(floor, { nominal, models: house.models, passageDepth: PASSAGE });

  const walls = sc.pieces.filter((p) => near(p.body)).map((p) => poly(p.body));
  const doors: RoomContext['doors'] = sc.doors.filter((d) => near(d.passage, -0.02)).map((d) => ({ swing: poly(d.swing), passage: poly(d.passage), height: r3(d.height) }));
  const windows: RoomContext['windows'] = [];
  floor.walls.forEach((w, wi) => {
    const fr = wallFrame(w, wi), t = fr.seg.thickness, n: P2 = [-fr.seg.dir[1], fr.seg.dir[0]];
    for (const op of w.ops) {
      if (op.kind !== 'window' && !(op.kind === 'open' && !(op.sill && op.sill > 0))) continue;
      const s = openingSpan(fr, op), mid = pointAt(fr, (s.from + s.to) / 2);
      for (const sg of [1, -1]) {
        const dir: P2 = [n[0] * sg, n[1] * sg];
        if (!g.contains([mid[0] + dir[0] * (t / 2 + 0.15), mid[1] + dir[1] * (t / 2 + 0.15)])) continue;
        const deg = Math.atan2(dir[1], dir[0]) * 180 / Math.PI - 90;
        const strip = (from: number, deep: number) => rotatedRect([mid[0] + dir[0] * (from + deep / 2), mid[1] + dir[1] * (from + deep / 2)], s.width, deep, deg);
        if (op.kind === 'open') { doors.push({ swing: [], passage: poly(strip(0, t / 2 + PASSAGE)), height: 2.1 }); break; }
        const ro = resolveOpening(op, floor);
        windows.push({ zone: poly(strip(t / 2, 0.3)), a: to(pointAt(fr, s.from)), b: to(pointAt(fr, s.to)), sill: r3(ro.sill), head: r3(ro.head) });
      }
    }
  });

  const known = new Set(ITEM_TYPES);
  const things: RoomContext['things'] = sc.bodies.filter((b) => b.z0 < 2 && g.contains(b.at)).map((b) => ({
    type: known.has(b.type) ? b.type : 'other', shape: footprint(b).map(poly), z0: r3(b.z0), z1: r3(b.z1), ...(b.covering ? { flat: true } : {}),
  }));
  const solid = (type: 'stairs' | 'block', shape: Poly) => { if (near(shape, -0.02)) things.push({ type, shape: [poly(shape)], z0: 0, z1: 3 }); };
  for (const st of floor.stairs) solid('stairs', corners(st.rect.map(Number)));
  for (const k of floor.blocks ?? []) solid('block', k.points as Poly);
  for (const w of floor.wells ?? []) if (w.kind !== 'hatch') for (const rect of w.rects) solid('stairs', corners(rect));

  return {
    origin: [x0, y0],
    context: {
      outline: rings.map(poly), height: r3(floor.height), walls: walls.slice(0, 80), doors: doors.slice(0, 20), windows: windows.slice(0, 30), things: things.slice(0, 150), types: furnishTypes(),
    },
  };
}
