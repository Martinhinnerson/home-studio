// A10 recipe: a small house from an empty file to walls, openings and rooms, through `home-studio edit`
// only, then built and read back through inspect.
import { afterAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripIdText } from './stable-id-strip.ts';

const main = join(import.meta.dir, '../src/cli/main.ts');
const dir = mkdtempSync(join(tmpdir(), 'studio-recipe-'));
const file = join(dir, 'house.yaml');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const rev = () => createHash('sha256').update(readFileSync(file)).digest('base64url');
function cli(args: string[], stdin?: unknown) {
  const p = Bun.spawnSync([process.execPath, main, ...args], { stdin: stdin === undefined ? undefined : Buffer.from(JSON.stringify(stdin)) });
  return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}
function edit(batch: unknown[]) {
  const r = cli(['edit', file, '--write', '--expect', rev()], batch);
  const json = JSON.parse(r.out);
  expect(json.error).toBeUndefined();
  expect(r.status).toBe(0);
  return json;
}

test('empty file -> walls -> openings -> rooms, builds and inspects', () => {
  writeFileSync(file, '');
  const shell = edit([
    { op: 'house.init', name: 'Recipe cottage' },
    { op: 'floor.add', id: 'ground', height: 2.6 },
    { op: 'wall.add', floor: 'ground', points: [[0, 0], [8, 0], [8, 6], [0, 6]], closed: true, outer: true, thickness: '30 cm', as: 'shell' },
    { op: 'wall.add', floor: 'ground', from: [4, 0], to: [4, 6], as: 'inner' },
  ]);
  const inner = shell.changes.find((c: any) => c.id === 'ground.walls[4]');
  expect(inner.joins).toEqual(['ground.walls[0]', 'ground.walls[2]']);

  edit([
    { op: 'opening.add', wall: 'ground.walls[0]', kind: 'door', width: '90 cm', centre: 2, door: { name: 'Front door', hinge: 'start', opens: 'n' } },
    { op: 'opening.add', wall: 'ground.walls[2]', kind: 'window', width: 1.4, centre: 2, sill: 0.8, head: 2.1 },
    { op: 'opening.add', wall: 'ground.walls[4]', kind: 'door', centre: 3, as: 'd' },
    { op: 'opening.set', opening: '@d', flip: 'swing' },
  ]);
  // a door over another is refused with --strict (#914) and the file stays
  const before = readFileSync(file, 'utf8');
  const bad = cli(['edit', file, '--write', '--expect', rev(), '--strict'], [{ op: 'opening.add', wall: 'ground.walls[4]', kind: 'door', centre: 3.2 }]);
  expect(bad.status).toBe(2);
  expect(JSON.parse(bad.out).error).toMatchObject({ index: 0, code: 'invalid_input' });
  expect(readFileSync(file, 'utf8')).toBe(before);

  const rooms = edit([
    { op: 'room.add', floor: 'ground', name: 'Living room', from_click: [2, 3], material: 'wood_floor' },
    { op: 'room.add', floor: 'ground', name: 'Kitchen', from_click: [6, 3], material: 'floor_tiles' },
  ]);
  expect(rooms.changes.map((c: any) => [c.id, c.area])).toEqual([['living_room', 24], ['kitchen', 24]]);

  const text = stripIdText(readFileSync(file, 'utf8'));   // durable ids: test/stable-ids.test.ts
  expect(text).toContain('- {key: living_room, name: Living room, rects: [[0, 0, 4, 6]], floor: wood_floor}');

  const out = join(dir, 'out');
  const build = cli(['build', file, '--out', out]);
  expect(build.status).toBe(0);
  expect(existsSync(join(out, 'house.glb'))).toBe(true);

  // openings made by edits have durable ids (D5); src is their position
  const ins = JSON.parse(cli(['inspect', file, '--kind', 'opening', '--fields', 'id,src,type,offset,width']).out);
  expect(ins.result).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: expect.stringMatching(/^o-[0-9a-z]{6}$/), src: 'ground.walls[0].openings[0]', type: 'door', offset: 1.55, width: 0.9 }),
    expect.objectContaining({ src: 'ground.walls[4].openings[0]', type: 'door' }),
  ]));
  const roomsBack = JSON.parse(cli(['inspect', file, '--kind', 'room', '--fields', 'id,name']).out);
  expect(JSON.stringify(roomsBack)).toContain('"Kitchen"');
});
