// #581: small visual fixes with a mouse: the display buttons' tips (pointer and keyboard), the turning ring's size,
// units after the elevation numbers, the example said once and the New house preview's labels.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';

const dir = mkdtempSync(join(tmpdir(), 'hs-polish-'));
const fixture = readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
writeFileSync(join(dir, 'house.yaml'), fixture.replace('size: [1, 0.6, 0.8]', 'size: [2.4, 2, 0.8]'));
const server = serveEditor(() => new Map([['big', dir]]));
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=big&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);

  // --- the display buttons ------------------------------------------------------------------------------------------
  const tip = page.locator('#display-tip');
  await openShow(page);
  const grid = await page.getAttribute('#grid-visible', 'title');
  await page.locator('#grid-visible').hover();
  assert.equal(await tip.locator('b').textContent(), 'Grid');
  assert.equal(await page.getAttribute('#grid-visible', 'title'), null, 'the browser draws no second tooltip');
  await page.mouse.move(700, 450);
  await tip.waitFor({ state: 'hidden' });
  assert.equal(await page.getAttribute('#grid-visible', 'title'), grid);
  await page.locator('#drawing').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await tip.waitFor();
  assert.equal(await tip.locator('b').textContent(), 'Drawn plan', 'on keyboard focus too');
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });

  await closeShow(page);

  // --- the example is said once ------------------------------------------------------------------------------------
  assert.ok(await page.locator('#house-name .source').isVisible());
  assert.ok(await page.locator('#status #file').isHidden());

  // --- units, and the ring ----------------------------------------------------------------------------------------
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'cabinet' })); });
  for (const field of ['base', 'height', 'top']) assert.equal(await page.locator(`#elevation-${field} + i`).textContent(), 'm', field);
  for (let i = 0; i < 4; i++) await page.locator('#zoom-in').click();
  await page.waitForFunction(() => (window as any).studio.vp.metresPerPixel() < 0.006);
  const box = (await page.locator('#viewport canvas').first().boundingBox())!;
  const at = async (x: number, y: number) => {
    const [sx, sy] = await page.evaluate(([x, y]) => (window as any).studio.vp.toScreen([x, y, 0]), [x, y]);
    return [sx + box.x, sy + box.y] as const;
  };
  const mpp = await page.evaluate(() => (window as any).studio.vp.metresPerPixel());
  const R = 110 * mpp, knob = await at(3 + R * Math.SQRT1_2, 2 + R * Math.SQRT1_2);
  // the knob turns, though the ring lies inside this big item
  await page.mouse.move(...knob);
  await page.mouse.down();
  await page.mouse.move(...await at(3 - R * Math.SQRT1_2, 2 + R * Math.SQRT1_2), { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].furniture[0].rot === 90);
  assert.deepEqual(errors, []);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: join(process.env.SHOTS_DIR, 'polish-ring.png') });

  // --- the New house preview ----------------------------------------------------------------------------------------
  await page.locator('#file-button').click();
  await page.locator('#menu-new').click();
  const image = page.locator('.nh-picture img');
  await image.waitFor();
  const smallest = () => image.evaluate((img: HTMLImageElement) => {
    const svg = decodeURIComponent(img.src.slice(img.src.indexOf(',') + 1));
    const [, , w, h] = /viewBox="([^"]+)"/.exec(svg)![1]!.split(' ').map(Number);
    const scale = Math.min(img.clientWidth / w!, img.clientHeight / h!);
    return Math.min(...[...svg.matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map((m) => Number(m[1]) * scale));
  });
  await page.waitForFunction(() => (document.querySelector('.nh-picture img') as HTMLImageElement).clientWidth > 0);
  assert.ok(await smallest() >= 10.5, `preview labels are ${await smallest()} px`);
  console.log('polish passed');
} finally {
  await browser.close();
  server.stop();
  rmSync(dir, { recursive: true, force: true });
}
