// #821: loading the page again keeps the house open: a folder, a single file, a project, a house of the local server, an
// example, one kept in the browser, an archive and a new house; with unsaved edits, the level and the view. Two tabs keep
// their own. A permission that has lapsed is not asked for without a click. A file changed meanwhile offers to combine.
// A house that fails twice gives the start page. Real page.reload()s. Pickers are stand-ins that give real handles from
// the browser's private file system; permission is a switch in localStorage, as in save-home.ts.
// bun test/browser/tab-reload.ts [part of a name]
import { strict as assert } from 'node:assert';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveAlt } from '../../src/cli/alt.ts';
import { revisionOf } from '../../src/core/sha256.ts';
import { packArchive } from '../../src/io/archive.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(300_000);
const only = process.argv[2] ?? '';
const root = mkdtempSync(join(tmpdir(), 'hs-tab-')), mine = join(root, 'cabin'), fixture = join(import.meta.dir, '../fixtures/editor');
track(() => rmSync(root, { recursive: true, force: true }));
cpSync(fixture, mine, { recursive: true });
const yaml = '# a comment that must survive\n' + readFileSync(join(fixture, 'house.yaml'), 'utf8');
const cabin = readFileSync(join(mine, 'house.yaml'), 'utf8');
await saveAlt(join(mine, 'house.yaml'), { name: 'renamed', created: '2026-01-01T10:00:00Z', base: { revision: revisionOf(cabin), text: cabin }, text: cabin.replace(/^house: .*$/m, 'house: Another name') });
const server = serveEditor(() => new Map([['sample', fixture], ['cabin', mine]]), 0, true, undefined, false, { writable: [mine] });
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const pickers = () => {
  const w = window as any, ls = localStorage;
  const top = () => navigator.storage.getDirectory();
  w.showDirectoryPicker = async () => (await top()).getDirectoryHandle(ls.getItem('pick')!);
  w.showOpenFilePicker = async () => [await (await (await top()).getDirectoryHandle(ls.getItem('pick')!)).getFileHandle('house.yaml')];
  w.showSaveFilePicker = async () => { ls.setItem('saveAs', '1'); throw new DOMException('', 'AbortError'); };
  const p = w.FileSystemHandle.prototype;
  p.queryPermission = async () => ls.getItem('perm') ?? 'granted';
  p.requestPermission = async () => { ls.setItem('asked', String(Number(ls.getItem('asked') ?? 0) + 1)); ls.setItem('perm', 'granted'); return 'granted'; };
};
const noPickers = () => { for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k]; };
const write = (page: Page, dir: string, name: string, text: string) => page.evaluate(async ([dir, name, text]) => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir!, { create: true });
  const out = await (await d.getFileHandle(name!, { create: true })).createWritable();
  await out.write(text!);
  await out.close();
}, [dir, name, text]);
const disk = (page: Page, dir: string) => page.evaluate(async (dir) => (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle(dir)).getFileHandle('house.yaml')).getFile()).text(), dir);
const set = (page: Page, k: string, v: string) => page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [k, v]);
const get = (page: Page, k: string) => page.evaluate((k) => localStorage.getItem(k), k);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.source && (window as any).studio.ed.ready);
const reload = async (page: Page) => { await page.reload(); await ready(page); };
const says = (page: Page, words: RegExp) => page.waitForFunction((w) => new RegExp(w).test(document.querySelector('#house-name .home-words')?.textContent ?? ''), words.source, { timeout: 15000 })
  .catch(async () => { throw new Error(`${words}: it says "${await page.locator('#house-name .home-words').textContent()}"`); });
const rename = (page: Page, name: string) => page.evaluate((name) => { (window as any).studio.ed.edit((d: any) => d.set(['house'], name)); }, name);
const kept = (page: Page) => page.evaluate(() => (window as any).studio.ed.drafts.flush());
const house = (page: Page) => page.evaluate(() => { const { ed } = (window as any).studio; return { name: ed.raw.house as string, dirty: ed.dirty as boolean, handle: !!ed.source.handle }; });
const saved = (page: Page) => page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.dirty && !ed.saving; });
const save = async (page: Page) => { await page.keyboard.press('Control+s'); await saved(page); };
const started = (page: Page) => page.locator('#new-house').waitFor();
const openFolder = async (page: Page) => {
  const was = await page.evaluate(() => (window as any).studio.ed.session as number);
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction((was) => (window as any).studio.ed.session !== was, was);
  await ready(page);
};
/** What the tab and the address hold: never a name or a path. */
const quiet = async (page: Page, ...names: string[]) => {
  const all = await page.evaluate(() => JSON.stringify([location.href, history.state, ...Object.entries(sessionStorage).filter(([k]) => k === 'home-studio:tab')]));
  for (const n of names) assert.ok(!all.includes(n), `${n} is in ${all}`);
};

