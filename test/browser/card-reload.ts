// The HA card takes a new house without a page reload (#663), and a failed load says why and tries again (#664):
// bun test/browser/card-reload.ts (installed Chrome or CHROME_PATH; the sibling ha-home-studio checkout's card on its
// preview/preview.html, with the viewer built from this checkout; skipped without the checkout).
// The house comes from the fake Home Assistant's Home Studio side (test/ha-fake.ts studio): published there, served at
// /home_studio_house/ and announced over its websocket's home_studio/house/subscribe, which the page reaches through a
// small connection of its own. No Home Assistant instance is contacted.
// 1. house.glb answers 503 first (at 960 px with a mouse): the card says "HTTP 503", tries again by itself and shows the house.
// 2. Publish the villa while the card is open: it shows the new build in place, camera, floor and layers kept, the URLs
//    carrying the version; Versions > Use (activate) brings the bungalow back the same way.
// 3. A new version whose house.glb is no model: the house on show stays; when Home Assistant reconnects it is tried
//    again and shown.
// 4. On a phone in Swedish: a file that is no house model is not retried by itself; becoming visible tries again, and
//    Försök igen (Retry) loads it.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track, type Page } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';

deadline(600000);
stepTimeout(90000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'card-reload-config-'));   // never the owner's settings

const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'card-reload-'));
mkdirSync(shots, { recursive: true });
const tails = ['ha-home-studio', 'ha-house3d'].map((repo) => repo + '/custom_components/home_studio/frontend');
const frontend = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(import.meta.dir, '../../..', t), join(homedir(), 'Projects', t)])]
  .find((d) => d && existsSync(join(d, 'home-studio-card.js')));
const preview = frontend && join(frontend, '../../../preview/preview.html');
if (!preview || !existsSync(preview)) { console.log('card-reload: skipped, ha-home-studio checkout or preview/preview.html not found'); process.exit(0); }

const viewerJs = builtViewer();
const [bungalow, villa] = await Promise.all([viewerFixture('bungalow'), viewerFixture('small-villa')]);
assert.notEqual(bungalow.twin.build!.id, villa.twin.build!.id);
// the bungalow has neighbours (#691), the villa none: the Layers menu's Neighbours item comes and goes with them
{
  const st = (bungalow.twin as any).site, [x0, y0, x1, y1] = st.plot ?? [-12, -10, 24, 22];
  st.geo = { lat: 59.32507, lon: 18.07078, north: 0, anchor: [0, 0] };
  st.context = [[x1 + 6, y0, 12, 9, 7], [x0 - 20, y0 + 4, 10, 14, 10], [x1 + 60, y1, 10, 8, 6]]
    .map(([x, y, w, d, h]) => ({ p: [[x, y], [x + w, y], [x + w, y + d], [x, y + d]], h }));
}

const fake = track(startFakeHa(FAKE_TOKEN, { live: true, studio: true }));
async function publish(fx: { glb: Uint8Array; twin: unknown }, glb: Uint8Array = fx.glb): Promise<string> {
  const form = new FormData();
  form.append('house.glb', new File([glb as BlobPart], 'house.glb'));
  form.append('twin.json', new File([JSON.stringify(fx.twin)], 'twin.json'));
  const r = await fetch(fake.url + '/api/home_studio/publish', { method: 'POST', headers: { authorization: `Bearer ${FAKE_TOKEN}` }, body: form });
  assert.equal(r.status, 200, await r.clone().text());
  return ((await r.json()) as { version: string }).version;
}

