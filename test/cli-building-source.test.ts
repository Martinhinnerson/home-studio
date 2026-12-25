// #641: `home-studio building import` records where a building came from; `building source` shows it and
// `building refresh` brings the file's changes in. On temp files only.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { makeHouse } from '../src/core/templates.ts';
import { runBuilding } from '../src/cli/building.ts';

let dir = '', logs: string[] = [];
let spy: ReturnType<typeof spyOn>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hs-641-'));
  logs = [];
  spy = spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')); });
});
afterEach(() => { spy.mockRestore(); rmSync(dir, { recursive: true, force: true }); });
const run = async (...a: string[]) => { logs = []; const code = await runBuilding(a); return { code, out: logs.length ? JSON.parse(logs[logs.length - 1]!) : null }; };

test('import records a relative link; source and refresh read the file beside the house', async () => {
  const house = join(dir, 'site', 'house.yaml'), part = join(dir, 'parts', 'cottage.yaml');
  mkdirSync(join(dir, 'site')); mkdirSync(join(dir, 'parts'));
  writeFileSync(house, makeHouse('villa'));
  const cottage = makeHouse('cottage');
  writeFileSync(part, cottage);
  expect((await run('import', house, part, '--name', 'Guest', '--at', '40,0')).code).toBe(0);
  const raw = HouseDocument.parse(readFileSync(house, 'utf8')).raw();
  expect(raw.buildings[0].source.file).toBe('../parts/cottage.yaml');

  expect((await run('source', house, 'Guest')).out).toEqual({ building: 'Guest', file: '../parts/cottage.yaml', state: 'current' });
  // the file changes: a new room
  writeFileSync(part, cottage.replace('{key: bath, name: Bathroom, rects: [[6.8, 4.3, 9, 7.2]], floor: floor_tiles}', '{key: bath, name: Bathroom, rects: [[6.8, 4.3, 9, 5.5]], floor: floor_tiles}\n      - {key: store, name: Store, rects: [[6.8, 5.5, 9, 7.2]]}'));
  expect((await run('source', house, 'Guest')).out.state).toBe('changed');
  const before = readFileSync(house, 'utf8');
  const dry = await run('refresh', house, 'Guest', '--dry-run');
  expect(dry.code).toBe(0);
  expect(dry.out.changes[0].added.some((k: string) => k.endsWith('/rooms/store'))).toBe(true);
  expect(readFileSync(house, 'utf8')).toBe(before);
  const done = await run('refresh', house, 'Guest');
  expect(done.code).toBe(0);
  expect(readFileSync(house, 'utf8')).toContain('name: Store');
  expect((await run('source', house, 'Guest')).out.state).toBe('current');
  // a missing file, a building without a link
  rmSync(part);
  expect((await run('source', house, 'Guest')).out.state).toBe('missing');
  expect((await run('refresh', house, 'Guest')).code).toBe(1);
  expect((await run('source', house, 'Nope')).code).toBe(2);
});

test('pack leaves the link out and says so, separately from the position; --private keeps it', async () => {
  const { runArchive } = await import('../src/cli/archive.ts');
  const { unpackArchive } = await import('../src/io/archive.ts');
  const house = join(dir, 'house.yaml'), part = join(dir, 'cottage.yaml');
  writeFileSync(house, makeHouse('villa'));
  writeFileSync(part, makeHouse('cottage'));
  expect((await run('import', house, part, '--name', 'Guest', '--at', '40,0')).code).toBe(0);
  for (const [flag, kept] of [[[], false], [['--private'], true]] as const) {
    const out = join(dir, `p${kept}.hstudio`);
    logs = [];
    expect(await runArchive('pack', [house, '--out', out, ...flag])).toBe(0);
    const u = await unpackArchive(new Uint8Array(readFileSync(out)));
    expect(new TextDecoder().decode(u.files.get('house.yaml')!).includes('source:')).toBe(kept);
    expect(logs.some((l) => l.startsWith('left out: the link to cottage.yaml (a path on this computer)'))).toBe(!kept);
    expect(logs.some((l) => l.includes('location') && l.includes('cottage.yaml'))).toBe(false);
  }
});
