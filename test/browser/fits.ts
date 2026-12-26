// #462: "Does it fit?". Fit an island (places, gaps, one undo step; one that does not fit, in plain words), make a door
// wider (preview, apply and undo; too wide; a confirmed width stays locked), Check the layout in House, and the checks
// beside a design alternative. Run with bun test/browser/fits.ts. Screenshots: FITS_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';
import { runAlt } from '../../src/cli/alt.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'fits-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.FITS_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const house = join(dir, 'house.yaml');
await writeFile(house, `house: Fitting   # keep me
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 1, width: 1.5}]}
      - {from: [10, 0], to: [10, 6], outer: true}
      - {from: [10, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [7, 0], to: [7, 6], openings: [{type: door, offset: 2, width: 0.8, door: {name: Study door}}]}
      - {from: [7, 4], to: [10, 4], openings: [{type: door, offset: 1, width: 0.8, door: {name: Locked door}, confirmed: [width]}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 7, 6]]}
      - {key: study, name: Study, rects: [[7, 0, 10, 4]]}
      - {key: store, name: Store, rects: [[7, 4, 10, 6]]}
    furniture:
      - {type: closet, id: tall, name: Tall closet, at: [1.75, 0.4], size: [1.4, 0.6, 2.4]}
      - {type: table, id: table, name: Dining table, at: [1.6, 5], size: [1.4, 0.8, 0.74]}
      - {type: chair, id: chair, name: Wall chair, at: [1.6, 5.55], rot: 180, size: [0.45, 0.5, 0.9]}
      - {type: sofa, id: sofa, name: Grey sofa, at: [6.45, 2.4], rot: 90, size: [2, 0.9, 0.8]}
`);
const ops = join(dir, 'ops.json');
await writeFile(ops, JSON.stringify([{ op: 'item.delete', id: 'sofa' }]));
const quiet = console.log;
console.log = () => {};
assert.equal(await runAlt(['create', house, 'no-sofa', '--from', (await import('node:crypto')).createHash('sha256').update(await Bun.file(house).text()).digest('base64url'), '--ops', ops]), 0);
console.log = quiet;