// what the next house.glb requests get instead of the file: an HTTP status, or 'bad' (no glTF)
const faults: (number | 'bad')[] = [];
const glbAsked: string[] = [];
const js = { headers: { 'content-type': 'text/javascript' } };
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const u = new URL(req.url), p = decodeURIComponent(u.pathname);
    if (p === '/card') return new Response(Bun.file(preview!), { headers: { 'content-type': 'text/html' } });
    if (p === '/vendor/house-viewer.js') {   // the card with the viewer built from this checkout
      const t = await Bun.file(viewerJs).text();
      return new Response(t.replace(/"three(\/examples\/jsm\/[^"]+)?"/g, (_m, sub) => '"./' + (sub ? sub.split('/').pop() : 'three.module.min.js') + '"'), js);
    }
    if (p === '/house.glb' || p === '/twin.json') {   // the card's ./house.glb: the fake integration's active version
      if (p === '/house.glb') {
        glbAsked.push(u.search);
        const f = faults.shift();
        if (f === 'bad') return new Response('<html>not a model</html>');
        if (f) return new Response('restarting', { status: f });
      }
      return fetch(fake.url + '/home_studio_house' + p);
    }
    if (!p.includes('..')) { const f = Bun.file(join(frontend!, p)); if (f.size) return new Response(f); }
    return new Response('not found', { status: 404 });
  },
}));

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
// the expected console errors: the failed loads themselves (#664) and the 404s preview.html shrugs off
const expected = /status of (404|503)|home-studio-card|house viewer|Could not load|not a house model|HTTP 503/;
async function open(query: string, size: { width: number; height: number; touch?: boolean }): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: !!size.touch, isMobile: !!size.touch });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !expected.test(m.text())) errors.push(m.text()); });
  await page.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1:') || r.request().url().startsWith('data:') ? r.continue() : r.abort()));
  await page.goto(`http://127.0.0.1:${server.port}/card?quality=low&floor=ground&${query}`);
  return page;
}
const ready = (page: Page) => page.waitForFunction(() => (document.querySelector('home-studio-card') as any)?._ready, null, { timeout: 90_000 });
const buildId = (page: Page) => page.evaluate(() => (document.querySelector('home-studio-card') as any)._core._pair?.buildId);
const msg = (page: Page) => page.evaluate(() => {
  const m = (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.msg');
  return m && m.isConnected ? { text: m.textContent, err: m.classList.contains('err'), retry: !!m.querySelector('button.retry') } : null;
});
// a Home Assistant connection of the page's own to the fake (auth, subscribeMessage, callWS), handed to the card
const connect = (page: Page) => page.evaluate(async ([url, token]) => {
  const ws = new WebSocket(url.replace('http', 'ws') + '/api/websocket');
  const conn: any = new EventTarget();
  let id = 0;
  const waiting = new Map<number, (m: any) => void>(), subs = new Map<number, (e: any) => void>();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
    else if (m.type === 'event') subs.get(m.id)?.(m.event);
    else if (m.type === 'result') { waiting.get(m.id)?.(m); waiting.delete(m.id); }
  };
  await new Promise((r) => ws.addEventListener('message', function f(ev) { if (JSON.parse(ev.data).type === 'auth_ok') { ws.removeEventListener('message', f); r(null); } }));
  const send = (msg: any) => new Promise<any>((res, rej) => { const i = ++id; waiting.set(i, (m) => (m.success ? res(m.result) : rej(m.error))); ws.send(JSON.stringify({ ...msg, id: i })); return i; });
  conn.subscribeMessage = async (cb: (e: any) => void, msg: any) => { const i = id + 1; subs.set(i, cb); await send(msg); return () => subs.delete(i); };
  const c = document.querySelector('home-studio-card') as any, hass = c._hassBase();
  (window as any).__ws = { conn, send };
  c.hass = { ...hass, connection: conn, callWS: (m: any) => send(m) };
}, [fake.url, FAKE_TOKEN] as const);

