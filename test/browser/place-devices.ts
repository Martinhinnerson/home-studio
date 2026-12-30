// "Place devices" (#420): bun test/browser/place-devices.ts (installed Chrome or CHROME_PATH). A fake Home Assistant
// and a made-up house: the list, placing by click and by room, undo, a refusal, skip and bring back, reload, no
// Home Assistant, a server without it. Screenshots go to KEEP_PNG (a folder) or a temporary folder.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, serveEditor, track, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { planHouse } from '../fixtures/energy/house.ts';
import { FULL } from '../fixtures/energy/prefs.ts';

// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'place-config-'));
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'place-shots-'));
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'place-house-'));
copyFileSync(join(import.meta.dir, '../fixtures/place-guide/house.yaml'), join(dir, 'house.yaml'));

const fake = track(startFakeHa(FAKE_TOKEN, { full: true }));
// a home whose Energy settings name panels and a battery (#959)
const cabin = mkdtempSync(join(tmpdir(), 'place-energy-'));
writeFileSync(join(cabin, 'house.yaml'), planHouse);
const sunny = track(startFakeHa(FAKE_TOKEN, { full: true, energy: FULL, states: [
  { entity_id: 'sensor.south_power', state: '3000', attributes: { friendly_name: 'Sunbox power', device_class: 'power', unit_of_measurement: 'W' } },
  { entity_id: 'sensor.battery_level', state: '64', attributes: { friendly_name: 'Cell one', device_class: 'battery', unit_of_measurement: '%' } }] }));
const server = serveEditor(() => new Map([['place', dir], ['cabin', cabin]]), 0, true);
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
const errors: string[] = [], leaks: string[] = [];

