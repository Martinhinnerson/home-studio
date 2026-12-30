// Render (#79): the unsaved draft in the shared viewer with simulated states.
//   bun test/browser/render.ts   (installed Chrome or CHROME_PATH; RENDER_SHOTS=<dir> keeps the screenshots)
// On both public examples: enter Render, every simulated control changes the view, a stale build is
// discarded, leaving restores selection, floor, camera, dirty state and undo, no /api/ha request is made,
// and the static build (bun run build:app) has Render with simulation too.

import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, track, type Browser, type Page } from './guard.ts';
import { serveEditor } from './guard.ts';
import { builtApp } from './build.ts';

const root = join(import.meta.dir, '../..');
const examples = join(import.meta.dir, '../fixtures/viewer');
const HOUSES = ['bungalow', 'small-villa'] as const;
const shots = process.env.RENDER_SHOTS ?? join(root, 'out/render-shots');
mkdirSync(shots, { recursive: true });

/** Requests to Home Assistant's API (the dev server's /api/ha/*) or to any other origin. */
function watchNetwork(page: Page, origin: string): { ha: string[]; foreign: string[] } {
  const seen = { ha: [] as string[], foreign: [] as string[] };
  page.on('request', (r) => {
    const u = new URL(r.url());
    // /api/ha/status reads the dev server's own settings (is Live available?); it never reaches Home Assistant
    if (u.pathname.startsWith('/api/ha') && u.pathname !== '/api/ha/status') seen.ha.push(r.url());
    if (!['blob:', 'data:'].includes(u.protocol) && u.origin !== origin) seen.foreign.push(r.url());
  });
  return seen;
}

/** The editor's session as the owner sees it: what Render must leave exactly as it was. */
const session = (page: Page) => page.evaluate(() => {
  const { ed, vp } = (window as any).studio;
  const h = ed.history as any;
  return {
    text: ed.doc.toString(), dirty: ed.dirty, revision: ed.revision,
    selection: ed.selection ? JSON.stringify(ed.selection) : null,
    floor: vp.floor, mode: vp.mode, site: vp.site,
    camera: [...vp.camera.position.toArray(), ...vp.controls.target.toArray(), vp.camera.zoom].map((x: number) => Math.round(x * 1e6) / 1e6),
    undo: JSON.stringify(h.undoStack), redo: JSON.stringify(h.redoStack),
    canvases: document.querySelectorAll('canvas').length,
  };
});

async function waitShown(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 60_000 });
  await frames(page, 6);
}
const frames = (page: Page, n: number) => page.evaluate((n) => new Promise<void>((res) => {
  let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
}), n);

/** The share of pixels that differ clearly between two screenshots (decoded in the page). */
async function differ(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([a, b]) => {
    const img = async (s: string) => createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
    const [x, y] = await Promise.all([img(a), img(b)]);
    const c = new OffscreenCanvas(x.width, x.height), g = c.getContext('2d')!;
    g.drawImage(x, 0, 0); const p = g.getImageData(0, 0, x.width, x.height).data;
    g.clearRect(0, 0, x.width, x.height); g.drawImage(y, 0, 0); const q = g.getImageData(0, 0, x.width, x.height).data;
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 24) n++;
    return n / (p.length / 4);
  }, [a.toString('base64'), b.toString('base64')]);
}

async function shot(page: Page, name: string): Promise<Buffer> {
  await frames(page, 4);
  const buf = await page.locator('.render-canvas').screenshot();
  await Bun.write(join(shots, name + '.png'), buf);
  return buf;
}

/** Change one control; the canvas must change (more than `min` of the pixels). */
async function control(page: Page, house: string, name: string, act: () => Promise<void>, min = 0.0005): Promise<void> {
  const before = await shot(page, `${house}-${name}-before`);
  await act();
  const after = await shot(page, `${house}-${name}`);
  const d = await differ(page, before, after);
  assert(d > min, `${house}: ${name} changes the view (${(d * 100).toFixed(3)} % of pixels)`);
  console.log(`  ${name}: ${(d * 100).toFixed(2)} % of pixels changed`);
}

