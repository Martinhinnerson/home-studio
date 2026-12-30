// Switching things in Live's picture (#836), in Chrome, against the fake Home Assistant only:
//   bun test/browser/live-tap.ts   (installed Chrome or CHROME_PATH; LIVE_SHOTS=<dir> keeps the screenshots)
// Simulated: a click on a lamp or a TV, with or without an entity, changes the picture and never the house file.
// Home Assistant: observing sends nothing and says so with the way to switch control on; then lamps, the TV and
// a switch are switched; a thing with no entity says it is not linked. A finger on a phone.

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
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'live-tap-config-'));
const shots = process.env.LIVE_SHOTS ?? join(import.meta.dir, '../../out/live-tap-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const fake = track(startFakeHa(FAKE_TOKEN, { live: true }));
for (const [id, s] of [['light.ceiling', 'off'], ['media_player.tv', 'off'], ['switch.plug', 'off'], ['binary_sensor.front_door', 'off'], ['cover.blind', 'open']]) {
  fake.push(id!, s!, id === 'cover.blind' ? { current_position: 100 } : {});
}
const server = serveEditor(() => new Map([['live-tap', join(import.meta.dir, '../fixtures/live-tap')]]), 0, true, undefined, false);
const url = server.url.toString();
const LAMP = 'light.ceiling', TV = 'media_player.tv', PLUG = 'switch.plug', DOOR = 'binary_sensor.front_door';

const R = (page: Page, f: string) => page.evaluate(`(() => { const r = window.studio.render; return ${f}; })()`) as Promise<any>;
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<void> { await frames(page, 6); await Bun.write(join(shots, name + '.png'), await page.screenshot()); }
const canvasShot = async (page: Page) => { await frames(page, 8); return page.locator('.render-canvas canvas').first().screenshot(); };
/** The share of pixels that differ. */
const differ = (page: Page, a: Buffer, b: Buffer) => page.evaluate(async ([a, b]) => {
  const img = async (s: string) => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
  const [x, y] = await Promise.all([img(a!), img(b!)]);
  const g = new OffscreenCanvas(x.width, x.height).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(x, 0, 0); const p = g.getImageData(0, 0, x.width, x.height).data;
  g.clearRect(0, 0, x.width, x.height); g.drawImage(y, 0, 0); const q = g.getImageData(0, 0, x.width, x.height).data;
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i]! - q[i]!) + Math.abs(p[i + 1]! - q[i + 1]!) + Math.abs(p[i + 2]! - q[i + 2]!) > 24) n++;
  return n / (p.length / 4);
}, [a.toString('base64'), b.toString('base64')]);

async function waitShown(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 90_000 });
  // the ground floor from above, everything in sight
  await page.click('.render-floors [data-floor=ground]');
  await page.evaluate(() => { const v = (window as any).studio.render.viewer; const c = v.getCamera(); v.setCamera({ ...c, pitch: 80, yaw: 0 }); });
  await frames(page, 30);
}

/** Where a thing is on the screen: a lamp's light, a device, a door or a covering. */
const at = (page: Page, what: string) => page.evaluate((what) => {
  const k = (window as any).studio.render.viewer.core, sim = what.startsWith('door:') ? null : what;
  const node = sim ? (k._devices.find((d: any) => d.entity === sim)?.node ?? k._lamps[sim]?.parts[0].lights[0])
    : k._doors.find((d: any) => d.name.toLowerCase().includes(what.slice(5)))?.node;
  if (!node) return null;
  node.updateWorldMatrix(true, true);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  node.traverse((m: any) => {
    if (!m.isMesh && !m.isLight) return;
    const p = m.position.clone();
    if (m.isMesh) { m.geometry.computeBoundingSphere(); p.copy(m.geometry.boundingSphere.center); m.localToWorld(p); } else m.getWorldPosition(p);
    for (const [i, v] of [p.x, p.y, p.z].entries()) { min[i] = Math.min(min[i]!, v); max[i] = Math.max(max[i]!, v); }
  });
  const v = k._camera.position.clone().set((min[0]! + max[0]!) / 2, max[1]!, (min[2]! + max[2]!) / 2).project(k._camera);
  const r = k._renderer.domElement.getBoundingClientRect();
  return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
}, what);
async function click(page: Page, what: string, dx = 0, touch = false): Promise<void> {
  const p = await at(page, what);
  assert(p, `${what} is in the view`);
  if (touch) await page.touchscreen.tap(p.x + dx, p.y); else await page.mouse.click(p.x + dx, p.y);
}
const state = (page: Page, id: string) => R(page, `r.viewer.core._hass.states[${JSON.stringify(id)}]?.state ?? null`);
const waitState = (page: Page, id: string, s: string) => page.waitForFunction(([id, s]) =>
  (window as any).studio.render.viewer?.core?._hass?.states?.[id!]?.state === s, [id, s], { timeout: 15_000 });
