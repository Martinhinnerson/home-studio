import { expect, test, setDefaultTimeout } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const fixture = join(import.meta.dir, 'fixtures/query/house.yaml');
const cmd = join(import.meta.dir, '../src/cli/main.ts');
function run(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, cmd, 'query', ...args]);
  return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}
const json = (...args: string[]) => { const r = run(...args, '--json'); return { status: r.status, body: JSON.parse(r.out) }; };

test('violations: known overlaps, blocked door, outside, in-wall', () => {
  const { status, body } = json(fixture, 'violations');
  expect(status).toBe(0);
  expect(body).toMatchObject({ version: 1, units: 'm' });
  const [m] = body.result.matches;
  expect(m.floor).toBe('main');
  expect(m.overlaps.map((o: any) => `${o.a}x${o.b}`).sort()).toEqual(['axc', 'bxc', 'bxe']);
  expect(m.overlaps.find((o: any) => o.a === 'a' && o.b === 'c')).toMatchObject({ depth: 0.1, area: 0.08, vertical: 1 });
  // the lamp on the table is stacked, a touching b is nothing, the rug is no collision
  expect(m.counts).toMatchObject({ overlaps: 3, stacked: 1, doors: 1, outside: 1, inWalls: 3 });
  expect(m.doors[0].by.map((b: any) => b.id + ':' + b.zone).sort()).toEqual(['b:passage', 'b:swing', 'e:passage', 'e:swing']);
  expect(m.outside).toEqual([expect.objectContaining({ id: 'outside' })]);
  expect(m.inWalls.map((w: any) => w.id).sort()).toEqual(['inwall', 'unsized', 'unsized']);
  expect(m.inWalls.find((w: any) => w.id === 'unsized').approx).toEqual(['size-nominal', 'height-nominal']);
});

test('clearance: rotated item, wall distances, stacked lamp, door block', () => {
  const d = json(fixture, 'clearance', 'd').body.result.matches[0];
  expect(d).toMatchObject({ id: 'd', rot: 90, rooms: ['east'] });
  expect(d.walls[0]).toEqual({ wall: 'main.walls[1]', face: 'left', distance: 0.84 });   // plank edge x=5.1, face x=5.94
  expect(d.walls.map((w: any) => w.distance)).toContain(0.94);
  const e = json(fixture, 'clearance', 'e').body.result.matches[0];
  expect(e.overlaps).toEqual([expect.objectContaining({ with: 'b', kind: 'collision', depth: 0.2 })]);
  expect(e.doors.map((x: any) => x.zone).sort()).toEqual(['passage', 'swing']);
  const lamp = json(fixture, 'clearance', 'lamp').body.result.matches[0];
  expect(lamp.rooms.sort()).toEqual(['east', 'west']);   // on the boundary of both
  expect(lamp.overlaps.find((o: any) => o.with === 'table')).toMatchObject({ kind: 'stacked', above: 'lamp' });
  expect(lamp.overlaps.find((o: any) => o.with === 'rug').kind).toBe('covering');
  expect(run(fixture, 'clearance', 'e').out).toContain('COLLISION b');
});

test('contents: boundary items are in both rooms, openings with their neighbours', () => {
  const east = json(fixture, 'contents', 'east').body.result.matches;
  const west = json(fixture, 'contents', 'west').body.result.matches;
  expect(east).toHaveLength(1);
  expect(east[0].items.map((i: any) => i.id).sort()).toEqual(['d', 'lamp', 'rug', 'table', 'unsized']);
  expect(east[0].items.find((i: any) => i.id === 'table').boundary).toEqual(['west']);
  expect(west[0].items.map((i: any) => i.id)).toContain('table');
  expect(west[0].openings).toEqual([expect.objectContaining({ id: 'main.walls[0].openings[0]', type: 'door', offset: 2, width: 0.9 })]);
  expect(east[0].openings).toEqual([]);
  expect(json(fixture, 'contents', 'main/west').body.result.matches).toHaveLength(1);
});

test('near: a point and an item, with distances', () => {
  const p = json(fixture, 'near', '5,2', '--floor', 'main', '--radius', '1').body.result.matches[0];
  expect(p.rooms).toEqual(['east']);
  expect(p.items[0]).toEqual({ id: 'd', kind: 'furniture', type: 'box', distance: 0 });   // inside the plank
  expect(p.walls).toEqual([{ wall: 'main.walls[1]', face: 'left', distance: 0.94 }]);
  const i = json(fixture, 'near', 'a', '--radius', '0.4').body.result.matches[0];
  expect(i.items.map((x: any) => x.id)).toEqual(['b', 'c']);   // b touches (0), c overlaps (0): id order
});

test('errors: unknown ids, flags, floors; exit codes', () => {
  expect(run(fixture, 'clearance', 'nope').status).toBe(4);
  expect(json(fixture, 'contents', 'nope')).toMatchObject({ status: 4, body: { error: { code: 'not_found' } } });
  expect(json(fixture, 'near', '1,1', '--bogus', 'x')).toMatchObject({ status: 2, body: { error: { code: 'invalid_input' } } });
  expect(json(fixture, 'near', '1,1', '--floor', 'attic').status).toBe(2);
  expect(json(fixture, 'violations', 'x').status).toBe(2);
  expect(json('/no/such/house.yaml', 'violations').status).toBe(1);
  expect(run('--help').out).toContain('contents');
});

const examples = join(homedir(), 'Projects/ha-home-studio/examples');
test.skipIf(!existsSync(examples))('example houses: output stays small and deterministic', () => {
  for (const h of ['bungalow', 'small-villa']) {
    const f = join(examples, h, 'house.yaml');
    for (const args of [['violations'], ['contents', 'living'], ['near', '4,2', '--floor', 'ground']]) {
      const a = run(f, ...args), b = run(f, ...args);
      expect(a.status).toBe(0);
      expect(a.out).toBe(b.out);
      expect(Buffer.byteLength(a.out)).toBeLessThan(6000);
    }
  }
});

test('violations --fail exits 1 when problems are found; help documents it', () => {
  expect(run(fixture, 'violations', '--fail').status).toBe(1);
  expect(json(fixture, 'violations', '--fail')).toMatchObject({ status: 1, body: { version: 1, result: { matches: expect.any(Array) } } });
  expect(run(fixture, 'violations').status).toBe(0);
  expect(run(fixture, 'contents', 'west', '--fail').status).toBe(2);
  expect(run('--help').out).toContain('--fail');
});
