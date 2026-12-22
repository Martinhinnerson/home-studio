// L1 live floor plan in the card, on preview/preview.html with its fake hass: bun test/browser/liveplan.ts
// (installed Chrome; sibling integration checkout). The public small-villa example, with its upstairs bedroom door
// bound to a contact sensor. On a phone: find the open upstairs door, show it in 3D with the door selected, come
// back to the same floor; live changes, an unavailable reading, a dropped connection and the keyboard. On a desktop:
// the opt-in toggle sends one command and shows what came back, and nothing is sent without a live connection.
// Screenshots go to KEEP_PNG (a folder) or a temporary folder. No Home Assistant instance is contacted.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
import type { Page } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(170000);
stepTimeout(45000);
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'liveplan-'));
mkdirSync(shots, { recursive: true });
const tails = ['ha-home-studio', 'ha-house3d'].map((repo) => repo + '/custom_components/home_studio/frontend');
const frontend = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(import.meta.dir, '../../..', t), join(homedir(), 'Projects', t)])]
  .find((d) => d && existsSync(join(d, 'home-studio-liveplan.js')));
if (!frontend) { console.log('liveplan: skipped, ha-home-studio checkout not found (set HOME_STUDIO_FRONTEND)'); process.exit(0); }
const preview = join(frontend, '../../../preview/preview.html');
if (!existsSync(preview)) { console.log('liveplan: skipped, preview/preview.html not found'); process.exit(0); }
const fx = await viewerFixture('small-villa');
const twin: any = JSON.parse(JSON.stringify(fx.twin));
twin.elements.find((e: any) => e.id === 'door:bedroom-door').entity = 'binary_sensor.bedroom_door';
const server = track(Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
  const path = new URL(req.url).pathname;
  if (path === '/') return new Response(Bun.file(preview), { headers: { 'content-type': 'text/html' } });
  if (path === '/house.glb') return new Response(new Blob([fx.glb as BlobPart]));
  if (path === '/twin.json') return Response.json(twin);
  const f = Bun.file(join(frontend, path));
  return f.size ? new Response(f) : new Response('not found', { status: 404 });
} }));

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
async function open(size: { width: number; height: number }, query: string, touch = false): Promise<Page> {
  const page = await (await browser.newContext({ viewport: size, hasTouch: touch, isMobile: touch })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1:') ? r.continue() : r.abort()));
  await page.addInitScript(() => localStorage.setItem('home-studio:render-graphics', 'Low'));
  await page.goto(server.url.toString() + '?quality=low&' + query);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)?._plan?.open, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  return page;
}
const ev = <T>(page: Page, f: string): Promise<T> => page.evaluate(`(() => { const card = document.querySelector('home-studio-card'), R = card.shadowRoot, P = card._plan; ${f} })()`) as Promise<T>;
const T = (id: string) => `home-studio-card .h3lp .lp-t[data-id="${id}"]`;
const DOOR = 'door:bedroom-door';

