import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  const view = () => page.evaluate(() => (window as any).studio.vp.mode);
  await page.goto(server.url + '?example=workshop');
  await ready();
  assert.equal(await view(), 'floor');
  await page.goto(server.url + '?example=workshop&view=plan');
  await ready();
  assert.equal(await view(), 'plan');
  for (const width of [1440, 900, 820, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const panel = await page.locator('#panel').boundingBox();
    assert(panel && panel.x + panel.width <= width + 1, 'panel fits at ' + width);
    for (const b of await page.getByRole('tab').all()) {
      const tab = await b.boundingBox();
      assert(tab && tab.x + tab.width <= width + 1, 'every tab fits at ' + width);
    }
    const overflow = await page.locator('#panel-body').evaluate(el => el.scrollWidth - el.clientWidth);
    assert(overflow <= 1, 'panel content fits at ' + width + ' (overflow: ' + overflow + ')');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#file-button').click();
  await page.locator('#examples button').first().click();
  await ready();
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
  assert.equal(await view(), 'floor');
  console.log('Chrome passed outdoor defaults, explicit Plan and inspector widths.');
} finally {
  await browser.close();
  server.stop(true);
}
