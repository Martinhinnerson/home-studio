import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { houseCoverage, floorCoverage, visibleFan } from '../src/core/coverage.ts';

// a 4 x 4 m room; walls 0.1 thick just outside the room rectangle
const walls = (extra = '') => `    walls:
      - {from: [-0.05, -0.05], to: [4.05, -0.05], thickness: 0.1, extend: false}
      - {from: [4.05, -0.05], to: [4.05, 4.05], thickness: 0.1, extend: false}
      - {from: [4.05, 4.05], to: [-0.05, 4.05], thickness: 0.1, extend: false}
      - {from: [-0.05, 4.05], to: [-0.05, -0.05], thickness: 0.1, extend: false}
${extra}`;
const house = (body: string, extraWalls = '') => `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
${walls(extraWalls)}
    rooms:
      - {key: room, name: Room, rects: [[0, 0, 4, 4]]}
${body}`;
const cov = (y: string, opts = {}) => houseCoverage(loadHouse(y, { lenient: true }).house, opts)[0];

test('corner sensor with a 90 degree fan covers the whole square room', () => {
  const c = cov(house(`    motion:\n      - {room: room, at: [0, 0], facing: 45, fov: 90, range: 20}\n`));
  expect(c.sensors.length).toBe(1);
  expect(c.rooms[0].area).toBeCloseTo(16, 1);
  expect(c.rooms[0].pct).toBeGreaterThan(99);
  expect(c.rooms[0].candidate).toBeUndefined();
});

test('range limit: a quarter circle of radius 2', () => {
  const c = cov(house(`    motion:\n      - {room: room, at: [0, 0], facing: 45, fov: 90, range: 2}\n`));
  expect(Math.abs(c.rooms[0].covered - Math.PI)).toBeLessThan(0.15);
  expect(c.rooms[0].candidate).toBeDefined();       // under 80 %: a better position is suggested
  expect(c.rooms[0].candidate!.pct).toBeGreaterThan(c.rooms[0].pct);
});

test('a solid wall hides half the room; a door in it lets sight through', () => {
  const part = (ops: string) => `      - {from: [2, 0], to: [2, 4], thickness: 0.1, extend: false${ops}}\n`;
  const sensor = `    motion:\n      - {room: room, at: [0.02, 2], facing: 0, fov: 180, range: 20}\n`;
  const solid = cov(house(sensor, part('')));
  expect(Math.abs(solid.rooms[0].covered / solid.rooms[0].area - 0.5)).toBeLessThan(0.03);
  const doored = cov(house(sensor, part(', openings: [{type: door, offset: 1.5, width: 1}]')));
  expect(doored.rooms[0].pct).toBeGreaterThan(solid.rooms[0].pct + 10);
  const window = cov(house(sensor, part(', openings: [{type: window, offset: 1.5, width: 1, sill: 0.9, head: 2.1}]')));
  expect(window.rooms[0].pct).toBeLessThan(solid.rooms[0].pct + 1);
});

test('room without a sensor is 0 % and gets a candidate; defaults are listed', () => {
  const c = cov(house(''));
  expect(c.rooms[0].pct).toBe(0);
  expect(c.rooms[0].uncoveredCount).toBeGreaterThan(1000);
  expect(c.rooms[0].candidate!.pct).toBeGreaterThan(50);
  expect(c.assumptions.length).toBeGreaterThan(3);
});

test('camera device defaults and sensor kind filter; fov/range/facing round trip', () => {
  const y = house(`    devices:\n      - {kind: camera, type: box, at: [0.2, 0.2], fov: 100, range: 10, facing: 45}\n    motion:\n      - {room: room, at: [3.8, 3.8], kind: mmwave}\n`);
  const all = cov(y), cams = cov(y, { kind: 'camera' }), mot = cov(y, { kind: 'motion' });
  expect(all.sensors.map(s => s.kind).sort()).toEqual(['camera', 'mmwave']);
  expect(cams.sensors.length).toBe(1);
  expect(mot.sensors[0]).toMatchObject({ fov: 120, range: 6 });
  expect(mot.sensors[0].assumed).toContain('facing');
  const house2 = loadHouse(y, { lenient: true }).house;
  expect((house2.floors[0].devices[0] as any).fov).toBe(100);
  expect(floorCoverage(house2.floors[0]).rooms.length).toBe(1);
});

test('cli: json and bad kind', () => {
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const f = join(import.meta.dir, 'fixtures/editor/house.yaml');
  const ok = Bun.spawnSync([process.execPath, cmd, 'coverage', f, '--json']);
  expect(ok.exitCode).toBe(0);
  expect(JSON.parse(ok.stdout.toString()).floors.length).toBeGreaterThan(0);
  expect(Bun.spawnSync([process.execPath, cmd, 'coverage', f, '--kind', 'x']).exitCode).toBe(2);
});

// ---- angled walls, wall faces and drawing helpers (#392) -----------------------------------------

