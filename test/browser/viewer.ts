// The built viewer (out/viewer/house-viewer.js, HouseViewer v1) in Chrome: bun test/browser/viewer.ts
// (installed Chrome or CHROME_PATH). Builds the module and both public fixtures, mounts the viewer on each
// with the fakes from src/viewer/fakes.ts, checks ready, events, camera, states, actions and requests, the
// strict pair check, then mounts and disposes VIEWER_REPS times (default 5, 20 for the long run) and checks that GPU memory (renderer.info) and the
// state subscriptions go back to nothing. Screenshots go to KEEP_PNG (a folder) or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track } from './guard.ts';
stepTimeout(60000);                                  // one software-rendered first frame of a house at high quality takes ~30 s
deadline(240000);
import { VIEWER_HOUSES, viewerFixture } from '../fixtures/viewer/build.ts';

const root = join(import.meta.dir, '../..');
const viewerJs = builtViewer();
const fakes = await Bun.build({ entrypoints: [join(root, 'src/viewer/fakes.ts')], format: 'esm', target: 'browser' });
assert(fakes.success, String(fakes.logs));
const fakesJs = await fakes.outputs[0]!.text();
const houses = Object.fromEntries(await Promise.all(VIEWER_HOUSES.map(async (h) => [h, await viewerFixture(h)] as const)));
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'viewer-browser-'));
// 5 low-quality mounts by default; VIEWER_REPS=20 runs the long leak check at high quality (each high-quality
// mount costs ~45 s of software-rendered WebGL, which was the old 'hang'; VIEWER_QUALITY picks the quality)
// Low quality by default: a high-quality first frame alone takes 30-60 s in software GL. VIEWER_QUALITY=high runs
// everything at high quality (the full check, a few minutes).
const qualityFor = (_h: string) => process.env.VIEWER_QUALITY ?? 'low';
const REPS = Number(process.env.VIEWER_REPS ?? 5);

