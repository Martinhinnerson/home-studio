// The building round a home (#917) in Chrome: bun test/browser/within.ts (installed Chrome or CHROME_PATH). A made-up flat
// on the third floor of a made-up L-shaped house. The built viewer: whole, see-through, cut and off without a new scene, a
// floor's view ending under it, nothing of it tapped, kept by reload(). The editor: the same in 3D, its outline in the
// plan, and not made again by a furniture edit. SHOTS=<folder> saves pictures (then also at 1440 and 390 px).
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, writeHouseGlb } from '../../src/build.ts';
import { loadHouse } from '../../src/core/index.ts';
import { builtViewer } from './build.ts';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';

deadline(300000);
stepTimeout(90000);
const root = join(import.meta.dir, '../..'), fixture = join(root, 'test/fixtures/within');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const readFile = async (p: string) => new Uint8Array(await Bun.file(p.startsWith('library:') ? join(root, 'library', p.slice(8)) : join(fixture, p)).arrayBuffer());
const made = await build(loadHouse(await Bun.file(join(fixture, 'house.yaml')).text()).house, { readFile, now: new Date('2026-01-01T12:00:00Z') });
const glb = writeHouseGlb(made), twin = JSON.parse(JSON.stringify(made.twin));
const viewerJs = builtViewer();
const PAGE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%} #v{width:100%;height:100%}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">import * as V from '/house-viewer.js'; window.V = V; window.ok = true;</script>`;
const site = track(Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(req) {
  const p = decodeURIComponent(new URL(req.url).pathname), js = { headers: { 'content-type': 'text/javascript' } };
  if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
  if (p === '/house-viewer.js') return new Response(Bun.file(viewerJs), js);
  if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(root, 'node_modules', p)), js);
  if (p === '/house.glb') return new Response(new Blob([glb as BlobPart]));
  if (p === '/twin.json') return Response.json(twin);
  return new Response('not found', { status: 404 });
} }));
const folder = mkdtempSync(join(tmpdir(), 'within-'));
cpSync(fixture, folder, { recursive: true });
const editor = serveEditor(() => new Map([['within', folder]]));

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const listen = (page: Page) => { page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); }); };