try {
  // ---------------------------------------------------------------- phone
  const page = await open({ width: 390, height: 844 }, 'plan=openings&floor=ground', true);
  assert.equal(await ev(page, 'return P.floor'), 'ground');
  assert.equal(await ev(page, `return R.querySelector('.h3lp').classList.contains('narrow')`), true, 'the phone layout');
  assert.equal(await ev(page, `return R.querySelector('.lp-tabs button[aria-checked="true"]').dataset.layer`), 'openings');
  assert.equal(await ev(page, `return R.querySelectorAll('.lp-tabs button[aria-checked="true"]').length`), 1, 'one overlay at a time');
  // the upper floor's thumbnail says there is one thing to look at
  assert.equal(await ev(page, `return R.querySelector('.lp-th[data-floor="upper"] .b')?.textContent`), '1');
  await page.screenshot({ path: join(shots, 'liveplan-1-phone-ground.png') });
  await page.locator('home-studio-card .lp-th[data-floor="upper"]').tap();
  assert.equal(await ev(page, 'return P.floor'), 'upper');
  const door = page.locator(T(DOOR));
  assert.equal(await door.getAttribute('data-tone'), 'active');
  assert.match((await door.getAttribute('aria-label'))!, /Bedroom door: open/);
  const box = (await door.boundingBox())!;
  assert.ok(box.width >= 44 && box.height >= 44, `targets at least 44 px (${box.width}x${box.height})`);
  const sizes = await ev<number[]>(page, `return [...R.querySelectorAll('.lp-t, .lp-tabs button, .lp-th, .lp-x')].map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height))`);
  assert.ok(sizes.every((s) => s >= 43.5), 'every control at least 44 px: ' + sizes.join(','));
  await page.screenshot({ path: join(shots, 'liveplan-2-phone-upper.png') });
  await door.tap();
  assert.match((await ev<string>(page, `return R.querySelector('.lp-sheet').textContent`)), /Bedroom door[\s\S]*open[\s\S]*since 12 min ago/);
  await page.screenshot({ path: join(shots, 'liveplan-3-phone-selected.png') });

  // to 3D with the door selected, then back to the same floor
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)._info?.els, null, { timeout: 30000 });
  await page.locator('home-studio-card .lp-sheet button[data-a="show3d"]').tap();
  assert.equal(await ev(page, 'return P.open'), false);
  assert.equal(await ev(page, 'return card._floor'), 'upper', '3D on the door\'s floor');
  assert.equal(await ev(page, 'return card._info.sel && card._info.sel.id'), DOOR, 'the same door selected in 3D');
  assert.equal(await ev(page, 'return card._paused'), false, 'the 3D view runs again');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(shots, 'liveplan-4-phone-3d.png') });
  // the user looks at the ground floor in 3D, then returns: the plan is back on the upper floor, door selected
  await ev(page, `card._setFloor('ground')`);
  await page.locator('home-studio-card .h3lp-ret').tap();
  assert.equal(await ev(page, 'return P.open'), true);
  assert.equal(await ev(page, 'return P.floor'), 'upper');
  assert.equal(await page.locator(T(DOOR)).getAttribute('aria-pressed'), 'true');
  assert.equal(await ev(page, 'return card._paused'), true, 'the 3D view is paused under the plan');

  // live changes: closed, then unreadable (never shown as closed)
  await ev(page, `window.__setState('binary_sensor.bedroom_door', 'off')`);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.lp-t[data-id="door:bedroom-door"]')?.dataset.tone === 'quiet');
  assert.equal(await ev(page, `return R.querySelector('.lp-th[data-floor="upper"] .b')`), null);
  await ev(page, `window.__setState('binary_sensor.bedroom_door', 'unavailable')`);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.lp-t[data-id="door:bedroom-door"]')?.dataset.tone === 'unknown');
  assert.match((await page.locator(T(DOOR)).getAttribute('aria-label'))!, /unavailable/);
  assert.match(await ev<string>(page, `return R.querySelector('.lp-sheet').textContent`), /unavailable[\s\S]*not shown as off or closed/);
  assert.equal(await ev(page, `return R.querySelector('.lp-th[data-floor="upper"] .b')?.textContent`), '1', 'an unreadable door still needs a look');
  await page.screenshot({ path: join(shots, 'liveplan-5-phone-unavailable.png') });
  // the connection drops: said so, readings marked
  await ev(page, `window.__conn.dispatchEvent(new Event('disconnected'))`);
  await page.waitForFunction(() => !!(document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.lp-off'));
  await page.screenshot({ path: join(shots, 'liveplan-6-phone-offline.png') });
  await ev(page, `window.__conn.dispatchEvent(new Event('ready'))`);
  await page.waitForFunction(() => !(document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.lp-off'));

  // keyboard: arrows switch the overlay; arrows move between targets, Enter selects, Escape deselects then closes
  await page.locator('home-studio-card .lp-tabs button[data-layer="openings"]').focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await ev(page, 'return P.layer'), 'lights');
  const first = await ev<string>(page, `return R.querySelector('.lp-t[tabindex="0"]').dataset.id`);
  await page.locator(T(first)).focus();
  await page.keyboard.press('ArrowRight');
  let moved = await ev<string>(page, 'return R.activeElement && R.activeElement.dataset.id');
  if (moved === first) { await page.keyboard.press('ArrowLeft'); moved = await ev<string>(page, 'return R.activeElement && R.activeElement.dataset.id'); }
  assert.ok(moved && moved !== first, 'an arrow moves to another target: ' + moved);
  await page.keyboard.press('Enter');
  assert.equal(await ev(page, 'return P.selId'), moved);
  await page.keyboard.press('Escape');
  assert.equal(await ev(page, 'return P.selId'), null);
  assert.equal(await ev(page, 'return P.open'), true);
  await page.locator('home-studio-card .lp-tabs button[data-layer="lights"]').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await ev(page, 'return P.layer'), 'climate');
  await page.keyboard.press('PageDown');
  assert.equal(await ev(page, 'return P.floor'), 'ground');
  await page.screenshot({ path: join(shots, 'liveplan-7-phone-climate.png') });
  await page.keyboard.press('Escape');
  assert.equal(await ev(page, 'return P.open'), false);
  assert.deepEqual(await ev(page, 'return window.__calls'), [], 'looking never operates anything');
  await page.context().close();

  // ---------------------------------------------------------------- desktop, control opted in
  const d = await open({ width: 1280, height: 800 }, 'plan=lights&floor=ground&planctl=on');
  assert.equal(await ev(d, `return R.querySelector('.h3lp').classList.contains('narrow')`), false);
  const on = await ev<string>(d, `return [...R.querySelectorAll('.lp-t[data-tone="active"]')].map((b) => b.dataset.entity)[0]`);
  assert.ok(on && on.startsWith('light.'), 'a lamp that is on');
  const unk = await ev<string[]>(d, `return [...R.querySelectorAll('.lp-t[data-tone="unknown"]')].map((b) => b.dataset.entity)`);
  assert.ok(unk.length >= 1, 'the unavailable lamp shows as unknown');
  await d.screenshot({ path: join(shots, 'liveplan-8-desktop-lights.png') });
  await d.locator(`home-studio-card .lp-t[data-entity="${on}"]`).click();
  await d.locator('home-studio-card .lp-sheet button[data-a="control"]').click();
  await d.waitForFunction(() => /Confirmed: off/.test((document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.lp-sheet')?.textContent || ''));
  assert.deepEqual(await ev(d, 'return window.__calls'), [['light', 'toggle', { entity_id: on }]], 'one command, as sent');
  await d.screenshot({ path: join(shots, 'liveplan-9-desktop-confirmed.png') });
  // no live connection: the toggle is off and a click sends nothing, now or later
  await ev(d, `window.__conn.dispatchEvent(new Event('disconnected'))`);
  await d.waitForFunction(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.lp-sheet button[data-a="control"]')?.disabled === true);
  await ev(d, `R.querySelector('.lp-sheet button[data-a="control"]').click()`);
  await ev(d, `window.__conn.dispatchEvent(new Event('ready'))`);
  await d.waitForTimeout(400);
  assert.equal((await ev<any[]>(d, 'return window.__calls')).length, 1, 'nothing queued or replayed after reconnecting');
  await d.screenshot({ path: join(shots, 'liveplan-10-desktop-reconnected.png') });
  assert.deepEqual(errors.filter((e) => !/WebGL|GPU|swiftshader|404|Failed to load resource/i.test(e)), []);
  console.log('liveplan passed; screenshots in', shots);
} finally { await browser.close(); server.stop(true); }
