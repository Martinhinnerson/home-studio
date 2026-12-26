// bun test/browser/tool-layers.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { toggleLayers } from './show-open.ts';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 } });
    page.setDefaultTimeout(5000);
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    const layer = (name: string) => page.locator(`[data-layer="${name}"]`);
    const status = page.locator('#drawing-guide [role=status]');
    async function choose(name: string) {
      await page.locator(`[data-tool="${name}"]`).click();
    }
    await toggleLayers(page);
    for (const name of ['walls', 'rooms', 'openings', 'items', 'stairs']) await layer(name).uncheck();
    await page.locator('[data-active=devices]').check();
    await toggleLayers(page);

    await choose('walls');
    assert.match(await status.innerText(), /Walls shown\./);
    assert(await layer('walls').isChecked());
    assert(!await layer('rooms').isChecked());
    assert(!await layer('openings').isChecked());

    await choose('rooms');
    assert.match(await status.innerText(), /Rooms shown\./);
    assert(await layer('walls').isChecked());
    assert(await layer('rooms').isChecked());
    await toggleLayers(page);
    await layer('walls').uncheck();
    await toggleLayers(page);

    await choose('openings');
    assert(await status.isVisible());
    assert.equal(await status.innerText(), 'Doors & windows shown.');
    assert(await layer('openings').isChecked());
    assert(!await layer('walls').isChecked());
    assert(await layer('rooms').isChecked());
    assert(!await layer('items').isChecked());
    assert(!await layer('stairs').isChecked());
    assert(await page.locator('[data-active=devices]').isChecked());

    await choose('rooms');
    assert.doesNotMatch(await status.innerText(), /shown\./);
    assert(await layer('openings').isChecked());
    assert(await page.locator('#undo').isDisabled());
    await page.context().close();
  }
  console.log('Drawing tool layer visibility passed at 1280px and 375px');
} finally {
  await browser.close();
  server.stop(true);
}
