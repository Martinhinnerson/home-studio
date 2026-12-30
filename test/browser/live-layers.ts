// The live layers of #970 in Chrome: bun test/browser/live-layers.ts (installed Chrome or CHROME_PATH). Studio's Live with
// made-up states on test/fixtures/live-layers: each of air quality, security, water and occupancy is switched on alone,
// says what it should, colours only the rooms it should, leaves the others alone, and takes everything away again. Then a
// phone at 390 px, dark, in Swedish. Pictures go to KEEP_PNG (a folder) when it is set. No Home Assistant is contacted.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';

deadline(240000);
stepTimeout(60000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'live-layers-config-'));   // never the owner's settings
const keep = process.env.KEEP_PNG;
if (keep) mkdirSync(keep, { recursive: true });

const server = serveEditor(() => new Map([['layers', join(import.meta.dir, '../fixtures/live-layers')]]), 0, true, undefined, false);
const R = <T = any>(page: Page, f: string) => page.evaluate(`(() => { const r = window.studio.render, core = r.viewer?.core; return ${f}; })()`) as Promise<T>;
const until = (page: Page, f: string) => page.waitForFunction(`(() => { const r = window.studio?.render, core = r?.viewer?.core; return ${f}; })()`, null, { timeout: 60_000 });
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => { let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const shot = async (page: Page, name: string) => { if (!keep) return; await frames(page, 14); await page.screenshot({ path: join(keep, name + '.png') }); };
const labels = (page: Page) => page.$$eval('.label.hv-live', (l) => l.filter((x) => (x as HTMLElement).style.display !== 'none').map((x) => `${(x as HTMLElement).dataset.tone} ${x.querySelector('b')!.textContent!.trim()}${x.querySelector('div') ? ': ' + x.querySelector('div')!.textContent : ''}`).sort());
const legend = (page: Page) => page.$$eval('.hv-live-legend .line', (l) => l.map((x) => x.textContent!.trim()));
const tints = (page: Page) => R<string>(page, `[...core._live.tints].filter(([, x]) => x.node.visible).map(([k]) => k).sort().join()`);

async function open(page: Page): Promise<void> {
  await page.goto(`${server.url}?example=layers&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.evaluate(() => (window as any).studio.render.open?.() ?? document.querySelector<HTMLElement>('#render-button')!.click());
  await until(page, `r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])')`);
  await page.evaluate(() => (window as any).studio.render.viewer.setFloor?.('ground'));
  await frames(page, 6);
}

