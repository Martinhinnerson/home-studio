// Sending a robot from Live (#958), in Chrome, against the fake Home Assistant only:
//   bun test/browser/robot-ask.ts   (installed Chrome or CHROME_PATH; ROBOT_ASK_SHOTS=<dir> keeps the pictures)
// Simulated: a room is cleaned by the made-up vacuum after a yes. Home Assistant: no button before control and robots are
// both on; every start asks, also the second; Cancel, a changed machine and a dry run send nothing; Pause is one tap;
// what cannot be done says why. A phone, dark, in Swedish.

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
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'robot-ask-config-'));
const shots = process.env.ROBOT_ASK_SHOTS ?? join(import.meta.dir, '../../out/robot-ask-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const VAC = 'vacuum.robot', MOW = 'lawn_mower.mower', CAN = { supported_features: 8192 + 4 + 8 + 16 + 16384, friendly_name: 'Robbie' };
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, services: { vacuum: { start: {}, clean_area: {} }, lawn_mower: { start_mowing: {} } },
  registry: [{ entity_id: VAC, options: { vacuum: { area_mapping: { living_room: ['1'], hall: ['2'] } } } }] }));
fake.push(VAC, 'docked', CAN);
fake.push(MOW, 'docked', { supported_features: 7, friendly_name: 'Meadow' });
const server = serveEditor(() => new Map([['robot-ask', join(import.meta.dir, '../fixtures/robot-ask')]]), 0, true, undefined, false);
const url = server.url.toString();

