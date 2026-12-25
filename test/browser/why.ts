// "Why did this change?" (#284) in Chrome, against the fake Home Assistant with a made-up evening (test/ha-recorder.ts):
//   bun test/browser/why.ts   (installed Chrome or CHROME_PATH; WHY_SHOTS=<dir> keeps the screenshots)
// In playback a chosen lamp lists its last changes: a kept trace, a person, a guess, a wall switch; earlier an expired
// trace and the time Home Assistant was off. A related thing is chosen and a time shown by keyboard; from Live a time
// opens playback; Swedish and dark at 390 px. No service call is sent and no id or token reaches the page.

import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { ANNA, AUTOMATION, AUTOMATION_ID, OTHER_USER, evening, fakeRecorder } from '../ha-recorder.ts';
import { saveConfig } from '../../src/ha/config.ts';
import { READ_ONLY } from '../../src/ha/client.ts';

// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'why-config-'));
const shots = process.env.WHY_SHOTS ?? join(import.meta.dir, '../../out/why-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const e = evening(Date.now());
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, full: true, recorder: fakeRecorder(e) }));
fake.push('person.anna', 'home', { friendly_name: 'Anna', user_id: ANNA });
fake.push(AUTOMATION, 'on', { friendly_name: 'Evening light', id: AUTOMATION_ID });
saveConfig({ url: fake.url, token: FAKE_TOKEN });
const server = serveEditor(() => new Map([['live', join(import.meta.dir, '../fixtures/live')]]), 0, true, undefined, false);
const LAMP = 'light.living_room_ceiling', MOTION = 'binary_sensor.hall_motion';

