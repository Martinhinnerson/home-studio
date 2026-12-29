// #804, #805: `bun run dev <folder>`. A browser that cannot write files (as Safari and Firefox) saves a house straight into
// the folder the server was started with: with its comments, a version in History, again after a reload and after the
// server was started anew. A file changed by something else asks, and the two are combined; a second tab too. A draft finds
// its house again. A picture lands in the folder. A house the server only lists is still kept in the browser. Chrome does
// the same without a window. Screenshots: SERVER_SAVE_SHOTS.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(240000);
const root = mkdtempSync(join(tmpdir(), 'hs-server-save-')), dir = join(root, 'cottage'), file = join(dir, 'house.yaml'), listed = join(root, 'listed');
track(() => rmSync(root, { recursive: true, force: true }));
const shots = process.env.SERVER_SAVE_SHOTS ?? join(root, 'shots');
mkdirSync(shots, { recursive: true });
const HOUSE = `# made up: keep this line
house: Cottage   # and this one
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [2, 2], size: [2, 0.9, 0.8]}
      - {id: table, type: box, name: Table, at: [5, 3], size: [0.8, 0.8, 0.5]}   # oak
`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
for (const d of [dir, listed]) { mkdirSync(d); writeFileSync(join(d, 'house.yaml'), HOUSE); }
const disk = () => readFileSync(file, 'utf8');
const start = (port = 0) => serveEditor(() => new Map([['cottage', dir], ['listed', listed]]), port, true, undefined, false, { writable: [dir] });
let server = start();
const url = String(server.url), port = server.port!;
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
let away = false;      // the server runs without the house's folder: asking for the house is then a 404

async function visit(o: { pickers?: boolean; lang?: string; size?: { width: number; height: number } } = {}) {
  const context = await browser.newContext({ viewport: o.size ?? { width: 1280, height: 860 } });
  await context.addInitScript(({ pickers, lang }) => {
    const w = window as any;
    localStorage.setItem('home-studio:language', lang);
    for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
      if (!pickers) delete w[k]; else w[k] = async () => { w.picked = k; throw new DOMException('', 'AbortError'); };
    }
  }, { pickers: !!o.pickers, lang: o.lang ?? 'en' });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (away && m.location().url.endsWith('/examples/cottage/house.yaml')) return; if (m.type() === 'error' && !/ 40[39] | 423 |ERR_CONNECTION_REFUSED/.test(m.text())) errors.push(m.text()); });
  page.on('download', () => errors.push('a file was downloaded'));
  await answerAsks(page);
  return page;
}
const loaded = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const open = async (page: Page, house = 'cottage') => { await page.goto(`${url}?example=${house}&view=plan`); await loaded(page); };
const edit = (page: Page, i: number, at: [number, number]) => page.evaluate(([i, at]) => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', i, 'at'], at)), [i, at] as const);
const clean = (page: Page) => page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.dirty && !ed.saving; });
const save = async (page: Page) => { await page.keyboard.press('Control+s'); await clean(page); };
const versions = () => (existsSync(join(dir, 'house.history/index.json')) ? JSON.parse(readFileSync(join(dir, 'house.history/index.json'), 'utf8')).snapshots : []);
const said = (page: Page, words: RegExp) => page.waitForFunction((w) => new RegExp(w).test(document.body.innerText), words.source);

/** The words beside the house's name, or under the bar on a phone: where it lives, and whether it is saved there (#802). */
const homeSays = (page: Page, words: RegExp) => page.waitForFunction((w) => [...document.querySelectorAll<HTMLElement>('#house-name .home-words, #home-line .home-words')].some((e) => e.offsetParent && new RegExp(w).test(e.textContent!)), words.source, { timeout: 15000 })
  .catch(async () => { throw new Error(`home ${words}: it says ${JSON.stringify(await page.locator('.home-words').allTextContents())}`); });

