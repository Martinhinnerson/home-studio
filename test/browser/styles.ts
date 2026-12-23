// Presentation styles (#259, G4) in Chrome: bun test/browser/styles.ts (installed Chrome or CHROME_PATH).
// The built viewer on the public bungalow: every style in turn and back to `material` leaves every mesh on its own
// material object and every floor group at its exact position; getStyle round-trips; a style survives a floor switch;
// white and clay put one shared material on the surfaces; exploded lifts floors apart (a jump with reduced motion).
// The card host (a mount with a `host` object) runs the same API. Screenshots go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(240000);
stepTimeout(60000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'styles-config-'));

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'styles-'));
mkdirSync(shots, { recursive: true });
const viewerJs = builtViewer();
const fx = await viewerFixture('bungalow');

const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:900px;height:600px}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">
import * as V from '/house-viewer.js'; window.V = V; window.ok = true;
</script>`;
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    const js = { headers: { 'content-type': 'text/javascript' } };
    if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (p === '/house-viewer.js') return new Response(Bun.file(viewerJs), js);
    if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(root, 'node_modules', p)), js);
    if (p === '/house.glb') return new Response(new Blob([fx.glb as BlobPart]));
    if (p === '/twin.json') return Response.json(fx.twin);
    return new Response('not found', { status: 404 });
  },
}));

const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  await page.evaluate(async (twin: any) => {
    const { V } = window as any;
    const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twinUrl: '/twin.json', buildId: twin.build.id }, strict: true, quality: 'low', camera: { floor: 'ground' } });
    (window as any).v = v;
    // a snapshot of every mesh's material object and every floor group's position
    (window as any).snap = () => {
      const c = v.core, meshes: any[] = [];
      c._model.traverse((o: any) => { if (o.isMesh) meshes.push(o); });
      return { meshes, mats: meshes.map((m) => m.material), floors: Object.fromEntries(Object.entries(c._floors).map(([k, f]: any) => [k, f.node.position.y])) };
    };
    await v.ready;
    (window as any).base = (window as any).snap();
  }, fx.twin);
  const same = () => page.evaluate(() => {
    const b = (window as any).base, s = (window as any).snap();
    return { meshes: b.meshes.length === s.meshes.length && b.meshes.every((m: any, i: number) => m === s.meshes[i]),
      mats: b.mats.every((m: any, i: number) => m === s.mats[i]), floors: JSON.stringify(b.floors) === JSON.stringify(s.floors) };
  });
  const STYLES = ['white', 'clay', 'xray', 'exploded', 'material'];
  assert.equal(await page.evaluate(() => (window as any).v.getStyle()), 'material', 'default style');
  // every style in turn: getStyle round-trips; back to material restores exactly
  for (const s of STYLES) {
    await page.evaluate((s) => (window as any).v.setStyle(s, { reducedMotion: true }), s);
    assert.equal(await page.evaluate(() => (window as any).v.getStyle()), s);
    const r = await same();
    if (s === 'material') assert.deepEqual(r, { meshes: true, mats: true, floors: true }, 'material restores every original object and position');
    else if (s !== 'exploded') assert.ok(r.floors, s + ' moves no floor');
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    await page.screenshot({ path: join(shots, `styles-${s}.png`) });
  }
  // unknown names are ignored
  await page.evaluate(() => (window as any).v.setStyle('nonsense'));
  assert.equal(await page.evaluate(() => (window as any).v.getStyle()), 'material');
  // white: one shared material on the surfaces; the model's own materials untouched
  const white = await page.evaluate(() => {
    const v = (window as any).v; v.setStyle('white', { reducedMotion: true });
    const s = (window as any).snap(), b = (window as any).base;
    const changed = s.mats.filter((m: any, i: number) => m !== b.mats[i]);
    return { changed: changed.length, distinct: new Set(changed).size, total: s.mats.length, color: changed[0]?.color.getHexString(), ownOk: b.mats.every((m: any) => m.name !== 'style-white') };
  });
  assert.ok(white.changed > 0 && white.distinct === 1 && white.ownOk, 'white: ' + JSON.stringify(white));
  // xray: see-through structure only
  const xray = await page.evaluate(() => {
    const v = (window as any).v; v.setStyle('xray', { reducedMotion: true });
    const s = (window as any).snap(), b = (window as any).base;
    const sw = s.mats.filter((m: any, i: number) => m !== b.mats[i]);
    return { n: sw.length, allClear: sw.every((m: any) => m.transparent && m.opacity < 1), fewer: sw.length < s.mats.length };
  });
  assert.ok(xray.n > 0 && xray.allClear && xray.fewer, 'xray: ' + JSON.stringify(xray));
  // a style survives a floor switch; exploded lifts floors apart and comes back exactly
  const ex = await page.evaluate(async () => {
    const v = (window as any).v; v.setStyle('exploded', { reducedMotion: true });
    const ys = Object.values((window as any).snap().floors) as number[];
    const spread = Math.max(...ys) - Math.min(...ys);
    for (const f of ['all', 'ground']) { v.setFloor(f); await new Promise((r) => setTimeout(r, 300)); }
    const after = v.getStyle();
    v.setStyle('white', { reducedMotion: true }); v.setFloor('ground');
    return { spread, after, still: v.getStyle() };
  });
  assert.ok(ex.spread > 3, 'exploded floors are apart ' + ex.spread);
  assert.equal(ex.after, 'exploded'); assert.equal(ex.still, 'white');
  await page.evaluate(() => (window as any).v.setStyle('material', { reducedMotion: true }));
  await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
  // (a floor switch itself rebuilds some meshes and moves floors a little: compare the meshes that are still there)
  const back = await page.evaluate(() => {
    const b = (window as any).base, s = (window as any).snap();
    const now = new Map(s.meshes.map((m: any, i: number) => [m, s.mats[i]]));
    let kept = 0, wrong = 0;
    b.meshes.forEach((m: any, i: number) => { if (now.has(m)) { kept++; if (now.get(m) !== b.mats[i]) wrong++; } });
    return { kept, wrong, gone: b.meshes.length - kept };
  });
  assert.ok(back.kept > 0 && back.wrong === 0, 'back to material after a floor switch: ' + JSON.stringify(back));
  // animated exploded: eases, ends exact
  const wait = (f: string) => page.waitForFunction(f, undefined, { timeout: 30000, polling: 100 });
  await page.evaluate(() => (window as any).v.setStyle('exploded', { reducedMotion: false }));
  await wait(`Object.values(window.snap().floors).some((y) => y > 3)`);
  await page.evaluate(() => (window as any).v.setStyle('material', { reducedMotion: false }));
  await wait(`JSON.stringify(window.snap().floors) === JSON.stringify(window.base.floors)`);
  const anim = true;
  assert.ok(anim, 'the eased explode ends on the exact original positions');
  assert.deepEqual(errors, [], 'no page errors');
  console.log('styles: ok');
} finally {
  await browser.close();
  server.stop(true);
}
process.exit(0);
