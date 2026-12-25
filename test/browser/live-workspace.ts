// The Live workspace (#239) in Chrome, against fake Home Assistants only:
//   bun test/browser/live-workspace.ts   (installed Chrome or CHROME_PATH; LIVE_SHOTS=<dir> keeps the screenshots)
// The four states and their names in one status element; a disconnect with taps in between (no service call,
// none after the reconnect); playback with nothing to press, and back to Observing; another instance and a
// house switch while controls are on; back to the unsaved work; a reload; the same at 390 px.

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
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'live-workspace-config-'));
process.env.HOME_STUDIO_HA_HEARTBEAT_MS = '400';
const shots = process.env.LIVE_SHOTS ?? join(import.meta.dir, '../../out/live-workspace-shots');
mkdirSync(shots, { recursive: true });

const { serveEditor, track } = await import('./guard.ts');
const fixture = join(import.meta.dir, '../fixtures/live');
const fake = track(startFakeHa(FAKE_TOKEN, { live: true, full: true }));
const other = track(startFakeHa(FAKE_TOKEN, { live: true }));          // no get_config: it has no name
saveConfig({ url: fake.url, token: FAKE_TOKEN });
const server = serveEditor(() => new Map([['live', fixture], ['live-copy', fixture]]), 0, true, undefined, false);
const url = server.url.toString();

const R = (page: Page, f: string) => page.evaluate(`(() => { const r = window.studio.render; return ${f}; })()`) as Promise<any>;
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
async function shot(page: Page, name: string): Promise<void> {
  await frames(page, 4);
  await Bun.write(join(shots, name + '.png'), await page.screenshot());
}
const state = (page: Page) => page.evaluate(() => {
  const el = document.querySelector<HTMLElement>('.render-state')!;
  const r = el.getBoundingClientRect();
  return { count: document.querySelectorAll('.render-state').length, mode: el.dataset.mode, name: el.querySelector('[data-state=name]')!.textContent,
    instance: el.querySelector<HTMLElement>('[data-state=instance]')!.textContent, fresh: el.querySelector('[data-state=fresh]')!.textContent,
    border: getComputedStyle(el).borderTopStyle, mark: el.querySelector('.mark')!.textContent, top: Math.round(r.top), left: r.left, right: r.right };
});
const waitMode = (page: Page, mode: string) => page.waitForSelector(`.render-state[data-mode=${mode}]`, { timeout: 30_000 });
const waitStatus = (page: Page, s: string) => page.waitForSelector(`[data-live=status][data-status="${s}"]`, { timeout: 30_000 });
const waitFresh = (page: Page, re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('[data-state=fresh]')?.textContent ?? ''), re.source, { timeout: 30_000 });

