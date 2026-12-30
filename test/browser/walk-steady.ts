// What one sees while walking stays put (#993, #992), on an iPhone-sized page in the hillside house: from the garden room
// out over the walk-out terrace and onto the grass the ground is drawn wherever it would be seen; the sun's shadows do
// not crawl as one walks; no two surfaces swap places when the eye moves a tenth of a millimetre. In the editor's Walk
// and in the shared view's. bun test/browser/walk-steady.ts (installed Chrome or CHROME_PATH). WALK_SHOTS=<dir>: pictures.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runShare } from '../../src/cli/share.ts';
import { chromium, deadline, serveEditor, stepTimeout, type Page } from './guard.ts';
import { openShow } from './show-open.ts';

deadline(280000);
stepTimeout(120000);                                                   // software-rendered frames under load
const root = join(import.meta.dir, '../..'), house = join(root, 'examples/hillside-house');
const temp = mkdtempSync(join(tmpdir(), 'walk-steady-'));
const shots = process.env.WALK_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors: string[] = [];

const server = serveEditor(() => new Map([['hillside-house', house]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

/** The phone's page. `quality`: held, or the first frames' watch takes the shadows away on a slow test machine. */
async function phone(quality: 'high' | 'low'): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: IPHONE });
  await context.addInitScript((q) => localStorage.setItem('home-studio-graphics', JSON.stringify({ quality: q, res: 1 })), quality);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}

