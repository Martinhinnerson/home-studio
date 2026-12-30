// Where people are, in Studio's Live (#967), in Chrome, against the fake Home Assistant and a made-up house only:
//   bun test/browser/people.ts   (installed Chrome or CHROME_PATH; PEOPLE_SHOTS=<dir> keeps the screenshots)
// The editor's fields; simulated, somebody walks inside the living room; live, dots, zones and badges follow the states and
// go away with them, also in a building at an angle; the layer's switch; a house without radars; a phone.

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
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'people-config-'));
const shots = process.env.PEOPLE_SHOTS ?? join(import.meta.dir, '../../out/people-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, full: true }));
const MM = { unit_of_measurement: 'mm', device_class: 'distance' };
const target = (name: string, x: number, y: number) => { fake.push(`sensor.${name}_x`, String(x), MM); fake.push(`sensor.${name}_y`, String(y), MM); };
target('living_target_1', 0, 0); target('living_target_2', 0, 0); target('work', 0, 0);
fake.push('binary_sensor.sofa_zone', 'off'); fake.push('sensor.desk_count', '0');
fake.push('sensor.anna_phone_area', 'unknown'); fake.push('sensor.keys_area', 'unknown', { friendly_name: 'Keys' });
fake.push('person.anna', 'home', { friendly_name: 'Anna' });
const fixture = (name: string): [string, string] => [name, join(import.meta.dir, '../fixtures', name)];
const server = serveEditor(() => new Map([fixture('people'), fixture('live-tap')]), 0, true, undefined, false);
const url = server.url.toString();

const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<void> { await frames(page, 8); await Bun.write(join(shots, name + '.png'), await page.screenshot()); }
async function waitShown(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 90_000 });
}
async function open(page: Page, example: string): Promise<void> {
  await page.goto(`${url}?example=${example}&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).studio.render.enter());
  await waitShown(page);
}
type Seen = { dots: number; zones: number; lit: number; badges: number; waiting: boolean };
const seen = (page: Page) => page.evaluate(() => (window as any).studio.render.viewer.core._peopleLayer.state) as Promise<Seen>;
const until = (page: Page, want: Partial<Seen>) => page.waitForFunction((want) => { const s = (window as any).studio.render.viewer?.core._peopleLayer?.state; return s && Object.entries(want).every(([k, v]) => s[k] === v); }, want, { timeout: 20_000 });
/** The dots in metres east and north of the house's corner. */
const spots = (page: Page) => page.evaluate(() => (window as any).studio.render.viewer.core._scene.children.filter((o: any) => o.name === 'person').map((o: any) => [o.position.x, -o.position.z])) as Promise<[number, number][]>;
const look = (page: Page, at: [number, number, number], distance: number, polar: number) =>
  page.evaluate((c) => (window as any).studio.render.viewer.core._setCam(c, false), { target: at, distance, polar, azimuth: 180 });
const floor = async (page: Page, id: string) => { await page.click(`.render-floors [data-floor=${id}]`); await frames(page, 30); };
const NONE = { dots: 0, zones: 0, lit: 0, badges: 0, waiting: false };

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
try {
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?example=people&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });

  // 1. the fields: a person is two sensors, the second by the first one's name; a zone is four numbers and an entity
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString()) as Promise<string>;
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'ground.motion[0]' })); });
  await page.locator('#radar-0-x').waitFor();
  assert.equal(await page.inputValue('#radar-1-y'), 'sensor.living_target_2_y');
  await page.fill('#radar-2-x', 'sensor.living_target_3_x');
  await page.locator('#radar-2-x').press('Enter');
  await page.waitForFunction(() => /x: sensor\.living_target_3_x, y: sensor\.living_target_3_y/.test((window as any).studio.ed.doc.toString()));
  await page.locator('#zone-1-2').scrollIntoViewIfNeeded();
  await shot(page, '1440-0-fields');
  await page.fill('#zone-1-2', '2.4');
  await page.locator('#zone-1-2').press('Tab');
  await page.waitForFunction(() => (window as any).studio.ed.doc.toString().includes('[1, 0.6, 2.4, 2]'));
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.undo(); ed.undo(); });
  assert(!(await text()).includes('target_3'), 'each is one step to undo');
  await page.waitForFunction(() => (window as any).studio.ed.ready);      // the page is drawn again when the house is built
  await frames(page, 4);
  await page.evaluate(() => (window as any).studio.section('people'));
  await page.locator('#people-0-where').waitFor();
  assert.equal(await page.inputValue('#people-0-where'), 'sensor.anna_phone_area');
  await page.locator('#people-0-where').scrollIntoViewIfNeeded();
  await shot(page, '1440-1-who');
  await page.keyboard.press('Escape');

  // 2. simulated: somebody walks slowly inside the living room
  await open(page, 'people');
  await floor(page, 'ground');
  await until(page, { dots: 2, zones: 2 });          // the second walks in the other building
  await look(page, [4, 2.5, 0], 13, 30);
  const before = (await spots(page))[0]!;
  await page.waitForFunction((b) => { const o = (window as any).studio.render.viewer.core._scene.children.find((o: any) => o.name === 'person'); return o && Math.hypot(o.position.x - b[0]!, -o.position.z - b[1]!) > 0.4; }, before, { timeout: 20_000 });
  const walked = (await spots(page))[0]!;
  assert(walked[0] > 0 && walked[0] < 5 && walked[1] > 0 && walked[1] < 5, `inside the room: ${walked}`);
  await shot(page, '1440-2-simulated');
  await page.click('.render-layers [data-layer=people]');
  assert.deepEqual(await seen(page), NONE, 'off: nothing');
  assert.equal(await page.evaluate(() => (window as any).studio.render.people.ticking), false, 'and nobody walks');
  await page.click('.render-layers [data-layer=people]');
  await until(page, { dots: 2 });

  // 3. live: only what the sensors say now
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]', { timeout: 15_000 });
  await until(page, { dots: 0, lit: 0, badges: 0, zones: 2 });
  target('living_target_1', -500, 3300); target('living_target_2', 1500, 1200);
  fake.push('binary_sensor.sofa_zone', 'on');
  fake.push('sensor.anna_phone_area', 'Kitchen'); fake.push('sensor.keys_area', 'Kitchen', { friendly_name: 'Keys' });
  await until(page, { dots: 2, lit: 1, badges: 1 });
  await page.waitForFunction(() => { const o = (window as any).studio.render.viewer.core._scene.children.filter((o: any) => o.name === 'person'); return o.length === 2 && Math.hypot(o[0].position.x - 1.5, -o[0].position.z - 3.4) < 0.02 && Math.hypot(o[1].position.x - 3.5, -o[1].position.z - 1.3) < 0.02; }, null, { timeout: 15_000 });
  await look(page, [5, 2.5, 0], 16, 30);
  assert.match(await page.locator('.hv-who:visible').first().textContent() ?? '', /Anna.*Keys/);
  await shot(page, '1440-3-live');
  target('living_target_1', 300, 2600);
  await page.waitForTimeout(400);
  await shot(page, '1440-4-live-walking');
  target('living_target_1', 0, 0); fake.push('sensor.living_target_2_x', 'unavailable'); fake.push('binary_sensor.sofa_zone', 'off'); fake.push('sensor.anna_phone_area', 'unknown'); fake.push('sensor.keys_area', 'unknown', { friendly_name: 'Keys' });
  await until(page, { dots: 0, lit: 0, badges: 0 });

  // a building at an angle: 0.5 m to the right and 2 m out from its radar
  target('work', 500, 2000);
  await floor(page, 'studio');
  await until(page, { dots: 1 });
  await page.waitForFunction(() => { const r = Math.PI / 6, x = 2.1, y = 1.5, o = (window as any).studio.render.viewer.core._scene.children.find((o: any) => o.name === 'person');
    return o && Math.hypot(o.position.x - (12 + x * Math.cos(r) - y * Math.sin(r)), -o.position.z - (1 + x * Math.sin(r) + y * Math.cos(r))) < 0.02; }, null, { timeout: 15_000 });
  await look(page, [12.7, 3.7, 0], 12, 30);
  await shot(page, '1440-5-turned');
  assert(!/person\.anna|living_target|phone_area/.test(await page.evaluate(() => JSON.stringify((window as any).studio.render.viewer.getView?.() ?? {}))), 'a view has nobody in it');
  assert(!(await page.evaluate(() => JSON.stringify((window as any).studio.render.viewer.getView?.()?.layers ?? []))).includes('people'));
  await context.close();

  // 4. a phone
  target('living_target_1', -500, 3300); fake.push('binary_sensor.sofa_zone', 'on'); fake.push('sensor.anna_phone_area', 'Kitchen');
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await open(small, 'people');
  await small.evaluate(() => (window as any).studio.render.setSource('live'));
  await small.waitForFunction(() => (window as any).studio.render.live?.statusWord === 'live', null, { timeout: 30_000 });
  await small.evaluate(() => (window as any).studio.render.setFloor?.('ground'));
  await until(small, { dots: 2, lit: 1, badges: 1 });
  await look(small, [2.6, -0.5, 0], 26, 25);
  await frames(small, 20);
  assert.equal(await small.evaluate(() => { const e = [...document.querySelectorAll('.hv-who')].find((e) => (e as HTMLElement).offsetParent); const b = e?.getBoundingClientRect(); return !!b && b.left >= 0 && b.right <= innerWidth; }), true, 'the badge fits');
  await shot(small, '390-live');
  assert.equal(await small.evaluate(() => (window as any).studio.render.viewer.core._peopleLayer.frame()), false, 'less motion: no frames of its own');

  // 5. a house without a radar: nothing in Live, no button; the simulation has somebody to try with, when asked for
  await open(small, 'live-tap');
  assert.equal((await seen(small)).dots, 0);
  assert.equal(await small.evaluate(() => (window as any).studio.render.people.ticking), false);
  await small.evaluate(() => (document.querySelector('[data-sim^="walks:"]') as HTMLInputElement).click());
  await until(small, { dots: 1 });
  await small.evaluate(() => (window as any).studio.render.setSource('live'));
  await small.waitForFunction(() => (window as any).studio.render.live?.statusWord === 'live', null, { timeout: 30_000 });
  assert.equal((await seen(small)).dots, 0, 'nobody made up in Live');
  assert(await small.evaluate(() => (document.querySelector('.render-layers [data-layer=people]') as HTMLElement | null)?.hidden !== false), 'no button for it');
  await phone.close();

  assert.deepEqual(errors, []);
  console.log(`people browser check passed; pictures in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
