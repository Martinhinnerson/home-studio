// Camera pictures in Studio's Live (#969), in Chrome, against the fake Home Assistant and a made-up picture only:
//   bun test/browser/cameras.ts   (installed Chrome or CHROME_PATH; CAMERA_SHOTS=<dir> keeps the screenshots)
// Simulated: a placeholder and no request. Live: a tap opens the box with a still, the next comes after 10 s, and none
// after it closed (button, tap beside, floor, view, hidden page, guest). `detect` on fills what the camera sees, with the
// text; off clears it. A finger on a phone.

import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';

// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'cameras-config-'));
const shots = process.env.CAMERA_SHOTS ?? join(import.meta.dir, '../../out/camera-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, full: true }));
const PERSON = 'binary_sensor.front_person', MOTION = 'binary_sensor.front_motion', INDOOR = 'binary_sensor.living_motion';
for (const id of [PERSON, MOTION, INDOOR, 'binary_sensor.garden_motion']) fake.push(id, 'off', { device_class: 'motion' });
fake.push('camera.living', 'idle', { friendly_name: 'Living room camera', entity_picture: '/api/camera_proxy/camera.living?token=camera-secret-should-not-leak' });
const server = serveEditor(() => new Map([['cameras', join(import.meta.dir, '../fixtures/cameras')]]), 0, true, undefined, false);
const url = server.url.toString();
const asked = () => fake.camera.asked.map((a) => a.path);

const L = (page: Page, f: string) => page.evaluate(`(() => { const r = window.studio.render, k = r.viewer?.core, l = k?._cameraLayer; return ${f}; })()`) as Promise<any>;
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<void> { await frames(page, 8); await Bun.write(join(shots, name + '.png'), await page.screenshot()); }
async function lookAt(page: Page): Promise<void> {
  await page.evaluate(() => { const v = (window as any).studio.render.viewer; const c = v.getCamera(); v.setCamera({ ...c, pitch: 55, yaw: 0 }); });
  await frames(page, 30);
}
async function waitShown(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 90_000 });
  await page.click('.render-floors [data-floor=ground]');
  await lookAt(page);
}
const cam = (name: string) => `l.cams.find((c) => c.name === ${JSON.stringify(name)})`;
/** Where a camera is on the screen. */
const at = (page: Page, name: string) => L(page, `(() => { const c = ${cam(name)}, n = []; k._model.traverse((o) => { if (o.userData.uid === c.uid) n.push(o); });
  const v = c.pos.clone(); v.y -= 0.03; v.project(k._camera); const b = k._renderer.domElement.getBoundingClientRect();
  return { x: b.left + (v.x + 1) / 2 * b.width, y: b.top + (1 - v.y) / 2 * b.height }; })()`) as Promise<{ x: number; y: number }>;
async function tap(page: Page, name: string, touch = false): Promise<void> {
  const p = await at(page, name);
  if (touch) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
}
const BOX = '.hv-camera', IMG = '.hv-camera .still img';
const closed = async (page: Page, how: string) => {
  await page.waitForSelector(BOX, { state: 'detached' });
  assert.notEqual(await L(page, 'r.viewer ? l.state.asking : false'), true, `${how}: no more pictures are asked for`);
};
const cone = (page: Page, name: string) => L(page, `(() => { const c = ${cam(name)}; return { shown: c.cone.visible, fill: c.fill.opacity, tag: c.tag?.on ?? null, says: c.sees }; })()`);
const sees = (page: Page, name: string, says: string) => page.waitForFunction(([n, s]) => (window as any).studio.render.viewer.core._cameraLayer.cams.find((c: any) => c.name === n).sees === s, [name, says], { timeout: 15_000 });

