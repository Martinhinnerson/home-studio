// Run separately from Bun's unit tests. Use an installed Chrome or CHROME_PATH.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { serveEditor } from '../../src/app/server.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  for (const scale of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: scale });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    try {
      await page.goto(server.url + '?example=workshop&view=plan&tool=move');
      await page.waitForFunction(() => (window as any).studio?.ed.ready || (window as any).studio?.ed.error);
      const frame = () => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await frame();
      const point = (x: number, y: number) => page.evaluate(([x,y]) => {
        const { vp } = (window as any).studio;
        const rect = vp.el.getBoundingClientRect();
        const [u,v] = vp.toScreen([x,y,0]);
        return { x: u + rect.left, y: v + rect.top };
      }, [x,y]);
      const state = () => page.evaluate(() => {
        const { ed, vp, tools } = (window as any).studio;
        return { file: ed.doc.toString(), error: ed.error, uid: ed.selection?.uid ?? null,
          position: vp.objectsWhere((o: any) => o.uid === 'cabinet').map((o: any) => o.position.toArray()),
          chain: tools.walls.chain.length, enabled: vp.controls.enabled };
      });
      assert.match(await page.locator('.room-tag').innerText(), /24.00 m²/);
      await page.locator('.room-list button').first().click();
      assert.match(await page.locator('.room-details').innerText(), /24.00 m²/);
      await page.keyboard.press('Escape');
      const initial = await state();
      assert.equal(initial.error, null);
      assert(initial.position.length > 0);
      if (scale === 2) {
        await page.mouse.move(480, 400);
        await page.mouse.wheel(0, -180);
        await frame();
      }
      const p = await point(3, 2);
      await page.mouse.click(p.x, p.y);
      assert.equal((await state()).uid, 'cabinet');
      for (const action of ['tiny', 'escape', 'blur', 'return']) {
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await page.mouse.move(p.x + (action === 'tiny' ? 4 : 60), p.y);
        if (action === 'escape') await page.keyboard.press('Escape');
        if (action === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        if (action === 'return') await page.mouse.move(p.x, p.y);
        await page.mouse.up();
        const after = await state();
        assert.equal(after.file, initial.file, action);
        assert.deepEqual(after.position, initial.position, action);
        assert(after.enabled);
      }
      await page.mouse.click(p.x, p.y);
      await page.fill('#elevation-top', '1.2');
      await page.keyboard.press('Enter');
      assert.equal(await page.inputValue('#elevation-base'), '0.4');
      await page.click('#undo');
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      assert.equal((await state()).file, initial.file);
      await page.keyboard.press('PageUp');
      await page.keyboard.press('Delete');
      assert.equal((await state()).file, initial.file);
      assert.equal((await state()).uid, null);
      await page.keyboard.press('PageDown');
      await page.keyboard.press('w');
      const corner = await point(0, 0);
      await page.mouse.move(corner.x, corner.y);
      await page.mouse.down();
      await page.evaluate(() => document.querySelector('canvas')!.dispatchEvent(new PointerEvent('pointercancel', {pointerId: 1, bubbles: true})));
      await page.mouse.up();
      assert.equal((await state()).chain, 0);
      await page.keyboard.press('g');
      await page.selectOption('#room-mode', 'outline');
      for (const [x,y] of [[1,1],[2,2],[1,2],[2,1]]) {
        const q = await point(x,y);
        await page.mouse.click(q.x,q.y);
      }
      await page.keyboard.press('Enter');
      assert.equal((await state()).file, initial.file);
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].rooms.length), 2);
      await page.click('#undo');
      assert.equal((await state()).file, initial.file);
      await page.click('[data-place="sofa"]');
      await page.keyboard.press('Escape');
      assert.equal((await state()).file, initial.file);
      await page.click('[data-place="sofa"]');
      await page.keyboard.press('r');
      await frame();
      const target = await point(1.5, 2);
      await page.mouse.click(target.x, target.y);
      const placed = await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture.at(-1));
      assert.equal(placed.type, 'sofa');
      assert.equal(placed.rot, 90);
      assert.deepEqual(placed.at, [1.5, 2]);
      await page.click('#undo');
      assert.equal((await state()).file, initial.file);
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      await page.click('[data-tool=select]');
      await page.click('#plan-items');
      await frame();
      const centre = await point(3, 2);
      await page.mouse.click(centre.x, centre.y);
      assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.kind), 'room');
      await page.click('#plan-items');
      await page.mouse.click(centre.x, centre.y);
      assert.equal((await state()).uid, 'cabinet');
      await page.click('#drawing');
      await frame();
      assert.equal(await page.locator('#plan-paper').isVisible(), false);
      if (scale === 1) {
        await page.evaluate(async () => {
          const { ed } = (window as any).studio;
          const original = ed.doc.toString(), source = ed.source;
          for (const name of ['First draft','Second draft']) {
            ed.load(original, source);
            ed.edit((d: any) => d.set(['house'], name));
          }
          await ed.drafts.flush();
        });
        const recovery = await page.context().newPage();
        await recovery.goto(server.url.href);
        const menu = recovery.getByLabel('Unsaved drafts');
        await menu.waitFor({timeout: 5000});
        assert.equal(await menu.locator('option').count(), 2);
        await recovery.getByRole('button', {name:'Restore', exact:true}).click();
        const restored = await recovery.evaluate(() => (window as any).studio.ed.raw.house);
        assert(['First draft','Second draft'].includes(restored));
        await recovery.close();
      }
      assert.deepEqual(errors, []);
      console.log('Editor interactions passed at DPR', scale);
    } catch (e) {
      const path = join(tmpdir(), 'editor-failure-' + process.pid + '.png');
      await page.screenshot({path});
      console.error(path, errors);
      throw e;
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  server.stop(true);
}
