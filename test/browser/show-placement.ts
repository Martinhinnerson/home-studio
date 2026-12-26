// The Show menu is gone (#174): Settings is a gear at the right end of the top bar, the grid and the plan layers
// are in the display options above the zoom buttons. Checked on a desktop, a tablet and a phone.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
try {
  for (const width of [1280, 900, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    assert.equal(await page.locator('#show').count(), 0, 'no Show menu');
    const gear = (await page.locator('#settings-button').boundingBox())!;
    const help = (await page.locator('#help-button').boundingBox())!;
    assert(gear.x >= help.x + help.width - 1 && gear.x + gear.width <= width, `Settings is the right end of the top bar at ${width}`);
    await page.locator('#settings-button').click();
    assert(await page.locator('#settings-menu').isVisible());
    assert(await page.locator('#settings-menu #ambient-occlusion').count() === 1, 'ambient occlusion is in Settings');
    const menu = (await page.locator('#settings-menu').boundingBox())!;
    assert(menu.x >= 0 && menu.x + menu.width <= width, 'Settings fits the screen');
    await page.keyboard.press('Escape');
    assert(await page.locator('#settings-menu').isHidden(), 'Escape closes Settings');
    const options = page.locator('#display-options');
    assert(await options.locator('#grid-visible').isVisible(), 'the grid toggle is in the display options');
    await options.locator('#plan-layers summary').click();
    assert(await page.locator('#plan-layers .show-menu').isVisible());
    const layers = (await page.locator('#plan-layers .show-menu').boundingBox())!;
    assert(layers.x >= 0 && layers.x + layers.width <= width && layers.y >= 0, 'the layers menu fits the screen');
    await page.close();
  }
  console.log('Settings and display options placement passed desktop, tablet and phone');
} finally { await browser.close(); server.stop(); }
