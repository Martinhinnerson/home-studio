// #461: the inspector's Inventory and the House list, on a dev-server house and in an opened project folder: noting,
// editing, privacy groups, service, due list, a rename that keeps the notes, conflicts, things that are gone; and that
// nothing private reaches the house file, the page's address or its storage. Made-up data. Screenshots: INVENTORY_SHOTS.
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRecords } from '../../src/core/records.ts';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'inventory-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.INVENTORY_SHOTS ?? join(dir, 'shots'), side = join(dir, 'house.records.yaml');
await mkdir(shots, { recursive: true });
const HOUSE = `house: Things
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}
    furniture:
      - {type: fridge, name: Fridge, at: [2, 2], size: [0.6, 0.6, 1.8]}   # cold
      - {id: stove, type: box, name: Stove, at: [4, 2], size: [0.6, 0.6, 0.9]}
`;
await writeFile(join(dir, 'house.yaml'), HOUSE);
await writeFile(side, '# made-up\nrecords:\n  gone_thing: {maker: Oldco, model: Gone 1}\n  stove: {maker: Hotco, warranty_until: "2020-01-01", service_every: 1y, service: [{date: "2020-05-01", note: Cleaned}]}\n');
const server = serveEditor(() => new Map([['things', dir]]), 0, true);
const errors: string[] = [], urls: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });

async function open(size: { width: number; height: number }, query = '?example=things&view=plan', language = 'en') {
  const context = await browser.newContext({ viewport: size, hasTouch: size.width < 500 });
  await context.addInitScript((l) => {
    localStorage.setItem('home-studio:language', l);
    const w = window as any, p = w.FileSystemHandle?.prototype;
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('villa');
    if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
  }, language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => urls.push(r.url()));
  await answerAsks(page);
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + query);
  await page.waitForFunction((empty) => { const ed = (window as any).studio?.ed; return !!ed && (empty || ed.ready); }, !query.includes('example='), { timeout: 60000 });
  return page;
}
type P = Awaited<ReturnType<typeof open>>;
const select = (page: P, uid: string) => page.evaluate((uid) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid })); }, uid);
const text = (page: P) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const records = async () => parseRecords(await readFile(side, 'utf8')).records as Record<string, any>;

