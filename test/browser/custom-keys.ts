// #349: keys of one's own. Record one in the shortcut sheet (reserved keys refused, conflicts moved or left), see it
// in the rail, the tooltips, the command box and the canvas menu, use it, reload, reset. By keyboard, with storage
// broken or blocked, the held X-ray key, and the sheet at 390 px in Swedish. bun test/browser/custom-keys.ts
// Screenshots: SHOTS.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { thisFloor } from './sections.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'custom-keys-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Keys
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: study, name: Study, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
`);
const server = serveEditor(() => new Map([['keys', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(width: number, height: number, language = 'en', init?: () => void, view = 'plan'): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript((l) => { try { localStorage.setItem('home-studio:language', l); } catch { /* blocked */ } }, language);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await page.goto(server.url + `?example=keys&view=${view}`);
  await ready(page);
  return page;
}
const ready = async (page: Page) => {
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
};
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const key = (page: Page, id: string) => page.locator(`#help [data-key-for="${id}"]`);
const capsOf = async (page: Page, id: string) => (await key(page, id).locator('kbd').allTextContents()).join(' ');
const tool = (page: Page) => page.evaluate(() => document.querySelector('#tools [data-tool].on')?.getAttribute('data-tool'));
const rail = (page: Page, name: string) => page.locator(`#tools [data-tool=${name}] .k`).textContent();
const title = (page: Page, sel: string) => page.getAttribute(sel, 'title');
const said = (page: Page) => page.locator('#help-live').textContent();
const message = (page: Page) => page.locator('#help .rec-msg').textContent();
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).dataset.keyFor ?? document.activeElement!.className ?? '');
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('home-studio:keys'));
const recording = (page: Page) => page.locator('#help .rec').count();
const help = async (page: Page) => { await page.locator('#help-button').click(); await page.locator('#help').waitFor(); };
const closeHelp = async (page: Page) => { await page.keyboard.press('Escape'); await page.locator('#help').waitFor({ state: 'detached' }); };
/** Record `keys` for `id`, through the row's button. */
const record = async (page: Page, id: string, keys: string) => { await key(page, id).click(); await page.keyboard.press(keys); };