test('an angled wall cuts the room in two; a door in it lets sight through, a window does not', () => {
  // the diagonal of the 4 x 4 room, from the south-west corner to the north-east one
  const diagonal = (ops: string) => `      - {from: [0, 0], to: [4, 4], thickness: 0.1${ops}}\n`;
  const sensor = `    motion:\n      - {room: room, at: [3.9, 0.1], facing: 135, fov: 180, range: 20}\n`;
  const solid = cov(house(sensor, diagonal('')));
  expect(Math.abs(solid.rooms[0].covered / solid.rooms[0].area - 0.5)).toBeLessThan(0.03);
  const door = cov(house(sensor, diagonal(', openings: [{type: door, offset: 2.3, width: 1}]')));
  expect(door.rooms[0].pct).toBeGreaterThan(solid.rooms[0].pct + 5);
  const open = cov(house(sensor, diagonal(', openings: [{type: open, offset: 2.3, width: 1}]')));
  expect(open.rooms[0].pct).toBe(door.rooms[0].pct);
  const win = cov(house(sensor, diagonal(', openings: [{type: window, offset: 2.3, width: 1, sill: 0.9, head: 2.1}]')));
  expect(win.rooms[0].pct).toBe(solid.rooms[0].pct);
});

test('an angled wall drawn the other way round puts its door at the same place from its start', () => {
  const sensor = `    motion:\n      - {room: room, at: [3.9, 0.1], facing: 135, fov: 180, range: 20}\n`;
  const a = cov(house(sensor, `      - {from: [0, 0], to: [4, 4], thickness: 0.1, openings: [{type: door, offset: 0.5, width: 1}]}\n`), { full: true });
  const b = cov(house(sensor, `      - {from: [4, 4], to: [0, 0], thickness: 0.1, openings: [{type: door, offset: ${Math.hypot(4, 4) - 1.5}, width: 1}]}\n`), { full: true });
  expect(Math.abs(a.rooms[0].pct - b.rooms[0].pct)).toBeLessThan(0.2);
});

test('walls meeting at an angle leave no slit at the joint', () => {
  // a pointed bay: two angled walls from the side walls to a tip, sealing off the top of the room
  const bay = `      - {from: [0, 2], to: [2, 3], thickness: 0.1}\n      - {from: [2, 3], to: [4, 2], thickness: 0.1}\n`;
  const c = cov(house(`    motion:\n      - {room: room, at: [2, 0.1], facing: 90, fov: 180, range: 20}\n`, bay), { full: true });
  const g = c.rooms[0].grid!;
  const behind = g.cells.filter((p, i) => g.seen[i] && p[1] > 3.1 - Math.abs(p[0] - 2) / 2);
  expect(behind).toEqual([]);
});

test('a sensor on the face of a wall does not see through it; one inside the wall does', () => {
  const part = `      - {from: [2, 0], to: [2, 4], thickness: 0.1, extend: false}\n`;
  const at = (x: number) => cov(house(`    motion:\n      - {room: room, at: [${x}, 2], facing: 0, fov: 360, range: 20}\n`, part), { full: true }).rooms[0];
  const seenLeft = (x: number) => { const g = at(x).grid!; return g.cells.filter((p, i) => g.seen[i] && p[0] < 1.9).length; };
  expect(seenLeft(2.05)).toBe(0);
  expect(seenLeft(2)).toBeGreaterThan(500);
});

test('the outline of a sensor\'s reach stops at walls', () => {
  const y = house('', `      - {from: [2, 0], to: [2, 4], thickness: 0.1, extend: false}\n`);
  const floor = loadHouse(y, { lenient: true }).house.floors[0];
  const fan = visibleFan(floor, { at: [0.1, 2], facing: 0, fov: 90, range: 20 });
  expect(fan[0]).toEqual([0.1, 2]);
  expect(Math.max(...fan.map(p => p[0]))).toBeLessThanOrEqual(1.95 + 1e-6);
  const free = visibleFan(floor, { at: [0.1, 2], facing: 90, fov: 60, range: 1 });
  expect(Math.max(...free.map(p => Math.hypot(p[0] - 0.1, p[1] - 2)))).toBeCloseTo(1, 6);
});

test('a facing far outside 0..360 is the same direction', () => {
  const y = (f: number) => cov(house(`    motion:\n      - {room: room, at: [0, 0], facing: ${f}, fov: 40, range: 20}\n`)).rooms[0].pct;
  expect(y(45 - 720)).toBe(y(45));
  expect(y(45 + 720)).toBe(y(45));
});

test('a camera\'s rot 0 faces north, rot turns counter-clockwise; an explicit facing wins (#516)', () => {
  const facing = (extra: string) => cov(house(`    devices:\n      - {kind: camera, type: box, at: [2, 2], ${extra}}\n`), { kind: 'camera' }).sensors[0].facing;
  expect(facing('rot: 0')).toBeCloseTo(90, 6);
  expect(facing('rot: 90')).toBeCloseTo(180, 6);   // turned counter-clockwise: faces west
  expect(facing('rot: 90, facing: 10')).toBeCloseTo(10, 6);
});
