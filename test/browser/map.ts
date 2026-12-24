// The house on the map (#406) in Chrome: bun test/browser/map.ts (installed Chrome or CHROME_PATH).
// The built viewer on the public bungalow, placed at a fictional spot (a public square) with a north angle and a few
// made-up neighbours: without `map` no tile is requested; with a local tile server the map is drawn round the plot
// and the neighbours stand as grey blocks. Screenshots go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';

deadline(300000);   // two swiftshader first-frames are single 20-50 s main-thread tasks at load average 100 (#456)
stepTimeout(120000);
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = mkdtempSync(join(tmpdir(), 'map-config-'));

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'map-'));
mkdirSync(shots, { recursive: true });
const viewerJs = builtViewer();
const fx = await viewerFixture('bungalow');
const twin = structuredClone(fx.twin) as any;
const [x0, y0, x1, y1] = twin.site.plot ?? [-12, -10, 24, 22];
twin.site.geo = { lat: 59.32507, lon: 18.07078, north: 20, anchor: [0, 0] };
const box = (x: number, y: number, w: number, d: number, h: number) => ({ p: [[x, y], [x + w, y], [x + w, y + d], [x, y + d]], h });
twin.site.context = [box(x1 + 6, y0, 12, 9, 7), box(x0 - 20, y0 + 4, 10, 14, 10), box(x0 + 2, y1 + 8, 16, 8, 6), box(x1 + 8, y1 + 10, 9, 9, 12)];

// a tile: a light street-map-like square with its coordinates, so scale and placement show in the picture
const tile = (z: string, x: string, y: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
<rect width="256" height="256" fill="#ece8df"/><rect x="0" y="118" width="256" height="20" fill="#fff"/><rect x="118" y="0" width="20" height="256" fill="#fff"/>
<rect x="20" y="20" width="80" height="80" fill="#d9d0c9"/><rect x="160" y="160" width="70" height="70" fill="#c8dfc0"/>
<rect width="256" height="256" fill="none" stroke="#b44" stroke-width="2"/><text x="8" y="250" font-size="14" fill="#844">${z}/${x}/${y}</text></svg>`;
let tiles = 0;
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:480px;height:320px}</style>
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
    if (p === '/twin.json') return Response.json(twin);
    const t = /^\/tiles\/(\d+)\/(\d+)\/(\d+)\.svg$/.exec(p);
    if (t) { tiles++; return new Response(tile(t[1], t[2], t[3]), { headers: { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' } }); }
    return new Response('not found', { status: 404 });
  },
}));

const T0 = performance.now(); let tl = T0;
const lap = (n: string) => { const n2 = performance.now(); console.log(`  [${n}] ${Math.round(n2 - tl)}ms (total ${Math.round(n2 - T0)})`); tl = n2; };
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  lap('launch');
  const page = await browser.newPage({ viewport: { width: 480, height: 320 } });
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  lap('goto');
  const mount = (map: unknown) => page.evaluate(async ({ id, map }: any) => {
    const { V } = window as any;
    if ((window as any).hv) (window as any).hv.dispose();
    const el = document.getElementById('v')!;
    const v = V.mount(el, { model: { glbUrl: '/house.glb', twinUrl: '/twin.json', buildId: id }, strict: true, quality: 'low',
      camera: { floor: 'outdoor' }, now: () => new Date('2026-06-21T10:00:00Z'), ...(map ? { map } : {}) });
    (window as any).hv = v;
    await v.ready;
    const names: string[] = [];
    v.core._scene.traverse((o: any) => { if (o.name === 'Map' || o.name === 'Neighbours') names.push(o.name + (o.isMesh ? ':mesh' : '')); });
    return names;
  }, { id: twin.build.id, map });

  // off by default: neighbours, no map, no tile requested
  const off = await mount(null);
  lap('mount-off');
  assert.ok(off.includes('Neighbours:mesh'), 'the neighbours are drawn');
  assert.ok(!off.includes('Map:mesh'), 'no map without the option');
  // the tile requests are made while the map is built, before `ready`: nothing to wait for
  assert.equal(tiles, 0, 'nothing is fetched while the map is off');

  lap('frames');
  const on = await mount({ tiles: `http://127.0.0.1:${server.port}/tiles/{z}/{x}/{y}.svg`, radius: 120, attribution: '© test tiles' });
  lap('mount-on');
  assert.ok(on.includes('Map:mesh'), 'the map is drawn');
  await page.waitForFunction(() => (window as any).hv.core._map.tiles.every((i: HTMLImageElement) => i.complete), null, { timeout: 120000, polling: 250 });
  lap('tiles');
  assert.ok(tiles > 0 && tiles <= 36, `tiles requested: ${tiles}`);
  assert.equal(await page.locator('.map-attribution').textContent(), '© test tiles');
  await page.evaluate(() => { const v = (window as any).hv; v.setCamera({ target: [8, 6, 0], distance: 140, azimuth: 200, polar: 55 }); });
  lap('camera');
  await page.screenshot({ path: join(shots, 'map-on.png') });
  lap('screenshot');
  assert.deepEqual(errors, [], 'no page errors');
  console.log(`map: ok (${tiles} tiles; ${shots})`);
} finally {
  await browser.close();
  server.stop(true);
}
process.exit(0);
