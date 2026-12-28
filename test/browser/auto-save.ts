// #806: "Save automatically" in Settings. Off at first; on, an edit reaches the house's home a few seconds later, by the
// editor's own Save: in a folder of the local server, a single file and the browser. Never during a drag or typing, while
// an alternative is shown, for a house that does not read, without a home, or over a file changed by something else; it
// never asks for permission or a place. A failed save is said and not repeated. Undo goes on across saves.
// The panel in Home Assistant: ha-panel-draft.ts. When it saves: test/auto-save.test.ts.
// bun test/browser/auto-save.ts [part of a name]. Screenshots: KEEP_PNG.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(520_000);
const only = process.argv[2] ?? '-outside', shots = process.env.KEEP_PNG;      // auto-save-outside.ts runs the rest
if (shots) mkdirSync(shots, { recursive: true });
const root = mkdtempSync(join(tmpdir(), 'hs-auto-save-')), dir = join(root, 'cottage'), file = join(dir, 'house.yaml'), listed = join(root, 'listed');
track(() => rmSync(root, { recursive: true, force: true }));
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
for (const d of [dir, listed]) { mkdirSync(d); writeFileSync(join(d, 'house.yaml'), HOUSE); }
const disk = () => readFileSync(file, 'utf8');
const versions = () => (existsSync(join(dir, 'house.history/index.json')) ? JSON.parse(readFileSync(join(dir, 'house.history/index.json'), 'utf8')).snapshots.length : 0);
const start = (port = 0) => serveEditor(() => new Map([['cottage', dir], ['listed', listed]]), port, true, undefined, false, { writable: [dir] });
let server = start();
const url = String(server.url), port = server.port!;
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];
const LONG = 5000;                  // longer than it waits after an edit

interface Visit { files?: boolean; on?: boolean; lang?: string; dark?: boolean; size?: { width: number; height: number } }
async function part(name: string, run: (page: Page) => Promise<void>, o: Visit = {}) {
  if (only.startsWith('-') ? name.includes(only.slice(1)) : !name.includes(only)) return;      // '-outside': all but those
  writeFileSync(file, HOUSE);
  rmSync(join(dir, 'house.history'), { recursive: true, force: true });
  const context = await browser.newContext({ viewport: o.size ?? { width: 1280, height: 800 }, ...(o.size ? { hasTouch: true, isMobile: true } : {}) });
  await context.addInitScript(({ files, on, lang, dark }) => {
    const w = window as any, ls = localStorage;
    ls.setItem('home-studio:language', lang);
    if (dark) ls.setItem('home-studio:theme', 'dark');
    if (on && !ls.getItem('home-studio:save-automatically')) ls.setItem('home-studio:save-automatically', '1');
    // every picker and every question of the browser is noted; none may come from a timer
    const log = (k: string) => ls.setItem('log', `${ls.getItem('log') ?? ''}${k} `);
    if (!files) for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete w[k];
    else {
      w.showOpenFilePicker = async () => [await (await navigator.storage.getDirectory()).getFileHandle('villa.yaml')];
      w.showSaveFilePicker = async () => { log('picker'); throw new DOMException('', 'AbortError'); };
      w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('cabin');
      const p = w.FileSystemHandle.prototype;
      p.queryPermission = async () => ls.getItem('perm') ?? 'prompt';
      p.requestPermission = async () => { log('asked'); ls.setItem('perm', 'granted'); return 'granted'; };
    }
    addEventListener('DOMContentLoaded', () => {
      w.toasts = [];
      new MutationObserver(() => w.toasts.push(document.querySelector('#toast')!.textContent)).observe(document.querySelector('#toast')!, { childList: true, characterData: true, subtree: true });
    });
  }, { files: o.files ?? true, on: o.on ?? true, lang: o.lang ?? 'en', dark: !!o.dark });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => void d.accept());          // leaving with unsaved changes
  page.on('download', () => errors.push(`${name}: a file was downloaded`));
  const began = Date.now();
  try { await run(page); console.log(`  ${name}: ok (${((Date.now() - began) / 1000).toFixed(0)} s)`); } catch (e) {
    (e as Error).message = `${name}: ${(e as Error).message}\n beside the name: ${JSON.stringify(await words(page).catch(() => ''))}, said: ${JSON.stringify(await toasts(page).catch(() => ''))}`;
    if (shots) await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => {});
    throw e;
  } finally { await context.close(); }
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.source && (window as any).studio.ed.ready);
const open = async (page: Page, house = 'cottage') => { await page.goto(`${url}?example=${house}&view=plan`); await ready(page); };
const edit = (page: Page, name: string) => page.evaluate((name) => (window as any).studio.ed.edit((d: any) => d.set(['house'], name)), name);
const name = (text: string) => /^house: (.*?)(?:\s+#.*)?$/m.exec(text)?.[1];
const until = async (what: string, ok: () => boolean | Promise<boolean>, ms = 12_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 60))) if (await ok()) return;
  assert.fail(`${what}: not in ${ms} ms`);
};
const words = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#house-name .home-words, #home-line .home-words')].find((e) => e.getClientRects().length)?.textContent ?? '');
const said = (page: Page, w: RegExp) => until(`${w} beside the name`, async () => w.test(await words(page)));
const toasts = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).toasts);
const log = (page: Page) => page.evaluate(() => localStorage.getItem('log') ?? '');
const key = (page: Page, k: string) => page.keyboard.press(k);
const shot = async (page: Page, n: string) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, n + '.png') }); } };
/** Where a thing of the ground floor is on the page. */
const at = (page: Page, i: number): Promise<{ x: number; y: number }> => page.evaluate((i) => {
  const { vp, ed } = (window as any).studio, [x, y] = ed.raw.floors[0].furniture[i].at, [px, py] = vp.toScreen([x, y, 0]), r = vp.el.getBoundingClientRect();
  return { x: px + r.left, y: py + r.top };
}, i);

