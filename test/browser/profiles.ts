// Rendering profiles (#272): bun test/browser/profiles.ts (installed Chrome or CHROME_PATH).
//  1. The CLI render path: `preview` (iso) with the default profile, draft, twice on a public example house gives
//     byte-identical PNGs; studio and presentation renders differ from it.
//  2. The shared viewer on both public houses in each profile, with a fixed clock, sun and camera: checks that the
//     profile is applied (pixel ratio, shadows, SSAO, environment) and measures time to first frame, the average
//     frame gap of a 60-frame orbit (capped by the profile's frame rate), the average synchronous draw time (the GPU
//     work of one frame, read back), JS heap and renderer.info, and a visual difference score between profiles.
//  3. Fallback: a GPU whose max texture size is too small for presentation's shadow map steps down to studio and says
//     why (profile event, console info).
// Screenshots go to KEEP_PNG (a folder) or a temporary folder. PROFILES_JSON=file writes the measurements.
import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
import { VIEWER_HOUSES, viewerFixture } from '../fixtures/viewer/build.ts';
import { runPreview } from '../../src/cli/preview.ts';
import { PROFILE_NAMES, PROFILES, targetMemoryMB } from '../../src/viewer/profiles.ts';
stepTimeout(90000);
deadline(420000);

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'profiles-browser-'));
const W = 1280, H = 800, DPR = 2, ORBIT = 60;

// ---------------------------------------------------------------- 1. CLI preview: draft is reproducible
const house = join(root, 'test/fixtures/viewer/small-villa/house.yaml');
const stamp = Date.now();
const cli: Record<string, { file: string; summary: any }> = {};
for (const [key, profile] of [['draft-a', undefined], ['draft-b', 'draft'], ['studio', 'studio'], ['presentation', 'presentation']] as const) {
  const file = join(shots, `cli-${key}-${stamp}.png`);
  let summary: any;
  await runPreview([house, '--out', file, '--fast', ...(profile ? ['--profile', profile] : [])], (o) => { summary = o; });
  cli[key] = { file, summary };
}
const bytes = (k: string) => readFileSync(cli[k]!.file);
assert.equal(cli['draft-a']!.summary.profile, 'draft', 'the CLI renders in draft by default');
if (!bytes('draft-a').equals(bytes('draft-b'))) {      // kept, to see what differs: not in the checkout, a landing's copy is removed (#915)
  const at = join(tmpdir(), 'home-studio-profiles-differ');
  mkdirSync(at, { recursive: true });
  for (const k of ['draft-a', 'draft-b']) copyFileSync(cli[k]!.file, join(at, `${k}-${stamp}.png`));
  assert.fail(`two draft renders of the same house are byte-identical; these are not: ${at}`);
}
assert.equal(cli.studio!.summary.shadows, true);
assert.ok(!bytes('studio').equals(bytes('draft-a')), 'studio (shadows) differs from draft');
assert.ok(!bytes('presentation').equals(bytes('studio')), 'presentation (2x, scaled down) differs from studio');
console.log(`CLI preview: draft twice byte-identical (${bytes('draft-a').length} bytes); studio and presentation differ`);

// ---------------------------------------------------------------- 2. the viewer in each profile
const viewerJs = builtViewer();
const fakes = await Bun.build({ entrypoints: [join(root, 'src/viewer/fakes.ts')], format: 'esm', target: 'browser' });
assert(fakes.success, String(fakes.logs));
const fakesJs = await fakes.outputs[0]!.text();
const houses = Object.fromEntries(await Promise.all(VIEWER_HOUSES.map(async (h) => [h, await viewerFixture(h)] as const)));
const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:${W}px;height:${H}px}</style>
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
    const m = /^\/h\/([\w-]+)\/(house\.glb|twin\.json)$/.exec(p);
    const f = m && houses[m[1]!];
    if (f) return m![2] === 'house.glb' ? new Response(new Blob([f.glb as BlobPart])) : Response.json(f.twin);
    return new Response('not found', { status: 404 });
  },
}));

