// The Roof tool (#117): K picks it; a click inside the outer walls puts a gable roof on them (roof.add),
// Properties changes its pitch (roof.set), the tool bar adds a dormer and a chimney, dragging the ridge
// marker changes the pitch, undo takes a step back, and the Outside view builds the roof.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.ROOF_SHOTS ?? join(import.meta.dir, '../../out/roofs-shots');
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
  // outer walls, 25 cm, for the roof to rest on
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.load(ed.doc.toString().replace(/\{from: (\[[^\]]*\]), to: (\[[^\]]*\])\}/g, '{from: $1, to: $2, outer: true, thickness: 0.25}'), ed.source);
  });
  await ready();
  const roofs = () => page.evaluate(() => (window as any).studio.ed.raw.site?.roofs ?? []);
  /** The page point of a house point on the viewed floor. */
  const at = (p: [number, number, number]) => page.evaluate((p) => {
    const { vp } = (window as any).studio;
    const [x, y] = vp.toScreen(p);
    const b = vp.el.getBoundingClientRect();
    return [b.left + x, b.top + y] as [number, number];
  }, p);

  await page.keyboard.press('k');
  await page.waitForFunction(() => document.querySelector('#tools [data-tool=roof]')?.classList.contains('on'));
  assert(await page.locator('#tool-options select[aria-label="Roof type"]').isVisible(), 'the tool bar has the roof type');

  // hover shows the preview, a click puts the roof on the outer walls and selects it
  const mid = await at([3, 2, 0]);
  await page.mouse.move(mid[0], mid[1]);
  await page.mouse.move(mid[0] + 3, mid[1] + 2);
  assert(await page.evaluate(() => !!(window as any).studio.vp.overlay.children.length), 'a preview is drawn');
  await page.mouse.click(mid[0], mid[1]);
  await page.waitForFunction(() => (window as any).studio.ed.raw.site?.roofs?.length === 1);
  assert.deepEqual(await roofs(), [{ name: 'Roof', floor: 'main', type: 'gable', pitch: 35, overhang: 0.4 }]);
  await page.waitForFunction(() => (window as any).studio.ed.selection?.kind === 'roof');
  await ready();

  // Properties: the pitch through roof.set
  const panel = page.locator('#properties');
  await page.click('[role=tab][data-tab=properties]');
  await page.waitForFunction(() => /Roof · Roof/.test(document.querySelector('#properties')?.textContent ?? ''));
  const pitch = panel.getByLabel('Pitch', { exact: true });
  await pitch.fill('30');
  await pitch.press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 30);
  await ready();

  // #739: the heights say what they are above; the tag stays inside the view; the roof type's label is not the tool's name
  const heights = await panel.locator('[data-roof=heights]').innerText();
  assert(/Ridge.* above /.test(heights) && /Eaves.* above /.test(heights), `heights say above what: ${heights}`);
  const tag = await page.evaluate(() => { const e = [...document.querySelectorAll('.tool-tag')].find((x) => /ridge/.test(x.textContent ?? '')); const r = e?.getBoundingClientRect(), v = (window as any).studio.vp.el.getBoundingClientRect(); return r ? { l: r.left - v.left, r: v.right - r.right } : null; });
  assert(tag && tag.l >= 0 && tag.r >= 0, `the roof tag is whole in the view: ${JSON.stringify(tag)}`);
  assert.equal(await page.locator('#tool-options label:has(select[aria-label="Roof type"])').innerText().then((x) => x.split('\n')[0]), 'Type');

  // drag the ridge marker up: a steeper roof, one undo step
  const handle = await at([3, 2, 0.05]);
  await page.mouse.move(handle[0], handle[1]);
  await page.mouse.down();
  await page.mouse.move(handle[0] + 20, handle[1] - 40, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 40);   // 40 px up: 10°
  await ready();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].pitch === 30);
  await ready();
  // the eave marker dragged out: a wider overhang
  await page.click('#zoom-out');   // the floating tool bar covers the bottom edge of the view
  await page.waitForTimeout(300);
  const eave = await at([3, -0.525, 0.05]);
  await page.mouse.move(eave[0], eave[1]);
  await page.mouse.down();
  const px = await page.evaluate(() => 1 / (window as any).studio.vp.metresPerPixel());
  await page.mouse.move(eave[0], eave[1] + 0.2 * px, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => Math.abs((window as any).studio.ed.raw.site.roofs[0].overhang - 0.6) < 0.03);
  await ready();
  // the tool bar: a dormer and a chimney
  await page.click('#tool-options [data-act=dormer]');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].dormers?.length === 1);
  await page.click('#tool-options [data-act=chimney]');
  await page.waitForFunction(() => !!(window as any).studio.ed.raw.site.roofs[0].chimney);
  await ready();
  const r = (await roofs())[0];
  assert.equal(r.dormers.length, 1);
  assert.deepEqual([r.dormers[0].side, r.dormers[0].at], ['s', 3]);   // the default made smaller to fit this small roof
  assert.deepEqual(r.chimney, { at: [3, 2] });

  await page.screenshot({ path: join(shots, 'roof-plan.png') });

  // the Outside view builds it: the roof, the dormer and the chimney
  await page.keyboard.press('1');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await ready();
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '').startsWith('site.roofs[0]')).length > 0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'roof-outside.png') });

  assert.deepEqual(errors, []);
  console.log('roofs: ok');
} finally {
  await browser.close();
  server.stop(true);
}

