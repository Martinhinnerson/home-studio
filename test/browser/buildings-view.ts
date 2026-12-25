// A house and two detached buildings in the built viewer (#597): bun test/browser/buildings-view.ts
// (installed Chrome or CHROME_PATH). A floor view frames its own building, draws only that building's lower
// floors under it and keeps the ground; 'all' stacks one building at a time, the one last looked at; a
// twin.json without building names (an older build) behaves as before. Screenshots go to KEEP_PNG or a
// temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtViewer } from './build.ts';
import { chromium, deadline, stepTimeout, track, type Page } from './guard.ts';
import { yardFixture } from '../fixtures/viewer/yard.ts';

deadline(240000);
stepTimeout(90000);

const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'buildings-view-'));
mkdirSync(shots, { recursive: true });
const viewerJs = builtViewer();
const fx = await yardFixture();
const older = structuredClone(fx.twin) as any;
for (const f of Object.values(older.floors) as any[]) delete f.building;

const PAGE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#222} #v{width:100vw;height:100vh}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/":"/three/"}}</script>
<div id="v"></div><script type="module">import * as V from '/house-viewer.js'; window.V = V;</script>`;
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
    if (p === '/older.json') return Response.json(older);
    return new Response('not found', { status: 404 });
  },
}));

async function mount(page: Page, twinUrl: string) {
  await page.goto(`http://127.0.0.1:${server.port}/`);
  await page.waitForFunction(() => (window as any).V);
  await page.evaluate(async (twinUrl) => {
    const v = (window as any).V.mount(document.getElementById('v'), { model: { glbUrl: '/house.glb', twinUrl }, quality: 'low' });
    v.on('ready', (e: any) => { (window as any).floors = e.floors; });
    (window as any).v = v;
    await v.ready;
  }, twinUrl);
}

/** Choose a floor, wait for the camera and the floors to come to rest, and read what the view draws. */
async function show(page: Page, floor: string) {
  await page.evaluate((f) => (window as any).v.setFloor(f), floor);
  await page.waitForFunction(() => {
    const c = (window as any).v.core;
    return c._focus && ['x', 'y', 'z', 'dist'].every((k) => c._focus[k] === c._focusTo[k]) && Object.values(c._floors).every((f: any) => f.lift === f.liftTo);
  });
  return page.evaluate(() => {
    const c = (window as any).v.core, t = c._controls.target, r = (n: number) => Math.round(n * 10) / 10;
    return {
      target: [r(t.x), r(-t.z)],
      floors: Object.keys(c._floors).filter((k) => c._floors[k].node.visible).sort(),
      shells: (c._shells || []).filter((s: any) => s.group.visible).map((s: any) => s.floor).sort(),
      stack: c._explodeOrder() as string[],
      rail: c._xrail.classList.contains('on') as boolean,
    };
  });
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const errors: string[] = [];
  for (const [w, h] of [[1440, 900], [390, 780]] as const) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    page.on('pageerror', (e) => errors.push(e.message));
    await mount(page, '/twin.json');
    assert.deepEqual(await page.evaluate(() => (window as any).floors), ['ground', 'cottage', 'upper', 'shed', 'loft'], 'ready still lists every floor');
    assert.deepEqual(await page.evaluate(() => {
      const c = (window as any).v.core, was = c._floorButtons;
      let listed: string[] = [];
      c._floorButtons = () => { listed = c._explodeOrder(); };
      c._makeFloorButtons();
      c._floorButtons = was;
      return listed;
    }), ['ground', 'cottage', 'upper', 'shed', 'loft'], 'the card makes a button for every building\'s floors');
    const shot = async (name: string) => { await page.screenshot({ path: join(shots, `${name}-${w}.png`) }); };

    const main = await show(page, 'all');
    assert.deepEqual([main.stack, main.floors], [['ground', 'upper'], ['ground', 'upper']], 'all floors starts with the house');

    const ground = await show(page, 'ground');
    await shot('ground');
    assert(!ground.floors.includes('upper'), 'the upper floor is not drawn');

    const upper = await show(page, 'upper');
    assert.deepEqual(upper.floors, ['cottage', 'ground', 'loft', 'shed', 'upper'], 'the house floor below, the other buildings beside');
    assert.equal(await page.evaluate(() => (window as any).v.core._under('upper')), 'ground', 'the cottage is not the floor below');

    const cottage = await show(page, 'cottage');
    await shot('cottage');
    assert.deepEqual(cottage.target, [18.5, 3.5], 'the cottage is framed');
    assert.deepEqual(cottage.floors, ['cottage', 'ground', 'shed'], 'its own floor, the ground with the house, the shed');

    const loft = await show(page, 'loft');
    await shot('cottage-upper');
    assert.deepEqual(loft.target, [18.5, 3.5]);
    assert.deepEqual(loft.floors, ['cottage', 'ground', 'loft', 'shed']);
    assert.deepEqual(loft.shells, [], 'no walls of the house in the air');

    const all = await show(page, 'all');
    await shot('all-cottage');
    assert.deepEqual([all.stack, all.floors, all.rail], [['cottage', 'loft'], ['cottage', 'loft'], true], 'the cottage is stacked, alone');
    assert.deepEqual(all.target, [18.5, 3.5]);
    assert(await page.evaluate(() => {
      const c = (window as any).v.core;
      let drawn = 0;
      c._floors.loft.node.traverse((o: any) => { if (o.isMesh && c._camera.layers.test(o.layers)) drawn++; });
      return drawn > 0;
    }), 'the stacked cottage is on a layer the camera draws');

    const shed = await show(page, 'shed');
    assert.deepEqual(shed.target, [-9, 2]);
    const one = await show(page, 'all');
    assert.deepEqual([one.stack, one.floors, one.rail], [['shed'], ['shed'], false]);

    await show(page, 'upper');
    const back = await show(page, 'all');
    await shot('all-house');
    assert.deepEqual([back.stack, back.floors], [['ground', 'upper'], ['ground', 'upper']]);
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await mount(page, '/older.json');
  const was = await show(page, 'all');
  assert.deepEqual(was.stack, ['ground', 'cottage', 'upper', 'shed', 'loft'], 'an older twin: one stack');
  const c = await show(page, 'cottage');
  assert.deepEqual(c.target, await page.evaluate(() => { const s = (window as any).v.core._site.center; return [Math.round(s.x * 10) / 10, Math.round(-s.z * 10) / 10]; }), 'and the view stays on the house');
  assert.deepEqual(errors, []);
  console.log('buildings-view ok; screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true);
}
