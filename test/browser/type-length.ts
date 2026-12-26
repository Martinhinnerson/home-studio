// #453: a length typed again on the plan: automatic and saved dimensions and the selected wall's labels, sums and
// units, which end stays, what follows, errors, a confirmed measurement, one undo step, and a phone.
// Run with bun test/browser/type-length.ts. Screenshots: TYPE_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track, type Page } from './guard.ts';

const dir = await mkdtemp(join(tmpdir(), 'type-length-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.TYPE_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Typing   # keep me
site: {ground: false}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1, width: 1.2}, {type: window, offset: 3, width: 1}]}
      - {id: east, from: [8, 0], to: [8, 6], outer: true, confirmed: [length]}
      - {id: north, from: [8, 6], to: [0, 6], outer: true}
      - {id: west, from: [0, 6], to: [0, 0], outer: true}
      - {id: middle, from: [5, 0], to: [5, 6]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    dimensions:
      linked:
        - {id: d1, a: {wall: west, face: right}, b: {wall: middle, face: left}, offset: -1.5}
`);
const server = serveEditor(() => new Map([['typing', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

const settle = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const ready = async (page: Page) => { await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 }); await settle(page); };
async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch, isMobile: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=typing&view=plan');
  await ready(page);
  const behind = touch && size.width <= 520;         // on a phone the view's switches are behind one button (#577)
  if (behind) await page.click('#display-toggle');
  await page.click('#plan-layers summary');
  await page.setChecked('#auto-dims', true);
  await page.click('#plan-layers summary');
  if (behind) await page.click('#display-toggle');
  await settle(page);
  return page;
}
const centre = async (page: Page, selector: string) => {
  const b = (await page.locator(selector).first().boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as [number, number];
};
const auto = (key: string) => `#plan-autodims g[data-key="${key}"] text`;
const field = (page: Page) => page.locator('#type-length');
const value = (page: Page) => page.locator('#type-length-value');
const says = (page: Page) => page.locator('#type-length-message');
const walls = (page: Page) => page.evaluate(() => Object.fromEntries((window as any).studio.ed.raw.floors[0].walls.map((w: any) => [w.id, { from: w.from, to: w.to, openings: w.openings }])));
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.canUndo as boolean);
const undo = async (page: Page) => { await page.click('#undo'); await ready(page); };
const waitFor = (page: Page, match: RegExp) => page.waitForFunction((m) => new RegExp(m).test(document.querySelector('#type-length-message')!.textContent!), match.source);

