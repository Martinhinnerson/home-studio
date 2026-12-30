// Where the editor's room tags stand (#571): off what is in the room, not off each other, still under a zoom or a drag.
import { expect, test } from 'bun:test';
import { cpuNow } from './cpu-time.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { boxObstacle, findSpot, floorObstacles, meets, placeTags, tagBox, type TagSize, type TagWant } from '../src/geom/label-spot.ts';
import { roomGeometry } from '../src/geom/room-geometry.ts';

const room = (id: string, x0: number, y0: number, x1: number, y1: number, sizes: TagSize[] = [{ w: 1.4, h: .7 }, { w: 1.1, h: .55 }, { w: 1.4, h: .35 }, { w: 1.1, h: .3 }]): TagWant => ({
  id, prefer: [(x0 + x1) / 2, (y0 + y1) / 2], bounds: [x0, y0, x1, y1], sizes,
  contains: ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1,
});
const box = (w: TagWant, s: { x: number; y: number; size: number }) => tagBox(s.x, s.y, w.sizes[s.size]!);

test('an empty room keeps the tag at its usual place', () => {
  expect(findSpot(room('a', 0, 0, 4, 4), [])).toEqual({ x: 2, y: 2, size: 0, free: true });
});

test('something in the middle moves the tag to the nearest free spot, full size', () => {
  const w = room('a', 0, 0, 5, 4), table = boxObstacle([2, 1.5, 3, 2.5], 1);
  const s = findSpot(w, [table]);
  expect(s.size).toBe(0);
  expect(meets(box(w, s), table)).toBe(false);
  expect(Math.hypot(s.x - 2.5, s.y - 2)).toBeLessThan(1.3);
});

test('a turned obstacle is judged by its own outline, not its bounding box', () => {
  const diamond = { pts: [[1, 0], [2, 1], [1, 2], [0, 1]] as [number, number][], cost: 1 };
  expect(meets([0, 0, .4, .4], diamond)).toBe(false);
  expect(meets([.3, .3, .7, .7], diamond)).toBe(true);
});

test('the area line goes, or the tag gets smaller, before it covers anything', () => {
  const w = room('a', 0, 0, 1.6, 3), block = boxObstacle([0, .45, 1.6, 3], 1);
  const s = findSpot(w, [block]);
  expect(s).toMatchObject({ size: 2, free: true });
  expect(meets(box(w, s), block)).toBe(false);
});

test('a room with no free spot keeps a small tag where it covers least, and stays there', () => {
  const w = room('a', 0, 0, 2, 2), all = boxObstacle([0, 0, 2, 2], 1), lamp = boxObstacle([.6, .6, 1.4, 1.4], 10);
  const s = findSpot(w, [all, lamp]);
  expect(s).toMatchObject({ size: 3, free: false });
  expect(meets(box(w, s), lamp)).toBe(false);
  expect(findSpot(w, [all, lamp], s)).toEqual(s);
});

test('tags keep off each other', () => {
  const a = room('a', 0, 0, 4, 3), b = { ...room('b', 0, 0, 4, 3), prefer: a.prefer };
  const spots = placeTags([a, b], []);
  expect(meets(box(a, spots.get('a')!), boxObstacle(box(b, spots.get('b')!), 1))).toBe(false);
});

test('a zoom does not move a tag whose spot is still free', () => {
  const far = room('a', 0, 0, 5, 4), table = boxObstacle([1.8, 1.4, 3.2, 2.6], 1);
  const first = findSpot(far, [table]);
  const near = { ...far, sizes: far.sizes.map(({ w, h }) => ({ w: w / 3, h: h / 3 })) };
  expect(findSpot(near, [table], first)).toEqual(first);
});

test('while something is dragged the tag stays, whatever is over it; after the drop it moves', () => {
  const w = room('a', 0, 0, 5, 4), before = findSpot(w, []), sofa = boxObstacle([1.5, 1.5, 3.5, 2.5], 1);
  expect(findSpot(w, [sofa], before, true)).toMatchObject({ x: before.x, y: before.y });
  expect(findSpot(w, [sofa], before)).not.toMatchObject({ x: before.x, y: before.y });
});

test('a place set by hand is never moved, and the others give way to it', () => {
  const hand: TagWant = { ...room('h', 0, 0, 5, 4), fixed: [2.5, 2] }, auto = room('a', 0, 0, 5, 4);
  const spots = placeTags([auto, hand], [boxObstacle([2, 1.5, 3, 2.5], 1)]);
  expect(spots.get('h')).toMatchObject({ x: 2.5, y: 2 });
  expect(meets(box(auto, spots.get('a')!), boxObstacle(box(hand, spots.get('h')!), 1))).toBe(false);
});

test('small-villa: every tag is clear of everything at the fitted zoom, and placing takes a few ms', () => {
  const house = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/viewer/small-villa/house.yaml'), 'utf8'), { lenient: true }).house;
  const mpp = .016;
  for (const f of house.floors) {
    const wants = f.rooms.map((r): TagWant => {
      const g = roomGeometry(r), w = Math.max(r.name.length * 7, 50);
      return { id: r.key, prefer: g.label, bounds: g.bounds, contains: g.contains, sizes: [[w, 35], [w * .85, 30], [w, 21], [w * .85, 18]].map(([a, b]) => ({ w: a! * mpp, h: b! * mpp })) };
    });
    let obstacles = floorObstacles(f), spots = placeTags(wants, obstacles), took = Infinity;       // warm up
    for (let i = 0; i < 5; i++) {              // the quickest of five: one pause of a busy machine is not the code's
      const start = cpuNow();                  // processor time: a loaded machine does not count
      obstacles = floorObstacles(f); spots = placeTags(wants, obstacles);
      took = Math.min(took, cpuNow() - start);
    }
    for (const w of wants) {
      const s = spots.get(w.id)!;
      expect(s.free).toBe(true);
      expect(obstacles.filter((o) => meets(box(w, s), o))).toEqual([]);
    }
    expect(took).toBeLessThan(60);             // a few ms alone; room for a busy machine
    expect(placeTags(wants, obstacles, spots)).toEqual(spots);
  }
});
