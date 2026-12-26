import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const [width, platform, shortcut] of [[1280,'Win32','Ctrl+Shift+S'],[375,'MacIntel','⇧⌘S']] as const) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    await page.addInitScript(p => Object.defineProperty(navigator,'platform',{get:()=>p}),platform);
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await page.locator('#file-button').focus();
    await page.keyboard.press('Enter');
    assert(await page.locator('#menu-new:focus').count());
    assert.equal(await page.locator('#save-as kbd').textContent(), shortcut);
    assert(await page.locator('#menu-new').evaluate(e => getComputedStyle(e).outlineStyle === 'solid'));
    const file = (await page.locator('#file-menu').boundingBox())!;
    assert(file.x >= 0 && file.x + file.width <= width);
    assert.equal(await page.locator('#file-menu button:visible').evaluateAll(rows => new Set(rows.map(row => row.querySelector('svg')?.getBoundingClientRect().x)).size),1);
    // #573, #757: three named groups, files only, and a short window scrolls the menu instead of running off it
    assert.deepEqual(await page.locator('#file-menu > [role=group] > .head:first-child').allTextContents(), ['Open', 'Save', 'Export']);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width, height: 420 });
    await page.keyboard.press('Enter');
    const short = await page.locator('#file-menu').evaluate(e => ({ bottom: e.getBoundingClientRect().bottom, scrolls: e.scrollHeight > e.clientHeight }));
    assert(short.bottom <= 420 && short.scrolls, JSON.stringify(short));
    await page.keyboard.press('ArrowUp');          // round to the last item, which is scrolled into view
    assert(await page.evaluate(() => { const r = document.activeElement!.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 420; }));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    assert(await page.locator('#open:focus').count());
    await page.keyboard.press('Escape');
    assert(await page.locator('#file-button:focus').count());
    if (width === 375) {
      // Check hit testing with the drawing guide visible below the viewport.
      await page.locator('#tools [data-tool=walls]').click();
      assert(await page.locator('#drawing-guide').isVisible());
      await page.locator('#tools-more').click();
      const bounds = await page.locator('#extra-tools button:visible').evaluateAll(rows => rows.map(e => { const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}; }));
      assert(bounds.length >= 2 && bounds.every((r,i) => r.h >= 44 && r.x === bounds[0].x && r.x+r.w <= width && (!i || r.y > bounds[i-1].y)));
      await page.keyboard.press('Tab');
      assert(await page.locator('#extra-tools button:focus').count());
      await page.keyboard.press('Escape');
      assert(await page.locator('#tools-more:focus').count());
      await page.locator('#tools-more').click();
      await page.locator('#extra-tools [data-tool=measure]').click();
      assert(await page.locator('#tools-more.on[aria-expanded=false]').count());
      await page.locator('#tools-more').click();
      assert(await page.locator('#extra-tools [data-tool=measure][aria-pressed=true]:visible').count());
    } else {
      assert(await page.locator('#tools-more').isHidden());
      assert(await page.locator('#extra-tools [data-tool=measure]').isVisible());
    }
    await page.context().close();
  }
  console.log('File and More passed at 1280px and 375px');
} finally { await browser.close(); server.stop(true); }
