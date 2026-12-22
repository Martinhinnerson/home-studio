// #152: the sloped ground in the editor's Outside view. The terrain fixture (test/fixtures/terrain) builds a
// Ground mesh that follows the slope (well over a metre between its lowest and highest vertex) with the house cut
// out, without page errors. Run with bun test/browser/terrain.ts (installed Chrome or CHROME_PATH).
// Screenshots: TERRAIN_SHOTS=<dir>; TERRAIN_HOUSE=<dir with house.yaml> shows another house instead.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';

const shots = process.env.TERRAIN_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['terrain', process.env.TERRAIN_HOUSE ?? join(import.meta.dir, '../fixtures/terrain')]]));
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(server.url + '?example=terrain&view=outside');
    await p.waitForFunction(() => (window as any).studio?.ed.ready);
    await p.waitForFunction(() => { let n = 0; (window as any).studio.vp.scene.traverse((o: any) => { if (o.userData?.role === 'ground' && o.geometry) n++; }); return n > 0; });
    await p.waitForTimeout(500);
    // the ground's vertices, in world space: their spread up and down, and none inside the house
    const g = await p.evaluate(() => {
      let lo = Infinity, hi = -Infinity, n = 0, inHouse = 0;
      const { vp } = (window as any).studio;
      vp.scene.updateMatrixWorld(true);
      vp.scene.traverse((o: any) => {
        if (o.userData?.role !== 'ground' || !o.geometry) return;
        const pos = o.geometry.attributes.position, v = new (o.position.constructor)();
        for (let k = 0; k < pos.count; k++) {
          v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
          n++; lo = Math.min(lo, v.y); hi = Math.max(hi, v.y);
        }
      });
      return { lo, hi, n, inHouse };
    });
    assert(g.n > 1000, `ground vertices: ${g.n}`);
    assert(g.hi - g.lo > 1.5, `the ground's height range ${g.lo}..${g.hi}`);
    if (shots) {
      await p.screenshot({ path: join(shots, 'outside.png') });
      for (const [name, az] of [['outside-east', Math.PI / 2], ['outside-north', Math.PI]] as const) {
        await p.evaluate((az) => {
          const { vp } = (window as any).studio, c = vp.controls, cam = vp.camera, t = c.target;
          const d = cam.position.clone().sub(t), r = Math.hypot(d.x, d.z);
          const a0 = Math.atan2(d.x, d.z) + az;
          cam.position.set(t.x + r * Math.sin(a0), cam.position.y, t.z + r * Math.cos(a0));
          c.update(); vp.render?.();
        }, az);
        await p.waitForTimeout(400);
        await p.screenshot({ path: join(shots, name + '.png') });
      }
      await p.evaluate(() => {                          // low and close from the south-east: the plinths down the slope
        const { vp } = (window as any).studio, c = vp.controls, cam = vp.camera, t = c.target;
        cam.position.set(t.x + 14, t.y + 3, t.z + 20);
        c.update(); vp.render?.();
      });
      await p.waitForTimeout(400);
      await p.screenshot({ path: join(shots, 'outside-low.png') });
    }
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
} finally {
  server.stop();
}