const errors: string[] = [];
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
const watch = (p: Page) => { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|404|503)/.test(m.text())) errors.push(m.text()); }); };
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'en-GB' })).newPage();
  await page.addInitScript(() => localStorage.setItem('home-studio:language', 'en'));
  watch(page);
  await open(page);
  const mine = ['air_quality', 'security', 'water', 'occupancy'];
  assert.deepEqual(await page.$$eval('.render-layers button:not([hidden])', (l) => l.map((b) => (b as HTMLElement).dataset.layer)), ['lighting', 'temperature', 'availability', 'problems', 'people', ...mine], 'a button for each the house has something for');
  // off: nothing is made and nothing runs
  assert.deepEqual(await R(page, `[core._live.any, !!core._layerTimer, document.querySelectorAll('.hv-live, .hv-live-legend').length]`), [false, false, 0]);

  await page.click('[data-layer=air_quality]');
  await frames(page, 8);
  assert.equal(await tints(page), 'ground/bedroom,ground/kitchen,ground/living');
  const air = await labels(page);
  assert.equal(air.length, 3, air.join(' | '));
  assert.ok(air.some((x) => /^good ✓ Living room: CO₂ 640 ppm · Good$/.test(x)), air.join(' | '));
  assert.ok(air.some((x) => /^raised ▲ Bedroom: CO₂ 1.?240 ppm · Elevated$/.test(x)), air.join(' | '));
  assert.ok(air.some((x) => /^poor ✕ Kitchen: CO₂ 2.?150 ppm · Poor$/.test(x)), air.join(' | '));
  await shot(page, 'air-quality-1440');
  // a sensor that is gone, then one too old: said, and the room is plain again
  await page.evaluate(() => { const r = (window as any).studio.render; r.sim.set('sensor.living_co2', 'unavailable', { unit_of_measurement: 'ppm' }); r.sim.set('sensor.living_humidity', 'unavailable', {});
    r.sim.set('sensor.bedroom_voc', 'unavailable', {}); r.sim.set('sensor.bedroom_co2', 2400, { unit_of_measurement: 'ppm', device_class: 'carbon_dioxide' }, new Date(r.sim.now().getTime() - 7 * 3600e3).toISOString()); });
  await until(page, `core._live.tints.size === 1`);
  assert.equal(await tints(page), 'ground/kitchen');
  const gone = await labels(page);
  assert.ok(gone.some((x) => /^none – Living room: CO₂ · unavailable$/.test(x)) && gone.some((x) => /^none – Bedroom: CO₂ 2.?400 ppm · old reading$/.test(x)), gone.join(' | '));
  await shot(page, 'air-quality-old-1440');

  // temperature colours the rooms too: the one asked for last is on
  await page.click('[data-layer=temperature]');
  assert.deepEqual(await R(page, 'r.viewer.getLayers()'), ['lighting', 'temperature', 'people']);
  assert.equal(await R(page, `document.querySelectorAll('.hv-live, .hv-live-legend').length`), 0, 'everything is taken away');
  await page.click('[data-layer=temperature]');

  await page.click('[data-layer=security]');
  await frames(page, 8);
  const doors = await labels(page);
  assert.ok(doors.includes('raised ▲ Front door: closed · unlocked') && doors.includes('good ✓ Store room door: locked') && doors.filter((x) => x === 'good ✓ closed').length === 2, doors.join(' | '));
  assert.match((await legend(page)).join('\n'), /Alarm on, at home/);
  const bars = () => R<number>(page, `core._live.frames.reduce((n, x) => n + x.node.children.length, 0)`);
  assert.equal(await bars(), 4, 'one bar for each outer wall');
  await shot(page, 'security-1440');
  await page.evaluate(() => { const s = (window as any).studio.render.sim; s.set('binary_sensor.front_door', 'on'); s.set('lock.front_door', 'locked'); s.set('alarm_control_panel.home', 'pending'); });
  await page.waitForFunction(() => [...document.querySelectorAll('.label.hv-live')].some((x) => /open, but the lock says locked/.test(x.textContent!)));
  assert.ok(await bars() > 20, 'dashes while the alarm waits');
  await page.evaluate(() => (window as any).studio.render.sim.set('alarm_control_panel.home', 'triggered'));
  await until(page, `core._live.framed === 'poorfalse'`);
  await shot(page, 'security-alarm-1440');

  // water beside it: neither colours a room
  await page.click('[data-layer=water]');
  await page.evaluate(() => { const s = (window as any).studio.render.sim; s.set('binary_sensor.sink_leak', 'on', { friendly_name: 'Leak sensor, sink', device_class: 'moisture' }); s.set('switch.garden_tap', 'on', { friendly_name: 'Garden tap' }); });
  await page.waitForFunction(() => [...document.querySelectorAll('.label.hv-live')].some((x) => /Wet!/.test(x.textContent!)));
  assert.deepEqual(await R(page, 'r.viewer.getLayers()'), ['lighting', 'people', 'security', 'water']);
  await page.click('[data-layer=security]');
  await frames(page, 8);
  assert.deepEqual(await labels(page), ['active ● Garden tap: water runs', 'good ✓ dry', 'poor ✕ Leak sensor, sink: Wet!']);
  assert.match((await legend(page)).join('\n'), /Main valve: open[\s\S]*Water flow: 4\.2 L\/min/);
  assert.equal(await R(page, 'core._live.frames.length'), 0, 'the alarm\'s line went with Security');
  await shot(page, 'water-1440');
  await page.click('[data-layer=water]');

  await page.click('[data-layer=occupancy]');
  await frames(page, 8);
  assert.deepEqual([await tints(page), await labels(page)], ['ground/living', ['active ● Living room: Somebody is here']], 'one room, made up when nobody is anywhere');
  assert.match(await page.$eval('.label.hv-live small', (x) => x.textContent!), /^for 12 min$/);
  assert.equal(await R(page, `Object.values(core._rooms).filter((r) => r.to > 0).length`), 0, 'the glow of motion does not mix with the colour');
  await shot(page, 'occupancy-1440');
  await page.click('[data-layer=occupancy]');
  assert.deepEqual(await R(page, `[core._live.any, !!core._layerTimer, document.querySelectorAll('.hv-live, .hv-live-legend').length]`), [false, false, 0], 'off again: nothing left, nothing runs');

  // a phone, dark, in Swedish
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce', hasTouch: true, locale: 'sv-SE' })).newPage();
  await phone.addInitScript(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); });
  watch(phone);
  await open(phone);
  for (const [id, re] of [['air_quality', /Förhöjt/], ['security', /Larmet är på, hemma/], ['water', /Huvudventil: öppen/], ['occupancy', /En givare ser någon/]] as const) {
    await phone.evaluate((id) => (window as any).studio.render.setLayers(['lighting', id]), id);
    await frames(phone, 8);
    assert.match((await legend(phone)).join('\n'), re);
    const wide = await phone.$eval('.hv-live-legend', (l) => l.scrollWidth <= l.clientWidth + 1);
    assert.equal(wide, true, `${id}: the legend is not wider than its panel`);
    const out = await phone.$$eval('.label.hv-live', (l) => l.filter((x) => (x as HTMLElement).style.display !== 'none').map((x) => x.getBoundingClientRect().width).filter((w) => w > 260));
    assert.deepEqual(out, [], `${id}: labels stay narrow`);
    await shot(phone, `${id.replace('_', '-')}-390-dark-sv`);
    if (keep) { await phone.$eval('.hv-live-legend', (l) => l.scrollIntoView({ block: 'center' })); await shot(phone, `${id.replace('_', '-')}-390-legend`); }
  }
  assert.deepEqual(errors, [], 'no page errors');
  console.log('live-layers: ok');
} finally {
  await browser.close();
  server.stop(true);
}
process.exit(0);   // the editor server's watchers would keep the process alive
