// #427: find in the house by describing it (Ctrl+K and the top bar), and saved collections in House. A find, an
// ambiguous one, no matches, words not understood, choosing one on another floor, select all; save, rename, add,
// remove, delete, undo and a member that is gone. Run with bun test/browser/find.ts. Screenshots: FIND_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'find-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.FIND_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
const walls = `    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6]}`;
await writeFile(join(dir, 'house.yaml'), `house: Finding   # keep me
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
${walls}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    lamps:
      - {id: kitchen_a, name: Table lamp, kind: ceiling, at: [1.5, 2]}
      - {id: kitchen_b, name: Sink lamp, kind: ceiling, at: [3.5, 4]}
      - {id: hall_lamp, name: Hall lamp, kind: ceiling, at: [6.5, 3]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
${walls}
    rooms:
      - {key: bed_a, name: Bedroom north, rects: [[0, 0, 5, 6]]}
      - {key: bed_b, name: Bedroom south, rects: [[5, 0, 8, 6]]}
    lamps:
      - {id: bed_lamp_a, name: Reading lamp, kind: ceiling, at: [2, 3]}
      - {id: bed_lamp_b, name: Night lamp, kind: ceiling, at: [6.5, 3]}
`);
const server = serveEditor(() => new Map([['finding', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=finding&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  return page;
}
try {
  const page = await open({ width: 1280, height: 860 });
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const selected = () => page.evaluate(() => (window as any).studio.ed.selected.map((s: any) => s.uid ?? s.src).sort());
  const floor = () => page.evaluate(() => { const { vp } = (window as any).studio; return vp.floors[vp.floor].id; });
  const saved = () => page.evaluate(() => (window as any).studio.ed.raw.collections ?? []);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const rows = () => page.locator('#find .find-row').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.id).sort());
  const out = () => page.locator('#find-out').innerText();
  const ask = async (q: string) => { await page.locator('#find-input').fill(q); };
  const openFind = async () => { await page.keyboard.press('Control+k'); await page.locator('#find-input').waitFor(); };
  const toast = () => page.locator('#toast').innerText();
  const undo = async () => { await page.keyboard.press('Control+z'); await ready(); };

  // --- a find: how it was read, floor and room, choosing one ------------------------------------------------------
  await openFind();
  await ask('lamps in the kitchen');
  assert.match(await out(), /Lamps[\s\S]*Room: Kitchen/);
  assert.deepEqual(await rows(), ['kitchen_a', 'kitchen_b']);
  assert.match(await page.locator('.find-row[data-id=kitchen_a]').innerText(), /Table lamp[\s\S]*Kitchen · Ground floor/);
  await page.screenshot({ path: join(shots, 'desktop-find.png') });
  // keys stay in the box: Delete and letters do nothing to the house
  const before = await text();
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('l');
  assert.equal(await text(), before);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#find').count(), 0);

  // --- ambiguous: a question with its options, then a match on another floor ---------------------------------------
  await openFind();
  await ask('lamps in the bedroom');
  assert.match(await out(), /Which room\?/);
  assert.deepEqual(await page.locator('.find-question button').allInnerTexts(), ['Bedroom north · Upper floor', 'Bedroom south · Upper floor']);
  assert.equal(await page.locator('#find .find-row').count(), 0, 'nothing runs before the question is answered');
  await page.screenshot({ path: join(shots, 'desktop-question.png') });
  await page.locator('.find-question button[data-option="upper/bed_b"]').click();
  assert.deepEqual(await rows(), ['bed_lamp_b']);
  await page.locator('.find-row').click();
  await ready();
  assert.equal(await floor(), 'upper');
  assert.deepEqual(await selected(), ['bed_lamp_b']);
  assert.equal(await page.locator('#find').count(), 0);

  // --- no matches, and words that are not understood ---------------------------------------------------------------
  await openFind();
  await ask('windows in the kitchen');
  assert.match(await out(), /No matches\./);
  await ask('lamps xyzzy');
  assert.match(await out(), /Not understood: xyzzy/);
  assert.equal(await page.locator('#find .find-row').count(), 0);
  await page.locator('#find-skip').click();
  assert.equal(await page.locator('#find .find-row').count(), 5);
  await ask('plugh');
  assert.match(await out(), /Nothing in that was understood/);

  // --- select all: the shown floor's, the rest counted; the top bar button opens it too ----------------------------
  await page.locator('#find-close').click();
  await page.locator('#find-button').click();
  await ask('lamps');
  await page.locator('#find-all').click();
  await ready();
  assert.equal(await floor(), 'upper');
  assert.deepEqual(await selected(), ['bed_lamp_a', 'bed_lamp_b']);
  assert.match(await toast(), /2 selected · 3 are on other floors/);

  // --- save a find: it follows the house ------------------------------------------------------------------------------
  await openFind();
  await ask('lamps in the kitchen');
  await page.locator('#find-save').click();
  await page.locator('#find-name').fill('Kitchen light');
  await page.keyboard.press('Enter');
  await ready();
  assert.deepEqual((await saved()).map((c: any) => [c.id, c.name, c.members.length]), [['kitchen-light', 'Kitchen light', 2]]);
  assert.match(await text(), /# keep me/);
  await page.keyboard.press('Escape');

  const house = async () => { await page.locator('#panel-tabs [data-tab=house]').click(); await settle(); };
  const row = (id: string) => page.locator(`.collection[data-collection="${id}"]`);
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await house();
  assert.match(await row('kitchen-light').innerText(), /2 things[\s\S]*Follows the search “lamps in the kitchen”/);
  assert.equal(await row('kitchen-light').locator('[data-act=add]').count(), 0);
  await row('kitchen-light').locator('[data-act=select]').click();
  await ready();
  assert.equal(await floor(), 'ground');
  assert.deepEqual(await selected(), ['kitchen_a', 'kitchen_b']);

  // --- save the selection as a fixed list, rename, add, remove -----------------------------------------------------
  const pick = (uid: string) => page.evaluate((u) => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: u })); }, uid);
  await pick('hall_lamp');
  await house();
  await page.locator('#collection-name').fill('Hall');
  await page.keyboard.press('Enter');
  await ready();
  assert.deepEqual((await saved())[1], { id: 'hall', name: 'Hall', filter: { ids: ['hall_lamp'] }, members: ['hall_lamp'] });
  await house();
  assert.match(await row('hall').innerText(), /1 thing[\s\S]*A fixed list/);
  await row('hall').locator('[data-act=rename]').click();
  await page.locator('.collection-rename').fill('Downstairs');
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await saved())[1].name, 'Downstairs');
  await undo();
  assert.equal((await saved())[1].name, 'Hall', 'one undo step');
  await page.keyboard.press('Control+Shift+z'); await ready();
  await pick('kitchen_a');
  await house();
  await row('hall').locator('[data-act=add]').click();
  await ready();
  assert.deepEqual((await saved())[1].members, ['hall_lamp', 'kitchen_a']);
  await house();
  await row('hall').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-collections.png') });
  await row('hall').locator('[data-act=remove]').click();
  await ready();
  assert.deepEqual((await saved())[1].members, ['hall_lamp']);
  await undo();
  assert.deepEqual((await saved())[1].members, ['hall_lamp', 'kitchen_a']);

  // --- a member that is gone is said, in both kinds, and can be dropped --------------------------------------------
  await pick('kitchen_a');
  await page.keyboard.press('Delete');
  await ready();
  await page.evaluate(() => (window as any).studio.ed.select(null));
  await house();
  assert.match(await row('hall').innerText(), /1 thing[\s\S]*1 member is no longer in the house: kitchen_a/);
  assert.match(await row('kitchen-light').innerText(), /1 thing[\s\S]*no longer in the house: kitchen_a/);
  await row('hall').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-missing.png') });
  await row('hall').locator('[data-act=forget]').click();
  await row('kitchen-light').locator('[data-act=update]').click();
  await ready();
  assert.deepEqual((await saved()).map((c: any) => c.members), [['kitchen_b'], ['hall_lamp']]);

  // --- delete and undo ----------------------------------------------------------------------------------------------
  await house();
  await row('hall').locator('[data-act=delete]').click();
  await ready();
  assert.equal((await saved()).length, 1);
  await undo();
  assert.equal((await saved()).length, 2);

  // --- keyboard only (#735): Escape closes Find from anywhere, the focus comes back, one press does one thing ----------
  const focused = () => page.evaluate(() => { const e = document.activeElement as HTMLElement; return e.id || e.tagName.toLowerCase(); });
  const finds = () => page.locator('#find').count();
  await page.locator('#find-button').focus();
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'find-input');
  for (let i = 0; i < 60 && await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('#find')); i++) await page.keyboard.press('Tab');
  assert.equal(await finds(), 1);
  const there = await focused();
  assert.notEqual(there, 'body');
  await page.keyboard.press('Escape');
  assert.equal(await finds(), 0, 'Escape closes Find after Tab has left it');
  assert.equal(await focused(), there, 'the focus stays where it had got to');
  await page.locator('#help-button').focus();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'help-button');
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  assert.equal(await focused(), 'canvas', 'from nowhere: the drawing, not the top of the page');
  // a selection: the first Escape closes Find, the second deselects
  await pick('hall_lamp');
  await page.locator('#find-button').click();
  await page.evaluate(() => (document.querySelector('#help-button') as HTMLElement).focus());
  await page.keyboard.press('Escape');
  assert.equal(await finds(), 0);
  assert.deepEqual(await selected(), ['hall_lamp']);
  await page.keyboard.press('Escape');
  assert.deepEqual(await selected(), []);
  // a drawing under way is cancelled first
  await page.locator('#tools [data-tool=walls]').click();
  const canvas = (await page.locator('#viewport > canvas').boundingBox())!;
  await page.locator('#find-button').click();
  await page.mouse.click(canvas.x + 60, canvas.y + canvas.height - 60);
  const drawing = () => page.locator('#drawing-guide button', { hasText: 'Cancel' }).isEnabled();
  assert.equal(await drawing(), true);
  await page.keyboard.press('Escape');
  assert.equal(await finds(), 1, 'the first Escape ends the wall being drawn');
  assert.equal(await drawing(), false);
  await page.keyboard.press('Escape');
  assert.equal(await finds(), 0);
  await page.locator('#tools [data-tool=select]').click();
  // File ▸ Alternatives: the focus is on what it opened, and stays there when the list has been read
  await page.locator('#file-button').focus();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 40 && await focused() !== 'menu-alternatives'; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('#properties .alts .alt-why, #properties .alts [data-act=create]').waitFor();      // the list has been read
  await settle();
  assert.equal(await focused(), 'alts-heading');
  // the Settings menu closes when Tab leaves it
  await page.locator('#settings-button').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#settings-menu').isVisible(), true);
  for (let i = 0; i < 20 && await page.locator('#settings-menu').isVisible(); i++) await page.keyboard.press('Tab');
  assert.equal(await page.locator('#settings-menu').isVisible(), false);
  assert.equal(await page.locator('#settings-button').getAttribute('aria-expanded'), 'false');

  // --- phone width, in Swedish: the Swedish words work ---------------------------------------------------------------
  const phone = await open({ width: 390, height: 800 }, 'sv', true);
  await phone.locator('#find-button').tap();
  await phone.locator('#find-input').fill('lampor i kitchen');
  assert.match(await phone.locator('#find-out').innerText(), /Tolkat som:[\s\S]*Lampor[\s\S]*Rum: Kitchen/);
  assert.equal(await phone.locator('#find .find-row').count(), 2);
  await phone.screenshot({ path: join(shots, 'phone-find-sv.png') });
  await phone.locator('#find-input').fill('lampor in the bedroom');
  await phone.screenshot({ path: join(shots, 'phone-question-sv.png') });
  await phone.locator('#find-input').fill('lampor');
  await phone.locator('#find-save').tap();
  await phone.locator('#find-name').fill('Alla lampor');
  await phone.locator('.find-name button').tap();
  await phone.locator('#find-close').tap();
  await phone.locator('#panel-tabs [data-tab=house]').tap();
  await phone.locator('.collections').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-collections-sv.png') });
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= 390, `page is ${wide}px wide`);
  // with unsaved edits (the primary Save button) the last button of the top bar is still on screen
  const gear = (await phone.locator('#settings-button').boundingBox())!;
  assert.ok(gear.x + gear.width <= 390, `Settings ends at ${gear.x + gear.width}px`);

  assert.deepEqual(errors, []);
  console.log('find: ok, screenshots in ' + shots);
} finally {
  await browser.close();
  server.stop(true);
}
