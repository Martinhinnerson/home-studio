// #934: a saved view's reference photo. The rules of its path, that a house opens without it, and above all that
// neither the picture nor its name is in anything that leaves: publish (a folder and Home Assistant), the draft in Home
// Assistant, archives for others, the shared page, the handbook, exports, and what a chat is given. All made up.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { exportArchive } from '../src/app/project-export.ts';
import { filesOf } from '../src/app/kept.ts';
import { gatherProject } from '../src/app/save-project.ts';
import { handbookBundle } from '../src/app/handbook-logic.ts';
import { syncAssets } from '../src/agent/assets.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { photoOf } from '../src/cli/preview-compare.ts';
import { runPreview } from '../src/cli/preview.ts';
import { runArchive } from '../src/cli/archive.ts';
import { draftMerge } from '../src/cli/ha-merge.ts';
import { draftPull, draftPush, draftStatus } from '../src/cli/ha-draft.ts';
import { haStatus } from '../src/cli/ha-status.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { HouseDocument, loadHouse } from '../src/core/index.ts';
import { houseFileNames } from '../src/core/ha-files.ts';
import { houseToBatch } from '../src/core/house-batch.ts';
import { viewPhotoFiles, viewPhotoProblem } from '../src/core/view-photo.ts';
import { withoutViewPhotos, withViewPhotos } from '../src/core/view-photo-text.ts';
import { SECTION_IDS } from '../src/export/handbook.ts';
import { wantedFiles } from '../src/ha/panel-files.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { inventory } from '../src/io/asset-inventory.ts';
import { encodeJpeg } from '../src/io/jpeg-encode.ts';
import { applyPlan, makePlan } from '../src/io/publish-flow.ts';
import { HaTarget, parseTarget } from '../src/io/publish-target.ts';
import { planHash } from '../src/core/publish-plan.ts';
import { shareData } from '../src/share/files.ts';
import { shareModel } from '../src/share/model.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const NAME = 'zzhome-seen', PHOTO = `views/${NAME}.jpg`, CAMERA = '{position: [5, -9, 2], target: [5, 3, 1.5], fov: 50}';
const jpeg = Buffer.from(encodeJpeg(new Uint8Array(24 * 16 * 4).fill(140), 24, 16)), MARK = Buffer.from('ZZPIXELS');
const picture = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, MARK.length + 2]), MARK, jpeg.subarray(2)]);      // with a comment to be searched for
const BASE = readFileSync('test/fixtures/ha/house.yaml', 'utf8').replace(/\n*$/, '\n');
const VIEWS = `views:   # where the photos were taken
  - id: south
    name: From the south
    camera: ${CAMERA}
    photo: ${PHOTO}   # last summer
    floor: all
  - {id: north, camera: {position: [5, 15, 2], target: [5, 3, 1.5]}, photo: references/${NAME}-2.jpg}
  - {id: bare, camera: {position: [5, 15, 9], target: [5, 3, 1.5]}}
`;
const HOUSE = BASE + VIEWS;
const run = (text: string, c: object) => { const d = HouseDocument.parse(text); applyCommands(d, [c] as unknown as EditCommand[]); return d; };