/** The simulated season (#455): the date moves with it, the weather and devices step aside, Off restores. */
async function seasons(page: Page, house: string): Promise<void> {
  await page.click('.render-floors [data-floor=outdoor]');
  const season = page.locator('[data-sim=season]'), label = page.locator('[data-season=label]'), date = page.locator('[data-sim=date]');
  const info = () => page.evaluate(() => (window as any).studio.render.viewer.getSeason());
  assert.equal(await season.inputValue(), 'off');
  assert.equal(await info(), null);
  await date.fill('2026-06-20');                                  // whatever today is, start in summer
  await control(page, house, 'season-winter', () => season.selectOption('winter').then(() => {}));
  assert.match(await label.innerText(), /^Simulated: winter, 15 Jan .* not observed weather$/);
  assert.match(await date.inputValue(), /-01-15$/);
  assert.equal((await info()).season, 'winter');
  assert(await page.locator('[data-sim="weather:rain"]').isDisabled() && await page.locator('[data-sim=lamps-on]').isDisabled(), 'weather and lamps step aside');
  await page.screenshot({ path: join(shots, `${house}-render-winter.png`) });
  // the time of day stays in charge, and a date in another season is followed
  await page.locator('[data-sim=time]').evaluate((el: HTMLInputElement) => { el.value = '1380'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction(() => (window as any).studio.render.viewer.getSeason().lightsOn);
  await date.fill(`${(await date.inputValue()).slice(0, 4)}-07-01`);
  await page.waitForFunction(() => (window as any).studio.render.viewer.getSeason().season === 'summer');
  assert.equal(await season.inputValue(), 'date');
  assert.match(await label.innerText(), /summer, 1 Jul/);
  await control(page, house, 'season-autumn', () => season.selectOption('autumn').then(() => {}));
  await season.selectOption('off');
  assert.equal(await info(), null);
  assert(await label.isHidden() && !(await page.locator('[data-sim=lamps-on]').isDisabled()), 'Off restores the controls');
}

async function example(browser: Browser, url: string, house: string, errors: string[]): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1400, height: 860 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${house}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${house} console: ${m.text()}`); });
  try {
    await page.goto(`${url}?example=${house}&view=floor`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
    // a draft with an edit, a selection, another floor and a turned camera
    await page.evaluate(() => {
      const { ed, vp } = (window as any).studio;
      ed.edit((d: any) => d.set(['house'], ed.raw.house + ' (draft)'));
      vp.orbitBy(0.4);
      vp.zoomBy(1.2);
    });
    await page.waitForFunction(() => (window as any).studio.ed.ready);
    await page.locator('#floors button').last().click();
    await page.evaluate(() => {
      const { ed, vp } = (window as any).studio;
      const f = ed.raw.floors[vp.floor];
      ed.select(ed.selectionFrom({ src: `${f.id}.walls[0]` }));
    });
    const before = await session(page);
    assert(before.dirty && before.selection && before.undo !== '[]', `${house}: the draft is dirty, has a selection and undo`);
    // count what Render queues for the autosave (nothing, it must be)
    await page.evaluate(() => {
      const { ed } = (window as any).studio, w = window as any;
      w.autosaves = 0;
      const update = ed.drafts.update.bind(ed.drafts);
      ed.drafts.update = (...a: unknown[]) => { w.autosaves++; return update(...a); };
    });

    const settings = await page.locator('#settings-button').boundingBox();
    const renderButton = await page.locator('#render-button').boundingBox();
    assert(settings && renderButton);
    assert(settings.x >= renderButton.x + renderButton.width ||
      settings.y >= renderButton.y + renderButton.height, 'Settings does not overlap Render at 1400px');
    const net = watchNetwork(page, new URL(url).origin);
    await page.click('#render-button');
    await waitShown(page);
    assert(await page.locator('#panel').isHidden(), 'Properties is hidden in Render');
    const r0 = await page.evaluate(() => { const r = (window as any).studio.render; return { shown: r.shown, kind: r.kind, history: r.history }; });
    // the floor that is marked is the floor that is shown, from the first picture (#982)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.render-floors .on')].map((b) => (b as HTMLElement).dataset.floor)), [await page.evaluate(() => (window as any).studio.render.viewer.getCamera().floor)]);
    console.log(`${house}: Render shows build ${r0.shown} (${r0.kind} viewer)`);
    await page.screenshot({ path: join(shots, `${house}-render.png`) });

    // keys of the editor do nothing in Render (Ctrl+Z, Delete)
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Delete');
    assert.equal((await session(page)).text, before.text, `${house}: editor keys do not edit in Render`);

    // every simulated control changes the view
    const set = (sel: string, value: string) => page.locator(sel).evaluate((el: HTMLInputElement, v) => {
      el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    // the whole house with its roof on, and back to the open floors (#414)
    await control(page, house, 'whole-house', () => page.click('.render-floors [data-floor=outdoor]'));
    assert.equal(await page.evaluate(() => (window as any).studio.render.viewer.getCamera().floor), 'outdoor');
    await page.click('.render-floors [data-floor=all]');
    await control(page, house, 'time-evening', () => set('[data-sim=time]', String(21 * 60 + 30)));
    await control(page, house, 'lamps-all-on', () => page.click('[data-sim=lamps-on]'));
    const lamp = page.locator('[data-sim^="lamp:"]').first();
    await control(page, house, 'one-lamp-off', () => lamp.uncheck(), 0.00002);
    await control(page, house, 'time-noon', () => set('[data-sim=time]', String(12 * 60)));
    await control(page, house, 'weather-cloudy', () => page.click('[data-sim="weather:cloudy"]'));
    await control(page, house, 'weather-snow', () => page.click('[data-sim="weather:snow"]'));
    await control(page, house, 'weather-rain', () => page.click('[data-sim="weather:rain"]'));
    // wind: the source sends the new wind to the viewer (it slants rain and snow)
    await control(page, house, 'wind', () => set('[data-sim=wind]', '20'));
    const wind = await page.evaluate(() => (window as any).studio.render.sim.state('weather.forecast_home').attributes.wind_speed);
    assert.equal(wind, 20, `${house}: the wind reaches the state source`);
    await page.click('[data-sim="weather:clear"]');
    // doors, occupancy and sensors are inside: look at the ground floor from above
    await page.click('.render-floors [data-floor=ground]');
    await page.evaluate(() => { const v = (window as any).studio.render.viewer; v.setCamera({ polar: 20, distance: v.getCamera().distance * 0.8 }); });
    await control(page, house, 'doors-open', () => page.click('[data-sim=openings-open]'), 0.00002);
    await control(page, house, 'occupancy', () => page.locator('[data-sim^="motion:"]').first().check(), 0.00002);
    // the reading shows in the panel's field, not in the 3D view with only Lighting on: keep the field in the shot
    await page.locator('[data-sim^="temp:"]').first().scrollIntoViewIfNeeded();
    await control(page, house, 'temperature', () => set('[data-sim^="temp:"] >> nth=0', '30'), 0.00002);
    await control(page, house, 'leak', () => page.locator('[data-sim^="leak:"]').first().check(), 0.00002);
    await page.screenshot({ path: join(shots, `${house}-render-ground.png`) });
    await seasons(page, house);

    // leave: the editor exactly as it was, the viewer gone
    await page.click('#render-button');
    assert(await page.locator('#panel').isVisible(), 'Properties returns to the editor');
    const after = await session(page);
    assert.deepEqual(after, before, `${house}: leaving Render restores selection, floor, camera, dirty state and undo`);
    assert.equal(await page.locator('#render-stage').count(), 0);
    assert.equal(await page.evaluate(() => (window as any).autosaves), 0, `${house}: Render queued no autosave`);
    assert.equal(await page.evaluate(() => document.querySelectorAll('[inert]').length), 0, 'nothing left inert');

    // a stale build: the draft changes while Render builds it; only the newest is shown
    await page.click('#render-button');
    const stale = await page.evaluate(() => {
      const { ed, render } = (window as any).studio;
      const first = render.draftId();
      ed.edit((d: any) => d.set(['house'], ed.raw.house + ' again'));
      return first;
    });
    await waitShown(page);
    const st = await page.evaluate(() => { const r = (window as any).studio.render; return { shown: r.shown, history: r.history, discarded: r.discarded, builds: r.builds, now: r.draftId() }; });
    assert(st.discarded >= 1, `${house}: the stale build was discarded (${JSON.stringify(st)})`);
    assert(!st.history.includes(stale), `${house}: the stale build was never shown`);
    assert.equal(st.shown, st.now);
    console.log(`${house}: stale build ${stale} discarded, shown ${st.shown} after ${st.builds} builds`);
    // Escape leaves too; undo still undoes the editor's own edits afterwards
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => (window as any).studio.render.active), false);
    await page.evaluate(() => (window as any).studio.ed.undo());
    assert.equal((await session(page)).text, before.text, `${house}: undo after Render`);

    assert.deepEqual(net.ha, [], `${house}: no Home Assistant request`);
    assert.deepEqual(net.foreign, [], `${house}: nothing outside the app's origin`);
  } finally { await context.close(); }
}

