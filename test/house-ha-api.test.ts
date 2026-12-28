// #812: the Home Assistant part of the desktop editor, on the server. Every state, every action and every refusal, and what
// changes between the list that was shown and the yes. Against the fake Home Assistant only: a made-up house, a fake token
// and a temporary config folder.
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint } from '../src/app/house-save-api.ts';
import { serveEditor } from '../src/app/server.ts';
import { listSnapshots, loadManifest, readObject } from '../src/io/snapshots.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const HOUSE = `# made up
house: Cottage
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: w1, from: [0, 0], to: [8, 0], outer: true, confirmed: [length]}
      - {id: w2, from: [8, 0], to: [8, 5], outer: true}
      - {id: w3, from: [8, 5], to: [0, 5], outer: true}
      - {id: w4, from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 5]]}   # oak
    lamps:
      - {id: ceiling, entity: light.living_room_ceiling, kind: ceiling, at: [2.5, 2.5]}
      - {id: gone, entity: light.not_there, kind: ceiling, at: [5.5, 2.5]}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [1, 4], size: [2, 0.9, 0.8]}   # the blue one
      - {id: table, type: box, name: Table, at: [6, 2], size: [1.2, 0.8, 0.75]}
`;
const root = realpathSync(mkdtempSync(join(tmpdir(), 'hs-ha-part-'))), dir = join(root, 'cottage'), file = join(dir, 'house.yaml'), listed = join(root, 'listed');
const config = join(root, 'config'), env: Record<string, string | undefined> = {};
let ha: FakeHa, server: ReturnType<typeof serveEditor>, url = '', token = '', place = '';
const said: string[] = [], quiet = spyOn(console, 'warn').mockImplementation((...a) => { said.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x))).join(' ')); });

const connect = (to = ha.url, secret = FAKE_TOKEN) => writeFileSync(join(config, 'ha.json'), JSON.stringify({ url: to, token: secret }));
const local = () => readFileSync(file, 'utf8');
const swap = (s: string, a: string, b: string) => { expect(s).toContain(a); return s.replace(a, b); };
const edit = (a: string, b: string) => writeFileSync(file, swap(local(), a, b));
const haEdit = (a: string, b: string) => { ha.studio.draft = { text: swap(ha.studio.draft.text!, a, b), revision: ha.studio.draft.revision + 1 }; };
const post = (path: string, body: object, headers: Record<string, string> = {}) => fetch(`${url}/api/house-ha${path}`, {
  method: 'POST', headers: { origin: url, 'content-type': 'application/json', 'x-home-studio-token': token, ...headers }, body: JSON.stringify({ house: 'cottage', place, ...body }) });
/** The answer, which never holds the token, a path of this computer or the address's own words. */
async function got(r: Promise<Response>): Promise<{ status: number; v: any }> {
  const res = await r, text = await res.text();
  for (const secret of [FAKE_TOKEN, root]) expect(text).not.toContain(secret);
  return { status: res.status, v: JSON.parse(text) };
}
const ok = async (r: Promise<Response>) => { const { status, v } = await got(r); expect([status, v.code]).toEqual([200, undefined]); return v; };
/** Refused with this code, and both houses, what is published and the last sync are as they were. */
async function refused(r: () => Promise<Response>, status: number, code: string): Promise<any> {
  const now = () => [local(), ha.studio.draft.text, ha.studio.draft.revision, ha.studio.active?.version, ha.studio.posts.length, existsSync(join(dir, 'house.ha-draft.json')) ? readFileSync(join(dir, 'house.ha-draft.json'), 'utf8') : ''];
  const before = now(), a = await got(r());
  expect([a.status, a.v.code]).toEqual([status, code]);
  expect(now()).toEqual(before);
  return a.v;
}
const base = () => ({ base: fingerprint(local()) });
const status = (more = false) => ok(post('/status', { more }));
const preview = (what: string, o: object = {}) => ok(post('/preview', { ...base(), what, ...o }));
const act = (what: string, shown: string, o: object = {}) => post(`/${what}`, { ...base(), shown, ...o });
const send = async () => ok(act('send', (await preview('send')).shown));
const publish = async () => { const p = await preview('publish'); return ok(act('publish', p.shown, { plan: p.plan.hash })); };
const versions = () => listSnapshots(file).map((v) => [v.reason, readObject(file, loadManifest(file, v.id).house).toString()]);

beforeAll(async () => {
  for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) { env[k] = process.env[k]; delete process.env[k]; }
  process.env.HOME_STUDIO_CONFIG = config;
  for (const d of [config, dir, listed]) mkdirSync(d);
  for (const d of [dir, listed]) writeFileSync(join(d, 'house.yaml'), HOUSE);
  server = serveEditor(() => new Map([['cottage', dir], ['listed', listed]]), 0, true, undefined, false, { writable: [dir] });
  url = server.url.origin;
  const r = await fetch(`${url}/api/house-save/open`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ house: 'cottage' }) });
  ({ token, place } = await r.json() as any);
});
beforeEach(() => {
  ha?.stop();
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  ha.studio.savedAt = '2026-12-20T18:05:00.000Z';
  connect();
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  writeFileSync(file, HOUSE);
  said.length = 0;
});
afterAll(async () => {
  await server.stop(true); ha.stop(); quiet.mockRestore(); rmSync(root, { recursive: true, force: true });
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

describe('where the three stand', () => {
  test('every state by its name, with how many things differ and the host of the address', async () => {
    expect(await status(true)).toMatchObject({ state: 'never-sent', next: 'push', host: new URL(ha.url).host, folder: 'cottage', lastSync: null, draft: { source: 'none' } });
    await send();
    expect(await status(true)).toMatchObject({ state: 'draft-newer', published: { state: 'none' }, counts: { here: 0, draft: 0, between: 0, published: null } });
    await publish();
    expect(await status(true)).toMatchObject({ state: 'in-step', counts: { published: 0 } });
    edit('name: Table, at: [6, 2]', 'name: Table, at: [6.5, 2]');
    expect(await status(true)).toMatchObject({ state: 'computer-newer', newest: ['computer'], counts: { here: 1, draft: 0, between: 1, published: 1 } });
    haEdit('name: Living room', 'name: Lounge');
    expect(await status(true)).toMatchObject({ state: 'both-changed', next: 'merge', canCombine: true, counts: { here: 1, draft: 1, between: 2 } });
    writeFileSync(file, HOUSE);
    expect(await status(true)).toMatchObject({ state: 'ha-newer', next: 'pull', counts: { here: 0, draft: 1 } });
    expect((await status()).counts).toBeUndefined();
  });
  test('not reachable, a refused token, no integration and none set up: each says which, and no more', async () => {
    connect('http://127.0.0.1:9');
    expect(await status(true)).toMatchObject({ state: 'not-reachable', unreachable: 'connect', draft: null });
    connect(ha.url, 'another-token-0000000000');
    const v = await status(true);
    expect(v.unreachable).toBe('token-refused');
    expect(JSON.stringify(v)).not.toContain('another-token');
    const plain = startFakeHa(FAKE_TOKEN);
    connect(plain.url);
    expect((await status()).unreachable).toBe('no-integration');
    expect((await refused(() => post('/preview', { ...base(), what: 'send' }), 502, 'ha')).why).toBe('no-integration');
    plain.stop();
    rmSync(join(config, 'ha.json'));
    expect((await status()).unreachable).toBe('not-set-up');
    expect((await refused(() => post('/preview', { ...base(), what: 'send' }), 409, 'ha')).why).toBe('not-set-up');
  });
  test('another Home Assistant than last time is said, and its house is not taken for the same', async () => {
    await send();
    const other = startFakeHa(FAKE_TOKEN, { studio: true });
    connect(other.url);
    expect(await status()).toMatchObject({ state: 'other-instance', next: null });
    other.stop();
  });
  const syncFile = () => join(dir, 'house.ha-draft.json'), sync = () => JSON.parse(readFileSync(syncFile(), 'utf8'));
  const forget = () => { const { instance, name, ...v } = sync(); writeFileSync(syncFile(), JSON.stringify(v)); };
  test('the same one under another address is the same; its id never reaches the page (#817)', async () => {
    await send();
    edit('name: Sofa', 'name: Red sofa');
    connect(ha.url.replace('127.0.0.1', 'localhost'));
    const s = await status(true), p = await preview('send');
    expect(s).toMatchObject({ state: 'computer-newer', movedFrom: new URL(ha.url).host });
    expect([s.other, p.other]).toEqual([undefined, undefined]);
    for (const v of [s, p]) expect(JSON.stringify(v)).not.toContain(ha.studio.instance!.id);
    await ok(act('send', p.shown));
    expect(sync()).toMatchObject({ url: ha.url.replace('127.0.0.1', 'localhost'), instance: ha.studio.instance!.id });
    expect((await status()).movedFrom).toBeUndefined();
  });
  test('a .local name that is gone and the IP address from HA_URL: known by the id; with an older integration asked, not called another (#817)', async () => {
    await send();
    const was = sync(), at = (v: object) => writeFileSync(syncFile(), JSON.stringify({ ...v, url: 'http://example-home.local:8123' }));
    rmSync(join(config, 'ha.json'));
    process.env.HA_URL = ha.url; process.env.HA_TOKEN = FAKE_TOKEN;
    try {
      at(was);
      const s = await status();
      expect([s.state, s.movedFrom, s.other]).toEqual(['draft-newer', 'example-home.local:8123', undefined]);
      for (const what of ['send', 'publish']) expect((await preview(what)).other).toBeUndefined();
      ha.studio.older = true;
      at(was);
      expect(await status()).toMatchObject({ state: 'other-instance', other: { match: 'unknown', was: { host: 'example-home.local:8123' }, now: { host: new URL(ha.url).host } } });
      for (const what of ['send', 'fetch', 'publish']) {
        const p = await preview(what);
        expect(p.other.match).toBe('unknown');
        await refused(() => act(what, p.shown, p.plan ? { plan: p.plan.hash } : {}), 409, 'instance');
      }
      await ok(act('send', (await preview('send')).shown, { thisOne: true }));
      expect((await status()).state).toBe('draft-newer');
    } finally { delete process.env.HA_URL; delete process.env.HA_TOKEN; }
  });
  test('another one: send, fetch and publish wait for a yes of their own, also when it holds the same house (#817)', async () => {
    await send();
    const other = startFakeHa(FAKE_TOKEN, { studio: true });
    other.studio.instance!.name = 'Cabin';
    connect(other.url);
    const which = { match: 'other', was: { host: new URL(ha.url).host, name: 'Example home' }, now: { host: new URL(other.url).host, name: 'Cabin' } };
    expect((await status()).other).toEqual(which);
    other.studio.draft = { text: HOUSE, revision: 4 };            // the very same house there
    expect(await status()).toMatchObject({ state: 'other-instance', draft: { sameAsComputer: true } });
    for (const what of ['send', 'fetch', 'publish'] as const) {
      const p = await preview(what), more = what === 'publish' ? { plan: p.plan.hash } : {};
      expect(p.other).toEqual(which);
      expect(JSON.stringify(p)).not.toContain(other.studio.instance!.id);
      await refused(() => act(what, p.shown, more), 409, 'instance');
      await refused(() => act(what, p.shown, { ...more, replace: what === 'publish' ? undefined : true }), 409, 'instance');
      await refused(() => act(what, p.shown, { ...more, thisOne: 'yes' }), 400, 'bad');
    }
    expect([other.studio.draft.revision, other.studio.posts.length]).toEqual([4, 0]);
    other.studio.draft = { text: HOUSE.replace('Table', 'Desk'), revision: 5 };
    const p = await preview('send');
    await refused(() => act('send', p.shown, { thisOne: true }), 409, 'replace');       // its draft is still guarded
    await ok(act('send', p.shown, { thisOne: true, replace: true }));
    expect(sync().instance).toBe(other.studio.instance!.id);
    expect((await status()).state).toBe('draft-newer');
    other.stop();
  });
  test('another one at the same address between the list and the yes: refused (#817)', async () => {
    const p = await preview('send');
    ha.studio.instance = { id: 'b'.repeat(32), name: 'Example home' };
    await refused(() => act('send', p.shown), 409, 'changed');
  });
  test('a last sync without an id gets it from a look, but not through a link; an older integration is told by its address (#817)', async () => {
    await send();
    forget();
    connect(ha.url.replace('127.0.0.1', 'localhost'));
    expect((await status()).other).toMatchObject({ match: 'unknown' });
    expect(sync().instance).toBeUndefined();
    connect();
    ha.studio.older = true;
    expect((await status()).state).toBe('draft-newer');
    expect(sync().instance).toBeUndefined();
    ha.studio.older = false;
    const real = join(root, 'elsewhere.json');
    renameSync(syncFile(), real); symlinkSync(real, syncFile());
    await status();
    expect(sync().instance).toBeUndefined();
    rmSync(syncFile()); renameSync(real, syncFile());
    const before = sync();
    await status();
    expect(sync()).toEqual({ ...before, instance: ha.studio.instance!.id, name: 'Example home' });
  });
});

describe('send', () => {
  test('shows first, changes the draft only, and says what goes along and what stays', async () => {
    mkdirSync(join(dir, 'house.alts')); writeFileSync(join(dir, 'house.alts/one.yaml'), HOUSE);
    writeFileSync(join(dir, 'context.geojson'), '{"type":"FeatureCollection","features":[]}');
    edit('site: {ground: false}', 'site: {ground: false, context: context.geojson}\nunderlays: [{image: references/plan.png}]');
    const p = await preview('send');
    expect(p).toMatchObject({ what: 'send', draft: null, here: local(), along: { name: 'context.geojson', how: 'sent' }, stays: { designs: 1, history: false, records: false }, files: { supported: true, list: [{ path: 'references/plan.png', state: 'missing' }] } });
    expect([ha.studio.draft.text, ha.studio.context]).toEqual([null, null]);
    await ok(act('send', p.shown));
    expect([ha.studio.draft.text, ha.studio.active, ha.studio.posts.length]).toEqual([local(), null, 0]);
    expect(ha.studio.context).toContain('FeatureCollection');
    expect((await preview('send')).nothing).toBe(true);
  });
  test('the draft changed there between the list and the yes: refused', async () => {
    await send();
    edit('name: Sofa', 'name: Red sofa');
    const p = await preview('send');
    haEdit('name: Table', 'name: Desk');
    await refused(() => act('send', p.shown), 409, 'changed');
  });
  test('the house here changed between the list and the yes: refused, also when the page has the new text', async () => {
    const p = await preview('send'), old = base();
    edit('name: Sofa', 'name: Red sofa');
    await refused(() => post('/send', { ...old, shown: p.shown }), 409, 'file');
    await refused(() => act('send', p.shown), 409, 'changed');
  });
  test('another Home Assistant saved in the settings between the list and the yes: refused', async () => {
    const p = await preview('send'), other = startFakeHa(FAKE_TOKEN, { studio: true });
    connect(other.url);
    await refused(() => act('send', p.shown), 409, 'changed');
    expect(other.studio.draft.text).toBeNull();
    other.stop();
  });
  test('over changes made there only when that is said', async () => {
    await send();
    edit('name: Sofa', 'name: Red sofa');
    haEdit('name: Table', 'name: Desk');
    const p = await preview('send');
    expect(p.replaces).toBe(true);
    await refused(() => act('send', p.shown), 409, 'replace');
    const theirs = ha.studio.draft.text!;
    await ok(act('send', p.shown, { replace: true }));
    expect(ha.studio.draft.text).toBe(local());
    expect(versions()).toEqual([['replaced-ha-draft', theirs]]);          // what was replaced is kept here
  });
});

describe('fetch', () => {
  test('a version first, then the draft byte for byte', async () => {
    await send();
    haEdit('name: Living room', 'name: Lounge');
    const p = await preview('fetch');
    expect([p.here, p.draft, p.locked]).toEqual([HOUSE, ha.studio.draft.text, []]);
    expect(local()).toBe(HOUSE);
    const r = await ok(act('fetch', p.shown));
    expect(local()).toBe(ha.studio.draft.text!);
    expect(r.base).toBe(fingerprint(local()));
    expect(versions()).toEqual([['before-ha-pull', HOUSE]]);
    expect(await status()).toMatchObject({ state: 'draft-newer' });
  });
  test('without a version nothing is written', async () => {
    await send();
    haEdit('name: Living room', 'name: Lounge');
    const p = await preview('fetch');
    mkdirSync(join(dir, 'house.history')); writeFileSync(join(dir, 'house.history/index.json'), 'broken');
    await refused(() => act('fetch', p.shown), 500, 'history');
  });
  test('confirmed measurements are changed only when each is named', async () => {
    await send();
    haEdit('to: [8, 0], outer: true, confirmed', 'to: [7.5, 0], outer: true, confirmed');
    const p = await preview('fetch');
    expect(p.locked).toEqual(['w1:length']);
    expect((await refused(() => act('fetch', p.shown), 409, 'locked')).locked).toEqual(['w1:length']);
    await refused(() => act('fetch', p.shown, { unlock: ['w2:length'] }), 409, 'locked');
    await ok(act('fetch', p.shown, { unlock: p.locked }));
    expect(local()).toContain('to: [7.5, 0]');
  });
  test('over changes made here only when that is said; the draft changed there meanwhile: refused', async () => {
    await send();
    edit('name: Sofa', 'name: Red sofa');
    haEdit('name: Table', 'name: Desk');
    const p = await preview('fetch');
    await refused(() => act('fetch', p.shown), 409, 'replace');
    haEdit('name: Desk', 'name: Bench');
    await refused(() => act('fetch', p.shown, { replace: true }), 409, 'changed');
    await ok(act('fetch', (await preview('fetch')).shown, { replace: true }));
    expect(local()).toBe(ha.studio.draft.text!);
  });
  test('nothing there, no house there, or a house that names one of this house’s other files: refused', async () => {
    await refused(() => post('/preview', { ...base(), what: 'fetch' }), 409, 'empty');
    ha.studio.draft = { text: 'just: words\n', revision: 1 };
    await refused(() => post('/preview', { ...base(), what: 'fetch' }), 422, 'unread');
    ha.studio.context = '{"type":"FeatureCollection","features":[]}';
    for (const path of ['house.yaml', 'house.records.yaml', 'house.ha-draft.json', 'mine.json']) {
      if (path === 'mine.json') writeFileSync(join(dir, path), '{"mine": 1}');
      ha.studio.draft = { text: HOUSE.replace('ground: false', `ground: false, context: ${path}`), revision: 2 };
      await refused(() => post('/preview', { ...base(), what: 'fetch' }), 422, 'context');
    }
  });
});

describe('combine', () => {
  const both = async () => {
    await send();
    edit('name: Table, at: [6, 2]', 'name: Table, at: [6.5, 2]');
    haEdit('name: Living room', 'name: Lounge');
  };
  test('different things: the result is shown, then written with a version first; the draft is left to a send', async () => {
    await both();
    const mine = local(), theirs = ha.studio.draft.text, p = await preview('combine');
    for (const w of ['# made up', '# oak', 'name: Lounge', 'at: [6.5, 2]']) expect(p.result).toContain(w);
    expect(local()).toBe(mine);
    await ok(act('combine', p.shown));
    expect(local()).toBe(p.result);
    expect(versions()).toEqual([['before-ha-pull', mine]]);
    expect(ha.studio.draft.text).toBe(theirs);
    expect(await status()).toMatchObject({ state: 'computer-newer', next: 'push' });
  });
  test('the same thing: asked, never guessed; the choice is part of what was shown', async () => {
    await both();
    edit('name: Sofa', 'name: Red sofa');
    haEdit('name: Sofa', 'name: Blue sofa');
    const asked = await preview('combine'), key = 'ground/furniture/sofa';
    expect([asked.questions, asked.result]).toEqual([[key], undefined]);
    await refused(() => act('combine', asked.shown), 409, 'changed');
    const mine = await preview('combine', { mine: [key] });
    expect(mine.result).toContain('Red sofa');
    await refused(() => act('combine', mine.shown, { theirs: [key] }), 409, 'changed');
    await ok(act('combine', mine.shown, { mine: [key] }));
    expect(local()).toBe(mine.result);
  });
  test('a confirmed measurement stays and the rest is combined, unless it is unlocked', async () => {
    await both();
    haEdit('to: [8, 0], outer: true, confirmed', 'to: [7.5, 0], outer: true, confirmed');
    const kept = await preview('combine');
    expect(kept.kept).toEqual(['w1:length']);
    expect(kept.result).toContain('{id: w1, from: [0, 0], to: [8, 0]');
    expect(kept.result).toContain('name: Lounge');
    const taken = await preview('combine', { unlock: ['w1:length'] });
    expect([taken.kept, taken.result.includes('to: [7.5, 0]')]).toEqual([[], true]);
    await refused(() => act('combine', kept.shown, { unlock: ['w1:length'] }), 409, 'changed');
    await ok(act('combine', kept.shown));
    expect(local()).toBe(kept.result);
  });
  test('a confirmed thing that was taken away there stays too', async () => {
    await both();
    haEdit('      - {id: w1, from: [0, 0], to: [8, 0], outer: true, confirmed: [length]}\n', '');
    const p = await preview('combine');
    expect(p.kept).toEqual(['w1:length']);
    expect(p.result).toContain('id: w1');
    expect((await preview('combine', { unlock: ['w1:length'] })).result).not.toContain('id: w1');
  });
  test('without the text of the last sync nothing is guessed; the draft changed meanwhile: refused', async () => {
    await both();
    const p = await preview('combine');
    haEdit('name: Lounge', 'name: Parlour');
    await refused(() => act('combine', p.shown), 409, 'changed');
    rmSync(join(dir, 'house.ha-draft.base.txt'));
    rmSync(join(dir, 'house.history'), { recursive: true, force: true });
    await refused(() => post('/preview', { ...base(), what: 'combine' }), 409, 'no-base');
  });
});

describe('publish', () => {
  test('its plan in full first: what the household sees, what Home Assistant lacks, which version goes; then only with its hash', async () => {
    await send();
    const first = await preview('publish');
    expect(first.plan).toMatchObject({ first: true, blocked: false, nothing: false, missing: ['light.not_there'], removes: [] });
    expect(ha.studio.posts).toHaveLength(0);
    await refused(() => act('publish', first.shown), 400, 'plan');
    await refused(() => act('publish', first.shown, { plan: 'all' }), 400, 'plan');
    await refused(() => act('publish', first.shown, { plan: '0123456789abcdef' }), 409, 'changed');
    await ok(act('publish', first.shown, { plan: first.plan.hash }));
    expect(ha.studio.active).not.toBeNull();
    const oldest = ha.studio.active!.version;
    for (const at of ['[6.1, 2]', '[6.2, 2]']) { edit(/Table, at: (\[[^\]]+\])/.exec(local())![1]!, at); await send(); await publish(); }
    edit('at: [6.2, 2]', 'at: [6.3, 2]');
    await send();
    const p = await preview('publish');
    expect(p.published).toContain('at: [6.2, 2]');            // the published house, from a version kept here
    expect(p.plan.removes.map((r: any) => r.version)).toEqual([oldest]);
    await ok(act('publish', p.shown, { plan: p.plan.hash }));
    expect(ha.studio.versions.has(oldest)).toBe(false);
    expect((await preview('publish')).plan.nothing).toBe(true);
  }, 60000);
  test('a draft that is not this house is sent or combined first', async () => {
    await refused(() => post('/preview', { ...base(), what: 'publish' }), 409, 'draft-differs');
    await send();
    edit('name: Sofa', 'name: Red sofa');
    await refused(() => post('/preview', { ...base(), what: 'publish' }), 409, 'draft-differs');
    await refused(() => act('publish', 'a'.repeat(64), { plan: '0123456789abcdef' }), 409, 'draft-differs');
  });
  test('the draft, or what Home Assistant has, changed between the plan and the yes: refused', async () => {
    await send();
    const p = await preview('publish');
    ha.remove('light.living_room_ceiling');
    await refused(() => act('publish', p.shown, { plan: p.plan.hash }), 409, 'changed');
    const q = await preview('publish');
    haEdit('name: Sofa', 'name: Blue sofa');
    await refused(() => act('publish', q.shown, { plan: q.plan.hash }), 409, 'draft-differs');
  });
  test('Home Assistant refuses, or its viewer is too old: said by a code, and what was published stays', async () => {
    await send();
    ha.studio.refuse = `very different /config/home_studio ${FAKE_TOKEN}`;
    const p = await preview('publish'), r = await got(act('publish', p.shown, { plan: p.plan.hash }));
    expect([r.status, r.v.code, ha.studio.active]).toEqual([409, 'different', null]);
    ha.studio.refuse = null;
    ha.studio.viewer = '0.0.1';
    const old = await preview('publish');
    expect(old.plan.blocked).toBe(true);
    await refused(() => act('publish', old.shown, { plan: old.plan.hash }), 409, 'blocked');
  });
});

describe('sent after each Save, with nobody asked (#816)', () => {
  const after = (o: object = {}) => ok(post('/after-save', { ...base(), ...o })), waits = async () => (await ok(post('/status', { auto: true }))).waits;
  const syncFile = () => join(dir, 'house.ha-draft.json'), sync = () => JSON.parse(readFileSync(syncFile(), 'utf8'));
  /** Nothing went there, and nothing here was written. */
  const stops = async (why: string) => {
    const now = () => [local(), ha.studio.draft.text, ha.studio.draft.revision, ha.studio.context, ha.studio.posts.length, ha.studio.fileCalls.length, existsSync(syncFile()) ? readFileSync(syncFile(), 'utf8') : ''], before = now();
    expect(await after()).toEqual({ done: 'waits', why });
    expect(now()).toEqual(before);
  };
  const move = () => edit('name: Table, at: [6, 2]', 'name: Table, at: [6.5, 2]');

  test('the draft and never what is published; the same house again sends nothing', async () => {
    await send(); await publish();
    const posts = ha.studio.posts.length, active = ha.studio.active!.version;
    move();
    expect(await waits()).toBeUndefined();
    expect(await after()).toEqual({ done: 'sent' });
    expect([ha.studio.draft.text, ha.studio.draft.revision, sync().revision]).toEqual([local(), 2, 2]);
    expect([ha.studio.posts.length, ha.studio.active!.version]).toEqual([posts, active]);
    expect(await after()).toEqual({ done: 'nothing' });
    expect([ha.studio.draft.revision, (await status()).state]).toEqual([2, 'draft-newer']);
  });
  test('two tabs at once send once, and one with an older text sends nothing', async () => {
    await send();
    const old = base();
    move();
    expect((await Promise.all([after(), after()])).map((x) => x.done)).toEqual(['sent', 'nothing']);
    expect(ha.studio.draft.revision).toBe(2);
    await refused(() => post('/after-save', old), 409, 'file');
  });
  test('the first send is by hand, also for a house that was only fetched', async () => {
    await stops('first');
    ha.studio.draft = { text: HOUSE, revision: 4 };
    await ok(act('fetch', (await preview('fetch')).shown));
    expect(await waits()).toBe('first');                      // said while they are still in step
    move();
    await stops('first');
    expect(await waits()).toBe('first');
    await send();
    edit('name: Sofa', 'name: Red sofa');
    expect(await after()).toEqual({ done: 'sent' });
    haEdit('name: Table', 'name: Desk');                      // a fetch between does not make it the first time again
    await ok(act('fetch', (await preview('fetch')).shown));
    edit('name: Red sofa', 'name: Sofa');
    expect(await after()).toEqual({ done: 'sent' });
  });
  test('a draft changed there, or gone, stops it; settled by hand it goes on', async () => {
    await send();
    haEdit('name: Living room', 'name: Lounge');
    move();
    await stops('there');
    await ok(act('combine', (await preview('combine')).shown));
    expect(await waits()).toBeUndefined();
    expect(await after()).toEqual({ done: 'sent' });
    expect(ha.studio.draft.text).toContain('name: Lounge');
    ha.studio.draft = { text: null, revision: 9 };
    edit('name: Lounge', 'name: Hall');
    await stops('there');
    expect(await waits()).toBe('there');
  });
  test('saved there in the very moment of sending: Home Assistant refuses, and nothing of it is lost', async () => {
    await send();
    edit('site: {ground: false}', 'site: {ground: false}\nunderlays: [{image: references/plan.png}]');
    mkdirSync(join(dir, 'references'));
    writeFileSync(join(dir, 'references/plan.png'), 'one');
    ha.studio.onFile = () => { haEdit('name: Living room', 'name: Lounge'); return null; };
    expect(await after()).toEqual({ done: 'waits', why: 'there' });
    expect(ha.studio.draft.text).toContain('name: Lounge');
  });
  test('another Home Assistant, or one that cannot be told: stops', async () => {
    await send();
    move();
    const was = ha.studio.instance;
    ha.studio.instance = { id: 'c'.repeat(32), name: 'Cabin' };
    await stops('instance');
    ha.studio.instance = null;
    connect(ha.url.replace('127.0.0.1', 'localhost'));
    await stops('instance');
    ha.studio.instance = was;
    expect(await after()).toEqual({ done: 'sent' });
  });
  test('a confirmed measurement that would change waits for a send by hand', async () => {
    await send();
    edit('to: [8, 0], outer: true, confirmed', 'to: [7.5, 0], outer: true, confirmed');
    await stops('confirmed');
    expect(await waits()).toBe('confirmed');
    await send();
    move();
    expect(await after()).toEqual({ done: 'sent' });
  });
  test('files go along without holding up a Save or a look; one that was changed there stops it', async () => {
    const PLAN = 'references/plan.png', hash = (s: string) => new Bun.CryptoHasher('sha256').update(s).digest('hex');
    edit('site: {ground: false}', 'site: {ground: false}\nunderlays: [{image: references/plan.png}]');
    mkdirSync(join(dir, 'references'));
    writeFileSync(join(dir, PLAN), 'one');
    await send();
    writeFileSync(join(dir, PLAN), 'two');
    let go = () => {}, began = () => {};
    const gate = new Promise<void>((r) => { go = r; }), sending = new Promise<void>((r) => { began = r; });
    ha.studio.onFile = async () => { began(); await gate; return null; };
    const first = got(post('/after-save', base()));
    await sending;
    const text = swap(local(), 'name: Sofa', 'name: Red sofa');
    const saved = await fetch(`${url}/api/house-save`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json', 'x-home-studio-token': token }, body: JSON.stringify({ house: 'cottage', place, ...base(), text }) });
    expect([saved.status, local()]).toEqual([200, text]);
    expect((await status()).state).toBe('computer-newer');
    go();
    expect((await first).v.code).toBe('file');                // a newer text was saved meanwhile: only that one is sent
    ha.studio.onFile = undefined;
    expect(await after()).toEqual({ done: 'sent' });
    expect([ha.studio.draft.text, ha.studio.draftFiles![PLAN]!.sha256]).toEqual([text, hash('two')]);
    ha.studio.files.set(hash('theirs'), Buffer.from('theirs'));
    ha.studio.draftFiles = { [PLAN]: { sha256: hash('theirs'), size: 6 } };
    move();
    await stops('files');
  });
  test('the neighbours’ file goes when it is missing there; another one there is never replaced', async () => {
    const geo = (n: number) => JSON.stringify({ type: 'FeatureCollection', features: [], n });
    await send();
    edit('site: {ground: false}', 'site: {ground: false, context: context.geojson}');
    writeFileSync(join(dir, 'context.geojson'), geo(1));
    expect(await after()).toEqual({ done: 'sent' });
    expect(ha.studio.context).toBe(geo(1));
    ha.studio.context = geo(2);
    move();
    await stops('files');
    expect(await waits()).toBe('files');
  });
  test('unreachable or without a connection: said by a code, and the next one sends', async () => {
    await send();
    move();
    connect('http://127.0.0.1:9');
    expect((await refused(() => post('/after-save', base()), 502, 'ha')).why).toBe('connect');
    rmSync(join(config, 'ha.json'));
    expect((await refused(() => post('/after-save', base()), 409, 'ha')).why).toBe('not-set-up');
    connect();
    expect(await after()).toEqual({ done: 'sent' });
  });
  test('it cannot be told to go on anyway', async () => {
    await send();
    for (const k of ['replace', 'thisOne', 'unlock', 'force']) await refused(() => post('/after-save', { ...base(), [k]: true }), 400, 'bad');
    await refused(() => post('/after-save', {}), 400, 'bad');
    await refused(() => post('/after-save', base(), { 'x-home-studio-token': 'no' }), 403, 'token');
  });
});

describe('the files of the house (#813)', () => {
  const PLAN = 'references/plan.png', hash = (s: string) => new Bun.CryptoHasher('sha256').update(s).digest('hex'), get = () => readFileSync(join(dir, PLAN), 'utf8');
  const put = (s: string, p = PLAN) => { mkdirSync(join(dir, 'references'), { recursive: true }); writeFileSync(join(dir, p), s); };
  const there = (s: string) => { ha.studio.files.set(hash(s), Buffer.from(s)); ha.studio.draftFiles = { ...ha.studio.draftFiles, [PLAN]: { sha256: hash(s), size: s.length } }; ha.studio.draft.revision++; };
  beforeEach(() => { edit('site: {ground: false}', 'site: {ground: false}\nunderlays: [{image: references/plan.png}]'); put('one'); });
  const sent = async () => { await send(); expect(ha.studio.draftFiles![PLAN]!.sha256).toBe(hash('one')); };

  test('the list names each with its size; the same house with another picture is not in step', async () => {
    const p = await preview('send');
    expect(p.files.list).toEqual([{ path: PLAN, state: 'not-there', here: 3, there: null }]);
    expect(ha.studio.fileCalls).toEqual([]);
    await sent();
    expect(await status(true)).toMatchObject({ state: 'draft-newer', files: { counts: { same: 1 } } });
    put('two!');
    expect(await status(true)).toMatchObject({ state: 'computer-newer', next: 'push', draft: { sameAsComputer: false }, files: { counts: { changedHere: 1 } } });
    await refused(() => post('/preview', { ...base(), what: 'publish' }), 409, 'draft-differs');
    expect((await preview('send')).nothing).toBe(false);
  });
  test('a file changed between the list and the yes, here or there: refused', async () => {
    const p = await preview('send');
    put('two');
    await refused(() => act('send', p.shown), 409, 'changed');
    await send();
    there('theirs');
    const q = await preview('fetch');
    put('mine');
    await refused(() => act('fetch', q.shown, { files: [PLAN] }), 409, 'changed');
    const r = await preview('fetch');
    ha.studio.draftFiles![PLAN]!.sha256 = hash('one');
    await refused(() => act('fetch', r.shown, { files: [PLAN] }), 409, 'changed');
    expect(get()).toBe('mine');
  });
  test('a different file is replaced only when it is ticked, and only one that was listed; the old one is in History', async () => {
    await sent();
    there('theirs');
    const p = await preview('fetch');
    expect([p.nothing, p.files.list[0]]).toEqual([false, { path: PLAN, state: 'differs', here: 3, there: 6, side: 'there' }]);
    for (const files of [['../x.png'], ['house.yaml'], [PLAN, 'references/other.png']]) await refused(() => act('fetch', p.shown, { files }), 409, 'changed');
    await refused(() => act('fetch', p.shown, { files: PLAN }), 400, 'bad');
    await ok(act('fetch', p.shown));
    expect(get()).toBe('one');
    await ok(act('fetch', (await preview('fetch')).shown, { files: [PLAN] }));
    expect(get()).toBe('theirs');
    expect(readObject(file, loadManifest(file, listSnapshots(file)[0]!.id).assets[PLAN]!).toString()).toBe('one');
  });
  test('sending over another file there keeps that file in History here first', async () => {
    await sent();
    there('theirs');
    const p = await preview('send');
    expect(p.replaces).toBe(true);
    await refused(() => act('send', p.shown), 409, 'replace');
    await ok(act('send', p.shown, { replace: true }));
    expect(ha.studio.draftFiles![PLAN]!.sha256).toBe(hash('one'));
    expect(readObject(file, loadManifest(file, listSnapshots(file)[0]!.id).assets[PLAN]!).toString()).toBe('theirs');
    expect(get()).toBe('one');
  });
  test('both changed one: asked by its path; the choice is what is done', async () => {
    await sent();
    put('mine'); there('theirs');
    expect(await status()).toMatchObject({ state: 'both-changed', canCombine: true });
    const q = await preview('combine');
    expect([q.questions, q.files.list[0].side]).toEqual([[`file:${PLAN}`], 'both']);
    await ok(act('combine', (await preview('combine', { theirs: [`file:${PLAN}`] })).shown, { theirs: [`file:${PLAN}`] }));
    expect([get(), (await status()).state]).toEqual(['theirs', 'draft-newer']);
  });
  test('other bytes, no room and no administrator are each said by a code, with nothing done', async () => {
    const p = await preview('send');
    for (const [s, why] of [[507, 'no-room'], [403, 'not-admin'], [500, 'error']] as const) { ha.studio.onFile = () => new Response('/config/secret', { status: s }); expect((await refused(() => act('send', p.shown), 502, 'ha')).why).toBe(why); }
    ha.studio.onFile = undefined;
    await sent();
    rmSync(join(dir, PLAN));
    ha.studio.onFile = () => new Response('two');
    const q = await preview('fetch');
    await refused(() => act('fetch', q.shown), 502, 'bytes');
    expect(existsSync(join(dir, PLAN))).toBe(false);
  });
  test('an older integration: said in every list, and the house goes without them', async () => {
    ha.studio.older = true;
    const p = await preview('send');
    expect(p.files.supported).toBe(false);
    await ok(act('send', p.shown));
    expect(await status(true)).toMatchObject({ state: 'draft-newer', files: { counts: { supported: false, total: 1 } } });
    expect(ha.studio.fileCalls).toEqual([]);
  });
  test('who built what is published, and which Home Studio runs there', async () => {
    writeFileSync(file, HOUSE);
    await send(); await publish();
    ha.studio.editor = { version: '0.9.0', commit: 'a1b2c3d4'.repeat(5), at: '2026-12-01T00:00:00Z' };
    expect(await status(true)).toMatchObject({ published: { builtBy: { app: 'home-studio', where: 'desktop' } }, editor: { version: '0.9.0' } });
  });
});

describe('who may ask, and for what', () => {
  test('only a house of this server that it writes, by name, opened by this page', async () => {
    await refused(() => post('/status', { house: 'listed' }), 404, 'readonly');
    await refused(() => post('/status', { house: '../cottage' }), 404, 'readonly');
    await refused(() => post('/status', { place: 'f'.repeat(32) }), 409, 'moved');
  });
  test('only this server’s page on this computer, JSON, POST, and with the token of this start', async () => {
    for (const path of ['/status', '/preview', '/send', '/fetch', '/combine', '/publish']) {
      await refused(() => post(path, {}, { 'x-home-studio-token': 'x' }), 403, 'token');
      await refused(() => post(path, {}, { origin: 'http://evil.example' }), 403, 'refused');
      await refused(() => post(path, {}, { 'sec-fetch-site': 'cross-site' }), 403, 'refused');
      await refused(() => post(path, {}, { 'content-type': 'text/plain' }), 415, 'bad');
      await refused(() => fetch(`${url}/api/house-ha${path}`, { headers: { 'x-home-studio-token': token } }), 405, 'bad');
    }
    expect((await post('/status', {}, { host: 'evil.example' })).status).toBe(403);
    await refused(() => post('/activate', {}), 404, 'bad');
    await refused(() => post('/status', { more: 'x'.repeat(300 * 1024) }), 413, 'large');
  });
  test('no request names a Home Assistant, a token or a file, and none is taken in passing', async () => {
    const other = startFakeHa(FAKE_TOKEN, { studio: true }), p = await preview('send');
    for (const more of [{ url: other.url }, { target: `ha:${other.url}` }, { token: 'x' }, { path: file }, { force: true }, { dryRun: false }]) {
      await refused(() => post('/status', more), 400, 'bad');
      await refused(() => post('/preview', { ...base(), what: 'send', ...more }), 400, 'bad');
      await refused(() => act('send', p.shown, more), 400, 'bad');
    }
    expect(other.received).toHaveLength(0);
    other.stop();
  });
  test('a write says what was shown; a preview of one thing is no yes to another', async () => {
    await send();
    haEdit('name: Living room', 'name: Lounge');
    for (const what of ['send', 'fetch', 'combine', 'publish']) await refused(() => post(`/${what}`, { ...base(), plan: '0123456789abcdef' }), 400, 'bad');
    const p = await preview('fetch');
    await refused(() => act('send', p.shown, { replace: true }), 409, 'changed');
    await refused(() => post('/fetch', { shown: p.shown }), 400, 'bad');
    await refused(() => post('/preview', { ...base(), what: 'activate' }), 400, 'bad');
    await refused(() => act('fetch', p.shown, { replace: 'yes' }), 400, 'bad');
    await refused(() => act('fetch', p.shown, { unlock: 'w1:length' }), 400, 'bad');
  });
  test('looking writes nothing, here or there', async () => {
    await send();
    edit('name: Sofa', 'name: Red sofa'); haEdit('name: Table', 'name: Desk');
    const now = () => [local(), ha.studio.draft.revision, readFileSync(join(dir, 'house.ha-draft.json'), 'utf8'), listSnapshots(file).length];
    const before = now();
    await status(true);
    for (const what of ['differs', 'send', 'fetch', 'combine']) await preview(what);
    expect(now()).toEqual(before);
    expect(ha.received.some((m) => /save|activate/.test(m.type) && m.revision !== 0)).toBe(false);
  });
  test('a history folder or sync file that is a link is not written through', async () => {
    await send();
    haEdit('name: Living room', 'name: Lounge');
    const p = await preview('fetch'), away = join(root, 'away');
    mkdirSync(away, { recursive: true });
    symlinkSync(away, join(dir, 'house.history'));
    await refused(() => act('fetch', p.shown), 403, 'link');
  });
  test('what the terminal is told never holds the token', async () => {
    connect('http://127.0.0.1:9');
    await got(post('/preview', { ...base(), what: 'send' }));
    connect(ha.url, 'another-token-0000000000');
    const r = await got(post('/preview', { ...base(), what: 'send' }));
    expect([r.status, r.v.why]).toEqual([502, 'token-refused']);
    expect(said.join('\n')).not.toMatch(/another-token|fake-token/);
  });
  test('an error nobody foresaw is said without its words', async () => {
    rmSync(file); mkdirSync(file);
    const r = await got(post('/status', {}));
    expect([r.status, r.v.code]).toEqual([403, 'link']);
    rmSync(file, { recursive: true });
  });
  test('without a folder to write there are no such routes', async () => {
    const plain = serveEditor(() => new Map([['cottage', dir]]), 0, true, undefined, false, {});
    const r = await fetch(`${plain.url.origin}/api/house-ha/status`, { method: 'POST', headers: { origin: plain.url.origin, 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(404);
    await plain.stop(true);
  });
});
