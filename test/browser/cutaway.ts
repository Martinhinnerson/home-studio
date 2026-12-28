// Cutaway (T48): with whole walls the walls between the camera and the target lower to the cut and
// rise again. Run: bun test/browser/cutaway.ts (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from './guard.ts';
import { houseFolders } from '../../src/app/server.ts';
import { serveEditor } from './guard.ts';
import { closeShow, openShow, pressInShow } from './show-open.ts';

const server = serveEditor(() => houseFolders());
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=bungalow&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.vp.floors.length > 0, null, { timeout: 60000 });
  const orbit = (az: number) => page.evaluate((az) => {
    const { vp } = (window as any).studio, t = vp.controls.target, r = 14, h = 9;
    vp.persp.position.set(t.x + Math.sin(az) * r, t.y + h, t.z + Math.cos(az) * r);   // az 0: south of the target
    vp.controls.update();
    vp.requestRender();
  }, az);
  const settle = async () => {
    await page.waitForFunction(() => {
      const c = (window as any).studio.vp.cutaway;
      return c.boxes.every((b: any) => true) && !(window as any).studio.vp.__busy;
    });
    await page.waitForTimeout(900);
  };
  const lowered = () => page.evaluate(() => (window as any).studio.vp.cutaway.boxes.map((b: any) => ({ ...b })));
  const shot = (name: string) => page.screenshot({ path: join(tmpdir(), name) });

  // cut walls (the default): nothing to lower
  await orbit(0); await settle();
  assert.deepEqual(await lowered(), [], 'cut walls: no cutaway');
  await shot('cutaway-cut.png');

  assert(await page.isDisabled('#auto-half-walls'), 'all walls are already cut');
  await pressInShow(page, '#whole');
  assert(await page.isEnabled('#auto-half-walls'));
  await orbit(0); await settle();
  const south = await lowered();
  assert(south.length > 0, 'a wall faces the camera: lowered');
  for (const b of south) assert(Math.abs(b.y0 - 1.2508) < 0.01, 'lowered to the 1.25 m cut: ' + b.y0);
  await shot('cutaway-south.png');

  // Independent keyboard-accessible preference restores full walls without changing manual mode.
  await openShow(page);
  await page.focus('#auto-half-walls');
  await page.keyboard.press('Enter');
  await settle();
  assert.deepEqual(await lowered(), [], 'auto off restores all upper walls');
  assert.equal(await page.getAttribute('#auto-half-walls', 'aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => (window as any).studio.vp.wholeWalls), true);
  await closeShow(page);
  await page.goto(page.url());      // a new visit: a reload keeps the walls as they were (#821)
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  assert.equal(await page.getAttribute('#auto-half-walls', 'aria-pressed'), 'false', 'the preference is kept');
  await pressInShow(page, '#whole');
  await orbit(0); await settle();
  assert.deepEqual(await lowered(), [], 'manual whole walls remains independent');
  await pressInShow(page, '#auto-half-walls');
  await settle();
  assert((await lowered()).length > 0, 'auto on lowers walls again');

  // picking: above the cut the lowered wall is not hit, below it is
  const wall = south[0], mid = { x: (wall.x0 + wall.x1) / 2, z: (wall.z0 + wall.z1) / 2 };
  const pickAt = (y: number) => page.evaluate(([x, y, z]) => {
    const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect();
    const [u, v] = vp.toScreen([x, -z, y]);
    const hit = vp.pick({ clientX: u + r.left, clientY: v + r.top });
    return hit ? { role: hit.extras.role, point: hit.point } : null;
  }, [mid.x, y, mid.z]);
  const high = await pickAt(2.2);
  assert(!high || Math.hypot(high.point[0] - mid.x, -high.point[1] - mid.z) > 0.3 || high.point[2] < 1.3, 'a lowered wall is not picked above the cut: ' + JSON.stringify(high));
  const low = await pickAt(0.6);
  assert(low && low.role !== undefined, 'the low part of the wall is picked');

  await orbit(Math.PI); await settle();           // the other side: the first wall is back
  const north = await lowered();
  assert(!north.some((b: any) => Math.abs((b.x0 + b.x1) / 2 - (wall.x0 + wall.x1) / 2) < 0.01 && Math.abs((b.z0 + b.z1) / 2 - mid.z) < 0.01), 'the wall is back');
  await shot('cutaway-north.png');
  await orbit(0); await settle();
  assert((await lowered()).length === south.length, 'and lowers again');

  await pressInShow(page, '#whole');                     // whole walls off: the cut view, nothing lowered
  await settle();
  assert.deepEqual(await lowered(), []);
  assert.deepEqual(errors, []);
  console.log('Cutaway passed');
} finally {
  await browser.close();
  server.stop(true);
}
