// #50: patterns draw in the 3D view and the plan, and the Materials library arms Paint and adds materials.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';
import modelIndex from '../../library/models/index.json';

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
  await page.waitForFunction(() => { let n = 0; (window as any).studio.vp.model.traverse((o: any) => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) if (m.map && m.userData.pattern === 'herringbone') n++; }); return n > 0; });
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
  await page.waitForFunction(() => [...document.querySelectorAll('#plan-paper [data-room-index]')].some(p => /url\(#pp-herringbone/.test(p.getAttribute('fill') ?? '')));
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
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'model'], 'lib:sofa-jattebo')));
  await page.click('#panel-tabs [data-tab=furniture]');
  assert.equal(await page.locator('.lib-results .grid').first().locator('[data-model="lib:sofa-jattebo"]').count(), 1);
  // Furniture: the Library category lists the measured models and places one as a box with model and size.
  await page.click('.library .chips button:has-text("Library")');
  assert.deepEqual(await page.locator('.library [data-model^="lib:"]').evaluateAll(c => c.map(x => (x as HTMLElement).dataset.model).sort()), ['lib:cabinet-blue', 'lib:sofa-jattebo']);
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, 'furniture-library.png') });
  const count = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.length);
  await page.click('.library [data-model="lib:cabinet-blue"]');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.length), count, 'click arms placement, nothing yet');
  const point = await page.evaluate(() => {
    const { vp } = (window as any).studio;
    const rect = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([1.5, 2, vp.floorZ()]);
    return { x: x + rect.left, y: y + rect.top };
  });
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready || ed.error; });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error), null);
  const items = (await studio()).floors[0].furniture;
  assert.equal(items.length, count + 1);
  const { type, model, size } = items.at(-1);
  assert.deepEqual({ type, model, size }, {
    type: 'box', model: 'lib:cabinet-blue', size: modelIndex.models.find(m => m.id === 'cabinet-blue')!.size,
  });

  await page.goto(server.url + '?example=workshop&view=plan&tool=paint');
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  const originalYaml = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  const sample = page.getByRole('button', { name: 'Sample material' });
  await sample.click();
  assert.equal(await sample.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await sample.getAttribute('aria-pressed'), 'false');
  await sample.click();
  const floor = await page.evaluate(() => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([1, 1, vp.floorZ()]);
    return { x: x + r.left, y: y + r.top };
  });
  await page.mouse.click(floor.x, floor.y);
  assert.equal(await sample.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#paint-mat').inputValue(), 'wood_floor');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), originalYaml);
  const hex = page.locator('#paint-mat');
  await hex.fill('#nope');
  await hex.press('Enter');
  assert.equal(await hex.getAttribute('aria-invalid'), 'true');
  await hex.fill('#3EaB40');
  await hex.press('Enter');
  assert.equal(await hex.inputValue(), '#3eab40');
  await page.reload();
  const recent = page.getByRole('group', { name: 'Recent' }).getByRole('button', { name: '#3eab40' });
  await recent.click();
  assert.equal(await hex.inputValue(), '#3eab40');
  assert.equal(await recent.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
  console.log('Materials library passed');
} finally { await browser.close(); server.stop(true); }
