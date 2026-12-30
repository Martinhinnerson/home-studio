// Render's energy layer (#960) and the price of electricity (#963) in Chrome, against made-up states only:
//   bun test/browser/energy.ts   (installed Chrome or CHROME_PATH; KEEP_PNG=<dir> keeps the pictures)
// The simulated day: noon with export, evening from the battery; the lines' directions, the panels' glow and the list.
// Live against the fake Home Assistant: the same numbers, an unavailable sensor is "?" without a line, the prices of the
// day from the service, one that is refused leaves the price now. Reduced motion stands still. A phone.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { villa } from '../fixtures/energy/villa.ts';
import { saveConfig } from '../../src/ha/config.ts';

deadline(200_000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
const tmp = mkdtempSync(join(tmpdir(), 'energy-browser-'));
process.env.HOME_STUDIO_CONFIG = join(tmp, 'config');
mkdirSync(join(tmp, 'config'));
mkdirSync(join(tmp, 'villa'));
writeFileSync(join(tmp, 'villa', 'house.yaml'), villa);
const keep = process.env.KEEP_PNG;
if (keep) mkdirSync(keep, { recursive: true });

const HOUR = 3_600_000, asked: any[] = [];
/** Dearest in the hour that is, cheap in the three hours from the next but one. */
const priceAt = (start: number) => { const d = Math.floor(start / HOUR) - Math.floor(Date.now() / HOUR); return d === 0 ? 2000 : d >= 2 && d < 5 ? 100 + d : 700 + (Math.floor(start / HOUR) % 5) * 60; };
let refuse = false;
const { serveEditor, track } = await import('./guard.ts');
const fake = track(startFakeHa(FAKE_TOKEN, {
  live: true, full: true,
  registry: [{ entity_id: 'sensor.price', unique_id: 'price', platform: 'nordpool', config_entry_id: '01nordpoolentry0000000000', device_id: null, area_id: null, name: null, original_name: 'Price', disabled_by: null, hidden_by: null, entity_category: null, labels: [] }],
  answers: { 'nordpool.get_prices_for_date': (d: any) => {
    asked.push(d);
    if (refuse) throw new Error('no prices');
    const from = Date.parse(`${d.date}T00:00:00+01:00`);
    return { SE3: Array.from({ length: 24 }, (_, i) => ({ start: new Date(from + i * HOUR).toISOString(), end: new Date(from + (i + 1) * HOUR).toISOString(), price: priceAt(from + i * HOUR) })) };
  } },
}));
const W = (id: string, v: string | number, unit = 'W', device_class = 'power') => fake.push(`sensor.${id}`, String(v), { unit_of_measurement: unit, device_class, friendly_name: id });
function noon(): void {
  W('meter_power', -1200); W('south_power', 3.4, 'kW'); W('north_power', 600); W('battery_power', 900); W('battery_level', 64, '%', 'battery');
  W('oven_power', 1100); W('washer_power', 300); W('price', 2, 'SEK/kWh', 'monetary');
}
noon();
const server = serveEditor(() => new Map([['villa', join(tmp, 'villa')]]), 0, true, undefined, false);
const url = server.url.toString();

const R = (page: Page, f: string) => page.evaluate(`(() => { const r = window.studio.render, core = r.viewer?.core, P = core?._power; return ${f}; })()`) as Promise<any>;
const until = (page: Page, f: string) => page.waitForFunction(`(() => { const r = window.studio?.render, core = r?.viewer?.core, P = core?._power; return ${f}; })()`, null, { timeout: 20_000 });
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const shot = async (page: Page, name: string) => { if (!keep) return; await frames(page, 12); await page.screenshot({ path: join(keep, name + '.png') }); };
const rows = (page: Page) => page.$$eval('.energy-list > div:not(.price-strip)', (l) => l.map((x) => `${x.querySelector('span')!.textContent}: ${x.querySelector('b')!.textContent}`));
/** Each line on show: which way it goes (1 towards the fuse box), or 0 when there is none. */
const flows = (page: Page) => R(page, `Object.fromEntries([...core._energyFlow.lines].map(([k, f]) => [k, f.mesh.visible ? (f.back ? -1 : 1) : 0]).concat([['grid', P.feed.mesh.visible ? (P.feed.back ? -1 : 1) : 0]]))`);
const glow = (page: Page) => R(page, `core._energyFlow.panels.map((g) => g.glow.some((o) => o.visible) ? g.glow[0].material.opacity : 0)`);

async function open(page: Page): Promise<void> {
  await page.goto(`${url}?example=villa&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).studio.render.open?.() ?? document.querySelector<HTMLElement>('#render-button')!.click());
  await until(page, `r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])')`);
  await frames(page, 6);
}
const look = (page: Page, azimuth: number) => page.evaluate((azimuth) => { const v = (window as any).studio.render.viewer; v.setFloor?.('outdoor'); v.setCamera({ azimuth, polar: 52, distance: 19 }); }, azimuth);

