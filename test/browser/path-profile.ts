// #460: "Shape along its length" for a driveway on a sloping plot. An untouched path is not changed; heights are set,
// dragged and typed, each one undo step; a point is added and removed; too steep parts say so in the check's words;
// widths; Follow the ground; keyboard; phone width in Swedish. Run with bun test/browser/path-profile.ts.
// Screenshots: PROFILE_SHOTS.
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(240000);
const dir = await mkdtemp(join(tmpdir(), 'profile-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.PROFILE_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await writeFile(join(dir, 'house.yaml'), `house: Sloping   # keep me
site:
  plot: [-6, -16, 16, 12]
  terrain: {corners: [0, 0, 2, 2]}
  features:
    - type: driveway
      name: Drive   # the way in
      points: [[4, -13], [4, -1]]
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

async function open(size: { width: number; height: number }, language = 'en', touch = false) {
  const context = await browser.newContext({ viewport: size, hasTouch: touch });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/ha/**', (r) => r.fulfill({ status: 404, body: '{}' }));   // never a real Home Assistant
  await page.goto(server.url + '?example=sloping&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'site:driveway:drive' })); });
  await page.waitForFunction(() => !!document.querySelector('#shape-toggle'));
  return page;
}
try {
  const page = await open({ width: 1280, height: 900 });
  const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const ready = async () => { await page.waitForFunction(() => (window as any).studio.ed.ready); await settle(); };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const drive = () => page.evaluate(() => (window as any).studio.ed.doc.house().site.features[0]);
  const steps = () => page.evaluate(() => (window as any).studio.ed.history.undoStack.length);
  const undo = async () => { await page.evaluate(() => (window as any).studio.ed.undo()); await ready(); };
  const marked = () => page.evaluate(() => !!(window as any).studio.ed.overlay.layers.get('path-shape'));
  const panel = () => page.locator('.path-shape').innerText();
  const before = await text();

  // opening the side view changes nothing
  await page.click('#shape-toggle');
  assert.equal(await page.locator('.path-shape svg').count(), 1);
  assert.match(await panel(), /follows the ground/);
  assert.equal(await page.locator('.path-shape svg path.ground').count(), 1);
  assert.equal(await text(), before);
  await page.screenshot({ path: join(shots, 'desktop-untouched.png') });

  // heights at both ends: the ground's, one undo step
  await page.click('#shape-start');
  await ready();
  let st = (await drive()).profile.stations;
  assert.equal(st.length, 2);
  assert.equal(st[0].at, 0);
  assert.equal(st[1].at, 12);
  assert.ok(st[1].z > st[0].z, 'the plot rises towards the house');
  assert.ok((await text()).includes('# the way in') && (await text()).includes('# keep me'));
  await undo();
  assert.equal(await text(), before);
  await page.click('#shape-start');
  await ready();

  // add a point, type its height; a limit makes a steep part say so in the check's words
  await page.click('#shape-add');
  await ready();
  st = (await drive()).profile.stations;
  assert.equal(st.length, 3);
  assert.equal(st[1].at, 6);
  assert.ok(await marked(), 'the new point is marked on the plan');
  await page.fill('#shape-height-1', '150 cm');
  await page.press('#shape-height-1', 'Enter');
  await ready();
  assert.equal((await drive()).profile.stations[1].z, 1.5);
  assert.equal(await page.locator('.path-shape .too-steep').count(), 0, 'no limit, no warning');
  await page.fill('#shape-limit', '8');
  await page.press('#shape-limit', 'Enter');
  await ready();
  assert.equal((await drive()).profile.maxSlope, 8);
  assert.match(await page.locator('.path-shape .too-steep').innerText(), /Driveway Drive is steeper than its 8 % limit: .* uphill from 0 to 6 m along it/);
  assert.ok(await page.locator('.shape-parts li.steep').count() >= 1);
  assert.ok(await page.locator('.path-shape svg path.steep').count() >= 1);
  await page.locator('.path-shape').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'desktop-steep.png') });
  // on the site plan the edited point is marked
  await page.click('button[data-site]');
  await ready();
  // changing level clears the selection; take the driveway again (the side view is still open)
  await page.evaluate(() => { const { ed } = (window as any).studio; if (ed.selection?.uid !== 'site:driveway:drive') ed.select(ed.selectionFrom({ uid: 'site:driveway:drive' })); });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(500, 450);
  await page.mouse.wheel(0, 1400);                   // out, so the mark is in the picture
  await page.focus('#shape-height-1');
  assert.ok(await marked());
  await settle();
  await page.screenshot({ path: join(shots, 'desktop-site.png') });

  // a sum along the path; a place past the neighbour is refused and the file kept
  await page.fill('#shape-at-1', '3+1,5');
  await page.press('#shape-at-1', 'Enter');
  await ready();
  assert.equal((await drive()).profile.stations[1].at, 4.5);
  const kept = await text();
  await page.fill('#shape-at-1', '20');
  await page.press('#shape-at-1', 'Enter');
  assert.match(await panel(), /At most/);
  assert.equal(await text(), kept);
  await page.press('#shape-at-1', 'Escape');

  // drag the middle point down: preview while dragging, one step on release
  const centre = async (k: number) => {
    await page.locator(`.path-shape [data-point="${k}"] .hit`).scrollIntoViewIfNeeded();
    const b = (await page.locator(`.path-shape g[data-point="${k}"] .dot`).boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  let [x, y] = await centre(1);
  const n = await steps();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 30, { steps: 5 });
  assert.equal(await text(), kept, 'the file waits for the release');
  assert.match(await page.locator('.path-shape .readout').innerText(), /m along it/);
  await page.mouse.up();
  await ready();
  st = (await drive()).profile.stations;
  assert.ok(st[1].z < 1.5, `lower after the drag: ${st[1].z}`);
  assert.equal(st[1].at, 4.5, 'an upward drag does not move it along');
  assert.equal(await steps(), n + 1);
  await undo();
  assert.equal(await text(), kept);

  // sideways drag moves it along; Escape drops a drag
  [x, y] = await centre(1);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await ready();
  assert.equal(await text(), kept);
  assert.equal(await page.locator('.path-shape').count(), 1, 'Escape kept the selection');
  [x, y] = await centre(1);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 5 });
  await page.mouse.up();
  await ready();
  assert.ok((await drive()).profile.stations[1].at > 4.5);
  await undo();

  // keyboard: remove a point from the list
  await page.focus('#shape-remove-1');
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await drive()).profile.stations.length, 2);

  // widths: ends first (nothing looks different), then a typed width
  await page.click('#shape-mode-width');
  await page.click('#shape-start');
  await ready();
  assert.deepEqual((await drive()).widths.map((w: any) => w.width), [3, 3]);
  await page.fill('#shape-width-1', '4');
  await page.press('#shape-width-1', 'Tab');
  await ready();
  assert.equal((await drive()).widths[1].width, 4);
  await page.screenshot({ path: join(shots, 'desktop-widths.png') });
  await page.click('#shape-clear');
  await ready();
  assert.ok(!(await drive()).widths);
  await page.click('#shape-mode-height');
  await page.click('#shape-clear');
  await ready();
  assert.ok(!(await drive()).profile);
  assert.equal(await text(), before);

  // another selection takes the mark away
  await page.click('#shape-start');
  await ready();
  await page.focus('#shape-height-0');
  assert.ok(await marked());
  await page.evaluate(() => (window as any).studio.ed.select(null));
  assert.ok(!(await marked()));
  await page.context().close();

  // phone, Swedish
  const phone = await open({ width: 390, height: 844 }, 'sv', true);
  await phone.locator('#sheet-line').tap();           // the low sheet names the selection; open it (#577)
  await phone.click('#shape-toggle');
  await phone.click('#shape-start');
  await phone.click('#shape-add');
  await phone.fill('#shape-height-1', '1,6');
  await phone.press('#shape-height-1', 'Enter');
  await phone.fill('#shape-limit', '8');
  await phone.press('#shape-limit', 'Enter');
  await phone.waitForFunction(() => !!document.querySelector('.path-shape .too-steep'));
  assert.match(await phone.locator('.path-shape').innerText(), /brantare än sin gräns/);
  const wide = await phone.evaluate(() => {
    const box = document.querySelector('.path-shape')!.getBoundingClientRect();
    return [...document.querySelectorAll('.path-shape *')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().right > box.right + 1).map((e) => e.className || e.tagName);
  });
  assert.deepEqual(wide, [], 'nothing sticks out on a phone');
  await phone.locator('.path-shape svg').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone.png') });
  await phone.locator('.path-shape .shape-limit').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: join(shots, 'phone-list.png') });

  assert.deepEqual(errors, []);
  console.log('path profile: ok');
} finally {
  await browser.close();
  server.stop(true);
}
