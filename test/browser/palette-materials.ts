// #189: the Materials tab: From palette… adds a colour, it lists under Paint with its paint info in the details, a wall
// painted with it shows the paint in the inspector, one undo removes it. Uses a temporary config folder and the made-up example palette.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const config = mkdtempSync(join(tmpdir(), 'hs-palmat-'));
mkdirSync(join(config, 'palettes'));
copyFileSync(join(import.meta.dir, '../fixtures/palettes/example.json'), join(config, 'palettes/example.json'));
process.env.HOME_STUDIO_CONFIG = config;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const settle = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name) }); };
  await page.click('#panel-tabs [data-tab=materials]');
  assert.equal(await page.locator('[data-category=paint]').count(), 1, 'a Paint category exists');
  await page.click('.from-palette');
  await page.waitForSelector('#palette-dialog .pp-swatch');
  await shot('01-from-palette.png');
  await page.fill('#palette-dialog .pp-search', 'vagskum');
  await page.click('#palette-dialog .pp-grid .pp-swatch');
  await settle();
  assert.deepEqual((await raw()).materials.example_0101.paint, { vendor: 'example', code: '0101', name: 'Vågskum', ncs: 'S 1002-G' });
  assert.equal(await page.locator('#palette-dialog').count(), 0, 'the dialog closes');

  await page.click('[data-category=paint]');
  assert.equal(await page.locator('.lib-results [data-material]').count(), 1, 'Paint lists only paint materials');
  const card = page.locator('[data-own=example_0101] .card');
  assert.match(await card.innerText(), /example 0101/);
  await card.hover();
  await page.waitForSelector('.lib-preview');
  const tip = await page.locator('.lib-preview').innerText();
  assert.match(tip, /Vågskum/); assert.match(tip, /0101/); assert.match(tip, /S 1002-G/);
  await shot('02-paint-category.png');
  await page.mouse.move(5, 5);

  // a wall painted with it shows the paint in the inspector
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.select(ed.selectionFrom({ src: 'main.walls[1]' }));
  });
  await page.click('#panel-tabs [data-tab=properties]');
  const inside = page.locator('#panel input[list=material-list]').first();
  await inside.fill('example_0101');
  await inside.dispatchEvent('change');
  await settle();
  await page.waitForSelector('.paint-ref');
  assert.equal(await page.locator('.paint-ref').first().innerText(), 'Vågskum (example 0101)');
  await shot('03-inspector.png');

  // undo the wall, then the material
  await page.evaluate(() => { (window as any).studio.ed.undo(); (window as any).studio.ed.undo(); });
  await settle();
  assert.equal((await raw()).materials?.example_0101, undefined, 'undo removes the paint material');
  assert.deepEqual(errors, []);
  console.log('palette-materials: ok');
} finally {
  await browser.close();
  server.stop(true);
}