const server = serveEditor(() => new Map([['fitting', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=fitting&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
try {
  const page = await open({ width: 1280, height: 860 });
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const select = async (src: string) => { await page.evaluate((s) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: s })); }, src); await settle(); };
  const door = async (wall: number) => { await page.evaluate((w) => { const { ed } = (window as any).studio; ed.select(ed.openingSel(`ground.walls[${w}]`, 0)); }, wall); await settle(); };
  const undo = async () => { await page.keyboard.press('Control+z'); await ready(); };
  const out = () => page.locator('#fits .fits-out').innerText();
  const searched = () => page.locator('#fits .fits-out[data-engine]').waitFor({ timeout: 60000 });
  const value = async (name: string, v: string) => { await page.locator(`#fits input[name=${name}]`).fill(v); await page.keyboard.press('Enter'); };
  const start = await text();

  // --- an island: searched off the main thread, ranked places with gaps, stepped through, one undo step ----------
  await select('ground.rooms[0]');
  await page.locator('[data-act=fit-island]').click();
  assert.equal(await page.locator('#fits input[name=walking]').inputValue(), '1.10');
  await searched();
  assert.equal(await page.locator('#fits .fits-out').getAttribute('data-engine'), 'worker');
  assert.match(await out(), /It fits\.[\s\S]*Place 1 of 5[\s\S]* m to /);
  assert.match(await page.locator('#fits').innerText(), /not building regulations or structural advice/);
  assert.equal(await text(), start, 'read only until it is placed');
  await page.screenshot({ path: join(shots, 'desktop-island.png') });
  await page.locator('#fits [data-act=next]').click();
  assert.match(await out(), /Place 2 of 5/);
  await page.locator('#fits [data-act=place]').click();
  await ready();
  assert.equal(await page.locator('#fits').count(), 0);
  assert.match(await text(), /type: island/);
  assert.match(await text(), /# keep me/);
  await undo();
  assert.equal(await text(), start, 'one undo step');

  // --- one that does not fit: centimetres, direction, what is in the way; keys stay in the card -------------------
  await select('ground.rooms[0]');
  await page.locator('[data-act=fit-island]').click();
  await value('width', '6');
  await searched();
  assert.match(await out(), /It does not fit\.[\s\S]*cm is missing[\s\S]*In the way:/);
  assert.ok(!/ground[.:]|walls\[/.test(await out()), 'no internal ids');
  await page.screenshot({ path: join(shots, 'desktop-island-none.png') });
  await page.locator('#fits input[name=width]').press('Backspace');
  assert.equal(await text(), start);
  await page.locator('#fits input[name=width]').press('Escape');    // first back to the value
  await page.locator('#fits .fits-close').click();
  assert.equal(await page.locator('#fits').count(), 0);

  // --- a wider door: preview, apply, undo ----------------------------------------------------------------------------
  await door(4);
  await page.locator('[data-act=widen-door]').click();
  await value('width', '1');
  assert.match(await out(), /1\.00 m fits in this wall\.[\s\S]*Wall taken out: 0\.20 m[\s\S]*Lintel: about 1\.40 m long\. An assumption/);
  assert.equal(await text(), start);
  await page.screenshot({ path: join(shots, 'desktop-door.png') });
  await page.locator('#fits [data-act=apply]').click();
  await ready();
  assert.match(await text(), /width: 1,/);
  await undo();
  assert.equal(await text(), start, 'one undo step');
  await door(4);
  await page.locator('[data-act=widen-door]').click();
  await value('width', '9');
  assert.match(await out(), /does not fit\.[\s\S]*The widest that fits is [\d.]+ m, between [\s\S]* cm is missing/);
  await page.screenshot({ path: join(shots, 'desktop-door-wide.png') });

  // --- a confirmed width stays locked; choosing something else closes the card -------------------------------------
  await door(5);
  assert.equal(await page.locator('#fits').count(), 0);
  await page.locator('[data-act=widen-door]').click();
  assert.match(await out(), /confirmed \(✓\)\. It stays locked\./);
  assert.ok(await page.locator('#fits [data-act=apply]').isDisabled());
  await page.screenshot({ path: join(shots, 'desktop-door-locked.png') });
  await page.locator('#fits .fits-close').click();

  // --- Check the layout, in House ------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=house]').click();
  await page.locator('.layout-check > summary').click();
  const layout = page.locator('.layout-check');
  await layout.locator('.rel-row').first().waitFor();
  const found = await layout.innerText();
  assert.match(found, /Check the layout · \d+/);
  assert.match(found, /Wall chair at Dining table/);
  assert.match(found, /Tall closet \(2\.40 m tall\) stands in front of a window in Kitchen/);
  assert.match(found, /Grey sofa is in the way of Study door/);
  assert.match(found, /Study has no window/);
  assert.match(found, /not building regulations/);
  await layout.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-layout.png') });
  await layout.locator('.rel-row', { hasText: 'Tall closet' }).click();
  await ready();
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid)), ['tall']);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=house]').click();
  await layout.locator('.rel-row', { hasText: 'Study door' }).first().click();
  await ready();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection.kind), 'opening');

  // --- beside a design alternative -------------------------------------------------------------------------------------
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await page.locator('#panel-tabs [data-tab=house]').click();
  await page.locator('#menu-renovation').click();
  const table = page.locator('.fits-compare table');
  await table.waitFor();
  assert.match(await table.innerText(), /Now[\s\S]*no-sofa[\s\S]*Door swings in the way[\s\S]*Furniture to move or remove\s+1/);
  await page.locator('.fits-compare').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-compare.png') });
  await page.keyboard.press('Escape');

  // --- phone width, in Swedish ----------------------------------------------------------------------------------------
  const phone = await open({ width: 390, height: 800 }, 'sv', true);
  await phone.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.rooms[0]' })); });
  await phone.locator('#sheet-line').tap();           // the low sheet names the selection; open it (#577)
  await phone.locator('[data-act=fit-island]').tap();
  await phone.locator('#fits .fits-out[data-engine]').waitFor({ timeout: 60000 });
  assert.match(await phone.locator('#fits').innerText(), /Den får plats\.[\s\S]*Plats 1 av 5/);
  await phone.screenshot({ path: join(shots, 'phone-island-sv.png') });
  await phone.locator('#fits .fits-close').tap();
  await phone.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.openingSel('ground.walls[4]', 0)); });
  await phone.locator('[data-act=widen-door]').tap();
  assert.match(await phone.locator('#fits').innerText(), /får plats i den här väggen/);
  await phone.screenshot({ path: join(shots, 'phone-door-sv.png') });
  await phone.locator('#fits .fits-close').tap();
  await phone.evaluate(() => (window as any).studio.ed.select(null));
  await phone.locator('#panel-tabs [data-tab=house]').tap();
  await phone.locator('.layout-check > summary').tap();
  await phone.locator('.layout-check .rel-row').first().waitFor();
  await phone.locator('.layout-check').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-layout-sv.png') });
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `page is ${wide}px wide`);

  assert.deepEqual(errors, []);
  console.log('fits: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
