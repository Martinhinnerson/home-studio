// "Line up the robot's map" (#953): bun run test:align-robot (installed Chrome or CHROME_PATH; ROBOT_SHOTS=<dir> keeps
// the pictures elsewhere). A mower's map from the made-up Home Assistant is dragged, turned and put in place by points;
// each Done is one edit of the device's track and one undo, Cancel changes nothing, the house's place on the map stays;
// points that do not meet are asked about; a phone, dark and Swedish. No real Home Assistant, no network.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { answerAsks } from './ask.ts';
import { chromium, deadline, stepTimeout } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';

deadline(240000);
stepTimeout(45000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'align-robot-config-'));
const shots = process.env.ROBOT_SHOTS ?? join(import.meta.dir, '../../out/robot-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const answer = (name: string) => () => JSON.parse(readFileSync(join(import.meta.dir, `../fixtures/robots/mammotion-${name}.json`), 'utf8'));
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, answers: { 'mammotion.get_geojson': answer('map'), 'mammotion.get_mow_path_geojson': answer('path'), 'mammotion.get_mow_progress_geojson': answer('progress') } }));
fake.push('lawn_mower.mapped', 'mowing', {});
fake.push('device_tracker.mapped', 'home', { source_type: 'gps', latitude: 59 - 1 / 111_412, longitude: 18 + 14.75 / 57_470, gps_accuracy: 0.05 });
saveConfig({ url: fake.url, token: FAKE_TOKEN });
const server = serveEditor(() => new Map([['robot-map', join(import.meta.dir, '../fixtures/robot-map')]]), 0, true, undefined, false);
const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] })
  .catch((e) => { server.stop(true); fake.stop(); throw e; });

const state = (p: Page) => p.evaluate(() => (window as any).studio.alignRobot.state);
const mapOf = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw.site.outdoor[0].track.map ?? null);
const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
/** A place on the site as a point of the page. */
const px = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => { const v = (window as any).studio.ed.vp, s = v.toScreen([x, y, 0]), b = v.el.getBoundingClientRect(); return [s[0] + b.left, s[1] + b.top]; }, [x, y]) as Promise<[number, number]>;
async function begin(p: Page): Promise<void> {
  await p.evaluate(() => void (window as any).studio.alignRobot.start());
  await p.waitForFunction(() => (window as any).studio.alignRobot.state?.heard && document.querySelectorAll('.align-robot-marks .ar-area').length === 4);
}
async function drag(p: Page, a: [number, number], b: [number, number]): Promise<void> {
  await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); await p.mouse.move(...b); await p.mouse.up();
}
const near = (a: number, b: number, by: number, what: string) => assert(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

try {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }), p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${server.url}?example=robot-map&view=floor`);
  await p.waitForFunction(() => (window as any).studio?.ed.ready);
  const start = await text(p), geo = await p.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.geo));

  // its Properties lead there too
  await p.evaluate(() => { const ed = (window as any).studio.ed; ed.select(ed.selectionFrom({ uid: 'site:box:mower' })); });
  await p.locator('.robot-follow [data-robot=align]').waitFor({ state: 'attached' });

  // drag: from the floor in 3D it goes to the whole plot's plan by itself; the map follows the hand
  await begin(p);
  assert.equal(await p.locator('.align-card [data-align=robot]').count(), 0, 'one robot: nothing to choose');
  await drag(p, await px(p, 14, -1), await px(p, 15, -0.5));
  let s = await state(p);
  near(s.d.offset[0], 1, 0.06, 'dragged east'); near(s.d.offset[1], 0.5, 0.06, 'dragged north');
  assert.equal(await text(p), start, 'nothing is written while it is dragged');
  await p.keyboard.press('e');
  near((await state(p)).d.rotate, -0.1, 1e-6, 'E turns it clockwise');
  await p.screenshot({ path: join(shots, '1440-align-robot-drag.png') });
  await p.click('.align-card [data-align=done]');
  near((await mapOf(p)).offset[0], 1, 0.1, 'written');
  assert.equal(await p.evaluate(() => JSON.stringify((window as any).studio.ed.raw.site.geo)), geo, 'the house stays on the map');
  await p.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await text(p), start, 'one undo takes it back');

  // the round handle, then Escape: nothing is kept
  await p.waitForFunction(() => (window as any).studio.ed.ready);
  await begin(p);
  const knob = (await p.locator('.align-robot-marks .al-knob').boundingBox())!;
  await drag(p, [knob.x + knob.width / 2, knob.y + knob.height / 2], [knob.x + knob.width / 2 + 60, knob.y + knob.height / 2 + 10]);
  assert(Math.abs((await state(p)).d.rotate) > 2, 'the handle turns it');
  await p.keyboard.press('Escape');
  assert.equal(await state(p), null);
  assert.equal(await text(p), start, 'Escape changes nothing');

  // points: two corners of the east lawn go one metre east; a third far off is asked about
  await begin(p);
  await p.click('.align-card [data-align=way-points]');
  const at = async (x: number, y: number) => { const [a, b] = await px(p, x, y); await p.keyboard.down('Alt'); await p.mouse.click(a, b); await p.keyboard.up('Alt'); };
  for (const [x, y] of [[11.5, -4], [17, 2.5]] as const) { await p.mouse.click(...await px(p, x, y)); await at(x + 1, y); }
  s = await state(p);
  assert.equal(s.pairs, 2);
  near(s.d.offset[0], 1, 0.08, 'moved by its points');
  assert.match(await p.locator('[data-align=said]').innerText(), /^The points are about \d+ cm off\.$/);
  await p.screenshot({ path: join(shots, '1440-align-robot-points.png') });
  await p.mouse.click(...await px(p, 18, -4)); await at(13, -9);
  assert((await state(p)).error > 1);
  const asks = await answerAsks(p, false);
  await p.click('.align-card [data-align=done]');
  await asks.until(1);
  assert.match(asks.last(), /^The points do not meet/);
  assert.equal(await text(p), start, 'No: nothing is written');
  await p.click('.align-card [data-align=back]');
  assert.equal((await state(p)).pairs, 2);
  await p.click('.align-card [data-align=done]');
  near((await mapOf(p)).offset[0], 1, 0.1, 'the two points are written');
  await c.close();

  // a phone, dark, Swedish: the card along the foot, the map in sight, a finger moves it
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true, locale: 'sv-SE' }), q = await m.newPage();
  q.on('pageerror', (e) => errors.push(e.message));
  await q.goto(`${server.url}?example=robot-map&view=plan`);
  await q.waitForFunction(() => (window as any).studio?.ed.ready);
  await begin(q);
  assert.match(await q.locator('.align-card h4').innerText(), /Passa in robotens karta/);
  assert(await q.evaluate(() => { const r = document.querySelector('.align-card')!.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top > innerHeight * 0.4; }), 'the card leaves the drawing in sight');
  assert(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await q.screenshot({ path: join(shots, '390-align-robot-dark-sv.png') });
  await q.click('.align-card [data-align=way-points]');
  await q.screenshot({ path: join(shots, '390-align-robot-points-dark-sv.png') });
  await q.click('.align-card [data-align=cancel]');
  assert.equal(await state(q), null);
  await m.close();

  assert.deepEqual(errors, []);
  console.log(`align-robot browser check passed; pictures in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
