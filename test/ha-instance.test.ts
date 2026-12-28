// #817: a house remembers which Home Assistant it was last in step with. The same one under another address, another one, one
// that cannot be told, and integrations and sync files from before the id. The fake Home Assistant only, a temporary config.
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftPull, draftPush, draftStatus, noteInstance, readSync, runHaDraft } from '../src/cli/ha-draft.ts';
import { draftMerge } from '../src/cli/ha-merge.ts';
import { haStatus, haStatusText, runHaStatus } from '../src/cli/ha-status.ts';
import { runPublish } from '../src/cli/publish.ts';
import { cleanInstance, matchInstance, otherThan, otherWords } from '../src/core/ha-instance.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const [A, B] = ['a'.repeat(32), 'b'.repeat(32)], URL1 = 'http://192.0.2.1:8123', URL2 = 'http://ha.example:8123';

describe('which one it is', () => {
  test('by the ids when both have one, else by the address, which never says "another"', () => {
    const last = { url: URL1, instance: A };
    expect(matchInstance(last, { url: URL2, instance: A })).toBe('same');
    expect(matchInstance(last, { url: URL1, instance: B })).toBe('other');             // set up anew at the same address
    expect(matchInstance(last, { url: URL2, instance: B })).toBe('other');
    expect(matchInstance(last, { url: URL1 })).toBe('same');                            // an older integration again
    expect(matchInstance(last, { url: URL2 })).toBe('unknown');
    expect(matchInstance({ url: URL1 }, { url: URL1, instance: B })).toBe('same');
    expect(matchInstance({ url: URL1 }, { url: URL2, instance: B })).toBe('unknown');
    expect(otherThan(null, { url: URL1 })).toBeUndefined();
    expect(otherWords(otherThan({ url: URL1 }, { url: URL2 })!, { url: URL2 })).toMatch(/cannot be told/);
  });
  test('only a plain id is taken, and a name is one short line', () => {
    for (const bad of [null, 'x', {}, { id: 'A'.repeat(32) }, { id: A + '0' }, { id: 7 }]) expect(cleanInstance(bad)).toBeUndefined();
    expect(cleanInstance({ id: A, name: ' My\n\u001b[31m home ', more: 1 })).toEqual({ id: A, name: 'My [31m home' });
    expect(cleanInstance({ id: A, name: 'x'.repeat(500) })!.name).toHaveLength(60);
  });
});