const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<void> { await frames(page, 6); await Bun.write(join(shots, name + '.png'), await page.screenshot()); }
async function open(page: Page): Promise<void> {
  await page.goto(`${url}?example=robot-ask&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).studio.render.enter());
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 90_000 });
  await page.click('.render-floors [data-floor=ground]');
  await look(page, [7.5, 4, 0], 24);
}
const look = async (page: Page, target: [number, number, number], distance: number) => {
  await page.evaluate((c) => (window as any).studio.render.viewer.core._setCam(c, false), { target, distance, polar: 25, azimuth: 180 });
  await frames(page, 40);
};
/** A click on a place of the floor or the plot, in metres. */
async function at(page: Page, x: number, y: number, z = 0.02, touch = false): Promise<void> {
  const p = await page.evaluate(([x, y, z]) => {
    const k = (window as any).studio.render.viewer.core, v = k._camera.position.clone().set(x, z, -y!).project(k._camera), r = k._renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }, [x, y, z]);
  if (touch) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
}
const LIVING = [4.4, 2.2] as const, HALL = [8, 2.2] as const, BEDROOM = [7.2, 6.6] as const;
const q = (what: string) => `[data-robot=${what}]`, ASK = 'dialog[data-robot=ask][open]';
const calls = () => fake.calls.map((c) => `${c.domain}.${c.service} ${JSON.stringify(c.data)}`);
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
/** A tap that must bring what is waited for; the first one may land while the picture still moves. */
const box = (page: Page) => page.locator('[data-live=inspect]:not([hidden])');
try {
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const asked: string[] = [];
  page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.startsWith('/api/ha/control/robot')) asked.push(p); });
  await open(page);
  const text = await page.evaluate(() => (window as any).studio.ed.doc.toString());

  // 1. simulated: the hall and the living room, after a yes; nothing is sent
  await at(page, ...HALL);
  await page.waitForSelector(`${q('sim')} ${q('clean')}:has-text("Clean this room")`);
  await page.click(`${q('sim')} ${q('clean')}`);
  await page.waitForSelector(ASK);
  assert.match(await page.textContent(ASK) ?? '', /Start Vacuum\?[\s\S]*Hall[\s\S]*Simulated/);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-robot')), 'no', 'Cancel has the keyboard');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(ASK).count(), 0);
  const simmed = () => page.evaluate(() => (window as any).studio.render.robots.rounds.find((r: any) => r.robot.kind === 'vacuum').now.activity);
  assert.equal(await simmed(), 'docked', 'Escape starts nothing');
  await page.click(`${q('sim')} ${q('clean')}`);
  await page.click(`${ASK} ${q('yes')}`);
  await page.waitForSelector(`${q('sim')} ${q('outcome')}:has-text("nothing was sent")`);
  assert.equal(await simmed(), 'working');
  await page.waitForFunction(() => { const [x] = (window as any).studio.render.robots.rounds.find((r: any) => r.robot.kind === 'vacuum').now.at; return x > 6; }, null, { timeout: 60_000 });
  await shot(page, '1440-1-simulated');
  assert.deepEqual([calls(), asked], [[], []]);
  await page.click(`${q('sim')} ${q('close')}`);

  // 2. Home Assistant, control off: no button for a robot, only why and the way on
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]', { timeout: 15_000 });
  assert.equal(await page.locator(q('sim')).isVisible(), false);
  await at(page, ...HALL);
  await box(page).locator('[data-live=inspect-observe]:has-text("no robot is asked")').waitFor();
  assert.equal(await page.locator(`${q('clean')}, ${q('start')}, ${q('allow')}`).count(), 0);
  await shot(page, '1440-2-observing');

  // 3. control on: robots are their own choice, not ticked
  await page.click('[data-live=inspect-enable]');
  await page.waitForSelector('dialog[data-live=dialog][open]');
  assert.equal(await page.isChecked('[data-live=confirm-robots]'), false);
  await page.locator('[data-live=confirm-robots]').scrollIntoViewIfNeeded();
  await shot(page, '1440-3-enable');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await box(page).locator(q('robots-off')).waitFor();
  assert.equal(await page.isChecked('[data-live=robots]'), false);
  assert.equal(await page.locator(q('clean')).count(), 0, 'control alone gives no robot buttons');
  await shot(page, '1440-4-robots-off');
  await page.click(q('allow'));
  await box(page).locator(q('clean')).waitFor();
  assert.equal(await page.isChecked('[data-live=robots]'), true);

  // 4. this room and one more: Cancel sends nothing, yes sends one call
  await box(page).locator('summary').click();
  assert.equal(await box(page).locator('[data-area]').count(), 1, 'the room without an area is not offered');
  await box(page).locator('[data-area=living_room]').check();
  await page.click(`${q('clean')}:has-text("Clean 2 rooms")`);
  await page.waitForSelector(ASK);
  assert.match(await page.textContent(ASK) ?? '', /Start Robbie\?[\s\S]*Living room[\s\S]*Hall[\s\S]*A machine will start moving/);
  await shot(page, '1440-5-ask');
  await page.click(`${ASK} ${q('no')}`);
  await frames(page, 10);
  assert.deepEqual([calls(), asked.filter((p) => p.endsWith('/robot'))], [[], []], 'Cancel asks the server nothing');
  await page.click(q('clean'));
  await page.click(`${ASK} ${q('yes')}`);
  await box(page).locator(`${q('outcome')}[data-outcome=done]`).waitFor();
  const CLEAN = `vacuum.clean_area {"entity_id":"${VAC}","cleaning_area_id":["living_room","hall"]}`;
  assert.deepEqual(calls(), [CLEAN]);
  await box(page).locator(`${q('does')}:has-text("Cleaning")`).waitFor();
  assert.equal(await box(page).locator(`${q('pause')}, ${q('stop')}`).count(), 2, 'it can be stopped where it was started');
  await shot(page, '1440-6-cleaning');

  // 5. the vacuum itself: Pause at once; the next start asks again, and goes away when the machine starts by itself
  const vacuum = () => page.evaluate((id) => (window as any).studio.render.live.inspect(id, null), VAC);
  await vacuum();
  await page.click(q('pause'));
  await box(page).locator(`${q('does')}:has-text("Paused")`).waitFor();
  assert.equal(calls().length, 2);
  await page.click(`${q('start')}:has-text("Continue")`);
  await page.waitForSelector(ASK);
  fake.push(VAC, 'cleaning', CAN);
  await page.waitForFunction((s) => !document.querySelector(s), ASK);
  await box(page).locator(`${q('notice')}:has-text("nothing was sent")`).waitFor();
  assert.equal(calls().length, 2);
  await shot(page, '1440-7-changed');
  await page.click(q('return_to_base'));                    // it moves: Go home needs no question
  await box(page).locator(`${q('does')}:has-text("On its way home")`).waitFor();
  assert.equal(await page.locator(ASK).count(), 0);
  assert.equal(calls().length, 3);
  // standing still it does, and robots switched off, or a lost control, takes the question away
  fake.push(VAC, 'idle', CAN);
  await page.click(q('return_to_base'));
  await page.waitForSelector(ASK);
  await page.evaluate(() => (window as any).studio.render.live.disableControl());
  await page.waitForFunction((s) => !document.querySelector(s), ASK);
  assert.equal(calls().length, 3);
  assert.equal(await page.locator('[data-live=robots]').count(), 0);

  // 6. control on again: robots are off again; ticked in the box this time. A dry run sends nothing
  await page.click('[data-live=enable]');
  await page.fill('[data-live=confirm]', fake.url);
  assert.equal(await page.isChecked('[data-live=confirm-robots]'), false, 'not remembered');
  await page.check('[data-live=confirm-robots]');
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=robots]:checked');
  await page.check('[data-live=dry-run]');
  await page.evaluate((id) => (window as any).studio.render.live.inspect(id, null), MOW);
  assert.equal(await box(page).locator(`${q('stop')}, ${q('clean')}, details`).count(), 0, 'a mower has no areas');
  await page.click(`${q('start_mowing')}`);
  assert.match(await page.textContent(ASK) ?? '', /Start Meadow\?[\s\S]*mow[\s\S]*Outdoors[\s\S]*Dry run/);
  await page.click(`${ASK} ${q('yes')}`);
  await box(page).locator(`${q('outcome')}:has-text("lawn_mower.start_mowing ${MOW}")`).waitFor();
  assert.equal(calls().length, 3, 'a dry run sends nothing');
  await page.uncheck('[data-live=dry-run]');
  fake.controlMode('fail');
  await page.click(q('start_mowing'));
  await page.click(`${ASK} ${q('yes')}`);
  await box(page).locator(`${q('outcome')}:has-text("answered with an error")`).waitFor();
  await shot(page, '1440-8-error');
  fake.controlMode('ok');
  await page.waitForTimeout(600);
  assert.equal(calls().length, 3, 'nothing is sent again by itself');

  // 7. why not: a room with no area, and a vacuum that is out of reach
  await at(page, ...BEDROOM);
  await box(page).locator(`${q('why')}:has-text("Bedroom has no Home Assistant area")`).waitFor();
  await shot(page, '1440-9-no-area');
  await at(page, ...LIVING);
  await box(page).locator(q('clean')).waitFor();
  fake.push(VAC, 'unavailable', CAN);
  await box(page).locator(`${q('why')}:has-text("cannot reach")`).waitFor();
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), text, 'nothing of it is in the house file');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some((k) => /robot/i.test(k + localStorage.getItem(k)) && /confirm|allow/.test(localStorage.getItem(k) ?? ''))), false);
  await page.close();

  // 8. a phone, dark, in Swedish
  fake.push(VAC, 'docked', CAN);
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark', locale: 'sv-SE' })).newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await open(phone);
  await look(phone, [5, 3, 0], 26);
  await phone.evaluate(() => (window as any).studio.render.setSource('live'));
  await phone.waitForFunction(() => (window as any).studio.render.live?.statusWord === 'live');
  await at(phone, HALL[0], HALL[1], 0.02, true);
  await phone.tap('[data-live=inspect-enable]');
  await phone.fill('[data-live=confirm]', fake.url);
  await phone.check('[data-live=confirm-robots]');
  await phone.locator('[data-live=confirm-robots]').scrollIntoViewIfNeeded();
  await shot(phone, '390-1-enable');
  await phone.tap('[data-live=confirm-enable]');
  await box(phone).locator(q('clean')).waitFor();
  await shot(phone, '390-2-room');
  const size = await phone.locator(q('clean')).boundingBox();
  assert(size && size.height >= 40 && size.x >= 0 && size.x + size.width <= 390, `the button is easy to hit: ${JSON.stringify(size)}`);
  await phone.tap(q('clean'));
  assert.match(await phone.textContent(ASK) ?? '', /Starta Robbie\?[\s\S]*Hall[\s\S]*En maskin börjar röra sig/);
  await shot(phone, '390-3-ask');
  await phone.tap(`${ASK} ${q('yes')}`);
  await box(phone).locator(`${q('outcome')}[data-outcome=done]`).waitFor();
  await shot(phone, '390-4-done');
  assert.deepEqual(calls().slice(3), [`vacuum.clean_area {"entity_id":"${VAC}","cleaning_area_id":["hall"]}`]);
  await phone.evaluate((id) => (window as any).studio.render.live.inspect(id, null), VAC);
  await phone.locator(q('pause')).waitFor();
  await shot(phone, '390-5-vacuum');

  assert.deepEqual(errors, []);
  console.log(`robot ask browser check passed; pictures in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
