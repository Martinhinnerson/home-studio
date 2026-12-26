// #603: a detached building at any angle. The handle on the site plan turns it (steps of 15 degrees), the bar takes a
// typed angle, and its floors are then drawn and edited square to the screen, in its own metres. At 1440 px and 390 px.
// Run with bun test/browser/building-angle.ts (installed Chrome or CHROME_PATH). Screenshots: BUILDINGANGLE_SHOTS.
import { chromium, serveEditor } from './guard.ts';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const shots = process.env.BUILDINGANGLE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'building-angle-'));
const server = serveEditor(() => new Map([['cottage', dir]]));
type XY = [number, number];
try {
  const b = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
  try {
    for (const width of [1440, 390]) {
      cpSync(join(import.meta.dir, '../fixtures/building/cottage.yaml'), join(dir, 'house.yaml'));
      const p = await b.newPage({ viewport: { width, height: width > 600 ? 900 : 800 } });
      const errors: string[] = [];
      p.on('pageerror', (e) => { errors.push(e.message); console.error(e.message); });
      await p.goto(server.url + '?example=cottage&view=plan');
      await p.waitForFunction(() => (window as any).studio?.ed.house);
      const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}-${width}.png`) }); };
      await p.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
      await p.waitForFunction(() => (window as any).studio.vp.site);
      await p.locator('[data-tool=select]').first().evaluate((e: HTMLElement) => e.click());
      await p.keyboard.press('f');
      const at = (x: number, y: number) => p.evaluate(([x, y]) => {
        const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
        return [r.left + s[0], r.top + s[1]] as [number, number];
      }, [x, y]);
      // the camera glides to the fit: wait until a point stays put
      await p.waitForFunction(() => {
        const w = window as any, s = String(w.studio.vp.toScreen([0, 0, 0]).map(Math.round));
        const same = w.__at === s; w.__n = same ? (w.__n ?? 0) + 1 : 0; w.__at = s;
        return w.__n > 8;
      }, null, { polling: 'raf' });

      const still = () => p.evaluate(() => { (window as any).__n = 0; }).then(() => p.waitForFunction(() => {
        const w = window as any, s = String(w.studio.vp.toScreen([0, 0, 0]).map(Math.round));
        const same = w.__at === s; w.__n = same ? (w.__n ?? 0) + 1 : 0; w.__at = s;
        return w.__n > 8 && w.studio.ed.ready && !w.studio.ed.building;
      }, null, { polling: 'raf' }));
      const raw = () => p.evaluate(() => (window as any).studio.ed.raw);
      const place = async () => (await raw()).buildings?.[0] as { at: XY; rot: number } | undefined;
      const rot = (deg: number, what: string) => p.waitForFunction((deg) => (window as any).studio.ed.raw.buildings?.[0]?.rot === deg, deg, { timeout: 6000 })
        .catch(async () => { throw new Error(`${width} px: ${what}; the entry is ${JSON.stringify(await place())}`); });
      /** Where a point of the cottage's own coordinates is in the site's. */
      const own = async (x: number, y: number): Promise<XY> => {
        const f = await place();
        if (!f) return [x, y];
        const a = (f.rot * Math.PI) / 180;
        return [f.at[0] + x * Math.cos(a) - y * Math.sin(a), f.at[1] + x * Math.sin(a) + y * Math.cos(a)];
      };
      const undo = () => p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
      const bar = p.locator('.site-building-bar');
      const drag = async (a: XY, c: XY) => {
        await p.mouse.move(...a); await p.mouse.down();
        await p.mouse.move((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, { steps: 5 }); await p.mouse.move(...c, { steps: 5 });
      };
      const walls = JSON.stringify((await raw()).floors.map((f: any) => f.walls));

      // choose it, then drag the round handle a little clockwise: 345 degrees, one undo step, the walls' numbers untouched
      await p.evaluate(() => document.querySelector<HTMLElement>('button[data-building="Cottage"]')?.click());
      await bar.waitFor({ state: 'visible', timeout: 6000 });
      await still();      // choosing it may move the view (the bar, the house redrawn): measure the handle once it stays put
      const knob = () => p.evaluate(() => {
        const { vp } = (window as any).studio;
        let k: any;
        vp.root.traverse((o: any) => { if (o.geometry?.type === 'SphereGeometry' && !k) k = o; });
        if (!k) throw new Error('no turning handle');
        const r = vp.el.getBoundingClientRect(), s = vp.toScreen(k.position.toArray());
        return [r.left + s[0], r.top + s[1]] as [number, number];
      });
      const mid = await at(15.5, 3), k = await knob(), R = Math.hypot(k[0] - mid[0], k[1] - mid[1]);
      const swing = (deg: number): XY => [mid[0] + R * Math.sin((deg * Math.PI) / 180), mid[1] - R * Math.cos((deg * Math.PI) / 180)];
      await drag(k, swing(16));
      await shot('1-turning');
      await p.mouse.up();
      await rot(345, 'the handle did not turn it');
      assert.equal(JSON.stringify((await raw()).floors.map((f: any) => f.walls)), walls, 'its floors stay as they were written');
      await still();
      await undo();
      await p.waitForFunction(() => !(window as any).studio.ed.raw.buildings);

      // Escape in the middle of a turn changes nothing
      await drag(await knob(), swing(40));
      await p.keyboard.press('Escape');
      await p.mouse.up();
      assert.equal((await raw()).buildings, undefined, 'Escape cancels the turn');

      // a typed angle
      await p.evaluate(() => document.querySelector<HTMLElement>('button[data-building="Cottage"]')?.click());
      const angle = bar.locator('[data-building-angle]');
      // typed in the same moment as an undo, before the drawn house has caught up: still the angle that was typed
      await angle.fill('345');
      await angle.press('Enter');
      await rot(345, 'the first typed angle was not taken');
      await still();
      await p.evaluate(() => {
        const { ed } = (window as any).studio, el = document.querySelector<HTMLInputElement>('[data-building-angle]')!;
        ed.undo();
        el.value = '336';
        el.dispatchEvent(new Event('change'));
      });
      await rot(336, 'an angle typed right after an undo came out wrong');
      await still();
      // the same angle again right after its undo: the field may still show it, and then the browser sees no change
      const shown = await p.evaluate(() => {
        const { ed } = (window as any).studio, el = document.querySelector<HTMLInputElement>('[data-building-angle]')!;
        ed.undo();
        const was = el.value;
        el.focus(); el.select();
        document.execCommand('insertText', false, '336');
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        return was;
      });
      await rot(336, `the undone angle typed again was not taken (the field showed ${shown})`);
      await still();
      await undo();
      await p.waitForFunction(() => !(window as any).studio.ed.raw.buildings);
      await still();
      await angle.fill('336');
      await angle.press('Enter');
      await rot(336, 'the typed angle was not taken');
      await still();
      assert.equal(await angle.inputValue(), '336');
      const box = (await bar.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${width} px: the bar fits (${box.x}, ${box.width})`);
      await shot('2-site');

      // it is taken where it stands, and a drag moves its place only
      const grab = await own(17, 2), was = (await place())!;
      await drag(await at(...grab), await at(grab[0], grab[1] + 3));
      await p.mouse.up();
      await p.waitForFunction((y) => Math.abs((window as any).studio.ed.raw.buildings[0].at[1] - y - 3) < 0.3, was.at[1], { timeout: 6000 });
      assert.equal(JSON.stringify((await raw()).floors.map((f: any) => f.walls)), walls);
      await still();
      await undo();
      await p.waitForFunction((y) => (window as any).studio.ed.raw.buildings[0].at[1] === y, was.at[1]);
      await still();

      // a double click opens it: square on the screen, in its own metres
      await p.mouse.dblclick(...(await at(...(await own(16.5, 3.3)))));
      await p.waitForFunction(() => { const { vp } = (window as any).studio; return !vp.site && vp.floors[vp.floor].id === 'cottage'; }, null, { timeout: 6000 });
      await still();
      const [a, c] = [await at(12, 1), await at(19, 1)];
      assert.ok(Math.abs(a[1] - c[1]) < 1 && c[0] > a[0], `${width} px: the south wall is level on the screen (${a}, ${c})`);
      const model = () => p.evaluate(() => {
        // a corner of the cottage's walls in the model, in the coordinates on screen
        const { vp } = (window as any).studio, b = vp.modelBox(true);
        return [b.min.x, b.min.y, b.max.x, b.max.y].map((v: number) => Math.round(v * 10) / 10);
      });
      const [x0, y0, x1, y1] = await model();
      assert.ok(x0! > 11.3 && y0! > -0.4 && x1! < 19.7 && y1! < 5.7, `the 3D model lies under the drawing: ${await model()}`);
      const needle = p.locator('.north-needle');
      assert.ok(await needle.isVisible(), 'north is shown while the building is drawn square');
      assert.equal(await needle.locator('g').getAttribute('transform'), 'rotate(336)');
      await shot('3-plan');

      // an edit there lands in its own coordinates: a wall drawn straight up the screen runs straight north in the file
      if (width > 600) {
        await p.locator('[data-tool=walls]').first().evaluate((e: HTMLElement) => e.click());
        const n = (await raw()).floors[1].walls.length;
        await p.mouse.click(...(await at(16.8, 1.4))); await p.mouse.move(...(await at(16.8, 3))); await p.mouse.click(...(await at(16.8, 3.9)));
        await p.keyboard.press('Escape');
        await p.waitForFunction((n) => (window as any).studio.ed.raw.floors[1].walls.length > n, n, { timeout: 6000 });
        const w = (await raw()).floors[1].walls.at(-1), [f, t] = Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : [w.from, w.to];
        assert.ok(Math.abs(f[0] - t[0]) < 1e-6 && Math.abs(f[0] - 16.8) < 0.3, `the new wall is straight in the file: ${JSON.stringify(w)}`);
        await undo();
        await p.waitForFunction((n) => (window as any).studio.ed.raw.floors[1].walls.length === n, n);
        await p.keyboard.press('Escape');
        await p.locator('[data-tool=select]').first().evaluate((e: HTMLElement) => e.click());
        await still();
      }

      // 3D: the same floor, picked where it is drawn; the garden and the house stand turned round it
      await p.evaluate(() => document.querySelector<HTMLElement>('#views [data-view=floor], [data-view=floor]')?.click());
      await p.waitForFunction(() => (window as any).studio.vp.mode === 'floor');
      await still();
      await shot('4-3d');
      const sofa = await p.evaluate(() => {
        const { vp, ed } = (window as any).studio, it = ed.house.floors.find((f: any) => f.id === 'cottage').furniture.find((x: any) => x.uid === 'cottage-sofa');
        const o = vp.objectsWhere((x: any) => x.uid === 'cottage-sofa' || String(x.uid ?? '').startsWith('cottage-sofa/'))[0];
        vp.root.updateMatrixWorld(true);
        const at = o.localToWorld(o.position.clone().set(0, 0, 0));
        return { item: it.at, at: [at.x, -at.z] };
      });
      assert.ok(Math.hypot(sofa.item[0] - sofa.at[0]!, sofa.item[1] - sofa.at[1]!) < 1.6, `the sofa stands where the plan has it: ${JSON.stringify(sofa)}`);

      // back to the site: the same spot, and the house's floor is not turned
      await p.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
      await p.waitForFunction(() => (window as any).studio.vp.site && !(window as any).studio.vp.placedAs);
      await still();
      await shot('5-site-3d');
      await p.evaluate(() => (window as any).studio.ed.openBuilding(null));
      await p.waitForFunction(() => { const { vp } = (window as any).studio; return vp.floors[vp.floor].id === 'ground' && !vp.placedAs && vp.model.rotation.z === 0; });

      assert.deepEqual(errors, []);
      await p.close();
    }
  } finally { await b.close(); }
  console.log('A building at 336 degrees: turned by its handle and by a typed angle, moved, opened square to the screen, edited and shown in 3D, at 1440 and 390 px');
} finally { server.stop(true); }