try {
  // --- the published view ------------------------------------------------------------------------
  const page = await browser.newPage({ viewport: shots ? { width: 1440, height: 900 } : { width: 640, height: 420 } });
  listen(page);
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: join(shots, name + '.png') }); } };
  await page.goto(`http://127.0.0.1:${site.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  await page.evaluate(async ({ id, quality }) => {
    const sun = { 'sun.sun': { entity_id: 'sun.sun', state: 'above_horizon', attributes: { elevation: 38, azimuth: 225 }, last_changed: '2026-06-21T10:00:00Z', last_updated: '2026-06-21T10:00:00Z' } };
    const v = (window as any).V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twinUrl: '/twin.json', buildId: id }, strict: true, quality, camera: { floor: 'outdoor' }, now: () => new Date('2026-06-21T13:00:00Z'), states: { snapshot: () => sun, subscribe: () => () => {} }, place: { latitude: 58.1, longitude: 14, timeZone: 'Europe/Stockholm' } });
    (window as any).hv = v;
    await v.ready;
  }, { id: twin.build.id, quality: shots ? 'high' as const : 'low' as const });
  const state = () => page.evaluate(() => { const v = (window as any).hv; return { ...v.getBuilding(), ...v.core._within.shown() }; });
  const mode = (m: string) => page.evaluate((m) => (window as any).hv.setBuilding(m), m);
  const n = twin.site.within.storeys.length + 1;
  const whole = await state();
  assert.deepEqual([whole.mode, whole.available, whole.visible, whole.levels, whole.of, whole.through], ['whole', true, true, n, n, false], 'whole from outside');
  assert.ok(whole.triangles < 6000, `${whole.triangles} triangles`);
  assert.ok(await page.evaluate(() => { const c = (window as any).hv.core; return c._within.group.children.length <= 4 && c._camera.position.distanceTo(c._controls.target) > 52; }), 'four things at most, seen from far enough');
  await shot('viewer-whole');
  // a tap on it reaches nothing of it: every hit is the model's
  assert.equal(await page.evaluate(() => {
    const c = (window as any).hv.core, P = c._camera.position, ray = c._ray ?? c._raycaster;
    let hits = 0;
    c._within.group.traverse((o: any) => { if (o.isMesh || o.isLine) { const out: unknown[] = []; o.raycast({ ray: { origin: P, direction: P.clone().negate().normalize() }, near: 0, far: 1e6, params: ray?.params }, out); hits += out.length; } });
    return hits;
  }), 0);
  const scene = await page.evaluateHandle(() => (window as any).hv.core._scene);
  await mode('through');
  assert.equal((await state()).through, true);
  await shot('viewer-through');
  await mode('cut');
  const cut = await state();
  assert.deepEqual([cut.levels, cut.cap, cut.through], [4, true, false], 'the home\'s storey is the last');
  await shot('viewer-cut');
  await mode('off');
  assert.equal((await state()).visible, false);
  await shot('viewer-off');
  await mode('whole');
  assert.ok(await page.evaluate((s) => (window as any).hv.core._scene === s, scene), 'the same scene throughout');
  await page.evaluate(() => (window as any).hv.setFloor('flat'));
  await page.waitForFunction(() => (window as any).hv.core._within.shown().levels === 3);
  assert.equal((await state()).cap, true, 'a flat area under the floor');
  await shot('viewer-floor');
  await page.evaluate(() => (window as any).hv.setFloor('outdoor'));
  await page.waitForFunction((n) => (window as any).hv.core._within.shown().levels === n, n);
  await mode('cut');
  await page.evaluate(() => (window as any).hv.reload());
  assert.deepEqual((({ mode, levels }) => [mode, levels])(await state()), ['cut', 4], 'reload keeps the choice');
  // a saved view may say how it is shown; one that does not leaves it (#924)
  assert.deepEqual(await page.evaluate(async () => {
    const v = (window as any).hv, own = v.getView(), out = [own.building];
    await v.setView({ ...own, building: 'through' }); out.push(v.getBuilding().mode);
    await v.setView({ id: 'plain', camera: own.camera }); out.push(v.getBuilding().mode);
    await v.setView({ ...own, building: 'off' }); out.push(v.getBuilding().mode);
    const a = v.getView().camera.position;
    out.push(Math.hypot(a[0] - own.camera.position[0], a[1] - own.camera.position[1], a[2] - own.camera.position[2]) < 0.01);
    return out;
  }), ['cut', 'through', 'through', 'off', true], 'the view, with its camera');
  await mode('whole');
  if (shots) {
    await page.waitForTimeout(500);
    for (const [name, cam] of [['viewer-street', { target: [2, 0, 0], distance: 60, azimuth: 200, polar: 86 }], ['viewer-above', { target: [4, 4, 0], distance: 75, azimuth: 150, polar: 30 }], ['viewer-near', { target: [5, -6, 1], distance: 20, azimuth: 195, polar: 78 }]] as const) {
      await page.evaluate((c) => (window as any).hv.setCamera(c), cam);
      await shot(name);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { const v = (window as any).hv; v.setFloor('flat'); v.setFloor('outdoor'); });
    await shot('viewer-390');
  }
  // an older twin has none, and nothing changes
  assert.deepEqual(await page.evaluate(async ({ id, twin }) => {
    const { V, hv } = window as any;
    hv.dispose();
    const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twin, buildId: id }, strict: true, quality: 'low', camera: { floor: 'outdoor' } });
    await v.ready;
    v.setBuilding('cut');
    const out = v.getBuilding();
    v.dispose();
    return out;
  }, { id: twin.build.id, twin: { ...twin, site: { ...twin.site, within: undefined } } }), { mode: 'cut', available: false });
  await page.close();

  // --- the editor --------------------------------------------------------------------------------
  const open = async (width: number, height: number, view: string) => {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    const p = await context.newPage();
    listen(p);
    await p.goto(editor.url + `?example=within&view=${view}`);
    await p.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.ed.lastBuild && (window as any).studio.vp.model.children.length);
    return { p, context };
  };
  const { p: ed, context } = await open(1440, 900, 'floor');
  const held = () => ed.evaluate(() => (window as any).studio.within.held());
  const snap = async (name: string, p = ed) => { if (shots) { await p.waitForTimeout(900); await p.screenshot({ path: join(shots, name + '.png') }); } };
  await ed.waitForFunction(() => (window as any).studio.within.held()?.levels === 3);
  assert.deepEqual((({ visible, cap, built }) => [visible, cap, built])(await held()), [true, true, 1]);
  await snap('editor-floor');
  // furniture moved: the building is the one that was made
  await ed.evaluate(() => { const { ed } = (window as any).studio; (window as any).builds = ed.lastBuild; ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [2.4, 0.5])); });
  await ed.waitForFunction(() => (window as any).studio.ed.lastBuild !== (window as any).builds);
  assert.equal((await held()).built, 1, 'not made again');
  // the whole plot: all of it, in view
  await ed.evaluate(() => (window as any).studio.setSite());
  await ed.waitForFunction((n) => (window as any).studio.vp.site && (window as any).studio.within.held().levels === n, n);
  await snap('editor-whole');
  for (const [m, levels, through] of [['through', n, true], ['cut', 4, false]] as const) {
    await ed.evaluate((m) => (window as any).studio.within.mode(m), m);
    await ed.waitForFunction(([l, t]) => { const h = (window as any).studio.within.held(); return h.levels === l && h.through === t; }, [levels, through] as const);
    await snap(`editor-${m}`);
  }
  // a view saved now has the building cut; showing it again does not change the choice kept in this browser (#924)
  const kept = () => ed.evaluate(() => localStorage.getItem('home-studio:building-round'));
  await ed.click('#views-button');
  await ed.click('#views-add');
  await ed.fill('#views-input', 'Cut');
  await ed.keyboard.press('Enter');
  assert.equal(await ed.evaluate(() => (window as any).studio.ed.raw.views[0].building), 'cut');
  assert.match(await ed.innerText('#vw-show-cut'), /building cut/);
  await ed.evaluate(() => (window as any).studio.within.mode('off'));
  await ed.waitForFunction(() => !(window as any).studio.within.held().visible);
  await ed.click('#vw-show-cut');
  await ed.waitForFunction(() => { const h = (window as any).studio.within.held(); return h.visible && h.levels === 4; });
  assert.equal(await kept(), 'off', 'the person\'s own choice');
  await snap('editor-view-cut');
  await ed.click('#views-close');
  await ed.evaluate(() => (window as any).studio.within.mode('whole'));
  await ed.waitForFunction((n) => (window as any).studio.within.held().levels === n, n);
  // the plan: a faint outline under the drawing, on the plot and on the floor
  await ed.click('#views [data-view=plan]');
  await ed.waitForFunction(() => (window as any).studio.vp.mode === 'plan' && document.querySelectorAll('.plan-within').length === 1);
  const look = () => ed.evaluate(() => { const c = getComputedStyle(document.querySelector('.plan-within')!); return [c.fill, c.stroke, Number(c.fillOpacity) > 0.9]; });
  assert.deepEqual(await look(), ['rgb(236, 233, 226)', 'rgb(107, 111, 115)', true], 'light and solid on the lawn');
  await snap('editor-plan-site');
  await ed.evaluate(() => document.querySelector<HTMLInputElement>('#dark-canvas')!.click());
  await ed.emulateMedia({ colorScheme: 'dark' });
  await ed.waitForFunction(() => document.documentElement.dataset.canvas === 'dark');
  assert.deepEqual(await look(), ['rgb(44, 47, 48)', 'rgb(158, 164, 170)', true], 'and in the dark drawing area');
  await snap('editor-plan-site-dark');
  await ed.emulateMedia({ colorScheme: 'light' });
  await ed.waitForFunction(() => document.documentElement.dataset.canvas !== 'dark');
  // side by side: the 3D pane has the building as the editor's 3D, by the same choice, beside a plan
  await ed.click('#split-view');
  const pane = (levels: number, through = false) => ed.waitForFunction(([l, t]) => { const h = (window as any).studio.split.view?.within.held(); return h?.visible && h.levels === l && h.through === t; }, [levels, through] as const);
  await pane(n);
  assert.ok(await ed.evaluate(() => { const v = (window as any).studio.split.view, b = v.within.box(), at = v.controls.target; return at.x > b.min.x && at.x < b.max.x && v.camera.position.distanceTo(at) > 40 && !(window as any).studio.within.held().visible; }), 'all of it in view, and not in the plan pane');
  await snap('split-site');
  await ed.evaluate(() => (window as any).studio.within.mode('through'));
  await pane(n, true);
  await ed.evaluate(() => (window as any).studio.within.mode('cut'));
  await pane(4);
  await snap('split-cut');
  await ed.evaluate(() => (window as any).studio.within.mode('off'));
  await ed.waitForFunction(() => (window as any).studio.split.view.within.held().visible === false);
  await ed.evaluate(() => (window as any).studio.within.mode('whole'));
  await ed.click('#floors button:has-text("Flat")');
  await pane(3);
  await snap('split-floor');
  await ed.evaluate(() => { const { ed } = (window as any).studio; (window as any).builds = ed.lastBuild; ed.edit((d: any) => d.set(['floors', 0, 'furniture', 0, 'at'], [2.6, 0.5])); });
  await ed.waitForFunction(() => (window as any).studio.ed.lastBuild !== (window as any).builds);
  assert.equal(await ed.evaluate(() => (window as any).studio.split.view.within.held().built), 1, 'not made again in the pane');
  await ed.click('#split-view');
  await ed.waitForFunction(() => !(window as any).studio.split.view);
  await context.close();
  const plan = await open(1440, 900, 'plan');
  await plan.p.waitForFunction(() => document.querySelectorAll('.plan-within').length === 1);
  assert.ok(await plan.p.evaluate(() => { const a = document.querySelector('.plan-within')!, b = document.querySelector('[data-room-index]')!; return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); }), 'under the rooms');
  await snap('editor-plan', plan.p);
  await plan.p.evaluate(() => (window as any).studio.within.mode('off'));
  await plan.p.waitForFunction(() => !document.querySelector('.plan-within'));
  await plan.context.close();
  if (shots) for (const view of ['floor', 'plan']) { const s = await open(390, 844, view); await snap(`editor-${view}-390`, s.p); if (view === 'floor') { await s.p.evaluate(() => (window as any).studio.within.mode('whole')); } await s.context.close(); }
  assert.deepEqual(errors, []);
  console.log('within: ok');
} finally {
  await browser.close();
  editor.stop?.(true);
  site.stop(true);
}
process.exit(0);
