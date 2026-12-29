// The House panel's "Add setting" menu: a floor without a façade or plinth start gets them through
// floor.set, the 3D model shows the façade, and undo takes them back (task #119).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { unfold } from './sections.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await ready();
  // outer walls, so a façade has something to cover
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace(/\{from: (\[[^\]]*\]), to: (\[[^\]]*\])\}/g, '{from: $1, to: $2, outer: true}'), ed.source);
  });
  await ready();
  const panel = page.locator('#properties');
  const floor = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
  // the colours of the outer-wall meshes: a façade adds its own material to them
  const skin = () => page.evaluate(() => {
    const cols = new Set<string>();
    for (const o of (window as any).studio.vp.objectsWhere((x: any) => x.role === 'walls' && x.shell === 1) as any[]) {
      o.traverse((m: any) => { for (const mat of [m.material].flat()) if (mat?.color) cols.add(mat.color.getHexString()); });
    }
    return [...cols].sort();
  });
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString());
  const initial = await text();
  assert.equal((await floor()).facade, undefined);

  await unfold(page, '#properties [data-house-more=floor]');   // the floor's own fields are folded (#572)
  const menu = panel.getByLabel('Add setting', { exact: true });
  const options = await menu.locator('option').allInnerTexts();
  assert(options.some((o) => /Façade/.test(o)) && options.some((o) => /Plinth/.test(o)) && options.some((o) => /Sloped ceiling/.test(o)), options.join('|'));

  await page.click('#views [data-view=floor]');
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
  await page.waitForTimeout(500);
  const before = await skin();

  await menu.selectOption('facade');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].facade === 'brick');
  assert.equal(await panel.getByLabel('Add setting', { exact: true }).locator('option[value=facade]').count(), 0, 'a set key leaves the menu');
  await ready();
  await menu.selectOption('facade_from');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].facade_from === 1);
  await ready();
  // the new rows are editable; the plinth start goes through floor.set too
  const row = panel.locator('.row', { has: page.locator('label', { hasText: /^facade_from$/ }) }).locator('input');
  await row.fill('0.6');
  await row.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].facade_from === 0.6);
  await ready();
  await page.waitForTimeout(500);
  // pick a colour in the new façade row: the outer walls take it
  const fac = panel.locator('.row', { has: page.locator('label', { hasText: /^facade$/ }) }).locator('input[type=text]');
  await fac.fill('#336699');
  await fac.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].facade === '#336699');
  await ready();
  await page.waitForTimeout(500);
  const after = await skin();
  assert(after.includes('336699'), 'the façade colour is on the outer walls: ' + after.join(','));
  assert.notDeepEqual(after, before, 'the façade changed the outer walls in 3D');
  console.log('outer wall colours', before.join(','), '->', after.join(','));
  await page.screenshot({ path: process.env.SETTINGS_SHOT ?? join((await import('node:os')).tmpdir(), 'settings-3d.png') });

  // a bad value is refused with the text intact
  const sofar = await text();
  await row.fill('-3');
  await row.press('Enter');
  assert.equal(await text(), sofar);
  assert.equal(await row.getAttribute('aria-invalid'), 'true', 'the refusal shows at the field');
  assert((await panel.locator(`#${await row.getAttribute('aria-describedby')}`).textContent())!.length > 0);

  for (let i = 0; i < 4; i++) await page.click('#undo');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].facade === undefined);
  assert.equal(await text(), initial, 'undo restores the file');
  assert.equal((await floor()).facade_from, undefined);
  assert.deepEqual(errors, []);
  console.log('House panel: add façade and plinth start through floor.set, 3D, undo passed');
} finally { await browser.close(); server.stop(true); }
