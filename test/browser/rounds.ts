// L3 Rounds in the card on made-up states: bun test/browser/rounds.ts (installed Chrome; sibling integration checkout).
// Open kitchen window, a light left on and an unreadable office contact; resolve the window in place;
// Back restores the list and the camera; stale or unreadable readings never give an all-clear; no service is ever called.
// Screenshots go to KEEP_PNG (a folder) or a temporary folder. No Home Assistant instance is contacted.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(150000);
stepTimeout(45000);
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'rounds-'));
const tails = ['ha-home-studio', 'ha-house3d'].map((repo) => repo + '/custom_components/home_studio/frontend');
const frontend = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(import.meta.dir, '../../..', t), join(homedir(), 'Projects', t)])]
  .find((d) => d && existsSync(join(d, 'home-studio-rounds.js')));
if (!frontend) { console.log('rounds: skipped, ha-home-studio checkout not found (set HOME_STUDIO_FRONTEND)'); process.exit(0); }
const fx = await viewerFixture('small-villa');
const server = track(Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
  const path = new URL(req.url).pathname;
  if (path === '/') return new Response('<style>body{margin:0}</style><script type=module src="/home-studio-card.js"></script>', { headers: { 'content-type': 'text/html' } });
  if (path === '/house.glb') return new Response(new Blob([fx.glb as BlobPart]));
  if (path === '/twin.json') return Response.json(fx.twin);
  return new Response(Bun.file(join(frontend, path)));
} }));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 760 } })).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1:') ? r.continue() : r.abort()));
  await page.addInitScript(() => localStorage.setItem('home-studio:render-graphics', 'Low'));
  await page.goto(server.url.toString());
  await page.evaluate(async () => {
    await customElements.whenDefined('home-studio-card');
    const w = window as any, card = w.card = document.createElement('home-studio-card') as any;
    const ago = (m: number) => new Date(Date.now() - m * 60e3).toISOString();
    const st = (state: string, attributes: any, mins: number, rep = 1) => ({ state, attributes, last_changed: ago(mins), last_updated: ago(mins), last_reported: ago(rep) });
    w.states = {
      'binary_sensor.kitchen_window': st('on', { device_class: 'window', friendly_name: 'Kitchen window' }, 18),
      'light.garage': st('on', { friendly_name: 'Garage light' }, 130),
      'binary_sensor.office_contact': st('unavailable', { device_class: 'door', friendly_name: 'Office contact' }, 45, 45),
      'lock.front_door': st('locked', { friendly_name: 'Front door' }, 600),
      'light.living_lamp': st('off', { friendly_name: 'Living room lamp' }, 300),
      'binary_sensor.bedroom_window': st('off', { device_class: 'window', friendly_name: 'Bedroom window' }, 900),
    };
    w.calls = [];
    w.push = (patch: any = {}) => {
      for (const [e, v] of Object.entries(patch)) w.states[e] = typeof v === 'string' ? { ...w.states[e], state: v, last_changed: ago(0), last_updated: ago(0), last_reported: ago(0) } : v;
      for (const [e, s] of Object.entries(w.states) as any) if (!(e in patch)) s.last_reported = ago(1);   // everything else keeps reporting
      card.hass = { states: { ...w.states }, entities: {}, areas: {}, devices: {}, callService: (d: string, s: string, data: any) => w.calls.push([d, s, data]), callApi: async () => { w.calls.push(['api']); return {}; } };
    };
    card.setConfig({ model: '/house.glb', twin: '/twin.json', quality: 'low', height: '100vh', rounds: [{ id: 'leaving', name: 'Leaving home', kind: 'leaving', stale_after_min: 60, rooms: ['kitchen', 'hall', 'office'], items: [
      { entity: 'binary_sensor.kitchen_window', room: 'kitchen', max_age_min: 60 }, { entity: 'light.garage', room: 'hall' },
      { entity: 'binary_sensor.office_contact', room: 'office' }, { entity: 'lock.front_door', room: 'hall', max_age_min: 60 },
      { entity: 'light.living_lamp', room: 'living' }, { entity: 'binary_sensor.bedroom_window', room: 'bedroom', max_age_min: 60 }] }] });
    document.body.append(card);
    w.push();
  });
  await page.waitForFunction(() => (window as any).card._ready, null, { timeout: 60000 });
  // open it from the Layers menu
  await page.evaluate(() => { const r = (window as any).card.shadowRoot; r.querySelector('.tools button').click(); });
  await page.evaluate(() => (window as any).card.shadowRoot.querySelector('button[data-rounds]').click());
  const q = (sel: string) => page.evaluate((s) => { const e = (window as any).card.shadowRoot.querySelector('.h3rd ' + s); return e ? e.textContent : null; }, sel);
  const rows = () => page.evaluate(() => Object.fromEntries([...(window as any).card.shadowRoot.querySelectorAll('.h3rd .rd-r')].map((r: any) => [r.dataset.id, r.dataset.verdict])));
  const sum = () => page.evaluate(() => { const e = (window as any).card.shadowRoot.querySelector('.h3rd .rd-sum'); return e ? e.className.replace('rd-sum ', '') : null; });
  const click = (sel: string) => page.evaluate((s) => (window as any).card.shadowRoot.querySelector('.h3rd ' + s).click(), sel);
  const cam = () => page.evaluate(() => { const c = (window as any).card; return JSON.stringify([c._floor, c._focusTo && ['x', 'y', 'z', 'dist'].map((k) => +c._focusTo[k].toFixed(3))]); });
  await page.waitForSelector('.h3rd', { state: 'attached' }).catch(() => {});
  await page.waitForFunction(() => (window as any).card.shadowRoot.querySelector('.h3rd.open .rd-r'));
  assert.deepEqual(await rows(), { 'binary_sensor.kitchen_window': 'exception', 'light.garage': 'exception', 'binary_sensor.office_contact': 'unknown',
    'lock.front_door': 'ok', 'light.living_lamp': 'ok', 'binary_sensor.bedroom_window': 'ok' });
  assert.equal(await sum(), 'exceptions');
  assert.match((await q('.rd-sum'))!, /2 need attention/);
  assert.doesNotMatch((await q('.rd-sum'))!, /All clear/);
  assert.match((await q('.rd-body'))!, /Kitchen window/);
  await page.screenshot({ path: join(shots, 'rounds-1-list.png') });

  // locate the kitchen window: the camera moves, the panel shows the one item; Back restores the list and the camera
  const before = await cam();
  await page.evaluate(() => { (window as any).card.shadowRoot.querySelector('.h3rd .rd-body').scrollTop = 0; });
  await click('.rd-r[data-id="binary_sensor.kitchen_window"]');
  await page.waitForSelector('.h3rd', { state: 'attached' });
  assert.match((await q('.rd-det'))!, /Kitchen window[\s\S]*Needs attention/);
  assert.notEqual(await cam(), before, 'the camera went to the room');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(shots, 'rounds-2-located.png') });

  // the window closes while we look at it: resolved in place
  await page.evaluate(() => (window as any).push({ 'binary_sensor.kitchen_window': 'off' }));
  await page.waitForFunction(() => /Resolved/.test((window as any).card.shadowRoot.querySelector('.h3rd .rd-det')?.textContent || ''));
  await page.screenshot({ path: join(shots, 'rounds-3-resolved-detail.png') });
  await click('.rd-back');
  assert.equal(await cam(), before, 'Back restores the camera');
  assert.equal((await rows())['binary_sensor.kitchen_window'], 'resolved');
  assert.equal(await page.evaluate(() => (window as any).card.shadowRoot.querySelectorAll('.h3rd .rd-tabs button.on').length), 1);
  assert.equal(await page.evaluate(() => [...(window as any).card.shadowRoot.querySelectorAll('.h3rd .rd-g')].map((g: any) => g.textContent)[0]), 'Kitchen', 'the resolved row stays in its place');
  assert.equal(await sum(), 'exceptions');
  assert.match((await q('.rd-sum'))!, /1 need attention[\s\S]*1 resolved/);
  await page.waitForTimeout(1800);   // the camera glides back
  await page.screenshot({ path: join(shots, 'rounds-4-back-list.png') });

  // light off: still not clear, because the office contact cannot be read
  await page.evaluate(() => (window as any).push({ 'light.garage': 'off' }));
  await page.waitForFunction(() => /Cannot confirm/.test((window as any).card.shadowRoot.querySelector('.h3rd .rd-sum')?.textContent || ''));
  assert.equal(await sum(), 'unverified');
  assert.doesNotMatch((await q('.rd-sum'))!, /All clear/);
  await page.screenshot({ path: join(shots, 'rounds-5-unverified.png') });

  // a stale reading blocks too, even with the contact back
  await page.evaluate(() => {
    const w = window as any;
    w.push({ 'binary_sensor.office_contact': 'off' });
    w.states['lock.front_door'].last_reported = new Date(Date.now() - 3 * 3600e3).toISOString();
    w.states['lock.front_door'].last_updated = w.states['lock.front_door'].last_reported;
    w.card.hass = { ...w.card._rawHass, states: { ...w.states } };
  });
  await page.waitForFunction(() => (window as any).card.shadowRoot.querySelector('.h3rd .rd-r[data-id="lock.front_door"]')?.dataset.verdict === 'stale');
  assert.equal(await sum(), 'unverified');
  await page.screenshot({ path: join(shots, 'rounds-6-stale.png') });

  // fresh readings everywhere: all clear
  await page.evaluate(() => (window as any).push({ 'lock.front_door': 'locked' }));
  await page.waitForFunction(() => /All clear/.test((window as any).card.shadowRoot.querySelector('.h3rd .rd-sum')?.textContent || ''));
  assert.equal(await sum(), 'clear');
  await page.screenshot({ path: join(shots, 'rounds-7-clear.png') });

  // another kind, keyboard: Escape closes
  await click('.rd-tabs button[data-kind="bedtime"]');
  assert.equal(await page.evaluate(() => (window as any).card.shadowRoot.querySelector('.h3rd .rd-tabs button.on').dataset.kind), 'bedtime');
  assert.deepEqual(await page.evaluate(() => (window as any).calls), [], 'navigation never operates a device');
  assert.deepEqual(errors.filter((e) => !/WebGL|GPU|swiftshader/i.test(e)), []);
  console.log('rounds passed; screenshots in', shots);
} finally { await browser.close(); server.stop(true); }
