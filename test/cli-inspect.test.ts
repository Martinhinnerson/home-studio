import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { inspect } from '../src/cli/inspect.ts';

const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');
function run(...args: string[]) {
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const p = Bun.spawnSync([process.execPath, cmd, 'inspect', ...args]);
  expect(p.stderr.toString()).toBe('');
  return { status: p.exitCode, json: JSON.parse(p.stdout.toString()) };
}

test('inspect prints compact summary and deterministic filtered results', async () => {
  const { status, json } = run(fixture);
  expect(status).toBe(0);
  expect(json).toMatchObject({ version: 1, units: 'm' });
  expect(json.result.floors[0]).toMatchObject({ id: 'main', walls: 4, furniture: 1 });
  expect(Buffer.byteLength(JSON.stringify(json))).toBeLessThan(2048);
  const a = await inspect([fixture, '--floor', 'main', '--kind', 'furniture', '--fields', 'id,type,at,z']);
  expect(a.revision).toBe(json.revision);
  expect(a.result).toEqual([{ id: 'cabinet', type: 'box', at: [3, 2], z: 0.12 }]);
  const b = await inspect([fixture, '--id', 'cabinet', '--bounds', '2.5,1.9,2.7,2.1', '--fields', 'ref,bounds,approx']);
  expect(b.result).toEqual([{ ref: {kind:'item', id:'cabinet'}, bounds:[2.5,1.7,3.5,2.3], approx:true }]);
  expect((await inspect([fixture,'--bounds','-20,-20,-10,-10'])).result).toEqual([]);
});

test('inspect shows which walls are outer, and names a field it does not know', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inspect-outer-')), house = join(dir, 'house.yaml');
  writeFileSync(house, `house: T\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - {id: a, from: [0, 0], to: [4, 0], outer: true}\n      - {id: b, from: [4, 0], to: [4, 3]}\n    rooms: []\n`);
  expect((await inspect([house, '--kind', 'wall', '--fields', 'id,outer'])).result).toEqual([{ id: 'a', outer: true }, { id: 'b' }]);
  rmSync(dir, { recursive: true, force: true });
  const bad = run(fixture, '--kind', 'wall', '--fields', 'id,outers');
  expect(bad.status).toBe(2);
  expect(bad.json.error.message).toContain("unknown field 'outers'; did you mean 'outer'?; fields: id, kind");
});

test('inspect summarizes terrain without expanding all the controls', () => {
  const { status, json } = run(join(import.meta.dir, 'fixtures/terrain/house.yaml'));
  expect(status).toBe(0);
  expect(json.result.site).toEqual({ grade: -0.3, plot: [-12, -10, 18, 14], terrain: {
    corners: [-1.2, -1.6, 0.8, 1.2], step: 0.5, tension: 0.35, points: 1, contours: 1, pads: 1,
  } });
  expect(run(fixture).json.result.site).toBeUndefined();
});

test('cursor is bound to the exact bytes and selected filters', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inspect-'));
  try {
    const file = join(dir,'house.yaml');
    const text = readFileSync(fixture, 'utf8');
    writeFileSync(file, text);
    const args = [file,'--kind','wall','--fields','id','--limit','2'];
    const first = await inspect(args);
    if (!('next' in first) || !first.next) throw new Error('missing cursor');
    const next = [...args, '--cursor', first.next];
    const second = await inspect(next);
    expect('next' in second).toBe(false);
    expect([first.result, second.result].flat()).toEqual([0,1,2,3].map(i => ({id:'main.walls['+i+']'})));
    expect(run(...next,'--floor','main').status).toBe(3);
    writeFileSync(file, text + '# extra comment\n');
    expect(run(...next)).toMatchObject({ status:3, json:{error:{code:'stale_cursor'}} });
  } finally { rmSync(dir, {recursive:true, force:true}); }
});

test('invalid arguments fail with bounded JSON errors', async () => {
  expect(run(fixture,'--fields','entity')).toMatchObject({status:2,json:{error:{code:'invalid_input'}}});
  for (const pair of [['--bogus','10'],['--limit','101'],['--id'],['--bounds','2,2,1,1'],['--kind','all']]) {
    await expect(inspect([fixture,...pair])).rejects.toThrow();
  }
});

test('--kind takes a comma list and plurals; an unknown kind gets a hint (#468)', async () => {
  const kindsOf = async (k: string) => [...new Set(((await inspect([fixture, '--kind', k, '--limit', '100'])) as any).result.map((r: any) => r.kind))].sort();
  const walls = await kindsOf('wall');
  expect(walls).toEqual(['wall']);
  expect(await kindsOf('walls')).toEqual(['wall']);
  const both = await kindsOf('wall,opening');
  expect(both).toContain('wall');
  expect(await inspect([fixture, '--kind', 'wall,room'])).toMatchObject({ result: expect.any(Array) });
  await expect(inspect([fixture, '--kind', 'wal'])).rejects.toThrow("did you mean 'wall'");
});