/** The walls and the lens in Live (#831, #832): the Show list's own rows, one setting with the 3D view, nothing of a
 *  roof over a floor, and the camera that keeps the house's size under another lens. */
async function wallsAndLens(browser: Browser, url: string, errors: string[]): Promise<void> {
  for (const [width, height, sv] of [[1280, 800, false], [390, 844, true]] as const) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: sv, isMobile: sv, colorScheme: sv ? 'dark' : 'light' });
    await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), sv ? 'sv' : 'en');
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`walls: ${e.message}`));
    try {
      await page.goto(`${url}?example=small-villa&view=floor`);                // a link to a floor: half walls, which nobody chose
      await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
      const cut = await page.evaluate(() => (window as any).studio.vp.wholeWalls);
      const live = async () => { await page.click('#render-button'); await waitShown(page); };
      const now = () => page.evaluate(() => {
        const { vp, render } = (window as any).studio, c = render.viewer.core, up = (o: any): boolean => !o || (o.visible && up(o.parent));
        const roof: string[] = [];
        c._model.traverse((o: any) => { if (/^site\.roofs?\b/.test(o.userData.src ?? '') && up(o)) roof.push(o.name); });
        return { walls: render.viewer.getWalls(), editor: vp.wholeWalls, roof, fov: c._camera.fov as number, size: c._camera.position.distanceTo(c._controls.target) * Math.tan((c._camera.fov * Math.PI) / 360) };
      });
      const settled = () => page.waitForFunction(() => { const c = (window as any).studio.render.viewer.core; return !c._focus || ['x', 'y', 'z', 'dist'].every((k) => c._focus[k] === c._focusTo[k]); });
      const row = (id: string) => page.locator(`.render-view [data-show=${id}]`);
      await live();
      let s = await now();
      assert.deepEqual([s.walls, s.editor], [{ whole: true, lower: true, gables: false }, true], 'Live opens with whole walls');
      for (const f of ['ground', 'all']) {
        await page.click(`.render-floors [data-floor=${f}]`);
        assert.deepEqual((await now()).roof, [], `${f}: nothing of the roof stands over the walls`);
      }
      await page.screenshot({ path: join(shots, `walls-whole-${width}.png`) });
      assert.equal((await row('whole').locator('.txt').textContent())!.trim(), sv ? 'Hela väggar' : 'Whole walls');
      assert.equal(await page.locator('#whole').count(), 1, 'one control, moved here');
      // the panel's rows fit it
      assert.deepEqual(await page.evaluate(() => { const p = document.querySelector('.render-view')!, r = p.getBoundingClientRect(); return [...p.querySelectorAll('button, input, label')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > r.right + 1).map((e) => e.id); }), []);
      await page.click('#whole');
      s = await now();
      assert.deepEqual([s.walls!.whole, s.editor, await page.locator('#auto-half-walls').isEnabled()], [false, false, true], 'half walls, in 3D as well');
      await page.screenshot({ path: join(shots, `walls-half-${width}.png`) });
      await page.keyboard.press('h');
      assert.equal((await now()).walls!.whole, true, 'H as in 3D');
      await page.click('#auto-half-walls');
      assert.equal((await now()).walls!.lower, false);
      await page.click('#auto-half-walls');
      // the whole house: always whole, with its roof
      await page.click('.render-floors [data-floor=outdoor]');
      assert((await now()).roof.length > 1, 'the whole house has its roof');
      assert.equal(await row('whole').locator('.why').textContent(), sv ? 'Alltid hela här' : 'Always whole here');
      await page.click('.render-floors [data-floor=ground]');
      await settled();
      // the lens: wider, the same size, remembered, and the same in 3D
      const before = await now();
      const lens = (deg: number) => page.locator('#lens').evaluate((el: HTMLInputElement, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, deg);
      await lens(60);
      s = await now();
      assert(s.fov > before.fov + 20, `a wider lens (${before.fov} to ${s.fov})`);
      assert(Math.abs(s.size / before.size - 1) < 0.02, `what is looked at keeps its size (${before.size}, ${s.size})`);
      assert.equal(await page.textContent('#lens-says'), sv ? 'Brett · 60°' : 'Wide · 60°');
      await page.screenshot({ path: join(shots, `lens-wide-${width}.png`) });
      await page.click('.render-floors [data-floor=upper]');
      await settled();
      assert(Math.abs((await now()).fov - s.fov) < 0.01, 'on another floor too');
      await page.click('#lens-normal');
      assert(Math.abs((await now()).fov - before.fov) < 0.01 && await page.locator('#lens-normal').isHidden(), 'back to normal');
      await lens(40);
      // a choice of walls made here holds after Live; without one the 3D view is as it was
      await page.click('#render-button');
      const back = await page.evaluate(() => { const { vp } = (window as any).studio; return { whole: vp.wholeWalls, fov: Math.round(vp.persp.fov), rows: document.querySelectorAll('#show-list [data-show]').length, own: localStorage.getItem('home-studio-walls') }; });
      assert.deepEqual(back, { whole: true, fov: 40, rows: 17, own: null });
      await page.reload();
      await page.waitForFunction(() => (window as any).studio?.ed.ready);
      assert.equal(await page.evaluate(() => Math.round((window as any).studio.vp.persp.fov)), 40, 'the lens is remembered');
      assert.equal(await page.evaluate(() => (window as any).studio.vp.wholeWalls), true, 'and the walls chosen, in this tab');
      // a tab where nobody chose: Live opens whole, and half walls come back after it
      const tab = await context.newPage();
      tab.on('pageerror', (e) => errors.push(`walls: ${e.message}`));
      await tab.goto(`${url}?example=small-villa&view=floor`);
      await tab.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
      const whole = () => tab.evaluate(() => (window as any).studio.vp.wholeWalls as boolean);
      assert.deepEqual([cut, await whole()], [false, false]);
      await tab.click('#render-button');
      await waitShown(tab);
      assert.equal(await whole(), true);
      await tab.click('#render-button');
      assert.equal(await whole(), false, 'Live by itself changes nothing in 3D');
      await tab.close();
      console.log(`walls and lens at ${width}: ok`);
    } finally { await context.close(); }
  }
}

