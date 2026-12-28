// ha status (#810): one answer for the house on this computer, the draft in Home Assistant and what is published. The rules
// on made-up facts, and the command against the fake Home Assistant only (a fake token, a temporary config folder).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftPull, draftPush, draftStatus } from '../src/cli/ha-draft.ts';
import { haStatus, haStatusText, runHaStatus } from '../src/cli/ha-status.ts';
import { HA_STATES, HA_STATE_WORDS, haStatusOf, type HaFacts } from '../src/core/ha-status.ts';
import { HaTarget } from '../src/io/publish-target.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const HA = 'http://ha.example:8123', T = (d: number) => `2026-12-${String(d).padStart(2, '0')}T10:00:00.000Z`;
const facts = (o: Partial<HaFacts> = {}): HaFacts => ({
  url: HA, computer: { hash: 'A', at: T(10) }, lastSync: { url: HA, revision: 3, hash: 'A', at: T(9) }, canCombine: true,
  draft: { hash: 'A', revision: 3, at: T(9), source: 'draft' }, active: { version: 'v1', at: T(9), revision: 3, hash: 'A' }, ...o,
});
const draft = (hash: string | null, revision: number, source: 'draft' | 'published' | 'none' = 'draft', at = T(12)) => ({ hash, revision, at, source });
const brief = (o: Partial<HaFacts> = {}) => { const s = haStatusOf(facts(o)); return [s.state, s.newest.join('+'), s.next, s.published.state]; };

describe('the rules', () => {
  test('each state, which is newest and what comes next', () => {
    expect(brief()).toEqual(['in-step', 'computer+draft+published', null, 'same']);
    expect(brief({ computer: { hash: 'B', at: T(1) } })).toEqual(['computer-newer', 'computer', 'push', 'same']);      // by text, not by time
    expect(brief({ draft: draft('B', 4) })).toEqual(['ha-newer', 'draft', 'pull', 'older']);
    expect(brief({ draft: draft('B', 4), computer: { hash: 'C', at: T(11) } })).toEqual(['both-changed', '', 'merge', 'older']);
    expect(brief({ draft: draft('B', 4), computer: { hash: 'C', at: T(11) }, canCombine: false })).toEqual(['both-changed', '', null, 'older']);
    expect(brief({ draft: draft('B', 4), computer: { hash: 'B', at: T(11) } })).toEqual(['draft-newer', 'computer+draft', 'publish', 'older']);   // both made the same change
    expect(brief({ active: null })).toEqual(['draft-newer', 'computer+draft', 'publish', 'none']);
    expect(brief({ active: undefined })).toEqual(['in-step', 'computer+draft', null, 'unknown']);
    expect(brief({ lastSync: null, draft: draft('B', 4) })).toEqual(['never-sent', '', null, 'older']);
    expect(brief({ lastSync: null, draft: draft('B', 0, 'published') })).toEqual(['never-sent', '', 'push', 'same']);
    expect(brief({ lastSync: null, draft: draft(null, 0, 'none'), active: null })).toEqual(['never-sent', 'computer', 'push', 'none']);
    expect(brief({ lastSync: { url: 'http://other.example', revision: 3, hash: 'A', at: T(9) } })).toEqual(['other-instance', '', null, 'same']);
    expect(brief({ unreachable: { why: 'connect', message: 'no' }, draft: undefined })).toEqual(['not-reachable', '', null, 'unknown']);
    expect(brief({ draft: draft(null, 0, 'none'), active: null })).toEqual(['computer-newer', 'computer', 'push', 'none']);   // it lost its draft
  });
  test('published against the draft: its text, then the draft revision it was built from, then the time', () => {
    const pub = (a: object) => brief({ active: { version: 'v', at: T(9), revision: null, hash: 'X', ...a }, draft: draft('A', 3) })[3];
    expect(pub({ hash: 'A', revision: 1 })).toBe('same');
    expect(pub({ revision: 2 })).toBe('older');
    expect(pub({ revision: 4 })).toBe('differs');
    expect(pub({ revision: 3, hash: null })).toBe('same');
    expect(pub({ at: T(11) })).toBe('older');                              // no revision: published before the draft was saved
    expect(pub({ at: T(13) })).toBe('differs');                           // published later, from something else
    expect(pub({ at: 'x', hash: null })).toBe('unknown');
    expect(brief({ active: { version: 'v', at: T(13), revision: null, hash: 'X' } })).toEqual(['published-differs', '', null, 'differs']);
  });
  test('published from this computer without sending the draft: both are named', () => {
    expect(brief({ computer: { hash: 'B', at: T(11) }, active: { version: 'v', at: T(13), revision: null, hash: 'B' } })).toEqual(['computer-newer', 'computer+published', 'push', 'differs']);
  });
  test('without an answer it still says whether this computer changed; every state has its words', () => {
    const s = haStatusOf(facts({ unreachable: { why: 'timeout', message: 'late' }, draft: undefined, computer: { hash: 'B', at: T(11) } }));
    expect(s).toMatchObject({ state: 'not-reachable', computer: { changed: true }, unreachable: { why: 'timeout' }, lastSync: { revision: 3 } });
    expect(Object.keys(HA_STATE_WORDS).sort()).toEqual([...HA_STATES].sort());
  });
});

