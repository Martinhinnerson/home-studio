// Furniture that a drag puts into a wall is outlined and named, and named again on release; nothing is refused (#361). Only when chosen under Design rules.
// bun test/browser/wall-clash.ts (installed Chrome or CHROME_PATH). Screenshots go to SHOTS when it is set.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const config = mkdtempSync(join(tmpdir(), 'clash-config-'));
process.env.HOME_STUDIO_CONFIG = config;
const { chromium, deadline, serveEditor } = await import('./guard.ts');
deadline(90_000);
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'clash-house-'));
copyFileSync(join(import.meta.dir, '../fixtures/wall-clash/house.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['clash', dir]]), 0);
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  for (const lang of ['en', 'sv'] as const) {
    const said = lang === 'en' ? { drag: 'Blue sofa is in the wall', done: 'Blue sofa is now in a wall' } : { drag: 'Blue sofa står i väggen', done: 'Blue sofa står nu i en vägg' };
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript(() => localStorage.setItem('home-studio:work-hints', '1'));      // off unless chosen (#827)
    if (lang === 'sv') await context.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}?example=clash&view=plan`);
    const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
    await ready();
    const at = (x: number, y: number) => page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return [u + r.left, v + r.top] as [number, number];
    }, [x, y]);
    const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const mark = page.getByText(said.drag, { exact: true });
    const go = async (x: number, y: number) => page.mouse.move(...await at(x, y), { steps: 6 });
    const press = async (x: number, y: number) => { await page.mouse.move(...await at(x, y)); await page.mouse.down(); };
    const click = async (x: number, y: number) => { await page.mouse.click(...await at(x, y)); await ready(); };
    const gone = () => mark.waitFor({ state: 'detached' });
    const before = await yaml();

    // the wall, dragged into the sofa and back out: the mark comes and goes, Escape leaves nothing
    await click(3, 4);
    await press(3, 4);
    await go(5, 4);
    await mark.waitFor();
    if (shots) await page.screenshot({ path: join(shots, `wall-${lang}.png`) });
    await go(3.6, 4);
    await gone();
    await go(5, 4);
    await mark.waitFor();
    await page.keyboard.press('Escape');
    await gone();
    await page.mouse.up();
    assert.equal(await yaml(), before);

    // released there: allowed, and said once more
    await click(3, 4);
    await press(3, 4);
    await go(5, 4);
    await mark.waitFor();
    await page.mouse.up();
    await page.locator('#toast', { hasText: said.done }).waitFor();
    await gone();
    assert.notEqual(await yaml(), before);
    await page.keyboard.press('Control+z');
    await ready();
    assert.equal(await yaml(), before);

    // the sofa, dragged into the wall
    await click(5.5, 1.5);
    await press(5.5, 1.5);
    await page.keyboard.down('Alt');            // no snapping to the wall's face
    await go(3.4, 1.5);
    await mark.waitFor();
    if (shots) await page.screenshot({ path: join(shots, `sofa-${lang}.png`) });
    await go(5.2, 1.5);
    await gone();
    await page.mouse.up();
    await page.keyboard.up('Alt');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Furniture that a drag puts into a wall is outlined and named');
} finally {
  await browser.close();
  server.stop(true);
  for (const d of [config, dir]) rmSync(d, { recursive: true, force: true });
}
