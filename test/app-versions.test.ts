// #424: the dev server's version routes for example houses (access checks, ids, limits, the CLI's layout), and the
// differences in words. Only temporary houses.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveEditor } from '../src/app/server.ts';
import { describeDiff, shortDiff } from '../src/app/versions-words.ts';
import { diffSnapshots } from '../src/core/snapshots.ts';
import { createSnapshot, diffSnapshot, listSnapshots, restoreSnapshot } from '../src/io/snapshots.ts';

const HOUSE = `house: Test
floors:
  - id: main
    name: Ground floor
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [4, 0]}
    furniture:
      - {id: c1, type: box, name: Cabinet, at: [1, 1], size: [1, 1, 1], model: models/c.glb}
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-versions-'));
const house = join(dir, 'villa');
let server: ReturnType<typeof serveEditor>, url: string;

beforeAll(() => {
  mkdirSync(join(house, 'models'), { recursive: true });
  writeFileSync(join(house, 'house.yaml'), HOUSE);
  writeFileSync(join(house, 'models/c.glb'), new Uint8Array([1, 2, 3]));
  writeFileSync(join(dir, 'outside.glb'), 'outside');
  symlinkSync(join(dir, 'outside.glb'), join(house, 'models/link.glb'));
  server = serveEditor(() => new Map([['villa', house]]), 0, true, undefined, false);
  url = server.url.origin;
});
afterAll(async () => { await server.stop(true); rmSync(dir, { recursive: true, force: true }); });

const post = (body: unknown, headers: Record<string, string> = {}, path = '/api/versions?house=villa') =>
  fetch(url + path, { method: 'POST', headers: { origin: url, 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

describe('version routes', () => {
  test('keeps the sent text with the house’s files, as the CLI reads it, and never writes the house', async () => {
    const edited = HOUSE.replace('[4, 0]', '[6, 0]').replace('model: models/c.glb}', 'model: models/c.glb}\n      - {id: c2, type: box, at: [2, 1], size: [1, 1, 1], model: models/link.glb}');
    const r = await post({ text: edited, name: 'Longer wall' });
    expect(r.status).toBe(200);
    const { entry } = await r.json();
    expect(entry).toMatchObject({ name: 'Longer wall', named: true, reason: 'manual', assets: 1 });   // the link out of the folder is not read
    expect(readFileSync(join(house, 'house.yaml'), 'utf8')).toBe(HOUSE);
    expect(listSnapshots(house).map((s) => s.id)).toEqual([entry.id]);
    expect(diffSnapshot(house, 'Longer wall').diff.changed).toBe(1);
    const copy = restoreSnapshot(house, entry.id, { to: join(dir, 'copy.hstudio') });
    expect(readFileSync(join(copy.folder, 'house.yaml'), 'utf8')).toContain('[6, 0]');
    // the history is not served as a file of the house
    expect((await fetch(`${url}/examples/villa/house.history/index.json`)).status).toBe(404);
  });

  test('what was open when the file changed outside is kept once, without a name (#896)', async () => {
    const text = HOUSE.replace('Test', 'Mine'), send = async (reason: string) => post({ text, reason });
    expect((await (await send('before-outside')).json()).entry).toMatchObject({ reason: 'before-outside', named: false });
    expect((await (await send('saved')).json()).entry).toBeNull();
    expect((await send('before-publish')).status).toBe(400);
  });

  test('lists a version the CLI made and hands out only what it holds', async () => {
    const made = createSnapshot(join(house, 'house.yaml'), { name: 'From the CLI', now: new Date('2030-01-01T00:00:00Z') });
    const { versions } = await (await fetch(`${url}/api/versions?house=villa`)).json();
    expect(versions[0].id).toBe(made.id);
    const v = await (await fetch(`${url}/api/versions/${made.id}?house=villa`)).json();
    expect(v.text).toBe(HOUSE);
    expect(v.now.assets).toEqual(v.manifest.assets);
    const file = await fetch(`${url}/api/versions/${made.id}/objects/${v.manifest.assets['models/c.glb']}?house=villa`);
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3]);
    for (const bad of [`${made.id}/objects/${'0'.repeat(64)}`, `${made.id}/objects/..%2Findex.json`, 'nothing', '..%2Findex', `${made.id}/house.yaml`]) {
      expect((await fetch(`${url}/api/versions/${bad}?house=villa`)).status).toBe(404);
    }
  });

  test('access checks: this page on this computer, served houses, JSON, size', async () => {
    const before = listSnapshots(house).length;
    expect((await post({ text: HOUSE }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await fetch(`${url}/api/versions?house=villa`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await fetch(`${url}/api/versions?house=villa`, { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await fetch(`${url}/api/versions?house=${encodeURIComponent(house)}`)).status).toBe(404);
    expect((await fetch(`${url}/api/versions`)).status).toBe(404);
    expect((await post({ text: HOUSE }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post({ text: 'x'.repeat(3 * 1024 * 1024) })).status).toBe(413);
    expect((await post({ name: 'no text' })).status).toBe(400);
    expect((await post('not json')).status).toBe(400);
    expect((await fetch(`${url}/api/versions?house=villa`, { method: 'DELETE', headers: { origin: url } })).status).toBe(405);
    expect(listSnapshots(house).length).toBe(before);
  });

  test('a history folder that is a link is refused; a production server has no routes', async () => {
    const other = join(dir, 'other');
    mkdirSync(join(dir, 'elsewhere'), { recursive: true });
    mkdirSync(other);
    writeFileSync(join(other, 'house.yaml'), HOUSE);
    symlinkSync(join(dir, 'elsewhere'), join(other, 'house.history'));
    const s = serveEditor(() => new Map([['other', other]]), 0, true, undefined, false), prod = serveEditor(() => new Map([['other', other]]), 0, false);
    try {
      expect((await fetch(`${s.url.origin}/api/versions?house=other`)).status).toBe(403);
      expect((await fetch(`${prod.url.origin}/api/versions?house=other`)).status).toBe(404);
      expect((await (await fetch(`${prod.url.origin}/api/features`)).json()).versions).toBe(false);
      expect(existsSync(join(dir, 'elsewhere/index.json'))).toBe(false);
    } finally { await s.stop(true); await prod.stop(true); }
  });
});

test('differences are told in words, without element keys', () => {
  const open = HOUSE.replace('[4, 0]', '[6, 0]').replace('house: Test', 'house: Other').replace(/    furniture:\n.*\n/, '    rooms:\n      - {key: hall, name: Hall, rects: [[0, 0, 4, 3]]}\n');
  const none = { house: '', alts: {}, assets: {} };
  const diff = diffSnapshots({ text: HOUSE, manifest: none }, { text: open, manifest: none });
  const words = describeDiff(diff, HOUSE, open);
  expect(words.added).toEqual(['1 room (Hall) · Ground floor']);
  expect(words.changed).toEqual(['The name of the house', '1 wall · Ground floor']);
  expect(words.removed).toEqual(['1 piece of furniture (Cabinet) · Ground floor']);
  expect(shortDiff(diff, false)).toBe('Since then: 1 thing added, 2 things changed, 1 thing removed');
});
