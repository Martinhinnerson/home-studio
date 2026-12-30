// 3MF and STL files of the person's own (#990): a 3MF shelf in two colours dropped on the plan, placed in its real size and
// drawn in both; an STL box whose colour is then changed; undo, saved, opened again: only .glb files are beside the house.
// A STEP file and a damaged one are refused in words. On a phone, in Swedish, the shelf comes from the Furniture tab's
// button. Screenshots go to SHOTS when it is set.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';
import { facets, shelf, stlBinary } from './print-fixture.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-print-')), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
mkdirSync(join(tmp, 'house'));
writeFileSync(join(tmp, 'house/house.yaml'), yaml);
const SHELF = await shelf(), BOX = stlBinary(facets([{ at: [0, 0, 0], size: [600, 400, 450] }, { at: [40, 40, 450], size: [520, 320, 60] }]), 'solid but binary');
writeFileSync(join(tmp, 'Oak shelf.3mf'), SHELF);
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
const drop = (page: Page, name: string, bytes: Uint8Array, [x, y]: [number, number]) => page.evaluate(([name, bytes, x, y]) => {
  const data = new DataTransfer();
  data.items.add(new File([new Uint8Array(bytes)], name));
  const el = document.querySelector('#viewport canvas')!;
  for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }));
}, [name, [...bytes], x, y] as const);
const said = (page: Page, re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('#toast')?.textContent ?? ''), re.source);
const files = (page: Page) => page.evaluate(async () => {
  const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('house')).getDirectoryHandle('models').catch(() => null), out: string[] = [];
  if (d) for await (const k of (d as any).keys()) out.push(k);
  return out.sort();
});
const view = async (page: Page, name: 'plan' | 'floor') => { await page.click(`#views [data-view=${name}]`); await ready(page); };
/** The drawn width, depth and height of a piece, and its colours: from the meshes themselves. */
const drawn = (page: Page, uid: string) => page.evaluate((uid) => {
  const [o] = (window as any).studio.vp.objectsWhere((x: any) => x.uid === uid), colours = new Set<string>();
  let lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9];
  o.traverse((m: any) => {
    if (!m.isMesh) return;
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox;
    lo = lo.map((v, i) => Math.min(v, b.min.getComponent(i))); hi = hi.map((v, i) => Math.max(v, b.max.getComponent(i)));
    for (const x of [m.material].flat()) if (x.color) colours.add('#' + x.color.getHexString());
  });
  return { size: hi.map((v, i) => Math.round((v - lo[i]!) * 1000)).sort((a, b) => a - b), colours: [...colours].sort() };
}, uid);
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const openFolder = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction(() => (window as any).studio.ed.source?.label?.includes('house/house.yaml'));
  await ready(page);
  await view(page, 'plan');
};
const TWO = ['#2f6b4f', '#d9a866'];

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true }); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await answerAsks(page);
  await page.goto(String(server.url));
  await page.evaluate(async (text) => {
    const w = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true })).getFileHandle('house.yaml', { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }, yaml);
  await openFolder(page);
  const before = await text(page);

  // the shelf: its unit is in the file, so there is none to choose
  await drop(page, 'Oak shelf.3mf', SHELF, await at(page, 2, 2));
  await page.locator('.file-size').waitFor();
  assert.equal(await page.locator('#tool-options select').count(), 0);
  assert.match(await page.locator('.file-size').innerText(), /^0\.80? m × 0\.30? m × 1\.20? m$/);
  await shot(page, 'desktop-3mf-preview');
  await page.mouse.click(...await at(page, 2, 2));
  await said(page, /Model kept as models\/oak-shelf\.glb/);
  await ready(page);
  const rack = await last(page);
  assert.deepEqual([rack.model, rack.size, rack.keep_materials, rack.material], ['models/oak-shelf.glb', [0.8, 0.3, 1.2], true, undefined]);
  assert.deepEqual(await drawn(page, rack.id), { size: [300, 800, 1200], colours: TWO });
  await shot(page, 'desktop-3mf-plan');
  const withRack = await text(page);

  // the box: millimetres by its size; one step of undo
  await drop(page, 'Pouffe.stl', BOX, await at(page, 4, 2));
  await page.locator('.file-size').waitFor();
  assert.equal(await page.locator('#tool-options select').inputValue(), 'mm');
  assert.match(await page.locator('.file-size').innerText(), /^0\.60? m × 0\.40? m × 0\.51 m$/);
  await page.mouse.click(...await at(page, 4, 2));
  await said(page, /models\/pouffe\.glb/);
  await ready(page);
  const box = await last(page);
  assert.deepEqual([box.model, box.size, box.material, box.keep_materials], ['models/pouffe.glb', [0.6, 0.4, 0.51], '#c9c5be', undefined]);
  assert.deepEqual((await drawn(page, box.id)).colours, ['#c9c5be']);
  const placed = await text(page);
  await page.keyboard.press('Control+z');
  assert.equal(await text(page), withRack);
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await text(page), placed);
  await ready(page);

  // its colour, as for any piece
  await page.evaluate((uid) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid })); }, box.id);
  await page.locator('#properties input[type=color]').first().evaluate((el) => { (el as HTMLInputElement).value = '#b5493a'; el.dispatchEvent(new Event('change')); });
  await ready(page);
  assert.equal((await last(page)).material, '#b5493a');
  assert.deepEqual(await drawn(page, box.id), { size: [400, 510, 600], colours: ['#b5493a'] });
  await shot(page, 'desktop-stl-colour-plan');
  await view(page, 'floor');
  await shot(page, 'desktop-both-3d');

  // what cannot be used is said, and changes nothing
  await view(page, 'plan');
  const now = await text(page), free = await at(page, 1, 3.5);
  await drop(page, 'Oak shelf.step', new TextEncoder().encode('ISO-10303-21;\nHEADER;'), free);
  await said(page, /Oak shelf\.step is a STEP file, which cannot be opened here\. Export the model as 3MF instead\./);
  await shot(page, 'desktop-step');
  await drop(page, 'half.3mf', SHELF.slice(0, 900), free);
  await said(page, /half\.3mf is damaged or not complete/);
  await drop(page, 'half.stl', BOX.slice(0, 500), free);
  await said(page, /half\.stl is damaged or not complete/);
  assert.equal(await text(page), now);
  assert.equal(await page.locator('.file-size').count(), 0);

  // saved and opened again: only .glb files, and both look the same
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  assert.deepEqual(await files(page), ['oak-shelf.glb', 'pouffe.glb']);
  await page.goto(page.url().split('?')[0]!);
  await openFolder(page);
  assert.equal(await text(page), now);
  assert.ok(now.startsWith('# a comment that must survive') && before !== now);
  assert.deepEqual(await drawn(page, rack.id), { size: [300, 800, 1200], colours: TWO });
  assert.deepEqual((await drawn(page, box.id)).colours, ['#b5493a']);
  await ctx.close();

  const small = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await small.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  const phone = await small.newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(`${server.url}?example=workshop&view=plan`);
  await ready(phone);
  await phone.locator('#tools [data-tool=furniture]').tap();
  const button = phone.locator('.own-model');
  await button.scrollIntoViewIfNeeded();
  assert.match(await button.innerText(), /Modellfil \(\.glb, \.3mf, \.stl\)…/);
  assert.ok(await button.evaluate((b) => b.scrollWidth <= b.clientWidth + 1), 'the words fit the button');
  await shot(phone, 'phone-sv-button');
  const [chooser] = await Promise.all([phone.waitForEvent('filechooser'), button.tap()]);
  await chooser.setFiles(join(tmp, 'Oak shelf.3mf'));
  await phone.locator('.file-size').waitFor();
  await shot(phone, 'phone-sv-placing');
  await phone.touchscreen.tap(...await at(phone, 2.5, 2));
  await said(phone, /Modellen sparas tills vidare i den här webbläsaren/);
  await ready(phone);
  const item = await last(phone);
  assert.equal(item.model, 'models/oak-shelf.glb');
  assert.deepEqual(await drawn(phone, item.id), { size: [300, 800, 1200], colours: TWO });
  await shot(phone, 'phone-sv-plan');
  await view(phone, 'floor');
  await shot(phone, 'phone-sv-3d');
  await drop(phone, 'Hylla.stp', new TextEncoder().encode('ISO-10303-21;'), [195, 300]);
  await said(phone, /Hylla\.stp är en STEP-fil och kan inte öppnas här/);
  await shot(phone, 'phone-sv-step');
  assert.deepEqual(errors, []);
  console.log('print-model: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(tmp, { recursive: true, force: true });
}
