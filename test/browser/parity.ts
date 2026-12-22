// bun test/browser/parity.ts with the sibling integration checkout. No installed HA access.
import assert from 'node:assert/strict';
import { join, basename } from 'node:path';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { chromium, deadline, stepTimeout, serveEditor, track, type Page } from './guard.ts';
import { builtViewer } from './build.ts';
import { VIEWER_HOUSES, viewerFixture } from '../fixtures/viewer/build.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';

deadline(240000);
stepTimeout(45000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'parity-'));
process.env.HOME_STUDIO_HA_HEARTBEAT_MS = '600';
const fake = track(startFakeHa(FAKE_TOKEN, { live: true }));
saveConfig({ url: fake.url, token: FAKE_TOKEN });
const examples = new Map(VIEWER_HOUSES.map(h => [h, join(import.meta.dir, '../fixtures/viewer', h)]));
const studio = serveEditor(() => examples, 0, true, undefined, false);
// the integration's checkout: ha-home-studio, or ha-house3d before the folder is renamed (the integration is home_studio in both)
const tails = ['ha-home-studio', 'ha-house3d'].map(repo => repo + '/custom_components/home_studio/frontend');
// the isolated checkpoint copy lives in a temp folder, so also try the usual place next to the real checkout
const frontend = [process.env.HOME_STUDIO_FRONTEND, process.env.HOUSE3D_FRONTEND,
  ...tails.flatMap(tail => [join(import.meta.dir, '../../..', tail), join(homedir(), 'Projects', tail)])]
  .find(d => d && existsSync(join(d, 'vendor/house-viewer.js')));
if (!frontend) { console.log('parity: skipped, ha-home-studio checkout not found (set HOME_STUDIO_FRONTEND)'); process.exit(0); }
const viewer = (await Bun.file(builtViewer()).text()).replace(/"three(\/examples\/jsm\/[^"]+)?"/g,
  (_, sub) => '"./' + (sub ? basename(sub) : 'three.module.min.js') + '"');
const vendor = await Bun.file(join(frontend, 'vendor/house-viewer.js')).text();
console.log('Sibling viewer matches Studio:', vendor.endsWith(viewer));
const cardServer = track(Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
  const path = new URL(req.url).pathname;
  if (path === '/') return new Response('<style>body{margin:0}</style><script type=module src="/home-studio-card.js"></script>', {headers:{'content-type':'text/html'}});
  if (path === '/vendor/house-viewer.js') return new Response(viewer, { headers:{'content-type':'text/javascript'} });
  const h = VIEWER_HOUSES.find(h => path === '/' + h + '/house.glb' || path === '/' + h + '/twin.json');
  if (h) {
    const pair = await viewerFixture(h);
    return path.endsWith('.json') ? Response.json(pair.twin) : new Response(new Blob([pair.glb as BlobPart]));
  }
  return new Response(Bun.file(join(frontend, path)));
}}));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const lamp = 'light.living_room_ceiling';
const snapshot = (p: Page) => p.evaluate(() => {
  const ed = (window as any).studio.ed;
  return JSON.stringify([ed.doc.toString(), ed.dirty, ed.history.undoStack]);
});
const toggle = (p: Page) => p.evaluate(id => (window as any).v.core._perform('light', 'toggle', {entity_id:id}), lamp);
const state = (p: Page, expected: string) => p.waitForFunction(([id,s]) =>
  (window as any).v.core._hass?.states[id!]?.state === s, [lamp,expected]);
try {
  for (const h of VIEWER_HOUSES) {
    const context = await browser.newContext({viewport:{width:1100,height:720}});
    const a = await context.newPage(), b = await context.newPage();
    const logs: string[] = [];
    for (const p of [a,b]) {
      p.on('console', m => logs.push(m.text()));
      p.on('pageerror', e => console.error(e.message));
      await p.route('**/*', r => r.request().url().startsWith('http://127.0.0.1:') ? r.continue() : r.abort());
    }
    const start = fake.calls.length;
    fake.push(lamp,'on',{brightness:255, friendly_name:'RuntimeOnly83'});
    await a.addInitScript(() => localStorage.setItem('home-studio:render-graphics','Low'));
    await a.goto(studio.url + '?example=' + h + '&view=plan');
    await a.waitForFunction(() => (window as any).studio?.ed.ready);
    await a.evaluate(() => (window as any).studio.ed.edit((d:any) => d.set(['house'],'Unpublished draft')));
    const before = await snapshot(a);
    await a.click('#render-button');
    await a.waitForFunction(() => (window as any).studio.render.shown);
    const canvas = a.locator('.render-canvas canvas').first();
    const {width,height} = (await canvas.boundingBox())!;
    await b.setViewportSize({width:Math.round(width),height:Math.round(height)});
    await b.goto(cardServer.url.toString());
    await b.evaluate(async h => {
      await customElements.whenDefined('home-studio-card');
      // the old element name stays registered for dashboards not switched yet
      if (!customElements.get('house-3d-card')) throw new Error('house-3d-card alias missing');
      const w = window as any, card = w.card = document.createElement('home-studio-card') as any;
      card.setConfig({model:'/'+h+'/house.glb', twin:'/'+h+'/twin.json', quality:'low', height:'100vh', view_only:true});
      document.body.append(card);
      w.calls = [];
    }, h);
    await b.waitForFunction(() => (window as any).card._ready);
    console.log(h,'offline');
    await a.click('[data-source=live]');
    await a.waitForSelector('[data-live=status][data-status=live]');
    const sync = () => b.evaluate(s => {
      const w = window as any;
      w.card.hass = {states:{[s.entity_id]:s}, callService:(domain:string,service:string,data:any)=>w.calls.push({domain,service,data})};
    },fake.state(lamp));
    await sync();
    for (const p of [a,b]) {
      await p.evaluate(() => {
        const w = window as any;
        w.v = w.card?._viewer ?? w.studio.render.viewer;
        w.v.setCamera({floor:'ground',target:[5,4,0],distance:22,polar:35,azimuth:225});
      });
      await state(p,'on');
      await toggle(p);
    }
    assert.equal(fake.calls.length,start);
    assert.deepEqual(await b.evaluate(() => (window as any).calls),[]);
    console.log(h,'observing');
    await a.click('[data-live=enable]');
    await a.fill('[data-live=confirm]',fake.url);
    await a.click('[data-live=confirm-enable]');
    await a.waitForSelector('[data-live=badge]:not([hidden])');
    await b.evaluate(() => (window as any).card._config.view_only=false);
    await toggle(a);
    await state(a,'off');
    await toggle(b);
    await sync();
    await state(b,'off');
    assert.equal(fake.calls.length,start+1);
    assert.deepEqual(await b.evaluate(() => (window as any).calls),fake.calls.slice(start));
    fake.mute();
    await a.waitForSelector('[data-live=flag][data-status=disconnected]:not([hidden])');
    fake.set(lamp,'on');
    fake.mute(false);
    await sync();
    await a.waitForSelector('[data-live=status][data-status=live]');
    await state(a,'on');
    await state(b,'on');
    assert.equal(await a.evaluate(() => (window as any).studio.render.live.controlOn),false);
    await a.click('.render-back');
    assert.equal(await snapshot(a),before);
    assert.equal(fake.calls.length,start+1);
    assert(!logs.some(l => l.includes(FAKE_TOKEN) || l.includes('RuntimeOnly83')));
    await context.close();
    console.log(h,'passed');
  }
} finally { await browser.close(); studio.stop(true); cardServer.stop(true); fake.stop(); }
