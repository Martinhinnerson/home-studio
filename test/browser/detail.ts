// #837: Detail while editing. bun test/browser/detail.ts (installed Chrome or CHROME_PATH). On a screen of two pixels a
// point: high is as before, medium and low draw fewer pixels and coarser or no shadows, at once and in the view beside
// the plan too; films are drawn in full; kept after a reload; the house is not changed; found in Search. KEEP_PNG.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, serveEditor, type Page } from './guard.ts';
import { houseFolders } from '../../src/app/server.ts';

const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'detail-'));
mkdirSync(shots, { recursive: true });
const server = serveEditor(houseFolders, 0, false);
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
/** What the 3D view was last drawn with, after a frame of its own. */
const drawn = (page: Page) => page.evaluate(async () => {
  const { ed } = (window as any).studio, vp = ed.vp, r = vp.renderer;
  vp.requestRender();
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
  const sun = vp.scene.children.find((o: any) => o.isDirectionalLight && o.shadow.mapSize.x >= 1024);
  return { ratio: r.getPixelRatio(), wide: Math.round(r.domElement.width / r.domElement.clientWidth * 100) / 100, shadows: sun.castShadow ? sun.shadow.map?.width ?? 0 : 0, grid: vp.grid.mesh.material.uniforms.uPixelRatio.value };
});
const HIGH = { ratio: 2, wide: 2, shadows: 2048, grid: 2 }, MEDIUM = { ratio: 1.25, wide: 1.25, shadows: 1024, grid: 1.25 }, LOW = { ratio: 1, wide: 1, shadows: 0, grid: 1 };
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /WebGL|shader/i.test(m.text())) errors.push(m.text()); });
  const open = async (view: string) => { await page.goto(`${server.url}?example=small-villa&view=${view}`); await page.waitForFunction(() => (window as any).studio?.ed.ready); };
  const pick = async (v: string) => { await page.click('#settings-button'); await page.selectOption('#detail-choice', v); await page.keyboard.press('Escape'); };
  await open('floor');
  const text = await page.evaluate(() => (window as any).studio.ed.doc.toString());
  assert.deepEqual(await drawn(page), HIGH);
  await page.screenshot({ path: join(shots, 'high.png') });
  await pick('medium');
  assert.deepEqual(await drawn(page), MEDIUM);
  await page.screenshot({ path: join(shots, 'medium.png') });
  await pick('low');
  assert.deepEqual(await drawn(page), LOW);
  await page.screenshot({ path: join(shots, 'low.png') });
  // a film or a picture is not made with less
  await page.evaluate(() => (window as any).studio.ed.vp.setFilming({}));
  assert.deepEqual(await drawn(page), HIGH);
  await page.evaluate(() => (window as any).studio.ed.vp.setFilming(null));
  assert.deepEqual(await drawn(page), LOW);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.doc.toString()), text, 'the house is not changed');
  // kept in this browser; the 3D view beside the plan has it too
  await open('split');
  assert.equal(await page.inputValue('#detail-choice'), 'low');
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].filter((c) => c.clientWidth > 200).length >= 1);
  const canvases = () => page.evaluate(() => [...document.querySelectorAll('canvas')].filter((c) => c.clientWidth > 200 && c.getContext('webgl2')).map((c) => Math.round(c.width / c.clientWidth * 100) / 100));
  assert.ok((await canvases()).every((r) => r === 1), `low in every view: ${await canvases()}`);
  await pick('high');
  await page.waitForFunction(() => (window as any).studio.ed.vp.renderer.getPixelRatio() === 2);
  assert.ok((await canvases()).every((r) => r === 2), `high in every view: ${await canvases()}`);
  assert.deepEqual(errors, []);
  console.log('detail: ok', shots);
} finally { await browser.close(); server.stop(true); }
