// #804, #805: the local server writes the houses it was started with, and nothing else. Every rule of
// docs/saving-and-sync.md ("Save through the local server") has its refusal here. Only made-up houses in temporary folders.
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint, writableHouses } from '../src/app/house-save-api.ts';
import { houseFolders, serveEditor } from '../src/app/server.ts';
import { SHOWN_MARK } from '../src/app/shown-mark.ts';
import { HouseDocument } from '../src/core/document.ts';
import { listSnapshots, loadManifest, readObject } from '../src/io/snapshots.ts';

const HOUSE = `# made up: keep this line
house: Cottage   # and this one
floors:
  - id: ground
    name: Ground floor
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true}   # south
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [2, 2], size: [2, 0.9, 0.8]}
`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'hs-save-'))), dir = join(root, 'cottage'), file = join(dir, 'house.yaml'), other = join(root, 'only-read');
const lock = `${file}.home-studio.lock`;
type Server = ReturnType<typeof serveEditor>;
let server: Server, url: string, token = '', place = '';
const quiet = spyOn(console, 'warn').mockImplementation(() => {});

const houses = () => new Map([['cottage', dir], ['only-read', other]]);
const start = (o: { writable?: string[]; list?: () => Map<string, string> } = {}) => serveEditor(o.list ?? houses, 0, true, undefined, false, { writable: o.writable ?? [dir] });
const post = (path: string, body: unknown, headers: Record<string, string> = {}, at = url) => fetch(`${at}/api/house-save${path}`, {
  method: 'POST', headers: { origin: at, 'content-type': 'application/json', 'x-home-studio-token': token, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const now = () => readFileSync(file, 'utf8');
const save = (text: string, more: object = {}, headers = {}) => post('', { house: 'cottage', place, base: fingerprint(now()), text, ...more }, headers);
const add = (path: unknown, data: Uint8Array = PNG, more: object = {}) => post('/file', { house: 'cottage', place, path, data: Buffer.from(data).toString('base64'), ...more });
const edited = (name = 'Red sofa', from = HOUSE) => { const d = HouseDocument.parse(from); d.set(['floors', 0, 'furniture', 0, 'name'], name); return d.toString(); };
/** Refused, with this code, no path of this computer in the answer, and the house as it was. */
async function refused(r: Promise<Response>, status: number, code?: string): Promise<any> {
  const before = now(), got = await r, text = await got.text();
  expect([got.status, text]).toEqual([status, expect.not.stringContaining(root)]);
  if (code) expect(JSON.parse(text).code).toBe(code);
  expect(now()).toBe(before);
  return code ? JSON.parse(text) : null;
}

beforeAll(async () => {
  for (const d of [dir, other]) { mkdirSync(d); writeFileSync(join(d, 'house.yaml'), HOUSE); }
  server = start();
  url = server.url.origin;
  const r = await (await post('/open', { house: 'cottage' })).json();
  ({ token, place } = r);
  expect(r).toEqual({ token: expect.stringMatching(/^[\w-]{43}$/), place: expect.stringMatching(/^[0-9a-f]{32}$/), folder: 'cottage', assets: '' });
});
beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  writeFileSync(file, HOUSE);
});
afterAll(async () => { await server.stop(true); quiet.mockRestore(); rmSync(root, { recursive: true, force: true }); });

describe('saving a house', () => {
  test('is written into the folder: only the edit differs, comments and ids byte for byte; the text before it is in History', async () => {
    const text = edited();
    expect((await save(text)).status).toBe(200);
    expect(now()).toBe(text);
    expect(now()).toBe(HOUSE.replace('name: Sofa', 'name: Red sofa'));
    const [v] = listSnapshots(file);
    expect(v!.reason).toBe('before-save');
    expect(readObject(file, loadManifest(file, v!.id).house).toString()).toBe(HOUSE);
    // a second save soon after keeps no other version, as for a folder; the same text writes nothing
    expect((await save(edited('Blue sofa'))).status).toBe(200);
    expect((await save(now())).status).toBe(200);
    expect(listSnapshots(file)).toHaveLength(1);
    expect(readdirSync(dir).sort()).toEqual(['house.history', 'house.yaml']);
  });
  test('a save by hand is a version itself: it is there after another program has written the whole file (#896)', async () => {
    const kept = () => listSnapshots(file).map((s) => [s.reason, readObject(file, loadManifest(file, s.id).house).toString()]);
    const mine = edited('Mine'), more = edited('Mine 2');
    expect(await (await save(mine, { hand: true })).json()).toEqual({ ok: true });
    expect((await save(more, { hand: true })).status).toBe(200);
    writeFileSync(file, HOUSE.replace('Cottage', 'Script'));
    expect(kept()).toEqual([['saved', more], ['saved', mine], ['before-save', HOUSE]]);
    // saved by itself first, then by hand: nothing is written, and it is kept; the same text only once
    writeFileSync(file, edited('By itself'));
    for (let i = 0; i < 2; i++) expect((await save(edited('By itself'), { hand: true })).status).toBe(200);
    expect(kept().length).toBe(4);
    await refused(save(mine, { hand: 'yes' }), 400);
  });
  test('a saved version that cannot be kept is told: the house is written all the same', async () => {
    expect((await save(edited(), { hand: true })).status).toBe(200);
    writeFileSync(join(dir, 'house.history/index.json'), 'broken');
    expect(await (await save(now(), { hand: true })).json()).toEqual({ ok: true, unkept: true });
  });
  test('a byte order mark stays, and the page need not know of it', async () => {
    writeFileSync(file, '\ufeff' + HOUSE);
    expect((await post('', { house: 'cottage', place, base: fingerprint(HOUSE), text: edited() })).status).toBe(200);
    expect(now()).toBe('\ufeff' + edited());
  });
  test('the file changed since it was read: refused with its text; replacing it on purpose always keeps it', async () => {
    expect((await save(edited())).status).toBe(200);
    const theirs = edited('Theirs');
    writeFileSync(file, theirs);
    const r = await refused(post('', { house: 'cottage', place, base: fingerprint(HOUSE), text: edited('Mine') }), 409, 'changed');
    expect(r.text).toBe(theirs);
    expect((await save(edited('Mine'), { replace: true })).status).toBe(200);
    const kept = listSnapshots(file).map((s) => readObject(file, loadManifest(file, s.id).house).toString());
    expect(kept.sort()).toEqual([HOUSE, theirs].sort());
    // the same text there once more: a version already holds it
    writeFileSync(file, theirs);
    expect((await save(edited('Mine 2'), { replace: true })).status).toBe(200);
    expect(listSnapshots(file).length).toBe(2);
  });
  test('two saves at once: one is written, the other is told of it', async () => {
    const both = await Promise.all([save(edited('One')), save(edited('Two'))]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(now()).toBe(edited(both[0]!.status === 200 ? 'One' : 'Two'));
  });
  test('a lock held by another writer: refused, and the lock is left', async () => {
    writeFileSync(lock, `${process.pid} ${hostname()}\n`);
    await refused(save(edited()), 423, 'locked');
    expect(existsSync(lock)).toBe(true);
  });
  test('a write that fails leaves the old file whole, and no lock or half file', async () => {
    chmodSync(file, 0o444);
    await refused(save(edited()), 403, 'denied');
    chmodSync(file, 0o644);
    mkdirSync(join(dir, 'house.history'), { recursive: true });
    chmodSync(dir, 0o555);                    // no new file fits in the folder: neither lock nor the new text
    try { await refused(save(edited()), 403, 'denied'); } finally { chmodSync(dir, 0o755); }
    expect(readdirSync(dir).sort()).toEqual(['house.history', 'house.yaml']);
  });
  test('without its version nothing is written', async () => {
    mkdirSync(join(dir, 'house.history'));
    writeFileSync(join(dir, 'house.history/index.json'), 'broken');
    await refused(save(edited()), 500, 'history');
  });
  test('only a whole valid house: not half a file, not another file, no new mistake, no shown design', async () => {
    for (const text of ['house: [', 'just: words\n', HOUSE.slice(0, 60), HOUSE.replace('z: 0', 'z: 0\n    walls: no'), HOUSE.replace('outer: true}', 'outer: true, material: 5}'), HOUSE + '\ud800'])
      await refused(save(text), 422, 'unread');
    // one that was there before does not stop other edits
    const old = HOUSE.replace('outer: true}', 'outer: true, material: 5}');
    writeFileSync(file, old);
    expect((await save(edited('Red sofa', old))).status).toBe(200);
    await refused(save(SHOWN_MARK + edited()), 422, 'design');
    await refused(save('# mine\n' + SHOWN_MARK + edited()), 422, 'design');
    await refused(save(`${edited()}#${'x'.repeat(2 * 1024 * 1024)}`), 413, 'large');
    await refused(save(`#${'x'.repeat(7 * 1024 * 1024)}`), 413, 'large');
    for (const more of [{ text: 5 }, { base: 'x' }, { base: undefined }, { replace: 'yes' }]) await refused(save(edited(), more), 400);
    await refused(post('', 'not json'), 400);
    await refused(post('', '[]'), 400);
  });
});

describe('who may save', () => {
  test('only this server’s own page, on this computer, with JSON', async () => {
    for (const path of ['', '/open', '/look', '/file']) {
      const body = { house: 'cottage', place, base: fingerprint(HOUSE), text: edited(), path: 'references/a.png', data: PNG.toString('base64') };
      for (const headers of [{ origin: 'http://evil.example' }, { origin: 'null' }, { origin: `${url}0` }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { host: 'evil.example' }, { host: `evil.example:${server.port}` }] as Record<string, string>[])
        await refused(post(path, body, headers), 403);
      await refused(fetch(`${url}/api/house-save${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-home-studio-token': token }, body: JSON.stringify(body) }), 403);   // no Origin
      for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/jsonx', 'text/plain; application/json']) await refused(post(path, body, { 'content-type': type }), 415);
      for (const method of ['GET', 'PUT', 'DELETE']) await refused(fetch(`${url}/api/house-save${path}`, { method, headers: { origin: url, 'x-home-studio-token': token } }), 405);
    }
    const preflight = await fetch(`${url}/api/house-save`, { method: 'OPTIONS', headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST' } });
    expect([preflight.status, preflight.headers.get('access-control-allow-origin')]).toEqual([403, null]);
    expect(readdirSync(dir)).toEqual(['house.yaml']);
  });
  test('the token of this start: none, a wrong one and one from before a restart are refused', async () => {
    for (const bad of ['', 'x', token.slice(1), `${token}x`]) for (const path of ['', '/look', '/file']) await refused(post(path, { house: 'cottage', place }, { 'x-home-studio-token': bad }), 403, 'token');
    const again = start(), at = again.url.origin;
    try {
      await refused(post('', { house: 'cottage', place, base: fingerprint(HOUSE), text: edited() }, {}, at), 403, 'token');
      const fresh = await (await post('/open', { house: 'cottage' }, {}, at)).json();
      expect([fresh.token === token, fresh.place === place]).toEqual([false, true]);
      expect((await post('', { house: 'cottage', place, base: fingerprint(HOUSE), text: edited() }, { 'x-home-studio-token': fresh.token }, at)).status).toBe(200);
    } finally { await again.stop(true); }
  });
  test('the token is only in the answer to open: not in the page, the features or an address', async () => {
    for (const path of ['/', '/api/features', '/api/examples', '/api/house-save/open?house=cottage']) expect(await (await fetch(url + path)).text()).not.toContain(token);
  });
  test('a server that listens beyond this computer, or not in development, or started without a folder, writes nothing and says so', async () => {
    const host = process.env.HOME_STUDIO_HOST;
    process.env.HOME_STUDIO_HOST = '0.0.0.0';
    let open: Server;
    try { open = start(); } finally { if (host === undefined) delete process.env.HOME_STUDIO_HOST; else process.env.HOME_STUDIO_HOST = host; }
    for (const s of [open, serveEditor(houses, 0, false, undefined, false, { writable: [dir] }), serveEditor(houses, 0, true, undefined, false), start({ writable: [] })]) {
      const at = `http://127.0.0.1:${s.port}`;
      try {
        for (const path of ['', '/open', '/look', '/file']) await refused(post(path, { house: 'cottage', place, base: fingerprint(HOUSE), text: edited() }, {}, at), 404);
        expect((await (await fetch(`${at}/api/features`)).json()).saves).toBeUndefined();
      } finally { await s.stop(true); }
    }
    expect((await (await fetch(`${url}/api/features`)).json()).saves).toEqual(['cottage']);
  });
});

describe('which houses', () => {
  test('by their name in the list: never a path, never one that was not named at start', async () => {
    for (const house of ['only-read', dir, file, '../only-read', 'cottage/../only-read', './cottage', 'cottage/', '..', '', '__proto__', null, 5, ['cottage']])
      for (const path of ['/open', '', '/look', '/file']) await refused(post(path, { house, place, base: fingerprint(HOUSE), text: edited(), path: 'references/a.png', data: PNG.toString('base64') }), 404, 'readonly');
    expect(readFileSync(join(other, 'house.yaml'), 'utf8')).toBe(HOUSE);
  });
  test('an example stays read-only, also when its own folder is named, or through a link', () => {
    const examples = join(root, 'examples'), villa = join(examples, 'villa'), mine = join(root, 'mine'), way = join(root, 'way');
    for (const d of [villa, mine]) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'house.yaml'), HOUSE); }
    symlinkSync(villa, way);
    const list = houseFolders(examples, [mine, way]);
    expect([...list.keys()]).toEqual(['villa', 'mine', 'way']);
    expect([...writableHouses(list, [mine, villa, way, examples], [examples]).keys()]).toEqual(['mine']);
    expect([...writableHouses(list, [], [examples]).keys()]).toEqual([]);
  });
  test('another folder that takes the name is not written, before or after a restart', async () => {
    const second = join(root, 'second', 'cottage');
    mkdirSync(second, { recursive: true });
    writeFileSync(join(second, 'house.yaml'), HOUSE);
    let at = dir;
    const s = start({ writable: [dir, second], list: () => new Map([['cottage', at]]) }), o = s.url.origin;
    const later = start({ writable: [second], list: () => new Map([['cottage', second]]) });
    try {
      const mine = await (await post('/open', { house: 'cottage' }, {}, o)).json(), send = (t: string, to: string) => post('', { house: 'cottage', place, base: fingerprint(HOUSE), text: edited() }, { 'x-home-studio-token': t }, to);
      at = second;
      await refused(send(mine.token, o), 409, 'moved');
      const theirs = await (await post('/open', { house: 'cottage' }, {}, later.url.origin)).json();
      expect(theirs.place).not.toBe(place);
      await refused(send(theirs.token, later.url.origin), 409, 'moved');
      expect(readFileSync(join(second, 'house.yaml'), 'utf8')).toBe(HOUSE);
    } finally { await s.stop(true); await later.stop(true); }
  });
  test('links that lead out: the house, its history, and a second name of the same file', async () => {
    const out = join(root, 'out.yaml'), away = join(root, 'away');
    writeFileSync(out, HOUSE);
    unlinkSync(file); symlinkSync(out, file);
    await refused(save(edited()), 403, 'link');
    unlinkSync(file); linkSync(out, file);
    await refused(save(edited()), 403, 'link');
    expect(readFileSync(out, 'utf8')).toBe(HOUSE);
    unlinkSync(file); writeFileSync(file, HOUSE);
    mkdirSync(away, { recursive: true }); symlinkSync(away, join(dir, 'house.history'));
    await refused(save(edited()), 403, 'link');
    expect(readdirSync(away)).toEqual([]);
  });
  test('private, credential and outside files the house names are not read into a version', async () => {
    writeFileSync(join(root, 'outside.png'), 'outside');
    mkdirSync(join(dir, 'references'));
    symlinkSync(join(root, 'outside.png'), join(dir, 'references/link.png'));
    writeFileSync(join(dir, 'references/ok.png'), PNG);
    writeFileSync(file, HOUSE.replace('name: Sofa', 'name: Sofa, model: references/link.png').replace('z: 0', 'z: 0\n    underlay: {image: references/ok.png, width: 5}'));
    expect((await save(now().replace('Cottage', 'Cabin'))).status).toBe(200);
    expect(Object.keys(loadManifest(file, listSnapshots(file)[0]!.id).assets)).toEqual(['references/ok.png']);
  });
  test('a page or drawing in a house folder, opened by its address, is no page of this server', async () => {
    writeFileSync(join(dir, 'page.html'), '<script>1</script>');
    const r = await fetch(`${url}/examples/cottage/page.html`);
    expect([r.status, r.headers.get('content-security-policy'), r.headers.get('x-content-type-options')]).toEqual([200, 'sandbox', 'nosniff']);
  });
});

describe('pictures and models (#805)', () => {
  test('are written whole into the house’s folders, never over another file', async () => {
    const look = async (path: string) => (await (await post('/look', { house: 'cottage', place, path })).json()).taken;
    expect(await look('references/plan.png')).toBe(false);
    expect((await add('references/plan.png')).status).toBe(200);
    expect(await look('references/plan.png')).toBe(true);
    expect(readFileSync(join(dir, 'references/plan.png'))).toEqual(PNG);
    expect((await add('references/plan.png')).status).toBe(200);             // the same bytes: nothing to do
    await refused(add('references/plan.png', Buffer.concat([PNG, PNG])), 409, 'taken');
    expect(readFileSync(join(dir, 'references/plan.png'))).toEqual(PNG);
    expect((await add('models/chair.glb', Buffer.from('glTF made up'))).status).toBe(200);
    expect(readdirSync(join(dir, 'references'))).toEqual(['plan.png']);
  });
  test('only the project’s own folders, plain names and what the name says', async () => {
    for (const path of ['../plan.png', 'references/../../plan.png', '/tmp/plan.png', join(dir, 'references/plan.png'), 'references\\plan.png', 'plan.png', 'house.yaml', 'references/house.yaml', 'references/a/b.png',
      'private/plan.png', 'house.history/plan.png', 'house.measure/plan.png', 'references/.plan.png', '.git/plan.png', 'references/plan.svg', 'references/plan.html', 'references/plan.png\u0000', 'assets/references/plan.png', '', null, 5]) {
      await refused(add(path), 403, 'path');
      await refused(post('/look', { house: 'cottage', place, path }), 403, 'path');
    }
    await refused(add('references/api-token.png'), 403, 'path');
    await refused(add('references/page.png', Buffer.from('<html>')), 422, 'kind');
    await refused(add('references/plan.png', PNG, { data: '' }), 400);
    await refused(add('references/plan.png', PNG, { place: 'x' }), 409, 'moved');
    expect(readdirSync(dir)).toEqual(['house.yaml']);
  });
  test('a folder that is a link out is refused, and so is a link at the name', async () => {
    const away = join(root, 'pictures');
    mkdirSync(away);
    symlinkSync(away, join(dir, 'references'));
    await refused(add('references/plan.png'), 403, 'link');
    unlinkSync(join(dir, 'references')); mkdirSync(join(dir, 'references'));
    symlinkSync(join(away, 'new.png'), join(dir, 'references/plan.png'));       // to nothing yet: the name is taken
    await refused(add('references/plan.png'), 409, 'taken');
    expect(readdirSync(away)).toEqual([]);
    writeFileSync(join(away, 'new.png'), PNG);
    await refused(add('references/plan.png'), 403, 'link');
  });
  test('too large is refused', async () => { await refused(add('models/big.glb', Buffer.alloc(64 * 1024 * 1024 + 9000, 'glTF')), 413, 'large'); }, 20000);
  test('a project folder keeps them under assets/', async () => {
    writeFileSync(join(dir, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: 11111111-2222-4333-8444-555555555555\nname: Cottage\nhouse: house.yaml\n');
    const r = await (await post('/open', { house: 'cottage' })).json();
    expect(r.assets).toBe('assets/');
    expect((await add('assets/references/plan.png')).status).toBe(200);
    await refused(add('references/plan.png'), 403, 'path');
    expect((await save(edited())).status).toBe(200);
    expect(existsSync(join(dir, 'history/index.json'))).toBe(true);
  });
});