async function shot(page: Page, name: string): Promise<void> { await Bun.write(join(shots, name + '.png'), await page.screenshot()); }
async function openLive(page: Page): Promise<void> {
  await page.goto(`${server.url}?example=live&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.evaluate(() => (document.querySelector('#render-button') as HTMLElement).click());
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 60_000 });
  await page.waitForSelector('[data-source=live]:not([disabled])');
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]', { timeout: 30_000 });
}
/** What a tap on the thing gives the inspector (the tap itself is live.ts's). */
const choose = (page: Page, id: string) => page.evaluate((id) => (window as any).studio.render.live.inspect(id, null), id);
const entity = (page: Page) => page.textContent('[data-live=inspect-entity]');
const position = (page: Page) => page.evaluate(() => (window as any).studio.render.live.history?.position ?? null) as Promise<number | null>;
const items = (page: Page) => page.locator('[data-why=list] > li').evaluateAll((ls) => ls.map((l) => [(l as HTMLElement).dataset.why, l.textContent])) as Promise<[string, string][]>;

const errors: string[] = [], leaks: string[] = [], posts: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
const watch = (page: Page) => {
  page.on('pageerror', (x) => errors.push(x.message));
  page.on('console', (m) => { if (m.type() === 'error' || /Anna/.test(m.text())) errors.push(m.text()); });
  page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.startsWith('/api/ha/') && r.method() !== 'GET') posts.push(p); });
  page.on('response', async (r) => {
    if (!new URL(r.url()).pathname.startsWith('/api/ha/') || r.headers()['content-type']?.includes('event-stream')) return;
    const text = await r.text().catch(() => '');
    if ([FAKE_TOKEN, ...(r.url().includes('/why') ? [ANNA, OTHER_USER] : [])].some((x) => text.includes(x))) leaks.push(r.url());
  });
};
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  watch(page);
  await openLive(page);

  // 1. playback: the lamp's last changes, each with its kind
  await page.click('[data-live=history]');
  await page.waitForSelector('.render-state[data-mode=historical]');
  await choose(page, LAMP);
  await page.focus('[data-why=ask]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-why=list]');
  let list = await items(page);
  assert.deepEqual(list.map((x) => x[0]), ['recorded', 'recorded', 'probable', 'unknown', 'recorded']);
  assert.match(list[0]![1], /Recorded.*“Evening light” did it.*started because Hall motion changed to on/);
  assert.match(list[1]![1], /not linked to a person/);
  assert.match(list[2]![1], /Only probable.*Hall motion changed to on 0\.7 s before, in the same room.*This is a guess/);
  assert.match(list[3]![1], /Not known.*no person and no automation/);
  assert.match(list[4]![1], /account of Anna/);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-why')), 'ask', 'the focus stays on the button');
  await shot(page, '1-playback');

  // 2. a time by keyboard: playback goes there, the list and the focus stay
  const guess = Date.parse(e.at.guess), time = page.locator(`[data-why-time="${guess}"]`).first();
  await time.focus();
  await page.keyboard.press('Enter');
  assert.equal(await position(page), guess);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-why-time')), String(guess));
  assert.equal(await page.locator('[data-why=list] > li').count(), 5);

  // 3. the thing named in a guess is chosen; its own answer is a sensor's
  await page.locator(`[data-why=probable] [data-why-entity="${MOTION}"]`).click();
  assert.equal(await entity(page), MOTION);
  assert.equal(await page.locator('[data-why=list]').count(), 0, 'another thing starts empty');
  await page.keyboard.press('Enter');                       // the focus is on its own button
  await page.waitForSelector('[data-why=list]');
  assert.match((await items(page))[0]![1], /The sensor reported it/);
  await shot(page, '2-related');

  // 4. further back: Home Assistant was off, and an expired trace before that
  await page.evaluate((ms) => (window as any).studio.render.live.history.seek(ms), Date.parse(e.at.afterGap) + 60_000);
  await choose(page, LAMP);
  await page.click('[data-why=ask]');
  await page.waitForSelector('[data-why=list]');
  list = await items(page);
  assert.deepEqual(list.map((x) => x[0]), ['unknown', 'recorded']);
  assert.match(list[0]![1], /Home Assistant was not running from .* to .*it may have happened then/);
  assert.match(list[1]![1], /“Evening light” did it.*started by Hall motion.*no longer kept, so its steps are not known/);
  await shot(page, '3-gap-and-expired');

  // 5. from Live: a time opens playback at that moment
  await page.click('[data-history=back]');
  await page.waitForSelector('.render-state[data-mode=observing]');
  await choose(page, LAMP);
  await page.click('[data-why=ask]');
  await page.click(`[data-why-time="${Date.parse(e.at.wall)}"]`);
  await page.waitForSelector('.render-state[data-mode=historical]');
  await page.waitForFunction((ms) => (window as any).studio.render.live.history?.position === ms, Date.parse(e.at.wall));
  assert.equal(await page.evaluate((id) => (window as any).studio.render.viewer.core._hass.states[id].state, LAMP), 'off');

  // 6. a refusal is said in words
  fake.deny(['history/history_during_period']);
  await page.click('[data-why=ask]');
  await page.waitForSelector('[data-why=note]:has-text("may not read the history")');
  fake.deny([]);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href);
  assert(!/Anna|Evening light/.test(stored), 'no name is stored');
  await page.close();

  // 7. a phone, Swedish and dark
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  const phone = await ctx.newPage();
  watch(phone);
  await phone.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await openLive(phone);
  await choose(phone, LAMP);
  await phone.tap('[data-why=ask]');
  await phone.waitForSelector('[data-why=list]');
  const text = (await items(phone)).map((x) => x[1]).join(' ');
  await shot(phone, '4-phone');
  const fit = await phone.evaluate(() => { const p = document.querySelector('.render-inspect')!, r = p.getBoundingClientRect(), b = document.querySelector('[data-why=ask]')!.getBoundingClientRect(); return { left: r.left, right: r.right, over: p.scrollWidth - p.clientWidth, seen: document.elementFromPoint(b.left + 8, b.top + 8)?.getAttribute('data-why') }; });
  assert(fit.left >= 0 && fit.right <= 390 && fit.over <= 0, JSON.stringify(fit));
  assert.equal(fit.seen, 'ask');
  assert.match(text, /Automationen ”Evening light” gjorde det/);
  assert.match(text, /0,7 s innan, i samma rum/);
  assert.match(text, /Det här är en gissning/);

  // nothing but reads
  assert.deepEqual(posts.filter((p) => !p.endsWith('/control/disable')), []);
  assert.deepEqual([...new Set(fake.received.map((m) => m.type))].filter((t) => !READ_ONLY.has(t)), []);
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(leaks, []);
  assert.deepEqual(errors, []);
  console.log(`why browser check passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