describe('on the command line', () => {
  let ha: FakeHa, two: FakeHa, dir = '', house = '', file = '';
  const env: Record<string, string | undefined> = {}, root = mkdtempSync(join(tmpdir(), 'hs-ha-instance-'));
  const connect = (url: string) => writeFileSync(join(root, 'config', 'ha.json'), JSON.stringify({ url, token: FAKE_TOKEN }));
  const local = () => readFileSync(house, 'utf8'), edit = (a: string, b: string) => writeFileSync(house, local().replace(a, b));
  const sync = () => JSON.parse(readFileSync(file, 'utf8')), elsewhere = () => ha.url.replace('127.0.0.1', 'localhost');
  const forget = () => { const { instance, name, ...v } = sync(); writeFileSync(file, JSON.stringify(v)); };
  const run = async (f: (argv: string[], o: any) => Promise<number>, ...argv: string[]) => { const out: string[] = [], log = (s: string) => { out.push(s); }; return [await f(argv, { log, err: log }), out.join('\n')] as const; };
  beforeAll(() => {
    for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) { env[k] = process.env[k]; delete process.env[k]; }
    process.env.HOME_STUDIO_CONFIG = join(root, 'config');
    mkdirSync(join(root, 'config'));
  });
  let n = 0;
  beforeEach(async () => {
    ha?.stop(); two?.stop();
    ha = startFakeHa(FAKE_TOKEN, { studio: true }); two = startFakeHa(FAKE_TOKEN, { studio: true });
    two.studio.instance!.name = 'Cabin';
    dir = join(root, `h${n++}`); mkdirSync(dir);
    house = join(dir, 'house.yaml'); file = join(dir, 'house.ha-draft.json');
    writeFileSync(house, readFileSync('test/fixtures/ha/house.yaml'));
    connect(ha.url);
    await draftPush(house);
  });
  afterAll(() => { ha.stop(); two.stop(); rmSync(root, { recursive: true, force: true }); for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  test('the same one under another address: the last send counts, and the new address is kept', async () => {
    expect(sync()).toMatchObject({ url: ha.url, instance: ha.studio.instance!.id, name: 'Example home' });
    connect(elsewhere());
    expect((await draftStatus(house)).state).toBe('in-sync');
    edit('name: Kitchen', 'name: Cook room');
    const s = await haStatus(house);
    expect([s.state, s.next, s.canCombine, s.other]).toEqual(['computer-newer', 'push', true, undefined]);
    expect(haStatusText(s)).toContain(`the same Home Assistant, then at ${ha.url}`);
    expect((await draftPush(house)).done).toBe('saved');
    expect(sync().url).toBe(elsewhere());
    connect(ha.url);
    expect((await draftPush(house)).done).toBe('nothing');
    expect(sync().url).toBe(ha.url);
  });

  test('another one: nothing goes or comes, with --force too, until --this-instance; its draft is guarded as before', async () => {
    connect(two.url);
    const was = readFileSync(file, 'utf8'), mine = local();
    two.studio.draft = { text: mine, revision: 7 };                          // the same house there is not in step either
    expect(await haStatus(house)).toMatchObject({ state: 'other-instance', next: null, canCombine: false, other: { match: 'other', url: ha.url, name: 'Example home' } });
    expect(await draftStatus(house)).toMatchObject({ state: 'never-synced', otherInstance: ha.url });
    for (const cmd of [['push'], ['pull'], ['merge'], ['push', '--force'], ['pull', '--force'], ['merge', '--take', 'mine', '--write'], ['pull', '--dry-run']]) {
      const [code, out] = await run(runHaDraft, house, ...cmd);
      expect([cmd.join(' '), code]).toEqual([cmd.join(' '), 2]);
      for (const w of ['"Example home" at', ha.url, '"Cabin" at', two.url, 'Nothing was changed', '--this-instance']) expect(out).toContain(w);
    }
    two.studio.draft = { text: mine.replace('name: Kitchen', 'name: Galley'), revision: 8 };
    expect((await run(runHaDraft, house, 'push', '--this-instance'))[0]).toBe(2);        // a draft of its own there
    expect([local(), readFileSync(file, 'utf8'), two.studio.draft.revision]).toEqual([mine, was, 8]);
    expect((await run(runHaDraft, house, 'push', '--this-instance', '--force'))[0]).toBe(0);
    expect(two.studio.draft.text).toBe(mine);
    expect(sync()).toMatchObject({ url: two.url, instance: two.studio.instance!.id, name: 'Cabin' });
    connect(ha.url);                                                          // and back again asks too
    expect((await draftPull(house)).done).toBe('refused');
    expect((await draftPull(house, { thisInstance: true })).done).toBe('recorded');
  });

  test('another one at the same address is another one, and no id is taken over', async () => {
    ha.studio.instance = { id: B, name: 'Example home' };
    const r = await draftPush(house, { force: true });
    expect([r.done, r.other!.match]).toEqual(['refused', 'other']);
    expect(r.refused).toContain('set up anew');
    expect(sync().instance).not.toBe(B);
  });

  test('a sync from before the id gets it at the same address, by a look too, and nothing else of it changes; never by a dry run', async () => {
    for (const [how, does] of [['ha status', () => run(runHaStatus, house)], ['ha draft status', () => run(runHaDraft, house, 'status')], ['push', () => draftPush(house)], ['pull', () => draftPull(house)]] as const) {
      forget();
      const { ...before } = sync();
      await draftPush(house, { dryRun: true }); await draftMerge(house); await haStatus(house);
      expect(sync()).toEqual(before);
      await does();
      expect([how, sync()]).toEqual([how, { ...before, instance: ha.studio.instance!.id, name: 'Example home' }]);
    }
    // a sync written meanwhile is never put back to the one that was read
    forget();
    const old = (await readSync(file))!;
    writeFileSync(file, JSON.stringify({ ...old, revision: 99 }));
    await noteInstance(file, old, ha.url, { instance: ha.studio.instance! });
    expect(sync()).toEqual({ ...old, revision: 99 });
  });

  test('without an id on one side a new address is a question, not a claim', async () => {
    const both = async () => { const r = await draftPush(house, { force: true }); return [r.done, r.other?.match, /cannot be told/.test(r.refused ?? ''), /another Home Assistant/.test(r.refused ?? '')]; };
    connect(elsewhere());
    ha.studio.older = true;                                                   // the integration has none
    expect(await both()).toEqual(['refused', 'unknown', true, false]);
    ha.studio.older = false; forget();                                        // the sync has none
    expect(await both()).toEqual(['refused', 'unknown', true, false]);
    expect((await haStatus(house)).other!.match).toBe('unknown');
    expect((await draftPush(house, { thisInstance: true })).done).toBe('recorded');
    expect(sync()).toMatchObject({ url: elsewhere(), instance: ha.studio.instance!.id });
  });

  // the last sync went over a name that no longer resolves; Home Assistant is now reached by its IP address
  for (const how of ['the settings', 'HA_URL'] as const) test(`a .local name that is gone, and the IP address from ${how}: known by the id, and not judged without one`, async () => {
    const NAME = 'http://example-home.local:8123', keep = sync(), at = (more: object) => { const { instance, name, ...v } = keep; writeFileSync(file, JSON.stringify({ ...v, ...more, url: NAME })); };
    const claims = /another Home Assistant|never synced|never sent/i, said: string[] = [], spies = (['log', 'warn', 'error'] as const).map((k) => spyOn(console, k).mockImplementation((...a) => { said.push(a.join(' ')); }));
    const publish = async (...argv: string[]) => { said.length = 0; const code = await runPublish([house, ...argv, '--target', 'ha', '--no-snapshot']); return [code, said.join('\n')] as const; };
    if (how === 'HA_URL') { connect('http://192.0.2.9:8123'); process.env.HA_URL = ha.url; process.env.HA_TOKEN = FAKE_TOKEN; }      // the environment wins over what is saved
    try {
      // with the id: the same, in status, send and publish
      at({ instance: keep.instance, name: keep.name });
      const [ok, text] = await run(runHaStatus, house);
      expect([ok, claims.test(text), text.includes(`then at ${NAME}`)]).toEqual([0, false, true]);
      expect(await haStatus(house)).toMatchObject({ state: 'draft-newer', url: ha.url });
      expect((await run(runHaDraft, house, 'status'))[1]).toContain('in sync');
      const [planned, plan] = await publish('plan');
      expect([planned, plan.includes('--this-instance')]).toEqual([0, false]);
      expect((await publish('apply', '--approve', /plan hash: ([0-9a-f]{16})/.exec(plan)![1]!))[0]).toBe(0);
      edit('name: Kitchen', 'name: Cook room');
      expect((await run(runHaDraft, house, 'push'))[0]).toBe(0);
      expect(sync().url).toBe(ha.url);

      // without: it cannot be told, nothing goes, and nothing says that it is another one. Also when the sync has an id
      ha.studio.older = true;
      const posts = ha.studio.posts.length, mine = local();
      for (const more of [{}, { instance: keep.instance, name: keep.name }]) {
        at(more);
        const before = readFileSync(file, 'utf8');
        expect(await haStatus(house)).toMatchObject({ state: 'other-instance', other: { match: 'unknown', url: NAME } });
        const seen = [await run(runHaStatus, house), await run(runHaDraft, house, 'status'), await run(runHaDraft, house, 'push', '--force'), await run(runHaDraft, house, 'pull', '--force'),
          await run(runHaDraft, house, 'merge'), await publish('plan'), await publish('apply', '--approve', '0123456789abcdef'), await publish('rollback')];
        expect(seen.map(([code]) => code)).toEqual([0, 0, 2, 2, 2, 0, 3, 3]);
        for (const [, out] of seen) expect([/cannot be told/.test(out), claims.exec(out)?.[0]]).toEqual([true, undefined]);
        // said that it is this one: a draft that differs is guarded all the same, in words that claim nothing either
        const theirs = ha.studio.draft;
        ha.studio.draft = { text: theirs.text!.replace('name: Living room', 'name: Lounge'), revision: theirs.revision };
        for (const cmd of ['push', 'pull', 'merge']) { const [code, out] = await run(runHaDraft, house, cmd, '--this-instance'); expect([cmd, code, claims.exec(out)?.[0]]).toEqual([cmd, 2, undefined]); }
        ha.studio.draft = theirs;
        expect([readFileSync(file, 'utf8'), local(), ha.studio.posts.length]).toEqual([before, mine, posts]);
      }
      expect((await run(runHaDraft, house, 'push', '--this-instance'))[0]).toBe(0);       // once: then the address is known
      expect(sync().url).toBe(ha.url);
      expect((await draftStatus(house)).state).toBe('in-sync');
    } finally { delete process.env.HA_URL; delete process.env.HA_TOKEN; for (const s of spies) s.mockRestore(); }
  });

  test('an older integration works by its address, and does not make the id forgotten', async () => {
    ha.studio.older = true;
    edit('name: Kitchen', 'name: Cook room');
    expect((await draftPush(house)).done).toBe('saved');
    expect(sync().instance).toBe(ha.studio.instance!.id);
    forget();
    edit('name: Cook room', 'name: Kitchen');
    expect((await draftPush(house)).done).toBe('saved');
    expect(Object.keys(sync()).sort()).toEqual(['at', 'hash', 'revision', 'sent', 'url']);
  });

  test('publish: plan says it, apply and rollback stop before anything is sent', async () => {
    const said: string[] = [], spies = (['log', 'warn', 'error'] as const).map((k) => spyOn(console, k).mockImplementation((...a) => { said.push(a.join(' ')); }));
    const publish = async (...argv: string[]) => { said.length = 0; const code = await runPublish([house, ...argv, '--target', 'ha']); return [code, said.join('\n')] as const; };
    const hash = (s: string) => /plan hash: ([0-9a-f]{16})/.exec(s)![1]!;
    try {
      expect((await publish('plan'))[1]).not.toContain('--this-instance');
      connect(two.url);
      const [code, plan] = await publish('plan');
      expect([code, plan.includes('apply needs --this-instance')]).toEqual([0, true]);
      const [no, why] = await publish('apply', '--approve', hash(plan));
      expect([no, why.includes(ha.url), why.includes('Nothing was published'), two.studio.posts.length]).toEqual([3, true, true, 0]);
      expect(existsSync(join(dir, 'house.history'))).toBe(false);
      expect((await publish('apply', '--this-instance', '--approve', hash(plan)))[0]).toBe(0);
      expect(two.studio.active).not.toBeNull();
      const asked = two.received.filter((m) => m.type === 'home_studio/studio/activate').length;
      expect((await publish('rollback'))[0]).toBe(3);
      expect(two.received.filter((m) => m.type === 'home_studio/studio/activate')).toHaveLength(asked);
      expect(sync().url).toBe(ha.url);                                        // publishing is no sync of the draft
      rmSync(file);                                                           // never sent anywhere: nothing to compare with
      expect((await publish('plan'))[1]).not.toContain('--this-instance');
    } finally { for (const s of spies) s.mockRestore(); }
  });
});
