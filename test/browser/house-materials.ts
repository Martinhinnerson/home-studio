// #124: the house's own materials from the Materials tab, through material.add/set/delete: create, edit with a live
// preview, copy, delete (refused-with-replacement when in use), one undo step each, and the pickers list them.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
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
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const settle = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name) }); };
  await page.click('#panel-tabs [data-tab=materials]');

  // create, with a live preview
  await page.click('.new-material');
  await page.fill('#new-material [name=name]', 'Light brick');
  const first = await page.locator('#new-material .preview img').getAttribute('src');
  await page.selectOption('#new-material [name=pattern]', 'brick');
  await page.fill('#new-material [name=color]', '#d9cfc0');
  const second = await page.locator('#new-material .preview img').getAttribute('src');
  assert.notEqual(first, second, 'the swatch follows the pattern and colour');
  const ballBefore = await page.locator('#new-material .ball').evaluate(e => (e as HTMLElement).style.background);
  await page.locator('#new-material [name=rough]').fill('0.2');
  assert.notEqual(await page.locator('#new-material .ball').evaluate(e => (e as HTMLElement).style.background), ballBefore, 'the ball follows roughness');
  await shot('01-new-material-dialog.png');
  const steps0 = await page.evaluate(() => (window as any).studio.ed.history.undoDepth ?? null);
  await page.click('#new-material [type=submit]');
  await settle();
  assert.deepEqual((await raw()).materials.light_brick, { name: 'Light brick', color: '#d9cfc0', rough: 0.2, pattern: 'brick' });
  assert.equal(await page.locator('[data-own=light_brick]').count(), 1);
  await shot('02-this-house.png');

  // edit: one undo step
  await page.click('[data-own=light_brick] [data-act=edit]');
  assert.equal(await page.locator('#new-material [name=color]').inputValue(), '#d9cfc0');
  assert.equal(await page.locator('#new-material [name=pattern]').inputValue(), 'brick');
  await page.fill('#new-material [name=color]', '#c9b9a0');
  await page.fill('#new-material [name=scale]', '2');
  await page.locator('#new-material [name=metal]').fill('0.3');
  await shot('03-edit-dialog.png');
  await page.click('#new-material [type=submit]');
  await settle();
  assert.deepEqual((await raw()).materials.light_brick, { name: 'Light brick', color: '#c9b9a0', rough: 0.2, metal: 0.3, pattern: 'brick', scale: 2 });
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle();
  assert.equal((await raw()).materials.light_brick.color, '#d9cfc0', 'one undo reverts the whole edit');
  assert.equal((await raw()).materials.light_brick.scale, undefined);
  await page.evaluate(() => (window as any).studio.ed.redo());
  await settle();
  assert.equal((await raw()).materials.light_brick.scale, 2);

  // copy
  await page.click('[data-own=light_brick] [data-act=copy]');
  assert.equal(await page.locator('#new-material [name=name]').inputValue(), 'Light brick copy');
  await page.click('#new-material [type=submit]');
  await settle();
  const m = (await raw()).materials;
  assert.deepEqual(m.light_brick_copy, { ...m.light_brick, name: 'Light brick copy' });

  // pickers list them
  await page.click('#tools [data-tool=rooms]');
  await page.click('#room-floor');
  const listed = await page.locator('#room-floor-list [role=option]').evaluateAll(all => all.map(o => (o as HTMLElement).dataset.value!));
  await page.keyboard.press('Escape');
  await page.click('#tools [data-tool=select]');
  assert(listed.includes('light_brick') && listed.includes('light_brick_copy') && listed.includes('brick'), 'the material list: ' + listed.slice(0, 5));

  // delete an unused one straight away; undo brings it back
  await page.click('[data-own=light_brick_copy] [data-act=delete]');
  await settle();
  assert.equal((await raw()).materials.light_brick_copy, undefined);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle();
  assert((await raw()).materials.light_brick_copy, 'undo restores the deleted material');
  await page.click('[data-own=light_brick_copy] [data-act=delete]');
  await settle();

  // use it on a façade, then delete it: the dialog asks for a replacement
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'facade'], 'light_brick')));
  await settle();
  await page.click('[data-own=light_brick] [data-act=delete]');
  await page.waitForSelector('#delete-material');
  assert.match(await page.locator('#delete-material').innerText(), /1 place uses it/);
  await page.selectOption('#delete-material [name=with]', 'brick');
  await shot('04-delete-in-use.png');
  await page.click('#delete-material [type=submit]');
  await settle();
  assert.equal((await raw()).floors[0].facade, 'brick');
  assert.equal((await raw()).materials, undefined);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await settle();
  assert.equal((await raw()).floors[0].facade, 'light_brick', 'one undo restores the material and its use');
  assert((await raw()).materials.light_brick);
  await page.click('#floors [data-site]');
  await settle();
  await shot('05-outside-with-material.png');
  assert.deepEqual(errors, []);
  console.log('House materials passed');
} finally { await browser.close(); server.stop(true); }