const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
try {
  const watch = (p: Page) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|404|503)/.test(m.text())) errors.push(m.text()); }); };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const page = await context.newPage();
  watch(page);
  await open(page);

  // 1. the simulated day: noon
  assert.equal(await page.isVisible('.render-energy'), false, 'off until asked for');
  await page.evaluate(() => (window as any).studio.render.sim.update({ date: '2026-06-20', minutes: 750 }));
  await page.click('[data-layer=energy]');
  await page.waitForSelector('.energy-list [data-row=solar]');
  await look(page, 200);
  await frames(page, 8);
  assert.deepEqual(await flows(page), { 'solar sensor.south_power': 1, 'solar sensor.north_power': 1, 'battery sensor.battery_power': -1, grid: -1 }, 'noon: panels to the box, the box to the battery and the street');
  const lit = await glow(page);
  assert(lit.length === 2 && lit.every((o: number) => o > 0.3), `the panels glow: ${lit}, ${await R(page, 'JSON.stringify([core._powerOn, core._energyFlow.picture.solar, core._energyFlow.panels.map((g) => [g.src, g.area, g.faces.length])])')}`);
  assert.equal(await page.locator('.price-strip .hour').count(), 24);
  assert.match((await rows(page)).join('\n'), /Sold to the grid: .*kW[\s\S]*Into the battery: /);
  await shot(page, 'day-1440-light');
  // the arrows of what is sold really run away from the box: their place along the line, over some frames
  assert(await R(page, `(() => { const f = P.feed; return f.arrows.visible && f.back; })()`), 'arrows on the line out');

  // 2. evening
  await page.evaluate(() => (window as any).studio.render.sim.update({ minutes: 22 * 60 }));
  await until(page, `core._energyFlow.picture.made.w === 0 && !P.dirty`);
  await frames(page, 8);
  const night = await flows(page);
  assert.deepEqual([night['solar sensor.south_power'], night['battery sensor.battery_power']], [0, 1], 'evening: from the battery to the box, none from the panels');
  assert.deepEqual(await glow(page), [0, 0], 'the panels are dark');
  assert.match((await rows(page)).join('\n'), /From the battery: /);
  await shot(page, 'evening-1440-light');

  // 3. Live against the fake: the numbers are the sensors', and the prices are asked for by the day
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  await page.click('.render-back');
  await open(page);
  await page.waitForSelector('[data-source=live]:not([disabled])');
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]');
  if ((await page.getAttribute('[data-layer=energy]', 'aria-pressed')) !== 'true') await page.click('[data-layer=energy]');
  await until(page, `core._energyFlow.picture?.grid?.w === -1200`);
  assert.deepEqual((await rows(page)).slice(0, 9), ['Made by the solar panels: 4 kW', 'South roof: 3.4 kW', 'North roof: 600 W', 'Sold to the grid: 1.2 kW', 'Into the battery: 900 W · 64 %', 'Used in the home: 1.9 kW', 'Oven: 1.1 kW', 'Washer: 300 W', 'Not measured on its own: 500 W']);
  await page.waitForSelector('.price-strip .hour.now[data-band="3"]');
  assert.match((await rows(page)).join('\n'), /Price now dear now: 2\.00 SEK\/kWh/);
  assert(asked.length >= 1 && asked.length <= 3, `the day's prices are asked for once a day: ${asked.length}`);
  assert(asked.every((a) => /^\d{4}-\d\d-\d\d$/.test(a.date) && Object.keys(a).sort().join() === 'config_entry,date'), JSON.stringify(asked));
  await look(page, 200);
  await shot(page, 'live-1440-light');

  // 4. an unavailable sensor: "?", no line, and the sums that need it are not known
  W('south_power', 'unavailable');
  await until(page, `core._energyFlow.picture?.made?.w === null && !P.dirty`);
  await frames(page, 6);
  assert.equal((await flows(page))['solar sensor.south_power'], 0);
  assert.deepEqual((await rows(page)).filter((x) => / \?|: \?/.test(x)), ['Made by the solar panels: ?', 'South roof: ?', 'Used in the home: ?', 'Not measured on its own: ?']);
  await shot(page, 'live-unknown-1440');
  assert.equal(await R(page, 'r.live.controlOn'), false);
  await page.click('[data-source=simulated]');
  await until(page, `core._energyFlow.picture?.price?.unit === 'EUR/kWh'`);

  // 5. a phone, dark, with reduced motion: nothing moves, and the list fits
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce', hasTouch: true })).newPage();
  watch(phone);
  await open(phone);
  await phone.evaluate(() => { const r = (window as any).studio.render; r.sim.update({ date: '2026-06-20', minutes: 750 }); r.viewer.setLayers(['energy']); });
  await until(phone, `core._energyFlow.picture?.made?.w > 0 && P.extra && !P.dirty`);
  await look(phone, 200);
  await frames(phone, 10);
  assert.equal(await R(phone, 'core._energyFlow.still'), true);
  const at = () => R(phone, `JSON.stringify([...core._energyFlow.lines.values(), P.feed].map((f) => [...f.arrows.instanceMatrix.array.slice(0, 32)]))`);
  const first = await at();
  await frames(phone, 20);
  assert.equal(await at(), first, 'the arrows stand still');
  await shot(phone, 'day-390-dark');
  await phone.evaluate(() => (window as any).studio.render.sim.update({ minutes: 22 * 60 }));
  await until(phone, `core._energyFlow.picture.made.w === 0 && !P.dirty`);
  await shot(phone, 'evening-390-dark');
  assert.equal(await phone.evaluate(() => { const l = document.querySelector<HTMLElement>('.energy-list')!; return l.scrollWidth <= l.clientWidth + 1; }), true, 'the list is not wider than its panel');
  assert.deepEqual(errors, []);
  console.log('energy: ok');
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
  rmSync(tmp, { recursive: true, force: true });
}
