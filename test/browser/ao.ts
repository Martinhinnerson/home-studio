import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const patch = (p: any) => p.evaluate(() => {
  const c = (window as any).studio.vp.renderer.domElement as HTMLCanvasElement, t = document.createElement('canvas');
  t.width = c.width; t.height = c.height;
  const x = t.getContext('2d')!;
  x.drawImage(c, 0, 0);
  const d = x.getImageData(8, 8, 24, 24).data, m = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / (d.length / 4);
  return m;
});
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (/shader error|ambient occlusion unavailable/i.test(m.text())) errors.push(m.text()); });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(server.url + '?example=workshop&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const menu = page.locator('#settings-button'), toggle = page.locator('#ambient-occlusion');
    await menu.click();
    assert(!(await toggle.isChecked()));
    await toggle.check();
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await page.reload();
    await page.waitForFunction(() => (window as any).studio?.vp.ao?.rt.width > 1);
    // the sky must not change with AO on: a patch of it, mean colour, within a few levels
    await menu.click();                       // close the Settings menu
    await page.locator('#site').click();      // surroundings off, then on again: the view changes, the sky must not
    await page.locator('#site').click();
    await page.waitForTimeout(500);
    const on = await patch(page);
    await page.evaluate(() => (window as any).studio.vp.setAO(false));
    await page.waitForTimeout(500);
    const off = await patch(page);
    on.forEach((v: number, k: number) => assert(Math.abs(v - off[k]) < 3, `sky ${k}: ${v} vs ${off[k]}`));
    await page.evaluate(() => (window as any).studio.vp.setAO(true));
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await page.locator('[data-view="plan"]').click();
    await menu.click();
    assert(await toggle.isDisabled(), 'AO is for the 3D views only');
    assert(await page.evaluate(() => !(window as any).studio.vp.ao));
    await menu.click();
    await page.locator('[data-view="floor"]').click();
    await menu.click();
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await toggle.uncheck();
    assert(await page.evaluate(() => !(window as any).studio.vp.ao));
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
  server.stop();
}
