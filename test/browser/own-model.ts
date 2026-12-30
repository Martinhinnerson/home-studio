// A .glb of the person's own (#343): dropped on the drawing of a house opened as a folder, shown there, given up,
// dropped again in centimetres, placed, written beside the house, undone and redone, saved and reopened; a second
// file of the same name; files that cannot be used; another house's model of the same name; and the Furniture
// tab's button on a phone, in Swedish, where nothing can be written. Screenshots go to SHOTS when it is set.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';
import { glb } from './glb-fixture.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-model-')), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
mkdirSync(join(tmp, 'house'));
writeFileSync(join(tmp, 'house/house.yaml'), yaml);
writeFileSync(join(tmp, 'Oak chair.glb'), glb([50, 60, 90]));
const server = serveEditor(() => new Map([['workshop', join(tmp, 'house')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const last = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.at(-1));
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
/** What the file manager does: a file let go over `target` at a place on the screen. */
const drop = (page: Page, name: string, bytes: Uint8Array, [x, y]: [number, number], target = '#viewport canvas') => page.evaluate(([name, bytes, x, y, target]) => {
  const data = new DataTransfer();
  data.items.add(new File([new Uint8Array(bytes)], name));
  const el = document.querySelector(target)!;
  return ['dragover', 'drop'].map((type) => !el.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true })));
}, [name, [...bytes], x, y, target] as const);
const said = (page: Page, re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#toast')?.textContent ?? ''), re.source);
const files = (page: Page, folder = 'house') => page.evaluate(async (folder) => {
  try {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(folder)).getDirectoryHandle('models');
    const out: string[] = [];
    for await (const k of (d as any).keys()) out.push(k);
    return out.sort();
  } catch { return []; }
}, folder);
const write = (page: Page, folder: string, path: string, data: string | number[]) => page.evaluate(async ([folder, path, data]) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
  const parts = path.split('/');
  for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
  const w = await (await d.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await w.write(typeof data === 'string' ? data : new Uint8Array(data));
  await w.close();
}, [folder, path, data] as const);
const openFolder = async (page: Page, folder = 'house') => {
  await page.evaluate((f) => { (window as any).pickFolder = f; }, folder);
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction((f) => (window as any).studio.ed.source?.label?.includes(`${f}/house.yaml`), folder);
  await ready(page);
  await page.click('#views [data-view=plan]');
  await ready(page);
};
/** The drawn width, depth and height of the model on an item: from the meshes themselves. */
const drawn = (page: Page, uid: string) => page.evaluate((uid) => {
  const { vp } = (window as any).studio, [o] = vp.objectsWhere((x: any) => x.uid === uid);
  let lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9], color = '';
  o.traverse((m: any) => {
    if (!m.isMesh) return;
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox;
    lo = lo.map((v, i) => Math.min(v, b.min.getComponent(i))); hi = hi.map((v, i) => Math.max(v, b.max.getComponent(i)));
    color ||= [m.material].flat()[0].color?.getHexString?.() ?? '';
  });
  return { size: hi.map((v, i) => Math.round((v - lo[i]) * 100) / 100), color };
}, uid);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle((window as any).pickFolder, { create: true }); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await answerAsks(page);
  await page.goto(String(server.url));
  await write(page, 'house', 'house.yaml', yaml);
  await openFolder(page);
  const before = await text(page);

  // given up: nothing in the house, nothing in its folder
  const chair = glb([0.5, 0.6, 0.9]);
  assert.deepEqual(await drop(page, 'Oak chair.glb', chair, await at(page, 2, 2)), [true, true], 'taken, so that the browser does not open it');
  await page.locator('.file-size').waitFor();
  await shot(page, 'desktop-plan-preview');
  await page.keyboard.press('Escape');
  await page.click('#views [data-view=floor]');
  await ready(page);
  const uids = () => page.evaluate(() => { const out: string[] = []; (window as any).studio.vp.objectsWhere((x: any) => { if (x.uid) out.push(x.uid); return false; }); return out; });
  const had = await uids();
  await drop(page, 'Oak chair.glb', chair, await at(page, 2, 2));
  await page.waitForFunction((n) => { let k = 0; (window as any).studio.vp.objectsWhere((x: any) => { if (x.uid) k++; return false; }); return k > n; }, had.length);
  await shot(page, 'desktop-preview');
  await page.keyboard.press('Escape');
  await page.waitForFunction((n) => { let k = 0; (window as any).studio.vp.objectsWhere((x: any) => { if (x.uid) k++; return false; }); return k === n; }, had.length);
  await page.click('#views [data-view=plan]');
  await ready(page);
  assert.equal(await text(page), before);
  assert.deepEqual(await files(page), []);

  // in centimetres: read as such, and changeable; then placed, and only now written
  await drop(page, 'Oak chair.glb', glb([50, 60, 90]), await at(page, 2, 2));
  await page.locator('.file-size').waitFor();
  const unit = page.locator('#tool-options select');
  assert.equal(await unit.inputValue(), 'cm');
  assert.match(await page.locator('.file-size').innerText(), /0\.50? m × 0\.60? m × 0\.90? m/);
  await unit.selectOption('in');
  assert.match(await page.locator('.file-size').innerText(), /^1\.27 m/);
  await unit.selectOption('cm');
  await page.mouse.click(...await at(page, 2.5, 2));
  await said(page, /Model kept as models\/oak-chair-2\.glb/);        // the first file's name stays its own while this page is open
  await ready(page);
  let item = await last(page);
  assert.deepEqual([item.model, item.size, item.keep_materials], ['models/oak-chair-2.glb', [0.5, 0.6, 0.9], true]);
  assert.match(item.name, /^Oak chair/);
  assert.deepEqual(await files(page), ['oak-chair-2.glb']);
  const look = await drawn(page, item.id);
  assert.deepEqual(look.size.map((v) => Math.round(v * 10)).sort((a, b) => a - b), [5, 6, 9]);
  assert.ok(parseInt(look.color.slice(0, 2), 16) > 150 && parseInt(look.color.slice(2, 4), 16) < 90, 'its own red: ' + look.color);
  await shot(page, 'desktop-placed');
  const placed = await text(page);
  assert.ok(placed.startsWith('# a comment that must survive'));
  await page.keyboard.press('Control+z');
  assert.equal(await text(page), before, 'one step of undo');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await text(page), placed);
  await ready(page);

  // saved, reopened
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  await page.goto(page.url().split('?')[0]!);
  await openFolder(page);
  assert.deepEqual((await drawn(page, item.id)).size, look.size);
  // the same file again uses the same file; another of its name gets its own
  const free = await at(page, 1, 1);
  await drop(page, 'oak chair 2.glb', glb([50, 60, 90]), free);
  await page.locator('.file-size').waitFor();
  await page.mouse.click(...free);
  await ready(page);
  assert.equal((await last(page)).model, 'models/oak-chair-2.glb');
  await drop(page, 'oak chair 2.glb', glb([1, 1, 1]), free);
  await page.locator('.file-size').waitFor();
  await page.mouse.click(...free);
  await said(page, /models\/oak-chair-2-2\.glb/);
  assert.deepEqual(await files(page), ['oak-chair-2-2.glb', 'oak-chair-2.glb']);

  // what cannot be used is said, and changes nothing; beside the drawing nothing happens at all
  const now = await text(page);
  await drop(page, 'plan.pdf', new TextEncoder().encode('%PDF-1.7 not a model'), free);
  await said(page, /plan\.pdf is not a model that can be read/);
  await drop(page, 'broken.glb', chair.slice(0, 60), free);
  await said(page, /broken\.glb could not be read/);
  await drop(page, 'small.glb', glb([1, 1, 1], { extensionsRequired: ['KHR_draco_mesh_compression'] }), free);
  await said(page, /compressed \(Draco\)/);
  assert.deepEqual(await drop(page, 'Oak chair.glb', chair, [1200, 400], '#panel, #properties'), [true, true]);
  assert.equal(await text(page), now);
  assert.equal(await page.locator('.file-size').count(), 0);

  // another house has another model of that name
  await write(page, 'second', 'house.yaml', placed);
  await write(page, 'second', 'models/oak-chair-2.glb', [...glb([50, 60, 90], { materials: [{ name: 'Blue', pbrMetallicRoughness: { baseColorFactor: [0.02, 0.02, 0.8, 1] } }] })]);
  await openFolder(page, 'second');
  item = await last(page);
  assert.equal(item.model, 'models/oak-chair-2.glb');
  const other = (await drawn(page, item.id)).color;
  assert.ok(parseInt(other.slice(4), 16) > 150 && parseInt(other.slice(0, 2), 16) < 90, 'its own blue, not the first house\'s red: ' + other);
  await ctx.close();

  // a phone, in Swedish, on the server's example: nothing can be written, and that is said
  const small = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true });
  await small.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const phone = await small.newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  const notFound: string[] = [];      // an example has no such files: none is asked for (#709)
  phone.on('response', (r) => { if (r.status() === 404 && /\/(references|models)\//.test(r.url())) notFound.push(r.url()); });
  await phone.goto(`${server.url}?example=workshop&view=plan`);
  await ready(phone);
  await phone.locator('#tools [data-tool=furniture]').tap();
  const button = phone.locator('.own-model');
  await button.scrollIntoViewIfNeeded();
  await shot(phone, 'phone-sv-button');
  const [chooser] = await Promise.all([phone.waitForEvent('filechooser'), button.tap()]);
  await chooser.setFiles(join(tmp, 'Oak chair.glb'));
  await phone.locator('.file-size').waitFor();
  assert.match(await phone.locator('#tool-options').innerText(), /Filen är i/);
  await shot(phone, 'phone-sv-placing');
  const [x, y] = await at(phone, 2.5, 2);
  await phone.touchscreen.tap(x, y);
  await said(phone, /Modellen sparas tills vidare i den här webbläsaren/);
  await ready(phone);
  item = await last(phone);
  assert.equal(item.model, 'models/oak-chair.glb');
  assert.deepEqual((await drawn(phone, item.id)).size, look.size);

  // and it comes back with the draft over the example opened again
  await phone.waitForFunction(() => new Promise((done) => {
    const open = indexedDB.open('home-studio');
    open.onsuccess = () => {
      const all = open.result.transaction('autosave').objectStore('autosave').getAll();
      all.onsuccess = () => { open.result.close(); done(all.result.some((d: any) => d.files?.['models/oak-chair.glb'])); };
    };
  }));
  await phone.goto(`${server.url}?example=workshop&view=plan`);
  await ready(phone);
  await phone.locator('#draft-offer button.primary').tap();
  await phone.waitForFunction((id) => (window as any).studio.ed.raw.floors[0].furniture?.some((f: any) => f.id === id), item.id);
  await ready(phone);
  assert.deepEqual((await drawn(phone, item.id)).size, look.size);
  assert.deepEqual(notFound, []);
  assert.deepEqual(errors, []);
  console.log('own-model: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(tmp, { recursive: true, force: true });
}