try {
  const page = await open(1280, 900);
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  assert.equal(await rail(page, 'walls'), 'L');
  assert.match((await title(page, '#camera-back'))!, /\((⇧,|Shift\+,)\)$/);
  await help(page);
  assert.equal(await capsOf(page, 'tool:walls'), 'L');
  assert.ok(await page.locator('#help-reset-all').isHidden(), 'nothing to reset yet');
  await shot(page, '1280-sheet');
  // #575: the tool buttons and the sheet cannot differ, and keys are spelled for this computer
  for (const name of ['select', 'walls', 'openings', 'rooms', 'stairs', 'devices', 'roof', 'paint', 'measure']) assert.equal(await rail(page, name), await capsOf(page, `tool:${name}`), name);
  for (const name of ['dimension', 'underlay', 'guides', 'section']) {
    assert.equal(await key(page, `tool:${name}`).textContent(), 'No key', name);
    assert.ok(await page.locator(`#tools [data-tool=${name}] .k`).isHidden(), name);
  }
  assert.equal(await title(page, '#undo'), mac ? 'Undo (⌘Z)' : 'Undo (Ctrl+Z)');
  assert.equal(await title(page, '#redo'), mac ? 'Redo (⇧⌘Z)' : 'Redo (Ctrl+Shift+Z)');
  assert.equal(await title(page, '#save'), mac ? 'Save (⌘S)' : 'Save (Ctrl+S)');
  assert.doesNotMatch((await page.locator('#help .cols').innerText()), mac ? /Ctrl|Shift/ : /⌘|⇧/);

  // --- refused keys keep it listening; Escape cancels and gives the focus back ------------------------------------
  await record(page, 'tool:walls', 'w');
  assert.match((await message(page))!, /^W: The camera uses this/);
  await page.keyboard.press('Control+w');
  assert.match((await message(page))!, /The browser or the system uses this\.$/);
  for (const [k, why] of [['Delete', /remove things/], ['ArrowUp', /arrows/], ['Space', /Space/], ['Enter', /Enter/]] as const) {
    await page.keyboard.press(k);
    assert.match((await message(page))!, why, k);
  }
  await page.keyboard.down('Shift');
  assert.match((await page.locator('#help .rec-field').textContent())!, /…$/, 'modifiers show as held');
  await page.keyboard.up('Shift');
  await shot(page, '1280-refused');
  await page.keyboard.press('Escape');
  assert.equal(await recording(page), 0);
  assert.equal(await page.locator('#help').count(), 1, 'Escape cancels the recording, not the sheet');
  assert.equal(await focused(page), 'tool:walls');
  assert.equal(await stored(page), null);

  // --- a new key: shown at once everywhere, and it works ----------------------------------------------------------
  await record(page, 'tool:walls', 'n');
  await page.locator('#help .rec-move').waitFor();                     // N is "add a task"
  assert.match((await message(page))!, /N is used by Add a task/);
  await shot(page, '1280-conflict');
  await page.locator('#help .rec button', { hasText: 'Cancel' }).click();
  assert.equal(await capsOf(page, 'tool:walls'), 'L');
  await key(page, 'tool:walls').click();                              // playwright has no é of its own
  await page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'é', code: 'Digit2', bubbles: true, cancelable: true })));
  assert.equal(await capsOf(page, 'tool:walls'), 'É', 'a letter of another layout');
  await record(page, 'tool:walls', 'x');
  assert.equal(await capsOf(page, 'tool:walls'), 'X');
  assert.match((await message(page))!, /X flips it/, 'where it means something else is said');
  assert.match((await said(page))!, /^Walls: X\. .*X flips it/);
  await shot(page, '1280-note');
  await record(page, 'tool:walls', 'j');
  assert.equal(await capsOf(page, 'tool:walls'), 'J');
  assert.match((await said(page))!, /^Walls: J\. On the drawing tools for paths/);
  assert.equal(await focused(page), 'tool:walls');
  assert.equal(await rail(page, 'walls'), 'J');
  assert.match((await title(page, '#tools [data-tool=walls]'))!, /\(J\)$/);
  await closeHelp(page);
  await page.keyboard.press('l');
  assert.equal(await tool(page), 'select', 'the old key does nothing');
  await page.keyboard.press('j');
  assert.equal(await tool(page), 'walls');
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await thisFloor(page);
  const field = page.locator('#properties input:not([type=checkbox])').first();
  await field.focus();
  await page.keyboard.press('j');
  assert.equal(await tool(page), 'select', 'a letter typed in a field is text');
  await page.keyboard.press('Escape');
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());

  // --- a conflict: move it, and the other has none ----------------------------------------------------------------
  await help(page);
  await record(page, 'tool:roof', 'j');
  assert.match((await message(page))!, /J is used by Walls\./);
  assert.equal(await focused(page), 'rec-move');
  await page.keyboard.press('Enter');
  assert.equal(await capsOf(page, 'tool:roof'), 'J');
  assert.equal(await key(page, 'tool:walls').textContent(), 'No key');
  assert.equal(await focused(page), 'tool:roof');
  assert.ok(await page.locator('#tools [data-tool=walls] .k').isHidden());
  assert.equal(await title(page, '#tools [data-tool=walls]'), 'Draw and drag walls');
  await closeHelp(page);
  await page.keyboard.press('j');
  assert.equal(await tool(page), 'roof');
  await page.keyboard.press('v');

  // --- Ctrl/Cmd of one's own; the command box and the canvas menu -------------------------------------------------
  await help(page);
  await record(page, 'tool:measure', 'Control+Shift+E');
  const chord = mac ? '⇧⌘E' : 'Ctrl+Shift+E';
  assert.equal(await capsOf(page, 'tool:measure'), chord);
  await record(page, 'sel:hide', 'Alt+KeyG');
  assert.equal(await capsOf(page, 'sel:hide'), mac ? '⌥G' : 'Alt+G');
  await closeHelp(page);
  await shot(page, '1280-rail');
  assert.ok(await page.locator('#tools [data-tool=measure] .k').isHidden(), 'a chord is not written over the icon');
  await page.keyboard.press('Control+Shift+E');
  assert.equal(await tool(page), 'measure');
  await page.keyboard.press('Escape');
  await page.keyboard.press('v');
  await page.keyboard.press('Control+k');
  await page.locator('#find-input').fill('> measure');
  assert.equal(await page.locator('#find .cmd-row[data-command="tool:measure"] kbd').textContent(), chord);
  await page.locator('#find-input').fill('> roof');
  assert.equal(await page.locator('#find .cmd-row[data-command="tool:roof"] kbd').textContent(), 'J');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'sofa' })); (window as any).studio.vp.renderer.domElement.focus(); });
  await page.keyboard.press('Shift+F10');
  const menu = page.locator('[role=menu]:visible').last();
  assert.match(await menu.innerText(), mac ? /Hide\s+⌥G/ : /Hide\s+Alt\+G/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+KeyG');
  assert.ok(await page.evaluate(() => (window as any).studio.ed.states.hidden), 'Alt+G hides the selection');

  // --- reload keeps them; reset one, taking it back -----------------------------------------------------------------
  await page.reload();
  await ready(page);
  assert.equal(await rail(page, 'roof'), 'J');
  await help(page);
  assert.equal(await capsOf(page, 'tool:measure'), chord);
  await record(page, 'tool:walls', 'k');                               // Roof's usual key is free: it moved to J
  assert.equal(await capsOf(page, 'tool:walls'), 'K');
  await key(page, 'tool:roof').click();
  await page.locator('#help .rec-reset').click();
  assert.match((await message(page))!, /The usual key of Roof is used by Walls\./);
  await page.locator('#help .rec-move').click();
  assert.equal(await capsOf(page, 'tool:roof'), 'K');
  assert.equal(await key(page, 'tool:walls').textContent(), 'No key');
  await key(page, 'tool:walls').click();
  await page.locator('#help .rec-reset').click();
  assert.equal(await capsOf(page, 'tool:walls'), 'L');

  // --- by keyboard: Tab goes on from the listening field, Enter presses, the focus comes back ----------------------
  await key(page, 'tool:rooms').focus();
  await page.keyboard.press('Enter');
  assert.equal(await focused(page), 'rec-field');
  assert.match((await said(page))!, /Recording a new key for Rooms/);
  await page.keyboard.press('Tab');
  assert.equal(await focused(page), 'rec-clear');
  await page.keyboard.press('Enter');
  assert.equal(await key(page, 'tool:rooms').textContent(), 'No key');
  assert.equal(await focused(page), 'tool:rooms');
  assert.equal(await said(page), 'Rooms has no key now.');
  await page.keyboard.press('Space');
  assert.equal(await recording(page), 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');       // past Cancel, out of the line
  await page.waitForFunction(() => !document.querySelector('#help .rec'));
  // the focus stays in the sheet
  await page.getByRole('button', { name: 'Close', exact: true }).focus();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement!.closest('#help')));
  }
  // the help key itself may be changed, and then closes the sheet
  await record(page, 'help', 'F2');
  await page.keyboard.press('F2');
  assert.equal(await page.locator('#help').count(), 0);
  await page.keyboard.press('F2');
  assert.equal(await page.locator('#help').count(), 1);
  // closing while it listens ends the recording: keys work again
  await key(page, 'tool:paint').click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.keyboard.press('p');
  assert.equal(await tool(page), 'paint');
  await page.keyboard.press('v');

  // --- reset all asks first -------------------------------------------------------------------------------------
  await help(page);
  const ask = await answerAsks(page, false);
  await page.locator('#help-reset-all').click();
  await ask.until(1);
  assert.notEqual(await stored(page), null);
  ask.answer = true;
  await page.locator('#help-reset-all').click();
  await ask.until(2);
  assert.equal(await stored(page), null);
  assert.equal(await capsOf(page, 'tool:rooms'), 'G');
  assert.equal(await rail(page, 'roof'), 'K');
  assert.ok(await page.locator('#help-reset-all').isHidden());
  await closeHelp(page);

  // --- settings leads there; broken and unknown values fall back ----------------------------------------------------
  await page.locator('#settings-button').click();
  await shot(page, '1280-settings');
  await page.locator('#open-shortcuts').click();
  assert.equal(await page.locator('#help').count(), 1);
  assert.ok(await page.locator('#settings-menu').isHidden());
  await closeHelp(page);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'settings-button');
  for (const raw of ['{nonsense', '{"keys":{"gone":{"key":"n"},"tool:walls":{"key":"Escape"}}}']) {
    await page.evaluate((v) => localStorage.setItem('home-studio:keys', v), raw);
    await page.reload();
    await ready(page);
    assert.equal(await rail(page, 'walls'), 'L', raw);
  }
  await page.context().close();

  // --- storage blocked: the change lasts for the session ------------------------------------------------------------
  const blocked = await open(1280, 900, 'en', () => { for (const m of ['getItem', 'setItem', 'removeItem'] as const) Storage.prototype[m] = () => { throw new DOMException('blocked', 'SecurityError'); }; });
  await help(blocked);
  await record(blocked, 'tool:walls', 'j');
  await closeHelp(blocked);
  await blocked.keyboard.press('j');
  assert.equal(await tool(blocked), 'walls');
  await blocked.context().close();

  // --- the held X-ray key -------------------------------------------------------------------------------------------
  const three = await open(1280, 900, 'en', undefined, 'floor');
  const xray = () => three.evaluate(() => (window as any).studio.vp.xray.on as boolean);
  await help(three);
  await record(three, 'xray', 'x');
  assert.match((await message(three))!, /X-ray takes its key before the tools do/);
  await three.keyboard.press('n');
  await three.locator('#help .rec-move').click();
  assert.equal(await capsOf(three, 'xray'), 'N');
  await closeHelp(three);
  assert.match((await title(three, '#xray'))!, /\(hold N\)$/);
  await three.keyboard.down('n');
  assert.equal(await xray(), true, 'held');
  await three.keyboard.up('n');
  assert.equal(await xray(), false, 'let go');
  await three.keyboard.down('Backquote');
  assert.equal(await xray(), false, 'the old key is free');
  await three.keyboard.up('Backquote');
  await three.context().close();

  // --- 390 px, Swedish --------------------------------------------------------------------------------------------
  const phone = await open(390, 800, 'sv');
  await help(phone);
  await shot(phone, '390-sheet');
  await record(phone, 'tool:walls', 'k');
  assert.match((await message(phone))!, /K används av Tak\./);
  const fits = await phone.evaluate(() => {
    const sheet = document.querySelector('#help .sheet')!;
    return sheet.scrollWidth <= sheet.clientWidth && [...document.querySelectorAll('#help .rec button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; });
  });
  assert.ok(fits, 'nothing sticks out at 390 px');
  await shot(phone, '390-conflict');
  await phone.locator('#help .rec-move').click();
  assert.equal(await capsOf(phone, 'tool:walls'), 'K');
  await key(phone, 'tool:walls').click();
  await shot(phone, '390-recording');
  await phone.context().close();

  assert.deepEqual(errors, []);
  console.log('Custom keys passed in Chrome');
} finally {
  await browser.close();
  server.stop();
}
