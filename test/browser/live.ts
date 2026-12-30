// Render · Live (#81) and device control (#82) in Chrome, against the fake Home Assistant only:
//   bun test/browser/live.ts   (installed Chrome or CHROME_PATH; LIVE_SHOTS=<dir> keeps the screenshots)
// Live disabled without a connection; Live with fake states; a state change without a rebuild; inspect;
// blocked actions while observing; enabling control (a wrong address refused); toggle, brightness, timeout;
// stale and disconnected with control off; reconnect resync; switching to Simulated, a house switch,
// leaving Render and a reload send nothing; no token in the page; what solar panels make against a clear sky (#962).

import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type Page } from './guard.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';

// never the owner's settings or instance
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
const config = mkdtempSync(join(tmpdir(), 'live-browser-config-'));
process.env.HOME_STUDIO_CONFIG = config;
process.env.HOME_STUDIO_HA_HEARTBEAT_MS = '400';        // stale after 1 s of silence, dropped after 2 s
const shots = process.env.LIVE_SHOTS ?? join(import.meta.dir, '../../out/live-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const fixture = join(import.meta.dir, '../fixtures/live');
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, ...{
  registry: [{ entity_id: 'scene.evening', area_id: 'living_room' }, { entity_id: 'scene.elsewhere', area_id: 'hall' }],
  states: [{ entity_id: 'scene.evening', state: 'unknown', attributes: { friendly_name: 'Evening' } }, { entity_id: 'scene.elsewhere', state: 'unknown', attributes: { friendly_name: 'Elsewhere' } }],
} }));
fake.push('sensor.house_power', '1840', { friendly_name: 'House power', unit_of_measurement: 'W', device_class: 'power' });
// solar panels (#962) where the sun is high at this moment, whatever the time is: on the equator, at the meridian of noon
const sunny = mkdtempSync(join(tmpdir(), 'live-browser-solar-')), nowUtc = new Date(), noon = 180 - (nowUtc.getUTCHours() + nowUtc.getUTCMinutes() / 60) * 15;
writeFileSync(join(sunny, 'house.yaml'), readFileSync(join(fixture, '../solar/house.yaml'), 'utf8').replace('latitude: 59', 'latitude: 0').replace('longitude: 18', `longitude: ${noon.toFixed(1)}`));
fake.push('sensor.solar_power', '1.9', { friendly_name: 'Solar power', unit_of_measurement: 'kW', device_class: 'power' });
const server = serveEditor(() => new Map([['live', fixture], ['live-copy', fixture], ['solar', sunny]]), 0, true, undefined, false);
const url = server.url.toString();

/** What stays open when the live stream closes: the connection of the list of entities (states and five registries, src/ha/snapshot-source.ts), which the scenes of a room ask for (#965) and which closes by itself later. */
const LIST = 6;
const R = (page: Page, f: string) => page.evaluate(`(() => { const r = window.studio.render; return ${f}; })()`) as Promise<any>;
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<Buffer> {
  await frames(page, 4);
  const buf = await page.screenshot();
  await Bun.write(join(shots, name + '.png'), buf);
  return buf;
}
async function canvasShot(page: Page): Promise<Buffer> { await frames(page, 6); return page.locator('.render-canvas canvas').first().screenshot(); }
async function differ(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([a, b]) => {
    const img = async (s: string) => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
    const [x, y] = await Promise.all([img(a), img(b)]);
    const c = new OffscreenCanvas(x.width, x.height), g = c.getContext('2d')!;
    g.drawImage(x, 0, 0); const p = g.getImageData(0, 0, x.width, x.height).data;
    g.clearRect(0, 0, x.width, x.height); g.drawImage(y, 0, 0); const q = g.getImageData(0, 0, x.width, x.height).data;
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 24) n++;
    return n / (p.length / 4);
  }, [a.toString('base64'), b.toString('base64')]);
}
const viewerState = (page: Page, id: string) => R(page, `r.viewer?.core?._hass?.states?.[${JSON.stringify(id)}]?.state ?? null`);
const waitViewerState = (page: Page, id: string, state: string, timeout = 10_000) => page.waitForFunction(([id, s]) =>
  (window as any).studio.render.viewer?.core?._hass?.states?.[id]?.state === s, [id, state] as const, { timeout });
