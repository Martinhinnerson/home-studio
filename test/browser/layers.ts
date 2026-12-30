// Twin layers (#242, E4) in Chrome: bun test/browser/layers.ts (installed Chrome or CHROME_PATH).
// 1. The built viewer on the public bungalow with fake states: setLayers/getLayers and the 'layers' event; temperature
//    labels carry value, unit and age, an unavailable sensor says so, a room without a sensor shows nothing; the
//    availability layer marks unavailable, unknown and stale devices; lighting off darkens every lamp.
// 2. Home Studio's Render (simulated states, public live fixture): the Layers buttons drive the same viewer API.
// 3. The HA card on preview/preview.html (sibling integration checkout; skipped without it): the Layers menu's
//    Lighting, Temperature and Availability, started from the `layers` option.
// Screenshots go to KEEP_PNG (a folder) or a temporary folder. No Home Assistant instance is contacted.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtLive, builtViewer } from './build.ts';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(240000);
stepTimeout(60000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'layers-config-'));   // never the owner's settings

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'layers-'));
mkdirSync(shots, { recursive: true });
const viewerJs = builtViewer(), liveJs = builtLive();
const fakes = await Bun.build({ entrypoints: [join(root, 'src/viewer/fakes.ts')], format: 'esm', target: 'browser' });
assert(fakes.success, String(fakes.logs));
const fakesJs = await fakes.outputs[0]!.text();
const fx = await viewerFixture('bungalow');

