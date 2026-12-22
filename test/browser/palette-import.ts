// #205: Materials > From palette > Import file reads a CSV into <house folder>/palettes, the colour shows up and paints a wall;
// dropping a .gpl file on the editor imports it too. Temporary config and house folders; made-up colours only.
import { strict as assert } from 'node:assert';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const tmp = mkdtempSync(join(tmpdir(), 'hs-palimp-'));
const config = join(tmp, 'config'), house = join(tmp, 'house');
mkdirSync(config); mkdirSync(house);
copyFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), join(house, 'house.yaml'));
const csv = join(tmp, 'Test Paints.csv');
writeFileSync(csv, 'code,name,hex,ncs\n0101,Test Foam,#e4e7e2,S 1002-G\n0207,Test Pine,#4f6355,S 6020-G10Y\n');
process.env.HOME_STUDIO_CONFIG = config;
const server = serveEditor(() => new Map([['workshop', house]]));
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
  await page.click('.from-palette');
  await page.waitForSelector('#palette-dialog .pp-import-btn');
  await page.waitForFunction(() => /No paint colours yet/.test(document.querySelector('#palette-dialog .pp-note')?.textContent ?? ''));
  assert.equal(await page.locator('#palette-dialog .pp-template').getAttribute('href'), '/api/palettes/template.csv');
  await shot('01-empty.png');
  await page.setInputFiles('#palette-dialog .pp-file', csv);
  await page.waitForSelector('#palette-dialog .pp-swatch');
  assert.equal(await page.locator('#palette-dialog .pp-swatch').count(), 2, 'the imported colours are listed');
  const written = JSON.parse(readFileSync(join(house, 'palettes/test_paints.json'), 'utf8'));
  assert.equal(written.vendor, 'test_paints');
  assert.equal(written.colours[1].hex, '#4f6355');
  assert.equal(existsSync(join(config, 'palettes')), false, 'nothing is written to the config folder');
  await shot('02-imported.png');

  await page.fill('#palette-dialog .pp-search', 'pine');
  await page.click('#palette-dialog .pp-grid .pp-swatch');
  await settle();
  assert.equal((await raw()).materials.test_paints_0207.color, '#4f6355');

  // paint a wall with it
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[1]' })); });
  await page.click('#panel-tabs [data-tab=properties]');
  const inside = page.locator('#panel input[list=material-list]').first();
  await inside.fill('test_paints_0207');
  await inside.dispatchEvent('change');
  await settle();
  await page.waitForSelector('.paint-ref');
  assert.match(await page.locator('.paint-ref').first().innerText(), /Test Pine/);
  await shot('03-wall.png');

  // dropping a .gpl file anywhere on the editor imports it
  await page.click('#panel-tabs [data-tab=materials]');
  await page.click('.from-palette');
  await page.waitForSelector('#palette-dialog .pp-swatch');
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['GIMP Palette\nName: t\n#\n 10 20 30 0900 Test Drop\n'], 'dropped.gpl'));
    document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => document.querySelectorAll('#palette-dialog .pp-grid .pp-swatch').length === 3);
  assert.equal(JSON.parse(readFileSync(join(house, 'palettes/dropped.json'), 'utf8')).colours[0].hex, '#0a141e');
  assert.deepEqual(errors, []);
  console.log('palette-import: ok');
} finally {
  await browser.close();
  server.stop(true);
}
