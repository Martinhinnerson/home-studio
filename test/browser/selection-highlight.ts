import { strict as assert } from 'node:assert';
import { chromium, serveEditor } from './guard.ts';

const server = serveEditor(() => new Map([['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, reducedMotion: 'reduce' });
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const viewport = page.locator('#viewport');
    const capture = async () => {
      const screenshot = await viewport.screenshot();
      return page.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        let orange = 0, border = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
          if (r > 240 && g > 120 && g < 170 && b < 75) orange++;
          if (r > 35 && r < 65 && g > 20 && g < 50 && b < 40) border++;
        }
        const { vp } = (window as any).studio;
        const [x, y] = vp.toScreen([3, 2, 0.92]);
        const center = Array.from(context.getImageData(Math.round(x), Math.round(y), 1, 1).data);
        return { orange, border, center };
      }, screenshot.toString('base64'));
    };
    const planBefore = await capture();
    await viewport.click({ position: await page.evaluate(() => {
      const [x, y] = (window as any).studio.vp.toScreen([3, 2, 0.92]);
      return { x, y };
    }) });
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'item');
    const planAfter = await capture();
    assert(planAfter.orange > planBefore.orange + 20);
    assert(planAfter.border > planBefore.border + 20);
    assert.deepEqual(planAfter.center, planBefore.center);

    await page.locator('#views [data-view="floor"]').click();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'item');
    const selected = await capture();
    await page.keyboard.press('Escape');
    const cleared = await capture();
    assert(selected.orange > cleared.orange + 20);
    assert(selected.border > cleared.border + 20);
    assert.deepEqual(selected.center, cleared.center);
    await page.close();
  }
  console.log('Selection strokes are visible in Plan and 3D at 1280px and 375px');
} finally {
  await browser.close();
  server.stop(true);
}
