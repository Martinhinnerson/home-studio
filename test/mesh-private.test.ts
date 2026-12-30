// The radio map (#968) holds device addresses and names. Everything that gathers a house's files must leave it alone:
// the served files, archives for others, published and shared pages, exports, Home Assistant's draft; a move takes it along.
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { projectPath } from '../src/app/save-project.ts';
import { exportable } from '../src/app/project-export.ts';
import { serveEditor } from '../src/app/server.ts';
import { runArchive } from '../src/cli/archive.ts';
import { runProject } from '../src/cli/project.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { runShare } from '../src/cli/share.ts';
import { readMeshFile } from '../src/core/mesh.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { meshPath, readMesh, writeMesh } from '../src/io/mesh-store.ts';
import { exportReader, isPrivatePath } from '../src/io/project.ts';
import { isPrivateName, referencedFiles } from '../src/io/project-deps.ts';

const fixture = (n: string) => join(import.meta.dir, 'fixtures/mesh', n);
const map = readMeshFile(readFileSync(fixture('zha-devices.json'), 'utf8'), { now: Date.parse('2026-12-29T12:00:00Z') });
/** In the map and nowhere in the house file. */
const TELLS = ['00124b00000000c', 'Garage button', 'garage_button', 'mesh.json'];
let root = '', house = '';
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'hs-mesh-private-')); house = join(root, 'home', 'house.yaml');
  mkdirSync(join(root, 'home'));
  cpSync(fixture('house.yaml'), house);
  writeMesh(house, map);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const s = [spyOn(console, 'log').mockImplementation(() => {}), spyOn(console, 'error').mockImplementation(() => {})]; try { return await f(); } finally { s.forEach((x) => x.mockRestore()); } };
const tells = (files: Iterable<[string, Uint8Array | string]>) => [...files].flatMap(([p, b]) => { const s = typeof b === 'string' ? b : Buffer.from(b).toString('latin1'); return TELLS.filter((w) => p.includes(w) || s.includes(w)).map((w) => `${p}: ${w}`); });

test('its name is private wherever it lies', async () => {
  expect(meshPath(house)).toBe(join(root, 'home', 'house.mesh.json'));
  for (const p of ['house.mesh.json', 'other.MESH.json', 'private/mesh.json', 'models/x.mesh.json']) expect([p, isPrivateName(p), exportable(p)]).toEqual([p, true, false]);
  expect(isPrivatePath(house, 'house.mesh.json')).toBe(true);
  expect(referencedFiles({ floors: [{ items: [{ model: 'house.mesh.json' }] }] })[0]!.safe).toBe(false);
  await expect(exportReader(house, async () => new Uint8Array())('house.mesh.json')).rejects.toThrow('private');
  expect(projectPath('house.mesh.json')).toBe('private/mesh.json');
});

test('an archive for someone else does not have it; one for myself does', async () => {
  for (const [flags, has] of [[[], false], [['--for', 'someone-else'], false], [['--for', 'myself'], true]] as const) {
    const out = join(root, `a${flags.length}${has}.hstudio`);
    expect(await quiet(() => runArchive('pack', [house, '--out', out, ...flags]))).toBe(0);
    const { files } = await unpackArchive(new Uint8Array(readFileSync(out)));
    expect([flags, files.has('house.mesh.json'), tells(files).length > 0]).toEqual([flags, has, has]);
  }
});

test('nothing published, sent to Home Assistant or shared as a page tells of it', async () => {
  expect(tells((await makeDraft(house, { at: '2026-12-29T12:00:00Z' })).files)).toEqual([]);
  const out = join(root, 'page');
  await quiet(async () => runShare([house, '--out', out]));
  const written = (readdirSync(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile() && e.parentPath.startsWith(out));
  expect(written.length).toBeGreaterThan(0);
  expect(tells(written.map((e) => [e.name, readFileSync(join(e.parentPath, e.name))] as [string, Uint8Array]))).toEqual([]);
}, 120_000);

test('a move into a project folder takes it along, into private/', async () => {
  const to = join(root, 'Home.hstudio');
  expect(await quiet(async () => runProject(['migrate', house, '--to', to]))).toBeFalsy();
  expect(existsSync(join(to, 'private', 'mesh.json'))).toBe(true);
  expect(readMesh(to)).toEqual(map);
});

test('the server keeps it for its own page only, checks what it is given, and never serves the file', async () => {
  const dir = join(root, 'served');
  mkdirSync(dir);
  cpSync(fixture('house.yaml'), join(dir, 'house.yaml'));
  const text = readFileSync(join(dir, 'house.yaml'), 'utf8');
  const server = serveEditor(() => new Map([['home', dir]]), 0, true, undefined, false), url = new URL('/api/mesh?house=home', server.url);
  const send = (method: string, body?: string, headers: Record<string, string> = {}) => fetch(url, { method, ...(body === undefined ? {} : { body }), headers: { 'content-type': 'application/json', origin: server.url.origin, ...headers } });
  try {
    expect(await (await send('GET')).json()).toEqual({ mesh: null });
    expect((await send('PUT', JSON.stringify(map))).status).toBe(200);
    expect(await (await send('GET')).json()).toEqual({ mesh: map } as any);
    expect((await fetch(new URL('/examples/home/house.mesh.json', server.url))).status).toBe(404);
    for (const body of ['{', '{}', 'null', JSON.stringify({ ...map, nodes: [] })]) expect((await send('PUT', body)).status).toBe(400);
    expect((await send('PUT', JSON.stringify(map), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await send('GET', undefined, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await send('POST', '{}')).status).toBe(405);
    expect((await fetch(new URL('/api/mesh?house=other', server.url))).status).toBe(404);
    expect(readMesh(dir)).toEqual(map);
    expect(await (await send('DELETE')).json()).toEqual({ mesh: null });
    expect(existsSync(join(dir, 'house.mesh.json'))).toBe(false);
    expect(readFileSync(join(dir, 'house.yaml'), 'utf8')).toBe(text);
  } finally { await server.stop(true); }
  const plain = serveEditor(() => new Map([['home', dir]]));
  try { expect((await fetch(new URL('/api/mesh?house=home', plain.url))).status).toBe(404); } finally { await plain.stop(true); }
});
