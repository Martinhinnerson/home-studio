// #398: a project folder opens its house and never reads private/; Open recent reopens it (and says so when it
// is gone or refused); a draft is offered back only over the text it started from; the version 1 draft database
// is upgraded without losing a draft; no list where the browser has no file handles.
// Folders are real handles from the browser's private file system; the picker hands one out by name.
// bun test/browser/recent.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
const manifest = (version = 1) => `format: home-studio-project\nversion: ${version}\nid: 0f0e-test\nname: Summer cottage\n`;
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map());
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const pickers = () => {
  const w = window as any;
  w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(sessionStorage.getItem('pick')!);
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (!p) return;
  p.queryPermission = async () => sessionStorage.getItem('deny') ? 'prompt' : 'granted';
  p.requestPermission = async () => sessionStorage.getItem('deny') ? 'denied' : 'granted';
};
const write = (page: Page, path: string, text: string) => page.evaluate(async ([path, text]) => {
  const parts = path!.split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(text!);
  await out.close();
}, [path, text]);
const db = (page: Page) => page.evaluate(() => new Promise<{ version: number; drafts: any[]; recent: any[] }>((resolve, reject) => {
  const open = indexedDB.open('home-studio');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const d = open.result, names = [...d.objectStoreNames];
    const all = (store: string) => new Promise<any[]>((done) => {
      if (!names.includes(store)) return done([]);
      const r = d.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => done(r.result.map((x: any) => ({ ...x, handle: undefined })));
    });
    void Promise.all([all('autosave'), all('recent')]).then(([drafts, recent]) => { d.close(); resolve({ version: d.version, drafts, recent }); });
  };
}));
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const ed = <T>(page: Page, f: (ed: any) => T) => page.evaluate(`(${f})((window).studio.ed)`) as Promise<Awaited<T>>;
const menu = async (page: Page, item: string) => { await page.click('#file-button'); await page.click(item); };
const opened = async (page: Page, label: string) => {
  await page.waitForFunction((l) => (window as any).studio.ed.source?.label === l && (window as any).studio.ed.ready, label);
};
const openFolder = async (page: Page, name: string) => {
  await page.evaluate((n) => sessionStorage.setItem('pick', n), name);
  await menu(page, '#open-folder');
};
const edit = (page: Page, name: string) => page.evaluate(async (name) => {
  const ed = (window as any).studio.ed;
  ed.edit((d: any) => d.set(['house'], name));
  await ed.drafts.flush();
}, name);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(pickers);
  // an empty page of the same origin, to use the browser's storage before the app does
  await ctx.route(server.url + 'blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));

  // a version 1 database with a draft, made before the app has run
  await page.goto(server.url + 'blank');
  await page.evaluate((text) => new Promise<void>((resolve) => {
    const open = indexedDB.open('home-studio', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('autosave');
    open.onsuccess = () => {
      const t = open.result.transaction('autosave', 'readwrite');
      t.objectStore('autosave').put({ id: 'old', text, name: 'house.yaml', label: 'An older draft', time: Date.now() - 86_400_000 }, 'old');
      t.oncomplete = () => { open.result.close(); resolve(); };
    };
  }), yaml.replace('Workshop', 'Older'));
  // another tab still holds version 1 for a moment: the upgrade waits, nothing is lost
  const holder = await ctx.newPage();
  await holder.goto(server.url + 'blank');
  await holder.evaluate(() => new Promise<void>((resolve) => {
    const open = indexedDB.open('home-studio', 1);
    open.onsuccess = () => { setTimeout(() => open.result.close(), 1500); resolve(); };
  }));
  await page.goto(String(server.url));
  await page.waitForFunction(() => /An older draft/.test(document.querySelector('#restore')?.textContent ?? ''));
  await holder.close();
  let stored = await db(page);
  assert.equal(stored.version, 2);
  assert.deepEqual(stored.drafts.map((d) => d.id), ['old'], 'the old draft survives the upgrade');
  assert.equal(await page.locator('#start-recent *').count(), 0, 'no empty list');
  await page.click('#file-button');
  assert.equal(await page.locator('#menu-recent *').count(), 0, 'no empty menu');
  await page.keyboard.press('Escape');

  await write(page, 'Cottage.hstudio/project.yaml', manifest());
  await write(page, 'Cottage.hstudio/house.yaml', yaml);
  await write(page, 'Cottage.hstudio/private/records.yaml', 'secret: 1\n');
  await write(page, 'Cottage.hstudio/assets/models/a.glb', 'x');
  await write(page, 'plain/house.yaml', yaml.replace('Workshop', 'Plain'));
  await write(page, 'newer/project.yaml', manifest(9));
  await write(page, 'newer/house.yaml', yaml);

  // a project folder
  await openFolder(page, 'Cottage.hstudio');
  await ready(page);
  const source = await page.evaluate(async () => {
    const s = (window as any).studio.ed.source;
    const read = (p: string) => s.readFile(p).then(() => 'read', () => 'refused');
    return { label: s.label, id: s.project.id, name: s.project.name, list: (await s.list()).sort(),
      private: await read('private/records.yaml'), upper: await read('./Private/records.yaml'), asset: await read('assets/models/a.glb'),
      write: await s.writeFile('history/x.yaml', new Uint8Array()).then(() => 'written', () => 'refused') };
  });
  assert.deepEqual(source, { label: 'Summer cottage', id: '0f0e-test', name: 'Summer cottage', list: ['assets/models/a.glb', 'house.yaml'], private: 'refused', upper: 'refused', asset: 'read', write: 'refused' });
  assert.equal(await page.locator('#draft-offer').count(), 0, 'a version 1 draft is never offered by itself');

  // a newer manifest says so and leaves the open house alone
  await openFolder(page, 'newer');
  const told = page.locator('dialog[data-file-problem]');
  await told.waitFor();
  assert.match(await told.innerText(), /The file was not opened[\s\S]*newer was made with a newer Home Studio/);
  assert.equal(await told.locator('p.detail').count(), 0, 'it is said in the sentence itself');
  await told.locator('[data-ask=cancel]').click();
  await told.waitFor({ state: 'detached' });
  assert.equal(await ed(page, (e) => e.source.label), 'Summer cottage');

  // a plain folder works as before
  await openFolder(page, 'plain');
  await opened(page, 'plain/house.yaml');
  assert.equal(await ed(page, (e) => e.source.label), 'plain/house.yaml');

  // back to the project: an edit, then the page goes away with the draft
  await openFolder(page, 'Cottage.hstudio');
  await opened(page, 'Summer cottage');
  await edit(page, 'Edited');
  stored = await db(page);
  const draft = stored.drafts.find((d) => d.projectId);
  assert.deepEqual({ id: draft.projectId, house: draft.house, base: typeof draft.base }, { id: '0f0e-test', house: 'house.yaml', base: 'string' });
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' })));      // the camera is noted shortly after input
  await page.waitForFunction(() => Object.keys(localStorage).includes('home-studio:camera:project:0f0e-test'));

  // reload: the start screen lists the folders, newest first
  page.once('dialog', (d) => void d.accept());       // beforeunload
  await page.goto(page.url().split('?')[0]!);
  await page.waitForSelector('#start-recent .recent-item');
  assert.deepEqual(await page.locator('#start-recent .recent-item .menu-label').allTextContents(), ['Summer cottage', 'house.yaml']);
  await shot(page, 'start-recent');
  await page.click('#start-recent .recent-item');
  await page.waitForSelector('#draft-offer');
  await ready(page);
  assert.equal(await ed(page, (e) => e.raw.house), 'Workshop', 'nothing is restored by itself');
  await shot(page, 'draft-offer');
  await page.click('#draft-offer button:not(.primary)');
  assert.equal(await page.locator('#draft-offer').count(), 0);
  assert.equal((await db(page)).drafts.some((d) => d.projectId), true, 'an ignored draft is kept');

  // the File menu, by keyboard: unfold, then choose
  await page.focus('#file-button');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#menu-recent-toggle');
  await page.focus('#menu-recent-toggle');
  await page.keyboard.press('Enter');
  assert.equal(await page.getAttribute('#menu-recent-toggle', 'aria-expanded'), 'true');
  await shot(page, 'file-menu');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#draft-offer');
  await ready(page);
  await page.click('#draft-offer .primary');
  await page.waitForFunction(() => (window as any).studio.ed.raw.house === 'Edited');
  await ready(page);
  assert.equal(await ed(page, (e) => e.dirty && !!e.source.handle && e.source.project.id), '0f0e-test', 'the draft goes back over its own file');

  // saving writes the project's house file and clears the draft
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  await ed(page, (e) => e.drafts.flush());
  const saved = await page.evaluate(async () => (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Cottage.hstudio')).getFileHandle('house.yaml')).getFile()).text());
  assert.match(saved, /^# a comment that must survive\nhouse: Edited/);
  assert.equal((await db(page)).drafts.some((d) => d.projectId), false);

  // a draft made on another version of the file is not offered, and stays in the list
  await edit(page, 'Unsaved');
  await write(page, 'Cottage.hstudio/house.yaml', saved.replace('Edited', 'Changed elsewhere'));
  await answerAsks(page);                            // discard the changes to this house
  await openFolder(page, 'Cottage.hstudio');
  await page.waitForFunction(() => (window as any).studio.ed.raw.house === 'Changed elsewhere');
  await ready(page);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#draft-offer').count(), 0);
  await page.click('#file-button');
  await page.waitForFunction(() => /Summer cottage/.test(document.querySelector('#menu-drafts')?.textContent ?? ''));
  await page.keyboard.press('Escape');

  // refused: said so, and offered off the list only if the person wants
  const names = async () => (await db(page)).recent.sort((a, b) => b.opened - a.opened).map((r) => r.name);
  const fromMenu = async (name: string) => {
    await page.click('#file-button');
    await page.click('#menu-recent-toggle');
    await page.click(`#menu-recent .recent-item:has-text("${name}")`);
  };
  await openFolder(page, 'plain');
  await opened(page, 'plain/house.yaml');
  await page.evaluate(() => sessionStorage.setItem('deny', '1'));
  await fromMenu('Summer cottage');
  await page.waitForSelector('.recent-missing');
  assert.match((await page.textContent('.recent-missing'))!, /not given access/);
  await page.click('.recent-missing button:has-text("Keep it")');
  assert.equal((await names()).length, 2);
  await page.evaluate(() => sessionStorage.removeItem('deny'));

  // gone
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('Cottage.hstudio', { recursive: true }));
  await fromMenu('Summer cottage');
  await page.waitForSelector('.recent-missing');
  assert.match((await page.textContent('.recent-missing'))!, /moved, renamed or deleted/);
  await shot(page, 'gone');
  await page.click('.recent-missing button:has-text("Remove from list")');
  await page.waitForFunction(() => !document.querySelector('.recent-missing'));
  assert.deepEqual(await names(), ['house.yaml']);

  // phone width, dark
  await page.evaluate(() => localStorage.setItem('home-studio:theme', 'dark'));
  await page.setViewportSize({ width: 375, height: 760 });
  await write(page, 'Cottage.hstudio/project.yaml', manifest());
  await write(page, 'Cottage.hstudio/house.yaml', yaml);
  await openFolder(page, 'Cottage.hstudio');
  await opened(page, 'Summer cottage');
  await edit(page, 'On the phone');
  page.once('dialog', (d) => void d.accept());
  await page.goto(page.url().split('?')[0]!);
  await page.waitForSelector('#start-recent .recent-item');
  assert.equal(await page.locator('#start-recent .recent-item .menu-label').first().textContent(), 'Summer cottage');
  await shot(page, 'phone-dark-start');
  await page.click('#start-recent .recent-item');
  await page.waitForSelector('#draft-offer');
  await ready(page);
  await shot(page, 'phone-dark-offer');
  const box = (await page.locator('#draft-offer').boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 375, 'the offer fits the phone');
  assert.ok(box.height <= 56, `the offer is one row on a phone, not ${box.height} px (#610)`);
  assert.ok(box.y + box.height <= (await page.locator('#viewport').boundingBox())!.y + 1, 'the offer covers none of the view');
  await page.click('#draft-offer button:not(.primary)');
  await page.click('#file-button');
  await page.click('#menu-recent-toggle');
  await shot(page, 'phone-dark-menu');
  await page.click('#menu-recent .recent-clear');
  await page.waitForFunction(() => !document.querySelector('#start-recent *'));
  assert.deepEqual((await db(page)).recent, []);
  await ctx.close();

  // no file handles (Safari, Firefox): no list at all, the rest works
  const safari = await browser.newContext();
  await safari.addInitScript(() => { delete (window as any).showOpenFilePicker; delete (window as any).showSaveFilePicker; delete (window as any).showDirectoryPicker; });
  const other = await safari.newPage();
  other.on('pageerror', e => errors.push(e.message));
  await other.goto(String(server.url));
  await other.click('#file-button');
  assert.equal(await other.locator('#menu-recent *, #start-recent *').count(), 0);
  assert.deepEqual(errors, []);
  console.log('recent: ok');
} finally {
  await browser.close();
  server.stop(true);
}
