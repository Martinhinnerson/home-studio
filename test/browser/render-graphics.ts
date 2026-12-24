// Render's Graphics menu (#108, #446): every choice mounts the viewer with its rendering profile and says what is in
// use; a slow computer is stepped down and told so; a saved choice from before keeps working.
//   bun test/browser/render-graphics.ts   (RENDER_SHOTS=<dir> keeps screenshots)
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor, type Page } from './guard.ts';

const shots = process.env.RENDER_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The viewer judges the computer by its frame times. SwiftShader is slow and varies, so the test states them:
  // __gap ms between frames (kept over a reload in sessionStorage).
  await page.addInitScript(() => {
    const w = window as any, raf = window.requestAnimationFrame.bind(window);
    w.__gap = 16;
    let seen = -1, fake = 0;
    window.requestAnimationFrame = (cb) => raf((t) => { if (t !== seen) { seen = t; fake += w.__gap; } cb(fake); });
  });
  const open = async () => {
    await page.goto(server.url + '?example=workshop&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.locator('#render-button').click();
    await shown(page);
  };
  const shown = (p: Page) => p.waitForFunction(() => (window as any).studio.render.shown && document.querySelector<HTMLElement>('.render-msg')?.hidden);
  await open();
  const graphics = page.getByLabel('Graphics', { exact: true });
  const quality = page.locator('.render-quality');
  const state = () => page.evaluate(() => {
    const { render, ed } = (window as any).studio;
    return { build: render.shown, mounts: render.mounts, text: ed.doc.toString(), floor: render.viewer.getCamera().floor, simulated: render.sim.settings };
  });
  const pipeline = () => page.evaluate(() => {
    const v = (window as any).studio.render.viewer, p = v.getProfile();
    return { profile: p.profile, requested: p.requested, ao: Boolean(v.core._ao), shadowMap: v.core._sun.castShadow ? v.core._sun.shadow.mapSize.x : 0 };
  });
  const choose = async (choice: string) => {
    const mounts = await page.evaluate(() => (window as any).studio.render.mounts);
    await graphics.selectOption(choice);
    await page.waitForFunction((n) => (window as any).studio.render.mounts > n, mounts);
    await shown(page);
  };
  const probed = () => page.waitForFunction(() => (window as any).studio.render.viewer.getProfile().firstFramesMs !== null);
  // a simulated season (#455) is kept through every new mount
  await page.locator('[data-sim=season]').selectOption('winter');
  const before = await state();
  const want = {
    Low: { profile: 'draft', requested: 'draft', ao: false, shadowMap: 0 },
    Medium: { profile: 'studio', requested: 'studio', ao: false, shadowMap: 2048 },
    High: { profile: 'studio', requested: 'studio', ao: true, shadowMap: 2048 },
    Presentation: { profile: 'presentation', requested: 'presentation', ao: true, shadowMap: 4096 },
  };
  let i = 0;
  for (const [choice, p] of Object.entries(want)) {
    await choose(choice);
    await probed();
    if (p.ao) await page.waitForFunction(() => (window as any).studio.render.viewer.core._ao);
    assert.deepEqual(await state(), { ...before, mounts: before.mounts + ++i });
    assert.equal(await page.evaluate(() => (window as any).studio.render.viewer.getSeason()?.season), 'winter', `${choice} keeps the season`);
    assert.equal(await page.locator('[data-sim=season]').inputValue(), 'winter');
    assert.deepEqual(await pipeline(), p, choice);
    assert.equal(await quality.innerText(), `In use: ${choice}`);
    assert.equal(await quality.getAttribute('data-profile'), p.profile);
    if (shots) await page.screenshot({ path: join(shots, `render-${choice.toLowerCase()}.png`) });
  }

  // the saved choice comes back after a reload
  await open();
  assert.equal(await graphics.inputValue(), 'Presentation');

  // a slow computer: stepped down one profile, and told in plain words
  await page.evaluate(() => { (window as any).__gap = 200; });
  await choose('Medium');
  await page.waitForFunction(() => (window as any).studio.render.viewer.getProfile().profile === 'draft');
  await quality.filter({ hasText: 'This computer is slow at this setting, so the picture was lowered to Low.' }).waitFor();
  assert.equal(await graphics.inputValue(), 'Medium', 'the choice itself is kept');
  if (shots) await page.screenshot({ path: join(shots, 'render-slow.png') });
  await choose('Presentation');
  await quality.filter({ hasText: 'lowered to High.' }).waitFor();

  // choices saved by the version before (and anything unknown) still open
  for (const [saved, shownAs] of [['High', 'High'], ['Low', 'Low'], ['Ultra', 'Auto']]) {
    await page.evaluate((v) => localStorage.setItem('home-studio:render-graphics', v), saved!);
    await open();
    assert.equal(await graphics.inputValue(), shownAs);
    if (shownAs === 'Auto') assert.equal((await pipeline()).requested !== 'presentation', true, 'Auto never takes the heaviest');
  }
  assert.deepEqual(errors, []);
  console.log('Chrome passed Render graphics profiles, quality line, step-down, camera floor, state and persistence.');
} finally {
  await browser.close();
  server.stop(true);
}