/** Files in the browser's private file system, which stand for the computer's. */
const put = (page: Page, path: string, text: string) => page.evaluate(async ([path, text]) => {
  const parts = path!.split('/');
  let d = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
  const out = await (await d.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(text!);
  await out.close();
}, [path, text]);
const get = (page: Page, path: string): Promise<string> => page.evaluate(async (path) => {
  const parts = path.split('/');
  let d = await navigator.storage.getDirectory();
  try {
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    return await (await (await d.getFileHandle(parts.at(-1)!)).getFile()).text();
  } catch { return ''; }
}, path);
const takenIn = (page: Page, w: string) => page.waitForFunction((w) => (window as any).studio.ed.doc.toString().includes(w), w, { timeout: 15_000 });
const DESK = 'name: Desk', desk = (text: string) => text.replace('name: Table', DESK);

try {
  await part('a change from outside, undone: the local server', async (page) => {
    /** The house text of every version. */
    const history = () => JSON.parse(readFileSync(join(dir, 'house.history/index.json'), 'utf8')).snapshots.map((s: any) => readFileSync(join(dir, 'house.history/objects', JSON.parse(readFileSync(join(dir, `house.history/${s.id}.json`), 'utf8')).house), 'utf8')) as string[];
    await open(page);
    await edit(page, 'Mine');
    await until('saved, with a version just made', () => name(disk()) === 'Mine' && versions() === 1);
    const theirs = desk(disk());
    writeFileSync(file, theirs);
    await takenIn(page, DESK);
    await page.click('#undo');
    await until('the undo is saved', () => name(disk()) === 'Mine' && !disk().includes(DESK));
    assert.deepEqual(history(), [HOUSE, theirs], 'what the other one wrote is in History');
    await edit(page, 'Mine 2');
    await until('the next one', () => name(disk()) === 'Mine 2');
    assert.equal(versions(), 2, 'one version of it, not one for each save');
    // undone and the page loaded again before it was saved: Redo is gone, and the text is still kept first
    const more = desk(disk());
    writeFileSync(file, more);
    await takenIn(page, DESK);
    await page.click('#undo');
    await page.evaluate(() => (window as any).studio.ed.drafts.flush());
    await page.reload();
    await ready(page);
    assert.equal(disk(), more);
    await edit(page, 'Mine 3');
    await until('saved after an edit', () => name(disk()) === 'Mine 3');
    assert.deepEqual([disk().includes(DESK), history()], [false, [HOUSE, theirs, more]]);
  });

  for (const project of [false, true]) await part(`a change from outside, undone: a ${project ? 'project ' : ''}folder`, async (page) => {
    const at = 'cabin/house.yaml', past = project ? 'cabin/history' : 'cabin/house.history';
    const now = () => get(page, at);
    const history = async () => Promise.all((JSON.parse(await get(page, `${past}/index.json`) || '{"snapshots":[]}').snapshots as { id: string }[]).map(async (s) => get(page, `${past}/objects/${JSON.parse(await get(page, `${past}/${s.id}.json`)).house}`)));
    await page.goto(url);
    await put(page, at, HOUSE);
    if (project) await put(page, 'cabin/project.yaml', 'format: home-studio-project\nversion: 1\nid: cabin-1\nname: Cabin\n');
    await page.evaluate(() => localStorage.setItem('perm', 'granted'));
    await page.click('#file-button');
    await page.click('#open-folder');
    await ready(page);
    await edit(page, 'Mine');
    await until('saved, with a version just made', async () => name(await now()) === 'Mine' && (await history()).length === 1);
    const theirs = desk(await now());
    await put(page, at, theirs);
    await takenIn(page, DESK);
    await page.click('#undo');
    await until('the undo is saved', async () => !(await now()).includes(DESK));
    assert.deepEqual(await history(), [HOUSE, theirs]);
    // without its version nothing is replaced
    const more = desk(await now()).replace('Hall', 'Lobby');
    await put(page, `${past}/index.json`, 'broken');
    await put(page, at, more);
    await takenIn(page, 'Lobby');
    await page.click('#undo');
    await said(page, /^Could not save automatically$/);
    assert.equal(await now(), more);
  });

  await part('a change from outside, undone: a single file', async (page) => {
    const now = () => get(page, 'villa.yaml');
    await page.goto(url);
    await put(page, 'villa.yaml', HOUSE);
    await page.evaluate(() => localStorage.setItem('perm', 'granted'));
    await page.click('#file-button');
    await page.click('#open');
    await ready(page);
    await edit(page, 'Mine');
    await until('saved', async () => name(await now()) === 'Mine');
    const theirs = desk(await now());
    await put(page, 'villa.yaml', theirs);
    await takenIn(page, DESK);
    await edit(page, 'On top of it');
    await until('an edit on top of it is saved', async () => name(await now()) === 'On top of it' && (await now()).includes(DESK));
    const more = (await now()).replace('Hall', 'Lobby');
    await put(page, 'villa.yaml', more);
    await takenIn(page, 'Lobby');
    await page.click('#undo');
    await said(page, /^Press Save to replace the saved house$/);
    await shot(page, 'press-save-to-replace');
    await edit(page, 'And another');
    await page.waitForTimeout(LONG);
    assert.equal(await now(), more, 'there is no History here: only the person’s own Save replaces it');
    await page.click('#save');
    await until('saved by hand', async () => name(await now()) === 'And another' && !(await now()).includes('Lobby'));
    await edit(page, 'Last');
    await until('and then by itself again', async () => name(await now()) === 'Last');
  });

  await part('off at first, then on', async (page) => {
    await open(page);
    await edit(page, 'One');
    await page.waitForTimeout(LONG);
    assert.equal(disk(), HOUSE, 'nothing is saved by itself until it is chosen');
    await page.click('#settings-button');
    const box = page.getByLabel('Save automatically');
    assert.equal(await box.isChecked(), false);
    const menu = (await page.locator('#settings-menu').boundingBox())!;
    assert(menu.y + menu.height <= 800, `the settings fit the window: ${menu.y + menu.height}`);
    await box.check();
    await shot(page, 'settings');
    await until('saved after it was switched on', () => name(disk()) === 'One');
    assert.equal(disk(), HOUSE.replace('Cottage', 'One'), 'only the name, comments and all');
    await said(page, /^Saved to house\.yaml in cottage · \d/);
    await shot(page, 'saved');
    assert.equal(versions(), 1, 'a version before the first save');
    await key(page, 'Escape');
    await edit(page, 'Two');
    await until('the next edit', () => name(disk()) === 'Two');
    assert.equal(versions(), 1, 'at most one in ten minutes');
    assert.deepEqual((await toasts(page)).filter((x) => /save/i.test(x)), [], 'no message for a save');
    // undo goes on across the saves, and what it takes back is saved too
    await page.locator('#viewport canvas').first().focus().catch(() => {});
    await page.click('#undo');
    await until('undo', () => name(disk()) === 'One');
    await page.click('#undo');
    await until('undo again', () => disk() === HOUSE);
    assert.equal(await page.locator('#undo').isDisabled(), true);
    await page.click('#redo');
    await page.click('#redo');
    await until('redo', () => name(disk()) === 'Two');
    // remembered, and in the search
    await page.reload();
    await ready(page);
    assert.equal(await page.locator('#save-automatically').isChecked(), true);
    await key(page, 'Control+k');
    await page.keyboard.type('autosave');
    const row = page.locator('#find .cmd-row[data-command=save-automatically]');
    await row.waitFor();
    await shot(page, 'search');
    await row.click();
    assert.equal(await page.locator('#save-automatically').isChecked(), false, 'the command turns it off');
    await edit(page, 'Three');
    await page.waitForTimeout(LONG);
    assert.equal(name(disk()), 'Two');
  }, { on: false });

  await part('not during a drag, typing or a shown alternative', async (page) => {
    await open(page);
    await edit(page, 'Held');
    const p = await at(page, 1);
    await page.mouse.click(p.x, p.y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 30, p.y, { steps: 4 });
    await page.waitForTimeout(LONG);
    assert.equal(disk(), HOUSE, 'nothing is saved while a thing is dragged');
    await page.mouse.up();
    const moved = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture[1].at[0]);
    assert.notEqual(moved, 5, 'it was a drag');
    await until('saved after the drag', () => name(disk()) === 'Held' && !disk().includes('at: [5, 3]'));
    await edit(page, 'Typed');
    await page.evaluate(() => { const f = document.createElement('input'); f.id = 'typing'; document.querySelector('#work')!.append(f); f.focus(); });
    await page.keyboard.type('12');
    await page.waitForTimeout(LONG);
    assert.equal(name(disk()), 'Held', 'not while a field is typed in');
    await key(page, 'Enter');
    await until('saved after typing, the field still in use', () => name(disk()) === 'Typed');
    await page.evaluate(() => { document.querySelector('#typing')!.remove(); Object.defineProperty((window as any).studio.ed, 'alternative', { configurable: true, get: () => 'Other' }); });
    await edit(page, 'Shown');
    await page.waitForTimeout(LONG);
    assert.equal(name(disk()), 'Typed', 'not while an alternative is shown');
    await page.evaluate(() => { delete (window as any).studio.ed.alternative; });
    await until('saved when it is put away', () => name(disk()) === 'Shown');
  });

  await part('the file changed underneath', async (page) => {
    await open(page);
    await edit(page, 'Mine');
    const theirs = HOUSE.replace('name: Table', 'name: Desk');
    writeFileSync(file, theirs);
    await page.locator('#disk-offer').waitFor({ timeout: 15_000 });
    await said(page, /^Not saved: the file was changed by something else$/);
    await shot(page, 'changed');
    await page.click('#disk-offer [data-act=keep]');
    await edit(page, 'Mine still');
    await page.waitForTimeout(LONG + 4000);
    assert.equal(disk(), theirs, 'it is never replaced');
    assert.equal(await page.locator('#disk-offer').count(), 0, 'nor asked about twice');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await key(page, 'Control+s');                       // the person's own Save asks, as always
    await page.locator('dialog[open] button', { hasText: 'Combine' }).click();
    await page.click('#disk-offer [data-act=combine]');
    await until('both are saved by themselves', () => name(disk()) === 'Mine still' && disk().includes('name: Desk'));
    await said(page, /^Saved to/);
  });

  await part('with the person’s own Save, and a server that goes away', async (page) => {
    await open(page);
    let hold = 1500;
    await page.route('**/api/house-save', async (r) => { await new Promise((f) => setTimeout(f, hold)); await r.continue(); });
    const sent: string[] = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/house-save') sent.push(name(r.postDataJSON().text)!); });
    await edit(page, 'First');
    await until('it is being saved', () => sent.length === 1);
    await edit(page, 'Second');                         // made during the save, with Save pressed in the middle of it
    await key(page, 'Control+s');
    await until('both', () => name(disk()) === 'Second');
    await until('the message', async () => (await toasts(page)).includes('Saved to house.yaml in cottage'));
    assert.deepEqual([sent, (await toasts(page)).filter((x) => /progress/.test(x))], [['First', 'Second'], []]);
    hold = 0;
    server.stop(true);
    await edit(page, 'Away');
    await said(page, /^Could not save automatically$/);
    await shot(page, 'failed-to-save');
    const tried = sent.length;
    await page.waitForTimeout(LONG + 2000);
    assert.equal(sent.length, tried, 'not again and again');
    assert.equal((await toasts(page)).filter((x) => /Could not save automatically/.test(x)).length, 1, 'said once');
    server = start(port);
    await edit(page, 'Back');                           // a server started anew has to be asked for the house again first
    await until('it was tried', () => name(disk()) === 'Back' || sent.length > tried);
    await page.waitForTimeout(500);
    if (name(disk()) !== 'Back') await edit(page, 'Back again');
    await until('saved again', () => /^Back/.test(name(disk())!));
    await said(page, /^Saved to/);
    // a house that would not open again
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'z'], 'high')));
    await said(page, /^Not saved: the house has a mistake in it$/);
    assert.match(name(disk())!, /^Back/);
    await page.click('#undo');
    await said(page, /^Saved to/);
  });

  await part('no home, and a file the browser has not allowed yet', async (page) => {
    await open(page, 'listed');
    await edit(page, 'Nowhere');
    await page.waitForTimeout(LONG);
    assert.equal(readFileSync(join(listed, 'house.yaml'), 'utf8'), HOUSE);
    assert.equal(await words(page), 'Not saved anywhere yet');
    assert.equal(await log(page), '', 'no window and no question');
    await page.evaluate(async (text) => {
      const out = await (await (await navigator.storage.getDirectory()).getFileHandle('villa.yaml', { create: true })).createWritable();
      await out.write(text);
      await out.close();
      (window as any).studio.ed.undo();
    }, HOUSE);
    await page.click('#file-button');
    await page.click('#open');
    await page.waitForFunction(() => (window as any).studio.ed.source.name === 'villa.yaml' && (window as any).studio.ed.ready);
    const villa = () => page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('villa.yaml')).getFile()).text()).catch((e: Error) => { if (/NotReadableError/.test(e.message)) return ''; throw e; });      // replaced while it was read
    await edit(page, 'File');
    await said(page, /^Press Save once, then it saves by itself$/);
    await shot(page, 'press-save-once');
    assert.deepEqual([await villa(), await log(page)], [HOUSE, ''], 'the browser is not asked by a timer');
    await page.click('#save');
    await until('allowed and saved', async () => name(await villa()) === 'File');
    assert.equal(await log(page), 'asked ');
    await edit(page, 'By itself');
    await until('and from then on by itself', async () => name(await villa()) === 'By itself');
    await said(page, /^Saved to villa\.yaml/);
  });

  await part('kept in the browser, in two tabs', async (page) => {
    const kept = () => page.evaluate(async () => {
      if (!(await indexedDB.databases()).some((d) => d.name === 'home-studio-kept')) return [];
      return new Promise<string[]>((done) => { const o = indexedDB.open('home-studio-kept'); o.onsuccess = () => { const r = o.result.transaction('houses').objectStore('houses').getAll(); r.onsuccess = () => { o.result.close(); done(r.result.map((x) => x.text)); }; }; });
    });
    await open(page, 'listed');
    await edit(page, 'Nowhere');
    await page.waitForTimeout(LONG);
    assert.deepEqual(await kept(), [], 'the first time is the person’s own Save');
    await page.click('#save');
    await page.locator('dialog[open] button', { hasText: 'OK' }).click();
    await edit(page, 'Kept');
    await until('saved in the browser', async () => (await kept()).map(name).join() === 'Kept');
    await said(page, /^Only in this browser$/);
    const other = await page.context().newPage();
    other.on('pageerror', (e) => errors.push(`the other tab: ${e.message}`));
    await other.goto(url);
    await other.locator('#start-kept .recent-item').first().click();
    await ready(other);
    await other.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'name'], 'Below')));
    await until('the other tab saved', async () => (await kept())[0]!.includes('name: Below'));
    await page.bringToFront();
    await edit(page, 'Kept 2');
    await page.locator('#disk-offer').waitFor({ timeout: 15_000 });
    await said(page, /^Not saved: this house was saved in another tab$/);
    assert.equal(name((await kept())[0]!), 'Kept', 'the other tab’s house is not replaced');
    await page.click('#disk-offer [data-act=combine]');
    await until('both', async () => name((await kept())[0]!) === 'Kept 2' && (await kept())[0]!.includes('name: Below'));
    await edit(other, 'Kept 3');            // it had not seen that one, so it asks and takes it in
    await other.click('#disk-offer [data-act=disk]');
    await other.waitForFunction(() => (window as any).studio.ed.raw.house === 'Kept 2');
    await other.click('#undo');
    await said(other, /^Press Save to replace the saved house$/);
    assert.equal(name((await kept())[0]!), 'Kept 2', 'not replaced by an undo');
  }, { files: false });

  await part('Swedish, dark, on a phone', async (page) => {
    await open(page);
    await page.click('#settings-button');
    await page.getByLabel('Spara automatiskt').check();
    const row = (await page.locator('label', { has: page.locator('#save-automatically') }).boundingBox())!;
    assert(row.x >= 0 && row.x + row.width <= 390, JSON.stringify(row));
    await shot(page, 'sv-settings');
    await page.click('#settings-button');
    await edit(page, 'Stugan');
    await until('saved', () => name(disk()) === 'Stugan');
    await said(page, /^Sparat i house\.yaml i cottage/);
    await edit(page, 'Stugan 2');
    writeFileSync(file, HOUSE.replace('name: Table', 'name: Desk'));
    await page.locator('#disk-offer').waitFor({ timeout: 15_000 });
    await said(page, /^Inte sparat: filen har ändrats av något annat$/);
    assert.equal(await page.evaluate(() => { const e = document.querySelector('#home-line .home-words')!; return e.scrollWidth <= e.clientWidth; }), true, 'the line is not cut off');
    await shot(page, 'sv-changed');
  }, { on: false, lang: 'sv', dark: true, size: { width: 390, height: 844 } });

  assert.deepEqual(errors, []);
  console.log('save automatically: ok');
} finally {
  await browser.close();
  server.stop(true);
}
