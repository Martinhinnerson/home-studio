import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
try {
  for (const width of [1280, 900, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    const show = (await page.locator('#show').boundingBox())!;
    const views = (await page.locator('#views').boundingBox())!;
    const vp = (await page.locator('#viewport').boundingBox())!;
    assert(show.y - vp.y <= 12, `Show stays at top at ${width}`);
    assert(show.x >= 0 && show.x + show.width <= width);
    assert(show.x >= views.x + views.width || show.y + show.height <= views.y || views.y + views.height <= show.y, `controls do not overlap at ${width}`);
    await page.locator('#plan-layers summary').click();
    assert(await page.locator('.show-menu').isVisible());
    const menu = (await page.locator('.show-menu').boundingBox())!;
    assert(menu.x >= 0 && menu.x + menu.width <= width);
    assert.equal(await page.locator('#show #display-options').count(), 0);
    await page.close();
  }
  console.log('Show top placement passed desktop, tablet and phone');
} finally { await browser.close(); server.stop(); }
