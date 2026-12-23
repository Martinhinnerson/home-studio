// Saved views (#258, G3) in Chrome: bun test/browser/views.ts (installed Chrome or CHROME_PATH).
// The built viewer on the public bungalow: getView/setView round trip, a timed transition that ends exactly on the
// view, reduced motion jumping at once, layers/floor/cutaway restored, playPath ending on the last view.
// Screenshots go to KEEP_PNG (a folder) or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track, type Page } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(240000);
stepTimeout(60000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'views-config-'));   // never the owner's settings

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'views-'));
mkdirSync(shots, { recursive: true });
const viewerJs = builtViewer();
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

const errors: string[] = [];
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);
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
    await v.ready;
  }, fx.twin);
  const near = (a: number[], b: number[], eps = 0.01) => a.every((x, i) => Math.abs(x - b[i]) < eps);
  const A = { id: 'a', camera: { position: [12, -10, 9], target: [4, 3, 1] }, floor: 'ground', cutaway: true, layers: ['temperature'] };
  const B = { id: 'b', camera: { position: [-3, 14, 6], target: [5, 2, 1] }, floor: 'all', cutaway: false, layers: ['lighting', 'availability'] };
  // an instant move, with reduced motion: nothing animates
  await page.evaluate((a) => (window as any).v.setView(a, { transition: 600, reducedMotion: true }), A);
  let got: any = await page.evaluate(() => (window as any).v.getView());
  assert.ok(near(got.camera.position, A.camera.position) && near(got.camera.target, A.camera.target), 'reduced motion: the camera is there at once ' + JSON.stringify(got.camera));
  assert.equal(got.floor, 'ground'); assert.equal(got.cutaway, true); assert.deepEqual(got.layers, ['temperature']);
  // a timed move: not there yet right after the call (sampled before any frame), exactly there at the end
  const mid = await page.evaluate(async (b) => {
    const v = (window as any).v, done = v.setView(b, { transition: 4000, reducedMotion: false });
    const m = v.getView().camera.position;
    await done;
    return { m, end: v.getView() };
  }, B);
  assert.ok(!near(mid.m, B.camera.position, 0.5), 'not there yet when the move starts ' + JSON.stringify(mid.m));
  assert.ok(near(mid.end.camera.position, B.camera.position) && near(mid.end.camera.target, B.camera.target), 'the end is exact');
  assert.equal(mid.end.floor, 'all'); assert.equal(mid.end.cutaway, false); assert.deepEqual(mid.end.layers, ['lighting', 'availability']);
  // a new move replaces a running one
  got = await page.evaluate(async ([a, b]: any[]) => {
    const v = (window as any).v, first = v.setView(a, { transition: 2000, reducedMotion: false });
    await new Promise((r) => setTimeout(r, 100));
    await v.setView(b, { transition: 0 }); await first;
    return v.getView();
  }, [A, B]) as any;
  assert.ok(near(got.camera.position, B.camera.position), 'the later view wins');
  // a path ends on its last waypoint
  got = await page.evaluate(async ([a, b]: any[]) => {
    const v = (window as any).v;
    await v.playPath([{ at: 0, view: a }, { at: 0.4, view: b }], { reducedMotion: false });
    return v.getView();
  }, [A, B]) as any;
  assert.ok(near(got.camera.position, B.camera.position) && got.floor === 'all', 'playPath ends on the last view');
  await page.screenshot({ path: join(shots, 'views-1.png') });
  assert.deepEqual(errors, [], 'no page errors');
  console.log('views: ok');
} finally {
  await browser.close();
  server.stop(true);
}
process.exit(0);
