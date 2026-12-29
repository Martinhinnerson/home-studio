// The plain ceiling on foot (#922) follows the floor inside its outer walls, not the box round them: a made-up
// cottage, 8 × 6 m, with a glazed veranda on the south side and a lower extension on the east, had a grey slab
// over the garden in the corners between them.
import { describe, expect, test } from 'bun:test';
import { ceilingRects, type Rect } from '../src/viewer/plain-ceiling.ts';
import { floorOutline } from '../src/viewer/site.ts';

// A wall from a to b (Blender metres), 0.3 thick, as the twin lists it: its rect round the centre line.
const wall = (a: [number, number], b: [number, number], t = 0.3) => ({
  outer: true, rect: [Math.min(a[0], b[0]) - t / 2, Math.min(a[1], b[1]) - t / 2, Math.max(a[0], b[0]) + t / 2, Math.max(a[1], b[1]) + t / 2],
});
const outline: [number, number][] = [[0, 0], [1, 0], [1, -3], [6, -3], [6, 0], [8, 0], [8, 1], [11, 1], [11, 5], [8, 5], [8, 6], [0, 6]];
const twin = { walls: { ground: [...outline.map((p, i) => wall(p, outline[(i + 1) % outline.length]!)), { outer: false, rect: [1, -0.06, 6, 0.06] }] } };
// the walls' box in the scene (x, z = -y), grown by 0.12 as the viewer grows it
const box: Rect = { x0: -0.27, z0: -6.27, x1: 11.27, z1: 3.27 };
const covers = (rs: Rect[], x: number, y: number) => rs.some((r) => x >= r.x0 && x <= r.x1 && -y >= r.z0 && -y <= r.z1);

describe('the plain ceiling (#922)', () => {
  const rs = ceilingRects(floorOutline(twin, 'ground')!.inside, box);

  test('is over the rooms, the veranda and the extension', () => {
    for (const [x, y] of [[3, 1.5], [4, 4.5], [3.5, -1.5], [1.2, -2.8], [9.5, 3], [10.8, 4.8], [0.1, 5.9]]) expect(covers(rs, x!, y!)).toBe(true);
  });

  test('is not over the garden beside the veranda and the extension', () => {
    for (const [x, y] of [[0.5, -2], [7, -2], [9.5, -1], [10.5, 0.5], [9.5, 5.6], [10.9, 5.9]]) expect(covers(rs, x!, y!)).toBe(false);
  });

  test('ends within the outer walls, give or take a few centimetres', () => {
    // nothing past the walls' outer face (centre line ± 0.15) by more than 5 cm
    for (const r of rs) for (const [x, y] of [[r.x0, -r.z0], [r.x1, -r.z0], [r.x0, -r.z1], [r.x1, -r.z1]]) {
      const c = [(r.x0 + r.x1) / 2, -(r.z0 + r.z1) / 2];
      const toward = [x! + Math.sign(c[0]! - x!) * 0.2, y! + Math.sign(c[1]! - y!) * 0.2];
      expect(floorOutline(twin, 'ground')!.inside(toward[0]!, toward[1]!)).toBe(true);
    }
    const area = rs.reduce((t, r) => t + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
    const inside = 8 * 6 + 5 * 3 + 3 * 4, outer = (8.3 * 6.3) + 5.3 * 3 + 3 * 4.3;   // between centre lines, outer faces
    expect(area).toBeGreaterThan(inside - 0.5);
    expect(area).toBeLessThan(outer + 0.5);
    expect(rs.length).toBeLessThan(12);
  });

  test('leaves a hole for the stairs', () => {
    const hole = { x0: 0.2, z0: -5.8, x1: 1.1, z1: -3.2 };
    const holed = ceilingRects(floorOutline(twin, 'ground')!.inside, box, hole);
    expect(covers(holed, 0.65, 4.5)).toBe(false);
    expect(covers(holed, 3, 4.5)).toBe(true);
  });

  test('without outer walls: the box, as before', () => {
    expect(floorOutline({ walls: { ground: [{ outer: false, rect: [0, 0, 3, 0.1] }] } }, 'ground')).toBeNull();
    expect(ceilingRects(null, box)).toEqual([box]);
  });

  test('a gap in the outer walls (a house being drawn): the box, so that the rooms keep a ceiling', () => {
    const rooms = [{ floor: 'ground', key: 'a', center: [4, 3, 0] }, { floor: 'ground', key: 'b', center: [3.5, -1.5, 0] }, { floor: 'up', key: 'c', center: [30, 30, 3] }];
    expect(floorOutline({ ...twin, rooms }, 'ground')).not.toBeNull();
    const open = { walls: { ground: twin.walls.ground.slice(1) }, rooms };
    expect(floorOutline(open, 'ground')).toBeNull();
  });

  test('holes over the stairs of the floor itself that climb up (#923), beside one from above', () => {
    const own: Rect = { x0: 2, z0: -4, x1: 3.2, z1: -1.5 }, down: Rect = { x0: 6, z0: -5, x1: 7, z1: -4 };
    const base = ceilingRects(floorOutline(twin, 'ground')!.inside, box);
    const holed = ceilingRects(floorOutline(twin, 'ground')!.inside, box, [own, down]);
    expect(covers(base, 2.6, 2.7)).toBe(true);
    expect(covers(holed, 2.6, 2.7)).toBe(false);          // z = -y: the own stair's well is open
    expect(covers(holed, 6.5, 4.5)).toBe(false);
    expect(covers(holed, 4, 4.5)).toBe(true);             // the rest stays closed
    expect(covers(holed, 1.5, 2.7)).toBe(true);
  });

  test('a floor without stairs: no holes, the same ceiling as before', () => {
    const inside = floorOutline(twin, 'ground')!.inside;
    expect(ceilingRects(inside, box, [])).toEqual(ceilingRects(inside, box));
    expect(ceilingRects(inside, box, null)).toEqual(ceilingRects(inside, box));
    expect(ceilingRects(null, box, [])).toEqual([box]);
  });
});
