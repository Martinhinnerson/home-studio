// #813: the pictures, models and heights file of a house travel with it, against the fake Home Assistant only. What comes
// from there is not trusted: paths, lists, sizes and bytes. A made-up house, a fake token, a temporary config folder.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { draftPull, draftPush, draftStatus, runHaDraft } from '../src/cli/ha-draft.ts';
import { draftMerge, mergeText } from '../src/cli/ha-merge.ts';
import { haStatus, haStatusText } from '../src/cli/ha-status.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { cleanBuiltBy } from '../src/core/built-by.ts';
import { cleanFileList, cleanLimits, compareFiles, countFiles, FILE_LIMITS, houseFileNames, listedPath, sides, sizeWords } from '../src/core/ha-files.ts';
import { versionText } from '../src/core/ha-status.ts';
import { planHash, planText } from '../src/core/publish-plan.ts';
import { builtBy } from '../src/io/built-by.ts';
import { applyPlan, makePlan } from '../src/io/publish-flow.ts';
import { HaTarget } from '../src/io/publish-target.ts';
import { listSnapshots, loadManifest, readObject } from '../src/io/snapshots.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const HOUSE = `# made up
house: Files
site: {ground: false}
underlays: [{image: references/plan.png}, {image: references/roof.jpg}]
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: w1, from: [0, 0], to: [8, 0], outer: true}
      - {id: w2, from: [8, 0], to: [8, 5], outer: true}
      - {id: w3, from: [8, 5], to: [0, 5], outer: true}
      - {id: w4, from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 5]]}