const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:900px;height:600px}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">
import * as V from '/house-viewer.js'; import * as F from '/fakes.js';
window.V = V; window.F = F; window.ok = true;
</script>`;
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    const js = { headers: { 'content-type': 'text/javascript' } };
    if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (p === '/house-viewer.js') return new Response(Bun.file(viewerJs), js);
    if (p === '/fakes.js') return new Response(fakesJs, js);
    if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(root, 'node_modules', p)), js);
    if (p === '/house.glb') return new Response(new Blob([fx.glb as BlobPart]));
    if (p === '/twin.json') return Response.json(fx.twin);
    return new Response('not found', { status: 404 });
  },
}));
const studio = serveEditor(() => new Map([['live', join(import.meta.dir, '../fixtures/live')]]), 0, true, undefined, false);

const tails = ['ha-home-studio', 'ha-house3d'].map((repo) => repo + '/custom_components/home_studio/frontend');
const frontend = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(import.meta.dir, '../../..', t), join(homedir(), 'Projects', t)])]
  .find((d) => d && existsSync(join(d, 'home-studio-card.js')));
const preview = frontend && join(frontend, '../../../preview/preview.html');

const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
const errors: string[] = [];
let card: ReturnType<typeof Bun.serve> | null = null;
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
};

try {
  // ------------------------------------------------------------------------------- 1. the viewer API
  {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    watch(page);
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitForFunction(() => (window as any).ok);
    await page.evaluate(async (twin: any) => {
      const { V, F } = window as any;
      const ago = (m: number) => new Date(Date.now() - m * 60e3).toISOString();
      const S = (id: string, s: string, a: any = {}, m = 3) => F.entityState(id, s, a, ago(m));
      const init = [S('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }), S('weather.home', 'cloudy', { temperature: 3 }),
        S('sensor.living_room_temperature', '21.46', { unit_of_measurement: '°C', friendly_name: 'Living room temperature' }, 3),
        S('sensor.bedroom_temperature', 'unavailable', { unit_of_measurement: '°C', friendly_name: 'Bedroom temperature' }, 50),
        S('sensor.kitchen_area_t', '19.2', { unit_of_measurement: '°C', friendly_name: 'Kitchen temperature' }, 8 * 60)];   // stale by age
      for (const l of twin.lamps) if (l.entity && !init.some((s: any) => s.entity_id === l.entity)) init.push(S(l.entity, 'on', { brightness: 200 }));
      const src = new F.FakeStateSource(init, { registry: { areas: { kitchen: { area_id: 'kitchen', temperature_entity_id: 'sensor.kitchen_area_t' } } } });
      const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twinUrl: '/twin.json', buildId: twin.build.id }, states: src,
        strict: true, quality: 'low', camera: { floor: 'ground' } });
      (window as any).v = v; (window as any).src = src; (window as any).events = [];
      v.on('layers', (e: any) => (window as any).events.push(e.layers));
      await v.ready;
      // every other entity the house binds: a fine state, so only the made-up problems are marked
      for (const e of Object.keys(v.core._where)) if (!src.snapshot()[e]) src.set(e, 'off', {}, ago(2));
      src.set('light.bedroom', 'unavailable', { friendly_name: 'Bedroom lamp' }, ago(95));
      src.remove('binary_sensor.front_door');                                                          // gone: unknown
    }, fx.twin);
    assert.deepEqual(await page.evaluate(() => (window as any).v.getLayers()), ['lighting'], 'lighting alone by default');
    await page.waitForFunction(() => Object.values((window as any).v.core._lamps).some((l: any) => l.to.i > 0));
    await page.evaluate(() => (window as any).v.setLayers(['availability', 'temperature', 'lighting', 'bogus']));
    assert.deepEqual(await page.evaluate(() => (window as any).v.getLayers()), ['lighting', 'temperature', 'availability']);
    assert.deepEqual(await page.evaluate(() => (window as any).events.at(-1)), ['lighting', 'temperature', 'availability'], 'the layers event');
    await frames(page, 8);
    const labels = await page.evaluate(() => [...document.querySelectorAll('#v .label')].filter((e: any) => e.style.display !== 'none')
      .map((e) => ({ cls: e.className, text: e.textContent!.replace(/\s+/g, ' ').trim(), f: (e as HTMLElement).dataset.freshness ?? null })));
    const find = (re: RegExp) => labels.find((l) => re.test(l.text));
    console.log('labels:', labels.map((l) => l.text).join(' | '));
    assert.match(find(/^Living room/)?.text ?? '', /^Living room 21[.,]5 °C [3-9] min ago$/, 'value, unit and age');
    assert.match(find(/^Bedroom [^l]/)?.text ?? '', /^Bedroom unavailable · 5\d min ago$/, 'an unavailable sensor says so');
    assert.match(find(/^Kitchen/)?.text ?? '', /^Kitchen 19[.,]2 °C stale · 8 h ago$/, 'a stale reading is kept and marked');
    assert.ok(find(/^Kitchen/)!.cls.includes('tstale'));
    for (const room of ['Hall', 'Bathroom', 'Small bedroom']) assert.equal(find(new RegExp('^' + room + '\\b')), undefined, `${room}: no sensor, nothing shown`);
    const marks = labels.filter((l) => l.cls.includes('avail'));
    assert.ok(marks.some((m) => m.f === 'unavailable' && /Bedroom lamp unavailable · 1 h ago/.test(m.text)), 'the unavailable lamp is marked');
    assert.ok(marks.some((m) => m.f === 'unknown' && /binary_sensor\.front_door unknown/.test(m.text)), 'the missing door sensor is unknown');
    assert.ok(!marks.some((m) => /Bedroom temperature|Kitchen temperature/.test(m.text)), 'a temperature label already says it: no second mark');
    const tints = await page.evaluate(() => Object.fromEntries(Object.entries((window as any).v.core._rooms).filter(([, r]: any) => r.temp).map(([k, r]: any) => [k, r.temp.node.visible])));
    assert.equal(tints.living, true, 'the living room is tinted');
    assert.equal(tints.bedroom, false, 'an unavailable sensor tints nothing');
    assert.equal(tints.hall, false, 'a room without a sensor is not tinted');
    await page.screenshot({ path: join(shots, 'layers-1-viewer-all.png') });
    // availability alone: no temperature labels; lighting off: every lamp dark
    await page.evaluate(() => (window as any).v.setLayers(['availability']));
    await frames(page, 6);
    const after = await page.evaluate(() => ({
      temps: [...document.querySelectorAll('#v .label:not(.avail)')].filter((e: any) => e.style.display !== 'none' && /°C/.test(e.textContent)).length,
      marks: [...document.querySelectorAll('#v .label.avail')].filter((e: any) => e.style.display !== 'none').length,
      lit: Object.values((window as any).v.core._lamps).filter((l: any) => l.to.i > 0).length,
    }));
    assert.deepEqual(after.temps, 0);
    assert.ok(after.marks >= 4, 'availability marks stay, now with the temperature sensors');
    assert.equal(after.lit, 0, 'lighting off: no lamp glows');
    await page.screenshot({ path: join(shots, 'layers-2-viewer-availability.png') });
    await page.evaluate(() => (window as any).v.setLayers([]));
    await frames(page, 4);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#v .label.avail')].filter((e: any) => e.style.display !== 'none').length), 0);
    // a lost connection: the readings stay, marked stale
    await page.evaluate(() => { (window as any).v.setLayers(['temperature']); (window as any).src.setStatus('disconnected'); });
    await page.waitForFunction(() => /stale/.test([...document.querySelectorAll('#v .label')].find((e) => /^Living room/.test(e.textContent!))?.textContent ?? ''));
    await page.evaluate(() => (window as any).v.dispose());
    await page.close();
  }

  // ------------------------------------------------------------------------------- 2. Studio's Render
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    watch(page);
    await page.addInitScript(() => localStorage.setItem('home-studio:render-graphics', 'Low'));
    await page.goto(`${studio.url}?example=live&view=floor`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
    await page.click('#render-button');
    await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 90_000 });
    const pressed = () => page.evaluate(() => [...document.querySelectorAll('.render-layers button:not([hidden])')].map((b: any) => b.dataset.layer + ':' + b.getAttribute('aria-pressed')).join());
    assert.equal(await pressed(), 'lighting:true,temperature:false,availability:false,problems:false,energy:false,people:true,security:false,occupancy:false');
    await page.click('.render-floors [data-floor=ground]');
    await page.click('.render-layers [data-layer=temperature]');
    await page.click('.render-layers [data-layer=availability]');
    assert.deepEqual(await page.evaluate(() => (window as any).studio.render.viewer.getLayers()), ['lighting', 'temperature', 'availability', 'people']);
    assert.equal(await pressed(), 'lighting:true,temperature:true,availability:true,problems:false,energy:false,people:true,security:false,occupancy:false');
    await frames(page, 8);
    const kitchen = await page.evaluate(() => [...document.querySelectorAll('.render-canvas .label')].find((e) => /^Kitchen/.test(e.textContent!))?.textContent ?? '');
    assert.match(kitchen, /^Kitchen 21[.,]0 °C just now$/, 'the simulated sensor with its unit and time: ' + kitchen);
    await page.screenshot({ path: join(shots, 'layers-3-studio-render.png') });
    // the layers survive a rebuild (graphics change mounts a new viewer)
    await page.selectOption('.render-panel select[aria-label=Graphics]', 'Medium');
    await page.waitForFunction(() => { const r = (window as any).studio.render; return r.mounts >= 2 && r.shown && !document.querySelector('.render-msg:not([hidden])'); }, null, { timeout: 90_000 });
    assert.deepEqual(await page.evaluate(() => (window as any).studio.render.viewer.getLayers()), ['lighting', 'temperature', 'availability', 'people']);
    await page.click('.render-layers [data-layer=lighting]');
    assert.equal(await pressed(), 'lighting:false,temperature:true,availability:true,problems:false,energy:false,people:true,security:false,occupancy:false');
    await page.close();
  }

  // ------------------------------------------------------------------------------- 3. the HA card
  if (!preview || !existsSync(preview)) console.log('layers: card part skipped, ha-home-studio checkout or preview/preview.html not found');
  else {
    card = track(Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === '/') return new Response(Bun.file(preview), { headers: { 'content-type': 'text/html' } });
      if (path === '/house.glb') return new Response(new Blob([fx.glb as BlobPart]));
      if (path === '/twin.json') return Response.json(fx.twin);
      if (path === '/vendor/house-viewer.js') {      // the viewer built from this checkout (re-vendored before landing; parity checks that)
        return Bun.file(viewerJs).text().then((t) => new Response(t.replace(/"three(\/examples\/jsm\/[^"]+)?"/g, (_m, sub) => '"./' + (sub ? sub.split('/').pop() : 'three.module.min.js') + '"'), { headers: { 'content-type': 'text/javascript' } }));
      }
      if (path === '/vendor/house-live.js') return new Response(Bun.file(liveJs), { headers: { 'content-type': 'text/javascript' } });
      const f = Bun.file(join(frontend!, path));
      return f.size ? new Response(f) : new Response('not found', { status: 404 });
    } }));
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    watch(page);
    await page.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1:') ? r.continue() : r.abort()));
    await page.goto(card.url.toString() + '?quality=low&floor=ground&layers=lighting,temperature,availability');
    await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)?._ready, null, { timeout: 90_000 });
    const ev = <T>(f: string) => page.evaluate(`(() => { const c = document.querySelector('home-studio-card'), R = c.shadowRoot; ${f} })()`) as Promise<T>;
    assert.deepEqual(await ev('return c.layers()'), ['lighting', 'temperature', 'availability'], 'started from the layers option');
    // Neighbours (#691) has its own checks in card-reload.ts and map.ts, Energy and Robots (#983) in card-live.ts
    const menu = () => ev<string>(`return [...R.querySelectorAll('.ovl button[data-layer]:not([data-layer=neighbours]):not([data-layer=energy]):not([data-layer=robots])')].map((b) => b.dataset.layer + ':' + b.classList.contains('on')).join()`);
    assert.equal(await menu(), 'lighting:true,temperature:true,availability:true,problems:false');
    await frames(page, 10);
    const texts = await ev<string[]>(`return [...R.querySelectorAll('.label')].filter((e) => e.style.display !== 'none').map((e) => e.textContent.replace(/\\s+/g, ' ').trim())`);
    console.log('card labels:', texts.join(' | '));
    assert.ok(texts.some((t) => /^Living room 1\d[.,]\d °C stale · 7 h ago/.test(t)), 'the stale sensor, kept and marked');
    assert.ok(texts.some((t) => /^Bedroom unavailable · 5\d min ago/.test(t)), 'the unavailable sensor says so');
    // the first lamp (basement) is marked on its own floor: the mark exists, shown when that floor is
    assert.ok(await ev<boolean>(`return [...R.querySelectorAll('.label.avail')].some((e) => e.dataset.freshness === 'unavailable' && /unavailable · 1 h ago/.test(e.textContent))`), 'the unavailable lamp is marked');
    await ev(`R.querySelector('.tools button[aria-label="Layers"]').click()`);
    await frames(page, 4);
    await page.screenshot({ path: join(shots, 'layers-4-card-menu.png') });
    await ev(`R.querySelector('.ovl button[data-layer=availability]').click()`);
    assert.equal(await menu(), 'lighting:true,temperature:true,availability:false,problems:false');
    assert.deepEqual(await ev('return c.layers()'), ['lighting', 'temperature']);
    await ev(`R.querySelector('.ovl button[data-layer=lighting]').click()`);
    assert.deepEqual(await ev('return c.layers()'), ['temperature']);
    assert.equal(await ev('return Object.values(c._lamps).filter((l) => l.to.i > 0).length'), 0, 'lighting off in the card');
    assert.deepEqual(await ev(`const o = JSON.parse(localStorage.getItem('home-studio-overlays2')); delete o.neigh; return o`), { temp: true, bat: false, dev: false, light: false, avail: false, problems: false }, 'remembered per browser');
    await ev(`R.querySelector('.ovl').classList.remove('open')`);
    await frames(page, 6);
    await page.screenshot({ path: join(shots, 'layers-5-card-temperature.png') });
    await page.close();
  }
  assert.deepEqual(errors, [], 'no page errors');
  console.log('layers: ok; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true); studio.stop(true); card?.stop(true);
}
process.exit(0);   // the editor server's watchers would keep the process alive
