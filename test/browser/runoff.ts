// #382: rain runoff on the Site plan. Off by default, only with terrain; arrows, basins and doors at risk with a
// card; kept in the browser, never in the house file; computed once per built house and not while dragging.
// Run with bun test/browser/runoff.ts. Screenshots: RUNOFF_SHOTS.
import { strict as assert } from 'node:assert';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track } from './guard.ts';

deadline(180000);
const dir = await mkdtemp(join(tmpdir(), 'runoff-'));
track(() => rm(dir, { recursive: true, force: true }));
const shots = process.env.RUNOFF_SHOTS ?? join(dir, 'shots');
await mkdir(shots, { recursive: true });
await copyFile(join(import.meta.dir, '../fixtures/terrain/runoff.yaml'), join(dir, 'house.yaml'));
const flatDir = join(dir, 'flat');
await mkdir(flatDir);
await writeFile(join(flatDir, 'house.yaml'), `house: Flat
site: {ground: false}
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [4, 0], outer: true}]
`);
const server = serveEditor(() => new Map([['runoff', dir], ['flat', flatDir]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  const open = async (name = 'runoff') => {
    await page.goto(server.url + `?example=${name}&view=plan`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60000 });
  };
  const site = async () => { if (await page.locator('#floor-current').isVisible()) await page.locator('#floor-current').click();   /* a phone (#481) */ await page.locator('#floors [data-site]').click(); await page.waitForFunction(() => (window as any).studio.vp.site); };
  const card = page.locator('.runoff-card');
  const box = page.locator('#terrain-runoff');
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const overlay = () => page.evaluate(() => (window as any).studio.ed.overlay.layers.has('runoff') as boolean);
  const labels = () => page.locator('.labels .runoff-door, .labels .runoff-basin').allInnerTexts();
  const layers = async () => { if (!(await box.isVisible())) await page.locator('#plan-layers summary').first().click(); };

  await open();
  await site();
  const before = await text();
  // off by default
  await layers();
  await box.waitFor();
  assert.equal(await box.isChecked(), false);
  assert.equal(await card.isVisible(), false);
  assert.equal(await overlay(), false);

  await box.check();
  await card.waitFor({ state: 'visible' });
  assert.equal(await overlay(), true);
  assert.equal(await card.getAttribute('data-basins'), '1');
  assert.equal(await card.getAttribute('data-risk'), '2');
  const body = await card.innerText();
  assert.match(body, /1 basin, 2 doors at risk/);
  assert.match(body, /B1: \d+ m², (29|30|31) cm deep, about \d\.\d m³/);
  assert.match(body, /Corner door \(Ground floor, faces NE\): ground rises/);
  assert.match(body, /Back door \(Ground floor, faces N\)/);
  assert(!body.includes('Garden door'));
  assert.deepEqual((await labels()).sort(), ['! D1', '! D2', 'B1']);
  await card.locator('summary', { hasText: 'What this assumes' }).click();
  assert.match(await card.innerText(), /No drains, gutters/);
  await card.locator('summary', { hasText: 'What this assumes' }).click();
  assert.equal(await text(), before, 'the switch writes nothing');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.history.canUndo), false);
  assert.equal(await page.locator('#plan-paper [class*=runoff]').count(), 0, 'not part of the drawing');

  // frame the plot for the pictures; moving the view computes nothing anew
  const runs = await card.getAttribute('data-runs');
  await page.locator('#plan-layers summary').first().click();
  await page.locator('#frame').click();
  await page.waitForTimeout(1500);
  await page.mouse.move(500, 400);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(560, 430, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await page.locator('#frame').click();
  await page.waitForTimeout(1500);
  assert.equal(await card.getAttribute('data-runs'), runs);
  await page.screenshot({ path: join(shots, 'light.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: join(shots, 'dark.png') });

  // an edit recomputes: level ground has no basin and no door at risk
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => {
    d.set(['site', 'terrain', 'corners'], [0, 0, 0, 0]); d.set(['site', 'terrain', 'lines'], []);
  }));
  await page.waitForFunction(() => (document.querySelector('.runoff-card') as HTMLElement).dataset.risk === '0');
  assert.equal(await card.getAttribute('data-basins'), '0');
  assert.match(await card.innerText(), /No basins, No doors at risk|Nowhere on the plot holds water/);
  assert.deepEqual(await labels(), []);
  await page.evaluate(() => (window as any).studio.ed.undo());
  await page.waitForFunction(() => (document.querySelector('.runoff-card') as HTMLElement).dataset.risk === '2');

  // only the site plan
  await page.keyboard.press('3');
  await card.waitFor({ state: 'hidden' });
  assert.equal(await overlay(), false);
  assert.deepEqual(await labels(), []);
  await page.keyboard.press('2');
  await card.waitFor({ state: 'visible' });
  await page.keyboard.press('PageUp');
  await card.waitFor({ state: 'hidden' });

  // remembered in this browser; the card's button turns it off
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await open();
  await site();
  await card.waitFor({ state: 'visible' });
  await layers();
  assert.equal(await box.isChecked(), true);
  await page.locator('#plan-layers summary').first().click();
  await card.getByRole('button', { name: 'Hide rain runoff' }).click();
  await card.waitFor({ state: 'hidden' });
  assert.equal(await box.isChecked(), false);
  assert.equal(await overlay(), false);

  await layers();
  await box.check();
  await page.locator('#plan-layers summary').first().click();
  await page.setViewportSize({ width: 375, height: 740 });
  await card.waitFor({ state: 'visible' });
  await page.locator('#frame').click();
  await page.waitForTimeout(1500);
  const size = (await card.boundingBox())!;
  assert(size.x >= 0 && size.x + size.width <= 375, 'the card fits the phone');
  await page.screenshot({ path: join(shots, 'phone.png') });

  // no terrain: no switch and nothing drawn
  await open('flat');
  await site();
  await page.locator('#plan-layers summary').first().click();
  assert.equal(await box.isVisible(), false);
  assert.equal(await card.isVisible(), false);
  assert.equal(await overlay(), false);
  assert.deepEqual(errors, []);
  console.log('runoff: ok');
} finally {
  await browser.close();
  server.stop(true);
}
