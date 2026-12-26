import { strict as assert } from 'node:assert';
import { chromium, serveEditor } from './guard.ts';

const server = serveEditor(() => new Map([['workshop', process.cwd() + '/test/fixtures/editor']]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, hasTouch: true });
    await page.goto(server.url + '?example=workshop&view=plan');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const open = async () => {
      if (width > 520) await page.tap('#undo-list-button');
      else { await page.tap('#file-button'); await page.tap('#menu-history'); }      // a phone's bar has no room for it (#757)
      await page.tap('#changes');
    };
    const original = await page.evaluate(() => {
      const ed = (window as any).studio.ed;
      const text = ed.doc.toString();
      ed.edit((d: any) => d.moveItem('cabinet', [2, 1]));
      ed.edit((d: any) => d.moveItem('cabinet', [3, 1]));
      return text;
    });
    await open();
    const row = page.locator('dialog.changes div').nth(1);
    assert.match(await row.innerText(), /main.*at.*cabinet/);
    await row.locator('button').first().tap();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'cabinet');
    await open();
    await row.getByText('Undo 2 edits').tap();
    assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), original);
    await page.tap('#redo');
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture[0].at), [2, 1]);
    await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.remove(['floors', 0, 'furniture', 0])));
    await open();
    const links = page.locator('dialog.changes div button:first-child');
    assert.equal(await links.count(), 2);
    assert.ok(await links.first().isDisabled());
    assert.ok(await links.last().isDisabled());
    await page.close();
  }
} finally {
  await browser.close();
  server.stop(true);
}
