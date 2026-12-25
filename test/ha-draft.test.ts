// ha draft (#288): a desktop project and Home Assistant's Studio draft kept in step, against the fake HA only
// (a fake token, a temporary config folder, never ~/.config/home-studio).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftPull, draftPush, draftStatus, runHaDraft } from '../src/cli/ha-draft.ts';
import { runArchive } from '../src/cli/archive.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { createProject } from '../src/io/project.ts';
import { listSnapshots } from '../src/io/snapshots.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

let ha: FakeHa, dir: string, house: string;
const env: Record<string, string | undefined> = {};
beforeAll(() => {
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  dir = mkdtempSync(join(tmpdir(), 'hs-ha-draft-'));
  house = join(dir, 'house.yaml');
  copyFileSync('test/fixtures/ha/house.yaml', house);
  const cfg = join(dir, 'config');
  for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) env[k] = process.env[k];
  delete process.env.HA_URL; delete process.env.HA_TOKEN;
  process.env.HOME_STUDIO_CONFIG = cfg;
  mkdirSync(cfg, { recursive: true });
  writeFileSync(join(cfg, 'ha.json'), JSON.stringify({ url: ha.url, token: FAKE_TOKEN }));
});
afterAll(() => {
  ha.stop();
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const local = () => readFileSync(house, 'utf8');
const edit = (from: string, to: string) => writeFileSync(house, local().replace(from, to));
const haEdit = (from: string, to: string) => { ha.studio.draft = { text: ha.studio.draft.text!.replace(from, to), revision: ha.studio.draft.revision + 1 }; };
const quiet = () => { const out: string[] = []; return { out, log: (s: string) => out.push(s), err: (s: string) => out.push(s) }; };

describe('ha draft', () => {
  test('never synced -> push -> in sync; the sync file holds no token', async () => {
    expect((await draftStatus(house)).state).toBe('never-synced');
    expect((await draftStatus(house)).source).toBe('none');
    const q = quiet();
    expect(await runHaDraft([house, 'push', '--dry-run'], q)).toBe(0);
    expect(q.out.join('\n')).toContain('nothing changed');
    expect(ha.studio.draft.text).toBeNull();
    expect(existsSync(join(dir, 'house.ha-draft.json'))).toBe(false);
    const r = await draftPush(house);
    expect(r.done).toBe('saved');
    expect(ha.studio.draft).toEqual({ text: local(), revision: 1 });
    expect(ha.studio.active).toBeNull();                                   // never publishes
    const s = await draftStatus(house);
    expect(s.state).toBe('in-sync');
    expect(s.source).toBe('draft');
    const sync = readFileSync(join(dir, 'house.ha-draft.json'), 'utf8');
    expect(sync).not.toContain(FAKE_TOKEN);
    expect(Object.keys(JSON.parse(sync)).sort()).toEqual(['at', 'hash', 'revision', 'url']);
    expect(JSON.stringify(s)).not.toContain(FAKE_TOKEN);
    expect((await draftPush(house)).done).toBe('nothing');
  });

  test('HA changed -> status says so -> pull writes it, with a snapshot first', async () => {
    haEdit('name: Kitchen', 'name: Cook room');
    expect((await draftStatus(house)).state).toBe('ha-changed');
    expect((await draftPush(house)).done).toBe('refused');                // stale: HA moved on
    const before = local();
    const dry = await draftPull(house, { dryRun: true });
    expect(dry.done).toBe('dry-run');
    expect(dry.diff!.changed).toContain('ground/rooms/kitchen');
    expect(local()).toBe(before);
    const snaps = listSnapshots(house).length;
    const r = await draftPull(house);
    expect(r.done).toBe('written');
    expect(local()).toContain('Cook room');
    expect(listSnapshots(house).length).toBe(snaps + 1);
    expect(listSnapshots(house)[0].reason).toBe('before-ha-pull');
    expect((await draftStatus(house)).state).toBe('in-sync');
  });

  test('local changed -> push; both changed -> conflict refused, --force works', async () => {
    edit('name: Living room', 'name: Lounge');
    expect((await draftStatus(house)).state).toBe('local-changed');
    expect((await draftPull(house)).done).toBe('refused');
    expect((await draftPush(house)).done).toBe('saved');
    expect(ha.studio.draft.text).toContain('Lounge');

    edit('name: Lounge', 'name: Den');
    haEdit('name: Lounge', 'name: Parlour');
    const q = quiet();
    expect(await runHaDraft([house, 'status'], q)).toBe(2);
    expect(q.out.join('\n')).toContain('conflict');
    expect(await runHaDraft([house, 'pull'], q)).toBe(2);
    expect(await runHaDraft([house, 'push'], q)).toBe(2);
    expect(local()).toContain('Den');
    expect(ha.studio.draft.text).toContain('Parlour');
    // dry-run with --force changes nothing either
    const rev = ha.studio.draft.revision;
    expect(await runHaDraft([house, 'push', '--force', '--dry-run'], q)).toBe(0);
    expect(ha.studio.draft.revision).toBe(rev);
    expect(await runHaDraft([house, 'push', '--force'], q)).toBe(0);
    expect(q.out.at(-1)).toContain('not published');
    expect(ha.studio.draft.text).toContain('Den');
    expect((await draftStatus(house)).state).toBe('in-sync');

    edit('name: Den', 'name: Study');
    haEdit('name: Den', 'name: Library');
    expect((await draftPull(house, { force: true })).done).toBe('written');
    expect(local()).toContain('Library');
    expect((await draftStatus(house)).state).toBe('in-sync');
  });

  test('a project folder keeps the sync in private/, and pack leaves it out even with --private', async () => {
    const folder = join(dir, 'Home.hstudio');
    await createProject(folder, { name: 'Home', houseText: local() });
    expect(await runHaDraft([folder, 'status'], quiet())).toBe(0);
    expect((await draftPull(folder)).done).toBe('recorded');             // same text: only the sync is recorded
    const sync = join(folder, 'private', 'ha-draft.json');
    expect(existsSync(sync)).toBe(true);
    expect(readFileSync(sync, 'utf8')).not.toContain(FAKE_TOKEN);
    for (const flag of [[], ['--private']]) {
      const out = join(dir, `p${flag.length}.hstudio.zip`);
      expect(await runArchive('pack', [folder, '--out', out, ...flag])).toBe(0);
      const u = await unpackArchive(new Uint8Array(readFileSync(out)));
      expect([...u.files.keys()].some((k) => k.includes('ha-draft'))).toBe(false);
    }
    // a loose house's sidecar too
    const out = join(dir, 'loose.zip');
    expect(await runArchive('pack', [house, '--out', out, '--private'])).toBe(0);
    expect([...(await unpackArchive(new Uint8Array(readFileSync(out)))).files.keys()].some((k) => k.includes('ha-draft'))).toBe(false);
  });

  test('bad input is refused with 2', async () => {
    expect(await runHaDraft([house, 'publish'], quiet())).toBe(2);
    expect(await runHaDraft([house, 'status', '--force'], quiet())).toBe(2);
    expect(await runHaDraft([join(dir, 'missing.yaml'), 'status'], quiet())).not.toBe(0);
  });
});
