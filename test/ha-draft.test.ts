// ha draft (#288): a desktop project and Home Assistant's Studio draft kept in step, against the fake HA only
// (a fake token, a temporary config folder, never ~/.config/home-studio).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftDiff, draftPull, draftPush, draftStatus, runHaDraft } from '../src/cli/ha-draft.ts';
import { runArchive } from '../src/cli/archive.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { createProject, exportReader, isPrivatePath } from '../src/io/project.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { exportable } from '../src/app/project-export.ts';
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
    expect(Object.keys(JSON.parse(sync)).sort()).toEqual(['at', 'hash', 'instance', 'name', 'revision', 'sent', 'url']);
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

  test('the text of the last sync stays on this computer: not packed, exported, read by a build or published (#811)', async () => {
    const folder = join(dir, 'Kept.hstudio'), { housePath } = await createProject(folder, { name: 'Kept', houseText: local() });
    await draftPush(folder, { force: true });
    const loose = join(dir, 'loose'), one = join(loose, 'home.yaml');
    mkdirSync(loose);
    writeFileSync(one, readFileSync(housePath));
    await draftPull(one, { force: true });
    for (const [root, h, base] of [[folder, housePath, 'private/ha-draft.base.txt'], [loose, one, 'home.ha-draft.base.txt']] as const) {
      const file = join(root, base);
      expect(readFileSync(file, 'utf8')).toBe(readFileSync(h, 'utf8'));
      expect(statSync(file).mode & 0o777).toBe(0o600);
      for (const rel of [base, `${base}.123.tmp`]) {
        expect([rel, isPrivatePath(h, rel), exportable(rel)]).toEqual([rel, true, false]);
        writeFileSync(join(root, rel), readFileSync(file));
      }
      await expect(exportReader(h, async () => new Uint8Array())(base)).rejects.toThrow('private');
      for (const flag of [[], ['--private', '--history']]) {
        const out = join(dir, `kept${flag.length}.hstudio.zip`);
        expect(await runArchive('pack', [h, '--out', out, ...flag])).toBe(0);
        expect([...(await unpackArchive(new Uint8Array(readFileSync(out)))).files.keys()].filter((k) => k.includes('ha-draft'))).toEqual([]);
        rmSync(out);
      }
      expect(JSON.stringify([...(await makeDraft(h)).files.keys()])).not.toContain('ha-draft');
    }
  });

  test('what only got an id is not removed and added again (#808)', () => {
    const was = 'house: T\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {from: [0, 0], to: [6, 0]}\n    furniture:\n      - {type: box, name: Cabinet, at: [3, 2]}\n      - {uid: u-77, type: box, name: Shelf, at: [1, 1]}\n';
    const is = was.replace('{type: box, name: Cab', '{id: cabinet, type: box, name: Cab').replace('{uid: u-77, type: box, name: Shelf, at: [1, 1]', '{id: shelf, uid: u-77, type: box, name: Shelf, at: [1, 1.5]').replace('{from', '{id: w1, from');
    expect(draftDiff(was, is)).toMatchObject({ added: [], changed: ['g/furniture/u-77'], removed: [], ids: ['g/walls/#0', 'g/furniture/name:Cabinet'] });
  });

  test('bad input is refused with 2', async () => {
    expect(await runHaDraft([house, 'publish'], quiet())).toBe(2);
    expect(await runHaDraft([house, 'status', '--force'], quiet())).toBe(2);
    expect(await runHaDraft([join(dir, 'missing.yaml'), 'status'], quiet())).not.toBe(0);
  });
});

// #761: the neighbours' file that site.context names travels with the draft
describe('ha draft: the neighbours file', () => {
  let ha2: FakeHa, d2: string, h2: string, cfg2: string | undefined;
  const geo = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[18, 59], [18.001, 59], [18, 59.001], [18, 59]]] } }] }) + '\n';
  beforeAll(() => {
    ha2 = startFakeHa(FAKE_TOKEN, { studio: true });
    d2 = mkdtempSync(join(tmpdir(), 'hs-ha-draft-ctx-'));
    h2 = join(d2, 'house.yaml');
    writeFileSync(h2, readFileSync('test/fixtures/ha/house.yaml', 'utf8').replace('site: {ground: false}', 'site: {ground: false, context: context.geojson}'));
    writeFileSync(join(d2, 'context.geojson'), geo);
    cfg2 = process.env.HOME_STUDIO_CONFIG;
    process.env.HOME_STUDIO_CONFIG = join(d2, 'config');
    mkdirSync(join(d2, 'config'), { recursive: true });
    writeFileSync(join(d2, 'config', 'ha.json'), JSON.stringify({ url: ha2.url, token: FAKE_TOKEN }));
  });
  afterAll(() => { ha2.stop(); rmSync(d2, { recursive: true, force: true }); process.env.HOME_STUDIO_CONFIG = cfg2; });

  test('status says HA lacks it, push sends it, pull brings it back', async () => {
    const s = await draftStatus(h2);
    expect(s.context).toMatchObject({ path: 'context.geojson', local: 'present', ha: 'missing' });
    const q = quiet();
    expect(await runHaDraft([h2, 'status'], q)).toBe(0);
    expect(q.out.join('\n')).toContain('Home Assistant lacks it');

    expect((await draftPush(h2, { dryRun: true })).contextDone).toBe('would-send');
    expect(ha2.studio.context).toBeNull();
    const r = await draftPush(h2);
    expect([r.done, r.contextDone]).toEqual(['saved', 'sent']);
    expect(ha2.studio.context).toBe(geo);
    expect((await draftStatus(h2)).context?.ha).toBe('same');
    expect((await draftPush(h2)).contextDone).toBeUndefined();           // in sync: nothing sent again

    // HA lost it while the house stays in sync: push sends it again
    ha2.studio.context = null;
    const again = await draftPush(h2);
    expect([again.done, again.contextDone]).toEqual(['nothing', 'sent']);

    // gone from the folder: pull writes HA's back, beside the house
    rmSync(join(d2, 'context.geojson'));
    expect((await draftStatus(h2)).context).toMatchObject({ local: 'missing', ha: 'differs' });
    const p = await draftPull(h2);
    expect(p.contextDone).toBe('restored');
    expect(readFileSync(join(d2, 'context.geojson'), 'utf8')).toBe(geo);

    // a different local file is kept unless --force (or the house itself is pulled)
    writeFileSync(join(d2, 'context.geojson'), geo.replace('18.001', '18.002'));
    const kept = await draftPull(h2);
    expect(kept.contextDone).toBeUndefined();
    expect(kept.warnings.join(' ')).toContain('kept yours');
    expect((await draftPull(h2, { force: true })).contextDone).toBe('restored');
    expect(readFileSync(join(d2, 'context.geojson'), 'utf8')).toBe(geo);
  });

  test('a path outside the folder is never sent; an older integration is said', async () => {
    const out = join(d2, 'outside.yaml');
    writeFileSync(out, readFileSync(h2, 'utf8').replace('context: context.geojson', 'context: ../elsewhere.geojson'));
    ha2.studio.context = null;
    const r = await draftPush(out, { force: true });
    expect(r.context?.local).toBe('unsafe');
    expect(ha2.studio.context).toBeNull();
    ha2.studio.contextless = true;
    const s = await draftStatus(h2);
    expect(s.context?.ha).toBe('unsupported');
    expect((await draftPush(h2, { force: true })).warnings.join(' ')).toContain('older than the neighbours file');
    ha2.studio.contextless = false;
  });
});
