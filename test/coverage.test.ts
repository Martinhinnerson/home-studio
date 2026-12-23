import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { houseCoverage, floorCoverage } from '../src/core/coverage.ts';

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