/** The measures, in the page, on the walking viewer (`window.core`). They draw by hand: nothing else draws meanwhile. */
const measures = () => {
  const w = window as any, core = w.core, g = core._game, R = core._renderer, gl = R.getContext();
  let clock = performance.now();                                       // a clock of its own: 16 ms a frame however slow the machine
  const frame = () => { core._frame(clock += 16); cancelAnimationFrame(core._raf); core._raf = 0; };
  const hold = () => { cancelAnimationFrame(core._raf); core._raf = 0; core._paused = true; };
  const size = () => [gl.drawingBufferWidth, gl.drawingBufferHeight] as const;
  const read = () => { const [W, H] = size(), px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
  /** Stand on a floor (the file's id; the shared view has its own) at x, y (house metres), facing a compass heading. */
  const stand = (low: boolean, x: number, y: number, deg: number) => {
    const key = Object.keys(core._floors).sort((a, b) => core._floors[a].z - core._floors[b].z)[low ? 0 : 1]!, a = (deg * Math.PI) / 180;
    g.floor = key;
    core._setFloor(key);
    const nav = core._buildNav(key), at = core._navAt(nav, x, -y, null) != null ? { x, z: -y } : core._navSpawn(nav, x, -y, null);   // there, or the nearest free place
    const h = at && core._navAt(nav, at.x, at.z, null);
    if (h == null || Math.hypot(at.x - x, at.z + y) > 2) throw new Error(`nothing to stand on at ${x}, ${y}`);
    g.pos.set(at.x, 0, at.z); g.y = h; g.figY = null; g.snap = true; g.face = Math.atan2(Math.sin(a), -Math.cos(a)); g.pitch = -0.2;
    frame(); frame();
  };
  const flat = (rgb: number[], like: any) => {
    const m = new core._ground[0].flat.constructor({ side: like.side, toneMapped: false, fog: false });
    m.color.setRGB(rgb[0], rgb[1], rgb[2], 'srgb');
    m.visible = like.visible && !(like.transparent && like.opacity < 0.98) && like.depthWrite !== false;
    m.polygonOffset = like.polygonOffset; m.polygonOffsetFactor = like.polygonOffsetFactor; m.polygonOffsetUnits = like.polygonOffsetUnits;
    return m;
  };
  /** Every surface in a colour of its own (by its material and part), run, and back as it was. */
  const inColours = <T>(colour: (o: any, m: any) => number[], run: () => T): T => {
    const was: [any, any][] = [], bg = core._scene.background, sky = core._sky?.group, old = [R.toneMapping, sky?.visible, R.shadowMap.autoUpdate];
    core._scene.traverse((o: any) => { if (o.isMesh) { was.push([o, o.material]); o.material = Array.isArray(o.material) ? o.material.map((m: any) => flat(colour(o, m), m)) : flat(colour(o, o.material), o.material); } });
    core._scene.background = null; R.toneMapping = 0; if (sky) sky.visible = false;
    try { return run(); }
    finally { for (const [o, m] of was) o.material = m; core._scene.background = bg; R.toneMapping = old[0]; if (sky) sky.visible = old[1]; }
  };
  /** How many pixels show the ground now, and how many would if nothing had hidden it. */
  const ground = () => {
    const own = new Set(core._ground.map((x: any) => x.mesh));
    return inColours((o) => (own.has(o) ? [1, 0, 1] : [0, 0.3, 0]), () => {
      const count = () => { R.render(core._scene, core._camera); const px = read(); let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i]! > 200 && px[i + 1]! < 60 && px[i + 2]! > 200) n++; return n; };
      const now = count(), was = core._ground.map((x: any) => x.mesh.visible);
      core._ground.forEach((x: any) => { x.mesh.visible = true; });
      const all = count();
      core._ground.forEach((x: any, i: number) => { x.mesh.visible = was[i]; });
      return { now, all };
    });
  };
  /** Walk `n` steps of 20 cm straight on, measuring the ground every fourth. */
  const walkOn = (n: number) => {
    const out: { y: number; floor: string; now: number; all: number }[] = [];
    for (let k = 0; k <= n; k++) {
      if (k % 4 === 0) { frame(); out.push({ y: +(-g.pos.z).toFixed(2), floor: g.floor, ...ground() }); }
      core._gameMove(Math.sin(g.face), Math.cos(g.face), 0.2);
    }
    return out;
  };
  /** Ten frames of a walk (4 cm and a little turn each): the pixels that change when only the sun's shadow map moves as it
   *  did from frame to frame, and how many of the frames drew the map anew. */
  const shadows = () => {
    const at: any[] = [];
    let maps = 0;
    core._draw = () => { R.shadowMap.needsUpdate = false; };
    for (let k = 0; k < 90; k++) frame();                               // what eased in on arriving here has come to rest
    core._draw = () => { if (R.shadowMap.needsUpdate) maps++; R.shadowMap.needsUpdate = false; };   // as drawing does
    for (let k = 0; k < 10; k++) {
      g.pos.x += Math.sin(g.face) * 0.0437; g.pos.z += Math.cos(g.face) * 0.0437; g.face += 0.004;
      frame();
      at.push([core._sun.position.clone(), core._sun.target.position.clone()]);
    }
    delete core._draw;
    const eye = core._camera.clone(), [W, H] = size();
    let last: Uint8Array | null = null, jumped = 0;
    for (const [p, t] of [at[0], at[3], at[6], at[9]]) {
      core._sun.position.copy(p); core._sun.target.position.copy(t);
      R.shadowMap.needsUpdate = true;
      R.render(core._scene, eye);
      const px = read();
      if (last) for (let i = 0; i < px.length; i += 4) if (Math.max(Math.abs(px[i]! - last[i]!), Math.abs(px[i + 1]! - last[i + 1]!)) > 6) jumped++;
      last = px;
    }
    return { on: R.shadowMap.enabled, maps, share: jumped / (3 * W * H) };
  };
  /** The share of pixels that show another surface when the eye moves 0.1 mm, and the pair that swaps most. */
  const swaps = () => {
    const ids = new Map<string, number>(), names: string[] = ['nothing'];
    const id = (o: any, m: any) => { let q = o, part = ''; while (q && !q.userData.floor) { if (q.name) part = q.name; q = q.parent; } const k = `${m.name} (${part.replace(/\d+/g, '')})`; if (!ids.has(k)) { ids.set(k, names.length); names.push(k); } return ids.get(k)!; };
    return inColours((o, m) => { const i = id(o, m); return [(i & 15) / 15, ((i >> 4) & 15) / 15, 0]; }, () => {
      const cam = core._camera, home = cam.position.clone(), [W, H] = size(), pics: Uint8Array[] = [];
      for (let k = 0; k < 4; k++) { cam.position.set(home.x + k * 1.1e-4, home.y + k * 0.7e-4, home.z - k * 0.9e-4); cam.updateMatrixWorld(); R.render(core._scene, cam); pics.push(read()); }
      cam.position.copy(home);
      const by = new Map<string, number>(), code = (px: Uint8Array, i: number) => { const a = Math.round(px[i]! / 17), b = Math.round(px[i + 1]! / 17); return Math.abs(px[i]! - a * 17) + Math.abs(px[i + 1]! - b * 17) > 3 ? -1 : a | (b << 4); };
      let n = 0;
      for (let i = 0; i < W * H * 4; i += 4) { const a = code(pics[0]!, i); for (let k = 1; k < 4; k++) { const b = code(pics[k]!, i); if (a >= 0 && b >= 0 && a !== b) { n++; const p = [names[a], names[b]].sort().join(' / '); by.set(p, (by.get(p) ?? 0) + 1); break; } } }
      return { share: n / (W * H), most: [...by].sort((a, b) => b[1] - a[1]).slice(0, 3) };
    });
  };
  w.measure = { hold, stand, walkOn, shadows, swaps };
};