async function staticBuild(browser: Browser, errors: string[]): Promise<void> {
  const app = builtApp();
  const file = async (p: string) => { const f = Bun.file(p); return (await f.exists()) ? new Response(f) : new Response('not found', { status: 404 }); };
  const server = track(Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req) {
      const path = decodeURIComponent(new URL(req.url).pathname);
      if (path.includes('..')) return new Response('no', { status: 400 });
      if (path === '/api/examples') return Response.json(['small-villa']);
      if (path.startsWith('/examples/small-villa/')) return file(join(examples, 'small-villa', path.slice('/examples/small-villa/'.length)));
      if (path.startsWith('/library/')) return file(join(root, path));
      return file(join(app, path === '/' ? 'index.html' : path));
    },
  }));
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`static: ${e.message}`));
  const workers: string[] = [];
  page.on('worker', (w) => workers.push(w.url()));
  try {
    const url = `http://127.0.0.1:${server.port}/`;
    const net = watchNetwork(page, new URL(url).origin);
    await page.goto(`${url}?example=small-villa&view=floor`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready, null, { timeout: 60_000 });
    await page.click('#render-button');
    await waitShown(page);
    assert(workers.filter((u) => u.endsWith('/build-worker.js')).length >= 2, 'the static Render builds in a worker of its own: ' + workers.join());
    await control(page, 'static', 'time-night', () => page.locator('[data-sim=time]').evaluate((el: HTMLInputElement) => { el.value = '1380'; el.dispatchEvent(new Event('input')); }));
    await control(page, 'static', 'lamps-all-on', () => page.click('[data-sim=lamps-on]'));
    await page.screenshot({ path: join(shots, 'static-render.png') });
    await page.click('#render-button');
    assert.deepEqual(net.ha, []);
    assert.deepEqual(net.foreign, []);
    console.log('static build: Render with simulation');
  } finally { await context.close(); server.stop(true); }
}

const server = serveEditor(() => new Map(HOUSES.map((h) => [h, join(examples, h)])), 0, true, undefined, false);
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];
try {
  for (const h of HOUSES) await example(browser, server.url.toString(), h, errors);
  await wallsAndLens(browser, server.url.toString(), errors);
  await staticBuild(browser, errors);
  assert.deepEqual(errors, []);
  console.log(`Render passed; screenshots in ${shots}`);
} finally { await browser.close(); server.stop(true); }
