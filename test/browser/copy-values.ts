// Copying a property's value from one field into another (#335): Ctrl/⌘+C and V in fields, the label's menu
// (mouse, keyboard, long press at 390 px), inherited values, unit conversion, refusals that change nothing,
// several objects as one undo step, text selected in part left to the browser, a refused clipboard, roof
// fields and Swedish. Run with bun run test:copy-values. SHOTS=<folder> saves screenshots.
import { strict as assert } from 'node:assert';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor } from './guard.ts';

deadline(200000);
const HOUSE = `house: Copy # kept
site: {ground: false, roofs: [{name: Roof, type: gable, floor: main, pitch: 30}]}
materials:
  mine: {name: My paint, color: "#aa5533"}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [9, 0], outer: true, openings: [{type: window, offset: 1}, {type: window, offset: 3, width: 1.605, sill: 0.5}, {type: door, offset: 6}]} # south
      - {id: e, from: [9, 0], to: [9, 6], outer: true}
      - {id: n, from: [9, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
      - {id: a, from: [4, 0], to: [4, 6], material: brick}
      - {id: c, from: [6, 0], to: [6, 6], thickness: 0.2, confirmed: [thickness]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 4, 6]]}
    furniture:
      - {id: sofa, type: sofa, at: [2, 4], size: [2.4, 1, 0.8], material: "#336699"}
`;
const folder = await mkdtemp(join(tmpdir(), 'copy-values-'));
await Bun.write(join(folder, 'house.yaml'), HOUSE);
const server = serveEditor(() => new Map([['copy', folder]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(async (error) => { server.stop(true); await rm(folder, { recursive: true }); throw error; });

interface Options { width?: number; height?: number; language?: string; units?: string; touch?: boolean; clipboard?: boolean }
async function open({ width = 1280, height = 900, language = 'en', units = 'm', touch = false, clipboard = true }: Options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en', hasTouch: touch, isMobile: touch });
  if (clipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(server.url).origin });
  await context.addInitScript(([l, u, ok]) => {
    localStorage.setItem('home-studio:language', l as string);
    localStorage.setItem('home-studio:units', u as string);
    if (!ok) Object.defineProperty(navigator, 'clipboard', { value: { readText: () => Promise.reject(new Error('denied')), writeText: () => Promise.reject(new Error('denied')) } });
  }, [language, units, clipboard] as const);
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=copy&view=plan&floor=main');
  await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.building);
  const select = async (...srcs: string[]) => {
    await page.evaluate((srcs) => {
      const { ed } = (window as any).studio;
      const all = srcs.map((src) => (src === 'sofa' ? ed.selectionFrom({ uid: ed.house.floors[0].furniture[0].uid }) : ed.selectionFrom({ src })));
      ed.select(all[0], all.slice(1));
    }, srcs);
  };
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const undo = () => page.evaluate(() => (window as any).studio.ed.undo());
  const row = (key: string) => page.locator(`#panel-body .sec [data-inherit="${key}"]`);
  const input = (key: string) => row(key).locator('input[type=text]').first();
  const label = (key: string) => row(key).locator(':scope > label');
  const system = () => page.evaluate(() => navigator.clipboard.readText());
  const put = (value: string) => page.evaluate((v) => navigator.clipboard.writeText(v), value);
  /** Focus a field with a caret and nothing selected, then the keyboard's copy or paste. */
  const key = async (field: ReturnType<typeof input>, k: 'c' | 'v') => {
    await field.focus();
    await field.evaluate((i: HTMLInputElement) => i.setSelectionRange(i.value.length, i.value.length));
    await page.keyboard.press(`ControlOrMeta+${k}`);
  };
  const shot = async (name: string) => {
    if (!process.env.SHOTS) return;
    await page.evaluate(() => document.querySelector('#toast')?.classList.add('hidden'));
    await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) });
  };
  const menu = page.locator('#copy-menu');
  const action = (a: 'copy' | 'paste', n = 0) => menu.locator(`[data-copy-action="${a}"]`).nth(n);
  const error = (key: string) => row(key).locator('.ctl-error');
  return { context, page, errors, select, raw, text, undo, row, input, label, system, put, key, shot, menu, action, error };
}

