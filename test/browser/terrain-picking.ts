import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';
import { groundAt, solveTerrain } from '../../src/geom/terrain.ts';
import type { Site } from '../../src/core/spec.ts';
import { DRAG_TYPE } from '../../src/app/library.ts';

const server = serveEditor(() => new Map([['terrain', join(import.meta.dir, '../fixtures/terrain')]]));
try {
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    for (const width of [1280, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(server.url + '?example=terrain&view=outside');
      await page.waitForFunction(() => (window as any).studio.ed.ready);
      if (width <= 820) await page.click('#floor-current');   // the phone's floor list is behind its chip (#481)
      await page.click('#floors [data-site]');
      const site: Site = await page.evaluate(() => (window as any).studio.ed.house.site);
      const grid = solveTerrain(site)!;
      const at = (x: number, y: number, z = groundAt(grid, x, y)) => page.evaluate(([x, y, z]) => {
        const { vp } = (window as any).studio;
        const bounds = vp.renderer.domElement.getBoundingClientRect();
        const point = vp.toScreen([x, y, z]);
        return { clientX: bounds.left + point[0], clientY: bounds.top + point[1] };
      }, [x, y, z]);
      const event = await at(12, 8);
      const [hit, fallback, flat] = await page.evaluate(ev => {
        const { ed, vp } = (window as any).studio;
        const site = ed.house.site;
        const ground = vp.objectsWhere((x: any) => x.role === 'ground')[0];
        vp.scene.updateMatrixWorld(true);
        const hit = vp.sitePoint(ev, site);
        ground.visible = false;
        const fallback = vp.sitePoint(ev, site);
        ground.visible = true;
        return [hit, fallback, vp.floorPoint(ev, site.grade)];
      }, event);
      const near = (a: number[], b: number[], limit = 0.02) => Math.hypot(a[0] - b[0], a[1] - b[1]) < limit;
      assert(near(hit, [12, 8]), `mesh hit at ${width}px: ${hit}`);
      assert(near(fallback, [12, 8]), `fallback at ${width}px: ${fallback}`);
      assert(!near(flat, [12, 8], 0.3), `site plane should miss the slope: ${flat}`);

      const second = await at(14, 8);
      const path = await page.evaluate(([a, b]) => {
        const { ed, tools } = (window as any).studio;
        tools.paths.click({ ...a, shiftKey: true });
        tools.paths.click({ ...b, shiftKey: true });
        tools.paths.key({ key: 'Enter' });
        return ed.raw.site.features.at(-1);
      }, [event, second]);
      assert(near(path.points[0], [12, 8]));
      assert(near(path.points[1], [14, 8]));

      const drop = await at(12, 10);
      await page.evaluate(({ at, type }) => {
        const { vp } = (window as any).studio;
        const data = new DataTransfer();
        data.setData(type, 'box');
        vp.renderer.domElement.dispatchEvent(new DragEvent('drop', { ...at, dataTransfer: data, bubbles: true }));
      }, { at: drop, type: DRAG_TYPE });
      await page.waitForFunction(() => (window as any).studio.ed.raw.site.outdoor?.length && (window as any).studio.ed.ready);
      const item = await page.evaluate(() => (window as any).studio.ed.raw.site.outdoor[0]);
      assert(near(item.at, [12, 10], 0.075), `outdoor drop at ${width}px: ${item.at}`);
      assert.equal(item.z ?? 0, 0);
      const grab = await at(item.at[0], item.at[1], groundAt(grid, item.at[0], item.at[1]) + 0.4);
      const target = await at(15, 11);
      const moved = await page.evaluate(({ grab, target }) => {
        const { ed, tools, vp } = (window as any).studio;
        const site = ed.house.site, before = ed.raw.site.outdoor[0].at;
        vp.scene.updateMatrixWorld(true);
        const from = vp.sitePoint(grab, site), to = vp.sitePoint(target, site);
        const down = tools.select.down({ ...grab, shiftKey: false, altKey: false });
        const drag = { ...target, shiftKey: false, altKey: true };      // Alt: no snapping
        tools.select.drag(drag);
        tools.select.up(drag, true);
        return { down, item: ed.raw.site.outdoor[0], expected: [before[0] + to[0] - from[0], before[1] + to[1] - from[1]] };
      }, { grab, target });
      assert(moved.down, 'outdoor item is draggable');
      assert(near(moved.item.at, moved.expected), `outdoor drag at ${width}px: ${moved.item.at}, expected ${moved.expected}`);
      assert.equal(moved.item.z ?? 0, 0);
      assert.deepEqual(errors, []);
      console.log(`Terrain picking passed at ${width}px`);
      await page.close();
    }
  } finally { await browser.close(); }
} finally { server.stop(); }
