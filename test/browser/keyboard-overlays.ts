import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
try {
 const page = await browser.newPage();
 await page.goto(server.url + '?example=workshop&view=plan');
 await page.waitForFunction(() => (window as any).studio?.ed.ready);
 const state = () => page.evaluate(() => { const {ed} = (window as any).studio; return { yaml: ed.doc.toString(), floor: ed.floorIndex }; });
 const before = await state();
 await page.locator('#file-button').click();
 for (const key of ['PageUp', 'PageDown', 'Delete', 'Backspace', 'Control+z', 'm', '3']) await page.keyboard.press(key);
 assert.deepEqual(await state(), before);
 await page.keyboard.press('ArrowDown');
 assert(await page.locator('#file-menu button:focus').count());
 await page.keyboard.press('Escape');
 assert(await page.locator('#file-button:focus').count());
 await page.locator('#file-button').click();
 await page.keyboard.press('Tab');
 assert(await page.locator('#file-menu').isHidden());
 await page.evaluate(() => {
   (window as any).showSaveFilePicker = async () => {
     (window as any).picked = true;
     throw new DOMException('Test cancelled', 'AbortError');
   };
 });
 await page.locator('#file-button').click();
 await page.locator('#save-as').focus();
 await page.keyboard.press('Enter');
 assert(await page.evaluate(() => (window as any).picked));
 assert(await page.locator('#file-menu').isHidden());
 await page.setViewportSize({width:375,height:800});
 await page.locator('#help-button').click();
 const close = page.getByRole('button', {name:'Close', exact:true});
 // the sheet keeps the focus: Tab goes on through the keys that can be changed (#349) and round from the last
 const on = async (name: string) => assert(await page.getByRole('button', {name, exact:true}).evaluate(el=>el===document.activeElement), name);
 await page.keyboard.press('Shift+Tab'); await on('Practice lesson');
 await page.keyboard.press('Shift+Tab');
 assert(await page.evaluate(() => { const all = document.querySelectorAll('#help button:not([hidden])'); return document.activeElement === all[all.length - 1]; }), 'round to the last');
 await page.keyboard.press('Tab'); await on('Practice lesson');
 await page.keyboard.press('Tab'); await on('Close');
 await page.keyboard.press('Tab');
 assert(await page.evaluate(() => !!(document.activeElement as HTMLElement).dataset.keyFor), 'the first key');
 const box = await close.boundingBox(); assert(box && box.x >= 0 && box.x+box.width <= 375 && box.y+box.height <= 800);
 await close.click(); assert(await page.locator('#help-button:focus').count());
 await page.locator('#help-button').click(); await page.keyboard.press('Escape'); assert(await page.locator('#help-button:focus').count());
 // #199: with an Areas tool on screen, Shift+1-3 and 4-9 pick a type chip, J / Y / Z pick the draw mode
 await page.setViewportSize({width:1280,height:800});
 await page.locator('#floors [data-site]').click();
 await page.waitForFunction(() => (window as any).studio.vp.site);
 await page.locator('#tools [data-tool=areas]').click();
 const pressed = (sel: string) => page.getAttribute(sel, 'aria-pressed');
 assert.equal(await pressed('#site-types [data-value=lawn]'), 'true');
 assert.equal(await pressed('#site-points'), 'true');
 await page.keyboard.press('Shift+Digit2');
 assert.equal(await pressed('#site-types [data-value=paving]'), 'true');
 assert.equal(await pressed('#site-types [data-value=lawn]'), 'false');
 await page.keyboard.press('Digit4');
 assert.equal(await pressed('#site-types [data-value=bed]'), 'true');
 await page.keyboard.press('Digit1');                 // plain 1 is the Site view, not a chip
 assert.equal(await pressed('#site-types [data-value=bed]'), 'true');
 await page.keyboard.press('z');
 assert.equal(await pressed('#site-freehand'), 'true');
 assert.equal(await pressed('#site-points'), 'false');
 await page.keyboard.press('y');
 assert.equal(await pressed('#site-rect'), 'true');
 await page.keyboard.press('j');
 assert.equal(await pressed('#site-points'), 'true');
 assert.equal(await pressed('#site-rect'), 'false');
 console.log('Keyboard overlays passed in Chrome');
} finally { await browser.close(); server.stop(); }
