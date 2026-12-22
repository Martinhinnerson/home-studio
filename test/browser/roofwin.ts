// Roof windows and balconies (#123): the Roof tool's "+ Roof window" button writes roofwin.add and the
// Outside view cuts the slope and builds the window; a balcony in the file is drawn in the plan and built.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.ROOFWIN_SHOTS ?? join(import.meta.dir, '../../out/roofwin-shots');
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await ready();
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace(/\{from: (\[[^\]]*\]), to: (\[[^\]]*\])\}/g, '{from: $1, to: $2, outer: true, thickness: 0.25}'), ed.source);
  });
  await ready();
  const at = (p: [number, number, number]) => page.evaluate((p) => {
    const { vp } = (window as any).studio;
    const [x, y] = vp.toScreen(p);
    const b = vp.el.getBoundingClientRect();
    return [b.left + x, b.top + y] as [number, number];
  }, p);

  // the Roof tool: a roof, then "+ Roof window"
  await page.keyboard.press('k');
  await page.waitForFunction(() => document.querySelector('#tools [data-tool=roof]')?.classList.contains('on'));
  const mid = await at([3, 2, 0]);
  await page.mouse.move(mid[0], mid[1]);
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForFunction(() => (window as any).studio.ed.raw.site?.roofs?.length === 1);
  await ready();
  await page.click('#tool-options [data-act=window]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].windows?.length === 1);
  await ready();
  const w = await page.evaluate(() => (window as any).studio.ed.raw.site.roofs[0].windows[0]);
  assert.equal(w.side, 's');
  assert.equal(w.at, 3);

  // a balcony in the file: drawn in the plan
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace(/\n    walls:/, '\n    balconies:\n      - {rect: [6.125, 0.5, 7.325, 3], against: w}\n    walls:'), ed.source);
  });
  await ready();
  await page.waitForFunction(() => !!document.querySelector('[data-src$=".balconies[0]"]'));
  await page.screenshot({ path: join(shots, 'roofwin-plan.png') });

  // the Outside view builds the window (cut in the slope) and the balcony
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as any).studio.vp.mode === 'outside');
  await ready();
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '') === 'site.roofs[0].windows[0]').length > 0);
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '').endsWith('.balconies[0]')).length > 0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'roofwin-outside.png') });

  assert.deepEqual(errors, []);
  console.log('roofwin: ok');
} finally {
  await browser.close();
  server.stop(true);
}
