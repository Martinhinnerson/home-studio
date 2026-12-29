// Browser check of the Home Assistant connection: bun test/browser/ha.ts (installed Chrome or CHROME_PATH).
// Uses only a fake Home Assistant (test/ha-fake.ts). Opens the dev picker page (/dev/ha), checks the
// offline free-text check, connects through the settings dialog and picks a light for a lamp with the
// keyboard. Screenshots go to KEEP_PNG (a folder) or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdtempSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from './guard.ts';
import { FAKE_TOKEN, REGISTRY, startFakeHa, STATES } from '../ha-fake.ts';

// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
const config = mkdtempSync(join(tmpdir(), 'ha-browser-config-'));
process.env.HOME_STUDIO_CONFIG = config;
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'ha-browser-'));

const { serveEditor, track } = await import('./guard.ts');
// one of Home Studio's own sensors (#285), made of the house: offered nowhere
REGISTRY.push({ entity_id: 'sensor.kitchen_average_temperature', unique_id: 'home_studio:sensor:average', platform: 'home_studio', device_id: null, area_id: 'kitchen' } as any);
STATES.push({ entity_id: 'sensor.kitchen_average_temperature', state: '20.9', attributes: { friendly_name: 'Kitchen average temperature', device_class: 'temperature', unit_of_measurement: '°C' } });
const fake = track(startFakeHa());
const server = serveEditor(() => new Map([['picker', join(import.meta.dir, '../fixtures/ha')]]), 0, true, undefined, false);
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 900, height: 640 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|503)/.test(m.text())) errors.push(m.text()); });
  const leaks: string[] = [];
  page.on('response', async (r) => {
    if (!r.url().includes('/api/ha/')) return;
    const t = await r.text().catch(() => '');
    if (t.includes(FAKE_TOKEN)) leaks.push(r.url());
  });
  await page.goto(`${server.url}dev/ha?example=picker`);
  await page.waitForFunction(() => (window as any).haHarness?.ready);
  await page.waitForSelector('text=not configured');

  // Offline: a plain text field that checks the id format.
  const lamp = '#f-floors-0-lamps-1-entity';
  assert.equal(await page.inputValue(lamp), 'light.old_lamp');
  await page.fill(lamp, 'Light.Hall');
  assert.equal(await page.getAttribute(lamp, 'data-ha'), 'offline');
  assert.match(await page.getAttribute(lamp, 'class') ?? '', /ha-invalid/);
  assert.equal(await page.isVisible('.ha-pick:not(.hidden)'), false);
  await page.screenshot({ path: join(shots, 'ha-0-offline-invalid.png') });
  await page.fill(lamp, 'light.old_lamp');
  assert.doesNotMatch(await page.getAttribute(lamp, 'class') ?? '', /ha-invalid/);
  await page.screenshot({ path: join(shots, 'ha-1-offline.png') });

  // Settings: a wrong token, then the right one; saved 0600; the token field is write-only.
  await page.click('#ha-open-settings');
  await page.waitForSelector('dialog#ha-settings[open]');
  await page.fill('#ha-url', fake.url);
  await page.fill('#ha-token', 'not-the-token');
  await page.click('#ha-test');
  await page.waitForSelector('.ha-msg.err:has-text("refused the token")');
  await page.fill('#ha-token', FAKE_TOKEN);
  await page.click('#ha-test');
  await page.waitForSelector('.ha-msg.ok:has-text("10 entities in 3 areas")');
  await page.click('#ha-save');
  await page.waitForSelector('.ha-msg.ok:has-text("Saved and connected")');
  assert.equal(await page.inputValue('#ha-token'), '');
  assert.equal(await page.getAttribute('#ha-token', 'placeholder'), 'saved');
  assert.equal(statSync(join(config, 'ha.json')).mode & 0o777, 0o600);
  await page.screenshot({ path: join(shots, 'ha-2-settings.png') });
  await page.click('#ha-close');
  await page.waitForSelector('dialog#ha-settings', { state: 'detached' });

  // Pick a light for the living-room lamp: the dropdown lists lights, the room's area first.
  await page.focus(lamp);
  await page.waitForSelector('.ha-pick:not(.hidden) .ha-row');
  const first = await page.$$eval('.ha-pick:not(.hidden) .ha-row', (rows) => rows.map((r) => (r as HTMLElement).dataset.id));
  assert.equal(first[0], 'light.living_room_ceiling', `same area first: ${first}`);
  assert.equal(first.at(-1), 'switch.kitchen_fan');
  assert(!first.some((id) => id!.startsWith('sensor.') || id!.startsWith('binary_sensor.')), 'only lights and switches');
  await page.screenshot({ path: join(shots, 'ha-3-dropdown.png') });
  await page.keyboard.type('spots');
  await page.waitForFunction(() => (document.querySelector('.ha-pick:not(.hidden) .ha-row') as HTMLElement)?.dataset.id === 'light.kitchen_spots');
  assert.match(await page.textContent('.ha-pick:not(.hidden) .ha-row') ?? '', /used: ground\.lamps\[0\]\.entity/);
  await page.screenshot({ path: join(shots, 'ha-4-search-used.png') });
  assert.doesNotMatch(await page.getAttribute(lamp, 'class') ?? '', /ha-invalid/, 'a search is not marked invalid');
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('.ha-pick:not(.hidden)'), false);
  // a search left behind is not saved: the field goes back to its id
  await page.focus('#f-floors-0-motion-0-entity');
  assert.equal(await page.inputValue(lamp), 'light.old_lamp');
  assert.equal(await page.getAttribute(lamp, 'data-saved'), null);
  await page.keyboard.press('Escape');
  await page.focus(lamp);
  await page.fill(lamp, '');
  await page.keyboard.type('hal');
  await page.waitForFunction(() => (document.querySelector('.ha-pick:not(.hidden) .ha-row.active') as HTMLElement)?.dataset.id === 'light.hall');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  assert.equal(await page.inputValue(lamp), 'light.hall');
  assert.equal(await page.getAttribute(lamp, 'data-saved'), 'light.hall');   // the input's change handler ran
  assert.equal(await page.evaluate(() => (window as any).haHarness.raw.floors[0].lamps[1].entity), 'light.hall');
  await page.screenshot({ path: join(shots, 'ha-5-picked.png') });

  // A room's temperature lists temperature sensors with their state.
  await page.focus('#f-floors-0-rooms-1-temperature');
  await page.waitForSelector('.ha-pick:not(.hidden) .ha-row');
  assert.match(await page.textContent('.ha-pick:not(.hidden) .ha-row') ?? '', /Kitchen temperature.*21\.5 °C/);
  assert.equal(await page.locator('.ha-pick:not(.hidden) .ha-row[data-id="sensor.kitchen_average_temperature"]').count(), 0, "Home Studio's own sensor is not offered");
  await page.screenshot({ path: join(shots, 'ha-6-temperature.png') });
  await page.keyboard.press('Escape');

  assert.deepEqual(leaks, [], 'the token reached the page');
  assert.deepEqual(errors, []);
  assert(fake.received.every((m) => ['auth', 'get_states', 'config/area_registry/list', 'config/device_registry/list', 'config/entity_registry/list', 'subscribe_events'].includes(m.type)), 'read only');
  console.log(`ha browser check passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
