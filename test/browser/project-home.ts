// #305: the start screen. A first visit looks as before; projects get cards with a plan drawn here, pins, removal
// with undo and a way back to a moved folder; unsaved drafts are looked at before choosing; missing models are said
// and the house opens without them or with its folder chosen again; earlier versions open from a card.
// Folders are real handles from the browser's private file system; the picker hands one out by name.
// bun test/browser/project-home.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(200_000);
const root = join(import.meta.dir, '../..');
const yaml = '# a comment that must survive\n' + readFileSync(join(root, 'test/fixtures/editor/house.yaml'), 'utf8');
const named = (name: string) => yaml.replace(/^house: .*$/m, `house: ${name}`);
const withModel = named('Boathouse').replace('{id: cabinet, type: box, name: Cabinet,', '{id: boat, type: import, model: models/boat.glb, at: [1, 1]}\n      - {id: cabinet, type: box, name: Cabinet,');
assert.notEqual(withModel, named('Boathouse'));
const glb = readFileSync(join(root, 'library/models/armchair-oak/model.glb')).toString('base64');
const example = mkdtempSync(join(tmpdir(), 'home-example-'));
writeFileSync(join(example, 'house.yaml'), named('Example'));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['small', example]]));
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
const write = (page: Page, path: string, text: string, base64 = false) => page.evaluate(async ([path, text, base64]) => {
  const parts = (path as string).split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(base64 ? Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)) : text as string);
  await out.close();
}, [path, text, base64] as const);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const openFolder = async (page: Page, name: string, house: string) => {
  const session = await page.evaluate((n) => { sessionStorage.setItem('pick', n); return (window as any).studio.ed.session as number; }, name);
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction(([h, was]) => { const ed = (window as any).studio.ed; return ed.session !== was && ed.raw?.house === h && ed.source?.dir; }, [house, session] as const);
};
const stored = (page: Page) => page.evaluate(() => new Promise<{ drafts: any[]; recent: any[] }>((resolve, reject) => {
  const open = indexedDB.open('home-studio');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const d = open.result;
    const all = (store: string) => new Promise<any[]>((done) => {
      const r = d.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => done(r.result.map((x: any) => ({ ...x, handle: undefined })));
    });
    void Promise.all([all('autosave'), all('recent')]).then(([drafts, recent]) => { d.close(); resolve({ drafts, recent }); });
  };
}));
const reload = async (page: Page) => {
  const leave = (d: { accept(): Promise<void> }) => void d.accept();       // beforeunload, when there are unsaved edits
  page.on('dialog', leave);
  await page.goto(page.url().split('?')[0]!);
  page.off('dialog', leave);
  await page.waitForSelector('#new-house');
};
const names = (page: Page) => page.locator('#start-recent .project-card .menu-label').allTextContents();
const cardOf = (name: string) => `#start-recent .project-card:has(.menu-label:text-is("${name}"))`;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const phone = async (page: Page, name: string) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = await page.evaluate(() => [...document.querySelectorAll('#empty .start-card *, #missing-files *')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > 391); }).map((e) => e.outerHTML.slice(0, 80)));
  assert.deepEqual(wide, [], `${name}: nothing outside 390 px`);
  await shot(page, `${name}-390`);
  await page.setViewportSize({ width: 1280, height: 860 });
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(pickers);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(String(server.url));
  await page.waitForSelector('#start-examples [data-example]');

  // a first visit: nothing new on the start screen
  // (an example's plan may already be drawn from its own file, #715: that is not new)
  assert.equal(await page.locator('#start-recent *, #restore *').count(), 0);
  await shot(page, 'empty');
  await phone(page, 'empty');

  await write(page, 'Cabin.hstudio/project.yaml', 'format: home-studio-project\nversion: 1\nid: cabin-1\nname: Cabin\n');
  await write(page, 'Cabin.hstudio/house.yaml', named('Cabin'));
  await write(page, 'shed/house.yaml', named('Shed'));
  await write(page, 'boat/house.yaml', withModel);

  // an example once opened has a picture, and only then
  await page.click('#start-examples [data-example=small]');
  await ready(page);
  await page.waitForFunction(() => localStorage.getItem('home-studio:example-picture:small'));
  await openFolder(page, 'Cabin.hstudio', 'Cabin');
  await ready(page);
  await openFolder(page, 'shed', 'Shed');
  await ready(page);
  assert.equal(await page.locator('#missing-files').count(), 0);

  // a house with a missing model says so, and can be shown without it
  await openFolder(page, 'boat', 'Boathouse');
  await page.waitForSelector('#missing-files');
  assert.match((await page.textContent('#missing-files'))!, /1 file this house uses cannot be found.*models\/boat\.glb/);
  await shot(page, 'missing-files');
  await phone(page, 'missing-files');
  await page.click('#missing-files button:has-text("Show without the missing models")');
  await ready(page);
  assert.match((await page.textContent('#missing-files'))!, /house file is not changed/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), false);
  // the model is put where it belongs: choosing the folder again reads it and the bar goes
  await openFolder(page, 'boat', 'Boathouse');
  await page.waitForSelector('#missing-files');
  await write(page, 'boat/models/boat.glb', glb, true);
  await page.click('#missing-files button:has-text("Choose the house")');
  await page.waitForFunction(() => !document.querySelector('#missing-files'));
  await ready(page);

  // saving draws the card's picture again
  await openFolder(page, 'Cabin.hstudio', 'Cabin');
  await ready(page);
  await page.waitForTimeout(300);
  const before = (await stored(page)).recent.find((r) => r.name === 'Cabin')!;
  assert.match(before.picture, /^<svg/);
  assert.equal(before.projectId, 'cabin-1');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [2, 1.5])));
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  await page.waitForTimeout(300);
  const after = (await stored(page)).recent.find((r) => r.name === 'Cabin')!;
  assert.notEqual(after.picture, before.picture);
  assert.equal(after.opened, before.opened);

  // cards, newest first, with pictures; a pin moves one first and stays through a reload
  await reload(page);
  await page.waitForSelector('#start-recent .project-card');
  assert.deepEqual(await names(page), ['Cabin', 'house.yaml', 'house.yaml']);
  assert.equal(await page.locator('#start-recent .card-picture img').count(), 3);
  assert.equal(await page.locator('#start-examples img').count(), 1);
  assert.match((await page.textContent(cardOf('Cabin')))!, /Folder Cabin\.hstudio.*Opened /);
  const shed = '#start-recent .project-card:has-text("Folder shed")';
  await page.focus(`${shed} .card-pin`);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Folder shed/.test(document.querySelector('#start-recent .project-card')!.textContent!));
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-pressed')), 'true', 'the focus stays on the pin');
  await reload(page);
  await page.waitForSelector('#start-recent .project-card');
  assert.match((await page.textContent('#start-recent .project-card'))!, /Folder shed/);
  await shot(page, 'recents');
  await phone(page, 'recents');

  // removing takes it off the list only, and can be undone
  await page.click(`${cardOf('Cabin')} .card-remove`);
  await page.waitForSelector('.recent-notice button');
  assert.match((await page.textContent('.recent-notice'))!, /Removed Cabin from the list\. No file was deleted\./);
  assert.equal((await stored(page)).recent.length, 2);
  await page.keyboard.press('Enter');      // Undo has the focus
  await page.waitForFunction(() => document.querySelectorAll('#start-recent .project-card').length === 3);
  // clearing keeps the pinned one
  await page.click('#start-recent .recent-clear');
  await page.waitForFunction(() => document.querySelectorAll('#start-recent .project-card').length === 1);
  await page.click('.recent-notice button');
  await page.waitForFunction(() => document.querySelectorAll('#start-recent .project-card').length === 3);

  // earlier versions from a card, without opening the project
  await page.click(`${cardOf('Cabin')} .card-versions`);
  await page.waitForSelector('.versions-dialog .ver-list button');
  assert.equal(await page.evaluate(() => !!(window as any).studio.ed.doc), false);
  await shot(page, 'card-versions');
  await page.click('.versions-dialog header button');

  // two drafts: one over the Cabin's file, one of the example
  await page.click(`${cardOf('Cabin')} .recent-item`);
  await ready(page);
  await page.evaluate(async () => { const ed = (window as any).studio.ed; ed.edit((d: any) => d.set(['house'], 'Cabin, unsaved')); await ed.drafts.flush(); });
  await reload(page);
  await page.click('#start-examples [data-example=small]');
  await ready(page);
  await page.evaluate(async () => { const ed = (window as any).studio.ed; ed.edit((d: any) => d.set(['house'], 'Tried out')); await ed.drafts.flush(); });
  await reload(page);
  await page.waitForFunction(() => document.querySelectorAll('#restore .draft-list li').length === 2 && /1 change since/.test(document.querySelector('#restore')!.textContent!));
  assert.deepEqual(await page.locator('#restore .draft-list strong').allTextContents(), ['Tried out', 'Cabin, unsaved']);
  assert.ok(await page.evaluate(() => !!(document.querySelector('#restore')!.compareDocumentPosition(document.querySelector('#start-recent')!) & 4)), 'recovery comes first');
  await shot(page, 'drafts');
  await phone(page, 'drafts');

  // looking opens and changes nothing
  const kept = JSON.stringify((await stored(page)).drafts);
  await page.click('#restore li:has-text("Cabin, unsaved") [data-act=look]');
  await page.waitForSelector('.draft-look .ver-picture img');
  assert.match((await page.textContent('.draft-look'))!, /1 change since the saved file.*Changed.*name of the house/i);
  await shot(page, 'draft-look');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'draft-look-390');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => !!(window as any).studio.ed.doc), false);
  assert.equal(JSON.stringify((await stored(page)).drafts), kept);

  // discard names it and asks
  const ask = await answerAsks(page, false);
  await page.click('#restore li:has-text("Tried out") [data-act=discard]');
  await page.waitForFunction(() => !document.querySelector('dialog[data-ask-dialog]'));
  assert.match(ask.last(), /Tried out/);
  assert.equal((await stored(page)).drafts.length, 2);
  ask.answer = true;
  await page.click('#restore li:has-text("Tried out") [data-act=discard]');
  await page.waitForFunction(() => document.querySelectorAll('#restore .draft-list li').length === 1);
  assert.equal((await stored(page)).drafts.length, 1);

  // restore goes back over the file it started from
  await page.click('#restore [data-act=restore]');
  await page.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Cabin, unsaved');
  assert.equal(await page.evaluate(() => { const e = (window as any).studio.ed; return e.dirty && !!e.source.handle && e.source.project.id; }), 'cabin-1');

  // a moved folder is said on its card; choosing it again keeps the pin and the picture
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('shed', { recursive: true }));
  await write(page, 'shed-moved/house.yaml', named('Shed'));
  await reload(page);
  await page.waitForSelector('#start-recent .project-card.gone');
  assert.match((await page.textContent('#start-recent .project-card.gone'))!, /moved, renamed or deleted/);
  await shot(page, 'moved-folder');
  await phone(page, 'moved-folder');
  await page.click('#start-recent .project-card.gone .recent-item');
  await page.waitForSelector('.recent-missing');
  await shot(page, 'moved-folder-dialog');
  await page.evaluate(() => sessionStorage.setItem('pick', 'shed-moved'));
  await page.click('.recent-missing button:has-text("Choose the folder again")');
  await page.waitForFunction(() => (window as any).studio.ed.source?.dir?.name === 'shed-moved');
  await ready(page);
  await page.waitForTimeout(300);
  const list = (await stored(page)).recent;
  assert.equal(list.length, 3);
  assert.equal(list.filter((r) => r.pinned).map((r) => r.folder).join(), 'shed-moved');

  // Swedish, on a phone
  await page.evaluate(() => localStorage.setItem('home-studio:language', 'sv'));
  await reload(page);
  await page.waitForSelector('#start-recent .project-card');
  assert.equal(await page.textContent('#start-recent-head'), 'Dina projekt');
  await phone(page, 'swedish');
  await ctx.close();

  // no file handles (Safari, Firefox): drafts are still there, projects are not
  const safari = await browser.newContext();
  await safari.addInitScript(() => { delete (window as any).showOpenFilePicker; delete (window as any).showSaveFilePicker; delete (window as any).showDirectoryPicker; });
  const other = await safari.newPage();
  other.on('pageerror', e => errors.push(e.message));
  await other.goto(String(server.url));
  await other.click('#start-examples [data-example=small]');
  await ready(other);
  await other.evaluate(async () => { const ed = (window as any).studio.ed; ed.edit((d: any) => d.set(['house'], 'Elsewhere')); await ed.drafts.flush(); });
  await reload(other);
  await other.waitForSelector('#restore .draft-list li');
  assert.equal(await other.locator('#start-recent *').count(), 0);
  assert.equal(await other.locator('#restore button:has-text("Restore with folder")').count(), 0);
  await other.click('#restore [data-act=restore]');
  await other.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Elsewhere');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.stop(true);
}
console.log('project-home: ok');
