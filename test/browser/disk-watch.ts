// #473: something else changes the open house file. A dev-server house edited with the real CLI, and a file handle:
// taken in place when there are no edits (view, floor, selection stay; one undo step), asked about when there are
// (combine, a conflict, use the file, keep mine), never while something is under way, never from a half-written file,
// and saving never replaces a change unasked. Screenshots: DISK_SHOTS.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'disk-watch-')), file = join(dir, 'house.yaml');
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.DISK_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const HOUSE = `house: Watched   # keep me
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
  - id: upper
    name: Upper floor
    z: 2.75
    walls:
      - {id: u, from: [0, 0], to: [8, 0], outer: true}
    rooms: []
`;
await writeFile(file, HOUSE);
const server = serveEditor(() => new Map([['watched', dir]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });

const run = async (args: string[], stdin = '') => {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, '../../src/cli/main.ts'), ...args], { stdin: new Blob([stdin]), stdout: 'pipe', stderr: 'pipe' });
  const [code, out, err] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]);
  assert.equal(code, 0, out + err);
  return out;
};
/** An agent's edit, with the real command. */
const cli = async (ops: unknown[]) => {
  const revision = JSON.parse(await run(['inspect', file])).revision;
  await run(['edit', file, '--write', '--expect', revision], JSON.stringify(ops));
};

async function open(size: { width: number; height: number }, query: string, language = 'en') {
  const context = await browser.newContext({ viewport: size });
  await context.addInitScript((l) => {
    localStorage.setItem('home-studio:language', l);
    const w = window as any, p = w.FileSystemHandle?.prototype;
    w.showOpenFilePicker = async () => [await (await navigator.storage.getDirectory()).getFileHandle('house.yaml')];
    if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
  }, language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await answerAsks(page);
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + query);
  await page.waitForFunction((empty) => { const ed = (window as any).studio?.ed; return !!ed && (empty || ed.ready); }, !query.includes('example='), { timeout: 60000 });
  return page;
}
type P = Awaited<ReturnType<typeof open>>;
const ed = <T>(page: P, f: (ed: any) => T) => page.evaluate(`(${f})((window).studio.ed)`) as Promise<Awaited<T>>;
const text = (page: P) => ed(page, (e) => e.doc.toString() as string);
const wait = (page: P, part: string, gone = false) => page.waitForFunction(([p, g]) => (window as any).studio.ed.doc.toString().includes(p) !== g, [part, gone] as const, { timeout: 15000 });

