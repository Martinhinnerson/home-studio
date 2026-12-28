import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { closeShow, openShow } from './show-open.ts';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
});
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const controls = page.locator('#show-list');
  const whole = controls.locator('#whole');
  const auto = controls.locator('#auto-half-walls');
  for (const width of [1400, 900, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const [walls, bar, nav] = await Promise.all(['#display-options', '#toolbar', '#nav'].map(id => page.locator(id).boundingBox()));
    assert(walls && bar && nav);
    assert(walls.y > bar.y + bar.height && walls.y + walls.height < nav.y);
    await openShow(page);
    assert(await controls.locator('#grid-visible').isVisible(), 'the grid switch is in the Show list at ' + width);
    await closeShow(page);
  }
  await openShow(page);
  assert(await auto.isEnabled(), 'kept for whole walls: it says so and can be switched (#864)');
  await whole.click();
  assert(await auto.isEnabled());
  await auto.click();
  assert.equal(await auto.getAttribute('aria-pressed'), 'false');
  await page.locator('[data-view=plan]').click();
  assert(await whole.isDisabled());
  assert(await controls.locator('#drawing').isEnabled());
  await page.locator('[data-view=floor]').click();
  assert(await whole.isEnabled());
  assert(await controls.locator('#site').isEnabled(), 'the garden and the floors below');
  assert.equal(await controls.locator('#site').getAttribute('aria-pressed'), 'true', 'surroundings are on by default');
  console.log('Chrome passed wall, grid, surroundings and navigation controls.');
} finally {
  await browser.close();
  server.stop(true);
}
