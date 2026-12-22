// Roof windows from the Openings tool (#202): the "Roof window" chip, a ghost on the roof under the
// pointer, a click writes roof_window.add (one undo step takes it back), Properties shows it; in the
// plan the viewed floor's roof takes one the same way. The file is test/fixtures/model/roof-windows.yaml
// (a gable and a hip roof with windows). Screenshots: ROOFWIN_SHOTS (default out/roof-windows-shots).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.ROOFWIN_SHOTS ?? join(import.meta.dir, '../../out/roof-windows-shots');
mkdirSync(shots, { recursive: true });
const text = readFileSync(join(import.meta.dir, '../fixtures/model/roof-windows.yaml'), 'utf8');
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
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready, null, { timeout: 15000 });
  await ready();
  await page.evaluate((t) => { const { ed } = (window as any).studio; ed.load(t, ed.source); }, text);
  await ready();
  const windows = (i: number) => page.evaluate((i) => (window as any).studio.ed.raw.site.roofs[i].windows?.length ?? 0, i);
  const at = (p: [number, number, number]) => page.evaluate((p) => {
    const { vp } = (window as any).studio;
    const [x, y] = vp.toScreen(p);
    const b = vp.el.getBoundingClientRect();
    return [b.left + x, b.top + y] as [number, number];
  }, p);
  const fz = () => page.evaluate(() => (window as any).studio.vp.floorZ());
  const tag = (re: string) => page.waitForFunction((re) => [...document.querySelectorAll(".tool-tag")].some((e) => new RegExp(re).test(e.textContent ?? "")), re, { timeout: 5000 }).catch(async (e) => {
    await page.screenshot({ path: join(shots, "fail.png") });
    console.log("tags:", await page.evaluate(() => [...document.querySelectorAll(".tool-tag")].map((e) => e.textContent)), await page.evaluate(() => (window as any).studio.vp.floor));
    throw e;
  });
  /** Outside in 3D (the site, 3D), closer in; a screenshot; then back to the plan. */
  const outside = async (file: string) => {
    const fid = await page.evaluate(() => { const { vp } = (window as any).studio; return vp.floors[vp.floor].id; });
    await page.keyboard.press('1'); await ready();
    await page.keyboard.press('3'); await ready();
    await page.waitForFunction(() => (window as any).studio.vp.site && (window as any).studio.vp.mode !== 'plan');
    await page.evaluate(() => (window as any).studio.vp.zoomBy(1.8));
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(shots, file) });
    await page.keyboard.press('2'); await ready();
    await page.click(`button[title^="${fid} · z"]`); await ready();
    await page.waitForFunction(() => (window as any).studio.vp.mode === 'plan' && !(window as any).studio.vp.site);
  };

  // the file's four windows are built in their slopes
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => /^site\.roofs\[\d\]\.windows\[\d\]$/.test(String(x.src ?? ''))).length === 4);
  await outside('outside.png');

  // the plan of the attic, the Openings tool, "Roof window": a ghost on the main roof's south slope, then a click
  await page.keyboard.press('PageUp'); await ready();
  await page.waitForFunction(() => (window as any).studio.vp.floor === 1);
  const roofWindowTool = async () => {
    await page.locator('[data-tool=openings]').first().evaluate((e: HTMLElement) => e.click());
    await page.click('#op-kinds button[data-value="roofwin"]');
    assert.equal(await page.inputValue('#op-kind'), 'roofwin');
  };
  await roofWindowTool();
  const p = await at([6, 1.75, await fz()]);
  await page.mouse.move(p[0] - 20, p[1]);
  await page.mouse.move(p[0], p[1]);
  await tag('Roof window · Main · s slope');
  await page.screenshot({ path: join(shots, 'ghost-plan.png') });
  await page.mouse.click(p[0], p[1]);
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].windows.length === 4, null, { timeout: 5000 });
  await ready();
  const w = await page.evaluate(() => (window as any).studio.ed.raw.site.roofs[0].windows[3]);
  assert.equal(w.side, 's');
  assert.equal(w.at, 6);
  // selected: Properties shows the roof window, and its fields edit it
  await page.waitForFunction(() => /Roof window · Main/.test(document.querySelector('#panel, .panel, aside')?.textContent ?? document.body.textContent ?? ''), null, { timeout: 5000 });
  await page.screenshot({ path: join(shots, 'added-properties.png') });
  await page.fill('input[aria-label="Entity"]', 'binary_sensor.loft_window');
  await page.press('input[aria-label="Entity"]', 'Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].windows[3].entity === 'binary_sensor.loft_window', null, { timeout: 5000 });
  await ready();
  // the built window carries the entity (the twin lists such objects as devices; test/roof-windows.test.ts)
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => x.entity_id === "binary_sensor.loft_window" && x.kind === "window").length > 0, null, { timeout: 5000 });
  await page.waitForFunction(() => (window as any).studio.vp.objectsWhere((x: any) => String(x.src ?? '') === 'site.roofs[0].windows[3]').length > 0);
  await outside('added-outside.png');
  // two undo steps (the entity, then the window) take it back
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => !(window as any).studio.ed.raw.site.roofs[0].windows[3]?.entity, null, { timeout: 5000 });
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => (window as any).studio.ed.raw.site.roofs[0].windows.length === 3, null, { timeout: 5000 });
  await ready();

  // the plan of the ground floor: the wing's hip roof takes one the same way; one undo step takes it back
  await page.keyboard.press('PageDown'); await ready();
  await page.waitForFunction(() => (window as any).studio.vp.floor === 0);
  await roofWindowTool();          // the Site view left the tool
  const n0 = await windows(1);
  const q = await at([17, 2.2, await fz()]);
  await page.mouse.move(q[0] - 20, q[1]);
  await page.mouse.move(q[0], q[1]);
  await tag('Roof window · Wing · s slope');
  await page.mouse.click(q[0], q[1]);
  await page.waitForFunction((n) => (window as any).studio.ed.raw.site.roofs[1].windows.length === n + 1, n0, { timeout: 5000 });
  const hw = await page.evaluate(() => (window as any).studio.ed.raw.site.roofs[1].windows.at(-1));
  assert.equal(hw.side, 's');
  assert.equal(hw.at, 17);
  await page.keyboard.press('Control+z');
  await page.waitForFunction((n) => (window as any).studio.ed.raw.site.roofs[1].windows.length === n, n0, { timeout: 5000 });
  // too close to a hip: the ghost says why and a click adds nothing
  const r = await at([12.9, 2.2, await fz()]);
  await page.mouse.move(r[0] - 20, r[1]);
  await page.mouse.move(r[0], r[1]);
  await tag('clear of the hips');
  await page.screenshot({ path: join(shots, 'refused-plan.png') });
  await page.mouse.click(r[0], r[1]);
  await page.waitForTimeout(300);
  assert.equal(await windows(1), n0);

  assert.deepEqual(errors, []);
  console.log('roof-windows: ok');
} finally {
  await browser.close();
  server.stop(true);
}