`;
const PLAN = 'references/plan.png', ROOF = 'references/roof.jpg';
const hash = (b: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('hex'), entry = (s: string) => ({ sha256: hash(s), size: Buffer.byteLength(s) });
let ha: FakeHa, root: string, dir: string, house: string, target: HaTarget;
const env: Record<string, string | undefined> = {};
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'hs-ha-files-')));
  for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) { env[k] = process.env[k]; delete process.env[k]; }
  process.env.HOME_STUDIO_CONFIG = join(root, 'config');
  mkdirSync(join(root, 'config'));
});
let n = 0;
beforeEach(() => {
  ha?.stop();
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  target = new HaTarget({ url: ha.url, token: FAKE_TOKEN });
  dir = join(root, `h${n++}`); house = join(dir, 'house.yaml');
  mkdirSync(join(dir, 'references'), { recursive: true });
  writeFileSync(house, HOUSE);
  put(PLAN, 'plan one'); put(ROOF, 'roof one');
});
afterAll(() => {
  ha.stop(); rmSync(root, { recursive: true, force: true });
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const put = (p: string, s: string) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), s); };
const get = (p: string) => readFileSync(join(dir, p), 'utf8');
/** another file at a path in Home Assistant's draft; null: gone from its list */
const there = (p: string, s: string | null) => {
  ha.studio.draftFiles = { ...ha.studio.draftFiles };
  if (s === null) delete ha.studio.draftFiles[p]; else { ha.studio.files.set(hash(s), Buffer.from(s)); ha.studio.draftFiles[p] = entry(s); }
  ha.studio.draft = { ...ha.studio.draft, revision: ha.studio.draft.revision + 1 };
};
const push = (o = {}) => draftPush(house, { target, ...o }), pull = (o = {}) => draftPull(house, { target, ...o }), merge = (o = {}) => draftMerge(house, { target, ...o });
const state = async () => (await draftStatus(house, { target })).state;
const all = () => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => !/ha-draft|history/.test(f)).sort();
const puts = () => ha.studio.fileCalls.filter((c) => c.startsWith('PUT'));

describe('the list', () => {
  test('hostile paths, hashes and sizes are left out', () => {
    const ok = entry('x');
    const bad = ['../up.png', '/etc/a.png', 'a/../../b.png', 'a//b.png', './a.png', 'a\\b.png', 'C:/a.png', 'c:a.png', 'a\u0000.png', 'a\n.png', '.hidden/a.png', 'a/.git/x.json', '.claude/settings.json', 'house.yaml', 'run.sh', 'private/a.png', 'history/a.png', 'house.records.yaml',
      'register.json', 'house.ha-draft.json', 'secrets.json', 'node_modules/a.json', 'house.capture/a.png', 'x'.repeat(240) + '.png', ''];
    expect(cleanFileList(Object.fromEntries([...bad, 'references/ok.png'].map((p) => [p, ok])))).toEqual({ 'references/ok.png': ok });
    for (const e of [null, 'x', {}, { ...ok, sha256: 'A'.repeat(64) }, { ...ok, sha256: '../x' }, { ...ok, size: -1 }, { ...ok, size: 1.5 }, { ...ok, size: '4' }, { ...ok, size: FILE_LIMITS.file + 1 }]) expect(cleanFileList({ 'a.png': e })).toEqual({});
    for (const v of [null, [], 'x', 4]) expect(cleanFileList(v)).toEqual({});
    expect(cleanFileList(JSON.parse(`{"__proto__":${JSON.stringify(ok)}}`))).toEqual({});
    expect([listedPath('assets/references/Plan 1.PNG'), listedPath('heights.csv')]).toEqual([true, true]);
  });
  test('limits are never more than ours', () => {
    expect(cleanLimits({ file: 10, total: 1e12, count: 'x' })).toEqual({ file: 10, total: FILE_LIMITS.total, count: 300 });
    expect(cleanLimits(null)).toEqual(FILE_LIMITS);
  });
  test('what a house names, without the neighbours’ file, which goes its own way', () => {
    expect(houseFileNames({ site: { context: 'near.json', terrain: { file: 'heights.csv' } }, a: ['near.json', './m/x.glb', '../out.png', 'http://x/y.png', 'private/a.png'] })).toEqual(['heights.csv', 'm/x.glb']);
  });
  test('each state, and who changed a file, from the last sync', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(entry) as [any, any, any], big = { sha256: 'f'.repeat(64), size: FILE_LIMITS.file + 1 };
    const one = (here: any, t?: any, base?: any) => { const [f] = compareFiles(['p.png'], { 'p.png': here }, t ? { 'p.png': t } : {}, base ? { 'p.png': base } : undefined, FILE_LIMITS); return [f!.state, f!.side]; };
    expect(one(a, a)).toEqual(['same', undefined]);
    expect(one(a)).toEqual(['not-there', undefined]);
    expect(one('missing', a)).toEqual(['not-here', undefined]);
    expect(one('missing')).toEqual(['missing', undefined]);
    expect(one('not-allowed', a)).toEqual(['not-allowed', undefined]);
    expect(one(big)).toEqual(['too-large', undefined]);
    expect([one(a, b, b), one(a, b, a), one(a, b, c), one(a, b)]).toEqual([['differs', 'here'], ['differs', 'there'], ['differs', 'both'], ['differs', null]]);
  });
  test('over the total or the number the largest stay behind; the same contents count once in the total', () => {
    const here = { 'a.png': { sha256: 'a', size: 50 }, 'b.png': { sha256: 'b', size: 10 }, 'c.png': { sha256: 'c', size: 30 } }, large = (l: object, h: any = here) => compareFiles(Object.keys(h), h, {}, undefined, { ...FILE_LIMITS, ...l }).filter((f) => f.state === 'too-large').map((f) => f.path);
    expect([large({ total: 60 }), large({ count: 1 }), large({ file: 40 })]).toEqual([['a.png'], ['a.png', 'c.png'], ['a.png']]);
    expect(large({ total: 60 }, { 'a.png': here['a.png'], 'a2.png': here['a.png'] })).toEqual([]);
  });
  test('sides: files only count where they say something', () => {
    const c = (s: any[], supported = true) => countFiles(s.map(([state, side]) => ({ path: 'p', state, here: 1, there: 1, side })), supported), same = { same: true, here: false, there: false };
    expect(sides(same, c([['not-there']]))).toEqual({ here: true, there: false });
    expect(sides(same, c([['not-there']], false))).toEqual({ here: false, there: false });
    expect(sides(same, c([['differs', null]]))).toEqual({ here: true, there: true });
    expect(sides({ same: false, here: true, there: false }, c([['not-here'], ['too-large'], ['missing']]))).toEqual({ here: true, there: false });
    expect(sides({ same: false, here: true, there: false }, c([['differs', 'there']]))).toEqual({ here: true, there: true });
  });
  test('sizes in words, and who built it: four short printable strings', () => {
    expect([sizeWords(12), sizeWords(4200), sizeWords(999_600), sizeWords(1_250_000), sizeWords(62_914_560), sizeWords(1_250_000, true)]).toEqual(['12 B', '4 kB', '1.0 MB', '1.3 MB', '63 MB', '1,3 MB']);
    const by = builtBy('cli');
    expect(cleanBuiltBy({ ...by, user: 'x' })).toEqual(by);
    expect(by).toMatchObject({ app: 'home-studio', where: 'cli', commit: expect.stringMatching(/^([0-9a-f]{7,40}|unknown)$/) });
    for (const v of [null, [], 'x', { ...by, version: 1 }, { ...by, commit: 'a'.repeat(41) }, { ...by, where: 'a\u0007' }]) expect(cleanBuiltBy(v)).toBeNull();
    expect(['', 'unknown', 'a1b2c3d4'.repeat(5)].map((commit) => versionText({ version: '0.9', commit }))).toEqual(['0.9', '0.9', '0.9 (a1b2c3d)']);
  });
});

describe('push', () => {
  test('sends the files with the house; again sends nothing; one changed picture is one upload', async () => {
    expect((await push({ dryRun: true })).filesDone!.sent).toEqual([PLAN, ROOF]);
    expect(ha.studio.fileCalls).toEqual([]);
    const r = await push();
    expect([r.done, r.filesDone!.sent]).toEqual(['saved', [PLAN, ROOF]]);
    expect(ha.studio.draftFiles).toEqual({ [PLAN]: entry('plan one'), [ROOF]: entry('roof one') });
    expect(JSON.parse(readFileSync(join(dir, 'house.ha-draft.json'), 'utf8')).files).toEqual(ha.studio.draftFiles);
    expect([await state(), (await push()).done, puts().length]).toEqual(['in-sync', 'nothing', 2]);
    put(PLAN, 'plan two');
    expect(await state()).toBe('local-changed');
    const again = await push();
    expect([again.done, again.filesDone!.sent, puts().length, ha.studio.draft.revision]).toEqual(['saved', [PLAN], 3, 2]);
    expect(await state()).toBe('in-sync');
  });
  test('a missing, linked, private or too large file is said, and the rest goes', async () => {
    writeFileSync(join(root, 'outside.png'), 'secret'); symlinkSync(join(root, 'outside.png'), join(dir, 'references/link.png'));
    put('private/own.png', 'mine'); symlinkSync(join(dir, 'private/own.png'), join(dir, 'references/own.png'));
    writeFileSync(house, HOUSE.replace('{image: references/roof.jpg}', '{image: references/gone.png}, {image: references/link.png}, {image: references/own.png}, {image: ../outside.png}, {image: models/big.glb}'));
    put('models/big.glb', 'x'.repeat(200)); ha.studio.limits.file = 100;
    const r = await push(), said = r.warnings.join('\n');
    expect([r.done, Object.keys(ha.studio.draftFiles!)]).toEqual(['saved', [PLAN]]);
    expect(said).toMatch(/neither this folder nor Home Assistant has: references\/gone\.png/);
    expect(said).toMatch(/not sent[^\n]*references\/link\.png, references\/own\.png/);
    expect(said).toMatch(/too large[^\n]*models\/big\.glb/);
    expect([...ha.studio.files.values()].map((b) => Buffer.from(b).toString())).toEqual(['plan one']);
    expect(await state()).toBe('in-sync');                  // nothing that a push or pull could mend
    const s = haStatusText(await haStatus(house, { target }));
    expect(s).toMatch(/files: 1 of 5 the same[\s\S]*big\.glb[^\n]*too large[\s\S]*gone\.png: missing here and/);
  });
  test('an older integration: the house goes as before, and it is said; nothing is asked of its file store', async () => {
    ha.studio.older = true;
    const r = await push();
    expect([r.done, r.warnings.join('\n')]).toEqual(['saved', expect.stringContaining('needs a newer Home Studio integration')]);
    expect([ha.studio.fileCalls, ha.studio.draft.text, await state()]).toEqual([[], HOUSE, 'in-sync']);
    expect(ha.received.find((m) => m.type === 'home_studio/studio/save')).not.toHaveProperty('files');
    expect(haStatusText(await haStatus(house, { target }))).toContain('needs a newer Home Studio integration');
    expect(await target.info()).toMatchObject({ files: false, builtBy: false, editor: null });
    ha.studio.older = false;                                 // updated: the same house now has files to send
    expect([await state(), (await haStatus(house, { target })).state]).toEqual(['local-changed', 'computer-newer']);
    expect((await push()).filesDone!.sent).toEqual([PLAN, ROOF]);
  });
  test('the draft is saved elsewhere after the files were uploaded: refused, nothing changed, and the next run uploads nothing', async () => {
    await push();
    put(PLAN, 'plan two');
    const sync = readFileSync(join(dir, 'house.ha-draft.json'), 'utf8'), list = structuredClone(ha.studio.draftFiles);
    ha.studio.onFile = () => { ha.studio.draft.revision++; return null; };
    const r = await push();
    expect([r.done, r.stale, ha.studio.draftFiles, readFileSync(join(dir, 'house.ha-draft.json'), 'utf8')]).toEqual(['refused', true, list, sync]);
    ha.studio.onFile = undefined;
    const before = puts().length;
    expect([(await push()).done, puts().length]).toEqual(['saved', before]);
  });
  test('the connection is lost half way: no draft is saved, and the next run goes on where it stopped', async () => {
    let calls = 0;
    ha.studio.onFile = () => (++calls === 2 ? new Response('no', { status: 502 }) : null);
    await expect(push()).rejects.toThrow('nothing was saved');
    expect([ha.studio.draft.text, ha.studio.files.size, existsSync(join(dir, 'house.ha-draft.json'))]).toEqual([null, 1, false]);
    ha.studio.onFile = undefined;
    expect((await push()).done).toBe('saved');
    expect(puts().length).toBe(3);
  });
  test('another file there that was not made here is not replaced without --force', async () => {
    await push();
    there(PLAN, 'theirs');
    expect(await state()).toBe('ha-changed');
    expect((await push()).refused).toContain(PLAN);
    expect(ha.studio.draftFiles![PLAN]).toEqual(entry('theirs'));
    expect((await push({ force: true })).done).toBe('saved');
    expect(ha.studio.draftFiles![PLAN]).toEqual(entry('plan one'));
  });
  test('a file that is not here stays in Home Assistant’s list', async () => {
    await push();
    rmSync(join(dir, ROOF)); put(PLAN, 'plan two');
    await push();
    expect(ha.studio.draftFiles).toEqual({ [PLAN]: entry('plan two'), [ROOF]: entry('roof one') });
  });
});

describe('pull', () => {
  const elsewhere = async () => { await push(); rmSync(join(dir, 'references'), { recursive: true }); };
  test('a file that is missing here is added, its folder too; no version is needed for that', async () => {
    await elsewhere();
    expect(await state()).toBe('ha-changed');
    expect((await pull({ dryRun: true })).filesDone!.fetched).toEqual([PLAN, ROOF]);
    expect(existsSync(join(dir, 'references'))).toBe(false);
    const r = await pull();
    expect([r.done, r.filesDone!.fetched, get(PLAN), get(ROOF), await state()]).toEqual(['recorded', [PLAN, ROOF], 'plan one', 'roof one', 'in-sync']);
    expect(listSnapshots(house)).toEqual([]);
    expect(all()).toEqual(['house.yaml', 'references', PLAN, ROOF]);
  });
  test('a different file stays and is named, until --replace-files; the old one is then in History', async () => {
    await push();
    there(PLAN, 'theirs');
    const r = await pull();
    expect([r.warnings.join('\n'), get(PLAN), r.filesDone, await state()]).toEqual([expect.stringContaining(`${PLAN} is another file in Home Assistant; yours is kept`), 'plan one', undefined, 'ha-changed']);
    const out: string[] = [];
    expect(await runHaDraft([house, 'push', '--replace-files'], { target, log: () => {}, err: () => {} })).toBe(2);
    expect(await runHaDraft([house, 'pull', '--replace-files'], { target, log: (s) => out.push(s) })).toBe(0);
    expect([get(PLAN), get(ROOF), await state()]).toEqual(['theirs', 'roof one', 'in-sync']);
    expect(out.join('\n')).toMatch(/replaced by Home Assistant's, yours is in History: references\/plan\.png \(6 B\)/);
    const [v] = listSnapshots(house);
    expect(readObject(house, loadManifest(house, v!.id).assets[PLAN]!).toString()).toBe('plan one');
  });
  test('without a version nothing is replaced', async () => {
    await push();
    there(PLAN, 'theirs'); rmSync(join(dir, ROOF));
    mkdirSync(join(dir, 'house.history')); writeFileSync(join(dir, 'house.history/index.json'), 'broken');
    await expect(pull({ replaceFiles: true })).rejects.toMatchObject({ code: 'version' });
    expect([get(PLAN), existsSync(join(dir, ROOF)), all()]).toEqual(['plan one', false, ['house.yaml', 'references', PLAN]]);
  });
  test('other bytes, more bytes, fewer bytes, or a connection lost half way: nothing is changed here, and a second run does it all', async () => {
    await elsewhere();
    ha.studio.draft = { text: HOUSE.replace('Living room', 'Lounge'), revision: 9 };
    const lies: [() => Response, string | undefined][] = [[() => new Response('roof 0ne'), 'bytes'], [() => new Response('roof one and more'), 'bytes'], [() => new Response('roof'), 'bytes'], [() => new Response('gone', { status: 404 }), undefined], [() => Response.redirect('http://127.0.0.1:9/x', 307), undefined]];
    for (const [i, [lie, code]] of lies.entries()) {
      ha.studio.onFile = (_, x) => (x === hash('roof one') ? lie() : null);
      const e: any = await pull().then(() => null, (x) => x);
      expect([i, e instanceof Error, readFileSync(house, 'utf8') === HOUSE, all()]).toEqual([i, true, true, ['house.yaml']]);
      if (code) expect(e.code).toBe(code);
      expect(String(e.stack)).not.toContain(FAKE_TOKEN);
    }
    ha.studio.onFile = undefined;
    expect([(await pull()).done, get(ROOF), all(), await state()]).toEqual(['written', 'roof one', ['house.yaml', 'references', PLAN, ROOF], 'in-sync']);
  });
  test('the house cannot be written: the files that came with it go away again', async () => {
    await elsewhere();
    ha.studio.draft = { text: HOUSE.replace('Living room', 'Lounge'), revision: 9 };
    writeFileSync(`${house}.home-studio.lock`, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    await expect(pull()).rejects.toThrow();
    expect(all().filter((f) => !f.endsWith('.lock'))).toEqual(['house.yaml']);
  });
  test('a folder that takes no files: said, nothing changed', async () => {
    await push();
    rmSync(join(dir, ROOF)); chmodSync(join(dir, 'references'), 0o555);
    try { await expect(pull()).rejects.toMatchObject({ code: 'denied' }); } finally { chmodSync(join(dir, 'references'), 0o755); }
    expect(all()).toEqual(['house.yaml', 'references', PLAN]);
  });
  test('never through a link, over the house, or where something else is; what may come still comes', async () => {
    await push();
    const away = join(root, `away${n}`); mkdirSync(away);
    rmSync(join(dir, 'references'), { recursive: true }); symlinkSync(away, join(dir, 'references'));
    writeFileSync(house, HOUSE.replace('{image: references/roof.jpg}', '{image: models/a.png}, {image: models/dir.png}, {image: models/link.png}'));
    await push({ force: true });
    mkdirSync(join(dir, 'models/dir.png'), { recursive: true }); writeFileSync(join(root, 'target.png'), 'mine'); symlinkSync(join(root, 'target.png'), join(dir, 'models/link.png'));
    for (const p of ['models/a.png', 'models/dir.png', 'models/link.png']) there(p, 'theirs');
    const r = await pull({ replaceFiles: true });
    expect([r.filesDone!.fetched, readdirSync(away), readFileSync(join(root, 'target.png'), 'utf8'), get('models/a.png')]).toEqual([['models/a.png'], [], 'mine', 'theirs']);
  });
  test('a file that appears here while the others are fetched is not written over', async () => {
    await elsewhere();
    ha.studio.onFile = (_, x) => { if (x === hash('roof one')) put(PLAN, 'just made'); return null; };
    await expect(pull()).rejects.toMatchObject({ code: 'changed' });
    expect([get(PLAN), all()]).toEqual(['just made', ['house.yaml', 'references', PLAN]]);
  });
  test('a list of hostile paths brings nothing, also when the house there names them', async () => {
    await push();
    const evil = ['../evil.png', '.claude/settings.json', 'register.json', 'private/x.json', 'house.history/index.json', 'house.links.json'];
    ha.studio.draft = { text: HOUSE.replace('{image: references/roof.jpg}', evil.map((p) => `{image: ${p}}`).join(', ')), revision: 7 };
    ha.studio.files.set(hash('evil'), Buffer.from('evil'));
    ha.studio.draftFiles = { ...ha.studio.draftFiles, ...Object.fromEntries(evil.map((p) => [p, entry('evil')])) };
    const seen = ha.studio.fileCalls.length, r = await pull();
    expect([r.done, ha.studio.fileCalls.length, existsSync(join(root, 'evil.png')), all()]).toEqual(['written', seen, false, ['house.yaml', 'references', PLAN, ROOF]]);
  });
});

describe('merge', () => {
  test('a file one side changed follows that side; one both changed is asked, never guessed', async () => {
    await push();
    put(PLAN, 'mine'); there(ROOF, 'their roof');
    expect(await state()).toBe('conflict');
    const s = await haStatus(house, { target });
    expect([s.state, s.next, s.canCombine]).toEqual(['both-changed', 'merge', true]);
    const dry = await merge();
    expect([dry.done, dry.filesDone!.replaced]).toEqual(['dry-run', [ROOF]]);
    expect(mergeText(dry)).toMatch(/files to send: references\/plan\.png/);
    const r = await merge({ write: true });
    expect([r.done, get(PLAN), get(ROOF), await state()]).toEqual(['written', 'mine', 'their roof', 'local-changed']);
    expect(readObject(house, loadManifest(house, r.snapshot!).assets[ROOF]!).toString()).toBe('roof one');
    await push();
    expect(await state()).toBe('in-sync');

    put(PLAN, 'mine two'); there(PLAN, 'theirs two');
    const asked = await merge({ write: true });
    expect([asked.done, asked.questions.map((q) => q.key), get(PLAN)]).toEqual(['refused', [`file:${PLAN}`], 'mine two']);
    expect((await merge({ mine: ['file:nothing.png'] })).refused).toContain('is not a thing that both changed');
    const mine = await merge({ write: true, mine: [`file:${PLAN}`] });
    expect([mine.settled, get(PLAN), await state()]).toEqual([[{ key: `file:${PLAN}`, took: 'mine' }], 'mine two', 'local-changed']);
    put(PLAN, 'mine three'); there(PLAN, 'theirs three');
    await merge({ write: true, take: 'theirs' });
    expect([get(PLAN), await state()]).toEqual(['theirs three', 'in-sync']);
  });
  test('the text changed there and a picture here: both are kept', async () => {
    await push();
    put(PLAN, 'mine');
    ha.studio.draft = { text: HOUSE.replace('Living room', 'Lounge'), revision: 5 };
    expect(await state()).toBe('conflict');
    const r = await merge({ write: true });
    expect([r.done, readFileSync(house, 'utf8').includes('Lounge'), get(PLAN), await state()]).toEqual(['written', true, 'mine', 'local-changed']);
  });
  test('a last sync from before the files: who changed a file is not known, so it is asked', async () => {
    await push();
    const f = join(dir, 'house.ha-draft.json'), v = JSON.parse(readFileSync(f, 'utf8'));
    delete v.files; writeFileSync(f, JSON.stringify(v));
    expect(await state()).toBe('in-sync');
    put(PLAN, 'mine');
    expect([(await merge()).questions.map((q) => q.key), (await push()).done]).toEqual([[`file:${PLAN}`], 'refused']);
  });
});

describe('publish', () => {
  const under = (image: string) => `    underlay: {image: ${image}, at: [0, 0], width: 8}\n`;
  beforeEach(() => writeFileSync(house, `${HOUSE.replace(/underlays.*\n/, '').replace('    height: 2.5\n', `    height: 2.5\n${under(PLAN)}`)}  - id: up\n    name: Upstairs\n    z: 2.8\n    height: 2.4\n${under(ROOF)}    walls: []\n    rooms: []\n`));
  const publish = async () => { const d = await makeDraft(house), plan = await makePlan(target, d); return { plan, r: await applyPlan(target, d, planHash(plan), { builtBy: builtBy('cli') }) }; };
  test('the version keeps the files and who built it, with or without a draft of the same house', async () => {
    const { plan, r } = await publish(), v = () => ha.studio.versions.get(ha.studio.active!.version)!;
    expect(plan.houseFiles!.files.map((f) => [f.path, f.how])).toEqual([[PLAN, 'new'], [ROOF, 'new']]);
    expect(planText(plan)).toMatch(/files kept with it: 2[\s\S]*\+ references\/plan\.png/);
    expect(plan.warnings.join()).not.toContain('not uploaded');
    expect([v().house_files, v().built_by, v().revision]).toEqual([{ [PLAN]: entry('plan one'), [ROOF]: entry('roof one') }, builtBy('cli'), null]);
    expect((await target.versions()).versions[0]!.built_by).toEqual(builtBy('cli'));
    await expect(publish()).rejects.toThrow('already what');
    await push();
    expect((await haStatus(house, { target })).state).toBe('in-step');
    put(PLAN, 'plan two');                                    // the same text and another picture: a new version, of no revision
    expect((await publish()).plan.houseFiles!.files.map((f) => f.how)).toEqual(['changed', 'same']);
    expect([v().revision, v().house_files![PLAN]]).toEqual([null, entry('plan two')]);
    ha.studio.savedAt = '2099-01-01T00:00:00Z';
    put(ROOF, 'roof two'); await push({ force: true });
    expect((await haStatus(house, { target })).state).toBe('draft-newer');
    await publish();
    expect([v().revision, (await haStatus(house, { target })).state, r.version !== ha.studio.active!.version]).toEqual([ha.studio.draft.revision, 'in-step', true]);
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
  test('an older integration: as before, with a word about it, and nothing it does not know is sent', async () => {
    ha.studio.older = true;
    const { plan } = await publish();
    expect(plan.houseFiles).toBeUndefined();
    expect(plan.warnings.join('\n')).toContain('needs a newer Home Studio integration');
    expect(ha.studio.posts.at(-1)!.fields).toEqual({});
  });
});

test('a connection that breaks in the middle of a file', async () => {
  const raw = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(s) { s.write('HTTP/1.1 200 OK\r\ncontent-length: 8\r\n\r\nro'); s.flush(); setTimeout(() => s.terminate(), 20); } } });
  try { await expect(new HaTarget({ url: `http://127.0.0.1:${raw.port}`, token: FAKE_TOKEN }).getHouseFile(hash('roof one'), 8)).rejects.toThrow('cannot reach Home Assistant'); } finally { raw.stop(true); }
}, 5000);
test('a token with a character no header takes is in no error', async () => {
  const bad = new HaTarget({ url: ha.url, token: 'secret-token\nx' });
  for (const f of [() => bad.putHouseFile(hash('x'), Buffer.from('x')), () => bad.getHouseFile(hash('x'), 1), () => bad.publish({})]) {
    const e = await f().then(() => null, (x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(`${e.message}${e.stack}`).not.toContain('secret-token');
  }
});