async function check(page: Page, what: string, sun: boolean): Promise<void> {
  await page.evaluate(measures);
  // from the garden room through the walk-out door (x 4.7), over the terrace (its south edge is at y -4.4), onto the grass
  const steps: { y: number; floor: string; now: number; all: number }[] = await page.evaluate(() => { const m = (window as any).measure; m.hold(); m.stand(true, 4.7, 1.2, 180); return m.walkOn(48); });
  assert(steps.at(-1)!.y < -7, `${what}: out on the grass (${steps.at(-1)!.y})`);
  assert(new Set(steps.map((s) => s.floor)).size === 2, `${what}: from the lower floor to the garden's`);
  for (const s of steps) {
    assert(s.all > 200, `${what}: there is ground to see at y ${s.y}`);
    assert.equal(s.now, s.all, `${what}: the ground is drawn where it is seen, at y ${s.y} on ${s.floor}`);
  }
  console.log(`${what}: ground at ${steps.length} places, ${steps.map((s) => s.now).join(' ')} pixels`);
  // beside the west wing wall on the terrace, by the forecourt wall, at the front door and on the garden path
  for (const [low, x, y, deg] of [[true, 0.9, -2.6, 270], [false, -6, 11, 150], [false, 7.4, 10.4, 200], [false, 19.9, 9, 160]] as const) {
    const s = await page.evaluate(([low, x, y, deg]) => { const m = (window as any).measure; m.stand(low, x, y, deg); return m.swaps(); }, [low, x, y, deg] as const);
    console.log(`${what}: at ${x}, ${y} ${(s.share * 100).toFixed(3)} % swap`, JSON.stringify(s.most));
    assert(s.share < 0.004, `${what}: surfaces swap places at ${x}, ${y}: ${(s.share * 100).toFixed(2)} % ${JSON.stringify(s.most)}`);
  }
  if (!sun) return;
  for (const [low, x, y, deg] of [[false, 9, -8, 330], [false, 3, 2.6, 90]] as const) {
    const s = await page.evaluate(([low, x, y, deg]) => { const m = (window as any).measure; m.stand(low, x, y, deg); return m.shadows(); }, [low, x, y, deg] as const);
    console.log(`${what}: at ${x}, ${y} ${(s.share * 100).toFixed(3)} % of the picture crawls, ${s.maps} of 10 frames drew the shadows`);
    assert(s.on, `${what}: a phone has shadows`);
    assert(s.share < 0.0005, `${what}: the shadows crawl at ${x}, ${y}: ${(s.share * 100).toFixed(2)} %`);
    assert(s.maps <= 5, `${what}: the shadow map is kept from step to step (${s.maps} of 10)`);
  }
}

try {
  for (const quality of ['high', 'low'] as const) {
    const page = await phone(quality);
    await page.goto(server.url + '?example=hillside-house&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await openShow(page);
    await page.locator('#walk').scrollIntoViewIfNeeded();
    await page.tap('#walk');
    await page.waitForFunction(() => { const r = (window as any).studio.render; if (!(r.active && r.walking.active && r.viewer?.core._game?.figY != null)) return false; (window as any).core = r.viewer.core; return true; }, null, { timeout: 90_000 });
    await check(page, `editor, ${quality}`, quality === 'high');
    if (shots) {
      for (const [name, low, x, y, deg] of [['terrace', true, 6, -1.2, 200], ['garden-room', true, 6.6, 3.6, 180], ['wing-wall', true, 0.9, -2.6, 270]] as const) {
        await page.evaluate(([low, x, y, deg]) => { const w = window as any; w.measure.stand(low, x, y, deg); w.core._paused = false; w.core._invalidate(); }, [low, x, y, deg] as const);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await page.screenshot({ path: join(shots, `${quality}-${name}.png`) });
        await page.evaluate(() => (window as any).measure.hold());
      }
    }
    await page.context().close();
  }
  await runShare([house, '--out', join(temp, 'view'), '--single-file']);
  const page = await phone('high');
  await page.goto(pathToFileURL(join(temp, 'view', readdirSync(join(temp, 'view')).find((f) => f.endsWith('.html'))!)).href);
  await page.waitForSelector('body[data-ready]');
  await page.click('button.walk');
  await page.waitForFunction(() => { const c = (window as any).shareViewer.core; (window as any).core = c; return c._game?.figY != null; });
  await check(page, 'shared view', false);
  assert.deepEqual(errors, [], 'no page errors');
  console.log('walk-steady ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
