// #146: a sliding closet whose doors 2 and 3 follow a binary_sensor. In Render the simulated sensor turns on and the
// two doors slide aside (kind slide parts, the same path as a `slide` device); the others stay put. Run with
// bun test/browser/closet-doors.ts (installed Chrome or CHROME_PATH). Screenshots: CLOSET_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.CLOSET_SHOTS ?? await mkdtemp(join(tmpdir(), 'closet-shots-'));
await mkdir(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 860 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.edit((d: any) => d.insert(['floors', 0, 'furniture'], 1, {
      id: 'wardrobe', type: 'closet', name: 'Wardrobe', at: [3, 3.6], size: [2.4, 0.6, 2.2], doors: 3, door_style: 'sliding', material: 'oak',
      sensor_doors: [2, 3], entity: 'binary_sensor.wardrobe_door',
    }));
  });
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.click('#render-button');
  await page.waitForFunction(() => {
    const r = (window as any).studio.render;
    return r.active && r.shown && r.shown === r.draftId() && !document.querySelector('.render-msg:not([hidden])');
  }, null, { timeout: 60_000 });
  await page.click('.render-floors [data-floor=main]');
  await page.evaluate(() => {
    const v = (window as any).studio.render.viewer;
    v.setCamera({ floor: 'main', target: [3, 3.6, 1.1], distance: 11, azimuth: 0, polar: 55 }, { animate: false });
  });
  const frames = (n: number) => page.evaluate((n) => new Promise<void>((res) => {
    let i = 0; const f = () => (++i >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f);
  }), n);
  // the viewer's sliding parts of the wardrobe: their sideways position
  const doors = () => page.evaluate(() => {
    const v = (window as any).studio.render.viewer.core as any;
    return v._doors.filter((d: any) => d.kind === 'slide').map((d: any) => ({ name: d.name, entity: d.entity, amount: d.amount, x: Math.round(d.node.position.x * 1000) / 1000 }));
  });
  await frames(8);
  const closed = await doors();
  assert.equal(closed.length, 2, JSON.stringify(closed));
  assert(closed.every((d: any) => d.entity === 'binary_sensor.wardrobe_door'));
  await page.locator('.render-canvas').screenshot({ path: join(shots, 'closet-closed.png') });
  // the simulated sensor is one row, which opens both doors
  const row = page.locator('[data-sim="opening:binary_sensor.wardrobe_door"]');
  assert.equal(await row.count(), 1, 'one simulated sensor for the closet');
  await row.check();
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._doors.filter((d: any) => d.kind === 'slide').every((d: any) => d.cur > 0.98), null, { timeout: 20_000 });
  await frames(4);
  const open = await doors();
  assert.equal(open.length, 2);
  for (let i = 0; i < 2; i++) {
    const moved = Math.abs(open[i].x - closed[i].x);
    assert(Math.abs(moved - Math.abs(open[i].amount)) < 0.03 && moved > 0.5, `door ${i} slid ${moved}: ${JSON.stringify(open)}`);
  }
  await page.locator('.render-canvas').screenshot({ path: join(shots, 'closet-open.png') });
  await row.uncheck();
  await page.waitForFunction(() => (window as any).studio.render.viewer.core._doors.filter((d: any) => d.kind === 'slide').every((d: any) => d.cur < 0.02), null, { timeout: 20_000 });
  const back = await doors();
  assert(back.every((d: any, i: number) => Math.abs(d.x - closed[i].x) < 0.03), 'the doors slide back: ' + JSON.stringify(back));
  assert.deepEqual(errors, []);
  console.log('closet doors ok', JSON.stringify({ closed, open }));
} finally {
  await browser.close();
  server.stop(true);
}