let root: string, ha: FakeHa;
const env: Record<string, string | undefined> = {};
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'hs-view-photo-'));
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  for (const k of ['HOME_STUDIO_CONFIG', 'HA_URL', 'HA_TOKEN']) env[k] = process.env[k];
  delete process.env.HA_URL; delete process.env.HA_TOKEN;
  process.env.HOME_STUDIO_CONFIG = join(root, 'config');
  mkdirSync(process.env.HOME_STUDIO_CONFIG);
});
afterAll(() => {
  ha.stop();
  rmSync(root, { recursive: true, force: true });
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
let n = 0;
/** A folder with the house and its photos. */
function folder(text = HOUSE): { dir: string; file: string } {
  const dir = join(root, `h${++n}`), file = join(dir, 'house.yaml');
  mkdirSync(join(dir, 'views'), { recursive: true }); mkdirSync(join(dir, 'references'));
  writeFileSync(file, text); writeFileSync(join(dir, PHOTO), picture); writeFileSync(join(dir, `references/${NAME}-2.jpg`), picture);
  return { dir, file };
}
const leaks = (files: Iterable<[string, Uint8Array | string]>) => [...files].filter(([p, b]) => [NAME, 'ZZPIXELS'].some((w) => p.includes(w) || Buffer.from(b as Uint8Array).includes(w))).map(([p]) => p);

describe('the format', () => {
  test('a path stays in the folder and is a picture', () => {
    for (const ok of ['photos/south.jpg', 'a.PNG', 'x/y.webp', 'private/z.jpeg']) expect(viewPhotoProblem(ok)).toBeNull();
    for (const bad of ['/etc/a.jpg', '../a.jpg', 'a/../../b.jpg', 'https://x.example/a.jpg', 'data:image/png;base64,a.png', 'C:\\a.jpg', 'a.pdf', 'a.svg', './a.jpg', '', 3, 'map:esri/1/2/3/4/5']) {
      expect([bad, viewPhotoProblem(bad)]).toEqual([bad, expect.any(String)]);
      if (bad !== '') expect(() => loadHouse(`${BASE}views: [{id: a, camera: ${CAMERA}, photo: ${JSON.stringify(bad)}}]\n`)).toThrow(/photo/);
    }
  });
  test('the house opens with its photo missing, and what is built from never has it', async () => {
    const { house, problems } = loadHouse(HOUSE);
    expect(problems).toEqual([]);
    expect(house.views!.map((v) => v.id)).toEqual(['south', 'north', 'bare']);
    expect(JSON.stringify(house)).not.toContain(NAME);
    expect(viewPhotoFiles(parse(HOUSE))).toEqual([PHOTO, `references/${NAME}-2.jpg`]);
    const gone = inventory(parse(HOUSE), new Map()).assets.find((a) => a.path === PHOTO)!;
    expect(gone).toMatchObject({ status: 'missing', kind: 'other' });      // health and Files say so
  });
  test('view.add and view.set give, change and take away a photo; the rest of the file stays', () => {
    const d = run(BASE + 'views: # mine\n  - {id: a, camera: {position: [0, 0, 1], target: [1, 0, 1]}} # first\n', { op: 'view.set', view: 'a', photo: 'photos/a.jpg' });
    expect(d.toString()).toContain('photo: photos/a.jpg');
    expect(d.toString()).toContain('# first');
    expect(run(d.toString(), { op: 'view.set', view: 'a', photo: null }).raw().views[0]).toEqual({ id: 'a', camera: { position: [0, 0, 1], target: [1, 0, 1] } });
    expect(run(BASE, { op: 'view.add', name: 'B', camera: { position: [0, 0, 1], target: [1, 0, 1] }, photo: 'b.png' }).raw().views[0].photo).toBe('b.png');
    expect(() => run(d.toString(), { op: 'view.set', view: 'a', photo: '../a.jpg' })).toThrow(/inside the house's folder/);
  });
  test('the batch between two houses carries a photo', () => {
    const r = houseToBatch(BASE + VIEWS.replace(`    photo: ${PHOTO}   # last summer\n`, ''), HOUSE);
    expect(JSON.stringify(r)).toContain(PHOTO);
  });
});

describe('texts that leave', () => {
  test('without the photos, everything else as it was', () => {
    const out = withoutViewPhotos(HOUSE);
    expect(out).not.toContain(NAME);
    expect(out).toContain('views:   # where the photos were taken');
    expect(out).toContain(`    camera: ${CAMERA}\n    floor: all\n`);
    expect(out.startsWith(BASE)).toBe(true);
    expect(withoutViewPhotos(BASE)).toBe(BASE);
    expect(withViewPhotos(out, HOUSE)).toBe(HOUSE);
    const theirs = out.replace('From the south', 'South side'), back = parse(withViewPhotos(theirs, HOUSE)).views;
    expect(back.map((v: any) => [v.name, v.photo])).toEqual([['South side', PHOTO], [undefined, `references/${NAME}-2.jpg`], [undefined, undefined]]);
  });
  test('also where the file uses an anchor, or cannot be read', () => {
    const odd = `house: A\nfloors: []\nviews:\n  - &v {id: a, camera: ${CAMERA}, photo: ${PHOTO}}\n  - {<<: *v, id: b}\n  - *v\n`;
    expect(withoutViewPhotos(odd)).not.toContain(NAME);
    expect(withoutViewPhotos(`views:\n  - id: a\n    photo: ${PHOTO}\n  bad: [`)).not.toContain(NAME);
  });
});

describe('what leaves is without the photo and its name', () => {
  test('publish to a folder', async () => {
    const { file, dir } = folder(), d = await makeDraft(file);
    expect(leaks(d.files)).toEqual([]);
    expect(JSON.stringify(d.manifest)).not.toContain(NAME);
    expect(JSON.stringify(d.skipped ?? [])).not.toContain(NAME);
    expect(d.houseText).not.toContain(NAME);
    const t = parseTarget(`dir:${join(dir, 'out')}`);
    await applyPlan(t, d, planHash(await makePlan(t, d)));
    const all = [...new Bun.Glob('**/*').scanSync({ cwd: join(dir, 'out') })];
    expect(all.length).toBeGreaterThan(3);
    expect(leaks(all.map((p) => [p, readFileSync(join(dir, 'out', p))] as [string, Buffer]))).toEqual([]);
  });
  test('the model for other programs and the twin', async () => {
    const { house } = loadHouse(HOUSE), r = await build(house, { readFile: async () => { throw new Error('none'); }, register: null });
    expect(leaks([['house.glb', writeHouseGlb(r)], ['twin.json', JSON.stringify(r.twin)]])).toEqual([]);
  });
  test('the shared page', async () => {
    const { house } = loadHouse(HOUSE), m = await shareModel(house, { readFile: async () => { throw new Error('none'); } });
    expect(m.views).toHaveLength(3);
    expect(leaks([['data', JSON.stringify({ ...shareData(m), glb: '' })], ['glb', m.glb]])).toEqual([]);
  });
  test('the handbook, the owner\'s copy too', async () => {
    const { dir } = folder(), loaded = loadHouse(HOUSE, { dir });
    const b = await handbookBundle({ house: loaded.house, raw: loaded.document.raw(), sections: SECTION_IDS, date: '2026-01-01', copy: 'owner', records: {}, format: 'html', recode: async (x: Uint8Array) => x,
      readFile: async (p: string) => new Uint8Array(readFileSync(join(dir, p))) } as unknown as Parameters<typeof handbookBundle>[0]);
    expect(leaks([['handbook', b.bytes]])).toEqual([]);
    expect(JSON.stringify(b, (k, v) => (k === 'bytes' ? undefined : v))).not.toContain(NAME);
  });
  test('a chat: neither the file nor a word of it to the agent', async () => {
    const { dir } = folder(), to = join(root, 'chat'), copied = new Map<string, string>();
    mkdirSync(to);
    expect(await syncAssets(HOUSE, dir, to, copied)).toEqual([]);
    expect(copied.size).toBe(0);
    expect(readFileSync('src/app/agent-panel.ts', 'utf8')).toContain('text = withoutViewPhotos(whole)');      // the draft of a turn; test/browser/view-photo.ts sends one
  });
  test('an archive for someone else; one for oneself has it all', async () => {
    const alt = stringify({ name: 'wider', created: '2026-01-01T00:00:00Z', base: { revision: 'x', text: HOUSE }, text: HOUSE, ops: [{ op: 'view.set', view: 'bare', photo: `views/${NAME}-3.jpg` }] });
    const { dir, file } = folder();
    mkdirSync(join(dir, 'house.alts'));
    writeFileSync(join(dir, 'house.alts/wider.yaml'), alt);
    writeFileSync(join(dir, `views/${NAME}-3.jpg`), picture); writeFileSync(join(dir, `views/${NAME}-old.jpg`), picture);      // the last: no view names it any more
    const log = console.log, warn = console.warn;
    console.log = console.warn = () => {};
    try {
      expect(await runArchive('pack', [file, '--out', join(dir, 'other.hstudio')])).toBe(0);
      expect(await runArchive('pack', [file, '--private', '--out', join(dir, 'mine.hstudio')])).toBe(0);
    } finally { console.log = log; console.warn = warn; }
    const other = await unpackArchive(new Uint8Array(readFileSync(join(dir, 'other.hstudio')))), mine = await unpackArchive(new Uint8Array(readFileSync(join(dir, 'mine.hstudio'))));
    expect(leaks(other.files)).toEqual([]);
    expect(JSON.stringify(other.manifest)).not.toContain(NAME);
    expect([...other.files.keys()]).toContain('house.alts/wider.yaml');
    expect(parse(new TextDecoder().decode(other.files.get('house.yaml')!)).views).toHaveLength(3);
    expect([...mine.files.keys()].filter((p) => p.includes(NAME)).length).toBe(4);
    // the editor's Export, with a photo that is only in the page
    const source = { name: 'house.yaml', label: '', handle: null, held: { [PHOTO]: 'x.jpg' }, readFile: async (p: string) => new Uint8Array(readFileSync(join(dir, p))) };
    expect(leaks((await unpackArchive((await exportArchive(source, HOUSE)).bytes)).files)).toEqual([]);
    expect([...(await unpackArchive((await exportArchive(source, HOUSE, { who: 'me' })).bytes)).files.keys()].filter((p) => p.includes(NAME)).length).toBe(2);
  });
  test('the person\'s own copies keep it: this browser, and a project folder', async () => {
    const { dir } = folder(), source = { name: 'house.yaml', label: '', handle: null, readFile: async (p: string) => new Uint8Array(readFileSync(join(dir, p))) };
    expect(Object.keys((await filesOf(source, HOUSE)).files ?? {})).toContain(PHOTO);
    expect([...(await gatherProject(source, HOUSE)).assets.keys()]).toContain(PHOTO);
  });
  test('Home Assistant: the draft, its files and what is published; the photos stay here through a send, a fetch and a merge', async () => {
    expect(houseFileNames(parse(HOUSE))).toEqual(houseFileNames(parse(BASE)));
    expect(wantedFiles(parse(HOUSE))).toEqual(wantedFiles(parse(BASE)));
    const { file } = folder(), target = new HaTarget({ url: ha.url, token: FAKE_TOKEN }), o = { target };
    const local = () => readFileSync(file, 'utf8'), there = () => ha.studio.draft.text!;
    const clean = () => { expect(there()).not.toContain(NAME); expect(leaks(ha.studio.files)).toEqual([]); expect(JSON.stringify(ha.studio.draftFiles ?? {})).not.toContain(NAME); };
    expect((await draftPush(file, o)).done).toBe('saved');
    clean();
    expect(local()).toBe(HOUSE);
    expect((await draftStatus(file, o)).state).toBe('in-sync');
    expect((await haStatus(file, o)).state).toBe('draft-newer');      // than what is published: nothing is
    // another photo is no change that anyone has to send
    writeFileSync(file, local().replace(PHOTO, `views/${NAME}-b.jpg`));
    expect((await draftStatus(file, o)).state).toBe('in-sync');
    // published: house.yaml, the files kept with it, and all the rest
    const d = await makeDraft(file);
    await applyPlan(target, d, planHash(await makePlan(target, d)));
    const v = ha.studio.versions.get(ha.studio.active!.version)!;
    expect(leaks(v.files)).toEqual([]);
    expect(JSON.stringify(v.house_files ?? {})).not.toContain(NAME);
    expect((await haStatus(file, o)).state).toBe('in-step');
    // changed there, fetched here
    ha.studio.draft = { text: there().replace('From the south', 'South side'), revision: ha.studio.draft.revision + 1 };
    expect((await draftStatus(file, o)).state).toBe('ha-changed');
    expect((await draftPull(file, o)).done).toBe('written');
    expect(parse(local()).views[0]).toMatchObject({ name: 'South side', photo: `views/${NAME}-b.jpg` });
    expect((await draftStatus(file, o)).state).toBe('in-sync');
    // changed on both sides, combined
    ha.studio.draft = { text: there().replace('house: Picker test', 'house: Picked'), revision: ha.studio.draft.revision + 1 };
    writeFileSync(file, run(local(), { op: 'view.set', view: 'bare', name: 'Up high', photo: `views/${NAME}-c.jpg` }).toString());
    expect((await draftMerge(file, { ...o, write: true })).done).toBe('written');
    expect(parse(local()).views.map((x: any) => [x.name, x.photo])).toEqual([['South side', `views/${NAME}-b.jpg`], [undefined, `references/${NAME}-2.jpg`], ['Up high', `views/${NAME}-c.jpg`]]);
    expect(local()).toContain('house: Picked');
    expect((await draftPush(file, o)).done).toBe('saved');
    clean();
    expect(there()).toContain('Up high');
  }, 30_000);
});

describe('preview --compare, before any browser', () => {
  const view = (id: string, camera: object = {}) => ({ id, camera });
  test('says plainly what is wrong with the photo', async () => {
    const { dir } = folder(), raw = parse(HOUSE);
    expect((await photoOf(raw, view('south'), dir)).path).toBe(PHOTO);
    await expect(photoOf(raw, view('bare'), dir)).rejects.toThrow(/has no photo/);
    await expect(photoOf(raw, view('south', { ortho: 10 }), dir)).rejects.toThrow(/plan view/);
    rmSync(join(dir, PHOTO));
    await expect(photoOf(raw, view('south'), dir)).rejects.toThrow(/is missing: there is no views/);
    writeFileSync(join(dir, PHOTO), 'not a picture');
    await expect(photoOf(raw, view('south'), dir)).rejects.toThrow(/not a JPEG, PNG or WebP/);
    rmSync(join(dir, PHOTO));
    writeFileSync(join(root, 'outside.jpg'), picture);
    symlinkSync(join(root, 'outside.jpg'), join(dir, PHOTO));
    await expect(photoOf(raw, view('south'), dir)).rejects.toThrow(/leads out of the house's folder/);
  });
  test('refuses what does not go with it, and never writes over a file', async () => {
    const { dir, file } = folder(), out = join(dir, 'c.png');
    await expect(runPreview([file, '--compare', 'nope', '--out', out])).rejects.toThrow(/no saved view 'nope': south, north, bare/);
    await expect(runPreview([file, '--compare', 'south', '--marks', '--out', out])).rejects.toThrow(/takes no --marks/);
    await expect(runPreview([file, '--compare', 'south', '--out', join(dir, 'c.svg')])).rejects.toThrow(/\.png/);
    await expect(runPreview([file, '--blend', '--out', out])).rejects.toThrow(/--blend needs --compare/);
    await expect(runPreview([file, '--compare', 'south', '--states', 'x.yaml', '--out', out])).rejects.toThrow(/takes no --states/);
    writeFileSync(out, 'mine');
    await expect(runPreview([file, '--compare', 'south', '--out', out])).rejects.toThrow(/EEXIST/);
    expect(readFileSync(out, 'utf8')).toBe('mine');
    expect(existsSync(join(dir, 'house.yaml'))).toBe(true);
  });
});
