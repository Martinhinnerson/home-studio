// "Links to Home Assistant" on the House tab (#289): bun test/browser/links.ts (installed Chrome or CHROME_PATH). A fake
// Home Assistant and a made-up house: a renamed, a removed and a long unavailable entity, an ordinary change of state,
// the repairs with undo, an outage, Swedish and dark on a phone, no Home Assistant. Screenshots go to KEEP_PNG.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, serveEditor, track, type Page } from './guard.ts';
import { FAKE_TOKEN, FULL_REGISTRY, FULL_STATES, startFakeHa } from '../ha-fake.ts';

// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'links-config-'));
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'links-shots-'));
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'links-house-')), file = join(dir, 'house.yaml');
copyFileSync(join(import.meta.dir, '../fixtures/links/house.yaml'), file);
const saved = readFileSync(file, 'utf8');

// one of Home Studio's own sensors (#285), made of the house: offered nowhere
FULL_REGISTRY.push({ id: 'r-own', entity_id: 'sensor.kitchen_average_temperature', unique_id: 'home_studio:sensor:average', platform: 'home_studio', device_id: null, area_id: 'kitchen', labels: [] } as any);
FULL_STATES.push({ entity_id: 'sensor.kitchen_average_temperature', state: '20.9', attributes: { friendly_name: 'Kitchen average temperature', device_class: 'temperature', unit_of_measurement: '°C' } });
const fake = track(startFakeHa(FAKE_TOKEN, { full: true }));
const server = serveEditor(() => new Map([['home', dir]]), 0, true);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
const errors: string[] = [], leaks: string[] = [];
const open = async (o: { width: number; height: number; dark?: boolean; sv?: boolean }): Promise<Page> => {
  const page = await (await browser.newContext({ viewport: { width: o.width, height: o.height }, colorScheme: o.dark ? 'dark' : 'light' })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (404|502)/.test(m.text())) errors.push(m.text()); });
  page.on('response', async (r) => { if (r.url().includes('/api/') && (await r.text().catch(() => '')).includes(FAKE_TOKEN)) leaks.push(r.url()); });
  if (o.sv) await page.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  await page.goto(`${server.url}?example=home&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.click('#panel-tabs [data-tab=house]');
  await page.evaluate(() => (window as any).studio.section('ha-links'));     // it comes there when Home Assistant has been read
  return page;
};
const section = (page: Page) => page.locator('.house-links');
const rows = (page: Page) => page.locator('.link-row').evaluateAll((l) => l.map((e) => `${(e as HTMLElement).dataset.problem}:${(e as HTMLElement).dataset.link}`));
const text = (page: Page) => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const lamps = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].lamps.map((l: any) => l.entity ?? null) as (string | null)[]);

try {
  // nothing set up: no section
  let page = await open({ width: 1280, height: 860 });
  await page.waitForLoadState('networkidle');
  assert.equal(await section(page).isVisible(), false, 'no Home Assistant, no section');

  // all well: only the folded line about devices that are not on the plan
  process.env.HA_URL = fake.url;
  process.env.HA_TOKEN = FAKE_TOKEN;
  await page.close();
  page = await open({ width: 1280, height: 860 });
  await page.locator('.link-new').waitFor();
  assert.deepEqual(await rows(page), []);
  assert.equal(await page.locator('.link-new').getAttribute('open'), null);
  assert.match(await page.locator('.link-new summary').innerText(), /^\d+ devices in Home Assistant are not on the plan$/);
  await page.close();

  // one of each, and a light that is simply switched off
  fake.reId('light.living_room_ceiling', 'light.lounge');
  fake.unregister('light.kitchen_spots');
  fake.since('binary_sensor.front_door', 'unavailable', new Date(Date.now() - 60 * 3600e3).toISOString());
  fake.push('sensor.kitchen_temperature', '19.0');
  page = await open({ width: 1280, height: 860 });
  await page.locator('.link-row').first().waitFor();
  assert.deepEqual(await rows(page), ['renamed:light.living_room_ceiling', 'gone:light.kitchen_spots', 'unavailable:binary_sensor.front_door']);
  assert.match(await section(page).locator('h4').innerText(), /Links to Home Assistant · 3/);
  assert.match(await page.locator('.link-row').first().innerText(), /Ceiling lamp[\s\S]*Living room · Ground floor[\s\S]*light\.living_room_ceiling is now called light\.lounge[\s\S]*lasting id/);
  await section(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'links-desktop.png') });

  // a row goes to its thing
  await page.locator('.link-row button').first().click();
  await page.waitForFunction(() => (window as any).studio.ed.selection?.uid === 'ceiling');
  assert.equal(await page.locator('#house-settings').count(), 0);
  // the House tab has one line about them, which leads there
  await page.click('#panel-tabs [data-tab=house]');
  assert.equal(await page.locator('.house-links-line button').innerText(), '3 links to Home Assistant need a look ›');
  await page.click('.house-links-line button');
  await section(page).waitFor();

  // the repair by keyboard: one step, only that word changes, the row is gone; undo brings both back
  await page.locator('[data-k^="rename:"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.link-row').length === 2);
  assert.equal(await text(page), saved.replace('light.living_room_ceiling', 'light.lounge'));
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.house-links')), true, 'the keyboard stays in the list');
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelectorAll('.link-row').length === 3);
  assert.equal(await text(page), saved);
  await page.locator('[data-k^="rename:"]').click();

  // another entity, chosen from the list; Escape leaves it
  const gone = page.locator('[data-link="light.kitchen_spots"]');
  await gone.locator('[data-k^="choose:"]').click();
  await page.locator('.ha-pick:not(.hidden) .ha-row').first().waitFor();
  await page.screenshot({ path: join(shots, 'links-choose.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#link-choose').count(), 0);
  await gone.locator('[data-k^="choose:"]').click();
  await page.locator('.ha-pick:not(.hidden) .ha-row').first().waitFor();
  await page.keyboard.type('hall light');
  await page.waitForFunction(() => (document.querySelector('.ha-pick:not(.hidden) .ha-row.active') as HTMLElement)?.dataset.id === 'light.hall');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.link-row').length === 1);
  assert.deepEqual(await lamps(page), ['light.lounge', 'light.hall']);

  // unlink: the door stays
  await page.locator('[data-k^="unlink:"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.link-row').length === 0);
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[2].openings[0].door), { name: 'Front door' });
  assert.equal(readFileSync(file, 'utf8'), saved, 'nothing is saved by itself');

  // the devices line opens the place where they are placed
  await page.locator('.link-new summary').click();
  await page.screenshot({ path: join(shots, 'links-devices.png') });
  await page.locator('[data-k=place]').click();
  await page.locator('#place-guide').waitFor();
  await page.close();

  // a phone, dark, in Swedish
  page = await open({ width: 390, height: 844, dark: true, sv: true });
  await page.locator('.link-row').first().waitFor({ state: 'attached' });
  await section(page).evaluate((e) => e.scrollIntoView());      // at once: the section is drawn again when Home Assistant has been read
  assert.match(await section(page).innerText(), /Kopplingar till Home Assistant · 3[\s\S]*heter nu light\.lounge[\s\S]*Koppla till det nya namnet/);
  await page.screenshot({ path: join(shots, 'links-phone-dark-sv.png') });
  assert.equal(await section(page).evaluate((e) => e.scrollWidth <= e.clientWidth), true, 'nothing is wider than the panel');
  await page.close();

  // a house already linked to one of Home Studio's own sensors (#285): kept, said, and not offered back
  writeFileSync(file, saved.replace('temperature: sensor.kitchen_temperature', 'temperature: sensor.kitchen_average_temperature'));
  page = await open({ width: 1280, height: 860 });
  const own = page.locator('[data-problem=own]');
  await own.waitFor();
  assert.match(await own.innerText(), /is a sensor Home Studio makes itself[\s\S]*The link is kept/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms[1].temperature), 'sensor.kitchen_average_temperature');
  await own.locator('[data-k^="choose:"]').click();
  await page.locator('.ha-pick:not(.hidden) .ha-row').first().waitFor();
  assert.equal(await page.locator('.ha-pick:not(.hidden) .ha-row[data-id="sensor.kitchen_average_temperature"]').count(), 0);
  await section(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'links-own.png') });
  await page.close();
  writeFileSync(file, saved);

  // Home Assistant goes away: calm words, no row, no repair
  fake.stop();
  page = await open({ width: 1280, height: 860 });
  await page.locator('.house-links[data-state=offline]').waitFor();
  assert.match(await section(page).innerText(), /No contact with Home Assistant right now\. The links are left as they are/);
  assert.equal(await section(page).locator('button').count(), 0);
  await section(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shots, 'links-offline.png') });

  assert.deepEqual(fake.calls, []);
  assert.equal(fake.received.some((m) => m.type === 'call_service'), false, 'reads only');
  assert.deepEqual(leaks, [], 'the token reached the page');
  assert.deepEqual(errors, []);
  console.log(`links: ok; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