const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
const rows: any[] = [];
try {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
  const page = await ctx.newPage();
  const errors: string[] = [], infos: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()); /* not the favicon */ if (m.text().startsWith('house viewer: rendering profile')) infos.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  const gpu = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2')!; const e = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); });

  /** `watch`: the viewer may step down after its first frames. Off where a profile is measured and compared: on a busy
   *  machine it would be another profile under this one's name. */
  const mountAndMeasure = (h: string, profile: string, watch: boolean) => page.evaluate(async ({ h, profile, twin, ORBIT, watch }) => {
    const { V, F } = window as any;
    const src = new F.FakeStateSource([F.entityState('sun.sun', 'above_horizon', { elevation: 35, azimuth: 200 }),
      F.entityState('weather.home', 'sunny', { temperature: 18, wind_speed: 0 })]);
    const el = document.getElementById('v')!;
    const t0 = performance.now();
    const v = V.mount(el, { model: { glbUrl: `/h/${h}/house.glb`, twinUrl: `/h/${h}/twin.json`, buildId: twin.build?.id }, states: src, strict: true,
      profile, profileFallback: watch, now: () => new Date('2026-06-21T11:00:00Z'), statusBadge: false,
      camera: { floor: 'outdoor', azimuth: 200, polar: 55 } });
    (window as any).lastV = v;
    await v.ready;
    const readyMs = performance.now() - t0;
    const raf = () => new Promise<number>((r) => requestAnimationFrame(r));
    for (let i = 0; i < 40 && v.getProfile().firstFramesMs == null; i++) await new Promise((r) => setTimeout(r, 50));
    const core = v.core, r = core._renderer, gl = r.getContext(), cam = v.getCamera();
    // orbit: one step a frame, as a drag would
    const gaps: number[] = [];
    let last = await raf();
    for (let i = 1; i <= ORBIT; i++) {
      v.setCamera({ azimuth: (cam.azimuth + i * 2) % 360 });
      const t = await raf();
      gaps.push(t - last); last = t;
    }
    // synchronous draw cost: draw, then read one pixel back (waits for the GPU)
    const px = new Uint8Array(4); let draw = 0;
    for (let i = 0; i < 20; i++) {
      core._setCam({ azimuth: (cam.azimuth + i * 3) % 360 }, false);
      if (r.shadowMap.enabled) r.shadowMap.needsUpdate = true;
      const t = performance.now(); core._draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); draw += performance.now() - t;
    }
    v.setCamera(cam);
    await raf(); await raf(); await raf();
    const mem = (performance as any).memory;
    return {
      info: v.getProfile(), readyMs: Math.round(readyMs),
      frameMs: Math.round((gaps.reduce((a, b) => a + b, 0) / gaps.length) * 10) / 10,
      drawMs: Math.round((draw / 20) * 10) / 10,
      heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
      geometries: r.info.memory.geometries, textures: r.info.memory.textures, calls: r.info.render.calls, triangles: r.info.render.triangles,
      pixelRatio: r.getPixelRatio(), shadows: r.shadowMap.enabled, mapSize: core._sun.shadow.mapSize.x, ao: !!core._ao, env: !!core._scene.environment,
      antialias: !!gl.getContextAttributes().antialias, fps: core._prof.maxFps,
      gaps: core._probeGaps,
    };
  }, { h, profile, twin: houses[h]!.twin, ORBIT, watch });

  const images: Record<string, string> = {}, cold: Record<string, number> = {}, first: Record<string, number> = {};
  // round 0: cold (first mount of each house and profile: GLB parse, shader compiles); round 1 is reported
  for (const round of [0, 1]) for (const h of VIEWER_HOUSES) {
    for (const profile of PROFILE_NAMES) {
      const m = await mountAndMeasure(h, profile, !round);
      if (m.info.profile !== profile) {
        console.log(`${h} ${profile}: stepped down to ${m.info.profile}: ${m.info.reason}`);
        assert.ok(!round && /first frames took/.test(m.info.reason), 'only after slow first frames, and only when it may');
      }
      if (!round) { first[`${h}/${profile}`] = m.info.firstFramesMs; cold[`${h}/${profile}`] = m.info.firstFrameMs; await page.evaluate(() => (window as any).lastV.dispose()); continue; }
      const p = PROFILES[profile];
      assert.equal(m.shadows, p.shadows !== 'off', `${h} ${profile}: shadows`);
      assert.equal(m.ao, p.ssao, `${h} ${profile}: SSAO`);
      assert.equal(m.env, p.environment, `${h} ${profile}: environment`);
      assert.equal(m.antialias, p.antialias, `${h} ${profile}: antialias`);
      if (p.shadows !== 'off') assert.equal(m.mapSize, p.shadowMapSize, `${h} ${profile}: shadow map`);
      if (m.info.profile === 'draft') assert.equal(m.pixelRatio, 1, 'draft draws at pixel ratio 1 on a 2x screen');
      assert.ok(m.info.firstFrameMs > 0 && first[`${h}/${profile}`]! > 0, `${h} ${profile}: first frames timed`);
      const file = join(shots, `viewer-${h}-${profile}.png`);
      const png = await page.locator('#v').screenshot({ path: file, scale: 'css' });
      images[`${h}/${profile}`] = 'data:image/png;base64,' + png.toString('base64');
      await page.evaluate(() => (window as any).lastV.dispose());
      rows.push({ house: h, profile, gpu, estMB: targetMemoryMB(p, W, H, m.pixelRatio), ...m, info: undefined,
        firstFrameMs: m.info.firstFrameMs, coldFirstFrameMs: cold[`${h}/${profile}`], firstFramesMs: first[`${h}/${profile}`] });
    }
  }
  // visual difference: mean absolute difference of RGB, in percent of full scale
  const diff = (a: string, b: string) => page.evaluate(async ([a, b]) => {
    const load = (s: string) => new Promise<HTMLImageElement>((res) => { const i = new Image(); i.onload = () => res(i); i.src = s; });
    const [ia, ib] = await Promise.all([load(a!), load(b!)]);
    const data = (i: HTMLImageElement) => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d')!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const da = data(ia), db = data(ib);
    let s = 0;
    for (let k = 0; k < da.length; k += 4) s += Math.abs(da[k]! - db[k]!) + Math.abs(da[k + 1]! - db[k + 1]!) + Math.abs(da[k + 2]! - db[k + 2]!);
    return Math.round((s / ((da.length / 4) * 3 * 255)) * 10000) / 100;
  }, [a, b]);
  const diffs: Record<string, number> = {};
  for (const h of VIEWER_HOUSES) {
    for (const [a, b] of [['draft', 'studio'], ['studio', 'presentation'], ['draft', 'presentation']]) diffs[`${h} ${a}-${b}`] = await diff(images[`${h}/${a}`]!, images[`${h}/${b}`]!);
    assert.ok(diffs[`${h} draft-studio`]! > diffs[`${h} studio-presentation`]!, `${h}: draft differs more from studio than studio from presentation`);
  }

  // ---------------------------------------------------------------- 3. fallback on a constrained GPU
  const fallback = await page.evaluate(async ({ twin }) => {
    const { V } = window as any;
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const get = C.prototype.getParameter;
      C.prototype.getParameter = function (this: WebGLRenderingContext, p: number) { return p === 0x0d33 ? 2048 : get.call(this, p); };   // MAX_TEXTURE_SIZE
    }
    const events: any[] = [];
    const v = V.mount(document.getElementById('v')!, { model: { glbUrl: '/h/bungalow/house.glb', twinUrl: '/h/bungalow/twin.json', buildId: twin.build?.id }, profile: 'presentation', strict: true });
    v.on('profile', (e: any) => events.push(e));
    await v.ready;
    const out = { info: v.getProfile(), events: events.length, mapSize: v.core._sun.shadow.mapSize.x };
    v.dispose();
    return out;
  }, { twin: houses.bungalow!.twin });
  assert.equal(fallback.info.profile, 'studio', 'presentation steps down to studio on a 2048 texture limit');
  assert.equal(fallback.info.requested, 'presentation');
  assert.match(fallback.info.reason, /max texture size 2048 < shadow map 4096/);
  assert.equal(fallback.mapSize, 2048);
  assert.ok(infos.some((s) => s.includes('presentation -> studio')), 'the step down is reported on the console');
  assert.deepEqual(errors, []);

  console.log(`GPU: ${gpu}; canvas ${W}x${H} CSS px at device pixel ratio ${DPR}; orbit ${ORBIT} frames`);
  console.table(rows.map((r) => ({ house: r.house, profile: r.profile, coldTtff: r.coldFirstFrameMs, ttffMs: r.firstFrameMs, readyMs: r.readyMs, first10Ms: r.firstFramesMs,
    orbitMs: r.frameMs, drawMs: r.drawMs, heapMB: r.heapMB, estTargetsMB: r.estMB, geo: r.geometries, tex: r.textures, calls: r.calls, pr: Math.round(r.pixelRatio * 100) / 100 })));
  console.log('visual difference (mean |RGB| %):', JSON.stringify(diffs));
  console.log(`fallback: ${fallback.info.reason}`);
  if (process.env.PROFILES_JSON) writeFileSync(process.env.PROFILES_JSON, JSON.stringify({ gpu, rows, diffs, fallback, cli: Object.fromEntries(Object.entries(cli).map(([k, v]) => [k, v.summary])) }, null, 1));
  console.log(`Chrome passed rendering profiles: draft CLI renders reproducible, profiles applied and measured, constrained-GPU fallback. Screenshots in ${shots}`);
} finally {
  await browser.close();
  server.stop(true);
}
