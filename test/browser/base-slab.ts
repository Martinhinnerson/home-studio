// A floor's base slab (#144): a walled space with no room (a shaft in the basement) has a floor in 3D,
// and the stairwell over a stair stays open. Run: bun test/browser/base-slab.ts (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';

const shots = process.env.SLAB_SHOTS ?? join(tmpdir(), 'base-slab-shots');
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'slab-house-'));
copyFileSync(join(import.meta.dir, '../fixtures/model/shaft.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['shaft', dir]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '?example=shaft&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready && (window as any).studio.vp.floors.length > 1, null, { timeout: 60000 });
  const slabs = () => page.evaluate(() => {
    const out: { floor: string; name: string }[] = [];
    (window as any).studio.vp.scene.traverse((o: any) => { if (o.userData?.role === 'base_slab') { let p = o; while (p && p.userData?.floor === undefined) p = p.parent; out.push({ floor: String(p?.userData.floor), name: o.name }); } });
    return out;
  });
  const found = await slabs();
  assert(found.some((s) => s.floor === 'basement'), 'the basement has a base slab: ' + JSON.stringify(found));
  assert(found.some((s) => s.floor === 'ground'), 'the ground floor (no rooms) has one too');

  const look = async (floor: string, name: string, x: number, y: number) => {
    await page.click(`#floors button:has-text("${floor}")`);
    await page.evaluate(([x, y]) => {
      const { vp } = (window as any).studio, t = vp.controls.target;
      t.set(x, vp.floorZ(), -y);
      vp.persp.position.set(x, vp.floorZ() + 11, -y + 7);
      vp.controls.update(); vp.requestRender();
    }, [x, y]);
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(shots, name) });
  };
  await look('basement', 'basement-floor-view.png', 6.5, 1.5);
  await look('ground', 'ground-well-open.png', 4, 3);
  await pressInShow(page, '#whole');
  await look('basement', 'basement-whole.png', 6.5, 1.5);
  assert.deepEqual(errors, []);
  console.log('base-slab: ok, screenshots in', shots);
} finally {
  await browser.close();
  server.stop(true);
}
