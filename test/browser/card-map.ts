// The HA card's ground (#697), the same choice as Render's (#692): bun test/browser/card-map.ts (installed Chrome or
// CHROME_PATH; the sibling ha-home-studio checkout's card on its preview/preview.html, with the viewer built from this
// checkout; skipped without the checkout). No map service is contacted: every tile request is answered here (and
// counted), and Lantmäteriet's tiles come from a stand-in for the integration's proxy.
// 1. A placed house, no choice yet: Layers → Ground says Off, and no tile is asked for.
// 2. Esri: the note names server.arcgisonline.com and links Esri's terms before any tile is asked; after Turn on the
//    viewer's map is Esri's tiles with Esri's credit, built without a reload.
// 3. A page load later: Esri again at once, without the note; the choice is in home-studio-overlays2. A cancelled note
//    (OpenStreetMap) changes nothing and asks nothing.
// 4. Lantmäteriet: offered once home_studio/map/status says it is configured; its note, then the integration's tile
//    address with the ticket (relative to Home Assistant).
// 5. In Swedish, another browser: `map: esri` in the card config shows the note first (Visa en karta?), then the map.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track, type Page } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(600000);
stepTimeout(90000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'card-map-config-'));   // never the owner's settings

const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'card-map-'));
mkdirSync(shots, { recursive: true });
const tails = ['ha-home-studio', 'ha-house3d'].map((repo) => repo + '/custom_components/home_studio/frontend');
const frontend = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(import.meta.dir, '../../..', t), join(homedir(), 'Projects', t)])]
  .find((d) => d && existsSync(join(d, 'home-studio-card.js')));
const preview = frontend && join(frontend, '../../../preview/preview.html');
if (!preview || !existsSync(preview)) { console.log('card-map: skipped, ha-home-studio checkout or preview/preview.html not found'); process.exit(0); }