async function waitShown(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 60_000 });
  await frames(page, 6);
}
async function lookFromAbove(page: Page): Promise<void> {
  await page.click('.render-floors [data-floor=ground]');
  await page.evaluate(() => { const v = (window as any).studio.render.viewer; const c = v.getCamera(); v.setCamera({ polar: 30, distance: c.distance * 1.1 }); });
  await frames(page, 10);
}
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
async function enableControl(page: Page, address = fake.url): Promise<void> {
  await page.click('[data-live=enable]:not([disabled])');
  await page.fill('[data-live=confirm]', address);
  await page.click('[data-live=confirm-enable]');
  await waitMode(page, 'controls');
}
/** what a tap would do if it got through: the adapter itself must refuse */
const force = (page: Page) => R(page, `r.live.adapter.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.living_room_ceiling' } })`);
const session = (page: Page) => page.evaluate(() => {
  const { ed } = (window as any).studio;
  return { text: ed.doc.toString(), dirty: ed.dirty, sel: JSON.stringify(ed.selection), undo: JSON.stringify(ed.history.undoStack), floor: ed.vp.floor, view: ed.vp.mode };
});

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); fake.stop(); other.stop(); throw e; });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|404|501|502|503)/.test(m.text())) errors.push(m.text()); });
  const perform: string[] = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/ha/control/perform') perform.push(r.postData() ?? ''); });

  await page.goto(`${url}?example=live&view=floor`);
  await page.waitForFunction(() => (window as any).studio?.ed.doc, null, { timeout: 60_000 });
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.edit((d: any) => d.set(['house'], ed.raw.house + ' (draft)'));
    ed.select(ed.selectionFrom({ src: 'ground.walls[0]' }));
  });
  const before = await session(page);
  assert.equal(before.dirty, true);

  // 1. Simulated
  await page.click('#render-button');
  await waitShown(page);
  await page.waitForSelector('[data-source=live]:not([disabled])');
  await lookFromAbove(page);
  const sim = await state(page);
  assert.deepEqual([sim.count, sim.mode, sim.name, sim.border], [1, 'simulated', 'Simulated', 'dashed']);
  assert.match(sim.fresh ?? '', /no Home Assistant/);
  await shot(page, '1-simulated');

  // 2. Observing: entering Live
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  await page.waitForFunction(() => document.querySelector('[data-state=instance]')?.textContent === 'Example home');
  await waitFresh(page, /^updated \d+ s ago$/);
  const obs = await state(page);
  assert.deepEqual([obs.count, obs.mode, obs.name, obs.border, obs.top], [1, 'observing', 'Observing', 'solid', sim.top]);
  assert.equal(await page.isHidden('[data-live=badge]'), true);
  await waitFresh(page, /^updated ([1-9]\d*) s ago$/);             // it ticks
  await shot(page, '2-observing');

  // 3. Controls enabled
  await enableControl(page);
  const con = await state(page);
  assert.deepEqual([con.name, con.border, con.top], ['Controls enabled', 'double', sim.top]);
  assert.equal(new Set([sim.mark, obs.mark, con.mark]).size, 3, 'a mark of its own, not only a colour');
  assert.match(await page.textContent('[data-live=badge]') ?? '', /Control on/);
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForSelector('[data-live=outcome][data-outcome=done]');
  assert.equal(fake.calls.length, 1);
  await shot(page, '3-controls');

  // 4. the connection drops with controls on; taps while it is down are neither sent nor kept
  fake.mute();
  await waitFresh(page, /stale/);
  await shot(page, '4-stale');
  await tapLamp(page, 'light.living_room_ceiling');
  assert.equal(await force(page), 'denied');
  await waitMode(page, 'observing');
  await waitFresh(page, /reconnecting/);
  await tapLamp(page, 'light.living_room_ceiling');
  assert.equal(await force(page), 'denied');
  assert.equal(await page.locator('[data-live=inspect-toggle]').count(), 0);
  await shot(page, '5-reconnecting');
  fake.mute(false);
  await waitStatus(page, 'live');
  await waitFresh(page, /^updated/);
  await page.waitForTimeout(1000);
  assert.equal((await state(page)).mode, 'observing', 'controls stay off after a reconnect');
  assert.deepEqual([fake.calls.length, perform.length], [1, 1], 'nothing was sent or replayed');

  // 5. Historical: control off, nothing to press; back to live is Observing
  await enableControl(page);
  await page.click('[data-live=history]');
  await waitMode(page, 'historical');
  const past = await state(page);
  assert.deepEqual([past.name, past.border, past.top], ['Historical', 'dotted', sim.top]);
  assert.match(past.fresh ?? '', /^showing \d{4}-\d\d-\d\d /);
  assert.equal(await R(page, 'r.live.controlOn'), false);
  assert.equal(await page.isHidden('[data-live=badge]'), true);
  assert.equal(await page.locator('[data-live=enable]').count(), 0);
  await page.locator('[data-history=time]').evaluate((el: HTMLInputElement) => { el.value = '0'; el.dispatchEvent(new Event('input')); });
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._hass.states['light.living_room_ceiling']?.state === 'off');
  assert.notEqual((await state(page)).fresh, past.fresh);
  // the sun of that instant, with the attributes the viewer lights by (history has none)
  assert(Number.isFinite(await R(page, `r.viewer.core._hass.states['sun.sun']?.attributes?.elevation`)), 'the replayed sun has an elevation');
  await tapLamp(page, 'light.living_room_ceiling');
  await page.waitForSelector('[data-live=inspect]:not([hidden])');
  assert.match(await page.textContent('[data-live=inspect]') ?? '', /nothing can be pressed/);
  assert.equal(await page.locator('[data-live=inspect] button:not([data-live=inspect-close], [data-why=ask]), [data-live=inspect] input').count(), 0);
  assert.equal(await force(page), 'denied');
  await shot(page, '6-historical');
  await page.click('[data-history=next]');
  await page.click('[data-history=prev]');
  await page.click('[data-history=back]');
  await waitMode(page, 'observing');
  await page.waitForFunction((s) => (window as any).studio.render.viewer.core._hass.states['light.living_room_ceiling']?.state === s, fake.state('light.living_room_ceiling').state);
  assert.equal(await page.locator('[data-history=time]').count(), 0);
  assert.deepEqual([fake.calls.length, perform.length], [1, 1]);

  // 6. the settings now point at another instance while controls are on
  await enableControl(page);
  await page.evaluate(async (body) => { await fetch('/api/ha/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body }); }, JSON.stringify({ url: other.url, token: FAKE_TOKEN }));
  await waitMode(page, 'observing');
  await page.waitForFunction((host) => document.querySelector('[data-state=instance]')?.textContent === host, new URL(other.url).host);
  await waitStatus(page, 'live');
  assert.equal(await force(page), 'denied');
  assert.equal(await R(page, 'r.live.instance'), other.url);
  assert.deepEqual([fake.calls.length, other.calls.length, perform.length], [1, 0, 1]);
  await shot(page, '7-other-instance');

  // 7. the house is loaded again, then another house, with controls on
  await enableControl(page, other.url);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString(), { ...ed.source }, { dirty: true }); });
  await waitMode(page, 'observing');
  await waitStatus(page, 'live');
  await enableControl(page, other.url);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString(), { ...ed.source, label: 'example: live-copy' }); });
  await waitMode(page, 'simulated');
  assert.equal(await page.locator('[data-live=badge]').count(), 0);
  assert.deepEqual([fake.calls.length, other.calls.length], [1, 0]);

  // 8. a fresh session: unsaved work, Live, controls, playback, and back to exactly that
  await page.click('.render-back');
  await page.reload();
  await page.waitForFunction(() => (window as any).studio?.ed.doc, null, { timeout: 60_000 });
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.edit((d: any) => d.set(['house'], ed.raw.house + ' (again)'));
    ed.select(ed.selectionFrom({ src: 'ground.walls[1]' }));
  });
  const mine = await session(page);
  await page.click('#render-button');
  await waitShown(page);
  await page.waitForSelector('[data-source=live]:not([disabled])');
  assert.equal((await state(page)).mode, 'simulated', 'a reload starts Simulated');
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  assert.equal((await state(page)).mode, 'observing');
  await enableControl(page, other.url);
  await page.click('[data-live=history]');
  // the second fake has no history: it says so and stays Observing with controls off
  await page.waitForSelector('[data-live=notice]:has-text("No history")');
  assert.equal((await state(page)).mode, 'observing');
  await enableControl(page, other.url);
  await page.click('.render-back');
  assert.deepEqual(await session(page), mine, 'the unsaved draft, selection, floor, view and undo history are untouched');
  await page.click('#render-button');
  await waitShown(page);
  await page.waitForSelector('[data-source=live]:not([disabled])');
  await page.click('[data-source=live]');
  await waitStatus(page, 'live');
  assert.equal((await state(page)).mode, 'observing', 'leaving Render turned control off');
  await page.click('.render-back');

  // 9. a phone's width
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(`${url}?example=live&view=floor`);
  await phone.waitForFunction(() => (window as any).studio?.ed.doc, null, { timeout: 60_000 });
  await phone.click('#render-button');
  await waitShown(phone);
  await phone.waitForSelector('[data-source=live]:not([disabled])');
  const fits = async (name: string) => {
    const s = await state(phone);
    assert(s.left >= 0 && s.right <= 390, `${name}: the status fits (${s.left}..${s.right})`);
    const clear = await phone.evaluate(() => {
      const a = document.querySelector('.render-state')!.getBoundingClientRect();
      return [...document.querySelectorAll('.render-floors, .render-panel, #views')].every((x) => { const b = x.getBoundingClientRect(); return b.bottom <= a.top || b.top >= a.bottom || b.right <= a.left || b.left >= a.right; });
    });
    assert(clear, `${name}: nothing overlaps the status`);
    await shot(phone, name);
  };
  await fits('8-phone-simulated');
  await phone.click('[data-source=live]');
  await waitStatus(phone, 'live');
  await phone.waitForFunction(() => document.querySelector('[data-state=instance]')?.textContent === 'Example home');
  await fits('9-phone-observing');
  await enableControl(phone);
  await fits('10-phone-controls');
  await phone.click('[data-live=history]');
  await waitMode(phone, 'historical');
  await fits('11-phone-historical');
  await phone.click('[data-history=back]');
  await waitMode(phone, 'observing');
  assert.deepEqual([fake.calls.length, other.calls.length], [1, 0]);

  assert.deepEqual(errors, []);
  console.log(`live workspace browser check passed; screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
  fake.stop();
  other.stop();
}
process.exit(0);
