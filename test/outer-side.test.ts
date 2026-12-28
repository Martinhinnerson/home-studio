// #870: which side of an outer wall is outside comes from the rooms or the outline, not from the footprint box's
// centre, which is wrong at inner corners.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { outerSide, outwardNormal } from '../src/geom/outer-side.ts';
import { wallFrame } from '../src/core/sun-study.ts';
import { faceNormal } from '../src/export/elevation-names.ts';
import { insideFace } from '../src/geom/coverings.ts';
import { build } from '../src/build.ts';

type P = [number, number];
/** A closed ring of outer walls, in order. */
const ring = (pts: P[], extra = '') => pts.map((p, i) => `      - {from: [${p}], to: [${pts[(i + 1) % pts.length]}], outer: true${extra}}`).join('\n');
const load = (walls: string, rooms = '') => loadHouse(`house: T
floors:
  - id: main
    z: 0
    facade: render
    walls:
${walls}
    rooms: [${rooms}]
`, { lenient: true }).house.floors[0]!;
const sides = (f: ReturnType<typeof load>) => f.walls.map((w) => outerSide(f, w)).join('');
const room = (key: string, x0: number, y0: number, x1: number, y1: number) => `{key: ${key}, rects: [[${x0}, ${y0}, ${x1}, ${y1}]]}`;

// An L: the notch is at the north east, and its two walls lie below and left of the box's centre
const L: P[] = [[0, 0], [10, 0], [10, 3], [3, 3], [3, 8], [0, 8]];
const L_ROOMS = [room('a', 0, 0, 10, 3), room('b', 0, 3, 3, 8)].join(', ');
// A U open to the north, with a deep arm
const U: P[] = [[0, 0], [10, 0], [10, 8], [7, 8], [7, 2], [3, 2], [3, 8], [0, 8]];
const U_ROOMS = [room('a', 0, 0, 10, 2), room('w', 0, 2, 3, 8), room('e', 7, 2, 10, 8)].join(', ');

test('an L: the inner corner walls face the notch, with rooms and by the outline alone', () => {
  expect(sides(load(ring(L), L_ROOMS))).toBe('senenw');
  expect(sides(load(ring(L)))).toBe('senenw');
});

test('a U: the walls of the yard face into it, with rooms and by the outline alone', () => {
  expect(sides(load(ring(U), U_ROOMS))).toBe('senwnenw');
  expect(sides(load(ring(U)))).toBe('senwnenw');
});

test('a courtyard: its walls face into it, with rooms and by the outline alone', () => {
  const outside: P[] = [[0, 0], [12, 0], [12, 12], [0, 12]], court: P[] = [[3, 3], [9, 3], [9, 9], [3, 9]];
  const walls = ring(outside) + '\n' + ring(court);
  const rooms = [room('s', 0, 0, 12, 3), room('n', 0, 9, 12, 12), room('w', 0, 3, 3, 9), room('e', 9, 3, 12, 9)].join(', ');
  expect(sides(load(walls, rooms))).toBe('senw' + 'nwse');
  expect(sides(load(walls))).toBe('senw' + 'nwse');
});

test('two buildings on one floor each face their own way', () => {
  const walls = ring([[0, 0], [4, 0], [4, 4], [0, 4]]) + '\n' + ring([[20, 0], [24, 0], [24, 4], [20, 4]]);
  expect(sides(load(walls))).toBe('senwsenw');
});

test('a wall that says `out:` keeps it, whatever the rooms say', () => {
  const f = load(ring(L, ''), L_ROOMS);
  expect(outerSide(f, { ...f.walls[2]!, out: 's' })).toBe('s');
});

test('open outlines and lone walls still go by the middle of the box', () => {
  const open = load(`      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [0, 0], to: [0, 4], outer: true}
      - {from: [6, 4], to: [6, 0], outer: true}`);
  expect(sides(open)).toBe('swe');
});

test('turned and curved walls: the normal is square to the wall and points out', () => {
  const t = 30 * Math.PI / 180, turn = ([x, y]: P): P => [+(x * Math.cos(t) - y * Math.sin(t)).toFixed(4), +(x * Math.sin(t) + y * Math.cos(t)).toFixed(4)];
  const f = load(ring(L.map(turn)));
  const want = [[0, -1], [1, 0], [0, 1], [1, 0], [0, 1], [-1, 0]].map(([x, y]) => turn([x!, y!]));
  f.walls.forEach((w, i) => {
    const n = outwardNormal(f, w);
    expect(n[0]).toBeCloseTo(want[i]![0], 3);
    expect(n[1]).toBeCloseTo(want[i]![1], 3);
  });
  const bay = load(`      - {from: [0, 0], to: [6, 0], outer: true, arc: {bulge: 1}}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}`);
  const n = outwardNormal(bay, bay.walls[0]!);
  expect(Math.hypot(...n)).toBeCloseTo(1, 6);
  expect(n[1]).toBeCloseTo(-1, 3);
});

test('a turned building and the sun, elevations and coverings agree on the inner corner', () => {
  const f = load(ring(L), L_ROOMS), w = f.walls[2]!;      // the notch's wall y = 3, outside to the north
  expect(wallFrame(w, f).n).toEqual([0, 1]);
  expect(faceNormal(f, w, 'outer')![1]).toBeCloseTo(1);
  expect(insideFace({ walls: f.walls, rooms: [] }, w, 5)).toBe(insideFace(f, w, 5));
  const own = loadHouse(`house: T
site: {plot: [-10, -10, 30, 30]}
buildings:
  - {name: shed, at: [20, 20], rot: 90}
floors:
  - {id: main, z: 0, walls: [{from: [0, 0], to: [4, 0], outer: true}], rooms: []}
  - id: shed
    z: 0
    building: shed
    walls:
${ring(L)}
    rooms: [${L_ROOMS}]
`, { lenient: true }).house.floors[1]!;
  expect(own.walls.map((x) => outerSide(own, x)).join('')).toBe('senenw');
});

test('the façade and its finish are built on the outer side of an inner corner', async () => {
  const { house } = loadHouse(`house: T
floors:
  - id: main
    z: 0
    facade: render
    walls:
${ring(L)}
    rooms: [${L_ROOMS}]
`, { lenient: true });
  const skins = (await build(house, { lenient: true } as never)).building.floors;
  const walls = Object.values(skins as never).flatMap((f: any) => f.walls ?? []);
  const list = (walls.length ? walls : []).filter((w: any) => w.kind === 'skin');
  expect(list.map((w: any) => w.side).join('')).toBe('senenw');
});