try {
  const page = await open({ width: 1280, height: 1000 });
  const sec = page.locator('[data-history=inventory]'), form = page.locator('[data-inventory-form]');
  const act = (name: string) => sec.locator(`[data-act=${name}]`).first().click();
  const save = async () => { await form.locator('button[type=submit]').click(); await form.waitFor({ state: 'detached' }); };

  // --- note a thing that has no id of its own -----------------------------------------------------------------------
  await select(page, 'ground:fridge:fridge');
  await sec.locator('summary').click();
  assert.match(await sec.innerText(), /not in the house file/);
  await act('edit');
  assert.deepEqual(await form.locator('[data-group=shared] input, [data-group=shared] textarea').evaluateAll((l) => l.map((x) => x.id)), ['inv-maker', 'inv-model', 'inv-size', 'inv-installed', 'inv-manuals']);
  await form.locator('#inv-maker').fill('Coldco');
  await form.locator('#inv-serial').fill('SECRET-SERIAL-7');
  await form.locator('#inv-price').fill('1,299');
  await form.locator('button[type=submit]').click();
  assert.match(await form.innerText(), /plain number/);
  assert.equal(await form.locator('#inv-serial').inputValue(), 'SECRET-SERIAL-7', 'the form is kept');
  await form.locator('#inv-price').fill('12 999');
  await form.locator('#inv-currency').fill('SEK');
  await form.locator('#inv-manuals').fill('https://example.com/fridge.pdf\nmanuals/fridge.pdf');
  await form.locator('#inv-every').fill('6');
  await page.screenshot({ path: join(shots, 'desktop-form.png') });
  await save();
  assert.deepEqual((await records())['ground:fridge:fridge'], { maker: 'Coldco', manuals: ['https://example.com/fridge.pdf', 'manuals/fridge.pdf'], serial: 'SECRET-SERIAL-7', purchase: { currency: 'SEK', price: 12999 }, service_every: '6m' });
  assert.match(await readFile(side, 'utf8'), /# made-up/);
  assert.equal(await sec.locator('a').count(), 1, 'only the web address is a link');
  assert.equal(await sec.locator('[data-field=serial]').innerText(), 'SECRET-SERIAL-7');

  // --- the notes follow a rename --------------------------------------------------------------------------------------
  const pinned = await text(page);
  assert.match(pinned, /id: ground:fridge:fridge.*# cold|id: "ground:fridge:fridge".*# cold/);
  await page.evaluate(() => { const { ed } = (window as any).studio; const { path } = ed.doc.findItem('ground:fridge:fridge'); ed.edit((d: any) => d.set([...path, 'name'], 'Big fridge')); });
  await select(page, 'ground:fridge:fridge');
  assert.match(await sec.innerText(), /Coldco/);

  // --- service, then all private ------------------------------------------------------------------------------------
  await act('service');
  await form.locator('#inv-note').fill('Filter changed');
  await save();
  assert.match(await sec.innerText(), /service in \d+ days/);
  assert.equal((await records())['ground:fridge:fridge'].service[0].note, 'Filter changed');
  await act('edit');
  await form.locator('#inv-model').fill('X1');
  await form.locator('#inv-secret').check();
  assert.equal(await form.locator('[data-group=shared]').count(), 0);
  assert.equal(await form.locator('#inv-model').inputValue(), 'X1');
  await save();
  assert.equal((await records())['ground:fridge:fridge'].private, true);
  await page.screenshot({ path: join(shots, 'desktop-noted.png') });

  // --- changed elsewhere: nothing is lost, the latest is shown ---------------------------------------------------------
  await act('edit');
  await writeFile(side, (await readFile(side, 'utf8')).replace('Coldco', 'Cliwrote'));
  await form.locator('#inv-maker').fill('Mine');
  await form.locator('button[type=submit]').click();
  await page.waitForFunction(() => /somewhere else/.test(document.querySelector('[data-inventory-form] .err')?.textContent ?? ''));
  assert.equal(await form.locator('#inv-maker').inputValue(), 'Cliwrote');
  assert.equal((await records())['ground:fridge:fridge'].maker, 'Cliwrote');
  await page.keyboard.press('Escape');

  // --- the list in Contents ----------------------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=tree]').click();
  const list = page.locator('.nav-lists [data-history=inventory-list]');
  assert.match(await list.locator('summary').innerText(), /1 due/);
  await list.locator('summary').click();
  assert.match(await list.innerText(), /Stove[\s\S]*days late[\s\S]*Big fridge[\s\S]*Oldco Gone 1/);
  await list.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-house.png') });
  await list.locator('[data-act=remove-gone]').click();
  await list.locator('[data-gone]').waitFor({ state: 'detached' });
  assert.equal((await records()).gone_thing, undefined);
  await list.locator('[data-id=stove]').first().click();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'stove');

  // --- nothing private anywhere else -----------------------------------------------------------------------------------
  assert.doesNotMatch(await text(page), /SECRET|Coldco|12999/);
  assert.equal(await readFile(join(dir, 'house.yaml'), 'utf8'), HOUSE);
  assert.doesNotMatch(urls.join('\n'), /SECRET|Coldco/);
  const kept = await page.evaluate(async () => {
    let all = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(name!); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      for (const s of db.objectStoreNames) all += JSON.stringify(await new Promise((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }));
      db.close();
    }
    return all;
  });
  assert.doesNotMatch(kept, /SECRET|Cliwrote/);
  await page.context().close();

  // --- a project folder opened in the browser: private/records.yaml -----------------------------------------------------
  const folder = await open({ width: 1280, height: 1000 }, '?view=plan');
  await folder.evaluate(async (house) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('villa', { create: true });
    for (const [n, v] of [['house.yaml', house], ['project.yaml', 'format: home-studio-project\nversion: 1\nid: made-up-1\nname: Villa\nhouse: house.yaml\n']] as const) { const w = await (await d.getFileHandle(n, { create: true })).createWritable(); await w.write(v); await w.close(); }
  }, HOUSE);
  await folder.keyboard.press('Escape');
  await folder.evaluate(() => document.getElementById('open-folder')!.click());
  await folder.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Things' && (window as any).studio.ed.source?.dir, null, { timeout: 20000 });
  await select(folder, 'stove');
  await folder.locator('[data-history=inventory] summary').click();
  await folder.locator('[data-history=inventory] [data-act=edit]').click();
  await folder.locator('#inv-serial').fill('SECRET-FOLDER');
  await folder.locator('[data-inventory-form] button[type=submit]').click();
  await folder.locator('[data-inventory-form]').waitFor({ state: 'detached' });
  const at = await folder.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('villa');
    const names: string[] = []; for await (const n of (d as any).keys()) names.push(n);
    return { names: names.sort(), text: await (await (await (await d.getDirectoryHandle('private')).getFileHandle('records.yaml')).getFile()).text() };
  });
  assert.deepEqual(at.names, ['house.yaml', 'private', 'project.yaml']);
  assert.match(at.text, /stove:\n\s+serial: SECRET-FOLDER/);
  await folder.context().close();

  // --- phone, Swedish -----------------------------------------------------------------------------------------------------
  const phone = await open({ width: 390, height: 844 }, undefined, 'sv');
  await select(phone, 'stove');
  await phone.locator('#sheet-line').tap();           // the low sheet names the selection; open it (#577)
  await phone.evaluate(() => { const d = document.querySelector('[data-history=inventory]') as HTMLDetailsElement; (d.querySelector('summary') as HTMLElement).click(); });
  await phone.evaluate(() => (document.querySelector('[data-history=inventory] [data-act=edit]') as HTMLElement).click());
  const box = phone.locator('[data-inventory-form]');
  assert.equal(await phone.evaluate(() => { const f = document.querySelector('[data-inventory-form]')!; return f.scrollWidth <= f.clientWidth + 1; }), true, 'fits the width');
  await box.scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-form-sv.png') });
  assert.match(await box.innerText(), /Serienummer/);
  await phone.context().close();
  assert.ok(existsSync(side));
  assert.deepEqual(errors, []);
  console.log('inventory: ok');
} finally { await browser.close(); await server.stop(true); }
