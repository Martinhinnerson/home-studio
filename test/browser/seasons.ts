// Simulated seasons (#326): bun test/browser/seasons.ts (installed Chrome or CHROME_PATH).
//  1. The shared viewer on a public example with live (fake) states: off by default; winter and summer from one camera give different pictures
//     with identical camera parameters; the pill says "Simulated"; null restores the live look exactly.
//  2. The CLI: `seasons --all` writes a labelled grid, every tile from the same camera.
// Pictures go to KEEP_PNG (a folder) or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
import { viewerFixture } from '../fixtures/viewer/build.ts';
import { runSeasons } from '../../src/cli/seasons.ts';
stepTimeout(90000);
deadline(300000);

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'seasons-browser-'));
const W = 640, H = 420;
const house = await viewerFixture('bungalow');
const viewerJs = builtViewer();
const fakes = await Bun.build({ entrypoints: [join(root, 'src/viewer/fakes.ts')], format: 'esm', target: 'browser' });
assert(fakes.success, String(fakes.logs));
const fakesJs = await fakes.outputs[0]!.text();
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:${W}px;height:${H}px}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">import * as V from '/house-viewer.js'; import * as F from '/fakes.js'; window.V = V; window.F = F; window.ok = true;</script>`;
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(req) {
    const p = decodeURIComponent(new URL(req.url).pathname);
    const js = { headers: { 'content-type': 'text/javascript' } };
    if (p === '/') return new Response(PAGE, { headers: { 'content-type': 'text/html' } });
    if (p === '/house-viewer.js') return new Response(Bun.file(viewerJs), js);
    if (p === '/fakes.js') return new Response(fakesJs, js);
    if (p.startsWith('/three/') && !p.includes('..')) return new Response(Bun.file(join(root, 'node_modules', p)), js);
    if (p === '/h/house.glb') return new Response(new Blob([house.glb as BlobPart]));
    if (p === '/h/twin.json') return Response.json(house.twin);
    return new Response('not found', { status: 404 });
  },
}));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, timezoneId: 'Europe/Stockholm' });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  const camera = { floor: 'outdoor', target: [4, 3.8, 1.4], distance: 60, azimuth: 197.75, polar: 37.67 };
  await page.evaluate(async (camera) => {
    const { V, F } = window as any;
    // live (observed) states: a cloudy June noon with the porch lantern off
    const states = new F.FakeStateSource([F.entityState('sun.sun', 'above_horizon', { elevation: 50, azimuth: 180 }),
      F.entityState('weather.home', 'cloudy', { temperature: 17, wind_speed: 0 }), F.entityState('light.front_door_lantern', 'off')]);
    const v = V.mount(document.getElementById('v'), { model: { glbUrl: '/h/house.glb', twinUrl: '/h/twin.json' }, profile: 'draft', states,
      place: { latitude: 59.33, longitude: 18.06 }, now: () => new Date('2026-06-21T10:00:00Z'), camera, statusBadge: false, features: { traffic: false } });
    (window as any).v = v;
    await v.ready;
  }, camera);
  const shot = async (season: object | null) => {
    const r = await page.evaluate(async ({ season, camera }) => {
      const v = (window as any).v;
      v.setSeason(season);
      v.setCamera(camera);
      for (let i = 0; i < 4; i++) { v.invalidate(); await new Promise((r) => requestAnimationFrame(r)); }
      return { cam: v.getCamera(), info: v.getSeason(), pill: document.querySelector('.hv-season')?.textContent ?? null };
    }, { season, camera });
    return { ...r, png: await page.locator('#v').screenshot() };
  };
  const live = await shot(null);
  assert.equal(live.info, null, 'off by default');
  assert.equal(live.pill, null);
  const winter = await shot({ date: '2027-01-15T15:00:00Z' });
  const summer = await shot({ season: 'summer' });
  writeFileSync(join(shots, 'viewer-winter.png'), winter.png);
  writeFileSync(join(shots, 'viewer-summer.png'), summer.png);
  assert.deepEqual(winter.cam, summer.cam, 'the same camera for both seasons');
  assert.ok(!winter.png.equals(summer.png), 'winter and summer look different');
  assert.equal(winter.info.season, 'winter');
  assert.ok(winter.info.snow > 0.8 && winter.info.bare > 0.9 && winter.info.lightsOn, 'winter: snow, bare trees, lights after sunset');
  assert.ok(summer.info.snow === 0 && summer.info.bare === 0 && !summer.info.lightsOn, 'summer noon: none of it');
  assert.equal(winter.info.simulated, true);
  assert.match(winter.pill!, /Simulated: winter, 15 Jan 2027 16:00 — not observed weather/);
  const back = await shot(null);
  writeFileSync(join(shots, 'viewer-live.png'), live.png);
  writeFileSync(join(shots, 'viewer-back.png'), back.png);
  assert.equal(back.info, null);
  assert.equal(back.pill, null, 'the pill goes with the season');
  assert.ok(back.png.equals(live.png), 'turned off, the live look comes back exactly');
  assert.deepEqual(errors, []);
  console.log(`viewer: winter and summer differ from one camera; off restores the live picture (${shots})`);
} finally { await browser.close(); server.stop(true); }

// the CLI's grid
const yaml = readFileSync(join(root, 'test/fixtures/viewer/bungalow/house.yaml'), 'utf8')
  .replace('site:\n', 'site:\n  latitude: 59.33\n  longitude: 18.06\n')
  .replace('name: Birch}', 'name: Birch, planted: 2024}');
const dir = mkdtempSync(join(tmpdir(), 'seasons-cli-'));
writeFileSync(join(dir, 'house.yaml'), yaml);
let out: any;
const sheet = join(shots, `sheet-${Date.now()}.png`);
assert.equal(await runSeasons([join(dir, 'house.yaml'), '-o', sheet, '--all', '--time', '16:00', '--tz', 'Europe/Stockholm', '--width', '400'], (o) => { out = o; }), 0);
assert.equal(out.tiles.length, 4);
assert.deepEqual(out.tiles.map((t: any) => t.season), ['spring', 'summer', 'autumn', 'winter']);
for (const t of out.tiles) {
  assert.deepEqual(t.camera, out.tiles[0].camera, 'every tile from the same camera');
  assert.match(t.label, /^Simulated: \w+, \d+ \w+ 16:00 — not observed weather$/);
  assert.ok(Object.keys(t.facades).length > 0, 'facade sun hours');
}
assert.equal(out.tiles[3].lightsOn, true);
assert.ok(out.tiles[0].grown >= 1, 'the planted birch grows');
const png = readFileSync(sheet);
assert.equal(png.readUInt32BE(16), out.width);
console.log(`seasons CLI: ${out.width}x${out.height} grid, 4 labelled tiles, one camera -> ${sheet}`);
