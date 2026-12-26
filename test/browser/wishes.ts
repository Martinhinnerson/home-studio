// Browser check of the Wishes list (#396): bun test/browser/wishes.ts (installed Chrome or CHROME_PATH).
// The wishes have a drawer of their own (#713), apart from the task drawer, with and without a development server.
// A made-up register beside a copy of the small villa: the open wishes show what they are about, a click selects the
// thing on the plan (or says it is gone); reply, done and undo write the file; a change made meanwhile is not written
// over; a wish is added for the selected room; Swedish, dark, on a phone. A to-do list of the fake Home Assistant: asked
// for only with the drawer open, picked, listed beside the file's wishes and shown on the plan, only todo.get_items.
// A house opened as a folder (handles from the browser's private file system): the same list from the browser, a change
// made meanwhile kept, a new register; a single file says where wishes can be kept and offers it. While a building design
// is shown, a thing only the design has gets no wish, and a wish for a thing it lacks says so.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAlt } from '../../src/cli/alt.ts';
import { chromium, serveEditor, track } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';

const dir = mkdtempSync(join(tmpdir(), 'wishes-browser-')), file = join(dir, 'register.json');
cpSync(join(import.meta.dir, '../../examples/small-villa/house.yaml'), join(dir, 'house.yaml'));
const open = (text: string, more: object = {}) => ({ text, created: '2026-12-20T10:00', status: 'open', ...more });
writeFileSync(file, JSON.stringify({ version: 1, custom: { kept: true }, items: {
  'door:front-door': { requests: [open('The door is black with a glass strip', { flag: 7 })] },
  'door:gone': { requests: [open('<img src=x onerror="window.__bad=1">')] },
  'floor:ground:kitchen': { props: { Paint: 'white' }, requests: [open('A darker floor', { replies: ['Agent: how dark?'] })] },
  'window:ground:kitchen:e1': { requests: [open('Wider window')] },
} }, null, 1));
const read = () => JSON.parse(readFileSync(file, 'utf8'));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const item = (uid: string, summary: string, description?: string) => ({ uid, summary, status: 'needs_action', ...(description ? { description } : {}) });
const fake = track(startFakeHa(FAKE_TOKEN, { todo: { 'todo.house': { name: 'House wishes', items: [
  item('u1', 'Black handle on the front door', 'el=door:front-door floor=ground at=1,1,1\nAgent: brass or black?'),
  item('u2', 'More hooks <img src=x onerror="window.__bad=2">'),
] } } }));
const cottages = join(dir, 'cottages'), plot = join(cottages, 'house.yaml');
mkdirSync(cottages);
cpSync(join(import.meta.dir, '../fixtures/buildings/two-cottages.yaml'), plot);
await createAlt(plot, 'one-big', { building: 'Cottage 1', box: [7, 5], height: 2.6 });
await createAlt(plot, 'one-bench', { building: 'Cottage 1', ops: [{ op: 'item.add', floor: 'c1', type: 'box', id: 'bench', name: 'Bench', at: [2, 2], size: [1.2, 0.4, 0.45] }] });
writeFileSync(join(cottages, 'register.json'), JSON.stringify({ version: 1, items: { 'floor:c1:c1-room': { requests: [open('Warmer floor')] } } }));
const server = serveEditor(() => new Map([['villa', dir], ['cottages', cottages]]), 0, true, join(dir, 'tasks'));
const plain = serveEditor(() => new Map());
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  // 409: the stale change below; 503: the panel asking a server without Home Assistant for entities
  const asked: string[] = [], sent: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/ha/wishes')) asked.push(r.method()); });
  page.on('response', (r) => { if (r.url().includes('/api/ha/')) void r.text().then((x) => sent.push(x), () => {}); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/409|503/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${server.url}?example=villa&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  /** House tab ▸ This house ▸ Wishes…, as a person opens them. */
  const openWishes = async () => { await page.click('#panel-tabs [data-tab=house]'); await page.click('#menu-wishes'); await page.waitForSelector('#wishes-drawer:not(.hidden)'); };
  await page.waitForSelector('#menu-wishes:not([hidden])', { state: 'attached' });
  await page.waitForSelector('#tasks-button:not([hidden])');
  assert.deepEqual(asked, [], 'Home Assistant is not asked while the drawer is closed');
  await openWishes();
  await page.waitForSelector('#wishes-title:text("Wishes (4)")');
  await page.waitForSelector('.wish-ha-said:text("Home Assistant is not set up")');
  await page.waitForSelector('.wish');
  // only the wishes: nothing of the developer's tasks
  assert.equal(await page.locator('#wishes-drawer :is(.task-form, .task-list, .annotations, #task-title)').count(), 0);
  assert.equal(await page.locator('#tasks-drawer .wishes').count(), 0);
  assert.doesNotMatch(await page.textContent('#wishes-drawer') ?? '', /agent(s)\b|Priority|\?example=|Task/);
  // the task drawer takes its place, with one line that leads back; the count is of tasks, not of wishes
  await page.click('#tasks-button');
  await page.waitForSelector('#wishes-drawer.hidden', { state: 'attached' });
  assert.ok(await page.locator('#tasks-drawer #task-title').isVisible());
  assert.ok(await page.locator('#tasks-button .task-count').isHidden(), 'four wishes, no tasks');
  await page.click('#tasks-drawer .task-wishes-link');
  await page.waitForSelector('#tasks-drawer.hidden', { state: 'attached' });
  await page.waitForSelector('#wishes-drawer:not(.hidden) .wish');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'wishes-title');
  const rows = page.locator('.wish'), row = (text: string) => rows.filter({ hasText: text });
  const selection = () => page.evaluate(() => { const s = (window as any).studio.ed.selection; return s ? [s.kind, s.src ?? s.uid ?? `${s.wall}#${s.index}`] : null; });
  assert.equal(await page.textContent('#wishes-title'), 'Wishes (4)');
  assert.match(await row('glass strip').textContent() ?? '', /Front door · Ground floor · 2026-12-20 10:00/);
  assert.match(await row('darker floor').textContent() ?? '', /(?<!Floor )Kitchen and dining · Ground floor.*Agent: how dark\?/);
  assert.match(await row('onerror').textContent() ?? '', /Not found in the house: door:gone/);
  assert.equal(await page.evaluate(() => (window as any).__bad), undefined);

  await row('glass strip').locator('.wish-what').click();
  assert.deepEqual(await selection(), ['opening', 'ground.walls[4]#0']);
  await row('darker floor').locator('.wish-what').click();
  assert.equal((await selection())?.[0], 'room');
  await row('Wider window').locator('.wish-what').click();
  assert.match(String((await selection())?.[1]), /^ground\.walls\[3\]#\d$/);
  await row('onerror').locator('.wish-what').click();
  assert.match(await page.textContent('.wish-message') ?? '', /Not found in the house/);

  // reply, tick off, undo
  await row('glass strip').locator('button:text("Reply")').click();
  await page.fill('.wish textarea', 'Left or right of the handle?');
  await page.click('.wish button:text("Send")');
  await page.waitForSelector('.wish-reply:text("Left or right of the handle?")');
  assert.deepEqual(read().items['door:front-door'].requests[0].replies, ['Left or right of the handle?']);
  await row('glass strip').locator('button:text("Done")').click();
  await page.waitForFunction(() => document.querySelectorAll('.wish').length === 3);
  assert.equal(read().items['door:front-door'].requests[0].status, 'done');
  await page.click('.wish-message button:text("Undo")');
  await page.waitForFunction(() => document.querySelectorAll('.wish').length === 4);
  assert.deepEqual(read().items['door:front-door'].requests[0], open('The door is black with a glass strip', { flag: 7, replies: ['Left or right of the handle?'] }));
  assert.deepEqual(read().custom, { kept: true });

  // changed outside meanwhile: not written over, and the latest is shown
  const outside = read();
  outside.items['floor:ground:kitchen'].requests[0].replies.push('Agent: oak?');
  writeFileSync(file, JSON.stringify(outside));
  await row('darker floor').locator('button:text("Done")').click();
  await page.waitForSelector('.wish-reply:text("Agent: oak?")');
  assert.match(await page.textContent('.wish-message') ?? '', /changed somewhere else/);
  assert.equal(read().items['floor:ground:kitchen'].requests[0].status, 'open');

  // add one for the selected room
  await row('darker floor').locator('.wish-what').click();
  assert.match(await page.textContent('.wish-add label') ?? '', /New wish for .*Kitchen and dining/);
  await page.fill('#wish-new', 'A shelf by the window');
  await page.click('.wish-add button');
  await page.waitForFunction(() => document.querySelectorAll('.wish').length === 5);
  const added = read().items['floor:ground:kitchen'];
  assert.equal(added.requests[1].text, 'A shelf by the window');
  assert.equal(added.requests[1].status, 'open');
  assert.equal(added.requests[1].at.length, 3);
  assert.deepEqual(added.props, { Paint: 'white' });
  if (shots) await page.screenshot({ path: join(shots, 'wishes-desktop.png') });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false, 'the house is not edited');

  // closed and opened again, by the button and by Escape
  await page.click('#wishes-drawer .task-close');
  await page.waitForSelector('#wishes-drawer.hidden', { state: 'attached' });
  await openWishes();
  await page.keyboard.press('Escape');
  await page.waitForSelector('#wishes-drawer.hidden', { state: 'attached' });
  await openWishes();
  await page.waitForSelector('#wishes-drawer .wish');

  // a to-do list of Home Assistant: picked, listed with the others, shown on the plan, read only
  process.env.HA_URL = fake.url; process.env.HA_TOKEN = FAKE_TOKEN;          // the fake on this computer
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForSelector('#wish-list-pick');
  await page.waitForSelector('#wish-list-pick option[value="todo.house"]', { state: 'attached' });
  assert.equal(fake.rest.length, 0);
  await page.focus('#wish-list-pick');
  await page.selectOption('#wish-list-pick', 'todo.house');
  await page.waitForSelector('.wish-from-ha');
  assert.equal(await page.textContent('#wishes-title'), 'Wishes (7)');
  assert.match(await row('Black handle').textContent() ?? '', /Front door · Ground floor · From Home Assistant.*Agent: brass or black\?/);
  assert.match(await row('More hooks').textContent() ?? '', /No place given · From Home Assistant/);
  assert.equal(await page.locator('.wish-from-ha .wish-actions').count(), 0, 'nothing to tick off or answer here');
  assert.equal(await page.evaluate(() => (window as any).__bad), undefined);
  assert.match(await page.textContent('.wish-ha-said') ?? '', /Answer and tick off those from Home Assistant there/);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await row('Black handle').locator('.wish-what').focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await selection(), ['opening', 'ground.walls[4]#0']);
  await row('More hooks').locator('.wish-what').click();
  assert.match(await page.textContent('.wish-message') ?? '', /no place in the house/);
  if (shots) await page.screenshot({ path: join(shots, 'wishes-ha-desktop.png') });
  assert.ok(fake.rest.length && fake.rest.every((r) => r.path === '/api/services/todo/get_items?return_response' && r.body.entity_id === 'todo.house'));
  assert.deepEqual(fake.calls, []);
  assert.ok(!(sent.join('') + await page.content()).includes(FAKE_TOKEN), 'the token stays on the server');
  delete fake.todo['todo.house'];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForSelector('.wish-ha-said:text("Home Assistant has no to-do list.")');
  assert.equal(await page.locator('.wish-from-ha').count(), 0);
  fake.todo['todo.other'] = { name: 'Other', items: [] };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForSelector('.wish-ha-said:text("todo.house is no longer in Home Assistant")');
  fake.todo['todo.house'] = { name: 'House wishes', items: [item('u1', 'Black handle on the front door', 'el=door:front-door')] };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForSelector('.wish-from-ha');

  // Swedish, dark, on a phone: nothing wider than the drawer, and a click closes it to show the thing
  await page.evaluate(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => (document.getElementById('menu-wishes') as HTMLButtonElement).click());
  await page.waitForSelector('#wishes-drawer:not(.hidden) .wish');
  await page.waitForSelector('.wish-from-ha:has-text("Från Home Assistant")');
  assert.match(await page.textContent('#wishes-title') ?? '', /Önskemål \(6\)/);
  await page.locator('#wish-list-pick').scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: join(shots, 'wishes-ha-phone-sv-dark.png') });
  await row('glass strip').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => { const d = document.getElementById('wishes-drawer')!; return d.scrollWidth <= d.clientWidth; }), true);
  if (shots) await page.screenshot({ path: join(shots, 'wishes-phone-sv-dark.png') });
  await row('glass strip').locator('.wish-what').click();
  await page.waitForSelector('#wishes-drawer.hidden', { state: 'attached' });
  assert.equal((await selection())?.[0], 'opening');

  // While a building design is shown (#713): File > Wishes… goes back to the present, as the rest of the File menu does.
  // With the drawer already open the wishes are still the house's.
  await page.evaluate(() => { localStorage.setItem('home-studio:language', 'en'); localStorage.setItem('home-studio:theme', 'light'); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}?example=cottages&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const site = () => page.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
  const section = '#properties details.designs[data-designs="Cottage 1"]';
  const design = async (key: string) => {
    await page.evaluate(() => (window as any).studio.ed.select(null));          // the designs are listed with nothing selected
    await page.waitForSelector(section, { state: 'attached' });
    // as a person opens it (test/browser/designs.ts): the list is drawn only then, and the panel may draw the section anew
    if (!await page.$eval(section, (e) => (e as HTMLDetailsElement).open)) await page.$eval(`${section} > summary`, (e) => (e as HTMLElement).click());
    await page.waitForSelector(`${section} .design-list`, { state: 'attached' });
    await page.locator(`${section} li[data-design="${key}"] [data-act=show]`).evaluate((e: HTMLElement) => e.click());
    await page.waitForFunction((key) => { const ed = (window as any).studio.ed; return ed.designs?.shown.get('Cottage 1')?.file === key && ed.ready && !ed.building; }, key);
  };
  await site();
  await design('one-bench');
  await openWishes();
  await page.waitForFunction(() => !(window as any).studio.ed.designs);
  await page.waitForSelector('.wish-what:has-text("Warmer floor")');
  await design('one-bench');                     // the drawer stays open
  // the design gives what it adds an id of its own
  assert.equal(await page.evaluate(() => { const ed = (window as any).studio.ed, uid = 'cottage-1-bench'; ed.select({ kind: 'item', uid, path: ['floors', 1, 'furniture', 0], label: 'Bench' }); return !!ed.doc.findItem(uid); }), true);
  await page.waitForSelector('.wish-hint:has-text("This is only in the design shown")');
  assert.ok(await page.locator('.wish-add').isHidden());
  await design('one-big');
  await page.waitForSelector('.wish.gone small:has-text("not in the design shown")');
  await page.click('.wish-what:has-text("Warmer floor")');
  await page.waitForSelector('.wish-message:has-text("Go back to the present")');
  await page.evaluate(() => (window as any).studio.ed.leaveDesigns());
  await page.waitForSelector('.wish:not(.gone) .wish-what:has-text("Warmer floor")');
  // A house opened in the browser, with no server's help. The folders are real handles of the browser's private file
  // system; the pickers hand one out by name.
  const own = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  own.on('pageerror', e => errors.push(e.message));
  own.on('console', m => { if (m.type() === 'error' && !/409|503|404/.test(m.text())) errors.push(m.text()); });
  const used: string[] = [];
  own.on('request', (r) => { if (r.url().includes('/api/wishes') || r.url().includes('/api/ha/wishes')) used.push(r.url()); });
  await own.addInitScript(() => {
    const w = window as any, at = () => navigator.storage.getDirectory();
    w.showDirectoryPicker = async () => (await at()).getDirectoryHandle(sessionStorage.getItem('pick')!, { create: true });
    w.showOpenFilePicker = async () => [await (await (await at()).getDirectoryHandle('Single', { create: true })).getFileHandle('house.yaml')];
    const p = (w.FileSystemHandle ?? {}).prototype;
    if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
  });
  await own.goto(String(server.url));
  await own.waitForSelector('#new-house');
  const put = (path: string, text: string) => own.evaluate(async ([path, text]) => {
    const parts = path!.split('/');
    let d = await navigator.storage.getDirectory();
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const out = await (await d.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await out.write(text!);
    await out.close();
  }, [path, text]);
  const get = (path: string) => own.evaluate(async (path) => {
    const parts = path.split('/');
    try {
      let d = await navigator.storage.getDirectory();
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
      return await (await (await d.getFileHandle(parts.at(-1)!)).getFile()).text();
    } catch { return null; }
  }, path);
  const yaml = readFileSync(join(dir, 'house.yaml'), 'utf8'), register = 'Villa.hstudio/private/register.json';
  await put('Villa.hstudio/project.yaml', 'format: home-studio-project\nversion: 1\nid: villa-1\nname: Villa\n');
  await put('Villa.hstudio/house.yaml', yaml);
  await put(register, JSON.stringify({ version: 1, custom: { kept: true }, items: { 'door:front-door': { requests: [open('Folder wish', { flag: 7 })] } } }));
  await put('Plain/house.yaml', yaml);
  await put('Single/house.yaml', yaml);
  const theirs = async () => JSON.parse((await get(register))!);
  const openFolder = async (name: string) => {
    const was = await own.evaluate((n) => { sessionStorage.setItem('pick', n); return (window as any).studio.ed.session as number; }, name);
    await own.evaluate(() => (document.getElementById('open-folder') as HTMLButtonElement).click());
    await own.waitForFunction((w) => { const ed = (window as any).studio.ed; return ed.ready && ed.session !== w && ed.source?.dir; }, was);
    if (!await own.locator('#wishes-drawer:not(.hidden)').count()) await own.evaluate(() => (document.getElementById('menu-wishes') as HTMLButtonElement).click());
  };
  const list = own.locator('.wish'), one = (text: string) => list.filter({ hasText: text });
  const count = (n: number) => own.waitForFunction((n) => document.querySelectorAll('.wish').length === n, n);

  await openFolder('Villa.hstudio');
  await own.waitForSelector('.wish-where:text("Kept in private/register.json")');
  await count(1);
  await one('Folder wish').locator('button:text("Reply")').click();
  await own.fill('.wish textarea', 'Which black?');
  await own.click('.wish button:text("Send")');
  await own.waitForSelector('.wish-reply:text("Which black?")');
  assert.deepEqual((await theirs()).items['door:front-door'].requests[0], open('Folder wish', { flag: 7, replies: ['Which black?'] }));
  // another program writes meanwhile: its change is kept beside the one made here
  const other = await theirs();
  other.items['floor:ground:kitchen'] = { requests: [open('From the card')] };
  await put(register, JSON.stringify(other));
  await one('Folder wish').locator('button:text("Done")').click();
  await own.waitForSelector('.wish-what:has-text("From the card")');
  let now = await theirs();
  assert.equal(now.items['door:front-door'].requests[0].status, 'done');
  assert.equal(now.items['floor:ground:kitchen'].requests[0].text, 'From the card');
  assert.deepEqual(now.custom, { kept: true });
  await own.click('.wish-message button:text("Undo")');
  await count(2);
  // the wish itself was changed meanwhile: not written over
  now = await theirs();
  now.items['floor:ground:kitchen'].requests[0].replies = ['Agent: oak?'];
  await put(register, JSON.stringify(now));
  await one('From the card').locator('button:text("Done")').click();
  await own.waitForSelector('.wish-reply:text("Agent: oak?")');
  assert.match(await own.textContent('.wish-message') ?? '', /changed somewhere else/);
  assert.equal((await theirs()).items['floor:ground:kitchen'].requests[0].status, 'open');
  await own.click('.wish-what:has-text("Folder wish")');
  await own.fill('#wish-new', 'A hook by the door');
  await own.click('.wish-add button');
  await count(3);
  assert.equal((await theirs()).items['door:front-door'].requests[1].text, 'A hook by the door');
  assert.equal(await own.evaluate(() => (window as any).studio.ed.history.canUndo), false);
  await put(register, '{broken');
  await own.evaluate(() => window.dispatchEvent(new Event('focus')));
  await own.waitForSelector('.wish-message:has-text("private/register.json could not be read")');
  if (shots) await own.screenshot({ path: join(shots, 'wishes-folder-unreadable.png') });
  assert.equal(await get(register), '{broken');

  // a plain folder with no register yet: the first wish makes one beside the house
  await openFolder('Plain');
  await own.waitForSelector('.wish-where:text("A new wish is kept in register.json")');
  await own.waitForSelector('.wish-list li:text("No open wishes.")');
  assert.equal(await get('Plain/register.json'), null);
  await own.evaluate(() => (window as any).studio.ed.select({ kind: 'room', src: 'ground.rooms[0]', path: ['floors', 0, 'rooms', 0], label: 'Room' }));
  await own.fill('#wish-new', 'First wish here');
  await own.click('.wish-add button');
  await count(1);
  assert.equal(Object.values(JSON.parse((await get('Plain/register.json'))!).items as object)[0].requests[0].text, 'First wish here');
  assert.match(await own.textContent('.wish-where') ?? '', /^Kept in register\.json/);

  // a single file: said plainly, with the two ways on; saving as a project gives the wishes a place
  const session = await own.evaluate(() => (window as any).studio.ed.session as number);
  await own.evaluate(() => (document.getElementById('open') as HTMLButtonElement).click());
  await own.waitForFunction((was) => { const ed = (window as any).studio.ed; return ed.ready && ed.session !== was && !ed.source?.dir; }, session);
  await own.waitForSelector('.wish-hint:has-text("opened as a single file")');
  assert.equal(await own.locator('.wish').count(), 0);
  assert.ok(await own.locator('.wish-ways button:text("Open house folder…")').isVisible());
  assert.ok(await own.locator('.wish-add').isHidden());
  // the instructions for agents say it too, and ask the server nothing about a house that it does not have
  await own.waitForSelector('.annotation-list:has-text("saved beside a served house")', { state: 'attached' });
  assert.equal(await own.locator('.annotations .task-message').textContent(), '');
  if (shots) await own.screenshot({ path: join(shots, 'wishes-single-file.png') });
  await own.setViewportSize({ width: 390, height: 780 });
  await own.locator('.wish-ways').scrollIntoViewIfNeeded();
  assert.equal(await own.evaluate(() => { const d = document.getElementById('wishes-drawer')!; return d.scrollWidth <= d.clientWidth; }), true);
  if (shots) await own.screenshot({ path: join(shots, 'wishes-single-file-phone.png') });
  await own.setViewportSize({ width: 1280, height: 800 });
  await own.evaluate(() => sessionStorage.setItem('pick', 'Homes'));
  await own.click('.wish-ways button:text("Save as project…")');
  await own.fill('#pj-name', 'Saved');
  await own.click('.pj-dialog button[type=submit]');
  await own.waitForSelector('.wish-where:text("A new wish is kept in private/register.json")');
  assert.ok(await own.locator('.wish-ways').isHidden());
  assert.deepEqual(used, [], 'no server is asked for a house opened in the browser');

  // a server without tasks, as the online editor (#699): House tab ▸ Wishes… is there, with nothing but the wishes
  await own.goto(String(plain.url));
  await own.waitForSelector('#new-house');
  await put('Villa.hstudio/project.yaml', 'format: home-studio-project\nversion: 1\nid: villa-1\nname: Villa\n');
  await put('Villa.hstudio/house.yaml', yaml);
  await put(register, JSON.stringify({ version: 1, items: { 'door:front-door': { requests: [open('Online wish')] } } }));
  await own.waitForSelector('#menu-wishes:not([hidden])', { state: 'attached' });
  assert.ok(await own.locator('#tasks-button').isHidden());
  await own.evaluate(() => { sessionStorage.setItem('pick', 'Villa.hstudio'); (document.getElementById('open-folder') as HTMLButtonElement).click(); });
  await own.waitForFunction(() => { const ed = (window as any).studio.ed; return ed.ready && ed.source?.dir; });
  await own.click('#panel-tabs [data-tab=house]');
  await own.click('#menu-wishes');
  await own.waitForSelector('.wish-what:has-text("Online wish")');
  assert.equal(await own.locator('#task-title, #tasks-drawer').count(), 0, 'no task drawer');
  if (shots) await own.screenshot({ path: join(shots, 'wishes-online.png') });
  await one('Online wish').locator('button:text("Done")').click();
  await count(0);
  assert.equal((await theirs()).items['door:front-door'].requests[0].status, 'done');
  await own.keyboard.press('Escape');
  await own.waitForSelector('#wishes-drawer.hidden', { state: 'attached' });
  assert.deepEqual(errors, []);
  console.log('wishes: ok');
} finally {
  await browser.close();
  server.stop(true);
  plain.stop(true);
  fake.stop();
  rmSync(dir, { recursive: true, force: true });
}