try {
  const first = await publish(bungalow);

  // ---------------------------------------------- 1. a 503 first: the reason, then the house without a page reload
  faults.push(503);
  const page = await open('layers=lighting', { width: 960, height: 640 });
  // read at once: on a slow machine the retry 2 s later may already be under way
  const failed = await (await page.waitForFunction(() => {
    const m = (document.querySelector('home-studio-card') as any)?.shadowRoot?.querySelector('.msg.err');
    return m && { text: m.textContent, retry: !!m.querySelector('button.retry') };
  })).jsonValue() as { text: string; retry: boolean };
  assert.ok(failed.retry, 'a Retry button');
  assert.match(failed.text, /Could not load the house model.*Home Assistant answered HTTP 503.*Trying again by itself/, failed.text);
  await ready(page);
  assert.equal(await msg(page), null, 'the message is gone');
  assert.equal(await buildId(page), bungalow.twin.build!.id);
  assert.equal(glbAsked.length, 2, 'tried again once');

  // the neighbours (#691): in the Layers menu with a house that has them, on by default; a tap hides them at once and
  // is remembered in home-studio-overlays2
  const nb = () => page.evaluate(() => {
    const c = document.querySelector('home-studio-card') as any, b = c.shadowRoot.querySelector('.ovl [data-layer=neighbours]');
    let store: any = {};
    try { store = JSON.parse(localStorage.getItem('home-studio-overlays2') || '{}'); } catch { /* none */ }
    return { item: !!b && !b.hidden, on: !!b && b.classList.contains('on'), shown: !!c._core._neighbours?.visible, viewer: c._viewer.getNeighbours(), stored: store.neigh };
  });
  const n0 = await nb();
  assert.deepEqual([n0.item, n0.on, n0.shown, n0.viewer.available], [true, true, true, true], 'neighbours listed and shown: ' + JSON.stringify(n0));
  assert.equal(await page.evaluate(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl [data-layer=neighbours]').textContent), 'Neighbours');
  await page.evaluate(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl [data-layer=neighbours]').click());
  const n1 = await nb();
  assert.deepEqual([n1.item, n1.on, n1.shown, n1.viewer.on, n1.stored], [true, false, false, false, false], 'hidden and remembered: ' + JSON.stringify(n1));

  // ---------------------------------------------- 2. a publish while the card is open: the new build in place
  await connect(page);
  await page.waitForFunction((v) => (document.querySelector('home-studio-card') as any)._houseVer === v, first);
  await page.evaluate(() => { const c = document.querySelector('home-studio-card') as any; c.setLayers(['lighting', 'availability']); c._setFloor('ground', true); });
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => (document.querySelector('home-studio-card') as any)._viewer.getCamera());
  const asked = glbAsked.length;
  const second = await publish(villa);
  await page.waitForFunction((id) => (document.querySelector('home-studio-card') as any)._core._pair?.buildId === id, villa.twin.build!.id, { timeout: 60_000 });
  await ready(page);
  const after = await page.evaluate(() => {
    const c = document.querySelector('home-studio-card') as any;
    return { cam: c._viewer.getCamera(), layers: c._viewer.getLayers(), ver: c._houseVer, toast: c.shadowRoot.querySelector('.toast').textContent,
      floors: [...c.shadowRoot.querySelectorAll('.bar button')].map((b: any) => b.dataset.floor), canvases: c.shadowRoot.querySelectorAll('canvas').length };
  });
  assert.equal(after.ver, second);
  assert.equal(after.cam.floor, 'ground', 'the floor kept');
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(after.cam.target[i]! - before.target[i]!) < 0.05, `the camera kept: ${before.target} → ${after.cam.target}`);
  assert.ok(Math.abs(after.cam.distance - before.distance) < 0.05 && Math.abs(after.cam.azimuth - before.azimuth) < 0.5, 'the camera kept');
  assert.deepEqual(after.layers, ['lighting', 'availability'], 'the layers kept');
  assert.equal(after.toast, 'The house was updated');
  assert.equal(after.canvases, 1, 'one canvas: the old scene is gone');
  assert.equal((await nb()).item, false, 'the villa has no neighbours: no item');
  const villaFloors = Object.keys(villa.twin.floors);
  assert.deepEqual([...after.floors].sort(), [...villaFloors, 'outdoor', ...(villaFloors.length > 1 ? ['all'] : [])].sort(), 'the new house\'s floor buttons');
  assert.equal(glbAsked.length, asked + 1);
  assert.match(glbAsked.at(-1)!, new RegExp('v=\\d+-' + second.replace(/[^\w]/g, '.')), 'the URL carries the version: ' + glbAsked.at(-1));
  await page.screenshot({ path: join(shots, 'card-reload-published.png') });
  // Versions > Use: the bungalow again
  await page.evaluate((v) => (window as any).__ws.send({ type: 'home_studio/studio/activate', version: v }), first);
  await page.waitForFunction((id) => (document.querySelector('home-studio-card') as any)._core._pair?.buildId === id && (document.querySelector('home-studio-card') as any)._ready,
    bungalow.twin.build!.id, { timeout: 60_000 });
  assert.equal(await page.evaluate(() => (document.querySelector('home-studio-card') as any)._houseVer), first);
  const n2 = await nb();
  assert.deepEqual([n2.item, n2.on, n2.shown, n2.viewer.available], [true, false, false, true], 'back with neighbours, still switched off: ' + JSON.stringify(n2));
  await page.evaluate(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl [data-layer=neighbours]').click());
  assert.equal((await nb()).shown, true, 'switched on again');

  // ---------------------------------------------- 3. a new version that does not load: the house stays, reconnect retries
  faults.push('bad');
  const third = await publish(villa);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)._loadErr?.reason === 'file');
  const kept = await page.evaluate(() => { const c = document.querySelector('home-studio-card') as any; return { id: c._core._pair.buildId, ready: c._ready, toast: c.shadowRoot.querySelector('.toast').textContent }; });
  assert.deepEqual(kept, { id: bungalow.twin.build!.id, ready: true, toast: 'Could not load the new version of the house: house.glb is not a house model' });
  assert.equal(await msg(page), null, 'no error over a house that shows');
  await page.evaluate(() => (window as any).__ws.conn.dispatchEvent(new Event('ready')));   // Home Assistant is back
  await page.waitForFunction((id) => (document.querySelector('home-studio-card') as any)._core._pair?.buildId === id, villa.twin.build!.id, { timeout: 60_000 });
  assert.equal(await page.evaluate(() => (document.querySelector('home-studio-card') as any)._houseVer), third);
  await page.context().close();

  // ---------------------------------------------- 4. a phone, in Swedish: no house model; visible again, then Retry
  faults.push('bad', 'bad');
  const phone = await open('lang=sv', { width: 390, height: 760, touch: true });
  await phone.waitForFunction(() => (document.querySelector('home-studio-card') as any)?.shadowRoot?.querySelector('.msg.err'));
  let m = (await msg(phone))!;
  assert.match(m.text, /Kunde inte ladda husmodellen.*house\.glb är ingen husmodell.*Försök igen/, m.text);
  assert.doesNotMatch(m.text, /Försöker igen av sig själv/, 'not retried by itself');
  await phone.screenshot({ path: join(shots, 'card-reload-phone-sv.png') });
  const n = glbAsked.length;
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await phone.waitForTimeout(500);
  assert.equal(glbAsked.length, n + 1, 'visible again: tried once more');
  m = (await msg(phone))!;
  assert.ok(m.err && m.retry, 'still the reason and the button');
  await phone.waitForTimeout(2500);
  assert.equal(glbAsked.length, n + 1, 'and not by itself');
  const b = (await phone.locator('home-studio-card .msg button.retry').boundingBox())!;
  await phone.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await ready(phone);
  assert.equal(await msg(phone), null);
  assert.equal(await buildId(phone), villa.twin.build!.id);
  await phone.screenshot({ path: join(shots, 'card-reload-phone-loaded.png') });
  await phone.context().close();

  assert.deepEqual(errors, [], 'no page errors');
  console.log('card-reload: ok; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true); fake.stop();
}
process.exit(0);