const waitStatus = (page: Page, s: string, timeout = 15_000) => page.waitForSelector(`[data-live=status][data-status="${s}"]`, { timeout });

async function waitShown(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 60_000 });
  await frames(page, 6);
}

/** The ground floor from above (the lamps and the door in sight). */
async function lookFromAbove(page: Page): Promise<void> {
  await page.click('.render-floors [data-floor=ground]');
  await page.evaluate(() => { const v = (window as any).studio.render.viewer; const c = v.getCamera(); v.setCamera({ polar: 30, distance: c.distance * 1.1 }); });
  await frames(page, 10);
}

/** A real click on the lamp of `entity` in the viewer: its pickable mesh projected to the screen. */
async function tapLamp(page: Page, entity: string): Promise<void> {
  const p = await page.evaluate((id) => {
    const k = (window as any).studio.render.viewer.core;
    const m = k._hits.filter((o: any) => o.userData.entity_id === id && o.visible !== false && o.geometry).at(-1);
    if (!m) return null;
    m.updateWorldMatrix(true, false);
    m.geometry.computeBoundingSphere();
    const v = m.localToWorld(m.geometry.boundingSphere.center.clone());
    v.project(k._camera);
    const r = k._renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }, entity);
  assert(p, `a pickable lamp for ${entity}`);
  await page.mouse.click(p.x, p.y);
}

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // 400: the refused wrong address (expected); 401, 404, 503: answers the steps provoke
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|404|503)/.test(m.text())) errors.push(m.text()); });
  const perform: string[] = [], controlReqs: string[] = [], leaks: string[] = [];
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname;
    if (p === '/api/ha/control/perform') perform.push(r.postData() ?? '');
    if (p.startsWith('/api/ha/control')) controlReqs.push(p);
  });
  page.on('response', async (r) => {
    if (!new URL(r.url()).pathname.startsWith('/api/')) return;
    if (r.headers()['content-type']?.includes('event-stream')) return;      // read below, through the page
    const t = await r.text().catch(() => '');
    if (t.includes(FAKE_TOKEN)) leaks.push(r.url());
  });

  // 1. no connection: Live is disabled and says why
  await page.goto(`${url}?example=live&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  const before = await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.edit((d: any) => d.set(['house'], ed.raw.house + ' (draft)'));
    ed.select(ed.selectionFrom({ src: 'ground.walls[0]' }));
    return { text: ed.doc.toString(), dirty: ed.dirty, sel: JSON.stringify(ed.selection), undo: JSON.stringify(ed.history.undoStack) };
  });
  await page.click('#render-button');
  await waitShown(page);
  await page.waitForSelector('.render-live-why:not([hidden])');
  assert(await page.isDisabled('[data-source=live]'), 'Live is disabled without a connection');
  assert.match(await page.textContent('.render-live-why') ?? '', /need a Home Assistant connection/);
  await shot(page, 'live-0-not-configured');
  await page.click('.render-back');

  // 2. connected (the fake): Live shows the fake's states
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  await page.click('#render-button');
  await waitShown(page);
  await page.waitForSelector('[data-source=live]:not([disabled])');
  await lookFromAbove(page);
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  const address = page.locator('.render-address');
  assert.equal(await address.getAttribute('title'), fake.url);
  assert.equal(await address.evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap');
  await waitViewerState(page, 'light.living_room_ceiling', 'on');
  assert.equal(await page.isVisible('[data-sim=time]'), false, 'the simulated controls are hidden in Live');
  for (const [id, s] of [['light.kitchen_spots', 'off'], ['binary_sensor.front_door', 'off'], ['binary_sensor.hall_motion', 'on'],
    ['sensor.kitchen_temperature', '21.5'], ['sensor.house_power', '1840'], ['sun.sun', 'above_horizon'], ['weather.home', 'cloudy']]) {
    assert.equal(await viewerState(page, id), s, `Live shows ${id}`);
  }
  assert.equal(await R(page, 'r.viewer.core._stateSrc.status'), 'live');
  assert.match(await page.textContent('[data-live=status]') ?? '', new RegExp(fake.url.replace(/[.:/]/g, '\\$&')));
  await shot(page, 'live-1-live');

  // 3. a state change reaches the view without a rebuild or a remount
  const mark = await page.evaluate(() => { const r = (window as any).studio.render; (window as any).v0 = r.viewer; (window as any).c0 = document.querySelector('.render-canvas canvas'); return { builds: r.builds, mounts: r.mounts, history: r.history.length }; });
  const a = await canvasShot(page);
  fake.push('light.kitchen_spots', 'on', { brightness: 255 });
  fake.push('binary_sensor.front_door', 'on');
  await waitViewerState(page, 'light.kitchen_spots', 'on');
  const b = await canvasShot(page);
  const d = await differ(page, a, b);
  assert(d > 0.0002, `the lamp and door change the view (${(d * 100).toFixed(3)} %)`);
  const after = await page.evaluate(() => { const r = (window as any).studio.render; return { builds: r.builds, mounts: r.mounts, history: r.history.length, same: r.viewer === (window as any).v0, canvas: document.querySelector('.render-canvas canvas') === (window as any).c0 }; });
  assert.deepEqual(after, { ...mark, same: true, canvas: true }, 'no rebuild, no remount on a state change');
  console.log(`  state change: ${(d * 100).toFixed(2)} % of pixels, no rebuild`);
  await shot(page, 'live-2-state-change');

  // 4. inspect, and taps blocked while observing
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForSelector('[data-live=inspect]:not([hidden]) [data-live=inspect-entity]:has-text("light.living_room_ceiling")');
  assert.equal(await page.textContent('[data-live=inspect-state]'), 'on');
  assert.match(await page.textContent('[data-live=inspect]') ?? '', /Control is off/);
  await page.waitForTimeout(500);
  assert.equal(fake.state('light.living_room_ceiling').state, 'on', 'the tap did not switch the lamp');
  assert.deepEqual(perform, [], 'no command while observing');
  assert.equal(fake.calls.length, 0);
  await shot(page, 'live-3-inspect-observe');

  // 5. enable control: a wrong address is refused, the right one turns it on
  await page.click('[data-live=enable]');
  await page.waitForSelector('dialog[data-live=dialog][open]');
  assert.equal(await page.textContent('[data-live=instance]'), fake.url);
  assert.match(await page.textContent('.render-dialog-lamps') ?? '', /light\.kitchen_spots[\s\S]*light\.living_room_ceiling/);
  await page.fill('[data-live=confirm]', 'http://homeassistant.local:8123');
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=confirm-error]:has-text("Not enabled")');
  assert.equal(await R(page, 'r.live.controlOn'), false);
  await shot(page, 'live-4-wrong-address');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');
  assert.match(await page.textContent('[data-live=badge]') ?? '', new RegExp(`Control on · ${fake.url.replace(/[.:/]/g, '\\$&')}`));
  assert.equal(await page.locator('dialog[data-live=dialog]').count(), 0);
  await shot(page, 'live-5-control-on');

  // 6. a tap toggles a bound light: pending, then done; the fake received it
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForSelector('[data-live=outcome][data-outcome=done]');
  await waitViewerState(page, 'light.living_room_ceiling', 'off');
  assert.deepEqual(fake.calls.map((c) => `${c.domain}.${c.service} ${c.data.entity_id}`), ['light.toggle light.living_room_ceiling']);
  assert.equal(perform.length, 1);
  await shot(page, 'live-6-toggle-done');

  // 7. brightness from the inspector
  await page.waitForSelector('[data-live=inspect]:not([hidden]) [data-live=brightness]');
  await page.locator('[data-live=brightness]').evaluate((el: HTMLInputElement) => { el.value = '128'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._hass.states['light.living_room_ceiling']?.attributes?.brightness === 128);
  assert.deepEqual(fake.calls.at(-1), { domain: 'light', service: 'turn_on', data: { entity_id: 'light.living_room_ceiling', brightness: 128 } });
  assert.equal(fake.state('light.living_room_ceiling').state, 'on');
  await page.waitForSelector('[data-live=outcome][data-outcome=done]');
  await shot(page, 'live-7-brightness');

  // 7a. colour, warmth and effect (#965): offered by what the lamp can, sent once when let go, a warning before one that flashes
  assert.equal(await page.locator('[data-live=lamp-look]').count(), 0, 'a lamp with only brightness has no colour');
  const can = { friendly_name: 'Ceiling', brightness: 128, supported_color_modes: ['color_temp', 'rgb'], color_mode: 'rgb', rgb_color: [0, 0, 255], min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500, effect_list: ['colorloop', 'strobe'] };
  fake.push('light.living_room_ceiling', 'on', can);
  await page.waitForSelector('[data-live=hue]');
  await page.locator('[data-live=hue]').scrollIntoViewIfNeeded();
  const ring = (await page.locator('[data-live=hue]').boundingBox())!, sent7 = fake.calls.length, R0 = ring.width / 2 - 6;
  const onRing = (deg: number) => [ring.x + ring.width / 2 + R0 * Math.sin(deg * Math.PI / 180), ring.y + ring.height / 2 - R0 * Math.cos(deg * Math.PI / 180)] as const;
  await page.mouse.move(...onRing(90));
  await page.mouse.down();
  await page.mouse.move(...onRing(45), { steps: 4 });
  fake.push('light.living_room_ceiling', 'on', { ...can, brightness: 130 });      // a state that comes meanwhile takes nothing from the hand
  await page.waitForFunction(() => (window as any).studio.render.live.states.snapshot()['light.living_room_ceiling'].attributes.brightness === 130);
  await page.mouse.move(...onRing(0), { steps: 4 });
  assert.equal(fake.calls.length, sent7, 'nothing is sent while the ring is dragged');
  await page.mouse.up();
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._hass.states['light.living_room_ceiling']?.attributes?.rgb_color?.[2] !== 255);
  assert.equal(fake.calls.length, sent7 + 1);
  const red = fake.calls.at(-1)!.data.rgb_color;
  assert(red[0] === 255 && red[1] < 30 && red[2] < 30, `red at the top of the ring: ${red}`);
  await shot(page, 'live-7a-colour');
  await page.selectOption('[data-live=effect]', 'strobe');
  await page.click('[data-live=effect-start]');
  await page.waitForSelector('[data-live=effect-warning]:not([hidden])');
  assert.equal(fake.calls.length, sent7 + 1, 'a strobe waits for a yes');
  await shot(page, 'live-7a-strobe');
  await page.click('[data-live=effect-anyway]');
  await page.waitForFunction(() => (window as any).studio.render.live.log.at(-1).detail === 'effect strobe' && (window as any).studio.render.live.log.at(-1).outcome === 'done');
  assert.deepEqual(fake.calls.at(-1)!.data, { entity_id: 'light.living_room_ceiling', effect: 'strobe' });
  fake.push('light.living_room_ceiling', 'on', { friendly_name: 'Ceiling', brightness: 128, supported_color_modes: ['brightness'], color_mode: 'brightness', effect_list: [], effect: null });   // (a push keeps what it does not name)
  await page.waitForSelector('[data-live=lamp-look]', { state: 'detached' });

  // 7a2. the scenes of a room (#965): only its own area's, by name, asked once before the first run
  await page.evaluate(() => (window as any).studio.render.live.inspect(null, 'floor:ground:living'));
  await page.waitForSelector('[data-live=scene]');
  assert.deepEqual(await page.locator('[data-live=scene]').allTextContents(), ['Evening']);
  const before7 = fake.calls.length;
  await page.click('[data-live=scene]');
  await page.waitForSelector('[data-live=scene-ask]:has-text("Evening")');
  await shot(page, 'live-7a-scene');
  await page.click('[data-live=scene-cancel]');
  await page.waitForSelector('[data-live=scene-ask]', { state: 'detached' });
  assert.equal(fake.calls.length, before7);
  await page.click('[data-live=scene]');
  await page.click('[data-live=scene-run]');
  await page.waitForSelector('[data-live=inspect-outcome].o-done');
  assert.deepEqual(fake.calls.at(-1), { domain: 'scene', service: 'turn_on', data: { entity_id: 'scene.evening' } });
  await page.click('[data-live=scene]');
  await page.waitForFunction(() => (window as any).studio.render.live.log.filter((x: any) => x.service === 'turn_on' && x.entity === 'scene.evening' && x.outcome === 'done').length === 2);
  assert.equal(fake.calls.length, before7 + 2);
  await page.evaluate(() => (window as any).studio.render.live.inspect('light.living_room_ceiling', null));
  await page.waitForSelector('[data-live=brightness]');

  // 7b. dry run (#407): neither a tap nor the inspector's own button and slider sends anything
  const callsDry = fake.calls.length, performDry = perform.length;
  await page.click('[data-live=dry-run]');
  await page.waitForSelector('[data-live=badge]:has-text("Dry run")');
  await page.click('[data-live=inspect-toggle]');
  await page.waitForSelector('[data-live=outcome][data-outcome="dry-run"]');
  await page.locator('[data-live=brightness]').evaluate((el: HTMLInputElement) => { el.value = '20'; el.dispatchEvent(new Event('change')); });
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForFunction(() => (window as any).studio.render.live.log.filter((x: any) => x.outcome === 'dry-run').length === 3);
  await shot(page, 'live-7b-dry-run');
  assert.equal(fake.calls.length, callsDry);
  assert.equal(perform.length, performDry);
  assert.equal(fake.state('light.living_room_ceiling').state, 'on');
  await page.click('[data-live=dry-run]');
  await page.waitForSelector('[data-live=badge]:has-text("Control on")');

  // 8. the fake stays silent: pending, then timeout; nothing retried
  fake.controlMode('silent');
  const calls8 = fake.calls.length, perform8 = perform.length;
  await page.click('[data-live=inspect-toggle]');
  await page.waitForSelector('[data-live=outcome][data-outcome=pending]');
  await shot(page, 'live-8-pending');
  await page.waitForSelector('[data-live=outcome][data-outcome=timeout]', { timeout: 15_000 });
  await page.waitForTimeout(1000);
  assert.equal(perform.length, perform8 + 1, 'one request, not retried');
  assert.equal(fake.calls.length, calls8);
  await shot(page, 'live-9-timeout');
  fake.controlMode('ok');

  // 9. the connection goes quiet: stale, then disconnected; control turns off
  fake.mute();
  await page.waitForSelector('[data-live=flag][data-status=stale]:not([hidden])', { timeout: 10_000 });
  assert.equal(await R(page, 'r.viewer.core._stateSrc.status'), 'stale');
  await shot(page, 'live-10-stale');
  await page.waitForSelector('[data-live=flag][data-status=disconnected]:not([hidden])', { timeout: 15_000 });
  await page.waitForSelector('[data-live=badge][hidden]', { state: 'attached' });
  assert.equal(await R(page, 'r.live.controlOn'), false, 'a disconnect turns control off');
  assert.match(await page.textContent('[data-live=notice]') ?? '', /connection was lost/);
  assert.equal(await page.locator('[data-live=brightness], [data-live=inspect-toggle]').count(), 0, 'the inspector offers no control any more');
  assert.equal(await viewerState(page, 'light.kitchen_spots'), 'on', 'the last states stay');
  await shot(page, 'live-11-disconnected');

  // 10. reconnect: a fresh snapshot (a change missed while away shows), control stays off
  fake.set('light.kitchen_spots', 'off');
  fake.mute(false);
  await waitStatus(page, 'live', 30_000);
  await waitViewerState(page, 'light.kitchen_spots', 'off');
  assert.equal(await page.isHidden('[data-live=flag]'), true);
  assert.match(await page.textContent('[data-live=status]') ?? '', /resynced/);
  const calls10 = fake.calls.length;
  await tapLamp(page, 'light.kitchen_spots');
  await page.waitForSelector('[data-live=inspect-entity]:has-text("light.kitchen_spots")');
  await page.waitForTimeout(500);
  assert.equal(fake.calls.length, calls10, 'no command after a reconnect without enabling again');
  await shot(page, 'live-12-resynced');

  // 11. switching to Simulated: control off, the stream closed, nothing sent
  await page.click('[data-live=enable]');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');
  const perform11 = perform.length, calls11 = fake.calls.length;
  await page.click('[data-source=simulated]');
  await page.waitForSelector('[data-sim=time]');
  assert.equal(await page.locator('[data-live=badge]').count(), 0);
  assert.equal(await R(page, 'r.viewer.core._stateSrc.status'), 'simulated');
  await page.click('[data-sim=lamps-on]');
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForTimeout(800);
  assert.equal(perform.length, perform11, 'Simulated sends nothing');
  assert.equal(fake.calls.length, calls11);
  for (let i = 0; i < 40 && fake.subscriptions > LIST; i++) await Bun.sleep(100);
  assert.equal(fake.subscriptions, LIST, 'the live stream is closed in Simulated');
  await shot(page, 'live-13-simulated');

  // 13. leaving Render: control off, the stream closed, the editing session as it was
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  await page.click('[data-live=enable]');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');
  const perform13 = perform.length;
  await page.click('.render-back');
  assert.equal(await page.locator('#render-stage').count(), 0);
  for (let i = 0; i < 40 && fake.subscriptions > LIST; i++) await Bun.sleep(100);
  assert.equal(fake.subscriptions, LIST, 'leaving Render closes the stream');
  assert(controlReqs.at(-1) === '/api/ha/control/disable', `control disabled on leaving: ${controlReqs.slice(-3)}`);
  assert.equal(perform.length, perform13);
  const left = await page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { text: ed.doc.toString(), dirty: ed.dirty, sel: JSON.stringify(ed.selection), undo: JSON.stringify(ed.history.undoStack) };
  });
  assert.deepEqual(left, before, 'leaving Render restores the editing session');
  await shot(page, 'live-15-left-render');

  // 14. a reload: control is off and nothing is sent or replayed
  await page.click('#render-button');
  await waitShown(page);
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  await page.click('[data-live=enable]');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');
  const perform14 = perform.length, calls14 = fake.calls.length;
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await page.click('#render-button');
  await waitShown(page);
  await page.waitForSelector('[data-source=live]:not([disabled])');
  await lookFromAbove(page);
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  assert.equal(await R(page, 'r.live.controlOn'), false, 'a reload is off again');
  await page.waitForSelector('[data-live=badge][hidden]', { state: 'attached' });
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForSelector('[data-live=inspect-entity]:has-text("light.living_room_ceiling")');
  await page.waitForTimeout(800);
  assert.equal(perform.length, perform14, 'a reload sends nothing');
  assert.equal(fake.calls.length, calls14);
  await shot(page, 'live-14-after-reload');

  // 15. a house switch closes Live and control
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  await page.click('[data-live=enable]');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString(), { ...ed.source, label: 'example: live-copy' }); });
  await page.waitForSelector('[data-live=notice]:has-text("Another house")');
  assert.equal(await R(page, 'r.source'), 'simulated');
  assert.equal(await page.locator('[data-live=badge]').count(), 0);

  // the stream and the page never carry the token
  const html = await page.content();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  const stream = await page.evaluate(async () => {
    const c = new AbortController(), r = await fetch('/api/ha/live?house=live&entities=light.kitchen_spots', { signal: c.signal });
    const rd = r.body!.getReader(); let t = '';
    const end = Date.now() + 1500;
    while (Date.now() < end) { const x = await Promise.race([rd.read(), new Promise<any>((res) => setTimeout(() => res({ done: true }), 300))]); if (x.done) { if (t.includes('snapshot')) break; continue; } t += new TextDecoder().decode(x.value); }
    c.abort();
    return t;
  });
  assert.match(stream, /snapshot/);
  for (const [what, text] of [['page', html], ['storage', stored], ['stream', stream]]) assert(!text.includes(FAKE_TOKEN), `no token in the ${what}`);
  assert.deepEqual(leaks, [], 'no token in any API answer');

  // 16. solar panels: what their sensor says, against a clear sky at this moment; nothing while it has no value
  const roof = await context.newPage();
  roof.on('pageerror', (e) => errors.push(e.message));
  await roof.goto(`${url}?example=solar&view=floor`);
  await roof.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await roof.click('#render-button');
  await waitShown(roof);
  await roof.click('[data-source=live]');
  await waitStatus(roof, 'live');
  await roof.waitForSelector('[data-live=solar]:not([hidden])');
  assert.match(await roof.textContent('[data-live=solar]') ?? '', /^Solar panels: making 1\.9 kW\. A clear sky would give about [23]\.\d kW here now \(modelled\)\.$/);
  await shot(roof, 'live-16-solar');
  fake.push('sensor.solar_power', 'unavailable', { unit_of_measurement: 'kW' });
  await roof.waitForSelector('[data-live=solar]', { state: 'hidden' });
  await roof.close();

  assert.deepEqual(errors, []);
  console.log(`live browser check passed; ${fake.calls.length} commands reached the fake; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