/** The made-up entity of an unlinked thing. */
const simId = (page: Page, part: string) => R(page, `Object.keys(r.sim.snapshot()).find((id) => id.includes('home_studio_sim_') && id.includes(${JSON.stringify(part)}))`);
/** Click, and both the state and the picture change. */
async function switches(page: Page, id: string, to: string, name: string): Promise<void> {
  const before = await canvasShot(page);
  await click(page, id);
  await waitState(page, id, to);
  await frames(page, 40);                          // lamps and screens fade in
  let d = await differ(page, before, await canvasShot(page));
  // a small lamp takes longer on a busy machine: until it is seen, at most 20 times more
  for (let i = 0; i < 20 && d <= 0.0001; i++) { await frames(page, 20); d = await differ(page, before, await canvasShot(page)); }
  assert(d > 0.0001, `${name} changes the picture (${(d * 100).toFixed(3)} %)`);
  console.log(`  ${name}: ${to}, ${(d * 100).toFixed(2)} % of pixels`);
}
const editing = (page: Page) => page.evaluate(() => { const { ed } = (window as any).studio; return { text: ed.doc.toString(), dirty: ed.dirty, undo: ed.history.undoStack.length }; });

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); throw e; });
try {
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const perform: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/ha/control/perform') perform.push(r.postData() ?? ''); });
  await page.goto(`${url}?example=live-tap&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  const before = await editing(page);
  await page.click('#render-button');
  await waitShown(page);

  // 1. simulated: lamps and TVs, with and without an entity
  const lamp = await simId(page, 'reading_lamp'), tv = await simId(page, 'bedroom_tv');
  assert(lamp?.startsWith('light.') && tv?.startsWith('media_player.'), `unlinked things have made-up entities: ${lamp}, ${tv}`);
  await shot(page, '1440-1-sim-off');
  await switches(page, LAMP, 'on', 'a linked lamp');
  await switches(page, lamp, 'on', 'an unlinked lamp');
  await switches(page, TV, 'playing', 'a linked TV');
  await switches(page, tv, 'playing', 'an unlinked TV');
  await switches(page, PLUG, 'on', 'a switched machine');
  await shot(page, '1440-2-sim-on');
  assert(await page.isChecked(`[data-sim="lamp:${LAMP}"]`), 'the panel follows a click');
  await click(page, LAMP);
  await waitState(page, LAMP, 'off');
  assert(!(await page.isChecked(`[data-sim="lamp:${LAMP}"]`)));
  // a colour, a white and an effect from the panel (#964): the lamp comes on in it, and an effect is seen moving
  const pick = (sim: string, value: string) => page.selectOption(`[data-sim=${sim}]`, value);
  const lit = (id: string) => R(page, `[...r.viewer.core._lamps['${id}'].cur.c]`) as Promise<number[]>;
  await pick('light-lamp', LAMP);
  await pick('light-colour', 'colour');
  await page.fill('[data-sim=light-rgb]', '#ff0000');
  await waitState(page, LAMP, 'on');
  assert(await page.isChecked(`[data-sim="lamp:${LAMP}"]`), 'the box follows the colour');
  await page.waitForFunction((id) => { const c = (window as any).studio.render.viewer.core._lamps[id].cur.c; return c[0] > 0.5 && c[1] < 0.02 && c[2] < 0.02; }, LAMP);
  await shot(page, '1440-2b-red');
  await pick('light-colour', '2200');
  assert.equal(await page.isVisible('[data-sim=light-rgb]'), false);
  await page.waitForFunction((id) => (window as any).studio.render.viewer.core._lamps[id].cur.c[1] > 0.6, LAMP);
  await pick('light-effect', 'colorloop');
  const c0 = await lit(LAMP);
  await page.waitForFunction(([id, c]) => (window as any).studio.render.viewer.core._lamps[id as string].cur.c.some((v: number, i: number) => Math.abs(v - (c as number[])[i]!) > 0.2), [LAMP, c0] as const);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction((id) => { const l = (window as any).studio.render.viewer.core._lamps[id]; return l.cur.c === l.at.c && l.cur.i === l.at.i; }, LAMP);
  await page.emulateMedia({ reducedMotion: null });
  await page.evaluate((id) => { const s = (window as any).studio.render.sim; s.set(id, 'on', { ...s.state(id).attributes, effect: 'Aurora' }); }, LAMP);
  await page.waitForFunction((id) => document.querySelector(`[data-effect="${id}"]`)?.textContent === '✨ Aurora', LAMP);
  await pick('light-effect', '');
  await pick('light-colour', 'own');
  await page.waitForFunction((id) => !document.querySelector(`[data-effect="${id}"]`), LAMP);
  await click(page, LAMP);
  await waitState(page, LAMP, 'off');
  await click(page, 'door:front');
  await waitState(page, DOOR, 'on');
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._doors.find((d: any) => d.entity)?.cur > 0.9);
  const back = () => R(page, `r.viewer.core._doors.find((d) => !d.entity).to`);
  assert.equal(await back(), 0);
  await click(page, 'door:back');
  assert.equal(await back(), 1, 'a door with no contact opens in the picture');
  await click(page, 'door:back');
  assert.equal(await back(), 0);
  // the hand over a thing that can be switched; a box in the panel switches it too
  const p = (await at(page, tv))!;
  await page.mouse.move(p.x, p.y);
  assert.equal(await R(page, 'r.viewer.core._renderer.domElement.style.cursor'), 'pointer');
  await page.locator(`[data-sim="device:${tv}"]`).press('Space');
  await waitState(page, tv, 'off');
  // dry run is about sending: nothing is sent from the simulation, so it does not stop a click
  await page.evaluate(() => (window as any).studio.render.viewer.setDryRun(true));
  await click(page, LAMP);
  await waitState(page, LAMP, 'on');
  await page.evaluate(() => (window as any).studio.render.viewer.setDryRun(false));
  assert.deepEqual(await editing(page), before, 'switching never writes the house file');
  assert.deepEqual(perform, []);
  assert.equal(fake.calls.length, 0);

  // 2. Home Assistant, observing: a click says control is off, with the way to switch it on
  await page.click('[data-source=live]');
  await page.waitForSelector('[data-live=status][data-status=live]', { timeout: 15_000 });
  await waitState(page, LAMP, 'off');
  for (const id of [LAMP, TV]) {
    await click(page, id);
    await page.waitForSelector(`[data-live=inspect]:not([hidden]) [data-live=inspect-entity]:has-text("${id}")`);
    assert.match(await page.textContent('[data-live=inspect-observe]') ?? '', /Control is off/);
    assert(await page.isVisible('[data-live=inspect-enable]'));
    await page.click('[data-live=inspect-close]');
  }
  await click(page, lamp);                          // the same place: no entity in Home Assistant
  await page.waitForSelector('[data-live=inspect-unlinked]');
  await shot(page, '1440-3-unlinked');
  await page.click('[data-live=inspect-close]');
  await click(page, PLUG);                          // a switch is tapped like a lamp, and nothing goes while observing
  await page.waitForSelector(`[data-live=inspect-entity]:has-text("${PLUG}")`);
  await page.waitForTimeout(500);
  assert.equal(fake.calls.length, 0, 'nothing is sent while observing');
  assert.deepEqual(perform, []);
  await click(page, TV);
  await shot(page, '1440-4-observing');

  // 3. control on, through the same confirmation, which says that switches are included
  await page.click('[data-live=inspect-enable]');
  await page.waitForSelector('dialog[data-live=dialog][open]');
  assert.match(await page.textContent('[data-live=switches]') ?? '', /a switch can run a heater or a pump/);
  assert.match(await page.textContent('[data-live=others]') ?? '', /media_player\.tv[\s\S]*switch\.plug|switch\.plug[\s\S]*media_player\.tv/);
  assert(!(await page.textContent('dialog[data-live=dialog]'))!.includes('home_studio_sim_'), 'made-up entities are not offered');
  await shot(page, '1440-5-confirm');
  await page.fill('[data-live=confirm]', fake.url);
  await page.click('[data-live=confirm-enable]');
  await page.waitForSelector('[data-live=badge]:not([hidden])');
  await page.click('[data-live=inspect-toggle]:has-text("Turn on")');
  await waitState(page, TV, 'on');
  await page.waitForSelector('[data-live=inspect-toggle]:has-text("Turn off")');
  await shot(page, '1440-6-tv-on');
  await page.click('[data-live=inspect-close]');
  await click(page, PLUG);
  await waitState(page, PLUG, 'on');
  await click(page, LAMP);
  await waitState(page, LAMP, 'on');
  assert.deepEqual(fake.calls.map((c) => `${c.domain}.${c.service} ${Object.keys(c.data)} ${c.data.entity_id}`),
    [`media_player.turn_on entity_id ${TV}`, `switch.toggle entity_id ${PLUG}`, `light.toggle entity_id ${LAMP}`]);
  assert.deepEqual(await editing(page), before);

  // 4. a phone: a finger a little beside the lamp switches it
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  small.on('pageerror', (e) => errors.push(e.message));
  await small.goto(`${url}?example=live-tap&view=floor`);
  await small.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
  await small.evaluate(() => (window as any).studio.render.enter());
  await waitShown(small);
  const slim = await simId(small, 'reading_lamp');
  await click(small, slim, 14, true);
  await waitState(small, slim, 'on');
  await click(small, TV, 0, true);
  await waitState(small, TV, 'playing');
  await shot(small, '390-1-sim');
  await small.evaluate(() => (window as any).studio.render.setSource('live'));
  await small.waitForFunction(() => (window as any).studio.render.live?.statusWord === 'live');
  await frames(small, 20);
  await click(small, TV, 0, true);
  await small.waitForSelector('[data-live=inspect-enable]');
  assert(await small.locator('[data-live=inspect-enable]').evaluate((el) => {
    const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
  }), 'the button is in sight and nothing covers it');
  await shot(small, '390-2-observing');

  assert.deepEqual(errors, []);
  console.log(`live tap browser check passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
}
process.exit(0);