const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  page.on('response', async (r) => { if (r.url().includes('/api/') && (await r.text().catch(() => '')).includes(FAKE_TOKEN)) leaks.push(r.url()); });
};
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const floor = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0]);
const clickPlan = async (page: Page, x: number, y: number) => {
  const p = await page.evaluate(([x, y]) => {
    const { vp } = (window as any).studio;
    const r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x!, y!, vp.floorZ()]);
    return { x: u + r.left, y: v + r.top };
  }, [x, y]);
  await page.mouse.click(p.x, p.y);
  await ready(page);
};
const openGuide = async (page: Page) => {
  await ready(page);
  await page.locator('#tools [data-tool=devices]').click();
  await page.locator('.place-guide-open').click();
};
const progress = (page: Page) => page.locator('.guide-progress').innerText();
const status = (page: Page) => page.locator('.guide-status').innerText();
const row = (page: Page, name: string) => page.locator('#place-guide .guide-list button[data-entry]', { hasText: name });

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  watch(page);
  await page.goto(`${server.url}?example=place&view=plan`);

  // no Home Assistant configured: the panel says what is needed
  await openGuide(page);
  await page.getByRole('button', { name: 'Home Assistant settings…' }).waitFor();
  await page.screenshot({ path: join(shots, 'desktop-not-configured.png') });
  await page.locator('.guide-close').click();
  assert.equal(await page.locator('#place-guide').count(), 0);
  process.env.HA_URL = fake.url;
  process.env.HA_TOKEN = FAKE_TOKEN;
  await page.locator('.place-guide-open').click();
  await page.locator('.guide-progress').waitFor();

  // the list, grouped by room
  const total = Number((await progress(page)).match(/of (\d+)/)![1]);
  const before = Number((await progress(page)).match(/^\d+/)![0]);
  assert(total >= 5, `devices: ${total}`);
  assert((await page.locator('#place-guide h4').allInnerTexts()).includes('Living room'));
  await page.screenshot({ path: join(shots, 'desktop-list.png') });

  // click one, click the plan: placed with its binding, one undo step, and the next one follows
  await row(page, 'Ceiling hub').click();
  assert.match(await status(page), /Click where Ceiling hub goes/);
  await page.screenshot({ path: join(shots, 'desktop-armed.png') });
  await clickPlan(page, 2, 2);
  assert.deepEqual((await floor(page)).lamps.map((l: any) => [l.entity, l.at]), [['light.living_room_ceiling', [2, 2]]]);
  assert.match(await progress(page), new RegExp(`^${before + 1} of ${total}`));
  assert.match(await status(page), /Placed Ceiling hub in Living room\. Click /);
  assert.equal(await row(page, 'Ceiling hub').count(), 0);
  assert.equal(await page.locator('#place-guide button[aria-pressed=true]').count(), 1);
  await page.keyboard.press('Control+z');
  await ready(page);
  assert.equal((await floor(page)).lamps?.length ?? 0, 0);
  assert.match(await progress(page), new RegExp(`^${before} of ${total}`));
  assert.equal(await row(page, 'Ceiling hub').count(), 1);

  // a refusal in plain words changes nothing; then the door
  await row(page, 'Front door contact').click();
  const text = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  await clickPlan(page, 2, 2);
  assert.match(await status(page), /There is no door there/);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), text);
  await page.screenshot({ path: join(shots, 'desktop-refused.png') });
  await clickPlan(page, 6.05, 5);
  assert.equal((await floor(page)).walls[2].openings[0].door.entity, 'binary_sensor.front_door');

  // by keyboard: choose a device, then its room, no pointing
  await row(page, 'Ceiling hub').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Place there');
  await page.keyboard.press('Enter');
  await ready(page);
  assert.equal((await floor(page)).lamps[0].entity, 'light.living_room_ceiling');
  // Escape stops placing
  await page.locator('#place-guide button[data-entry]').first().click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#place-guide .guide-card').count(), 0);

  // skip and bring back; the skip list survives a reload
  const name = await page.locator('#place-guide button[data-entry] .guide-name').first().innerText();
  await page.locator('#place-guide button[data-entry]').first().click();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByText('Skipped (1)').waitFor();
  assert.equal(await row(page, name).count(), 0);
  await page.reload();
  await openGuide(page);
  await page.getByText('Skipped (1)').click();
  await page.screenshot({ path: join(shots, 'desktop-skipped.png') });
  await page.getByRole('button', { name: `Bring back ${name}` }).click();
  await row(page, name).waitFor();
  assert.equal(await page.getByText('Skipped (1)').count(), 0);

  // 3D, and switching views keeps the chosen device
  await row(page, name).click();
  await page.locator('#views [data-view=floor]').click();
  await ready(page);
  assert.equal(await page.locator('#place-guide .guide-card').count(), 1);
  await page.screenshot({ path: join(shots, 'desktop-3d.png') });
  const count = async () => Number((await page.locator('.guide-progress').first().textContent())!.match(/^\d+/)![0]);   // waits while the list is drawn again
  const placed = await count();
  await clickPlan(page, 3, 3);                       // a click in 3D places too
  assert.equal(await count(), placed + 1);
  // another tool puts the panel back; Devices brings the list again; a tab closes it
  await page.locator('#tools [data-tool=select]').click();
  assert.equal(await page.locator('#place-guide').count(), 0);
  await page.locator('#tools [data-tool=devices]').click();
  assert.equal(await page.locator('#place-guide').count(), 1);
  await page.locator('#panel-tabs [data-tab=house]').click();
  assert.equal(await page.locator('#place-guide').count(), 0);
  await page.close();

  // a phone, in Swedish too
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true })).newPage();
  watch(phone);
  await phone.goto(`${server.url}?example=place&view=plan`);
  await openGuide(phone);
  await phone.locator('.guide-progress').waitFor();
  await phone.screenshot({ path: join(shots, 'phone-list.png') });
  await phone.locator('#place-guide button[data-entry]').first().click();
  await phone.screenshot({ path: join(shots, 'phone-armed.png') });
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await phone.evaluate(() => localStorage.setItem('home-studio:language', 'sv'));
  await phone.reload();
  await openGuide(phone);
  await phone.locator('.guide-progress').waitFor();
  assert.match(await progress(phone), /utplacerade/);
  await phone.screenshot({ path: join(shots, 'phone-sv.png') });
  await phone.close();

  // the battery and the inverter are named, and the panels go on the roof, onto the group drawn there (#959)
  process.env.HA_URL = sunny.url;
  const energy = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  watch(energy);
  await energy.goto(`${server.url}?example=cabin&view=plan`);
  await openGuide(energy);
  await energy.locator('.guide-progress').waitFor();
  await energy.getByText('Battery for the home').waitFor();
  await energy.getByText('Inverter for the solar panels').waitFor();
  await row(energy, 'South roof').scrollIntoViewIfNeeded();
  await energy.screenshot({ path: join(shots, 'desktop-energy.png') });
  await row(energy, 'South roof').click();
  await clickPlan(energy, 4, 2.5);
  await energy.waitForFunction(() => (window as any).studio.ed.raw.floors.find((f: any) => f.roofs)?.roofs[0].solar[0].entity === 'sensor.south_power');
  assert.match(await status(energy), /South roof is on the roof\./);
  await energy.getByText('Inverter for the solar panels').first().waitFor();       // still to be placed itself
  await energy.screenshot({ path: join(shots, 'desktop-energy-placed.png') });
  assert(!sunny.received.some((m) => m.type === 'call_service'), 'nothing was written to Home Assistant');
  await energy.close();
  process.env.HA_URL = fake.url;

  // a server without Home Assistant (the static page): no entry
  const bare = await (await browser.newContext()).newPage();
  watch(bare);
  await bare.route('**/api/features', (r) => r.fulfill({ status: 404, body: 'not found' }));
  await bare.goto(`${server.url}?example=place&view=plan`);
  await ready(bare);
  await bare.locator('#tools [data-tool=devices]').click();
  assert.equal(await bare.locator('.place-guide-open').isVisible(), false);

  assert.deepEqual(leaks, []);
  assert.deepEqual(errors, []);
  assert(fake.calls.length === 0 && !fake.received.some((m) => m.type === 'call_service'), 'nothing was written to Home Assistant');
  console.log(`Place devices passed. Screenshots: ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
  sunny.stop();
}
process.exit(0);
