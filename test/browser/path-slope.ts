// #380: the Slope section of a graded path and the width handles on the plan. Reading the profile (figures, text,
// hatching), a station and a landing typed, a refusal, a width dragged and a station added and removed on the plan,
// each one undo step, Escape, and a finger at 390 px. Run with bun test/browser/path-slope.ts. Screenshots: SLOPE_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'slope-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.SLOPE_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Sloping
site:
  plot: [-6, -16, 16, 12]
  terrain: {corners: [0, 0, 2, 2]}
  features:
    - type: driveway
      name: Drive
      points: [[4, -13], [4, -1]]
      profile:   # the way up
        stations:
          - {at: 0, z: 0}   # at the street
          - {at: 6, z: 0.3}
          - {at: 12, z: 1.8}
        max_slope: 8
      widths:
        - {at: 0, width: 3}   # the gate
        - {at: 12, width: 4}
floors:
  - id: ground
    name: Ground floor
    z: 2
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
`);
const server = serveEditor(() => new Map([['sloping', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });

async function open(size: { width: number; height: number }, { language = 'en', touch = false, theme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript(([l, th]) => { localStorage.setItem('home-studio:language', l); localStorage.setItem('home-studio:theme', th); }, [language, theme] as const);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=sloping&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.evaluate(() => document.querySelector<HTMLButtonElement>('button[data-site]')!.click());   // on a phone it is behind the floor chip
  await page.waitForFunction(() => (window as any).studio.ed.vp.site && (window as any).studio.ed.ready);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:driveway:drive' })); });
  return page;
}
type Page = Awaited<ReturnType<typeof open>>;
const settle = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const ready = async (page: Page) => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(page); };
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const drive = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.house().site.features[0]);
const steps = (page: Page) => page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
const undo = async (page: Page) => { await page.evaluate(() => (window as any).studio.ed.undo()); await ready(page); };
const figure = (page: Page, name: string) => page.locator(`[data-figure="${name}"]`).innerText();
const handle = (station: number | '', side = 1) => `.width-handle[data-station="${station}"][data-side="${side}"]`;
const centre = async (page: Page, selector: string) => {
  await settle(page);
  const b = (await page.locator(selector).first().boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as const;
};

try {
  const page = await open({ width: 1440, height: 900 });
  await page.waitForSelector('[data-figure="length"]');
  const before = await text(page);

  // reading it: the figures, the drawing with its words, the hatching, without opening anything
  assert.equal(await figure(page, 'length'), '12.00 m');
  assert.match(await figure(page, 'steepest'), /25\.0 % uphill · too steep/);
  assert.equal(await figure(page, 'difference'), '1.80 m');
  const still = page.locator('.path-shape svg');
  assert.match((await still.getAttribute('aria-label'))!, /Profile of Drive, 12\.00 m long: from 0\.00 m at the start to 1\.80 m at the end, steepest 25\.0 % uphill\. Stretches steeper than the limit: 1\./);
  assert.equal(await still.locator('path.steep-area').count(), 1);
  assert.equal(await still.locator('path.ground').count(), 1);
  assert.equal(await still.locator('[data-point]').count(), 0, 'closed: nothing to drag');
  assert.match(await still.innerHTML(), /25\.0 % too steep/);
  assert.equal(await text(page), before);
  await page.locator('.path-shape').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '1440-light-read.png') });

  // a station, typed: one undo step, the comments stay
  await page.click('#shape-toggle');
  let n = await steps(page);
  await page.fill('#shape-height-2', '0,6');
  await page.press('#shape-height-2', 'Enter');
  await ready(page);
  assert.equal((await drive(page)).profile.stations[2].z, 0.6);
  assert.equal(await steps(page), n + 1);
  assert.equal(await page.locator('.path-shape svg path.steep-area').count(), 0);
  assert.match(await text(page), /# at the street/);
  await undo(page);
  assert.equal(await text(page), before);

  // a landing: added, its length typed, refused past the end with the reason, removed
  await page.click('#shape-landing-add');
  await ready(page);
  assert.equal((await drive(page)).profile.landings.length, 1);
  await page.fill('#shape-landing-length-0', '2');
  await page.press('#shape-landing-length-0', 'Enter');
  await ready(page);
  assert.equal((await drive(page)).profile.landings[0].length, 2);
  const kept = await text(page);
  await page.fill('#shape-landing-length-0', '40');
  await page.press('#shape-landing-length-0', 'Enter');
  assert.match(await page.locator('.path-shape').innerText(), /At most/);
  assert.equal(await text(page), kept);
  await page.press('#shape-landing-length-0', 'Escape');
  // a refusal from the file's own check: a limit of nothing
  await page.fill('#shape-limit', '0');
  await page.press('#shape-limit', 'Enter');
  assert.match(await page.locator('.path-shape').innerText(), /At least/);
  assert.equal(await text(page), kept);
  await page.press('#shape-limit', 'Escape');
  await page.locator('#shape-landing-add').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, '1440-light-list.png') });
  await page.focus('#shape-landing-remove-0');
  await page.keyboard.press('Enter');
  await ready(page);
  assert.equal((await drive(page)).profile.landings.length, 0);
  await undo(page); await undo(page); await undo(page);
  assert.equal(await text(page), before);
  await page.click('#shape-toggle');

  // width handles on the plan: two per station, a + between
  await page.waitForSelector(handle(1));
  assert.equal(await page.locator('.width-handle[data-part=size]:visible').count(), 4);
  assert.equal(await page.locator('.width-handle[data-part=add]:visible').count(), 1);
  // drag the far end's handle outwards: the measure shows, the file waits, one step on release
  let [x, y] = await centre(page, handle(1));
  const [cx] = await centre(page, handle(1, -1));
  const out = Math.sign(x - cx);
  n = await steps(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + out * 40, y, { steps: 6 });
  assert.equal(await text(page), before, 'the file waits for the release');
  await page.waitForFunction(() => [...document.querySelectorAll('*')].some((e) => !e.children.length && /^width \d/.test(e.textContent ?? '')));
  await page.screenshot({ path: join(shots, '1440-light-drag.png') });
  await page.mouse.up();
  await ready(page);
  let widths = (await drive(page)).widths;
  assert.ok(widths[1].width > 4.2, `wider after the drag: ${widths[1].width}`);
  assert.equal(widths[0].width, 3);
  assert.equal(await steps(page), n + 1);
  assert.match(await text(page), /# the gate/);
  await undo(page);
  assert.equal(await text(page), before);

  // Escape drops a drag
  [x, y] = await centre(page, handle(1));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + out * 40, y, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await ready(page);
  assert.equal(await text(page), before);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'site:driveway:drive', 'Escape kept the selection');

  // the + adds a station without changing the outline; Alt-click removes it
  await page.click('.width-handle[data-part=add]', { force: true });
  await ready(page);
  widths = (await drive(page)).widths;
  assert.deepEqual(widths.map((w: any) => [w.at, w.width]), [[0, 3], [6, 3.5], [12, 4]]);
  await settle(page);
  assert.equal(await page.locator('.width-handle[data-part=size]:visible').count(), 6);
  [x, y] = await centre(page, handle(1));
  await page.keyboard.down('Alt');
  await page.mouse.click(x, y);
  await page.keyboard.up('Alt');
  await ready(page);
  assert.equal((await drive(page)).widths.length, 2);
  // the centre line's points are still dragged
  const at = await page.evaluate(() => (window as any).studio.ed.vp.toScreen([4, -13, 0.1]) as [number, number]);
  const box = await page.evaluate(() => { const r = (window as any).studio.ed.vp.el.getBoundingClientRect(); return [r.left, r.top]; });
  n = await steps(page);
  await page.mouse.move(box[0] + at[0], box[1] + at[1]);
  await page.mouse.down();
  await page.mouse.move(box[0] + at[0] + 30, box[1] + at[1], { steps: 5 });
  await page.mouse.up();
  await ready(page);
  assert.ok((await drive(page)).points[0][0] > 4, 'the end point moved');
  assert.equal(await steps(page), n + 1);
  await undo(page);
  await page.context().close();

  // dark
  const dark = await open({ width: 1440, height: 900 }, { theme: 'dark' });
  await dark.waitForSelector('[data-figure="length"]');
  await dark.locator('.path-shape').scrollIntoViewIfNeeded();
  await settle(dark);
  await dark.screenshot({ path: join(shots, '1440-dark-read.png') });
  await dark.context().close();

  // a phone, Swedish, a finger: the figures, then a width dragged from 16 px beside the handle
  for (const theme of ['light', 'dark']) {
    const phone = await open({ width: 390, height: 844 }, { language: 'sv', touch: true, theme });
    await phone.waitForSelector(handle(1));
    await phone.screenshot({ path: join(shots, `390-${theme}-plan.png`) });
    if (theme === 'light') {
      const was = await text(phone);
      const cdp = await phone.context().newCDPSession(phone);
      const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', q?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [{ x: q.x, y: q.y, id: 1 }] : [] });
      const [hx, hy] = await centre(phone, handle(1));
      const [ox] = await centre(phone, handle(1, -1));
      const away = Math.sign(hx - ox);
      await send('touchStart', { x: hx + away * 16, y: hy });
      for (let k = 1; k <= 5; k++) await send('touchMove', { x: hx + away * (16 + k * 6), y: hy });
      await send('touchEnd');
      await ready(phone);
      assert.ok((await drive(phone)).widths[1].width > 4.2, 'dragged by a finger');
      await undo(phone);
      assert.equal(await text(phone), was);
    }
    await phone.locator('#sheet-line').tap();          // the low sheet names the selection; open it (#577)
    await phone.waitForSelector('[data-figure="length"]');
    await phone.locator('.path-shape').scrollIntoViewIfNeeded();
    assert.match(await phone.locator('.path-shape').innerText(), /Brantaste lutning/);
    await phone.screenshot({ path: join(shots, `390-${theme}-read.png`) });
    await phone.click('#shape-toggle');
    await phone.locator('.shape-landings, #shape-landing-add').first().scrollIntoViewIfNeeded();
    await phone.click('#shape-landing-add');
    await ready(phone);
    await phone.locator('#shape-landing-add').scrollIntoViewIfNeeded();
    await phone.screenshot({ path: join(shots, `390-${theme}-list.png`) });
    const wide = await phone.evaluate(() => {
      const r = document.querySelector('.path-shape')!.getBoundingClientRect();
      return [...document.querySelectorAll('.path-shape *')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().right > r.right + 1).map((e) => e.className || e.tagName);
    });
    assert.deepEqual(wide, [], 'nothing sticks out on a phone');
    await phone.context().close();
  }

  assert.deepEqual(errors, []);
  console.log('path slope: ok');
} finally {
  await browser.close();
  server.stop(true);
}