const errors: string[] = [], requests: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { const u = new URL(r.url()); if (/camera/.test(u.pathname) && u.pathname.startsWith('/api/')) requests.push(u.pathname + u.search); });
};
try {
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  watch(page);
  await page.goto(`${url}?example=cameras&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });

  // the camera's fields in the editor: which sensor says that it sees something, and the text
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'indoor-cam' })); });
  await page.locator('#sensor-detect-0').waitFor();
  assert.equal(await page.inputValue('#sensor-detect-0'), INDOOR);
  await page.locator('#sensor-detect-0').scrollIntoViewIfNeeded();
  await page.fill('#sensor-detect-text-0', 'cat');
  await page.locator('#sensor-detect-text-0').press('Tab');
  await page.waitForFunction(() => (window as any).studio.ed.doc.toString().includes('binary_sensor.living_motion: cat'));
  await page.fill('#sensor-detect-1', PERSON);
  await page.locator('#sensor-detect-1').press('Enter');
  await page.waitForFunction(() => /binary_sensor\.living_motion: cat, binary_sensor\.front_person:/.test((window as any).studio.ed.doc.toString()));
  await shot(page, '1440-0-editor-fields');
  await page.click('#render-button');
  await waitShown(page);

  // 1. simulated: the box says so, and nothing is asked for
  await tap(page, 'Doorbell');
  await page.waitForSelector(`${BOX}[data-mode=simulated]`);
  assert.match(await page.textContent(`${BOX} .still`) ?? '', /no camera is asked/);
  assert.equal((await cone(page, 'Doorbell')).shown, true, 'what it sees is drawn while the box is open');
  assert((await cone(page, 'Doorbell')).fill < 0.3, 'faintly');
  await shot(page, '1440-1-simulated');
  await page.locator(`[data-sim="sees:${PERSON}"]`).press('Space');
  await sees(page, 'Doorbell', 'person');
  await page.click(`${BOX} .close`);
  await closed(page, 'the button');
  let c = await cone(page, 'Doorbell');
  assert(c.shown && c.fill > 0.4, 'filled while it sees something, without the box');
  await shot(page, '1440-2-simulated-person');
  await page.locator(`[data-sim="sees:${PERSON}"]`).press('Space');
  await sees(page, 'Doorbell', '');
  assert.equal((await cone(page, 'Doorbell')).shown, false);
  assert.deepEqual([requests, asked()], [[], []], 'the simulation asks for nothing');

  // 2. live: detect fills and clears
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]', { timeout: 15_000 });
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._hass?.states?.['camera.front']);
  assert.equal(await L(page, `JSON.stringify(k._hass.states).includes('camera-secret')`), false, 'the page never gets the camera\'s own address');
  await lookAt(page);
  fake.push(PERSON, 'on');
  await sees(page, 'Doorbell', 'person');
  c = await cone(page, 'Doorbell');
  assert(c.shown && c.fill > 0.4);
  await frames(page, 5);
  assert.match(await page.locator('.hcam:visible').first().textContent() ?? '', /person/, 'in words too');
  fake.push(MOTION, 'on');
  await sees(page, 'Doorbell', 'person · Motion');
  await shot(page, '1440-3-live-person');
  fake.push(PERSON, 'off'); fake.push(MOTION, 'off');
  await sees(page, 'Doorbell', '');
  assert.equal((await cone(page, 'Doorbell')).shown, false);
  assert.deepEqual([requests, asked()], [[], []], 'no picture without a tap');

  // 3. the box: a still at once, another after 10 s, none after it closed
  await tap(page, 'Doorbell');
  await page.waitForSelector(IMG);
  await page.waitForFunction((s) => (document.querySelector(s) as HTMLImageElement | null)?.naturalWidth === 64, IMG);
  assert.deepEqual(requests, ['/api/ha/camera?house=cameras&entity=camera.front']);
  assert.deepEqual(fake.camera.asked, [{ path: '/api/camera_proxy/camera.front', authorized: true }]);
  assert(!(await page.isVisible('[data-live=inspect]')), 'one box, not two');
  const wide = (await page.locator(BOX).boundingBox())!, panel = (await page.locator('.render-panel').boundingBox())!;
  assert(wide.x + wide.width <= panel.x, 'the box keeps clear of the panel');
  await shot(page, '1440-4-live-picture');
  const first = (await page.getAttribute(IMG, 'src'))!;
  await page.waitForFunction(([s, f]) => { const i = document.querySelector(s!); return i && i.getAttribute('src') !== f; }, [IMG, first], { timeout: 20_000 });
  assert.equal(asked().length, 2);
  const last = (await page.getAttribute(IMG, 'src'))!;
  const gone = (u: string) => page.evaluate((u) => fetch(u).then(() => false, () => true), u);
  assert(await gone(first), 'the picture before is let go');
  await page.click(`${BOX} .close`);
  await closed(page, 'the button');
  assert(await gone(last), 'and the last one with the box');
  await page.waitForTimeout(11_000);
  assert.equal(asked().length, 2, 'nothing is asked for after the box closed');
  assert.deepEqual(await page.evaluate(async () => {
    const kept: string[] = [];
    for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) if (/camera/.test(r.url)) kept.push(r.url);
    return kept;
  }), [], 'nothing in the page\'s caches');

  // 4. everything else that closes it
  const ways: [string, () => Promise<unknown>][] = [
    ['another floor', () => page.click('.render-floors [data-floor=all]')],
    ['another view', () => page.evaluate(() => { const v = (window as any).studio.render.viewer; v.setCamera({ ...v.getCamera(), yaw: 40 }); })],
    ['a hidden page', () => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete (document as any).visibilityState; })],
    ['Escape', () => page.keyboard.press('Escape')],
    ['another tap on it', () => tap(page, 'Doorbell')],
    ['the simulation', () => page.click('[data-source=simulated]')],
  ];
  for (const [how, act] of ways) {
    await page.click('.render-floors [data-floor=ground]');
    await lookAt(page);
    await tap(page, 'Doorbell');
    await page.waitForSelector(IMG);
    await act();
    await closed(page, how);
  }
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]', { timeout: 15_000 });
  await waitShown(page);

  // 5. no picture: it says so. A guest's view shows none and asks for none
  await lookAt(page);
  fake.camera.answer = 'text';
  await tap(page, 'Living room camera');
  await page.waitForSelector(`${BOX} .none:has-text("no picture right now")`);
  await page.click(`${BOX} .close`);
  fake.camera.answer = 'picture';
  const n = asked().length;
  await L(page, 'void (k._config.guest = true)');
  await tap(page, 'Doorbell');
  await page.waitForSelector(`${BOX}[data-mode=guest]`);
  await page.click(`${BOX} .close`);
  await L(page, 'void (k._config.guest = false)');
  assert.equal(asked().length, n, 'a guest\'s view asks for nothing');

  // 6. a phone
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  watch(small);
  await small.goto(`${url}?example=cameras&view=floor`);
  await small.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await small.evaluate(() => (window as any).studio.render.enter());
  await waitShown(small);
  await small.evaluate(() => (window as any).studio.render.setSource('live'));
  await small.waitForFunction(() => (window as any).studio.render.live?.statusWord === 'live');
  await lookAt(small);
  fake.push(PERSON, 'on');
  await sees(small, 'Doorbell', 'person');
  await tap(small, 'Doorbell', true);
  await small.waitForSelector(IMG);
  const box = (await small.locator(BOX).boundingBox())!;
  assert(box.x >= 0 && box.x + box.width <= 390, 'the box fits the phone');
  await shot(small, '390-1-live-picture');
  await small.tap(`${BOX} .close`);
  await closed(small, 'a finger on the button');

  assert(requests.every((r) => /^\/api\/ha\/camera\?house=cameras&entity=camera\.(front|living)$/.test(r)), requests.join('\n'));
  assert(asked().every((p) => /^\/api\/camera_proxy\/camera\.(front|living)$/.test(p)));
  assert.equal(fake.calls.length, 0, 'no service is called');
  assert.deepEqual(errors, []);
  console.log(`camera pictures browser check passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
