// bun test/browser/drawing-feedback.ts
import { strict as assert } from 'node:assert';
import { chromium } from './guard.ts';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 } });
    page.setDefaultTimeout(5000);
    const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.goto(server.url + '?example=workshop&view=plan');
    await ready();
    const guide = page.locator('#drawing-guide');
    const finish = guide.getByText('Finish', { exact: true });
    const cancel = guide.getByText('Cancel', { exact: true });
    async function choose(name: string) {
      const button = page.locator(`[data-tool="${name}"]`);
      if (!await button.isVisible()) await page.click('#tools-more');
      await button.click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (name === 'openings') return;
      assert(await guide.evaluate(el => {
        const r = el.getBoundingClientRect();
        // the guide lives in the floating tool bar (#142), inside the viewer, never past its edges
        return el.closest('#context-bar') !== null && r.bottom <= document.querySelector('#viewport')!.getBoundingClientRect().bottom + 1 &&
          r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth;
      }));
      assert(await finish.isDisabled());
    }
    const click = async (x: number, y: number) => page.mouse.click(...await page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio;
      const rect = vp.el.getBoundingClientRect();
      const [u, v] = vp.toScreen([x, y, vp.floorZ()]);
      return [u + rect.left, v + rect.top] as [number, number];
    }, [x, y]));
    const edited = () => page.evaluate(() => (window as any).studio.ed.history.canUndo);
    async function undo() {
      assert(await edited());
      await page.click('#undo');
      await ready();
      assert(!await edited());
    }
    await choose('measure');
    await click(1, 1);
    assert.match(await guide.innerText(), /end point/);
    await click(5, 1);
    if (width === 375) await finish.click();
    else await page.keyboard.press('Enter');
    assert.match(await guide.innerText(), /new measurement/);
    assert.equal(await page.evaluate(() => (window as any).studio.tools.measure.measured.total), 4);
    await cancel.press('Enter');
    assert(!await edited());
    await choose('rooms');
    if (width === 375) await page.selectOption('#room-mode', 'outline');
    else await page.click('#room-modes button[data-value=outline]');
    await click(1, 1);
    await click(5, 1);
    assert(await finish.isDisabled());
    await cancel.click();
    assert(!await edited());
    await click(1, 1);
    await click(5, 1);
    await click(5, 3);
    if (width === 375) await finish.click();
    else await page.keyboard.press('Enter');
    await ready();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms.length), 2);
    await undo();
    await choose('walls');
    // a message never lies over the guide's buttons, also one that stays a while
    assert(await page.evaluate(() => {
      (window as any).studio.ed.toast('A message', { label: 'Do it', run: () => {} });
      const a = document.querySelector('#toast')!.getBoundingClientRect(), b = document.querySelector('#drawing-guide')!.getBoundingClientRect();
      return a.height > 0 && b.height > 0 && (a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right);
    }), 'the message is clear of the guide');
    await click(1, 3.5);     // clear of the Walls option bar, which covers more of the plan at 375 px (#198)
    await cancel.click();
    assert(!await edited());
    await click(1, 3.5);
    await click(5, 3.5);
    await ready();
    if (width === 375) await finish.click();
    else await page.keyboard.press('Enter');
    await undo();
    await choose('dimension');
    await click(1, 1);
    await click(5, 1);
    assert.match(await guide.innerText(), /Place the line/);
    await cancel.click();
    assert(!await edited());
    await click(1, 1);
    await click(5, 1);
    await click(3, 2);
    await ready();
    await undo();
    await choose('openings');
    assert(await guide.isHidden());
    if (width === 375) {
      await page.selectOption('#op-kind', 'door');
      assert.equal(await page.inputValue('#op-kind'), 'door');
    }
    await page.close();
  }
} finally {
  await browser.close();
  server.stop(true);
}