try {
  const page = await open({ width: 1280, height: 860 }, '?example=watched&view=plan');
  const card = page.locator('#disk-offer'), act = (name: string) => card.locator(`[data-act=${name}]`).click();
  const move = (at: string) => page.evaluate((at) => { const e = (window as any).studio.ed; e.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], JSON.parse(at))); }, at);

  // --- no edits here: taken in place -------------------------------------------------------------------------------------
  await ed(page, (e) => { e.select(e.selectionFrom({ uid: 'sofa' })); e.vp.zoomBy?.(1.5); });
  await cli([{ op: 'item.set', id: 'table', name: 'Oak table' }]);
  await wait(page, 'Oak table');
  assert.equal(await ed(page, (e) => e.selection?.uid), 'sofa', 'the selection stays');
  assert.equal(await ed(page, (e) => e.dirty), false);
  assert.equal(await card.count(), 0);
  await page.screenshot({ path: join(shots, 'desktop-updated.png') });
  await page.locator('#undo').click();
  await wait(page, 'Oak table', true);
  assert.equal(await ed(page, (e) => e.dirty), true, 'taking it back is an edit of one’s own');
  await page.keyboard.press('Control+Shift+z');
  await wait(page, 'Oak table');
  assert.equal(await ed(page, (e) => e.dirty), false);

  // --- edits here: a card, nothing changed until chosen --------------------------------------------------------------------
  await move('[2.5, 2]');
  const before = await text(page);
  await cli([{ op: 'item.set', id: 'table', name: 'Ash table' }]);
  await card.waitFor({ timeout: 15000 });
  assert.equal(await text(page), before);
  await card.locator('summary').click();
  assert.match(await card.innerText(), /can be combined[\s\S]*Changed: 1 piece of furniture \(Ash table\) · Ground floor/);
  await page.screenshot({ path: join(shots, 'desktop-card.png') });
  await act('combine');
  await card.waitFor({ state: 'detached' });
  const both = await text(page);
  assert.match(both, /at: \[2\.5, 2\]/); assert.match(both, /Ash table.*# oak/); assert.match(both, /# keep me/);
  assert.equal(await ed(page, (e) => e.dirty), true);
  await page.keyboard.press('Control+z');
  await wait(page, 'Ash table', true);
  assert.equal(await text(page), before, 'one undo step');
  await page.keyboard.press('Control+Shift+z');
  await wait(page, 'Ash table');

  // --- the same thing changed in both ------------------------------------------------------------------------------------------
  await cli([{ op: 'item.set', id: 'sofa', name: 'Red sofa' }]);
  await card.waitFor({ timeout: 15000 });
  assert.match(await card.innerText(), /changed in both places:[\s\S]*Red sofa/);
  await page.screenshot({ path: join(shots, 'desktop-conflict.png') });
  await act('keep');
  await card.waitFor({ state: 'detached' });
  await page.evaluate(() => new Promise((r) => setTimeout(r, 5000)));
  assert.equal(await card.count(), 0, 'not asked again about the same text');
  await cli([{ op: 'item.set', id: 'sofa', name: 'Blue sofa' }]);
  await card.waitFor({ timeout: 15000 });
  await act('mine-wins');
  await card.waitFor({ state: 'detached' });
  assert.match(await text(page), /name: Sofa, at: \[2\.5, 2\]/);
  await ed(page, (e) => e.undo());
  await ed(page, (e) => e.redo());

  // --- half-written, then whole; and not while a dialog is open ------------------------------------------------------------------
  const now = await readFile(file, 'utf8');
  await writeFile(file, now.slice(0, now.indexOf('Blue sofa')));
  await page.evaluate(() => new Promise((r) => setTimeout(r, 5000)));
  assert.equal(await card.count(), 0);
  await page.evaluate(() => { const d = document.createElement('dialog'); d.id = 'test-dialog'; document.body.append(d); d.showModal(); });
  await writeFile(file, now.replace('Blue sofa', 'Green sofa'));
  await page.evaluate(() => new Promise((r) => setTimeout(r, 5000)));
  assert.equal(await card.count(), 0);
  await page.evaluate(() => document.getElementById('test-dialog')!.remove());
  await card.waitFor({ timeout: 15000 });
  await act('disk');
  await card.waitFor({ state: 'detached' });
  assert.match(await text(page), /Green sofa/);
  assert.equal(await ed(page, (e) => e.dirty), false);
  assert.equal(await readFile(file, 'utf8'), now.replace('Blue sofa', 'Green sofa'), 'the editor wrote nothing');
  await page.context().close();

  // --- a file handle: the watch, then saving over a change it was told to leave -------------------------------------------------
  const own = await open({ width: 1280, height: 860 }, '?view=plan');
  const put = (t: string) => own.evaluate(async (t) => { const w = await (await (await navigator.storage.getDirectory()).getFileHandle('house.yaml', { create: true })).createWritable(); await w.write(t); await w.close(); }, t);
  const onDisk = () => own.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('house.yaml')).getFile()).text());
  await put(HOUSE);
  await own.evaluate(() => document.getElementById('start-open')!.click());
  await own.waitForFunction(() => (window as any).studio.ed.source?.handle && (window as any).studio.ed.ready);
  await put(HOUSE.replace('name: Table', 'name: Desk'));
  await wait(own, 'name: Desk');
  await ed(own, (e) => e.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [3, 2])));
  await own.click('#save');
  await own.waitForFunction(() => !(window as any).studio.ed.dirty);
  const saved = await onDisk();
  assert.match(saved, /name: Desk/); assert.match(saved, /at: \[3, 2\]/);
  await own.evaluate(() => new Promise((r) => setTimeout(r, 5000)));
  assert.equal(await own.locator('#disk-offer').count(), 0, 'its own save is not a change by something else');
  await ed(own, (e) => e.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [4, 2])));
  await put(saved.replace('name: Desk', 'name: Bench'));
  await own.click('#save');                                                     // before the watch has looked
  const dialog = own.locator('dialog[open]');
  await dialog.waitFor();
  await dialog.locator('button', { hasText: 'Combine…' }).click();
  await own.locator('#disk-offer [data-act=combine]').click();
  await own.locator('#disk-offer').waitFor({ state: 'detached' });
  await own.click('#save');
  await own.waitForFunction(() => !(window as any).studio.ed.dirty);
  assert.match(await onDisk(), /at: \[4, 2\][\s\S]*name: Bench/);
  await own.context().close();

  // --- phone, Swedish --------------------------------------------------------------------------------------------------------------
  await writeFile(file, HOUSE);
  const phone = await open({ width: 390, height: 844 }, '?example=watched&view=plan', 'sv');
  await ed(phone, (e) => e.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [3, 2])));
  await cli([{ op: 'item.set', id: 'sofa', name: 'Red sofa' }]);
  await phone.locator('#disk-offer').waitFor({ timeout: 15000 });
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#disk-offer button')].every((b) => b.getBoundingClientRect().right <= innerWidth)), true);
  await phone.screenshot({ path: join(shots, 'phone-conflict-sv.png') });
  await phone.context().close();
  assert.deepEqual(errors, []);
  console.log('disk watch: ok');
} finally { await browser.close(); await server.stop(true); }
