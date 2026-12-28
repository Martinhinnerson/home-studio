// The problems layer (#395) in Chrome: bun test/browser/problems.ts (installed Chrome or CHROME_PATH).
// The built viewer on the public bungalow with made-up states, at 1440 px with a mouse and at 390 px with touch: off
// by default; on, a mark really drawn (its pixels) at each device with a problem, those behind one hub numbered and
// named; a tap says what is wrong; marks follow the states without a new scene and are gone when nothing is wrong.
// Then Swedish at night; Studio's Render at 1440 and 390 px (simulated, and Live against the fake Home Assistant, where
// a tapped mark opens one box, not two); and the HA card on preview/preview.html (sibling integration checkout;
// skipped without it).
// Screenshots go to KEEP_PNG (a folder) or a temporary folder. No Home Assistant instance is contacted.
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';
import { FAKE_TOKEN, startFakeHa } from '../ha-fake.ts';
import { saveConfig } from '../../src/ha/config.ts';
import { words } from '../../src/app/lang/sv.ts';

deadline(300000);
stepTimeout(60000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'problems-config-'));   // never the owner's settings

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'problems-'));
mkdirSync(shots, { recursive: true });
const viewerJs = builtViewer();
const fakes = await Bun.build({ entrypoints: [join(root, 'src/viewer/fakes.ts')], format: 'esm', target: 'browser' });
assert(fakes.success, String(fakes.logs));
const fakesJs = await fakes.outputs[0]!.text();
const fx = await viewerFixture('bungalow');

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body{margin:0;background:#222} #v{width:100vw;height:100vh}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">
import * as V from '/house-viewer.js'; import * as F from '/fakes.js';
window.V = V; window.F = F; window.ok = true;
</script>`;

const tails = ['ha-home-studio', 'ha-house3d'].map((repo) => repo + '/custom_components/home_studio/frontend');
const frontend = [process.env.HOME_STUDIO_FRONTEND, ...tails.flatMap((t) => [join(import.meta.dir, '../../..', t), join(homedir(), 'Projects', t)])]
  .find((d) => d && existsSync(join(d, 'home-studio-card.js')));
const preview = frontend && join(frontend, '../../../preview/preview.html');

const js = { headers: { 'content-type': 'text/javascript' } };
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (p === '/card' && preview) return new Response(Bun.file(preview), { headers: { 'content-type': 'text/html' } });
    if (p === '/house-viewer.js') return new Response(Bun.file(viewerJs), js);
    if (p === '/fakes.js') return new Response(fakesJs, js);
    if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(root, 'node_modules', p)), js);
    if (p === '/house.glb') return new Response(new Blob([fx.glb as BlobPart]));
    if (p === '/twin.json') return Response.json(fx.twin);
    if (p === '/vendor/house-viewer.js') {   // the card with the viewer built from this checkout
      const t = await Bun.file(viewerJs).text();
      return new Response(t.replace(/"three(\/examples\/jsm\/[^"]+)?"/g, (_m, sub) => '"./' + (sub ? sub.split('/').pop() : 'three.module.min.js') + '"'), js);
    }
    if (frontend && !p.includes('..')) { const f = Bun.file(join(frontend, p)); if (f.size) return new Response(f); }
    return new Response('not found', { status: 404 });
  },
}));

const fake = track(startFakeHa(FAKE_TOKEN, { live: true }));
const studio = serveEditor(() => new Map([['live', join(import.meta.dir, '../fixtures/live')]]), 0, true, undefined, false);

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const watch = (page: Page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
};

/** Marks shown now inside `root`. */
const shown = (page: Page, n: number, root = '#v') => page.waitForFunction(([n, root]) => [...document.querySelectorAll(root + ' .label.problem')]
  .filter((e: any) => e.style.display !== 'none' && e.getBoundingClientRect().width > 0).length === n, [n, root] as const);
async function press(page: Page, selector: string, touch: boolean, nth = 0): Promise<void> {
  const b = (await page.locator(selector).nth(nth).boundingBox())!;
  if (touch) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
const overlap = (page: Page, a: string, b: string) => page.evaluate(([a, b]) => {
  const x = document.querySelector(a)!.getBoundingClientRect(), y = document.querySelector(b)!.getBoundingClientRect();
  return x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom;
}, [a, b] as const);

interface Mark { entity: string; kind: string; incident: string | null; x: number; y: number; w: number; h: number }
const marks = (page: Page) => page.evaluate(() => [...document.querySelectorAll('#v .label.problem')].filter((e: any) => e.style.display !== 'none').map((e: any) => {
  const b = e.getBoundingClientRect();
  return { entity: e.dataset.entity, kind: e.dataset.kind, incident: e.dataset.incident ?? null, x: b.x, y: b.y, w: b.width, h: b.height };
})) as Promise<Mark[]>;
/** How many pixels of the mark's own colour the screen shows inside it. */
async function painted(page: Page, m: Mark, rgb: [number, number, number]): Promise<number> {
  const png = (await page.screenshot({ clip: { x: m.x, y: m.y, width: m.w, height: m.h } })).toString('base64');
  return page.evaluate(async ([png, rgb]) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')!;
    c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, bmp.width, bmp.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - rgb[0]) < 24 && Math.abs(d[i + 1]! - rgb[1]) < 24 && Math.abs(d[i + 2]! - rgb[2]) < 24) n++;
    return n;
  }, [png, rgb] as const);
}

try {
  for (const size of [{ name: '1440', width: 1440, height: 900, touch: false }, { name: '390', width: 390, height: 760, touch: true }]) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch });
    const page = await context.newPage();
    watch(page);
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitForFunction(() => (window as any).ok);
    const made = await page.evaluate(async (twin: any) => {
      const { V, F } = window as any;
      const ago = (m: number) => new Date(Date.now() - m * 60e3).toISOString();
      // three of the ground floor's lamps sit behind one hub; a fourth thing is low on battery
      const lamps = [...new Set(twin.lamps.filter((l: any) => l.floor === 'ground' && l.entity).map((l: any) => l.entity))] as string[];
      const lost = lamps.slice(0, 3), spare = lamps[3];
      const init = [F.entityState('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }), ...lamps.map((e) => F.entityState(e, 'on', {}, ago(1)))];
      const registry = {
        entities: Object.fromEntries(lamps.map((e, i) => [e, { device_id: 'd' + i, platform: 'zha' }])),
        devices: Object.fromEntries([['hub', { name: 'Hallway <hub>' }], ...lamps.map((_e, i) => ['d' + i, { name: 'Lamp ' + i, via_device_id: i < 3 ? 'hub' : null }])]),
      };
      const src = new F.FakeStateSource(init, { registry });
      const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twinUrl: '/twin.json', buildId: twin.build.id }, states: src,
        strict: true, quality: 'low', camera: { floor: 'ground' }, language: 'en' });
      const w = window as any;
      w.v = v; w.src = src; w.selected = [];
      v.on('select', (e: any) => w.selected.push(e.entityId));
      await v.ready;
      w.model = v.core._model;
      for (const e of lost) src.set(e, 'unavailable', {}, ago(40));
      if (spare) src.set(spare, 'on', { friendly_name: 'Window sensor', battery_level: 6 }, ago(1));
      return { lost, spare };
    }, fx.twin);
    assert.ok(made.lost.length === 3, 'the fixture has three ground floor lamps');
    await page.waitForFunction((e) => (window as any).src.snapshot()[e].state === 'unavailable' && !(window as any).v.core._hassDue, made.lost[0]!);
    assert.equal(await page.evaluate(() => document.querySelectorAll('#v .hv-problem, #v .hv-problems').length), 0, 'off by default');

    await page.evaluate(() => (window as any).v.setLayers(['lighting', 'problems']));
    const want = 3 + (made.spare ? 1 : 0);
    await page.waitForFunction((n) => [...document.querySelectorAll('#v .label.problem')].filter((e: any) => e.style.display !== 'none' && e.getBoundingClientRect().width > 0).length === n, want);
    const list = await marks(page);
    for (const m of list) {
      assert.ok(Math.abs(m.w - 30) < 2 && Math.abs(m.h - 30) < 2, 'one size on screen: ' + m.w);
      assert.ok(m.x >= 0 && m.y >= 0 && m.x + m.w <= size.width && m.y + m.h <= size.height, 'on screen');
    }
    const gone = list.filter((m) => m.kind === 'unavailable');
    assert.deepEqual(gone.map((m) => m.entity).sort(), [...made.lost].sort());
    assert.deepEqual([...new Set(gone.map((m) => m.incident))], ['1'], 'one number for the shared cause');
    for (const m of gone) assert.ok(await painted(page, m, [198, 40, 40]) > 100, 'the red triangle is drawn');
    for (const m of list.filter((x) => x.kind === 'battery')) assert.ok(m.incident === null && await painted(page, m, [180, 72, 10]) > 80, 'the battery is drawn');
    const box = await page.textContent('#v .hv-problems');
    assert.match(box!, /3 devices lost since (\d+ \w+ )?\d\d:\d\d: Hallway <hub>/, box!);
    assert.equal(await page.evaluate(() => document.querySelectorAll('#v .hv-problems hub').length), 0, 'the name is text, not markup');
    await page.screenshot({ path: join(shots, `problems-${size.name}-marks.png`) });

    // a tap on a mark selects the device and says what is wrong, without toggling the lamp
    const m = gone[0]!, x = m.x + m.w / 2, y = m.y + m.h / 2;
    if (size.touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await page.waitForSelector('#v .hv-problems .detail');
    assert.equal(await page.evaluate(() => (window as any).selected.at(-1)), m.entity);
    const detail = (await page.textContent('#v .hv-problems .detail'))!;
    // with the date when it was yesterday: just after midnight
    assert.match(detail, /Lamp \d.*Unavailable since (\d{1,2} \w+ )?\d\d:\d\d.*Likely cause: hub or router down/s, detail);
    await page.screenshot({ path: join(shots, `problems-${size.name}-detail.png`) });
    await page.click('#v .hv-problems .close');
    await page.waitForSelector('#v .hv-problems .detail', { state: 'detached' });

    // they follow the states, in the same scene; nothing wrong, nothing drawn
    await page.evaluate((e) => (window as any).src.set(e, 'on', {}), made.lost[2]!);
    await page.waitForFunction((n) => document.querySelectorAll('#v .label.problem').length === n, want - 1);
    await page.evaluate(({ lost, spare }) => { const s = (window as any).src; for (const e of lost) s.set(e, 'on', {}); if (spare) s.set(spare, 'on', {}); }, made);
    await page.waitForFunction(() => !document.querySelector('#v .hv-problem, #v .hv-problems'));
    assert.ok(await page.evaluate(() => (window as any).v.core._model === (window as any).model), 'the scene was not rebuilt');
    await page.screenshot({ path: join(shots, `problems-${size.name}-nothing.png`) });
    // off again: everything it made is gone
    await page.evaluate((e) => (window as any).src.set(e, 'unavailable', {}), made.lost[0]!);
    await page.waitForSelector('#v .label.problem', { state: 'attached' });
    await page.evaluate(() => (window as any).v.setLayers(['lighting']));
    assert.equal(await page.evaluate(() => document.querySelectorAll('#v .hv-problem, #v .hv-problems').length + (window as any).v.core._tags.filter((t: any) => t.el.classList.contains('problem')).length), 0);
    await page.evaluate(() => (window as any).v.dispose());
    await context.close();
  }

  // ------------------------------------------------------------ Swedish, at night, on a phone
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
    const page = await context.newPage();
    watch(page);
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.waitForFunction(() => (window as any).ok);
    await page.evaluate(async ([twin, words]: any) => {
      const { V, F } = window as any;
      const ago = (m: number) => new Date(Date.now() - m * 60e3).toISOString();
      const lamps = [...new Set(twin.lamps.filter((l: any) => l.floor === 'ground' && l.entity).map((l: any) => l.entity))].slice(0, 3) as string[];
      V.ext.addWords('sv', words);
      const src = new F.FakeStateSource([F.entityState('sun.sun', 'below_horizon', { elevation: -20, azimuth: 0 }),
        ...lamps.map((e) => F.entityState(e, 'unavailable', {}, ago(40))),
        // things of other kinds that changed at the same moment: as after a restart, so "at least"
        ...['sensor.a', 'switch.b', 'update.c', 'binary_sensor.d', 'fan.e'].map((e) => F.entityState(e, 'off', {}, ago(40)))],
        { registry: { entities: Object.fromEntries(lamps.map((e, i) => [e, { device_id: 'd' + i, platform: 'zha' }])),
          devices: Object.fromEntries([['hub', { name: 'Hallen' }], ...lamps.map((_e, i) => ['d' + i, { name: 'Lampa ' + i, via_device_id: 'hub' }])]) } });
      const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twinUrl: '/twin.json', buildId: twin.build.id }, states: src,
        strict: true, quality: 'low', camera: { floor: 'ground' }, language: 'sv', layers: ['lighting', 'problems'] });
      (window as any).v = v;
      await v.ready;
    }, [fx.twin, words]);
    await shown(page, 3);
    assert.match((await page.textContent('#v .hv-problems'))!, /3 enheter borta sedan minst (\d+ \w+ )?\d\d:\d\d: Hallen/);
    await press(page, '#v .label.problem', true);
    await page.waitForSelector('#v .hv-problems .detail');
    assert.match((await page.textContent('#v .hv-problems .detail'))!, /Inte tillgänglig sedan minst .*Trolig orsak: hubb eller router/s);
    await page.screenshot({ path: join(shots, 'problems-390-swedish-night.png') });
    await context.close();
  }

  // ------------------------------------------------------------ Studio's Render: simulated states, then Live
  saveConfig({ url: fake.url, token: FAKE_TOKEN });
  for (const size of [{ name: '1440', width: 1440, height: 900, touch: false }, { name: '390', width: 390, height: 760, touch: true }]) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch, colorScheme: 'dark' });
    const page = await context.newPage();
    watch(page);
    await page.addInitScript(() => localStorage.setItem('home-studio:render-graphics', 'Low'));
    await page.goto(`${studio.url}?example=live&view=floor`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
    // (the Render button sits in a menu on a phone)
    await page.evaluate(() => (document.querySelector('#render-button') as HTMLButtonElement).click());
    await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && r.shown && r.shown === r.draftId(); }, null, { timeout: 90_000 });
    await page.click('.render-floors [data-floor=ground]');
    await page.click('.render-layers [data-layer=problems]');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.render-canvas .hv-problem, .hv-problems').length), 0, 'nothing wrong, nothing drawn');
    await page.screenshot({ path: join(shots, `problems-studio-${size.name}-nothing.png`) });
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.render-layers button')].every((b: any) => b.scrollWidth <= b.clientWidth)
      && document.querySelector('.render-layers')!.scrollWidth <= document.querySelector('.render-layers')!.clientWidth), 'the four layer buttons fit');
    const lamps = ['light.kitchen_spots', 'light.living_room_ceiling'];
    await page.evaluate((ids) => { const sim = (window as any).studio.render.sim; for (const id of ids) sim.set(id, 'unavailable', sim.state(id).attributes); }, lamps);
    await shown(page, 2, '.render-canvas');
    await press(page, '.render-canvas .label.problem', size.touch);
    await page.waitForSelector('.render-panel .hv-problems .detail');
    // the box is in Render's panel, so it covers neither the floor buttons nor the marks, also with a long floor list
    assert.ok(!(await overlap(page, '.render-panel .hv-problems', '.render-floors')), 'clear of the floors');
    const usable = () => page.evaluate(() => {
      const top = (e: Element) => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); };
      const floors = [...document.querySelectorAll('.render-floors > button')].filter((b) => top(b) !== b);
      const marks = [...document.querySelectorAll('.render-canvas .label.problem')].filter((m: any) => m.style.display !== 'none' && !(top(m) as Element)?.closest('.render-canvas'));
      const d = document.querySelector('.render-panel .hv-problems .detail')!, r = d.getBoundingClientRect(), p = document.querySelector('.render-panel')!.getBoundingClientRect();
      return { floors: floors.length, marks: marks.length, detail: r.top >= p.top - 1 && r.bottom <= Math.min(p.bottom, innerHeight) + 1 };
    });
    assert.deepEqual(await usable(), { floors: 0, marks: 0, detail: true });
    await page.evaluate(() => {
      const g = document.createElement('div');
      g.className = 'bgroup';
      for (let i = 0; i < 12; i++) g.append(Object.assign(document.createElement('button'), { textContent: 'Building floor ' + i }));
      document.querySelector('.render-floors')!.append(g);
    });
    assert.ok(!(await overlap(page, '.render-floors', '.render-panel')), 'a tall floor list stops short of the panel and scrolls');
    assert.deepEqual(await usable(), { floors: 0, marks: 0, detail: true });
    await page.screenshot({ path: join(shots, `problems-studio-${size.name}-tall-floors.png`) });
    await page.evaluate(() => document.querySelector('.render-floors .bgroup')!.remove());
    await page.screenshot({ path: join(shots, `problems-studio-${size.name}-simulated.png`) });

    await page.click('[data-source=live]');
    await page.waitForSelector('[data-live=status][data-status=live]');
    for (const id of lamps) fake.push(id, 'unavailable', {});
    // the fake's sensors carry an old time, so they are rightly marked silent too: look at the unavailable ones
    const dead = '.render-canvas .label.problem[data-kind=unavailable]';
    await page.waitForFunction((q) => [...document.querySelectorAll(q)].filter((e: any) => e.style.display !== 'none').length === 2, dead);
    await press(page, dead, size.touch);
    await page.waitForSelector('.render-panel .hv-problems .detail');
    assert.equal(await page.isVisible('.render-inspect'), false, 'one box, not two');
    await page.screenshot({ path: join(shots, `problems-studio-${size.name}-live.png`) });
    for (const id of lamps) fake.push(id, 'on', {});
    await page.waitForFunction((q) => !document.querySelector(q), dead);
    await context.close();
  }

  if (!preview || !existsSync(preview)) console.log('problems: card part skipped, ha-home-studio checkout or preview/preview.html not found');
  else for (const size of [{ name: '1440', width: 1440, height: 900, touch: false }, { name: '390', width: 390, height: 760, touch: true }]) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch });
    const page = await context.newPage();
    watch(page);
    await page.route('**/*', (r) => (r.request().url().startsWith('http://127.0.0.1:') || r.request().url().startsWith('data:') ? r.continue() : r.abort()));
    await page.goto(`http://127.0.0.1:${server.port}/card?quality=low&floor=ground&layers=lighting,problems`);
    await page.waitForFunction(() => (document.querySelector('home-studio-card') as any)?._ready, null, { timeout: 90_000 });
    const lost = await page.evaluate((twin: any) => {
      const c = document.querySelector('home-studio-card') as any, hass = c._hassBase();
      const ids = [...new Set(twin.lamps.filter((l: any) => l.floor === 'ground' && l.entity && hass.states[l.entity]).map((l: any) => l.entity))].slice(0, 3) as string[];
      const at = new Date(Date.now() - 40 * 60e3).toISOString();
      c.hass = { ...hass, states: { ...hass.states, ...Object.fromEntries(ids.map((e) => [e, { ...hass.states[e], state: 'unavailable', last_changed: at }])) },
        entities: { ...hass.entities, ...Object.fromEntries(ids.map((e, i) => [e, { device_id: 'p' + i, platform: 'zha' }])) },
        devices: { ...hass.devices, phub: { name: 'Hallway hub' }, ...Object.fromEntries(ids.map((_e, i) => ['p' + i, { name: 'Lamp ' + i, via_device_id: 'phub' }])) } };
      return ids;
    }, fx.twin);
    const card = 'home-studio-card';
    await page.waitForFunction((n) => [...(document.querySelector('home-studio-card') as any).shadowRoot.querySelectorAll('.label.problem')]
      .filter((x: any) => x.style.display !== 'none' && Math.abs(x.getBoundingClientRect().width - 30) < 2).length >= n, lost.length);
    await press(page, `${card} .label.problem[data-entity="${lost[0]}"]`, size.touch);
    await page.waitForSelector(`${card} .hv-problems .detail`);
    // clear of the card's own chips and buttons
    const hidden = await page.evaluate(() => {
      const root = (document.querySelector('home-studio-card') as any).shadowRoot, box = root.querySelector('.hv-problems').getBoundingClientRect();
      return [...root.querySelectorAll('button')].filter((b: any) => !b.closest('.hv-problems')).filter((b: any) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && getComputedStyle(b).visibility !== 'hidden' && r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom;
      }).map((b: any) => (b.textContent || b.getAttribute('aria-label') || b.className).trim());
    });
    await page.screenshot({ path: join(shots, `problems-card-${size.name}.png`) });
    assert.deepEqual(hidden, [], 'the box covers none of the card\'s buttons');
    await context.close();
  }
  assert.deepEqual(errors, [], 'no page errors');
  console.log('problems: ok; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true); studio.stop(true); fake.stop();
}
process.exit(0);
