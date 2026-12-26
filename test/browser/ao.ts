import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { pressInShow } from './show-open.ts';

const patch = (p: any) => p.evaluate(() => {
  const c = (window as any).studio.vp.renderer.domElement as HTMLCanvasElement, t = document.createElement('canvas');
  t.width = c.width; t.height = c.height;
  const x = t.getContext('2d')!;
  x.drawImage(c, 0, 0);
  const d = x.getImageData(8, 8, 24, 24).data, m = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / (d.length / 4);
  return m;
});
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')], ['small-villa', join(import.meta.dir, '../../examples/small-villa')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (/shader error|ambient occlusion unavailable/i.test(m.text())) errors.push(m.text()); });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(server.url + '?example=workshop&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    const menu = page.locator('#settings-button'), toggle = page.locator('#ambient-occlusion');
    await menu.click();
    assert(!(await toggle.isChecked()));
    await toggle.check();
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await page.reload();
    await page.waitForFunction(() => (window as any).studio?.vp.ao?.rt.width > 1);
    // the sky must not change with AO on: a patch of it, mean colour, within a few levels
    assert(!(await page.locator('#settings-menu').isVisible()));     // closed after the reload
    await pressInShow(page, '#site');      // surroundings off, then on again: the view changes, the sky must not
    await pressInShow(page, '#site');
    await page.waitForTimeout(500);
    const on = await patch(page);
    await page.evaluate(() => (window as any).studio.vp.setAO(false));
    await page.waitForTimeout(500);
    const off = await patch(page);
    on.forEach((v: number, k: number) => assert(Math.abs(v - off[k]) < 3, `sky ${k}: ${v} vs ${off[k]}`));
    await page.evaluate(() => (window as any).studio.vp.setAO(true));
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await page.locator('[data-view="plan"]').click();
    await menu.click();
    assert(await toggle.isDisabled(), 'AO is for the 3D views only');
    assert(await page.evaluate(() => !(window as any).studio.vp.ao));
    await menu.click();
    await page.locator('[data-view="floor"]').click();
    await menu.click();
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await toggle.uncheck();
    assert(await page.evaluate(() => !(window as any).studio.vp.ao));
    assert.deepEqual(errors, []);
  }
  // Glass must look the same with AO on and off: a translucent pane in front of the camera, mean colour of a patch.
  {
    const shots = process.env.AO_GLASS_SHOTS;
    const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1000, height: 700 } });
    await page.goto(server.url + '?example=workshop&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.evaluate(() => {
      const vp = (window as any).studio.vp;
      let src: any;
      vp.scene.traverse((o: any) => { if (!src && o.isMesh && o.geometry?.attributes?.position) src = o; });
      const mesh = src.clone(), g = new src.geometry.constructor(), A = src.geometry.attributes.position.constructor;
      const s = 3;
      g.setAttribute('position', new A(new Float32Array([-s, -s, 0, s, -s, 0, s, s, 0, -s, -s, 0, s, s, 0, -s, s, 0]), 3));
      g.setAttribute('normal', new A(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
      mesh.geometry = g;
      const m = src.material.clone?.() ?? src.material[0].clone();
      m.color.set(0xb4d4f0); m.roughness = 0.1; m.metalness = 0; m.transparent = true; m.opacity = 0.25; m.depthWrite = false; m.side = 2; m.map = null;
      mesh.material = m;
      mesh.name = 'test-glass'; mesh.visible = true; mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = true;
      vp.scene.add(mesh);
      const cam = vp.persp, d = cam.getWorldDirection(cam.position.clone());
      mesh.position.copy(cam.position).addScaledVector(d, 6);
      mesh.quaternion.copy(cam.quaternion);
      mesh.scale.setScalar(1);
      vp.requestRender();
    });
    const patch = () => page.evaluate(() => {
      const c = (window as any).studio.vp.renderer.domElement as HTMLCanvasElement, t = document.createElement('canvas');
      t.width = c.width; t.height = c.height;
      const x = t.getContext('2d')!;
      x.drawImage(c, 0, 0);
      const d = x.getImageData(c.width / 2 - 100, c.height / 2 - 100, 200, 200).data, m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / (d.length / 4);
      return m;
    });
    await page.waitForTimeout(500);
    const off = await patch();
    if (shots) await page.screenshot({ path: join(shots, 'off.png') });
    await page.evaluate(() => (window as any).studio.vp.setAO(true));
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    await page.waitForTimeout(800);
    const on = await patch();
    if (shots) await page.screenshot({ path: join(shots, 'on.png') });
    console.log('glass patch off', off.map(Math.round), 'on', on.map(Math.round));
    off.forEach((v: number, k: number) => assert(Math.abs(v - on[k]) < 6, `glass channel ${k}: ${v} with AO off, ${on[k]} with AO on`));
    await page.close();
  }
  // #370: with AO on, a room's floor (herringbone in the small villa's living room) kept its pattern. The AO
  // pass hid the opaque materials and then showed them all again, the room's pick plate (never drawn) too:
  // a white plate over every floor from the second frame on.
  {
    const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1000, height: 700 } });
    await page.goto(server.url + '?example=small-villa&view=floor');
    await page.waitForFunction(() => (window as any).studio?.ed.ready);
    await page.evaluate(() => {
      const { vp } = (window as any).studio;
      vp.camera.position.set(3.258, 6.723, 4.043); vp.controls.target.set(4.595, 0.375, -3.544);
      vp.camera.zoom = 4; vp.camera.updateProjectionMatrix(); vp.controls.update(); vp.requestRender();
    });
    const floor = () => page.evaluate(() => {
      const c = (window as any).studio.vp.renderer.domElement as HTMLCanvasElement, t = document.createElement('canvas');
      t.width = c.width; t.height = c.height;
      const x = t.getContext('2d')!;
      x.drawImage(c, 0, 0);
      const d = x.getImageData(c.width * 0.35, c.height * 0.4, 120, 120).data, m = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / (d.length / 4);
      return m;
    });
    await page.waitForTimeout(500);
    const off = await floor();
    await page.evaluate(() => (window as any).studio.vp.setAO(true));
    await page.waitForFunction(() => (window as any).studio.vp.ao?.rt.width > 1);
    for (let i = 0; i < 3; i++) {             // several AO frames: the first one drew right, the next ones not
      await page.evaluate(() => (window as any).studio.vp.requestRender());
      await page.waitForTimeout(300);
    }
    const on = await floor();
    const hidden = await page.evaluate(() => {
      const out: string[] = [];
      (window as any).studio.vp.scene.traverse((o: any) => { if (o.isMesh && o.userData.room !== undefined && (Array.isArray(o.material) ? o.material : [o.material]).some((m: any) => m.visible)) out.push(o.name); });
      return out;
    });
    assert.deepEqual(hidden, [], 'room pick plates stay undrawn with AO on');
    console.log('herringbone patch off', off.map(Math.round), 'on', on.map(Math.round));
    assert(off[0] - off[2] > 30, `the floor is herringbone (brown) without AO: ${off.map(Math.round)}`);
    assert(on[0] - on[2] > 30, `the floor is herringbone (brown) with AO, not white: ${on.map(Math.round)}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.stop();
}