try {
  const page = await open({ width: 1280, height: 860 });
  const start = await text(page);

  // the overall length: the number opens a field with what the plan shows
  await page.mouse.click(...await centre(page, auto('overall:n')));
  await field(page).waitFor();
  const shown = parseFloat(await value(page).inputValue());
  assert(shown > 8 && shown < 8.6, String(shown));
  assert(await page.locator('.tl-pin').isVisible());
  assert.deepEqual(await page.locator('#type-length [data-keep]').allInnerTexts(), ['Keep left', 'Keep middle', 'Keep right']);
  const pin = async () => (await page.locator('.tl-pin').boundingBox())!.x;
  const left = await pin();
  await page.click('#type-length [data-keep=end]');
  await settle(page);
  assert((await pin()) > left + 200, 'the pin moves to the end that stays');
  await page.click('#type-length [data-keep=start]');
  // it has the keyboard, and the whole number is selected: what is typed replaces it
  await page.keyboard.type('+50cm');
  await waitFor(page, /New length/);
  await page.screenshot({ path: join(shots, 'desktop-overall.png') });
  // the east wall is confirmed, but moving it keeps its length: allowed, and the hall grows
  // inside the walls (#712) the hall is 5.7 m deep (two 0.3 m outer walls), so 0.5 m wider is 2.85 m² (2.8499… shown)
  assert.match(await says(page).innerText(), /Also resizes Hall \+2\.8 m²/);
  assert.equal(await text(page), start, 'nothing written while typing');
  await page.keyboard.press('Enter');
  await ready(page);
  assert.equal((await walls(page)).south.to[0], 8.5);
  assert(await field(page).isHidden());
  assert.match(await text(page), /# keep me/);
  await undo(page);
  assert.equal(await text(page), start, 'one undo step');

  // Escape and a click elsewhere write nothing
  await page.mouse.click(...await centre(page, auto('room:kitchen:w')));
  await field(page).waitFor();
  await page.keyboard.type('4');
  await page.keyboard.press('Escape');
  await settle(page);
  assert(await field(page).isHidden());
  assert(await page.locator('#autodim-bar').isHidden());
  await page.mouse.click(...await centre(page, auto('room:kitchen:w')));
  await field(page).waitFor();
  await page.keyboard.type('4');
  await page.locator('#panel h3').first().click();   // a heading: nothing happens there
  await settle(page);
  assert(await field(page).isHidden());
  assert.equal(await text(page), start);
  assert(!await steps(page));

  // errors in plain words, at their place; a confirmed measurement is refused
  await page.mouse.click(...await centre(page, auto('room:kitchen:d')));
  await field(page).waitFor();
  await page.keyboard.type('3+2 furlong');
  await waitFor(page, /Unknown unit/);
  assert.equal(await page.locator('#type-length mark').innerText(), 'furlong');
  await value(page).fill('5 m');
  await waitFor(page, /confirmed/);
  assert.equal(await value(page).getAttribute('aria-invalid'), 'true');
  await page.screenshot({ path: join(shots, 'desktop-confirmed.png') });
  await page.keyboard.press('Enter');
  assert(await field(page).isVisible(), 'a refusal keeps the field');
  assert.equal(await text(page), start);
  await page.keyboard.press('Escape');

  // a saved dimension
  await page.mouse.click(...await centre(page, auto('d1')));
  await field(page).waitFor();
  assert.match(await page.locator('.tl-title').innerText(), /Saved dimension/);
  await value(page).fill('+0.2');
  await waitFor(page, /New length/);
  await page.screenshot({ path: join(shots, 'desktop-saved.png') });
  await page.keyboard.press('Enter');
  await ready(page);
  assert(Math.abs((await walls(page)).middle.from[0] - 5.2) < 1e-6, JSON.stringify((await walls(page)).middle));
  await undo(page);

  // the selected wall's labels: its own length, and a window's width in the chain along it
  await page.click('#plan-layers summary');
  await page.setChecked('#auto-dims', false);
  await page.click('#plan-layers summary');
  const select = async () => {
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.walls[0]' })); });
    await settle(page);
  };
  await select();
  // the labels let the pointer through: click where they are
  const label = (re: RegExp) => ({ click: async () => page.mouse.click(...await centre(page, `.label.dim.editable >> text=${re}`)) });
  await label(/^centre/).click();
  await field(page).waitFor();
  assert.match(await page.locator('.tl-title').innerText(), /Wall length, now 8\.00 m/);
  await page.keyboard.press('Escape');
  await label(/^1\.20 m$/).click();
  await field(page).waitFor();
  assert.match(await page.locator('.tl-title').innerText(), /Window width/);
  assert.equal(await page.locator('#type-length [data-keep=centre]').getAttribute('aria-pressed'), 'true');
  await value(page).fill('1.2+0.2');
  await waitFor(page, /New length/);
  await page.screenshot({ path: join(shots, 'desktop-window.png') });
  await page.keyboard.press('Enter');
  await ready(page);
  const [w] = (await walls(page)).south.openings;
  assert.equal(w.width, 1.4);
  assert(Math.abs(w.offset - 0.9) < 1e-6, String(w.offset));
  await undo(page);
  assert.equal(await text(page), start);

  // the inspector's length fields take sums too
  await select();
  const thickness = page.locator('#prop-floors-0-walls-0-thickness');
  if (await thickness.count()) {
    await thickness.fill('0.1+0.15');
    await thickness.press('Enter');
    await ready(page);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0].thickness), 0.25);
  } else assert.fail('no thickness field');
  await page.context().close();

  // a phone: a tap on the number, the field at the top, clear of the keyboard
  const phone = await open({ width: 390, height: 780 }, 'sv', true);
  await phone.touchscreen.tap(...await centre(phone, auto('room:kitchen:w')));
  await field(phone).waitFor();
  assert.equal(await phone.evaluate(() => document.activeElement?.id), 'type-length-value');
  const box = (await field(phone).boundingBox())!;
  assert(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height < 780 * 0.56, JSON.stringify(box));
  const pinned = (await phone.locator('.tl-pin').boundingBox())!;
  assert(pinned.y + pinned.height <= box.y + 2 || pinned.y >= box.y + box.height, 'the field leaves the pin in sight ' + JSON.stringify([pinned, box]));
  await value(phone).fill('4,5');
  await waitFor(phone, /Ny längd/);
  await phone.screenshot({ path: join(shots, 'phone-room.png') });
  await phone.locator('#type-length [data-act=apply]').tap();
  await ready(phone);
  // the width typed is the room's inside one (#712): 0.15 half outer wall + 4.5 + 0.06 half middle wall
  assert.equal((await walls(phone)).middle.from[0], 4.71);
  await phone.context().close();

  assert.deepEqual(errors, []);
  console.log('type-length ok', process.env.TYPE_SHOTS ? shots : '');
} finally {
  await browser.close();
  server.stop(true);
}
