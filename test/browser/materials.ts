// #50: patterns draw in the 3D view and the plan, and the Materials library arms Paint and adds materials.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const studio = () => page.evaluate(() => (window as any).studio.ed.raw);
  // a room's floor in herringbone: the 3D material carries a texture, the plan fills with a pattern
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'floor'], 'herringbone')));
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.waitForTimeout(500);
  const textured = await page.evaluate(() => {
    const out: string[] = [];
    (window as any).studio.vp.model.traverse((o: any) => {
      for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) if (m.map && m.userData.pattern) out.push(m.userData.pattern);
    });
    return out;
  });
  assert(textured.includes('herringbone'), 'herringbone texture in 3D: ' + textured);
  await page.click('#view-plan, [data-view=plan]').catch(() => {});
  await page.goto(server.url + '?example=workshop&view=plan');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'floor'], 'herringbone')));
  await page.waitForTimeout(500);
  assert(await page.evaluate(() => [...document.querySelectorAll('#plan-paper [data-room-index]')].some(p => /url\(#pp-herringbone/.test(p.getAttribute('fill') ?? ''))), 'plan fills with the pattern');
  // the library: categories, search, hover, arming Paint
  await page.click('#panel-tabs [data-tab=materials]');
  assert((await page.locator('.materials .card').count()) > 20);
  await page.fill('.materials input[type=search]', 'herring');
  assert.deepEqual(await page.locator('.materials .card').evaluateAll(c => c.map(x => (x as HTMLElement).dataset.material)), ['herringbone']);
  await page.hover('[data-material=herringbone]');
  await page.waitForSelector('.lib-preview');
  assert.match(await page.locator('.lib-preview').innerText(), /Herringbone[\s\S]*#c8955e/);
  await page.click('[data-material=herringbone]');
  assert.equal(await page.evaluate(() => (window as any).studio.tools.paint.material), 'herringbone');
  assert.equal(await page.evaluate(() => (window as any).studio.tools.paint.name), 'paint');
  // New material…
  await page.fill('.materials input[type=search]', '');
  await page.click('.new-material');
  await page.fill('#new-material [name=name]', 'Red brick');
  await page.selectOption('#new-material [name=pattern]', 'brick');
  await page.fill('#new-material [name=color]', '#b0634c');
  await page.fill('#new-material [name=scale]', '2');
  await page.click('#new-material [type=submit]');
  assert.deepEqual((await studio()).materials.red_brick, { name: 'Red brick', color: '#b0634c', pattern: 'brick', scale: 2 });
  assert.equal(await page.locator('.materials .lib-h h4').first().innerText().then(t => t.toLowerCase()), 'this house · 1');
  assert.equal(await page.locator('[data-material=red_brick]').count(), 1);
  // Furniture: This house
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'model'], 'lib:chair-oak')));
  await page.click('#panel-tabs [data-tab=furniture]');
  assert.equal(await page.locator('[data-model="lib:chair-oak"]').count(), 1);
  assert.deepEqual(errors, []);
  console.log('Materials library passed');
} finally { await browser.close(); server.stop(true); }