const viewerJs = builtViewer();
const house = await viewerFixture('bungalow');
(house.twin as any).site.geo = { lat: 59.32507, lon: 18.07078, north: 0, anchor: [0, 0] };
const twinJson = JSON.stringify(house.twin);

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
// a 1×1 PNG for every tile
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const tiles: string[] = [];                 // every tile asked for, from any service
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
    if (p === '/house.glb') return new Response(house.glb as BlobPart);
    if (p === '/twin.json') return new Response(twinJson, { headers: { 'content-type': 'application/json' } });
    if (p.startsWith('/api/home_studio/map/lm/')) { tiles.push(p + u.search); return new Response(PNG, { headers: { 'content-type': 'image/png' } }); }
    if (!p.includes('..')) { const f = Bun.file(join(frontend!, p)); if (f.size) return new Response(f); }
    return new Response('not found', { status: 404 });
  },
}));

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const expected = /status of 404|unknown command/;
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 640 } });
  await ctx.route('**/*', (r) => {
    const url = r.request().url();
    if (/^https:\/\/(server\.arcgisonline\.com|tile\.openstreetmap\.org)\//.test(url)) { tiles.push(url); return r.fulfill({ body: Buffer.from(PNG), contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }); }
    return url.startsWith('http://127.0.0.1:') || url.startsWith('data:') ? r.continue() : r.abort();
  });
  return ctx;
}
async function open(ctx: Awaited<ReturnType<typeof context>>, query = ''): Promise<Page> {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !expected.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.port}/card?quality=low&floor=outdoor&${query}`);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)?._ready, null, { timeout: 90_000 });
  return page;
}
// what the card shows of the ground
const ground = (page: Page) => page.evaluate(() => {
  const c = document.querySelector('home-studio-card') as any, r = c.shadowRoot, sel = r.querySelector('.ovl select[data-map=source]');
  const dlg = r.querySelector('dialog.map-note');
  let stored: any = {};
  try { stored = JSON.parse(localStorage.getItem('home-studio-overlays2') || '{}'); } catch { /* none */ }
  return {
    row: !!sel && !sel.parentElement.hidden, value: sel?.value, options: sel ? [...sel.options].map((o: any) => o.value) : [],
    map: c._config.map ?? null, built: !!c._core._map, credit: r.querySelector('.map-attribution')?.textContent ?? null,
    note: dlg ? { service: dlg.dataset.service, text: dlg.textContent, terms: dlg.querySelector('a')?.href ?? null, open: dlg.open } : null,
    stored: stored.map, agreed: localStorage.getItem('home-studio:map-agreed'),
  };
});
const choose = (page: Page, v: string) => page.evaluate((v) => {
  const sel = (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl select[data-map=source]');
  sel.value = v;
  sel.dispatchEvent(new Event('change'));
}, v);
const answer = async (page: Page, yes: boolean) => {
  await page.evaluate((yes) => {
    const d = (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('dialog.map-note');
    (d.querySelector(yes ? 'button[value=yes]' : 'button[value=no]') as HTMLButtonElement).click();
  }, yes);
  await page.waitForFunction(() => !(document.querySelector('home-studio-card') as any).shadowRoot.querySelector('dialog.map-note'));   // closed, answered
};

try {
  // ---------------------------------------------- 1. nothing chosen: Off, nothing asked
  console.log("card-map: step 1");
  const ctx = await context();
  let page = await open(ctx);
  await page.waitForTimeout(500);
  const g0 = await ground(page);
  assert.deepEqual([g0.row, g0.value, g0.map, g0.built], [true, 'off', null, false], JSON.stringify(g0));
  assert.deepEqual(g0.options, ['off', 'osm', 'esri'], 'no Lantmäteriet without the integration saying so');
  assert.equal(tiles.length, 0, 'no tile asked for');

  // ---------------------------------------------- 2. Esri: the note first, then the tiles
  console.log("card-map: step 2");
  await choose(page, 'esri');
  const g1 = await ground(page);
  assert.ok(g1.note?.open, 'the note is shown');
  assert.equal(g1.note!.service, 'server.arcgisonline.com');
  assert.match(g1.note!.text, /Show a map\?.*server\.arcgisonline\.com.*IP address.*Esri World Imagery/);
  assert.equal(g1.note!.terms, 'https://www.esri.com/en-us/legal/terms/full-master-agreement');
  assert.deepEqual([g1.map, g1.built], [null, false], 'nothing before the answer');
  await page.screenshot({ path: join(shots, 'card-map-note.png') });
  await page.waitForTimeout(300);
  assert.equal(tiles.length, 0, 'no tile asked for before the answer');
  await answer(page, true);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)._core._map);
  const g2 = await ground(page);
  assert.equal(g2.note, null, 'the note is gone');
  assert.deepEqual(g2.map, { tiles: ESRI, attribution: 'Powered by Esri · Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community' });
  assert.deepEqual([g2.value, g2.stored, g2.agreed], ['esri', 'esri', 'server.arcgisonline.com']);
  assert.match(g2.credit ?? '', /Powered by Esri/);
  await page.waitForTimeout(500);
  assert.ok(tiles.length > 0 && tiles.every((t) => t.startsWith('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/')), 'Esri tiles: ' + tiles.slice(0, 3));
  await page.screenshot({ path: join(shots, 'card-map-esri.png') });

  // ---------------------------------------------- 3. remembered over a page load; a cancelled note changes nothing
  console.log("card-map: step 3");
  await page.close();
  tiles.length = 0;
  page = await open(ctx);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)._core._map);
  const g3 = await ground(page);
  assert.deepEqual([g3.value, g3.note, g3.map?.tiles], ['esri', null, ESRI], 'Esri again, no note: ' + JSON.stringify(g3));
  // another layer saved: the ground stays remembered
  await page.evaluate(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl [data-layer=neighbours]').click());
  assert.equal((await ground(page)).stored, 'esri', 'kept when the neighbours are switched');
  await choose(page, 'osm');
  assert.equal((await ground(page)).note?.service, 'tile.openstreetmap.org');
  await answer(page, false);
  const g4 = await ground(page);
  assert.deepEqual([g4.value, g4.stored, g4.map?.tiles, g4.note], ['esri', 'esri', ESRI, null], 'cancelled: still Esri');
  await page.waitForTimeout(300);
  assert.ok(!tiles.some((t) => t.includes('openstreetmap')), 'no OpenStreetMap tile');

  // ---------------------------------------------- 4. Lantmäteriet through the integration
  console.log("card-map: step 4");
  await page.evaluate(() => {
    const c = document.querySelector('home-studio-card') as any, h = c._hassBase(), prev = h.callWS;
    (window as any).__asked = [];
    c.hass = { ...h, callWS: async (m: any) => {
      (window as any).__asked.push(m.type);
      if (m.type === 'home_studio/map/status') return { lantmateriet: true, tiles: '/api/home_studio/map/lm/{z}/{x}/{y}?t=ticket123', expires_in: 86400 };
      return prev ? prev(m) : Promise.reject(new Error('unknown command ' + m.type));
    } };
  });
  await page.evaluate(() => ((document.querySelector('home-studio-card') as any).shadowRoot.querySelector('button[aria-label="Layers"]') as HTMLButtonElement).click());
  await page.waitForFunction(() => [...(document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl select[data-map=source]').options].some((o: any) => o.value === 'lm'));
  assert.deepEqual((await ground(page)).options, ['off', 'osm', 'esri', 'lm']);
  await choose(page, 'lm');
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('dialog.map-note'));
  const g5 = await ground(page);
  assert.equal(g5.note!.service, 'Lantmäteriet');
  assert.match(g5.note!.text, /Lantmäteriet will see roughly where the house is, through the account saved in Home Assistant/);
  tiles.length = 0;
  await answer(page, true);
  await page.waitForFunction(() => /\/api\/home_studio\/map\/lm\//.test((document.querySelector('home-studio-card') as any)._config.map?.tiles || ''));
  const g6 = await ground(page);
  assert.deepEqual(g6.map, { tiles: '/api/home_studio/map/lm/{z}/{x}/{y}?t=ticket123', attribution: '© Lantmäteriet' });
  assert.deepEqual([g6.value, g6.stored, g6.credit], ['lm', 'lm', '© Lantmäteriet']);
  await page.waitForTimeout(500);
  assert.ok(tiles.length > 0 && tiles.every((t) => /^\/api\/home_studio\/map\/lm\/\d+\/\d+\/\d+\?t=ticket123$/.test(t)), 'the proxy\'s tiles: ' + tiles.slice(0, 3));
  await ctx.close();

  // ---------------------------------------------- 5. `map: esri` in the config, in Swedish, in a browser that never answered
  console.log("card-map: step 5");
  const ctx2 = await context();
  tiles.length = 0;
  page = await open(ctx2, 'lang=sv');
  assert.equal(await page.evaluate(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('.ovl label.ground span:nth-child(2)').textContent), 'Mark');
  await page.evaluate(() => { const c = document.querySelector('home-studio-card') as any; c.setConfig({ ...c._yaml, map: 'esri' }); });
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any).shadowRoot.querySelector('dialog.map-note'));
  const g7 = await ground(page);
  assert.match(g7.note!.text, /^Visa en karta\?Karttjänsten \(server\.arcgisonline\.com\) får se ungefär var huset ligger/);
  assert.deepEqual([g7.value, g7.map, tiles.length], ['esri', null, 0], 'the config\'s choice, nothing asked before the answer');
  await answer(page, true);
  await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)._core._map);
  const g8 = await ground(page);
  assert.equal(g8.map?.tiles, ESRI);
  assert.equal(g8.stored, undefined, 'the config\'s choice is not stored as the browser\'s own');
  await page.evaluate(() => ((document.querySelector('home-studio-card') as any).shadowRoot.querySelector('button[aria-label="Lager"]') as HTMLButtonElement).click());
  await page.screenshot({ path: join(shots, 'card-map-sv.png') });
  await ctx2.close();

  assert.deepEqual(errors, [], 'no page errors');
  console.log(`card-map: ok (${shots})`);
} finally {
  await browser.close();
  await server.stop(true);      // else the process never ends
}
