// What is wrong on one floor: overlapping items, blocked doors, items outside rooms or inside walls, wall
// diagnostics. Pure: `query violations` prints it and the recipes (core/recipes) compare it before and after.
import type { Floor, House, Item, P2 } from '../core/spec.ts';
import { findPairs, doorHits, piecesAt, wallIntrusions, type FloorScene } from './clearance.ts';
import type { RoomGeometry } from './room-geometry.ts';
import { isBoat } from './boats.ts';
import { onBalcony } from './site-features.ts';
import { analyzeWalls } from './wall-graph.ts';

const r3 = (v: number) => Math.round(v * 1e3) / 1e3;
const flagsOf = (flags: string[]) => (flags.length ? flags : undefined);

export interface PlacedItem { item: Item; kind: 'furniture' | 'device' | 'lamp' | 'outdoor' }

/** `rooms`: the floor's room outlines (null: an invalid one, which holds nothing). Lists are not limited. */
export function floorViolations(scene: FloorScene, floor: Floor | null | undefined, items: readonly PlacedItem[], rooms: readonly { geom: RoomGeometry | null }[], house?: House) {
  const pairs = findPairs(scene);
  const overlaps = pairs.filter(p => p.kind === 'collision').map(p => ({ a: p.a, b: p.b, depth: r3(p.depth), area: r3(p.area), vertical: r3(p.vertical), approx: flagsOf(p.approx) }));
  const doors = scene.doors.map(z => {
    const by = scene.bodies.flatMap(b => doorHits(b, [z]).filter(h => h.door === z.id).map(h => ({ id: b.id, zone: h.zone, depth: r3(h.depth), approx: flagsOf(b.flags) })));
    return { door: z.id, name: z.name, by };
  }).filter(d => d.by.length);
  const inWalls = scene.bodies.flatMap(b => wallIntrusions(b.shape, piecesAt(scene.pieces, b.z0)).map(w => ({ id: b.id, wall: w.wall.id, depth: r3(w.depth), approx: flagsOf(b.flags) })));
  const outside = !rooms.length ? [] : items.flatMap(({ item, kind }) => {
    if (isBoat(item)) return [];                 // out of doors, in the water or beside it (#852)
    if (kind === 'lamp') return [];
    const c: P2 | null = Array.isArray(item.at) ? [item.at[0], item.at[1]] : Array.isArray(item.rect) ? [(item.rect[0] + item.rect[2]) / 2, (item.rect[1] + item.rect[3]) / 2] : null;
    if (!c || rooms.some(r => r.geom?.contains(c)) || (floor && onBalcony(house, floor, c))) return [];
    return [{ id: (item as { id?: string }).id || item.uid, kind, at: c.map(r3) }];
  });
  const diag = floor ? analyzeWalls(floor.walls).diagnostics : [];
  const walls = diag.filter(d => d.severity !== 'info').map(d => ({ code: d.code, severity: d.severity, walls: d.walls.map(w => w.id), at: d.at?.map(r3), message: d.message }));
  return {
    counts: { overlaps: overlaps.length, doors: doors.length, outside: outside.length, inWalls: inWalls.length, walls: walls.length,
      stacked: pairs.filter(p => p.kind === 'stacked').length, tucked: pairs.filter(p => p.kind === 'tucked').length, contacts: pairs.filter(p => p.kind === 'contact').length, info: diag.length - walls.length },
    overlaps, doors, outside, inWalls, walls,
  };
}