const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:640px;height:420px}</style>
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
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
}).catch((e) => { server.stop(true); throw e; });
try {
  const page = await browser.newPage({ viewport: { width: 700, height: 480 } });
  const errors: string[] = [], warnings: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (process.env.VIEWER_VERBOSE && m.text().startsWith('viewer ')) console.log(m.text()); if (m.type() === 'error') errors.push(m.text()); if (/WebGL|context/i.test(m.text())) warnings.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).ok);
  assert.equal(await page.evaluate(() => (window as any).V.apiVersion), 1);
  assert.match(await page.evaluate(() => (window as any).V.version), /^\d+\.\d+\.\d+$/);

  for (const h of VIEWER_HOUSES) {
    const twin = houses[h]!.twin as any;
    const r = await page.evaluate(async ({ h, twin, Q }) => {
      const { V, F } = window as any;
      const lamp = twin.lamps.find((l: any) => l.entity)?.entity, door = twin.devices.find((d: any) => d.kind === 'door')?.entity;
      const src = new F.FakeStateSource([F.entityState('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }),
        F.entityState('weather.home', 'sunny', { temperature: 12, wind_speed: 0 }), F.entityState(lamp, 'off'), F.entityState(door, 'on')]);
      const act = new F.FakeActionAdapter([{ domain: 'light', service: 'toggle' }], src);
      const el = document.getElementById('v')!;
      const events: any = { ready: [], request: [], select: [], camera: 0 };
      const v = V.mount(el, { model: { glbUrl: `/h/${h}/house.glb`, twinUrl: `/h/${h}/twin.json`, buildId: twin.build.id },
        states: src, actions: act, strict: true, quality: Q, camera: { floor: 'outdoor' } });
      v.on('ready', (e: any) => events.ready.push(e)); v.on('request', (e: any) => events.request.push(e));
      v.on('select', (e: any) => events.select.push(e)); v.on('camera', () => events.camera++);
      (window as any).lastV = v;
      const T = (s: string) => console.log('viewer ' + h + ' ' + s + ' ' + Math.round(performance.now()));
      T('mounted');
      await v.ready;
      T('ready');
      const canvas = el.querySelector('canvas');
      v.setCamera({ target: [twin.site.center[0], twin.site.center[1], 0], distance: 24, azimuth: 225, polar: 55 });
      const cam = v.getCamera();
      const core = v.core;
      // a lamp toggles through the action adapter (allowed), a door asks for its dialog
      T('camera');
      core._activate(lamp);
      await new Promise((r) => setTimeout(r, 50));
      T('lamp');
      core._activate(door);
      const lampOn = src.snapshot()[lamp].state;
      src.set(door, 'off');
      v.setFloor(twin.floors.ground ? 'ground' : Object.keys(twin.floors)[0]);
      await new Promise((r) => setTimeout(r, 1500));
      T('floor');
      v.invalidate();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      T('frames');
      return { ready: events.ready, request: events.request, calls: act.calls.length, lampOn, cam, camEvents: events.camera,
        canvas: !!canvas, listeners: src.listeners, floor: v.getCamera().floor, mem: { ...core._renderer.info.memory } };
    }, { h, twin, Q: qualityFor(h) });
    assert.equal(r.canvas, true, h + ': a canvas');
    assert.equal(r.ready.length, 1, h + ': one ready event');
    assert.equal(r.ready[0].buildId, twin.build.id, h + ': the build id');
    assert.deepEqual([...r.ready[0].floors].sort(), Object.keys(twin.floors).sort(), h + ': floors');
    assert.equal(r.calls, 1, h + ': the lamp toggled through the adapter');
    assert.equal(r.lampOn, 'on', h + ': the fake source saw the toggle');
    assert.deepEqual(r.request, [{ type: 'more-info', entityId: twin.devices.find((d: any) => d.kind === 'door').entity }], h + ': door dialog requested');
    assert(Math.abs(r.cam.azimuth - 225) < 0.01 && Math.abs(r.cam.polar - 55) < 0.01 && Math.abs(r.cam.distance - 24) < 0.01, h + ': camera ' + JSON.stringify(r.cam));
    assert(r.camEvents >= 1, h + ': camera events');
    assert.equal(r.listeners, 1, h + ': one subscription');
    assert(r.mem.geometries > 50 && r.mem.textures > 0, h + ': something on the GPU ' + JSON.stringify(r.mem));
    const png = await (await page.$('#v'))!.screenshot({ path: join(shots, `viewer-${h}.png`) });
    const shown = await page.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const g = document.createElement('canvas'); g.width = 64; g.height = 42;
      const x = g.getContext('2d')!; x.drawImage(img, 0, 0, 64, 42);
      const d = x.getImageData(0, 0, 64, 42).data; const set = new Set<number>();
      for (let i = 0; i < d.length; i += 4) set.add((d[i]! >> 4) * 256 + (d[i + 1]! >> 4) * 16 + (d[i + 2]! >> 4));
      return set.size;
    }, png.toString('base64'));
    assert(shown > 40, `${h}: the picture has ${shown} colours`);
    const after = await page.evaluate(() => { const el = document.getElementById('v')!; const n = el.childElementCount; (window as any).lastV.dispose(); return [n, el.childElementCount]; });
    assert.deepEqual(after, [1, 0], h + ': one wrapper in the element, gone after dispose');
    console.log(`viewer ${h}: ready (build ${r.ready[0].buildId}), ${r.mem.geometries} geometries, ${r.mem.textures} textures, ${shown} colours`);
  }

  // Live in Studio (#81): 'action' events, one 'select' for a refused tap, a door tap changes nothing without an
  // allowed action, and the status pill can move or go
  const live = await page.evaluate(async (twin) => {
    const { V, F } = window as any, el = document.getElementById('v')!;
    const lamp = twin.lamps.find((l: any) => l.entity).entity, door = twin.devices.find((d: any) => d.kind === 'door').entity;
    const src = new F.FakeStateSource([F.entityState('sun.sun', 'above_horizon', { elevation: 35, azimuth: 190 }), F.entityState(lamp, 'off'), F.entityState(door, 'off')]);
    const act = new F.FakeActionAdapter([{ domain: 'light', service: 'toggle' }], src);
    const v = V.mount(el, { model: { glbUrl: '/h/bungalow/house.glb', twinUrl: '/h/bungalow/twin.json' }, states: src, actions: act,
      quality: 'low', statusBadge: { top: 52 }, camera: { floor: 'ground' } });
    const actions: any[] = [], selects: any[] = [];
    v.on('action', (e: any) => actions.push([e.action.service, e.action.data.entity_id, e.result]));
    v.on('select', (e: any) => selects.push(e));
    await v.ready;
    const core = v.core;
    await core._perform('light', 'toggle', { entity_id: lamp });
    await core._perform('switch', 'toggle', { entity_id: 'switch.not_allowed' });
    const selectsAfterPerform = selects.length;
    // a real tap on the front door, from close by
    const d = core._doors.find((x: any) => x.entity === door && x.kind === 'door');
    const Vec = core._camera.position.constructor;
    const p = d.node.getWorldPosition(new Vec());
    v.setCamera({ target: [p.x, -p.z, p.y], distance: 7, polar: 60, azimuth: 0 });
    await new Promise((r) => setTimeout(r, 300));
    let best = null;
    for (const az of [0, 90, 180, 270]) {          // the side the door is seen from
      v.setCamera({ azimuth: az });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const c = d.node.getWorldPosition(new Vec()).add(new Vec(0, 1, 0)).project(core._camera);
      const r = core._renderer.domElement.getBoundingClientRect();
      const x = r.left + (c.x + 1) / 2 * r.width, y = r.top + (1 - c.y) / 2 * r.height;
      const before = selects.length;
      for (const type of ['pointerdown', 'pointerup']) core._renderer.domElement.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, bubbles: true, pointerType: 'mouse' }));
      const s = selects.slice(before).find((e: any) => e.entityId === door);
      if (s) { best = az; break; }
    }
    await new Promise((r) => setTimeout(r, 400));
    const doorState = { to: d.to, cur: d.cur };
    src.setStatus('stale');
    await new Promise((r) => setTimeout(r, 50));
    const pill = el.querySelector('.hv-status') as HTMLElement | null;
    const pillTop = pill ? pill.style.top : null;
    v.dispose();
    const src2 = new F.FakeStateSource([], { status: 'stale' });
    const v2 = V.mount(el, { model: { glbUrl: '/h/bungalow/house.glb', twinUrl: '/h/bungalow/twin.json' }, states: src2, statusBadge: false });
    const hidden = !el.querySelector('.hv-status');
    v2.dispose();
    return { actions, selectsAfterPerform, doorHit: best, doorState, pillTop, hidden, lampNow: src.snapshot()[lamp].state };
  }, houses.bungalow!.twin as any);
  const lampId = (houses.bungalow!.twin as any).lamps.find((l: any) => l.entity).entity;
  assert.deepEqual(live.actions.slice(0, 3), [['toggle', lampId, 'pending'], ['toggle', lampId, 'done'], ['toggle', 'switch.not_allowed', 'denied']], 'action events');
  const doorId = (houses.bungalow!.twin as any).devices.find((d: any) => d.kind === 'door').entity;
  assert(!live.actions.some((a: any) => a[1] === doorId), 'no action for the door: ' + JSON.stringify(live.actions));   // (a tap on the way may have met a lamp)
  assert.equal(live.selectsAfterPerform, 0, 'a refused action does not select by itself (the tap already did, once)');
  assert.notEqual(live.doorHit, null, 'the tap hit the door');
  assert.deepEqual(live.doorState, { to: 0, cur: 0 }, 'a door tap without an allowed action changes nothing');
  assert.equal(live.pillTop, '52px', 'statusBadge.top moves the pill');
  assert.equal(live.hidden, true, 'statusBadge: false hides it');
  console.log(`viewer: action events, one select, door unchanged (seen from ${live.doorHit}°), status pill at ${live.pillTop} or hidden`);

  // a stale model is refused under strict; a missing file is a load error
  const pair = await page.evaluate(async () => {
    const { V } = window as any, el = document.getElementById('v')!;
    const out: string[] = [];
    for (const opts of [{ model: { glbUrl: '/h/bungalow/house.glb', twinUrl: '/h/bungalow/twin.json', buildId: '000000000000' }, strict: true },
                        { model: { glbUrl: '/h/bungalow/house.glb', twinUrl: '/h/small-villa/twin.json' } },
                        { model: { glbUrl: '/h/nothing/house.glb', twinUrl: '/h/nothing/twin.json' } }]) {
      const v = V.mount(el, opts);
      try { await v.ready; out.push('ok'); } catch (e: any) { out.push(e.code); }
      v.dispose();
    }
    return { out, left: el.childElementCount };
  });
  assert.deepEqual(pair.out, ['pair', 'pair', 'load']);
  assert.equal(pair.left, 0, 'dispose removed the wrapper');
  errors.splice(0, errors.length);                   // the three refusals above log their errors

  // mount and dispose REPS times: GPU memory and subscriptions back to nothing each time
  await page.evaluate(() => { const { F } = window as any; (window as any).repSrc = new F.FakeStateSource([F.entityState('sun.sun', 'above_horizon', { elevation: 30, azimuth: 200 })]); });
  const reps: any[] = [];
  for (let i = 0; i < REPS; i++) {                   // one step per mount, so a slow one is named
    reps.push(await page.evaluate(async ({ i, q }) => {
      const { V } = window as any, el = document.getElementById('v')!, src = (window as any).repSrc;
      const v = V.mount(el, { model: { glbUrl: '/h/small-villa/house.glb', twinUrl: '/h/small-villa/twin.json' }, states: src, quality: q });
      await v.ready;
      const core = v.core, info = core._renderer.info;
      // uploads settle after ready: wait until the counts stop changing (10 equal reads in a row, half a second: a loaded
      // machine can deliver one more upload after three), not a fixed time
      for (let last = '', same = 0, t0 = Date.now(); same < 10; ) {
        if (Date.now() - t0 > 45000) throw new Error('uploads never settled: ' + last);
        const now = info.memory.geometries + '/' + info.memory.textures + '/' + (info.programs ? info.programs.length : 0);
        same = now === last && info.memory.geometries > 0 ? same + 1 : 0; last = now;
        await new Promise((r) => setTimeout(r, 50));
      }
      const at = { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs ? info.programs.length : 0 };
      const listening = src.listeners;
      v.dispose(); v.dispose();                    // twice is fine
      let threw = '';
      try { v.getCamera(); } catch (e: any) { threw = e.code; }
      console.log('viewer mount ' + i);
      return { at, left: core._memory, listening, after: src.listeners, children: el.childElementCount, threw,
        lost: core._renderer.getContext().isContextLost() };
    }, { i, q: process.env.VIEWER_QUALITY ?? 'low' }));
  }
  for (const [i, r] of reps.entries()) {
    assert.equal(r.listening, 1, `mount ${i}: subscribed`);
    assert.equal(r.after, 0, `mount ${i}: unsubscribed`);
    assert.equal(r.children, 0, `mount ${i}: nothing left in the element`);
    assert.equal(r.threw, 'disposed', `mount ${i}: use after dispose throws`);
    assert.equal(r.lost, true, `mount ${i}: the WebGL context is released`);
    assert.deepEqual(r.left, { geometries: 0, textures: 0 }, `mount ${i}: GPU memory left ${JSON.stringify(r.left)} of ${JSON.stringify(r.at)}`);
  }
  assert.deepEqual(reps.map((r) => r.at.geometries), reps.map(() => reps[0].at.geometries), 'every mount uploads the same');
  console.log(`viewer: ${REPS} mounts of small-villa, each ${reps[0].at.geometries} geometries and ${reps[0].at.textures} textures, all released; subscriptions 1 -> 0`);
  assert.deepEqual(errors.filter((e) => !/^Failed to load resource/.test(e)), [], errors.join('\n'));
  assert.deepEqual(warnings.filter((w) => /too many|oldest context/i.test(w)), [], 'no WebGL context warnings');
} finally { await browser.close(); server.stop(true); }