try {
  // --- without pickers: save, reload, save; the file and History ---------------------------------------------------------
  let page = await visit();
  await open(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.source.label), 'cottage/house.yaml');
  assert.equal(await page.locator('#save').getAttribute('title'), 'Save');
  await homeSays(page, /^Saved to house\.yaml in cottage/);
  await edit(page, 0, [3, 2]);
  await homeSays(page, /^Changes not saved yet/);
  await save(page);
  await homeSays(page, /^Saved to house\.yaml in cottage · /);
  assert.equal(disk(), HOUSE.replace('at: [2, 2]', 'at: [3, 2]'), 'only the edit, with every comment');
  assert.deepEqual(versions().map((v: any) => v.reason), ['before-save', 'saved']);
  await page.reload();
  await loaded(page);
  await edit(page, 1, [5, 4]);
  await save(page);
  assert.equal(disk(), HOUSE.replace('at: [2, 2]', 'at: [3, 2]').replace('at: [5, 3]', 'at: [5, 4]'));
  await page.evaluate(() => document.getElementById('menu-versions')!.click());
  const list = page.locator('.ver-list li');
  await list.first().waitFor();
  assert.equal(await list.count(), 3);
  assert.match(await page.locator('.ver-note').innerText(), /What you save is kept here each time/);
  await page.screenshot({ path: join(shots, 'history-1280.png') });
  await page.keyboard.press('Escape');

  // --- a script writes the whole file after a save: said at once, and the saved house comes back (#896) ------------------
  const mine = disk(), script = HOUSE.replace('Cottage ', 'Script ');
  writeFileSync(file, script);
  const told = page.locator('#disk-offer');
  await told.waitFor({ timeout: 15000 });
  assert.match(await told.innerText(), /You see the file’s version now\. Your version from .*\d.* is kept in History/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'Script');
  await page.screenshot({ path: join(shots, 'yours-1280.png') });
  await told.locator('[data-act=mine]').click();
  await told.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'Cottage');
  assert.equal(disk(), script, 'only Save writes it');
  await save(page);
  assert.equal(disk(), mine);
  // and with unsaved edits: the file's version is chosen, both of one's own are in History after a reload, in another browser
  await edit(page, 1, [5, 5]);
  writeFileSync(file, HOUSE.replace('Cottage ', 'Script two ').replace('at: [5, 3]', 'at: [6, 3]'));
  await told.waitFor({ timeout: 15000 });
  assert.match(await told.innerText(), /What you saved at .* and your edits go to History/);
  await page.screenshot({ path: join(shots, 'yours-and-edits-1280.png') });
  await told.locator('[data-act=disk]').click();
  await told.waitFor({ state: 'detached' });
  await page.context().close();
  page = await visit();
  await open(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.house), 'Script two');
  await page.evaluate(() => document.getElementById('menu-versions')!.click());
  await page.locator('.ver-list button').first().waitFor();
  assert.deepEqual((await page.locator('.ver-list button strong').allInnerTexts()).slice(0, 2), ['Your version, before the file’s was used', 'Saved by you']);
  await page.locator('.ver-list button', { hasText: 'Saved by you' }).first().click();
  await page.waitForFunction(() => document.querySelector('.ver-look h3')?.textContent === 'Saved by you' && !!document.querySelector('.ver-acts button.on'));
  await page.screenshot({ path: join(shots, 'history-saved-1280.png') });
  await page.locator('.ver-acts button.on').click();
  await page.locator('.versions-dialog').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), mine, 'what was saved, byte for byte');
  writeFileSync(file, mine);
  await open(page);

  // --- the file changed by something else, before the page has looked ----------------------------------------------------
  await edit(page, 0, [3.5, 2]);
  writeFileSync(file, disk().replace('name: Table', 'name: Desk'));
  await page.keyboard.press('Control+s');
  const dialog = page.locator('dialog[open]');
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /changed on disk/);
  await page.screenshot({ path: join(shots, 'changed-1280.png') });
  await dialog.locator('button', { hasText: 'Combine…' }).click();
  await page.locator('#disk-offer [data-act=combine]').click();
  await page.locator('#disk-offer').waitFor({ state: 'detached' });
  await save(page);
  assert.match(disk(), /at: \[3\.5, 2\][\s\S]*name: Desk[^\n]*# oak/);

  // --- two tabs: the second is told, and Overwrite keeps the first one's text --------------------------------------------
  const second = await page.context().newPage();
  await answerAsks(second);
  await open(second);
  await edit(page, 0, [2.5, 2]);
  await edit(second, 0, [4, 2]);
  await save(page);
  const first = disk(), before = versions().length;
  await second.keyboard.press('Control+s');
  await second.locator('dialog[open] button', { hasText: 'Overwrite' }).click();
  await clean(second);
  assert.match(disk(), /at: \[4, 2\]/);
  assert.equal(versions().length, before + 1, 'the first tab’s save is a version already; the second one’s is new');
  const kept = JSON.parse(readFileSync(join(dir, `house.history/${versions().at(-2).id}.json`), 'utf8')).house;
  assert.equal(readFileSync(join(dir, 'house.history/objects', kept), 'utf8'), first, 'what was overwritten is in History');
  await second.close();

  // --- a draft finds its house again: from the start page, without its address --------------------------------------------
  await open(page);
  await edit(page, 0, [1.5, 2]);
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await page.goto(url, { waitUntil: 'load' });
  await page.locator('#restore [data-act=restore]').first().click();
  await loaded(page);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.source.home?.kind), 'server');
  await save(page);
  assert.match(disk(), /at: \[1\.5, 2\]/);

  // --- a picture: in the folder, and still there after a reload -----------------------------------------------------------
  const scan = join(root, 'My plan.png');
  writeFileSync(scan, PNG);
  if (await page.isVisible('#tools-more')) await page.click('#tools-more');
  await page.click('[data-tool=underlay]');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-underlay=add]')]);
  await chooser.setFiles(scan);
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
  assert.deepEqual(readdirSync(join(dir, 'references')), ['my-plan.png']);
  assert.deepEqual(readFileSync(join(dir, 'references/my-plan.png')), PNG);
  await save(page);
  await open(page);
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
  assert.match(disk(), /image: references\/my-plan\.png/);

  // --- the server is started again while the page is open: said once, then saved, nothing lost -----------------------------
  await loaded(page);
  await edit(page, 0, [2.2, 2]);
  await server.stop(true);
  await page.keyboard.press('Control+s');
  await said(page, /does not answer, so nothing was saved/);
  await homeSays(page, /^Changes not saved yet/);
  server = start(port);
  const old = disk();
  await page.keyboard.press('Control+s');
  await said(page, /Not saved yet: the local server was restarted/);
  await page.screenshot({ path: join(shots, 'restarted-1280.png') });
  assert.equal(disk(), old);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.dirty), true);
  await save(page);
  assert.match(disk(), /at: \[2\.2, 2\]/);
  await homeSays(page, /^Saved to house\.yaml in cottage · /);

  // --- a draft of a house the server no longer has: not connected, said why, and connected again when it is back (#803) ----
  await edit(page, 0, [2.6, 2]);
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await server.stop(true);
  away = true;
  server = serveEditor(() => new Map([['listed', listed]]), port, true, undefined, false, { writable: [] });
  await page.goto(url, { waitUntil: 'load' });
  await page.locator('#restore [data-act=restore]').first().click();
  await loaded(page);
  await homeSays(page, /^Not connected to its file/);
  assert.match(await page.locator('#home-offer').innerText(), /Start the server with it/);
  await page.screenshot({ path: join(shots, 'lost-1280.png') });
  const unsaved = disk();
  await page.locator('#home-offer button', { hasText: 'Reconnect to cottage' }).click();
  await said(page, /still does not have/);
  assert.equal(disk(), unsaved);
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await server.stop(true);
  server = start(port);
  away = false;
  await page.locator('#home-offer button', { hasText: 'Reconnect to cottage' }).click();
  await homeSays(page, /^Changes not saved yet/);
  await save(page);
  assert.match(disk(), /at: \[2\.6, 2\]/);
  await homeSays(page, /^Saved to house\.yaml in cottage · /);

  // --- a house the server only lists: kept in this browser, never written --------------------------------------------------
  await open(page, 'listed');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.source.handle), null);
  await edit(page, 0, [3, 3]);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !!(window as any).studio.ed.source.kept);
  assert.equal(readFileSync(join(listed, 'house.yaml'), 'utf8'), HOUSE);
  assert.deepEqual(readdirSync(listed), ['house.yaml']);
  await page.context().close();

  // --- Chrome with its pickers: no window either ----------------------------------------------------------------------------
  page = await visit({ pickers: true });
  await open(page);
  await edit(page, 0, [3.3, 2]);
  await save(page);
  assert.equal(await page.evaluate(() => (window as any).picked), undefined);
  assert.match(disk(), /at: \[3\.3, 2\]/);
  await page.context().close();

  // --- a phone, in Swedish ----------------------------------------------------------------------------------------------------
  page = await visit({ lang: 'sv', size: { width: 390, height: 844 } });
  await open(page);
  await edit(page, 0, [3.1, 2]);
  await server.stop(true);
  server = start(port);
  await page.keyboard.press('Control+s');
  await said(page, /Inte sparat än: den lokala servern har startats om/);
  await page.screenshot({ path: join(shots, 'restarted-390-sv.png') });
  await save(page);
  assert.match(disk(), /at: \[3\.1, 2\]/);
  writeFileSync(file, disk().replace('house: Cottage', 'house: Skript'));
  await page.locator('#disk-offer').waitFor({ timeout: 15000 });
  assert.match(await page.locator('#disk-offer').innerText(), /Din version från \d\d:\d\d finns i historiken/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#disk-offer button')].every((b) => b.getBoundingClientRect().right <= innerWidth)), true);
  await page.screenshot({ path: join(shots, 'yours-390-sv.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: join(shots, 'yours-390-sv-dark.png') });
  await page.locator('#disk-offer [data-act=theirs]').click();
  await page.locator('#disk-offer').waitFor({ state: 'detached' });
  await page.context().close();

  assert.deepEqual(errors, []);
  assert.deepEqual(readdirSync(dir).sort(), ['house.history', 'house.yaml', 'references'], 'no lock and no half file is left');
  console.log('server save: ok');
} finally { await browser.close(); await server.stop(true); }