let ran = 0;
async function part(name: string, run: (page: Page) => Promise<void>, o: { pickers?: boolean } = {}): Promise<void> {
  if (!name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await context.addInitScript(o.pickers === false ? noPickers : pickers);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => void d.accept());
  await answerAsks(page);
  await page.goto(String(server.url));
  await started(page);
  await set(page, 'pick', 'Cottage');
  if (o.pickers !== false) await write(page, 'Cottage', 'house.yaml', yaml);
  try { await run(page); } catch (e) { throw new Error(`${name}: ${(e as Error).message}`, { cause: e }); }
  assert.deepEqual(errors, [], name);
  await context.close();
  ran++;
  console.log(`${name}: ok`);
}

try {
  await part('folder: saved, edited, level and view', async (page) => {
    await openFolder(page);
    await reload(page);
    await says(page, /^Saved to house\.yaml in Cottage/);
    assert.equal(await page.locator('#home-offer').count(), 0);
    await quiet(page, 'Cottage', 'house.yaml');
    await page.click('#views [data-view=plan]');
    await rename(page, 'Edited');
    await kept(page);
    await reload(page);
    assert.deepEqual(await house(page), { name: 'Edited', dirty: true, handle: true });
    await says(page, /^Changes not saved yet/);
    assert.equal(await page.evaluate(() => (window as any).studio.vp.mode), 'plan');
    assert.equal(await disk(page, 'Cottage'), yaml, 'nothing was written by itself');
    await save(page);
    assert.match(await disk(page, 'Cottage'), /# a comment that must survive[\s\S]*house: Edited/);
    await reload(page);
    assert.deepEqual(await house(page), { name: 'Edited', dirty: false, handle: true });
    assert.equal(await page.locator('#disk-offer, #draft-offer').count(), 0);
  });

  await part('reloaded at once after an edit', async (page) => {
    await openFolder(page);
    await rename(page, 'Quick');
    await reload(page);
    assert.deepEqual(await house(page), { name: 'Quick', dirty: true, handle: true });
  });

  await part('single file and project', async (page) => {
    await page.keyboard.press('Control+o');
    await ready(page);
    await reload(page);
    await says(page, /^Saved to house\.yaml$|^Saved to house\.yaml ·/);
    await write(page, 'Project', 'project.yaml', 'format: home-studio-project\nversion: 1\nid: p-1\nname: Lake\n');
    await write(page, 'Project', 'house.yaml', yaml);
    await set(page, 'pick', 'Project');
    await openFolder(page);
    await rename(page, 'In the project');
    await kept(page);
    await reload(page);
    await save(page);
    assert.match(await disk(page, 'Project'), /house: In the project/);
    assert.equal(await disk(page, 'Cottage'), yaml);
  });

  await part('permission lapsed', async (page) => {
    await openFolder(page);
    await page.waitForFunction(() => /"recent"/.test(sessionStorage.getItem('home-studio:tab') ?? ''));
    await set(page, 'perm', 'prompt');
    await reload(page);
    await says(page, /^Not connected to its file/);
    assert.equal((await house(page)).dirty, false);
    assert.equal(await get(page, 'asked'), null, 'no question without a click');
    assert.doesNotMatch(await page.locator('#home-offer').innerText(), /kept as a draft/);
    await rename(page, 'While away');
    await kept(page);
    await reload(page);
    await says(page, /^Not connected to its file/);
    assert.equal((await house(page)).name, 'While away');
    assert.equal(await get(page, 'asked'), null);
    await page.locator('#home-offer .primary').click();
    await says(page, /^Changes not saved yet/);
    assert.equal(await get(page, 'asked'), '1');
    await save(page);
    assert.match(await disk(page, 'Cottage'), /house: While away/);
    await reload(page);
    await says(page, /^Saved to house\.yaml in Cottage/);
  });

  await part('changed by something else meanwhile', async (page) => {
    await openFolder(page);
    await rename(page, 'Mine');
    await kept(page);
    const other = yaml.replace(/^floors:/m, 'note_by_other: 1\nfloors:');
    await write(page, 'Cottage', 'house.yaml', other);
    await reload(page);
    await page.locator('#disk-offer').waitFor();
    assert.equal(await disk(page, 'Cottage'), other);
    assert.deepEqual(await house(page), { name: 'Mine', dirty: true, handle: true });
  });

  await part('file gone', async (page) => {
    await openFolder(page);
    await page.waitForFunction(() => /"recent"/.test(sessionStorage.getItem('home-studio:tab') ?? ''));
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('Cottage', { recursive: true }));
    await reload(page);
    await says(page, /^Not connected to its file/);
  });

  await part('two tabs, a new tab and the start page', async (page) => {
    await openFolder(page);
    await write(page, 'Second', 'house.yaml', yaml.replace(/^house: .*$/m, 'house: Second'));
    const other = await page.context().newPage();
    await other.goto(String(server.url));
    await started(other);
    assert.equal(await other.evaluate(() => !!(window as any).studio.ed.doc), false, 'a new tab starts on the start page');
    await set(other, 'pick', 'Second');
    await openFolder(other);
    await rename(other, 'Second edited');
    await kept(other);
    await reload(page);
    await reload(other);
    await says(page, /in Cottage/);
    assert.equal((await house(other)).name, 'Second edited');
    assert.equal((await house(page)).dirty, false);
    // the start page forgets it, and keeps the draft
    await other.click('#file-button');
    await Promise.all([other.waitForEvent('load'), other.click('#menu-start')]);
    await other.locator('#restore [data-act=restore]').first().waitFor();
    await other.reload();
    await started(other);
    assert.equal(await other.evaluate(() => !!(window as any).studio.ed.doc), false);
    // so does the bare address
    await page.goto(String(server.url));
    await started(page);
    assert.equal(await page.evaluate(() => !!(window as any).studio.ed.doc), false);
  });

  await part('the alternative on show', async (page) => {
    await page.goto(`${server.url}?example=cabin`);
    await ready(page);
    await page.click('#panel-tabs [data-tab=house]');
    if (!await page.locator('#properties .this-house .alts[open]').count()) await page.click('#alts-heading');
    await page.click('#properties .alts [data-act=show]');
    await page.locator('#alternative-shown').waitFor();
    await reload(page);
    await page.locator('#alternative-shown', { hasText: 'renamed' }).waitFor();
    assert.equal((await house(page)).dirty, false, 'only shown');
    assert.equal(readFileSync(join(mine, 'house.yaml'), 'utf8'), cabin);
  });

  await part('a copy of a tab has a draft of its own', async (page) => {
    await openFolder(page);
    await rename(page, 'First tab');
    await kept(page);
    const note = await page.evaluate(() => sessionStorage.getItem('home-studio:tab')!);
    const other = await page.context().newPage();
    other.on('dialog', (d) => void d.accept());
    await other.goto(String(server.url));
    await started(other);
    await other.evaluate((note) => sessionStorage.setItem('home-studio:tab', note), note);      // as the browser copies it
    await reload(other);
    assert.equal((await house(other)).name, 'First tab');
    await rename(other, 'Second tab');
    await kept(other);
    await reload(page);
    await reload(other);
    assert.deepEqual([(await house(page)).name, (await house(other)).name], ['First tab', 'Second tab']);
  });

  await part('a house of the server and an example: the address', async (page) => {
    await page.click('#start-examples [data-example=cabin]');
    await ready(page);
    assert.equal(new URL(page.url()).search, '?example=cabin');
    await rename(page, 'Cabin edited');
    await kept(page);
    await reload(page);
    assert.deepEqual(await house(page), { name: 'Cabin edited', dirty: true, handle: true });
    await save(page);
    assert.match(readFileSync(join(mine, 'house.yaml'), 'utf8'), /house: Cabin edited/);
    await reload(page);
    await says(page, /^Saved to house\.yaml in cabin/);
    await page.click('#file-button');
    await page.click('#examples [data-example=sample]');
    await page.waitForFunction(() => location.search === '?example=sample');
    await rename(page, 'Sample edited');
    await kept(page);
    await reload(page);
    assert.deepEqual(await house(page), { name: 'Sample edited', dirty: true, handle: false });
    await says(page, /^Not saved anywhere yet/);
    // opening a house of one's own takes the example out of the address
    await openFolder(page);
    await page.waitForFunction(() => location.search === '');
    await page.waitForFunction(() => /"recent"/.test(sessionStorage.getItem('home-studio:tab') ?? ''));
    await reload(page);
    await says(page, /in Cottage/);
  });

  await part('a new house, and an archive with a file of its own', async (page) => {
    await page.click('#new-house');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.waitForFunction(() => !!(window as any).studio.ed.doc);
    const name = (await house(page)).name;
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction(() => !!(window as any).studio?.ed.doc);
    assert.equal((await house(page)).name, name);
    await says(page, /^Not saved anywhere yet/);
    const { bytes } = await packArchive({ house: 'house.yaml', files: new Map([['house.yaml', new TextEncoder().encode(yaml)], ['references/plan.png', new Uint8Array([1, 2, 3])]]) });
    await page.evaluate(async (b) => {
      const { ed } = (window as any).studio;
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Cottage');
      const out = await (await d.getFileHandle('a.hstudio', { create: true })).createWritable();
      await out.write(new Uint8Array(b)); await out.close();
      (window as any).showOpenFilePicker = async () => [await d.getFileHandle('a.hstudio')];
      void ed;
    }, [...bytes]);
    await page.click('#file-button');
    await page.click('#open-archive');
    await page.waitForFunction(() => (window as any).studio.ed.source.label === 'a.hstudio');
    await ready(page);
    const file = () => page.evaluate(async () => [...await (window as any).studio.ed.source.readFile('references/plan.png')]);
    await page.waitForTimeout(500);
    await reload(page);
    assert.deepEqual(await file(), [1, 2, 3]);
    await rename(page, 'From an archive');
    await kept(page);
    await reload(page);
    assert.deepEqual(await house(page), { name: 'From an archive', dirty: true, handle: false });
    assert.deepEqual(await file(), [1, 2, 3], 'the archive’s own files came along');
    await page.goto(String(server.url));
    await page.locator('#restore [data-act=restore]').first().waitFor();
    assert.equal(await page.locator('#restore [data-act=restore]').count(), 1, 'the copy kept for the tab is no draft');
  });

  await part('kept in this browser', async (page) => {
    await page.click('#start-examples [data-example=sample]');
    await ready(page);
    await rename(page, 'Kept');
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !!(window as any).studio.ed.source.kept);
    assert.equal(new URL(page.url()).search, '');
    await reload(page);
    await says(page, /^Only in this browser/);
    await rename(page, 'Kept, edited');
    await kept(page);
    await reload(page);
    assert.equal((await house(page)).name, 'Kept, edited');
    await says(page, /^Changes not saved yet/);
  }, { pickers: false });

  await part('the start page does not flash by', async (page) => {
    // every frame: is the start page seen while no house is open yet
    await page.addInitScript(() => {
      const w = window as any; w.startFrames = 0; w.startAt = [];
      const look = () => {
        const e = document.getElementById('empty');
        if (e?.checkVisibility({ visibilityProperty: true })) { w.startFrames++; w.startAt.push(Math.round(performance.now())); }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const frames = () => page.evaluate(() => (window as any).startFrames as number);
    await openFolder(page);
    await page.waitForFunction(() => /"recent"/.test(sessionStorage.getItem('home-studio:tab') ?? ''));
    await reload(page);
    assert.equal(await frames(), 0, 'a folder opened again');
    await page.goto(new URL('?example=cabin', server.url).href);
    await ready(page);
    assert.equal(await frames(), 0, 'an address with a house');
    // the house is long in coming: nobody waits in front of nothing
    await page.route('**/examples/cabin/house.yaml', async (r) => { await new Promise((f) => setTimeout(f, 3500)); await r.continue(); });
    await page.goto(new URL('?example=cabin', server.url).href + '&view=plan');
    await started(page);
    assert.equal(await page.evaluate(() => !!(window as any).studio.ed.doc), false);
    await ready(page);
    // no house to come: at once
    await page.goto(String(server.url));
    await started(page);
    assert.ok((await page.evaluate(() => (window as any).startAt[0] as number)) < 3000);
  });

  await part('a house that fails to open', async (page) => {
    await openFolder(page);
    await page.waitForFunction(() => /"recent"/.test(sessionStorage.getItem('home-studio:tab') ?? ''));
    await write(page, 'Cottage', 'house.yaml', 'house: [broken\n');
    for (const _ of [1, 2]) {
      await page.reload();
      await page.locator('dialog[data-file-problem]').waitFor();
    }
    await page.reload();
    await started(page);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('dialog[data-file-problem]').count(), 0);
    assert.equal(await page.evaluate(() => !!(window as any).studio.ed.doc), false);
  });

  await part('a house that takes the page down', async (page) => {
    await openFolder(page);
    await rename(page, 'Kept as a draft');
    await kept(page);
    await page.evaluate(() => { addEventListener('pagehide', (e) => { const k = 'home-studio:tab', v = JSON.parse(sessionStorage.getItem(k)!); sessionStorage.setItem(k, JSON.stringify({ ...v, tries: 2 })); }); });
    await page.reload();
    await page.locator('dialog[data-file-problem]', { hasText: 'failed to open twice' }).waitFor();
    assert.equal(await page.evaluate(() => !!(window as any).studio.ed.doc), false);
    assert.equal(await page.locator('#restore [data-act=restore]').count(), 1, 'the draft is still there');
  });
  assert.ok(ran, 'no such part');
  console.log('tab reload: ok');
} finally { await browser.close(); server.stop(true); }
