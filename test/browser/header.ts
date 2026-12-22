// The top bar at a phone width (#200): with unsaved changes, the bar stays inside the 375 px viewport, the house
// name and status shrink first, and Save, undo, redo, help and Settings stay visible.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';

const WIDTH = 375;
const shot = process.env.HEADER_SHOT;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: 740 } });
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) =>
    d.set(['floors', 0, 'walls', 2, 'openings'], [{ type: 'door', offset: 2, width: 0.9, door: { name: 'Front' } }])));
  await page.waitForFunction(() => document.querySelector('#save')!.classList.contains('primary'));
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
  assert(scroll <= WIDTH, `the page does not scroll sideways at ${WIDTH} px (scrollWidth ${scroll})`);
  const bar = (await page.locator('#toolbar').boundingBox())!;
  assert(bar.x >= 0 && bar.x + bar.width <= WIDTH + 0.5, 'the top bar fits the viewport');
  for (const id of ['#save', '#undo', '#redo', '#help-button', '#settings-button']) {
    const box = await page.locator(id).boundingBox();
    assert(box && box.width > 0 && box.x >= 0 && box.x + box.width <= WIDTH + 0.5, `${id} is visible at ${WIDTH} px`);
  }
  // Read the live element in one step: the bar is rebuilt after edits, and a replaced (detached) span has no computed style.
  const name = await page.evaluate(() => { const el = document.querySelector('#house-name > span'); return el ? getComputedStyle(el).textOverflow : 'missing'; });
  assert.equal(name, 'ellipsis', 'the house name shrinks with an ellipsis');
  if (shot) await page.screenshot({ path: shot });
  console.log(`top bar fits ${WIDTH} px with unsaved changes (scrollWidth ${scroll})`);
  await page.close();
} finally { await browser.close(); server.stop(); }