describe('ha status against the fake Home Assistant', () => {
  let ha: FakeHa, dir: string, house: string;
  const env: Record<string, string | undefined> = {}, quiet = () => { const out: string[] = []; return { out, log: (s: string) => out.push(s), err: (s: string) => out.push(s) }; };
  const connect = (url: string, token = FAKE_TOKEN) => writeFileSync(join(process.env.HOME_STUDIO_CONFIG!, 'ha.json'), JSON.stringify({ url, token }));
  beforeAll(() => { for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) env[k] = process.env[k]; delete process.env.HA_URL; delete process.env.HA_TOKEN; });
  beforeEach(() => {
    ha?.stop();
    ha = startFakeHa(FAKE_TOKEN, { studio: true });
    dir = mkdtempSync(join(tmpdir(), 'hs-ha-status-'));
    house = join(dir, 'house.yaml');
    writeFileSync(house, readFileSync('test/fixtures/ha/house.yaml'));
    process.env.HOME_STUDIO_CONFIG = join(dir, 'config');
    mkdirSync(join(dir, 'config'));
    connect(ha.url);
  });
  afterAll(() => { ha.stop(); for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const local = () => readFileSync(house, 'utf8'), edit = (a: string, b: string) => writeFileSync(house, local().replace(a, b));
  const haEdit = (a: string, b: string) => { ha.studio.draft = { text: ha.studio.draft.text!.replace(a, b), revision: ha.studio.draft.revision + 1 }; };
  const publish = (version: string, text: string, revision: number | null, at: string) => {
    ha.studio.versions.set(version, { at, revision, files: new Map([['house.yaml', new TextEncoder().encode(text)]]) });
    ha.studio.active = { version, at };
  };

  test('never sent, sent, published, changed here, there and in both', async () => {
    expect(await haStatus(house)).toMatchObject({ state: 'never-sent', next: 'push', newest: ['computer'] });
    await draftPush(house);
    ha.studio.savedAt = '2026-12-26T09:10:00+01:00';
    expect(await haStatus(house)).toMatchObject({ state: 'draft-newer', next: 'publish', published: { state: 'none' }, draft: { at: '2026-12-26T09:10:00+01:00', revision: 1 } });
    publish('20261226T1000-aa', local(), 1, '2026-12-26T10:00:00+01:00');
    expect(await haStatus(house)).toMatchObject({ state: 'in-step', newest: ['computer', 'draft', 'published'], next: null });

    edit('name: Kitchen', 'name: Cook room');
    utimesSync(house, new Date('2026-12-27T13:32:00Z'), new Date('2026-12-27T13:32:00Z'));
    const s = await haStatus(house);
    expect(s).toMatchObject({ state: 'computer-newer', next: 'push', computer: { changed: true, at: '2026-12-27T13:32:00.000Z' }, published: { state: 'same', version: '20261226T1000-aa' } });
    const text = haStatusText(s);
    for (const w of ['This computer is newer.', 'this computer', 'changed since the last sync', 'version 20261226T1000-aa', 'push']) expect(text).toContain(w);

    haEdit('name: Living room', 'name: Lounge');
    expect(await haStatus(house)).toMatchObject({ state: 'both-changed', next: 'merge', canCombine: true });
    edit('name: Cook room', 'name: Kitchen');                              // taken back here: only the draft is newer
    expect(await haStatus(house)).toMatchObject({ state: 'ha-newer', next: 'pull', published: { state: 'older' } });
    await draftPull(house);
    expect(await haStatus(house)).toMatchObject({ state: 'draft-newer', next: 'publish', published: { state: 'older' } });
  });

  test('saved again in Home Assistant without a change is no change, and a push goes through', async () => {
    await draftPush(house);
    ha.studio.draft.revision += 2;
    edit('name: Kitchen', 'name: Cook room');
    expect((await haStatus(house)).state).toBe('computer-newer');
    expect((await draftStatus(house)).state).toBe('local-changed');
    expect((await draftPush(house)).done).toBe('saved');
  });

  test('it only reads: two questions to Home Assistant, no file touched', async () => {
    await draftPush(house);
    edit('name: Kitchen', 'name: Cook room');
    const files = () => readdirSync(dir).map((f) => [f, statSync(join(dir, f)).mtimeMs, statSync(join(dir, f)).size]);
    const before = files(), seen = ha.received.length, drafts = JSON.stringify(ha.studio.draft);
    const q = quiet();
    expect(await runHaStatus([house, '--json'], q)).toBe(0);
    expect(files()).toEqual(before);
    expect(JSON.stringify(ha.studio.draft)).toBe(drafts);
    expect([...new Set(ha.received.slice(seen).map((m) => m.type))].sort()).toEqual(['auth', 'home_studio/studio/draft', 'home_studio/studio/versions']);
    expect(q.out.join('\n')).not.toContain(FAKE_TOKEN);
    expect(Object.keys(JSON.parse(q.out[0]!)).sort()).toEqual(['canCombine', 'computer', 'draft', 'house', 'lastSync', 'name', 'newest', 'next', 'published', 'state', 'url']);
    expect(q.out.join('\n')).not.toContain(ha.studio.instance!.id);
  });

  test('not reachable: a wrong address, not a Home Assistant, a refused token, no integration, none set up', async () => {
    await draftPush(house);
    const why = async () => { const s = await haStatus(house); return [s.state, s.unreachable!.why]; };
    const web = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('hello') }), bare = startFakeHa(FAKE_TOKEN);
    try {
      connect('http://127.0.0.1:1');
      expect(await why()).toEqual(['not-reachable', 'connect']);
      const q = quiet();
      expect(await runHaStatus([house], q)).toBe(1);
      expect(q.out.join('\n')).toContain('Home Assistant is not reachable.');
      connect(web.url.origin);
      expect(await why()).toEqual(['not-reachable', 'connect']);
      connect(ha.url, 'wrong-token');
      expect(await why()).toEqual(['not-reachable', 'token-refused']);
      expect((await haStatus(house)).computer.changed).toBe(false);
      connect(bare.url);
      expect(await why()).toEqual(['not-reachable', 'no-integration']);
      rmSync(join(dir, 'config', 'ha.json'));
      expect(await why()).toEqual(['not-reachable', 'not-set-up']);
    } finally { await web.stop(true); bare.stop(); }
  });

  test('another Home Assistant, versions that cannot be read, bad input', async () => {
    await draftPush(house);
    const two = startFakeHa(FAKE_TOKEN, { studio: true });
    try {
      const s = await haStatus(house, { target: new HaTarget({ url: two.url, token: FAKE_TOKEN }) });
      expect(s).toMatchObject({ state: 'other-instance', next: null, canCombine: false, lastSync: { url: ha.url } });
      expect(haStatusText(s)).toContain(`with ${ha.url}`);
    } finally { two.stop(); }
    ha.deny(['home_studio/studio/versions']);
    expect(await haStatus(house)).toMatchObject({ state: 'in-step', published: { state: 'unknown' } });
    expect(await runHaStatus([], quiet())).toBe(2);
    expect(await runHaStatus([house, '--write'], quiet())).toBe(2);
    expect(await runHaStatus([join(dir, 'none.yaml')], quiet())).not.toBe(0);
  });
});