const win = (i: number) => `main.walls[0].openings[${i}]`;

try {
  {
    const s = await open();
    const { page, select, raw, text, undo, input, system, put, key, error } = s;
    const initial = await text();

    // an inherited width (a placeholder) copies its effective value; window to window
    await select(win(0));
    assert.equal(await input('width').inputValue(), '');
    await key(input('width'), 'c');
    assert.equal(await system(), '1.20 m');
    await select(win(1));
    await key(input('width'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[1].width === 1.2);
    await undo();
    assert.equal(await text(), initial);

    // a set value, all of its digits
    await key(input('width'), 'c');
    assert.equal(await system(), '1.605 m');
    await select(win(0));
    await key(input('width'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 1.605);
    await undo();

    // text selected in part is the browser's
    await select(win(1));
    await input('width').focus();
    await input('width').evaluate((i: HTMLInputElement) => i.setSelectionRange(0, 1));
    await page.keyboard.press('ControlOrMeta+c');
    assert.equal(await system(), '1');
    await put('2');
    await input('width').evaluate((i: HTMLInputElement) => i.setSelectionRange(2, 3));
    await page.keyboard.press('ControlOrMeta+v');
    assert.equal(await input('width').inputValue(), '1.205', 'native paste into a part');
    assert.equal(await text(), initial);
    await page.keyboard.press('Escape');

    // the whole text selected is the value
    await select(win(1));
    await input('sill').focus();
    await input('sill').evaluate((i: HTMLInputElement) => i.select());
    await page.keyboard.press('ControlOrMeta+c');
    assert.equal(await system(), '0.50 m');

    // a wall's material to the sofa
    await select('main.walls[4]');
    await key(input('material'), 'c');
    assert.equal(await system(), 'brick');
    await select('sofa');
    await key(input('material'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].material === 'brick');
    await s.shot('sofa-pasted-material');
    await undo();
    assert.equal(await text(), initial);

    // the sofa's colour to the wall's material
    await key(input('material'), 'c');
    assert.equal(await system(), '#336699');
    await select('main.walls[4]');
    await key(input('material'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].material === '#336699');
    await undo();
    assert.equal(await text(), initial);

    // a colour in a length, a length in a colour or material, an angle, an unknown material, a negative and an
    // oversized one: a message beside the field, and nothing changes
    await select(win(1));
    for (const [value, field, says] of [['#e0d8c8', 'width', /takes a length, not a colour/], ['rgb(1,2,3)', 'sill', /not a colour/], ['30°', 'width', /not an angle/], ['brick', 'width', /not a material/],
      ['-0.5 m', 'width', /./], ['-0.5 m', 'sill', /./], ['5000 m', 'width', /./]] as const) {
      await put(value);
      await input(field).focus();
      await input(field).evaluate((i: HTMLInputElement) => i.select());
      const before = await input(field).inputValue();
      await page.keyboard.press('ControlOrMeta+v');
      await page.waitForFunction(([k]) => !!document.querySelector(`#panel-body .sec [data-inherit="${k}"] .ctl-error`)?.textContent, [field]);
      assert.match((await error(field).textContent())!, says, `${value} into ${field}`);
      assert.equal(await input(field).inputValue(), before, `${value}: the field's text`);
      assert.equal(await text(), initial, `${value}: the document`);
      if (value === '#e0d8c8') await s.shot('colour-refused');
    }
    const top = await page.evaluate(() => (window as any).studio.ed.history.top ?? null);
    assert.notEqual(top, initial, 'no undo step from any of them');
    await select('main.walls[4]');
    for (const value of ['marble?', '90 cm']) {
      await put(value);
      await input('material').focus();
      await input('material').evaluate((i: HTMLInputElement) => i.select());
      await page.keyboard.press('ControlOrMeta+v');
      await page.waitForFunction(() => !!document.querySelector('#panel-body .sec [data-inherit="material"] .ctl-error')?.textContent);
      assert.equal(await input('material').inputValue(), 'Brick');
      assert.equal(await text(), initial);
    }

    // text from elsewhere
    await select(win(1));
    for (const [value, metres] of [['90 cm', 0.9], ['900 mm', 0.9], ['0,9 m', 0.9], [`3'-6 1/2"`, 1.0795]] as const) {
      await put(value);
      await key(input('width'), 'v');       // a caret in a filled field: a value with its unit replaces it
      await page.waitForFunction((m) => Math.abs((window as any).studio.ed.raw.floors[0].walls[0].openings[1].width - m) <= 0.0005001, metres);   // the file keeps millimetres
      await undo();
    }
    await put('rgb(224, 216, 200)');
    await select('main.walls[4]');
    await key(input('material'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].material === '#e0d8c8');
    await undo();
    await put('My paint');
    await key(input('material'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[4].material === 'mine');
    await undo();
    assert.equal(await text(), initial);

    // the colour chip beside a material: its own entries, a colour only
    await select('sofa');
    await s.label('material').click({ button: 'right' }); await s.menu.waitFor();
    assert.equal(await s.menu.locator('button').count(), 4);
    await s.shot('material-menu');
    await s.action('copy', 1).click();
    assert.equal(await system(), '#336699');
    await put('#0a0b0c');
    await s.label('material').click({ button: 'right' }); await s.menu.waitFor();
    await s.action('paste', 1).click();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].material === '#0a0b0c');
    await undo();

    // a surface's colour to a house material's colour, in its dialog
    await select('sofa');
    await s.label('material').click({ button: 'right' }); await s.menu.waitFor();
    await s.action('copy', 1).click();
    await page.click('#panel-tabs [data-tab="materials"]');
    await page.click('#panel-body .new-material');
    const colour = page.locator('#new-material input[type=color]'), name = page.locator('#new-material label').nth(1);
    await name.click({ button: 'right' }); await s.menu.waitFor();
    await s.shot('dialog-menu');
    await s.action('paste').click();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#new-material input[type=color]')!.value === '#336699');
    await put('#102030');
    await colour.focus();
    await page.keyboard.press('ControlOrMeta+v');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('#new-material input[type=color]')!.value === '#102030');
    await page.click('#new-material [data-cancel]');
    await page.click('#panel-tabs [data-tab="properties"]');
    assert.equal(await text(), initial);

    // a confirmed measurement refuses as usual
    await select('main.walls[5]');
    await put('0.3 m');
    await key(input('thickness'), 'v');
    await page.waitForFunction(() => !!document.querySelector('#panel-body .sec [data-inherit="thickness"] .ctl-error')?.textContent);
    assert.equal(await input('thickness').inputValue(), '0.20');
    assert.equal(await text(), initial);

    // several walls selected: one undo step
    await select('main.walls[1]', 'main.walls[2]', 'main.walls[3]');
    await put('0.42 m');
    await key(input('thickness'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls.slice(1, 4).every((w: any) => w.thickness === 0.42));
    await undo();
    assert.equal(await text(), initial, 'one step for all three');

    // the label's menu: greyed with the reason, and by the keyboard
    await select('main.walls[4]');
    await key(input('material'), 'c');
    await select(win(1));
    await s.label('width').click({ button: 'right' }); await s.menu.waitFor();
    assert.equal(await s.action('paste').getAttribute('aria-disabled'), 'true');
    assert.match((await s.action('paste').textContent())!, /takes a length, not a material/);
    await s.shot('menu-greyed');
    await page.keyboard.press('Escape');
    assert.equal(await s.menu.isVisible(), false);
    await input('width').focus();
    await page.keyboard.press('Shift+F10');
    await s.menu.waitFor();
    await page.keyboard.press('Enter');                  // Copy value
    assert.equal(await system(), '1.605 m');
    assert.equal(await page.evaluate(() => document.activeElement?.id), await input('width').getAttribute('id'));
    await select(win(0));
    await input('width').focus();
    await page.keyboard.press('Shift+F10');
    await s.menu.waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');                  // Paste value
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 1.605);
    await undo();

    // a roof's angle: to another field of the roof's, and refused as a length
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'roof.roofs[0]' }) ?? ed.selectionFrom({ src: 'site.roofs[0]' })); });
    const pitch = page.locator('#panel-body input[aria-label="Pitch"]'), eaves = page.locator('#panel-body input[aria-label="Eaves height"]');
    await key(pitch, 'c');
    assert.equal(await system(), '30°');
    await put('35°');
    await key(pitch, 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 35);
    await undo();
    const eavesBefore = await eaves.inputValue();
    await eaves.focus();
    await eaves.evaluate((i: HTMLInputElement) => i.select());
    await page.keyboard.press('ControlOrMeta+v');
    await page.waitForFunction(() => !![...document.querySelectorAll('#panel-body .ctl-error')].find((e) => e.textContent));
    assert.equal(await eaves.inputValue(), eavesBefore);
    assert.equal(await text(), initial);

    assert.deepEqual(s.errors, []);
    await s.context.close();
  }

  {   // imperial: what is copied reads in feet, and arrives exact
    const s = await open({ units: 'ft-in' });
    const { page, select, raw, text, undo, input, system, put, key } = s;
    await select(win(1));
    await key(input('width'), 'c');
    assert.equal(await system(), `5' 3 3/16"`);
    await select(win(0));
    await key(input('width'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 1.605);
    assert.equal(await input('width').inputValue(), `5' 3 3/16"`);
    await undo();
    await put('0,9 m');
    await key(input('width'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 0.9);
    assert.equal(await input('width').inputValue(), `2' 11 7/16"`);
    await put('2 m');           // the same value again changes nothing but what is shown stays in feet
    await key(input('width'), 'v');
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 2);
    await put('2 m');
    await key(input('width'), 'v');
    assert.equal(await input('width').inputValue(), `6' 6 3/4"`);
    await s.shot('imperial');
    assert.deepEqual(s.errors, []);
    await s.context.close();
  }

  {   // a clipboard that is refused: the menu still copies within the editor
    const s = await open({ clipboard: false });
    await s.select(win(1));
    await s.label('sill').click({ button: 'right' }); await s.menu.waitFor();
    await s.action('copy').click();
    await s.select(win(0));
    await s.label('sill').click({ button: 'right' }); await s.menu.waitFor();
    await s.action('paste').click();
    await s.page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].sill === 0.5);
    assert.deepEqual(s.errors, []);
    await s.context.close();
  }

  {   // touch at 390 px: a long press on the label
    const s = await open({ width: 390, height: 780, touch: true });
    const { page, select, label, input } = s;
    const cdp = await s.context.newCDPSession(page);
    const hold = async (key: string) => {
      await label(key).scrollIntoViewIfNeeded();
      const b = (await label(key).boundingBox())!, point = { x: b.x + Math.min(20, b.width / 2), y: b.y + b.height / 2 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await s.menu.waitFor();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await select(win(1));
    await page.locator('#sheet-line').tap();           // the low sheet names the window; open it (#577)
    await hold('width');
    await s.shot('touch-menu-390');
    const box = (await s.menu.boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 780, 'the menu is on screen');
    assert.equal(await s.menu.count(), 1);
    await s.action('copy').tap();
    assert.equal(await s.system(), '1.605 m');
    await select(win(0));
    await hold('width');
    await s.action('paste').tap();
    await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].walls[0].openings[0].width === 1.605);
    assert.equal(await s.menu.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement instanceof HTMLInputElement), false, 'no keyboard comes up');
    await select('main.walls[4]');
    await input('material').scrollIntoViewIfNeeded();
    await hold('material');
    await s.shot('touch-material-390');
    assert.deepEqual(s.errors, []);
    await s.context.close();
  }

  {   // Swedish
    const s = await open({ language: 'sv' });
    await s.select('main.walls[4]');
    await s.key(s.input('material'), 'c');
    await s.select(win(1));
    await s.label('width').click({ button: 'right' }); await s.menu.waitFor();
    const said = (await s.menu.textContent())!;
    assert.match(said, /Kopiera värde/);
    assert.match(said, /Det här fältet tar en längd, inte ett material/);
    await s.shot('swedish');
    assert.deepEqual(s.errors, []);
    await s.context.close();
  }
  console.log('copy-values: ok');
} finally {
  await browser.close();
  server.stop(true);
  await rm(folder, { recursive: true });
}
